import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { StreamSink } from '@shared/ipc';
import type { AgentEvent } from '@shared/harness';
import type { AppContext } from '../context';
import { openDb, type AppDatabase } from '../db';
import { ProjectsRepo } from '../db/repos/projects';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { ScheduledTasksRepo } from '../db/repos/tasks';
import { TurnsRepo } from '../db/repos/turns';
import { EventsRepo } from '../db/repos/events';
import { ChatContextsRepo } from '../db/repos/chatContexts';
import { TurnRecorder } from '../harness/turns';
import { removeTestDirectory } from '../test-utils';
import { startManualTurn } from '../harness/startManualTurn';
import { createQuestionOperations, pendingQuestionId } from './questions';
import { sessionSnapshot } from './sessionOps';
import { createChatOperations } from './chats';

const { batchOwnsChat, confirmHandoff } = vi.hoisted(() => ({
  batchOwnsChat: vi.fn((_chatId: string) => false),
  confirmHandoff: vi.fn(async () => ({ response: 0 })),
}));
vi.mock('./batchOwnership', () => ({ batchOwnsChat }));
vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getName: () => 'test',
    getVersion: () => '0',
    getPath: () => '/tmp',
  },
  dialog: { showMessageBox: confirmHandoff },
  ipcMain: {},
  BrowserWindow: { getAllWindows: () => [] },
  clipboard: {},
  shell: {},
  nativeImage: {},
  Menu: {},
  MessageChannelMain: class {},
}));

