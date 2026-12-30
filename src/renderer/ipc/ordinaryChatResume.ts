import type { ChatHistory } from '@shared/ipc';
import { getRendererTransport, type RendererTransport } from './transport';

type Resume = NonNullable<RendererTransport['resumeFixtureChat']>;

/** Private ordinary extension. The callback belongs to exactly one history read. */
export interface OrdinaryChatTransport extends RendererTransport {
  readonly disposableWorkspaceReview?: true;
  ordinaryResumeFor?(
    history: ChatHistory,
    contextId?: string,
  ): Resume | undefined;
}

export function ordinaryResumeFor(
  history: ChatHistory,
  contextId?: string,
): Resume | undefined {
  const transport: OrdinaryChatTransport = getRendererTransport();
  if (transport.disposableWorkspaceReview && !transport.disposableFixtureChat)
    return transport.ordinaryResumeFor?.(history, contextId);
  return undefined;
}
