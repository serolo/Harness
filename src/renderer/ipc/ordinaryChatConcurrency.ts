import type { ChatHistory } from '@shared/ipc';
import type { ChildStart } from './ordinaryChatForkExecution';
import type { OrdinaryChatTransport } from './ordinaryChatResume';
import type { OrdinaryTabEdit } from './ordinaryChatTabs';
import { getRendererTransport } from './transport';

interface ConcurrentTransport extends OrdinaryChatTransport {
  ordinaryScopeChanged?(history: ChatHistory, previous: ChatHistory): boolean;
  ordinarySendFor?(
    history: ChatHistory,
    contextId: string,
  ): ChildStart | undefined;
  ordinaryCloseFor?(
    history: ChatHistory,
    previous: ChatHistory,
    contextId: string,
    turnId: string,
  ): OrdinaryTabEdit | undefined;
}

function concurrentTransport() {
  const transport: ConcurrentTransport = getRendererTransport();
  return transport.disposableWorkspaceReview && !transport.disposableFixtureChat
    ? transport
    : undefined;
}

// Bind actions to the exact native read. Public null sessions alone cannot
// distinguish ordinary conversations from executed child conversations.
export function ordinarySendFor(history: ChatHistory, contextId: string) {
  return concurrentTransport()?.ordinarySendFor?.(history, contextId);
}

export function scopedOrdinarySends() {
  return !!concurrentTransport()?.ordinarySendFor;
}

// Confirmation must detect feed retirement even while a live sibling
// suppresses the edit callback used for this check on idle reads.
export function ordinaryScopeChanged(
  history: ChatHistory,
  previous: ChatHistory,
) {
  return (
    concurrentTransport()?.ordinaryScopeChanged?.(history, previous) === true
  );
}

export function ordinaryCloseFor(
  history: ChatHistory,
  previous: ChatHistory,
  contextId: string,
  turnId: string,
) {
  return concurrentTransport()?.ordinaryCloseFor?.(
    history,
    previous,
    contextId,
    turnId,
  );
}
