import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, it, expect, vi } from 'vitest';
import { AppError } from '../error';
import { DiffGit, preview } from './devShellDiffGit';
import { parseIndexEntry, readWorkingState } from './devShellGitWorkbench';
import {
  comparisonCounts,
  comparisonRefs,
  workingFiles,
  statusHeader,
} from './devShellGitWorkbenchProjection';

const spawn = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ spawn }));

const branch = 'feature/tauri-dev-shell';
const header = '## ' + branch + '...main [ahead 3, behind 1]';
function transcript(overrides: Record<string, string | Error> = {}) {
  const git = new DiffGit('/not-used', () => {}, new AbortController().signal);
  const commands: Record<string, string | Error> = {
    status: header,
    diff: '',
    'ls-files': 'untracked\0',
    'rev-parse': 'main',
    'for-each-ref': [branch, 'main', 'milestone'].join('\n'),
    'rev-list': '3\t1',
    ...overrides,
  };
  vi.spyOn(git, 'text').mockImplementation(async (command) => {
    const response = commands[command];
    if (typeof response === 'string') return response;
    throw response ?? new Error('unexpected command');
  });
  return git;
}

describe('workbench Git observations', () => {
  it('accepts exactly one named, full stage-zero blob or a confirmed absence', () => {
    const oid = 'a'.repeat(40);
    const path = 'part 1/資料';
    const valid = '100644 ' + oid + ' 0\t' + path + '\0';
    expect(parseIndexEntry('', path)).toBeNull();
    expect(parseIndexEntry(valid, path)).toBe(oid);
    expect(parseIndexEntry(valid.replace('100644', '100755'), path)).toBe(oid);
    for (const bad of [
      valid + valid,
      valid.slice(0, -1),
      valid.replace(path, 'other'),
      valid.replace(oid, '0'.repeat(40)),
      valid.replace(oid, oid.slice(1)),
      ...['160000', '120000', '100777', '040000'].map((mode) =>
        valid.replace('100644', mode),
      ),
      ...[1, 2, 3].map((stage) => valid.replace(' 0\t', ' ' + stage + '\t')),
    ]) {
      expect(() => parseIndexEntry(bad, path)).toThrow();
    }
    for (const badPath of [
      '../x',
      '.git/index',
      '/x',
      'x\\y',
      ':(glob)*',
      '--help',
    ])
      expect(() => parseIndexEntry('', badPath)).toThrow();
  });
  it('counts same-path pairs against the shared row limit and validates path bytes', async () => {
    const list = (size: number) =>
      Array.from({ length: size }, (_, i) => 'x' + i + '\0').join('');
    const rows = await readWorkingState(transcript({ 'ls-files': list(64) }));
    expect(rows.unstaged).toHaveLength(64);
    await expect(
      readWorkingState(transcript({ 'ls-files': list(65) })),
    ).rejects.toThrow();
    const path = '雪'.repeat(170) + 'ab';
    expect(Buffer.byteLength(path)).toBe(512);
    await expect(
      readWorkingState(transcript({ 'ls-files': path + '\0' })),
    ).resolves.toMatchObject({ unstaged: [{ path }] });
    await expect(
      readWorkingState(transcript({ 'ls-files': path + 'c\0' })),
    ).rejects.toThrow();
    const repeated = (n: number) => {
      const git = transcript({ 'ls-files': '' });
      const text = git.text;
      const normal = vi.mocked(text).getMockImplementation()!;
      vi.mocked(text).mockImplementation(async (...args) =>
        args[0] === 'diff'
          ? Array.from(
              { length: n },
              (_, i) =>
                (args.includes('--name-status') ? 'M\0' : '1\t2\t') +
                'x' +
                i +
                '\0',
            ).join('')
          : normal(...args),
      );
      return git;
    };
    const pairs = await readWorkingState(repeated(32));
    expect(pairs.staged).toHaveLength(32);
    expect(pairs.unstaged).toEqual(pairs.staged);
    await expect(readWorkingState(repeated(33))).rejects.toThrow();
  });
  it('distinguishes fallback counts and preserves local lists on optional comparison errors', async () => {
    const clean = await readWorkingState(transcript());
    expect(clean).toStrictEqual({
      branch,
      upstream: 'main',
      ahead: 3,
      behind: 1,
      baseRef: null,
      baseBehind: 0,
      publishRef: null,
      publishAhead: 3,
      publishBehind: 0,
      staged: [],
      unstaged: [
        {
          path: 'untracked',
          oldPath: null,
          change: 'added',
          additions: 0,
          deletions: 0,
        },
      ],
    });
    for (const command of ['rev-parse', 'for-each-ref', 'rev-list']) {
      const state = await readWorkingState(
        transcript({ [command]: new AppError('git', 'hidden-probe') }),
      );
      expect(state.comparisonWarning).toBeTruthy();
      expect(JSON.stringify(state)).not.toContain('hidden-probe');
      expect(state.unstaged).toEqual(clean.unstaged);
      if (command === 'rev-parse') expect(state.upstream).toBeNull();
      else expect(state.publishAhead).toBe(0);
    }
    await expect(
      readWorkingState(
        transcript({ 'rev-list': new AppError('conflict', 'revoked') }),
      ),
    ).rejects.toThrow();
  });
  it('rejects malformed primary, upstream, branch and count observations', async () => {
    const malformed: Record<string, string>[] = [
      { status: header.replace('...main', '...main-other') },
      { status: '## HEAD (no branch)' },
      { status: header.replace('ahead 3', 'ahead -1') },
      { 'rev-parse': 'main~1' },
      { 'for-each-ref': branch + '\nmain\nmain' },
      { 'rev-list': '1\t2\t3' },
      { 'ls-files': 'truncated' },
    ];
    for (const overrides of malformed)
      await expect(readWorkingState(transcript(overrides))).rejects.toThrow();
  });
  it('preserves independent upstream, publish and base counts even for a detached checkout', () => {
    expect(statusHeader('## HEAD (no branch)')).toStrictEqual({
      branch: null,
      ahead: 0,
      behind: 0,
    });
    const publish = { ahead: 2, behind: 7 },
      base = { ahead: 6, behind: 9 };
    const refs = comparisonRefs('feature', 'main', [
      'origin/feature',
      'origin/main',
      'main',
    ]);
    expect(comparisonCounts(refs, publish, base)).toStrictEqual({
      publishRef: 'origin/feature',
      publishAhead: 2,
      publishBehind: 7,
      baseRef: 'origin/main',
      baseBehind: 9,
    });
    const detached = comparisonRefs(null, 'main', ['origin/main', 'main']);
    expect(comparisonCounts(detached, base, base)).toStrictEqual({
      publishRef: null,
      publishAhead: 6,
      publishBehind: 0,
      baseRef: 'origin/main',
      baseBehind: 9,
    });
  });
  it('separates simultaneous edits and appends zero-stat untracked rows only once', () => {
    const rows = workingFiles(
      'M\0new\0',
      '1\t1\tnew\0',
      'R092\0old\0new\0',
      '2\t3\t\0old\0new\0',
      'new\0other\0other\0',
    );
    expect(rows.staged).toStrictEqual([
      {
        path: 'new',
        oldPath: 'old',
        change: 'renamed',
        additions: 2,
        deletions: 3,
      },
    ]);
    expect(rows.unstaged).toStrictEqual([
      {
        path: 'new',
        oldPath: null,
        change: 'modified',
        additions: 1,
        deletions: 1,
      },
      {
        path: 'other',
        oldPath: null,
        change: 'added',
        additions: 0,
        deletions: 0,
      },
    ]);
    expect(workingFiles('', '', '', '', '')).toStrictEqual({
      staged: [],
      unstaged: [],
    });
    expect(() => preview(Buffer.from([0xc3, 0x28]))).toThrow();
    expect(() => preview(Buffer.from([0]))).toThrow();
  });
});

