#!/usr/bin/env node

import { execFile as execFileCallback } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { builtinModules } from 'node:module';
import {
  chmod,
  copyFile,
  lstat,
  realpath,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFile = promisify(execFileCallback);
const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const NODE_VERSION = '22.12.0';
const NODE_MODULE_ABI = '127';
const NODE_ORIGIN = 'https://nodejs.org';
const COMMAND_OUTPUT_LIMIT = 1024 * 1024;
const NODE_BUILTINS = new Set([
  ...builtinModules,
  ...builtinModules.map((name) => `node:${name}`),
]);

export const DEV_SHELL_RUNTIME_TARGETS = Object.freeze({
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

export class DevShellStageError extends Error {
  constructor(stage, category, options) {
    super(`Tauri dev-shell staging failed at ${stage} (${category})`, options);
    this.name = 'DevShellStageError';
    this.stage = stage;
    this.category = category;
  }
}

function confined(root, candidate, category = 'escaped-root') {
  const canonicalRoot = resolve(root);
  const canonicalCandidate = resolve(candidate);
  if (
    canonicalCandidate !== canonicalRoot &&
    !canonicalCandidate.startsWith(`${canonicalRoot}${sep}`)
  ) {
    throw new DevShellStageError('path', category);
  }
  return canonicalCandidate;
}

async function pathExists(path) {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
}

export function runtimeTarget(target) {
  const configuration = DEV_SHELL_RUNTIME_TARGETS[target];
  if (!configuration) {
    throw new DevShellStageError('arguments', 'unsupported-target');
  }
  return configuration;
}

export function nativeHostTarget(
  platform = process.platform,
  arch = process.arch,
) {
  if (platform !== 'darwin') {
    throw new DevShellStageError('host', 'unsupported-platform');
  }
  if (arch === 'arm64') return 'aarch64-apple-darwin';
  if (arch === 'x64') return 'x86_64-apple-darwin';
  throw new DevShellStageError('host', 'unsupported-architecture');
}

export function assertNativeHostTarget(
  target,
  platform = process.platform,
  arch = process.arch,
) {
  if (target !== nativeHostTarget(platform, arch)) {
    throw new DevShellStageError('host', 'architecture-mismatch');
  }
  return target;
}

export function externalBinaryName(target) {
  runtimeTarget(target);
  return `harness-dev-shell-node-${target}`;
}

export function assertAllowedRuntimeUrl(value, expectedArchive) {
  let url;
  try {
    url = new URL(value);
  } catch (cause) {
    throw new DevShellStageError('download', 'invalid-url', { cause });
  }
  if (
    url.protocol !== 'https:' ||
    url.origin !== NODE_ORIGIN ||
    url.username !== '' ||
    url.password !== '' ||
    url.search !== '' ||
    url.hash !== '' ||
    url.pathname !== `/dist/v${NODE_VERSION}/${expectedArchive}`
  ) {
    throw new DevShellStageError('download', 'untrusted-url');
  }
  return url;
}

export function assertArchiveEntries(entries, expectedRoot) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new DevShellStageError('archive', 'empty');
  }
  const prefix = `${expectedRoot}/`;
  for (const entry of entries) {
    if (
      typeof entry !== 'string' ||
      entry.length === 0 ||
      entry.includes('\0') ||
      entry.startsWith('/') ||
      entry.split('/').includes('..') ||
      (entry !== expectedRoot && !entry.startsWith(prefix))
    ) {
      throw new DevShellStageError('archive', 'unsafe-entry');
    }
  }
  return entries;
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
    throw new DevShellStageError('runtime', 'identity-mismatch');
  }
  return identity;
}

export function assertNativeArchitectures(architectures, target) {
  const expected = runtimeTarget(target).machoArch;
  if (
    !Array.isArray(architectures) ||
    architectures.length !== 2 ||
    architectures.some((architecture) => architecture !== expected)
  ) {
    throw new DevShellStageError('native', 'architecture-mismatch');
  }
  return architectures;
}

