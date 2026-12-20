#!/usr/bin/env node

import { execFile as execFileCallback } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, normalize, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFile = promisify(execFileCallback);
const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const NODE_VERSION = '22.12.0';
const NODE_MODULE_ABI = '127';
const NODE_DISTRIBUTION_ORIGIN = 'https://nodejs.org';
const MAX_COMMAND_OUTPUT_BYTES = 1024 * 1024;
const MAX_REDIRECTS = 2;

export const RUNTIME_TARGETS = Object.freeze({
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

export class SidecarStageError extends Error {
  constructor(stage, errorClass, options) {
    super(`Tauri sidecar staging failed at ${stage} (${errorClass})`, options);
    this.name = 'SidecarStageError';
    this.stage = stage;
    this.errorClass = errorClass;
  }
}

function confinedPath(root, candidate, errorClass) {
  const canonicalRoot = resolve(root);
  const canonicalCandidate = resolve(candidate);
  if (
    canonicalCandidate !== canonicalRoot &&
    !canonicalCandidate.startsWith(`${canonicalRoot}${sep}`)
  ) {
    throw new SidecarStageError('path-validation', errorClass);
  }
  return canonicalCandidate;
}

export function runtimeTarget(target) {
  const manifest = RUNTIME_TARGETS[target];
  if (!manifest) {
    throw new SidecarStageError('argument-validation', 'unsupported-target');
  }
  return manifest;
}

export function externalBinaryName(target) {
  runtimeTarget(target);
  return `harness-node-${target}`;
}

export function assertAllowedRuntimeUrl(value, expectedArchive) {
  let url;
  try {
    url = new URL(value);
  } catch (cause) {
    throw new SidecarStageError('download-validation', 'invalid-url', {
      cause,
    });
  }
  if (
    url.origin !== NODE_DISTRIBUTION_ORIGIN ||
    url.username !== '' ||
    url.password !== '' ||
    url.search !== '' ||
    url.hash !== '' ||
    url.pathname !== `/dist/v${NODE_VERSION}/${expectedArchive}`
  ) {
    throw new SidecarStageError('download-validation', 'untrusted-url');
  }
  return url;
}

export function assertArchiveEntries(entries, expectedRoot) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new SidecarStageError('archive-validation', 'empty-archive');
  }
  const rootPrefix = `${expectedRoot}/`;
  for (const entry of entries) {
    if (
      typeof entry !== 'string' ||
      entry.length === 0 ||
      entry.includes('\0') ||
      entry.startsWith('/') ||
      entry.split('/').includes('..') ||
      (entry !== expectedRoot && !entry.startsWith(rootPrefix))
    ) {
      throw new SidecarStageError('archive-validation', 'unsafe-entry');
    }
  }
  return entries;
}

export async function sha256File(filePath) {
  const hash = createHash('sha256');
  try {
    for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  } catch (cause) {
    throw new SidecarStageError('checksum', 'unreadable-file', { cause });
  }
  return hash.digest('hex');
}

export async function verifyFileChecksum(filePath, expectedSha256) {
  const actualSha256 = await sha256File(filePath);
  if (actualSha256 !== expectedSha256) {
    throw new SidecarStageError('checksum', 'mismatch');
  }
  return actualSha256;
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
    throw new SidecarStageError('runtime-validation', 'identity-mismatch');
  }
  return identity;
}

export function assertNativeArchitectures(architectures, target) {
  const expected = runtimeTarget(target).machoArch;
  if (
    !Array.isArray(architectures) ||
    architectures.length === 0 ||
    architectures.some((value) => value !== expected)
  ) {
    throw new SidecarStageError('native-validation', 'architecture-mismatch');
  }
  return architectures;
}

