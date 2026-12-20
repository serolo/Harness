#!/usr/bin/env node

import { execFile as execFileCallback, spawn } from 'node:child_process';
import { lstat, mkdtemp, realpath, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as pause } from 'node:timers/promises';
import { promisify } from 'node:util';

import {
  assertNativeImportedResult,
  createRepositorySmokeFixture,
  treeDigest,
} from './tauri-dev-shell-profile-smoke.mjs';
import {
  nativeHostTarget,
  stageDevShellRuntime,
} from './tauri-dev-shell-stage.mjs';
import {
  DevShellLaunchError,
  runDevShell,
  createOwnedProcessTracker,
  observeResumeProcesses,
  terminateTrackedOwnedProcesses,
  waitForOwnedProcessTreeExit,
} from './tauri-dev-shell.mjs';

const execFile = promisify(execFileCallback);
const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT_LIMIT = 256 * 1024;
const REPOSITORY_PROOFS = [
  'rendererBranchObserved',
  'mismatchedProjectDenied',
  'grantRevokedAfterRestart',
  'readBoundaryPreserved',
];
const RESULT_PROOFS = [
  ...REPOSITORY_PROOFS,
  'sourceUnchanged',
  'destinationReadOnly',
  'repositoryUnchanged',
  'pathsRedacted',
  'deterministicShutdown',
];

class TauriRepositorySmokeError extends Error {
  constructor(category) {
    super(`Tauri repository smoke failed (${category})`);
    this.name = 'TauriRepositorySmokeError';
    this.category = category;
  }
}

