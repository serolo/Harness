import type { ChatHistory } from '@shared/ipc';
import { getRendererTransport } from './transport';
import type { OrdinaryChatTransport } from './ordinaryChatResume';

export type OrdinaryClearTarget =
  { scope: 'context'; contextId: string } | { scope: 'workspace' };
export type OrdinaryClear = () => Promise<void>;

interface ClearTransport extends OrdinaryChatTransport {
  ordinaryClearFor?(
    history: ChatHistory,
    target: OrdinaryClearTarget,
  ): OrdinaryClear | undefined;
}

// Only this read and explicit scope may authorize the dialog's action.
// A stale selection must never fall back to an unbound workspace command.
export function ordinaryClearFor(
  history: ChatHistory,
  target: OrdinaryClearTarget,
): OrdinaryClear | undefined {
  const transport: ClearTransport = getRendererTransport();
  if (transport.disposableWorkspaceReview && !transport.disposableFixtureChat)
    return transport.ordinaryClearFor?.(history, target);
  return undefined;
}
