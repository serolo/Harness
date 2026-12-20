import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { NativeModules } from './native.js';

const MAX_HELPER_OUTPUT_BYTES = 4 * 1024;
const HELPER_TIMEOUT_MS = 5_000;

export interface ReadinessPayload {
  protocolVersion: number;
  nodeVersion: string;
  nodeModuleAbi: string;
  architecture: string;
  platform: string;
  betterSqlite3: boolean;
  betterSqlite3Version: string;
  nodePty: boolean;
  nodePtyVersion: string;
}

export function nativeReadiness(native: NativeModules): ReadinessPayload {
  return {
    protocolVersion: 1,
    nodeVersion: process.version,
    nodeModuleAbi: process.versions.modules,
    architecture: process.arch,
    platform: process.platform,
    betterSqlite3: typeof native.Database === 'function',
    betterSqlite3Version: native.versions.betterSqlite3,
    nodePty: typeof native.pty.spawn === 'function',
    nodePtyVersion: native.versions.nodePty,
  };
}

export interface HelperProof {
  ptyCommand: boolean;
  mcpLauncher: boolean;
  claudeHook: boolean;
  grandchild: boolean;
  environmentClean: boolean;
  pids: number[];
}

interface ChildResult {
  pid: number;
  stdout: Buffer;
  stderr: Buffer;
}

function helperEnvironment(
  extra: Record<string, string> = {},
): Record<string, string> {
  return {
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
    LANG: 'en_US.UTF-8',
    ...extra,
  };
}

function runChild(
  executable: string,
  args: string[],
  env: Record<string, string>,
  input?: string,
): Promise<ChildResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    if (!child.pid) return reject(new Error('helper failed to start'));
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let bytes = 0;
    const capture =
      (target: Buffer[]) =>
      (chunk: Buffer): void => {
        bytes += chunk.length;
        if (bytes > MAX_HELPER_OUTPUT_BYTES) child.kill('SIGKILL');
        else target.push(chunk);
      };
    child.stdout.on('data', capture(stdout));
    child.stderr.on('data', capture(stderr));
    const timeout = setTimeout(() => child.kill('SIGKILL'), HELPER_TIMEOUT_MS);
    timeout.unref();
    child.once('error', () => {
      clearTimeout(timeout);
      reject(new Error('helper failed to start'));
    });
    child.once('exit', (code, signal) => {
      clearTimeout(timeout);
      if (code !== 0 || signal !== null || bytes > MAX_HELPER_OUTPUT_BYTES) {
        reject(new Error('helper execution failed'));
      } else {
        resolve({
          pid: child.pid!,
          stdout: Buffer.concat(stdout),
          stderr: Buffer.concat(stderr),
        });
      }
    });
    child.stdin.end(input);
  });
}

function parseDestination(
  value: Buffer,
  expected: string,
): { clean: boolean; pid: number } {
  const parsed = JSON.parse(value.toString('utf8')) as {
    clean?: unknown;
    destination?: unknown;
    pid?: unknown;
  };
  if (
    parsed.clean !== true ||
    parsed.destination !== expected ||
    !Number.isSafeInteger(parsed.pid) ||
    (parsed.pid as number) <= 0
  ) {
    throw new Error('helper destination invalid');
  }
  return { clean: true, pid: parsed.pid as number };
}

function productionHelper(name: string): string {
  return join(
    dirname(fileURLToPath(import.meta.url)),
    'production-helpers',
    name,
  );
}

function runtimeFixture(): string {
  return join(dirname(fileURLToPath(import.meta.url)), 'runtime-fixture.js');
}

async function provePtyCommand(
  root: string,
): Promise<{ clean: boolean; pids: number[] }> {
  const config = join(root, 'pty.json');
  const stdout = join(root, 'pty.stdout');
  const stderr = join(root, 'pty.stderr');
  await writeFile(
    config,
    JSON.stringify({
      command: process.execPath,
      args: [runtimeFixture(), 'destination', 'pty-command'],
      env: {},
      stdoutPath: stdout,
      stderrPath: stderr,
    }),
    { mode: 0o600, flag: 'wx' },
  );
  const launcher = await runChild(
    process.execPath,
    [productionHelper('pty-command-launcher.js')],
    helperEnvironment({
      HARNESS_PTY_COMMAND_CONFIG: config,
      HARNESS_AGENT_STDOUT: stdout,
      HARNESS_AGENT_STDERR: stderr,
    }),
  );
  const destination = parseDestination(await readFile(stdout), 'pty-command');
  if ((await readFile(stderr)).length !== 0 || launcher.stderr.length !== 0) {
    throw new Error('PTY helper diagnostics were not empty');
  }
  return { clean: destination.clean, pids: [launcher.pid, destination.pid] };
}

