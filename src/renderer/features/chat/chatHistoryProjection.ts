import type { AgentEvent } from '@shared/harness';
import type { ChatHistory } from '@shared/ipc';
import type { RenderedTurn } from '@renderer/stores/chat';

/** Map a persisted `ChatHistory` into the store's `RenderedTurn[]`. */
export function historyToTurns(history: ChatHistory): RenderedTurn[] {
  return history.turns.map((t) => ({
    turnId: t.id,
    status: t.status,
    mode: t.mode ?? undefined,
    sessionId: t.sessionId ?? undefined,
    events: t.events
      .map((e) => e.event)
      .reduce<AgentEvent[]>((events, event) => {
        const previous = events.at(-1);
        if (previous?.kind === 'text' && event.kind === 'text') {
          previous.delta += event.delta;
        } else {
          events.push(structuredClone(event));
        }
        return events;
      }, []),
    startedAt: t.startedAt,
    endedAt: t.endedAt ?? undefined,
    harness: t.harness ?? undefined,
    model: t.model ?? undefined,
    costMicros: t.costMicros ?? undefined,
    pricingKey: t.pricingKey ?? undefined,
    contextId: t.contextId ?? undefined,
    usage:
      t.inputTokens != null || t.outputTokens != null
        ? {
            inputTokens: t.inputTokens ?? undefined,
            outputTokens: t.outputTokens ?? undefined,
            cachedInputTokens: t.cachedInputTokens ?? undefined,
          }
        : undefined,
  }));
}

// Manual contexts never inherit unowned or scheduled turns.
export function manualContextTurns(
  turns: readonly RenderedTurn[],
  contextId: string,
): RenderedTurn[] {
  return turns.filter((turn) => turn.contextId === contextId);
}
