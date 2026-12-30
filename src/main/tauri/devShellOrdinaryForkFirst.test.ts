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

describe('fork first retained storage accounting', () => {
  it('reserves the pending prompt beside an ordinary job including the final event slot', () => {
    const turns = Array.from({ length: 31 }, (_, idx) => ({
      ...provisional(idx),
      harness: null,
      model: null,
      status: 'completed' as const,
      events: Array.from({ length: 4 }, () => provisional(idx).events[0]),
    }));
    turns[30].events.length = 2;
    const ws: StreamWorkspace = { turns, tabs: [], status: 'idle' };
    expect(canAdmitOrdinary(ws, 'fork')).toBe(true);
    expect(canAdmitOrdinary(ws, 'fork', ['ordinary'])).toBe(false);
    turns[30].events.push(provisional(30).events[0]);
    expect(canAdmitOrdinary(ws, 'fork')).toBe(false);
  });
  it('charges a provisional first session exactly once and keeps the detached prompt width at the UTF-8 edge', () => {
    const provisionalFirst = provisional(1);
    const prior = {
      ...provisional(0),
      sessionId: null,
      model: null,
      harness: null,
      status: 'completed' as const,
      contextId: null,
    };
    const actual = [prior, provisionalFirst];
    const charged = reserveChildHandles(actual);
    const handle = ordinaryChildMarker(provisionalFirst.contextId);
    expect(charged[1].sessionId).toBe(handle);
    expect(actual[1].sessionId).toBeNull();
    const ws: StreamWorkspace = { turns: charged, tabs: [], status: 'working' };
    const encoded = Buffer.byteLength(
      JSON.stringify({
        turns: [
          { ...prior, contextId: prior.id },
          { ...provisionalFirst, sessionId: handle },
        ],
      }),
    );
    const bytes = 65536 - encoded - 128 - 5 * 320 - 2560 - 2;
    // Capacity only. The request parser also limits individual prompts.
    const fits = '🦑' + 'a'.repeat(bytes - 4);
    expect(canAdmitOrdinary(ws, fits)).toBe(true);
    expect(canAdmitOrdinary(ws, fits + 'a')).toBe(false);
    expect(
      canAdmitOrdinary({ ...ws, turns: reserveChildHandles(charged) }, fits),
    ).toBe(true);
  });
});