export async function sha256File(path) {
  const hash = createHash('sha256');
  try {
    for await (const chunk of createReadStream(path)) hash.update(chunk);
  } catch (cause) {
    throw new DevShellStageError('checksum', 'unreadable', { cause });
  }
  return hash.digest('hex');
}

async function collectSourceFiles(root, current = root) {
  const files = [];
  for (const entry of (await readdir(current, { withFileTypes: true })).sort(
    (left, right) => left.name.localeCompare(right.name),
  )) {
    const path = join(current, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectSourceFiles(root, path)));
    } else if (
      entry.isFile() &&
      entry.name.endsWith('.ts') &&
      !entry.name.endsWith('.test.ts')
    ) {
      files.push(path);
    }
  }
  return files;
}

const ADDON = 'basicsearchreplay_rs.node';
const KNOWLEDGE_SOURCES = [
  'Cargo.lock',
  'Cargo.toml',
  'build.rs',
  'src/lib.rs',
  'src/port.rs',
  'index.cjs',
];

export async function verifyKnowledgeAddon(root, node, target, digest) {
  try {
    const file = join(root, ADDON);
    const metadata = await lstat(file);
    if (
      target !== 'aarch64-apple-darwin' ||
      !metadata.isFile() ||
      metadata.nlink !== 1 ||
      metadata.size > 16 * 1024 * 1024 ||
      (await realpath(file)) !== file ||
      (await sha256File(file)) !== digest ||
      (await execFile('/usr/bin/lipo', ['-archs', file])).stdout.trim() !==
        'arm64'
    )
      throw Error();
    const probe = await execFile(
      node,
      [
        '-e',
        `
      const fs=require('node:fs');
      const fd=fs.openSync('./basicsearchreplay_rs.node',fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
      const stat=fs.fstatSync(fd);
      if(!stat.isFile()||stat.nlink!==1||stat.size>16*1024*1024||require('node:crypto').createHash('sha256').update(fs.readFileSync(fd)).digest('hex')!==process.argv[1]) process.exit(1);
      const binding={exports:{}};
      process.dlopen(binding,'/dev/fd/'+fd);
      fs.closeSync(fd);
      const addon=binding.exports;
      if(process.version!=='v22.12.0'||process.arch!=='arm64'||addon.replay('{"tokens":[],"candidates":[],"limit":1}')!=='[]') process.exit(1);
      process.stdout.write('ok');
    `,
        digest,
      ],
      { cwd: root, env: {}, timeout: 10000 },
    );
    if (probe.stdout !== 'ok') throw Error();
  } catch {
    throw new DevShellStageError('knowledge', 'invalid-addon');
  }
}

async function stageKnowledgeAddon(plan, temporaryStage, appRoot, node) {
  if (plan.target !== 'aarch64-apple-darwin')
    throw new DevShellStageError('knowledge', 'target');
  const buildRoot = join(temporaryStage, 'knowledge');
  await mkdir(join(buildRoot, 'src'), { recursive: true, mode: 0o700 });
  for (const file of KNOWLEDGE_SOURCES) {
    const source = join(plan.spikeRoot, 'knowledge-search-rs', file);
    if ((await realpath(source)) !== source)
      throw new DevShellStageError('knowledge', 'source');
    await copyFile(source, join(buildRoot, file));
  }
  const { PATH, HOME, CARGO_HOME, RUSTUP_HOME } = process.env;
  try {
    await execFile(
      'cargo',
      [
        'build',
        '--release',
        '--locked',
        '--offline',
        '--target',
        plan.target,
        '--target-dir',
        'target',
      ],
      {
        cwd: buildRoot,
        env: { PATH, HOME, CARGO_HOME, RUSTUP_HOME },
        timeout: 180000,
      },
    );
  } catch {
    throw new DevShellStageError('knowledge', 'locked-build');
  }
  const file = join(appRoot, ADDON);
  await copyFile(
    join(
      buildRoot,
      'target',
      plan.target,
      'release/libbasicsearchreplay_rs.dylib',
    ),
    file,
  );
  const digest = await sha256File(file);
  await verifyKnowledgeAddon(appRoot, node, plan.target, digest);
  await rm(buildRoot, { recursive: true, force: true });
  return digest;
}

