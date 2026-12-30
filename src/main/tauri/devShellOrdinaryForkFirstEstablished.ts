// These decisions run over the unmasked, transaction-checked snapshot.
// A first job has a source, an established one has a predecessor. Neither
// changes role when its provisional row acquires a session.
import { isDeepStrictEqual } from 'node:util';
import type { ChatContextRecord, TurnRecord } from '@shared/models';
import type { ForkInput } from './devShellChatForkStream';
import type { StreamWorkspace } from './devShellChatStreamStore';
import { ordinarySlot } from './devShellOrdinaryConcurrency';
import { validExampleTurn } from './devShellOrdinaryFork';
import {
  type ChildStart,
  childPending,
  continuedChildInput,
  firstChildInput,
  isChildTurn,
  ordinaryChildMarker,
  validChildHistory,
} from './devShellOrdinaryForkExecution';
import { type FirstPeer } from './devShellOrdinaryForkFirst';
import { establishedPredecessor } from './devShellOrdinaryForkPair';
import { childLineage } from './devShellOrdinaryMixed';

export interface ForkPeer extends FirstPeer {
  firstSource?: string;
  establishedFrom?: string;
  settling?: boolean;
  claimed?: boolean;
}

function distinctPeer(peer: ForkPeer, target: string, owner: string) {
  return (
    peer.contextId !== target &&
    peer.ordinaryOwner === owner &&
    peer.childOwner === owner &&
    ordinaryChildMarker(peer.contextId) !== ordinaryChildMarker(target)
  );
}

export function firstEstablishedSlot(
  owners: readonly ForkPeer[],
  target: string,
  owner: string | undefined,
  first: boolean,
  established: boolean,
) {
  const [peer] = owners;
  return (
    !!owner &&
    first !== established &&
    owners.length === 1 &&
    ordinarySlot(owners, target, owner) &&
    distinctPeer(peer, target, owner) &&
    (first
      ? !!peer.establishedFrom && !peer.firstSource
      : !!peer.firstSource && !peer.establishedFrom)
  );
}

// A reserved peer can have no insertion yet, a live provisional/captured
// row, or an exact terminal that won the queue race. Never ignore an
// unrelated active row or let the peer's state stand in for the target.
function verifiedPeer(
  ws: StreamWorkspace,
  peer: ForkPeer,
  target: string,
  owner: string,
) {
  if (
    !distinctPeer(peer, target, owner) ||
    !validChildHistory(ws) ||
    !ws.cleared ||
    ws.turns.some(
      (turn) => turn.status === 'streaming' && turn.id !== peer.admittedId,
    )
  )
    return null;
  const tab = ws.tabs.find((t) => t.id === peer.contextId);
  const history = ws.turns.filter((t) => t.contextId === peer.contextId);
  const row = peer.admittedId ? history.at(-1) : undefined;
  if (
    !tab ||
    (peer.admittedId &&
      (!row ||
        row.id !== peer.admittedId ||
        !isChildTurn(row) ||
        ws.cleared.has(row.id))) ||
    (ws.status === 'working') !== (row?.status === 'streaming') ||
    (!row && ws.status !== 'idle')
  )
    return null;
  // Only the proven peer may be excluded from the idle T49 selectors.
  // Capacity and commit checks always use the complete retained ledger.
  const base: StreamWorkspace = {
    ...ws,
    status: 'idle',
    turns: row ? ws.turns.filter((t) => t !== row) : ws.turns,
  };
  if (peer.establishedFrom && !peer.firstSource) {
    const prior = history.at(row ? -2 : -1);
    if (
      !prior ||
      prior.id !== peer.establishedFrom ||
      ws.cleared.has(prior.id) ||
      childLineage(base, peer.contextId) !== 'established' ||
      (row && !establishedPredecessor(row, prior))
    )
      return null;
  } else if (peer.firstSource && !peer.establishedFrom) {
    const source = ws.turns.find((t) => t.id === peer.firstSource);
    if (
      !source?.contextId ||
      !validExampleTurn(source) ||
      ws.cleared.has(source.id) ||
      !ws.tabs.some((t) => t.id === source.contextId && !t.forkSession) ||
      tab.forkSession !== !peer.claimed ||
      (row && (!peer.claimed || source.idx >= row.idx)) ||
      base.turns.some(
        (t) =>
          t.contextId === peer.contextId ||
          t.sessionId === ordinaryChildMarker(peer.contextId),
      )
    )
      return null;
  } else return null;
  return base;
}

export function pendingBesideEstablished(
  ws: StreamWorkspace,
  start: ChildStart,
  peer: ForkPeer,
  owner: string,
) {
  const base =
    peer.establishedFrom && verifiedPeer(ws, peer, start.contextId, owner);
  return base &&
    !ws.turns.some((t) => t.sessionId === ordinaryChildMarker(start.contextId))
    ? childPending(base, start)
    : null;
}

