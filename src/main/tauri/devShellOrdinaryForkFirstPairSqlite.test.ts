import { TurnsRepo } from '../db/repos/turns';
import { ordinarySnapshot } from './devShellChatStreamStore';
import { ChatContextsRepo } from '../db/repos/chatContexts';
import { copyFileSync, existsSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import type { ChatHistory, TurnStreamChunk } from '@shared/ipc';
import type { ChatContextRecord } from '@shared/models';
import {
  openCurrentSchemaReadOnly,
  openDbAtPath,
  type AppDatabase,
} from '../db/openAtPath';
import { RESUME_PROMPT as prompt } from '@shared/sessionRecovery';
import { removeTestDirectory } from '../test-utils';
import { openOrdinaryChat } from './devShellOrdinaryChat';
import { DevShellChatStream, type StreamOptions } from './devShellChatStream';

const workspaceId = 'dev-workspace';
const id = (n: number) =>
  '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
describe('two fork first Sends in disposable SQLite', () => {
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
    temp = mkdtempSync(join(tmpdir(), 'first-pair-'));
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
  const rows = async (connection: AppDatabase = db) => ({
    tabs: await connection.selectFrom('chat_contexts').selectAll().execute(),
    turns: await connection
      .selectFrom('turns')
      .selectAll()
      .orderBy('idx')
      .execute(),
    events: await connection
      .selectFrom('events')
      .selectAll()
      .orderBy('ts')
      .orderBy('id')
      .execute(),
    status: (
      await connection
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
        : { sourceTurnId: kind === 'first' ? view.turns[0]?.id : null }),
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
    return { done, stop, frames, controller, streamId, contextId };
  }
  const advance = (ms = 6000) => vi.advanceTimersByTimeAsync(ms);
  const statuses = () => emit.mock.calls.map(([, p]) => p.status);
  async function seed() {
    chat = await open();
    const ordinary = (await load()).tabs[0].id;
    const source = await chat.example({ workspaceId }, 'main:1');
    const target = { workspaceId, turnId: (await load()).turns[0].id };
    const a = (await chat.fork(target, 'main:1')).id;
    await load();
    const b = (await chat.fork(target, 'main:1')).id;
    const view = await load();
    emit.mockClear();
    return { ordinary, source: source.id, target, a, b, view };
  }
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

  const observed = async () => {
    const reader = openCurrentSchemaReadOnly(file);
    try {
      return await rows(reader);
    } finally {
      await reader.destroy();
    }
  };
  const conflict = async (job: ReturnType<typeof start>) => {
    await expect(job.done).rejects.toMatchObject({ code: 'conflict' });
    expect(job.frames).toEqual([]);
  };
  function latch() {
    let release!: () => void;
    const wait = new Promise<void>((ok) => {
      release = ok;
    });
    return { release, wait };
  }

  const spent = {
    fork_session: 0,
    initial_session_id: null,
    initial_harness: null,
    initial_model: null,
  };
  it.each([false, true])(
    'reserves both first Sends in one tick, reverse %s',
    async (reverse) => {
      const { a, b, target, ordinary } = await seed();
      const c = (await chat.fork(target, 'main:1')).id;
      const view = await load();
      const before = await rows();
      const commits = vi.fn();
      chat.bindOrdinaryCommits(commits);
      const claim = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
      const order = reverse ? [b, a] : [a, b];
      const jobs = order.map((ctx) => start(view, ctx, 'first'));
      const denied = [
        start(view, a, 'first'),
        start(view, b, 'first'),
        start(view, c, 'first'),
        start(view, ordinary, 'ordinary'),
      ];
      await advance(500);
      const live = await observed();
      await advance();
      const settled = await Promise.allSettled(jobs.map((job) => job.done));
      expect(live.turns.slice(1).map((t) => [t.context_id, t.status])).toEqual(
        order.map((ctx) => [ctx, 'streaming']),
      );
      expect(settled.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
      for (const job of denied) await conflict(job);
      expect(live.status).toBe('working');
      expect(live.turns[0]).toEqual(before.turns[0]);
      expect(live.events.filter((e) => e.turn_id === target.turnId)).toEqual(
        before.events,
      );
      expect(live.tabs.find((t) => t.id === c)).toEqual(
        before.tabs.find((t) => t.id === c),
      );
      expect(claim.mock.calls).toEqual(order.map((ctx) => [ctx, workspaceId]));
      expect(new Set(live.turns.map((t) => t.session_id)).size).toBe(3);
      expect(statuses()).toEqual(['working', 'needs_attention']);
      const final = await load();
      for (const [i, job] of jobs.entries()) {
        const { contextId, streamId } = job;
        const row = live.turns[i + 1];
        expect(row.idx).toBe(i + 1);
        expect(row.session_id).toMatch(/^child49-[a-f0-9]{64}$/);
        expect(live.tabs.find((t) => t.id === contextId)).toMatchObject(spent);
        expect(job.frames[0]).toMatchObject({
          kind: 'started',
          turnId: row.id,
          sessionId: '',
        });
        expect(
          commits.mock.calls
            .filter(([id]) => id === streamId)
            .map(([, payload]) => payload),
        ).toStrictEqual([
          { ordinaryCommit: 'claim', contextId, sourceTurnId: target.turnId },
          ...['admit', 'capture', 'settle'].map((ordinaryCommit) => ({
            ordinaryCommit,
            contextId,
            turnId: row.id,
          })),
        ]);
        expect(final.turns[i + 1]).toMatchObject({
          id: row.id,
          contextId,
          status: 'completed',
          sessionId: row.session_id,
        });
        expect(final.turns[i + 1].events[0].event).toEqual({
          kind: 'user_message',
          text: 'first input',
        });
        await conflict(
          start(final, contextId, 'first', {
            patch: { expectedLatestTurnId: null },
          }),
        );
      }
      expect(claim).toHaveBeenCalledTimes(2);
    },
  );

  it('allows both claims to commit without an insertion, then admits B before A', async () => {
    const { a, b } = await seed();
    const gate = [latch(), latch()];
    const commits = vi.fn();
    let hits = 0;
    const view = await inject({
      streamBarrier: async (phase) => {
        if (phase === 'child-after-claim') await gate[hits++].wait;
      },
    });
    chat.bindOrdinaryCommits(commits);
    const initial = await observed();
    const first = start(view, a, 'first', { text: 'alpha' });
    const second = start(view, b, 'first', { text: 'beta' });
    await advance(100);
    const copy = copyCrash();
    const both = await observed();
    const phases = () =>
      commits.mock.calls.map(([id, c]) => [id, c.ordinaryCommit]);
    try {
      expect(hits).toBe(2);
      expect(phases()).toEqual([
        [first.streamId, 'claim'],
        [second.streamId, 'claim'],
      ]);
      expect(both).toEqual({
        ...initial,
        tabs: initial.tabs.map((t) =>
          [a, b].includes(t.id) ? { ...t, ...spent } : t,
        ),
      });
      expect(statuses()).toEqual([]);
      const current = await load();
      for (const contextId of [a, b]) {
        await conflict(start(current, contextId, 'first'));
        await conflict(start(current, contextId, 'ordinary'));
      }
      gate[1].release();
      await advance(500);
      expect(
        (await observed()).turns.slice(1).map((t) => t.context_id),
      ).toEqual([b]);
    } finally {
      for (const pause of gate) pause.release();
    }
    await advance(500);
    const live = await observed();
    expect(
      live.turns.slice(1).map((t) => [t.context_id, t.idx, t.status]),
    ).toEqual([
      [b, 1, 'streaming'],
      [a, 2, 'streaming'],
    ]);
    await finish(first, second);
    expect(statuses()).toEqual(['working', 'needs_attention']);
    expect(phases().slice(2, 6)).toEqual([
      [second.streamId, 'admit'],
      [second.streamId, 'capture'],
      [first.streamId, 'admit'],
      [first.streamId, 'capture'],
    ]);
    expect(await recover(copy)).toEqual(both);
    const recovered = await load();
    const claim = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
    for (const ctx of [a, b])
      await conflict(start(recovered, ctx, 'first', { generation: 2 }));
    await finish(
      ...[a, b].map((ctx) =>
        start(recovered, ctx, 'ordinary', { generation: 2, text: 'fresh' }),
      ),
    );
    expect(
      (await rows()).turns
        .slice(1)
        .map((t) => [t.context_id, t.harness, t.model, t.session_id]),
    ).toEqual([
      [a, null, null, null],
      [b, null, null, null],
    ]);
    expect(claim).not.toHaveBeenCalled();
  });

  it.each([
    'id',
    'workspaceId',
    'position',
    'label',
    'initialSessionId',
    'initialModel',
    'initialHarness',
    'forkSession',
    'createdAt',
  ] as const)(
    'rejects a substituted winner %s even when both siblings share a branch point',
    async (field) => {
      const { a, b, view } = await seed();
      const peer = start(view, a, 'first');
      await advance(500);
      const before = await observed();
      const claim = ChatContextsRepo.prototype.claimForkSeed;
      const swap = vi
        .spyOn(ChatContextsRepo.prototype, 'claimForkSeed')
        .mockImplementationOnce(async function (
          this: ChatContextsRepo,
          context,
          workspace,
        ) {
          const winner = await claim.call(this, context, workspace);
          if (!winner) return null;
          const wrong = {
            id: a,
            workspaceId: 'dev-empty',
            position: 0,
            label: 'other',
            initialSessionId: before.turns[1].session_id,
            initialModel: 'other',
            initialHarness: null,
            forkSession: false,
            createdAt: 0,
          };
          return { ...winner, [field]: wrong[field] };
        });
      const target = start(view, b, 'first');
      await advance(1);
      await conflict(target);
      expect(swap).toHaveBeenCalledExactlyOnceWith(b, workspaceId);
      expect(await observed()).toEqual(before);
      await finish(peer);
      expect((await rows()).turns[1]).toMatchObject({
        context_id: a,
        status: 'completed',
      });
    },
  );

  it('requires the original source, unspent tab, exact read and seven-field binding beside a captured first', async () => {
    const { a, b, view } = await seed();
    const peer = start(view, a, 'first');
    await advance(500);
    const fresh = await load();
    const before = await observed();
    const claim = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
    await conflict(start(view, b, 'first'));
    for (const patch of [
      { feed: 2 },
      { generation: 2 },
      { revision: view.ordinaryChildRevision },
      { sourceTurnId: fresh.turns[1].id },
      { contextId: a },
      { expectedLatestTurnId: fresh.turns[1].id },
      { firstWithFirst: true },
      { firstWithFirstAndEstablished: true },
      { firstWithEstablished: true },
      { ordinaryOnly: true },
      { paired: true },
      { sessionId: before.turns[1].session_id },
      { intent: 'send' },
    ])
      await conflict(start(fresh, b, 'first', { patch }));
    expect(claim).not.toHaveBeenCalled();
    expect(await observed()).toEqual(before);
    await finish(peer, start(fresh, b, 'first'));
    expect(claim).toHaveBeenCalledExactlyOnceWith(b, workspaceId);
  });
  it.each(['close', 'clear'])(
    'will not spend either seed after source %s',
    async (op) => {
      const { source, a, b, target, view } = await seed();
      if (op === 'close')
        await chat.edit('chat:contexts:close', { contextId: source });
      else
        await chat.clear('chat:clearContext', {
          contextId: source,
          workspaceId,
        });
      const current = await load();
      const claim = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
      const before = await observed();
      for (const read of [view, current])
        for (const ctx of [a, b])
          await conflict(
            start(read, ctx, 'first', {
              patch: { sourceTurnId: target.turnId },
            }),
          );
      expect(await observed()).toEqual(before);
      expect(claim).not.toHaveBeenCalled();
    },
  );
  it.each([
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ])(
    'captures delayed A by index after B and pins Resume eligibility, force %s, previously established %s',
    async (force, established) => {
      const { a, b, target } = await seed();
      if (established) {
        const idle = (await chat.fork(target, 'main:1')).id;
        await finish(start(await load(), idle, 'first'));
        await load();
        emit.mockClear();
      }
      const gate = latch();
      let hits = 0;
      const observeFork = vi.fn();
      const view = await inject({
        observeFork,
        streamBarrier: async (phase) => {
          if (phase === 'child-admitted' && ++hits === 1) await gate.wait;
        },
      });
      const claim = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
      const offset = view.turns.length;
      const first = start(view, a, 'first', { text: 'alpha' });
      await advance(500);
      const second = start(view, b, 'first', { text: 'beta' });
      await advance(500);
      const early = await observed();
      gate.release();
      await advance(500);
      const live = await observed();
      expect(early.turns[offset]).toMatchObject({
        context_id: a,
        session_id: null,
      });
      expect(early.turns[offset + 1]).toMatchObject({
        context_id: b,
        session_id: expect.stringMatching(/^child49-/),
      });
      expect(live.turns[offset + 1]).toEqual(early.turns[offset + 1]);
      expect(live.turns[offset]).toMatchObject({
        context_id: a,
        session_id: expect.stringMatching(/^child49-/),
      });
      const [retire, survive] = force ? [first, second] : [second, first];
      const own = live.turns.find((t) => t.context_id === retire.contextId)!;
      const other = live.turns.find((t) => t.context_id === survive.contextId)!;
      expect(own.session_id).not.toEqual(other.session_id);
      retire.stop(true, survive.contextId);
      retire.stop(force);
      await advance(100);
      await retire.done;
      const fresh = await load();
      expect(fresh.turns[own.idx].status).toBe('interrupted');
      expect(fresh.turns[other.idx].status).toBe('streaming');
      await conflict(start(view, retire.contextId, 'child', { resume: true }));
      if (!established) {
        // The live first job never acquired permission to overlap a continuation.
        const before = await observed();
        await conflict(
          start(fresh, retire.contextId, 'child', { resume: true }),
        );
        expect(await observed()).toEqual(before);
        await finish(survive);
        await finish(
          start(await load(), retire.contextId, 'child', { resume: true }),
        );
        expect((await observed()).turns[offset + 2]).toMatchObject({
          context_id: retire.contextId,
          session_id: own.session_id,
          status: 'completed',
        });
        expect(statuses()).toEqual([
          'working',
          'needs_attention',
          'idle',
          'working',
          'needs_attention',
        ]);
        expect(claim).toHaveBeenCalledTimes(2);
        return;
      }
      const resumed = start(fresh, retire.contextId, 'child', { resume: true });
      await advance(500);
      const during = await observed();
      expect(during.turns[offset + 2]).toMatchObject({
        context_id: retire.contextId,
        session_id: own.session_id,
        status: 'streaming',
      });
      expect(during.turns[other.idx]).toEqual(other);
      expect(observeFork).toHaveBeenLastCalledWith(
        expect.objectContaining({
          prompt,
          sessionId: own.session_id,
          recovered: false,
          forkSession: false,
        }),
      );
      await finish(resumed, survive);
      expect(statuses()).toEqual(['working', 'needs_attention']);
      expect(claim).toHaveBeenCalledTimes(2);
    },
  );

  it.each([
    'child-before-claim',
    'child-during-claim',
    'child-after-claim',
    'before',
    'child-admitted',
    'child-during-capture',
    'child-captured',
    'delta',
    'terminal',
  ])(
    'reconciles the exact durable prefix at %s with the sibling streaming',
    async (point) => {
      const { a, b } = await seed();
      const gate = latch();
      let armed = false,
        hits = 0;
      const view = await inject({
        streamBarrier: async (phase) => {
          if (armed && phase === point && ++hits === 1) await gate.wait;
        },
      });
      const first = start(view, a, 'first');
      await advance(500);
      const before = await observed();
      armed = true;
      const second = start(view, b, 'first');
      await advance(500);
      if (point === 'terminal') {
        second.stop(true);
        await advance(100);
      }
      const copy = copyCrash();
      const seen = await observed();
      expect(hits).toBe(1);
      gate.release();
      await finish(first, second);
      expect(hits).toBe(point === 'terminal' ? 2 : 1);
      expect(seen.turns[1]).toEqual(before.turns[1]);
      expect(seen.tabs.find((t) => t.id === a)).toMatchObject(spent);
      const pending = ['child-before-claim', 'child-during-claim'].includes(
        point,
      );
      const inserted =
        !pending && !['child-after-claim', 'before'].includes(point);
      const captured =
        inserted && !['child-admitted', 'child-during-capture'].includes(point);
      const tab = before.tabs.find((t) => t.id === b);
      expect(seen.tabs.find((t) => t.id === b)).toEqual(
        pending ? tab : { ...tab, ...spent },
      );
      expect(seen.turns).toHaveLength(inserted ? 3 : 2);
      if (inserted)
        expect(seen.turns[2]).toMatchObject({
          context_id: b,
          session_id: captured ? expect.stringMatching(/^child49-/) : null,
          status: point === 'terminal' ? 'interrupted' : 'streaming',
        });
      const restart = await recover(copy);
      expect(restart).toEqual({
        ...seen,
        status: 'needs_attention',
        turns: seen.turns.map((t) =>
          t.status === 'streaming'
            ? { ...t, status: 'interrupted', ended_at: expect.any(Number) }
            : t,
        ),
      });
      const current = await load();
      await conflict(start(view, b, 'first'));
      await conflict(
        start(current, a, 'first', {
          generation: 2,
          patch: { expectedLatestTurnId: null },
        }),
      );
      if (!pending)
        await conflict(
          start(current, b, 'first', {
            generation: 2,
            patch: { expectedLatestTurnId: null },
          }),
        );
      const claim = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
      const explicit = start(
        current,
        b,
        pending ? 'first' : inserted ? 'child' : 'ordinary',
        { generation: 2, resume: inserted, text: 'explicit action' },
      );
      if (inserted && !captured)
        await conflict(
          start(current, a, 'child', { generation: 2, resume: true }),
        );
      await finish(explicit);
      expect(claim).toHaveBeenCalledTimes(pending ? 1 : 0);
      const result = await rows();
      expect(result.turns[1]).toEqual(restart.turns[1]);
      expect(result.turns.at(-1)).toMatchObject({
        context_id: b,
        status: 'completed',
        session_id:
          inserted || pending ? expect.stringMatching(/^child49-/) : null,
      });
    },
  );

  it.each([
    'child-before-claim',
    'child-during-claim',
    'child-after-claim',
    'before',
    'child-admitted',
  ])('aborts B at %s with no claim or replay on behalf of A', async (point) => {
    const { a, b } = await seed();
    const commits = vi.fn(),
      pause = latch();
    let armed = false,
      hits = 0;
    const view = await inject({
      streamBarrier: async (phase) => {
        if (armed && phase === point) {
          ++hits;
          await pause.wait;
        }
      },
    });
    chat.bindOrdinaryCommits(commits);
    const first = start(view, a, 'first');
    await advance(500);
    armed = true;
    const second = start(view, b, 'first');
    await advance(50);
    second.controller.abort();
    pause.release();
    await advance(100);
    const live = await observed();
    expect(hits).toBe(1);
    const pending =
      point === 'child-before-claim' || point === 'child-during-claim';
    expect(live.tabs.find((t) => t.id === b)?.fork_session).toBe(
      pending ? 1 : 0,
    );
    expect(live.turns[1]).toMatchObject({ context_id: a, status: 'streaming' });
    if (point === 'child-admitted')
      expect(live.turns[2]).toMatchObject({
        context_id: b,
        status: 'interrupted',
        session_id: null,
      });
    else expect(live.turns).toHaveLength(2);
    expect(
      commits.mock.calls
        .filter(([id]) => id === second.streamId)
        .map(([, c]) => c.ordinaryCommit),
    ).toEqual(
      pending
        ? []
        : point === 'child-admitted'
          ? ['claim', 'admit', 'settle']
          : ['claim'],
    );
    await finish(first);
    expect(statuses()).toEqual(['working', 'needs_attention']);
  });

  it.each(['claim', 'admit', 'capture', 'settle'])(
    'does not restore the seed after B loses its %s receipt',
    async (phase) => {
      const { a, b, view } = await seed();
      const claim = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
      let lost = 0;
      chat.bindOrdinaryCommits((_stream, receipt) => {
        if (receipt.contextId === b && receipt.ordinaryCommit === phase) {
          lost++;
          throw Error('Synthetic receipt unavailable');
        }
      });
      const peer = start(view, a, 'first');
      await advance(500);
      const target = start(view, b, 'first');
      await advance();
      await expect(target.done).rejects.toMatchObject({ code: 'conflict' });
      await peer.done;
      expect(lost).toBe(1);
      const data = await observed();
      expect(data.turns[1]).toMatchObject({
        context_id: a,
        status: 'completed',
      });
      expect(data.tabs.find((t) => t.id === b)).toMatchObject(spent);
      if (phase === 'claim') expect(data.turns).toHaveLength(2);
      else
        expect(data.turns[2]).toMatchObject({
          context_id: b,
          status: phase === 'settle' ? 'completed' : 'interrupted',
          session_id:
            phase === 'admit' ? null : expect.stringMatching(/^child49-/),
        });
      expect(await recover(copyCrash())).toEqual(data);
      await conflict(
        start(await load(), b, 'first', {
          generation: 2,
          patch: { expectedLatestTurnId: null },
        }),
      );
      expect(claim).toHaveBeenCalledTimes(2);
    },
  );

  it.each([
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ])(
    'defers detach until the surviving first Send is admitted, reverse %s, stop before claim %s',
    async (reverse, stopBeforeClaim) => {
      const { a, b } = await seed();
      const [closing, surviving] = reverse ? [b, a] : [a, b];
      const pending = latch(),
        claimed = latch();
      let before = 0,
        after = 0;
      const view = await inject({
        streamBarrier: async (phase) => {
          if (
            phase === 'child-before-claim' &&
            ++before === 2 &&
            stopBeforeClaim
          )
            await pending.wait;
          if (phase === 'child-after-claim' && ++after === 2)
            await claimed.wait;
        },
      });
      const claim = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
      const one = start(view, closing, 'first');
      await advance(500);
      const two = start(view, surviving, 'first', { text: 'survivor' });
      await advance(500);
      const close = (turnId: string) =>
        chat.edit('chat:contexts:close', {
          contextId: closing,
          ordinaryCloseTurnId: turnId,
        });
      try {
        expect(before).toBe(2);
        expect(after).toBe(stopBeforeClaim ? 1 : 2);
        one.stop(true);
        if (stopBeforeClaim) {
          // The claim holds the serialized writer. Stop can settle only
          // after that transaction releases it.
          await advance(100);
          const unclaimed = await observed();
          expect(
            unclaimed.tabs.find((t) => t.id === surviving)?.fork_session,
          ).toBe(1);
          expect(unclaimed.turns[1].status).toBe('streaming');
          pending.release();
        }
        await advance(100);
        await one.done;
        expect(after).toBe(2);
        const fresh = await load();
        expect(fresh.turns[1]).toMatchObject({
          contextId: closing,
          status: 'interrupted',
        });
        const held = await observed();
        expect(held.tabs.find((t) => t.id === surviving)).toMatchObject(spent);
        expect(held.turns).toHaveLength(2);
        await expect(close(fresh.turns[1].id)).rejects.toMatchObject({
          code: 'conflict',
        });
        expect(await observed()).toEqual(held);
      } finally {
        pending.release();
        claimed.release();
      }
      await advance(500);
      const admitted = await load();
      expect(admitted.turns[2]).toMatchObject({
        contextId: surviving,
        status: 'streaming',
        sessionId: expect.stringMatching(/^child49-/),
      });
      await finish(two);
      // A denied close never retries itself. Request an idle edit on a new read.
      const idle = await load();
      expect(idle.turns[1]).toEqual(admitted.turns[1]);
      const beforeClose = await observed();
      await chat.edit('chat:contexts:close', { contextId: closing });
      const detached = await observed();
      expect(detached.turns[1]).toEqual({
        ...beforeClose.turns[1],
        context_id: null,
      });
      expect(detached.turns[2]).toEqual(beforeClose.turns[2]);
      expect(detached.events).toEqual(beforeClose.events);
      const saved = await load();
      expect(saved.turns.map((t) => t.id)).toEqual([
        view.turns[0].id,
        admitted.turns[2].id,
      ]);
      expect(saved.turns[1]).toMatchObject({
        contextId: surviving,
        status: 'completed',
        sessionId: admitted.turns[2].sessionId,
      });
      expect(saved.turns[1].events[0].event).toEqual({
        kind: 'user_message',
        text: 'survivor',
      });
      expect(claim.mock.calls).toEqual([
        [closing, workspaceId],
        [surviving, workspaceId],
      ]);
    },
  );

  it.each([false, true])(
    'survives active close, detached history and successive slot reuse, before capture %s',
    async (early) => {
      const { a, b, target } = await seed();
      const c = (await chat.fork(target, 'main:1')).id;
      await load();
      const d = (await chat.fork(target, 'main:1')).id;
      const gate = latch(),
        capture = latch();
      let deltas = 0,
        admissions = 0;
      const view = await inject({
        streamBarrier: async (phase) => {
          if (phase === 'delta' && ++deltas === 1) await gate.wait;
          if (phase === 'child-admitted' && ++admissions === 2 && early)
            await capture.wait;
        },
      });
      const claim = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
      const survivor = start(view, a, 'first');
      await advance(500);
      const retire = start(view, b, 'first');
      await advance(500);
      const live = await observed();
      const row = live.turns[2];
      expect(row).toMatchObject({
        context_id: b,
        status: 'streaming',
        session_id: early ? null : expect.stringMatching(/^child49-/),
      });
      const close = () =>
        chat.edit('chat:contexts:close', {
          contextId: b,
          ordinaryCloseTurnId: row.id,
        });
      await expect(close()).rejects.toMatchObject({ code: 'conflict' });
      retire.stop(true);
      capture.release();
      await advance(100);
      await retire.done;
      await expect(close()).rejects.toMatchObject({ code: 'conflict' });
      const refreshed = await load();
      expect(refreshed.turns[2].status).toEqual('interrupted');
      const before = await observed();
      await close();
      await expect(close()).rejects.toMatchObject({ code: 'conflict' });
      const detached = await observed();
      expect(detached.events).toEqual(before.events);
      expect(detached.turns).toEqual(
        before.turns.map((t) =>
          t.id === row.id ? { ...t, context_id: null } : t,
        ),
      );
      await conflict(start(refreshed, c, 'first'));
      const reused = await load();
      await finish(start(reused, c, 'first'));
      await conflict(start(reused, d, 'first'));
      const last = start(await load(), d, 'first');
      await advance(500);
      const seen = await observed();
      const copy = copyCrash();
      gate.release();
      await finish(survivor, last);
      expect(seen.turns.slice(1).map((t) => [t.context_id, t.status])).toEqual([
        [a, 'streaming'],
        [null, 'interrupted'],
        [c, 'completed'],
        [d, 'streaming'],
      ]);
      expect(new Set(seen.turns.map((t) => t.session_id)).size).toBe(5);
      expect(statuses()).toEqual(['working', 'needs_attention']);
      expect(claim.mock.calls).toEqual(
        [a, b, c, d].map((id) => [id, workspaceId]),
      );
      const restart = await recover(copy);
      expect(restart.events).toEqual(seen.events);
      expect(restart.turns[2]).toEqual(seen.turns[2]);
      expect(restart.turns.slice(1).map((t) => t.status)).toEqual([
        'interrupted',
        'interrupted',
        'completed',
        'interrupted',
      ]);
    },
  );
  it('rolls back a capture written to the peer turn without undoing either claim', async () => {
    const { a, b, view } = await seed();
    const first = start(view, a, 'first');
    await advance(500);
    const before = await observed();
    const set = TurnsRepo.prototype.setSessionId;
    const write = vi
      .spyOn(TurnsRepo.prototype, 'setSessionId')
      .mockImplementationOnce(async function (
        this: TurnsRepo,
        _turnId,
        handle,
      ) {
        await set.call(this, before.turns[1].id, handle);
      });
    const second = start(view, b, 'first');
    await advance(50);
    await conflict(second);
    const live = await observed();
    expect(write).toHaveBeenCalledExactlyOnceWith(
      live.turns[2].id,
      expect.stringMatching(/^child49-/),
    );
    expect(live.turns[1]).toEqual(before.turns[1]);
    expect(live.turns[2]).toMatchObject({
      context_id: b,
      status: 'interrupted',
      session_id: null,
    });
    expect(live.tabs.find((t) => t.id === b)).toMatchObject(spent);
    await finish(first);
    expect(statuses()).toEqual(['working', 'needs_attention']);
  });
  it.each(['turns', 'events', 'bytes'] as const)(
    'reserves both pending jobs against retained %s before either insert',
    async (limit) => {
      const { a, b } = await seed();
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
      expect(view.turns).toHaveLength(1);
      emit.mockClear();
      let release!: () => void;
      tail = new Promise((resolve) => {
        release = resolve;
      });
      const claim = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
      const first = start(view, a, 'first', { text });
      const second = start(view, b, 'first', { text });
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
      expect(claim).toHaveBeenCalledExactlyOnceWith(a, workspaceId);
      expect(
        (await observed()).tabs.find((t) => t.id === b)?.fork_session,
      ).toBe(1);
      expect((await rows()).turns).toHaveLength(retained + 1);
      expect(statuses()).toEqual(['working', 'needs_attention']);
    },
  );
  it.each([
    'child-during-claim',
    'child-after-claim',
    'child-admitted',
    'child-captured',
  ])(
    'revokes checkout at %s without replaying a lost seed or publishing another reply',
    async (point) => {
      const { a, b } = await seed();
      let revoked = false,
        armed = false;
      const commits = vi.fn();
      const view = await inject({
        streamBarrier: async (phase) => {
          if (armed && phase === point) {
            revoked = true;
            verify.mockRejectedValue(new Error('Revoked synthetic checkout'));
          }
        },
      });
      chat.bindOrdinaryCommits(commits);
      const peer = start(view, a, 'first');
      await advance(500);
      armed = true;
      const before = (await observed()).events;
      const first = start(view, b, 'first');
      await advance();
      expect(revoked).toBe(true);
      await expect(first.done).rejects.toMatchObject({ code: 'conflict' });
      await expect(peer.done).rejects.toMatchObject({ code: 'conflict' });
      const actual = await observed();
      expect(
        actual.turns.slice(1).every((t) => t.status === 'interrupted'),
      ).toBe(true);
      expect(actual.status).toBe('needs_attention');
      expect(actual.events.filter((e) => e.kind === 'text')).toEqual(
        before.filter((e) => e.kind === 'text'),
      );
      const consumed = point !== 'child-during-claim';
      expect(actual.tabs.find((t) => t.id === a)).toMatchObject(spent);
      expect(
        commits.mock.calls
          .filter(([id]) => id === peer.streamId)
          .map(([, payload]) => payload.ordinaryCommit),
      ).toEqual(['claim', 'admit', 'capture', 'settle']);
      expect(actual.tabs.find((t) => t.id === b)?.fork_session).toBe(
        consumed ? 0 : 1,
      );
      const phases = commits.mock.calls
        .filter(([id]) => id === first.streamId)
        .map(([, payload]) => payload.ordinaryCommit);
      expect(phases).toEqual(
        !consumed
          ? []
          : point === 'child-after-claim'
            ? ['claim']
            : point === 'child-admitted'
              ? ['claim', 'admit', 'settle']
              : ['claim', 'admit', 'capture', 'settle'],
      );
      expect(statuses()).toEqual(['working', 'needs_attention']);
    },
  );
});
