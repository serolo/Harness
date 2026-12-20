import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatHistory, TurnStreamChunk } from '@shared/ipc';
import type { ChatContextRecord } from '@shared/models';
import { openDbAtPath, type AppDatabase } from '../db/openAtPath';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { ChatContextsRepo } from '../db/repos/chatContexts';
import { EventsRepo } from '../db/repos/events';
import { removeTestDirectory } from '../test-utils';
import { DevShellChat } from './devShellChat';
import { seedChatProfile } from './devShellChatSeed';
import type { DevShellWorkspaceSession } from './devShellWorkspace';

const id = 'dev-workspace';
const empty = 'dev-empty';
const list = 'chat:contexts:list';
const history = 'chat:history';
const selected = { workspaceId: id };
const emptyRequest = { workspaceId: empty };

describe('disposable fork execution', () => {
  let temporary: string;
  let file: string;
  let db: AppDatabase;
  let serial: Promise<void>;
  const verify = vi.fn(async () => {});
  const emit = vi.fn();
  const guarded: Pick<DevShellWorkspaceSession, 'withFixtureWorkspace'> = {
    withFixtureWorkspace<T>(
      workspaceId: string,
      action: (path: string, verify: () => Promise<void>) => Promise<T>,
    ) {
      const result = serial.then(() => action(workspaceId, verify));
      serial = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    },
  };
  function workspace() {
    return new WorkspacesRepo(db).getById(id);
  }
  beforeEach(async () => {
    temporary = mkdtempSync(join(tmpdir(), 'dev-chat-fork-'));
    const root = realpathSync(temporary);
    const create = (name: string) => {
      const path = join(root, name);
      mkdirSync(path);
      return path;
    };
    const profile = create('profile');
    await seedChatProfile(
      profile,
      create('repository'),
      create('development'),
      create('empty'),
      'codex',
    );
    file = join(profile, 'app.db');
    db = openDbAtPath(file);
    serial = Promise.resolve();
    emit.mockClear();
    verify.mockClear();
  });
  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await db.destroy();
    removeTestDirectory(temporary);
  });
  const streamId = (n: number) =>
    '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
  const prompt =
    'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
  const sessionId = 'fixture-only-codex';
  const fork = 'chat:contexts:fork';
  const cleared = {
    forkSession: false,
    initialSessionId: null,
    initialHarness: null,
    initialModel: null,
  };
  const pending = {
    forkSession: true,
    initialSessionId: sessionId,
    initialHarness: 'codex',
    initialModel: 'fixture-model',
  };
  const first = { intent: 'first', expectedLatestTurnId: null } as const;
  const send = (expectedLatestTurnId: string | null) =>
    ({ intent: 'send', expectedLatestTurnId }) as const;
  const resume = (expectedLatestTurnId: string) =>
    ({ intent: 'resume', expectedLatestTurnId }) as const;

  async function setup(options: Parameters<typeof DevShellChat.open>[3] = {}) {
    const observeFork = vi.fn();
    const chat = await DevShellChat.open(db, guarded, emit, {
      stream: true,
      forkStream: true,
      observeFork,
      ...options,
    });
    const invoke = (route: string, request: unknown) =>
      chat.invoke(route, request, 'main');
    const read = async (request = selected) => {
      const tabs = (await invoke(list, request)) as ChatContextRecord[];
      const { turns } = (await invoke(history, request)) as ChatHistory;
      return { tabs, turns };
    };
    const before = await read();
    const source = before.turns[1];
    const target = { workspaceId: id, turnId: source.id };
    const create = async () => {
      const child = (await invoke(fork, target)) as ChatContextRecord;
      const snapshot = await read();
      expect(snapshot.tabs).toEqual([...before.tabs, child]);
      expect(snapshot.turns).toEqual(before.turns);
      return child;
    };
    const start = (
      contextId: string,
      n: number,
      grant?: typeof first | ReturnType<typeof send | typeof resume>,
      change: Record<string, unknown> = {},
    ) => {
      const frames: TurnStreamChunk[] = [];
      const selector = { workspaceId: id, contextId };
      const controller = new AbortController();
      const done = chat.stream!.start(
        'main',
        streamId(n),
        {
          ...selector,
          sessionId: null,
          prompt: 'Child request',
          attachments: [],
          ...change,
        },
        controller.signal,
        (frame) => frames.push(frame),
        undefined,
        grant,
      );
      const stop = (force = false) =>
        chat.stream!.interrupt(
          'main',
          { ...selector, streamId: streamId(n) },
          force,
        );
      return { frames, done, stop, controller };
    };
    vi.useFakeTimers();
    return { invoke, read, before, source, target, create, start, observeFork };
  }
  it('only forks a completed owned Delivery turn once without enabling tab edits, nested forks or clears', async () => {
    const { invoke, read, before, target } = await setup();
    const other = await read(emptyRequest);
    expect(other.tabs).toHaveLength(1);
    for (const arg of [
      { ...target, turnId: before.turns[0].id },
      { ...target, turnId: before.turns[2].id },
      { ...target, workspaceId: empty },
      { ...target, sessionId },
      { ...target, contextId: before.tabs[1].id },
    ])
      await expect(invoke(fork, arg)).rejects.toThrow();
    for (const [channel, payload] of [
      ['chat:clear', selected],
      ['chat:clearContext', { ...selected, contextId: before.tabs[1].id }],
      ['chat:contexts:create', selected],
    ] as const)
      await expect(invoke(channel, payload)).rejects.toThrow();
    const results = await Promise.allSettled([
      invoke(fork, target),
      invoke(fork, target),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const { tabs, turns } = await read();
    expect(tabs).toHaveLength(3);
    expect(tabs[2]).toMatchObject({
      ...pending,
      position: 2,
      label: 'Forked chat',
    });
    expect(turns).toStrictEqual(before.turns);
    await expect(invoke(fork, target)).rejects.toThrow();
    expect(await read(emptyRequest)).toStrictEqual(other);
  });
  it('uses a single claim while the parent continues, isolates Stop and retains the child session for explicit Resume and Send', async () => {
    const { create, read, before, source, start, observeFork } = await setup();
    const child = await create();
    const own = 'fixture-child-' + child.id;
    const claim = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
    const a = start(child.id, 1, first);
    await expect(start(child.id, 2, first).done).rejects.toThrow();
    const b = start(before.tabs[1].id, 3, send(source.id), {
      sessionId,
      prompt: 'Parent request',
    });
    await vi.advanceTimersByTimeAsync(500);
    expect(claim).toHaveBeenCalledExactlyOnceWith(child.id, id);
    expect(observeFork).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: 'Child request',
        sessionId,
        forkSession: true,
        harness: 'codex',
        model: 'fixture-model',
      }),
    );
    expect(a.frames[0]).toMatchObject({
      kind: 'started',
      sessionId: own,
      mode: 'default',
    });
    expect(b.frames[0]).toMatchObject({ kind: 'started', sessionId });
    a.stop();
    await vi.advanceTimersByTimeAsync(100);
    await a.done;
    expect((await workspace())?.status).toBe('working');
    await vi.advanceTimersByTimeAsync(10000);
    await b.done;
    expect((await workspace())?.status).not.toBe('working');
    const { tabs, turns } = await read();
    expect(tabs[2]).toEqual({ ...child, ...cleared });
    expect(turns.slice(0, 3)).toStrictEqual(before.turns);
    expect(turns).toHaveLength(5);
    const interrupted = turns.find((t) => t.contextId === child.id)!;
    expect(interrupted).toMatchObject({
      status: 'interrupted',
      sessionId: own,
      harness: 'codex',
      model: 'fixture-model',
    });
    expect(JSON.stringify(interrupted)).not.toContain('Parent request');
    expect(
      JSON.stringify(turns.filter((t) => t.contextId !== child.id)),
    ).not.toContain('Child request');
    await expect(start(child.id, 4, first).done).rejects.toThrow();
    await expect(
      start(child.id, 5, resume(source.id), { sessionId: own, prompt }).done,
    ).rejects.toThrow();
    const c = start(child.id, 6, resume(interrupted.id), {
      sessionId: own,
      prompt,
    });
    a.stop(true);
    await vi.advanceTimersByTimeAsync(10000);
    await c.done;
    const latest = (await read()).turns.at(-1)!;
    expect(latest).toMatchObject({
      status: 'completed',
      sessionId: own,
      contextId: child.id,
    });
    await expect(
      start(child.id, 7, resume(latest.id), { sessionId: own, prompt }).done,
    ).rejects.toThrow();
    const d = start(child.id, 8, send(latest.id), {
      sessionId: own,
      prompt: 'Another',
    });
    await vi.advanceTimersByTimeAsync(10000);
    await d.done;
    expect(observeFork.mock.calls.filter(([v]) => v.forkSession)).toHaveLength(
      1,
    );
    expect(observeFork).toHaveBeenLastCalledWith(
      expect.objectContaining({
        sessionId: own,
        prompt: 'Another',
        recovered: false,
      }),
    );
    expect(claim).toHaveBeenCalledTimes(1);
  });
  it.each(['echo', 'missing'] as const)(
    'recovers only committed child text after a %s provider ID',
    async (forkFault) => {
      const { read, start, create, observeFork } = await setup({ forkFault });
      const child = await create();
      const job = start(child.id, 1, first);
      await vi.advanceTimersByTimeAsync(500);
      job.stop(true);
      await vi.advanceTimersByTimeAsync(100);
      await job.done;
      expect(job.frames[0]).toMatchObject({ kind: 'started', sessionId: '' });
      const turn = (await read()).turns.at(-1)!;
      expect(turn).toMatchObject({
        status: 'interrupted',
        sessionId: null,
        harness: 'codex',
        model: 'fixture-model',
      });
      const next = start(child.id, 2, resume(turn.id), { prompt });
      await vi.advanceTimersByTimeAsync(10000);
      await next.done;
      expect(observeFork).toHaveBeenCalledTimes(2);
      const recovery = observeFork.mock.calls[1][0];
      expect(recovery).toMatchObject({
        sessionId: null,
        recovered: true,
        harness: 'codex',
        model: 'fixture-model',
      });
      expect(recovery.prompt).toContain(
        '[{"role":"user","content":"Child request"},{"role":"assistant","content":"Forked chat "}]',
      );
      expect(recovery.prompt).not.toMatch(
        /Parcel dispatched|Check delivery|Review the design|Inspect the retry/,
      );
      expect(JSON.stringify((await read()).turns)).not.toContain(
        'recovered_conversation_json',
      );
    },
  );
  it('rolls back the scoped CAS with its owner transaction and admits only one of two competing repository claims', async () => {
    const { create } = await setup();
    const child = await create();
    const contexts = new ChatContextsRepo(db);
    expect(await contexts.claimForkSeed(child.id, empty)).toBeNull();
    await expect(
      db.transaction().execute(async (tx) => {
        expect(
          await new ChatContextsRepo(tx).claimForkSeed(child.id, id),
        ).toEqual(child);
        throw new Error('abort');
      }),
    ).rejects.toThrow('abort');
    expect(await contexts.get(child.id)).toEqual(child);
    const claims = await Promise.all([
      contexts.claimForkSeed(child.id, id),
      contexts.claimForkSeed(child.id, id),
    ]);
    expect(claims.filter(Boolean)).toEqual([child]);
    expect(await contexts.get(child.id)).toEqual({ ...child, ...cleared });
    expect(await contexts.claimForkSeed(child.id, id)).toBeNull();
  });
  it('rejects malformed, generic, stale and foreign starts before the claim', async () => {
    const { create, before, start, read, observeFork } = await setup();
    const child = await create();
    const claim = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
    let n = 0;
    for (const change of [
      { prompt: ' ' },
      { prompt: '🧪'.repeat(257) },
      { prompt: '\u0000' },
      { prompt: '\ud800' },
      { workspaceId: empty },
      { contextId: before.tabs[0].id },
      { sessionId },
      { sessionId: undefined },
      { attachments: [{}] },
      { model: 'fixture-model' },
      { harness: 'codex' },
      { mode: 'default' },
      { forkSession: true },
      { displayPrompt: 'override' },
    ])
      await expect(start(child.id, ++n, first, change).done).rejects.toThrow();
    for (const grant of [
      undefined,
      send(null),
      resume(before.turns[1].id),
      send(before.turns[1].id),
    ])
      await expect(start(child.id, ++n, grant).done).rejects.toThrow();
    expect(claim).not.toHaveBeenCalled();
    expect(observeFork).not.toHaveBeenCalled();
    expect((await read()).tabs[2]).toEqual(child);
  });
  it('rejects a lost claim and never launches from the earlier selection', async () => {
    const { create, read, start, observeFork } = await setup();
    const child = await create();
    vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed').mockResolvedValueOnce(
      null,
    );
    await expect(start(child.id, 1, first).done).rejects.toThrow();
    expect(observeFork).not.toHaveBeenCalled();
    expect((await read()).turns).toHaveLength(3);
  });
  it.each(['claim-before', 'claim-after', 'append'])(
    'reopens the exact committed state after %s failure and never replays',
    async (fault) => {
      const { create, start, observeFork, before } = await setup({
        streamBarrier: async (phase) => {
          if (phase === fault) throw new Error('lost');
        },
      });
      const child = await create();
      if (fault === 'append')
        vi.spyOn(EventsRepo.prototype, 'append').mockRejectedValueOnce(
          new Error('no space'),
        );
      await expect(start(child.id, 1, first).done).rejects.toThrow();
      expect(observeFork).not.toHaveBeenCalled();
      await db.destroy();
      db = openDbAtPath(file);
      const restarted = await setup();
      const consumed = fault !== 'claim-before';
      expect(restarted.before.tabs[2]).toEqual(
        consumed ? { ...child, ...cleared } : child,
      );
      expect(restarted.before.turns).toStrictEqual(before.turns);
      expect(restarted.observeFork).not.toHaveBeenCalled();
      if (consumed)
        await expect(
          restarted.start(child.id, 2, first).done,
        ).rejects.toThrow();
      const job = restarted.start(child.id, 3, consumed ? send(null) : first);
      await vi.advanceTimersByTimeAsync(10000);
      await job.done;
      expect(restarted.observeFork).toHaveBeenCalledTimes(1);
      expect(restarted.observeFork.mock.calls[0][0]).toMatchObject(
        consumed
          ? { sessionId: null, harness: null, model: null }
          : {
              sessionId,
              harness: 'codex',
              model: 'fixture-model',
              forkSession: true,
            },
      );
    },
  );
  it('preserves a null model for a synthetic Claude claim even when the parent advances', async () => {
    await db
      .updateTable('turns')
      .set({
        harness: 'claude_code',
        model: null,
        session_id: 'fixture-only-claude',
      })
      .where('idx', '=', 1)
      .execute();
    const { create, start, read, observeFork, before } = await setup({
      forkProvider: 'claude_code',
    });
    const child = await create();
    expect(child).toMatchObject({
      initialHarness: 'claude_code',
      initialModel: null,
      initialSessionId: 'fixture-only-claude',
    });
    const parent = start(before.tabs[1].id, 1, send(before.turns[1].id), {
      sessionId: 'fixture-only-claude',
    });
    await vi.advanceTimersByTimeAsync(10000);
    await parent.done;
    expect((await read()).tabs[2]).toEqual(child);
    const job = start(child.id, 2, first);
    await vi.advanceTimersByTimeAsync(10000);
    await job.done;
    expect(observeFork).toHaveBeenLastCalledWith(
      expect.objectContaining({
        sessionId: 'fixture-only-claude',
        harness: 'claude_code',
        model: null,
        forkSession: true,
      }),
    );
    expect((await read()).turns.at(-1)).toMatchObject({
      harness: 'claude_code',
      model: null,
      sessionId: 'fixture-child-' + child.id,
    });
  });
  it.each(['foreign', 'failure'] as const)(
    'does not roll back a claim when execution reports %s',
    async (forkFault) => {
      const { create, read, start } = await setup({ forkFault });
      const child = await create();
      const job = start(child.id, 1, first);
      if (forkFault === 'foreign') await expect(job.done).rejects.toThrow();
      else {
        await vi.advanceTimersByTimeAsync(10000);
        await job.done;
        expect(job.frames.at(-1)).toMatchObject({
          kind: 'event',
          event: { kind: 'error', message: 'Offline reply failed.' },
        });
      }
      const { tabs, turns } = await read();
      expect(tabs[2]).toEqual({ ...child, ...cleared });
      expect(turns.at(-1)).toMatchObject({
        contextId: child.id,
        sessionId: null,
      });
      expect(turns.at(-1)?.status).not.toEqual('streaming');
      await expect(start(child.id, 2, first).done).rejects.toThrow();
    },
  );
  it.each([
    { initial_session_id: 'foreign' },
    { initial_model: null },
    { fork_session: 0 as const },
  ])(
    'denies a partial or altered stored seed without consuming it ($initial_session_id)',
    async (patch) => {
      const { create } = await setup();
      const child = await create();
      await db
        .updateTable('chat_contexts')
        .set(patch)
        .where('id', '=', child.id)
        .execute();
      await expect(setup()).rejects.toThrow();
      expect(
        await db
          .selectFrom('chat_contexts')
          .selectAll()
          .where('id', '=', child.id)
          .executeTakeFirstOrThrow(),
      ).toMatchObject(patch);
    },
  );
});