export async function calculateSourceDigest(plan, fixtureKnowledge) {
  const hash = createHash('sha256');
  const roots = [
    join(plan.repositoryRoot, 'src', 'main'),
    join(plan.repositoryRoot, 'src', 'shared'),
  ];
  const files = [];
  for (const root of roots) files.push(...(await collectSourceFiles(root)));
  files.push(
    join(plan.sidecarPackageRoot, 'package.json'),
    join(plan.sidecarPackageRoot, 'package-lock.json'),
    join(plan.repositoryRoot, 'scripts', 'tauri-dev-shell-agent-login.mjs'),
    join(plan.repositoryRoot, 'scripts', 'tauri-dev-shell-agent-runtime.mjs'),
  );
  files.push(
    join(plan.repositoryRoot, 'src/main/tauri/devShellKnowledgePages.json'),
    join(plan.repositoryRoot, 'src/main/tauri/devShellKnowledgeActivity.json'),
    join(plan.repositoryRoot, 'scripts/tauri-dev-shell-stage.mjs'),
  );
  if (fixtureKnowledge) {
    hash.update(plan.target).update(NODE_VERSION);
    for (const file of KNOWLEDGE_SOURCES)
      files.push(join(plan.spikeRoot, 'knowledge-search-rs', file));
  }
  for (const path of files.sort()) {
    hash.update(path.slice(plan.repositoryRoot.length));
    hash.update(await readFile(path));
  }
  return hash.digest('hex');
}

export function createDevShellStagePlan({
  target,
  repositoryRoot = REPOSITORY_ROOT,
}) {
  const targetConfig = runtimeTarget(target);
  const repository = resolve(repositoryRoot);
  const spikeRoot = confined(
    repository,
    join(repository, 'spikes', 'tauri-dev-shell'),
  );
  const cacheRoot = confined(spikeRoot, join(spikeRoot, '.cache'));
  const stagingRoot = confined(spikeRoot, join(spikeRoot, 'staging'));
  return Object.freeze({
    archivePath: confined(
      cacheRoot,
      join(cacheRoot, 'node', targetConfig.archive),
    ),
    cacheRoot,
    externalBinaryTarget: confined(
      spikeRoot,
      join(spikeRoot, 'src-tauri', 'binaries', externalBinaryName(target)),
    ),
    finalStage: confined(stagingRoot, join(stagingRoot, target)),
    nativeRoot: confined(
      stagingRoot,
      join(stagingRoot, target, 'app', 'node_modules'),
    ),
    repositoryRoot: repository,
    resourceTarget: confined(
      spikeRoot,
      join(spikeRoot, 'src-tauri', 'resources', 'dev-shell'),
    ),
    runtimeUrl: assertAllowedRuntimeUrl(
      `${NODE_ORIGIN}/dist/v${NODE_VERSION}/${targetConfig.archive}`,
      targetConfig.archive,
    ).href,
    sidecarPackageRoot: confined(spikeRoot, join(spikeRoot, 'sidecar')),
    spikeRoot,
    stagingRoot,
    target,
    targetConfig,
  });
}

export function parseStageArgs(argv) {
  let target;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] !== '--target' || target !== undefined) {
      throw new DevShellStageError('arguments', 'invalid');
    }
    target = argv[index + 1];
    index += 1;
  }
  if (target === undefined || argv.length !== 2) {
    throw new DevShellStageError('arguments', 'invalid');
  }
  assertNativeHostTarget(target);
  return { target };
}

