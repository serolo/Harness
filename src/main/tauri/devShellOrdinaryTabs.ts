// Decisions operate on validated committed rows. The retained ledger includes
// detached turns. Keep its original workspace indices for every projection.
import type { ChatContextRecord, TurnRecord } from '@shared/models';
import {
  MAX_CONTEXTS,
  validLabel,
  type ChatOperation,
} from './devShellChatEditPolicy';

export function visibleOrdinaryTurns(
  turns: readonly TurnRecord[],
  tabs: readonly ChatContextRecord[],
) {
  return turns.filter((turn) => tabs.some((tab) => tab.id === turn.contextId));
}

export function ordinaryTabTurns(
  turns: readonly TurnRecord[],
  contextId: string,
) {
  return turns.filter((turn) => turn.contextId === contextId);
}

export function ordinaryTitleEligible(
  tab: ChatContextRecord,
  turns: readonly TurnRecord[],
) {
  return (
    tab.label === 'Untitled' && !turns.some((turn) => turn.contextId === tab.id)
  );
}

export function validOrdinaryTab(
  tab: ChatContextRecord,
  previousPosition: number,
) {
  return (
    tab.workspaceId === 'dev-workspace' &&
    Number.isSafeInteger(tab.position) &&
    tab.position > previousPosition &&
    validLabel(tab.label) &&
    !!tab.label &&
    tab.label === tab.label.trim() &&
    !tab.forkSession &&
    tab.initialSessionId === null &&
    tab.initialHarness === null &&
    tab.initialModel === null
  );
}

export function ordinaryEditAllowed(
  operation: ChatOperation,
  tabs: readonly ChatContextRecord[],
): operation is Extract<
  ChatOperation,
  { kind: 'create' | 'rename' | 'close' }
> {
  if (!tabs.length) return false;
  switch (operation.kind) {
    case 'create':
      return (
        operation.workspaceId === 'dev-workspace' &&
        tabs.length < MAX_CONTEXTS &&
        Number.isSafeInteger(tabs[tabs.length - 1].position + 1)
      );
    case 'rename':
    case 'close':
      return tabs.some((tab) => tab.id === operation.contextId);
    default:
      return false;
  }
}
