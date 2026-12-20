#!/usr/bin/env node

import { execFile as execFileCallback, spawn } from 'node:child_process';
import { constants } from 'node:fs';
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFile = promisify(execFileCallback);
const DEFAULT_TIMEOUT_MS = 90_000;
const EXPECTED_PTY_SHA256 =
  'b5eec3f68ef64d15e82dad91ff908582c5f081e61a62e22427af9bec2cd35f8d';
const LIFECYCLE_SCENARIOS = new Set([
  'normal',
  'startup',
  'database',
  'paused-pty',
  'recovery',
  'helper-grandchild',
  'cancelling-pty',
  'crash-database',
  'crash-paused-pty',
  'crash-helper-grandchild',
  'fault-startup-timeout',
  'fault-early-exit',
  'fault-stderr-flood',
  'fault-native-readiness',
  'fault-stdout-contamination',
]);
const RESULT_FIELDS = new Set([
  'schemaVersion',
  'protocolVersion',
  'nodeVersion',
  'nodeModuleAbi',
  'architecture',
  'betterSqlite3Version',
  'nodePtyVersion',
  'nativeModules',
  'sqlite',
  'ptyInput',
  'ptyUnicode',
  'ptyResize',
  'ptyExit',
  'ptyNonzero',
  'ptyBytes',
  'ptySha256',
  'maxInFlightBytes',
  'backpressurePaused',
  'cancellation',
  'ptyCommandHelper',
  'mcpLauncherHelper',
  'claudeHookHelper',
  'helperGrandchild',
  'helperEnvironmentClean',
  'crashRecovery',
  'restartCount',
  'deterministicShutdown',
  'tempRootRemoved',
  'lifecycleScenario',
  'cancelInProgressAtClose',
  'recoveryInProgressAtClose',
  'activeCrashObserved',
  'pendingFailedExactlyOnce',
  'noReplayObserved',
  'oldProcessGroupGone',
  'faultFailureObserved',
  'faultCategory',
]);
const REQUIRED_TRUE = [
  'nativeModules',
  'sqlite',
  'ptyInput',
  'ptyUnicode',
  'ptyResize',
  'ptyExit',
  'ptyNonzero',
  'backpressurePaused',
  'cancellation',
  'ptyCommandHelper',
  'mcpLauncherHelper',
  'claudeHookHelper',
  'helperGrandchild',
  'helperEnvironmentClean',
  'crashRecovery',
  'deterministicShutdown',
  'tempRootRemoved',
];

export class SidecarSmokeError extends Error {
  constructor(stage, category, options) {
    super(`Tauri sidecar smoke failed at ${stage} (${category})`, options);
    this.name = 'SidecarSmokeError';
    this.stage = stage;
    this.category = category;
  }
}

export function parseArgs(argv) {
  let appPath;
  let timeoutMs = DEFAULT_TIMEOUT_MS;
  let lifecycleScenario;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--app') {
      appPath = argv[index + 1];
      index += 1;
    } else if (argv[index] === '--timeout-ms') {
      timeoutMs = Number(argv[index + 1]);
      index += 1;
    } else if (argv[index] === '--scenario') {
      lifecycleScenario = argv[index + 1];
      index += 1;
    } else {
      throw new SidecarSmokeError('arguments', 'unknown-argument');
    }
  }
  if (!appPath || !isAbsolute(appPath) || !appPath.endsWith('.app')) {
    throw new SidecarSmokeError('arguments', 'invalid-app');
  }
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1_000 ||
    timeoutMs > 300_000
  ) {
    throw new SidecarSmokeError('arguments', 'invalid-timeout');
  }
  if (
    lifecycleScenario !== undefined &&
    !LIFECYCLE_SCENARIOS.has(lifecycleScenario)
  ) {
    throw new SidecarSmokeError('arguments', 'invalid-scenario');
  }
  return lifecycleScenario === undefined
    ? { appPath, timeoutMs }
    : { appPath, timeoutMs, lifecycleScenario };
}

