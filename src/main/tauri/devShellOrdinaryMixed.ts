// Only validated, unmasked snapshots reach these decisions. The native ledger
// independently binds the claim and its retained witnesses across generations.
import type { TurnRecord } from '@shared/models';
import { RESUME_PROMPT } from '../../shared/sessionRecovery';
import type { StreamWorkspace } from './devShellChatStreamStore';
import type { ForkInput } from './devShellChatForkStream';
import { unrevertedTurns } from './devShellOrdinaryClear';
import { ordinarySlot } from './devShellOrdinaryConcurrency';
import {
  type ChildStart,
  continuedChildInput,
  isChildTurn,
  ordinaryChildMarker,
  validChildHistory,
} from './devShellOrdinaryForkExecution';
import { ordinaryTabTurns } from './devShellOrdinaryTabs';

export function childLineage(ws: StreamWorkspace, contextId: string) {
  const tab = ws.tabs.find((t) => t.id === contextId);
  if (!tab || tab.forkSession || !validChildHistory(ws)) return null;
  const turns = ordinaryTabTurns(unrevertedTurns(ws), contextId);
  const latest = turns.at(-1);
  const marker = ordinaryChildMarker(contextId);
  if (
    !latest ||
    turns.some((t) => t.status === 'streaming' || !isChildTurn(t)) ||
    ws.turns.some((t) => t.contextId !== contextId && t.sessionId === marker)
  )
    return null;
  // A missing latest handle never inherits one from an older child turn.
  return latest.sessionId === null ? 'missing' : 'established';
}

export function mixedChildInput(
  ws: StreamWorkspace,
  start: ChildStart,
  prompt: string,
): ForkInput | null {
  if (childLineage(ws, start.contextId) !== 'established') return null;
  const active = ws.turns.filter((t) => t.status === 'streaming');
  if (!active.length) return continuedChildInput(ws, start, prompt);

  // Keep T49's exact target and Resume checks while an ordinary peer is
  // working. A verified handle allows only a literal follow-up here.
  const peer = active[0];
  const latest = ordinaryTabTurns(unrevertedTurns(ws), start.contextId).at(-1);
  if (
    ws.status !== 'working' ||
    active.length !== 1 ||
    !peer.contextId ||
    peer.sessionId !== null ||
    peer.harness !== null ||
    peer.model !== null ||
    !ws.tabs.some((tab) => tab.id === peer.contextId && !tab.forkSession) ||
    !latest ||
    latest.id !== start.expectedLatestTurnId ||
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

interface Owner {
  contextId: string;
  ordinaryOwner?: string;
  childOwner?: string;
  settling?: boolean;
}

// An established operation keeps both its child ownership and a shareable
// ordinary slot. An exclusive child never acquires a slot during capture.
export function mixedSlot(
  owners: readonly Owner[],
  target: string,
  owner: string | undefined,
  established: boolean,
) {
  return (
    (!established || owner !== undefined) &&
    ordinarySlot(owners, target, owner) &&
    owners.every(
      (job) =>
        job.childOwner === undefined ||
        (!established && job.childOwner === owner),
    )
  );
}

// Sizing only. Keep room for the second commit while the provisional
// streaming child row is visible to a sibling's budget check.
export function reserveChildHandles(turns: TurnRecord[]) {
  return turns.map((turn) =>
    turn.status === 'streaming' &&
    turn.contextId &&
    turn.sessionId === null &&
    isChildTurn(turn)
      ? { ...turn, sessionId: ordinaryChildMarker(turn.contextId) }
      : turn,
  );
}
