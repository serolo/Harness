// First Sends may share the example, never a seed. A broker read captures
// each eligible preimage while it is still pending. A later read can observe
// a spent peer, but cannot add a sibling to its original read.
import { isDeepStrictEqual } from 'node:util';
import type { ChatContextRecord, TurnRecord } from '@shared/models';
import type { StreamWorkspace } from './devShellChatStreamStore';
import { ordinarySlot } from './devShellOrdinaryConcurrency';
import { validExampleTurn } from './devShellOrdinaryFork';
import {
  type ChildStart,
  childPending,
  firstChildInput,
  isChildTurn,
  ordinaryChildMarker,
  spentChild,
  validChildHistory,
} from './devShellOrdinaryForkExecution';
import type {
  ChildAdmission,
  ForkPeer,
} from './devShellOrdinaryForkFirstEstablished';
import { childLineage } from './devShellOrdinaryMixed';

export interface FirstRead {
  source: TurnRecord;
  pending: readonly ChatContextRecord[];
  established: boolean;
  revision: number;
}

export interface FirstOwner extends ForkPeer {
  firstRead?: FirstRead;
  firstTitle?: string;
}

// These references belong to committed snapshots. Each transaction validates
// and swaps a new snapshot, including the one that consumes the seed.
export function pinFirstRead(
  ws: StreamWorkspace,
  sendable: ReadonlySet<string>,
  owners: readonly FirstOwner[],
  revision: number,
): FirstRead | undefined {
  const source = ws.turns.find(validExampleTurn);
  if (!source?.contextId || !ws.cleared || ws.cleared.has(source.id)) return;
  const pending = ws.tabs.filter(
    (tab) =>
      tab.forkSession &&
      sendable.has(tab.id) &&
      !ws.turns.some((t) => t.sessionId === ordinaryChildMarker(tab.id)),
  );
  if (!pending.length) return;
  const [peer] = owners;
  if (peer?.firstRead) {
    const original = peer.firstRead.pending.find(
      (t) => t.id === peer.contextId,
    );
    if (!original || !isDeepStrictEqual(peer.firstRead.source, source)) return;
    pending.push(original);
  }
  return {
    source,
    revision,
    pending,
    established:
      !!peer?.establishedFrom ||
      ws.tabs.some(
        (tab) =>
          sendable.has(tab.id) && childLineage(ws, tab.id) === 'established',
      ),
  };
}

function reciprocal(
  read: FirstRead,
  start: ChildStart,
  peer: FirstOwner,
  owner: string,
) {
  const original = peer.firstRead;
  return (
    !!original &&
    start.intent === 'first' &&
    start.revision === read.revision &&
    start.sourceTurnId === read.source.id &&
    peer.firstSource === read.source.id &&
    !peer.establishedFrom &&
    peer.childOwner === owner &&
    peer.ordinaryOwner === owner &&
    peer.contextId !== start.contextId &&
    ordinaryChildMarker(peer.contextId) !==
      ordinaryChildMarker(start.contextId) &&
    isDeepStrictEqual(original.source, read.source) &&
    [start.contextId, peer.contextId].every((id) => {
      const seed = read.pending.find((tab) => tab.id === id);
      return (
        !!seed?.forkSession &&
        isDeepStrictEqual(
          seed,
          original.pending.find((tab) => tab.id === id),
        )
      );
    })
  );
}

export function firstPairSlot(
  owners: readonly FirstOwner[],
  start: ChildStart,
  read: FirstRead | undefined,
  owner: string,
) {
  return (
    !!read &&
    owners.length === 1 &&
    ordinarySlot(owners, start.contextId, owner) &&
    reciprocal(read, start, owners[0], owner)
  );
}

// Only remove the exact peer row when applying the idle selector. This view
// is never used for quota, storage or public projection.
function firstPairBase(
  ws: StreamWorkspace,
  start: ChildStart,
  peer: FirstOwner,
  read: FirstRead,
  owner: string,
) {
  if (
    !reciprocal(read, start, peer, owner) ||
    !validChildHistory(ws) ||
    !ws.cleared ||
    ws.cleared.has(read.source.id) ||
    !isDeepStrictEqual(read.source, ws.turns[read.source.idx]) ||
    ws.turns.some(
      (t) =>
        (t.status === 'streaming' && t.id !== peer.admittedId) ||
        (t.contextId === peer.contextId && t.id !== peer.admittedId) ||
        (t.sessionId === ordinaryChildMarker(peer.contextId) &&
          t.id !== peer.admittedId) ||
        t.sessionId === ordinaryChildMarker(start.contextId),
    )
  )
    return null;
  const row = ws.turns.find((t) => t.id === peer.admittedId);
  const seed = read.pending.find((t) => t.id === peer.contextId);
  const tab = ws.tabs.find((t) => t.id === peer.contextId);
  if (
    !seed ||
    !tab ||
    !!peer.admittedId !== !!row ||
    (row &&
      (!peer.claimed ||
        row.contextId !== peer.contextId ||
        row.idx <= read.source.idx ||
        !isChildTurn(row) ||
        ws.cleared.has(row.id))) ||
    (ws.status === 'working') !== (row?.status === 'streaming')
  )
    return null;
  const expected = peer.claimed ? spentChild(seed) : seed;
  // A claim alone cannot change the title. Check the original prompt's
  // expected title only after the exact row is durable.
  if (
    !isDeepStrictEqual(
      tab,
      row ? { ...expected, label: peer.firstTitle } : expected,
    )
  )
    return null;
  return {
    ...ws,
    status: 'idle' as const,
    turns: row ? ws.turns.filter((t) => t !== row) : ws.turns,
  };
}

