#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { execFile as execFileCallback } from 'node:child_process';
import {
  chmod,
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { dirname, resolve, join, sep } from 'node:path';
import { promisify } from 'node:util';

const execFile = promisify(execFileCallback);

const NODE_VERSION = '22.12.0';
const NODE_MODULE_ABI = '127';
const NODE_ORIGIN = 'https://nodejs.org';

export const READ_MODEL_RUNTIME_TARGETS = Object.freeze({
  'aarch64-apple-darwin': Object.freeze({
    archive: 'node-v22.12.0-darwin-arm64.tar.gz',
    archiveRoot: 'node-v22.12.0-darwin-arm64',
    nodeArch: 'arm64',
    machoArch: 'arm64',
    sha256: '293dcc6c2408da21562d135b0412525e381bb6fe150d688edb58fe850d0f3e13',
  }),
  'x86_64-apple-darwin': Object.freeze({
    archive: 'node-v22.12.0-darwin-x64.tar.gz',
    archiveRoot: 'node-v22.12.0-darwin-x64',
    nodeArch: 'x64',
    machoArch: 'x86_64',
    sha256: '52bc25dd026db7247c3c00439afdb83e95087248267f02d6c1a7250d1f896173',
  }),
});

export class ReadModelStageError extends Error {
  constructor(stage, category, options) {
    super(`Tauri read-model staging failed at ${stage} (${category})`, options);
    this.name = 'ReadModelStageError';
    this.stage = stage;
    this.category = category;
  }
}

export function runtimeTarget(target) {
  const configuration = READ_MODEL_RUNTIME_TARGETS[target];
  if (!configuration)
    throw new ReadModelStageError('arguments', 'unsupported-target');
  return configuration;
}

export function externalBinaryName(target) {
  runtimeTarget(target);
  return `harness-read-model-node-${target}`;
}

export function assertAllowedRuntimeUrl(value, expectedArchive) {
  let url;
  try {
    url = new URL(value);
  } catch (cause) {
    throw new ReadModelStageError('download', 'invalid-url', { cause });
  }
  if (
    url.origin !== NODE_ORIGIN ||
    url.username !== '' ||
    url.password !== '' ||
    url.search !== '' ||
    url.hash !== '' ||
    url.pathname !== `/dist/v${NODE_VERSION}/${expectedArchive}`
  ) {
    throw new ReadModelStageError('download', 'untrusted-url');
  }
  return url;
}

export function assertArchiveEntries(entries, expectedRoot) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new ReadModelStageError('archive', 'empty');
  }
  for (const entry of entries) {
    if (
      typeof entry !== 'string' ||
      entry.length === 0 ||
      entry.includes('\0') ||
      entry.startsWith('/') ||
      entry.split('/').includes('..') ||
      (entry !== expectedRoot && !entry.startsWith(`${expectedRoot}/`))
    ) {
      throw new ReadModelStageError('archive', 'unsafe-entry');
    }
  }
  return entries;
}

export async function sha256File(filePath) {
  const hash = createHash('sha256');
  try {
    for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  } catch (cause) {
    throw new ReadModelStageError('checksum', 'unreadable', { cause });
  }
  return hash.digest('hex');
}

export function assertRuntimeIdentity(identity, target) {
  const expected = runtimeTarget(target);
  if (
    typeof identity !== 'object' ||
    identity === null ||
    Array.isArray(identity) ||
    identity.version !== `v${NODE_VERSION}` ||
    identity.modules !== NODE_MODULE_ABI ||
    identity.arch !== expected.nodeArch ||
    identity.platform !== 'darwin'
  ) {
    throw new ReadModelStageError('runtime', 'identity-mismatch');
  }
  return identity;
}

function confined(root, candidate) {
  const canonicalRoot = resolve(root);
  const canonicalCandidate = resolve(candidate);
  if (
    canonicalCandidate !== canonicalRoot &&
    !canonicalCandidate.startsWith(`${canonicalRoot}${sep}`)
  ) {
    throw new ReadModelStageError('path', 'escaped-root');
  }
  return canonicalCandidate;
}

export function createReadModelStagePlan({ target, repositoryRoot }) {
  const targetConfig = runtimeTarget(target);
  const root = resolve(repositoryRoot);
  const spikeRoot = confined(root, join(root, 'spikes', 'tauri-read-model'));
  return Object.freeze({
    target,
    targetConfig,
    repositoryRoot: root,
    spikeRoot,
    archivePath: confined(
      spikeRoot,
      join(spikeRoot, '.cache', 'node', targetConfig.archive),
    ),
    stagingRoot: confined(spikeRoot, join(spikeRoot, 'staging', target)),
    nativeRoot: confined(
      spikeRoot,
      join(spikeRoot, 'staging', target, 'node_modules'),
    ),
    externalBinaryTarget: confined(
      spikeRoot,
      join(spikeRoot, 'src-tauri', 'binaries', externalBinaryName(target)),
    ),
    resourceTarget: confined(
      spikeRoot,
      join(spikeRoot, 'src-tauri', 'resources', 'read-model'),
    ),
    runtimeUrl: assertAllowedRuntimeUrl(
      `${NODE_ORIGIN}/dist/v${NODE_VERSION}/${targetConfig.archive}`,
      targetConfig.archive,
    ).href,
  });
}

export function parseStageArgs(argv) {
  if (argv.length !== 2 || argv[0] !== '--target') {
    throw new ReadModelStageError('arguments', 'invalid');
  }
  runtimeTarget(argv[1]);
  return { target: argv[1] };
}

