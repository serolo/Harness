import { isDeepStrictEqual } from 'node:util';
import { sql, type Transaction } from 'kysely';
import type { Database } from '../db/schema';
import type { ChatContextRecord, TurnRecord } from '@shared/models';
import type { AppDatabase } from '../db/openAtPath';
import { ChatContextsRepo } from '../db/repos/chatContexts';
import { EventsRepo } from '../db/repos/events';
import { TurnsRepo } from '../db/repos/turns';
import { TurnRecorder } from '../harness/turns';
import { AppError } from '../error';
import { RESUME_PROMPT } from '@shared/sessionRecovery';
import { DELIVERY_SESSION } from './devShellChatResume';
import {
  fixtureSeed,
  type ChatAction,
  type FixtureProvider,
} from './devShellChatActions';
import { clearedSeed, pendingSeed } from './devShellChatForkStream';
import { canAdmit, validForkTurn, FORK_ERROR } from './devShellChatForkStore';
import { MAX_CONTEXTS, UUID } from './devShellChatEditPolicy';
import {
  EXAMPLE_LABEL,
  EXAMPLE_MODEL,
  EXAMPLE_PROMPT,
  exampleMarker,
  ordinaryExampleEligible,
  ordinaryExampleWitness,
  ordinaryForkAppend,
  ordinaryForkSeed,
  validExampleTurn,
} from './devShellOrdinaryFork';
import {
  isChildTurn,
  ordinaryProjection,
  validChildHistory,
} from './devShellOrdinaryForkExecution';
import { chatSamples } from './devShellChatFixture';
import { reserveChildHandles } from './devShellOrdinaryMixed';
import { firstOverlap } from './devShellOrdinaryForkFirst';
import {
  type FirstAdmission,
  retainedFirstPair,
} from './devShellOrdinaryForkFirstPair';
import { retainedChildOverlap } from './devShellOrdinaryForkFirstEstablished';

const PRIMARY = 'dev-workspace';
const EMPTY = 'dev-empty';
export const TIMEOUT_MESSAGE = 'Offline reply timed out.';

export function requireStream(ok: unknown): asserts ok {
  if (!ok)
    throw new AppError('conflict', 'Offline conversation is unavailable.');
}

export function validPrompt(text: unknown): text is string {
  return (
    typeof text === 'string' &&
    text.trim().length > 0 &&
    Buffer.byteLength(text) <= 1024 &&
    !/[\p{Cc}\p{Cs}]/u.test(text.replaceAll('\n', ''))
  );
}

export function reply(label: string): string[] {
  return [label + ' ', 'offline ', 'reply ', 'ready.'];
}

// Match the renderer's first-message title while keeping the UTF-16
// truncation boundary from splitting a non-BMP character.
export function ordinaryChatTitle(prompt: string): string {
  const text = prompt.replace(/\s+/gu, ' ').trim();
  if (text.length <= 40) return text;
  const prefix = text
    .slice(0, 39)
    .replace(/\p{Cs}$/u, '')
    .trimEnd();
  const boundary = prefix.lastIndexOf(' ');
  return (boundary >= 24 ? prefix.slice(0, boundary) : prefix) + '…';
}

function timestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function checkTurn(
  turn: TurnRecord,
  tab: ChatContextRecord | undefined,
  ids: Set<string>,
  recovering: boolean,
  resume: boolean,
  previous?: TurnRecord,
  fork?: FixtureProvider,
  ordinary = false,
) {
  const { idx, events, startedAt, endedAt, status } = turn;
  requireStream(
    UUID.test(turn.id) &&
      !ids.has(turn.id) &&
      timestamp(startedAt) &&
      (tab
        ? turn.workspaceId === tab.workspaceId
        : ordinary &&
          turn.workspaceId === PRIMARY &&
          turn.contextId === null &&
          status !== 'streaming') &&
      events.length > 0,
  );
  ids.add(turn.id);
  const seed =
    !ordinary && turn.workspaceId === PRIMARY ? chatSamples[idx] : undefined;
  const prompt = events[0].event;
  requireStream(prompt.kind === 'user_message' && validPrompt(prompt.text));
  // Check the inherited tuple even when interrupted before handle capture.
  const continuity = turn.sessionId !== null;
  const deliverySeed = resume && idx === 1 && !!seed;
  if (ordinary && (continuity || turn.harness !== null || turn.model !== null))
    requireStream(isChildTurn(turn) || validExampleTurn(turn));
  else if (fork) requireStream(tab && validForkTurn(tab, turn, previous, fork));
  else if (continuity && !deliverySeed)
    requireStream(
      resume &&
        !seed &&
        previous?.status === 'interrupted' &&
        previous.sessionId === DELIVERY_SESSION.sessionId &&
        prompt.text === RESUME_PROMPT,
    );
  const fragments =
    seed?.fragments ?? reply(ordinary ? 'Development' : (tab?.label ?? ''));
  if (ordinary)
    requireStream(
      events.length <= fragments.length + (status === 'error' ? 2 : 1),
    );
  if (seed) {
    const pending = recovering && idx === 2 && status === 'streaming';
    requireStream(
      tab?.position === idx % 2 &&
        startedAt === 1000 + idx * 100 &&
        prompt.text === seed.prompt &&
        continuity === (deliverySeed || (!!fork && idx === 1)) &&
        turn.mode === (deliverySeed ? DELIVERY_SESSION.mode : null) &&
        (pending
          ? endedAt === null
          : status ===
              (idx === 2 || deliverySeed ? 'interrupted' : 'completed') &&
            endedAt === startedAt + 1) &&
        events.length === fragments.length + 1,
    );
  } else {
    requireStream(
      turn.mode ===
        (continuity && !fork && !ordinary
          ? DELIVERY_SESSION.mode
          : 'default') &&
        (status === 'streaming' ? endedAt === null : timestamp(endedAt)) &&
        (status !== 'completed' || events.length === fragments.length + 1) &&
        (status !== 'error' || events.length >= 2),
    );
  }
  let last = startedAt;
  for (const [index, row] of events.entries()) {
    const expected =
      index === 0
        ? { kind: 'user_message', text: prompt.text }
        : status === 'error' && index === events.length - 1
          ? {
              kind: 'error',
              message:
                fork &&
                tab?.position === 2 &&
                !previous &&
                index === 1 &&
                turn.sessionId === null &&
                turn.harness === fork &&
                row.event.kind === 'error' &&
                row.event.message === FORK_ERROR
                  ? FORK_ERROR
                  : TIMEOUT_MESSAGE,
            }
          : { kind: 'text', delta: fragments[index - 1] };
    requireStream(
      UUID.test(row.id) &&
        !ids.has(row.id) &&
        row.turnId === turn.id &&
        row.kind === expected.kind &&
        isDeepStrictEqual(row.event, expected) &&
        timestamp(row.ts) &&
        row.ts >= last &&
        (!seed || row.ts === startedAt + 1) &&
        (endedAt === null || row.ts <= endedAt),
    );
    ids.add(row.id);
    last = row.ts;
  }
}

export interface StreamWorkspace {
  tabs: ChatContextRecord[];
  turns: TurnRecord[];
  /** Ordinary only. The public TurnRecord intentionally has no clear stamp. */
  cleared?: Map<string, number>;
  status: 'working' | 'idle' | 'needs_attention';
}
export type StreamSnapshot = Record<string, StreamWorkspace>;

type Admission = (turnId: string) => FirstAdmission | undefined;

export function ordinarySnapshot(
  db: AppDatabase,
  recovering = false,
  admission?: Admission,
) {
  return streamSnapshot(db, recovering, false, undefined, true, admission);
}

// Sizing only. A closed tab replaces a quoted UUID with JSON null. Charge
// the original width using the turn's equally sized UUID so this cannot
// refund 34 bytes per retained turn, including after a restart.
function ordinaryQuotaTurns(turns: TurnRecord[]) {
  return turns.map((turn) =>
    turn.contextId === null ? { ...turn, contextId: turn.id } : turn,
  );
}