describe('workbench child output and cancellation', () => {
  const start = (limit?: number, previewOutput = false) => {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill: vi.fn(),
    });
    spawn.mockReturnValueOnce(child);
    const owner = new AbortController();
    const git = new DiffGit('/not-used', () => {}, owner.signal);
    const pending = git.run(['diff'], limit, false, previewOutput);
    return { child, owner, pending };
  };
  it.each([
    { stream: 'stdout', bytes: 256 * 1024, limit: undefined },
    { stream: 'stderr', bytes: 8 * 1024, limit: undefined },
    { stream: 'stdout', bytes: 128 * 1024, limit: 128 * 1024 },
    { stream: 'stdout', bytes: 64 * 1024, limit: 64 * 1024 },
  ] as const)(
    'allows exactly $bytes bytes on $stream and reaps on the next byte',
    async ({ stream, bytes, limit }) => {
      const exact = start(limit);
      exact.child[stream].write(Buffer.alloc(bytes));
      exact.child.emit('close', 0);
      expect((await exact.pending).length).toBe(
        stream === 'stdout' ? bytes : 0,
      );
      expect(exact.child.kill).not.toHaveBeenCalled();
      const over = start(limit);
      over.child[stream].write(Buffer.alloc(bytes));
      over.child[stream].write(Buffer.from([0]));
      expect(over.child.kill).toHaveBeenCalledWith('SIGKILL');
      over.child.emit('close', 0);
      await expect(over.pending).rejects.toMatchObject({ code: 'git' });
    },
  );
  it('accepts a 128 KiB preview patch and reports a safe size conflict for one byte more', async () => {
    const limit = 128 * 1024;
    const exact = start(limit, true);
    exact.child.stdout.write(Buffer.alloc(limit, 65));
    exact.child.emit('close', 0);
    expect(await exact.pending).toHaveLength(limit);
    expect(exact.child.kill).not.toHaveBeenCalled();
    const over = start(limit, true);
    over.child.stdout.write(Buffer.alloc(limit, 65));
    over.child.stdout.write('B');
    expect(over.child.kill).toHaveBeenCalledWith('SIGKILL');
    over.child.emit('close', null);
    await expect(over.pending).rejects.toMatchObject({
      code: 'conflict',
      message: 'File too large for preview.',
    });
  });
  it('bounds commands at five seconds and waits for close after cancellation', async () => {
    vi.useFakeTimers();
    try {
      const timeout = start();
      vi.advanceTimersByTime(4999);
      expect(timeout.child.kill).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(timeout.child.kill).toHaveBeenCalledWith('SIGKILL');
      timeout.child.emit('close', null);
      await expect(timeout.pending).rejects.toThrow();
      const cancelled = start();
      const settled = vi.fn();
      const drained = cancelled.pending.then(settled, settled);
      cancelled.owner.abort();
      cancelled.child.emit('exit', null);
      await Promise.resolve();
      expect(settled).not.toHaveBeenCalled();
      expect(cancelled.child.kill).toHaveBeenCalledWith('SIGKILL');
      cancelled.child.emit('close', null);
      await drained;
      expect(settled).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'git' }),
      );
    } finally {
      vi.useRealTimers();
    }
  });
});
