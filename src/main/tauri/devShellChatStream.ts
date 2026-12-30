import { isDeepStrictEqual } from 'node:util';
import type { ChatHistory, EventPayload, TurnStreamChunk } from '@shared/ipc';
import { RESUME_PROMPT } from '@shared/sessionRecovery';
import { fixtureSeed, type FixtureProvider } from './devShellChatActions';
import {
  captureChildSession,
  childSession,
  clearedSeed,
  pendingSeed,
  selectForkInput,
  type ForkInput,
  type ForkIntent,
} from './devShellChatForkStream';
import { canAdmit, createFork, FORK_ERROR } from './devShellChatForkStore';
import { DELIVERY_SESSION, prepareFixtureResume } from './devShellChatResume';
import {
  parseOrdinaryStart,
  ordinaryTerminalStatus,
} from './devShellOrdinaryConcurrency';
import { childLineage, reserveChildHandles } from './devShellOrdinaryMixed';
import {
  establishedPredecessor,
  forkPairInput,
  forkPairSlot,
} from './devShellOrdinaryForkPair';
import { firstCompatible, pendingFirst } from './devShellOrdinaryForkFirst';
import {
  type FirstAdmission,
  type FirstRead,
  pinFirstRead,
  firstPairSlot,
  firstPeerValid,
  pendingBesideFirst,
} from './devShellOrdinaryForkFirstPair';
import { claimBesideFirst } from './devShellOrdinaryForkFirstPairStore';
import {
  firstEstablishedSlot,
  pendingBesideEstablished,
  establishedBesideFirst,
  establishedPeerValid,
} from './devShellOrdinaryForkFirstEstablished';
import { claimBesideEstablished } from './devShellOrdinaryForkFirstEstablishedStore';
import { claimFirst } from './devShellOrdinaryForkFirstStore';
import { captureEstablishedHandle } from './devShellOrdinaryMixedStore';
import { prepareOrdinaryResume } from './devShellOrdinaryResume';
import {
  exampleMarker,
  ordinaryCanStart,
  ordinaryExampleWitness,
} from './devShellOrdinaryFork';
import {
  captureOrdinaryChild,
  continuedChildInput,
  isChildTurn,
  ordinaryChildEvidence,
  ordinaryChildMarker,
  ordinaryProjection,
  spentChild,
} from './devShellOrdinaryForkExecution';
import {
  parseChildStart,
  saveOrdinaryChildHandle,
} from './devShellOrdinaryForkExecutionStore';
import {
  ordinaryClearTargets,
  ordinaryHistory,
  unrevertedTurns,
} from './devShellOrdinaryClear';
import type { ChatContextRecord, TurnRecord } from '@shared/models';
import type { Transaction } from 'kysely';
import type { Database } from '../db/schema';
import { CHAT_EDITS, parseEdit } from './devShellChatEditPolicy';
import {
  ordinaryEditAllowed,
  ordinaryTitleEligible,
  ordinaryTabTurns,
} from './devShellOrdinaryTabs';
import type { AppDatabase } from '../db/openAtPath';
import { ChatContextsRepo } from '../db/repos/chatContexts';
import { EventsRepo } from '../db/repos/events';
import { TurnsRepo } from '../db/repos/turns';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { AppError } from '../error';
import {
  WorkspaceStatusManager,
  type WorkspaceStatusEmitter,
} from '../workspace/status';
import type { DevShellWorkspaceReview } from './devShellWorkspaceReview';
import {
  decideChatStream,
  type StreamAction,
  type StreamPhase,
} from './devShellChatStreamState';
import {
  applyOrdinaryClear,
  appendOrdinaryFork,
  ordinaryForkInfo,
  canAdmitOrdinary,
  changeCount,
  ordinaryChatTitle,
  ordinarySnapshot,
  TIMEOUT_MESSAGE,
  reply,
  requireStream,
  streamSnapshot,
  validPrompt,
  type StreamWorkspace,
  type StreamSnapshot,
} from './devShellChatStreamStore';

const DEVELOPMENT = 'dev-workspace';

function mainFeed(owner: string) {
  requireStream(typeof owner === 'string' && /^main:[1-9][0-9]*$/u.test(owner));
  const feed = Number(owner.slice(5));
  requireStream(Number.isSafeInteger(feed));
  return feed;
}

const STREAM_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const DEADLINE_MS = 20_000;
const FIRST_DELTA_MS = 300;
const PACE_MS = 1500;
const MAX_STREAM_IDS = 512;
// Private sentry for a Stop received during the final checkout check.
// Only a known, rolled-back transaction can take this branch.
const STOP_BEFORE_COMMIT = new Error('Offline append superseded.');

interface Job {
  streamId: string;
  workspaceId: string;
  contextId: string;
  phase: StreamPhase;
  pendingPrompt?: string;
  childOwner?: string;
  establishedFrom?: string;
  firstSource?: string;
  claimed?: boolean;
  firstRead?: FirstRead;
  firstTitle?: string;
  admissionPeer?: Job;
  provisionalChild?: string;
  admittedId?: string;
  ordinaryOwner?: string;
  settling?: boolean;
  wake?: () => void;
}

type CommitSink = (
  requestId: string,
  receipt:
    | {
        ordinaryCommit: 'claim';
        contextId: string;
        sourceTurnId: string;
      }
    | {
        ordinaryCommit: 'admit' | 'capture' | 'settle';
        contextId: string;
        turnId: string;
      },
) => void;

export interface StreamOptions {
  stream?: true;
  ordinary?: true;
  resume?: true;
  forkStream?: true;
  forkProvider?: FixtureProvider;
  observeFork?: (input: ForkInput) => void;
  forkFault?: 'missing' | 'echo' | 'failure' | 'foreign';
  markForkAttempt?: () => Promise<void>;
  /** For in-memory executor assertions only. Never set by bootstrap. */
  observeResume?: (input: {
    prompt: string;
    sessionId: string | null;
    recovered: boolean;
  }) => void;
  streamBarrier?: (phase: string) => Promise<void>;
  holdStop?: true;
}

function fields(value: unknown, keys: string[]) {
  requireStream(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.getPrototypeOf(value) === Object.prototype &&
      Reflect.ownKeys(value).length === keys.length,
  );
  const result: Record<string, unknown> = Object.create(null);
  for (const key of keys) {
    const entry = Object.getOwnPropertyDescriptor(value, key);
    requireStream(entry?.enumerable && 'value' in entry);
    result[key] = entry.value;
  }
  return result;
}

function forkIntent(value: unknown): ForkIntent {
  const { intent, expectedLatestTurnId } = fields(value, [
    'intent',
    'expectedLatestTurnId',
  ]);
  requireStream(
    (intent === 'first' || intent === 'send' || intent === 'resume') &&
      (expectedLatestTurnId === null ||
        (typeof expectedLatestTurnId === 'string' &&
          expectedLatestTurnId.length === 36)),
  );
  return { intent, expectedLatestTurnId };
}

function parseStart(value: unknown, source?: string, fork?: FixtureProvider) {
  const { workspaceId, contextId, attachments, prompt, sessionId } = fields(
    value,
    ['workspaceId', 'contextId', 'attachments', 'prompt', 'sessionId'],
  );
  requireStream(
    (workspaceId === 'dev-workspace' || workspaceId === 'dev-empty') &&
      typeof contextId === 'string' &&
      (sessionId === null ||
        (source !== undefined && sessionId === DELIVERY_SESSION.sessionId) ||
        (fork &&
          (sessionId === fixtureSeed(fork).sessionId ||
            sessionId === childSession(contextId)))) &&
      (source === undefined ||
        (typeof source === 'string' &&
          source.length === 36 &&
          prompt === RESUME_PROMPT)) &&
      Array.isArray(attachments) &&
      attachments.length === 0 &&
      Reflect.ownKeys(attachments).length === 1 &&
      validPrompt(prompt),
  );
  return { workspaceId, contextId, prompt, sessionId };
}

