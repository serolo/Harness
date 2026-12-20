#!/usr/bin/env node

import { execFile as execFileCallback } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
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
import { dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { bundleOwnershipEntry } from './tauri-ownership-bundle.mjs';

const execFile = promisify(execFileCallback);
const NODE_VERSION = '22.12.0';
const NODE_ABI = '127';
const NODE_ORIGIN = 'https://nodejs.org';

export const PROMOTION_RUNTIME_TARGETS = Object.freeze({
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

export class PromotionStageError extends Error {
  constructor(stage, category, options) {
    super(`Tauri promotion staging failed at ${stage} (${category})`, options);
    this.name = 'PromotionStageError';
    this.stage = stage;
    this.category = category;
  }
}

export function runtimeTarget(target) {
  const configuration = PROMOTION_RUNTIME_TARGETS[target];
  if (!configuration)
    throw new PromotionStageError('arguments', 'unsupported-target');
  return configuration;
}

export function externalBinaryName(target) {
  runtimeTarget(target);
  return `harness-promotion-node-${target}`;
}

export function assertNativeHostTarget(target, hostArch = process.arch) {
  const expected = runtimeTarget(target).nodeArch;
  if (hostArch !== expected)
    throw new PromotionStageError('host', 'architecture-mismatch');
  return target;
}

export function classifyPromotionBuild(requestedClass, porcelainStatus) {
  if (requestedClass === 'local-proof') return 'local-proof';
  if (requestedClass !== undefined && requestedClass !== '')
    throw new PromotionStageError('provenance', 'invalid-build-class');
  if (porcelainStatus.trim() !== '')
    throw new PromotionStageError('provenance', 'dirty-source-tree');
  return 'release-equivalent';
}

export function assertPromotionSourceCommit(sourceCommit, headCommit) {
  if (
    typeof sourceCommit !== 'string' ||
    !/^[a-f0-9]{7,64}$/u.test(sourceCommit)
  )
    throw new PromotionStageError('provenance', 'source-commit-required');
  if (sourceCommit !== headCommit)
    throw new PromotionStageError('provenance', 'source-commit-mismatch');
  return sourceCommit;
}

export function assertAllowedRuntimeUrl(value, expectedArchive) {
  let url;
  try {
    url = new URL(value);
  } catch (cause) {
    throw new PromotionStageError('download', 'invalid-url', { cause });
  }
  if (
    url.origin !== NODE_ORIGIN ||
    url.username !== '' ||
    url.password !== '' ||
    url.search !== '' ||
    url.hash !== '' ||
    url.pathname !== `/dist/v${NODE_VERSION}/${expectedArchive}`
  ) {
    throw new PromotionStageError('download', 'untrusted-url');
  }
  return url;
}

export function assertArchiveEntries(entries, expectedRoot) {
  if (!Array.isArray(entries) || entries.length === 0)
    throw new PromotionStageError('archive', 'empty');
  for (const entry of entries) {
    if (
      typeof entry !== 'string' ||
      entry.length === 0 ||
      entry.includes('\0') ||
      entry.startsWith('/') ||
      entry.split('/').includes('..') ||
      (entry !== expectedRoot && !entry.startsWith(`${expectedRoot}/`))
    ) {
      throw new PromotionStageError('archive', 'unsafe-entry');
    }
  }
  return entries;
}

export function assertRuntimeIdentity(identity, target) {
  const expected = runtimeTarget(target);
  if (
    typeof identity !== 'object' ||
    identity === null ||
    identity.version !== `v${NODE_VERSION}` ||
    identity.modules !== NODE_ABI ||
    identity.arch !== expected.nodeArch ||
    identity.platform !== 'darwin'
  ) {
    throw new PromotionStageError('runtime', 'identity-mismatch');
  }
  return identity;
}

function confined(root, candidate) {
  const resolvedRoot = resolve(root);
  const resolvedCandidate = resolve(candidate);
  if (
    resolvedCandidate !== resolvedRoot &&
    !resolvedCandidate.startsWith(`${resolvedRoot}${sep}`)
  ) {
    throw new PromotionStageError('path', 'escaped-root');
  }
  return resolvedCandidate;
}

export function createPromotionStagePlan({ target, repositoryRoot }) {
  const targetConfig = runtimeTarget(target);
  const root = resolve(repositoryRoot);
  const spikeRoot = confined(root, join(root, 'spikes', 'tauri-promotion'));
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
    externalBinaryTarget: confined(
      spikeRoot,
      join(spikeRoot, 'src-tauri', 'binaries', externalBinaryName(target)),
    ),
    resourceTarget: confined(
      spikeRoot,
      join(spikeRoot, 'src-tauri', 'resources', 'promotion'),
    ),
    provenanceTarget: confined(
      spikeRoot,
      join(spikeRoot, 'src-tauri', 'resources', 'benchmark-provenance.json'),
    ),
    runtimeUrl: assertAllowedRuntimeUrl(
      `${NODE_ORIGIN}/dist/v${NODE_VERSION}/${targetConfig.archive}`,
      targetConfig.archive,
    ).href,
  });
}

export function parseStageArgs(argv) {
  if (argv.length !== 2 || argv[0] !== '--target')
    throw new PromotionStageError('arguments', 'invalid');
  runtimeTarget(argv[1]);
  return { target: argv[1] };
}

async function sha256File(filePath) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

export async function stagePromotionRuntime({
  target,
  repositoryRoot = process.cwd(),
  sourceCommit = process.env.HARNESS_TAURI_PROMOTION_SOURCE_COMMIT,
  requestedBuildClass = process.env.HARNESS_TAURI_PROMOTION_BUILD_CLASS,
}) {
  assertNativeHostTarget(target);
  const plan = createPromotionStagePlan({ target, repositoryRoot });
  const [sourceStatusResult, headResult] = await Promise.all([
    execFile(
      '/usr/bin/git',
      ['status', '--porcelain=v1', '--untracked-files=all'],
      {
        cwd: plan.repositoryRoot,
        maxBuffer: 4 * 1024 * 1024,
      },
    ),
    execFile('/usr/bin/git', ['rev-parse', '--verify', 'HEAD'], {
      cwd: plan.repositoryRoot,
      maxBuffer: 1024,
    }),
  ]);
  assertPromotionSourceCommit(sourceCommit, headResult.stdout.trim());
  const sourceStatus = sourceStatusResult.stdout;
  const buildClass = classifyPromotionBuild(requestedBuildClass, sourceStatus);
  await mkdir(dirname(plan.archivePath), { recursive: true, mode: 0o700 });
  try {
    await readFile(plan.archivePath);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    const response = await fetch(plan.runtimeUrl);
    if (!response.ok)
      throw new PromotionStageError('download', 'request-failed');
    await writeFile(
      plan.archivePath,
      Buffer.from(await response.arrayBuffer()),
      {
        mode: 0o600,
        flag: 'wx',
      },
    );
  }
  if ((await sha256File(plan.archivePath)) !== plan.targetConfig.sha256)
    throw new PromotionStageError('checksum', 'mismatch');

  await mkdir(dirname(plan.stagingRoot), { recursive: true, mode: 0o700 });
  const temporary = await mkdtemp(`${plan.stagingRoot}.partial-`);
  try {
    const listing = await execFile('/usr/bin/tar', ['-tzf', plan.archivePath]);
    assertArchiveEntries(
      listing.stdout.split('\n').filter(Boolean),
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
    await copyFile(
      join(plan.spikeRoot, 'sidecar', 'package.json'),
      join(appRoot, 'package.json'),
    );
    await copyFile(
      join(plan.spikeRoot, 'sidecar', 'package-lock.json'),
      join(appRoot, 'package-lock.json'),
    );
    await copyFile(
      join(plan.spikeRoot, 'sidecar', 'main.mjs'),
      join(appRoot, 'main.mjs'),
    );
    await bundleOwnershipEntry(
      'worker.ts',
      join(appRoot, 'ownership-worker.mjs'),
    );
    const npmCli = join(
      runtimeRoot,
      'lib',
      'node_modules',
      'npm',
      'bin',
      'npm-cli.js',
    );
    const buildHome = join(appRoot, '.home');
    const npmCache = join(plan.spikeRoot, '.cache', 'npm');
    await mkdir(buildHome, { recursive: true, mode: 0o700 });
    await mkdir(npmCache, { recursive: true, mode: 0o700 });
    const nativeEnvironment = {
      ...process.env,
      HOME: buildHome,
      PATH: `${join(runtimeRoot, 'bin')}:/usr/bin:/bin:/usr/sbin:/sbin`,
      npm_config_arch: plan.targetConfig.nodeArch,
      npm_config_build_from_source: 'true',
      npm_config_cache: npmCache,
      npm_config_nodedir: runtimeRoot,
      npm_config_platform: 'darwin',
      npm_config_runtime: 'node',
      npm_config_target: NODE_VERSION,
    };
    await execFile(
      node,
      [
        npmCli,
        'ci',
        '--omit=dev',
        '--ignore-scripts',
        '--no-audit',
        '--no-fund',
      ],
      {
        cwd: appRoot,
        env: nativeEnvironment,
        maxBuffer: 1024 * 1024,
      },
    );
    await execFile(
      node,
      [
        npmCli,
        'rebuild',
        'better-sqlite3',
        'node-pty',
        '--build-from-source',
        '--no-audit',
        '--no-fund',
      ],
      {
        cwd: appRoot,
        env: nativeEnvironment,
        maxBuffer: 1024 * 1024,
      },
    );
    await rm(buildHome, { recursive: true, force: true });
    for (const native of [
      join(
        appRoot,
        'node_modules',
        'better-sqlite3',
        'build',
        'Release',
        'better_sqlite3.node',
      ),
      join(appRoot, 'node_modules', 'node-pty', 'build', 'Release', 'pty.node'),
    ]) {
      const architectures = (
        await execFile('/usr/bin/lipo', ['-archs', native])
      ).stdout.trim();
      if (!architectures.split(/\s+/u).includes(plan.targetConfig.machoArch))
        throw new PromotionStageError('native', 'architecture-mismatch');
    }
    await rm(plan.stagingRoot, { recursive: true, force: true });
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
    const provenance = {
      schemaVersion: 1,
      runtime: 'tauri',
      ...(buildClass === 'release-equivalent'
        ? { sourceCommit }
        : { baseCommit: sourceCommit }),
      target: target === 'aarch64-apple-darwin' ? 'darwin-arm64' : 'darwin-x64',
      buildClass,
      workload: {
        protocolVersion: 2,
        scenarios: [
          'cold-start',
          'idle-5m',
          'workspace-idle',
          'terminal-idle',
          'terminal-throughput',
        ],
        idleSettleMs: 300000,
        activeSettleMs: 30000,
        terminal: {
          cols: 80,
          rows: 24,
          throughputBytes: 10485760,
          activeBarrierBytes: 65536,
        },
        fixture: 'git-worktree-v1',
        telemetry: 'disabled',
        processTree: 'root-descendants-and-webkit',
        readiness: 'renderer-and-backend',
      },
    };
    await writeFile(plan.provenanceTarget, `${JSON.stringify(provenance)}\n`, {
      mode: 0o600,
    });
    return {
      target,
      nodeVersion: identity.version,
      nodeModuleAbi: identity.modules,
      architecture: identity.arch,
      ...(buildClass === 'release-equivalent'
        ? { sourceCommit }
        : { baseCommit: sourceCommit }),
      buildClass,
    };
  } catch (error) {
    await rm(temporary, { recursive: true, force: true });
    throw error;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const target =
      process.argv.length === 2
        ? process.arch === 'arm64'
          ? 'aarch64-apple-darwin'
          : 'x86_64-apple-darwin'
        : parseStageArgs(process.argv.slice(2)).target;
    process.stdout.write(
      `${JSON.stringify(await stagePromotionRuntime({ target }))}\n`,
    );
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
