import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import {
  basename,
  dirname,
  isAbsolute,
  relative,
  resolve,
  sep,
  posix,
} from 'node:path';
import { AppError } from '@shared/errors';

export const MAX_BULK_FILES = 16;
export const MAX_FILE_BYTES = 256 * 1024;
export const MAX_BULK_BYTES = 512 * 1024;
export const MAX_WRITER_OUTPUT_BYTES = 512 * 1024;
const SECURE_PUBLISH_TIMEOUT_MS = 10_000;

export interface SafeWorkspaceFile {
  relativePath: string;
  absolutePath: string;
  content: string;
  bytes: number;
  hash: string;
  mode: number;
}

export interface SafeWriteTarget {
  relativePath: string;
  absolutePath: string;
  rootPath: string;
  parentPath: string;
  parentDev: number;
  parentIno: number;
  mode: number;
}

/** Test seam for deterministic namespace races. Production callers omit it. */
export interface AtomicWriteHooks {
  beforeTempCreate?: () => void | Promise<void>;
  afterTempSynced?: () => void | Promise<void>;
  beforePublish?: () => void | Promise<void>;
  afterFinalValidation?: () => void | Promise<void>;
  afterCleanupGuardReady?: () => void | Promise<void>;
}

function confined(root: string, candidate: string): boolean {
  const child = relative(root, candidate);
  return (
    child === '' ||
    (!child.startsWith(`..${sep}`) && child !== '..' && !isAbsolute(child))
  );
}

function rejectSensitivePath(relativePath: string): void {
  const normalized = relativePath.replaceAll('\\', '/');
  // The lookup may run on a case-insensitive volume even when tests run on a
  // case-sensitive one. Security comparisons therefore use one canonical case.
  const canonical = normalized.toLowerCase();
  const segments = canonical.split('/');
  const file = basename(canonical);
  if (
    segments.includes('.git') ||
    canonical === '.harness/settings.local.toml' ||
    file.startsWith('.env') ||
    /\.(?:pem|key|p12|pfx|ppk)$/i.test(file) ||
    /^(?:id_rsa|id_dsa|id_ecdsa|id_ed25519|identity)$/i.test(file)
  ) {
    throw new AppError(
      'invalid_input',
      'delegation cannot access a sensitive path',
    );
  }
}

function validateRelativePath(path: string): string {
  if (
    !path ||
    path.includes('\0') ||
    isAbsolute(path) ||
    /^[A-Za-z]:[\\/]/.test(path) ||
    path.startsWith('\\\\')
  ) {
    throw new AppError('invalid_input', 'path must be workspace-relative');
  }
  const slashNormalized = path.replaceAll('\\', '/');
  if (slashNormalized.split('/').some((segment) => segment === '..')) {
    throw new AppError('invalid_input', 'path traversal is not allowed');
  }
  const normalized = posix.normalize(slashNormalized);
  if (
    normalized === '.' ||
    normalized.startsWith('/') ||
    normalized.split('/').some((segment) => segment === '..')
  ) {
    throw new AppError('invalid_input', 'path must be workspace-relative');
  }
  rejectSensitivePath(normalized);
  return normalized;
}

/** v1 writer scope: a predictable test/config/stub/scaffold artifact, never an
 * arbitrary production source file selected only by prose in the prompt. */
export function assertPredictableWriteTarget(path: string): void {
  const normalized = validateRelativePath(path);
  const segments = normalized.toLowerCase().split('/');
  const file = segments.at(-1) ?? '';
  const directories = new Set(segments.slice(0, -1));
  const testArtifact =
    directories.has('test') ||
    directories.has('tests') ||
    directories.has('__tests__') ||
    /(?:^test_|_test\.|\.test\.|\.spec\.)/.test(file);
  const configArtifact =
    /(?:^|[._-])config(?:[._-]|$)/.test(file) ||
    /\.(?:json|jsonc|ya?ml|toml|ini|conf)$/.test(file) ||
    /^(?:dockerfile|makefile|\.editorconfig|\.gitignore)$/.test(file);
  const generatedArtifact =
    [...directories].some((segment) =>
      /^(?:fixtures?|mocks?|stubs?|scaffolds?|templates?)$/.test(segment),
    ) ||
    /(?:^|[._-])(?:fixture|mock|stub|scaffold|template)(?:[._-]|$)/.test(file);
  if (!testArtifact && !configArtifact && !generatedArtifact) {
    throw new AppError(
      'invalid_input',
      'code_write target must be a predictable test, config, stub, or scaffold file',
    );
  }
}

