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
import { TurnsRepo } from '../db/repos/turns';
import { EventsRepo } from '../db/repos/events';
import { ChatContextsRepo } from '../db/repos/chatContexts';
import { TurnRecorder } from '../harness/turns';
import { removeTestDirectory } from '../test-utils';
import { startManualTurn } from '../harness/startManualTurn';
import { createChatOperations } from './chats';

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getName: () => 'test',
    getVersion: () => '0',
    getPath: () => '/tmp',
  },
  dialog: {},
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
    return {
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
  it('never crosses project boundaries or exposes scheduler turns', async () => {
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
});
