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
describe('established fork pairs in disposable SQLite', () => {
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
    temp = mkdtempSync(join(tmpdir(), 'fork-pair-'));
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
    const first = start(await load(), child, 'first');
    await advance();
    await first.done;
    const view = await load();
    expect(view.turns[1].sessionId).toMatch(/^child49-/);
    emit.mockClear();
    return { view, ordinary, child, source: source.id, target };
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

  async function pair() {
    const { target, child: a, source, ordinary } = await seed();
    const b = (await chat.fork(target, 'main:1')).id;
    await finish(start(await load(), b, 'first', { text: 'another child' }));
    const view = await load();
    const children = view.tabs.filter((t) => t.id === a || t.id === b);
    expect(children.map((t) => t.label)).toEqual([
      'Forked chat',
      'Forked chat',
    ]);
    expect(new Set(view.turns.map((t) => t.sessionId)).size).toBe(3);
    emit.mockClear();
    return { view, a, b, source, ordinary, target };
  }

  it.each([false, true])(
    'persists two simultaneous sibling replies, reversed %s',
    async (reversed) => {
      const { view, a, b } = await pair();
      const prior = await rows();
      const claim = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
      const contexts = reversed ? [b, a] : [a, b];
      const jobs = contexts.map((c, i) =>
        start(view, c, 'child', { text: 'message ' + i }),
      );
      await advance(500);
      const overlap = await rows();
      await advance();
      const results = await Promise.allSettled(jobs.map((j) => j.done));
      expect(
        overlap.turns.slice(3).map((t) => [t.context_id, t.status]),
      ).toEqual(contexts.map((c) => [c, 'streaming']));
      expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
      expect(overlap.turns.slice(0, 3)).toEqual(prior.turns);
      expect(overlap.tabs).toEqual(prior.tabs);
      expect(overlap.status).toBe('working');
      for (const [i, t] of overlap.turns.slice(3).entries()) {
        expect(t.idx).toBe(3 + i);
        expect(t.session_id).toBe(
          view.turns.find((r) => r.contextId === contexts[i])!.sessionId,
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
      const final = await load();
      expect(
        final.turns.slice(3).map((t) => [t.status, t.events[0].event]),
      ).toEqual(
        contexts.map((_, i) => [
          'completed',
          { kind: 'user_message', text: 'message ' + i },
        ]),
      );
      expect(statuses()).toEqual(['working', 'needs_attention', 'idle']);
      expect(claim).not.toHaveBeenCalled();
    },
  );

  function latch() {
    let release!: () => void;
    const wait = new Promise<void>((ok) => {
      release = ok;
    });
    return { release, wait };
  }

  const conflict = async (job: ReturnType<typeof start>) => {
    await expect(job.done).rejects.toMatchObject({ code: 'conflict' });
    expect(job.frames).toEqual([]);
  };

  function receipt(
    { streamId, contextId }: ReturnType<typeof start>,
    turnId: string,
    ordinaryCommit: 'admit' | 'settle',
  ) {
    return [streamId, { ordinaryCommit, contextId, turnId }];
  }

  it.each([false, true])(
    'binds both provisional rows before started and captures the correct index (reverse %s)',
    async (reverse) => {
      const { a, b } = await pair();
      const pauses = [latch(), latch()];
      let count = 0;
      const commits = vi.fn();
      const precommit: number[] = [];
      const view = await inject({
        streamBarrier: async (phase) => {
          if (phase === 'before') precommit.push(commits.mock.calls.length);
          if (phase === 'child-admitted') await pauses[count++].wait;
        },
      });
      chat.bindOrdinaryCommits(commits);
      expect(() => chat.bindOrdinaryCommits(vi.fn())).toThrow();
      const jobs = [start(view, a, 'child'), start(view, b, 'child')];
      const first = reverse ? 1 : 0;
      const second = 1 - first;
      try {
        await advance(1);
        expect(count).toBe(2);
        const provisional = (await load()).turns.slice(3);
        expect(
          provisional.map((t) => [
            t.idx,
            t.contextId,
            t.status,
            t.sessionId,
            t.harness,
            t.events.length,
          ]),
        ).toEqual([
          [3, a, 'streaming', null, 'codex', 1],
          [4, b, 'streaming', null, 'codex', 1],
        ]);
        expect(jobs.map((j) => j.frames)).toEqual([[], []]);
        expect(precommit).toEqual([0, 1]);
        const admitted = jobs.map((job, i) =>
          receipt(job, provisional[i].id, 'admit'),
        );
        expect(commits.mock.calls).toStrictEqual(admitted);
        expect(commits.mock.invocationCallOrder[0]).toBeLessThan(
          emit.mock.invocationCallOrder[0],
        );
        pauses[first].release();
        await advance(500);
        const partial = (await load()).turns.slice(3);
        expect(partial[second]).toEqual(provisional[second]);
        expect(partial[first]).toMatchObject({
          id: provisional[first].id,
          sessionId: view.turns[1 + first].sessionId,
          status: 'streaming',
        });
        expect(jobs[first].frames[0]).toMatchObject({
          kind: 'started',
          turnId: provisional[first].id,
          sessionId: '',
        });
        expect(jobs[second].frames).toEqual([]);
        // The committed provisional sibling still owns the workspace despite
        // having sent no frames, even when its original index is smaller.
        await finish(jobs[first]);
        expect(statuses()).toEqual(['working']);
        expect(commits.mock.calls).toStrictEqual([
          ...admitted,
          receipt(jobs[first], provisional[first].id, 'settle'),
        ]);
        expect((await load()).turns[3 + second]).toEqual(provisional[second]);
      } finally {
        for (const pause of pauses) pause.release();
      }
      await finish(...jobs);
      expect(statuses()).toEqual(['working', 'needs_attention']);
      const final = (await load()).turns;
      expect(commits.mock.calls).toHaveLength(4);
      expect(commits.mock.calls[3]).toStrictEqual(
        receipt(jobs[second], final[3 + second].id, 'settle'),
      );
      expect(commits.mock.invocationCallOrder[3]).toBeLessThan(
        emit.mock.invocationCallOrder[1],
      );
      expect(final.slice(3).map((t) => [t.idx, t.sessionId, t.status])).toEqual(
        [
          [3, view.turns[1].sessionId, 'completed'],
          [4, view.turns[2].sessionId, 'completed'],
        ],
      );
    },
  );

  it('reconciles both partial replies exactly once and explicitly resumes in reverse order with identical prompts', async () => {
    const { view, a, b } = await pair();
    const claim = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
    const jobs = [start(view, a, 'child'), start(view, b, 'child')];
    await advance(500);
    await tail;
    const partial = await rows();
    const copy = copyCrash();
    await finish(...jobs);
    const after = await recover(copy);
    expect(after.tabs).toEqual(partial.tabs);
    expect(after.events).toEqual(partial.events);
    expect(after.turns.slice(0, 3)).toEqual(partial.turns.slice(0, 3));
    expect(after.turns.slice(3)).toEqual(
      partial.turns.slice(3).map((t) => ({
        ...t,
        status: 'interrupted',
        ended_at: expect.any(Number),
      })),
    );
    expect(after.status).toBe('needs_attention');
    const recovered = await load();
    emit.mockClear();
    await conflict(start(recovered, a, 'child', { resume: true }));
    const resumes = [b, a].map((c) =>
      start(recovered, c, 'child', { resume: true, generation: 2 }),
    );
    await advance(500);
    const current = await load();
    expect(
      current.turns
        .slice(5)
        .map((t) => [t.contextId, t.sessionId, t.events[0].event, t.status]),
    ).toEqual(
      [b, a].map((c) => [
        c,
        view.turns.find((t) => t.contextId === c)?.sessionId,
        { kind: 'user_message', text: prompt },
        'streaming',
      ]),
    );
    await finish(...resumes);
    expect((await rows()).turns.slice(0, 5)).toEqual(after.turns);
    expect(statuses()).toEqual(['working', 'needs_attention']);
    expect(claim).not.toHaveBeenCalled();
  });

  it('keeps a child missing its latest handle exclusive after a crash between independent captures', async () => {
    const { a, b } = await pair();
    const pause = latch();
    let count = 0;
    const view = await inject({
      streamBarrier: async (phase) => {
        if (phase === 'child-admitted' && ++count === 1) await pause.wait;
      },
    });
    const jobs = [start(view, a, 'child'), start(view, b, 'child')];
    await advance(500);
    await tail;
    const copy = copyCrash();
    pause.release();
    await finish(...jobs);
    const after = await recover(copy);
    expect(
      after.turns.slice(3).map((t) => [t.context_id, t.status, t.session_id]),
    ).toEqual([
      [a, 'interrupted', null],
      [b, 'interrupted', view.turns[2].sessionId],
    ]);
    const options = { resume: true, generation: 2 };
    const saved = await load();
    const peer = start(saved, b, 'child', options);
    await advance(500);
    await conflict(start(await load(), a, 'child', options));
    await finish(peer);
    const read = await load();
    const reconstruct = start(read, a, 'child', options);
    await advance(500);
    expect((await rows()).turns.at(-1)?.session_id).toBe(
      view.turns[1].sessionId,
    );
    await conflict(start(read, b, 'child', { generation: 2 }));
    await finish(reconstruct);
    const fresh = await load();
    await finish(
      ...[a, b].map((c) => start(fresh, c, 'child', { generation: 2 })),
    );
    expect((await rows()).turns).toHaveLength(9);
  });

  it.each([false, true])(
    'rejects stale and crossed actions and resumes only the interrupted child (force %s)',
    async (force) => {
      const { a, b, ordinary } = await pair();
      const observeFork = vi.fn();
      const view = await inject({ observeFork });
      const target = force ? b : a;
      const peer = force ? a : b;
      const chosen = start(view, target, 'child');
      const other = start(view, peer, 'child');
      await advance(1);
      expect((await rows()).turns).toHaveLength(5);
      await conflict(start(view, ordinary, 'ordinary'));
      await conflict(start(view, target, 'child'));
      await advance(500);
      const before = await rows();
      chosen.stop(force, peer);
      chosen.stop(force);
      await advance(100);
      await chosen.done;
      const partial = await load();
      expect(partial.turns.slice(3).map((t) => t.status)).toEqual([
        'interrupted',
        'streaming',
      ]);
      await conflict(start(view, target, 'child'));
      const resume = start(partial, target, 'child', { resume: true });
      chosen.stop(true);
      await advance(1200);
      const during = await load();
      expect(during.turns.slice(4).map((t) => t.status)).toEqual([
        'streaming',
        'streaming',
      ]);
      expect(during.turns[4].events.length).toBeGreaterThan(
        partial.turns[4].events.length,
      );
      expect(statuses()).toEqual(['working']);
      await finish(other, resume);
      expect((await rows()).turns[3]).toMatchObject({
        ...before.turns[3],
        status: 'interrupted',
        ended_at: expect.any(Number),
      });
      expect(observeFork).toHaveBeenCalledTimes(3);
      expect(observeFork).toHaveBeenLastCalledWith(
        expect.objectContaining({
          prompt,
          sessionId: before.turns[3].session_id,
          forkSession: false,
          recovered: false,
        }),
      );
      expect(statuses()).toEqual(['working', 'needs_attention']);
    },
  );

  it.each(['first', 'second'])(
    'detaches only the confirmed %s owner and hands its slot to an ordinary tab',
    async (role) => {
      const { view, a, b, ordinary } = await pair();
      const jobs = [start(view, a, 'child'), start(view, b, 'child')];
      await advance(500);
      const index = role === 'first' ? 0 : 1;
      const target = index === 0 ? a : b;
      const turn = (await rows()).turns[3 + index];
      const close = () =>
        chat.edit('chat:contexts:close', {
          contextId: target,
          ordinaryCloseTurnId: turn.id,
        });
      await expect(close()).rejects.toThrow();
      jobs[index].stop(true);
      await advance(100);
      await jobs[index].done;
      await expect(close()).rejects.toThrow();
      const stale = await load();
      const before = await rows();
      await close();
      await expect(close()).rejects.toThrow();
      const after = await rows();
      expect(after.events).toEqual(before.events);
      expect(after.turns).toEqual(
        before.turns.map((t) =>
          t.context_id === target ? { ...t, context_id: null } : t,
        ),
      );
      await conflict(start(stale, ordinary, 'ordinary'));
      const replaced = start(await load(), ordinary, 'ordinary');
      await advance(500);
      const active = (await rows()).turns.filter(
        (t) => t.status === 'streaming',
      );
      expect(active.map((t) => t.session_id)).toEqual([
        view.turns[2 - index].sessionId,
        null,
      ]);
      expect(statuses()).toEqual(['working']);
      await finish(...jobs, replaced);
      expect(statuses()).toEqual(['working', 'needs_attention']);
    },
  );

  it.each(['before', 'after'])(
    'rejects a sibling predecessor on close when the target stopped %s handle capture',
    async (point) => {
      const { a, b } = await pair();
      const gate = latch();
      let admitted = 0;
      const view = await inject({
        streamBarrier: async (phase) => {
          if (
            phase === 'child-admitted' &&
            ++admitted === 2 &&
            point === 'before'
          )
            await gate.wait;
        },
      });
      const survivor = start(view, a, 'child');
      const target = start(view, b, 'child');
      await advance(500);
      target.stop(true);
      gate.release();
      await advance(100);
      await target.done;
      const confirmed = await load();
      const terminal = confirmed.turns[4];
      expect(terminal).toMatchObject({
        contextId: b,
        status: 'interrupted',
        sessionId: point === 'before' ? null : view.turns[2].sessionId,
      });
      const before = await rows();
      const close = () =>
        chat.edit('chat:contexts:close', {
          contextId: b,
          ordinaryCloseTurnId: terminal.id,
        });
      // Only corrupt the private predecessor. The latest committed turn,
      // checkout, context and close request all remain valid.
      const ledger = chat as unknown as {
        detachable: Map<string, { turnId: string; establishedFrom: string }>;
      };
      const grant = ledger.detachable.get(b)!;
      expect(grant).toEqual({
        turnId: terminal.id,
        establishedFrom: view.turns[2].id,
      });
      grant.establishedFrom = view.turns[1].id;
      await expect(close()).rejects.toMatchObject({ code: 'conflict' });
      expect(ledger.detachable.has(b)).toBe(false);
      await load();
      await expect(close()).rejects.toThrow();
      expect(await rows()).toEqual(before);
      await advance(1200);
      const progress = await load();
      expect(progress.turns[3].events.length).toBeGreaterThan(
        confirmed.turns[3].events.length,
      );
      expect(progress.turns[4]).toEqual(terminal);
      expect(statuses()).toEqual(['working']);
      await finish(survivor);
      expect((await rows()).turns[3].status).toBe('completed');
      expect(statuses()).toEqual(['working', 'needs_attention']);
    },
  );

  it.each(['clear', 'close'])(
    'keeps independent sessions after source %s, then ends continuity on child clear',
    async (action) => {
      const { a, b, source, view } = await pair();
      const clear = (contextId: string) =>
        chat.clear('chat:clearContext', { workspaceId, contextId });
      if (action === 'clear') await clear(source);
      else await chat.edit('chat:contexts:close', { contextId: source });
      const left = await load();
      const first = start(left, a, 'child');
      await advance(500);
      const second = start(await load(), b, 'child');
      await advance(500);
      const active = (await rows()).turns.slice(3);
      expect(active.map((t) => [t.status, t.session_id])).toEqual(
        view.turns.slice(1).map((t) => ['streaming', t.sessionId]),
      );
      await expect(clear(a)).rejects.toThrow();
      await finish(first, second);
      await load();
      await clear(a);
      const cleared = await load();
      const survivor = start(cleared, b, 'child');
      await conflict(start(cleared, a, 'child'));
      const reset = start(await load(), a, 'ordinary');
      await finish(survivor, reset);
      expect((await rows()).turns.slice(-2).map((t) => t.session_id)).toEqual([
        view.turns[2].sessionId,
        null,
      ]);
    },
  );

  it.each(['swapped', 'model', 'substituted', 'parent', 'duplicated'])(
    'fails closed on %s sibling metadata in committed storage',
    async (fault) => {
      const { view, a, b } = await pair();
      const [parent, left, right] = view.turns;
      await db
        .updateTable('turns')
        .where('context_id', '=', a)
        .set(
          fault === 'model'
            ? { model: 'unapproved' }
            : {
                session_id:
                  fault === 'parent'
                    ? parent.sessionId
                    : fault === 'substituted'
                      ? 'child49-' + 'e'.repeat(64)
                      : right.sessionId,
              },
        )
        .execute();
      if (fault === 'swapped')
        await db
          .updateTable('turns')
          .where('context_id', '=', b)
          .set({ session_id: left.sessionId })
          .execute();
      const initial = await rows();
      const one = start(view, a, 'child');
      const two = start(view, b, 'child');
      await advance();
      await conflict(one);
      await conflict(two);
      await expect(open(2)).rejects.toThrow();
      expect(await rows()).toEqual(initial);
      expect(statuses()).toEqual([]);
    },
  );

  it('requires exact fresh history even when the other child is legitimately streaming', async () => {
    const { view, a, b } = await pair();
    const active = start(view, b, 'child');
    await advance(500);
    const current = await load();
    const before = await rows();
    await conflict(start(view, a, 'child'));
    for (const patch of [
      { feed: 2 },
      { generation: 2 },
      { revision: view.ordinaryChildRevision },
      { intent: 'first' },
      { contextId: b },
      { expectedLatestTurnId: view.turns[2].id },
      { sourceTurnId: view.turns[0].id },
      { sessionId: view.turns[1].sessionId },
      { paired: true },
      { model: 'codex' },
    ]) {
      await conflict(start(current, a, 'child', { patch }));
    }
    expect(await rows()).toEqual(before);
    const peer = start(current, a, 'child');
    await finish(active, peer);
    await conflict(start(current, a, 'child'));
    expect(statuses()).toEqual(['working', 'needs_attention']);
  });

  it.each(['before', 'after'])(
    'keeps its peer on cancellation %s the second commit',
    async (point) => {
      const { a, b } = await pair();
      const halt = latch();
      const stage = point === 'before' ? 'before' : 'child-admitted';
      let hits = 0;
      const view = await inject({
        streamBarrier: async (phase) => {
          if (phase === stage && ++hits === 2) await halt.wait;
        },
      });
      const commits = vi.fn();
      chat.bindOrdinaryCommits(commits);
      const left = start(view, a, 'child');
      await advance(500);
      const right = start(view, b, 'child');
      await advance(1);
      const atAbort = commits.mock.calls.slice();
      right.controller.abort();
      halt.release();
      await advance(100);
      expect(hits).toBe(2);
      await Promise.allSettled([right.done]);
      const during = await rows();
      const admitted = [receipt(left, during.turns[3].id, 'admit')];
      if (point === 'after')
        admitted.push(receipt(right, during.turns[4].id, 'admit'));
      expect(atAbort).toStrictEqual(admitted);
      expect(during.turns[3].status).toBe('streaming');
      expect(statuses()).toEqual(['working']);
      if (point === 'before') {
        await conflict(right);
        expect(during.turns).toHaveLength(4);
      } else {
        expect(during.turns[4]).toMatchObject({
          context_id: b,
          status: 'interrupted',
          session_id: null,
        });
        expect(right.frames).toEqual([]);
      }
      await finish(left);
      if (point === 'after')
        admitted.push(receipt(right, during.turns[4].id, 'settle'));
      expect(commits.mock.calls).toStrictEqual([
        ...admitted,
        receipt(left, during.turns[3].id, 'settle'),
      ]);
      expect(statuses()).toEqual(['working', 'needs_attention']);
    },
  );

  it.each(['turns', 'events', 'bytes'] as const)(
    'reserves both pending jobs against retained %s before either insert',
    async (limit) => {
      const { a, b } = await pair();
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
      expect(view.turns).toHaveLength(3);
      emit.mockClear();
      let release!: () => void;
      tail = new Promise((resolve) => {
        release = resolve;
      });
      const first = start(view, a, 'child', { text });
      const second = start(view, b, 'child', { text });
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
