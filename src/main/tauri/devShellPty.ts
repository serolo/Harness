import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { StringDecoder } from 'node:string_decoder';

import { AppError } from '../error';

const require = createRequire(import.meta.url);

export const DEV_SHELL_PTY_CHUNK_BYTES = 32 * 1024;
export const DEV_SHELL_PTY_CREDIT_WINDOW = 8;
export const DEV_SHELL_PTY_MAX_BUFFER_BYTES =
  DEV_SHELL_PTY_CHUNK_BYTES * DEV_SHELL_PTY_CREDIT_WINDOW;
export const DEV_SHELL_PTY_MAX_WRITE_BYTES = 64 * 1024;
export const DEV_SHELL_PTY_MAX_ACTIVE = 4;
export const DEV_SHELL_PTY_MIN_COLS = 20;
export const DEV_SHELL_PTY_MAX_COLS = 500;
export const DEV_SHELL_PTY_MIN_ROWS = 5;
export const DEV_SHELL_PTY_MAX_ROWS = 200;
const DEV_SHELL_PTY_TERMINATION_GRACE_MS = 1_000;
const PTY_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

export interface DevShellNativePtyProcess {
  readonly pid: number;
  onData(listener: (data: string) => void): { dispose(): void };
  onExit(listener: (event: { exitCode: number; signal?: number }) => void): {
    dispose(): void;
  };
  write(data: string): void;
  resize(cols: number, rows: number): void;
  pause(): void;
  resume(): void;
  kill(signal?: string): void;
}

export interface DevShellNativePty {
  spawn(
    file: string,
    args: string[],
    options: {
      name: string;
      cwd: string;
      env: Record<string, string>;
      cols: number;
      rows: number;
    },
  ): DevShellNativePtyProcess;
}

export interface DevShellPtySink {
  started(ptyId: string): void;
  data(chunk: string): void;
  end(exitCode: number | null): void;
  error(category: string): void;
}

export interface DevShellPtyOpenRequest {
  workspaceId: string;
  cols?: number;
  rows?: number;
}

interface PtyEntry {
  readonly id: string;
  readonly owner: string;
  readonly workspaceId: string;
  readonly process: DevShellNativePtyProcess;
  readonly sink: DevShellPtySink;
  readonly queue: Buffer[];
  readonly decoder: StringDecoder;
  readonly disposables: Array<{ dispose(): void }>;
  credits: number;
  queuedBytes: number;
  inFlightChunks: number;
  closed: boolean;
  decoderEnded: boolean;
  exitCode: number | undefined;
}

interface PendingTermination {
  owner: string;
  workspaceId: string;
  done: Promise<void>;
}

type DetachPolicy = 'immediate' | 'after-exit';

function invalid(message: string): AppError {
  return new AppError('invalid_input', message);
}

function assertExactKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
): void {
  if (Object.keys(value).some((key) => !allowed.includes(key))) {
    throw invalid('invalid terminal request');
  }
}

function assertId(value: unknown): string {
  if (
    typeof value !== 'string' ||
    Buffer.byteLength(value) === 0 ||
    Buffer.byteLength(value) > 128
  ) {
    throw invalid('invalid terminal request');
  }
  return value;
}

function dimension(
  value: unknown,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  if (value === undefined) return fallback;
  if (
    !Number.isSafeInteger(value) ||
    (value as number) < minimum ||
    (value as number) > maximum
  ) {
    throw invalid('invalid terminal request');
  }
  return value as number;
}

export function parseDevShellPtyOpen(value: unknown): DevShellPtyOpenRequest {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw invalid('invalid terminal request');
  }
  const request = value as Record<string, unknown>;
  assertExactKeys(request, ['workspaceId', 'cols', 'rows']);
  return {
    workspaceId: assertId(request.workspaceId),
    cols: dimension(
      request.cols,
      80,
      DEV_SHELL_PTY_MIN_COLS,
      DEV_SHELL_PTY_MAX_COLS,
    ),
    rows: dimension(
      request.rows,
      24,
      DEV_SHELL_PTY_MIN_ROWS,
      DEV_SHELL_PTY_MAX_ROWS,
    ),
  };
}

function fixedEnvironment(): Record<string, string> {
  return {
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
    LANG: 'en_US.UTF-8',
    LC_ALL: 'en_US.UTF-8',
    TERM: 'xterm-256color',
  };
}

