#!/usr/bin/env node

import { execFile as execFileCallback, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFile = promisify(execFileCallback);

const PREFIX = 'harness-tauri-promotion-smoke-';
const MAX_BYTES = 64 * 1024;
const DEFAULT_TIMEOUT_MS = 90_000;

export const PROMOTION_SCENARIOS = Object.freeze([
  'all',
  'db-ownership',
  'credential-reauth',
  'updater-all',
  'lifecycle',
]);

export class PromotionSmokeError extends Error {
  constructor(stage, category, options) {
    super(`Tauri promotion smoke failed at ${stage} (${category})`, options);
    this.name = 'PromotionSmokeError';
    this.stage = stage;
    this.category = category;
  }
}

export function parseSmokeArgs(argv) {
  const hostTarget =
    process.arch === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin';
  let appPath = resolve(
    `spikes/tauri-promotion/src-tauri/target/${hostTarget}/release/bundle/macos/Harness Tauri Promotion Proof.app`,
  );
  let timeoutMs = DEFAULT_TIMEOUT_MS;
  let scenario = 'all';
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--app') appPath = argv[++index];
    else if (argv[index] === '--timeout-ms') timeoutMs = Number(argv[++index]);
    else if (argv[index] === '--scenario') scenario = argv[++index];
    else throw new PromotionSmokeError('arguments', 'invalid');
  }
  if (
    !isAbsolute(appPath) ||
    !appPath.endsWith('.app') ||
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1_000 ||
    timeoutMs > 300_000 ||
    !PROMOTION_SCENARIOS.includes(scenario)
  ) {
    throw new PromotionSmokeError('arguments', 'invalid');
  }
  return { appPath, timeoutMs, scenario };
}

export function assertPromotionSmokeResult(value) {
  const fields = [
    'schemaVersion',
    'status',
    'scenario',
    'architecture',
    'nativeExecution',
    'controlAuthenticated',
    'workspaceOpened',
    'terminalOpened',
    'throughputBytes',
    'terminalNative',
    'throughputSha256',
    'backpressureObserved',
    'ownershipExclusive',
    'staleRecoveryRejected',
    'legacyCredentialUnchanged',
    'credentialRollbackClean',
    'updaterSignatureModelAccepted',
    'updaterFailureModelPreservedKnownGood',
    'realUpdaterInstallProven',
    'deterministicShutdown',
    'processesGone',
    'temporaryStateRemoved',
  ];
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    Object.keys(value).length !== fields.length ||
    fields.some((field) => !Object.hasOwn(value, field)) ||
    value.schemaVersion !== 1 ||
    value.status !== 'passed' ||
    !PROMOTION_SCENARIOS.includes(value.scenario) ||
    !['arm64', 'x64'].includes(value.architecture) ||
    [
      'nativeExecution',
      'controlAuthenticated',
      'deterministicShutdown',
      'processesGone',
      'temporaryStateRemoved',
    ].some((field) => value[field] !== true) ||
    typeof value.workspaceOpened !== 'boolean' ||
    typeof value.terminalOpened !== 'boolean' ||
    typeof value.terminalNative !== 'boolean' ||
    (value.throughputBytes > 0
      ? !/^[a-f0-9]{64}$/u.test(value.throughputSha256)
      : value.throughputSha256 !== null) ||
    typeof value.backpressureObserved !== 'boolean' ||
    typeof value.updaterSignatureModelAccepted !== 'boolean' ||
    typeof value.updaterFailureModelPreservedKnownGood !== 'boolean' ||
    value.realUpdaterInstallProven !== false ||
    !Number.isSafeInteger(value.throughputBytes) ||
    value.throughputBytes < 0
  ) {
    throw new PromotionSmokeError('result', 'invalid');
  }
  const proofFields = {
    'db-ownership': ['ownershipExclusive', 'staleRecoveryRejected'],
    'credential-reauth': [
      'legacyCredentialUnchanged',
      'credentialRollbackClean',
    ],
    'updater-all': [
      'updaterSignatureModelAccepted',
      'updaterFailureModelPreservedKnownGood',
    ],
    all: [
      'ownershipExclusive',
      'staleRecoveryRejected',
      'legacyCredentialUnchanged',
      'credentialRollbackClean',
      'updaterSignatureModelAccepted',
      'updaterFailureModelPreservedKnownGood',
    ],
  };
  if (
    (proofFields[value.scenario] ?? []).some((field) => value[field] !== true)
  )
    throw new PromotionSmokeError('result', 'incomplete-proof');
  if (value.scenario === 'all') {
    for (const [complete, category] of [
      [value.workspaceOpened, 'workspace-incomplete'],
      [value.terminalOpened, 'terminal-incomplete'],
      [value.terminalNative, 'terminal-not-native'],
      [value.backpressureObserved, 'backpressure-unproven'],
      [value.throughputBytes === 10 * 1024 * 1024, 'throughput-incomplete'],
    ]) {
      if (!complete) throw new PromotionSmokeError('result', category);
    }
  }
  return value;
}

