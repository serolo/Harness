import { describe, expect, it } from 'vitest';
import type { ChatHistory } from '@shared/ipc';
import { historyToTurns, manualContextTurns } from './chatHistoryProjection';

describe('manual chat history projection', () => {
  it('preserves order, interrupted state, usage zeroes and Unicode while excluding sibling and unowned turns', () => {
    const history: ChatHistory = {
      turns: ['b', null, 'a', 'b'].map((contextId, idx) => ({
        id: String(idx),
        idx,
        workspaceId: 'dev-workspace',
        contextId,
        status: idx === 3 ? 'interrupted' : 'completed',
        startedAt: 0,
        endedAt: 0,
        mode: null,
        sessionId: null,
        costMicros: 0,
        inputTokens: idx === 3 ? 0 : null,
        outputTokens: null,
        cachedInputTokens: 0,
        events: ['中', 'é', '🙂'].map((delta, sequence) => ({
          id: String(idx) + '-' + sequence,
          turnId: String(idx),
          kind: 'text',
          event: { kind: 'text', delta },
          ts: 1,
        })),
      })),
    };
    const before = structuredClone(history);
    const turns = historyToTurns(history);
    const selected = manualContextTurns(turns, 'b');
    expect(selected.map((turn) => turn.turnId)).toEqual(['0', '3']);
    expect(selected[1]?.events).toEqual([{ kind: 'text', delta: '中é🙂' }]);
    expect(selected[1]).toMatchObject({
      status: 'interrupted',
      endedAt: 0,
      costMicros: 0,
      usage: { inputTokens: 0, cachedInputTokens: 0 },
    });
    expect(selected[1]?.sessionId).toBeUndefined();
    expect(selected[0]?.usage).toBeUndefined();
    expect(manualContextTurns(turns, 'missing')).toEqual([]);
    expect(history).toEqual(before);
  });

  it('does not merge adjacent text across nontext boundaries or mutate the source', () => {
    const history: ChatHistory = {
      turns: [
        {
          id: 'a',
          workspaceId: 'dev-workspace',
          idx: 0,
          status: 'completed',
          startedAt: 1,
          endedAt: null,
          sessionId: null,
          mode: null,
          inputTokens: null,
          outputTokens: null,
          events: [
            {
              id: '1',
              turnId: 'a',
              ts: 1,
              kind: 'text',
              event: { kind: 'text', delta: 'a' },
            },
            {
              id: '2',
              turnId: 'a',
              ts: 1,
              kind: 'user_message',
              event: { kind: 'user_message', text: 'question' },
            },
            {
              id: '3',
              turnId: 'a',
              ts: 1,
              kind: 'text',
              event: { kind: 'text', delta: 'b' },
            },
            {
              id: '4',
              turnId: 'a',
              ts: 1,
              kind: 'text',
              event: { kind: 'text', delta: 'c' },
            },
          ],
        },
      ],
    };
    const result = historyToTurns(history);
    expect(result[0]?.events).toEqual([
      { kind: 'text', delta: 'a' },
      { kind: 'user_message', text: 'question' },
      { kind: 'text', delta: 'bc' },
    ]);
    expect(history.turns[0]?.events[2]?.event).toEqual({
      kind: 'text',
      delta: 'b',
    });
    expect(historyToTurns({ turns: [] })).toEqual([]);
  });
});
