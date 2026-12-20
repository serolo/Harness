import { describe, expect, it } from 'vitest';
import { replay } from '../spikes/tauri-dev-shell/git-workbench-rs/replay';
import { independent } from '../spikes/tauri-dev-shell/git-workbench-rs/independent.mjs';

const changes = [
  [
    ['new name.txt', null, 'modified', 1, 1],
    ['obsolete', null, 'deleted', 0, 3],
    ['資料.txt', null, 'added', 0, 0],
    ['empty.txt', null, 'added', 0, 0],
  ],
  [
    ['new name.txt', 'old name.txt', 'renamed', 1, 1],
    ['binary.dat', null, 'modified', 0, 0],
  ],
];
const tracked = ['topic', 'main', 1, 2, 'origin/topic', 5, 6, 'origin/main', 4];
describe('verification-only Git workbench adapter', () => {
  it('distinguishes upstream, publication and base counts for a staged rename', () => {
    expect(JSON.parse(replay(JSON.stringify(independent[0])))).toStrictEqual([
      ...tracked,
      ...changes,
      ['HEAD', 'index', 'old name.txt', 'new name.txt', true],
      [[1, 2, 1, 2, ['-first', '+second', ' end']]],
    ]);
  });
  it('previews later edits from the renamed index destination, including missing final newline', () => {
    expect(JSON.parse(replay(JSON.stringify(independent[1])))).toStrictEqual([
      ...tracked,
      ...changes,
      ['index', 'worktree', 'new name.txt', 'new name.txt', false],
      [
        [
          1,
          2,
          1,
          2,
          [' second', '-end', '+third', '\\ No newline at end of file'],
        ],
      ],
    ]);
  });
  it('falls back to local comparison and preserves Unicode and carriage returns', () => {
    expect(JSON.parse(replay(JSON.stringify(independent[2])))).toStrictEqual([
      'topic',
      null,
      0,
      0,
      null,
      4,
      0,
      null,
      0,
      ...changes,
      ['index', 'worktree', '資料.txt', '資料.txt', false],
      [[0, 0, 1, 2, ['+雪\r', '+\r']]],
    ]);
  });
  it('distinguishes detached HEAD and an empty untracked file', () => {
    expect(JSON.parse(replay(JSON.stringify(independent[3])))).toStrictEqual([
      null,
      null,
      0,
      0,
      null,
      0,
      0,
      null,
      0,
      ...changes,
      ['index', 'worktree', 'empty.txt', 'empty.txt', false],
      [[0, 0, 0, 0, []]],
    ]);
  });
  it('rejects malformed, unlisted, oversized and invalid count observations', () => {
    for (const invalid of [
      '{',
      'null',
      '[]',
      ...[
        { area: 'index' },
        { path: 'old name.txt' },
        { path: '資料.txt' },
        { branches: [null] },
        { counts: { main: { ahead: -1, behind: 0 } } },
        { counts: { main: { ahead: 0, behind: 0.5 } } },
        { newContent: '雪'.repeat(175000) },
      ].map((extra) => JSON.stringify({ ...independent[0], ...extra })),
    ])
      expect(replay(invalid)).toBe('');
  });
});
