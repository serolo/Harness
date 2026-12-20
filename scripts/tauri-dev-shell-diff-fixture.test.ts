import { execFileSync } from 'node:child_process';
import {
  mkdtemp,
  mkdir,
  readFile,
  realpath,
  symlink,
  rename,
  writeFile,
  appendFile,
  unlink,
  link,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { removeTestDirectory } from '../src/main/test-utils';
import {
  seedDiffFixture,
  sealDiffFixture,
} from './tauri-dev-shell-diff-fixture.mjs';

describe.runIf(process.platform === 'darwin')('sealed Git review seed', () => {
  const branch = 'feature/tauri-dev-shell';
  let temporary: string, root: string, repo: string, tree: string;
  beforeEach(async () => {
    temporary = await mkdtemp(join(tmpdir(), 'tauri-seed-diff-'));
    root = await realpath(temporary);
    repo = join(root, 'repository');
    tree = join(root, 'managed-worktrees', 'development');
    await mkdir(repo, { mode: 0o700 });
    await mkdir(join(root, 'managed-worktrees'), { mode: 0o700 });
  });
  afterEach(() => removeTestDirectory(temporary));
  it('creates isolated tracking branches without a remote, distinct comparisons and partial edits', async () => {
    await seedDiffFixture(repo, tree, branch);
    const git = (...args: string[]) =>
      execFileSync('/usr/bin/git', ['-C', tree, ...args], {
        encoding: 'utf8',
        env: {
          PATH: '/usr/bin:/bin',
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_OPTIONAL_LOCKS: '0',
          GIT_ALLOW_PROTOCOL: '',
        },
      });
    expect(git('remote')).toEqual('');
    expect(git('branch', '--show-current')).toEqual(branch + '\n');
    expect(git('rev-list', '--left-right', '--count', 'main...HEAD')).toBe(
      '1\t3\n',
    );
    expect(git('rev-list', '--left-right', '--count', 'milestone...HEAD')).toBe(
      '0\t2\n',
    );
    expect(git('diff', '--name-only', 'HEAD^', 'HEAD')).toBe('');
    expect(git('show', 'HEAD:partial.txt')).toEqual('One\nTwo\n');
    expect(git('show', ':partial.txt')).toEqual('Staged\nTwo\n');
    expect(await readFile(join(tree, 'partial.txt'), 'utf8')).toEqual(
      'Staged\nUnstaged',
    );
    expect((await readFile(join(tree, 'large.txt'))).length).toBe(65537);
    expect(git('status', '--short')).toContain('東京.txt');
    await expect(seedDiffFixture(repo, tree, branch)).rejects.toThrow();
  }, 15000);
  it('pins bytes and identities and refuses links, marker replay and Git config drift', async () => {
    await seedDiffFixture(repo, tree, branch);
    const runtimeProfileRoot = join(root, 'runtime-profile');
    const controlRoot = join(root, 'control');
    await mkdir(runtimeProfileRoot, { mode: 0o700 });
    await mkdir(controlRoot, { mode: 0o700 });
    const db = join(runtimeProfileRoot, 'app.db');
    await writeFile(db, 'fixture', { mode: 0o600 });
    const paths = {
      repositoryRoot: repo,
      worktreeRoot: tree,
      runtimeProfileRoot,
      controlRoot,
    };
    const seal = await sealDiffFixture(paths);
    expect(await seal.unchanged()).toBe(true);
    await expect(sealDiffFixture(paths)).rejects.toThrow();
    await writeFile(db, 'changed');
    expect(await seal.unchanged()).toBe(false);
    await writeFile(db, 'fixture');
    const story = join(tree, 'story.txt');
    const original = join(root, 'original');
    await rename(story, original);
    await symlink(original, story);
    await expect(seal.unchanged()).rejects.toThrow();
    await unlink(story);
    await link(original, story);
    await expect(seal.unchanged()).rejects.toThrow();
    await unlink(story);
    await writeFile(story, await readFile(original), { mode: 0o600 });
    expect(await seal.unchanged()).toBe(false);
    await appendFile(
      join(repo, '.git', 'config'),
      '[filter "foreign"]\n\tclean = false\n',
    );
    await expect(seal.unchanged()).rejects.toThrow();
  }, 15000);
  it('detects a transient checkout replacement even after restoring the original file', async () => {
    await seedDiffFixture(repo, tree, branch);
    const runtimeProfileRoot = join(root, 'runtime-profile');
    const controlRoot = join(root, 'control');
    await mkdir(runtimeProfileRoot, { mode: 0o700 });
    await mkdir(controlRoot, { mode: 0o700 });
    await writeFile(join(runtimeProfileRoot, 'app.db'), 'fixture', {
      mode: 0o600,
    });
    const seal = await sealDiffFixture({
      repositoryRoot: repo,
      worktreeRoot: tree,
      runtimeProfileRoot,
      controlRoot,
    });
    const story = join(tree, 'story.txt');
    const original = join(root, 'original');
    const bytes = await readFile(story);
    await rename(story, original);
    await writeFile(story, 'altered', { mode: 0o600 });
    await rename(original, story);
    expect(await readFile(story)).toEqual(bytes);
    expect(await seal.unchanged()).toBe(false);
  }, 15000);

  it('refuses foreign paths, alternate branch options and nonempty managed roots', async () => {
    await expect(
      seedDiffFixture(repo, join(root, 'elsewhere'), branch),
    ).rejects.toThrow();
    await expect(seedDiffFixture(repo, tree, '--help')).rejects.toThrow();
    await symlink(repo, tree);
    await expect(seedDiffFixture(repo, tree, branch)).rejects.toThrow();
    await expect(readFile(join(repo, '.git', 'HEAD'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });
});
