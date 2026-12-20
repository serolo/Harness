import { copyFileSync, existsSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import type { ChatHistory, TurnStreamChunk } from '@shared/ipc';
import type { ChatContextRecord } from '@shared/models';
import { openDbAtPath, type AppDatabase } from '../db/openAtPath';
import { RESUME_PROMPT as prompt } from '@shared/sessionRecovery';
import { removeTestDirectory } from '../test-utils';
import { openOrdinaryChat } from './devShellOrdinaryChat';
import type { DevShellChatStream } from './devShellChatStream';

const workspaceId = 'dev-workspace';
const id = (n: number) =>
  '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
describe('two ordinary Development jobs sharing disposable SQLite', () => {
  let chat: DevShellChatStream;
  let serial = 0;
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
  async function load() {
    const tabs = (await chat.read(
      workspaceId,
      true,
      'main:1',
    )) as ChatContextRecord[];
    const history = (await chat.read(
      workspaceId,
      false,
      'main:1',
      true,
    )) as ChatHistory & {
      ordinaryRevision: number;
      ordinaryChildRevision: number;
    };
    return { tabs, ...history };
  }
  async function setup(count = 3) {
    chat = await open();
    let view = await load();
    for (let i = 1; i < count; i++) {
      await chat.edit('chat:contexts:create', { workspaceId });
      view = await load();
    }
    return view;
  }
  type View = Awaited<ReturnType<typeof load>>;
  function start(
    view: View,
    position: number,
    resume = false,
    change: Record<string, unknown> = {},
    text = 'text-' + position,
  ) {
    const contextId = view.tabs[position].id;
    const latest = view.turns
      .filter((t) => t.contextId === contextId)
      .at(-1)?.id;
    const streamId = id(++serial);
    const request = {
      workspaceId,
      contextId,
      prompt: resume ? prompt : text,
      attachments: [],
      sessionId: null,
    };
    const frames: TurnStreamChunk[] = [];
    const controller = new AbortController();
    const binding = {
      contextId,
      generation: 1,
      feed: 1,
      revision: view.ordinaryRevision,
      expectedLatestTurnId: latest ?? null,
      intent: resume ? 'resume' : 'send',
      ...change,
    };
    const done = chat.start(
      'main',
      streamId,
      request,
      controller.signal,
      (value) => frames.push(value),
      resume ? latest : undefined,
      undefined,
      undefined,
      binding,
    );
    void done.catch(() => {});
    const stop = (force = false, target = contextId) =>
      chat.interrupt(
        'main',
        { workspaceId, contextId: target, streamId },
        force,
      );
    return { done, frames, controller, stop };
  }
  const statuses = () => emit.mock.calls.map(([, p]) => p.status);
  it('commits two distinct partial replies before either terminal, with one status edge each way', async () => {
    const view = await setup();
    const a = start(view, 0);
    const b = start(view, 1);
    await vi.advanceTimersByTimeAsync(500);
    const partial = await rows();
    expect(partial.turns.map((t) => t.status)).toEqual([
      'streaming',
      'streaming',
    ]);
    expect(partial.events).toHaveLength(4);
    expect(statuses()).toEqual(['working']);
    await vi.advanceTimersByTimeAsync(6000);
    await Promise.all([a.done, b.done]);
    expect(statuses()).toEqual(['working', 'needs_attention']);
    const final = await load();
    expect(
      final.turns.map((t) => [t.idx, t.contextId, t.status, t.sessionId]),
    ).toEqual(
      view.tabs.slice(0, 2).map((tab, i) => [i, tab.id, 'completed', null]),
    );
    expect(statuses()).toEqual(['working', 'needs_attention', 'idle']);
  });

  it.each([0, 1])(
    'allows job %i to complete first and keeps the sibling in control',
    async (first) => {
      const view = await setup();
      const a = start(view, first);
      await vi.advanceTimersByTimeAsync(1000);
      const b = start(view, 1 - first);
      await vi.advanceTimersByTimeAsync(4000);
      await a.done;
      const current = await rows();
      expect(current.turns.map((t) => t.status)).toEqual([
        'completed',
        'streaming',
      ]);
      expect(current.status).toBe('working');
      expect(statuses()).toEqual(['working']);
      expect(a.frames.at(-1)).toEqual({
        kind: 'event',
        event: { kind: 'turn_end' },
      });
      await vi.advanceTimersByTimeAsync(1500);
      await b.done;
      expect((await rows()).turns.map((t) => t.context_id)).toEqual([
        view.tabs[first].id,
        view.tabs[1 - first].id,
      ]);
      expect(statuses()).toEqual(['working', 'needs_attention']);
    },
  );

  it.each([false, true])(
    'targets interruption (force %s) then Resumes against the exact partial without stopping the peer',
    async (force) => {
      const view = await setup();
      const jobs = [start(view, 0), start(view, 1)];
      await vi.advanceTimersByTimeAsync(500);
      const target = force ? 1 : 0;
      const other = 1 - target;
      jobs[other].stop(true, view.tabs[target].id);
      jobs[target].stop(force);
      await vi.advanceTimersByTimeAsync(200);
      await jobs[target].done;
      const during = await load();
      expect(during.turns[target].status).toBe('interrupted');
      expect(during.turns[target].events).toHaveLength(2);
      expect(during.turns[other].status).toBe('streaming');
      expect(statuses()).toEqual(['working']);
      const resumed = start(during, target, true);
      await vi.advanceTimersByTimeAsync(500);
      expect((await rows()).turns.map((t) => t.status)).toEqual(
        target
          ? ['streaming', 'interrupted', 'streaming']
          : ['interrupted', 'streaming', 'streaming'],
      );
      await vi.advanceTimersByTimeAsync(6000);
      await Promise.all([resumed.done, jobs[other].done]);
      expect(statuses()).toEqual(['working', 'needs_attention']);
      const final = await load();
      expect(final.turns[target]).toEqual(during.turns[target]);
      expect(final.turns[other].status).toBe('completed');
      expect(final.turns[2]).toMatchObject({
        contextId: view.tabs[target].id,
        sessionId: null,
        status: 'completed',
      });
    },
  );

  it('reserves before waiting, rejects a duplicate and a third, denies crossed handles, clear and edits', async () => {
    const view = await setup(8);
    const a = start(view, 0);
    const duplicate = start(view, 0);
    const b = start(view, 1);
    const third = start(view, 2);
    await expect(duplicate.done).rejects.toThrow();
    await expect(third.done).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(500);
    const before = await rows();
    expect(before.turns.map((t) => t.context_id)).toEqual([
      view.tabs[0].id,
      view.tabs[1].id,
    ]);
    a.stop(true, view.tabs[1].id);
    b.stop(false, view.tabs[0].id);
    const contextId = view.tabs[2].id;
    await expect(
      chat.edit('chat:contexts:close', { contextId }),
    ).rejects.toThrow();
    await expect(
      chat.edit('chat:contexts:rename', { contextId, label: 'side effect' }),
    ).rejects.toThrow();
    await expect(chat.clear('chat:clear', { workspaceId })).rejects.toThrow();
    await expect(
      chat.clear('chat:clearContext', { workspaceId, contextId }),
    ).rejects.toThrow();
    expect(await rows()).toEqual(before);
    await vi.advanceTimersByTimeAsync(6000);
    await Promise.all([a.done, b.done]);
    expect((await rows()).turns.map((t) => t.status)).toEqual([
      'completed',
      'completed',
    ]);
    const replay = start(view, 2);
    await vi.advanceTimersByTimeAsync(6000);
    await expect(replay.done).rejects.toThrow();
  });

  it.each([
    'contextId',
    'generation',
    'revision',
    'feed',
    'intent',
    'expectedLatestTurnId',
    'extra',
  ])('rejects compromised %s before spending a turn', async (field) => {
    const view = await setup();
    const before = await rows();
    const rejected = start(view, 0, false, {
      [field]:
        (
          {
            contextId: view.tabs[1].id,
            intent: 'resume',
            expectedLatestTurnId: id(100),
          } as Record<string, unknown>
        )[field] ?? 999,
    });
    await vi.advanceTimersByTimeAsync(6000);
    await expect(rejected.done).rejects.toThrow();
    expect(await rows()).toEqual(before);
    expect(statuses()).toEqual([]);
  });

  it.each(['turns', 'events'])(
    'reserves the last available slot against retained %s before committing the first admission',
    async (budget) => {
      let view = await setup();
      const n = budget === 'turns' ? 31 : 24;
      for (let i = 0; i < n; i++) {
        const job = start(view, 2);
        await vi.advanceTimersByTimeAsync(500);
        if (budget === 'turns') job.stop();
        await vi.advanceTimersByTimeAsync(6000);
        await job.done;
        view = await load();
      }
      await chat.clear('chat:clear', { workspaceId });
      await load();
      await chat.edit('chat:contexts:close', { contextId: view.tabs[2].id });
      view = await load();
      expect(view.turns).toEqual([]);
      emit.mockClear();
      const a = start(view, 0);
      const b = start(view, 1);
      await vi.advanceTimersByTimeAsync(6000);
      await a.done;
      await expect(b.done).rejects.toThrow();
      const saved = await rows();
      expect(saved.turns).toHaveLength(n + 1);
      expect(
        saved.turns
          .slice(0, n)
          .every((t) => t.reverted_at !== null && t.context_id === null),
      ).toBe(true);
      expect(saved.turns[n].status).toBe('completed');
      expect(statuses()).toEqual(['working', 'needs_attention']);
    },
  );

  it.each([0, 1, 2])(
    'reconciles %i live rows once after a restart at the committed boundary',
    async (live) => {
      const view = await setup();
      const a = start(view, 0);
      await vi.advanceTimersByTimeAsync(1000);
      const b = start(view, 1);
      await vi.advanceTimersByTimeAsync([6000, 4000, 500][live]);
      await tail;
      const before = await rows();
      expect(before.turns).toHaveLength(2);
      expect(before.turns.filter((t) => t.status === 'streaming')).toHaveLength(
        live,
      );
      const copy = join(temp, 'copy.db');
      copyFileSync(file, copy);
      if (existsSync(file + '-wal')) copyFileSync(file + '-wal', copy + '-wal');
      await vi.advanceTimersByTimeAsync(6000);
      await Promise.all([a.done, b.done]);
      await db.destroy();
      db = openDbAtPath(copy);
      emit.mockClear();
      chat = await open(2);
      const settled = await rows();
      expect(settled.events).toEqual(before.events);
      expect(settled.tabs).toEqual(before.tabs);
      expect(settled.status).toBe('needs_attention');
      expect(settled.turns.map((t) => t.status)).toEqual(
        before.turns.map((t) =>
          t.status === 'streaming' ? 'interrupted' : 'completed',
        ),
      );
      chat = await open(2);
      expect(await rows()).toEqual(settled);
      expect(statuses()).toEqual([]);
      const current = await load();
      expect(current.turns.map((t) => t.id)).toEqual(
        before.turns.map((t) => t.id),
      );
      const replay = start(view, 2);
      await vi.advanceTimersByTimeAsync(6000);
      await expect(replay.done).rejects.toThrow();
    },
  );
  it.each([true, false])(
    'serializes the fork claim independently of the ordinary insertion (child first %s)',
    async (childFirst) => {
      await setup(1);
      const source = await chat.example({ workspaceId }, 'main:1');
      const turn = (await load()).turns.find((t) => t.contextId === source.id)!;
      const child = await chat.fork({ workspaceId, turnId: turn.id }, 'main:1');
      const contextId = child.id;
      const view = await load();
      const first = () =>
        chat.start(
          'main',
          id(++serial),
          {
            workspaceId,
            contextId,
            sessionId: null,
            attachments: [],
            prompt: 'child',
          },
          new AbortController().signal,
          vi.fn(),
          undefined,
          undefined,
          {
            contextId,
            sourceTurnId: turn.id,
            intent: 'first',
            expectedLatestTurnId: null,
            feed: 1,
            generation: 1,
            revision: view.ordinaryChildRevision,
          },
        );
      const ordinary = view.tabs[0].id;
      const commits = vi.fn();
      chat.bindOrdinaryCommits(commits);
      const a = childFirst ? first() : start(view, 0).done;
      const b = childFirst ? start(view, 0).done : first();
      await vi.advanceTimersByTimeAsync(500);
      const partial = await rows();
      await vi.advanceTimersByTimeAsync(6000);
      await Promise.all([a, b]);
      // Both clicks share a read. Even when the child claims first, the
      // ordinary insert is already queued before the child's separate insert.
      expect(
        partial.turns
          .slice(1)
          .map((t) => [t.idx, t.context_id, t.session_id, t.status]),
      ).toEqual([
        [1, ordinary, null, 'streaming'],
        [
          2,
          contextId,
          expect.stringMatching(/^child49-[a-f0-9]{64}$/),
          'streaming',
        ],
      ]);
      const [, peer, branch] = partial.turns;
      expect(branch.session_id).not.toBe(turn.sessionId);
      expect(partial.status).toBe('working');
      expect(
        partial.events
          .filter((e) => e.turn_id !== turn.id)
          .map((e) => [e.turn_id, e.kind]),
      ).toEqual([
        [peer.id, 'user_message'],
        [branch.id, 'user_message'],
        [peer.id, 'text'],
        [branch.id, 'text'],
      ]);
      const claim = {
        ordinaryCommit: 'claim',
        contextId,
        sourceTurnId: turn.id,
      };
      const admit = {
        ordinaryCommit: 'admit',
        contextId: ordinary,
        turnId: peer.id,
      };
      expect(commits.mock.calls.map(([, payload]) => payload)).toEqual([
        ...(childFirst ? [claim, admit] : [admit, claim]),
        { ordinaryCommit: 'admit', contextId, turnId: branch.id },
        { ordinaryCommit: 'capture', contextId, turnId: branch.id },
        { ordinaryCommit: 'settle', contextId: ordinary, turnId: peer.id },
        { ordinaryCommit: 'settle', contextId, turnId: branch.id },
      ]);
      const saved = await rows();
      expect(saved.turns.slice(1)).toEqual(
        [peer, branch].map((t) => ({
          ...t,
          status: 'completed',
          ended_at: expect.any(Number),
        })),
      );
      expect(saved.tabs.find((t) => t.id === contextId)).toMatchObject({
        fork_session: 0,
        initial_session_id: null,
        initial_harness: null,
        initial_model: null,
      });
      expect(statuses()).toEqual(['working', 'needs_attention']);
      const final = await load();
      expect(final.turns[0]).toEqual(turn);
      expect(
        final.turns.slice(1).map((t) => t.events.map((e) => e.event)),
      ).toEqual(
        ['text-0', 'child'].map((text) => [
          { kind: 'user_message', text },
          ...['Development ', 'offline ', 'reply ', 'ready.'].map((delta) => ({
            kind: 'text',
            delta,
          })),
        ]),
      );
    },
  );

  it('reserves both pending escaped UTF-8 envelopes against original-width, hidden byte history', async () => {
    let view = await setup();
    const text = '"'.repeat(1020) + '🐙';
    expect(Buffer.byteLength(text)).toBe(1024);
    const cost = Buffer.byteLength(JSON.stringify(text)) + 2560;
    const occupied = () =>
      Buffer.byteLength(JSON.stringify({ turns: view.turns })) + 128;
    while (occupied() + 2 * cost <= 65536) {
      const completed = start(view, 2, false, {}, text);
      await vi.advanceTimersByTimeAsync(6000);
      await completed.done;
      view = await load();
    }
    expect(occupied() + cost).toBeLessThanOrEqual(65536);
    expect(occupied() + 2 * cost).toBeGreaterThan(65536);
    expect(view.turns.length + 2).toBeLessThanOrEqual(32);
    expect(view.turns.flatMap((t) => t.events).length + 12).toBeLessThanOrEqual(
      128,
    );
    const retained = view.turns.length;
    await chat.clear('chat:clear', { workspaceId });
    await load();
    await chat.edit('chat:contexts:close', { contextId: view.tabs[2].id });
    view = await load();
    expect(view.turns).toEqual([]);
    emit.mockClear();
    // Hold the checkout guard closed to distinguish reservation from a
    // post-insert quota check. The second job must fail while neither has written.
    let release!: () => void;
    tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    const a = start(view, 0, false, {}, text);
    const b = start(view, 1, false, {}, text);
    try {
      await expect(b.done).rejects.toThrow();
      expect((await rows()).turns).toHaveLength(retained);
    } finally {
      release();
    }
    await vi.advanceTimersByTimeAsync(6000);
    await a.done;
    expect(statuses()).toEqual(['working', 'needs_attention']);
    expect((await rows()).turns.at(-1)).toMatchObject({
      idx: retained,
      status: 'completed',
      context_id: view.tabs[0].id,
    });
  });

  it.each([0, 1])(
    'detaches confirmed owner %i only after exact terminal readback and preserves the running sibling',
    async (target) => {
      const view = await setup();
      const jobs = [start(view, 0), start(view, 1)];
      const sibling = 1 - target;
      await vi.advanceTimersByTimeAsync(500);
      const partial = await rows();
      const contextId = view.tabs[target].id;
      const run = partial.turns[target].id;
      const close = (ordinaryCloseTurnId: string, tab = contextId) =>
        chat.edit('chat:contexts:close', {
          contextId: tab,
          ordinaryCloseTurnId,
        });
      await expect(close(run)).rejects.toThrow();
      jobs[target].stop(true);
      await vi.advanceTimersByTimeAsync(100);
      await jobs[target].done;
      await expect(close(run)).rejects.toThrow();
      const confirmed = await load();
      expect(confirmed.turns[target]).toMatchObject({
        id: run,
        status: 'interrupted',
      });
      const before = await rows();
      await expect(close(run, view.tabs[2].id)).rejects.toThrow();
      await expect(close(confirmed.turns[sibling].id)).rejects.toThrow();
      await expect(close(id(987))).rejects.toThrow();
      await expect(
        chat.edit('chat:contexts:close', { contextId }),
      ).rejects.toThrow();
      expect(await rows()).toEqual(before);
      await close(run);
      await expect(close(run)).rejects.toThrow();
      const after = await rows();
      expect(after.status).toBe('working');
      expect(after.turns[target]).toEqual({
        ...before.turns[target],
        context_id: null,
      });
      expect(after.turns[sibling]).toEqual(before.turns[sibling]);
      expect(after.events).toEqual(before.events);
      expect(after.tabs.some((t) => t.id === contextId)).toBe(false);
      expect(statuses()).toEqual(['working']);
      await vi.advanceTimersByTimeAsync(6000);
      await jobs[sibling].done;
      expect(statuses()).toEqual(['working', 'needs_attention']);
      const visible = (await load()).turns;
      expect(visible).toHaveLength(1);
      expect(visible[0]).toMatchObject({
        contextId: view.tabs[sibling].id,
        idx: sibling,
        status: 'completed',
      });
    },
  );

  it.each([0, 1])(
    'settles both interrupts in one tick, job %i first, emitting the final edge exactly once',
    async (first) => {
      const view = await setup();
      const jobs = [start(view, 0), start(view, 1)];
      await vi.advanceTimersByTimeAsync(500);
      const partial = await rows();
      jobs[first].stop(false);
      jobs[1 - first].stop(true);
      await vi.advanceTimersByTimeAsync(100);
      await Promise.all(jobs.map((j) => j.done));
      const final = await rows();
      expect(final.turns.map((t) => t.status)).toEqual([
        'interrupted',
        'interrupted',
      ]);
      expect(final.events).toEqual(partial.events);
      expect(final.status).toBe('needs_attention');
      expect(statuses()).toEqual(['working', 'needs_attention']);
    },
  );
});
