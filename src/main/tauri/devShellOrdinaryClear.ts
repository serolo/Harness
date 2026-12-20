// The ordinary owner validates the retained ledger before any projection.
// Clearing never changes the order or the capacity of that ledger.
import type { ChatOperation } from './devShellChatEditPolicy';
import type { StreamWorkspace } from './devShellChatStreamStore';
import { visibleOrdinaryTurns } from './devShellOrdinaryTabs';

export function unrevertedTurns(ws: StreamWorkspace) {
  const { cleared } = ws;
  if (!cleared) throw new Error('Missing ordinary history state.');
  return ws.turns.filter((turn) => !cleared.has(turn.id));
}

export function ordinaryHistory(ws: StreamWorkspace) {
  const current = unrevertedTurns(ws);
  return {
    turns: visibleOrdinaryTurns(current, ws.tabs),
    // Only the private broker needs to know if a workspace clear is
    // possible when all visible tabs are empty. Never expose orphan IDs.
    ...(current.some((turn) => turn.contextId === null)
      ? { ordinaryDetached: true as const }
      : {}),
  };
}

export function ordinaryClearTargets(
  ws: StreamWorkspace,
  operation: ChatOperation,
): string[] | null {
  // A stream owns the entire workspace read, even on an inactive sibling.
  if (
    (operation.kind !== 'context' && operation.kind !== 'workspace') ||
    operation.workspaceId !== 'dev-workspace' ||
    ws.status !== 'idle' ||
    !ws.cleared ||
    !ws.tabs.length ||
    (operation.kind === 'context' &&
      !ws.tabs.some((tab) => tab.id === operation.contextId)) ||
    ws.turns.some((turn) => turn.status === 'streaming')
  )
    return null;
  const ids = unrevertedTurns(ws)
    .filter(
      (turn) =>
        operation.kind === 'workspace' ||
        turn.contextId === operation.contextId,
    )
    .map((turn) => turn.id);
  return ids.length ? ids : null;
}