function hasExactKeys(value, keys) {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

export function assertRepositorySmokeArgs(argv) {
  if (argv.length !== 0) throw new TauriRepositorySmokeError('arguments');
  nativeHostTarget();
}

export function assertNativeRepositoryResult(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new TauriRepositorySmokeError('native-proof');
  const { repository, ...base } = value;
  if (
    base.routeCount !== 5 ||
    !hasExactKeys(repository, REPOSITORY_PROOFS) ||
    !REPOSITORY_PROOFS.every((key) => repository[key] === true)
  )
    throw new TauriRepositorySmokeError('native-proof');
  assertNativeImportedResult({ ...base, routeCount: 4 }, true);
  return value;
}

export function assertRepositorySmokeResult(value) {
  if (
    !hasExactKeys(value, [
      'schemaVersion',
      'status',
      'plainRouteCount',
      'grantedRouteCount',
      'relaunchRouteCount',
      'projectCount',
      'workspaceCount',
      'restartCount',
      ...RESULT_PROOFS,
    ]) ||
    value.schemaVersion !== 1 ||
    value.status !== 'passed' ||
    value.plainRouteCount !== 4 ||
    value.grantedRouteCount !== 5 ||
    value.relaunchRouteCount !== 4 ||
    value.projectCount !== 2 ||
    value.workspaceCount !== 3 ||
    value.restartCount !== 1 ||
    !RESULT_PROOFS.every((key) => value[key] === true)
  )
    throw new TauriRepositorySmokeError('incomplete-proof');
  return Object.freeze({ ...value });
}

export async function buildDevShellSmokeBundle({
  fixtureKnowledge = false,
} = {}) {
  const options = {
    cwd: REPOSITORY_ROOT,
    maxBuffer: 2 * 1024 * 1024,
    timeout: 240_000,
  };
  try {
    if (fixtureKnowledge)
      await stageDevShellRuntime({ fixtureKnowledge: true });
    else await execFile('npm', ['run', 'tauri:dev:stage'], options);
  } catch {
    throw new TauriRepositorySmokeError('bundle-stage');
  }

  return packageDevShell(options);
}

// Never mix comparison objects with the ordinary development build. No caller
// can supply a Cargo target, extra features, build options or executable.
export async function buildWorkflowComparisonBundle(signal) {
  signal.throwIfAborted();
  if (nativeHostTarget() !== 'aarch64-apple-darwin')
    throw new TauriRepositorySmokeError('architecture');
  const target = await mkdtemp(
    join(await realpath(tmpdir()), 'tauri-workflow-build-'),
  );
  const owner = await lstat(target);
  const check = async () => {
    const current = await lstat(target);
    if (
      !current.isDirectory() ||
      current.uid !== process.getuid() ||
      (current.mode & 0o777) !== 0o700 ||
      current.dev !== owner.dev ||
      current.ino !== owner.ino ||
      (await realpath(target)) !== target
    )
      throw new TauriRepositorySmokeError('bundle-owner');
  };
  const cleanup = async () => {
    await check();
    await rm(target, { recursive: true });
    await lstat(target).then(
      () => {
        throw new TauriRepositorySmokeError('bundle-residue');
      },
      (e) => {
        if (e.code !== 'ENOENT')
          throw new TauriRepositorySmokeError('bundle-residue');
      },
    );
  };
  try {
    await check();
    await packageDevShell({
      signal,
      cwd: REPOSITORY_ROOT,
      maxBuffer: 2 * 1024 * 1024,
      timeout: 240_000,
      env: {
        PATH: [
          dirname(process.execPath),
          join(homedir(), '.cargo/bin'),
          '/usr/bin:/bin:/usr/sbin:/sbin',
        ].join(':'),
        HOME: homedir(),
        TMPDIR: tmpdir(),
        CARGO_NET_OFFLINE: 'true',
        npm_config_offline: 'true',
        CARGO_TARGET_DIR: target,
      },
    });
    signal.throwIfAborted();
    await check();
    const executable = join(
      target,
      'debug/bundle/macos/Harness Tauri Development Shell.app/Contents/MacOS/harness-tauri-dev-shell',
    );
    return { executable, check, cleanup };
  } catch (error) {
    if (error.category !== 'build-owner') await cleanup();
    throw error;
  }
}

// The CLI starts Cargo, rustc and a renderer build. Losing just the CLI's PID
// cannot prove that its descendants stopped writing the disposable target.
async function packageComparison(args, options) {
  const { signal, cwd, env, timeout, maxBuffer } = options;
  signal.throwIfAborted();
  const child = spawn(process.execPath, args, {
    cwd,
    env,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let bytes = 0;
  let failed = false;
  const fail = () => {
    failed = true;
  };
  child.on('error', fail);
  for (const pipe of [child.stdout, child.stderr]) {
    pipe.on('error', fail);
    pipe.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > maxBuffer) fail();
    });
  }
  const closed = new Promise((resolve) =>
    child.once('close', (code, sig) => {
      if (code !== 0 || sig) fail();
      resolve(true);
    }),
  );
  if (!child.pid) throw new TauriRepositorySmokeError('bundle-build');
  const tracker = createOwnedProcessTracker(child.pid);
  const deadline = Date.now() + timeout;
  try {
    for (;;) {
      try {
        await observeResumeProcesses(tracker);
      } catch {
        fail();
      }
      if (failed || signal.aborted || Date.now() >= deadline) {
        fail();
        await terminateTrackedOwnedProcesses(tracker);
        if (!(await Promise.race([closed, pause(4000, false, { ref: false })])))
          throw new Error();
        break;
      }
      if (await Promise.race([closed, pause(250, false, { ref: false })]))
        break;
    }
    await waitForOwnedProcessTreeExit(tracker);
  } catch {
    // Keep the private target if process ownership or exit cannot be proved.
    throw new TauriRepositorySmokeError('build-owner');
  }
  if (failed || signal.aborted)
    throw new TauriRepositorySmokeError('bundle-build');
}

async function packageDevShell(options) {
  const args = [
    join(REPOSITORY_ROOT, 'node_modules', '@tauri-apps', 'cli', 'tauri.js'),
    'build',
    '--config',
    'spikes/tauri-dev-shell/src-tauri/tauri.conf.json',
    // The dev shell's 1024px PNG cannot be bundled directly as a macOS icon.
    // Reuse the existing packaged-spike icons without changing dev config.
    '--config',
    JSON.stringify({
      bundle: {
        icon: [
          '../../tauri-read-model/src-tauri/icons/icon.png',
          '../../tauri-read-model/src-tauri/icons/icon.icns',
        ],
      },
    }),
    '--bundles',
    'app',
    '--debug',
    '--no-sign',
    ...(options.signal ? ['--features', 'workflow-comparison'] : []),
  ];
  if (options.signal) return packageComparison(args, options);
  try {
    await execFile(process.execPath, args, {
      ...options,
      env: {
        ...process.env,
        CARGO_TARGET_DIR: join(
          REPOSITORY_ROOT,
          'spikes/tauri-dev-shell/src-tauri/target',
        ),
      },
    });
  } catch {
    throw new TauriRepositorySmokeError('bundle-build');
  }
}