export function claimedBesideEstablished(
  ws: StreamWorkspace,
  start: ChildStart,
  winner: ChatContextRecord | null,
  prompt: string,
  peer: ForkPeer,
  owner: string,
): ForkInput | null {
  if (
    !winner ||
    !isDeepStrictEqual(winner, pendingBesideEstablished(ws, start, peer, owner))
  )
    return null;
  return firstChildInput(
    {
      ...ws,
      status: 'idle',
      turns: ws.turns.filter((t) => t.id !== peer.admittedId),
    },
    start,
    winner,
    prompt,
  );
}

export function establishedBesideFirst(
  ws: StreamWorkspace,
  start: ChildStart,
  prompt: string,
  peer: ForkPeer,
  owner: string,
) {
  const base =
    peer.firstSource && verifiedPeer(ws, peer, start.contextId, owner);
  return base && childLineage(ws, start.contextId) === 'established'
    ? continuedChildInput(base, start, prompt)
    : null;
}

export function establishedPeerValid(
  ws: StreamWorkspace,
  peer: ForkPeer,
  target: string,
  owner: string,
) {
  return !!peer.establishedFrom && !!verifiedPeer(ws, peer, target, owner);
}

// The writer keeps the exact admission until shutdown, including after
// closure erased the foreign keys. A provisional admission only exists in
// the inserting transaction. Recovery can inspect a candidate snapshot, but
// cannot grant access until Rust verifies every retained owner and digest.
export interface ChildAdmission {
  contextId: string;
  firstSource?: string;
  establishedFrom?: string;
}

export function retainedChildOverlap(
  turns: readonly TurnRecord[],
  tabs: readonly ChatContextRecord[],
  cleared: ReadonlyMap<string, number>,
  row: TurnRecord,
  admission: ((id: string) => ChildAdmission | undefined) | undefined,
  recovering: boolean,
) {
  const proof = admission?.(row.id);
  if (
    cleared.has(row.id) ||
    (!recovering &&
      (!proof ||
        (row.contextId !== null && row.contextId !== proof.contextId) ||
        (row.sessionId !== null &&
          row.sessionId !== ordinaryChildMarker(proof.contextId))))
  )
    return false;

  // An established continuation must match its immediate predecessor.
  // After close both are detached. Even an uncaptured continuation must
  // retain a specific predecessor, never just any earlier child handle.
  const prior = turns
    .slice(0, row.idx)
    .reverse()
    .find((t) =>
      row.contextId !== null
        ? t.contextId === row.contextId
        : proof
          ? t.id === proof.establishedFrom
          : t.contextId === null &&
            row.sessionId !== null &&
            t.sessionId === row.sessionId,
    );
  if (prior || proof?.establishedFrom) {
    if (
      !prior ||
      cleared.has(prior.id) ||
      (!recovering &&
        (proof?.establishedFrom !== prior.id || !!proof?.firstSource))
    )
      return false;
    if (row.contextId !== null) return establishedPredecessor(row, prior);
    return (
      prior.contextId === null &&
      isChildTurn(prior) &&
      prior.status !== 'streaming' &&
      prior.sessionId !== null &&
      (proof
        ? prior.sessionId === ordinaryChildMarker(proof.contextId)
        : prior.sessionId === row.sessionId)
    );
  }

  // A detached, pre-capture interruption has no durable owner column.
  // Do not guess which predecessor it had during startup reconciliation.
  if (row.contextId === null && row.sessionId === null) {
    if (row.status !== 'interrupted' || row.events.length !== 1) return false;
    if (recovering) return true;
  }

  const source = turns.find(validExampleTurn);
  if (
    !source?.contextId ||
    (!recovering && proof?.firstSource !== source.id) ||
    source.idx >= row.idx ||
    cleared.has(source.id) ||
    !tabs.some((tab) => tab.id === source.contextId && !tab.forkSession)
  )
    return false;
  // All rows appended while this first turn is still live, and any earlier
  // live row, must be ordinary or established. Their own iteration verifies
  // the committed predecessor, even when several peers reused a single slot.
  return turns.every((other) => {
    if (
      !isChildTurn(other) ||
      (!(other.idx < row.idx && other.status === 'streaming') &&
        !(other.idx > row.idx && row.status === 'streaming'))
    )
      return true;
    if (!recovering) return !!admission?.(other.id)?.establishedFrom;
    if (other.contextId === null) return true;
    return turns
      .slice(0, other.idx)
      .some((t) => t.contextId === other.contextId);
  });
}