export function canAdmitOrdinary(
  ws: StreamWorkspace,
  prompt: string,
  pending: readonly string[] = [],
) {
  // canAdmit reserves 2,560 bytes in addition to the encoded prompt.
  // That covers the longest inherited tuple including a 72-byte handle,
  // both IDs, the user envelope, four fixed deltas and a timeout.
  return canAdmit({ ...ws, turns: ordinaryQuotaTurns(ws.turns) }, [
    ...pending,
    prompt,
  ]);
}

export function ordinaryForkInfo(ws: StreamWorkspace) {
  const witness = ordinaryExampleWitness(ordinaryProjection(ws));
  if (witness) return { ordinaryExampleWitness: witness };
  return ordinaryExampleEligible(ws, canAdmitOrdinary(ws, EXAMPLE_PROMPT))
    ? { ordinaryExampleAvailable: true as const }
    : {};
}

// TurnRecorder.history excludes reverted rows. Keep this projection separate
// so hidden events and their original ordinals remain subject to every check.
async function retainedTurns(db: AppDatabase, cleared: Map<string, number>) {
  const turns = new TurnsRepo(db);
  const events = new EventsRepo(db);
  const rows = await db
    .selectFrom('turns')
    .select(['id', 'reverted_at'])
    .where('workspace_id', '=', PRIMARY)
    .orderBy('idx')
    .execute();
  const result: TurnRecord[] = [];
  for (const { id, reverted_at } of rows) {
    const turn = await turns.getById(id);
    requireStream(turn && turn.id === id);
    if (reverted_at !== null) {
      requireStream(
        turn.status !== 'streaming' &&
          timestamp(reverted_at) &&
          reverted_at > 0,
      );
      cleared.set(id, reverted_at);
    }
    turn.events = await events.listByTurn(id);
    result.push(turn);
  }
  return result;
}

// Only the target rows may change on this connection, including writes by
// triggers to tables outside the chat snapshot (e.g. checkpoint references).
export async function changeCount(db: Transaction<Database>) {
  const { rows } = await sql<{
    count: number;
  }>`select total_changes() as count`.execute(db);
  return rows[0].count;
}

// Insert all five events in repository order under the same timestamp.
// The marker is derived only after SQLite owns the newly allocated turn.
async function addExampleTurn(
  db: Transaction<Database>,
  ws: StreamWorkspace,
  contextId: string,
) {
  const turns = new TurnsRepo(db);
  const events = new EventsRepo(db);
  const idx = await turns.nextIdx(PRIMARY);
  requireStream(idx === ws.turns.length);
  const turn = await turns.create({
    workspaceId: PRIMARY,
    contextId,
    idx,
    status: 'streaming',
    mode: 'default',
    harness: 'codex',
    model: EXAMPLE_MODEL,
  });
  turn.sessionId = exampleMarker(turn.id);
  await turns.setSessionId(turn.id, turn.sessionId);
  const target = { turnId: turn.id, ts: turn.startedAt };
  turn.events.push(
    await events.append({
      ...target,
      event: { kind: 'user_message', text: EXAMPLE_PROMPT },
    }),
  );
  for (const delta of reply('Development')) {
    turn.events.push(
      await events.append({ ...target, event: { kind: 'text', delta } }),
    );
  }
  turn.status = 'completed';
  turn.endedAt = turn.startedAt;
  await turns.setStatus(turn.id, turn.status, { endedAt: turn.endedAt });
  ws.turns.push(turn);
  // Turn insertion, marker update, event inserts and terminal update.
  return 3 + turn.events.length;
}

