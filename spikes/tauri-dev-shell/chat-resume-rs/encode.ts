import type { TurnRecord } from '@shared/models';

// Preserve lone surrogates and split deltas. All text and metadata decisions
// happen inside the recorded adapter, never in this encoding step.
export function encodeSample(sample: {
  contextId: string;
  source: string;
  session?: string | null;
  pendingFork: boolean;
  turns: TurnRecord[];
}): string {
  return JSON.stringify({
    ...sample,
    turns: sample.turns.map(
      ({ id, contextId, status, sessionId, mode, harness, model, events }) => ({
        id,
        contextId,
        status,
        sessionId,
        mode,
        harness,
        model,
        events: events.map(({ event }) => {
          const value =
            event.kind === 'text'
              ? event.delta
              : event.kind === 'user_message'
                ? event.text
                : event.kind === 'tool_result'
                  ? event.output
                  : null;
          if (typeof value !== 'string') throw new Error('Unexpected event');
          return [
            event.kind,
            Array.from({ length: value.length }, (_, i) => value.charCodeAt(i)),
          ];
        }),
      }),
    ),
  });
}
