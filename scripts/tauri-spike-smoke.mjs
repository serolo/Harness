#!/usr/bin/env node

import { execFile as execFileCallback, spawn } from 'node:child_process';
import { constants } from 'node:fs';
import {
  access,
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
const DEFAULT_TIMEOUT_MS = 60_000;
const RESULT_FILE = 'result.json';
const TEMP_PREFIX = 'harness-tauri-spike-';
const EXECUTABLE_NAME_PATTERN = /^[A-Za-z0-9 ._-]+$/u;
const REQUIRED_BOOLEAN_FIELDS = [
  'command',
  'typedError',
  'broadcast',
  'stream',
  'streamError',
  'cancellation',
  'hardening',
];
const RESULT_KEYS = new Set([
  'schemaVersion',
  ...REQUIRED_BOOLEAN_FIELDS,
  'streamBytes',
  'streamChecksum',
]);

export class SpikeSmokeError extends Error {
  constructor(stage, errorClass, options) {
    super(`Tauri spike smoke failed at ${stage} (${errorClass})`, options);
    this.name = 'SpikeSmokeError';
    this.stage = stage;
    this.errorClass = errorClass;
  }
}

export function parseArgs(argv) {
  let appPath;
  let timeoutMs = DEFAULT_TIMEOUT_MS;

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--app') {
      appPath = argv[index + 1];
      index += 1;
    } else if (argument === '--timeout-ms') {
      timeoutMs = Number(argv[index + 1]);
      index += 1;
    } else {
      throw new SpikeSmokeError('argument-parsing', 'unknown-argument');
    }
  }

  if (!appPath || !isAbsolute(appPath) || !appPath.endsWith('.app')) {
    throw new SpikeSmokeError('argument-parsing', 'invalid-app-path');
  }
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1_000 ||
    timeoutMs > 300_000
  ) {
    throw new SpikeSmokeError('argument-parsing', 'invalid-timeout');
  }
  return { appPath, timeoutMs };
}

export function assertSmokeResult(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new SpikeSmokeError('result-validation', 'invalid-shape');
  }
  const result = value;
  if (
    Object.keys(result).some((key) => !RESULT_KEYS.has(key)) ||
    result.schemaVersion !== 1 ||
    REQUIRED_BOOLEAN_FIELDS.some((field) => result[field] !== true) ||
    !Number.isSafeInteger(result.streamBytes) ||
    result.streamBytes < 1024 * 1024 ||
    result.streamBytes > 8 * 1024 * 1024 ||
    !Number.isSafeInteger(result.streamChecksum) ||
    result.streamChecksum <= 0
  ) {
    throw new SpikeSmokeError('result-validation', 'incomplete-result');
  }
  return result;
}

export async function resolveBundleExecutable(appPath) {
  if (!isAbsolute(appPath) || !appPath.endsWith('.app')) {
    throw new SpikeSmokeError('artifact-inspection', 'invalid-app-path');
  }
  let canonicalApp;
  try {
    canonicalApp = await realpath(appPath);
    if (!(await stat(canonicalApp)).isDirectory())
      throw new Error('not a directory');
  } catch (cause) {
    throw new SpikeSmokeError('artifact-inspection', 'missing-app', { cause });
  }

  const plistPath = join(canonicalApp, 'Contents', 'Info.plist');
  let executableName;
  try {
    const { stdout } = await execFile(
      '/usr/bin/plutil',
      ['-extract', 'CFBundleExecutable', 'raw', '-o', '-', plistPath],
      { maxBuffer: 64 * 1024 },
    );
    executableName = stdout.trim();
  } catch (cause) {
    throw new SpikeSmokeError('artifact-inspection', 'invalid-plist', {
      cause,
    });
  }

  if (
    executableName.length === 0 ||
    basename(executableName) !== executableName ||
    !EXECUTABLE_NAME_PATTERN.test(executableName)
  ) {
    throw new SpikeSmokeError('artifact-inspection', 'invalid-executable-name');
  }

  const executableRoot = join(canonicalApp, 'Contents', 'MacOS');
  let executablePath;
  try {
    executablePath = await realpath(join(executableRoot, executableName));
  } catch (cause) {
    throw new SpikeSmokeError('artifact-inspection', 'missing-executable', {
      cause,
    });
  }
  if (!executablePath.startsWith(`${executableRoot}${sep}`)) {
    throw new SpikeSmokeError('artifact-inspection', 'escaped-executable');
  }
  try {
    await access(executablePath, constants.X_OK);
  } catch (cause) {
    throw new SpikeSmokeError('artifact-inspection', 'non-executable', {
      cause,
    });
  }
  return executablePath;
}

