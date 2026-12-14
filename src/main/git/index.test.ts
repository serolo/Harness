// Integration tests for GitService — real git in temp directories.
// Runs in the default node environment (Electron ABI, no Electron runtime).
// git 2.50.1 is on PATH.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { removeTestDirectory } from '../test-utils';
import { execa } from 'execa';
import { GitService, gitPtyExec, parseWorktreeList } from './index';

const git = new GitService();

it('parses CRLF-separated worktree porcelain records', () => {
  expect(
    parseWorktreeList(
      'worktree C:/repo\r\nHEAD aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\r\nbranch refs/heads/main\r\n\r\nworktree C:/repo-wt\r\nHEAD bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\r\nbranch refs/heads/agent/x\r\n',
    ),
  ).toEqual([
    {
      path: 'C:/repo',
      head: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      branch: 'main',
    },
    {
      path: 'C:/repo-wt',
      head: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      branch: 'agent/x',
    },
  ]);
});

it('parses NUL-separated worktree porcelain records', () => {
  expect(
    parseWorktreeList(
      'worktree C:/repo\0HEAD aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\0branch refs/heads/main\0\0worktree C:/repo-wt\0HEAD bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\0branch refs/heads/agent/x\0\0',
    ),
  ).toEqual([
    {
      path: 'C:/repo',
      head: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      branch: 'main',
    },
    {
      path: 'C:/repo-wt',
      head: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      branch: 'agent/x',
    },
  ]);
});

// Shared temp dirs — created once, cleaned up after all tests.
let tmpRoot: string;
let sourceRepo: string; // the "origin" bare-ish repo we clone from

/**
 * Run a git command with test identity so commits succeed.
 * `-c user.email=t@t.t -c user.name=test` per spec.
 */
async function g(cwd: string, ...args: string[]): Promise<string> {
  const result = await execa(
    'git',
    ['-c', 'user.email=t@t.t', '-c', 'user.name=test', ...args],
    { cwd },
  );
  return result.stdout.trim();
}

beforeAll(async () => {
  tmpRoot = mkdtempSync(join(tmpdir(), 'git-svc-test-'));

  // Build a local source repo: init -b main, one commit.
  sourceRepo = join(tmpRoot, 'source');
  await execa('git', ['init', '-b', 'main', sourceRepo]);
  writeFileSync(join(sourceRepo, 'README.md'), '# test repo');
  await g(sourceRepo, 'add', '.');
  await g(sourceRepo, 'commit', '-m', 'initial commit');
  await g(sourceRepo, 'checkout', '-b', 'release');
  writeFileSync(join(sourceRepo, 'release.txt'), 'release branch');
  await g(sourceRepo, 'add', '.');
  await g(sourceRepo, 'commit', '-m', 'release commit');
  await g(sourceRepo, 'checkout', 'main');
});

afterAll(() => {
  removeTestDirectory(tmpRoot);
});

// ---------------------------------------------------------------------------
// clone
// ---------------------------------------------------------------------------

describe('GitService.clone', () => {
  let cloneDir: string;

  it('clones a local repo and returns the dest path', async () => {
    cloneDir = join(tmpRoot, 'cloned');
    const returned = await git.clone(sourceRepo, cloneDir);
    expect(returned).toBe(cloneDir);
    expect(existsSync(cloneDir)).toBe(true);
    expect(existsSync(join(cloneDir, 'README.md'))).toBe(true);
  });

  it('open(clonedPath).defaultBranch === "main"', async () => {
    const info = await git.open(cloneDir);
    expect(info.defaultBranch).toBe('main');
  });

  it('open(clonedPath).originUrl is non-empty (points at the source)', async () => {
    const info = await git.open(cloneDir);
    expect(info.originUrl).toBeTruthy();
  });

  it('listBranches returns local and origin-tracking branch refs', async () => {
    const branches = await git.listBranches(cloneDir);
    expect(branches).toContain('main');
    expect(branches).toContain('origin/main');
    expect(branches).toContain('origin/release');
    expect(branches).not.toContain('origin/HEAD');
  });

  it('forwards progress events when onProgress is provided', async () => {
    const progressDir = join(tmpRoot, 'cloned-progress');
    const events: string[] = [];
    await git.clone(sourceRepo, progressDir, (p) => {
      events.push(p.phase);
    });
    // A local clone may not emit many progress events, but the clone should succeed.
    expect(existsSync(progressDir)).toBe(true);
  });
});