async function runNativeRepositorySmoke() {
  await buildDevShellSmokeBundle();
  const fixture = await createRepositorySmokeFixture();
  const { checkout, home, sourceProfileRoot, destinationParent, evidence } =
    fixture;
  try {
    const fixtureRoots = [sourceProfileRoot, destinationParent, checkout];
    const snapshot = () => Promise.all(fixtureRoots.map(treeDigest));
    const original = await snapshot();
    const output = [];
    let outputBytes = 0;
    const captureOutput = (chunk) => {
      outputBytes += chunk.length;
      if (outputBytes <= OUTPUT_LIMIT) output.push(chunk);
    };
    const launch = (repositorySmoke) =>
      runDevShell(
        {
          smoke: true,
          profileMode: 'imported-read-only',
          importedSmokeRestart: repositorySmoke === 'granted',
        },
        { profileHome: home, captureOutput, repositorySmoke },
      );

    const plain = assertNativeImportedResult(
      (await launch('plain')).result,
      false,
    );
    const afterPlain = await snapshot();
    const granted = assertNativeRepositoryResult(
      (await launch('granted')).result,
    );
    const afterGrant = await snapshot();
    const relaunch = assertNativeImportedResult(
      (await launch('plain')).result,
      false,
    );
    const afterRelaunch = await snapshot();
    const launches = [plain, granted, relaunch];
    const unchanged = (index) =>
      [afterPlain, afterGrant, afterRelaunch].every(
        (after) => after[index] === original[index],
      );

    if (
      launches.some(
        ({ projectCount, workspaceCount }) =>
          projectCount !== evidence.projectCount ||
          workspaceCount !== evidence.workspaceCount,
      )
    )
      throw new TauriRepositorySmokeError('fixture-counts');
    if (outputBytes > OUTPUT_LIMIT)
      throw new TauriRepositorySmokeError('output-capacity');
    const captured = Buffer.concat(output, outputBytes).toString('utf8');
    const pathsRedacted = ![
      home,
      '/Volumes/External',
      'Private Fixture',
      'Private Workspace',
      'fixture-live-branch',
      'feature/private-',
      'private-account',
      'legacy-token',
      'fixture-secret-ciphertext',
      'smoke-token-looking-value',
    ].some((sentinel) => captured.includes(sentinel));
    return assertRepositorySmokeResult({
      schemaVersion: 1,
      status: 'passed',
      plainRouteCount: plain.routeCount,
      grantedRouteCount: granted.routeCount,
      relaunchRouteCount: relaunch.routeCount,
      projectCount: evidence.projectCount,
      workspaceCount: evidence.workspaceCount,
      restartCount: launches.reduce(
        (total, value) => total + value.restartCount,
        0,
      ),
      ...granted.repository,
      sourceUnchanged: unchanged(0),
      destinationReadOnly: unchanged(1),
      repositoryUnchanged: unchanged(2),
      pathsRedacted:
        pathsRedacted && launches.every((value) => value.pathsRedacted),
      deterministicShutdown: launches.every(
        (value) => value.deterministicShutdown,
      ),
    });
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}

async function main() {
  assertRepositorySmokeArgs(process.argv.slice(2));
  process.stdout.write(`${JSON.stringify(await runNativeRepositorySmoke())}\n`);
}

const invoked = process.argv[1]
  ? pathToFileURL(resolve(process.argv[1])).href
  : undefined;
if (invoked === import.meta.url) {
  main().catch((error) => {
    const details =
      error instanceof DevShellLaunchError
        ? ` (${error.stage}/${error.category})`
        : error instanceof TauriRepositorySmokeError
          ? ` (${error.category})`
          : '';
    process.stderr.write(`Tauri repository smoke failed${details}\n`);
    process.exitCode = 1;
  });
}
