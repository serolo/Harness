import type { StreamSink, TurnStreamChunk } from '@shared/ipc';
import type { HarnessId } from '@shared/harness';
import type { ChatContextRecord, TurnRecord } from '@shared/models';
import {
  CURATED_MODEL_GROUPS,
  runtimeCuratedModel,
} from '@shared/modelCatalog';
import type { AppContext } from '../context';
import { ChatContextsRepo } from '../db/repos/chatContexts';
import { TurnsRepo } from '../db/repos/turns';
import { startManualTurn } from '../harness/startManualTurn';
import { chatMethods } from './chatProtocol';
import { sessionSnapshot } from './sessionOps';

type MakeSink = (
  workspaceId: string,
  chatId: string,
  prompt: string,
) => StreamSink<TurnStreamChunk>;

function provider(name: string): HarnessId {
  switch (name) {
    case 'claude':
    case 'claude-code':
    case 'claude_code':
      return 'claude_code';
    case 'codex':
    case 'cursor':
      return name;
    default:
      throw new Error('invalid_input');
  }
}

function resolveModel(harness: HarnessId, model?: string) {
  if (!model) return undefined;
  const option = CURATED_MODEL_GROUPS.flatMap((group) => group.options).find(
    (item) =>
      item.harness === harness &&
      [item.id, item.model, runtimeCuratedModel(item)].includes(model),
  );
  if (!option) throw new Error('invalid_input');
  return runtimeCuratedModel(option);
}

function summary(chat: ChatContextRecord, latest?: TurnRecord) {
  const agent = latest?.harness ?? chat.initialHarness;
  const model = latest?.model ?? chat.initialModel;
  return {
    chatId: chat.id,
    workspaceId: chat.workspaceId,
    name: chat.label,
    resumed: Boolean(latest?.sessionId ?? chat.initialSessionId),
    ...(agent ? { agent } : {}),
    ...(model ? { model } : {}),
  };
}

/** CLI operations never infer the focused workspace, enumerate scheduled tasks,
 * or acknowledge notifications. Project grants come from the paired client. */
