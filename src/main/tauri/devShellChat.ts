import { Buffer } from 'node:buffer';
import { isDeepStrictEqual } from 'node:util';
import { sql, type Transaction } from 'kysely';
import type { ChatHistory, EventPayload } from '@shared/ipc';
import type { ChatContextRecord, TurnRecord } from '@shared/models';
import type { Database } from '../db/schema';
import type { AppDatabase } from '../db/openAtPath';
import { ChatContextsRepo } from '../db/repos/chatContexts';
import { EventsRepo } from '../db/repos/events';
import { TurnsRepo } from '../db/repos/turns';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { AppError } from '../error';
import { TurnRecorder } from '../harness/turns';
import {
  WorkspaceStatusManager,
  type WorkspaceStatusEmitter,
} from '../workspace/status';
import type { DevShellWorkspaceSession } from './devShellWorkspace';
import { DevShellChatStream, type StreamOptions } from './devShellChatStream';
import { streamSnapshot } from './devShellChatStreamStore';
import type { FixtureProvider } from './devShellChatActions';
import {
  actionSnapshot,
  applyChatAction,
  type ActionSnapshot,
} from './devShellChatActionStore';
import {
  CHAT_ACTIONS,
  CHAT_EDITS,
  CHAT_READS,
  MAX_CONTEXTS,
  MAX_LABEL_BYTES,
  UUID,
  isChatWorkspace,
  validLabel,
  parseEdit,
  type ChatOperation,
} from './devShellChatEditPolicy';
export {
  CHAT_ACTIONS,
  CHAT_EDITS,
  CHAT_READS,
  isChatWorkspace,
} from './devShellChatEditPolicy';

const MAX_TURNS = 32;
const MAX_EVENTS = 128;
const MAX_EVENT_BYTES = 4096;
const MAX_RESPONSE_BYTES = 64 * 1024;
type WorkspaceGuard = Pick<DevShellWorkspaceSession, 'withFixtureWorkspace'>;
type ChatResponse =
  ChatHistory | ChatContextRecord[] | ChatContextRecord | void;
interface ChatOptions extends StreamOptions {
  edit?: true;
  actions?: FixtureProvider;
  actionsBarrier?: (phase: string) => Promise<void>;
  /** Only the authenticated packaged smoke installs a process interruption point. */
  editBarrier?: (phase: 'before' | 'after') => Promise<void>;
}

function unavailable(): AppError {
  return new AppError('conflict', 'Disposable chat is unavailable.');
}

function check(condition: unknown): asserts condition {
  if (!condition) throw unavailable();
}

function workspaceSelector(request: unknown, owner: string): string {
  if (
    owner !== 'main' ||
    typeof request !== 'object' ||
    !request ||
    Array.isArray(request) ||
    (Object.getPrototypeOf(request) !== Object.prototype &&
      Object.getPrototypeOf(request) !== null) ||
    Reflect.ownKeys(request).length !== 1 ||
    !Object.hasOwn(request, 'workspaceId')
  )
    throw new AppError('invalid_input', 'Invalid disposable chat selection.');
  const selector: unknown = Object.getOwnPropertyDescriptor(
    request,
    'workspaceId',
  )?.value;
  if (!isChatWorkspace(selector))
    throw new AppError('invalid_input', 'Invalid disposable chat selection.');
  return selector;
}