// Full staging is intentionally driven by package integration: it must compile the dedicated
// Electron-neutral entry before installing the isolated Node-ABI dependency tree. This guard makes
// accidental direct execution fail without touching either root native binding.
export async function stageReadModelRuntime({
  target,
  repositoryRoot = process.cwd(),
}) {
  const plan = createReadModelStagePlan({ target, repositoryRoot });
  await mkdir(dirname(plan.archivePath), { recursive: true, mode: 0o700 });
  try {
    await readFile(plan.archivePath);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    const response = await fetch(plan.runtimeUrl);
    if (!response.ok)
      throw new ReadModelStageError('download', 'request-failed');
    await writeFile(
      plan.archivePath,
      Buffer.from(await response.arrayBuffer()),
      {
        mode: 0o600,
        flag: 'wx',
      },
    );
  }
  if ((await sha256File(plan.archivePath)) !== plan.targetConfig.sha256) {
    throw new ReadModelStageError('checksum', 'mismatch');
  }
  await mkdir(dirname(plan.stagingRoot), { recursive: true, mode: 0o700 });
  const temporary = await mkdtemp(`${plan.stagingRoot}.partial-`);
  try {
    const { stdout } = await execFile('/usr/bin/tar', [
      '-tzf',
      plan.archivePath,
    ]);
    assertArchiveEntries(
      stdout.split('\n').filter(Boolean),
      plan.targetConfig.archiveRoot,
    );
    await execFile('/usr/bin/tar', ['-xzf', plan.archivePath, '-C', temporary]);
    const runtimeRoot = join(temporary, plan.targetConfig.archiveRoot);
    const node = join(runtimeRoot, 'bin', 'node');
    const identity = JSON.parse(
      (
        await execFile(node, [
          '-p',
          'JSON.stringify({version:process.version,modules:process.versions.modules,arch:process.arch,platform:process.platform})',
        ])
      ).stdout,
    );
    assertRuntimeIdentity(identity, target);

    const appRoot = join(temporary, 'app');
    await mkdir(appRoot, { recursive: true, mode: 0o700 });
    const packageRoot = join(plan.spikeRoot, 'sidecar');
    await copyFile(
      join(packageRoot, 'package.json'),
      join(appRoot, 'package.json'),
    );
    await copyFile(
      join(packageRoot, 'package-lock.json'),
      join(appRoot, 'package-lock.json'),
    );
    const npmCli = join(
      runtimeRoot,
      'lib',
      'node_modules',
      'npm',
      'bin',
      'npm-cli.js',
    );
    await execFile(node, [npmCli, 'ci', '--omit=dev'], {
      cwd: appRoot,
      env: {
        ...process.env,
        PATH: `${join(runtimeRoot, 'bin')}:/usr/bin:/bin`,
      },
      maxBuffer: 1024 * 1024,
    });
    // Build this entry in isolation. The ordinary multi-entry Electron build may
    // coalesce unrelated main-process modules into shared chunks (including an
    // Electron import), which is not a valid or safe Node-sidecar closure.
    const bundleRoot = join(temporary, 'bundle');
    const { build } = await import('vite');
    await build({
      configFile: false,
      logLevel: 'warn',
      resolve: {
        alias: {
          '@shared': join(repositoryRoot, 'src', 'shared'),
        },
      },
      build: {
        ssr: join(
          repositoryRoot,
          'src',
          'main',
          'tauri',
          'readModelSidecar.ts',
        ),
        outDir: bundleRoot,
        emptyOutDir: true,
        sourcemap: false,
        rollupOptions: {
          external: (id) => id === 'better-sqlite3' || id.startsWith('node:'),
          output: {
            format: 'es',
            entryFileNames: 'main.js',
            inlineDynamicImports: true,
          },
        },
      },
    });
    const entry = join(bundleRoot, 'main.js');
    const entryText = await readFile(entry, 'utf8');
    if (/\b(?:from\s+|import\s*(?:\(|))["']electron["']/u.test(entryText)) {
      throw new ReadModelStageError('bundle', 'electron-import');
    }
    await copyFile(entry, join(appRoot, 'main.js'));
    await rm(bundleRoot, { recursive: true, force: true });
    const native = join(
      appRoot,
      'node_modules',
      'better-sqlite3',
      'build',
      'Release',
      'better_sqlite3.node',
    );
    const architecture = (
      await execFile('/usr/bin/lipo', ['-archs', native])
    ).stdout.trim();
    if (architecture !== plan.targetConfig.machoArch) {
      throw new ReadModelStageError('native', 'architecture-mismatch');
    }
    await rm(plan.stagingRoot, { recursive: true, force: true });
    await mkdir(dirname(plan.stagingRoot), { recursive: true, mode: 0o700 });
    await rename(temporary, plan.stagingRoot);
    await mkdir(dirname(plan.externalBinaryTarget), {
      recursive: true,
      mode: 0o700,
    });
    await copyFile(
      join(plan.stagingRoot, plan.targetConfig.archiveRoot, 'bin', 'node'),
      plan.externalBinaryTarget,
    );
    await chmod(plan.externalBinaryTarget, 0o700);
    await rm(plan.resourceTarget, { recursive: true, force: true });
    await mkdir(dirname(plan.resourceTarget), { recursive: true, mode: 0o700 });
    await cp(join(plan.stagingRoot, 'app'), plan.resourceTarget, {
      recursive: true,
    });
    return {
      target,
      nodeVersion: identity.version,
      nodeModuleAbi: identity.modules,
      architecture: identity.arch,
    };
  } catch (error) {
    await rm(temporary, { recursive: true, force: true });
    throw error;
  }
}

if (import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  try {
    const args = process.argv.slice(2);
    const target =
      args.length === 0
        ? process.arch === 'arm64'
          ? 'aarch64-apple-darwin'
          : 'x86_64-apple-darwin'
        : parseStageArgs(args).target;
    const result = await stageReadModelRuntime({ target });
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
