import type { ChatHistory, CommandReq, CommandRes } from '@shared/ipc';
import { getRendererTransport } from './transport';
import type { OrdinaryChatTransport } from './ordinaryChatResume';

type TabCommand =
  'chat:contexts:create' | 'chat:contexts:rename' | 'chat:contexts:close';

export type OrdinaryTabEdit = <C extends TabCommand>(
  channel: C,
  payload: CommandReq<C>,
) => Promise<CommandRes<C>>;

interface TabTransport extends OrdinaryChatTransport {
  ordinaryEditFor?(
    history: ChatHistory,
    previous?: ChatHistory,
  ): OrdinaryTabEdit | undefined;
}

// Expose the action bound to this snapshot, never a generic write fallback.
export function ordinaryEditFor(
  history: ChatHistory,
  previous?: ChatHistory,
): OrdinaryTabEdit | undefined {
  const transport: TabTransport = getRendererTransport();
  if (transport.disposableWorkspaceReview && !transport.disposableFixtureChat)
    return transport.ordinaryEditFor?.(history, previous);
  return undefined;
}