export function createStagePlan({
  target,
  allowDownload = false,
  repositoryRoot = REPOSITORY_ROOT,
} = {}) {
  const targetConfig = runtimeTarget(target);
  const repository = resolve(repositoryRoot);
  const sidecarRoot = confinedPath(
    repository,
    join(repository, 'spikes', 'tauri-sidecar'),
    'escaped-sidecar-root',
  );
  const cacheRoot = confinedPath(
    sidecarRoot,
    join(sidecarRoot, '.cache'),
    'escaped-cache-root',
  );
  const stagingRoot = confinedPath(
    sidecarRoot,
    join(sidecarRoot, 'staging'),
    'escaped-staging-root',
  );
  const archivePath = confinedPath(
    cacheRoot,
    join(cacheRoot, 'node', targetConfig.archive),
    'escaped-archive-path',
  );
  const finalStage = confinedPath(
    stagingRoot,
    join(stagingRoot, target),
    'escaped-final-stage',
  );
  const tauriRoot = confinedPath(
    sidecarRoot,
    join(sidecarRoot, 'src-tauri'),
    'escaped-tauri-root',
  );
  const externalBinaryTarget = confinedPath(
    tauriRoot,
    join(tauriRoot, 'binaries', externalBinaryName(target)),
    'escaped-external-binary',
  );
  const sidecarResourceTarget = confinedPath(
    tauriRoot,
    join(tauriRoot, 'resources', 'sidecar'),
    'escaped-resource-root',
  );
  const runtimeUrl = assertAllowedRuntimeUrl(
    `${NODE_DISTRIBUTION_ORIGIN}/dist/v${NODE_VERSION}/${targetConfig.archive}`,
    targetConfig.archive,
  ).href;

  return Object.freeze({
    allowDownload,
    archivePath,
    cacheRoot,
    externalBinaryName: externalBinaryName(target),
    externalBinaryTarget,
    finalStage,
    repositoryRoot: repository,
    runtimeUrl,
    sidecarPackageRoot: join(sidecarRoot, 'sidecar'),
    sidecarResourceTarget,
    stagingRoot,
    target,
    targetConfig,
  });
}

export function parseStageArgs(argv) {
  let target;
  let allowDownload = false;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--target') {
      if (target !== undefined || argv[index + 1] === undefined) {
        throw new SidecarStageError('argument-validation', 'invalid-target');
      }
      target = argv[index + 1];
      index += 1;
    } else if (argument === '--download') {
      if (allowDownload) {
        throw new SidecarStageError(
          'argument-validation',
          'duplicate-download',
        );
      }
      allowDownload = true;
    } else {
      throw new SidecarStageError('argument-validation', 'unknown-argument');
    }
  }
  if (target === undefined) {
    throw new SidecarStageError('argument-validation', 'missing-target');
  }
  return { allowDownload, target };
}

async function pathExists(filePath) {
  try {
    await stat(filePath);
    return true;
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
}

async function downloadArchive(urlValue, destination, fetchImplementation) {
  let currentUrl = urlValue;
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    const response = await fetchImplementation(currentUrl, {
      redirect: 'manual',
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location || redirects === MAX_REDIRECTS) {
        throw new SidecarStageError('download', 'invalid-redirect');
      }
      const redirected = new URL(location, currentUrl);
      assertAllowedRuntimeUrl(
        redirected.href,
        new URL(urlValue).pathname.split('/').at(-1),
      );
      currentUrl = redirected.href;
      continue;
    }
    if (!response.ok || !response.body) {
      throw new SidecarStageError('download', 'request-failed');
    }
    await pipeline(
      Readable.fromWeb(response.body),
      createWriteStream(destination, { mode: 0o600 }),
    );
    return;
  }
  throw new SidecarStageError('download', 'redirect-limit');
}

async function runCommand(command, args, options, stage, errorClass) {
  try {
    return await execFile(command, args, {
      ...options,
      maxBuffer: MAX_COMMAND_OUTPUT_BYTES,
    });
  } catch (cause) {
    throw new SidecarStageError(stage, errorClass, { cause });
  }
}

async function listNativeModules(root) {
  const modules = [];
  if (!(await pathExists(root))) return modules;
  async function visit(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const entryPath = join(directory, entry.name);
      if (entry.isDirectory()) await visit(entryPath);
      else if (entry.isFile() && entry.name.endsWith('.node'))
        modules.push(entryPath);
    }
  }
  await visit(root);
  return modules.sort();
}