function waitForExit(child, timeoutMs) {
  return new Promise((resolveExit, reject) => {
    const timeout = setTimeout(
      () => reject(new SpikeSmokeError('application-exit', 'timeout')),
      timeoutMs,
    );
    child.once('error', (cause) => {
      clearTimeout(timeout);
      reject(
        new SpikeSmokeError('application-launch', 'spawn-failed', { cause }),
      );
    });
    child.once('exit', (code, signal) => {
      clearTimeout(timeout);
      if (code === 0 && signal === null) resolveExit();
      else reject(new SpikeSmokeError('application-exit', 'unclean-exit'));
    });
  });
}

async function waitForResult(markerPath, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const encoded = await readFile(markerPath, 'utf8');
      return assertSmokeResult(JSON.parse(encoded));
    } catch (error) {
      if (error instanceof SpikeSmokeError || error instanceof SyntaxError)
        throw error;
    }
    await new Promise((resolvePoll) => setTimeout(resolvePoll, 100));
  }
  throw new SpikeSmokeError('result-wait', 'timeout');
}

function waitForChildExit(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode !== null)
    return Promise.resolve(true);
  return new Promise((resolveExit) => {
    const onExit = () => {
      clearTimeout(timeout);
      resolveExit(true);
    };
    const timeout = setTimeout(() => {
      child.off('exit', onExit);
      resolveExit(false);
    }, timeoutMs);
    child.once('exit', onExit);
  });
}

async function terminateOwnedProcess(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGTERM');
  if (await waitForChildExit(child, 2_000)) return;
  child.kill('SIGKILL');
  if (!(await waitForChildExit(child, 2_000))) {
    throw new SpikeSmokeError('cleanup', 'process-survived-sigkill');
  }
}

export async function runSmoke(options) {
  if (process.platform !== 'darwin') {
    throw new SpikeSmokeError('host-preflight', 'unsupported-platform');
  }
  const executable = await resolveBundleExecutable(options.appPath);
  const tempRoot = await mkdtemp(join(tmpdir(), TEMP_PREFIX));
  const markerPath = join(tempRoot, RESULT_FILE);
  let child;

  try {
    child = spawn(executable, [], {
      env: {
        ...process.env,
        HARNESS_TAURI_SPIKE_SMOKE_RESULT: markerPath,
      },
      stdio: 'ignore',
    });
    const [result] = await Promise.all([
      waitForResult(markerPath, options.timeoutMs),
      waitForExit(child, options.timeoutMs),
    ]);
    return result;
  } finally {
    if (child) await terminateOwnedProcess(child);
    await rm(tempRoot, { recursive: true, force: true });
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const result = await runSmoke(options);
  process.stdout.write(
    `${JSON.stringify({
      status: 'passed',
      streamBytes: result.streamBytes,
      streamChecksum: result.streamChecksum,
    })}\n`,
  );
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : undefined;
if (invokedPath && import.meta.url === pathToFileURL(invokedPath).href) {
  main().catch((error) => {
    const message =
      error instanceof SpikeSmokeError
        ? error.message
        : 'Tauri spike smoke failed';
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  });
}