export function assertSmokeResult(value) {
  if (!isRecord(value) || !hasExactKeys(value, RESULT_FIELDS)) {
    throw new SidecarSmokeError('result', 'invalid-shape');
  }
  const crashScenario =
    value.lifecycleScenario?.startsWith?.('crash-') === true;
  const expectedFaultCategory =
    {
      'fault-startup-timeout': 'startup-timeout',
      'fault-early-exit': 'terminated',
      'fault-stderr-flood': 'stderr-limit',
      'fault-native-readiness': 'native-readiness',
      'fault-stdout-contamination': 'protocol',
    }[value.lifecycleScenario] ?? null;
  if (
    value.schemaVersion !== 1 ||
    value.protocolVersion !== 1 ||
    value.nodeVersion !== 'v22.12.0' ||
    value.nodeModuleAbi !== '127' ||
    value.betterSqlite3Version !== '12.11.1' ||
    value.nodePtyVersion !== '1.1.0' ||
    !['arm64', 'x64'].includes(value.architecture) ||
    REQUIRED_TRUE.some((field) => value[field] !== true) ||
    value.ptyBytes !== 10 * 1024 * 1024 ||
    value.ptySha256 !== EXPECTED_PTY_SHA256 ||
    !Number.isSafeInteger(value.maxInFlightBytes) ||
    value.maxInFlightBytes < 1 ||
    value.maxInFlightBytes > 256 * 1024 ||
    value.restartCount !== 1 ||
    !LIFECYCLE_SCENARIOS.has(value.lifecycleScenario) ||
    value.cancelInProgressAtClose !==
      (value.lifecycleScenario === 'cancelling-pty') ||
    value.recoveryInProgressAtClose !==
      (value.lifecycleScenario === 'recovery') ||
    value.activeCrashObserved !== crashScenario ||
    value.pendingFailedExactlyOnce !== crashScenario ||
    value.noReplayObserved !== crashScenario ||
    value.oldProcessGroupGone !== crashScenario ||
    value.faultFailureObserved !== (expectedFaultCategory !== null) ||
    value.faultCategory !== expectedFaultCategory
  ) {
    throw new SidecarSmokeError('result', 'incomplete-proof');
  }
  return value;
}

export function assertPidLedger(value) {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, new Set(['schemaVersion', 'pids', 'processGroups'])) ||
    value.schemaVersion !== 1 ||
    !Array.isArray(value.pids) ||
    value.pids.length === 0 ||
    value.pids.some((pid) => !Number.isSafeInteger(pid) || pid <= 0) ||
    new Set(value.pids).size !== value.pids.length ||
    !Array.isArray(value.processGroups) ||
    value.processGroups.length === 0 ||
    value.processGroups.some((pid) => !Number.isSafeInteger(pid) || pid <= 0) ||
    new Set(value.processGroups).size !== value.processGroups.length
  ) {
    throw new SidecarSmokeError('pid-ledger', 'invalid-shape');
  }
  return value;
}

export async function assertNoLiveProcessGroups(processGroups) {
  for (const processGroup of processGroups) {
    try {
      process.kill(-processGroup, 0);
    } catch (error) {
      if (error?.code === 'ESRCH') continue;
      throw new SidecarSmokeError('process-group-cleanup', 'probe-failed');
    }
    throw new SidecarSmokeError('process-group-cleanup', 'process-survived');
  }
}

export async function assertNoLivePids(pids) {
  for (const pid of pids) {
    try {
      process.kill(pid, 0);
    } catch (error) {
      if (error?.code === 'ESRCH') continue;
      throw new SidecarSmokeError('process-cleanup', 'probe-failed');
    }
    throw new SidecarSmokeError('process-cleanup', 'process-survived');
  }
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasExactKeys(value, expected) {
  const keys = Object.keys(value);
  return (
    keys.length === expected.size && keys.every((key) => expected.has(key))
  );
}

export async function resolveBundleExecutable(appPath) {
  let canonicalApp;
  try {
    canonicalApp = await realpath(appPath);
    if (!(await stat(canonicalApp)).isDirectory())
      throw new Error('not-directory');
  } catch (cause) {
    throw new SidecarSmokeError('artifact', 'missing-app', { cause });
  }
  const plist = join(canonicalApp, 'Contents', 'Info.plist');
  let name;
  try {
    const { stdout } = await execFile(
      '/usr/bin/plutil',
      ['-extract', 'CFBundleExecutable', 'raw', '-o', '-', plist],
      { maxBuffer: 64 * 1024 },
    );
    name = stdout.trim();
  } catch (cause) {
    throw new SidecarSmokeError('artifact', 'invalid-plist', { cause });
  }
  if (!name || basename(name) !== name || !/^[A-Za-z0-9 ._-]+$/u.test(name)) {
    throw new SidecarSmokeError('artifact', 'invalid-executable');
  }
  const root = join(canonicalApp, 'Contents', 'MacOS');
  const executable = await realpath(join(root, name)).catch((cause) => {
    throw new SidecarSmokeError('artifact', 'missing-executable', { cause });
  });
  if (!executable.startsWith(`${root}${sep}`)) {
    throw new SidecarSmokeError('artifact', 'escaped-executable');
  }
  await access(executable, constants.X_OK).catch((cause) => {
    throw new SidecarSmokeError('artifact', 'non-executable', { cause });
  });
  return executable;
}

async function waitForJson(path, timeoutMs, validator) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      return validator(JSON.parse(await readFile(path, 'utf8')));
    } catch (error) {
      if (error instanceof SyntaxError || error?.code === 'ENOENT') {
        await new Promise((resolvePoll) => setTimeout(resolvePoll, 100));
        continue;
      }
      throw error;
    }
  }
  throw new SidecarSmokeError('result-wait', 'timeout');
}