export function loadDevShellNativePty(): DevShellNativePty {
  try {
    const module = require('node-pty') as DevShellNativePty;
    const metadata = require('node-pty/package.json') as { version?: unknown };
    if (typeof module.spawn !== 'function' || metadata.version !== '1.1.0') {
      throw new Error('invalid node-pty runtime');
    }
    return module;
  } catch {
    throw new AppError('internal', 'terminal runtime unavailable');
  }
}

/**
 * Owns only PTYs rooted in the Rust-bootstrap workspace map. Persisted worktree paths are never
 * consulted here, because copied profiles can contain paths outside the disposable fixture.
 */
export class DevShellPtyRegistry {
  private readonly entries = new Map<string, PtyEntry>();
  private readonly pendingTerminations = new Map<string, PendingTermination>();
  private readonly workspaceRoots: Map<string, string>;

  constructor(
    workspaceRoots: ReadonlyMap<string, string>,
    private readonly nativePty: DevShellNativePty = loadDevShellNativePty(),
  ) {
    this.workspaceRoots = new Map(workspaceRoots);
  }

  registerWorkspace(workspaceId: string, workspaceRoot: string): void {
    this.workspaceRoots.set(assertId(workspaceId), workspaceRoot);
  }

  unregisterWorkspace(workspaceId: string): void {
    const id = assertId(workspaceId);
    this.closeWorkspace(id);
    this.workspaceRoots.delete(id);
  }

  async unregisterWorkspaceAndWait(workspaceId: string): Promise<void> {
    const id = assertId(workspaceId);
    // Remove open authority before yielding. Existing entries are then reaped while no new PTY
    // can acquire this cwd.
    this.workspaceRoots.delete(id);
    for (const entry of [...this.entries.values()]) {
      if (entry.workspaceId === id) this.startTermination(entry);
    }
    await this.waitForWorkspaceTerminations(id);
  }

  closeWorkspace(workspaceId: string): void {
    const id = assertId(workspaceId);
    for (const entry of [...this.entries.values()]) {
      if (entry.workspaceId === id) this.startTermination(entry);
    }
  }

  open(owner: string, rawRequest: unknown, sink: DevShellPtySink): string {
    assertId(owner);
    if (this.entries.size >= DEV_SHELL_PTY_MAX_ACTIVE) {
      throw new AppError('conflict', 'terminal capacity reached');
    }
    const request = parseDevShellPtyOpen(rawRequest);
    const cwd = this.workspaceRoots.get(request.workspaceId);
    if (!cwd) throw new AppError('not_found', 'workspace not found');

    const process = this.nativePty.spawn('/bin/zsh', ['-l'], {
      name: 'xterm-256color',
      cwd,
      env: fixedEnvironment(),
      cols: request.cols ?? 80,
      rows: request.rows ?? 24,
    });
    const id = randomUUID();
    const entry: PtyEntry = {
      id,
      owner,
      workspaceId: request.workspaceId,
      process,
      sink,
      queue: [],
      decoder: new StringDecoder('utf8'),
      disposables: [],
      credits: DEV_SHELL_PTY_CREDIT_WINDOW,
      queuedBytes: 0,
      inFlightChunks: 0,
      closed: false,
      decoderEnded: false,
      exitCode: undefined,
    };
    this.entries.set(id, entry);

    // Publish ownership before observing output so the frozen renderer contract always sees the
    // leading `started` frame, even when the shell emits immediately after spawn.
    sink.started(id);
    entry.disposables.push(
      process.onData((data) => {
        try {
          this.enqueue(entry, Buffer.from(data, 'utf8'));
        } catch {
          entry.sink.error('buffer-capacity');
          this.startTermination(entry);
        }
      }),
      process.onExit(({ exitCode }) => {
        entry.exitCode = exitCode;
        this.maybeFinish(entry);
      }),
    );
    return id;
  }

  write(owner: string, value: unknown): void {
    const request = this.command(value, ['ptyId', 'data']);
    if (
      typeof request.data !== 'string' ||
      Buffer.byteLength(request.data) > DEV_SHELL_PTY_MAX_WRITE_BYTES
    ) {
      throw invalid('invalid terminal request');
    }
    this.owned(owner, assertId(request.ptyId)).process.write(request.data);
  }

