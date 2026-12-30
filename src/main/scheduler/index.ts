// TaskScheduler — the main-process service that fires per-workspace scheduled tasks
// (Phase 12, design doc §5.4). It owns a tick loop (default every 30s), boot-time
// reconciliation, busy→queued handling with a drain on turn-end, and turning a due task
// into a real agent turn THROUGH the existing `HarnessSupervisor`.
//
// LOAD-BEARING INVARIANTS:
//   - NEVER bypass the supervisor. `harness.startTurn` gives us persistence (TurnRecorder),
//     the workspace status machine, native notifications, and the checkpoint hook for free
//     (Findings §3.9). The scheduler only mirrors the turn's events to the reserved
//     `turn:event` broadcast and advances the task's own state row.
//   - `running`-before-`startTurn` write + a per-tick de-dupe + a `ticking` re-entrancy flag
//     prevent double-fires; a supervisor `conflict` (a user turn raced us) re-queues.
//   - `missed` is assigned ONLY at boot reconciliation (repo.reconcileOnBoot). A late tick
//     while the app is running (laptop sleep/wake) still fires the task.
//   - Every scheduler-originated execution starts with an empty provider context. Tasks
//     are independent work items even when they share a workspace, so `opts.sessionId`
//     is always undefined. Ordinary chat turns own their separate resume semantics.

import type { AgentEvent, StartTurnOpts } from '@shared/harness';
import { createHash } from 'node:crypto';
import type { MetaRunSummary } from '@shared/agents';
import type { EventChannel, EventPayload, StreamSink } from '@shared/ipc';
import type { ScheduledTask } from '@shared/tasks';
import type { Workspace } from '@shared/models';
import { AppError } from '@shared/errors';
import { logger } from '../logging';
import type { HarnessSupervisor } from '../harness/supervisor';
import type { ScheduledTasksRepo } from '../db/repos/tasks';
import type { MetaHarnessService } from '../meta-harness';
import { parseStoredAgentSnapshot } from '../agents/snapshot';
import { sanitizeErrorMessage } from '../security/sanitize-error';
import type { TurnPreparationService } from '../harness/turnPreparation';

/** Default tick cadence — timestamp-compared so a task due during sleep fires on wake. */
const DEFAULT_TICK_INTERVAL_MS = 30_000;

/** Injected collaborators (all narrowed to just what the scheduler needs, for testability). */
export interface TaskSchedulerDeps {
  repo: ScheduledTasksRepo;
  harness: Pick<
    HarnessSupervisor,
    'startTurn' | 'isActive' | 'getActiveTurnId'
  > &
    Partial<Pick<HarnessSupervisor, 'turnIdForSink'>>;
  /** Resolve a workspace (to pick its worktree + harness). */
  getWorkspace: (id: string) => Promise<Workspace | null>;
  /** Shared project-aware settings and knowledge preparation. */
  turnPreparation: Pick<TurnPreparationService, 'prepareTurn' | 'discard'>;
  /** Broadcast a typed event to the renderer(s). */
  emit: <K extends EventChannel>(event: K, payload: EventPayload<K>) => void;
  /** Injectable clock for tests. Defaults to `Date.now`. */
  now?: () => number;
  /** Tick cadence override for tests. Defaults to 30s. */
  tickIntervalMs?: number;
}

export class TaskScheduler {
  private readonly deps: TaskSchedulerDeps;
  private readonly now: () => number;
  private readonly tickIntervalMs: number;
  private timer: ReturnType<typeof setInterval> | undefined;
  /** Re-entrancy guard so a slow tick can't overlap the next interval fire. */
  private ticking = false;
  private readonly drainingWorkspaces = new Set<string>();
  private metaHarness:
    | Pick<
        MetaHarnessService,
        'start' | 'onTerminal' | 'onClaimsReleased' | 'isWorkspaceClaimed'
      >
    | undefined;
  private stopClaimListener: (() => void) | undefined;

