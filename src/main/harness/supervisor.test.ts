// HarnessSupervisor: lifecycle, single-turn invariant, status wiring, interrupt
// (Phase 2, Task 5). Driven by the MockHarness against a real temp DB + recorder, with
// spies on the injected status writer / emit / notifications. No child process, no
// Electron runtime.

import type { AppContext } from '../context';
import {
  createSessionOperations,
  sessionSnapshot,
} from '../control/sessionOps';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

import type {
  AgentEvent,
  Harness,
  HarnessId,
  StartTurnOpts,
  TurnHandle,
} from '@shared/harness';
import type { StreamSink } from '@shared/ipc';
import type { Workspace, WorkspaceStatus } from '@shared/models';
import { AppError } from '@shared/errors';
import { openDb, type AppDatabase } from '../db/index';
import { ProjectsRepo } from '../db/repos/projects';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { TurnsRepo } from '../db/repos/turns';
import { EventsRepo } from '../db/repos/events';
import { ChatContextsRepo } from '../db/repos/chatContexts';
import { TurnRecorder } from './turns';
import { MockHarness } from './mock';
import { HarnessSupervisor } from './supervisor';
import type { TurnWatchdogTimeouts } from './supervisor';
import type { NotificationService } from './notifications';
import { treeKillEscalate } from '../process/kill';
import type { TurnInstrumentation } from '../observability/turnInstrumentation';

let tmpDir: string;
let db: AppDatabase | undefined;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'harness-supervisor-'));
  db = undefined;
});
afterEach(async () => {
  if (db) {
    await db.destroy();
    db = undefined;
  }
  rmSync(tmpDir, { recursive: true, force: true });
});

async function seedWorkspace(handle: AppDatabase): Promise<Workspace> {
  const project = await new ProjectsRepo(handle).create({
    name: 'demo',
    originUrl: 'git@github.com:acme/demo.git',
    defaultBranch: 'main',
    repoPath: '/tmp/repo/demo',
  });
  const ws = await new WorkspacesRepo(handle).create({
    projectId: project.id,
    name: 'paris',
    branch: 'agent/paris',
    baseBranch: 'main',
    harness: 'claude_code',
    status: 'idle',
    worktreePath: '/tmp/repo/demo-paris',
  });
  return ws;
}

interface Harness2 {
  supervisor: HarnessSupervisor;
  recorder: TurnRecorder;
  statusCalls: WorkspaceStatus[];
  emitCalls: { event: string; payload: unknown }[];
  notify: { turnDone: ReturnType<typeof vi.fn> };
  workspace: Workspace;
  instrumentation: {
    startTurn: ReturnType<typeof vi.fn>;
    observe: ReturnType<typeof vi.fn>;
    endTurn: ReturnType<typeof vi.fn>;
    endAll: ReturnType<typeof vi.fn>;
  };
}

async function makeHarness(
  handle: AppDatabase,
  mock: Harness,
  getWatchdogTimeouts?: (
    mode: StartTurnOpts['mode'],
    harnessId: HarnessId,
  ) => TurnWatchdogTimeouts,
  stopHardDeadlineMs?: number,
  getWorkspaceOverride?: (workspace: Workspace) => Promise<Workspace | null>,
  setStatusOverride?: (status: WorkspaceStatus) => Promise<void>,
): Promise<Harness2> {
  const workspace = await seedWorkspace(handle);
  const recorder = new TurnRecorder({
    turns: new TurnsRepo(handle),
    events: new EventsRepo(handle),
  });
  const statusCalls: WorkspaceStatus[] = [];
  const emitCalls: { event: string; payload: unknown }[] = [];
  const notify = { turnDone: vi.fn() };
  const instrumentation = {
    startTurn: vi.fn(),
    observe: vi.fn(),
    endTurn: vi.fn(() => true),
    endAll: vi.fn(),
  };
  const supervisor = new HarnessSupervisor({
    recorder,
    getWorkspace: async (id) =>
      id === workspace.id
        ? (getWorkspaceOverride?.(workspace) ?? workspace)
        : null,
    setStatus: async (_id, status) => {
      statusCalls.push(status);
      await setStatusOverride?.(status);
    },
    emit: (event, payload) => {
      emitCalls.push({ event, payload });
    },
    notifications: notify as unknown as NotificationService,
    getWatchdogTimeouts,
    stopHardDeadlineMs,
    instrumentation: instrumentation as unknown as TurnInstrumentation,
  });
  supervisor.register(mock);
  return {
    supervisor,
    recorder,
    statusCalls,
    emitCalls,
    notify,
    workspace,
    instrumentation,
  };
}

/** A sink that resolves `done` when the stream ends/errors. */
function collectSink(): {
  sink: StreamSink<AgentEvent>;
  events: AgentEvent[];
  errors: unknown[];
  done: Promise<void>;
} {
  const events: AgentEvent[] = [];
  const errors: unknown[] = [];
  let resolveEnd!: () => void;
  const done = new Promise<void>((r) => (resolveEnd = r));
  return {
    events,
    errors,
    done,
    sink: {
      push: (e) => events.push(e),
      end: () => resolveEnd(),
      error: (error) => {
        errors.push(error);
        resolveEnd();
      },
    },
  };
}

/** Poll until `predicate()` is true (real timers), up to `timeoutMs`. */
async function waitUntil(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 1000,
): Promise<void> {
  const start = Date.now();
  while (!(await predicate())) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('waitUntil timed out');
    }
    await new Promise((r) => setTimeout(r, 5));
  }
}

/**
 * Wait until a workspace's latest turn has left `streaming` — i.e. the async finalize
 * (endTurn's DB write) has committed. Prevents a teardown race where the DB is closed
 * mid-finalize (the last write in the terminal path is `endTurn`).
 */
async function waitForFinalized(
  recorder: TurnRecorder,
  workspaceId: string,
): Promise<void> {
  const start = Date.now();
  for (;;) {
    const turns = await recorder.history(workspaceId);
    const last = turns[turns.length - 1];
    if (last && last.status !== 'streaming') return;
    if (Date.now() - start > 1000) throw new Error('turn did not finalize');
    await new Promise((r) => setTimeout(r, 5));
  }
}

const baseOpts = {
  workspaceDir: '/tmp/repo/demo-paris',
  prompt: 'do the thing',
  attachments: [],
  mcpConfig: [],
  permissionPolicy: {},
};

