import { describe, expect, it } from 'vitest';
import { heldOut } from '../spikes/tauri-dev-shell/chat-stream-rs/heldOut.mjs';
import { examples } from '../spikes/tauri-dev-shell/chat-stream-rs/fixtures.mjs';
import { encodeSample } from '../spikes/tauri-dev-shell/chat-stream-rs/encode';
import { replay } from '../spikes/tauri-dev-shell/chat-stream-rs/replay';

describe('offline stream differential reference', () => {
  it('holds back distinct valid inputs covering cancellation, escalation, lane reuse and Unicode', () => {
    const seen = new Set(examples.map(encodeSample));
    expect(heldOut.length).toBeGreaterThanOrEqual(32);
    for (const [i, trace] of heldOut.entries()) {
      const encoded = encodeSample(trace);
      expect(seen.has(encoded)).toBe(false);
      seen.add(encoded);
      const a = 'active_' + i,
        b = 'sibling-' + i,
        c = 'replacement-' + i;
      const first = ['🦉'.repeat(64), 'a\n', 'e\u0301', '𝄞', 'مرحبا'][
        Math.floor(i / 8)
      ];
      const partial = first + '🍵';
      const terminal = i % 2 ? 'error' : 'turn_end';
      const status = i % 2 ? 'error' : 'interrupted';
      const result = JSON.parse(replay(encoded));
      expect(result).toHaveLength(trace.length);
      expect(result[2]).toEqual([c, null, null, '', 0, null, false, 2, 0]);
      expect(result[9]).toEqual([
        a,
        'running',
        'one',
        first,
        1,
        null,
        i % 8 < 2,
        2,
        0,
      ]);
      expect(result[12]).toEqual([
        a,
        i % 2 ? 'timeout' : 'forced',
        'one',
        partial,
        2,
        null,
        false,
        2,
        0,
      ]);
      expect(result[14]).toEqual([
        a,
        status,
        'one',
        partial,
        2,
        terminal,
        false,
        1,
        1,
      ]);
      expect(result[16]).toEqual([
        c,
        'reserved',
        null,
        '',
        0,
        null,
        false,
        2,
        1,
      ]);
      expect(result[22]).toEqual([
        b,
        'completed',
        'two',
        'sibling completion',
        2,
        'turn_end',
        false,
        1,
        2,
      ]);
      expect(result[23]).toEqual([
        a,
        status,
        'one',
        partial,
        2,
        terminal,
        true,
        1,
        2,
      ]);
      expect(result[24]).toEqual(result[22]);
      expect(result[26]).toEqual([
        c,
        'running',
        'three',
        '✓',
        1,
        'turn_end',
        true,
        1,
        3,
      ]);
      expect(result[27]).toEqual([
        c,
        'completed',
        'three',
        '✓',
        1,
        'turn_end',
        false,
        0,
        3,
      ]);
    }
  });
  it('distinguishes malformed input from observable rejected steps', () => {
    const valid = ['sender', 'sender', 'text', 'test'];
    const limit = Array.from({ length: 48 }, () => valid);
    expect(JSON.parse(replay(encodeSample(limit)))).toHaveLength(48);
    for (const invalid of [
      null,
      {},
      [],
      [...limit, valid],
      [[...valid, 'extra']],
      [[null, 'sender', 'stop', '']],
      [['sender', '', 'reserve', '']],
      [['sender', 'sender', 'unknown', '']],
      [['sender', 'sender', 'reserve', 'extra']],
      [['sender', 'sender', 'text', '🙂'.repeat(65)]],
      [['sender', 'sender', 'text', '\ud800']],
    ])
      expect(replay(encodeSample(invalid))).toBe('');
    expect(replay('oops')).toBe('');
    expect(JSON.parse(replay(encodeSample([valid])))).toEqual([
      ['sender', null, null, '', 0, null, true, 0, 0],
    ]);
  });
});
