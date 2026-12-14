import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  lstat,
  symlink,
  rm,
} from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execa } from 'execa';
import {
  EffectiveSettingsSchema,
  workspaceReuseFoldersSchema,
} from '../settings/schema';
import { setUserDataRoot, workspaceReuseDir } from '../paths';
import {
  cloneFolder,
  dependencyKey,
  prepareFolderReuse,
  saveDependencySnapshot,
  type FolderReuseContext,
} from './folderReuse';

let root: string;
let context: FolderReuseContext;
let messages: string[];
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'folder-reuse-'));
  setUserDataRoot(join(root, 'data'));
  const repoPath = join(root, 'repo');
  const worktreePath = join(root, 'worktree');
  for (const path of [repoPath, worktreePath]) {
    await mkdir(path);
    await execa('git', ['init', path]);
  }
  messages = [];
  context = {
    repoPath,
    worktreePath,
    directoryName: 'example',
    settings: EffectiveSettingsSchema.parse({}),
    onLog: (message) => messages.push(message),
  };
});
afterEach(async () => {
  setUserDataRoot(undefined);
  await rm(root, { recursive: true, force: true });
});

async function folder(path: string, contents = 'original'): Promise<void> {
  await mkdir(path, { recursive: true });
  await writeFile(join(path, 'data.txt'), contents);
}

async function npmProject(): Promise<void> {
  await writeFile(
    join(context.worktreePath, 'package.json'),
    JSON.stringify({ name: 'test', dependencies: {} }),
  );
  await writeFile(
    join(context.worktreePath, 'package-lock.json'),
    JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'test' } } }),
  );
  context.settings.workspace = {
    reuseFolders: [{ path: 'node_modules', mode: 'clone' }],
  };
}

describe('workspace folder settings', () => {
  it.each([
    '../outside',
    '/absolute',
    'a/../b',
    'a\\b',
    '.git',
    '.GIT/objects',
    '.harness',
    '',
    'a//b',
    'packages/a/node_modules',
    'node_modules/.cache',
  ])('rejects unsafe path %s', (path) => {
    expect(
      workspaceReuseFoldersSchema.safeParse([{ path, mode: 'clone' }]).success,
    ).toBe(false);
  });
  it('rejects overlapping paths and writable shared dependency installs', () => {
    expect(
      workspaceReuseFoldersSchema.safeParse([
        { path: 'assets', mode: 'clone' },
        { path: 'Assets/models', mode: 'symlink' },
      ]).success,
    ).toBe(false);
    expect(
      workspaceReuseFoldersSchema.safeParse([
        { path: 'node_modules', mode: 'symlink' },
      ]).success,
    ).toBe(false);
    expect(EffectiveSettingsSchema.parse({}).workspace).toBeUndefined();
  });
});

