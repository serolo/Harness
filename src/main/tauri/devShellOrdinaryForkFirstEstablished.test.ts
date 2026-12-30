import { describe, it, expect } from 'vitest';
import {
  canAdmitOrdinary,
  type StreamWorkspace,
} from './devShellChatStreamStore';
import { reserveChildHandles } from './devShellOrdinaryMixed';
import { EXAMPLE_MODEL } from './devShellOrdinaryFork';
import { ordinaryChildMarker } from './devShellOrdinaryForkExecution';

function provisional(idx: number) {
  const id = '00000000-0000-4000-8000-' + String(idx).padStart(12, '0');
  const contextId = '00000000-0000-4000-8001-' + String(idx).padStart(12, '0');
  return {
    id,
    idx,
    contextId,
    workspaceId: 'dev-workspace',
    startedAt: 100,
    endedAt: null,
    mode: 'default',
    status: 'streaming',
    sessionId: null,
    harness: 'codex',
    model: EXAMPLE_MODEL,
    inputTokens: null,
    outputTokens: null,
    events: [
      {
        id: contextId,
        turnId: id,
        ts: 100,
        kind: 'user_message',
        event: { kind: 'user_message', text: 'hi' },
      },
    ],
  } satisfies StreamWorkspace['turns'][number];
}

describe('two child reservations', () => {
  it('reserves both pending prompts against event and turn caps exactly once', () => {
    const turns = Array.from({ length: 30 }, (_, idx) => ({
      ...provisional(idx),
      status: 'completed' as const,
      events: Array.from(
        { length: idx === 29 ? 0 : 4 },
        () => provisional(idx).events[0],
      ),
    }));
    const ws: StreamWorkspace = { turns, status: 'idle', tabs: [] };
    const fits = () => canAdmitOrdinary(ws, 'first', ['established']);
    expect(fits()).toBe(true);
    turns[29].events.push(provisional(29).events[0]);
    expect(fits()).toBe(false);
    turns[29].events.pop();
    turns.push({ ...turns[29], idx: 30 });
    expect(fits()).toBe(false);
  });
  it('charges two distinct provisional sessions and detached bytes exactly once', () => {
    const rows = [provisional(1), provisional(2)];
    const detached = {
      ...provisional(0),
      status: 'completed' as const,
      contextId: null,
    };
    const charged = reserveChildHandles([detached, ...rows]);
    const markers = rows.map((t) => ordinaryChildMarker(t.contextId));
    expect(new Set(markers).size).toBe(2);
    expect(charged.slice(1).map((t) => t.sessionId)).toEqual(markers);
    expect(rows.map((t) => t.sessionId)).toEqual([null, null]);
    const ws: StreamWorkspace = {
      tabs: [],
      turns: reserveChildHandles(charged),
      status: 'working',
    };
    const used = Buffer.byteLength(
      JSON.stringify({
        turns: [
          { ...detached, contextId: detached.id },
          ...rows.map((t, i) => ({ ...t, sessionId: markers[i] })),
        ],
      }),
    );
    // Exercise the pure size calculation, independent of the request parser.
    const exact =
      '🐙' + 'a'.repeat(65536 - used - 128 - 10 * 320 - 2560 - 2 - 4);
    expect(canAdmitOrdinary(ws, exact)).toBe(true);
    expect(canAdmitOrdinary(ws, exact + 'a')).toBe(false);
  });
});
