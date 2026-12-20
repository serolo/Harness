import type { ChatHistory } from '@shared/ipc';

// Only the verification driver calls this. Keep every turn and event in its
// original order, including events belonging to other tabs.
export function encodeSample(sample: {
  history: ChatHistory;
  contextId: string;
}): string {
  const units = (s: string) =>
    Array.from({ length: s.length }, (_, i) => s.charCodeAt(i));
  return JSON.stringify({
    contextId: sample.contextId,
    turns: sample.history.turns.map(({ events, ...turn }) => ({
      ...turn,
      events: events.map(({ event }) => {
        if (event.kind === 'text')
          return { kind: event.kind, delta: units(event.delta) };
        if (event.kind === 'user_message')
          return { kind: event.kind, text: units(event.text) };
        throw new Error('Unsupported synthetic event');
      }),
    })),
  });
}