async function snapshotRootBindings(repositoryRoot) {
  const roots = [
    join(repositoryRoot, 'node_modules', 'better-sqlite3'),
    join(repositoryRoot, 'node_modules', 'node-pty'),
  ];
  const snapshot = new Map();
  for (const root of roots) {
    for (const filePath of await listNativeModules(root)) {
      snapshot.set(
        filePath.slice(repositoryRoot.length),
        await sha256File(filePath),
      );
    }
  }
  return snapshot;
}

export function assertNativeSnapshotUnchanged(before, after) {
  if (
    before.size !== after.size ||
    [...before].some(([key, value]) => after.get(key) !== value)
  ) {
    throw new SidecarStageError('root-isolation', 'native-module-mutated');
  }
}

async function inspectMachOArchitectures(filePaths) {
  const architectures = [];
  for (const filePath of filePaths) {
    const { stdout } = await runCommand(
      '/usr/bin/lipo',
      ['-archs', filePath],
      {},
      'native-validation',
      'architecture-inspection-failed',
    );
    const values = stdout.trim().split(/\s+/u).filter(Boolean);
    if (values.length !== 1) {
      throw new SidecarStageError(
        'native-validation',
        'unexpected-universal-binary',
      );
    }
    architectures.push(values[0]);
  }
  return architectures;
}

async function ensureArchive(plan, fetchImplementation) {
  await mkdir(dirname(plan.archivePath), { recursive: true, mode: 0o700 });
  if (!(await pathExists(plan.archivePath))) {
    if (!plan.allowDownload) {
      throw new SidecarStageError('cache', 'archive-miss');
    }
    const partialPath = `${plan.archivePath}.partial-${randomUUID()}`;
    try {
      await downloadArchive(plan.runtimeUrl, partialPath, fetchImplementation);
      await verifyFileChecksum(partialPath, plan.targetConfig.sha256);
      await rename(partialPath, plan.archivePath);
    } finally {
      await rm(partialPath, { force: true });
    }
  }
  await verifyFileChecksum(plan.archivePath, plan.targetConfig.sha256);
}

async function extractRuntime(plan, temporaryStage) {
  const { stdout } = await runCommand(
    '/usr/bin/tar',
    ['-tzf', plan.archivePath],
    {},
    'archive-validation',
    'list-failed',
  );
  assertArchiveEntries(
    stdout.split('\n').filter(Boolean),
    plan.targetConfig.archiveRoot,
  );

  const extractionRoot = join(temporaryStage, 'runtime-extract');
  await mkdir(extractionRoot, { recursive: true, mode: 0o700 });
  await runCommand(
    '/usr/bin/tar',
    ['-xzf', plan.archivePath, '-C', extractionRoot],
    {},
    'archive-extraction',
    'extract-failed',
  );
  return confinedPath(
    extractionRoot,
    join(extractionRoot, plan.targetConfig.archiveRoot),
    'escaped-runtime-root',
  );
}

async function readRuntimeIdentity(nodeExecutable) {
  const { stdout } = await runCommand(
    nodeExecutable,
    [
      '--input-type=module',
      '--eval',
      'process.stdout.write(JSON.stringify({version:process.version,modules:process.versions.modules,arch:process.arch,platform:process.platform}))',
    ],
    { env: {} },
    'runtime-validation',
    'identity-command-failed',
  );
  try {
    return JSON.parse(stdout);
  } catch (cause) {
    throw new SidecarStageError('runtime-validation', 'invalid-identity', {
      cause,
    });
  }
}

