import type { ChatHistory } from '@shared/ipc';
import type { TurnRecord } from '@shared/models';
import {
  historyToTurns,
  manualContextTurns,
} from '../../../src/renderer/features/chat/chatHistoryProjection';

type EncodedEvent =
  { kind: 'text'; delta: number[] } | { kind: 'user_message'; text: number[] };
type Batch = {
  contextId: string;
  turns: (Omit<TurnRecord, 'events'> & { events: EncodedEvent[] })[];
};

function validUnits(units: number[]): boolean {
  return (
    Array.isArray(units) &&
    units.length <= 4096 &&
    units.every((n) => Number.isInteger(n) && n >= 0 && n <= 65535)
  );
}

function validTurn(turn: Batch['turns'][number]): boolean {
  return (
    typeof turn.id === 'string' &&
    typeof turn.status === 'string' &&
    Number.isSafeInteger(turn.startedAt) &&
    turn.sessionId == null &&
    [
      turn.contextId,
      turn.mode,
      turn.harness,
      turn.model,
      turn.pricingKey,
    ].every((value) => value == null || typeof value === 'string') &&
    [
      turn.endedAt,
      turn.costMicros,
      turn.inputTokens,
      turn.outputTokens,
      turn.cachedInputTokens,
    ].every((value) => value == null || Number.isSafeInteger(value)) &&
    Array.isArray(turn.events) &&
    turn.events.every(
      (event) =>
        (event.kind === 'text' && validUnits(event.delta)) ||
        (event.kind === 'user_message' && validUnits(event.text)),
    )
  );
}

// Rust compares canonical JSON and lossless UTF-16 units even when the
// original stream splits a surrogate pair across text events.
function canonical(key: string, value: unknown): unknown {
  if (typeof value === 'string' && (key === 'text' || key === 'delta')) {
    return Array.from({ length: value.length }, (_, i) => value.charCodeAt(i));
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return Object.fromEntries(
      Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    );
  }
  return value;
}

export function replay(encoded: string): string {
  if (
    typeof encoded !== 'string' ||
    new TextEncoder().encode(encoded).length > 524288
  )
    return '';
  try {
    const batch: Batch = JSON.parse(encoded);
    if (
      typeof batch.contextId !== 'string' ||
      !batch.contextId ||
      !Array.isArray(batch.turns) ||
      batch.turns.length > 32
    )
      return '';
    let total = 0;
    for (const turn of batch.turns) {
      if (!validTurn(turn) || (total += turn.events.length) > 128) return '';
    }
    const history: ChatHistory = {
      turns: batch.turns.map((turn) => {
        return {
          ...turn,
          events: turn.events.map((event, index) => {
            return {
              id: String(index),
              turnId: turn.id,
              ts: turn.startedAt,
              kind: event.kind,
              event:
                event.kind === 'text'
                  ? {
                      kind: event.kind,
                      delta: String.fromCharCode(...event.delta),
                    }
                  : {
                      kind: event.kind,
                      text: String.fromCharCode(...event.text),
                    },
            };
          }),
        };
      }),
    };
    const all = historyToTurns(history);
    return JSON.stringify(
      { all, selected: manualContextTurns(all, batch.contextId) },
      canonical,
    );
  } catch {
    return '';
  }
}
