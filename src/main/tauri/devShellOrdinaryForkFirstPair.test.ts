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

describe('two first Sends against retained storage limits', () => {
  const charge = (text: string) =>
    Buffer.byteLength(JSON.stringify(text)) + 2560;
  it.each([false, true])(
    'admits the last byte and rejects one extra in either pending reservation (reverse %s)',
    (reverse) => {
      const turns = Array.from({ length: 20 }, (_, i) => ({
        ...provisional(i),
        contextId: null,
        endedAt: 101,
        status: 'interrupted' as const,
      }));
      const workspace: StreamWorkspace = { tabs: [], turns, status: 'idle' };
      const remaining = () =>
        65536 -
        128 -
        Buffer.byteLength(
          JSON.stringify({
            turns: turns.map((t) => ({ ...t, contextId: t.id })),
          }),
        ) -
        charge('🐙') -
        charge('abc');
      const quoted = '"'.repeat(Math.floor(remaining() / 40));
      for (const turn of turns) turn.events[0].event.text += quoted;
      turns[0].events[0].event.text += 'z'.repeat(remaining());
      expect(remaining()).toBe(0);
      const fits = (text: string) =>
        reverse
          ? canAdmitOrdinary(workspace, '🐙', [text])
          : canAdmitOrdinary(workspace, text, ['🐙']);
      expect(fits('abc')).toBe(true);
      expect(fits('abcd')).toBe(false);
    },
  );
  it('charges provisional peer capture and the remaining delta budget before the second claim', () => {
    const first = provisional(0);
    const started = {
      ...first,
      sessionId: ordinaryChildMarker(first.contextId),
    };
    const overhead =
      Buffer.byteLength(JSON.stringify({ turns: [started] })) + 128 + 5 * 320;
    const text = 'a'.repeat(65536 - overhead - charge(''));
    const fits = (message: string) =>
      canAdmitOrdinary(
        { tabs: [], turns: reserveChildHandles([first]), status: 'working' },
        message,
      );
    expect(fits(text)).toBe(true);
    expect(fits(text + 'b')).toBe(false);
    expect(first.sessionId).toBeNull();
  });
});