async function installNativeDependencies(plan, runtimeRoot, appRoot) {
  await copyFile(
    join(plan.sidecarPackageRoot, 'package.json'),
    join(appRoot, 'package.json'),
  );
  await copyFile(
    join(plan.sidecarPackageRoot, 'package-lock.json'),
    join(appRoot, 'package-lock.json'),
  );

  const nodeExecutable = join(runtimeRoot, 'bin', 'node');
  const npmCli = join(
    runtimeRoot,
    'lib',
    'node_modules',
    'npm',
    'bin',
    'npm-cli.js',
  );
  const npmCache = join(plan.cacheRoot, 'npm');
  await mkdir(npmCache, { recursive: true, mode: 0o700 });
  const environment = {
    HOME: join(appRoot, '.home'),
    PATH: `${join(runtimeRoot, 'bin')}:/usr/bin:/bin:/usr/sbin:/sbin`,
    npm_config_arch: plan.targetConfig.nodeArch,
    npm_config_build_from_source: 'true',
    npm_config_cache: npmCache,
    npm_config_nodedir: runtimeRoot,
    npm_config_platform: 'darwin',
    npm_config_runtime: 'node',
    npm_config_target: NODE_VERSION,
  };
  await mkdir(environment.HOME, { recursive: true, mode: 0o700 });
  const networkMode = plan.allowDownload ? '--prefer-offline' : '--offline';
  await runCommand(
    nodeExecutable,
    [
      npmCli,
      'ci',
      '--omit=dev',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      networkMode,
    ],
    { cwd: appRoot, env: environment },
    'dependency-install',
    'npm-ci-failed',
  );
  await runCommand(
    nodeExecutable,
    [
      npmCli,
      'rebuild',
      'better-sqlite3',
      'node-pty',
      '--build-from-source',
      networkMode,
    ],
    { cwd: appRoot, env: environment },
    'native-build',
    'npm-rebuild-failed',
  );
  await rm(environment.HOME, { recursive: true, force: true });

  const probe = [
    "import {createRequire} from 'node:module';",
    'const require=createRequire(import.meta.url);',
    "const Database=require('better-sqlite3');",
    "const database=new Database(':memory:');",
    'database.exec("CREATE TABLE proof(value TEXT NOT NULL); INSERT INTO proof VALUES (\'ready\')");',
    'database.close();',
    "const pty=require('node-pty');",
    "if(typeof pty.spawn!=='function') process.exit(2);",
  ].join('');
  await runCommand(
    nodeExecutable,
    ['--input-type=module', '--eval', probe],
    { cwd: appRoot, env: environment },
    'native-validation',
    'addon-load-failed',
  );
}

async function copyDirectoryContents(source, destination) {
  await mkdir(destination, { recursive: true, mode: 0o700 });
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const sourcePath = join(source, entry.name);
    const destinationPath = join(destination, entry.name);
    if (entry.isDirectory()) {
      await copyDirectoryContents(sourcePath, destinationPath);
    } else if (entry.isFile()) {
      await copyFile(sourcePath, destinationPath);
    } else {
      throw new SidecarStageError('resource-copy', 'unsupported-entry');
    }
  }
}