export function pendingBesideFirst(
  ws: StreamWorkspace,
  start: ChildStart,
  peer: FirstOwner,
  read: FirstRead,
  owner: string,
) {
  const base = firstPairBase(ws, start, peer, read, owner);
  const pending = base && childPending(base, start);
  return pending &&
    isDeepStrictEqual(
      pending,
      read.pending.find((t) => t.id === start.contextId),
    )
    ? pending
    : null;
}

export function claimedBesideFirst(
  ws: StreamWorkspace,
  start: ChildStart,
  winner: ChatContextRecord | null,
  prompt: string,
  peer: FirstOwner,
  read: FirstRead,
  owner: string,
) {
  const base = firstPairBase(ws, start, peer, read, owner);
  return base &&
    isDeepStrictEqual(
      winner,
      read.pending.find((t) => t.id === start.contextId),
    )
    ? firstChildInput(base, start, winner, prompt)
    : null;
}

export function firstPeerValid(
  ws: StreamWorkspace,
  start: ChildStart,
  peer: FirstOwner,
  read: FirstRead,
  owner: string,
) {
  return !!firstPairBase(ws, start, peer, read, owner);
}

export interface FirstAdmission extends ChildAdmission {
  firstRead?: FirstRead;
}

// Verify first rows independently, including earlier siblings that have
// already settled or detached. Established continuations must pass their
// predecessor check in their own iteration. At boot there are no grants,
// only a candidate for reconciliation against Rust's retained witnesses.
export function retainedFirstPair(
  turns: readonly TurnRecord[],
  tabs: readonly ChatContextRecord[],
  cleared: ReadonlyMap<string, number>,
  row: TurnRecord,
  admission: ((id: string) => FirstAdmission | undefined) | undefined,
  recovering: boolean,
) {
  const source = turns.find(validExampleTurn);
  if (
    !source?.contextId ||
    source.idx >= row.idx ||
    cleared.has(source.id) ||
    cleared.has(row.id) ||
    !tabs.some((tab) => tab.id === source.contextId && !tab.forkSession)
  )
    return false;
  const proof = admission?.(row.id);
  if (
    !recovering &&
    (!proof?.firstRead ||
      proof.firstSource !== source.id ||
      proof.establishedFrom ||
      !isDeepStrictEqual(proof.firstRead.source, source) ||
      !proof.firstRead.pending.some((t) => t.id === proof.contextId) ||
      (row.contextId !== null && row.contextId !== proof.contextId) ||
      (row.sessionId !== null &&
        row.sessionId !== ordinaryChildMarker(proof.contextId)))
  )
    return false;
  if (
    row.contextId === null &&
    row.sessionId === null &&
    (row.status !== 'interrupted' || row.events.length !== 1)
  )
    return false;
  const context = row.contextId ?? proof?.contextId;
  if (
    turns
      .slice(0, row.idx)
      .some(
        (t) =>
          (context &&
            (t.contextId === context ||
              admission?.(t.id)?.contextId === context)) ||
          (row.sessionId !== null && t.sessionId === row.sessionId),
      )
  )
    return false;
  return turns.every((other) => {
    if (
      !isChildTurn(other) ||
      !(
        (other.idx < row.idx && other.status === 'streaming') ||
        (other.idx > row.idx && row.status === 'streaming')
      )
    )
      return true;
    if (
      (context && other.contextId === context) ||
      (row.sessionId !== null && row.sessionId === other.sessionId)
    )
      return false;
    if (recovering) return true;
    const peer = admission?.(other.id);
    return (
      !!peer &&
      peer.contextId !== context &&
      !!proof?.firstRead &&
      (peer.establishedFrom
        ? proof.firstRead.established
        : peer.firstSource === source.id &&
          proof.firstRead.pending.some((t) => t.id === peer.contextId))
    );
  });
}