describe('folder reuse', () => {
  it('links a project folder and deleting the workspace preserves the source', async () => {
    await folder(join(context.repoPath, 'assets'));
    context.settings.workspace = {
      reuseFolders: [{ path: 'assets', mode: 'symlink' }],
    };
    expect((await prepareFolderReuse(context)).reused).toEqual(['assets']);
    expect(
      (await lstat(join(context.worktreePath, 'assets'))).isSymbolicLink(),
    ).toBe(true);
    await rm(context.worktreePath, { recursive: true });
    expect(
      await readFile(join(context.repoPath, 'assets/data.txt'), 'utf8'),
    ).toBe('original');
  });
  it('does not overwrite existing folders or dangling destination links', async () => {
    await folder(join(context.repoPath, 'assets'));
    await folder(join(context.worktreePath, 'assets'), 'keep');
    context.settings.workspace = {
      reuseFolders: [{ path: 'assets', mode: 'symlink' }],
    };
    expect((await prepareFolderReuse(context)).reused).toEqual([]);
    expect(
      await readFile(join(context.worktreePath, 'assets/data.txt'), 'utf8'),
    ).toBe('keep');
    await rm(join(context.worktreePath, 'assets'), { recursive: true });
    await symlink(
      join(root, 'missing'),
      join(context.worktreePath, 'assets'),
      'dir',
    );
    expect((await prepareFolderReuse(context)).reused).toEqual([]);
    expect(
      (await lstat(join(context.worktreePath, 'assets'))).isSymbolicLink(),
    ).toBe(true);
  });
  it('rejects tracked sources, including absent tracked destinations', async () => {
    await folder(join(context.repoPath, 'assets'));
    await execa('git', ['-C', context.repoPath, 'add', 'assets']);
    context.settings.workspace = {
      reuseFolders: [{ path: 'assets', mode: 'symlink' }],
    };
    expect((await prepareFolderReuse(context)).reused).toEqual([]);
    await execa('git', [
      '-C',
      context.repoPath,
      'rm',
      '--cached',
      '-r',
      'assets',
    ]);
    await folder(join(context.worktreePath, 'assets'));
    await execa('git', ['-C', context.worktreePath, 'add', 'assets']);
    await rm(join(context.worktreePath, 'assets'), { recursive: true });
    expect((await prepareFolderReuse(context)).reused).toEqual([]);
  });
  it('rejects source links and destination parent links escaping the checkout', async () => {
    await folder(join(root, 'outside'));
    await symlink(
      join(root, 'outside'),
      join(context.repoPath, 'assets'),
      'dir',
    );
    context.settings.workspace = {
      reuseFolders: [{ path: 'assets', mode: 'symlink' }],
    };
    expect((await prepareFolderReuse(context)).reused).toEqual([]);
    await symlink(
      join(root, 'outside'),
      join(context.worktreePath, 'nested'),
      'dir',
    );
    await folder(join(context.repoPath, 'nested/assets'));
    context.settings.workspace.reuseFolders = [
      { path: 'nested/assets', mode: 'clone' },
    ];
    expect((await prepareFolderReuse(context)).reused).toEqual([]);
    await expect(lstat(join(root, 'outside/assets'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });
  it('clones with isolated writes, preserves internal links and removes partial failures', async (test) => {
    const source = join(context.repoPath, 'assets');
    const destination = join(context.worktreePath, 'assets');
    await folder(source);
    await symlink('data.txt', join(source, 'alias'));
    try {
      await cloneFolder(source, destination);
    } catch (error) {
      if (
        ['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV'].includes(
          (error as NodeJS.ErrnoException).code ?? '',
        )
      ) {
        test.skip();
        return;
      }
      throw error;
    }
    await writeFile(join(destination, 'data.txt'), 'changed');
    expect(await readFile(join(source, 'data.txt'), 'utf8')).toBe('original');
    expect(await readFile(join(destination, 'alias'), 'utf8')).toBe('changed');
    await symlink(join(root, 'outside-secret'), join(source, 'escape'));
    await expect(
      cloneFolder(source, join(context.worktreePath, 'failed')),
    ).rejects.toThrow();
    await expect(
      lstat(join(context.worktreePath, 'failed')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(cloneFolder(source, destination)).rejects.toMatchObject({
      code: 'EEXIST',
    });
    expect(await readFile(join(destination, 'data.txt'), 'utf8')).toBe(
      'changed',
    );
  });
  it('does nothing for the project checkout itself or missing sources', async () => {
    context.settings.workspace = {
      reuseFolders: [{ path: 'assets', mode: 'symlink' }],
    };
    expect((await prepareFolderReuse(context)).reused).toEqual([]);
    expect(
      (await prepareFolderReuse({ ...context, worktreePath: context.repoPath }))
        .reused,
    ).toEqual([]);
  });
});

describe('dependency snapshots', () => {
  it('matches fingerprints, clones snapshots, and retains only the latest variant', async (test) => {
    await npmProject();
    const initial = await prepareFolderReuse(context);
    expect(initial.dependencyKey).toMatch(/^[a-f0-9]{64}$/);
    expect(initial.reused).toEqual([]);
    await folder(join(context.worktreePath, 'node_modules'));
    await saveDependencySnapshot(context, initial.dependencyKey);
    const cache = join(workspaceReuseDir(context.directoryName), 'current');
    if (process.platform !== 'darwin') {
      try {
        await cloneFolder(
          join(context.worktreePath, 'node_modules'),
          join(root, 'probe'),
        );
      } catch (error) {
        if (
          ['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV'].includes(
            (error as NodeJS.ErrnoException).code ?? '',
          )
        ) {
          test.skip();
          return;
        }
        throw error;
      }
    }
    expect(await lstat(cache)).toBeDefined();
    const nextWorkspace = join(root, 'second-worktree');
    await mkdir(nextWorkspace);
    await execa('git', ['init', nextWorkspace]);
    for (const name of ['package.json', 'package-lock.json']) {
      await writeFile(
        join(nextWorkspace, name),
        await readFile(join(context.worktreePath, name)),
      );
    }
    context = { ...context, worktreePath: nextWorkspace };
    expect((await prepareFolderReuse(context)).reused).toEqual([
      'node_modules',
    ]);
    await writeFile(
      join(context.worktreePath, 'node_modules/data.txt'),
      'workspace-only',
    );
    expect(await readFile(join(cache, 'node_modules/data.txt'), 'utf8')).toBe(
      'original',
    );
    context.settings.env = { NODE_OPTIONS: '--no-warnings' };
    const changed = await dependencyKey(context);
    expect(changed).not.toBe(initial.dependencyKey);
    await saveDependencySnapshot(context, changed);
    expect(await readFile(join(cache, 'key'), 'utf8')).toBe(changed);
    expect(await readFile(join(cache, 'node_modules/data.txt'), 'utf8')).toBe(
      'workspace-only',
    );
  }, 20_000);
  it('invalidates on lock/config changes and skips unsupported dependency layouts', async () => {
    await npmProject();
    const initial = await dependencyKey(context);
    await writeFile(
      join(context.worktreePath, '.npmrc'),
      'legacy-peer-deps=true\n',
    );
    expect(await dependencyKey(context)).not.toBe(initial);
    const configured = await dependencyKey(context);
    await writeFile(
      join(context.worktreePath, 'package-lock.json'),
      '{"lockfileVersion":3,"packages":{"":{"name":"changed"}}}',
    );
    expect(await dependencyKey(context)).not.toBe(configured);
    await writeFile(
      join(context.worktreePath, 'package.json'),
      '{"workspaces":["packages/*"]}',
    );
    expect(await dependencyKey(context)).toBeUndefined();
    await writeFile(join(context.worktreePath, 'package.json'), '{}');
    await writeFile(
      join(context.worktreePath, 'package-lock.json'),
      '{"lockfileVersion":3,"packages":{"node_modules/local":{"link":true}}}',
    );
    expect(await dependencyKey(context)).toBeUndefined();
  }, 15_000);
  it('does not seed changed inputs or follow a linked cache root', async () => {
    await npmProject();
    const initial = await dependencyKey(context);
    await folder(join(context.worktreePath, 'node_modules'));
    await writeFile(join(context.worktreePath, '.node-version'), '999');
    await saveDependencySnapshot(context, initial);
    await expect(
      lstat(join(workspaceReuseDir(context.directoryName), 'current')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
    await folder(join(root, 'outside'));
    await symlink(
      join(root, 'outside'),
      workspaceReuseDir(context.directoryName),
      'dir',
    );
    expect((await prepareFolderReuse(context)).reused).toEqual([]);
    expect(await readFile(join(root, 'outside/data.txt'), 'utf8')).toBe(
      'original',
    );
  }, 15_000);
});
