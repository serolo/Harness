import { describe, it, expect } from 'vitest';
import { AppError } from '../error';
import { parseStagingPin } from './devShellGitStagingIndex';
import { stagingPaths, nextIndex } from './devShellGitStagingProjection';

const workspaceId = 'dev-workspace';
describe('disposable staging request authority', () => {
  it('counts raw paths before deduplication, limits UTF-8 bytes and distinguishes All from empty', () => {
    const arg = (paths: unknown) => ({ workspaceId, paths });
    const path = '雪'.repeat(170) + 'ab';
    expect(Buffer.byteLength(path)).toBe(512);
    expect(stagingPaths({ workspaceId })).toBeUndefined();
    expect(
      stagingPaths(
        arg(['with space', path, 'with space', ...Array(61).fill(path)]),
      ),
    ).toEqual(['with space', path]);
    for (const value of [
      null,
      {},
      { workspaceId: 'other' },
      { workspaceId, extra: true },
      arg([]),
      arg(null),
      arg(undefined),
      arg([null]),
      arg('partial.txt'),
      arg([path + 'c']),
      arg(Array(65).fill(path)),
      ...[
        '',
        '../file',
        './file',
        'file/',
        'file//x',
        'file\\x',
        '/file',
        '--help',
        '*',
        '?',
        '[file]',
        'file\0',
        'file\t',
        'file\n',
        ':(glob)*',
        'HEAD:file',
        '.Git/index',
        'a/.git./config',
        'a/.git /config',
        '\ud800',
      ].map((bad) => arg([path, bad])),
    ])
      expect(() => stagingPaths(value)).toThrow(AppError);
  });

  it('refuses wrong-area and rename-source writes atomically and preserves unrelated entries', () => {
    const blob = (digit: string) => ({
      mode: '100644' as const,
      id: digit.repeat(40),
    });
    const head = new Map([
      ['old.txt', blob('1')],
      ['partial.txt', blob('2')],
    ]);
    const worktree = new Map([
      ['new.txt', blob('1')],
      ['partial.txt', blob('3')],
      ['notes.txt', blob('4')],
    ]);
    const current = new Map([
      ['new.txt', blob('1')],
      ['partial.txt', blob('5')],
    ]);
    const before = new Map(current);
    const partial = {
      path: 'partial.txt',
      oldPath: null,
      change: 'modified' as const,
      additions: 1,
      deletions: 1,
    };
    const rows = {
      staged: [
        partial,
        {
          path: 'new.txt',
          oldPath: 'old.txt',
          change: 'renamed' as const,
          additions: 0,
          deletions: 0,
        },
      ],
      unstaged: [
        partial,
        {
          path: 'notes.txt',
          oldPath: null,
          change: 'added' as const,
          additions: 0,
          deletions: 0,
        },
      ],
    };
    const move = (op: 'git:stage' | 'git:unstage', paths?: string[]) =>
      nextIndex(op, paths, rows, { head, worktree }, current);
    for (const path of ['new.txt', 'old.txt', 'PARTIAL.txt', 'unknown'])
      expect(() => move('git:stage', ['partial.txt', path])).toThrow(AppError);
    for (const path of ['old.txt', 'notes.txt'])
      expect(() => move('git:unstage', ['new.txt', path])).toThrow(AppError);
    expect(move('git:unstage', ['new.txt'])).toEqual(
      new Map([['partial.txt', blob('5')]]),
    );
    expect(move('git:unstage')).toEqual(head);
    expect(move('git:stage')).toEqual(worktree);
    expect(move('git:stage', ['partial.txt'])).toEqual(
      new Map([
        ['new.txt', blob('1')],
        ['partial.txt', blob('3')],
      ]),
    );
    expect(move('git:unstage', ['partial.txt'])).toEqual(
      new Map([
        ['new.txt', blob('1')],
        ['partial.txt', blob('2')],
      ]),
    );
    expect(current).toEqual(before);
  });
  it('accepts only bounded fixed slot pins, never request-supplied paths or Git environment', () => {
    const pin = {
      slot: 'a',
      revision: 0,
      sha256: 'a'.repeat(64),
      dev: '12',
      ino: '34',
      ctimeNs: '56',
      size: 256 * 1024,
    };
    expect(parseStagingPin(pin)).toEqual(pin);
    for (const extra of [
      { slot: 'c' },
      { slot: '../a' },
      { slot: 0 },
      { revision: -1 },
      { revision: 1.5 },
      { revision: Number.MAX_SAFE_INTEGER + 1 },
      { dev: 12 },
      { ino: '34/path' },
      { ctimeNs: '' },
      { sha256: 'x'.repeat(64) },
      { sha256: 'a'.repeat(63) },
      { size: 0 },
      { size: pin.size + 1 },
      { path: 'index' },
      { GIT_INDEX_FILE: 'other' },
    ])
      expect(() => parseStagingPin({ ...pin, ...extra })).toThrow(AppError);
  });
});