export function createChatOperations(
  ctx: AppContext,
  makeSink: MakeSink,
  changed: (workspaceId: string) => void,
) {
  const chats = new ChatContextsRepo(ctx.db);
  const turns = new TurnsRepo(ctx.db);
  const latest = async (chat: ChatContextRecord) =>
    (await turns.chatPage(chat.workspaceId, chat.id, 1))[0];
  async function requireProvider(harness: HarnessId) {
    const detected = await ctx.harness.detect(harness);
    if (!detected.installed || !detected.authenticated)
      throw new Error('unavailable');
  }
  return async (
    method: string,
    params: Record<string, unknown>,
    projectIds: string[],
    approve: (detail: string) => Promise<boolean>,
    check: (projectId?: string) => void = () => {},
    question?: { turnId: string; questionId: string },
  ) => {
    if (!Object.hasOwn(chatMethods, method)) throw new Error('invalid_input');
    const parsed =
      chatMethods[method as keyof typeof chatMethods].safeParse(params);
    if (!parsed.success) throw new Error('invalid_input');
    const {
      workspaceId,
      chatId,
      turnId,
      name,
      agent,
      model,
      message,
      last,
      cursor,
    } = parsed.data as {
      workspaceId?: string;
      chatId?: string;
      turnId?: string;
      name?: string;
      agent?: string;
      model?: string;
      message?: string;
      last?: number;
      cursor?: string;
    };
    if (method === 'session.status' && turnId) {
      const snapshot = await sessionSnapshot(ctx, turnId, projectIds, check);
      // Metadata grants expose status and identifiers only. Usage requires observe.
      return {
        turnId,
        workspaceId: snapshot.workspaceId,
        ...(snapshot.chatId ? { chatId: snapshot.chatId } : {}),
        status: snapshot.status,
        ...('questionId' in snapshot && snapshot.questionId
          ? { questionId: snapshot.questionId }
          : {}),
      };
    }
    const source = turnId ? await turns.visibleChatTurn(turnId) : null;
    const target = chatId ?? source?.contextId;
    const chat = target ? await chats.get(target) : null;
    const wsId = workspaceId ?? chat?.workspaceId;
    if (!wsId || (target && !chat)) throw new Error('not_found');

    async function owned(id: string) {
      const ws = await ctx.workspaces.get(id);
      if (!ws || ws.status === 'archived') throw new Error('not_found');
      if (!projectIds.includes(ws.projectId)) throw new Error('denied');
      check(ws.projectId);
      return ws;
    }
    const ws = await owned(wsId);
    async function revalidate() {
      const current = await owned(ws.id);
      if (
        current.projectId !== ws.projectId ||
        current.worktreePath !== ws.worktreePath ||
        current.harness !== ws.harness
      )
        throw new Error('conflict');
      if (chat) {
        const tab = await chats.get(chat.id);
        if (!tab || tab.workspaceId !== ws.id) throw new Error('not_found');
        if (tab.forkSession !== chat.forkSession || tab.label !== chat.label)
          throw new Error('conflict');
      }
      check();
    }
    async function confirm(description: string) {
      if (
        !(await approve(
          'Project ' +
            ws.projectId +
            '\nWorkspace ' +
            ws.id +
            '\n' +
            (chat ? 'Chat ' + chat.id + '\n' : '') +
            description,
        ))
      )
        throw new Error('denied');
      await revalidate();
    }
    async function add(input: Parameters<ChatContextsRepo['create']>[0]) {
      check();
      const created = await chats.create(input);
      changed(ws.id);
      return summary(created);
    }
    if (method === 'chat.list') {
      const rows = await chats.list(ws.id);
      return {
        chats: await Promise.all(
          rows.map(async (row) => summary(row, await latest(row))),
        ),
      };
    }
    if (method === 'chat.create') {
      const harness = agent ? provider(agent) : ws.harness;
      const selected = resolveModel(harness, model);
      if (agent || model) await requireProvider(harness);
      await confirm(
        'Create ' +
          (name ?? 'Untitled') +
          ' using ' +
          harness +
          (selected ? ' / ' + selected : ''),
      );
      return add({
        workspaceId: ws.id,
        label: name,
        initialHarness: agent || model ? harness : null,
        initialModel: selected,
      });
    }
    if (!chat) throw new Error('not_found');
    if (method === 'chat.history' && last)
      return ctx.recorder.chatHistory(ws.id, chat.id, last, cursor);
    if (turnId) {
      if (
        !source ||
        source.workspaceId !== ws.id ||
        source.contextId !== chat.id
      )
        throw new Error('not_found');
      if (
        source.status !== 'completed' ||
        !source.sessionId ||
        (source.harness !== 'claude_code' && source.harness !== 'codex')
      )
        throw new Error('conflict');
      await requireProvider(source.harness);
      await confirm('Fork turn ' + turnId + ' as ' + (name ?? 'Forked chat'));
      const current = await turns.visibleChatTurn(turnId);
      if (
        !current ||
        current.contextId !== chat.id ||
        current.status !== 'completed' ||
        current.sessionId !== source.sessionId
      )
        throw new Error('conflict');
      return add({
        workspaceId: ws.id,
        label: name ?? 'Forked chat',
        initialSessionId: source.sessionId,
        forkSession: true,
        initialHarness: source.harness,
        initialModel: source.model,
      });
    }
    const previous = await latest(chat);
    if (question && previous?.id !== question.turnId)
      throw new Error('conflict');
    if (method === 'chat.get') return summary(chat, previous);
    if (method === 'chat.rename' && name) {
      await confirm('Rename to ' + name);
      check();
      await chats.rename(chat.id, name.trim());
      changed(ws.id);
      return summary({ ...chat, label: name.trim() }, previous);
    }
    const assertIdle = () => {
      if (ctx.harness.isContextActive(ws.id, chat.id))
        throw Object.assign(new Error('conflict'), {
          activeTurnId: ctx.harness.getContextActiveTurnId(ws.id, chat.id),
        });
    };
    assertIdle();
    const verifyTurn = async () => {
      const current = await latest(chat);
      assertIdle();
      if (
        current?.id !== previous?.id ||
        current?.sessionId !== previous?.sessionId ||
        current?.status === 'streaming'
      )
        throw new Error('conflict');
      check();
    };
    if (method === 'chat.close') {
      await confirm('Close this chat and detach its history?');
      await verifyTurn();
      check();
      await chats.close(chat.id);
      changed(ws.id);
      return summary(chat, previous);
    }
    if (method !== 'chat.send' || !message) throw new Error('invalid_input');
    const inherited = previous?.harness ?? chat.initialHarness ?? ws.harness;
    const harness = agent ? provider(agent) : inherited;
    if ((previous || chat.initialSessionId) && harness !== inherited)
      throw new Error('conflict');
    const selected = model
      ? resolveModel(harness, model)
      : harness === inherited
        ? (previous?.model ?? chat.initialModel ?? undefined)
        : undefined;
    if (chat.forkSession && model && selected !== chat.initialModel)
      throw new Error('conflict');
    await requireProvider(harness);
    await confirm(
      'Send to ' +
        harness +
        (selected ? ' / ' + selected : '') +
        ' with project permissions?\n' +
        message,
    );
    await verifyTurn();
    const sink = makeSink(ws.id, chat.id, message);
    try {
      const id = await startManualTurn(
        {
          workspaceId: ws.id,
          contextId: chat.id,
          harness,
          model: selected,
          prompt: message,
          attachments: [],
          sessionId: previous?.sessionId ?? chat.initialSessionId ?? null,
          forkSession: chat.forkSession,
          ...(question ? { questionSourceTurnId: question.turnId } : {}),
        },
        ctx,
        sink,
        {
          check,
          questionId: question?.questionId,
          revalidate: async () => {
            await revalidate();
            await verifyTurn();
          },
        },
      );
      if (!id) throw new Error('outcome_unknown');
      return { turnId: id };
    } catch (error) {
      assertIdle();
      throw error;
    }
  };
}
