import type { ScheduledTask } from '@shared/tasks';
import type { AppContext } from '../context';
import { TurnsRepo } from '../db/repos/turns';
import { ChatContextsRepo } from '../db/repos/chatContexts';
import { pendingQuestionId } from './questions';

type Check = (projectId?: string) => void;

async function owned(
  ctx: AppContext,
  id: string,
  projects: string[],
  check: Check,
) {
  const ws = await ctx.workspaces.get(id);
  if (!ws || ws.status === 'archived') throw new Error('not_found');
  if (!projects.includes(ws.projectId)) throw new Error('denied');
  check(ws.projectId);
  return ws;
}

async function sessionOwner(
  ctx: AppContext,
  turnId: string,
  projects: string[],
  check: Check,
) {
  const turns = new TurnsRepo(ctx.db);
  const turn = await turns.visibleChatTurn(turnId);
  if (!turn) {
    const task = await turns.visibleTaskTurn(turnId);
    if (!task) throw new Error('not_found');
    const ws = await owned(ctx, task.turn.workspaceId, projects, check);
    return { ...task, chatId: undefined, ws };
  }
  if (!turn?.contextId) throw new Error('not_found');
  const chat = await new ChatContextsRepo(ctx.db).get(turn.contextId);
  if (!chat || chat.workspaceId !== turn.workspaceId)
    throw new Error('not_found');
  const ws = await owned(ctx, turn.workspaceId, projects, check);
  return { turn, chatId: chat.id, taskId: undefined, ws };
}

async function manual(
  ctx: AppContext,
  turnId: string,
  projects: string[],
  check: Check,
) {
  const owner = await sessionOwner(ctx, turnId, projects, check);
  if (!owner.chatId) throw new Error('not_found');
  return owner;
}

/** No renderer history request and no implicit notification acknowledgement.
 * Registry removal precedes persistence, so never infer success from absence. */
export async function sessionSnapshot(
  ctx: AppContext,
  turnId: string,
  projects: string[],
  check: Check = () => {},
) {
  const { turn, chatId, taskId, ws } = await sessionOwner(
    ctx,
    turnId,
    projects,
    check,
  );
  const ids = { turnId, ...(chatId ? { chatId } : {}), workspaceId: ws.id };
  if (
    turn.status === 'streaming' &&
    (chatId
      ? ctx.harness.getContextActiveTurnId(ws.id, chatId)
      : ctx.harness.getActiveTurnId(ws.id)) === turnId
  )
    return { ...ids, status: 'running' };
  await ctx.harness.waitForFinalization(turnId);
  const {
    turn: saved,
    chatId: owner,
    taskId: savedTaskId,
    ws: workspace,
  } = await sessionOwner(ctx, turnId, projects, check);
  if (
    owner !== chatId ||
    savedTaskId !== taskId ||
    workspace.id !== ws.id ||
    workspace.projectId !== ws.projectId
  )
    throw new Error('conflict');
  if (saved.status === 'streaming') throw new Error('persistence_failed');
  const questionId =
    chatId && saved.status === 'completed'
      ? await pendingQuestionId(ctx, turnId)
      : undefined;
  check(ws.projectId);
  const usage = {
    ...(saved.inputTokens != null ? { inputTokens: saved.inputTokens } : {}),
    ...(saved.outputTokens != null ? { outputTokens: saved.outputTokens } : {}),
    ...(saved.cachedInputTokens != null
      ? { cachedInputTokens: saved.cachedInputTokens }
      : {}),
    ...(saved.cacheWriteInputTokens != null
      ? { cacheWriteInputTokens: saved.cacheWriteInputTokens }
      : {}),
    ...(saved.costMicros != null ? { costMicros: saved.costMicros } : {}),
  };
  return {
    ...ids,
    status: questionId ? 'needs_input' : saved.status,
    ...(questionId ? { questionId } : {}),
    ...(Object.keys(usage).length ? { usage } : {}),
  };
}

function summary(task: ScheduledTask) {
  const runId = task.metaRunId ?? task.turnId;
  return {
    taskId: task.id,
    workspaceId: task.workspaceId,
    status: task.state,
    ...(task.turnId ? { turnId: task.turnId } : {}),
    ...(runId ? { runId } : {}),
  };
}

export function createSessionOperations(ctx: AppContext) {
  return async (
    method: string,
    params: Record<string, unknown>,
    projects: string[],
    approve: (detail: string) => Promise<boolean>,
    check: Check = () => {},
  ) => {
    if (method === 'task.list' && typeof params.workspaceId === 'string') {
      const ws = await owned(ctx, params.workspaceId, projects, check);
      const tasks = await ctx.tasks.list(ws.id);
      check(ws.projectId);
      return { tasks: tasks.map(summary) };
    }
    if (
      (method === 'task.status' || method === 'task.run') &&
      typeof params.taskId === 'string'
    ) {
      const task = await ctx.tasks.get(params.taskId);
      const ws = await owned(ctx, task.workspaceId, projects, check);
      if (method === 'task.status') return summary(task);
      if (!['scheduled', 'pending', 'error', 'missed'].includes(task.state))
        throw new Error('conflict');
      // Approval is for this saved definition. No prompt, command or override
      // supplied by the CLI ever reaches the scheduler.
      const detail = [
        'Run this saved task now?',
        'Project ' + ws.projectId + ' / workspace ' + ws.id,
        'Task ' + task.id,
        'Agent ' +
          (task.agentName ?? task.harnessOverride ?? ws.harness) +
          ' / model ' +
          (task.model ?? 'default'),
        'Mode ' +
          (task.mode ?? 'default') +
          ' / attachments ' +
          (task.attachments?.length ?? 0),
        task.prompt,
      ].join('\n');
      if (!(await approve(detail))) throw new Error('denied');
      const current = await owned(ctx, ws.id, projects, check);
      if (
        current.projectId !== ws.projectId ||
        current.worktreePath !== ws.worktreePath ||
        current.harness !== ws.harness
      )
        throw new Error('conflict');
      check(ws.projectId);
      const result = await ctx.scheduler.runApproved(task, () =>
        check(ws.projectId),
      );
      check(ws.projectId);
      return summary(result);
    }
    if (
      (method === 'session.stop' || method === 'session.finish') &&
      typeof params.turnId === 'string'
    ) {
      const turnId = params.turnId;
      const { ws, chatId } = await manual(ctx, turnId, projects, check);
      const finish = method === 'session.finish';
      ctx.harness.assertControllable(ws.id, chatId, turnId, finish);
      const detail = finish
        ? 'Finish this turn and keep its visible answer? Child services may stop.'
        : 'Interrupt this turn?';
      if (
        !(await approve(
          detail +
            '\nProject ' +
            ws.projectId +
            ' / workspace ' +
            ws.id +
            '\nChat ' +
            chatId +
            ' / turn ' +
            turnId,
        ))
      )
        throw new Error('denied');
      const current = await manual(ctx, turnId, projects, check);
      if (
        current.ws.id !== ws.id ||
        current.chatId !== chatId ||
        current.ws.projectId !== ws.projectId
      )
        throw new Error('conflict');
      // Keep final identity check and dispatch synchronous. No workspace fallback.
      check(ws.projectId);
      ctx.harness.assertControllable(ws.id, chatId, turnId, finish);
      if (finish) await ctx.harness.finishContext(ws.id, chatId, turnId);
      else await ctx.harness.interruptContext(ws.id, chatId);
      return { turnId };
    }
    throw new Error('invalid_input');
  };
}