  constructor(deps: TaskSchedulerDeps) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
    this.tickIntervalMs = deps.tickIntervalMs ?? DEFAULT_TICK_INTERVAL_MS;
  }

  setMetaHarness(
    service: Pick<
      MetaHarnessService,
      'start' | 'onTerminal' | 'onClaimsReleased' | 'isWorkspaceClaimed'
    >,
  ): void {
    this.stopClaimListener?.();
    this.metaHarness = service;
    this.stopClaimListener = service.onClaimsReleased((workspaceIds) => {
      for (const workspaceId of workspaceIds)
        this.onWorkspaceTurnEnd(workspaceId);
    });
  }

  /**
   * Reconcile boot-time state (overdue/queued → missed; stale running → done/error),
   * emit a `task:changed` per affected workspace, run one immediate tick, then start the
   * interval. Safe to call once on `whenReady`.
   */
  async start(): Promise<void> {
    try {
      const affected = await this.deps.repo.reconcileOnBoot(this.now());
      for (const workspaceId of affected) {
        this.deps.emit('task:changed', { workspaceId });
      }
    } catch (err) {
      logger.error(`[scheduler] boot reconcile failed: ${errText(err)}`);
    }
    await this.tick();
    this.timer = setInterval(() => {
      void this.tick();
    }, this.tickIntervalMs);
  }

  /** Stop the tick loop. Idempotent. In-flight turns are the supervisor's to tear down. */
  stop(): void {
    if (this.timer !== undefined) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    this.stopClaimListener?.();
    this.stopClaimListener = undefined;
  }

  /**
   * Drain hook fired from the supervisor's `onTurnEnd` (via `src/main/index.ts`). Starts
   * the oldest `queued` task for the workspace — its own turn-end drains the next, so the
   * queue empties one-per-turn-end (FIFO). Fire-and-forget with its own error handling so
   * a drain failure can never wedge the finalize path.
   */
  onWorkspaceTurnEnd(workspaceId: string): void {
    if (this.drainingWorkspaces.has(workspaceId)) return;
    this.drainingWorkspaces.add(workspaceId);
    void (async () => {
      if (this.deps.harness.isActive(workspaceId)) return;
      const next = await this.deps.repo.nextQueued(workspaceId);
      if (next) {
        await this.runTask(next);
      }
    })()
      .catch((err) => {
        logger.error(
          `[scheduler] drain for ${workspaceId} failed: ${errText(err)}`,
        );
      })
      .finally(() => {
        this.drainingWorkspaces.delete(workspaceId);
      });
  }

  /**
   * Fire a task immediately (queues if the workspace is busy). Shared by the `task:runNow`
   * IPC handler; returns the task's fresh state after the operation.
   */
  async runNow(id: string): Promise<ScheduledTask> {
    const task = await this.deps.repo.get(id);
    await this.fireOrQueue(task);
    return this.deps.repo.get(id);
  }

  /** External consent covers one immediate execution, never a deferred
   * launch after the requesting client or its grant has disappeared. */
  async runApproved(
    task: ScheduledTask,
    check: () => void,
  ): Promise<ScheduledTask> {
    if (
      this.deps.harness.isActive(task.workspaceId) ||
      this.metaHarness?.isWorkspaceClaimed(task.workspaceId)
    )
      throw new AppError('conflict', 'Workspace is busy.');
    const runId = await this.runTask(task, check);
    check();
    if (!runId) throw new Error('execution_failed');
    const saved = await this.deps.repo.get(task.id);
    if (runId !== (saved.metaRunId ?? saved.turnId))
      throw new Error('outcome_unknown');
    return saved;
  }

  /**
   * One tick: fire (or queue) every due `scheduled` task. Re-entrancy-guarded. Within a
   * single tick a workspace fires AT MOST ONCE — later due tasks for the same workspace are
   * queued (the fired turn's end drains them), which also sidesteps the concurrent-start
   * race on the supervisor registry.
   */
  private async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const due = await this.deps.repo.listDue(this.now());
      const firedThisTick = new Set<string>();
      for (const task of due) {
        if (
          this.deps.harness.isActive(task.workspaceId) ||
          this.metaHarness?.isWorkspaceClaimed(task.workspaceId) === true ||
          firedThisTick.has(task.workspaceId)
        ) {
          await this.deps.repo.claim(task, 'queued');
          this.deps.emit('task:changed', { workspaceId: task.workspaceId });
        } else {
          firedThisTick.add(task.workspaceId);
          void this.runTask(task).catch((err) => {
            logger.error(
              `[scheduler] runTask ${task.id} failed: ${errText(err)}`,
            );
          });
        }
      }
    } catch (err) {
      logger.error(`[scheduler] tick failed: ${errText(err)}`);
    } finally {
      this.ticking = false;
    }
  }

  /** Queue when busy, else run. */
  private async fireOrQueue(task: ScheduledTask): Promise<void> {
    if (
      this.deps.harness.isActive(task.workspaceId) ||
      this.metaHarness?.isWorkspaceClaimed(task.workspaceId) === true
    ) {
      await this.deps.repo.claim(task, 'queued');
      this.deps.emit('task:changed', { workspaceId: task.workspaceId });
    } else {
      await this.runTask(task);
    }
  }

  /**
   * Turn one task into an agent turn through the supervisor (mirrors the `turn:start`
   * producer, register.ts:322-399, minus the scoped stream). Sets `running` BEFORE starting
   * (double-fire guard), resolves task settings with a fresh provider session, buffers sink
   * events until the turnId is known, then mirrors each as a
   * `turn:event` broadcast. Terminal events advance the task row; a `conflict` re-queues.
   */
  private async runTask(
    task: ScheduledTask,
    check?: () => void,
  ): Promise<string | undefined> {
    const { repo, harness, emit } = this.deps;
    const workspaceId = task.workspaceId;

    // 1) running-before-start (double-fire guard) + clear any stale error.
    await repo.claim(task, 'running', check);
    emit('task:changed', { workspaceId });

    // 2) resolve the workspace; missing/archived → error.
    const workspace = await this.deps.getWorkspace(workspaceId);
    if (
      !workspace ||
      workspace.status === 'archived' ||
      !workspace.worktreePath
    ) {
      await repo.setState(task.id, 'error', {
        errorMessage: 'workspace unavailable (archived?)',
      });
      emit('task:changed', { workspaceId });
      return;
    }

    if (task.agentId) {
      return this.runMetaTask(task, workspace.projectId, check);
    }

    // 3) Build task-specific opts. Scheduler executions are isolated work items, so they
    // never inherit the workspace's latest provider session.
    let opts: StartTurnOpts;
    try {
      opts = await this.deps.turnPreparation.prepareTurn(
        workspace,
        {
          workspaceDir: workspace.worktreePath,
          prompt: task.prompt,
          attachments: task.attachments ?? [],
          sessionId: undefined,
          mode: task.mode ?? undefined,
          model: task.model ?? undefined,
          effort: task.effort ?? undefined,
        },
        'scheduled',
        task.harnessOverride ?? workspace.harness,
      );
    } catch (error) {
      await repo.setState(task.id, 'error', {
        errorMessage: sanitizeErrorMessage(error, 'failed to prepare turn'),
      });
      emit('task:changed', { workspaceId });
      return;
    }

    // 4) sink: buffer events until the turnId is known, then mirror each as `turn:event`.
    let turnId: string | undefined;
    let terminalHandled = false;
    let pendingTerminal: AgentEvent | undefined;
    const buffered: AgentEvent[] = [];

    const mirror = (event: AgentEvent): void => {
      if (turnId !== undefined) {
        emit('turn:event', { workspaceId, turnId, event });
      } else {
        buffered.push(event);
      }
    };
    const flush = (): void => {
      if (turnId === undefined) return;
      for (const event of buffered) {
        emit('turn:event', { workspaceId, turnId, event });
      }
      buffered.length = 0;
    };
    const applyTerminal = async (event: AgentEvent): Promise<void> => {
      if (terminalHandled) return;
      terminalHandled = true;
      if (event.kind === 'turn_end') {
        await repo.setState(task.id, 'done', turnId ? { turnId } : {});
      } else if (event.kind === 'error') {
        await repo.setState(task.id, 'error', {
          ...(turnId ? { turnId } : {}),
          errorMessage: sanitizeErrorMessage(event.message),
        });
      }
      emit('task:changed', { workspaceId });
    };

    const sink: StreamSink<AgentEvent> = {
      push: (event) => {
        mirror(event);
        if (event.kind === 'turn_end' || event.kind === 'error') {
          if (turnId === undefined) {
            pendingTerminal = event; // defer until we know the turnId
          } else {
            void applyTerminal(event).catch((err) =>
              logger.error(
                `[scheduler] terminal for ${task.id} failed: ${errText(err)}`,
              ),
            );
          }
        }
      },
      end: () => {
        /* the supervisor owns turn persistence; nothing to flush here */
      },
      error: (e) => {
        const event: AgentEvent = {
          kind: 'error',
          message: sanitizeErrorMessage(e),
        };
        mirror(event);
        if (turnId === undefined) {
          pendingTerminal = event;
        } else {
          void applyTerminal(event).catch((err) =>
            logger.error(
              `[scheduler] terminal(error) for ${task.id} failed: ${errText(err)}`,
            ),
          );
        }
      },
    };

    // 5) start the turn through the supervisor; conflict → re-queue; other throw → error.
    let turnAccepted = false;
    try {
      check?.();
      const handle = await harness.startTurn(
        workspaceId,
        opts,
        sink,
        task.harnessOverride ?? undefined,
      );
      turnAccepted = true;
      turnId = harness.turnIdForSink
        ? harness.turnIdForSink(sink)
        : harness.getActiveTurnId(workspaceId);
      if (turnId !== undefined && !terminalHandled) {
        // Record the turn id so boot reconcile can join it; state stays `running`.
        await repo.setState(task.id, 'running', { turnId });
      }
      if (turnId !== undefined) {
        emit('task:turnStarted', {
          workspaceId,
          taskId: task.id,
          turnId,
          sessionId: handle.sessionId,
          prompt: task.prompt,
        });
      }
      flush();
      if (pendingTerminal !== undefined) {
        await applyTerminal(pendingTerminal);
      }
      return turnId;
    } catch (err) {
      if (!turnAccepted) this.deps.turnPreparation.discard(opts);
      if (!check && err instanceof AppError && err.code === 'conflict') {
        await repo.setState(task.id, 'queued');
      } else {
        await repo.setState(task.id, 'error', {
          errorMessage: sanitizeErrorMessage(err, 'failed to start turn'),
        });
      }
      emit('task:changed', { workspaceId });
      if (check) throw err;
      return undefined;
    }
  }

  private async runMetaTask(
    task: ScheduledTask,
    projectId: string,
    check?: () => void,
  ): Promise<string | undefined> {
    const meta = this.metaHarness;
    if (!meta) {
      await this.deps.repo.setState(task.id, 'error', {
        errorMessage: 'meta-agent service is unavailable',
      });
      this.deps.emit('task:changed', { workspaceId: task.workspaceId });
      return;
    }
    const stored = await this.deps.repo.getStoredAgentSnapshot(task.id);
    if (!stored) {
      await this.deps.repo.setState(task.id, 'error', {
        errorMessage: 'scheduled agent snapshot is missing',
      });
      this.deps.emit('task:changed', { workspaceId: task.workspaceId });
      return;
    }
    if (
      createHash('sha256').update(stored.json).digest('hex') !== stored.digest
    ) {
      await this.deps.repo.setState(task.id, 'error', {
        errorMessage: 'scheduled agent snapshot digest mismatch',
      });
      this.deps.emit('task:changed', { workspaceId: task.workspaceId });
      return;
    }
    let snapshot;
    try {
      snapshot = parseStoredAgentSnapshot(stored.json);
    } catch {
      await this.deps.repo.setState(task.id, 'error', {
        errorMessage: 'scheduled agent snapshot schema is invalid',
      });
      this.deps.emit('task:changed', { workspaceId: task.workspaceId });
      return;
    }
    try {
      check?.();
      const run = await meta.start(
        {
          projectId,
          agentId: task.agentId!,
          sourceWorkspaceId: task.workspaceId,
          goal: task.prompt,
        },
        snapshot,
      );
      await this.deps.repo.setMetaRunId(task.id, run.id);
      const finish = (terminal: MetaRunSummary): void => {
        void this.deps.repo
          .setState(
            task.id,
            terminal.status === 'completed' ? 'done' : 'error',
            terminal.status === 'completed'
              ? { errorMessage: null }
              : {
                  errorMessage: sanitizeErrorMessage(
                    terminal.error,
                    `meta run ${terminal.status}`,
                  ),
                },
          )
          .then(() =>
            this.deps.emit('task:changed', {
              workspaceId: task.workspaceId,
            }),
          );
      };
      await meta.onTerminal(run.id, finish);
      this.deps.emit('task:changed', { workspaceId: task.workspaceId });
      return run.id;
    } catch (error) {
      await this.deps.repo.setState(task.id, 'error', {
        errorMessage: sanitizeErrorMessage(error, 'failed to start meta run'),
      });
      this.deps.emit('task:changed', { workspaceId: task.workspaceId });
      if (check) throw error;
      return undefined;
    }
  }
}

/** Secret-free error text for logs. */
function errText(err: unknown): string {
  return sanitizeErrorMessage(err);
}