  resize(owner: string, value: unknown): void {
    const request = this.command(value, ['ptyId', 'cols', 'rows']);
    const cols = dimension(
      request.cols,
      80,
      DEV_SHELL_PTY_MIN_COLS,
      DEV_SHELL_PTY_MAX_COLS,
    );
    const rows = dimension(
      request.rows,
      24,
      DEV_SHELL_PTY_MIN_ROWS,
      DEV_SHELL_PTY_MAX_ROWS,
    );
    this.owned(owner, assertId(request.ptyId)).process.resize(cols, rows);
  }

  close(owner: string, value: unknown): boolean {
    const request = this.command(value, ['ptyId']);
    const id = assertId(request.ptyId);
    if (!this.entries.has(id)) return false;
    this.startTermination(this.owned(owner, id));
    return true;
  }

  async requestClose(owner: string, value: unknown): Promise<boolean> {
    const request = this.command(value, ['ptyId']);
    const id = assertId(request.ptyId);
    if (!PTY_ID.test(id)) throw invalid('invalid terminal request');
    // A shell can exit while the confirmation dialog is open. Its tab may
    // still close, but a live shell must belong to the authenticated owner.
    const pending = this.pendingTerminations.get(id);
    if (pending && pending.owner !== owner)
      throw new AppError('not_found', 'terminal not found');
    if (!pending && !this.entries.has(id)) return true;
    const done =
      pending?.done ??
      this.startTermination(this.owned(owner, id), 'after-exit');
    try {
      await done;
    } catch {
      throw new AppError('internal', 'terminal termination failed');
    }
    return true;
  }

  grant(owner: string, ptyId: string, count: number): void {
    const entry = this.owned(owner, assertId(ptyId));
    if (
      !Number.isSafeInteger(count) ||
      count < 1 ||
      count > DEV_SHELL_PTY_CREDIT_WINDOW
    ) {
      throw invalid('invalid terminal credit');
    }
    entry.inFlightChunks = Math.max(0, entry.inFlightChunks - count);
    entry.credits = Math.min(
      DEV_SHELL_PTY_CREDIT_WINDOW,
      entry.credits + count,
    );
    this.drain(entry);
    this.maybeFinish(entry);
  }

  cancelOwner(owner: string): void {
    for (const entry of [...this.entries.values()]) {
      if (entry.owner === owner) this.startTermination(entry);
    }
  }

  closeAll(): void {
    for (const entry of [...this.entries.values()]) {
      this.startTermination(entry);
    }
  }

  async closeAllAndWait(): Promise<void> {
    this.closeAll();
    await Promise.all(
      [...this.pendingTerminations.values()].map(({ done }) => done),
    );
  }

