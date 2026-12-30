import { ordinarySnapshot } from './devShellChatStreamStore';
import { ChatContextsRepo } from '../db/repos/chatContexts';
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
import { DevShellChatStream, type StreamOptions } from './devShellChatStream';

const workspaceId = 'dev-workspace';
const id = (n: number) =>
  '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
describe('mixed ordinary and established child jobs in disposable SQLite', () => {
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
    temp = mkdtempSync(join(tmpdir(), 'mixed-chat-'));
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
  type View = Awaited<ReturnType<typeof load>>;
  type Kind = 'ordinary' | 'first' | 'child';
  function start(
    view: View,
    contextId: string,
    kind: Kind,
    {
      resume = false,
      generation = 1,
      text = kind + ' input',
      patch = {},
    }: {
      resume?: boolean;
      generation?: number;
      text?: string;
      patch?: Record<string, unknown>;
    } = {},
  ) {
    const latest = view.turns
      .filter((t) => t.contextId === contextId)
      .at(-1)?.id;
    const binding = {
      contextId,
      generation,
      feed: 1,
      revision:
        kind === 'ordinary'
          ? view.ordinaryRevision
          : view.ordinaryChildRevision,
      expectedLatestTurnId: latest ?? null,
      intent: kind === 'first' ? 'first' : resume ? 'resume' : 'send',
      ...(kind === 'ordinary'
        ? {}
        : { sourceTurnId: kind === 'first' ? view.turns[0].id : null }),
      ...patch,
    };
    const frames: TurnStreamChunk[] = [];
    const controller = new AbortController();
    const streamId = id(++serial);
    const done = chat.start(
      'main',
      streamId,
      {
        workspaceId,
        contextId,
        prompt: resume ? prompt : text,
        attachments: [],
        sessionId: null,
      },
      controller.signal,
      (value) => frames.push(value),
      resume ? latest : undefined,
      undefined,
      kind === 'ordinary' ? undefined : binding,
      kind === 'ordinary' ? binding : undefined,
    );
    void done.catch(() => {});
    const stop = (force = false, target = contextId) =>
      chat.interrupt(
        'main',
        { workspaceId, contextId: target, streamId },
        force,
      );
    return { done, stop, frames, controller };
  }
  const advance = (ms = 6000) => vi.advanceTimersByTimeAsync(ms);
  const statuses = () => emit.mock.calls.map(([, p]) => p.status);
  async function seed() {
    chat = await open();
    const ordinary = (await load()).tabs[0].id;
    const source = await chat.example({ workspaceId }, 'main:1');
    const target = { workspaceId, turnId: (await load()).turns[0].id };
    const child = (await chat.fork(target, 'main:1')).id;
    const first = start(await load(), child, 'first');
    await advance();
    await first.done;
    const view = await load();
    expect(view.turns[1].sessionId).toMatch(/^child49-/);
    emit.mockClear();
    return { view, ordinary, child, source: source.id, target };
  }

  it.each([true, false])(
    'commits distinct simultaneous partial replies with one established handle (child first %s)',
    async (childFirst) => {
      const { view, ordinary, child } = await seed();
      const before = await rows();
      const normal = () => start(view, ordinary, 'ordinary');
      const branch = () => start(view, child, 'child');
      const jobs = childFirst ? [branch(), normal()] : [normal(), branch()];
      await advance(500);
      const overlap = await rows();
      const expected = childFirst ? [child, ordinary] : [ordinary, child];
      await advance();
      const results = await Promise.allSettled(jobs.map((j) => j.done));
      expect(
        overlap.turns.slice(2).map((t) => [t.context_id, t.status]),
      ).toEqual(expected.map((c) => [c, 'streaming']));
      expect(results.map((t) => t.status)).toEqual(['fulfilled', 'fulfilled']);
      expect(overlap.turns.slice(0, 2)).toEqual(before.turns);
      expect(overlap.status).toBe('working');
      for (const [i, t] of overlap.turns.slice(2).entries()) {
        expect(t.idx).toBe(i + 2);
        expect(t.session_id).toBe(
          t.context_id === child ? before.turns[1].session_id : null,
        );
        expect(
          overlap.events.filter((e) => e.turn_id === t.id).map((e) => e.kind),
        ).toEqual(['user_message', 'text']);
        expect(jobs[i].frames[0]).toMatchObject({
          kind: 'started',
          turnId: t.id,
          sessionId: '',
        });
      }
      expect(statuses()).toEqual(['working', 'needs_attention']);
      const saved = await load();
      expect(saved.turns.slice(2).map((t) => t.status)).toEqual([
        'completed',
        'completed',
      ]);
      expect(statuses()).toEqual(['working', 'needs_attention', 'idle']);
    },
  );

  async function inject(options: StreamOptions) {
    chat = new DevShellChatStream(
      db,
      guard,
      emit,
      { ordinary: true, stream: true, ...options },
      await ordinarySnapshot(db),
    );
    return load();
  }
  async function finish(...jobs: ReturnType<typeof start>[]) {
    await advance();
    await Promise.all(jobs.map((job) => job.done));
  }
  function copyCrash() {
    const copy = join(temp, 'crash.db');
    copyFileSync(file, copy);
    if (existsSync(file + '-wal')) copyFileSync(file + '-wal', copy + '-wal');
    return copy;
  }
  async function recover(copy: string) {
    await db.destroy();
    db = openDbAtPath(copy);
    emit.mockClear();
    chat = await open(2);
    const after = await rows();
    for (let i = 0; i < 2; i++) {
      await db.destroy();
      db = openDbAtPath(copy);
      chat = await open(2);
      expect(await rows()).toEqual(after);
    }
    expect(statuses()).toEqual([]);
    return after;
  }

  it('captures the earlier child only after another insertion and a mid-capture read, with exclusive recovery on pre-capture crash', async () => {
    const { child, ordinary } = await seed();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let blocked = false;
    const view = await inject({
      streamBarrier: async (phase) => {
        if (phase === 'child-admitted') {
          blocked = true;
          await gate;
        }
      },
    });
    const branch = start(view, child, 'child');
    await advance(1);
    expect(blocked).toBe(true);
    expect(branch.frames).toEqual([]);
    const normal = start(view, ordinary, 'ordinary');
    const crash = await (async () => {
      try {
        await advance(500);
        const during = await load();
        expect(
          during.turns
            .slice(2)
            .map((t) => [t.contextId, t.status, t.sessionId, t.harness]),
        ).toEqual([
          [child, 'streaming', null, 'codex'],
          [ordinary, 'streaming', null, null],
        ]);
        expect(during.turns[2].events).toHaveLength(1);
        expect(during.turns[3].events).toHaveLength(2);
        return { copy: copyCrash(), turnId: during.turns[2].id };
      } finally {
        release();
      }
    })();
    await finish(branch, normal);
    const result = await rows();
    const marker = view.turns[1].sessionId;
    expect(result.turns[2]).toMatchObject({
      id: crash.turnId,
      idx: 2,
      context_id: child,
      session_id: marker,
      status: 'completed',
    });
    expect(result.turns[3]).toMatchObject({
      context_id: ordinary,
      session_id: null,
      harness: null,
      status: 'completed',
    });
    expect(branch.frames[0]).toMatchObject({
      kind: 'started',
      turnId: crash.turnId,
      sessionId: '',
    });
    const saved = await recover(crash.copy);
    expect(saved.turns[2]).toMatchObject({
      id: crash.turnId,
      status: 'interrupted',
      session_id: null,
      harness: 'codex',
    });
    expect(saved.turns[3].status).toBe('interrupted');
    const recoveryView = await load();
    const options = { generation: 2, resume: true };
    const resumed = start(recoveryView, ordinary, 'ordinary', options);
    const denied = start(recoveryView, child, 'child', options);
    await finish(resumed);
    await expect(denied.done).rejects.toMatchObject({ code: 'conflict' });
    const reconstruct = start(await load(), child, 'child', options);
    await finish(reconstruct);
    expect((await rows()).turns.at(-1)).toMatchObject({
      context_id: child,
      session_id: marker,
      status: 'completed',
    });
  });

  it('cold-opens two committed partials repeatedly and resumes in reverse order without a second claim', async () => {
    const claim = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
    const { view, child, ordinary } = await seed();
    const a = start(view, ordinary, 'ordinary');
    const b = start(view, child, 'child');
    await advance(500);
    await tail;
    const before = await rows();
    const copy = copyCrash();
    await finish(a, b);
    const recovered = await recover(copy);
    expect(recovered.events).toEqual(before.events);
    expect(recovered.tabs).toEqual(before.tabs);
    expect(recovered.status).toBe('needs_attention');
    expect(recovered.turns.slice(0, 2)).toEqual(before.turns.slice(0, 2));
    expect(recovered.turns.slice(2)).toEqual(
      before.turns.slice(2).map((t) => ({
        ...t,
        status: 'interrupted',
        ended_at: expect.any(Number),
      })),
    );
    const next = await load();
    emit.mockClear();
    const options = { generation: 2, resume: true };
    await expect(
      start(next, child, 'child', { resume: true }).done,
    ).rejects.toMatchObject({ code: 'conflict' });
    const c = start(next, child, 'child', options);
    const d = start(next, ordinary, 'ordinary', options);
    await advance(500);
    expect((await rows()).turns.slice(4).map((t) => t.status)).toEqual([
      'streaming',
      'streaming',
    ]);
    await finish(c, d);
    const final = await rows();
    expect(final.turns.slice(0, 4)).toEqual(recovered.turns);
    expect(
      final.turns
        .slice(4)
        .map((t) => [t.idx, t.context_id, t.session_id, t.status]),
    ).toEqual([
      [4, child, view.turns[1].sessionId, 'completed'],
      [5, ordinary, null, 'completed'],
    ]);
    expect(statuses()).toEqual(['working', 'needs_attention']);
    expect(claim).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])(
    'supports staggered busy reads and settlement, child first %s',
    async (childFirst) => {
      const { view, child, ordinary } = await seed();
      const first = childFirst
        ? start(view, child, 'child')
        : start(view, ordinary, 'ordinary');
      await advance(1000);
      const next = await load();
      await expect(
        (childFirst
          ? start(view, ordinary, 'ordinary')
          : start(view, child, 'child')
        ).done,
      ).rejects.toMatchObject({ code: 'conflict' });
      const second = childFirst
        ? start(next, ordinary, 'ordinary')
        : start(next, child, 'child');
      await advance(4000);
      await first.done;
      const during = await load();
      expect(during.turns.slice(2).map((t) => [t.contextId, t.status])).toEqual(
        [
          [childFirst ? child : ordinary, 'completed'],
          [childFirst ? ordinary : child, 'streaming'],
        ],
      );
      expect(statuses()).toEqual(['working']);
      await finish(second);
      expect(statuses()).toEqual(['working', 'needs_attention']);
    },
  );

  it.each([
    { role: 'child', force: false },
    { role: 'ordinary', force: false },
    { role: 'child', force: true },
    { role: 'ordinary', force: true },
  ] as const)(
    'targets only $role (force $force) and explicitly resumes during sibling progress',
    async ({ role, force }) => {
      const { child, ordinary } = await seed();
      const observeFork = vi.fn();
      const observeResume = vi.fn();
      const view = await inject({ observeFork, observeResume });
      const jobs = {
        ordinary: start(view, ordinary, 'ordinary'),
        child: start(view, child, 'child'),
      };
      await advance(500);
      const owner = role === 'child' ? child : ordinary;
      const peer = role === 'child' ? ordinary : child;
      jobs[role].stop(force, peer);
      jobs[role].stop(force);
      await advance(100);
      await jobs[role].done;
      const during = await load();
      const previous = during.turns.slice(2).find((t) => t.contextId === owner);
      expect(previous).toMatchObject({ status: 'interrupted' });
      expect(previous?.events).toHaveLength(2);
      expect(
        during.turns.slice(2).find((t) => t.contextId === peer)?.status,
      ).toBe('streaming');
      const resume = start(during, owner, role, { resume: true });
      await advance(500);
      expect(
        (await rows()).turns.filter((t) => t.status === 'streaming'),
      ).toHaveLength(2);
      expect(statuses()).toEqual(['working']);
      jobs[role].stop(true);
      await finish(...Object.values(jobs), resume);
      const final = await load();
      expect(final.turns.slice(2)).toContainEqual(previous);
      expect(final.turns[4]).toMatchObject({
        contextId: owner,
        status: 'completed',
        sessionId: role === 'child' ? view.turns[1].sessionId : null,
      });
      expect(statuses()).toEqual(['working', 'needs_attention', 'idle']);
      if (role === 'child') {
        expect(observeFork).toHaveBeenLastCalledWith(
          expect.objectContaining({
            prompt,
            sessionId: view.turns[1].sessionId,
            forkSession: false,
            recovered: false,
          }),
        );
      } else {
        expect(observeResume).toHaveBeenCalledWith(
          expect.objectContaining({ sessionId: null }),
        );
        expect(observeResume.mock.calls[0][0].prompt).not.toContain(
          'child input',
        );
      }
    },
  );

  it.each(['ordinary', 'child'] as const)(
    'detaches only %s on confirmed close and preserves saved sibling state',
    async (role) => {
      const { view, child, ordinary } = await seed();
      const jobs = {
        ordinary: start(view, ordinary, 'ordinary'),
        child: start(view, child, 'child'),
      };
      await advance(500);
      const index = role === 'ordinary' ? 2 : 3;
      const target = role === 'ordinary' ? ordinary : child;
      const close = (ordinaryCloseTurnId: string) =>
        chat.edit('chat:contexts:close', {
          contextId: target,
          ordinaryCloseTurnId,
        });
      const partial = (await rows()).turns;
      expect(partial.slice(2).map((t) => t.status)).toEqual([
        'streaming',
        'streaming',
      ]);
      const turn = partial[index].id;
      await expect(close(turn)).rejects.toThrow();
      jobs[role].stop(true);
      await advance(100);
      await jobs[role].done;
      await expect(close(turn)).rejects.toThrow();
      const read = await load();
      expect(read.turns[index].status).toBe('interrupted');
      await expect(close(read.turns[5 - index].id)).rejects.toThrow();
      const before = await rows();
      await close(turn);
      await expect(close(turn)).rejects.toThrow();
      const after = await rows();
      expect(after.turns).toEqual(
        before.turns.map((t) =>
          t.context_id === target ? { ...t, context_id: null } : t,
        ),
      );
      expect(after.events).toEqual(before.events);
      expect(statuses()).toEqual(['working']);
      await finish(...Object.values(jobs));
      expect((await rows()).turns[5 - index].status).toBe('completed');
      expect(statuses()).toEqual(['working', 'needs_attention']);
      expect((await load()).turns.every((t) => t.contextId !== target)).toBe(
        true,
      );
    },
  );
  it.each(['clear', 'close'])(
    'continues the established child after source %s and rejects a duplicate and third owner',
    async (action) => {
      const { source, ordinary, child } = await seed();
      await chat.edit('chat:contexts:create', { workspaceId });
      const third = (await load()).tabs.at(-1)!.id;
      if (action === 'clear')
        await chat.clear('chat:clearContext', {
          workspaceId,
          contextId: source,
        });
      else await chat.edit('chat:contexts:close', { contextId: source });
      const view = await load();
      const branch = start(view, child, 'child');
      const duplicate = start(view, child, 'child');
      const normal = start(view, ordinary, 'ordinary');
      const extra = start(view, third, 'ordinary');
      await advance(500);
      const current = await rows();
      expect(current.turns.slice(2).map((t) => t.status)).toEqual([
        'streaming',
        'streaming',
      ]);
      for (const j of [duplicate, extra])
        await expect(j.done).rejects.toMatchObject({ code: 'conflict' });
      await expect(chat.clear('chat:clear', { workspaceId })).rejects.toThrow();
      await expect(
        chat.edit('chat:contexts:close', { contextId: third }),
      ).rejects.toThrow();
      expect(await rows()).toEqual(current);
      await finish(normal, branch);
      const final = await rows();
      expect(final.turns[2].session_id).toBe(final.turns[1].session_id);
      expect(final.turns[0]).toEqual(current.turns[0]);
    },
  );

  it('releases an aborted child reservation without changing its handle or abandoning its ordinary sibling', async () => {
    const { view, ordinary, child } = await seed();
    const before = await rows();
    let release!: () => void;
    tail = new Promise((resolve) => {
      release = resolve;
    });
    const branch = start(view, child, 'child');
    const normal = start(view, ordinary, 'ordinary');
    branch.controller.abort();
    release();
    await finish(normal);
    await expect(branch.done).rejects.toMatchObject({ code: 'conflict' });
    expect(branch.frames).toEqual([]);
    const saved = await rows();
    expect(saved.turns.slice(0, 2)).toEqual(before.turns);
    expect(saved.turns.slice(2)).toEqual([
      expect.objectContaining({
        idx: 2,
        context_id: ordinary,
        status: 'completed',
        session_id: null,
      }),
    ]);
    expect(statuses()).toEqual(['working', 'needs_attention']);
    await expect(start(view, child, 'child').done).rejects.toMatchObject({
      code: 'conflict',
    });
    await finish(start(await load(), child, 'child'));
    expect((await rows()).turns[3].session_id).toBe(before.turns[1].session_id);
  });

  // The original T51 rejection remains in the historical verifier.
  // A real, authorized first Send may now use the free slot. A masked
  // child still cannot enter by masquerading as ordinary.
  it.each(['pending seed', 'projected-null downgrade'])(
    'checks a %s with a free slot before a reservation commits',
    async (fault) => {
      const { target, child } = await seed();
      const other = (await chat.fork(target, 'main:1')).id;
      await finish(start(await load(), other, 'first'));
      await load();
      const pending = (await chat.fork(target, 'main:1')).id;
      const view = await load();
      const claim = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
      const branch = start(view, child, 'child');
      if (fault === 'pending seed') {
        const first = start(view, pending, 'first');
        await advance(500);
        const overlap = await rows();
        expect(
          overlap.turns.slice(3).map((t) => [t.context_id, t.status]),
        ).toEqual([
          [child, 'streaming'],
          [pending, 'streaming'],
        ]);
        expect(claim).toHaveBeenCalledExactlyOnceWith(pending, workspaceId);
        expect(overlap.tabs.find((t) => t.id === pending)?.fork_session).toBe(
          0,
        );
        expect(overlap.turns[3].session_id).toBe(overlap.turns[1].session_id);
        expect(overlap.turns[4].session_id).toMatch(/^child49-/);
        expect(
          new Set(overlap.turns.slice(2).map((t) => t.session_id)).size,
        ).toBe(3);
        await finish(branch, first);
        return;
      }
      const denied = start(view, other, 'ordinary');
      await finish(branch);
      await expect(denied.done).rejects.toMatchObject({ code: 'conflict' });
      expect(denied.frames).toEqual([]);
      expect(claim).not.toHaveBeenCalled();
      const saved = await rows();
      expect(saved.turns).toHaveLength(4);
      expect(saved.tabs.find((t) => t.id === pending)?.fork_session).toBe(1);
      expect(saved.turns[2].session_id).not.toBe(saved.turns[3].session_id);
    },
  );

  it('keeps a missing latest handle exclusive through recapture even with a prior valid handle', async () => {
    const { ordinary, child } = await seed();
    await finish(start(await inject({ forkFault: 'missing' }), child, 'child'));
    const recovered = vi.fn();
    const view = await inject({ observeFork: recovered });
    expect(view.turns[1].sessionId).toMatch(/^child49-/);
    expect(view.turns[2].sessionId).toBeNull();
    const denied = start(view, child, 'ordinary');
    await expect(denied.done).rejects.toMatchObject({ code: 'conflict' });
    const missing = start(view, child, 'child');
    await advance(500);
    expect((await rows()).turns[3].session_id).toEqual(view.turns[1].sessionId);
    const peer = start(view, ordinary, 'ordinary');
    await finish(missing);
    await expect(peer.done).rejects.toMatchObject({ code: 'conflict' });
    expect(recovered).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: null,
        recovered: true,
        forkSession: false,
      }),
    );
    expect((await rows()).turns).toHaveLength(4);
  });
  it.each(['parent', 'altered', 'duplicate'])(
    'fails closed for a %s child session in storage',
    async (bad) => {
      const { child, target } = await seed();
      const other = (await chat.fork(target, 'main:1')).id;
      await finish(start(await load(), other, 'first'));
      const view = await load();
      const session =
        bad === 'parent'
          ? view.turns[0].sessionId
          : bad === 'duplicate'
            ? view.turns[2].sessionId
            : 'child49-' + 'f'.repeat(64);
      await db
        .updateTable('turns')
        .set({ session_id: session })
        .where('context_id', '=', child)
        .execute();
      const before = await rows();
      const forged = start(view, child, 'child');
      await advance();
      await expect(forged.done).rejects.toMatchObject({ code: 'conflict' });
      await expect(open(2)).rejects.toThrow();
      expect(await rows()).toEqual(before);
    },
  );
  it('rejects forged established credentials and replay even with an ordinary slot available', async () => {
    const { view, child, ordinary } = await seed();
    const normal = start(view, ordinary, 'ordinary');
    await advance(500);
    const current = await load();
    const before = await rows();
    const jobs = [
      start(view, child, 'child'),
      ...[
        { feed: 2 },
        { generation: 2 },
        { intent: 'first' },
        { contextId: ordinary },
        { sourceTurnId: view.turns[0].id },
        { expectedLatestTurnId: before.turns[2].id },
        { sessionId: view.turns[1].sessionId },
        { paired: true },
      ].map((patch) => start(current, child, 'child', { patch })),
    ];
    await advance(1);
    for (const job of jobs)
      await expect(job.done).rejects.toMatchObject({ code: 'conflict' });
    expect(await rows()).toEqual(before);
    await finish(normal);
  });

  it.each(['turns', 'events', 'bytes'] as const)(
    'reserves both pending jobs against retained %s before either insert',
    async (limit) => {
      const { child, ordinary } = await seed();
      await chat.edit('chat:contexts:create', { workspaceId });
      let view = await load();
      const extra = view.tabs.at(-1)!.id;
      const text = limit === 'bytes' ? '"'.repeat(1020) + '🐙' : 'filler';
      const cost = Buffer.byteLength(JSON.stringify(text)) + 2560;
      const fits = () =>
        limit === 'turns'
          ? view.turns.length + 2 <= 32
          : limit === 'events'
            ? view.turns.flatMap((t) => t.events).length + 12 <= 128
            : Buffer.byteLength(JSON.stringify({ turns: view.turns })) +
                128 +
                2 * cost <=
              65536;
      while (fits()) {
        const j = start(view, extra, 'ordinary', { text });
        await advance(500);
        if (limit === 'turns') j.stop();
        await finish(j);
        view = await load();
      }
      const retained = view.turns.length;
      await chat.clear('chat:clearContext', { workspaceId, contextId: extra });
      await load();
      await chat.edit('chat:contexts:close', { contextId: extra });
      view = await load();
      expect(view.turns).toHaveLength(2);
      emit.mockClear();
      let release!: () => void;
      tail = new Promise((resolve) => {
        release = resolve;
      });
      const first =
        limit === 'events'
          ? start(view, ordinary, 'ordinary', { text })
          : start(view, child, 'child', { text });
      const second =
        limit === 'events'
          ? start(view, child, 'child', { text })
          : start(view, ordinary, 'ordinary', { text });
      const rejected = vi.fn();
      void second.done.catch(rejected);
      try {
        await advance(1);
        expect(rejected).toHaveBeenCalledWith(
          expect.objectContaining({ code: 'conflict' }),
        );
        expect((await rows()).turns).toHaveLength(retained);
      } finally {
        release();
      }
      await finish(first);
      expect((await rows()).turns).toHaveLength(retained + 1);
      expect(statuses()).toEqual(['working', 'needs_attention']);
    },
  );
});
