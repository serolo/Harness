import { describe, it, expect } from 'vitest';
import { parseUnifiedHunks as electronHunks } from '../git';
import {
  addedFileHunks,
  comparison,
  countLines,
  defaultTarget,
  diffEntries,
  parseUnifiedHunks,
  pendingFiles,
} from './devShellDiffProjection';

describe('offline comparison projection', () => {
  it('preserves the upstream, exact stored remote, remote base, local and fallback priority', () => {
    const branches = [
      'first',
      'main',
      'origin/main',
      'origin/topic',
      'origin/origin/topic',
    ];
    expect(defaultTarget(branches, 'first', 'main')).toBe('first');
    expect(defaultTarget(branches, 'unknown', 'origin/topic')).toBe(
      'origin/topic',
    );
    expect(defaultTarget(branches, null, 'main')).toBe('origin/main');
    expect(defaultTarget(['first', 'main'], null, 'main')).toBe('main');
    expect(defaultTarget(branches, null, 'unknown')).toBe('first');
    const sha = 'a'.repeat(40);
    expect(comparison({ kind: 'commit', sha }, 'base')).toStrictEqual({
      baseRef: sha + '^',
      headRef: sha,
    });
    expect(comparison({ kind: 'uncommitted' }, 'base')).toStrictEqual({
      baseRef: 'HEAD',
      headRef: 'HEAD',
    });
    expect(comparison({ kind: 'all' }, 'base')).toStrictEqual({
      baseRef: 'base',
      headRef: 'HEAD',
    });
  });
  it('joins by destination even when stats are reordered and tracks pending destinations only', () => {
    const rows = diffEntries(
      [
        'R095',
        'old',
        '新',
        'C100',
        'first',
        'copy',
        'T',
        'mode',
        'D',
        'gone',
        '',
      ].join('\0'),
      [
        '3\t4\tmode',
        '-\t-\tgone',
        '0\t0\t',
        'first',
        'copy',
        '1\t2\t',
        'old',
        '新',
        '',
      ].join('\0'),
    );
    expect(rows).toStrictEqual([
      {
        path: '新',
        oldPath: 'old',
        change: 'renamed',
        additions: 1,
        deletions: 2,
      },
      {
        path: 'copy',
        oldPath: 'first',
        change: 'added',
        additions: 0,
        deletions: 0,
      },
      {
        path: 'mode',
        oldPath: null,
        change: 'modified',
        additions: 3,
        deletions: 4,
      },
      {
        path: 'gone',
        oldPath: null,
        change: 'deleted',
        additions: 0,
        deletions: 0,
      },
    ]);
    expect(pendingFiles(rows, ['mode', 'old', 'mode'])).toEqual([rows[2]]);
  });
  it('rejects partial, duplicate, malformed and mismatched Git observations', () => {
    const name = 'A\0a\0',
      stat = '1\t0\ta\0';
    for (const [names, stats] of [
      [name.slice(0, -1), stat],
      [name, stat.slice(0, -1)],
      [name, stat + stat],
      [name + name, stat],
      [name, '-\t2\ta\0'],
      [name, '1\t-1\ta\0'],
      [name, '1\t0\tb\0'],
      ['R100\0old\0a\0', '1\t0\t\0different\0a\0'],
      ['U\0a\0', stat],
    ])
      expect(() => diffEntries(names, stats)).toThrow();
  });
  it('retains explicit zero counts, omitted counts, CRLF and EOF markers exactly like Electron', () => {
    const patch = [
      '@@ -0,0 +1 @@',
      '+東京\r',
      '@@ -3 +4 @@',
      '-left',
      '+right',
      '\\ No newline at end of file',
      'diff --git a/a b/a',
      '@@ -5 +0,0 @@',
      '-removed',
    ].join('\n');
    expect(parseUnifiedHunks(patch)).toStrictEqual(electronHunks(patch));
    expect(parseUnifiedHunks(patch)).toHaveLength(3);
    expect(['', '\0', 'last', 'last\n', 'a\n\n'].map(countLines)).toEqual([
      0, 0, 1, 1, 2,
    ]);
    expect(addedFileHunks('')).toStrictEqual([
      { oldStart: 0, oldLines: 0, newStart: 0, newLines: 0, lines: [] },
    ]);
    expect(addedFileHunks('a\nb\n')[0].lines).toEqual(['+a', '+b']);
  });
});