async function existingStage(plan, sourceDigest, fixtureKnowledge) {
  const manifestPath = join(plan.resourceTarget, 'stage-manifest.json');
  const nativePaths = [
    join(
      plan.resourceTarget,
      'node_modules',
      'better-sqlite3',
      'build',
      'Release',
      'better_sqlite3.node',
    ),
    join(
      plan.resourceTarget,
      'node_modules',
      'node-pty',
      'build',
      'Release',
      'pty.node',
    ),
  ];
  try {
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    if (
      manifest.schemaVersion !== 1 ||
      manifest.target !== plan.target ||
      manifest.sourceDigest !== sourceDigest ||
      manifest.nodeVersion !== `v${NODE_VERSION}` ||
      manifest.nodeModuleAbi !== NODE_MODULE_ABI ||
      !(await pathExists(join(plan.resourceTarget, 'main.js'))) ||
      (await pathExists(join(plan.resourceTarget, 'node_modules', '.bin')))
    ) {
      return undefined;
    }
    const identity = assertRuntimeIdentity(
      JSON.parse(
        (
          await execFile(plan.externalBinaryTarget, [
            '-p',
            'JSON.stringify({version:process.version,modules:process.versions.modules,arch:process.arch,platform:process.platform})',
          ])
        ).stdout,
      ),
      plan.target,
    );
    if (fixtureKnowledge) {
      const digest = manifest.knowledgeDigest;
      if (
        typeof digest !== 'string' ||
        !/^[a-f0-9]{64}$/.test(digest) ||
        (await sha256File(manifestPath)) !==
          (await sha256File(
            join(plan.finalStage, 'app/stage-manifest.json'),
          )) ||
        (await sha256File(join(plan.resourceTarget, 'main.js'))) !==
          manifest.knowledgeLoaderDigest
      )
        return undefined;
      await verifyKnowledgeAddon(
        plan.resourceTarget,
        plan.externalBinaryTarget,
        plan.target,
        digest,
      );
    } else if (
      manifest.knowledgeDigest ||
      (await pathExists(join(plan.resourceTarget, ADDON)))
    )
      return undefined;
    const architectures = [];
    for (const nativePath of nativePaths) {
      architectures.push(
        (await execFile('/usr/bin/lipo', ['-archs', nativePath])).stdout.trim(),
      );
    }
    assertNativeArchitectures(architectures, plan.target);
    return Object.freeze({
      architecture: identity.arch,
      cached: true,
      externalBinary: plan.externalBinaryTarget,
      nodeModuleAbi: identity.modules,
      nodeVersion: identity.version,
      resourceRoot: plan.resourceTarget,
      target: plan.target,
    });
  } catch {
    return undefined;
  }
}