export async function assertNoLiveProcesses(pids) {
  for (const pid of pids) {
    try {
      process.kill(pid, 0);
    } catch (error) {
      if (error?.code === 'ESRCH') continue;
      throw new PromotionSmokeError('cleanup', 'probe-failed');
    }
    throw new PromotionSmokeError('cleanup', 'process-survived');
  }
}

export async function assertNoLiveProcessGroups(processGroups) {
  for (const processGroup of processGroups) {
    try {
      process.kill(-processGroup, 0);
    } catch (error) {
      if (error?.code === 'ESRCH') continue;
      throw new PromotionSmokeError('cleanup', 'group-probe-failed');
    }
    throw new PromotionSmokeError('cleanup', 'process-group-survived');
  }
}

export async function runPromotionSmoke(options) {
  const executable = join(
    options.appPath,
    'Contents',
    'MacOS',
    'harness-tauri-promotion-spike',
  );
  if (!(await stat(executable)).isFile())
    throw new PromotionSmokeError('app', 'executable-missing');
  // macOS exposes /var through a system symlink. Pass canonical runner-owned roots to Rust so its
  // symlink/alias rejection can stay strict without rejecting an ordinary mkdtemp result.
  const smokeRoot = await realpath(await mkdtemp(join(tmpdir(), PREFIX)));
  const profileRoot = join(smokeRoot, 'profile');
  const controlRoot = join(profileRoot, 'benchmark-control');
  const repositoryRoot = join(smokeRoot, 'repository');
  const proofMarker = join(controlRoot, 'proof.json');
  await Promise.all(
    [profileRoot, repositoryRoot].map((path) => mkdir(path, { mode: 0o700 })),
  );
  await mkdir(controlRoot, { mode: 0o700 });
  await execFile('/usr/bin/git', ['init', '-b', 'main', repositoryRoot]);
  await execFile('/usr/bin/git', [
    '-C',
    repositoryRoot,
    'config',
    'user.email',
    'promotion@example.invalid',
  ]);
  await execFile('/usr/bin/git', [
    '-C',
    repositoryRoot,
    'config',
    'user.name',
    'Harness Promotion',
  ]);
  await writeFile(join(repositoryRoot, 'README.md'), '# promotion fixture\n', {
    mode: 0o600,
  });
  await execFile('/usr/bin/git', ['-C', repositoryRoot, 'add', 'README.md']);
  await execFile('/usr/bin/git', [
    '-C',
    repositoryRoot,
    'commit',
    '-m',
    'promotion fixture',
  ]);
  const token = randomBytes(32).toString('hex');
  const child = spawn(
    executable,
    [
      '-ApplePersistenceIgnoreState',
      'YES',
      '-NSQuitAlwaysKeepsWindows',
      'NO',
      '--harness-promotion-benchmark',
    ],
    {
      stdio: ['pipe', 'ignore', 'ignore'],
      detached: true,
      env: {
        ...process.env,
        HARNESS_TELEMETRY_DISABLED: '1',
        HARNESS_TAURI_PROMOTION_PROOF_MARKER: proofMarker,
        HARNESS_TAURI_PROMOTION_PROOF_ROOT: profileRoot,
        HARNESS_TAURI_PROMOTION_PROOF_SCENARIO: options.scenario,
      },
    },
  );
  if (!Number.isSafeInteger(child.pid) || child.pid <= 0)
    throw new PromotionSmokeError('app', 'launch-failed');
  const pids = [child.pid];
  const processGroups = new Set([child.pid]);
  let temporaryStateRemoved = false;
  let sequence = 0;
  try {
    child.stdin.end(
      `${JSON.stringify({
        kind: 'harness-promotion-benchmark',
        version: 1,
        token,
        controlRoot,
        profileRoot,
      })}\n`,
    );
    const request = async (operation, input = {}) => {
      sequence += 1;
      const requestPath = join(controlRoot, `request-${sequence}.json`);
      await writeAtomic(requestPath, {
        version: 1,
        token,
        sequence,
        operation,
        input,
      });
      const responsePath = join(controlRoot, `response-${sequence}.json`);
      let response;
      try {
        response = await waitForJson(responsePath, options.timeoutMs);
      } catch (error) {
        if (
          error instanceof PromotionSmokeError &&
          error.category === 'timeout'
        ) {
          throw new PromotionSmokeError(`control-${operation}`, 'timeout', {
            cause: error,
          });
        }
        throw error;
      }
      if (
        response.version !== 1 ||
        response.token !== token ||
        response.sequence !== sequence ||
        response.status !== 'ok'
      ) {
        throw new PromotionSmokeError('control', 'invalid-response');
      }
      return response.result;
    };
    const ready = await request('ready');
    addProcessGroup(processGroups, ready.processGroup);
    const proof = await waitForJson(proofMarker, options.timeoutMs);
    addProcessGroup(processGroups, proof.lifecycleProcessGroup);
    let workspaceOpened = false;
    let terminalOpened = false;
    let terminalNative = false;
    let throughputBytes = 0;
    let throughputSha256 = null;
    let backpressureObserved = false;
    if (options.scenario === 'all' || options.scenario === 'lifecycle') {
      const workspace = await request('workspace-open', {
        repositoryPath: repositoryRoot,
      });
      workspaceOpened = workspace.workspaceId === 'promotion-workspace';
      const opened = await request('terminal-open', {
        workspaceId: workspace.workspaceId,
      });
      terminalOpened = true;
      terminalNative = opened.terminalNative === true;
      addProcessGroup(processGroups, opened.processGroup);
      await request('terminal-throughput-start', {
        workspaceId: workspace.workspaceId,
        expectedBytes: 10 * 1024 * 1024,
        cols: 80,
        rows: 24,
        activeBarrierBytes: 64 * 1024,
      });
      const throughput = await request('terminal-throughput-complete', {
        workspaceId: workspace.workspaceId,
      });
      throughputBytes = throughput.receivedBytes;
      throughputSha256 = throughput.sha256;
      backpressureObserved = throughput.backpressureObserved === true;
    }
    await request('shutdown');
    await waitForExit(child, options.timeoutMs);
    await assertNoLiveProcesses(pids);
    await assertNoLiveProcessGroups(processGroups);
    await rm(smokeRoot, { recursive: true, force: true });
    await assertPathMissing(smokeRoot);
    temporaryStateRemoved = true;
    const result = assertPromotionSmokeResult({
      schemaVersion: 1,
      status: 'passed',
      scenario: options.scenario,
      architecture: process.arch,
      nativeExecution: true,
      controlAuthenticated: true,
      workspaceOpened,
      terminalOpened,
      throughputBytes,
      terminalNative,
      throughputSha256,
      backpressureObserved,
      ownershipExclusive: proof.ownershipExclusive === true,
      staleRecoveryRejected: proof.staleRecoveryRejected === true,
      legacyCredentialUnchanged: proof.legacyCredentialUnchanged === true,
      credentialRollbackClean: proof.credentialRollbackClean === true,
      updaterSignatureModelAccepted:
        proof.updaterSignatureModelAccepted === true,
      updaterFailureModelPreservedKnownGood:
        proof.updaterFailureModelPreservedKnownGood === true,
      realUpdaterInstallProven: proof.realUpdaterInstallProven === true,
      deterministicShutdown: true,
      processesGone: true,
      temporaryStateRemoved,
    });
    return result;
  } finally {
    try {
      const lateProof = await readJsonIfPresent(proofMarker);
      addProcessGroup(processGroups, lateProof?.lifecycleProcessGroup);
    } catch {
      // Cleanup still terminates every process group already observed.
    }
    await terminateProcessGroups(processGroups);
    if (child.exitCode === null) child.kill('SIGKILL');
    await rm(smokeRoot, { recursive: true, force: true });
  }
}