async function proveMcpLauncher(
  root: string,
): Promise<{ clean: boolean; pids: number[] }> {
  const config = join(root, 'mcp.json');
  await writeFile(
    config,
    JSON.stringify({
      command: process.execPath,
      args: [runtimeFixture(), 'destination', 'mcp-launcher'],
      env: {},
    }),
    { mode: 0o600, flag: 'wx' },
  );
  const launcher = await runChild(
    process.execPath,
    [productionHelper('mcp-launcher.js')],
    helperEnvironment({ HARNESS_MCP_LAUNCH_CONFIG: config }),
  );
  const destination = parseDestination(launcher.stdout, 'mcp-launcher');
  if (launcher.stderr.length !== 0) {
    throw new Error('MCP helper diagnostics were not empty');
  }
  return { clean: destination.clean, pids: [launcher.pid, destination.pid] };
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/gu, `'"'"'`)}'`;
}

async function proveClaudeHook(
  root: string,
): Promise<{ clean: boolean; pids: number[] }> {
  // macOS limits Unix-domain socket names to roughly 100 bytes; the app's
  // randomized smoke root can exceed that before a socket filename is added.
  const socketRoot = await mkdtemp('/tmp/harness-sidecar-hook-');
  const socketPath = join(socketRoot, 's');
  const authPath = join(root, 'hook-auth.json');
  const wrapperPath = join(root, 'hook.sh');
  const token = randomBytes(32).toString('base64url');
  const server = createServer();
  const frame = new Promise<boolean>((resolve) => {
    const timeout = setTimeout(() => resolve(false), HELPER_TIMEOUT_MS);
    timeout.unref();
    server.once('connection', (socket) => {
      let bytes = 0;
      const chunks: Buffer[] = [];
      let settled = false;
      const settle = (): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        socket.destroy();
        try {
          const value = JSON.parse(
            Buffer.concat(chunks).toString('utf8').trim(),
          ) as { token?: unknown; eventName?: unknown };
          resolve(
            bytes <= 16 * 1024 &&
              value.token === token &&
              value.eventName === 'SessionStart',
          );
        } catch {
          resolve(false);
        }
      };
      socket.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes <= 16 * 1024) chunks.push(chunk);
        if (chunk.includes(0x0a)) settle();
      });
      socket.once('end', settle);
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, resolve);
  });
  await chmod(socketPath, 0o600);
  await writeFile(authPath, JSON.stringify({ socketPath, token }), {
    mode: 0o600,
    flag: 'wx',
  });
  await writeFile(
    wrapperPath,
    `#!/bin/sh\nexec ${shellQuote(process.execPath)} ${shellQuote(productionHelper('claude-activity-hook.js'))} ${shellQuote(authPath)}\n`,
    { mode: 0o700, flag: 'wx' },
  );
  try {
    const hook = await runChild(
      '/bin/sh',
      [wrapperPath],
      helperEnvironment(),
      JSON.stringify({
        hook_event_name: 'SessionStart',
        session_id: 'synthetic',
      }),
    );
    if (!(await frame)) {
      throw new Error('Claude hook proof invalid');
    }
    return { clean: hook.stderr.length === 0, pids: [hook.pid] };
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(socketRoot, { recursive: true, force: true });
  }
}

export async function runHelperProof(tempRoot: string): Promise<HelperProof> {
  const root = join(tempRoot, 'production-helper-proof');
  await mkdir(root, { mode: 0o700 });
  const [pty, mcp, hook] = await Promise.all([
    provePtyCommand(root),
    proveMcpLauncher(root),
    proveClaudeHook(root),
  ]);
  return {
    ptyCommand: pty.clean,
    mcpLauncher: mcp.clean,
    claudeHook: hook.clean,
    grandchild: mcp.pids.length === 2,
    environmentClean: pty.clean && mcp.clean && hook.clean,
    pids: [...pty.pids, ...mcp.pids, ...hook.pids],
  };
}

export function startHelperHold(tempRoot: string): Promise<{ pids: number[] }> {
  return new Promise((resolve, reject) => {
    void (async () => {
      const root = join(tempRoot, 'production-helper-hold');
      await mkdir(root, { mode: 0o700 });
      const config = join(root, 'mcp.json');
      await writeFile(
        config,
        JSON.stringify({
          command: process.execPath,
          args: [runtimeFixture(), 'hold-destination'],
          env: {},
        }),
        { mode: 0o600, flag: 'wx' },
      );
      const child = spawn(
        process.execPath,
        [productionHelper('mcp-launcher.js')],
        {
          env: helperEnvironment({ HARNESS_MCP_LAUNCH_CONFIG: config }),
          stdio: ['ignore', 'pipe', 'ignore'],
        },
      );
      if (!child.pid) throw new Error('helper hold failed to start');
      const timeout = setTimeout(
        () => reject(new Error('helper hold startup timed out')),
        1_000,
      );
      timeout.unref();
      child.stdout.once('data', (chunk: Buffer) => {
        clearTimeout(timeout);
        try {
          const value = JSON.parse(chunk.toString('utf8')) as {
            clean?: unknown;
            pid?: unknown;
          };
          if (value.clean !== true || !Number.isSafeInteger(value.pid)) {
            throw new Error('invalid helper ownership');
          }
          resolve({ pids: [child.pid!, value.pid as number] });
        } catch {
          reject(new Error('helper hold response invalid'));
        }
      });
    })().catch(reject);
  });
}
