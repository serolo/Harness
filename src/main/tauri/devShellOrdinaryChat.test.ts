import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import type { ChatHistory, TurnStreamChunk } from '@shared/ipc';
import type { ChatContextRecord } from '@shared/models';
import { openDbAtPath, type AppDatabase } from '../db/openAtPath';
import { EventsRepo } from '../db/repos/events';
import { TurnsRepo } from '../db/repos/turns';
import { removeTestDirectory } from '../test-utils';
import { openOrdinaryChat } from './devShellOrdinaryChat';

const workspaceId = 'dev-workspace';
const reply = ['Development ', 'offline ', 'reply ', 'ready.'];
const streamId = (n: number) =>
  '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const message = '  A 🐙\n  test   ';

describe('ordinary Development chat on a disposable migrated SQLite file', () => {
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
  async function setup() {
    const chat = await open();
    const load = async () => {
      const tabs = (await chat.read(workspaceId, true)) as ChatContextRecord[];
      const history = (await chat.read(workspaceId, false)) as ChatHistory;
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
    const start = (n: number, change: object = {}) => {
      const frames: TurnStreamChunk[] = [];
      const controller = new AbortController();
      const done = chat.start(
        'main',
        streamId(n),
        { ...request, ...change },
        controller.signal,
        (value) => frames.push(value),
      );
      const stop = (force = false) =>
        chat.interrupt('main', { ...selector, streamId: streamId(n) }, force);
      return { frames, done, stop, controller };
    };
    return { chat, start, load, request };
  }

  it('bootstraps once, requires list then history and denies sibling workspace reads', async () => {
    const chat = await open();
    await expect(chat.read(workspaceId, false)).rejects.toThrow();
    for (const id of ['dev-empty', 'other'])
      await expect(chat.read(id, true)).rejects.toThrow();
    const [a, b] = await Promise.all([
      chat.read(workspaceId, true),
      chat.read(workspaceId, true),
    ]);
    expect(a).toEqual([
      {
        id: expect.any(String),
        workspaceId,
        label: 'Untitled',
        position: 0,
        createdAt: expect.any(Number),
        initialSessionId: null,
        forkSession: false,
        initialHarness: null,
        initialModel: null,
      },
    ]);
    expect(b).toEqual(a);
    expect(await chat.read(workspaceId, false)).toEqual({ turns: [] });
    expect((await rows()).tabs).toHaveLength(1);
    expect(emit).not.toHaveBeenCalled();
  });

  it('commits the prompt and ordered prefix, reuses the tab after stop and ignores stale cancellation', async () => {
    const { start, request, load } = await setup();
    const a = start(1);
    await expect(Promise.resolve().then(() => start(2).done)).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(500);
    const busy = await rows();
    expect(busy.tabs[0]).toMatchObject({
      label: 'A 🐙 test',
      id: request.contextId,
    });
    expect(busy.turns).toHaveLength(1);
    expect(busy.turns[0]).toMatchObject({
      status: 'streaming',
      context_id: request.contextId,
      session_id: null,
    });
    expect(busy.events.map((row) => JSON.parse(row.payload_json))).toEqual([
      { kind: 'user_message', text: message },
      { kind: 'text', delta: reply[0] },
    ]);
    expect(busy.status).toBe('working');
    a.stop();
    await vi.advanceTimersByTimeAsync(200);
    await a.done;
    expect((await rows()).status).toBe('needs_attention');
    expect((await load()).turns[0].status).toBe('interrupted');
    expect((await rows()).status).toBe('idle');
    const b = start(3, { prompt: '🙂'.repeat(256) });
    a.stop(true);
    await vi.advanceTimersByTimeAsync(10000);
    await b.done;
    expect(b.frames).toEqual([
      {
        kind: 'started',
        mode: 'default',
        sessionId: '',
        turnId: expect.any(String),
      },
      ...reply.map((delta) => ({
        kind: 'event',
        event: { kind: 'text', delta },
      })),
      { kind: 'event', event: { kind: 'turn_end' } },
    ]);
    const saved = await load();
    expect(
      saved.turns.map((t) => [t.status, t.contextId, t.events.length]),
    ).toEqual([
      ['interrupted', request.contextId, 2],
      ['completed', request.contextId, 5],
    ]);
    expect(saved.tabs[0].label).toBe('A 🐙 test');
    expect(emit.mock.calls.map(([, event]) => event.status)).toEqual([
      'working',
      'needs_attention',
      'idle',
      'working',
      'needs_attention',
      'idle',
    ]);
    await db.destroy();
    db = openDbAtPath(file);
    const restarted = await open(2);
    expect(await restarted.read(workspaceId, true)).toEqual(saved.tabs);
    expect(await restarted.read(workspaceId, false)).toEqual({
      turns: saved.turns,
    });
  });
  it('does not authorize the next start from an old view or reused stream ID', async () => {
    const { start, load } = await setup();
    const first = start(1);
    await vi.advanceTimersByTimeAsync(10000);
    await first.done;
    await expect(Promise.resolve().then(() => start(2).done)).rejects.toThrow();
    await load();
    await expect(Promise.resolve().then(() => start(1).done)).rejects.toThrow();
    expect((await rows()).turns).toHaveLength(1);
  });
  it('rejects forged selectors, extra options and malformed Unicode without writing', async () => {
    const { start, load } = await setup();
    const before = await rows();
    const changes = [
      { workspaceId: 'dev-empty' },
      { contextId: 'other' },
      { sessionId: undefined },
      { sessionId: 'resume' },
      { attachments: [{}] },
      { forkSession: true },
      { harness: 'codex' },
      { model: 'other' },
      { mode: 'default' },
      ...['🙂'.repeat(257), '\uFEFF', '\u0000', 'a\rb', '\ud800', '\n  '].map(
        (prompt) => ({ prompt }),
      ),
    ];
    for (const [i, change] of changes.entries()) {
      await load();
      await expect(
        Promise.resolve().then(() => start(i, change).done),
      ).rejects.toThrow();
    }
    expect(await rows()).toEqual(before);
    expect(emit).not.toHaveBeenCalled();
  });
  it('rolls back tab title, turn and status together if saving the prompt fails', async () => {
    const { start } = await setup();
    const before = await rows();
    vi.spyOn(EventsRepo.prototype, 'append').mockRejectedValueOnce(
      new Error('injected'),
    );
    const job = start(1);
    await expect(job.done).rejects.toThrow();
    expect(job.frames).toEqual([]);
    expect(await rows()).toEqual(before);
    expect(emit).not.toHaveBeenCalled();
  });
  it('reconciles only verified interrupted state at boot and refuses hidden metadata before any repair', async () => {
    const { start } = await setup();
    const job = start(1);
    await vi.advanceTimersByTimeAsync(500);
    job.stop(true);
    await vi.advanceTimersByTimeAsync(100);
    await job.done;
    await sql`UPDATE turns SET ended_at=NULL,status='streaming',model='foreign'`.execute(
      db,
    );
    await sql`UPDATE workspaces SET status='working'`.execute(db);
    const reconcile = vi.spyOn(
      TurnsRepo.prototype,
      'reconcileInterruptedChats',
    );
    const corrupt = await rows();
    await expect(open(2)).rejects.toThrow();
    expect(reconcile).not.toHaveBeenCalled();
    expect(await rows()).toEqual(corrupt);
    await sql`UPDATE turns SET model=NULL`.execute(db);
    await open(2);
    expect(reconcile).toHaveBeenCalledOnce();
    const result = await rows();
    expect(result.events).toEqual(corrupt.events);
    expect(result.turns).toHaveLength(1);
    expect(result.turns[0].status).toBe('interrupted');
    expect(result.status).not.toBe('working');
  });
});