describe('external chat control with durable contexts', () => {
  let dir: string;
  let db: AppDatabase;
  beforeEach(() => {
    batchOwnsChat.mockReset();
    confirmHandoff.mockReset();
    dir = mkdtempSync(join(tmpdir(), 'chat-control-'));
    db = openDb(join(dir, 'db.sqlite'));
  });
  afterEach(async () => {
    await db.destroy();
    removeTestDirectory(dir);
  });
  async function fixture() {
    const project = await new ProjectsRepo(db).create({
      name: 'sample',
      originUrl: 'https://github.com/demo/test.git',
      defaultBranch: 'main',
      repoPath: dir,
    });
    const workspaces = new WorkspacesRepo(db);
    const ws = await workspaces.create({
      projectId: project.id,
      name: 'Sample',
      branch: 'feature',
      baseBranch: 'main',
      harness: 'claude_code',
      status: 'needs_attention',
      worktreePath: dir,
    });
    const workspaceId = ws.id;
    const chats = new ChatContextsRepo(db);
    const turns = new TurnsRepo(db);
    const events = new EventsRepo(db);
    const recorder = new TurnRecorder({ turns, events });
    const { id: chatId } = await chats.create({ workspaceId, label: 'First' });
    const { id: sibling } = await chats.create({
      workspaceId,
      label: 'Second',
    });
    let idx = 0;
    async function record(
      contextId: string | null,
      message: string,
      status: 'completed' | 'error' | 'streaming' = 'completed',
    ) {
      const { id: turnId } = await turns.create({
        workspaceId,
        contextId,
        status,
        idx: idx++,
        harness: 'claude_code',
        sessionId: 'provider-secret',
      });
      await events.append({
        turnId,
        event: {
          kind: 'user_message',
          text: message + '\n\n<project_knowledge>private',
        },
      });
      await events.append({
        turnId,
        event: {
          kind: 'tool_use',
          name: 'hidden',
          input: { secret: 'never share' },
        },
      });
      await events.append({ turnId, event: { kind: 'text', delta: 'reply ' } });
      await events.append({ turnId, event: { kind: 'text', delta: message } });
      for (const delta of [
        '<harness_knowledge_',
        'proposal>secret</harness_knowledge_proposal>',
        '<harness_knowledge_proposal>partial',
      ]) {
        await events.append({ turnId, event: { kind: 'text', delta } });
      }
      return turnId;
    }
    const approve = vi.fn(async () => true);
    const changed = vi.fn();
    const discard = vi.fn();
    const frames: unknown[] = [];
    const sink = () => ({
      push: (value: unknown) => frames.push(value),
      end: () => frames.push('end'),
      error: vi.fn(),
    });
    const startContextTurn = vi.fn(
      async (
        _workspace: string,
        _chat: string,
        _opts: unknown,
        stream: StreamSink<AgentEvent>,
      ) => {
        stream.push({ kind: 'text', delta: 'immediate' });
        stream.end();
        return { sessionId: 'child' };
      },
    );
    const harness = {
      detect: vi.fn(async () => ({ installed: true, authenticated: true })),
      getContextActiveTurnId: vi.fn<() => string | undefined>(() => undefined),
      isContextActive: vi.fn(() => false),
      waitForFinalization: vi.fn(async () => {}),
      startContextTurn,
      takeStartedTurnId: () => 'actual-id',
    };
    const prepareTurn = vi.fn(async (_ws: unknown, opts: object) => ({
      ...opts,
    }));
    const ctx = {
      db,
      workspaces: { get: (id: string) => workspaces.getById(id) },
      recorder,
      harness,
      notifications: { acknowledge: vi.fn() },
      turnPreparation: { prepareTurn, discard },
      metaHarness: { assertWorkspaceAvailable: vi.fn() },
      telemetry: { capture: vi.fn() },
    };
    const operations = createChatOperations(
      ctx as unknown as AppContext,
      sink,
      changed,
    );
    const run = (
      method: string,
      params: Record<string, unknown>,
      ids = [project.id],
    ) => operations(method, params, ids, approve, () => {});
    const questions = createQuestionOperations(
      ctx as unknown as AppContext,
      operations,
    );
    return {
      ask: (
        method: string,
        params: Record<string, unknown>,
        ids = [project.id],
      ) => questions(method, params, ids, approve),
      events,
      projectId: project.id,
      ctx,
      chats,
      record,
      run,
      workspaceId,
      chatId,
      sibling,
      workspaces,
      harness,
      approve,
      changed,
      prepareTurn,
      discard,
      frames,
    };
  }
  it('rejects a Desktop request to resume a Claude session through Codex', async () => {
    const { ctx, harness, record, workspaceId, chatId } = await fixture();
    await record(chatId, 'first');
    await expect(
      startManualTurn(
        {
          workspaceId,
          contextId: chatId,
          sessionId: 'provider-secret',
          harness: 'codex',
          prompt: 'continue',
          attachments: [],
        },
        ctx as unknown as AppContext,
        { push: vi.fn(), end: vi.fn(), error: vi.fn() },
      ),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(harness.startContextTurn).not.toHaveBeenCalled();
  });
  it('retains one prompt and reply per tab after send returns, streams finish out of order and SQLite reopens', async () => {
    const { ctx, run, chatId, sibling, workspaceId, harness } = await fixture();
    const ids = new Map<string, string>();
    const pending = new Map<string, StreamSink<AgentEvent>>();
    harness.takeStartedTurnId = vi.fn((_workspace?: string, context?: string) =>
      ids.get(context!)!,
    );
    harness.startContextTurn.mockImplementation(
      async (ws, contextId, opts, sink) => {
        const turnId = await ctx.recorder.beginTurn(ws, {
          contextId,
          harness: 'claude_code',
        });
        ids.set(contextId, turnId);
        pending.set(turnId, sink);
        await ctx.recorder.record(turnId, {
          kind: 'user_message',
          text: (opts as { displayPrompt: string }).displayPrompt,
        });
        return { sessionId: 'session-' + contextId };
      },
    );
    const messages = new Map([
      [chatId, 'first'],
      [sibling, 'second'],
    ]);
    for (const [id, message] of messages) {
      const response = await run('chat.send', { chatId: id, message });
      expect(response).toEqual({ turnId: ids.get(id) });
    }
    expect(pending.size).toBe(2);
    for (const [id, message] of [...messages].reverse()) {
      const turnId = ids.get(id)!;
      const reply = { kind: 'text' as const, delta: 'ack ' + message };
      pending.get(turnId)!.push(reply);
      await ctx.recorder.record(turnId, reply);
      await ctx.recorder.endTurn(turnId, 'completed');
      pending.get(turnId)!.end();
    }
    await db.destroy();
    db = openDb(join(dir, 'db.sqlite'));
    const reopened = new TurnRecorder({
      turns: new TurnsRepo(db),
      events: new EventsRepo(db),
    });
    for (const [id, user] of messages) {
      expect(await reopened.chatHistory(workspaceId, id, 100)).toEqual({
        turns: [
          {
            turnId: ids.get(id),
            user,
            assistant: 'ack ' + user,
            status: 'completed',
          },
        ],
      });
    }
  });
  it('rejects a competing sender that wins during approval and reports the active turn', async () => {
    const { run, chatId, approve, harness, prepareTurn } = await fixture();
    approve.mockImplementationOnce(async () => {
      harness.isContextActive.mockReturnValue(true);
      harness.getContextActiveTurnId.mockReturnValue('already-running');
      return true;
    });
    await expect(
      run('chat.send', { chatId, message: 'later' }),
    ).rejects.toMatchObject({ activeTurnId: 'already-running' });
    expect(prepareTurn).not.toHaveBeenCalled();
    expect(harness.startContextTurn).not.toHaveBeenCalled();
  });
  it('rejects unavailable agents, unknown models and denied submissions before launch', async () => {
    const { run, chatId, approve, harness, prepareTurn } = await fixture();
    harness.detect.mockResolvedValueOnce({
      installed: false,
      authenticated: false,
    });
    await expect(run('chat.send', { chatId, message: 'hi' })).rejects.toThrow(
      'unavailable',
    );
    await expect(
      run('chat.send', { chatId, message: 'hi', model: 'unsupported' }),
    ).rejects.toThrow('invalid_input');
    expect(approve).not.toHaveBeenCalled();
    approve.mockResolvedValueOnce(false);
    await expect(run('chat.send', { chatId, message: 'hi' })).rejects.toThrow(
      'denied',
    );
    expect(prepareTurn).not.toHaveBeenCalled();
  });
  it('paginates only the requested chat in chronological order and preserves notification state', async () => {
    const { ctx, run, record, workspaceId, chatId, sibling, workspaces } =
      await fixture();
    const first = await record(chatId, 'one');
    await record(sibling, 'private');
    const second = await record(chatId, 'two');
    await record(null, 'scheduled');
    const third = await record(chatId, 'three');
    const page = (await run('chat.history', { chatId, last: 2 })) as {
      nextCursor: string;
    };
    const entry = (turnId: string, user: string) => ({
      turnId,
      user,
      assistant: 'reply ' + user,
      status: 'completed',
    });
    expect(page).toEqual({
      turns: [entry(second, 'two'), entry(third, 'three')],
      nextCursor: expect.any(String),
    });
    await record(chatId, 'four');
    expect(
      await run('chat.history', { chatId, last: 2, cursor: page.nextCursor }),
    ).toEqual({ turns: [entry(first, 'one')] });
    expect(await run('session.status', { turnId: third })).toEqual({
      turnId: third,
      chatId,
      workspaceId,
      status: 'completed',
    });
    expect((await workspaces.getById(workspaceId))?.status).toBe(
      'needs_attention',
    );
    expect(ctx.notifications.acknowledge).not.toHaveBeenCalled();
  });
  it('limits scheduled status to the exact saved task turn, including during finalization', async () => {
    const { run, record, workspaceId, harness } = await fixture();
    const tasks = new ScheduledTasksRepo(db);
    const task = await tasks.create({ workspaceId, prompt: 'saved' });
    const turnId = await record(null, 'scheduled');
    await tasks.setState(task.id, 'done', { turnId });
    const status = () => run('session.status', { turnId });
    await expect(status()).resolves.toEqual({
      turnId,
      workspaceId,
      status: 'completed',
    });
    await expect(
      run('session.status', { turnId }, ['another']),
    ).rejects.toThrow('denied');
    const replacement = await record(null, 'retry');
    harness.waitForFinalization.mockImplementationOnce(async () => {
      await tasks.setState(task.id, 'done', { turnId: replacement });
    });
    await expect(status()).rejects.toThrow('not_found');
    await expect(
      run('session.status', { turnId: replacement }),
    ).resolves.toEqual({
      turnId: replacement,
      workspaceId,
      status: 'completed',
    });
  });

  it('never crosses project boundaries or exposes unattributed turns', async () => {
    const { run, record, chatId, workspaceId, approve } = await fixture();
    const turnId = await record(null, 'scheduled');
    await expect(run('session.status', { turnId })).rejects.toThrow();
    await expect(
      run('chat.history', { chatId, last: 1 }, ['other']),
    ).rejects.toThrow();
    await expect(
      run('chat.create', { workspaceId }, ['other']),
    ).rejects.toThrow();
    await expect(run('chat.close', { chatId }, ['other'])).rejects.toThrow();
    expect(approve).not.toHaveBeenCalled();
  });
  it('manages empty contexts without spawning a provider or closing an active chat', async () => {
    const { run, workspaceId, chats, harness, changed } = await fixture();
    const created = (await run('chat.create', {
      workspaceId,
      name: 'CLI',
      agent: 'claude',
    })) as { chatId: string };
    const { chatId } = created;
    expect(created).toMatchObject({ workspaceId, name: 'CLI', resumed: false });
    await run('chat.rename', { chatId, name: 'New' });
    expect(await run('chat.get', { chatId })).toMatchObject({
      chatId,
      name: 'New',
    });
    expect(await run('chat.list', { workspaceId })).toMatchObject({
      chats: expect.arrayContaining([
        expect.objectContaining({ chatId, name: 'New' }),
      ]),
    });
    harness.isContextActive.mockReturnValue(true);
    harness.getContextActiveTurnId.mockReturnValue('busy');
    await expect(run('chat.close', { chatId })).rejects.toThrow();
    expect(await chats.get(chatId)).toBeTruthy();
    harness.isContextActive.mockReturnValue(false);
    harness.getContextActiveTurnId.mockReturnValue(undefined);
    await run('chat.close', { chatId });
    expect(await chats.get(chatId)).toBeNull();
    expect(changed).toHaveBeenCalledWith(workspaceId);
    expect(harness.startContextTurn).not.toHaveBeenCalled();
  });
  it('returns the real ID and delivers started before an immediate provider exit', async () => {
    const { run, chatId, frames, discard } = await fixture();
    expect(await run('chat.send', { chatId, message: 'review' })).toEqual({
      turnId: 'actual-id',
    });
    expect(frames).toEqual([
      expect.objectContaining({ kind: 'started', turnId: 'actual-id' }),
      { kind: 'event', event: { kind: 'text', delta: 'immediate' } },
      'end',
    ]);
    expect(discard).not.toHaveBeenCalled();
  });
  it('rejects mismatched and failed source turns and consumes the fork seed once even on failed launch', async () => {
    const { run, chatId, sibling, record, harness, chats, discard } =
      await fixture();
    await expect(
      run('chat.fork', { chatId, turnId: await record(sibling, 'unrelated') }),
    ).rejects.toThrow();
    await expect(
      run('chat.fork', {
        chatId,
        turnId: await record(chatId, 'failed', 'error'),
      }),
    ).rejects.toThrow();
    const turnId = await record(chatId, 'done');
    await expect(
      run('chat.send', { chatId, message: 'change', agent: 'codex' }),
    ).rejects.toThrow();
    const fork = (await run('chat.fork', {
      chatId,
      turnId,
      name: 'branch',
    })) as { chatId: string };
    harness.startContextTurn.mockRejectedValueOnce(
      new Error('provider unavailable'),
    );
    await expect(
      run('chat.send', { chatId: fork.chatId, message: 'review' }),
    ).rejects.toThrow();
    expect(harness.startContextTurn).toHaveBeenCalledTimes(1);
    expect(harness.startContextTurn.mock.calls[0]?.[2]).toMatchObject({
      forkSession: true,
      sessionId: 'provider-secret',
    });
    expect(discard).toHaveBeenCalledOnce();
    expect((await chats.get(fork.chatId))?.forkSession).toBe(false);
  });
  it('revalidates tab ownership after preparation and discards abandoned work', async () => {
    const { run, chatId, chats, prepareTurn, harness, discard } =
      await fixture();
    prepareTurn.mockImplementationOnce(async () => {
      await chats.close(chatId);
      return { prompt: 'prepared' };
    });
    await expect(
      run('chat.send', { chatId, message: 'review' }),
    ).rejects.toThrow();
    expect(discard).toHaveBeenCalledWith({ prompt: 'prepared' });
    expect(harness.startContextTurn).not.toHaveBeenCalled();
  });

  async function withQuestions() {
    const f = await fixture();
    const turnId = await f.record(f.chatId, 'question');
    await f.events.append({
      turnId,
      event: {
        kind: 'question_request',
        questions: [
          {
            question: 'Where?',
            header: 'Place',
            options: [{ label: 'Recommended: Here' }, { label: 'There' }],
          },
          {
            question: 'Which tests?',
            multiSelect: true,
            options: [{ label: 'Unit' }, { label: 'Smoke' }],
          },
          { question: 'Notes?' },
        ],
      },
    });
    const questionId = await pendingQuestionId(
      f.ctx as unknown as AppContext,
      turnId,
    );
    expect(questionId).toBeTruthy();
    const answers = [
      { choices: [0] },
      { choices: [1, 0] },
      { text: ' Sprint one ' },
    ];
    const answer = () => f.ask('question.answer', { questionId, answers });
    return { ...f, turnId, questionId, answers, answer };
  }

  it('requires separate native consent before answering a batch question or preparing integrations', async () => {
    const f = await withQuestions();
    batchOwnsChat.mockImplementation((id) => id === f.chatId);
    await expect(f.answer()).rejects.toThrow('denied');
    expect(f.approve).toHaveBeenCalledOnce();
    expect(confirmHandoff).toHaveBeenCalledWith(
      expect.objectContaining({
        buttons: ['Cancel', 'Start manual turn'],
        defaultId: 0,
        cancelId: 0,
        detail: expect.stringMatching(
          /project permissions.*Batch time, turn and concurrency.*Cancelling the batch will not stop/s,
        ),
      }),
    );
    expect(f.prepareTurn).not.toHaveBeenCalled();
    expect(f.harness.startContextTurn).not.toHaveBeenCalled();
    expect(
      await db.selectFrom('question_answers').selectAll().execute(),
    ).toEqual([]);
    confirmHandoff.mockResolvedValueOnce({ response: 1 });
    await expect(f.answer()).resolves.toEqual({ turnId: 'actual-id' });
    expect(f.harness.startContextTurn).toHaveBeenCalledOnce();
  });

  it('guards Desktop answers and ordinary messages in the same batch chat without blocking unrelated tabs', async () => {
    const f = await withQuestions();
    batchOwnsChat.mockImplementation((id) => id === f.chatId);
    const desktop = (source?: string) =>
      startManualTurn(
        {
          workspaceId: f.workspaceId,
          contextId: f.chatId,
          questionSourceTurnId: source,
          prompt: 'Answer',
          attachments: [],
        },
        f.ctx as unknown as AppContext,
        { push: vi.fn(), end: vi.fn(), error: vi.fn() },
      );
    await expect(desktop(f.turnId)).rejects.toThrow('Manual turn cancelled');
    await expect(desktop()).rejects.toThrow('Manual turn cancelled');
    await expect(
      f.run('chat.send', { chatId: f.chatId, message: 'Reply' }),
    ).rejects.toThrow('denied');
    expect(f.prepareTurn).not.toHaveBeenCalled();
    expect(
      await pendingQuestionId(f.ctx as unknown as AppContext, f.turnId),
    ).toBe(f.questionId);
    await expect(
      f.run('chat.send', { chatId: f.sibling, message: 'Reply' }),
    ).resolves.toEqual({ turnId: 'actual-id' });
    expect(confirmHandoff).toHaveBeenCalledTimes(3);
  });

  it('fails closed when native consent is unavailable or an intervening turn changes the batch chat', async () => {
    const f = await withQuestions();
    batchOwnsChat.mockImplementation((id) => id === f.chatId);
    confirmHandoff.mockRejectedValueOnce(new Error('no dialog'));
    await expect(f.answer()).rejects.toThrow('no dialog');
    confirmHandoff.mockImplementationOnce(async () => {
      await f.record(f.chatId, 'newer');
      return { response: 1 };
    });
    await expect(f.answer()).rejects.toThrow('conflict');
    expect(f.prepareTurn).not.toHaveBeenCalled();
    expect(
      await db.selectFrom('question_answers').selectAll().execute(),
    ).toEqual([]);
  });

  it('asks again for an inferred question nested under a previous batch answer', async () => {
    const f = await withQuestions();
    batchOwnsChat.mockImplementation((id) => id === f.chatId);
    const nested = await f.record(f.chatId, 'first answer');
    await db
      .insertInto('question_answers')
      .values({
        source_turn_id: f.turnId,
        question_id: f.questionId!,
        follow_up_turn_id: nested,
      })
      .execute();
    await f.events.append({
      turnId: nested,
      event: { kind: 'tool_use', name: 'test', input: {} },
    });
    await f.events.append({
      turnId: nested,
      event: {
        kind: 'text',
        delta:
          "AskUserQuestion isn't available here, so I'll just ask directly — which database should I use?",
      },
    });
    const { questions } = (await f.ask('question.list', {
      chatId: f.chatId,
      includeInferred: true,
    })) as { questions: { questionId: string; inferred: boolean }[] };
    expect(questions[0]?.inferred).toBe(true);
    await expect(
      f.ask('question.answer', {
        questionId: questions[0]!.questionId,
        includeInferred: true,
        answers: [{ text: 'local' }],
      }),
    ).rejects.toThrow('denied');
    expect(confirmHandoff).toHaveBeenCalledOnce();
    expect(f.prepareTurn).not.toHaveBeenCalled();
    expect(
      await db.selectFrom('question_answers').selectAll().execute(),
    ).toHaveLength(1);
  });

  it('reports the same pending question through status and wait until answered', async () => {
    const {
      ctx,
      run,
      turnId,
      chatId,
      workspaceId,
      questionId,
      answer,
      projectId,
    } = await withQuestions();
    const status = () => run('session.status', { turnId });
    const snapshot = () =>
      sessionSnapshot(ctx as unknown as AppContext, turnId, [projectId]);
    const ids = { turnId, chatId, workspaceId };
    const pending = { ...ids, status: 'needs_input', questionId };
    await expect(status()).resolves.toEqual(pending);
    await expect(snapshot()).resolves.toMatchObject(pending);
    await answer();
    await expect(status()).resolves.toEqual({ ...ids, status: 'completed' });
    const after = await snapshot();
    expect(after.status).toBe('completed');
    expect(after).not.toHaveProperty('questionId');
  });

  it('binds structured answers to the original chat and stores one ordinary follow-up', async () => {
    const { ask, ctx, chatId, harness, questionId, answer, turnId } =
      await withQuestions();
    await expect(
      ask('question.list', { chatId }, ['no-access']),
    ).rejects.toThrow('denied');
    await expect(ask('question.list', { chatId })).resolves.toMatchObject({
      questions: [{ chatId, turnId, questionId, inferred: false }],
    });
    await expect(answer()).resolves.toEqual({ turnId: 'actual-id' });
    expect(harness.startContextTurn.mock.calls[0]?.[2]).toMatchObject({
      prompt: 'Place: Here\nWhich tests?: Smoke, Unit\nNotes?: Sprint one',
      contextId: chatId,
    });
    await expect(answer()).rejects.toThrow('conflict');
    expect(
      await pendingQuestionId(ctx as unknown as AppContext, turnId),
    ).toBeUndefined();
    await db.destroy();
    db = openDb(join(dir, 'db.sqlite'));
    expect(
      await db.selectFrom('question_answers').selectAll().execute(),
    ).toEqual([
      {
        source_turn_id: turnId,
        question_id: questionId,
        follow_up_turn_id: 'actual-id',
      },
    ]);
  });

  it('never launches a duplicate answer even when Desktop competes with CLI', async () => {
    const { ctx, workspaceId, turnId, chatId, harness, answer } =
      await withQuestions();
    const desktop = () =>
      startManualTurn(
        {
          workspaceId,
          contextId: chatId,
          questionSourceTurnId: turnId,
          prompt: 'Desktop',
          attachments: [],
        },
        ctx as unknown as AppContext,
        { push: vi.fn(), end: vi.fn(), error: vi.fn() },
      );
    const results = await Promise.allSettled([answer(), desktop(), answer()]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(harness.startContextTurn).toHaveBeenCalledOnce();
  });

  it('rejects stale answers and invalid multiplicity, choices or text before launch', async () => {
    const {
      ask,
      chatId,
      harness,
      approve,
      questionId,
      answers,
      answer,
      record,
    } = await withQuestions();
    for (const invalid of [
      answers.slice(0, 2),
      [{ choices: [0, 1] }, ...answers.slice(1)],
      [{ choices: [5] }, ...answers.slice(1)],
      [answers[0], { choices: [0, 0] }, answers[2]],
      ...[' ', 'x'.repeat(4097)].map((text) => [
        ...answers.slice(0, 2),
        { text },
      ]),
    ]) {
      await expect(
        ask('question.answer', { questionId, answers: invalid }),
      ).rejects.toThrow('invalid_input');
    }
    expect(approve).not.toHaveBeenCalled();
    approve.mockImplementationOnce(async () => {
      await record(chatId, 'newer');
      return true;
    });
    await expect(answer()).rejects.toThrow('conflict');
    expect(harness.startContextTurn).not.toHaveBeenCalled();
  });

  it('requires explicit opt-in for inferred questions and excludes security interactions', async () => {
    const { ask, record, chatId, events } = await fixture();
    const turnId = await record(chatId, 'hello');
    await events.append({
      turnId,
      event: { kind: 'tool_use', name: 'test', input: {} },
    });
    await events.append({
      turnId,
      event: {
        kind: 'text',
        delta:
          "AskUserQuestion isn't available here, so I'll just ask directly — which database should I use?",
      },
    });
    await expect(ask('question.list', { chatId })).resolves.toEqual({
      questions: [],
    });
    const list = () => ask('question.list', { chatId, includeInferred: true });
    const { questions } = (await list()) as {
      questions: { questionId: string; inferred: boolean }[];
    };
    expect(questions[0]?.inferred).toBe(true);
    await expect(
      ask('question.answer', {
        questionId: questions[0]!.questionId,
        answers: [{ text: 'local' }],
      }),
    ).rejects.toThrow('conflict');
    await expect(
      ask('question.answer', {
        questionId: questions[0]!.questionId,
        includeInferred: true,
        answers: [{ text: 'local' }],
      }),
    ).resolves.toEqual({ turnId: 'actual-id' });
    await expect(list()).resolves.toEqual({ questions: [] });
    const sensitiveTurn = await record(chatId, 'sensitive');
    for (const delta of [
      '</harness_knowledge_proposal> Please approve su',
      'do access',
    ])
      await events.append({
        turnId: sensitiveTurn,
        event: { kind: 'text', delta },
      });
    await events.append({
      turnId: sensitiveTurn,
      event: {
        kind: 'question_request',
        questions: [{ question: 'Proceed?' }],
      },
    });
    await expect(list()).resolves.toEqual({ questions: [] });
    const other = await record(chatId, 'newer');
    await events.append({
      turnId: other,
      event: {
        kind: 'question_request',
        questions: [{ question: 'Approve login?' }],
      },
    });
    await expect(list()).resolves.toEqual({ questions: [] });
    await events.append({
      turnId: other,
      event: { kind: 'permission_request', title: 'run command' },
    });
    await events.append({
      turnId: other,
      event: {
        kind: 'question_request',
        questions: [{ question: 'Which one?' }],
      },
    });
    await expect(list()).resolves.toEqual({ questions: [] });
  });
});
