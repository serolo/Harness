// Electron reference. Drive the registered fork and stream handlers through real
// SQLite and supervision. Only preparation, adapter delivery and the window are scripted.
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentEvent, StartTurnOpts, TurnHandle } from '@shared/harness';
import type { StreamSink, TurnStreamChunk } from '@shared/ipc';
import type { ChatContextRecord, WorkspaceStatus } from '@shared/models';
import type { AppContext } from '../context';
import { openDb, type AppDatabase } from '../db';
import { ChatContextsRepo } from '../db/repos/chatContexts';
import { EventsRepo } from '../db/repos/events';
import { ProjectsRepo } from '../db/repos/projects';
import { TurnsRepo } from '../db/repos/turns';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { registerIpc } from '../ipc/register';
import type { StreamFrame } from '../ipc/stream';
import { MockHarness } from './mock';
import type { NotificationService } from './notifications';
import { HarnessSupervisor } from './supervisor';
import { TurnRecorder } from './turns';

type Handler = (event: unknown, req: unknown) => Promise<unknown>;
const handlers = new Map<string, Handler>();
vi.mock('electron', () => {
  const noop = () => {};
  return {
    app: new Proxy(
      {
        isPackaged: false,
        getName: () => 'test',
        getVersion: () => '0.0.0',
        getPath: () => '/tmp',
      } as Record<string, unknown>,
      { get: (t, p) => (typeof p === 'string' && p in t ? t[p] : noop) },
    ),
    dialog: {},
    BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
    ipcMain: {
      handle: (ch: string, fn: Handler) => handlers.set(ch, fn),
      on: noop,
      removeHandler: noop,
      removeAllListeners: noop,
    },
    MessageChannelMain: class {},
  };
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

type Frame = StreamFrame<TurnStreamChunk>;
function child() {
  return {
    prepared: 0,
    ready: deferred<void>(),
    entered: deferred<StreamSink<AgentEvent>>(),
    release: deferred<string | null>(),
    ended: deferred<void>(),
  };
}

let db: AppDatabase;
afterEach(async () => {
  vi.restoreAllMocks();
  handlers.clear();
  await db.destroy();
});

async function setup() {
  db = openDb(':memory:');
  const project = await new ProjectsRepo(db).create({
    name: 'offline',
    originUrl: 'https://invalid.example/offline',
    defaultBranch: 'main',
    repoPath: '/tmp/offline',
  });
  const workspace = await new WorkspacesRepo(db).create({
    projectId: project.id,
    name: 'Development',
    branch: 'fixture',
    baseBranch: 'main',
    harness: 'claude_code',
    status: 'idle',
    worktreePath: '/tmp/offline/fixture',
  });
  const workspaceId = workspace.id;
  const getWorkspace = async (id: string) =>
    id === workspaceId ? workspace : null;
  const tabs = new ChatContextsRepo(db);
  const claims = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
  const turns = new TurnsRepo(db);
  const source = await turns.create({
    workspaceId,
    idx: 0,
    status: 'completed',
    sessionId: 'source',
    harness: 'claude_code',
    model: 'synthetic',
    mode: 'default',
    contextId: (await tabs.create({ workspaceId, label: 'Source' })).id,
  });
  const recorder = new TurnRecorder({ turns, events: new EventsRepo(db) });
  const writes: WorkspaceStatus[] = [];
  const notifications = { turnDone: vi.fn() };
  const finished = new Map<string, () => void>();
  const children = new Map<string, ReturnType<typeof child>>();
  const supervisor = new HarnessSupervisor({
    recorder,
    getWorkspace,
    setStatus: async (_, status) => {
      writes.push(status);
    },
    onTurnEnd: (_, id) => finished.get(id)?.(),
    emit: () => {},
    notifications: notifications as unknown as NotificationService,
  });
  const adapter = new MockHarness();
  const stops: string[][] = [];
  const starts: StartTurnOpts[] = [];
  const spent = {
    forkSession: false,
    initialSessionId: null,
    initialHarness: null,
    initialModel: null,
  };
  adapter.startTurn = async (opts, sink) => {
    const id = opts.contextId!;
    const state = children.get(id)!;
    starts.push(opts);
    state.entered.resolve(sink);
    const sessionId = await state.release.promise;
    if (sessionId === null) throw new Error('Synthetic startup failure');
    return {
      sessionId,
      interrupt: async () => {
        stops.push(['stop', id]);
      },
      forceInterrupt: async () => {
        stops.push(['force', id]);
      },
    } satisfies TurnHandle;
  };
  supervisor.register(adapter);
  registerIpc({
    db,
    recorder,
    harness: supervisor,
    workspaces: { get: getWorkspace },
    metaHarness: { assertWorkspaceAvailable: vi.fn() },
    telemetry: { capture: vi.fn() },
    turnPreparation: {
      prepareTurn: async (_workspace: unknown, input: StartTurnOpts) => {
        // Both requests must have read the original pending tuple before
        // either competes for the durable conditional update.
        const state = children.get(input.contextId!)!;
        if (++state.prepared === 2) state.ready.resolve();
        await state.ready.promise;
        return { ...input, mcpConfig: [], permissionPolicy: {} };
      },
      discard: vi.fn(),
    },
  } as unknown as AppContext);

  async function fork() {
    const seed = (await handlers.get('chat:contexts:fork')!(
      {},
      {
        workspaceId,
        turnId: source.id,
      },
    )) as ChatContextRecord;
    expect(seed).toMatchObject({
      workspaceId,
      forkSession: true,
      initialSessionId: 'source',
      initialModel: 'synthetic',
      initialHarness: 'claude_code',
    });
    children.set(seed.id, child());
    expect(await tabs.claimForkSeed(seed.id, 'wrong-workspace')).toBeNull();
    expect(await tabs.get(seed.id)).toEqual(seed);
    return seed;
  }

  async function request(contextId: string) {
    const first = deferred<Frame>();
    const frames: Frame[] = [];
    const sender = {
      send: (_channel: string, frame: Frame) => {
        frames.push(frame);
        first.resolve(frame);
      },
      isDestroyed: () => false,
      once: vi.fn(),
      removeListener: vi.fn(),
    };
    await handlers.get('stream:start')!(
      { sender },
      {
        channel: 'turn:start',
        id: randomUUID(),
        arg: {
          workspaceId,
          contextId,
          prompt: 'same first prompt',
          attachments: [],
          forkSession: true,
          sessionId: 'forged',
          model: 'other-model',
          harness: 'codex',
        },
      },
    );
    return { first: await first.promise, frames };
  }

  async function begin(seed: ChatContextRecord, idx: number) {
    const id = seed.id;
    const state = children.get(id)!;
    claims.mockClear();
    const attempts = [request(id), request(id)];
    const sink = await state.entered.promise;
    const loser = await Promise.race(attempts);
    expect(loser.first).toMatchObject({
      t: 'error',
      error: { code: 'conflict' },
    });
    expect(state.prepared).toBe(2);
    // A duplicate rejected only at supervision could hide a second CAS winner.
    expect(claims.mock.calls).toEqual([
      [id, workspaceId],
      [id, workspaceId],
    ]);
    const results = await Promise.all(claims.mock.results.map((r) => r.value));
    expect(results.filter(Boolean)).toEqual([seed]);
    expect(results).toContain(null);
    expect(await tabs.get(id)).toEqual({ ...seed, ...spent });
    const turnId = supervisor.getContextActiveTurnId(workspaceId, id)!;
    const row = () => turns.getById(turnId);
    expect(await row()).toMatchObject({
      id: turnId,
      contextId: id,
      workspaceId,
      idx,
      sessionId: null,
      status: 'streaming',
      harness: 'claude_code',
      model: 'synthetic',
    });
    finished.set(turnId, state.ended.resolve);
    const release = async (sessionId: string | null) => {
      state.release.resolve(sessionId);
      const winners = (await Promise.all(attempts)).filter((r) => r !== loser);
      expect(winners).toHaveLength(1);
      expect(winners[0].first).toMatchObject(
        sessionId === null
          ? { t: 'error', error: { code: 'harness' } }
          : { t: 'chunk', chunk: { kind: 'started', turnId, sessionId } },
      );
      return winners[0].frames;
    };
    const end = async () => {
      sink.push({ kind: 'turn_end' });
      sink.end();
      await state.ended.promise;
    };
    return {
      id,
      turnId,
      row,
      release,
      end,
      text: (delta: string) => sink.push({ kind: 'text', delta }),
    };
  }

  async function checkSettled() {
    expect(supervisor.isActive(workspaceId)).toBe(false);
    expect(writes.filter((s, i) => s !== writes[i - 1])).toEqual([
      'working',
      'needs_attention',
    ]);
    expect(notifications.turnDone).toHaveBeenCalledTimes(1);
    expect(await turns.getById(source.id)).toEqual(source);
    for (const id of children.keys()) {
      expect(await tabs.claimForkSeed(id, workspaceId)).toBeNull();
      expect((await request(id)).first).toMatchObject({
        t: 'error',
        error: { code: 'conflict' },
      });
    }
    expect(starts).toHaveLength(children.size);
    expect(await recorder.history(workspaceId)).toHaveLength(children.size + 1);
  }
  return {
    fork,
    begin,
    tabs,
    workspaceId,
    supervisor,
    writes,
    starts,
    stops,
    checkSettled,
    history: () => recorder.history(workspaceId),
  };
}

describe('Electron first sends from one completed source', () => {
  for (const order of ['AB', 'BA']) {
    it.each(['first', 'second', 'stop', 'force', 'failure'] as const)(
      order + ' admissions with %s settlement',
      async (mode) => {
        const h = await setup();
        const a = await h.fork();
        const b = await h.fork();
        expect(a.id).not.toBe(b.id);
        const [left, right] = order === 'AB' ? [a, b] : [b, a];
        const one = await h.begin(left, 1);
        expect(await h.tabs.get(right.id)).toEqual(right);
        const two = await h.begin(right, 2);
        expect(
          h.starts.map((o) => [
            o.contextId,
            o.sessionId,
            o.forkSession,
            o.model,
          ]),
        ).toEqual([
          [one.id, 'source', true, 'synthetic'],
          [two.id, 'source', true, 'synthetic'],
        ]);
        expect(one.turnId).not.toBe(two.turnId);
        expect(await one.row()).toMatchObject({
          status: 'streaming',
          sessionId: null,
        });
        expect(h.writes).toEqual(['working', 'working']);

        // Capture the later insertion before the earlier one.
        const secondFrames = await two.release('second-child');
        expect(await two.row()).toMatchObject({ sessionId: 'second-child' });
        expect(await one.row()).toMatchObject({ sessionId: null });
        const firstFrames = await one.release(
          mode === 'failure' ? null : 'first-child',
        );
        two.text('sibling');
        const interrupted = mode === 'stop' || mode === 'force';
        if (mode !== 'failure') {
          one.text('owner');
          if (interrupted) {
            const route =
              mode === 'stop'
                ? 'turn:interruptContext'
                : 'turn:forceInterruptContext';
            for (let i = 0; i < 2; i++)
              await handlers.get(route)!(
                {},
                { workspaceId: h.workspaceId, contextId: one.id },
              );
          }
          const [early, late] = mode === 'second' ? [two, one] : [one, two];
          await early.end();
          expect(h.supervisor.isContextActive(h.workspaceId, late.id)).toBe(
            true,
          );
          expect(h.writes).toEqual(['working', 'working', 'working']);
          late.text(' survives');
          await late.end();
        } else {
          expect(await one.row()).toMatchObject({
            sessionId: null,
            status: 'error',
          });
          expect(h.writes).toEqual(['working', 'working', 'working']);
          expect(h.supervisor.isContextActive(h.workspaceId, two.id)).toBe(
            true,
          );
          two.text(' survives');
          await two.end();
        }
        expect(h.stops).toEqual(interrupted ? [[mode, one.id]] : []);
        await h.checkSettled();
        const rows = await h.history();
        for (const [turn, frames, sessionId, status, reply] of [
          [
            one,
            firstFrames,
            mode === 'failure' ? null : 'first-child',
            mode === 'failure'
              ? 'error'
              : interrupted
                ? 'interrupted'
                : 'completed',
            mode === 'failure'
              ? ''
              : mode === 'second'
                ? 'owner survives'
                : 'owner',
          ],
          [
            two,
            secondFrames,
            'second-child',
            'completed',
            mode === 'second' ? 'sibling' : 'sibling survives',
          ],
        ] as const) {
          const row = rows.find(
            (r) => r.id === turn.turnId && r.contextId === turn.id,
          )!;
          expect(row).toMatchObject({ sessionId, status });
          expect(
            row.events
              .map(({ event }) => (event.kind === 'text' ? event.delta : ''))
              .join(''),
          ).toBe(reply);
          expect(
            frames
              .map((f) =>
                f.t === 'chunk' &&
                f.chunk.kind === 'event' &&
                f.chunk.event.kind === 'text'
                  ? f.chunk.event.delta
                  : '',
              )
              .join(''),
          ).toBe(reply);
        }
      },
    );
  }

  it('documents Electron allowing a third context and provider-reused sibling IDs', async () => {
    const h = await setup();
    const a = await h.fork(),
      b = await h.fork(),
      c = await h.fork();
    const jobs = [
      await h.begin(a, 1),
      await h.begin(b, 2),
      await h.begin(c, 3),
    ];
    for (const job of jobs) await job.release('provider-reused');
    for (const job of jobs)
      expect(await job.row()).toMatchObject({
        status: 'streaming',
        sessionId: 'provider-reused',
      });
    for (const job of jobs) await job.end();
    await h.checkSettled();
  });
});
