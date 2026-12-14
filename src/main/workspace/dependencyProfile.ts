// Main-only, read-only dependency compatibility checks. Never log tool output or config secrets.
import { createHash } from 'node:crypto';
import { lstat, readFile, realpath, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { execa } from 'execa';
import { parse as parseYaml } from 'yaml';
import type { FolderReuseContext } from './folderReuse';

export interface DependencyProfile {
  key: string;
  manager: 'npm' | 'yarn';
  /** Project-relative workspace directories, excluding the root. */
  workspaces: string[];
  /** Only these project-relative source targets may be linked outside node_modules. */
  linkTargets: { path: string; kind: 'directory' | 'file' }[];
}

export class DependencyReuseError extends Error {}

function reject(message: string): never {
  throw new DependencyReuseError(message);
}

export function safeProjectPath(path: string): boolean {
  return (
    path.length > 0 &&
    path.length <= 1024 &&
    !isAbsolute(path) &&
    !path.includes('\\') &&
    path
      .split('/')
      .every(
        (part) =>
          /^[A-Za-z0-9@._+-]+$/.test(part) &&
          !['.', '..', '.git', '.harness', 'node_modules'].includes(
            part.toLowerCase(),
          ) &&
          !part.endsWith('.'),
      )
  );
}

/** Walk existing ancestors without following symlinks. Missing generated bin targets are OK. */
export async function assertProjectPath(
  root: string,
  path: string,
): Promise<void> {
  if (path === '.') return;
  if (!safeProjectPath(path))
    reject('workspace paths must stay inside the checkout');
  let cursor = root;
  for (const part of path.split('/')) {
    cursor = join(cursor, part);
    try {
      if ((await lstat(cursor)).isSymbolicLink())
        reject('workspace paths cannot contain symbolic links');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
}

async function optionalFile(
  root: string,
  name: string,
): Promise<string | null> {
  await assertProjectPath(root, name);
  const path = join(root, name);
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.size > 16 * 1024 * 1024)
      reject('a dependency input is not a bounded regular file');
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    reject('invalid dependency metadata');
  return value as Record<string, unknown>;
}

async function patchFiles(root: string, path: string): Promise<string[]> {
  await assertProjectPath(root, path);
  const pending = [path];
  const files: string[] = [];
  let directories = 0;
  while (pending.length > 0) {
    const directory = pending.pop()!;
    await assertProjectPath(root, directory);
    if (++directories > 500) reject('too many Yarn patch directories');
    const entries = await readdir(join(root, directory), {
      withFileTypes: true,
    }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    for (const entry of entries) {
      const child = `${directory}/${entry.name}`;
      if (entry.isDirectory()) pending.push(child);
      else if (entry.isFile()) files.push(child);
      else reject('Yarn patches must be regular files');
      if (files.length > 500) reject('too many Yarn patches');
    }
  }
  return files;
}

function normalizedConfig(value: unknown, root: string): unknown {
  if (typeof value === 'string')
    return value === root
      ? '<project>'
      : value.startsWith(`${root}${sep}`)
        ? `<project>/${relative(root, value).split(sep).join('/')}`
        : value;
  if (Array.isArray(value))
    return value.map((item) => normalizedConfig(item, root));
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, child]) => [key, normalizedConfig(child, root)]),
    );
  return value;
}