async function compileSidecar(plan, nodeExecutable, appRoot) {
  const distRoot = confinedPath(
    plan.sidecarPackageRoot,
    join(plan.sidecarPackageRoot, 'dist'),
    'escaped-build-output',
  );
  await rm(distRoot, { recursive: true, force: true });
  await runCommand(
    nodeExecutable,
    [
      join(plan.repositoryRoot, 'node_modules', 'typescript', 'bin', 'tsc'),
      '--project',
      join(plan.sidecarPackageRoot, 'tsconfig.json'),
    ],
    { cwd: plan.repositoryRoot, env: {} },
    'sidecar-compile',
    'typescript-failed',
  );

  const expectedEntries = [
    'helpers.js',
    'main.js',
    'native.js',
    'protocol.js',
    'registry.js',
    'sqlite.js',
  ];
  const actualEntries = (await readdir(distRoot, { withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();
  if (
    actualEntries.some((entry) => entry.endsWith('.test.js')) ||
    expectedEntries.some((entry) => !actualEntries.includes(entry))
  ) {
    throw new SidecarStageError('sidecar-compile', 'invalid-output');
  }
  await copyDirectoryContents(distRoot, appRoot);
}

async function copyProductionHelpers(plan, appRoot) {
  const sourceRoot = confinedPath(
    plan.repositoryRoot,
    join(plan.repositoryRoot, 'out', 'main'),
    'escaped-production-helper-root',
  );
  const destinationRoot = join(appRoot, 'production-helpers');
  const pending = [
    'pty-command-launcher.js',
    'mcp-launcher.js',
    'claude-activity-hook.js',
  ];
  const copied = new Set();
  let totalBytes = 0;
  while (pending.length > 0) {
    const relative = pending.pop();
    if (copied.has(relative)) continue;
    if (copied.size >= 32) {
      throw new SidecarStageError('production-helpers', 'dependency-capacity');
    }
    const source = confinedPath(
      sourceRoot,
      join(sourceRoot, relative),
      'escaped-production-helper',
    );
    const sourceStat = await stat(source).catch((cause) => {
      throw new SidecarStageError('production-helpers', 'missing-entry', {
        cause,
      });
    });
    if (!sourceStat.isFile() || sourceStat.size > 512 * 1024) {
      throw new SidecarStageError('production-helpers', 'invalid-entry');
    }
    totalBytes += sourceStat.size;
    if (totalBytes > 2 * 1024 * 1024) {
      throw new SidecarStageError('production-helpers', 'bundle-capacity');
    }
    const sourceText = await readFile(source, 'utf8');
    const importPattern = /(?:from\s*|import\s*)["'](\.\/[^"']+\.js)["']/gu;
    for (const match of sourceText.matchAll(importPattern)) {
      pending.push(normalize(join(dirname(relative), match[1])));
    }
    const destination = join(destinationRoot, relative);
    await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
    await copyFile(source, destination);
    copied.add(relative);
  }
}

async function preparePublishCandidates(
  plan,
  temporaryStage,
  externalBinary,
  appRoot,
) {
  const binaryParent = dirname(plan.externalBinaryTarget);
  const resourceParent = dirname(plan.sidecarResourceTarget);
  await mkdir(binaryParent, { recursive: true, mode: 0o700 });
  await mkdir(resourceParent, { recursive: true, mode: 0o700 });
  const binaryCandidate = confinedPath(
    binaryParent,
    join(binaryParent, `.harness-node-candidate-${randomUUID()}`),
    'escaped-binary-candidate',
  );
  const resourceCandidate = confinedPath(
    resourceParent,
    join(resourceParent, `.sidecar-candidate-${randomUUID()}`),
    'escaped-resource-candidate',
  );
  try {
    await copyFile(externalBinary, binaryCandidate);
    await chmod(binaryCandidate, 0o755);
    if (
      (await sha256File(binaryCandidate)) !== (await sha256File(externalBinary))
    ) {
      throw new SidecarStageError('publish-prepare', 'binary-copy-mismatch');
    }
    await copyDirectoryContents(appRoot, resourceCandidate);
    if (!(await pathExists(join(resourceCandidate, 'main.js')))) {
      throw new SidecarStageError('publish-prepare', 'missing-main');
    }
    if (!(await pathExists(join(resourceCandidate, 'manifest.json')))) {
      throw new SidecarStageError('publish-prepare', 'missing-manifest');
    }
    return [
      { candidate: temporaryStage, target: plan.finalStage },
      { candidate: binaryCandidate, target: plan.externalBinaryTarget },
      { candidate: resourceCandidate, target: plan.sidecarResourceTarget },
    ];
  } catch (error) {
    await rm(binaryCandidate, { force: true });
    await rm(resourceCandidate, { recursive: true, force: true });
    throw error;
  }
}

async function publishTransaction(items) {
  const records = items.map((item) => ({
    ...item,
    backup: `${item.target}.backup-${randomUUID()}`,
    hadTarget: false,
    installed: false,
  }));
  try {
    for (const record of records) {
      record.hadTarget = await pathExists(record.target);
      if (record.hadTarget) await rename(record.target, record.backup);
    }
    for (const record of records) {
      await rename(record.candidate, record.target);
      record.installed = true;
    }
  } catch (cause) {
    for (const record of [...records].reverse()) {
      if (record.installed) {
        await rm(record.target, { recursive: true, force: true });
      }
      if (record.hadTarget && (await pathExists(record.backup))) {
        await rename(record.backup, record.target);
      }
      if (await pathExists(record.candidate)) {
        await rm(record.candidate, { recursive: true, force: true });
      }
    }
    throw new SidecarStageError('publish', 'transaction-failed', { cause });
  }
  for (const record of records) {
    if (record.hadTarget) {
      await rm(record.backup, { recursive: true, force: true });
    }
  }
}

export async function stageSidecarRuntime(
  options,
  { fetchImplementation = globalThis.fetch } = {},
) {
  const plan = createStagePlan(options);
  if (process.platform !== 'darwin') {
    throw new SidecarStageError('host-validation', 'unsupported-platform');
  }
  if (process.arch !== plan.targetConfig.nodeArch) {
    throw new SidecarStageError('host-validation', 'architecture-mismatch');
  }
  if (typeof fetchImplementation !== 'function') {
    throw new SidecarStageError('download', 'missing-fetch');
  }

  const rootBindingsBefore = await snapshotRootBindings(plan.repositoryRoot);
  await ensureArchive(plan, fetchImplementation);
  await mkdir(plan.stagingRoot, { recursive: true, mode: 0o700 });
  const temporaryStage = await mkdtemp(
    join(plan.stagingRoot, `.${plan.target}-`),
  );
  try {
    const runtimeRoot = await extractRuntime(plan, temporaryStage);
    const sourceNode = join(runtimeRoot, 'bin', 'node');
    const identity = assertRuntimeIdentity(
      await readRuntimeIdentity(sourceNode),
      plan.target,
    );
    const binaryRoot = join(temporaryStage, 'binaries');
    const appRoot = join(temporaryStage, 'app');
    await mkdir(binaryRoot, { recursive: true, mode: 0o700 });
    await mkdir(appRoot, { recursive: true, mode: 0o700 });
    const externalBinary = join(binaryRoot, plan.externalBinaryName);
    await copyFile(sourceNode, externalBinary);
    await chmod(externalBinary, 0o755);
    await compileSidecar(plan, sourceNode, appRoot);
    await copyProductionHelpers(plan, appRoot);
    await installNativeDependencies(plan, runtimeRoot, appRoot);

    const nativeModules = await listNativeModules(
      join(appRoot, 'node_modules'),
    );
    if (nativeModules.length < 2) {
      throw new SidecarStageError('native-validation', 'missing-addon');
    }
    assertNativeArchitectures(
      await inspectMachOArchitectures([externalBinary, ...nativeModules]),
      plan.target,
    );
    assertNativeSnapshotUnchanged(
      rootBindingsBefore,
      await snapshotRootBindings(plan.repositoryRoot),
    );

    const manifest = {
      schemaVersion: 1,
      target: plan.target,
      nodeVersion: identity.version,
      nodeModuleAbi: identity.modules,
      nodeArchitecture: identity.arch,
      runtimeSha256: plan.targetConfig.sha256,
      runtimeBinarySha256: await sha256File(externalBinary),
      externalBinary: plan.externalBinaryName,
      nativeModules: {
        betterSqlite3: '12.11.1',
        nodePty: '1.1.0',
      },
    };
    const encodedManifest = `${JSON.stringify(manifest, null, 2)}\n`;
    await writeFile(join(temporaryStage, 'manifest.json'), encodedManifest, {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx',
    });
    await writeFile(join(appRoot, 'manifest.json'), encodedManifest, {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx',
    });
    await rm(join(appRoot, 'node_modules', '.bin'), {
      recursive: true,
      force: true,
    });
    await rm(join(temporaryStage, 'runtime-extract'), {
      recursive: true,
      force: true,
    });
    await publishTransaction(
      await preparePublishCandidates(
        plan,
        temporaryStage,
        externalBinary,
        appRoot,
      ),
    );
    return manifest;
  } catch (error) {
    await rm(temporaryStage, { recursive: true, force: true });
    if (error instanceof SidecarStageError) throw error;
    throw new SidecarStageError('staging', 'unexpected-failure', {
      cause: error,
    });
  }
}

async function main() {
  const options = parseStageArgs(process.argv.slice(2));
  const manifest = await stageSidecarRuntime(options);
  process.stdout.write(
    `${JSON.stringify({
      status: 'staged',
      target: manifest.target,
      nodeVersion: manifest.nodeVersion,
      nodeModuleAbi: manifest.nodeModuleAbi,
    })}\n`,
  );
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : undefined;
if (invokedPath && import.meta.url === pathToFileURL(invokedPath).href) {
  main().catch((error) => {
    const message =
      error instanceof SidecarStageError
        ? error.message
        : 'Tauri sidecar staging failed (unexpected-error)';
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  });
}
