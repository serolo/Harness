import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import type { ChatHistory, TurnStreamChunk } from '@shared/ipc';
import type { ChatContextRecord } from '@shared/models';
import { openDbAtPath, type AppDatabase } from '../db/openAtPath';
import { EventsRepo } from '../db/repos/events';
import { removeTestDirectory } from '../test-utils';
import { openOrdinaryChat } from './devShellOrdinaryChat';

const workspaceId = 'dev-workspace';
const reply = ['Development ', 'offline ', 'reply ', 'ready.'];
const streamId = (n: number) =>
  '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const message = '  A 🐙\n  test   ';

describe('explicit Resume in ordinary Development', () => {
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
    const start = (n: number, change: object = {}, source?: string) => {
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
        chat.interrupt('main', { ...selector, streamId: streamId(n) }, force);
      return { frames, done, stop, controller };
    };
    return { chat, start, load, request };
  }

  const prompt =
    'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
  async function interrupted() {
    const fixture = await setup();
    const job = fixture.start(1);
    await vi.advanceTimersByTimeAsync(500);
    job.stop();
    await vi.advanceTimersByTimeAsync(200);
    await job.done;
    const { turns } = await fixture.load();
    expect(turns).toHaveLength(1);
    expect(turns[0]).toMatchObject({ status: 'interrupted' });
    expect(turns[0].events.map((e) => e.event)).toEqual([
      { kind: 'user_message', text: message },
      { kind: 'text', delta: reply[0] },
    ]);
    return { ...fixture, source: turns[0].id };
  }

  it('appends one explicit follow-up without altering the interrupted prompt or prefix', async () => {
    const { source, start, load, request } = await interrupted();
    const before = await rows();
    const job = start(2, { prompt }, source);
    await Promise.all([
      expect(job.done).resolves.toBeUndefined(),
      vi.advanceTimersByTimeAsync(10000),
    ]);
    const { turns } = await load();
    expect(turns).toHaveLength(2);
    expect(turns[1].id).not.toBe(source);
    expect(turns[1]).toMatchObject({
      contextId: request.contextId,
      idx: 1,
      status: 'completed',
      mode: 'default',
      sessionId: null,
    });
    expect(turns[1].events.map((e) => e.event)).toEqual([
      { kind: 'user_message', text: prompt },
      ...reply.map((delta) => ({ kind: 'text', delta })),
    ]);
    const after = await rows();
    expect(after.tabs).toEqual(before.tabs);
    expect(after.turns[0]).toEqual(before.turns[0]);
    expect(after.events.slice(0, 2)).toEqual(before.events);
    expect(after.status).toBe('idle');
  });
  it('rejects malformed selectors, hidden options and session borrowing without any writes', async () => {
    const { source, start, load } = await interrupted();
    const before = await rows();
    emit.mockClear();
    const cases = [
      { workspaceId: 'dev-empty' },
      { contextId: source },
      { sessionId: undefined },
      { sessionId: 'fixture-only-codex' },
      { mode: 'default' },
      { model: 'test' },
      { harness: 'codex' },
      { forkSession: true },
      { attachments: [{}] },
      { prompt: prompt + ' ' },
      { displayPrompt: 'test' },
      { resumeSourceTurnId: source },
    ];
    for (const [idx, change] of cases.entries()) {
      await load();
      await expect(
        start(idx + 2, { prompt, ...change }, source).done,
      ).rejects.toMatchObject({ code: 'conflict' });
    }
    expect(await rows()).toEqual(before);
    expect(emit).not.toHaveBeenCalled();
  });
  it.each([false, true])(
    'admits only the latest interruption and retires old Stop and duplicate starts (force=%s)',
    async (force) => {
      const { source, start, load, request } = await interrupted();
      const first = start(2, { prompt }, source);
      await expect(start(3, { prompt }, source).done).rejects.toThrow();
      await expect(start(4).done).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(500);
      first.stop(force);
      await vi.advanceTimersByTimeAsync(200);
      await first.done;
      await expect(start(5, { prompt }, source).done).rejects.toThrow();
      const { turns } = await load();
      expect(turns.map((t) => t.status)).toEqual([
        'interrupted',
        'interrupted',
      ]);
      expect(turns[1].events.map((e) => e.event)).toEqual([
        { kind: 'user_message', text: prompt },
        { kind: 'text', delta: reply[0] },
      ]);
      for (const [offset, stale] of [
        source,
        request.contextId,
        streamId(1),
      ].entries()) {
        await load();
        await expect(
          start(6 + offset, { prompt }, stale).done,
        ).rejects.toThrow();
      }
      await load();
      await expect(start(2, { prompt }, turns[1].id).done).rejects.toThrow();
      await load();
      const second = start(9, { prompt }, turns[1].id);
      first.stop(true);
      await Promise.all([second.done, vi.advanceTimersByTimeAsync(10000)]);
      const saved = await load();
      expect(saved.turns.map((t) => t.status)).toEqual([
        'interrupted',
        'interrupted',
        'completed',
      ]);
      expect(saved.turns.slice(0, 2)).toEqual(turns);
      await expect(
        start(10, { prompt }, saved.turns[2].id).done,
      ).rejects.toThrow();
      expect(emit.mock.calls.map(([, payload]) => payload.status)).toEqual(
        Array(3).fill(['working', 'needs_attention', 'idle']).flat(),
      );
    },
  );
  it('refuses a 33rd turn without evicting history or publishing a Resume frame', async () => {
    const { start, load, source } = await interrupted();
    let latest = source;
    for (let n = 2; n <= 32; n++) {
      const job = start(n, { prompt }, latest);
      await vi.advanceTimersByTimeAsync(500);
      job.stop();
      await Promise.all([job.done, vi.advanceTimersByTimeAsync(200)]);
      const { turns } = await load();
      expect(turns).toHaveLength(n);
      const last = turns[n - 1];
      expect(last.status).toBe('interrupted');
      latest = last.id;
    }
    const before = await rows();
    expect(before.events).toHaveLength(64);
    expect(before.tabs[0].label).toBe('A 🐙 test');
    expect(before.status).toBe('idle');
    emit.mockClear();
    const refused = start(33, { prompt }, latest);
    await Promise.all([
      expect(refused.done).rejects.toMatchObject({ code: 'conflict' }),
      vi.advanceTimersByTimeAsync(10000),
    ]);
    expect(refused.frames).toEqual([]);
    expect(emit).not.toHaveBeenCalled();
    expect(await rows()).toEqual(before);
  });
  it('rolls back a failed admission, requires a fresh view and never retries automatically', async () => {
    const { source, start, load } = await interrupted();
    const before = await rows();
    emit.mockClear();
    const append = vi
      .spyOn(EventsRepo.prototype, 'append')
      .mockRejectedValueOnce(new Error('unavailable'));
    const failed = start(2, { prompt }, source);
    await expect(failed.done).rejects.toThrow();
    expect(failed.frames).toEqual([]);
    expect(append).toHaveBeenCalledOnce();
    await expect(start(3, { prompt }, source).done).rejects.toThrow();
    await load();
    await vi.advanceTimersByTimeAsync(30000);
    expect(await rows()).toEqual(before);
    expect(emit).not.toHaveBeenCalled();
    const retry = start(4, { prompt }, source);
    await Promise.all([retry.done, vi.advanceTimersByTimeAsync(10000)]);
    expect((await load()).turns[1].status).toBe('completed');
  });
  it('rejects abort before commit and a lost checkout without touching history', async () => {
    const { source, start, load } = await interrupted();
    const before = await rows();
    const cancelled = start(2, { prompt }, source);
    cancelled.controller.abort();
    await expect(cancelled.done).rejects.toThrow();
    await load();
    verify.mockRejectedValueOnce(new Error('checkout retired'));
    await expect(start(3, { prompt }, source).done).rejects.toThrow();
    expect(await rows()).toEqual(before);
  });
});