  private command(
    value: unknown,
    keys: readonly string[],
  ): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw invalid('invalid terminal request');
    }
    const request = value as Record<string, unknown>;
    const actual = Object.keys(request);
    if (
      actual.length !== keys.length ||
      actual.some((key) => !keys.includes(key))
    ) {
      throw invalid('invalid terminal request');
    }
    return request;
  }

  private owned(owner: string, id: string): PtyEntry {
    const entry = this.entries.get(id);
    if (!entry || entry.owner !== owner || entry.closed) {
      throw new AppError('not_found', 'terminal not found');
    }
    return entry;
  }

  private enqueue(entry: PtyEntry, bytes: Buffer): void {
    if (entry.closed) return;
    for (
      let offset = 0;
      offset < bytes.length;
      offset += DEV_SHELL_PTY_CHUNK_BYTES
    ) {
      const chunk = bytes.subarray(offset, offset + DEV_SHELL_PTY_CHUNK_BYTES);
      if (entry.queuedBytes + chunk.length > DEV_SHELL_PTY_MAX_BUFFER_BYTES) {
        entry.sink.error('capacity');
        this.startTermination(entry);
        return;
      }
      entry.queue.push(chunk);
      entry.queuedBytes += chunk.length;
    }
    this.drain(entry);
  }

  private drain(entry: PtyEntry): void {
    while (!entry.closed && entry.credits > 0 && entry.queue.length > 0) {
      const chunk = entry.queue.shift();
      if (!chunk) break;
      entry.queuedBytes -= chunk.length;
      const decoded = entry.decoder.write(chunk);
      // StringDecoder retains a split multibyte suffix until the next bounded byte chunk.
      // An empty decode did not produce a transport frame and therefore consumes no credit.
      if (decoded.length > 0) {
        entry.credits -= 1;
        entry.inFlightChunks += 1;
        entry.sink.data(decoded);
      }
    }
    if (entry.credits === 0) entry.process.pause();
    else entry.process.resume();
  }

  private maybeFinish(entry: PtyEntry): void {
    if (
      entry.closed ||
      entry.exitCode === undefined ||
      entry.queue.length !== 0 ||
      entry.inFlightChunks !== 0
    ) {
      return;
    }
    if (!entry.decoderEnded) {
      entry.decoderEnded = true;
      const trailing = entry.decoder.end();
      if (trailing.length > 0) {
        entry.credits -= 1;
        entry.inFlightChunks += 1;
        entry.sink.data(trailing);
        return;
      }
    }
    entry.sink.end(entry.exitCode);
    this.dispose(entry, false);
  }

  private async terminate(
    entry: PtyEntry,
    detach: DetachPolicy,
  ): Promise<void> {
    if (entry.closed) return;
    if (entry.exitCode !== undefined) {
      entry.sink.end(null);
      this.dispose(entry, false);
      return;
    }
    let resolveExit: (() => void) | undefined;
    const exited = new Promise<void>((resolve) => {
      resolveExit = resolve;
    });
    const exitObservation = entry.process.onExit(() => resolveExit?.());
    if (entry.exitCode !== undefined) {
      entry.sink.end(null);
      this.dispose(entry, false);
      exitObservation.dispose();
      return;
    }
    // An interactive close must keep the stream attached on failure. Otherwise
    // the renderer loses the PTY id and cannot retry or distinguish a live shell.
    if (detach === 'immediate') {
      entry.sink.end(null);
      this.dispose(entry, false);
    }
    try {
      entry.process.kill('SIGHUP');
      if (
        !(await this.waitForExit(exited, DEV_SHELL_PTY_TERMINATION_GRACE_MS))
      ) {
        entry.process.kill('SIGKILL');
        if (
          !(await this.waitForExit(exited, DEV_SHELL_PTY_TERMINATION_GRACE_MS))
        ) {
          throw new AppError('conflict', 'terminal process did not exit');
        }
      }
      if (!entry.closed) {
        entry.sink.end(null);
        this.dispose(entry, false);
      }
    } finally {
      exitObservation.dispose();
    }
  }

  private startTermination(
    entry: PtyEntry,
    detach: DetachPolicy = 'immediate',
  ): Promise<void> {
    const pending = this.pendingTerminations.get(entry.id);
    if (pending) return pending.done;
    if (entry.closed) return Promise.resolve();
    const done = this.terminate(entry, detach);
    this.pendingTerminations.set(entry.id, {
      owner: entry.owner,
      workspaceId: entry.workspaceId,
      done,
    });
    void done.then(
      () => {
        this.pendingTerminations.delete(entry.id);
      },
      () => {
        // Attached shells can retry. Preserve failures for detached shells
        // so teardown cannot claim a workspace is empty without observing exit.
        if (!entry.closed) this.pendingTerminations.delete(entry.id);
      },
    );
    return done;
  }

  private async waitForWorkspaceTerminations(
    workspaceId: string,
  ): Promise<void> {
    await Promise.all(
      [...this.pendingTerminations.values()]
        .filter((pending) => pending.workspaceId === workspaceId)
        .map(({ done }) => done),
    );
  }

  private async waitForExit(
    exited: Promise<void>,
    timeoutMilliseconds: number,
  ): Promise<boolean> {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<false>((resolve) => {
      timeout = setTimeout(() => resolve(false), timeoutMilliseconds);
    });
    const result = await Promise.race([exited.then(() => true), timedOut]);
    if (timeout !== undefined) clearTimeout(timeout);
    return result;
  }

  private dispose(entry: PtyEntry, kill: boolean): void {
    if (entry.closed) return;
    entry.closed = true;
    this.entries.delete(entry.id);
    for (const disposable of entry.disposables) disposable.dispose();
    entry.queue.length = 0;
    entry.queuedBytes = 0;
    entry.credits = 0;
    entry.inFlightChunks = 0;
    if (!entry.decoderEnded) {
      entry.decoderEnded = true;
      entry.decoder.end();
    }
    if (kill) entry.process.kill();
  }
}
