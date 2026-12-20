// This policy only sees validated, unmasked Development snapshots. Compose it
// with the existing slot and continuation proofs, never with public DTOs.
import { isDeepStrictEqual } from 'node:util';
import type { ChatContextRecord, TurnRecord } from '@shared/models';
import type { ForkInput } from './devShellChatForkStream';
import type { StreamWorkspace } from './devShellChatStreamStore';
import { validExampleTurn } from './devShellOrdinaryFork';
import {
  type ChildStart,
  childPending,
  firstChildInput,
  isChildTurn,
  ordinaryChildMarker,
  validChildHistory,
} from './devShellOrdinaryForkExecution';

export function firstCompatible(
  existingChild: boolean,
  existingFirst: boolean,
  incomingChild: boolean,
  incomingFirst: boolean,
) {
  return (
    (!existingFirst || (existingChild && !incomingChild)) &&
    (!incomingFirst || (incomingChild && !existingChild))
  );
}

export interface FirstPeer {
  contextId: string;
  ordinaryOwner?: string;
  childOwner?: string;
  admittedId?: string;
}

function ordinaryRow(turn: TurnRecord) {
  return (
    turn.sessionId === null && turn.harness === null && turn.model === null
  );
}

// A reservation may be ahead of its turn or outlive its ordinary peer's
// last commit. Preserve the idle selector and check the actual peer in the
// working interval. A needs_attention edge must belong to that same peer.
export function pendingFirst(
  ws: StreamWorkspace,
  start: ChildStart,
  peer: FirstPeer | undefined,
  owner: string,
) {
  if (
    !ws.cleared ||
    !validChildHistory(ws) ||
    ws.turns.some(
      (t) => t.sessionId === ordinaryChildMarker(start.contextId),
    ) ||
    (peer &&
      (peer.childOwner !== undefined ||
        peer.ordinaryOwner !== owner ||
        peer.contextId === start.contextId))
  )
    return null;
  if (ws.status === 'idle') return childPending(ws, start);
  const child = ws.tabs.find((t) => t.id === start.contextId);
  const source = ws.turns.find((t) => t.id === start.sourceTurnId);
  const row = ws.turns.find((t) => t.id === peer?.admittedId);
  if (
    !peer ||
    !row ||
    row.contextId !== peer.contextId ||
    !ordinaryRow(row) ||
    ws.cleared.has(row.id) ||
    !ws.tabs.some((t) => t.id === peer.contextId && !t.forkSession) ||
    (row.status === 'streaming') !== (ws.status === 'working') ||
    start.intent !== 'first' ||
    start.expectedLatestTurnId !== null ||
    !child?.forkSession ||
    !source?.contextId ||
    !validExampleTurn(source) ||
    ws.cleared.has(source.id) ||
    !ws.tabs.some((t) => t.id === source.contextId && !t.forkSession) ||
    child.workspaceId !== source.workspaceId ||
    child.initialSessionId !== source.sessionId ||
    child.initialHarness !== source.harness ||
    child.initialModel !== source.model ||
    ws.turns.some(
      (t) =>
        t.contextId === child.id ||
        (t.contextId === row.contextId && t.idx > row.idx) ||
        (t.status === 'streaming' && t.id !== row.id),
    )
  )
    return null;
  return child;
}

export function claimedFirstInput(
  ws: StreamWorkspace,
  start: ChildStart,
  winner: ChatContextRecord | null,
  prompt: string,
  peer: FirstPeer | undefined,
  owner: string,
): ForkInput | null {
  if (
    !winner ||
    !isDeepStrictEqual(winner, pendingFirst(ws, start, peer, owner))
  )
    return null;
  if (ws.status === 'idle') return firstChildInput(ws, start, winner, prompt);
  return {
    prompt,
    recovered: false,
    sessionId: winner.initialSessionId,
    harness: winner.initialHarness ?? null,
    model: winner.initialModel ?? null,
    forkSession: true,
  };
}

// An inherited row without a predecessor can only cross ordinary work.
// The writer verifies the exact claim before inserting and pins every later
// snapshot. During crash recovery the native ledger additionally matches the
// reserved first owner and the retained child digest before granting access.
export function firstOverlap(
  turns: readonly TurnRecord[],
  tabs: readonly ChatContextRecord[],
  cleared: ReadonlyMap<string, number>,
  row: TurnRecord,
  active: ReadonlySet<string>,
  owner: string | undefined,
  recovering: boolean,
) {
  // On restart only the native ledger retains the pre-crash owner. This
  // read permits reconciliation, never a grant without that ledger.
  if (
    !recovering &&
    (!owner ||
      (row.contextId !== null && row.contextId !== owner) ||
      (row.sessionId !== null && row.sessionId !== ordinaryChildMarker(owner)))
  )
    return false;
  const source = turns.find(validExampleTurn);
  if (
    !source?.contextId ||
    source.idx >= row.idx ||
    cleared.has(source.id) ||
    !tabs.some((t) => t.id === source.contextId && !t.forkSession) ||
    cleared.has(row.id) ||
    !isChildTurn(row) ||
    (row.contextId === null &&
      row.sessionId === null &&
      (row.status !== 'interrupted' || row.events.length !== 1))
  )
    return false;
  const overlaps = turns.filter(
    (t) =>
      (t.idx < row.idx && t.status === 'streaming') ||
      (t.idx > row.idx && row.status === 'streaming'),
  );
  return (
    overlaps.length > 0 &&
    overlaps.every(ordinaryRow) &&
    active.size <= 1 &&
    !turns.some(
      (t) =>
        t.idx < row.idx &&
        ((row.contextId !== null && t.contextId === row.contextId) ||
          (row.sessionId !== null && t.sessionId === row.sessionId)),
    )
  );
}