function waitForExit(child, timeoutMs) {
  return new Promise((resolveExit, reject) => {
    const timer = setTimeout(
      () => reject(new SidecarSmokeError('app-exit', 'timeout')),
      timeoutMs,
    );
    child.once('error', (cause) => {
      clearTimeout(timer);
      reject(new SidecarSmokeError('app-launch', 'spawn-failed', { cause }));
    });
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      if (code === 0 && signal === null) resolveExit();
      else reject(new SidecarSmokeError('app-exit', 'unclean'));
    });
  });
}

export async function runSmoke({
  appPath,
  timeoutMs,
  lifecycleScenario = 'normal',
}) {
  if (process.platform !== 'darwin') {
    throw new SidecarSmokeError('host', 'unsupported-platform');
  }
  const executable = await resolveBundleExecutable(appPath);
  const tempRoot = await mkdtemp(
    join(tmpdir(), 'harness-tauri-sidecar-smoke-'),
  );
  const resultPath = join(tempRoot, 'result.json');
  const ledgerPath = join(tempRoot, 'pids.json');
  const homePath = join(tempRoot, 'home');
  await mkdir(homePath, { mode: 0o700 });
  const child = spawn(executable, [], {
    env: {
      ...process.env,
      HOME: homePath,
      TMPDIR: tempRoot,
      HARNESS_TAURI_SIDECAR_SMOKE_RESULT: resultPath,
      HARNESS_TAURI_SIDECAR_PID_LEDGER: ledgerPath,
      HARNESS_TAURI_SIDECAR_SCENARIO: lifecycleScenario,
    },
    stdio: 'ignore',
  });
  try {
    const [result, ledger] = await Promise.all([
      waitForJson(resultPath, timeoutMs, assertSmokeResult),
      waitForJson(ledgerPath, timeoutMs, assertPidLedger),
      waitForExit(child, timeoutMs),
    ]);
    await assertNoLivePids(ledger.pids);
    await assertNoLiveProcessGroups(ledger.processGroups);
    if (result.lifecycleScenario !== lifecycleScenario) {
      throw new SidecarSmokeError('result', 'scenario-mismatch');
    }
    return result;
  } finally {
    if (child.exitCode === null && child.signalCode === null)
      child.kill('SIGKILL');
    await rm(tempRoot, { recursive: true, force: true });
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const scenarios = options.lifecycleScenario
    ? [options.lifecycleScenario]
    : [...LIFECYCLE_SCENARIOS];
  let result;
  for (const lifecycleScenario of scenarios) {
    result = await runSmoke({ ...options, lifecycleScenario });
  }
  process.stdout.write(
    `${JSON.stringify({ status: 'passed', ptyBytes: result.ptyBytes, restartCount: result.restartCount })}\n`,
  );
}

const invoked = process.argv[1] ? resolve(process.argv[1]) : undefined;
if (invoked && import.meta.url === pathToFileURL(invoked).href) {
  main().catch((error) => {
    process.stderr.write(
      `${error instanceof SidecarSmokeError ? error.message : 'Tauri sidecar smoke failed (unexpected)'}\n`,
    );
    process.exitCode = 1;
  });
}