function transition(job: Job, action: StreamAction, target = job.streamId) {
  const phase = decideChatStream(job.phase, action, job.streamId, target, 0);
  requireStream(phase);
  if (job.phase !== phase) {
    job.phase = phase;
    job.wake?.();
  }
}

function pause(job: Job, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      delete job.wake;
      resolve();
    };
    const timer = setTimeout(done, ms);
    job.wake = done;
  });
}

type Settlement = {
  turnId: string;
  establishedFrom?: string;
  firstSource?: string;
};

// All turns are created here. The only exception is the already-reconciled
// snapshot from boot. Every transaction compares all rows with the last
// committed state and checks its exact expected changes before publishing.
export class DevShellChatStream {
  private readonly jobs = new Map<string, Job>();
  private readonly used = new Set<string>();
  private readonly listed = new Set<string>();
  private readonly viewed = new Set<string>();
  private feed = 0;
  private readRevision = 0;
  private childRead = 0;
  private firstRead?: FirstRead;
  private editing = false;
  private readonly sendable = new Set<string>();
  private readonly settled = new Map<string, Settlement>();
  private readonly detachable = new Map<string, Settlement>();
  private idleOnList = new Set<string>();
  private ordinaryTail = Promise.resolve();
  private commitSink?: CommitSink;
  private receiptLost = false;
  // Keep the original owner while a longer sibling outlives this tab. A
  // provisional ID is valid only inside its own serialized insertion. A
  // rollback discards it with the job. The retained set is bounded by quota.
  private readonly childAdmissions = new Map<string, FirstAdmission>();
  private readonly admission = (turnId: string) =>
    this.childAdmissions.get(turnId) ??
    [...this.jobs.values()].find((job) => job.provisionalChild === turnId);

  bindOrdinaryCommits(sink: CommitSink) {
    requireStream(this.options.ordinary && !this.commitSink && !this.busy);
    this.commitSink = (id, receipt) => {
      try {
        sink(id, receipt);
      } catch (error) {
        // Database observation cannot repair missing delivery. Block new
        // grants until restart. An already admitted sibling still owns its row.
        this.receiptLost = true;
        this.invalidateRead();
        throw error;
      }
    };
  }

  // Publish inside the same serialization boundary as the committed row.
  // A second admission has no public working edge and may delay its first
  // frame until after a sibling's final status decision.
  private committed(
    job: Job,
    kind: 'admit' | 'capture' | 'settle',
    turnId: string,
  ) {
    if (!job.ordinaryOwner) return;
    if (kind === 'admit') {
      job.admittedId = turnId;
      delete job.admissionPeer;
      if (job.firstSource || job.establishedFrom) {
        requireStream(job.provisionalChild === turnId);
        this.childAdmissions.set(turnId, {
          contextId: job.contextId,
          firstSource: job.firstSource,
          firstRead: job.firstRead,
          establishedFrom: job.establishedFrom,
        });
        delete job.provisionalChild;
      }
    } else requireStream(job.admittedId === turnId);
    this.commitSink?.(job.streamId, {
      ordinaryCommit: kind,
      contextId: job.contextId,
      turnId,
    });
  }