export async function appendOrdinaryFork(
  db: Transaction<Database>,
  ws: StreamWorkspace,
  turnId: string | null,
) {
  const seed = turnId === null ? null : ordinaryForkSeed(ws, turnId);
  requireStream(
    turnId === null
      ? ordinaryExampleEligible(ws, canAdmitOrdinary(ws, EXAMPLE_PROMPT))
      : seed,
  );
  const before = await changeCount(db);
  const created = await new ChatContextsRepo(db).create({
    workspaceId: PRIMARY,
    label: seed ? 'Forked chat' : EXAMPLE_LABEL,
    ...seed,
  });
  requireStream(ordinaryForkAppend(ws, created, seed));
  ws.tabs.push(created);
  const extra = seed ? 0 : await addExampleTurn(db, ws, created.id);
  requireStream((await changeCount(db)) - before === 1 + extra);
  return created;
}

export async function applyOrdinaryClear(
  db: Transaction<Database>,
  ws: StreamWorkspace,
  action: Exclude<ChatAction, { kind: 'fork' }>,
  targets: string[],
) {
  requireStream(ws.cleared && targets.length && action.workspaceId === PRIMARY);
  const before = await changeCount(db);
  const repo = new TurnsRepo(db);
  if (action.kind === 'context')
    await repo.clearContextHistory(PRIMARY, action.contextId);
  else await repo.clearWorkspaceHistory(PRIMARY);
  requireStream((await changeCount(db)) - before === targets.length);

  // Read one repository-generated timestamp. The enclosing transaction
  // compares the entire expected snapshot with storage before commit.
  const { reverted_at } = await db
    .selectFrom('turns')
    .select('reverted_at')
    .where('id', '=', targets[0])
    .executeTakeFirstOrThrow();
  requireStream(timestamp(reverted_at) && reverted_at > 0);
  for (const id of targets) ws.cleared.set(id, reverted_at);
}

