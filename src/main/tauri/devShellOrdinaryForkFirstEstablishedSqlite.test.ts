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
describe('established fork and first Send in disposable SQLite', () => {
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
    temp = mkdtempSync(join(tmpdir(), 'first-established-'));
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
    return { done, stop, frames, controller, streamId, contextId };
  }
  const advance = (ms = 6000) => vi.advanceTimersByTimeAsync(ms);
  const statuses = () => emit.mock.calls.map(([, p]) => p.status);
  async function seed() {
    chat = await open();
    const ordinary = (await load()).tabs[0].id;
    const source = await chat.example({ workspaceId }, 'main:1');
    const target = { workspaceId, turnId: (await load()).turns[0].id };
    const child = (await chat.fork(target, 'main:1')).id;
    await finish(
      start(await load(), child, 'first', { text: 'old established prompt' }),
    );
    const before = await load();
    expect(before.turns[1]).toMatchObject({
      status: 'completed',
      sessionId: expect.stringMatching(/^child49-/),
    });
    const pending = (await chat.fork(target, 'main:1')).id;
    const view = await load();
    emit.mockClear();
    return {
      view,
      ordinary,
      established: child,
      child: pending,
      source: source.id,
      target,
    };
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
  it.each([false, true])(
    'commits overlapping established and first replies (fork first %s)',
    async (forkFirst) => {
      const { view, established, child, target } = await seed();
      const before = await rows();
      const claim = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
      const commits = vi.fn();
      chat.bindOrdinaryCommits(commits);
      const begin = (fork: boolean) =>
        fork ? start(view, child, 'first') : start(view, established, 'child');
      const a = begin(forkFirst);
      await advance(500);
      const b = begin(!forkFirst);
      await advance(500);
      const during = await observed();
      await advance();
      const settled = await Promise.allSettled([a.done, b.done]);
      expect(
        during.turns.slice(2).map((t) => [t.context_id, t.status]),
      ).toEqual([a, b].map((job) => [job.contextId, 'streaming']));
      expect(settled.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
      expect(during.status).toBe('working');
      expect(during.turns.slice(0, 2)).toEqual(before.turns);
      expect(during.turns[2].session_id).not.toEqual(
        during.turns[3].session_id,
      );
      expect(during.events.filter((e) => e.turn_id === target.turnId)).toEqual(
        before.events.filter((e) => e.turn_id === target.turnId),
      );
      expect(claim).toHaveBeenCalledExactlyOnceWith(child, workspaceId);
      expect(during.tabs.find((t) => t.id === child)).toMatchObject({
        fork_session: 0,
        initial_session_id: null,
        initial_harness: null,
        initial_model: null,
      });
      for (const [i, job] of [a, b].entries()) {
        const row = during.turns[i + 2];
        const isFirst = job.contextId === child;
        expect(row.idx).toBe(i + 2);
        expect(row.session_id).toEqual(
          isFirst
            ? expect.stringMatching(/^child49-[a-f0-9]{64}$/)
            : before.turns[1].session_id,
        );
        expect(row.session_id).not.toBe(before.turns[0].session_id);
        expect(
          during.events.filter((e) => e.turn_id === row.id).map((e) => e.kind),
        ).toEqual(['user_message', 'text']);
        expect(job.frames[0]).toMatchObject({
          kind: 'started',
          turnId: row.id,
          sessionId: '',
        });
        const receipt = (ordinaryCommit: string) => ({
          ordinaryCommit,
          contextId: job.contextId,
          turnId: row.id,
        });
        expect(
          commits.mock.calls
            .filter(([id]) => id === job.streamId)
            .map(([, payload]) => payload),
        ).toStrictEqual([
          ...(isFirst
            ? [
                {
                  ordinaryCommit: 'claim',
                  contextId: child,
                  sourceTurnId: target.turnId,
                },
              ]
            : []),
          receipt('admit'),
          ...(isFirst ? [receipt('capture')] : []),
          receipt('settle'),
        ]);
      }
      expect(statuses()).toEqual(['working', 'needs_attention']);
      const result = await load();
      expect(result.turns[0]).toEqual(view.turns[0]);
      expect(
        result.turns
          .slice(2)
          .map((t) => [t.contextId, t.status, t.events[0].event]),
      ).toEqual(
        [a, b].map((job) => [
          job.contextId,
          'completed',
          {
            kind: 'user_message',
            text: job.contextId === child ? 'first input' : 'child input',
          },
        ]),
      );
    },
  );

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
    'recovers the exact durable prefix at %s, never rearming or resuming automatically',
    async (point) => {
      const { child, established } = await seed();
      const gate = latch();
      let armed = false,
        hits = 0,
        terminal = 0;
      const view = await inject({
        streamBarrier: async (phase) => {
          if (phase === 'terminal' && ++terminal === 1) return;
          if (armed && phase === point) {
            hits++;
            await gate.wait;
          }
        },
      });
      const peer = start(view, established, 'child');
      await advance(500);
      armed = true;
      const first = start(view, child, 'first');
      await advance(point === 'terminal' ? 5000 : 500);
      const copy = copyCrash();
      const seen = await observed();
      armed = false;
      gate.release();
      await finish(first, peer);
      expect(hits).toBe(1);
      const pending =
        point === 'child-before-claim' || point === 'child-during-claim';
      const inserted = [
        'child-admitted',
        'child-during-capture',
        'child-captured',
        'delta',
        'terminal',
      ].includes(point);
      expect(seen.tabs.find((t) => t.id === child)?.fork_session).toBe(
        pending ? 1 : 0,
      );
      expect(seen.turns.length).toBe(inserted ? 4 : 3);
      const restart = await recover(copy);
      expect(restart.tabs).toEqual(seen.tabs);
      expect(restart.events).toEqual(seen.events);
      expect(restart.turns).toEqual(
        seen.turns.map((t) =>
          t.status === 'streaming'
            ? { ...t, status: 'interrupted', ended_at: expect.any(Number) }
            : t,
        ),
      );
      if (inserted) {
        expect(restart.turns[3].session_id).toEqual(
          ['child-admitted', 'child-during-capture'].includes(point)
            ? null
            : expect.stringMatching(/^child49-/),
        );
      }
      const fresh = await load();
      await conflict(start(view, child, 'first'));
      if (!pending)
        await conflict(start(fresh, child, 'first', { generation: 2 }));
      const action = pending ? 'first' : inserted ? 'child' : 'ordinary';
      const job = start(await load(), child, action, {
        generation: 2,
        text: 'fresh explicit start',
      });
      await finish(job);
      expect((await rows()).turns.at(-1)?.session_id).toEqual(
        action === 'ordinary' ? null : expect.stringMatching(/^child49-/),
      );
    },
  );

  it.each([
    'before',
    'child-admitted',
    'child-during-capture',
    'child-captured',
    'delta',
    'terminal',
  ])(
    'preserves the exact E commit at %s when F inserted first',
    async (point) => {
      const { child, established } = await seed();
      const pause = latch();
      let armed = false,
        hits = 0;
      const view = await inject({
        streamBarrier: async (phase) => {
          if (armed && phase === point && ++hits === 1) await pause.wait;
        },
      });
      const f = start(view, child, 'first');
      await advance(500);
      armed = true;
      const e = start(view, established, 'child');
      // For a terminal barrier, interrupt E so F is still streaming.
      await advance(500);
      if (point === 'terminal') {
        e.stop(true);
        await advance(100);
      }
      const crashed = copyCrash();
      const seen = await observed();
      armed = false;
      pause.release();
      await finish(f, e);
      expect(hits).toBe(1);
      expect(seen.turns[2]).toMatchObject({
        context_id: child,
        status: 'streaming',
        session_id: expect.stringMatching(/^child49-/),
      });
      if (point === 'before') expect(seen.turns).toHaveLength(3);
      else
        expect(seen.turns[3]).toMatchObject({
          context_id: established,
          status: point === 'terminal' ? 'interrupted' : 'streaming',
          session_id: ['child-admitted', 'child-during-capture'].includes(point)
            ? null
            : view.turns[1].sessionId,
        });
      const restart = await recover(crashed);
      expect(restart.tabs).toEqual(seen.tabs);
      expect(restart.events).toEqual(seen.events);
      expect(restart.turns).toEqual(
        seen.turns.map((t) =>
          t.status === 'streaming'
            ? { ...t, status: 'interrupted', ended_at: expect.any(Number) }
            : t,
        ),
      );
      expect(restart.status).toBe('needs_attention');
    },
  );

  it('keeps F exclusive against another first request when E has retired after F capture', async () => {
    const { child, established, target } = await seed();
    const another = (await chat.fork(target, 'main:1')).id;
    const view = await load();
    const claim = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
    const f = start(view, child, 'first');
    await advance(500);
    const e = start(await load(), established, 'child');
    await advance(500);
    e.stop();
    await advance(100);
    await e.done;
    const before = await observed();
    expect(before.turns[2]).toMatchObject({
      context_id: child,
      status: 'streaming',
      session_id: expect.stringMatching(/^child49-/),
    });
    const fresh = await load();
    await conflict(start(fresh, another, 'first'));
    expect(await observed()).toEqual(before);
    expect(claim).toHaveBeenCalledExactlyOnceWith(child, workspaceId);
    await finish(f);
    const current = await load();
    await finish(start(current, another, 'first'));
    expect(claim).toHaveBeenCalledTimes(2);
  });
  it.each([true, false])(
    'reserves opposite jobs in one tick and settles jointly (first job F %s)',
    async (f) => {
      const { established, child, target, ordinary } = await seed();
      const sibling = (await chat.fork(target, 'main:1')).id;
      const observeFork = vi.fn();
      const view = await inject({ observeFork });
      const claim = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
      const begin = (first: boolean) =>
        first ? start(view, child, 'first') : start(view, established, 'child');
      const a = begin(f),
        b = begin(!f);
      await conflict(begin(f));
      await conflict(start(view, sibling, 'first'));
      await conflict(start(view, ordinary, 'ordinary'));
      await advance(500);
      const live = await observed();
      await finish(a, b);
      expect(live.turns.slice(2).map((t) => t.status)).toEqual([
        'streaming',
        'streaming',
      ]);
      expect(claim).toHaveBeenCalledExactlyOnceWith(child, workspaceId);
      expect(observeFork).toHaveBeenCalledTimes(2);
      for (const [forkSession, prompt, sessionId] of [
        [true, 'first input', view.turns[0].sessionId],
        [false, 'child input', view.turns[1].sessionId],
      ]) {
        expect(observeFork).toHaveBeenCalledWith({
          forkSession,
          prompt,
          sessionId,
          harness: view.turns[0].harness,
          model: view.turns[0].model,
          recovered: false,
        });
      }
      expect(live.tabs.find((t) => t.id === sibling)?.fork_session).toBe(1);
      expect(statuses()).toEqual(['working', 'needs_attention']);
      const followUp = await load();
      await finish(
        start(followUp, established, 'child'),
        start(followUp, child, 'child'),
      );
      const saved = await observed();
      expect(saved.turns.slice(4).map((t) => t.session_id)).toEqual(
        [established, child].map(
          (id) => live.turns.find((t) => t.context_id === id)?.session_id,
        ),
      );
      expect(claim).toHaveBeenCalledTimes(1);
    },
  );

  it('rejects a substituted claim winner inside the transaction and preserves the established reply', async () => {
    const { view, child, established } = await seed();
    const before = await observed();
    const e = start(view, established, 'child');
    await advance(500);
    const claim = ChatContextsRepo.prototype.claimForkSeed;
    vi.spyOn(
      ChatContextsRepo.prototype,
      'claimForkSeed',
    ).mockImplementationOnce(async function (
      this: ChatContextsRepo,
      id,
      workspace,
    ) {
      const winner = await claim.call(this, id, workspace);
      expect(winner?.id).toBe(child);
      return winner && { ...winner, initialSessionId: view.turns[1].sessionId };
    });
    const f = start(view, child, 'first');
    await advance(100);
    await conflict(f);
    expect(
      ChatContextsRepo.prototype.claimForkSeed,
    ).toHaveBeenCalledExactlyOnceWith(child, workspaceId);
    expect((await observed()).tabs).toEqual(before.tabs);
    await finish(e);
    const after = await observed();
    expect(after.turns).toHaveLength(3);
    expect(after.turns[2]).toMatchObject({
      status: 'completed',
      context_id: established,
      session_id: view.turns[1].sessionId,
    });
    expect(statuses()).toEqual(['working', 'needs_attention']);
  });
  it.each([true, false])(
    'delays the older provisional row without borrowing the younger capture (first job F %s)',
    async (f) => {
      const { child, established } = await seed();
      const pause = latch();
      let count = 0;
      const view = await inject({
        streamBarrier: async (phase) => {
          if (phase === 'child-admitted' && ++count === 1) await pause.wait;
        },
      });
      const begin = (first: boolean) =>
        first ? start(view, child, 'first') : start(view, established, 'child');
      const a = begin(f);
      await advance(5);
      const b = begin(!f);
      await advance(500);
      const copy = copyCrash();
      const partial = await observed();
      pause.release();
      await finish(a, b);
      const saved = await observed();
      expect(
        partial.turns
          .slice(2)
          .map((t) => [t.context_id, t.session_id, t.status]),
      ).toEqual([
        [a.contextId, null, 'streaming'],
        [b.contextId, saved.turns[3].session_id, 'streaming'],
      ]);
      const own = (id: string) =>
        saved.turns.find((t) => t.context_id === id)!.session_id;
      expect(own(child)).toMatch(/^child49-/);
      expect(own(child)).not.toBe(own(established));
      expect(saved.turns.slice(2).map((t) => t.session_id)).toEqual([
        own(a.contextId),
        own(b.contextId),
      ]);
      const restart = await recover(copy);
      expect(restart.events).toEqual(partial.events);
      expect(
        restart.turns.slice(2).map((t) => [t.session_id, t.status]),
      ).toEqual([
        [null, 'interrupted'],
        [own(b.contextId), 'interrupted'],
      ]);
      const options = { resume: true, generation: 2 };
      const recovered = start(await load(), b.contextId, 'child', options);
      await advance(500);
      await conflict(start(await load(), a.contextId, 'child', options));
      await finish(recovered);
      const prior = await load();
      const isolated = start(prior, a.contextId, 'child', options);
      await advance(500);
      // Capturing the missing handle does not release the exclusive owner.
      expect((await rows()).turns.at(-1)).toMatchObject({
        context_id: a.contextId,
        status: 'streaming',
        session_id: own(a.contextId),
      });
      await conflict(start(prior, b.contextId, 'child', { generation: 2 }));
      await expect(load()).rejects.toMatchObject({ code: 'conflict' });
      await finish(isolated);
      expect((await rows()).turns.at(-1)?.session_id).toBe(own(a.contextId));
    },
  );

  it.each([false, true])(
    'targets E interruption and explicit Resume while F remains a first job (force %s)',
    async (force) => {
      const { established, child, target } = await seed();
      const other = (await chat.fork(target, 'main:1')).id;
      const observeFork = vi.fn();
      const view = await inject({ observeFork });
      const a = start(view, established, 'child');
      const b = start(view, child, 'first');
      await advance(500);
      a.stop(force, child);
      a.stop(force);
      await advance(100);
      await a.done;
      const fresh = await load();
      expect(fresh.turns.slice(2).map((t) => [t.contextId, t.status])).toEqual([
        [established, 'interrupted'],
        [child, 'streaming'],
      ]);
      await conflict(start(fresh, other, 'first'));
      await conflict(start(view, established, 'child', { resume: true }));
      const resumed = start(fresh, established, 'child', { resume: true });
      a.stop(true);
      await advance(1200);
      const during = await load();
      expect(during.turns.slice(3).map((t) => t.status)).toEqual([
        'streaming',
        'streaming',
      ]);
      expect(during.turns[3].events.length).toBeGreaterThan(
        fresh.turns[3].events.length,
      );
      expect(observeFork).toHaveBeenLastCalledWith(
        expect.objectContaining({
          prompt,
          sessionId: view.turns[1].sessionId,
          forkSession: false,
          recovered: false,
        }),
      );
      await finish(b, resumed);
      const end = await observed();
      expect(end.tabs.find((t) => t.id === other)?.fork_session).toBe(1);
      expect(end.turns[4].session_id).toBe(view.turns[1].sessionId);
      expect(statuses()).toEqual(['working', 'needs_attention']);
    },
  );

  it('admits successive first messages beside one established stream without sharing claims', async () => {
    const { established, child, target, ordinary } = await seed();
    const other = (await chat.fork(target, 'main:1')).id;
    const pause = latch();
    let count = 0;
    const view = await inject({
      streamBarrier: async (phase) => {
        if (phase === 'delta' && ++count === 1) await pause.wait;
      },
    });
    const claim = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
    const e = start(view, established, 'child');
    await advance(500);
    const f = start(view, child, 'first');
    await advance(500);
    await conflict(start(view, child, 'first'));
    await conflict(start(view, other, 'first'));
    await conflict(start(view, ordinary, 'ordinary'));
    await finish(f);
    const f2 = start(await load(), other, 'first');
    await advance(500);
    const before = await observed();
    const copy = copyCrash();
    pause.release();
    await finish(e, f2);
    expect(before.turns.slice(2).map((t) => [t.context_id, t.status])).toEqual([
      [established, 'streaming'],
      [child, 'completed'],
      [other, 'streaming'],
    ]);
    expect(new Set(before.turns.slice(2).map((t) => t.session_id)).size).toBe(
      3,
    );
    expect(claim.mock.calls).toEqual([
      [child, workspaceId],
      [other, workspaceId],
    ]);
    expect(statuses()).toEqual(['working', 'needs_attention']);
    const restart = await recover(copy);
    expect(restart.turns.slice(2).map((t) => t.status)).toEqual([
      'interrupted',
      'completed',
      'interrupted',
    ]);
    expect(restart.events).toEqual(before.events);
  });
  it.each([
    'child-before-claim',
    'child-during-claim',
    'child-after-claim',
    'before',
    'child-admitted',
  ])(
    'aborting the child at %s keeps exactly the committed claim count and no extra row',
    async (point) => {
      const { established, child } = await seed();
      const gate = latch(),
        commits = vi.fn();
      let armed = false,
        hits = 0;
      const view = await inject({
        streamBarrier: async (phase) => {
          if (armed && phase === point) {
            hits++;
            await gate.wait;
          }
        },
      });
      chat.bindOrdinaryCommits(commits);
      const sibling = start(view, established, 'child');
      await advance(500);
      armed = true;
      const job = start(view, child, 'first');
      await advance(10);
      job.controller.abort();
      armed = false;
      gate.release();
      await advance(100);
      expect(hits).toBe(1);
      const pending =
        point === 'child-before-claim' || point === 'child-during-claim';
      const after = await observed();
      expect(after.tabs.find((t) => t.id === child)?.fork_session).toBe(
        pending ? 1 : 0,
      );
      const phases = commits.mock.calls
        .filter(([id]) => id === job.streamId)
        .map(([, payload]) => payload.ordinaryCommit);
      expect(phases).toEqual(
        pending
          ? []
          : point === 'child-admitted'
            ? ['claim', 'admit', 'settle']
            : ['claim'],
      );
      expect(after.turns[2].status).toBe('streaming');
      if (point === 'child-admitted')
        expect(after.turns[3]).toMatchObject({
          status: 'interrupted',
          session_id: null,
        });
      else expect(after.turns).toHaveLength(3);
      expect(statuses()).toEqual(['working']);
      await finish(sibling);
      expect(statuses()).toEqual(['working', 'needs_attention']);
    },
  );

  it('counts only committed rows for status if peer finishes between claim and insertion', async () => {
    const { established, child } = await seed();
    const pause = latch();
    const view = await inject({
      streamBarrier: async (phase) => {
        if (phase === 'child-after-claim') await pause.wait;
      },
    });
    const peer = start(view, established, 'child');
    await advance(500);
    const first = start(view, child, 'first');
    try {
      await finish(peer);
      expect(statuses()).toEqual(['working', 'needs_attention']);
      expect(
        (await observed()).tabs.find((t) => t.id === child)?.fork_session,
      ).toBe(0);
      await conflict(start(await load(), child, 'ordinary'));
    } finally {
      pause.release();
    }
    await finish(first);
    expect(statuses()).toEqual([
      'working',
      'needs_attention',
      'working',
      'needs_attention',
    ]);
  });

  it('rejects replay, stale generation, provider injection and forged source without claiming while an established peer streams', async () => {
    const { view, established, child } = await seed();
    const claim = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
    const peer = start(view, established, 'child');
    await advance(500);
    const current = await load();
    const before = await observed();
    await conflict(start(view, child, 'first'));
    for (const patch of [
      { feed: 2 },
      { generation: 2 },
      { revision: view.ordinaryChildRevision },
      { contextId: established },
      { sourceTurnId: current.turns[1].id },
      { sessionId: current.turns[0].sessionId },
      { model: 'synthetic' },
      { harness: 'codex' },
      { ordinaryOnly: true },
      { paired: true },
      { firstWithEstablished: true },
      { intent: 'send' },
      { expectedLatestTurnId: current.turns[1].id },
    ]) {
      await conflict(start(current, child, 'first', { patch }));
    }
    expect(claim).not.toHaveBeenCalled();
    expect(await observed()).toEqual(before);
    const first = start(current, child, 'first');
    await finish(peer, first);
    expect(claim).toHaveBeenCalledExactlyOnceWith(child, workspaceId);
    await conflict(start(current, child, 'first'));
  });

  it.each([
    'child-during-claim',
    'child-after-claim',
    'child-admitted',
    'child-captured',
  ])(
    'revokes checkout at %s without replaying a lost seed or publishing another reply',
    async (point) => {
      const { established, child } = await seed();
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
      const peer = start(view, established, 'child');
      await advance(500);
      armed = true;
      const before = (await observed()).events;
      const first = start(view, child, 'first');
      await advance();
      expect(revoked).toBe(true);
      await expect(first.done).rejects.toMatchObject({ code: 'conflict' });
      await expect(peer.done).rejects.toMatchObject({ code: 'conflict' });
      const actual = await observed();
      expect(
        actual.turns.slice(2).every((t) => t.status === 'interrupted'),
      ).toBe(true);
      expect(actual.status).toBe('needs_attention');
      expect(actual.events.filter((e) => e.kind === 'text')).toEqual(
        before.filter((e) => e.kind === 'text'),
      );
      const spent = point !== 'child-during-claim';
      expect(actual.tabs.find((t) => t.id === child)?.fork_session).toBe(
        spent ? 0 : 1,
      );
      const phases = commits.mock.calls
        .filter(([id]) => id === first.streamId)
        .map(([, payload]) => payload.ordinaryCommit);
      expect(phases).toEqual(
        !spent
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

  it.each(['clear', 'close'])(
    'rejects a pending child after source %s under established load',
    async (op) => {
      const { source, child, established, target } = await seed();
      if (op === 'clear')
        await chat.clear('chat:clearContext', {
          workspaceId,
          contextId: source,
        });
      else await chat.edit('chat:contexts:close', { contextId: source });
      const peer = start(await load(), established, 'child');
      await advance(500);
      const current = await load();
      const claim = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
      await conflict(
        start(current, child, 'first', {
          patch: { sourceTurnId: target.turnId },
        }),
      );
      await finish(peer);
      expect(claim).not.toHaveBeenCalled();
      expect(
        (await observed()).tabs.find((t) => t.id === child)?.fork_session,
      ).toBe(1);
    },
  );

  it.each(['established', 'first'])(
    'rejects stale close after natural %s completion while its sibling streams',
    async (role) => {
      const { child, established } = await seed();
      const pause = latch();
      let partials = 0;
      const view = await inject({
        streamBarrier: async (phase) => {
          if (phase === 'delta' && ++partials === 2) await pause.wait;
        },
      });
      const begin = (first: boolean) =>
        first ? start(view, child, 'first') : start(view, established, 'child');
      const target = begin(role === 'first');
      await advance(500);
      const sibling = begin(role !== 'first');
      try {
        await advance(500);
        const active = (await observed()).turns.filter(
          (t) => t.status === 'streaming',
        );
        expect(active.map((t) => t.context_id)).toEqual([
          target.contextId,
          sibling.contextId,
        ]);
        const confirmation = {
          contextId: target.contextId,
          ordinaryCloseTurnId: active[0].id,
        };
        // The dialog stays open past natural settlement. A fresh read of
        // this exact turn cannot authorize an interrupted-owner detach.
        await finish(target);
        const fresh = await load();
        expect(fresh.turns.slice(2).map((t) => t.status)).toEqual([
          'completed',
          'streaming',
        ]);
        const before = await observed();
        await expect(
          chat.edit('chat:contexts:close', confirmation, 'main:1'),
        ).rejects.toMatchObject({ code: 'conflict' });
        expect(await observed()).toEqual(before);
        expect(statuses()).toEqual(['working']);
      } finally {
        pause.release();
        await finish(sibling);
      }
      expect(statuses()).toEqual(['working', 'needs_attention']);
      await load();
      await chat.edit('chat:contexts:close', { contextId: target.contextId });
      const idle = await observed();
      expect(idle.tabs.some((t) => t.id === target.contextId)).toBe(false);
      expect(idle.turns.slice(2).map((t) => [t.context_id, t.status])).toEqual([
        [null, 'completed'],
        [sibling.contextId, 'completed'],
      ]);
    },
  );

  it.each(['first', 'established', 'before capture', 'early established'])(
    'interrupts and closes the %s owner only after confirmed terminal readback',
    async (role) => {
      const { child, established, target } = await seed();
      let n = 0;
      const next = (await chat.fork(target, 'main:1')).id;
      await load();
      await chat.edit('chat:contexts:create', { workspaceId });
      const extra = (await load()).tabs.at(-1)!.id;
      const pause = latch();
      const view = await inject({
        streamBarrier: async (phase) => {
          if (
            phase === 'child-admitted' &&
            ++n ===
              (role === 'before capture'
                ? 2
                : role === 'early established'
                  ? 1
                  : 0)
          )
            await pause.wait;
        },
      });
      const peer = start(view, established, 'child');
      await advance(500);
      const first = start(view, child, 'first');
      await advance(500);
      const retiring = role.includes('established') ? peer : first;
      const survivor = retiring === peer ? first : peer;
      const row = (await observed()).turns.find(
        (t) => t.context_id === retiring.contextId && t.status === 'streaming',
      )!;
      const close = () =>
        chat.edit('chat:contexts:close', {
          contextId: retiring.contextId,
          ordinaryCloseTurnId: row.id,
        });
      try {
        await expect(close()).rejects.toThrow();
        retiring.stop(true);
      } finally {
        pause.release();
      }
      await advance(100);
      await retiring.done;
      await expect(close()).rejects.toThrow();
      const confirmed = await load();
      expect(confirmed.turns.find((t) => t.id === row.id)?.status).toBe(
        'interrupted',
      );
      const before = await observed();
      await close();
      const after = await observed();
      expect(after.events).toEqual(before.events);
      expect(after.turns).toEqual(
        before.turns.map((t) =>
          t.context_id === retiring.contextId ? { ...t, context_id: null } : t,
        ),
      );
      expect(statuses()).toEqual(['working']);
      const current = await load();
      if (role.includes('established'))
        await conflict(start(current, next, 'first'));
      const replacement = role.includes('established')
        ? start(current, extra, 'ordinary')
        : start(current, next, 'first');
      await advance(500);
      expect(
        (await observed()).turns
          .filter((t) => t.status === 'streaming')
          .map((t) => t.context_id),
      ).toEqual([survivor.contextId, replacement.contextId]);
      const copy = copyCrash();
      await finish(survivor, replacement);
      expect(statuses()).toEqual(['working', 'needs_attention']);
      const recovered = await recover(copy);
      expect(recovered.turns.find((t) => t.id === row.id)).toMatchObject({
        context_id: null,
        status: 'interrupted',
        session_id:
          role === 'first' || role === 'established'
            ? expect.stringMatching(/^child49-/)
            : null,
      });
    },
  );

  it.each(['turns', 'events', 'bytes'] as const)(
    'reserves both pending jobs against retained %s before either insert',
    async (limit) => {
      const { established, child } = await seed();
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
      const claim = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
      const first = start(view, established, 'child', { text });
      const second = start(view, child, 'first', { text });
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
      expect(claim).not.toHaveBeenCalled();
      expect(
        (await observed()).tabs.find((t) => t.id === child)?.fork_session,
      ).toBe(1);
      expect((await rows()).turns).toHaveLength(retained + 1);
      expect(statuses()).toEqual(['working', 'needs_attention']);
    },
  );
});