export async function readSafeWorkspaceFile(
  workspaceDir: string,
  requestedPath: string,
): Promise<SafeWorkspaceFile> {
  const normalized = validateRelativePath(requestedPath);
  const root = await realpath(workspaceDir);
  const absolutePath = resolve(root, normalized);
  if (!confined(root, absolutePath)) {
    throw new AppError('invalid_input', 'path escapes the workspace');
  }
  const linkInfo = await lstat(absolutePath).catch(() => null);
  if (!linkInfo?.isFile() || linkInfo.isSymbolicLink()) {
    throw new AppError('invalid_input', 'path must identify a regular file');
  }
  if (linkInfo.size > MAX_FILE_BYTES) {
    throw new AppError(
      'invalid_input',
      'file exceeds the delegation size limit',
    );
  }
  const resolved = await realpath(absolutePath);
  if (!confined(root, resolved)) {
    throw new AppError('invalid_input', 'path escapes the workspace');
  }
  const handle = await open(
    resolved,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
  );
  let data: Buffer;
  let descriptorInfo;
  try {
    // Resolve once more after opening. The descriptor pins the file; this second
    // comparison detects an ancestor symlink swap before any bytes are consumed.
    const confirmed = await realpath(resolved);
    if (confirmed !== resolved || !confined(root, confirmed)) {
      throw new AppError('invalid_input', 'path changed during validation');
    }
    descriptorInfo = await handle.stat();
    if (
      !descriptorInfo.isFile() ||
      descriptorInfo.size > MAX_FILE_BYTES ||
      descriptorInfo.dev !== linkInfo.dev ||
      descriptorInfo.ino !== linkInfo.ino
    ) {
      throw new AppError(
        'invalid_input',
        'path must identify a bounded regular file',
      );
    }
    data = await handle.readFile();
  } finally {
    await handle.close();
  }
  if (data.includes(0)) {
    throw new AppError('invalid_input', 'binary files cannot be delegated');
  }
  let content: string;
  try {
    content = new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    throw new AppError('invalid_input', 'file is not valid UTF-8 text');
  }
  if (
    /-----BEGIN (?:PGP PRIVATE KEY BLOCK|SSH2 ENCRYPTED PRIVATE KEY|(?:[A-Z0-9][A-Z0-9 -]* )?PRIVATE KEY)-----/i.test(
      content,
    )
  ) {
    throw new AppError(
      'invalid_input',
      'delegation cannot access private-key material',
    );
  }
  return {
    relativePath: normalized,
    absolutePath: resolved,
    content,
    bytes: data.length,
    hash: createHash('sha256').update(data).digest('hex'),
    mode: descriptorInfo.mode & 0o777,
  };
}

export async function resolveSafeWriteTarget(
  workspaceDir: string,
  targetPath: string,
  _referencePath: string,
): Promise<SafeWriteTarget> {
  const normalized = validateRelativePath(targetPath);
  const root = await realpath(workspaceDir);
  const requestedAbsolutePath = resolve(root, normalized);
  if (!confined(root, requestedAbsolutePath)) {
    throw new AppError('invalid_input', 'target escapes the workspace');
  }
  const requestedParent = dirname(requestedAbsolutePath);
  const parent = await realpath(requestedParent).catch(() => null);
  if (parent === null || !confined(root, parent)) {
    throw new AppError('invalid_input', 'target parent must already exist');
  }
  if (parent !== requestedParent) {
    throw new AppError(
      'invalid_input',
      'target parent must be a real directory',
    );
  }
  const parentInfo = await lstat(parent);
  if (!parentInfo.isDirectory() || parentInfo.isSymbolicLink()) {
    throw new AppError(
      'invalid_input',
      'target parent must be a real directory',
    );
  }
  const absolutePath = resolve(parent, basename(normalized));
  const info = await lstat(absolutePath).catch(() => null);
  if (info?.isSymbolicLink() || (info !== null && !info.isFile())) {
    throw new AppError('invalid_input', 'target must be a regular file');
  }
  if (info !== null) {
    throw new AppError(
      'conflict',
      'code_write v1 only creates new files; the target already exists',
    );
  }
  return {
    relativePath: normalized,
    absolutePath,
    rootPath: root,
    parentPath: parent,
    parentDev: parentInfo.dev,
    parentIno: parentInfo.ino,
    mode: 0o644,
  };
}