function addProcessGroup(groups, value) {
  if (value === undefined || value === null) return;
  if (!Number.isSafeInteger(value) || value <= 0 || value > 2_147_483_647)
    throw new PromotionSmokeError('control', 'invalid-process-group');
  groups.add(value);
}

async function terminateProcessGroups(groups) {
  for (const processGroup of groups) {
    try {
      process.kill(-processGroup, 'SIGTERM');
    } catch (error) {
      if (error?.code !== 'ESRCH') throw error;
    }
  }
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 100));
  for (const processGroup of groups) {
    try {
      process.kill(-processGroup, 'SIGKILL');
    } catch (error) {
      if (error?.code !== 'ESRCH') throw error;
    }
  }
}

async function assertPathMissing(path) {
  try {
    await stat(path);
  } catch (error) {
    if (error?.code === 'ENOENT') return;
    throw new PromotionSmokeError('cleanup', 'path-probe-failed');
  }
  throw new PromotionSmokeError('cleanup', 'temporary-state-survived');
}

async function readJsonIfPresent(path) {
  try {
    const bytes = await readFile(path);
    if (bytes.length > MAX_BYTES) return undefined;
    return JSON.parse(bytes.toString('utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') return undefined;
    throw error;
  }
}

async function writeAtomic(path, value) {
  const temporary = `${path}.partial`;
  const bytes = Buffer.from(JSON.stringify(value));
  if (bytes.length > MAX_BYTES)
    throw new PromotionSmokeError('control', 'request-too-large');
  await writeFile(temporary, bytes, { mode: 0o600, flag: 'wx' });
  await rename(temporary, path);
}

async function waitForJson(path, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const bytes = await readFile(path);
      if (bytes.length > MAX_BYTES)
        throw new PromotionSmokeError('control', 'response-too-large');
      return JSON.parse(bytes.toString('utf8'));
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 10));
  }
  throw new PromotionSmokeError('control', 'timeout');
}

function waitForExit(child, timeoutMs) {
  if (child.exitCode !== null) return Promise.resolve();
  return new Promise((resolvePromise, reject) => {
    const timeout = setTimeout(
      () => reject(new PromotionSmokeError('shutdown', 'timeout')),
      timeoutMs,
    );
    child.once('exit', () => {
      clearTimeout(timeout);
      resolvePromise();
    });
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const options = parseSmokeArgs(process.argv.slice(2));
    process.stdout.write(
      `${JSON.stringify(await runPromotionSmoke(options))}\n`,
    );
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
