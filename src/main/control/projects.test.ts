import { existsSync, mkdtempSync, realpathSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execa } from 'execa';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppContext } from '../context';
import { openDb, type AppDatabase } from '../db';
import { ProjectsRepo } from '../db/repos/projects';
import { GitService } from '../git';
import { rootDirectory, setUserDataRoot } from '../paths';
import { removeTestDirectory } from '../test-utils';
import { controlProjects } from './projects';

describe.skipIf(process.platform === 'win32')('CLI project operations', () => {
  let root: string;
  let temp: string;
  let db: AppDatabase;
  let repo: ProjectsRepo;
  let commands: ReturnType<typeof controlProjects>;
  const changed = vi.fn();
  const check = vi.fn();
  const clone = vi.fn(async () => {
    throw new Error('Unexpected network access');
  });
  async function init(path: string) {
    await execa('git', ['init', '-b', 'main', path]);
    await execa('git', [
      '-C',
      path,
      '-c',
      'user.name=Harness',
      '-c',
      'user.email=test@example.invalid',
      '-c',
      'core.hooksPath=/dev/null',
      'commit',
      '--allow-empty',
      '--no-gpg-sign',
      '-m',
      'fixture',
    ]);
  }
  beforeEach(() => {
    temp = mkdtempSync(join(tmpdir(), 'harness-cli-test-'));
    root = realpathSync(temp);
    setUserDataRoot(root);
    db = openDb(join(root, 'projects.db'));
    repo = new ProjectsRepo(db);
    const git = new GitService();
    git.clone = clone;
    commands = controlProjects(
      { db, git } as AppContext,
      async (id, assertActive) => {
        assertActive();
        await repo.archive(id);
      },
      async (_repo, name) => name,
      changed,
    );
  });
  afterEach(async () => {
    await db.destroy();
    setUserDataRoot(undefined);
    removeTestDirectory(temp);
    vi.clearAllMocks();
  });

  it('adds a Git repository once, scopes metadata and hides the archived project without deleting its checkout', async () => {
    const path = join(root, 'sample');
    await init(path);
    const lookup = vi.spyOn(GitService.prototype, 'defaultBranch');
    const first = await commands('project.add', { path }, [], check);
    expect(lookup).not.toHaveBeenCalled();
    lookup.mockRestore();
    expect(first).toEqual({ name: 'sample', projectId: expect.any(String) });
    await expect(commands('project.add', { path }, [], check)).rejects.toThrow(
      'not_found',
    );
    expect(changed).toHaveBeenCalledTimes(1);
    const rows = await repo.list();
    expect(rows).toHaveLength(1);
    const projectId = rows[0]!.id;
    expect(await commands('project.add', { path }, [projectId], check)).toEqual(
      first,
    );
    expect(await commands('project.list', {}, [], check)).toEqual({
      projects: [],
    });
    await expect(
      commands('project.get', { projectId }, [], check),
    ).rejects.toThrow('not_found');
    expect(await commands('project.list', {}, [projectId], check)).toEqual({
      projects: [first],
    });
    expect(
      await commands('project.get', { projectId }, [projectId], check),
    ).toEqual(first);
    expect(
      await commands('project.remove', { projectId }, [projectId], check),
    ).toEqual(first);
    expect(await repo.list()).toEqual([]);
    expect(changed).toHaveBeenCalledTimes(2);
    expect(existsSync(join(path, '.git'))).toBe(true);
  });

  it('denies traversal, linked repositories and revocation before registration', async () => {
    const path = join(root, 'sample');
    await init(path);
    const alias = join(root, 'link');
    symlinkSync(path, alias);
    for (const invalid of ['relative', alias, root + '/sample/../sample']) {
      await expect(
        commands('project.add', { path: invalid }, [], check),
      ).rejects.toThrow('invalid_input');
    }
    await expect(
      commands('project.add', { path }, [], () => {
        throw new Error('revoked');
      }),
    ).rejects.toThrow('revoked');
    expect(await repo.list()).toEqual([]);
    expect(changed).not.toHaveBeenCalled();
  });

  it('refuses unsafe clone sources or destinations before touching Git', async () => {
    const path = join(rootDirectory(), 'projects', 'example');
    const url = 'https://github.com/owner/example';
    for (const params of [
      { path, url: 'https://alice@github.com/owner/example' },
      { path, url: 'file:///tmp/repo' },
      { path, url: 'ext::git' },
      { path: join(root, 'outside'), url },
      { path: path + '/../example', url },
      { path, url: 'https://github.com.example.org/owner/example' },
    ])
      await expect(
        commands('project.clone', params, [], check),
      ).rejects.toThrow('invalid_input');
    expect(clone).not.toHaveBeenCalled();
    expect(existsSync(path)).toBe(false);
    expect(changed).not.toHaveBeenCalled();
  });
});