describe('HarnessSupervisor turn lifecycle', () => {
  it.each([
    'initial status failure',
    'adapter failure',
    'adapter final status',
    'normal final status',
  ])('blocks archive through delayed persistence on %s', async (phase) => {
    db = openDb(join(tmpDir, 'test.db'));
    const rows = new WorkspacesRepo(db);
    const adapter = new MockHarness({ defaultDelayMs: 0 });
    if (phase.startsWith('adapter'))
      vi.spyOn(adapter, 'startTurn').mockRejectedValue(new Error('startup'));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered = false;
    const delay = async () => {
      entered = true;
      await gate;
    };
    const h = await makeHarness(
      db,
      adapter,
      undefined,
      undefined,
      undefined,
      async (status) => {
        if (status === 'working' && phase === 'initial status failure')
          throw new Error('initial status');
        if (status === 'needs_attention' && phase.endsWith('final status'))
          await delay();
        await rows.setStatus(id, status);
      },
    );
    const id = h.workspace.id;
    if (phase.endsWith('failure')) {
      const save = h.recorder.endTurn.bind(h.recorder);
      vi.spyOn(h.recorder, 'endTurn').mockImplementation(async (...args) => {
        await delay();
        await save(...args);
      });
    }
    const started = h.supervisor
      .startTurn(id, baseOpts, collectSink().sink)
      .then(
        () => true,
        () => false,
      );
    await waitUntil(() => entered);
    try {
      await rows.setStatus(id, 'idle');
      expect(h.supervisor.isActive(id)).toBe(false);
      expect(h.supervisor.hasWorkspacePendingCompletion(id)).toBe(true);
    } finally {
      release();
      await started;
      await h.supervisor.quitAll();
    }
    expect(await started).toBe(phase === 'normal final status');
    expect(h.supervisor.hasWorkspacePendingCompletion(id)).toBe(false);
    expect((await rows.getById(id))?.status).toBe(
      phase === 'initial status failure' ? 'idle' : 'needs_attention',
    );
    expect((await h.recorder.history(id))[0].status).toBe(
      phase === 'normal final status' ? 'completed' : 'error',
    );
  });

  it('drains writes for a completed stream before quitAll returns', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    const h = await makeHarness(db, new MockHarness({ defaultDelayMs: 0 }));
    const collected = collectSink();
    const order: string[] = [];
    const endTurn = h.recorder.endTurn.bind(h.recorder);
    vi.spyOn(h.recorder, 'endTurn').mockImplementation(async (...args) => {
      await new Promise<void>((resolve) => setImmediate(resolve));
      const result = await endTurn(...args);
      order.push('saved');
      return result;
    });
    await h.supervisor.startTurn(h.workspace.id, baseOpts, collected.sink);
    await collected.done;
    expect(h.supervisor.isActive(h.workspace.id)).toBe(false);
    await h.supervisor.quitAll();
    order.push('quit');
    await waitForFinalized(h.recorder, h.workspace.id);
    expect(order).toEqual(['saved', 'quit']);
  });

  it('correlates and ends completed turn instrumentation exactly once', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    const h = await makeHarness(db, new MockHarness({ defaultDelayMs: 0 }));
    const collected = collectSink();
    const context = await new ChatContextsRepo(db).create({
      workspaceId: h.workspace.id,
    });

    await h.supervisor.startContextTurn(
      h.workspace.id,
      context.id,
      baseOpts,
      collected.sink,
    );
    await collected.done;
    await waitForFinalized(h.recorder, h.workspace.id);

    expect(h.instrumentation.startTurn).toHaveBeenCalledOnce();
    expect(h.instrumentation.startTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        harness: 'claude_code',
        origin: 'manual',
        turnId: expect.any(String),
      }),
    );
    expect(h.instrumentation.observe).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ kind: 'turn_end' }),
    );
    expect(h.instrumentation.endTurn).toHaveBeenCalledOnce();
    expect(h.instrumentation.endTurn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ outcome: 'completed' }),
    );
  });

  it('ends instrumentation on provider start, status-write, and stream failures', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    const startFailure: Harness = {
      id: 'claude_code',
      capabilities: () => ({
        supportsResume: true,
        supportsMcp: true,
        supportsPlanMode: true,
        rawTerminalFallback: false,
      }),
      detect: async () => ({ installed: true, authenticated: true }),
      startTurn: async () => {
        throw new Error('private provider startup detail');
      },
    };
    const failed = await makeHarness(db, startFailure);
    await expect(
      failed.supervisor.startTurn(
        failed.workspace.id,
        baseOpts,
        collectSink().sink,
      ),
    ).rejects.toBeInstanceOf(AppError);
    expect(failed.instrumentation.endTurn).toHaveBeenCalledOnce();
    expect(failed.instrumentation.endTurn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ outcome: 'error', errorType: 'provider' }),
    );

    await db.destroy();
    db = openDb(join(tmpDir, 'status.db'));
    const statusFailure = await makeHarness(
      db,
      new MockHarness({ defaultDelayMs: 0 }),
      undefined,
      undefined,
      undefined,
      async (status) => {
        if (status === 'working') throw new Error('status write failed');
      },
    );
    await expect(
      statusFailure.supervisor.startTurn(
        statusFailure.workspace.id,
        baseOpts,
        collectSink().sink,
      ),
    ).rejects.toThrow('status write failed');
    expect(statusFailure.instrumentation.endTurn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ outcome: 'error', errorType: 'application' }),
    );

    await db.destroy();
    db = openDb(join(tmpDir, 'stream.db'));
    const streamFailure: Harness = {
      ...startFailure,
      startTurn: async (_opts, sink) => {
        sink.error(new AppError('harness', 'private stream failure'));
        return { sessionId: '', interrupt: vi.fn() };
      },
    };
    const streamed = await makeHarness(db, streamFailure);
    const collected = collectSink();
    await streamed.supervisor.startTurn(
      streamed.workspace.id,
      baseOpts,
      collected.sink,
    );
    await collected.done;
    await waitForFinalized(streamed.recorder, streamed.workspace.id);
    expect(streamed.instrumentation.endTurn).toHaveBeenCalledOnce();
    expect(streamed.instrumentation.endTurn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ outcome: 'error', errorType: 'provider' }),
    );
  });

  it('classifies interrupt and watchdog outcomes and closes active spans on quit', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    let activeSink: StreamSink<AgentEvent> | undefined;
    const controlled: Harness = {
      id: 'claude_code',
      capabilities: () => ({
        supportsResume: true,
        supportsMcp: true,
        supportsPlanMode: true,
        rawTerminalFallback: false,
      }),
      detect: async () => ({ installed: true, authenticated: true }),
      startTurn: async (_opts, sink) => {
        activeSink = sink;
        return {
          sessionId: '',
          interrupt: async () => {
            sink.push({ kind: 'turn_end' });
            sink.end();
          },
        };
      },
    };
    const interrupted = await makeHarness(db, controlled);
    const collected = collectSink();
    await interrupted.supervisor.startTurn(
      interrupted.workspace.id,
      baseOpts,
      collected.sink,
    );
    await interrupted.supervisor.interrupt(interrupted.workspace.id);
    await collected.done;
    await waitForFinalized(interrupted.recorder, interrupted.workspace.id);
    expect(interrupted.instrumentation.endTurn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        outcome: 'interrupted',
        errorType: 'cancelled',
      }),
    );
    expect(activeSink).toBeDefined();

    await db.destroy();
    db = openDb(join(tmpDir, 'watchdog.db'));
    const silent: Harness = {
      ...controlled,
      startTurn: async () => ({ sessionId: '', interrupt: vi.fn() }),
    };
    const watchdog = await makeHarness(db, silent, () => ({ idleMs: 5 }), 10);
    const watchdogSink = collectSink();
    await watchdog.supervisor.startTurn(
      watchdog.workspace.id,
      baseOpts,
      watchdogSink.sink,
    );
    await watchdogSink.done;
    await waitForFinalized(watchdog.recorder, watchdog.workspace.id);
    expect(watchdog.instrumentation.endTurn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ outcome: 'watchdog', errorType: 'timeout' }),
    );

    await db.destroy();
    db = openDb(join(tmpDir, 'quit.db'));
    const held: Harness = {
      ...controlled,
      startTurn: async () => ({ sessionId: '', interrupt: vi.fn() }),
    };
    const quitting = await makeHarness(db, held);
    await quitting.supervisor.startTurn(
      quitting.workspace.id,
      baseOpts,
      collectSink().sink,
    );
    await quitting.supervisor.quitAll();
    expect(quitting.instrumentation.endAll).toHaveBeenCalledOnce();
    expect(quitting.instrumentation.endAll).toHaveBeenCalledWith('interrupted');
  });

  it('persists the exact meta-skill revisions made available to the turn', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    const h = await makeHarness(db, new MockHarness({ defaultDelayMs: 0 }));
    const collected = collectSink();
    const skills = [{ slug: 'migration-guide', digest: 'a'.repeat(64) }];

    await h.supervisor.startTurn(
      h.workspace.id,
      { ...baseOpts, metaSkills: skills },
      collected.sink,
    );
    await collected.done;
    await waitForFinalized(h.recorder, h.workspace.id);

    expect(collected.events).toContainEqual({
      kind: 'meta_skill_access',
      skills,
    });
    const history = await h.recorder.history(h.workspace.id);
    expect(history[0].events).toContainEqual(
      expect.objectContaining({
        event: { kind: 'meta_skill_access', skills },
      }),
    );
  });

  it('records when prepared knowledge was available but never consulted', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    const h = await makeHarness(db, new MockHarness({ defaultDelayMs: 0 }));
    const collected = collectSink();
    const cleanupDir = join(tmpDir, 'unused-knowledge-trace');
    mkdirSync(cleanupDir);
    const opts: StartTurnOpts = {
      ...baseOpts,
      knowledgeTrace: {
        filePath: join(cleanupDir, 'trace.jsonl'),
        cleanupDir,
      },
      knowledgeStatus: {
        kind: 'knowledge_status',
        status: 'prepared',
        provider: 'basic',
      },
    };

    await h.supervisor.startTurn(h.workspace.id, opts, collected.sink);
    await collected.done;
    await waitForFinalized(h.recorder, h.workspace.id);

    expect(collected.events).toContainEqual({
      kind: 'knowledge_status',
      status: 'unused',
      provider: 'basic',
      reason: 'unused',
    });
    expect(existsSync(cleanupDir)).toBe(false);
    const history = await h.recorder.history(h.workspace.id);
    expect(history[0].events).toContainEqual(
      expect.objectContaining({
        event: expect.objectContaining({
          kind: 'knowledge_status',
          status: 'unused',
        }),
      }),
    );
  });

  it('consumes and persists a sanitized gateway failure on adapter stream error', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    const adapter: Harness = {
      id: 'claude_code',
      capabilities: () => ({
        supportsResume: true,
        supportsMcp: true,
        supportsPlanMode: true,
        rawTerminalFallback: false,
      }),
      detect: async () => ({ installed: true, authenticated: true }),
      startTurn: async (_opts, sink) => {
        setTimeout(
          () => sink.error(new AppError('harness', 'provider stopped')),
          0,
        );
        return { sessionId: 'failed-session', interrupt: vi.fn() };
      },
    };
    const h = await makeHarness(db, adapter);
    const collected = collectSink();
    const cleanupDir = join(tmpDir, 'failed-knowledge-trace');
    const traceFile = join(cleanupDir, 'trace.jsonl');
    mkdirSync(cleanupDir);
    writeFileSync(
      traceFile,
      `${JSON.stringify({
        kind: 'knowledge_status',
        status: 'failed',
        provider: 'qmd',
        reason: 'gateway',
        message: 'must not cross the boundary',
      })}\n`,
    );
    const opts: StartTurnOpts = {
      ...baseOpts,
      knowledgeTrace: { filePath: traceFile, cleanupDir },
      knowledgeStatus: {
        kind: 'knowledge_status',
        status: 'prepared',
        provider: 'qmd',
      },
    };

    await h.supervisor.startTurn(h.workspace.id, opts, collected.sink);
    await collected.done;
    await waitForFinalized(h.recorder, h.workspace.id);

    expect(collected.events).toContainEqual({
      kind: 'knowledge_status',
      status: 'failed',
      provider: 'qmd',
      reason: 'gateway',
    });
    expect(JSON.stringify(collected.events)).not.toContain(
      'must not cross the boundary',
    );
    expect(existsSync(cleanupDir)).toBe(false);
    const history = await h.recorder.history(h.workspace.id);
    expect(JSON.stringify(history)).not.toContain(
      'must not cross the boundary',
    );
    expect(history[0].events).toContainEqual(
      expect.objectContaining({
        event: expect.objectContaining({
          kind: 'knowledge_status',
          status: 'failed',
        }),
      }),
    );
  });

  it('runs a turn: idle→working→needs_attention, records completed, clears registry', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    const h = await makeHarness(db, new MockHarness({ defaultDelayMs: 0 }));
    const { sink, done } = collectSink();

    const handle = await h.supervisor.startTurn(h.workspace.id, baseOpts, sink);
    expect(handle.sessionId).toBe('mock-session-1');
    expect(h.supervisor.isActive(h.workspace.id)).toBe(true);

    await done;
    await waitUntil(() => h.statusCalls.includes('needs_attention'));

    // Status machine: working first, then needs_attention.
    expect(h.statusCalls[0]).toBe('working');
    expect(h.statusCalls).toContain('needs_attention');
    // Registry cleared → single-turn invariant restored.
    expect(h.supervisor.isActive(h.workspace.id)).toBe(false);
    // Attention event + notification fired.
    expect(h.emitCalls.some((c) => c.event === 'notify:needsAttention')).toBe(
      true,
    );
    expect(h.notify.turnDone).toHaveBeenCalled();

    // Persisted turn is completed with usage.
    const turns = await h.recorder.history(h.workspace.id);
    expect(turns).toHaveLength(1);
    expect(turns[0].status).toBe('completed');
    expect(turns[0].outputTokens).toBe(34);
    expect(turns[0].events[0]?.event).toEqual({
      kind: 'user_message',
      text: 'do the thing',
    });
  });

  it('persists submitted attachments immediately after the user message', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    const h = await makeHarness(db, new MockHarness({ defaultDelayMs: 0 }));
    const { sink, done } = collectSink();
    const attachments = [
      { type: 'image' as const, path: '/tmp/example.png' },
      { type: 'file' as const, path: '/tmp/notes.txt' },
    ];

    await h.supervisor.startTurn(
      h.workspace.id,
      { ...baseOpts, attachments },
      sink,
    );
    await done;
    await waitForFinalized(h.recorder, h.workspace.id);

    const [turn] = await h.recorder.history(h.workspace.id);
    expect(turn.events.slice(0, 2).map(({ event }) => event)).toEqual([
      { kind: 'user_message', text: 'do the thing' },
      { kind: 'user_attachments', attachments },
    ]);
  });

  it('rejects a concurrent turn with AppError(conflict)', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    // Long-running script so the first turn stays active.
    const mock = new MockHarness({
      defaultDelayMs: 50,
      script: () => [
        { event: { kind: 'text', delta: 'a' } },
        { event: { kind: 'text', delta: 'b' } },
        { event: { kind: 'turn_end' } },
      ],
    });
    const h = await makeHarness(db, mock);
    const first = collectSink();
    await h.supervisor.startTurn(h.workspace.id, baseOpts, first.sink);
    expect(h.supervisor.isActive(h.workspace.id)).toBe(true);

    const second = collectSink();
    await expect(
      h.supervisor.startTurn(h.workspace.id, baseOpts, second.sink),
    ).rejects.toMatchObject({ code: 'conflict' } as Partial<AppError>);

    await first.done;
    await waitForFinalized(h.recorder, h.workspace.id);
  });

  it('runs different manual contexts concurrently but rejects a duplicate context', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    const sinks = new Map<string, StreamSink<AgentEvent>>();
    const adapter: Harness = {
      id: 'claude_code',
      capabilities: () => ({
        supportsResume: true,
        supportsMcp: true,
        supportsPlanMode: true,
        rawTerminalFallback: false,
      }),
      detect: async () => ({ installed: true, authenticated: true }),
      startTurn: async (opts, sink) => {
        const contextId = opts.contextId ?? 'unowned';
        sinks.set(contextId, sink);
        return {
          sessionId: `session-${contextId}`,
          interrupt: vi.fn(async () => undefined),
        };
      },
    };
    const h = await makeHarness(db, adapter);
    const contexts = new ChatContextsRepo(db);
    const firstContext = await contexts.create({
      workspaceId: h.workspace.id,
      label: 'First',
    });
    const secondContext = await contexts.create({
      workspaceId: h.workspace.id,
      label: 'Second',
    });
    const first = collectSink();
    const second = collectSink();

    await h.supervisor.startContextTurn(
      h.workspace.id,
      firstContext.id,
      baseOpts,
      first.sink,
    );
    await h.supervisor.startContextTurn(
      h.workspace.id,
      secondContext.id,
      baseOpts,
      second.sink,
    );

    expect(h.supervisor.isContextActive(h.workspace.id, firstContext.id)).toBe(
      true,
    );
    expect(h.supervisor.isContextActive(h.workspace.id, secondContext.id)).toBe(
      true,
    );
    expect(
      h.supervisor.getContextActiveTurnId(h.workspace.id, firstContext.id),
    ).toBeTypeOf('string');
    expect(
      h.supervisor.getContextActiveTurnId(h.workspace.id, secondContext.id),
    ).toBeTypeOf('string');

    await expect(
      h.supervisor.startContextTurn(
        h.workspace.id,
        firstContext.id,
        baseOpts,
        collectSink().sink,
      ),
    ).rejects.toMatchObject({ code: 'conflict' } as Partial<AppError>);

    sinks.get(firstContext.id)?.push({ kind: 'turn_end' });
    sinks.get(firstContext.id)?.end();
    await first.done;
    await waitUntil(
      async () =>
        (await h.recorder.history(h.workspace.id)).find(
          (turn) => turn.contextId === firstContext.id,
        )?.status === 'completed',
    );

    expect(h.supervisor.isContextActive(h.workspace.id, firstContext.id)).toBe(
      false,
    );
    expect(h.supervisor.isContextActive(h.workspace.id, secondContext.id)).toBe(
      true,
    );
    expect(h.statusCalls.at(-1)).toBe('working');
    expect(h.statusCalls).not.toContain('needs_attention');

    sinks.get(secondContext.id)?.push({ kind: 'turn_end' });
    sinks.get(secondContext.id)?.end();
    await second.done;
    await waitUntil(() => h.statusCalls.includes('needs_attention'));

    expect(h.supervisor.isContextActive(h.workspace.id, secondContext.id)).toBe(
      false,
    );
    expect(h.statusCalls.at(-1)).toBe('needs_attention');
  });

  it.each(['missing exit', 'nonzero exit', 'stream error'])(
    'finishes a visible answer with %s once, retaining the transcript',
    async (exit) => {
      db = openDb(join(tmpDir, 'test.db'));
      let provider!: StreamSink<AgentEvent>;
      const interrupt = vi.fn(async () => {
        if (exit === 'nonzero exit')
          provider.push({ kind: 'error', message: 'exited with code 143' });
        if (exit === 'stream error')
          provider.error(new AppError('harness', 'closed'));
      });
      const adapter = new MockHarness();
      vi.spyOn(adapter, 'startTurn').mockImplementation(async (_opts, sink) => {
        provider = sink;
        return { sessionId: 'continued-session', interrupt };
      });
      const h = await makeHarness(db, adapter);
      const ws = h.workspace.id;
      const context = await new ChatContextsRepo(db).create({
        workspaceId: ws,
        label: 'Manual',
      });
      const rec = collectSink();
      const end = vi.spyOn(rec.sink, 'end');
      await h.supervisor.startContextTurn(ws, context.id, baseOpts, rec.sink);
      const id = h.supervisor.getContextActiveTurnId(ws, context.id)!;
      await expect(
        h.supervisor.finishContext(ws, context.id, id),
      ).rejects.toThrow();
      provider.push({
        kind: 'text',
        delta: 'Answer ready. The API is still running.',
      });
      await expect(
        h.supervisor.finishContext(ws, context.id, 'stale'),
      ).rejects.toThrow();
      await expect(
        h.supervisor.finishContext(ws, 'sibling', id),
      ).rejects.toThrow();
      expect(interrupt).not.toHaveBeenCalled();
      await h.supervisor.finishContext(ws, context.id, id);
      await rec.done;
      provider.push({ kind: 'turn_end' });
      provider.end();
      await waitUntil(() => h.statusCalls.includes('needs_attention'));
      expect(interrupt).toHaveBeenCalledOnce();
      expect(end).toHaveBeenCalledOnce();
      expect(rec.events.filter((e) => e.kind === 'turn_end')).toHaveLength(1);
      expect(h.supervisor.isContextActive(ws, context.id)).toBe(false);
      expect(h.notify.turnDone).toHaveBeenCalledOnce();
      const [saved] = await h.recorder.history(ws);
      expect(saved.status).toBe('completed');
      expect(saved.events).toContainEqual(
        expect.objectContaining({
          event: {
            kind: 'text',
            delta: 'Answer ready. The API is still running.',
          },
        }),
      );
    },
  );

  it('interrupts only the targeted manual context', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    const sinks = new Map<string, StreamSink<AgentEvent>>();
    const interrupts = new Map<string, ReturnType<typeof vi.fn>>();
    const adapter: Harness = {
      id: 'claude_code',
      capabilities: () => ({
        supportsResume: true,
        supportsMcp: true,
        supportsPlanMode: true,
        rawTerminalFallback: false,
      }),
      detect: async () => ({ installed: true, authenticated: true }),
      startTurn: async (opts, sink) => {
        const contextId = opts.contextId ?? 'unowned';
        const interrupt = vi.fn(async () => undefined);
        sinks.set(contextId, sink);
        interrupts.set(contextId, interrupt);
        return { sessionId: `session-${contextId}`, interrupt };
      },
    };
    const h = await makeHarness(db, adapter);
    const contexts = new ChatContextsRepo(db);
    const firstContext = await contexts.create({
      workspaceId: h.workspace.id,
      label: 'First',
    });
    const secondContext = await contexts.create({
      workspaceId: h.workspace.id,
      label: 'Second',
    });
    const first = collectSink();
    const second = collectSink();

    await h.supervisor.startContextTurn(
      h.workspace.id,
      firstContext.id,
      baseOpts,
      first.sink,
    );
    await h.supervisor.startContextTurn(
      h.workspace.id,
      secondContext.id,
      baseOpts,
      second.sink,
    );

    await h.supervisor.interruptContext(h.workspace.id, firstContext.id);

    expect(interrupts.get(firstContext.id)).toHaveBeenCalledOnce();
    expect(interrupts.get(secondContext.id)).not.toHaveBeenCalled();
    expect(h.supervisor.isContextActive(h.workspace.id, secondContext.id)).toBe(
      true,
    );

    sinks.get(firstContext.id)?.push({ kind: 'turn_end' });
    sinks.get(firstContext.id)?.end();
    sinks.get(secondContext.id)?.push({ kind: 'turn_end' });
    sinks.get(secondContext.id)?.end();
    await Promise.all([first.done, second.done]);
    await waitUntil(async () => {
      const turns = await h.recorder.history(h.workspace.id);
      return (
        turns.find((turn) => turn.contextId === firstContext.id)?.status ===
          'interrupted' &&
        turns.find((turn) => turn.contextId === secondContext.id)?.status ===
          'completed'
      );
    });
  });

  it('rejects a manual context start while an exclusive workspace turn is live', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    const adapter: Harness = {
      id: 'claude_code',
      capabilities: () => ({
        supportsResume: true,
        supportsMcp: true,
        supportsPlanMode: true,
        rawTerminalFallback: false,
      }),
      detect: async () => ({ installed: true, authenticated: true }),
      startTurn: async (_opts, sink) => ({
        sessionId: 'held-exclusive',
        interrupt: vi.fn(async () => {
          sink.push({ kind: 'turn_end' });
          sink.end();
        }),
      }),
    };
    const h = await makeHarness(db, adapter);
    const context = await new ChatContextsRepo(db).create({
      workspaceId: h.workspace.id,
    });
    const exclusive = collectSink();

    await h.supervisor.startTurn(h.workspace.id, baseOpts, exclusive.sink);

    await expect(
      h.supervisor.startContextTurn(
        h.workspace.id,
        context.id,
        baseOpts,
        collectSink().sink,
      ),
    ).rejects.toMatchObject({ code: 'conflict' } as Partial<AppError>);

    await h.supervisor.interrupt(h.workspace.id);
    await exclusive.done;
    await waitForFinalized(h.recorder, h.workspace.id);
  });

  it('emits one final attention transition when contexts terminate simultaneously', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    const sinks = new Map<string, StreamSink<AgentEvent>>();
    const adapter: Harness = {
      id: 'claude_code',
      capabilities: () => ({
        supportsResume: true,
        supportsMcp: true,
        supportsPlanMode: true,
        rawTerminalFallback: false,
      }),
      detect: async () => ({ installed: true, authenticated: true }),
      startTurn: async (opts, sink) => {
        const contextId = opts.contextId!;
        sinks.set(contextId, sink);
        return {
          sessionId: `session-${contextId}`,
          interrupt: vi.fn(async () => undefined),
        };
      },
    };
    const h = await makeHarness(db, adapter);
    const contexts = new ChatContextsRepo(db);
    const firstContext = await contexts.create({ workspaceId: h.workspace.id });
    const secondContext = await contexts.create({
      workspaceId: h.workspace.id,
    });
    const first = collectSink();
    const second = collectSink();
    await h.supervisor.startContextTurn(
      h.workspace.id,
      firstContext.id,
      baseOpts,
      first.sink,
    );
    await h.supervisor.startContextTurn(
      h.workspace.id,
      secondContext.id,
      baseOpts,
      second.sink,
    );

    sinks.get(firstContext.id)?.push({ kind: 'turn_end' });
    sinks.get(secondContext.id)?.push({ kind: 'turn_end' });
    sinks.get(firstContext.id)?.end();
    sinks.get(secondContext.id)?.end();
    await Promise.all([first.done, second.done]);
    await waitUntil(async () => {
      const turns = await h.recorder.history(h.workspace.id);
      return (
        turns.length === 2 && turns.every((turn) => turn.status === 'completed')
      );
    });

    expect(
      h.statusCalls.filter((status) => status === 'needs_attention'),
    ).toHaveLength(1);
    expect(
      h.emitCalls.filter((call) => call.event === 'notify:needsAttention'),
    ).toHaveLength(1);
    expect(h.notify.turnDone).toHaveBeenCalledOnce();
  });

  it('drops provider events that arrive after a terminal event', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    let providerSink: StreamSink<AgentEvent> | undefined;
    const adapter: Harness = {
      id: 'claude_code',
      capabilities: () => ({
        supportsResume: true,
        supportsMcp: true,
        supportsPlanMode: true,
        rawTerminalFallback: false,
      }),
      detect: async () => ({ installed: true, authenticated: true }),
      startTurn: async (_opts, sink) => {
        providerSink = sink;
        return {
          sessionId: 'late-event-session',
          interrupt: vi.fn(async () => undefined),
        };
      },
    };
    const h = await makeHarness(db, adapter);
    const collected = collectSink();
    await h.supervisor.startTurn(h.workspace.id, baseOpts, collected.sink);

    providerSink?.push({ kind: 'turn_end' });
    providerSink?.push({ kind: 'text', delta: 'must be dropped' });
    providerSink?.end();
    await collected.done;
    await waitForFinalized(h.recorder, h.workspace.id);

    expect(collected.events).not.toContainEqual({
      kind: 'text',
      delta: 'must be dropped',
    });
    expect(
      JSON.stringify(await h.recorder.history(h.workspace.id)),
    ).not.toContain('must be dropped');
  });

  it('sanitizes adapter stream failures before forwarding them to consumers', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    const adapter: Harness = {
      id: 'claude_code',
      capabilities: () => ({
        supportsResume: true,
        supportsMcp: true,
        supportsPlanMode: true,
        rawTerminalFallback: false,
      }),
      detect: async () => ({ installed: true, authenticated: true }),
      startTurn: async (_opts, sink) => {
        setTimeout(
          () =>
            sink.error(
              new AppError(
                'harness',
                'Authorization: Bearer provider-secret at /tmp/private-turn',
              ),
            ),
          0,
        );
        return { sessionId: 'error-session', interrupt: vi.fn() };
      },
    };
    const h = await makeHarness(db, adapter);
    const collected = collectSink();

    await h.supervisor.startTurn(h.workspace.id, baseOpts, collected.sink);
    await collected.done;
    await waitForFinalized(h.recorder, h.workspace.id);

    expect(collected.errors).toHaveLength(1);
    expect(collected.errors[0]).toMatchObject({
      code: 'harness',
      message: 'Authorization: Bearer [redacted] at [private path]',
    });
    expect(JSON.stringify(collected.errors[0])).not.toContain(
      'provider-secret',
    );
  });

  it('enforces meta workspace ownership at the definitive start boundary', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    const h = await makeHarness(db, new MockHarness({ defaultDelayMs: 0 }));
    const guard = vi.fn((workspaceId: string, metaRunId?: string) => {
      expect(workspaceId).toBe(h.workspace.id);
      if (metaRunId !== 'run-owner') {
        throw new Error('workspace is claimed by an active meta run');
      }
    });
    h.supervisor.setWorkspaceClaimGuard(guard);

    await expect(
      h.supervisor.startTurn(h.workspace.id, baseOpts, collectSink().sink),
    ).rejects.toThrow('workspace is claimed by an active meta run');
    expect(await h.recorder.history(h.workspace.id)).toEqual([]);

    const internal = collectSink();
    await h.supervisor.startTurn(
      h.workspace.id,
      { ...baseOpts, metaRunId: 'run-owner' },
      internal.sink,
    );
    await internal.done;
    await waitForFinalized(h.recorder, h.workspace.id);
    expect(guard).toHaveBeenLastCalledWith(h.workspace.id, 'run-owner');
    expect(await h.recorder.history(h.workspace.id)).toHaveLength(1);
  });

  it('persists the display prompt and selected knowledge separately', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    const h = await makeHarness(db, new MockHarness());
    const { sink, done, events } = collectSink();

    await h.supervisor.startTurn(
      h.workspace.id,
      {
        ...baseOpts,
        prompt:
          'hello\n\n<project_knowledge>private context</project_knowledge>',
        displayPrompt: 'hello',
        knowledgeSources: [{ path: 'index.md', title: 'Project knowledge' }],
        knowledgeRetrieval: {
          requestedProvider: 'qmd',
          providerUsed: 'qmd',
          searchEnabled: true,
          searchStatus: 'completed',
          candidateCount: 1,
          selectedCount: 1,
          catalogFallback: false,
          maxContextTokens: 12_000,
        },
      },
      sink,
    );
    await done;
    await h.supervisor.quitAll();

    const turns = await h.recorder.history(h.workspace.id);
    expect(turns[0].events[0]?.event).toEqual({
      kind: 'user_message',
      text: 'hello',
    });
    expect(
      turns[0].events.find(({ event }) => event.kind === 'knowledge_context')
        ?.event,
    ).toEqual({
      kind: 'knowledge_context',
      sources: [{ path: 'index.md', title: 'Project knowledge' }],
      retrieval: {
        requestedProvider: 'qmd',
        providerUsed: 'qmd',
        searchEnabled: true,
        searchStatus: 'completed',
        candidateCount: 1,
        selectedCount: 1,
        catalogFallback: false,
        maxContextTokens: 12_000,
      },
    });
    expect(events).toContainEqual({
      kind: 'knowledge_context',
      sources: [{ path: 'index.md', title: 'Project knowledge' }],
      retrieval: {
        requestedProvider: 'qmd',
        providerUsed: 'qmd',
        searchEnabled: true,
        searchStatus: 'completed',
        candidateCount: 1,
        selectedCount: 1,
        catalogFallback: false,
        maxContextTokens: 12_000,
      },
    });
  });

  it('sanitizes auth, workspace, control, and MCP temp paths before stream and persistence', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    const mock = new MockHarness({
      script: () => [
        {
          event: {
            kind: 'error',
            message:
              'token=super-secret /tmp/repo/demo-paris /private/control.json /tmp/harness-mcp-123/mcp.json',
          },
        },
      ],
    });
    const h = await makeHarness(db, mock);
    const { sink, done, events } = collectSink();

    await h.supervisor.startTurn(h.workspace.id, baseOpts, sink);
    await done;
    await waitForFinalized(h.recorder, h.workspace.id);

    const visibleError = events.find((event) => event.kind === 'error');
    expect(visibleError).toEqual({
      kind: 'error',
      message: 'token=[redacted] [private path] [private path] [private path]',
    });
    const history = await h.recorder.history(h.workspace.id);
    expect(history[0].events).toContainEqual(
      expect.objectContaining({ event: visibleError }),
    );
    expect(JSON.stringify(history)).not.toContain('super-secret');
    expect(JSON.stringify(history)).not.toMatch(/\/(?:private|tmp)\//);
  });

  it('interrupt records an interrupted turn and clears the registry', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    const mock = new MockHarness({
      defaultDelayMs: 30,
      script: () => [
        { event: { kind: 'text', delta: 'a' } },
        { event: { kind: 'text', delta: 'b' } },
        { event: { kind: 'text', delta: 'c' } },
        { event: { kind: 'turn_end' } },
      ],
    });
    const h = await makeHarness(db, mock);
    const { sink, done } = collectSink();

    await h.supervisor.startTurn(h.workspace.id, baseOpts, sink);
    await h.supervisor.interrupt(h.workspace.id);
    await done;
    await waitForFinalized(h.recorder, h.workspace.id);

    const turns = await h.recorder.history(h.workspace.id);
    expect(turns[0].status).toBe('interrupted');
    expect(h.supervisor.isActive(h.workspace.id)).toBe(false);
  });

  it('Stop clears busy after force-killing a parent and child that ignore SIGTERM', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    let activeSink: StreamSink<AgentEvent> | undefined;
    let parentPid = 0;
    const adapter: Harness = {
      id: 'claude_code',
      capabilities: () => ({
        supportsResume: true,
        supportsMcp: true,
        supportsPlanMode: true,
        rawTerminalFallback: false,
      }),
      detect: async () => ({ installed: true, authenticated: true }),
      startTurn: async (_opts, sink) => {
        activeSink = sink;
        const script = [
          "const { spawn } = require('node:child_process')",
          "process.on('SIGTERM', () => {})",
          "spawn(process.execPath, ['-e', \"process.on('SIGTERM', () => {}); setInterval(() => {}, 30000)\"], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })",
          'setInterval(() => {}, 30000)',
        ].join(';');
        const parent = spawn(process.execPath, ['-e', script], {
          stdio: 'ignore',
          env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        });
        parentPid = parent.pid as number;
        return {
          sessionId: 'tree-stop',
          interrupt: async () => {
            await treeKillEscalate(parentPid, 150);
            activeSink?.push({ kind: 'turn_end' });
            activeSink?.end();
          },
        };
      },
    };
    const h = await makeHarness(db, adapter);
    const collected = collectSink();
    await h.supervisor.startTurn(h.workspace.id, baseOpts, collected.sink);
    expect(h.supervisor.isActive(h.workspace.id)).toBe(true);

    const started = Date.now();
    await h.supervisor.interrupt(h.workspace.id);
    await collected.done;
    await waitUntil(() => !h.supervisor.isActive(h.workspace.id), 2_000);

    expect(Date.now() - started).toBeLessThan(2_000);
    expect(h.supervisor.isActive(h.workspace.id)).toBe(false);
    await h.supervisor.quitAll();
  });

  it('idle watchdog stops a silent turn and clears busy with a bounded error', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    let activeSink: StreamSink<AgentEvent> | undefined;
    const interrupt = vi.fn(async () => {
      activeSink?.push({ kind: 'turn_end' });
      activeSink?.end();
    });
    const adapter: Harness = {
      id: 'claude_code',
      capabilities: () => ({
        supportsResume: true,
        supportsMcp: true,
        supportsPlanMode: true,
        rawTerminalFallback: false,
      }),
      detect: async () => ({ installed: true, authenticated: true }),
      startTurn: async (_opts, sink) => {
        activeSink = sink;
        return { sessionId: 'silent', interrupt };
      },
    };
    const getWatchdogTimeouts = vi.fn(
      (_mode: StartTurnOpts['mode'], _harnessId: HarnessId) => ({ idleMs: 25 }),
    );
    const h = await makeHarness(db, adapter, getWatchdogTimeouts);
    const collected = collectSink();
    await h.supervisor.startTurn(h.workspace.id, baseOpts, collected.sink);

    await collected.done;
    await waitForFinalized(h.recorder, h.workspace.id);

    expect(interrupt).toHaveBeenCalledOnce();
    expect(getWatchdogTimeouts).toHaveBeenCalledWith(undefined, 'claude_code');
    expect(h.supervisor.isActive(h.workspace.id)).toBe(false);
    expect(collected.events).toContainEqual({
      kind: 'error',
      message: 'Agent produced no progress before the configured idle limit.',
    });
  });

  it('clears busy at the hard deadline when a stopped provider never emits an exit', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    const interrupt = vi.fn(async () => undefined);
    const adapter: Harness = {
      id: 'claude_code',
      capabilities: () => ({
        supportsResume: true,
        supportsMcp: true,
        supportsPlanMode: true,
        rawTerminalFallback: false,
      }),
      detect: async () => ({ installed: true, authenticated: true }),
      startTurn: async () => ({ sessionId: 'wedged', interrupt }),
    };
    const h = await makeHarness(db, adapter, undefined, 25);
    const collected = collectSink();
    await h.supervisor.startTurn(h.workspace.id, baseOpts, collected.sink);

    await h.supervisor.interrupt(h.workspace.id);
    await collected.done;
    await waitForFinalized(h.recorder, h.workspace.id);

    expect(interrupt).toHaveBeenCalledOnce();
    expect(h.supervisor.isActive(h.workspace.id)).toBe(false);
    expect((await h.recorder.history(h.workspace.id))[0]?.status).toBe(
      'interrupted',
    );
  });

  it('delivers an interrupt requested while the adapter is still starting', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    let resolveStart!: (handle: TurnHandle) => void;
    let activeSink: StreamSink<AgentEvent> | undefined;
    const started = new Promise<TurnHandle>((resolve) => {
      resolveStart = resolve;
    });
    const interrupt = vi.fn(async () => {
      activeSink?.push({ kind: 'turn_end' });
      activeSink?.end();
    });
    const adapter: Harness = {
      id: 'claude_code',
      capabilities: () => ({
        supportsResume: true,
        supportsMcp: true,
        supportsPlanMode: true,
        rawTerminalFallback: false,
      }),
      detect: async () => ({ installed: true, authenticated: true }),
      startTurn: async (_opts, sink) => {
        activeSink = sink;
        return started;
      },
    };
    const h = await makeHarness(db, adapter);
    const collected = collectSink();
    const startPromise = h.supervisor.startTurn(
      h.workspace.id,
      baseOpts,
      collected.sink,
    );

    await waitUntil(
      () => h.supervisor.getActiveTurnId(h.workspace.id) !== undefined,
    );
    await h.supervisor.interrupt(h.workspace.id);
    expect(interrupt).not.toHaveBeenCalled();

    resolveStart({ sessionId: 'late-session', interrupt });
    await startPromise;
    await collected.done;
    await waitForFinalized(h.recorder, h.workspace.id);

    expect(interrupt).toHaveBeenCalledOnce();
    expect((await h.recorder.history(h.workspace.id))[0]?.status).toBe(
      'interrupted',
    );
  });

  it('delivers a context force-stop requested while the turn is still being reserved', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    let resolveWorkspace!: (workspace: Workspace) => void;
    const workspaceReady = new Promise<Workspace>((resolve) => {
      resolveWorkspace = resolve;
    });
    let activeSink: StreamSink<AgentEvent> | undefined;
    const forceInterrupt = vi.fn(async () => {
      activeSink?.push({ kind: 'turn_end' });
      activeSink?.end();
    });
    const adapter: Harness = {
      id: 'claude_code',
      capabilities: () => ({
        supportsResume: true,
        supportsMcp: true,
        supportsPlanMode: true,
        rawTerminalFallback: false,
      }),
      detect: async () => ({ installed: true, authenticated: true }),
      startTurn: async (_opts, sink) => {
        activeSink = sink;
        return {
          sessionId: 'reserved-session',
          interrupt: vi.fn(async () => undefined),
          forceInterrupt,
        };
      },
    };
    const h = await makeHarness(
      db,
      adapter,
      undefined,
      undefined,
      () => workspaceReady,
    );
    const context = await new ChatContextsRepo(db).create({
      workspaceId: h.workspace.id,
      label: 'Closing context',
    });
    const contextId = context.id;
    const collected = collectSink();
    const startPromise = h.supervisor.startContextTurn(
      h.workspace.id,
      contextId,
      baseOpts,
      collected.sink,
    );

    await waitUntil(() =>
      h.supervisor.isContextActive(h.workspace.id, contextId),
    );
    await h.supervisor.forceInterruptContext(h.workspace.id, contextId);
    expect(forceInterrupt).not.toHaveBeenCalled();

    resolveWorkspace(h.workspace);
    await startPromise;
    await collected.done;
    await waitForFinalized(h.recorder, h.workspace.id);

    expect(forceInterrupt).toHaveBeenCalledOnce();
    expect((await h.recorder.history(h.workspace.id))[0]?.status).toBe(
      'interrupted',
    );
  });

  it('delivers one provider interrupt across repeated interrupt and quit requests', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    const interrupt = vi.fn(async () => undefined);
    const adapter: Harness = {
      id: 'claude_code',
      capabilities: () => ({
        supportsResume: true,
        supportsMcp: true,
        supportsPlanMode: true,
        rawTerminalFallback: false,
      }),
      detect: async () => ({ installed: true, authenticated: true }),
      startTurn: async () => ({ sessionId: 'held-session', interrupt }),
    };
    const h = await makeHarness(db, adapter);
    const collected = collectSink();
    await h.supervisor.startTurn(h.workspace.id, baseOpts, collected.sink);

    await Promise.all([
      h.supervisor.interrupt(h.workspace.id),
      h.supervisor.interrupt(h.workspace.id),
    ]);
    await h.supervisor.quitAll();

    expect(interrupt).toHaveBeenCalledOnce();
  });

  it('persists the captured session id and forwards an explicit resume id', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    const seen: (string | undefined)[] = [];
    const mock = new MockHarness({
      defaultDelayMs: 0,
      script: (opts) => {
        seen.push(opts.sessionId);
        return [{ event: { kind: 'turn_end' } }];
      },
    });
    const h = await makeHarness(db, mock);

    // Turn 1: no resume id supplied → the supervisor persists the captured session id
    // onto the turn row (so the IPC layer can `--resume` it next time).
    const s1 = collectSink();
    await h.supervisor.startTurn(h.workspace.id, baseOpts, s1.sink);
    await s1.done;
    await waitForFinalized(h.recorder, h.workspace.id);

    expect(seen[0]).toBeUndefined();
    const afterFirst = await h.recorder.history(h.workspace.id);
    expect(afterFirst[0].sessionId).toBe('mock-session-1');
    // The recorder can surface it for the next turn's resume.
    expect(await h.recorder.latestSessionId(h.workspace.id)).toBe(
      'mock-session-1',
    );

    // Turn 2: an explicit resume id (what the producer would resolve) reaches the adapter.
    const s2 = collectSink();
    await h.supervisor.startTurn(
      h.workspace.id,
      { ...baseOpts, sessionId: 'mock-session-1' },
      s2.sink,
    );
    await s2.done;
    await waitForFinalized(h.recorder, h.workspace.id);

    expect(seen[1]).toBe('mock-session-1');
  });

  it('never persists a fork source session when provider startup fails', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    const adapter: Harness = {
      id: 'claude_code',
      capabilities: () => ({
        supportsResume: true,
        supportsMcp: true,
        supportsPlanMode: true,
        rawTerminalFallback: false,
      }),
      detect: async () => ({ installed: true, authenticated: true }),
      startTurn: async () => {
        throw new Error('provider fork failed');
      },
    };
    const h = await makeHarness(db, adapter);

    await expect(
      h.supervisor.startTurn(
        h.workspace.id,
        {
          ...baseOpts,
          sessionId: 'source-session-must-not-be-resumed',
          forkSession: true,
        },
        collectSink().sink,
      ),
    ).rejects.toThrow('provider fork failed');

    const [failed] = await h.recorder.history(h.workspace.id);
    expect(failed.status).toBe('error');
    expect(failed.sessionId).toBeNull();
    expect(await h.recorder.latestSessionId(h.workspace.id)).toBeUndefined();
  });

  it('never persists a fork source session when the provider emits no new session id', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    const adapter: Harness = {
      id: 'claude_code',
      capabilities: () => ({
        supportsResume: true,
        supportsMcp: true,
        supportsPlanMode: true,
        rawTerminalFallback: false,
      }),
      detect: async () => ({ installed: true, authenticated: true }),
      startTurn: async (_opts, sink) => {
        sink.push({ kind: 'error', message: 'fork ended before session id' });
        sink.end();
        return { sessionId: '', interrupt: vi.fn() };
      },
    };
    const h = await makeHarness(db, adapter);
    const collected = collectSink();

    await h.supervisor.startTurn(
      h.workspace.id,
      {
        ...baseOpts,
        sessionId: 'source-session-must-not-be-resumed',
        forkSession: true,
      },
      collected.sink,
    );
    await collected.done;
    await waitForFinalized(h.recorder, h.workspace.id);

    const [failed] = await h.recorder.history(h.workspace.id);
    expect(failed.status).toBe('error');
    expect(failed.sessionId).toBeNull();
    expect(await h.recorder.latestSessionId(h.workspace.id)).toBeUndefined();
  });

  it('persists a session id that becomes available after the handle resolves', async () => {
    db = openDb(join(tmpDir, 'test.db'));
    let providerSink: StreamSink<AgentEvent> | undefined;
    const handle: TurnHandle = {
      sessionId: '',
      interrupt: async () => undefined,
    };
    const adapter: Harness = {
      id: 'claude_code',
      capabilities: () => ({
        supportsResume: true,
        supportsMcp: true,
        supportsPlanMode: true,
        rawTerminalFallback: false,
      }),
      detect: async () => ({ installed: true, authenticated: true }),
      startTurn: async (_opts, sink) => {
        providerSink = sink;
        return handle;
      },
    };
    const h = await makeHarness(db, adapter);
    const collected = collectSink();

    await h.supervisor.startTurn(h.workspace.id, baseOpts, collected.sink);
    handle.sessionId = 'late-provider-session';
    providerSink?.push({ kind: 'turn_end' });
    providerSink?.end();
    await collected.done;
    await waitForFinalized(h.recorder, h.workspace.id);

    expect((await h.recorder.history(h.workspace.id))[0].sessionId).toBe(
      'late-provider-session',
    );
  });
});

