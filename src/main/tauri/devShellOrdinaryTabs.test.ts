import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import type { ChatHistory, TurnStreamChunk } from '@shared/ipc';
import type { ChatContextRecord } from '@shared/models';
import { openDbAtPath, type AppDatabase } from '../db/openAtPath';
import { RESUME_PROMPT as prompt } from '@shared/sessionRecovery';
import { DevShellChatStream } from './devShellChatStream';
import { ordinarySnapshot } from './devShellChatStreamStore';
import { removeTestDirectory } from '../test-utils';
import { openOrdinaryChat } from './devShellOrdinaryChat';

const workspaceId = 'dev-workspace';
const reply = ['Development ', 'offline ', 'reply ', 'ready.'];
const streamId = (n: number) =>
  '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const message = '  A 🐙\n  test   ';

describe('ordinary conversation tabs', () => {
  let temp: string;
  let file: string;
  let db: AppDatabase;
  const emit = vi.fn();
  const verify = vi.fn(async () => {});
  let tail: Promise<void>;
  const guard = {
    withFixtureWorkspace<T>(
      id: string,
      action: (path: string, verify: () => Promise<void>) => Promise<T>,
    ) {
      expect(id).toBe(workspaceId);
      const result = tail.then(() => action(join(temp, 'development'), verify));
      tail = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    },
  };

  beforeEach(async () => {
    temp = mkdtempSync(join(tmpdir(), 'ordinary-chat-'));
    file = join(temp, 'app.db');
    db = openDbAtPath(file);
    tail = Promise.resolve();
    emit.mockClear();
    verify.mockReset().mockResolvedValue(undefined);
    await sql`INSERT INTO projects (id,name,origin_url,default_branch,repo_path,created_at,directory_name)
      VALUES ('dev-project','Tauri Development','https://invalid.example/dev-shell.git','main',${join(temp, 'repository')},100,'tauri-development')`.execute(
      db,
    );
    await sql`INSERT INTO workspaces (id,project_id,name,branch,base_branch,worktree_path,status,source_kind,source_ref,harness,created_at,is_pinned)
      VALUES ('dev-workspace','dev-project','Development','feature/tauri-dev-shell','main',${join(temp, 'development')},'idle','branch','feature/tauri-dev-shell','codex',200,1)`.execute(
      db,
    );
    vi.useFakeTimers();
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await db.destroy();
    removeTestDirectory(temp);
  });

  const open = (generation = 1) =>
    openOrdinaryChat(db, guard, emit, generation);
  const rows = async () => ({
    tabs: await db.selectFrom('chat_contexts').selectAll().execute(),
    turns: await db.selectFrom('turns').selectAll().orderBy('idx').execute(),
    events: await db
      .selectFrom('events')
      .selectAll()
      .orderBy('ts')
      .orderBy('id')
      .execute(),
    status: (
      await db
        .selectFrom('workspaces')
        .select('status')
        .where('id', '=', workspaceId)
        .executeTakeFirstOrThrow()
    ).status,
  });
  async function setup(observeResume?: (input: { prompt: string }) => void) {
    const chat = observeResume
      ? new DevShellChatStream(
          db,
          guard,
          emit,
          { stream: true, ordinary: true, observeResume },
          await ordinarySnapshot(db),
        )
      : await open();
    const load = async (owner = 'main:1') => {
      const tabs = (await chat.read(
        workspaceId,
        true,
        owner,
      )) as ChatContextRecord[];
      const history = (await chat.read(
        workspaceId,
        false,
        owner,
      )) as ChatHistory;
      return { tabs, turns: history.turns };
    };
    const { tabs } = await load();
    const selector = { workspaceId, contextId: tabs[0].id };
    const request = {
      ...selector,
      prompt: message,
      sessionId: null,
      attachments: [],
    };
    const start = (
      n: number,
      change: Partial<typeof request> = {},
      source?: string,
    ) => {
      const frames: TurnStreamChunk[] = [];
      const controller = new AbortController();
      const done = chat.start(
        'main',
        streamId(n),
        { ...request, ...change },
        controller.signal,
        (value) => frames.push(value),
        source,
      );
      const stop = (force = false) =>
        chat.interrupt(
          'main',
          {
            ...selector,
            contextId: change.contextId ?? selector.contextId,
            streamId: streamId(n),
          },
          force,
        );
      return { frames, done, stop, controller };
    };
    return { chat, start, load, request };
  }

  it('binds New to a list and history and accepts exactly one new member', async () => {
    const { chat, load, request } = await setup();
    const next = await chat.edit('chat:contexts:create', { workspaceId });
    expect(next).toMatchObject({
      label: 'Untitled',
      position: 1,
      initialSessionId: null,
    });
    const { tabs, turns } = await load();
    expect(tabs).toHaveLength(2);
    expect(tabs[0].id).toBe(request.contextId);
    expect(tabs[1]).toEqual(next);
    expect(turns).toEqual([]);
  });

  const create = 'chat:contexts:create';
  const close = 'chat:contexts:close';
  const rename = 'chat:contexts:rename';
  it('enforces eight live IDs, permits duplicate labels and appends after the largest sparse position', async () => {
    const { chat, load } = await setup();
    const label = '🐙'.repeat(64);
    for (let i = 1; i < 8; i++) {
      await chat.edit(create, { workspaceId, label, initialSessionId: null });
      await load();
    }
    const before = await rows();
    await expect(chat.edit(create, { workspaceId })).rejects.toThrow();
    expect(await rows()).toEqual(before);
    const { tabs } = await load();
    expect(tabs.slice(1).every((t) => t.label === label)).toBe(true);
    const contextId = tabs[3].id;
    await chat.edit(close, { contextId });
    await load();
    await chat.edit(create, { workspaceId });
    const current = await load();
    expect(current.tabs.map((t) => t.position)).toEqual([
      0, 1, 2, 4, 5, 6, 7, 8,
    ]);
    expect(new Set([...current.tabs.map((t) => t.id), contextId]).size).toBe(9);
    await expect(
      chat.edit(rename, { contextId, label: 'gone' }),
    ).rejects.toThrow();
  });
  it('denies non-Development, hidden, overlong, invalid Unicode, foreign and seeded inputs without writes', async () => {
    const {
      chat,
      load,
      request: { contextId },
    } = await setup();
    const before = await rows();
    const get = vi.fn(() => 'x');
    for (const value of [
      { workspaceId: 'dev-empty' },
      { workspaceId, initialSessionId: 'foreign' },
      { workspaceId, forkSession: false },
      Object.defineProperty({ workspaceId }, 'label', {
        get,
        enumerable: true,
      }),
      Object.defineProperty({ workspaceId }, 'label', {
        value: 'hidden',
        enumerable: false,
      }),
      ...[
        'x'.repeat(256) + ' ',
        'x\n',
        'x\u2028',
        'x\ud800',
        '🐙'.repeat(64) + ' ',
      ].map((label) => ({ workspaceId, label })),
    ]) {
      await load();
      await expect(chat.edit(create, value)).rejects.toThrow();
    }
    await load();
    await expect(
      chat.edit(rename, { contextId, label: '   ' }),
    ).rejects.toThrow();
    await load();
    await expect(
      chat.edit(close, { contextId: '01923456-aaaa-7abc-8bcd-0123456789ab' }),
    ).rejects.toThrow();
    expect(get).not.toHaveBeenCalled();
    expect(await rows()).toEqual(before);
  });
  it('rejects unviewed, wrong-feed, consumed and retired edits, including retirement during precommit verification', async () => {
    const {
      chat,
      load,
      request: { contextId },
    } = await setup();
    const before = await rows();
    await chat.read(workspaceId, true);
    await expect(chat.edit(create, { workspaceId })).rejects.toThrow();
    await load();
    await expect(chat.edit(close, { contextId }, 'main:2')).rejects.toThrow();
    await load();
    chat.retire('main:1');
    await expect(chat.edit(close, { contextId })).rejects.toThrow();
    await load('main:2');
    verify.mockResolvedValueOnce(undefined).mockImplementationOnce(async () => {
      chat.retire('main:2');
    });
    await expect(chat.edit(close, { contextId }, 'main:2')).rejects.toThrow();
    expect(await rows()).toEqual(before);
    await load('main:3');
    const concurrent = await Promise.allSettled([
      chat.edit(create, { workspaceId }, 'main:3'),
      chat.edit(create, { workspaceId }, 'main:3'),
    ]);
    expect(concurrent.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    await expect(chat.edit(close, { contextId }, 'main:3')).rejects.toThrow();
    expect((await load('main:3')).tabs).toHaveLength(2);
  });
  it('retains manual and automatic titles per tab and rejects competing starts, edits and sibling Stop', async () => {
    const {
      chat,
      load,
      request: { contextId: a },
      start,
    } = await setup();
    await chat.edit(create, { workspaceId });
    const b = (await load()).tabs[1].id;
    await chat.edit(rename, { contextId: a, label: '  Manual  ' });
    await load();
    const first = start(1);
    await expect(start(2, { contextId: b }).done).rejects.toThrow();
    await expect(chat.edit(close, { contextId: a })).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(500);
    chat.interrupt(
      'main',
      { workspaceId, contextId: b, streamId: streamId(1) },
      true,
    );
    await Promise.all([first.done, vi.advanceTimersByTimeAsync(10000)]);
    const saved = await load();
    expect(saved.tabs.map((t) => t.label)).toEqual(['Manual', 'Untitled']);
    expect(saved.turns[0]).toMatchObject({
      contextId: a,
      status: 'completed',
      sessionId: null,
    });
    await Promise.all([
      start(3, { contextId: b, prompt: '  B   first  ' }).done,
      vi.advanceTimersByTimeAsync(10000),
    ]);
    const after = await load();
    expect(after.tabs.map((t) => t.label)).toEqual(['Manual', 'B first']);
    expect(after.turns[0]).toEqual(saved.turns[0]);
    expect(after.turns[1].events.slice(1).map((e) => e.event)).toEqual(
      reply.map((delta) => ({ kind: 'text', delta })),
    );
    expect(emit.mock.calls.map(([, p]) => p.status)).toEqual([
      'working',
      'needs_attention',
      'idle',
      'working',
      'needs_attention',
      'idle',
    ]);
  });
  it('resumes only the selected interruption even with a later interrupted sibling and a sparse ledger', async () => {
    const observer = vi.fn();
    const {
      chat,
      load,
      request: { contextId: a },
      start,
    } = await setup(observer);
    await chat.edit(create, { workspaceId });
    const b = (await load()).tabs[1].id;
    for (const [i, contextId] of [a, b].entries()) {
      const job = start(i + 1, {
        contextId,
        prompt: i ? 'second-only' : 'first-only',
      });
      await vi.advanceTimersByTimeAsync(500);
      job.stop(i === 1);
      await Promise.all([job.done, vi.advanceTimersByTimeAsync(300)]);
      await load();
    }
    const { turns } = await load();
    expect(turns.map((t) => t.status)).toEqual(['interrupted', 'interrupted']);
    await expect(
      start(3, { contextId: a, prompt }, turns[1].id).done,
    ).rejects.toThrow();
    await load();
    await Promise.all([
      start(4, { contextId: a, prompt }, turns[0].id).done,
      vi.advanceTimersByTimeAsync(10000),
    ]);
    expect(observer).toHaveBeenCalledTimes(1);
    expect(observer.mock.calls[0][0]).toMatchObject({
      sessionId: null,
      recovered: true,
      prompt: expect.stringContaining('first-only'),
    });
    expect(observer.mock.calls[0][0].prompt).not.toContain('second-only');
    const current = await load();
    expect(current.turns.slice(0, 2)).toEqual(turns);
    expect(current.turns[2]).toMatchObject({
      contextId: a,
      status: 'completed',
      sessionId: null,
    });
    await chat.edit(close, { contextId: a });
    expect((await load()).turns).toEqual([turns[1]]);
    await Promise.all([
      start(5, { contextId: b, prompt }, turns[1].id).done,
      vi.advanceTimersByTimeAsync(10000),
    ]);
    expect(observer).toHaveBeenCalledTimes(2);
    expect(observer.mock.calls[1][0].prompt).toContain('second-only');
    expect(observer.mock.calls[1][0].prompt).not.toContain('first-only');
    expect((await load()).turns.map((t) => t.idx)).toEqual([1, 3]);
  });
});
