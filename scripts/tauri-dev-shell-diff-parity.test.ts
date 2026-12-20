import { describe, expect, it } from 'vitest';
import { replay } from '../spikes/tauri-dev-shell/diff-rs/replay';
import { independent } from '../spikes/tauri-dev-shell/diff-rs/independent.mjs';

describe('verification-only comparison adapter', () => {
  it('keeps a rename destination distinct from a separate pending edit of its old name', () => {
    const row = ['one.txt', null, 'modified', 7, 3];
    expect(JSON.parse(replay(JSON.stringify(independent[0])))).toStrictEqual([
      'origin/qa/topic',
      independent[0].merge,
      'HEAD',
      [['two.txt', 'one.txt', 'renamed', 5, 2], row],
      [row],
      [[15, 1, 15, 0, ['-end', '\\ No newline at end of file']]],
      2,
      [[0, 0, 1, 2, ['+alpha\r', '+']]],
    ]);
  });
  it('preserves binary copy counts and one selected destination across duplicate pending paths', () => {
    const id = '01fe'.repeat(10);
    const copy = ['c d', 'a b', 'added', 0, 0];
    expect(JSON.parse(replay(JSON.stringify(independent[1])))).toStrictEqual([
      'qa/topic',
      id + '^',
      id,
      [['a b', null, 'modified', 0, 0], copy],
      [copy],
      [
        [0, 0, 1, 1, ['+line']],
        [20, 2, 21, 3, [' a', '+β', ' b']],
      ],
      2,
      [[0, 0, 1, 2, ['+', '+𠜎']]],
    ]);
  });
  it('keeps the HEAD range, order and zero binary count when upstream and stored base are missing', () => {
    const added = ['a/“quote”.md', null, 'added', 42, 0];
    expect(JSON.parse(replay(JSON.stringify(independent[2])))).toStrictEqual([
      'sandbox',
      'HEAD',
      'HEAD',
      [added, ['b/أ', null, 'deleted', 0, 9]],
      [added],
      [[27, 0, 28, 1, ['+last', '\\ No newline at end of file']]],
      0,
      [[0, 0, 1, 2, ['+a\0b', '+c']]],
    ]);
  });
  it('rejects invalid and oversized observations', () => {
    for (const invalid of [
      '{',
      'null',
      '[]',
      ...[
        { scope: { kind: 'rev' } },
        { scope: { kind: 'commit' } },
        { stats: '' },
        { pending: [42] },
        { text: 'x'.repeat(524289) },
      ].map((extra) => JSON.stringify({ ...independent[0], ...extra })),
    ])
      expect(replay(invalid)).toBe('');
  });
});
