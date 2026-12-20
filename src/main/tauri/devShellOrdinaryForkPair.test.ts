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

describe('fork pair retained quotas', () => {
  it('charges both provisional handles exactly once regardless of capture order without allocating either', () => {
    const rows = [provisional(1), provisional(2)];
    const charged = reserveChildHandles(rows);
    const handles = rows.map((t) => ordinaryChildMarker(t.contextId));
    expect(charged.map((t) => t.sessionId)).toEqual(handles);
    expect(rows.map((t) => t.sessionId)).toEqual([null, null]);
    expect(reserveChildHandles(charged)).toEqual(charged);
    for (const i of [0, 1])
      expect(
        reserveChildHandles(rows.map((t, k) => (k === i ? charged[k] : t))),
      ).toEqual(charged);
  });
  it('rejects a one-byte UTF-8 overrun with two pending child prompts', () => {
    // Sizing isolates the storage budget from per-message input validation.
    const turns = Array.from({ length: 24 }, (_, i) => ({
      ...provisional(i),
      status: 'completed' as const,
      endedAt: 101,
      sessionId: ordinaryChildMarker(provisional(i).contextId),
    }));
    const ws: StreamWorkspace = { turns, tabs: [], status: 'idle' };
    const cost = (p: string) => Buffer.byteLength(JSON.stringify(p)) + 2560;
    const remaining = () =>
      65536 -
      128 -
      Buffer.byteLength(JSON.stringify({ turns })) -
      cost('🐙') -
      cost('abc');
    const padding = remaining();
    turns.forEach(
      (t) => (t.events[0].event.text += '"'.repeat(Math.floor(padding / 48))),
    );
    turns[0].events[0].event.text += 'a'.repeat(remaining());
    expect(remaining()).toBe(0);
    expect(canAdmitOrdinary(ws, 'abc', ['🐙'])).toBe(true);
    expect(canAdmitOrdinary(ws, '🐙', ['abc'])).toBe(true);
    expect(canAdmitOrdinary(ws, '🐙', ['🐙'])).toBe(false);
  });
});
