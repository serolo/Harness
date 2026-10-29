// Integration coverage for the interactive Git workbench. Real repositories are used so
// index/worktree separation, staged-only commits, and untracked-file stashing are proven
// against Git rather than mocked command output.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execa } from 'execa';
import type { Workspace } from '@shared/models';
import { DiffService } from '../diff';
import { removeTestDirectory } from '../test-utils';
import { GitService } from './index';

const git = new GitService();

async function g(cwd: string, ...args: string[]): Promise<string> {
  const result = await execa(
    'git',
    ['-c', 'user.email=t@t.t', '-c', 'user.name=test', ...args],
    { cwd },
  );
  return result.stdout.trim();
}

describe('GitService workbench operations', () => {
  let root: string;
  let repo: string;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'git-workbench-test-'));
    repo = join(root, 'repo');
    await execa('git', ['init', '-b', 'main', repo]);
    writeFileSync(join(repo, 'staged.txt'), 'before staged\n');
    writeFileSync(join(repo, 'unstaged.txt'), 'before unstaged\n');
    await g(repo, 'add', '.');
    await g(repo, 'commit', '-m', 'base');

    writeFileSync(join(repo, 'staged.txt'), 'after staged\n');
    await g(repo, 'add', 'staged.txt');
    writeFileSync(join(repo, 'unstaged.txt'), 'after unstaged\n');
    writeFileSync(join(repo, 'untracked.txt'), 'brand new\n');
  });

  afterEach(() => removeTestDirectory(root));

  it('reports staged and unstaged files separately with line stats', async () => {
    const changes = await git.workingChanges(repo);

    expect(changes.staged).toEqual([
      expect.objectContaining({
        path: 'staged.txt',
        change: 'modified',
        additions: 1,
        deletions: 1,
      }),
    ]);
    expect(changes.unstaged).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: 'unstaged.txt', change: 'modified' }),
        expect.objectContaining({ path: 'untracked.txt', change: 'added' }),
      ]),
    );
  });

  it('loads index-aware content for partially staged and untracked files', async () => {
    const diff = new DiffService({
      git,
      getWorkspace: async () =>
        ({
          id: 'ws1',
          worktreePath: repo,
          baseBranch: 'main',
        }) as Workspace,
      emit: () => {},
      comments: {} as never,
    });

    writeFileSync(join(repo, 'staged.txt'), 'after staged\nworking only\n');

    await expect(
      diff.workingFileDiff('ws1', 'staged.txt', 'staged'),
    ).resolves.toMatchObject({
      oldContent: 'before staged\n',
      newContent: 'after staged\n',
    });
    await expect(
      diff.workingFileDiff('ws1', 'staged.txt', 'unstaged'),
    ).resolves.toMatchObject({
      oldContent: 'after staged\n',
      newContent: 'after staged\nworking only\n',
    });
    await expect(
      diff.workingFileDiff('ws1', 'untracked.txt', 'unstaged'),
    ).resolves.toMatchObject({
      oldContent: '',
      newContent: 'brand new\n',
    });
  });

  it('does not follow an untracked symlink when loading its worktree content', async () => {
    const diff = new DiffService({
      git,
      getWorkspace: async () =>
        ({
          id: 'ws1',
          worktreePath: repo,
          baseBranch: 'main',
        }) as Workspace,
      emit: () => {},
      comments: {} as never,
    });
    writeFileSync(join(root, 'outside-secret.txt'), 'outside secret\n');
    symlinkSync('../outside-secret.txt', join(repo, 'link.txt'));

    const file = await diff.workingFileDiff('ws1', 'link.txt', 'unstaged');

    expect(file.newContent).toBe('../outside-secret.txt');
    expect(file.newContent).not.toContain('outside secret');
  });

  it('stages and unstages only the selected path', async () => {
    await git.stage(repo, ['unstaged.txt']);
    let changes = await git.workingChanges(repo);
    expect(changes.staged.map((file) => file.path)).toEqual([
      'staged.txt',
      'unstaged.txt',
    ]);
    expect(changes.unstaged.map((file) => file.path)).toContain(
      'untracked.txt',
    );

    await git.unstage(repo, ['unstaged.txt']);
    changes = await git.workingChanges(repo);
    expect(changes.staged.map((file) => file.path)).toEqual(['staged.txt']);
    expect(changes.unstaged.map((file) => file.path)).toContain('unstaged.txt');
  });

  it('commits only the index and leaves unstaged work in place', async () => {
    const { sha } = await git.commitStaged(
      repo,
      'Workbench subject\n\nWorkbench description',
    );

    expect(sha).toBe(await g(repo, 'rev-parse', 'HEAD'));
    expect(await g(repo, 'show', '--format=', '--name-only', 'HEAD')).toBe(
      'staged.txt',
    );
    expect(await g(repo, 'log', '-1', '--format=%B')).toBe(
      'Workbench subject\n\nWorkbench description',
    );
    const changes = await git.workingChanges(repo);
    expect(changes.staged).toHaveLength(0);
    expect(changes.unstaged.map((file) => file.path)).toEqual(
      expect.arrayContaining(['unstaged.txt', 'untracked.txt']),
    );
  });

  it('lists and pops a stash while restoring tracked, staged, and untracked changes', async () => {
    await git.stash(repo);

    let changes = await git.workingChanges(repo);
    expect(changes.staged).toHaveLength(0);
    expect(changes.unstaged).toHaveLength(0);

    const stashes = await git.listStashes(repo);
    expect(stashes).toEqual([
      expect.objectContaining({
        ref: 'stash@{0}',
        message: expect.stringContaining('Harness workbench stash'),
      }),
    ]);
    expect(stashes[0]?.createdAt).toBeGreaterThan(0);

    await git.popStash(repo, stashes[0]!.ref);

    expect(await git.listStashes(repo)).toEqual([]);
    changes = await git.workingChanges(repo);
    expect(changes.staged.map((file) => file.path)).toContain('staged.txt');
    expect(changes.unstaged.map((file) => file.path)).toEqual(
      expect.arrayContaining(['unstaged.txt', 'untracked.txt']),
    );
  });

  it('applies a stash without deleting it when retention is requested', async () => {
    await git.stash(repo);
    const [stash] = await git.listStashes(repo);

    await git.applyStash(repo, stash!.ref, false);

    expect(await git.listStashes(repo)).toEqual([
      expect.objectContaining({ ref: stash!.ref }),
    ]);
    const changes = await git.workingChanges(repo);
    expect(changes.staged.map((file) => file.path)).toContain('staged.txt');
    expect(changes.unstaged.map((file) => file.path)).toEqual(
      expect.arrayContaining(['unstaged.txt', 'untracked.txt']),
    );
  });

  it('retains a stash when delete-after-apply encounters a conflict', async () => {
    await git.stash(repo);
    const [stash] = await git.listStashes(repo);
    writeFileSync(join(repo, 'untracked.txt'), 'conflicting local file\n');

    await expect(git.applyStash(repo, stash!.ref, true)).rejects.toBeDefined();

    expect(await git.listStashes(repo)).toEqual([
      expect.objectContaining({ ref: stash!.ref }),
    ]);
  });

  it('rejects a stash reference that is not in the current stash stack', async () => {
    await git.stash(repo);

    await expect(git.popStash(repo, 'stash@{99}')).rejects.toMatchObject({
      code: 'invalid_input',
      message: 'unknown stash reference',
    });
  });
});
