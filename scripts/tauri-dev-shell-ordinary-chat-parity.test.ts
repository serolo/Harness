import { describe, expect, it } from 'vitest';
import { ordinaryChatTitle } from '../src/main/tauri/devShellChatStreamStore';
import { encodeSample } from '../spikes/tauri-dev-shell/chat-stream-rs/encode';
import { examples } from '../spikes/tauri-dev-shell/chat-stream-rs/fixtures.mjs';
import { heldOut } from '../spikes/tauri-dev-shell/chat-stream-rs/heldOut.mjs';
import {
  ordinaryTraces,
  titlePrompts,
} from '../spikes/tauri-dev-shell/chat-stream-rs/ordinaryTraces.mjs';
import { replay } from '../spikes/tauri-dev-shell/chat-stream-rs/replay';

describe('ordinary offline chat differential reference', () => {
  it('holds back interrupted prefixes, stale callbacks and consecutive turns', () => {
    const seen = new Set([...examples, ...heldOut].map(encodeSample));
    const traces = ordinaryTraces();
    expect(traces).toHaveLength(24);
    const reply = ['Development ', 'offline ', 'reply ', 'ready.'];
    for (const [i, trace] of traces.entries()) {
      const encoded = encodeSample(trace);
      expect(seen.has(encoded)).toBe(false);
      seen.add(encoded);
      const states = JSON.parse(replay(encoded));
      expect(states).toHaveLength(trace.length);
      const variant = Math.floor(i / 4);
      const prefix = i % 4;
      const count = variant === 5 ? 4 : prefix;
      const first = states.findIndex((row: unknown[]) => row[7] === 0);
      const phase = [
        'interrupted',
        'interrupted',
        'interrupted',
        'error',
        'completed',
        'completed',
      ][variant];
      const terminal =
        variant === 4 ? null : variant === 3 ? 'error' : 'turn_end';
      expect(states[first]).toEqual([
        'original-' + prefix,
        phase,
        'original-turn',
        reply.slice(0, count).join(''),
        count,
        terminal,
        false,
        0,
        terminal ? 1 : 0,
      ]);
      if (variant === 0) expect(states[2][1]).toBe('stopping');
      if (variant === 2) expect(states[first - 2][1]).toBe('forced');
      if (variant === 3) expect(states[first - 2][1]).toBe('timeout');
      expect(states[first + 1][6]).toBe(terminal !== null);
      const running = states.at(-9);
      expect(running[1]).toBe('running');
      expect(states.at(-8)).toEqual(running);
      expect(states.at(-7)).toEqual(running);
      expect(states.at(-1)).toEqual([
        'next-' + prefix,
        'completed',
        'next-turn',
        reply.join(''),
        4,
        'turn_end',
        false,
        0,
        terminal ? 2 : 1,
      ]);
    }
  });

  it('covers title whitespace, word and surrogate boundaries at the broker', () => {
    expect(titlePrompts.map(ordinaryChatTitle)).toEqual([
      'First topic',
      '🙂'.repeat(20),
      'a'.repeat(38) + '…',
      'a'.repeat(23) + ' ' + 'b'.repeat(15) + '…',
      'a'.repeat(24) + '…',
      '雲 ☕ e\u0301',
      'x'.repeat(39) + '…',
    ]);
  });
});