// Bound raw storage and reject unauthorized stamps, provider metadata and malformed
// bytes before the normal repository parser (which logs invalid JSON).
export async function streamSnapshot(
  db: AppDatabase,
  recovering = false,
  resume = false,
  fork?: FixtureProvider,
  ordinary = false,
  admission?: Admission,
): Promise<StreamSnapshot> {
  requireStream(!ordinary || (!resume && !fork));
  const seed = fixtureSeed(fork ?? 'codex');
  const invalid = await sql`
    SELECT 1 WHERE (${ordinary ? 0 : 1} AND (SELECT count(*) FROM workspaces) <> 2)
      OR (SELECT count(*) FROM chat_contexts)>${ordinary ? MAX_CONTEXTS : fork ? 4 : 3}
      OR EXISTS (SELECT 1 FROM scheduled_tasks)
      OR EXISTS (SELECT 1 FROM events e LEFT JOIN turns t ON t.id=e.turn_id WHERE t.id IS NULL)
      OR EXISTS (SELECT 1 FROM turns GROUP BY workspace_id HAVING count(*)>32)
      OR EXISTS (SELECT 1 FROM events e JOIN turns t ON t.id=e.turn_id GROUP BY t.workspace_id
                 HAVING count(*)>128 OR sum(length(CAST(payload_json AS blob)))>65536)
    UNION ALL
    SELECT 1 FROM chat_contexts WHERE workspace_id NOT IN ('dev-workspace',${ordinary ? PRIMARY : EMPTY})
      OR length(CAST(id AS blob))<>36
      OR typeof(label) <> 'text' OR length(CAST(label AS blob)) > 256
      OR (${ordinary ? 0 : 1} AND label NOT IN ('Research','Delivery','Untitled')
          AND (${fork ? 1 : 0}=0 OR label<>'Forked chat'))
      OR NOT (
        (initial_harness IS NULL AND initial_session_id IS NULL AND initial_model IS NULL AND fork_session=0)
        OR (${ordinary ? 1 : 0}=1 AND fork_session=1 AND initial_harness IS 'codex'
          AND typeof(initial_session_id)='text' AND length(CAST(initial_session_id AS blob))=74
          AND initial_model IS ${EXAMPLE_MODEL})
        OR (${fork ? 1 : 0}=1 AND fork_session=1 AND initial_harness IS ${seed.harness}
          AND initial_session_id IS ${seed.sessionId} AND initial_model IS ${seed.model})
      )
    UNION ALL
    SELECT 1 FROM turns WHERE workspace_id NOT IN ('dev-workspace',${ordinary ? PRIMARY : EMPTY})
      OR (${ordinary ? 1 : 0} AND mode IS NOT 'default')
      OR length(CAST(id AS blob))<>36 OR (context_id IS NULL AND (${ordinary ? 0 : 1} OR status = 'streaming'))
      OR length(CAST(context_id AS blob))<>36
      OR status NOT IN ('completed','interrupted','streaming','error')
      OR (reverted_at IS NOT NULL AND (
        ${ordinary ? 0 : 1} OR typeof(reverted_at)<>'integer' OR reverted_at<=0
        OR reverted_at>9007199254740991 OR status='streaming'
      ))
      OR NOT (
        (session_id IS NULL AND harness IS NULL AND model IS NULL AND (mode IS NULL OR mode='default'))
        OR (${ordinary ? 1 : 0}=1 AND harness IS 'codex' AND model IS ${EXAMPLE_MODEL}
          AND typeof(session_id)='text' AND length(CAST(session_id AS blob))=74
          AND status='completed')
        OR (${ordinary ? 1 : 0}=1 AND harness IS 'codex' AND model IS ${EXAMPLE_MODEL}
          AND (session_id IS NULL OR (typeof(session_id)='text' AND length(CAST(session_id AS blob))=72)))
        OR (${fork ? 1 : 0}=1 AND workspace_id='dev-workspace' AND (mode IS NULL OR mode='default')
          AND harness IS ${seed.harness} AND model IS ${seed.model}
          AND (session_id IS NULL OR session_id IS ${seed.sessionId} OR session_id IS ('fixture-child-' || context_id)))
        OR (${resume ? 1 : 0}=1 AND workspace_id='dev-workspace'
          AND session_id IS ${DELIVERY_SESSION.sessionId} AND harness IS ${DELIVERY_SESSION.harness}
          AND model IS ${DELIVERY_SESSION.model} AND mode IS ${DELIVERY_SESSION.mode})
      )
      OR cached_input_tokens IS NOT NULL OR cache_write_input_tokens IS NOT NULL OR cost_micros IS NOT NULL
      OR pricing_key IS NOT NULL OR input_tokens IS NOT NULL OR output_tokens IS NOT NULL
    UNION ALL
    SELECT 1 FROM events WHERE length(CAST(id AS blob))<>36 OR kind NOT IN ('text','user_message','error')
      OR typeof(payload_json)<>'text' OR length(CAST(payload_json AS blob))>4096
      OR instr(payload_json,char(0))>0 OR NOT json_valid(payload_json)
    LIMIT 1
  `.execute(db);
  requireStream(!invalid.rows.length);
  const tabRows = await db
    .selectFrom('chat_contexts')
    .select(['id', sql<string>`lower(hex(label))`.as('labelBytes')])
    .orderBy('position')
    .execute();
  const events = await db
    .selectFrom('events')
    .select(['id', sql<string>`lower(hex(payload_json))`.as('bytes')])
    .execute();
  const raw = new Map(events.map((row) => [row.id, row.bytes]));
  const tabs: ChatContextRecord[] = [];
  const ids = new Set<string>();
  for (const { id, labelBytes } of tabRows) {
    const row = await new ChatContextsRepo(db).get(id);
    requireStream(row && UUID.test(row.id) && timestamp(row.createdAt));
    if (ordinary)
      requireStream(Buffer.from(row.label).toString('hex') === labelBytes);
    if (fork) requireStream(clearedSeed(row) || pendingSeed(row, fork));
    tabs.push(row);
    ids.add(id);
  }
  const snapshot: StreamSnapshot = {};
  const recorder = new TurnRecorder({
    turns: new TurnsRepo(db),
    events: new EventsRepo(db),
  });
  const active = new Set<string>();
  for (const workspaceId of ordinary ? [PRIMARY] : [PRIMARY, EMPTY]) {
    const ws = await db
      .selectFrom('workspaces')
      .select(['project_id', 'status', 'archived_at'])
      .where('id', '=', workspaceId)
      .executeTakeFirst();
    requireStream(
      ws &&
        ws.project_id === 'dev-project' &&
        ws.archived_at === null &&
        (ws.status === 'working' ||
          ws.status === 'idle' ||
          ws.status === 'needs_attention'),
    );
    const members = tabs.filter((t) => t.workspaceId === workspaceId);
    const cleared = ordinary ? new Map<string, number>() : undefined;
    const turns = cleared
      ? await retainedTurns(db, cleared)
      : await recorder.history(workspaceId);
    if (ordinary) {
      // A final close always commits with its replacement. Only an unused
      // workspace may have neither contexts nor retained turns.
      requireStream(members.length || !turns.length);
    } else {
      const labels =
        workspaceId === PRIMARY
          ? ['Research', 'Delivery', 'Forked chat']
          : ['Untitled'];
      requireStream(
        (workspaceId === PRIMARY
          ? members.length === 2 || (fork && members.length === 3)
          : members.length <= 1) &&
          members.every((t, i) => t.position === i && t.label === labels[i]),
      );
    }
    requireStream(
      ordinary || workspaceId !== PRIMARY || turns.length >= chatSamples.length,
    );
    const latest = new Map<string, TurnRecord>();
    let reserved = 0;
    for (const [idx, turn] of turns.entries()) {
      const tab = members.find((t) => t.id === turn.contextId);
      requireStream(turn.idx === idx && (!tab || !active.has(tab.id)));
      // Check later terminals too. A long reply can survive several
      // successive owners, each with a different immutable admission.
      if (
        ordinary &&
        isChildTurn(turn) &&
        (active.size || (turn.status === 'streaming' && idx < turns.length - 1))
      ) {
        const first = admission?.(turn.id);
        requireStream(
          cleared &&
            (firstOverlap(
              turns,
              members,
              cleared,
              turn,
              active,
              first?.firstSource ? first.contextId : undefined,
              recovering,
            ) ||
              retainedFirstPair(
                turns,
                members,
                cleared,
                turn,
                admission,
                recovering,
              ) ||
              retainedChildOverlap(
                turns,
                members,
                cleared,
                turn,
                admission,
                recovering,
              )),
        );
      }
      checkTurn(
        turn,
        tab,
        ids,
        recovering,
        resume,
        tab ? latest.get(tab.id) : undefined,
        fork,
        ordinary,
      );
      if (tab) latest.set(tab.id, turn);
      for (const row of turn.events) {
        requireStream(
          raw.get(row.id) ===
            Buffer.from(JSON.stringify(row.event)).toString('hex'),
        );
        raw.delete(row.id);
      }
      if (turn.status === 'streaming') {
        requireStream(tab);
        active.add(tab.id);
        // Reserve all missing text events and a possible timeout. Each
        // fixed-size envelope is <320 bytes, including both UUIDs.
        reserved +=
          reply(ordinary ? 'Development' : tab.label).length +
          2 -
          turn.events.length;
      }
    }
    const quotaTurns = ordinary
      ? ordinaryQuotaTurns(reserveChildHandles(turns))
      : turns;
    requireStream(
      reserved > 0 === (ws.status === 'working') &&
        active.size <= 2 &&
        turns.reduce((count, t) => count + t.events.length, reserved) <= 128 &&
        Buffer.byteLength(JSON.stringify({ turns: quotaTurns })) +
          reserved * 320 +
          128 <=
          65536,
    );
    snapshot[workspaceId] = {
      tabs: members,
      turns,
      status: ws.status,
      ...(cleared ? { cleared } : {}),
    };
    if (ordinary) requireStream(validChildHistory(snapshot[workspaceId]));
  }
  requireStream(!raw.size);
  return snapshot;
}