function ordinal(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

// Bound the rows before any unbounded repository read, in the same SQLite
// snapshot. EventsRepo normally logs parse errors and skips invalid rows.
// Chat fixture corruption must fail closed before that path sees any payload.
async function checkStorage(
  db: AppDatabase,
  workspaceId: string,
  editable: boolean,
  actions = false,
): Promise<number> {
  // In action mode the closed allowlist of seed tuples is checked by
  // actionSnapshot, including rows hidden by an earlier clear.
  const included = actions ? sql`1` : sql`reverted_at IS NULL`;
  const { rows } = await sql<{
    tabs: number;
    turns: number;
    events: number;
    bytes: number;
  }>`
    SELECT
      (SELECT count(*) FROM chat_contexts WHERE workspace_id = ${workspaceId}) AS tabs,
      (SELECT count(*) FROM turns WHERE workspace_id = ${workspaceId} AND ${included}) AS turns,
      count(*) AS events,
      coalesce(sum(length(CAST(payload_json AS blob))),0) AS bytes
    FROM events JOIN turns ON events.turn_id=turns.id
    WHERE turns.workspace_id=${workspaceId} AND ${included}
  `.execute(db);
  const bounds = rows[0];
  check(
    bounds &&
      bounds.tabs <= MAX_CONTEXTS &&
      bounds.turns <= MAX_TURNS &&
      bounds.events <= MAX_EVENTS &&
      bounds.bytes <= MAX_RESPONSE_BYTES,
  );
  const invalid = await sql`
    SELECT 1 FROM chat_contexts WHERE workspace_id=${workspaceId} AND
      (length(CAST(id AS blob))<>36 OR typeof(label)<>'text' OR
       length(CAST(label AS blob)) NOT BETWEEN 1 AND ${MAX_LABEL_BYTES} OR instr(label,char(0))<>0 OR
       (${editable ? 0 : 1}=1 AND label NOT IN ('Research','Delivery','Untitled')) OR
       (${actions ? 0 : 1}=1 AND (initial_session_id IS NOT NULL OR initial_model IS NOT NULL OR initial_harness IS NOT NULL OR fork_session<>0)))
    UNION ALL
    SELECT 1 FROM turns WHERE workspace_id=${workspaceId} AND ${included} AND
      (length(CAST(id AS blob))<>36 OR length(CAST(context_id AS blob))<>36 OR
       status NOT IN ('completed','interrupted','streaming') OR
       (${actions ? 0 : 1}=1 AND (session_id IS NOT NULL OR model IS NOT NULL OR harness IS NOT NULL)) OR
       mode IS NOT NULL OR pricing_key IS NOT NULL OR
       cost_micros IS NOT NULL OR input_tokens IS NOT NULL OR cached_input_tokens IS NOT NULL OR output_tokens IS NOT NULL)
    UNION ALL
    SELECT 1 FROM events e JOIN turns t ON t.id=e.turn_id
    WHERE t.workspace_id=${workspaceId} AND ${included} AND
      (length(CAST(e.id AS blob))<>36 OR e.kind NOT IN ('user_message','text') OR
       typeof(e.payload_json)<>'text' OR instr(e.payload_json,char(0))<>0 OR NOT json_valid(e.payload_json))
    LIMIT 1
  `.execute(db);
  check(!invalid.rows.length);
  if (editable) {
    // Check the bounded original bytes as well as decoded text. Corrupt UTF-8
    // would otherwise be silently replaced during SQLite string conversion.
    const tabs = await db
      .selectFrom('chat_contexts')
      .select([
        'id',
        'label',
        'position',
        'created_at',
        sql<string>`lower(hex(label))`.as('labelBytes'),
      ])
      .where('workspace_id', '=', workspaceId)
      .orderBy('position')
      .execute();
    let previous = -1;
    for (const tab of tabs) {
      check(
        UUID.test(tab.id) &&
          ordinal(tab.position) &&
          tab.position > previous &&
          ordinal(tab.created_at) &&
          validLabel(tab.label) &&
          tab.label === tab.label.trim() &&
          Buffer.from(tab.label).toString('hex') === tab.labelBytes,
      );
      previous = tab.position;
    }
    // Closing a tab detaches every linked turn, including reverted ones.
    // Reject cross-workspace and task edges before that update can reach them.
    const badLink = await sql`
      SELECT 1 FROM turns t
        LEFT JOIN chat_contexts c ON c.id=t.context_id
        LEFT JOIN scheduled_tasks s ON s.turn_id=t.id
        WHERE t.context_id IS NOT NULL AND
          (c.workspace_id=${workspaceId} OR t.workspace_id=${workspaceId}) AND
          (c.id IS NULL OR c.workspace_id<>t.workspace_id OR s.id IS NOT NULL)
        LIMIT 1
    `.execute(db);
    check(!badLink.rows.length);
  }
  return bounds.tabs;
}

function checkContexts(
  contexts: ChatContextRecord[],
  workspaceId: string,
): void {
  const ids = new Set<string>();
  let previous = -1;
  for (const item of contexts) {
    check(
      item.workspaceId === workspaceId &&
        UUID.test(item.id) &&
        !ids.has(item.id) &&
        ordinal(item.createdAt) &&
        ordinal(item.position) &&
        item.position > previous,
    );
    ids.add(item.id);
    previous = item.position;
  }
}

function checkHistory(
  turns: TurnRecord[],
  workspaceId: string,
  contexts: Set<string>,
): ChatHistory {
  const ids = new Set<string>();
  let previous = -1;
  for (const turn of turns) {
    check(
      turn.workspaceId === workspaceId &&
        UUID.test(turn.id) &&
        !ids.has(turn.id) &&
        ordinal(turn.idx) &&
        turn.idx > previous &&
        ordinal(turn.startedAt),
    );
    ids.add(turn.id);
    previous = turn.idx;
    if (turn.contextId === null) continue;
    check(
      typeof turn.contextId === 'string' &&
        contexts.has(turn.contextId) &&
        (turn.status === 'completed' || turn.status === 'interrupted') &&
        ordinal(turn.endedAt) &&
        turn.endedAt >= turn.startedAt,
    );
    let ts = -1;
    let eventId = '';
    for (const row of turn.events) {
      check(
        UUID.test(row.id) &&
          !ids.has(row.id) &&
          row.turnId === turn.id &&
          ordinal(row.ts) &&
          (row.ts > ts || (row.ts === ts && row.id > eventId)),
      );
      ids.add(row.id);
      ts = row.ts;
      eventId = row.id;
      const event = row.event;
      check(
        event &&
          event.kind === row.kind &&
          Object.keys(event).length === 2 &&
          ((event.kind === 'text' &&
            typeof event.delta === 'string' &&
            Buffer.byteLength(event.delta) <= MAX_EVENT_BYTES) ||
            (event.kind === 'user_message' &&
              typeof event.text === 'string' &&
              Buffer.byteLength(event.text) <= MAX_EVENT_BYTES)),
      );
    }
  }
  // Scheduled and orphaned turns do not belong to any visible manual tab.
  return { turns: turns.filter((turn) => turn.contextId !== null) };
}

async function readHistory(
  db: AppDatabase,
  workspaceId: string,
  emit: WorkspaceStatusEmitter,
): Promise<ChatHistory> {
  const workspaces = new WorkspacesRepo(db);
  if ((await workspaces.getById(workspaceId))?.status === 'needs_attention')
    await new WorkspaceStatusManager(workspaces, emit).setStatus(
      workspaceId,
      'idle',
    );

  // This lookup must never bootstrap. Only the explicit tab list may do that.
  const rows = await db
    .selectFrom('chat_contexts')
    .select('id')
    .where('workspace_id', '=', workspaceId)
    .execute();
  const contexts = new Set(rows.map((row) => row.id));
  for (const id of contexts) check(UUID.test(id));
  const recorder = new TurnRecorder({
    turns: new TurnsRepo(db),
    events: new EventsRepo(db),
  });
  return checkHistory(
    await recorder.history(workspaceId),
    workspaceId,
    contexts,
  );
}

async function checkedSnapshot(
  db: AppDatabase,
  provider: FixtureProvider,
  recovering = false,
) {
  for (const id of ['dev-workspace', 'dev-empty'])
    await checkStorage(db, id, true, true);
  return actionSnapshot(db, provider, UUID, recovering);
}

// No write may replace a turn, reuse a detached source, or alter an
// unrelated tab. Clear target stamps are checked by applyChatAction.
function checkTransition(
  before: ActionSnapshot,
  after: ActionSnapshot,
  op: ChatOperation,
  workspaceId: string,
  response: ChatResponse,
) {
  check(isDeepStrictEqual(before.observed, after.observed));
  for (const [i, t] of before.turns.entries()) {
    const expected = { ...t };
    if (op.kind === 'context' || op.kind === 'workspace')
      expected.reverted_at = after.turns[i].reverted_at;
    if (op.kind === 'close' && op.contextId === t.context_id)
      expected.context_id = null;
    check(isDeepStrictEqual(expected, after.turns[i]));
  }
  const survivors = before.tabs.filter(
    (t) => op.kind !== 'close' || t.id !== op.contextId,
  );
  for (const t of survivors) {
    const next = after.tabs.find((row) => row.id === t.id);
    const expected =
      op.kind === 'rename' && op.contextId === t.id
        ? { ...t, label: op.label }
        : t;
    check(isDeepStrictEqual(next, expected));
  }
  const extra = after.tabs.filter(
    (t) => !survivors.some((row) => row.id === t.id),
  );
  if (op.kind === 'fork' || op.kind === 'create') {
    check(response && 'id' in response && extra.length === 1);
    const row = extra[0];
    check(
      row.id === response.id &&
        row.workspace_id === workspaceId &&
        row.position === response.position &&
        row.label === response.label &&
        row.created_at === response.createdAt &&
        row.fork_session === (op.kind === 'fork' ? 1 : 0),
    );
  } else if (
    (op.kind === 'list' || op.kind === 'close') &&
    !survivors.some((t) => t.workspace_id === workspaceId)
  ) {
    check(
      extra.length === 1 &&
        extra[0].workspace_id === workspaceId &&
        extra[0].position === 0 &&
        extra[0].label === 'Untitled' &&
        !extra[0].fork_session &&
        !before.tabs.some((t) => t.id === extra[0].id),
    );
  } else check(extra.length === 0);
}

export class DevShellChat {
  private listed?: string;
  private viewed?: string;
  // Scope IDs to records returned to this owner in this generation. The
  // request for rename/close intentionally carries no workspace override.
  private readonly members = new Map<string, string>();
  private readonly closed = new Map<string, string>();

  private constructor(
    private readonly db: AppDatabase,
    private readonly workspace: WorkspaceGuard,
    private readonly emit: WorkspaceStatusEmitter,
    readonly editable: boolean,
    private readonly editBarrier?: ChatOptions['editBarrier'],
    readonly actions?: FixtureProvider,
    private snapshot?: ActionSnapshot,
    private readonly actionsBarrier?: ChatOptions['actionsBarrier'],
    readonly stream?: DevShellChatStream,
  ) {}

  static async open(
    db: AppDatabase,
    workspace: WorkspaceGuard,
    emit: WorkspaceStatusEmitter,
    options: ChatOptions = {},
  ): Promise<DevShellChat> {
    const editable = options.edit === true;
    try {
      // A failed startup must not leave recovered turns with a stale workspace
      // status. No renderer owns an event feed yet, so publish only via reads.
      const { snapshot, stream } = await db
        .transaction()
        .execute(async (tx) => {
          check(
            options.resume === undefined ||
              (options.resume === true && options.stream === true),
          );
          check(
            options.forkStream === undefined ||
              (options.forkStream === true &&
                options.stream === true &&
                !options.resume),
          );
          const fork = options.forkStream
            ? (options.forkProvider ?? 'codex')
            : undefined;
          if (options.stream) {
            check(
              !editable &&
                !options.actions &&
                !options.actionsBarrier &&
                !options.editBarrier,
            );
            await streamSnapshot(tx, true, options.resume, fork);
          } else if (options.actions !== undefined) {
            check(
              editable &&
                (options.actions === 'codex' ||
                  options.actions === 'claude_code') &&
                !options.editBarrier,
            );
            await checkedSnapshot(tx, options.actions, true);
          } else {
            for (const id of ['dev-workspace', 'dev-empty'])
              await checkStorage(tx, id, editable);
          }
          const workspaces = new WorkspacesRepo(tx);
          const manager = new WorkspaceStatusManager(workspaces, () => {});
          const affected = await new TurnsRepo(tx).reconcileInterruptedChats();
          for (const id of affected) {
            check(isChatWorkspace(id));
            const item = await workspaces.getById(id);
            check(item && item.projectId === 'dev-project');
            if (item.status === 'working' && item.archivedAt === null)
              await manager.setStatus(id, 'needs_attention');
          }
          return {
            snapshot: options.actions
              ? await checkedSnapshot(tx, options.actions)
              : undefined,
            stream: options.stream
              ? new DevShellChatStream(
                  db,
                  workspace,
                  emit,
                  options,
                  await streamSnapshot(tx, false, options.resume, fork),
                )
              : undefined,
          };
        });
      return new DevShellChat(
        db,
        workspace,
        emit,
        editable,
        options.editBarrier,
        options.actions,
        snapshot,
        options.actionsBarrier,
        stream,
      );
    } catch {
      throw unavailable();
    }
  }

  private targetWorkspace(operation: ChatOperation): string {
    if ('workspaceId' in operation) return operation.workspaceId;
    const id = operation.contextId;
    const workspaceId =
      this.members.get(id) ??
      (operation.kind === 'close' ? this.closed.get(id) : undefined);
    check(isChatWorkspace(workspaceId));
    return workspaceId;
  }

  private async apply(
    db: Transaction<Database>,
    workspaceId: string,
    operation: ChatOperation,
    emit: WorkspaceStatusEmitter,
  ): Promise<ChatResponse> {
    if (this.actions) {
      check(
        isDeepStrictEqual(
          this.snapshot,
          await checkedSnapshot(db, this.actions),
        ),
      );
      if (operation.kind === 'history') check(this.listed === workspaceId);
      else if (operation.kind !== 'list') check(this.viewed === workspaceId);
    }
    const size = this.snapshot
      ? this.snapshot.tabs.filter((t) => t.workspace_id === workspaceId).length
      : await checkStorage(db, workspaceId, this.editable);
    const repo = new ChatContextsRepo(db);
    switch (operation.kind) {
      case 'fork':
      case 'context':
      case 'workspace':
        check(this.actions && this.snapshot);
        return applyChatAction(db, this.actions, operation, this.snapshot);
      case 'history':
        return readHistory(db, workspaceId, emit);
      case 'list': {
        const records = await repo.listOrBootstrap(workspaceId);
        checkContexts(records, workspaceId);
        return records;
      }
      case 'create': {
        check(size < MAX_CONTEXTS);
        const tab = await repo.create({ workspaceId, label: operation.label });
        checkContexts([tab], workspaceId);
        return tab;
      }
      case 'rename':
      case 'close': {
        const { contextId } = operation;
        // Repeat the ownership check under the queue. Another close or a
        // checkout replacement may have happened while this command waited.
        const record = await db
          .selectFrom('chat_contexts')
          .select('workspace_id')
          .where('id', '=', contextId)
          .executeTakeFirst();
        if (
          operation.kind === 'close' &&
          this.closed.get(contextId) === workspaceId
        ) {
          check(!record);
          return;
        }
        check(
          this.members.get(contextId) === workspaceId &&
            record?.workspace_id === workspaceId,
        );
        if (operation.kind === 'rename') {
          await repo.rename(contextId, operation.label);
          return;
        }
        await ChatContextsRepo.closeInTransaction(db, contextId);
        const remaining = await repo.listOrBootstrap(workspaceId);
        checkContexts(remaining, workspaceId);
        check(
          remaining.length === Math.max(1, size - 1) &&
            !remaining.some((row) => row.id === contextId),
        );
        return;
      }
    }
  }

  // Only successful commits may grant a new target or acknowledge a close.
  private acknowledge(
    workspaceId: string,
    operation: ChatOperation,
    result: ChatResponse,
  ): void {
    if (this.actions) {
      if (operation.kind === 'list') {
        this.listed = workspaceId;
        this.viewed = undefined;
      } else if (operation.kind === 'history') {
        this.viewed = workspaceId;
      } else {
        this.listed = undefined;
        this.viewed = undefined;
      }
    }
    if (Array.isArray(result)) {
      for (const [id, owner] of this.members)
        if (owner === workspaceId) this.members.delete(id);
      for (const tab of result) this.members.set(tab.id, workspaceId);
    } else if (result && 'id' in result) {
      this.members.set(result.id, workspaceId);
    } else if (operation.kind === 'close') {
      this.members.delete(operation.contextId);
      this.closed.set(operation.contextId, workspaceId);
      if (this.closed.size > MAX_CONTEXTS) {
        const oldest = this.closed.keys().next();
        if (!oldest.done) this.closed.delete(oldest.value);
      }
    }
  }

  async invoke(
    route: string,
    request: unknown,
    owner: string,
  ): Promise<ChatResponse> {
    if (route === 'chat:contexts:fork' && this.stream?.forkEnabled) {
      const op = parseEdit(route, request, owner);
      check(op.kind === 'fork');
      return this.stream.fork(op.workspaceId, op.turnId);
    }
    const action = CHAT_ACTIONS.has(route);
    if (action && !this.actions) throw unavailable();
    const writing = CHAT_EDITS.has(route) || action;
    if (!CHAT_READS.has(route) && (!writing || !this.editable))
      throw unavailable();
    const operation: ChatOperation = writing
      ? parseEdit(route, request, owner)
      : {
          kind: route === 'chat:contexts:list' ? 'list' : 'history',
          workspaceId: workspaceSelector(request, owner),
        };
    const workspaceId = this.targetWorkspace(operation);
    if (this.stream)
      return this.stream.read(workspaceId, operation.kind === 'list');
    const barrier =
      operation.kind === 'rename' && operation.label === 'Crash proof'
        ? this.editBarrier
        : action && this.actionsBarrier
          ? (phase: string) =>
              this.actionsBarrier?.(`${operation.kind}-${phase}`)
          : undefined;
    try {
      return await this.workspace.withFixtureWorkspace(
        workspaceId,
        async (_cwd, verify) => {
          // Queue bootstrap, mutations and history together. Never publish
          // status notifications or cache membership for a rolled-back edit.
          let pending: EventPayload<'workspace:status'> | undefined;
          let nextSnapshot: ActionSnapshot | undefined;
          const result = await this.db.transaction().execute(async (db) => {
            const item = await new WorkspacesRepo(db).getById(workspaceId);
            check(
              item &&
                item.projectId === 'dev-project' &&
                item.archivedAt === null &&
                item.status !== 'archived',
            );
            await verify();
            const response = await this.apply(
              db,
              workspaceId,
              operation,
              (_event, payload) => {
                pending = payload;
              },
            );
            if (this.actions && (writing || operation.kind === 'list')) {
              nextSnapshot = await checkedSnapshot(db, this.actions);
              check(this.snapshot);
              checkTransition(
                this.snapshot,
                nextSnapshot,
                operation,
                workspaceId,
                response,
              );
            } else if (writing) await checkStorage(db, workspaceId, true);
            check(
              Buffer.byteLength(JSON.stringify(response ?? null)) <=
                MAX_RESPONSE_BYTES,
            );
            await verify();
            await barrier?.('before');
            return response;
          });
          await barrier?.('after');
          if (nextSnapshot) this.snapshot = nextSnapshot;
          if (this.editable) this.acknowledge(workspaceId, operation, result);
          if (pending) this.emit('workspace:status', pending);
          return result;
        },
      );
    } catch {
      throw unavailable();
    }
  }
}