/** Yarn 2–4 node-modules monorepos and standalone npm installs. */
export async function inspectDependencies(
  context: FolderReuseContext,
): Promise<{ profile: DependencyProfile } | { reason: string }> {
  let failure = 'dependency inputs could not be read';
  try {
    const root = await realpath(context.worktreePath);
    const manifestText = await optionalFile(root, 'package.json');
    if (!manifestText) reject('package.json is missing');
    const manifest = object(JSON.parse(manifestText));
    const yarnLock = await optionalFile(root, 'yarn.lock');
    const packageManager = manifest.packageManager;
    const yarn =
      (typeof packageManager === 'string' &&
        packageManager.startsWith('yarn@')) ||
      (packageManager === undefined && yarnLock !== null);
    if (
      packageManager !== undefined &&
      (typeof packageManager !== 'string' ||
        !/^(npm|yarn)@/.test(packageManager))
    )
      reject(
        'this package manager is not supported (use npm or Yarn node-modules)',
      );
    const inputs: Record<string, unknown> = {
      format: 2,
      manifestText,
      setup: context.settings.scripts.setup ?? '',
      env: normalizedConfig(context.settings.env, root),
    };
    const env = { ...process.env, ...context.settings.env };
    const options = {
      cwd: root,
      env,
      timeout: 10_000,
      maxBuffer: 8 * 1024 * 1024,
    };
    const workspaces: string[] = [];
    const linkTargets: DependencyProfile['linkTargets'] = [];
    for (const name of [
      '.npmrc',
      '.nvmrc',
      '.node-version',
      '.tool-versions',
      'npm-shrinkwrap.json',
    ])
      inputs[name] = await optionalFile(root, name);
    if (inputs['npm-shrinkwrap.json'] !== null)
      reject('npm-shrinkwrap.json is not supported');
    failure = 'Node is unavailable or failed its runtime probe';
    inputs.node = (
      await execa(
        'node',
        [
          '-p',
          'JSON.stringify([process.version,process.versions.modules,process.platform,process.arch,process.execPath])',
        ],
        options,
      )
    ).stdout;
    if (yarn) {
      if (!yarnLock) reject('yarn.lock is missing');
      inputs.lock = yarnLock;
      inputs.yarnrc = await optionalFile(root, '.yarnrc.yml');
      inputs.userYarnrc = await optionalFile(homedir(), '.yarnrc.yml');
      const config = inputs.yarnrc
        ? object(parseYaml(String(inputs.yarnrc), { maxAliasCount: 0 }))
        : {};
      let command = process.platform === 'win32' ? 'yarn.cmd' : 'yarn';
      let prefix: string[] = [];
      if (config.yarnPath !== undefined && env.YARN_IGNORE_PATH !== '1') {
        if (
          typeof config.yarnPath !== 'string' ||
          !safeProjectPath(config.yarnPath)
        )
          reject('yarnPath must be a relative file inside the checkout');
        const binary = await optionalFile(root, config.yarnPath);
        if (binary === null) reject('the configured yarnPath file is missing');
        inputs.yarnBinary = binary;
        command = 'node';
        prefix = [join(root, config.yarnPath)];
      }
      // Disable Corepack downloads/prompts during read-only detection. Setup owns installs.
      const yarnOptions = {
        ...options,
        env: {
          ...env,
          COREPACK_ENABLE_NETWORK: '0',
          COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
        },
      };
      const run = async (args: string[]): Promise<string> =>
        (await execa(command, [...prefix, ...args], yarnOptions)).stdout;
      failure = 'Yarn is unavailable or failed its version probe';
      const version = await run(['--version']);
      if (!/^[234]\./.test(version))
        reject('Yarn 2–4 is required for workspace reuse');
      if (
        typeof packageManager === 'string' &&
        packageManager.split('@')[1]?.split('+')[0] !== version
      )
        reject('the selected Yarn version differs from packageManager');
      inputs.yarnVersion = version;
      failure = 'Yarn configuration could not be resolved';
      const effective = Object.create(null) as Record<string, unknown>;
      for (const line of (await run(['config', '--json']))
        .split('\n')
        .filter(Boolean)) {
        const item = object(JSON.parse(line));
        if (typeof item.key !== 'string')
          reject('Yarn configuration output is invalid');
        // Map settings use valueDefinition; unset optional values are omitted.
        effective[item.key] = Object.hasOwn(item, 'effective')
          ? item.effective
          : (item.valueDefinition ?? null);
      }
      if (effective.nodeLinker !== 'node-modules')
        reject(
          'Yarn must use nodeLinker: node-modules (PnP/pnpm layouts are not supported)',
        );
      inputs.yarnConfig = normalizedConfig(effective, root);
      failure = 'Yarn workspace discovery failed';
      const listed = (await run(['workspaces', 'list', '--json']))
        .split('\n')
        .filter(Boolean);
      if (listed.length === 0 || listed.length > 500)
        reject('Yarn workspace count is outside the supported limit');
      const manifests = Object.create(null) as Record<string, string>;
      for (const line of listed) {
        const { location } = object(JSON.parse(line));
        if (
          typeof location !== 'string' ||
          (location !== '.' && !safeProjectPath(location))
        )
          reject('Yarn returned a workspace outside the checkout');
        if (Object.hasOwn(manifests, location))
          reject('Yarn returned duplicate workspaces');
        await assertProjectPath(root, location);
        const text =
          location === '.'
            ? manifestText
            : await optionalFile(root, `${location}/package.json`);
        if (!text) reject('a workspace package.json is missing');
        manifests[location] = text;
        const pkg = object(JSON.parse(text));
        for (const field of [
          'dependencies',
          'devDependencies',
          'optionalDependencies',
          'resolutions',
        ]) {
          if (!pkg[field]) continue;
          if (
            Object.values(object(pkg[field])).some(
              (value) =>
                typeof value === 'string' && /^(file|portal|link):/.test(value),
            )
          )
            reject(
              'file:, portal: and link: dependencies are not supported; workspace: links are supported',
            );
        }
        if (location !== '.') workspaces.push(location);
        linkTargets.push({ path: location, kind: 'directory' });
        const bins =
          typeof pkg.bin === 'string'
            ? [pkg.bin]
            : pkg.bin
              ? Object.values(object(pkg.bin))
              : [];
        for (const bin of bins) {
          if (typeof bin !== 'string') reject('invalid workspace bin target');
          const target = relative(root, resolve(root, location, bin))
            .split(sep)
            .join('/');
          if (
            !safeProjectPath(target) ||
            (location !== '.' && !target.startsWith(`${location}/`))
          )
            reject('workspace bin targets must stay inside their package');
          await assertProjectPath(root, target);
          linkTargets.push({ path: target, kind: 'file' });
        }
      }
      if (!Object.hasOwn(manifests, '.'))
        reject('Yarn did not report the root workspace');
      inputs.manifests = Object.fromEntries(
        Object.entries(manifests).sort(([a], [b]) => a.localeCompare(b)),
      );
      // Configured plugins and patches (including untracked ones) can change without a lockfile edit.
      const extraFiles = new Set<string>();
      if (config.plugins !== undefined) {
        if (!Array.isArray(config.plugins))
          reject('invalid Yarn plugin configuration');
        for (const plugin of config.plugins) {
          const path = object(plugin).path;
          if (typeof path !== 'string') reject('invalid Yarn plugin path');
          extraFiles.add(path);
        }
      }
      const patchFolder =
        typeof effective.patchFolder === 'string'
          ? relative(root, effective.patchFolder).split(sep).join('/')
          : '.yarn/patches';
      for (const path of await patchFiles(root, patchFolder))
        extraFiles.add(path);
      if (extraFiles.size > 500) reject('too many Yarn installation inputs');
      inputs.yarnFiles = await Promise.all(
        [...extraFiles]
          .sort()
          .map(async (path) => [path, await optionalFile(root, path)]),
      );
    } else {
      if (manifest.workspaces)
        reject(
          'npm workspaces are not supported yet; Yarn workspaces are supported',
        );
      const lockText = await optionalFile(root, 'package-lock.json');
      if (!lockText)
        reject('package-lock.json is missing (no Yarn project was detected)');
      const lock = object(JSON.parse(lockText));
      if (![2, 3].includes(Number(lock.lockfileVersion)) || !lock.packages)
        reject('npm lockfile version 2 or 3 is required');
      if (
        Object.entries(object(lock.packages)).some(([path, value]) => {
          const pkg = object(value);
          return (
            (path !== '' && !path.startsWith('node_modules/')) ||
            pkg.link ||
            (typeof pkg.resolved === 'string' &&
              pkg.resolved.startsWith('file:'))
          );
        })
      )
        reject('npm local package links are not supported');
      inputs.lock = lockText;
      inputs.userNpmrc = await optionalFile(homedir(), '.npmrc');
      failure = 'npm is unavailable or its configuration could not be resolved';
      const command = process.platform === 'win32' ? 'npm.cmd' : 'npm';
      inputs.npmVersion = (await execa(command, ['--version'], options)).stdout;
      inputs.npmConfig = normalizedConfig(
        JSON.parse(
          (await execa(command, ['config', 'list', '--json'], options)).stdout,
        ),
        root,
      );
    }
    inputs.installEnvironment = Object.fromEntries(
      Object.entries(env)
        .filter(([key]) =>
          /^(npm_config_|YARN_|NODE_|CC$|CXX$|CFLAGS$|CXXFLAGS$|LDFLAGS$)/i.test(
            key,
          ),
        )
        .sort(([a], [b]) => a.localeCompare(b)),
    );
    const key = createHash('sha256')
      .update(JSON.stringify(inputs))
      .digest('hex');
    return {
      profile: {
        key,
        manager: yarn ? 'yarn' : 'npm',
        workspaces: workspaces.sort(),
        linkTargets,
      },
    };
  } catch (error) {
    return {
      reason: error instanceof DependencyReuseError ? error.message : failure,
    };
  }
}
