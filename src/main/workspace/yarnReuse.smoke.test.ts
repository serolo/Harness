import { it, expect } from 'vitest';
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  cp,
  rm,
  realpath,
} from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execa } from 'execa';
import { EffectiveSettingsSchema } from '../settings/schema';
import { setUserDataRoot, workspaceReuseDir } from '../paths';
import { inspectDependencies } from './dependencyProfile';
import {
  dependencyKey,
  prepareFolderReuse,
  saveDependencySnapshot,
} from './folderReuse';

// Optional offline integration test. Read a local project's pinned Yarn binary; all
// installations/copies run in a disposable fixture, never in the supplied project.
const smoke = process.env.HARNESS_YARN_SMOKE_PROJECT ? it : it.skip;

smoke(
  'read-only compatibility probe of the configured Yarn project',
  async () => {
    const path = process.env.HARNESS_YARN_SMOKE_PROJECT!;
    const result = await inspectDependencies({
      repoPath: path,
      worktreePath: path,
      directoryName: 'read-only',
      settings: EffectiveSettingsSchema.parse({}),
    });
    console.log(
      'Yarn project profile:',
      'profile' in result
        ? {
            manager: result.profile.manager,
            workspaces: result.profile.workspaces.length,
          }
        : result,
    );
    expect('profile' in result).toBe(true);
  },
  30000,
);

smoke(
  'real Yarn install, snapshot, restore and immutable install in a separate checkout',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'harness-real-yarn-'));
    const source = join(root, 'source');
    const target = join(root, 'target');
    setUserDataRoot(join(root, 'data'));
    const file = async (path: string, value: string) => {
      await mkdir(dirname(join(source, path)), { recursive: true });
      await writeFile(join(source, path), value);
    };
    try {
      const original = process.env.HARNESS_YARN_SMOKE_PROJECT!;
      const metadata = JSON.parse(
        await readFile(join(original, 'package.json'), 'utf8'),
      );
      const version = metadata.packageManager.split('@')[1];
      await file(
        'package.json',
        JSON.stringify({
          name: 'smoke',
          private: true,
          packageManager: metadata.packageManager,
          workspaces: ['packages/*'],
        }),
      );
      await file(
        '.yarnrc.yml',
        'nodeLinker: node-modules\nyarnPath: .yarn/releases/yarn.cjs\nenableGlobalCache: false\nnmHoistingLimits: workspaces\n',
      );
      await mkdir(join(source, '.yarn/releases'), { recursive: true });
      await cp(
        join(original, `.yarn/releases/yarn-${version}.cjs`),
        join(source, '.yarn/releases/yarn.cjs'),
      );
      await file(
        'packages/app/package.json',
        JSON.stringify({
          name: '@smoke/app',
          dependencies: { '@smoke/shared': 'workspace:*' },
        }),
      );
      await file(
        'packages/shared/package.json',
        JSON.stringify({
          name: '@smoke/shared',
          main: 'index.cjs',
          bin: { shared: 'cli.cjs' },
        }),
      );
      await file('packages/shared/index.cjs', 'module.exports = "source";');
      await file(
        'packages/shared/cli.cjs',
        '#!/usr/bin/env node\nconsole.log("source");',
      );
      const env = { YARN_ENABLE_NETWORK: '0', YARN_ENABLE_SCRIPTS: 'false' };
      await execa('git', ['init', source]);
      await execa('node', ['.yarn/releases/yarn.cjs', 'install'], {
        cwd: source,
        env,
      });
      await mkdir(target);
      for (const path of [
        'package.json',
        'yarn.lock',
        '.yarnrc.yml',
        '.yarn/releases',
        'packages',
      ]) {
        await cp(join(source, path), join(target, path), {
          recursive: true,
          filter: (path) => !path.split('/').includes('node_modules'),
        });
      }
      await execa('git', ['init', target]);
      await writeFile(
        join(target, 'packages/shared/index.cjs'),
        'module.exports = "target";',
      );
      await writeFile(
        join(target, 'packages/shared/cli.cjs'),
        '#!/usr/bin/env node\nconsole.log("target");',
      );
      const settings = EffectiveSettingsSchema.parse({
        env,
        workspace: { reuseFolders: [{ path: 'node_modules', mode: 'clone' }] },
      });
      const context = {
        repoPath: target,
        worktreePath: source,
        directoryName: 'smoke',
        settings,
        onLog: console.log,
      };
      const key = await dependencyKey(context);
      expect(key).toBeDefined();
      await saveDependencySnapshot(context, key);
      expect(
        await readFile(join(workspaceReuseDir('smoke'), 'current/key'), 'utf8'),
      ).toBe(key);
      const reuse = await prepareFolderReuse({
        ...context,
        repoPath: source,
        worktreePath: target,
      });
      expect(reuse.reused).toContain('node_modules');
      expect(reuse.reused).toContain('packages/app/node_modules');
      expect(
        (
          await execa('node', ['-p', 'require("@smoke/shared")'], {
            cwd: join(target, 'packages/app'),
          })
        ).stdout,
      ).toBe('target');
      expect(
        await realpath(join(target, 'packages/app/node_modules/@smoke/shared')),
      ).toBe(await realpath(join(target, 'packages/shared')));
      await execa(
        'node',
        ['.yarn/releases/yarn.cjs', 'install', '--immutable'],
        { cwd: target, env },
      );
      expect(
        (
          await execa(
            'node',
            [
              '.yarn/releases/yarn.cjs',
              'workspace',
              '@smoke/app',
              'exec',
              'shared',
            ],
            { cwd: target, env },
          )
        ).stdout,
      ).toBe('target');
      console.log('Real Yarn smoke passed:', {
        version,
        dependencyFolders: reuse.reused,
      });
    } finally {
      setUserDataRoot(undefined);
      await rm(root, { recursive: true, force: true });
    }
  },
  60000,
);