describe('external session controls', () => {
  async function fixture(ready?: Promise<void>) {
    db = openDb(join(tmpDir, 'test.db'));
    const adapter = new MockHarness();
    const providers: StreamSink<AgentEvent>[] = [];
    const interrupt = vi.fn(async () => providers.at(-1)!.end());
    vi.spyOn(adapter, 'startTurn').mockImplementation(async (_opts, sink) => {
      providers.push(sink);
      await ready;
      return { sessionId: 'session', interrupt };
    });
    const h = await makeHarness(db, adapter);
    const { id: ws, projectId } = h.workspace;
    const chat = await new ChatContextsRepo(db).create({
      workspaceId: ws,
      label: 'manual',
    });
    const ctx = {
      db,
      harness: h.supervisor,
      workspaces: { get: async () => h.workspace },
    } as unknown as AppContext;
    const start = async () => {
      await h.supervisor.startContextTurn(
        ws,
        chat.id,
        baseOpts,
        collectSink().sink,
      );
      return h.supervisor.getContextActiveTurnId(ws, chat.id)!;
    };
    return {
      ...h,
      start,
      chat,
      providers,
      interrupt,
      projects: [projectId],
      dispatch: createSessionOperations(ctx),
      snapshot: (id: string) => sessionSnapshot(ctx, id, [projectId]),
    };
  }

  it('observes metadata only and persists one manual finish after explicit consent', async () => {
    const h = await fixture();
    const first = vi.fn(),
      second = vi.fn();
    const detach = h.supervisor.observeTurns(first);
    h.supervisor.observeTurns(second);
    const turnId = await h.start();
    detach();
    const approve = vi.fn(async (_detail: string) => true);
    const finish = () =>
      h.dispatch('session.finish', { turnId }, h.projects, approve);
    expect(await h.snapshot(turnId)).toMatchObject({ status: 'running' });
    h.providers[0].push({ kind: 'text', delta: '<harness_know' });
    h.providers[0].push({
      kind: 'text',
      delta: 'ledge_proposal>private</harness_knowledge_proposal>',
    });
    await expect(finish()).rejects.toThrow();
    expect(approve).not.toHaveBeenCalled();
    h.providers[0].push({ kind: 'text', delta: 'visible answer' });
    await expect(
      h.dispatch('session.finish', { turnId }, [], approve),
    ).rejects.toThrow('denied');
    await expect(
      h.dispatch('session.finish', { turnId }, h.projects, async () => false),
    ).rejects.toThrow('denied');
    expect(h.interrupt).not.toHaveBeenCalled();
    await finish();
    expect(approve).toHaveBeenCalledWith(
      expect.stringContaining('Child services may stop'),
    );
    h.providers[0].push({ kind: 'turn_end' });
    expect(await h.snapshot(turnId)).toMatchObject({
      turnId,
      status: 'completed',
    });
    expect(h.notify.turnDone).toHaveBeenCalledTimes(1);
    expect(first.mock.calls.some(([e]) => e.type === 'terminal')).toBe(false);
    expect(
      second.mock.calls.filter(([e]) => e.type === 'terminal'),
    ).toHaveLength(1);
    expect(JSON.stringify(second.mock.calls)).not.toMatch(
      /private|visible answer/,
    );
  });

  it('rejects a stale stop after approval and interrupts only the replacement on explicit request', async () => {
    const h = await fixture();
    const turnId = await h.start();
    let next = '';
    await expect(
      h.dispatch('session.stop', { turnId }, h.projects, async () => {
        h.providers[0].end();
        await h.supervisor.waitForFinalization(turnId);
        next = await h.start();
        return true;
      }),
    ).rejects.toThrow();
    expect(h.interrupt).not.toHaveBeenCalled();
    expect(await h.snapshot(turnId)).toMatchObject({ status: 'error' });
    await h.dispatch(
      'session.stop',
      { turnId: next },
      h.projects,
      async () => true,
    );
    expect(await h.snapshot(next)).toMatchObject({ status: 'interrupted' });
  });

  it('delivers a stop once even before an adapter returns its handle', async () => {
    let release!: () => void;
    const h = await fixture(
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    const starting = h.start();
    await waitUntil(() => h.providers.length === 1);
    const turnId = h.supervisor.getContextActiveTurnId(
      h.workspace.id,
      h.chat.id,
    )!;
    const stop = () =>
      h.dispatch('session.stop', { turnId }, h.projects, async () => true);
    await stop();
    await expect(stop()).rejects.toThrow();
    expect(h.interrupt).not.toHaveBeenCalled();
    release();
    await starting;
    expect(h.interrupt).toHaveBeenCalledTimes(1);
    expect(await h.snapshot(turnId)).toMatchObject({ status: 'interrupted' });
  });

  it('waits for durable usage even after the live registry clears', async () => {
    const h = await fixture();
    const id = await h.start();
    const usage = {
      inputTokens: 21,
      outputTokens: 0,
      cachedInputTokens: 2,
      cacheWriteInputTokens: 1,
    };
    h.providers[0].push({ kind: 'turn_end', usage });
    expect(await h.snapshot(id)).toMatchObject({ status: 'completed', usage });
  });

  it('does not report completion when the terminal write fails', async () => {
    const h = await fixture();
    const observer = vi.fn();
    h.supervisor.observeTurns(observer);
    const id = await h.start();
    vi.spyOn(h.recorder, 'endTurn').mockRejectedValueOnce(
      new Error('disk full'),
    );
    h.providers[0].push({ kind: 'turn_end' });
    await expect(h.snapshot(id)).rejects.toThrow('persistence_failed');
    expect(observer.mock.calls.some(([e]) => e.type === 'terminal')).toBe(
      false,
    );
  });
});
