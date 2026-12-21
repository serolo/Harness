import type { ChatHistory, StreamArg, StreamChunk } from '@shared/ipc';
import type { OrdinaryChatTransport } from './ordinaryChatResume';
import { getRendererTransport } from './transport';

export type ChildIntent = 'first' | 'send' | 'resume';
export type ChildStart = (
  arg: StreamArg<'turn:start'>,
  onChunk: (chunk: StreamChunk<'turn:start'>) => void,
  opts?: { signal?: AbortSignal },
) => Promise<void>;

interface ChildTransport extends OrdinaryChatTransport {
  ordinaryChildOrdinaryOnlyFor?(
    history: ChatHistory,
    contextId: string,
    intent: ChildIntent,
  ): boolean;
  ordinaryChildFirstWithEstablishedFor?(
    history: ChatHistory,
    contextId: string,
    intent: ChildIntent,
  ): boolean;
  ordinaryChildFirstWithFirstFor?(
    history: ChatHistory,
    contextId: string,
    intent: ChildIntent,
  ): boolean;
  ordinaryChildFirstWithFirstAndEstablishedFor?(
    history: ChatHistory,
    contextId: string,
    intent: ChildIntent,
  ): boolean;
  ordinaryChildPairedFor?(
    history: ChatHistory,
    contextId: string,
    intent: ChildIntent,
  ): boolean;
  ordinaryChildFor?(
    history: ChatHistory,
    contextId: string,
    intent: ChildIntent,
  ): ChildStart | undefined;
}

// An unmarked first grant remains exclusive, even when a different
// context has an ordinary or established-child grant on the same read.
export function ordinaryChildOrdinaryOnlyFor(
  history: ChatHistory,
  contextId: string,
  intent: ChildIntent,
): boolean {
  const transport: ChildTransport = getRendererTransport();
  return (
    intent === 'first' &&
    !!transport.disposableWorkspaceReview &&
    !transport.disposableFixtureChat &&
    transport.ordinaryChildOrdinaryOnlyFor?.(history, contextId, intent) ===
      true
  );
}

// This first action retains its wider permission only for this exact read.
export function ordinaryChildFirstWithEstablishedFor(
  history: ChatHistory,
  contextId: string,
  intent: ChildIntent,
): boolean {
  const transport: ChildTransport = getRendererTransport();
  return (
    intent === 'first' &&
    !!transport.disposableWorkspaceReview &&
    !transport.disposableFixtureChat &&
    transport.ordinaryChildFirstWithEstablishedFor?.(
      history,
      contextId,
      intent,
    ) === true
  );
}

// Neither a legacy grant nor a projected pending tab qualifies a sibling.
export function ordinaryChildFirstWithFirstFor(
  history: ChatHistory,
  contextId: string,
  intent: ChildIntent,
): boolean {
  const transport: ChildTransport = getRendererTransport();
  return (
    intent === 'first' &&
    !!transport.disposableWorkspaceReview &&
    !transport.disposableFixtureChat &&
    transport.ordinaryChildFirstWithFirstFor?.(history, contextId, intent) ===
      true
  );
}

export function ordinaryChildFirstWithFirstAndEstablishedFor(
  history: ChatHistory,
  contextId: string,
  intent: ChildIntent,
): boolean {
  const transport: ChildTransport = getRendererTransport();
  return (
    intent === 'first' &&
    !!transport.disposableWorkspaceReview &&
    !transport.disposableFixtureChat &&
    transport.ordinaryChildFirstWithFirstAndEstablishedFor?.(
      history,
      contextId,
      intent,
    ) === true
  );
}

// Only an established child can be marked as generally paired.
export function ordinaryChildPairedFor(
  history: ChatHistory,
  contextId: string,
  intent: ChildIntent,
): boolean {
  const transport: ChildTransport = getRendererTransport();
  return (
    intent !== 'first' &&
    !!transport.disposableWorkspaceReview &&
    !transport.disposableFixtureChat &&
    transport.ordinaryChildPairedFor?.(history, contextId, intent) === true
  );
}

// Only the transport sees the native token. No fixture or generic fallback.
export function ordinaryChildFor(
  history: ChatHistory,
  contextId: string,
  intent: ChildIntent,
): ChildStart | undefined {
  const transport: ChildTransport = getRendererTransport();
  if (transport.disposableWorkspaceReview && !transport.disposableFixtureChat)
    return transport.ordinaryChildFor?.(history, contextId, intent);
  return undefined;
}