  // Fallback drains may no longer use a revoked checkout. Queue those DB-only
  // writes alongside ordinary transactions so snapshot swaps remain ordered.
  private serialize<T>(run: () => Promise<T>) {
    if (!this.options.ordinary) return run();
    const result = this.ordinaryTail.then(run);
    this.ordinaryTail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private invalidateRead() {
    this.firstRead = undefined;
    this.sendable.clear();
    this.detachable.clear();
    this.viewed.clear();
  }

  constructor(
    private readonly db: AppDatabase,
    private readonly workspace: Pick<
      DevShellWorkspaceReview,
      'withFixtureWorkspace'
    >,
    private readonly emit: WorkspaceStatusEmitter,
    private readonly options: StreamOptions,
    private snapshot: StreamSnapshot,
    private readonly verifyOwner?: () => void,
    private readonly verifyFeed?: (owner: string) => void,
    private readonly generation = 1,
  ) {}

  get busy() {
    return this.jobs.size !== 0;
  }

  private get admissionsComplete() {
    return this.busy && [...this.jobs.values()].every((job) => job.admittedId);
  }

  get forkEnabled() {
    return this.options.forkStream === true;
  }

  private get provider() {
    return this.forkEnabled
      ? (this.options.forkProvider ?? 'codex')
      : undefined;
  }

  private transaction<T>(
    workspaceId: string,
    action: (
      db: Transaction<Database>,
      workspace: StreamWorkspace,
      checkOwnership: () => Promise<void>,
    ) => Promise<T>,
    beforeCommit?: () => Promise<void>,
    expectedChanges?: () => number,
    afterCommit?: (result: T) => void,
  ) {
    const run = () =>
      this.workspace.withFixtureWorkspace(
        workspaceId,
        async (_path, verify) => {
          let pending: EventPayload<'workspace:status'> | undefined;
          const { result, next } = await this.db
            .transaction()
            .execute(async (db) => {
              const checkOwnership = async () => {
                try {
                  await verify(this.options.ordinary ? db : undefined);
                  this.verifyOwner?.();
                } catch (error) {
                  // A later successful checkout inspection cannot resume
                  // public delivery after this launch lost its seal.
                  if (this.options.ordinary && this.busy) this.retire();
                  throw error;
                }
              };
              await checkOwnership();
              const next = await streamSnapshot(
                db,
                false,
                this.options.resume,
                this.provider,
                this.options.ordinary,
                this.admission,
              );
              requireStream(isDeepStrictEqual(this.snapshot, next));
              for (const current of Object.values(next)) {
                for (const turn of current.turns) {
                  if (turn.status === 'streaming')
                    requireStream(
                      turn.contextId && this.jobs.has(turn.contextId),
                    );
                }
              }
              const ws = next[workspaceId];
              const baseline = expectedChanges && (await changeCount(db));
              const result = await action(db, ws, checkOwnership);
              if (ws.status !== this.snapshot[workspaceId].status) {
                await new WorkspaceStatusManager(
                  new WorkspacesRepo(db),
                  (_event, payload) => {
                    pending = payload;
                  },
                ).setStatus(workspaceId, ws.status);
              }
              requireStream(
                isDeepStrictEqual(
                  next,
                  await streamSnapshot(
                    db,
                    false,
                    this.options.resume,
                    this.provider,
                    this.options.ordinary,
                    this.admission,
                  ),
                ),
              );
              await checkOwnership();
              if (expectedChanges && baseline !== undefined)
                requireStream(
                  (await changeCount(db)) - baseline === expectedChanges(),
                );
              await beforeCommit?.();
              this.verifyOwner?.();
              return { result, next };
            });
          this.snapshot = next;
          // Transfer reservations to committed storage before publishing,
          // including synchronous status listeners that may start a peer.
          if (this.options.ordinary) {
            for (const job of this.jobs.values()) {
              if (
                job.pendingPrompt &&
                next[workspaceId].turns.some(
                  (t) =>
                    t.contextId === job.contextId && t.status === 'streaming',
                )
              )
                delete job.pendingPrompt;
            }
          }
          afterCommit?.(result);
          if (pending) this.emit('workspace:status', pending);
          return result;
        },
      );
    return this.serialize(run);
  }

  // Retire synchronously, even when a SQLite operation is waiting for the
  // checkout queue. A stale feed cannot authorize an edit after navigation.
  retire(owner?: string) {
    const last = owner === undefined ? Infinity : mainFeed(owner);
    if (last < this.feed) return;
    this.feed = last + 1;
    this.readRevision++;
    this.listed.clear();
    this.invalidateRead();
    this.settled.clear();
    this.idleOnList.clear();
  }

  private checkFeed(owner: string) {
    requireStream(this.feed === mainFeed(owner));
    this.verifyFeed?.(owner);
  }

  async read(
    workspaceId: string,
    list: boolean,
    owner = 'main:1',
    broker = false,
  ): Promise<ChatHistory | ChatContextRecord[]> {
    try {
      let revision = 0;
      const readable = () =>
        !this.editing &&
        !this.receiptLost &&
        [...this.jobs.values()].every((job) => job.ordinaryOwner === owner);
      const idle = new Set(
        this.snapshot[workspaceId]?.tabs
          .filter((t) => !this.jobs.has(t.id))
          .map((t) => t.id),
      );
      const idleAtEntry = !this.busy;
      if (this.options.ordinary) {
        const feed = mainFeed(owner);
        requireStream(readable() && feed >= this.feed);
        this.invalidateRead();
        revision = ++this.readRevision;
        const listed = this.listed.has(workspaceId);
        this.listed.clear();
        requireStream(
          workspaceId === DEVELOPMENT &&
            (list || (listed && feed === this.feed)),
        );
        this.feed = feed;
        this.checkFeed(owner);
      }
      const check = () => {
        if (!this.options.ordinary) return;
        this.checkFeed(owner);
        requireStream(readable() && (list || revision === this.readRevision));
      };
      let readWrites = 0;
      const response = await this.transaction(
        workspaceId,
        async (db, ws) => {
          check();
          if (list) {
            if (!ws.tabs.length) readWrites++;
            ws.tabs = await new ChatContextsRepo(db).listOrBootstrap(
              workspaceId,
            );
            return ws.tabs;
          }
          requireStream(this.options.ordinary || this.listed.has(workspaceId));
          // A pending insertion still needs its attached peer's preimage.
          // Withhold close on this serialized history read and drop the
          // settlement so a later insertion cannot rearm the same close.
          if (this.options.ordinary && broker && !this.admissionsComplete)
            this.settled.clear();
          if (
            ws.status === 'needs_attention' &&
            (!this.options.ordinary || !this.busy)
          ) {
            readWrites++;
            ws.status = 'idle';
          }
          return this.options.ordinary
            ? {
                ...ordinaryHistory(broker ? ws : ordinaryProjection(ws)),
                ...(broker
                  ? {
                      ordinaryRevision: revision,
                      ...ordinaryForkInfo(ws),
                      ...ordinaryChildEvidence(ws, revision),
                    }
                  : {}),
              }
            : { turns: ws.turns };
        },
        async () => check(),
        this.options.ordinary ? () => readWrites : undefined,
      );
      check();
      // Concurrent bootstrap calls may share the same result, but only the
      // newest list can authorize a history read.
      if (!this.options.ordinary || revision === this.readRevision) {
        if (!this.options.ordinary || list) this.listed.add(workspaceId);
        if (list && this.options.ordinary) {
          // Include a just bootstrapped tab. A departing owner cannot return
          // authority for its replacement via a split list/history pair.
          this.idleOnList = idleAtEntry
            ? new Set(this.snapshot[workspaceId].tabs.map((t) => t.id))
            : idle;
        }
        if (!list) {
          if (!this.options.ordinary || (idleAtEntry && !this.busy))
            this.viewed.add(workspaceId);
          this.childRead = broker ? revision : 0;
          if (this.options.ordinary && broker && this.jobs.size < 2) {
            for (const contextId of this.idleOnList) {
              if (!idle.has(contextId) || this.jobs.has(contextId)) continue;
              this.sendable.add(contextId);
              const settlement = this.settled.get(contextId);
              if (settlement && this.admissionsComplete)
                this.detachable.set(contextId, { ...settlement });
            }
            this.firstRead = pinFirstRead(
              this.snapshot[workspaceId],
              this.sendable,
              [...this.jobs.values()],
              revision,
            );
          }
        }
      }
      return structuredClone(response);
    } catch {
      throw new AppError('conflict', 'Offline history is unavailable.');
    }
  }

  async clear(
    route: string,
    request: unknown,
    owner = 'main:1',
  ): Promise<void> {
    requireStream(
      this.options.ordinary &&
        (route === 'chat:clearContext' || route === 'chat:clear') &&
        !this.busy &&
        !this.editing,
    );
    this.checkFeed(owner);
    const operation = parseEdit(route, request, 'main');
    requireStream(
      (operation.kind === 'context' || operation.kind === 'workspace') &&
        ordinaryClearTargets(this.snapshot[DEVELOPMENT], operation) &&
        this.viewed.delete(DEVELOPMENT),
    );
    // Reserve the same single read as tab edits and Send. A queued clear
    // must never acquire a replacement read after retirement or failure.
    this.invalidateRead();
    this.editing = true;
    const revision = this.readRevision;
    const check = () => {
      this.checkFeed(owner);
      requireStream(!this.busy && revision === this.readRevision);
    };
    try {
      await this.transaction(
        DEVELOPMENT,
        async (db, ws) => {
          const targets = ordinaryClearTargets(ws, operation);
          requireStream(targets);
          await this.options.streamBarrier?.('clear-before');
          check();
          await applyOrdinaryClear(db, ws, operation, targets);
          await this.options.streamBarrier?.('clear-during');
        },
        async () => check(),
      );
      await this.options.streamBarrier?.('clear-after');
      check();
    } catch {
      throw new AppError('conflict', 'Offline history clear is unavailable.');
    } finally {
      this.editing = false;
    }
  }

  async edit(
    route: string,
    request: unknown,
    owner = 'main:1',
  ): Promise<ChatContextRecord | void> {
    requireStream(
      this.options.ordinary && CHAT_EDITS.has(route) && !this.editing,
    );
    this.checkFeed(owner);
    // The broker adds the committed turn ID only after receiving the scoped
    // close key. No normal edit grant exists during peer execution.
    const close =
      route === 'chat:contexts:close' &&
      request !== null &&
      typeof request === 'object' &&
      Object.hasOwn(request, 'ordinaryCloseTurnId')
        ? fields(request, ['contextId', 'ordinaryCloseTurnId'])
        : undefined;
    const operation = parseEdit(
      route,
      close ? { contextId: close.contextId } : request,
      'main',
    );
    requireStream(
      ordinaryEditAllowed(operation, this.snapshot[DEVELOPMENT].tabs),
    );
    const settlement =
      operation.kind === 'close'
        ? this.detachable.get(operation.contextId)
        : undefined;
    if (close) {
      requireStream(
        operation.kind === 'close' &&
          typeof close.ordinaryCloseTurnId === 'string' &&
          settlement?.turnId === close.ordinaryCloseTurnId &&
          this.admissionsComplete &&
          !this.jobs.has(operation.contextId),
      );
      this.settled.delete(operation.contextId);
    } else requireStream(!this.busy && this.viewed.delete(DEVELOPMENT));
    this.invalidateRead();
    this.editing = true;
    try {
      // One insertion, rename or deletion. Close also detaches retained
      // turns and may create a replacement. No other rows may change.
      let editWrites = 1;
      const result = await this.transaction(
        DEVELOPMENT,
        async (db, ws) => {
          this.checkFeed(owner);
          requireStream(
            (close || !this.busy) && ordinaryEditAllowed(operation, ws.tabs),
          );
          const repo = new ChatContextsRepo(db);
          if (operation.kind === 'create') {
            const created = await repo.create({
              workspaceId: DEVELOPMENT,
              label: operation.label,
            });
            requireStream(
              created.label === operation.label &&
                created.position === ws.tabs[ws.tabs.length - 1].position + 1,
            );
            ws.tabs.push(created);
            return created;
          }
          const target = ws.tabs.find((t) => t.id === operation.contextId);
          requireStream(target);
          if (operation.kind === 'rename') {
            await repo.rename(target.id, operation.label);
            target.label = operation.label;
            return undefined;
          }
          // Natural completion invalidates a pending active-close confirmation.
          // Only an interruption of this exact owner can authorize detachment.
          // Keep all events and global indices, changing only the ownership edge.
          if (close) {
            const visible = ordinaryTabTurns(unrevertedTurns(ws), target.id);
            const latest = visible.at(-1);
            requireStream(
              latest &&
                latest.id === close.ordinaryCloseTurnId &&
                latest.status === 'interrupted' &&
                !this.jobs.has(target.id),
            );
            // Closing removes the ownership edge. A first turn stopped before
            // capture has no predecessor or handle. Verify its exact attached
            // claim and admission before the native witness takes over.
            if (isChildTurn(latest)) {
              if (settlement?.firstSource) {
                const source = ws.turns.find(
                  (t) => t.id === settlement.firstSource,
                );
                requireStream(
                  this.childAdmissions.get(latest.id)?.contextId ===
                    target.id &&
                    source?.contextId &&
                    source.contextId !== target.id &&
                    source.sessionId === exampleMarker(source.id) &&
                    !ws.cleared?.has(source.id) &&
                    ws.turns.filter((t) => t.contextId === target.id).length ===
                      1,
                );
              } else {
                const prior = visible.at(-2);
                requireStream(
                  prior &&
                    prior.id === settlement?.establishedFrom &&
                    establishedPredecessor(latest, prior),
                );
              }
            }
          } else requireStream(!ws.turns.some((t) => t.status === 'streaming'));
          await ChatContextsRepo.closeInTransaction(db, target.id);
          for (const turn of ws.turns) {
            if (turn.contextId !== target.id) continue;
            turn.contextId = null;
            editWrites++;
          }
          ws.tabs = ws.tabs.filter((t) => t.id !== target.id);
          await this.options.streamBarrier?.('close-detached');
          if (!ws.tabs.length) {
            editWrites++;
            ws.tabs = await repo.listOrBootstrap(DEVELOPMENT);
            requireStream(
              ws.tabs.length === 1 &&
                ws.tabs[0].id !== target.id &&
                ws.tabs[0].label === 'Untitled' &&
                ws.tabs[0].position === 0,
            );
          }
          return undefined;
        },
        async () => {
          await this.options.streamBarrier?.(operation.kind + '-before');
          this.checkFeed(owner);
          requireStream(close || !this.busy);
        },
        () => editWrites,
      );
      await this.options.streamBarrier?.(operation.kind + '-after');
      this.checkFeed(owner);
      return structuredClone(result);
    } catch {
      throw new AppError('conflict', 'Offline tab edit is unavailable.');
    } finally {
      this.editing = false;
    }
  }

  async example(request: unknown, owner: string) {
    const { workspaceId } = fields(request, ['workspaceId']);
    requireStream(workspaceId === DEVELOPMENT);
    return this.appendOfflineTab(owner, null);
  }

  // A null turn ID denotes the dedicated example action only. A malformed
  // fork can never select that branch, even if an example slot is available.
  private async appendOfflineTab(owner: string, turnId: string | null) {
    requireStream(
      this.options.ordinary && !this.provider && !this.editing && !this.busy,
    );
    this.checkFeed(owner);
    requireStream(this.viewed.delete(DEVELOPMENT));
    this.invalidateRead();
    this.editing = true;
    const revision = this.readRevision;
    const kind = turnId === null ? 'example' : 'fork';
    const check = () => {
      this.checkFeed(owner);
      requireStream(!this.busy && revision === this.readRevision);
    };
    try {
      const result = await this.transaction(
        DEVELOPMENT,
        async (db, ws) => {
          await this.options.streamBarrier?.(kind + '-before');
          check();
          const created = await appendOrdinaryFork(db, ws, turnId);
          await this.options.streamBarrier?.(kind + '-during');
          return created;
        },
        async () => check(),
      );
      await this.options.streamBarrier?.(kind + '-after');
      check();
      return structuredClone(result);
    } catch {
      throw new AppError('conflict', 'Offline fork is unavailable.');
    } finally {
      this.editing = false;
    }
  }

  async fork(request: unknown, owner: string) {
    if (this.options.ordinary) {
      const op = parseEdit('chat:contexts:fork', request, 'main');
      requireStream(op.kind === 'fork' && op.workspaceId === DEVELOPMENT);
      return this.appendOfflineTab(owner, op.turnId);
    }
    return this.fixtureFork(request, owner);
  }

  private async fixtureFork(workspaceId: unknown, turnId: string) {
    const provider = this.provider;
    requireStream(
      provider && workspaceId === 'dev-workspace' && !this.jobs.size,
    );
    try {
      const result = await this.transaction(
        workspaceId,
        async (db, ws) => {
          requireStream(this.viewed.has(workspaceId) && !this.jobs.size);
          const child = await createFork(db, ws, turnId, provider);
          requireStream(child);
          return child;
        },
        async () => {
          await this.options.streamBarrier?.('fork-before');
          requireStream(!this.jobs.size);
        },
      );
      this.listed.delete(workspaceId);
      this.viewed.delete(workspaceId);
      await this.options.streamBarrier?.('fork-after');
      return structuredClone(result);
    } catch {
      throw new AppError('conflict', 'Offline fork is unavailable.');
    }
  }

  private checkCapacity(ws: StreamWorkspace) {
    const pending = [...this.jobs.values()].flatMap((job) =>
      job.pendingPrompt ? [job.pendingPrompt] : [],
    );
    requireStream(canAdmit(ws, pending));
  }

  // Commit A is deliberately separate. Losing the acknowledgement or failing
  // to append the first user message must never make the provider seed reusable.
  private async claim(
    job: Job,
    tab: ChatContextRecord,
    prompt: string,
    provider: FixtureProvider,
  ) {
    const { workspaceId, contextId } = job;
    const selection = await this.transaction(
      workspaceId,
      async (db, ws) => {
        const current = ws.tabs[2];
        requireStream(
          job.phase === 'reserved' &&
            current &&
            isDeepStrictEqual(tab, current) &&
            pendingSeed(current, provider) &&
            !ws.turns.some((t) => t.contextId === contextId),
        );
        this.checkCapacity(ws);
        const claim = await new ChatContextsRepo(db).claimForkSeed(
          contextId,
          workspaceId,
        );
        requireStream(claim && isDeepStrictEqual(current, claim));
        const selected = selectForkInput({
          tab: current,
          turns: ws.turns,
          provider,
          claim,
          intent: 'first',
          expectedLatestTurnId: null,
          prompt,
          sessionId: null,
        });
        requireStream(selected);
        Object.assign(current, {
          forkSession: false,
          initialSessionId: null,
          initialHarness: null,
          initialModel: null,
        });
        return selected;
      },
      async () => {
        await this.options.streamBarrier?.('claim-before');
        requireStream(job.phase === 'reserved');
      },
    );
    await this.options.streamBarrier?.('claim-after');
    return selection;
  }

  // Commit C publishes a new child handle only after durable capture. The
  // original handle is permitted exclusively in the adapter's first input.
  private async executeFork(job: Job, turn: TurnRecord, selection: ForkInput) {
    const fault = selection.forkSession ? this.options.forkFault : undefined;
    if (selection.forkSession) await this.options.markForkAttempt?.();
    this.options.observeFork?.({ ...selection });
    if (fault === 'failure') return false;
    if (!selection.harness || turn.sessionId) return true;
    const source = fixtureSeed(this.provider!).sessionId;
    const reported =
      fault === 'missing'
        ? null
        : fault === 'echo'
          ? source
          : fault === 'foreign'
            ? 'foreign'
            : childSession(job.contextId);
    const sessionId = captureChildSession(job.contextId, source, reported);
    requireStream(sessionId !== undefined);
    if (sessionId) {
      await this.transaction(job.workspaceId, async (db, ws) => {
        const row = ws.turns[turn.idx];
        requireStream(
          row.id === turn.id &&
            row.contextId === job.contextId &&
            row.status === 'streaming' &&
            row.sessionId === null,
        );
        await new TurnsRepo(db).setSessionId(turn.id, sessionId);
        row.sessionId = sessionId;
      });
      turn.sessionId = sessionId;
      await this.options.streamBarrier?.('captured');
    }
    return true;
  }

  // A simulated provider receives the winner once. A provider echo is never
  // a child handle. Even continued sends persist only their own new result.
  private async executeOrdinaryChild(
    job: Job,
    turn: TurnRecord,
    input: ForkInput,
    sourceTurnId: string | null,
    check: () => void,
  ) {
    check();
    const parent = input.forkSession ? input.sessionId : null;
    const own = ordinaryChildMarker(job.contextId);
    requireStream(
      input.forkSession
        ? sourceTurnId && parent === exampleMarker(sourceTurnId)
        : sourceTurnId === null &&
            (input.sessionId === null
              ? input.recovered
              : input.sessionId === own),
    );
    this.options.observeFork?.({ ...input });
    const fault = this.options.forkFault;
    if (fault === 'failure') return false;
    const reported =
      fault === 'echo'
        ? parent
        : fault === 'missing'
          ? null
          : fault === 'foreign'
            ? 'foreign'
            : own;
    const handle = captureOrdinaryChild(job.contextId, parent, reported);
    requireStream(handle !== undefined);
    if (!handle) return true;
    await this.transaction(
      job.workspaceId,
      async (db, ws) => {
        check();
        if (job.ordinaryOwner)
          await captureEstablishedHandle(db, ws, job.contextId, turn, handle);
        else
          await saveOrdinaryChildHandle(db, ws, job.contextId, turn.id, handle);
        await this.options.streamBarrier?.('child-during-capture');
      },
      async () => check(),
      () => 1,
      () => {
        if (job.firstSource) this.committed(job, 'capture', turn.id);
      },
    );
    await this.options.streamBarrier?.('child-captured');
    return true;
  }

  interrupt(owner: string, request: unknown, force: boolean): void {
    const { workspaceId, contextId, streamId } = fields(request, [
      'workspaceId',
      'contextId',
      'streamId',
    ]);
    requireStream(
      owner === 'main' &&
        (workspaceId === 'dev-workspace' ||
          (!this.options.ordinary && workspaceId === 'dev-empty')) &&
        typeof contextId === 'string' &&
        typeof streamId === 'string' &&
        STREAM_ID.test(streamId) &&
        this.snapshot[workspaceId].tabs.some((tab) => tab.id === contextId),
    );
    const job = this.jobs.get(contextId);
    if (job && job.workspaceId === workspaceId)
      transition(job, force ? 'force' : 'stop', streamId);
  }

  async start(
    owner: string,
    streamId: string,
    request: unknown,
    signal: AbortSignal,
    chunk: (value: TurnStreamChunk) => void,
    resumeSourceTurnId?: string,
    forkStream?: unknown,
    ordinaryChild?: unknown,
    ordinaryStart?: unknown,
  ): Promise<void> {
    requireStream(
      resumeSourceTurnId === undefined ||
        this.options.resume === true ||
        this.options.ordinary === true,
    );
    const provider = this.provider;
    requireStream((provider !== undefined) === (forkStream !== undefined));
    const intent = provider ? forkIntent(forkStream) : undefined;
    const input = parseStart(request, resumeSourceTurnId, provider);
    const { workspaceId, contextId, prompt } = input;
    const child =
      ordinaryChild === undefined
        ? undefined
        : parseChildStart(ordinaryChild, resumeSourceTurnId);
    requireStream(
      !child || (this.options.ordinary && workspaceId === DEVELOPMENT),
    );
    const bound =
      ordinaryStart === undefined
        ? undefined
        : parseOrdinaryStart(ordinaryStart, resumeSourceTurnId);
    const feedOwner = 'main:' + this.feed;
    requireStream(!bound || (this.options.ordinary && !child));
    // Freeze compatibility before spending the grant. A missing handle
    // stays exclusive even if the synthetic provider reports one later.
    const lineage =
      child && childLineage(this.snapshot[workspaceId], contextId);
    const established = lineage === 'established';
    const first = child?.intent === 'first';
    const scoped = !!bound || established || first;
    const firstRead = first ? this.firstRead : undefined;
    const owners = [...this.jobs.values()];
    const [reservedPeer] = owners;
    const job: Job = { workspaceId, contextId, streamId, phase: 'reserved' };
    if (this.options.ordinary) job.admissionPeer = reservedPeer;
    const continuation = (ws: StreamWorkspace) => {
      if (!child || !lineage) return null;
      if (established) {
        const peer = job.admissionPeer;
        if (peer?.firstSource)
          return (
            peer.firstRead?.established &&
            establishedBesideFirst(ws, child, prompt, peer, feedOwner)
          );
        return forkPairInput(ws, child, prompt, peer, feedOwner);
      }
      return childLineage(ws, contextId) === 'missing'
        ? continuedChildInput(ws, child, prompt)
        : null;
    };
    const capacity = (ws: StreamWorkspace) =>
      canAdmitOrdinary(
        { ...ws, turns: reserveChildHandles(ws.turns) },
        prompt,
        [...this.jobs.values()].flatMap((j) =>
          j.contextId !== contextId && j.pendingPrompt ? [j.pendingPrompt] : [],
        ),
      );
    const checkLatest = (ws: StreamWorkspace) => {
      if (!bound) return;
      const latest = ordinaryTabTurns(unrevertedTurns(ws), contextId).at(-1);
      requireStream(
        bound.contextId === contextId &&
          bound.generation === this.generation &&
          bound.feed === this.feed &&
          bound.expectedLatestTurnId === (latest?.id ?? null) &&
          latest?.status !== 'streaming' &&
          isDeepStrictEqual(
            bound,
            parseOrdinaryStart(ordinaryStart, resumeSourceTurnId),
          ),
      );
    };
    if (this.options.ordinary) {
      requireStream(
        workspaceId === DEVELOPMENT &&
          !provider &&
          input.sessionId === null &&
          !this.editing &&
          !this.receiptLost &&
          // Only direct, isolated fixture owners omit the production feed
          // guard. They keep their idle-only single-use read compatibility.
          (child || bound || !this.verifyFeed) &&
          // A still-pending reservation can acquire its first peer only once.
          !reservedPeer?.admissionPeer &&
          ((first && firstPairSlot(owners, child, firstRead, feedOwner)) ||
            firstEstablishedSlot(
              owners,
              contextId,
              feedOwner,
              first,
              established,
            ) ||
            (firstCompatible(
              !!reservedPeer?.childOwner,
              !!reservedPeer?.firstSource,
              !!child,
              first,
            ) &&
              forkPairSlot(
                owners,
                contextId,
                scoped ? feedOwner : undefined,
                established,
              ))),
      );
      const ws = this.snapshot[workspaceId];
      if (scoped) requireStream(this.sendable.has(contextId));
      if (bound || child) requireStream(capacity(ws));
      if (child) {
        requireStream(
          (!first ||
            (firstRead?.revision === child.revision &&
              firstRead.source.id === child.sourceTurnId &&
              isDeepStrictEqual(
                firstRead.source,
                ws.turns[firstRead.source.idx],
              ) &&
              firstRead.pending.some(
                (tab) =>
                  tab.id === contextId &&
                  isDeepStrictEqual(
                    tab,
                    ws.tabs.find((t) => t.id === contextId),
                  ),
              ) &&
              (!reservedPeer?.establishedFrom || firstRead.established))) &&
            child.contextId === contextId &&
            child.generation === this.generation &&
            child.feed === this.feed &&
            child.revision === this.readRevision &&
            child.revision === this.childRead &&
            (child.intent === 'first'
              ? reservedPeer?.firstSource
                ? firstRead &&
                  pendingBesideFirst(
                    ws,
                    child,
                    reservedPeer,
                    firstRead,
                    feedOwner,
                  )
                : reservedPeer?.establishedFrom
                  ? pendingBesideEstablished(ws, child, reservedPeer, feedOwner)
                  : pendingFirst(ws, child, reservedPeer, feedOwner)
              : continuation(ws)),
        );
      } else {
        checkLatest(ws);
        if (bound) requireStream(bound.revision === this.readRevision);
        // A missing handle in an inherited row is still child-only.
        requireStream(
          ordinaryCanStart(ws, contextId) &&
            !ordinaryTabTurns(unrevertedTurns(ws), contextId).some(isChildTurn),
        );
      }
    }
    const tab = this.snapshot[workspaceId].tabs.find((t) => t.id === contextId);
    requireStream(
      owner === 'main' &&
        STREAM_ID.test(streamId) &&
        tab &&
        (scoped || this.viewed.has(workspaceId)) &&
        !signal.aborted &&
        this.used.size < MAX_STREAM_IDS &&
        !this.used.has(streamId),
    );
    if (intent && provider) {
      requireStream(
        workspaceId === 'dev-workspace' &&
          (tab.position === 1 || tab.position === 2),
      );
      if (intent.intent === 'first')
        requireStream(
          intent.expectedLatestTurnId === null &&
            input.sessionId === null &&
            pendingSeed(tab, provider),
        );
      else requireStream(clearedSeed(tab));
    }
    const phase = decideChatStream(
      null,
      'reserve',
      this.jobs.get(contextId)?.streamId ?? streamId,
      streamId,
      this.jobs.size,
    );
    requireStream(phase === 'reserved');
    // Spend the target and all exclusive authority before yielding. An
    // untouched sibling retains only its own start until capacity is full.
    if (this.options.ordinary) {
      this.checkFeed(feedOwner);
      if (!child && resumeSourceTurnId !== undefined) {
        const turns = ordinaryTabTurns(
          unrevertedTurns(this.snapshot[workspaceId]),
          contextId,
        );
        requireStream(
          prepareOrdinaryResume(
            turns,
            contextId,
            resumeSourceTurnId,
            input.sessionId,
          ),
        );
      }
      this.viewed.clear();
      this.detachable.clear();
      this.settled.clear();
      if (!scoped || this.busy) this.sendable.clear();
      else this.sendable.delete(contextId);
    }
    // Link both directions before either transaction can resume. A peer
    // which wins the terminal race stays pinned until this insertion.
    if (this.options.ordinary && reservedPeer && !reservedPeer.admittedId)
      reservedPeer.admissionPeer = job;
    job.firstRead = firstRead;
    if (provider || scoped) job.pendingPrompt = prompt;
    if (scoped) job.ordinaryOwner = feedOwner;
    if (child) job.childOwner = feedOwner;
    if (first && child.sourceTurnId) {
      job.firstSource = child.sourceTurnId;
      job.firstTitle =
        tab.label === 'Untitled' ? ordinaryChatTitle(prompt) : tab.label;
    }
    if (established && child?.expectedLatestTurnId)
      job.establishedFrom = child.expectedLatestTurnId;
    this.jobs.set(contextId, job);
    this.used.add(streamId);
    const abort = () => transition(job, 'force');
    signal.addEventListener('abort', abort, { once: true });
    const deadline = setTimeout(() => transition(job, 'expire'), DEADLINE_MS);
    let turn: TurnRecord | undefined;
    let terminalDelivered = false;
    const checkChild = () => {
      this.checkFeed(feedOwner);
      requireStream(
        child &&
          // A sibling read rotates unspent authority. It cannot invalidate
          // this already reserved, exact child operation.
          (scoped || child.revision === this.readRevision) &&
          this.jobs.get(contextId) === job &&
          job.phase === 'reserved' &&
          (job.admittedId ||
            (!this.receiptLost && capacity(this.snapshot[workspaceId]))) &&
          !signal.aborted &&
          isDeepStrictEqual(
            child,
            parseChildStart(ordinaryChild, resumeSourceTurnId),
          ) &&
          isDeepStrictEqual(input, parseStart(request, resumeSourceTurnId)),
      );
    };
    try {
      // Each claim stands alone. A crash or cancellation after this commit
      // cannot restore a seed, even when no user turn has been saved yet.
      let winner: ForkInput | undefined;
      if (first) {
        const sourceTurnId = job.firstSource;
        // A reserved sibling can commit before A. Pin the exact original
        // source separately from that sibling's admissible progress.
        const witness = ordinaryExampleWitness(
          ordinaryProjection(this.snapshot[workspaceId]),
        );
        requireStream(sourceTurnId && witness?.owner && !witness.cleared);
        winner = await this.transaction(
          workspaceId,
          async (db, ws, checkOwnership) => {
            await this.options.streamBarrier?.('child-before-claim');
            await checkOwnership();
            checkChild();
            requireStream(
              capacity(ws) &&
                isDeepStrictEqual(
                  ordinaryExampleWitness(ordinaryProjection(ws)),
                  witness,
                ) &&
                isDeepStrictEqual(
                  ws.tabs.find((t) => t.id === contextId),
                  tab,
                ),
            );
            const peer = job.admissionPeer;
            const selected =
              peer?.firstSource && firstRead
                ? await claimBesideFirst(
                    db,
                    ws,
                    child,
                    prompt,
                    peer,
                    firstRead,
                    feedOwner,
                  )
                : peer?.establishedFrom
                  ? await claimBesideEstablished(
                      db,
                      ws,
                      child,
                      prompt,
                      peer,
                      feedOwner,
                    )
                  : await claimFirst(db, ws, child, prompt, peer, feedOwner);
            await this.options.streamBarrier?.('child-during-claim');
            return selected;
          },
          async () => checkChild(),
          () => 1,
          () => {
            job.claimed = true;
            this.commitSink?.(job.streamId, {
              ordinaryCommit: 'claim',
              contextId,
              sourceTurnId,
            });
          },
        );
        await this.options.streamBarrier?.('child-after-claim');
        checkChild();
      }
      // A separate transaction inserts the literal turn, user event and status.
      let admissionWrites = 3;
      const claimed =
        intent?.intent === 'first' && provider
          ? await this.claim(job, tab, prompt, provider)
          : undefined;
      const started = await this.transaction(
        workspaceId,
        async (db, ws) => {
          requireStream(
            (this.options.ordinary || this.viewed.has(workspaceId)) &&
              isDeepStrictEqual(
                input,
                parseStart(request, resumeSourceTurnId, provider),
              ) &&
              ws.tabs.some((t) => t.id === contextId) &&
              !signal.aborted,
          );
          // Capture the exact committed source under the checkout guard. A
          // subsequent interruption cannot make an earlier click valid again.
          if (this.options.ordinary && !child) {
            this.checkFeed(feedOwner);
            checkLatest(ws);
            requireStream(!provider && ordinaryCanStart(ws, contextId));
            requireStream(
              !ordinaryTabTurns(unrevertedTurns(ws), contextId).some(
                isChildTurn,
              ),
            );
          }
          const prepareResume = this.options.ordinary
            ? prepareOrdinaryResume
            : prepareFixtureResume;
          const resume =
            child || resumeSourceTurnId === undefined
              ? null
              : prepareResume(
                  this.options.ordinary
                    ? ordinaryTabTurns(unrevertedTurns(ws), contextId)
                    : ws.turns,
                  contextId,
                  resumeSourceTurnId,
                  input.sessionId,
                );
          requireStream(child || resumeSourceTurnId === undefined || resume);
          let selection: ForkInput | undefined;
          if (child) {
            checkChild();
            if (child.intent === 'first') {
              const peer = job.admissionPeer;
              requireStream(
                job.claimed &&
                  (!peer?.childOwner ||
                    (peer.firstSource && firstRead
                      ? firstPeerValid(ws, child, peer, firstRead, feedOwner)
                      : establishedPeerValid(
                          ws,
                          peer,
                          contextId,
                          feedOwner,
                        ))) &&
                  winner &&
                  isDeepStrictEqual(
                    ws.tabs.find((t) => t.id === contextId),
                    spentChild(tab),
                  ) &&
                  !ws.turns.some((t) => t.contextId === contextId),
              );
              selection = winner;
            } else {
              const selected = continuation(ws);
              requireStream(selected);
              selection = selected;
            }
          }
          if (intent && provider) {
            this.checkCapacity(ws);
            const current = ws.tabs[tab.position];
            requireStream(
              job.phase === 'reserved' &&
                current.id === contextId &&
                clearedSeed(current) &&
                isDeepStrictEqual(intent, forkIntent(forkStream)),
            );
            if (claimed)
              requireStream(!ws.turns.some((t) => t.contextId === contextId));
            const selected =
              claimed ??
              selectForkInput({
                ...intent,
                tab: current,
                turns: ws.turns,
                provider,
                claim: null,
                prompt,
                sessionId: input.sessionId,
              });
            requireStream(selected);
            selection = selected;
          }
          if (this.options.ordinary) {
            requireStream(capacity(ws));
            if (ws.status === 'working') admissionWrites--;
            const current = ws.tabs.find((t) => t.id === contextId);
            requireStream(current);
            if (ordinaryTitleEligible(current, unrevertedTurns(ws))) {
              const label = ordinaryChatTitle(prompt);
              await new ChatContextsRepo(db).rename(contextId, label);
              current.label = label;
              admissionWrites++;
            }
          }
          const created = await new TurnsRepo(db).create({
            workspaceId,
            contextId,
            idx: ws.turns.length,
            status: 'streaming',
            mode: resume?.mode ?? 'default',
            sessionId:
              child || selection?.forkSession
                ? null
                : (selection?.sessionId ?? resume?.sessionId),
            harness: selection?.harness ?? resume?.harness,
            model: selection?.model ?? resume?.model,
          });
          created.events.push(
            await new EventsRepo(db).append({
              turnId: created.id,
              event: { kind: 'user_message', text: prompt },
              ts: created.startedAt,
            }),
          );
          if (first || established) job.provisionalChild = created.id;
          ws.turns.push(created);
          ws.status = 'working';
          return { created, resume, selection };
        },
        async () => {
          await this.options.streamBarrier?.('before');
          if (child) checkChild();
          if (this.options.ordinary) this.checkFeed(feedOwner);
          requireStream(
            !signal.aborted && (!intent || job.phase === 'reserved'),
          );
        },
        this.options.ordinary ? () => admissionWrites : undefined,
        ({ created }) => this.committed(job, 'admit', created.id),
      );
      turn = started.created;
      delete job.pendingPrompt;
      let failure = false;
      if (child) {
        requireStream(started.selection);
        await this.options.streamBarrier?.('child-admitted');
        if (job.phase === 'reserved')
          failure = !(await this.executeOrdinaryChild(
            job,
            turn,
            started.selection,
            child.sourceTurnId,
            checkChild,
          ));
        this.checkFeed(feedOwner);
      } else if (started.selection) {
        if (started.selection.forkSession)
          await this.options.streamBarrier?.('admitted');
        if (job.phase === 'reserved')
          failure = !(await this.executeFork(job, turn, started.selection));
        const active = this.snapshot[workspaceId].turns.filter(
          (t) => t.status === 'streaming',
        );
        if (active.length === 2 && active.every((t) => t.sessionId))
          await this.options.streamBarrier?.('both');
      } else await this.options.streamBarrier?.('started');
      if (bound) this.checkFeed(feedOwner);
      const fragments = this.syntheticReply(tab.label, started.resume);
      transition(job, 'begin');
      if (failure) transition(job, 'expire');
      if (!signal.aborted)
        chunk({
          kind: 'started',
          turnId: turn.id,
          mode: turn.mode ?? 'default',
          sessionId: child ? '' : (turn.sessionId ?? ''),
        });
      for (const [index, delta] of fragments.entries()) {
        if (job.phase !== 'running') break;
        await pause(job, index === 0 ? FIRST_DELTA_MS : PACE_MS);
        if (job.phase !== 'running') break;
        const appended = await this.append(job, turn.id, delta);
        if (!appended) break;
        if (index === 0 && (!intent || started.selection?.forkSession))
          await this.options.streamBarrier?.('delta');
        if (child || bound) this.checkFeed(feedOwner);
        if (!signal.aborted)
          chunk({ kind: 'event', event: { kind: 'text', delta } });
      }
      // Only the authenticated workflow proof keeps a graceful stop pending
      // for the existing Force button. The deadline still wins if unattended.
      if (
        this.options.holdStop &&
        (intent
          ? tab.position === 1 &&
            this.snapshot[workspaceId].turns.filter(
              (t) => t.contextId === contextId,
            ).length === 2
          : workspaceId === 'dev-empty' && turn.idx === 0) &&
        job.phase === 'stopping'
      )
        await pause(job, DEADLINE_MS);
      const message = failure && !child ? FORK_ERROR : TIMEOUT_MESSAGE;
      const status = await this.finish(job, turn.id, message);
      if (!intent || started.selection?.forkSession)
        await this.options.streamBarrier?.('terminal');
      if (child || bound) this.checkFeed(feedOwner);
      if (!signal.aborted) {
        chunk({
          kind: 'event',
          event:
            status === 'error'
              ? { kind: 'error', message }
              : { kind: 'turn_end' },
        });
        terminalDelivered = true;
      }
    } catch {
      // A working notification can throw after commit. Identify the owned
      // row even when another context now occupies the global tail.
      if (this.options.ordinary && !turn)
        turn = this.snapshot[workspaceId].turns.find(
          (t) => t.contextId === contextId && t.status === 'streaming',
        );
      if (
        turn &&
        this.snapshot[workspaceId].turns[turn.idx]?.status === 'streaming'
      ) {
        transition(job, 'force');
        // A failed sink or transaction cannot leave a synthetic worker alive.
        // If storage became unsafe, fail closed until boot recovery.
        job.settling = true;
        const id = turn.id;
        const drain = this.options.ordinary
          ? this.serialize(() => this.retireOrdinaryTurn(job, id))
          : this.finish(job, turn.id);
        await drain.catch(() => undefined);
      }
      throw new AppError('conflict', 'Offline reply is unavailable.');
    } finally {
      clearTimeout(deadline);
      signal.removeEventListener('abort', abort);
      if (this.jobs.get(contextId) === job) this.jobs.delete(contextId);
      if (this.options.ordinary) {
        this.invalidateRead();
        if (!this.busy) this.settled.clear();
        else if (
          scoped &&
          turn &&
          terminalDelivered &&
          job.phase === 'interrupted' &&
          job.ordinaryOwner === 'main:' + this.feed
        )
          this.settled.set(contextId, {
            turnId: turn.id,
            establishedFrom: job.establishedFrom,
            firstSource: job.firstSource,
          });
      }
    }
  }

  // If the terminal changed the checkout, the normal guard can no longer
  // authorize another read or frame. The original connection stays leased
  // until every stream drains. Only interrupt the exact committed job in
  // that connection, without reopening a path or delivering content.
  private async retireOrdinaryTurn(job: Job, turnId: string): Promise<void> {
    this.snapshot = await this.db.transaction().execute(async (tx) => {
      this.verifyOwner?.();
      const next = await ordinarySnapshot(tx, false, this.admission);
      requireStream(isDeepStrictEqual(next, this.snapshot));
      const ws = next[job.workspaceId];
      const turn = ws.turns.find((t) => t.id === turnId);
      requireStream(
        this.jobs.get(job.contextId) === job &&
          turn?.id === turnId &&
          turn.contextId === job.contextId &&
          turn.status === 'streaming' &&
          ws.status === 'working',
      );
      turn.status = 'interrupted';
      turn.endedAt = Math.max(
        Date.now(),
        turn.events.at(-1)?.ts ?? turn.startedAt,
      );
      ws.status = ordinaryTerminalStatus(ws.turns);
      const before = await changeCount(tx);
      await new TurnsRepo(tx).setStatus(turn.id, turn.status, {
        endedAt: turn.endedAt,
      });
      const last = ws.status === 'needs_attention';
      if (last)
        await new WorkspaceStatusManager(
          new WorkspacesRepo(tx),
          () => {},
        ).setStatus(job.workspaceId, ws.status);
      requireStream((await changeCount(tx)) - before === (last ? 2 : 1));
      requireStream(
        isDeepStrictEqual(
          next,
          await ordinarySnapshot(tx, false, this.admission),
        ),
      );
      this.verifyOwner?.();
      return next;
    });
    this.committed(job, 'settle', turnId);
    if (this.snapshot[job.workspaceId].status === 'needs_attention')
      this.emit('workspace:status', {
        workspaceId: job.workspaceId,
        status: 'needs_attention',
      });
  }

  // Both execution branches emit the same inert script. No expanded prompt
  // or provider state is returned through the transport or persisted as text.
  private syntheticReply(
    label: string,
    resume: ReturnType<typeof prepareFixtureResume>,
  ) {
    if (resume) {
      const { prompt, recovered, sessionId } = resume;
      requireStream(
        sessionId === null
          ? recovered && prompt.endsWith('\n' + RESUME_PROMPT)
          : !recovered && prompt === RESUME_PROMPT,
      );
      this.options.observeResume?.({ prompt, recovered, sessionId });
    }
    return reply(this.options.ordinary ? 'Development' : label);
  }

  private append(job: Job, turnId: string, delta: string) {
    return this.transaction(
      job.workspaceId,
      async (db, ws) => {
        if (job.phase !== 'running') {
          // Stop can win while the checkout is queued. Roll back before
          // checking the single write required for an ordinary delta.
          if (this.options.ordinary) throw STOP_BEFORE_COMMIT;
          return false;
        }
        const turn = ws.turns.find((t) => t.id === turnId);
        requireStream(
          turn &&
            turn.status === 'streaming' &&
            turn.contextId === job.contextId,
        );
        turn.events.push(
          await new EventsRepo(db).append({
            turnId,
            event: { kind: 'text', delta },
            ts: Math.max(Date.now(), turn.events.at(-1)?.ts ?? turn.startedAt),
          }),
        );
        return true;
      },
      async () => {
        if (job.childOwner) this.checkFeed(job.childOwner);
        if (job.ordinaryOwner) this.checkFeed(job.ordinaryOwner);
        if (job.phase !== 'running') throw STOP_BEFORE_COMMIT;
      },
      this.options.ordinary ? () => 1 : undefined,
    ).catch((error: unknown) => {
      if (error === STOP_BEFORE_COMMIT) return false;
      throw error;
    });
  }

  private async finish(
    job: Job,
    turnId: string,
    message = TIMEOUT_MESSAGE,
  ): Promise<'completed' | 'interrupted' | 'error'> {
    job.settling = true;
    let last = false;
    let decided: StreamPhase | null = null;
    const decide = () =>
      decideChatStream(
        job.phase,
        'finish',
        job.streamId,
        job.streamId,
        this.jobs.size,
      );
    const settle = () =>
      this.transaction(
        job.workspaceId,
        async (db, ws) => {
          const turn = ws.turns.find((t) => t.id === turnId);
          requireStream(
            turn &&
              turn.status === 'streaming' &&
              turn.contextId === job.contextId,
          );
          const status = decide();
          decided = status;
          requireStream(
            status === 'completed' ||
              status === 'interrupted' ||
              status === 'error',
          );
          const endedAt = Math.max(
            Date.now(),
            turn.events.at(-1)?.ts ?? turn.startedAt,
          );
          if (status === 'error')
            turn.events.push(
              await new EventsRepo(db).append({
                turnId,
                event: { kind: 'error', message },
                ts: endedAt,
              }),
            );
          await new TurnsRepo(db).setStatus(turnId, status, { endedAt });
          turn.status = status;
          turn.endedAt = endedAt;
          ws.status = ordinaryTerminalStatus(ws.turns);
          last = ws.status === 'needs_attention';
          return status;
        },
        async () => {
          if (job.childOwner) this.checkFeed(job.childOwner);
          if (job.ordinaryOwner) this.checkFeed(job.ordinaryOwner);
          if (decide() !== decided) throw STOP_BEFORE_COMMIT;
        },
        this.options.ordinary
          ? () => 1 + Number(decided === 'error') + Number(last)
          : undefined,
        () => this.committed(job, 'settle', turnId),
      );
    // Recompute only on a cancellation observed before commit, never on
    // SQLite failure or ambiguous delivery. Once interrupted, further
    // stop/force/deadline signals all have the same terminal outcome.
    const status = await settle().catch((error: unknown) => {
      if (error === STOP_BEFORE_COMMIT) return settle();
      throw error;
    });
    job.phase = status;
    return status;
  }
}
