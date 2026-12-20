// The existing mixed policy remains the default. The additional combination
// requires an independently proved continuation on both sides of the pair.
import type { TurnRecord } from '@shared/models';
import { RESUME_PROMPT } from '../../shared/sessionRecovery';
import type { ForkInput } from './devShellChatForkStream';
import type { StreamWorkspace } from './devShellChatStreamStore';
import { unrevertedTurns } from './devShellOrdinaryClear';
import { ordinarySlot } from './devShellOrdinaryConcurrency';
import {
  type ChildStart,
  isChildTurn,
  ordinaryChildMarker,
} from './devShellOrdinaryForkExecution';
import {
  childLineage,
  mixedChildInput,
  mixedSlot,
} from './devShellOrdinaryMixed';
import { ordinaryTabTurns } from './devShellOrdinaryTabs';

interface Owner {
  contextId: string;
  ordinaryOwner?: string;
  childOwner?: string;
  establishedFrom?: string;
  admittedId?: string;
  settling?: boolean;
}

function pairedOwner(peer: Owner, owner: string | undefined) {
  return (
    !!owner &&
    peer.ordinaryOwner === owner &&
    peer.childOwner === owner &&
    !!peer.establishedFrom
  );
}

export function forkPairSlot(
  owners: readonly Owner[],
  target: string,
  owner: string | undefined,
  established: boolean,
) {
  return (
    mixedSlot(owners, target, owner, established) ||
    (established &&
      owners.length === 1 &&
      ordinarySlot(owners, target, owner) &&
      pairedOwner(owners[0], owner))
  );
}

// A valid active child can be observed between insertion and capture. Even
// then its immediately preceding terminal must prove its own distinct session.
export function establishedPredecessor(
  turn: TurnRecord,
  prior: TurnRecord | undefined,
) {
  return (
    !!turn.contextId &&
    isChildTurn(turn) &&
    !!prior &&
    prior.contextId === turn.contextId &&
    prior.idx < turn.idx &&
    prior.status !== 'streaming' &&
    isChildTurn(prior) &&
    prior.sessionId === ordinaryChildMarker(turn.contextId)
  );
}

export function forkPairInput(
  ws: StreamWorkspace,
  start: ChildStart,
  prompt: string,
  peer: Owner | undefined,
  owner: string,
): ForkInput | null {
  const active = ws.turns.filter((t) => t.status === 'streaming');
  if (!active.some(isChildTurn)) return mixedChildInput(ws, start, prompt);

  const [row] = active;
  if (
    active.length !== 1 ||
    ws.status !== 'working' ||
    !peer ||
    !pairedOwner(peer, owner) ||
    row.contextId !== peer.contextId ||
    row.id !== peer.admittedId ||
    start.contextId === peer.contextId ||
    !ws.tabs.some((t) => t.id === peer.contextId && !t.forkSession) ||
    childLineage(ws, start.contextId) !== 'established'
  )
    return null;

  const visible = unrevertedTurns(ws);
  const sibling = ordinaryTabTurns(visible, peer.contextId);
  const prior = sibling.at(-2);
  const latest = ordinaryTabTurns(visible, start.contextId).at(-1);
  if (
    !prior ||
    prior.id !== peer.establishedFrom ||
    sibling.at(-1)?.id !== row.id ||
    !establishedPredecessor(row, prior) ||
    ws.turns.some(
      (t) => t.contextId !== peer.contextId && t.sessionId === prior.sessionId,
    ) ||
    !latest ||
    latest.id !== start.expectedLatestTurnId ||
    latest.sessionId === prior.sessionId ||
    start.sourceTurnId !== null ||
    (start.intent !== 'send' && start.intent !== 'resume') ||
    (start.intent === 'resume' &&
      (prompt !== RESUME_PROMPT ||
        latest.status !== 'interrupted' ||
        !latest.events.some(
          ({ event }) => event.kind === 'user_message' && event.text.trim(),
        )))
  )
    return null;

  return {
    prompt,
    recovered: false,
    sessionId: latest.sessionId,
    harness: latest.harness ?? null,
    model: latest.model ?? null,
    forkSession: false,
  };
}