async function ensureRuntimeArchive(plan) {
  await mkdir(dirname(plan.archivePath), { recursive: true, mode: 0o700 });
  if (!(await pathExists(plan.archivePath))) {
    const response = await fetch(plan.runtimeUrl, { redirect: 'error' });
    if (!response.ok) {
      throw new DevShellStageError('download', 'request-failed');
    }
    const temporary = `${plan.archivePath}.partial-${randomUUID()}`;
    try {
      await writeFile(temporary, Buffer.from(await response.arrayBuffer()), {
        mode: 0o600,
        flag: 'wx',
      });
      await rename(temporary, plan.archivePath);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
  }
  if ((await sha256File(plan.archivePath)) !== plan.targetConfig.sha256) {
    throw new DevShellStageError('checksum', 'mismatch');
  }
}

async function installNativeDependencies(plan, runtimeRoot, appRoot) {
  await Promise.all([
    copyFile(
      join(plan.sidecarPackageRoot, 'package.json'),
      join(appRoot, 'package.json'),
    ),
    copyFile(
      join(plan.sidecarPackageRoot, 'package-lock.json'),
      join(appRoot, 'package-lock.json'),
    ),
  ]);
  const node = join(runtimeRoot, 'bin', 'node');
  const npmCli = join(
    runtimeRoot,
    'lib',
    'node_modules',
    'npm',
    'bin',
    'npm-cli.js',
  );
  const installEnvironment = {
    ...process.env,
    PATH: `${join(runtimeRoot, 'bin')}:/usr/bin:/bin:/usr/sbin:/sbin`,
    npm_config_arch: plan.targetConfig.nodeArch,
    npm_config_build_from_source: 'true',
    npm_config_cache: join(plan.cacheRoot, 'npm'),
    npm_config_nodedir: runtimeRoot,
    npm_config_platform: 'darwin',
    npm_config_runtime: 'node',
    npm_config_target: NODE_VERSION,
  };
  await execFile(
    node,
    [npmCli, 'ci', '--omit=dev', '--no-audit', '--no-fund'],
    {
      cwd: appRoot,
      env: installEnvironment,
      maxBuffer: COMMAND_OUTPUT_LIMIT,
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
      env: installEnvironment,
      maxBuffer: COMMAND_OUTPUT_LIMIT,
    },
  );

  const probe = [
    "const Database=require('better-sqlite3');",
    "const db=new Database(':memory:');",
    "db.exec('CREATE TABLE proof(value TEXT)');db.close();",
    "const pty=require('node-pty');",
    "if(typeof pty.spawn!=='function')process.exit(2);",
  ].join('');
  await execFile(node, ['--eval', probe], {
    cwd: appRoot,
    env: installEnvironment,
    maxBuffer: COMMAND_OUTPUT_LIMIT,
  });

  // npm generates command shims for install-time tooling. They are not used by
  // the sidecar and can retain absolute links into this disposable stage.
  await rm(confined(appRoot, join(appRoot, 'node_modules', '.bin')), {
    recursive: true,
    force: true,
  });
}

export function createDevShellBuildPlugins(repositoryRoot) {
  const loggingPath = join(repositoryRoot, 'src', 'main', 'logging.ts');
  const loggingPathWithoutExtension = loggingPath.slice(0, -3);
  const virtualLoggingId = '\0harness-tauri-dev-shell-logging';
  return [
    {
      name: 'harness-tauri-dev-shell-logging',
      enforce: 'pre',
      resolveId(source, importer) {
        if (source === loggingPath || source === loggingPathWithoutExtension) {
          return virtualLoggingId;
        }
        if (importer !== undefined && source.startsWith('.')) {
          const candidate = resolve(dirname(importer), source);
          if (
            candidate === loggingPath ||
            candidate === loggingPathWithoutExtension
          ) {
            return virtualLoggingId;
          }
        }
        return null;
      },
      load(id) {
        if (id !== virtualLoggingId) return null;
        // GithubClient has one optional debug fallback. The disposable sidecar keeps
        // diagnostics content-free and must not pull Electron logging into its closure.
        return 'export const logger = Object.freeze({ debug() {} });';
      },
    },
  ];
}

export function assertSidecarBundleSource(source) {
  if (typeof source !== 'string') {
    throw new DevShellStageError('bundle', 'invalid-source');
  }
  if (/\b(?:from\s+|import\s*(?:\(|))["']electron["']/u.test(source)) {
    throw new DevShellStageError('bundle', 'electron-import');
  }
  // Rollup emits each remaining external as a single top-level ESM import.
  // Anchoring avoids treating dependency docs/examples embedded in the bundle as code.
  const imports = source.matchAll(
    /^import\s+(?:[^;\n]*\sfrom\s+)?["']([^"']+)["'];?$/gmu,
  );
  for (const match of imports) {
    const specifier = match[1];
    if (
      !NODE_BUILTINS.has(specifier) &&
      specifier !== 'better-sqlite3' &&
      specifier !== 'node-pty'
    ) {
      throw new DevShellStageError('bundle', 'unmanaged-import');
    }
  }
  return source;
}

async function bundleSidecar(plan, bundleRoot, knowledgeDigest) {
  const { build } = await import('vite');
  await build({
    configFile: false,
    define: {
      __KNOWLEDGE_ADDON_SHA256__: JSON.stringify(knowledgeDigest ?? ''),
    },
    logLevel: 'warn',
    plugins: createDevShellBuildPlugins(plan.repositoryRoot),
    ssr: { noExternal: true },
    resolve: {
      alias: { '@shared': join(plan.repositoryRoot, 'src', 'shared') },
    },
    build: {
      ssr: join(
        plan.repositoryRoot,
        'src',
        'main',
        'tauri',
        'devShellSidecar.ts',
      ),
      outDir: bundleRoot,
      emptyOutDir: true,
      sourcemap: false,
      rollupOptions: {
        external: (id) =>
          id === 'better-sqlite3' ||
          id === 'node-pty' ||
          id.startsWith('node:'),
        output: {
          format: 'es',
          entryFileNames: 'main.js',
          inlineDynamicImports: true,
        },
      },
    },
  });
  const entry = join(bundleRoot, 'main.js');
  const source = await readFile(entry, 'utf8');
  assertSidecarBundleSource(source);
  return entry;
}

async function publish(plan, temporaryStage, runtimeRoot, appRoot) {
  const binaryCandidate = `${plan.externalBinaryTarget}.candidate-${randomUUID()}`;
  const resourceCandidate = `${plan.resourceTarget}.candidate-${randomUUID()}`;
  await Promise.all([
    mkdir(dirname(plan.externalBinaryTarget), {
      recursive: true,
      mode: 0o700,
    }),
    mkdir(dirname(plan.resourceTarget), { recursive: true, mode: 0o700 }),
  ]);
  const installs = [
    [temporaryStage, plan.finalStage],
    [binaryCandidate, plan.externalBinaryTarget],
    [resourceCandidate, plan.resourceTarget],
  ].map(([candidate, target]) => ({
    backup: `${target}.backup-${randomUUID()}`,
    candidate,
    hadTarget: false,
    installed: false,
    target,
  }));
  try {
    await copyFile(join(runtimeRoot, 'bin', 'node'), binaryCandidate);
    await chmod(binaryCandidate, 0o755);
    await cp(appRoot, resourceCandidate, { recursive: true });
    for (const install of installs) {
      install.hadTarget = await pathExists(install.target);
      if (install.hadTarget) await rename(install.target, install.backup);
    }
    for (const install of installs) {
      await rename(install.candidate, install.target);
      install.installed = true;
    }
    for (const install of installs) {
      if (install.hadTarget) {
        await rm(install.backup, { recursive: true, force: true });
      }
    }
  } catch (error) {
    for (const install of [...installs].reverse()) {
      if (install.installed) {
        await rm(install.target, { recursive: true, force: true });
      }
      if (install.hadTarget && (await pathExists(install.backup))) {
        await rename(install.backup, install.target);
      }
      if (await pathExists(install.candidate)) {
        await rm(install.candidate, { recursive: true, force: true });
      }
    }
    throw new DevShellStageError('publish', 'transaction-failed', {
      cause: error,
    });
  }
}

export async function stageDevShellRuntime({
  target = nativeHostTarget(),
  fixtureKnowledge = false,
  repositoryRoot = REPOSITORY_ROOT,
} = {}) {
  assertNativeHostTarget(target);
  const plan = createDevShellStagePlan({ target, repositoryRoot });
  const sourceDigest = await calculateSourceDigest(plan, fixtureKnowledge);
  const cached = await existingStage(plan, sourceDigest, fixtureKnowledge);
  if (cached !== undefined) return cached;
  await ensureRuntimeArchive(plan);
  await mkdir(plan.stagingRoot, { recursive: true, mode: 0o700 });
  const temporaryStage = await mkdtemp(join(plan.stagingRoot, `.${target}-`));
  try {
    const listing = await execFile('/usr/bin/tar', ['-tzf', plan.archivePath], {
      maxBuffer: COMMAND_OUTPUT_LIMIT,
    });
    assertArchiveEntries(
      listing.stdout.split('\n').filter(Boolean),
      plan.targetConfig.archiveRoot,
    );
    await execFile('/usr/bin/tar', [
      '-xzf',
      plan.archivePath,
      '-C',
      temporaryStage,
    ]);
    const runtimeRoot = join(temporaryStage, plan.targetConfig.archiveRoot);
    const node = join(runtimeRoot, 'bin', 'node');
    const identity = assertRuntimeIdentity(
      JSON.parse(
        (
          await execFile(node, [
            '-p',
            'JSON.stringify({version:process.version,modules:process.versions.modules,arch:process.arch,platform:process.platform})',
          ])
        ).stdout,
      ),
      target,
    );
    const appRoot = join(temporaryStage, 'app');
    const bundleRoot = join(temporaryStage, 'bundle');
    await mkdir(appRoot, { recursive: true, mode: 0o700 });
    await installNativeDependencies(plan, runtimeRoot, appRoot);
    const knowledgeDigest = fixtureKnowledge
      ? await stageKnowledgeAddon(plan, temporaryStage, appRoot, node)
      : undefined;
    const entry = await bundleSidecar(plan, bundleRoot, knowledgeDigest);
    await copyFile(entry, join(appRoot, 'main.js'));
    await writeFile(
      join(appRoot, 'stage-manifest.json'),
      `${JSON.stringify({
        nodeModuleAbi: NODE_MODULE_ABI,
        nodeVersion: `v${NODE_VERSION}`,
        schemaVersion: 1,
        sourceDigest,
        knowledgeDigest,
        knowledgeLoaderDigest: fixtureKnowledge
          ? await sha256File(entry)
          : undefined,
        target,
      })}\n`,
      { mode: 0o600 },
    );
    await rm(bundleRoot, { recursive: true, force: true });

    const nativePaths = [
      join(
        appRoot,
        'node_modules',
        'better-sqlite3',
        'build',
        'Release',
        'better_sqlite3.node',
      ),
      join(appRoot, 'node_modules', 'node-pty', 'build', 'Release', 'pty.node'),
    ];
    const architectures = [];
    for (const nativePath of nativePaths) {
      const result = await execFile('/usr/bin/lipo', ['-archs', nativePath]);
      architectures.push(result.stdout.trim());
    }
    assertNativeArchitectures(architectures, target);
    await publish(plan, temporaryStage, runtimeRoot, appRoot);
    return Object.freeze({
      architecture: identity.arch,
      cached: false,
      externalBinary: plan.externalBinaryTarget,
      nodeModuleAbi: identity.modules,
      nodeVersion: identity.version,
      resourceRoot: plan.resourceTarget,
      target,
    });
  } catch (error) {
    await rm(temporaryStage, { recursive: true, force: true });
    throw error;
  }
}

async function main() {
  const options =
    process.argv.length === 2
      ? { target: nativeHostTarget() }
      : parseStageArgs(process.argv.slice(2));
  const result = await stageDevShellRuntime(options);
  process.stdout.write(
    `${JSON.stringify({
      architecture: result.architecture,
      nodeModuleAbi: result.nodeModuleAbi,
      nodeVersion: result.nodeVersion,
      target: result.target,
    })}\n`,
  );
}

const invoked = process.argv[1] ? resolve(process.argv[1]) : undefined;
if (invoked && import.meta.url === pathToFileURL(invoked).href) {
  main().catch((error) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : 'Tauri dev-shell staging failed'}\n`,
    );
    process.exitCode = 1;
  });
}
