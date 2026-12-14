import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  symlink,
  realpath,
  lstat,
  rm,
} from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { execa } from 'execa';
import { EffectiveSettingsSchema } from '../settings/schema';
import { setUserDataRoot, workspaceReuseDir } from '../paths';
import {
  dependencyKey,
  prepareFolderReuse,
  saveDependencySnapshot,
  type FolderReuseContext,
} from './folderReuse';
import { inspectDependencies } from './dependencyProfile';

// A bounded Yarn CLI fixture: tests the real probing/NDJSON protocol without installing
// a package manager or reaching a registry. A separate real-Yarn smoke test covers installs.
const yarnCli = `const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
if (args[0] === '--version') console.log('4.9.2');
else if (args[0] === 'config') {
  const text = fs.readFileSync('.yarnrc.yml', 'utf8');
  console.log(JSON.stringify({key: 'nodeLinker', effective: text.includes('nodeLinker: pnp') ? 'pnp' : 'node-modules'}));
  console.log(JSON.stringify({key: 'cacheFolder', effective: path.join(process.cwd(), '.yarn/cache')}));
  console.log(JSON.stringify({key: 'packageExtensions', valueDefinition: {}}));
  console.log(JSON.stringify({key: 'progressBarStyle', type: 'STRING'}));
} else if (args[0] === 'workspaces') {
  const manifest = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  for (const location of ['.', ...manifest.workspaces]) console.log(JSON.stringify({location}));
} else process.exit(1);
`;
let root: string;
let context: FolderReuseContext;
let messages: string[];
async function file(
  base: string,
  path: string,
  content: string,
): Promise<void> {
  await mkdir(dirname(join(base, path)), { recursive: true });
  await writeFile(join(base, path), content);
}
async function project(path: string, label: string): Promise<void> {
  await mkdir(path);
  await execa('git', ['init', path]);
  await file(
    path,
    'package.json',
    JSON.stringify({
      name: '@fixture/root',
      private: true,
      packageManager: 'yarn@4.9.2',
      workspaces: ['apps/api', 'libs/shared'],
    }),
  );
  await file(path, 'yarn.lock', '__metadata:\n  version: 8\n');
  await file(
    path,
    '.yarnrc.yml',
    'nodeLinker: node-modules\nyarnPath: .yarn/releases/yarn.cjs\n',
  );
  await file(path, '.yarn/releases/yarn.cjs', yarnCli);
  await file(
    path,
    'apps/api/package.json',
    JSON.stringify({
      name: '@fixture/api',
      dependencies: { '@fixture/shared': 'workspace:*' },
    }),
  );
  await file(
    path,
    'libs/shared/package.json',
    JSON.stringify({
      name: '@fixture/shared',
      main: 'index.js',
      bin: { shared: 'bin/cli.js' },
    }),
  );
  await file(
    path,
    'libs/shared/index.js',
    `module.exports = ${JSON.stringify(label)};`,
  );
  await file(
    path,
    'libs/shared/bin/cli.js',
    `console.log(${JSON.stringify(label)});`,
  );
}
async function link(
  base: string,
  path: string,
  target: string,
  kind: 'dir' | 'file' = 'dir',
): Promise<void> {
  await mkdir(dirname(join(base, path)), { recursive: true });
  await symlink(
    relative(dirname(join(base, path)), join(base, target)),
    join(base, path),
    kind,
  );
}
async function installed(): Promise<void> {
  const base = context.worktreePath;
  await file(
    base,
    'node_modules/dependency/index.js',
    'module.exports = "root version";',
  );
  await file(
    base,
    'node_modules/.yarn-state.yml',
    '__metadata:\n  version: 1\n  nmMode: classic\n',
  );
  await file(
    base,
    'apps/api/node_modules/dependency/index.js',
    'module.exports = "nested version";',
  );
  await link(base, 'node_modules/@fixture/shared', 'libs/shared');
  await link(base, 'node_modules/@fixture/root', '.');
  await link(
    base,
    'node_modules/.bin/shared',
    'libs/shared/bin/cli.js',
    'file',
  );
  await link(base, 'apps/api/node_modules/@fixture/shared', 'libs/shared');
  await link(
    base,
    'apps/api/node_modules/.bin/root-dep',
    'node_modules/dependency/index.js',
    'file',
  );
}
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'harness-yarn-reuse-'));
  setUserDataRoot(join(root, 'data'));
  await project(join(root, 'source'), 'source');
  await project(join(root, 'target'), 'target');
  messages = [];
  context = {
    repoPath: join(root, 'target'),
    worktreePath: join(root, 'source'),
    directoryName: 'example',
    settings: EffectiveSettingsSchema.parse({
      workspace: { reuseFolders: [{ path: 'node_modules', mode: 'clone' }] },
    }),
    onLog: (message) => messages.push(message),
  };
});
afterEach(async () => {
  setUserDataRoot(undefined);
  await rm(root, { recursive: true, force: true });
});
function targetContext(): FolderReuseContext {
  return {
    ...context,
    repoPath: join(root, 'source'),
    worktreePath: join(root, 'target'),
  };
}