function stripOptionalOuterFence(value: string): string {
  const trimmed = value.trim();
  const match = trimmed.match(/^(```|~~~)[^\n]*\n([\s\S]*)\n\1$/);
  if (match) return match[2]!;
  if (/^(?:```|~~~)/.test(trimmed) || /(?:```|~~~)$/.test(trimmed)) {
    throw new AppError(
      'invalid_input',
      'worker returned a malformed outer fence',
    );
  }
  return value;
}

export async function atomicWriteGeneratedFile(
  target: SafeWriteTarget,
  generated: string,
  hooks: AtomicWriteHooks = {},
  signal?: AbortSignal,
): Promise<{ bytes: number; hash: string }> {
  const content = stripOptionalOuterFence(generated);
  const data = Buffer.from(content, 'utf8');
  if (
    !content.trim() ||
    data.includes(0) ||
    data.length > MAX_WRITER_OUTPUT_BYTES
  ) {
    throw new AppError(
      'invalid_input',
      'worker generated invalid or oversized output',
    );
  }
  await assertParentStable(target);
  await assertTargetMissing(target);
  await hooks.beforeTempCreate?.();
  await assertParentStable(target);
  await assertTargetMissing(target);
  await hooks.afterTempSynced?.();
  await assertParentStable(target);
  await assertTargetMissing(target);
  await hooks.beforePublish?.();
  await assertParentStable(target);
  await assertTargetMissing(target);
  await hooks.afterFinalValidation?.();
  await publishFromPinnedDirectory(target, data, signal, hooks);
  return {
    bytes: data.length,
    hash: createHash('sha256').update(data).digest('hex'),
  };
}

// Node does not expose openat(2). Run the final no-replace publication in a
// short-lived process whose cwd is the validated parent directory. The OS pins
// that directory object when spawning the process, so an ancestor rename or
// symlink swap cannot redirect any later relative filesystem operation.
// The helper revalidates the pinned cwd before consuming generated content.
const PINNED_WRITER_SOURCE = String.raw`
const fs = require('node:fs');
let input = '';
let request;
let committed = false;
const cleanup = () => {
  try {
    if (!request || !request.temp) return;
    const current = fs.lstatSync(request.temp);
    if (current.isFile() && !current.isSymbolicLink() && current.dev === request.tempDev && current.ino === request.tempIno) fs.rmSync(request.temp);
  } catch (error) { if (error && error.code !== 'ENOENT') throw error; }
};
const success = () => { cleanup(); try { fs.writeSync(1, '{"ok":true}'); } catch {} process.exit(0); };
process.on('SIGTERM', () => { if (committed) success(); cleanup(); process.exit(70); });
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { input += chunk; if (input.length > 800000) process.exit(65); });
process.stdin.on('end', () => {
  try { request = JSON.parse(input); } catch { process.exit(65); }
  const fail = code => { cleanup(); process.exit(code); };
  try {
    const cwd = fs.realpathSync('.');
    const info = fs.lstatSync('.');
    if (cwd !== request.parent || !info.isDirectory() || info.isSymbolicLink() || info.dev !== request.dev || info.ino !== request.ino) fail(66);
    if (typeof request.target !== 'string' || request.target !== require('node:path').basename(request.target) || request.target === '.' || request.target === '..') fail(65);
    if (typeof request.temp !== 'string' || request.temp !== require('node:path').basename(request.temp)) fail(65);
    const data = Buffer.from(request.content, 'base64');
    const fd = fs.openSync(request.temp, fs.constants.O_WRONLY | (fs.constants.O_NOFOLLOW || 0));
    try {
      const tempInfo = fs.fstatSync(fd);
      if (!tempInfo.isFile() || tempInfo.dev !== request.tempDev || tempInfo.ino !== request.tempIno) fail(71);
      fs.ftruncateSync(fd, 0);
      fs.writeFileSync(fd, data);
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.linkSync(request.temp, request.target);
    committed = true;
    success();
  } catch (error) {
    if (error && error.code === 'EEXIST') fail(67);
    fail(68);
  }
});
`;

const PINNED_CLEANER_SOURCE = String.raw`
const fs = require('node:fs');
let buffer = '';
let request;
const send = value => fs.writeSync(1, JSON.stringify(value) + '\n');
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  buffer += chunk;
  for (;;) {
    const newline = buffer.indexOf('\n');
    if (newline < 0) break;
    const line = buffer.slice(0, newline);
    buffer = buffer.slice(newline + 1);
    if (!request) {
      try { request = JSON.parse(line); } catch { process.exit(75); }
      const info = fs.lstatSync('.');
      if (fs.realpathSync('.') !== request.parent || !info.isDirectory() || info.isSymbolicLink() || info.dev !== request.dev || info.ino !== request.ino) process.exit(76);
      if (typeof request.temp !== 'string' || request.temp !== require('node:path').basename(request.temp)) process.exit(75);
      const fd = fs.openSync(request.temp, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | (fs.constants.O_NOFOLLOW || 0), request.mode);
      const tempInfo = fs.fstatSync(fd);
      fs.closeSync(fd);
      request.tempDev = tempInfo.dev;
      request.tempIno = tempInfo.ino;
      send({ ready: true, dev: tempInfo.dev, ino: tempInfo.ino });
    } else if (line === 'cleanup') {
      try {
        let current;
        try { current = fs.lstatSync(request.temp); } catch (error) { if (error.code !== 'ENOENT') throw error; }
        if (current && (!current.isFile() || current.isSymbolicLink() || current.dev !== request.tempDev || current.ino !== request.tempIno)) {
          send({ cleaned: false });
          process.exit(78);
        }
        if (current) fs.rmSync(request.temp);
        send({ cleaned: true });
        process.exit(0);
      } catch { process.exit(77); }
    }
  }
});
`;

interface PinnedCleaner {
  tempDev: number;
  tempIno: number;
  cleanup(): Promise<boolean>;
}

async function startPinnedCleaner(
  target: SafeWriteTarget,
  tempName: string,
): Promise<PinnedCleaner> {
  const child = spawn(process.execPath, ['-e', PINNED_CLEANER_SOURCE], {
    cwd: target.parentPath,
    env: {
      ELECTRON_RUN_AS_NODE: '1',
      ...(process.platform === 'win32' && process.env.SystemRoot
        ? { SystemRoot: process.env.SystemRoot }
        : {}),
    },
    shell: false,
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
  });
  child.stdin.on('error', () => undefined);
  child.stdout.setEncoding('utf8');
  let output = '';
  child.stdout.on('data', (chunk: string) => {
    output += chunk;
    if (output.length > 512) child.kill('SIGKILL');
  });
  const closed = new Promise<number | null>((resolveExit, rejectExit) => {
    child.once('error', rejectExit);
    child.once('close', resolveExit);
  });
  child.stdin.write(
    `${JSON.stringify({
      parent: target.parentPath,
      dev: target.parentDev,
      ino: target.parentIno,
      temp: tempName,
      mode: target.mode,
    })}\n`,
  );
  const ready = await new Promise<{ dev: number; ino: number } | null>(
    (resolveReady) => {
      const deadline = setTimeout(() => resolveReady(null), 2_000);
      deadline.unref();
      const inspect = (): void => {
        const line = output.slice(0, output.indexOf('\n'));
        if (line) {
          try {
            const value = JSON.parse(line) as Record<string, unknown>;
            if (
              value['ready'] === true &&
              typeof value['dev'] === 'number' &&
              typeof value['ino'] === 'number'
            ) {
              clearTimeout(deadline);
              resolveReady({ dev: value['dev'], ino: value['ino'] });
            }
          } catch {
            // Wait for a complete bounded line or process termination.
          }
        }
      };
      child.stdout.on('data', inspect);
      inspect();
      void closed.then(
        () => {
          clearTimeout(deadline);
          resolveReady(null);
        },
        () => {
          clearTimeout(deadline);
          resolveReady(null);
        },
      );
    },
  );
  if (!ready) {
    child.kill('SIGKILL');
    await closed.catch(() => undefined);
    throw new AppError('io', 'secure cleanup guard could not start');
  }
  return {
    tempDev: ready.dev,
    tempIno: ready.ino,
    async cleanup(): Promise<boolean> {
      child.stdin.end('cleanup\n');
      const deadline = setTimeout(() => child.kill('SIGKILL'), 2_000);
      deadline.unref();
      const code = await closed.catch(() => null);
      clearTimeout(deadline);
      return code === 0 && output.endsWith('{"cleaned":true}\n');
    },
  };
}

async function publishFromPinnedDirectory(
  target: SafeWriteTarget,
  data: Buffer,
  signal?: AbortSignal,
  hooks: AtomicWriteHooks = {},
): Promise<void> {
  if (signal?.aborted) {
    throw new AppError('harness', 'worker invocation cancelled');
  }
  const targetName = basename(target.absolutePath);
  const tempName = `.${targetName}.harness-worker-${randomBytes(8).toString('hex')}.tmp`;
  const cleaner = await startPinnedCleaner(target, tempName);
  let cancelledBeforeWriter = false;
  const markPreSpawnAbort = (): void => {
    cancelledBeforeWriter = true;
  };
  signal?.addEventListener('abort', markPreSpawnAbort, { once: true });
  try {
    await hooks.afterCleanupGuardReady?.();
  } catch (error) {
    signal?.removeEventListener('abort', markPreSpawnAbort);
    await cleaner.cleanup();
    throw error;
  }
  if (cancelledBeforeWriter || signal?.aborted) {
    signal?.removeEventListener('abort', markPreSpawnAbort);
    const cleaned = await cleaner.cleanup();
    if (!cleaned) throw new AppError('io', 'secure file cleanup failed');
    throw new AppError('harness', 'worker invocation cancelled');
  }
  signal?.removeEventListener('abort', markPreSpawnAbort);
  const child = spawn(process.execPath, ['-e', PINNED_WRITER_SOURCE], {
    cwd: target.parentPath,
    env: {
      ELECTRON_RUN_AS_NODE: '1',
      ...(process.platform === 'win32' && process.env.SystemRoot
        ? { SystemRoot: process.env.SystemRoot }
        : {}),
    },
    shell: false,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  let outputBytes = 0;
  const collect = (chunks: Buffer[], chunk: Buffer): void => {
    outputBytes += chunk.length;
    if (outputBytes <= 4096) chunks.push(chunk);
    else child.kill('SIGKILL');
  };
  child.stdout.on('data', (chunk: Buffer) => collect(stdout, chunk));
  child.stderr.on('data', (chunk: Buffer) => collect(stderr, chunk));
  // A helper can reject its cwd or request before the bounded payload drains.
  // Always consume EPIPE rather than letting a stream error escape Electron.
  child.stdin.on('error', () => undefined);
  let cancelled = false;
  let timedOut = false;
  let hardStop: NodeJS.Timeout | undefined;
  const stop = (): void => {
    child.kill('SIGTERM');
    hardStop = setTimeout(() => child.kill('SIGKILL'), 1_000);
    hardStop.unref();
  };
  const onAbort = (): void => {
    cancelled = true;
    stop();
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  const deadline = setTimeout(() => {
    timedOut = true;
    stop();
  }, SECURE_PUBLISH_TIMEOUT_MS);
  deadline.unref();
  const completion = new Promise<number | null>((resolveExit, rejectExit) => {
    child.once('error', rejectExit);
    child.once('close', resolveExit);
  });
  child.stdin.end(
    JSON.stringify({
      parent: target.parentPath,
      dev: target.parentDev,
      ino: target.parentIno,
      target: targetName,
      temp: tempName,
      mode: target.mode,
      tempDev: cleaner.tempDev,
      tempIno: cleaner.tempIno,
      content: data.toString('base64'),
    }),
  );
  let exitCode: number | null;
  try {
    exitCode = await completion;
  } catch {
    await cleaner.cleanup();
    throw new AppError('io', 'secure file publisher could not start');
  } finally {
    clearTimeout(deadline);
    if (hardStop) clearTimeout(hardStop);
    signal?.removeEventListener('abort', onAbort);
  }
  const success =
    exitCode === 0 &&
    outputBytes <= 4096 &&
    Buffer.concat(stdout).toString('utf8') === '{"ok":true}';
  const cleaned = await cleaner.cleanup();
  // Publication is the commit point. Once the helper has synchronously
  // reported it, a late abort/deadline cannot turn a real write into a failure.
  if (success) return;
  if (!cleaned) {
    throw new AppError('io', 'secure file cleanup failed');
  }
  if (cancelled) {
    throw new AppError('harness', 'worker invocation cancelled');
  }
  if (timedOut) {
    throw new AppError('io', 'secure file publication timed out');
  }
  if (exitCode === 67) {
    throw new AppError('conflict', 'target changed during worker generation');
  }
  if (exitCode !== 0 || outputBytes > 4096) {
    throw new AppError('io', 'secure file publication failed');
  }
}

async function assertParentStable(target: SafeWriteTarget): Promise<void> {
  const resolved = await realpath(target.parentPath).catch(() => null);
  if (resolved !== target.parentPath || !confined(target.rootPath, resolved)) {
    throw new AppError('conflict', 'target parent changed during generation');
  }
  const info = await lstat(resolved);
  if (
    !info.isDirectory() ||
    info.isSymbolicLink() ||
    info.dev !== target.parentDev ||
    info.ino !== target.parentIno
  ) {
    throw new AppError('conflict', 'target parent changed during generation');
  }
}

async function assertTargetMissing(target: SafeWriteTarget): Promise<void> {
  const current = await lstat(target.absolutePath).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    },
  );
  if (current !== null) {
    throw new AppError('conflict', 'target changed during worker generation');
  }
}