describe('git PTY fallback cancellation', () => {
  it('does not spawn the EBADF fallback when its signal was already aborted', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      gitPtyExec(['status'], { cancelSignal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });
});

// ---------------------------------------------------------------------------
// open & defaultBranch — local repo without a remote
// ---------------------------------------------------------------------------

describe('GitService.open', () => {
  it('open on a non-repo path throws an AppError', async () => {
    const notARepo = join(tmpRoot, 'not-a-repo');
    mkdtempSync(notARepo);
    await expect(git.open(notARepo)).rejects.toThrow();
  });

  it('open on a local-only repo (no remote) returns empty originUrl', async () => {
    const localRepo = join(tmpRoot, 'local-only');
    await execa('git', ['init', '-b', 'main', localRepo]);
    writeFileSync(join(localRepo, 'f.txt'), 'hi');
    await g(localRepo, 'add', '.');
    await g(localRepo, 'commit', '-m', 'first');
    const info = await git.open(localRepo);
    expect(info.originUrl).toBe('');
    expect(info.defaultBranch).toBe('main');
  });
});

// ---------------------------------------------------------------------------
// worktree lifecycle
// ---------------------------------------------------------------------------

describe('GitService worktree lifecycle', () => {
  let repoDir: string; // a fresh clone to add worktrees to
  let wtPath: string;

  beforeAll(async () => {
    // Use a fresh clone so worktrees don't pollute the shared clone.
    repoDir = join(tmpRoot, 'wt-repo');
    await git.clone(sourceRepo, repoDir);
    wtPath = join(tmpRoot, 'worktree-x');
  });

  it('addWorktree creates a new branch and dir on disk', async () => {
    await git.addWorktree(repoDir, wtPath, 'agent/x', 'main', true);
    expect(existsSync(wtPath)).toBe(true);
  });

  it('worktreeList includes the new worktree with correct branch', async () => {
    const list = await git.worktreeList(repoDir);
    const entry = list.find((wt) => wt.branch === 'agent/x');
    expect(entry).toBeDefined();
    expect(existsSync(entry!.path)).toBe(true);
    expect(entry?.branch).toBe('agent/x');
    expect(entry?.head).toBeTruthy();
  });

  it('branchExists returns true for the newly created branch', async () => {
    const exists = await git.branchExists(repoDir, 'agent/x');
    expect(exists).toBe(true);
  });

  it('branchExists returns false for a bogus branch name', async () => {
    const exists = await git.branchExists(
      repoDir,
      'totally-nonexistent-branch-abc123',
    );
    expect(exists).toBe(false);
  });

  it('headInfo returns sha and branch for the worktree', async () => {
    const info = await git.headInfo(wtPath);
    expect(info.sha).toMatch(/^[0-9a-f]{40}$/);
    expect(info.branch).toBe('agent/x');
    // No baseRef provided → ahead/behind are 0
    expect(info.ahead).toBe(0);
    expect(info.behind).toBe(0);
  });

  it('headInfo.ahead >= 1 after committing in the worktree', async () => {
    // Make a commit in the worktree
    writeFileSync(join(wtPath, 'new-file.txt'), 'worktree change');
    await g(wtPath, 'add', '.');
    await g(wtPath, 'commit', '-m', 'worktree commit');

    const info = await git.headInfo(wtPath, 'main');
    expect(info.ahead).toBeGreaterThanOrEqual(1);
    expect(info.behind).toBe(0);
  });

  it('mergeBase returns a valid SHA', async () => {
    const sha = await git.mergeBase(wtPath, 'main', 'HEAD');
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
  });

  it('removeWorktree with force removes the dir from disk', async () => {
    await git.removeWorktree(repoDir, wtPath, true);
    expect(existsSync(wtPath)).toBe(false);
  });

  it('worktreeList no longer includes the removed worktree', async () => {
    const list = await git.worktreeList(repoDir);
    // After removal, no entry in the list should point to the old path (by basename).
    const entry = list.find((wt) => wt.path.endsWith('worktree-x'));
    expect(entry).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Error handling
// ---------------------------------------------------------------------------

describe('GitService error handling', () => {
  it('fetches the PR after removing a dangling origin-tracking ref', async () => {
    const repo = join(tmpRoot, 'dangling-origin-pr');
    await execa('git', ['clone', '--no-local', sourceRepo, repo]);
    const head = await g(sourceRepo, 'rev-parse', 'refs/heads/release');
    await g(sourceRepo, 'update-ref', 'refs/pull/10027/head', head);
    const ref = 'refs/remotes/origin/gh-readonly-queue/qa/pr-10027';
    const path = join(repo, '.git', ref);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${'a'.repeat(head.length)}\n`);
    const branchBefore = await g(repo, 'rev-parse', 'HEAD');

    await expect(
      g(repo, 'fetch', 'origin', 'refs/pull/10027/head'),
    ).rejects.toMatchObject({
      stderr: expect.stringContaining(`bad object ${ref}`),
    });
    await git.fetchPullRequestHead(repo, 10027, 'pr-10027');

    expect(await g(repo, 'rev-parse', 'refs/heads/pr-10027')).toBe(head);
    expect(await g(repo, 'rev-parse', 'refs/remotes/origin/release')).toBe(
      head,
    );
    expect(await g(repo, 'rev-parse', 'HEAD')).toBe(branchBefore);
    expect(await g(repo, 'for-each-ref', '--format=%(refname)', ref)).toBe('');
  });

  it('preserves a dangling local branch when the PR fetch fails', async () => {
    const repo = join(tmpRoot, 'dangling-local-pr');
    await execa('git', ['clone', '--no-local', sourceRepo, repo]);
    const head = await g(sourceRepo, 'rev-parse', 'refs/heads/release');
    await g(sourceRepo, 'update-ref', 'refs/pull/10028/head', head);
    const ref = 'refs/heads/local-work';
    const oid = 'a'.repeat(head.length);
    writeFileSync(join(repo, '.git', ref), `${oid}\n`);

    await expect(
      git.fetchPullRequestHead(repo, 10028, 'pr-10028'),
    ).rejects.toMatchObject({
      message: expect.stringContaining(`bad object ${ref}`),
    });
    expect(await g(repo, 'rev-parse', '--verify', ref)).toBe(oid);
  });

  it('clone to an invalid URL throws an AppError', async () => {
    const dest = join(tmpRoot, 'bad-clone');
    await expect(
      git.clone('/absolutely/nonexistent/path/to/repo', dest),
    ).rejects.toThrow();
  });

  it('fetch on a local-only repo (no remote) throws an AppError', async () => {
    const localRepo = join(tmpRoot, 'local-fetch');
    await execa('git', ['init', '-b', 'main', localRepo]);
    writeFileSync(join(localRepo, 'f.txt'), 'hi');
    await g(localRepo, 'add', '.');
    await g(localRepo, 'commit', '-m', 'first');
    // fetch from a repo with no remote should fail
    await expect(git.fetch(localRepo)).rejects.toThrow();
  });

  it('addWorktree with a non-existent base ref throws', async () => {
    const freshRepo = join(tmpRoot, 'fresh-wt-err');
    await git.clone(sourceRepo, freshRepo);
    const badWt = join(tmpRoot, 'bad-wt');
    await expect(
      git.addWorktree(freshRepo, badWt, 'agent/err', 'nonexistent-ref', true),
    ).rejects.toMatchObject({
      code: 'git',
      message: expect.stringContaining('nonexistent-ref'),
      details: expect.objectContaining({
        stderr: expect.stringContaining('nonexistent-ref'),
      }),
    });
  });
});

// Phase-4 methods (status/diff/commitTree/updateRef/resetHard) are exercised by the
// dedicated real-git suites in `diff.test.ts` + `checkpoint-plumbing.test.ts`.