describe('Yarn monorepo reuse', () => {
  it('restores root/nested modules and points workspace packages and bins at the new checkout', async () => {
    const key = await dependencyKey(context);
    expect(key).toMatch(/^[a-f0-9]{64}$/);
    expect(await dependencyKey(targetContext())).toBe(key);
    await installed();
    await saveDependencySnapshot(context, key);
    const cache = join(workspaceReuseDir('example'), 'current');
    expect(await readFile(join(cache, 'key'), 'utf8')).toBe(key);
    const result = await prepareFolderReuse(targetContext());
    expect(result.reused).toEqual(['node_modules', 'apps/api/node_modules']);
    const target = join(root, 'target');
    expect(await realpath(join(target, 'node_modules/@fixture/shared'))).toBe(
      await realpath(join(target, 'libs/shared')),
    );
    expect(await realpath(join(target, 'node_modules/@fixture/root'))).toBe(
      await realpath(target),
    );
    expect(
      await realpath(join(target, 'apps/api/node_modules/@fixture/shared')),
    ).toBe(await realpath(join(target, 'libs/shared')));
    expect(
      await realpath(join(target, 'apps/api/node_modules/.bin/root-dep')),
    ).toBe(await realpath(join(target, 'node_modules/dependency/index.js')));
    expect(
      (await execa('node', [join(target, 'node_modules/.bin/shared')])).stdout,
    ).toBe('target');
    expect(
      (
        await execa('node', ['-p', 'require("@fixture/shared")'], {
          cwd: target,
        })
      ).stdout,
    ).toBe('target');
    expect(
      await readFile(
        join(target, 'apps/api/node_modules/dependency/index.js'),
        'utf8',
      ),
    ).toContain('nested version');
    await writeFile(
      join(target, 'node_modules/dependency/index.js'),
      'changed',
    );
    expect(
      await readFile(join(cache, 'node_modules/dependency/index.js'), 'utf8'),
    ).toContain('root version');
    expect(
      await readFile(
        join(context.worktreePath, 'node_modules/dependency/index.js'),
        'utf8',
      ),
    ).toContain('root version');
    expect(
      await readFile(join(target, 'node_modules/.yarn-state.yml'), 'utf8'),
    ).toContain('nmMode: classic');
  }, 20_000);

  it('invalidates on workspace manifests, lockfile, configuration, runtime and patches', async () => {
    const key = await dependencyKey(context);
    expect(
      await dependencyKey({
        ...context,
        settings: {
          ...context.settings,
          env: { NODE_OPTIONS: '--no-warnings' },
        },
      }),
    ).not.toBe(key);
    const changes = [
      [
        'libs/shared/package.json',
        '{"name":"@fixture/shared","version":"2.0.0"}',
      ],
      ['yarn.lock', '__metadata:\n  version: 9\n'],
      [
        '.yarnrc.yml',
        'nodeLinker: node-modules\nyarnPath: .yarn/releases/yarn.cjs\nnmHoistingLimits: workspaces\n',
      ],
      ['.yarn/patches/fix.patch', 'patch content'],
    ];
    for (const [path, content] of changes) {
      const previous = await dependencyKey(context);
      await file(context.worktreePath, path!, content!);
      expect(await dependencyKey(context)).not.toBe(previous);
    }
  }, 20_000);

  it('preserves existing nested dependencies and refuses linked destination workspace directories', async () => {
    await installed();
    await saveDependencySnapshot(context, await dependencyKey(context));
    const target = join(root, 'target');
    await file(target, 'apps/api/node_modules/preserved.txt', 'keep');
    expect((await prepareFolderReuse(targetContext())).reused).toEqual([]);
    expect(
      await readFile(
        join(target, 'apps/api/node_modules/preserved.txt'),
        'utf8',
      ),
    ).toBe('keep');
    await expect(lstat(join(target, 'node_modules'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await rm(join(target, 'libs/shared'), { recursive: true });
    await symlink(
      join(root, 'source/libs/shared'),
      join(target, 'libs/shared'),
      'dir',
    );
    const inspection = await inspectDependencies(targetContext());
    expect(inspection).toEqual({
      reason: 'workspace paths cannot contain symbolic links',
    });
  }, 20_000);

  it('rolls back root dependencies when a later cached workspace directory is unsafe', async () => {
    await installed();
    await saveDependencySnapshot(context, await dependencyKey(context));
    const cache = join(workspaceReuseDir('example'), 'current');
    await symlink(
      join(root, 'outside'),
      join(cache, 'apps/api/node_modules/escape'),
      'dir',
    );
    expect((await prepareFolderReuse(targetContext())).reused).toEqual([]);
    await expect(
      lstat(join(root, 'target/node_modules')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(
      lstat(join(root, 'target/apps/api/node_modules')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  }, 20_000);

  it('rejects arbitrary links to source files that are not declared workspace bins', async () => {
    await installed();
    await file(
      context.worktreePath,
      'libs/shared/private.txt',
      'must not be cached',
    );
    await link(
      context.worktreePath,
      'node_modules/secret',
      'libs/shared/private.txt',
      'file',
    );
    await saveDependencySnapshot(context, await dependencyKey(context));
    await expect(
      lstat(join(workspaceReuseDir('example'), 'current')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  }, 20_000);

  it('explains PnP and malformed workspace paths instead of a generic fallback', async () => {
    await file(
      context.worktreePath,
      '.yarnrc.yml',
      'nodeLinker: pnp\nyarnPath: .yarn/releases/yarn.cjs\n',
    );
    expect((await prepareFolderReuse(context)).reused).toEqual([]);
    expect(messages.join('')).toContain(
      'Yarn must use nodeLinker: node-modules',
    );
    await file(
      context.worktreePath,
      '.yarnrc.yml',
      'nodeLinker: node-modules\nyarnPath: .yarn/releases/yarn.cjs\n',
    );
    await file(
      context.worktreePath,
      'package.json',
      '{"packageManager":"yarn@4.9.2","workspaces":["../outside"]}',
    );
    expect(await inspectDependencies(context)).toEqual({
      reason: 'Yarn returned a workspace outside the checkout',
    });
  }, 15_000);
});
