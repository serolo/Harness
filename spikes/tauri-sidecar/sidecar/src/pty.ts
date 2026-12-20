import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { NativeModules, PtyProcess } from './native.js';

export const PTY_CHUNK_BYTES = 32 * 1024;
export const PTY_CREDIT_WINDOW = 8;
export const MAX_IN_FLIGHT_BYTES = PTY_CHUNK_BYTES * PTY_CREDIT_WINDOW;
const THROUGHPUT_BYTES = 10 * 1024 * 1024;
const PROBE_TIMEOUT_MS = 15_000;
const SYNTHETIC_CONSUMER_DELAY_MS = 5;

export interface CreditSnapshot {
  credits: number;
  queuedBytes: number;
  inFlightBytes: number;
  maxQueuedBytes: number;
  maxInFlightBytes: number;
  cancelled: boolean;
}

export class CreditWindow {
  private credits: number;
  private readonly queued: Buffer[] = [];
  private queuedBytes = 0;
  private inFlightBytes = 0;
  private maxQueuedBytes = 0;
  private maxInFlightBytes = 0;
  private cancelled = false;

  constructor(credits = PTY_CREDIT_WINDOW) {
    if (
      !Number.isSafeInteger(credits) ||
      credits < 0 ||
      credits > PTY_CREDIT_WINDOW
    ) {
      throw new Error('invalid credit window');
    }
    this.credits = credits;
  }

  enqueue(value: Buffer): Buffer[] {
    if (this.cancelled) return [];
    for (let offset = 0; offset < value.length; offset += PTY_CHUNK_BYTES) {
      const chunk = value.subarray(offset, offset + PTY_CHUNK_BYTES);
      if (this.queuedBytes + chunk.length > MAX_IN_FLIGHT_BYTES) {
        throw new Error('PTY queue capacity reached');
      }
      this.queued.push(chunk);
      this.queuedBytes += chunk.length;
      this.maxQueuedBytes = Math.max(this.maxQueuedBytes, this.queuedBytes);
    }
    return this.drain();
  }

  grant(count = 1): Buffer[] {
    if (this.cancelled) return [];
    if (
      !Number.isSafeInteger(count) ||
      count < 1 ||
      count > PTY_CREDIT_WINDOW
    ) {
      throw new Error('invalid credit grant');
    }
    this.inFlightBytes = Math.max(
      0,
      this.inFlightBytes - count * PTY_CHUNK_BYTES,
    );
    this.credits = Math.min(PTY_CREDIT_WINDOW, this.credits + count);
    return this.drain();
  }

  cancel(): void {
    this.cancelled = true;
    this.queued.length = 0;
    this.queuedBytes = 0;
    this.inFlightBytes = 0;
    this.credits = 0;
  }

  snapshot(): CreditSnapshot {
    return {
      credits: this.credits,
      queuedBytes: this.queuedBytes,
      inFlightBytes: this.inFlightBytes,
      maxQueuedBytes: this.maxQueuedBytes,
      maxInFlightBytes: this.maxInFlightBytes,
      cancelled: this.cancelled,
    };
  }

  private drain(): Buffer[] {
    const delivery: Buffer[] = [];
    while (this.credits > 0 && this.queued.length > 0) {
      const chunk = this.queued.shift()!;
      this.queuedBytes -= chunk.length;
      this.credits -= 1;
      this.inFlightBytes += chunk.length;
      this.maxInFlightBytes = Math.max(
        this.maxInFlightBytes,
        this.inFlightBytes,
      );
      delivery.push(chunk);
    }
    return delivery;
  }
}

export function deterministicPtyPayload(size = THROUGHPUT_BYTES): Buffer {
  if (!Number.isSafeInteger(size) || size < 0 || size > THROUGHPUT_BYTES) {
    throw new Error('invalid deterministic payload size');
  }
  return Buffer.alloc(size, 97);
}

export interface PtyCreditStream {
  readonly pid: number;
  grant(count: number): void;
  cancel(): void;
}

export function startPtyCreditStream(
  native: NativeModules,
  onChunk: (chunk: Buffer) => void,
  onEnd: (result: {
    bytes: number;
    maxInFlightBytes: number;
    paused: boolean;
    cancelled: boolean;
    pids: number[];
  }) => void,
  onError: () => void,
): PtyCreditStream {
  const ptyProcess = spawn(native, globalThis.process.execPath, [
    '--eval',
    `process.stdout.write(Buffer.alloc(${THROUGHPUT_BYTES}, 97))`,
  ]);
  const window = new CreditWindow(0);
  let bytes = 0;
  let paused = false;
  let exited = false;
  let cancelled = false;
  let ended = false;

  const failOnce = (): void => {
    if (ended) return;
    ended = true;
    onError();
  };

  const finishIfDrained = (): void => {
    const snapshot = window.snapshot();
    if (
      ended ||
      !exited ||
      snapshot.queuedBytes !== 0 ||
      snapshot.inFlightBytes !== 0
    ) {
      return;
    }
    ended = true;
    onEnd({
      bytes,
      maxInFlightBytes: snapshot.maxInFlightBytes,
      paused,
      cancelled,
      pids: [ptyProcess.pid],
    });
  };

  const deliver = (chunks: Buffer[]): void => {
    for (const chunk of chunks) {
      bytes += chunk.length;
      onChunk(chunk);
    }
    if (window.snapshot().credits === 0) {
      paused = true;
      ptyProcess.pause();
    } else {
      ptyProcess.resume();
    }
    finishIfDrained();
  };

  ptyProcess.onData((data) => {
    try {
      deliver(window.enqueue(Buffer.from(data, 'utf8')));
    } catch {
      ptyProcess.kill();
      failOnce();
    }
  });
  ptyProcess.onExit(({ exitCode }) => {
    exited = true;
    if (!cancelled && exitCode !== 0) failOnce();
    else finishIfDrained();
  });

  return {
    pid: ptyProcess.pid,
    grant(count: number): void {
      deliver(window.grant(count));
    },
    cancel(): void {
      if (ended) return;
      cancelled = true;
      window.cancel();
      ptyProcess.kill();
    },
  };
}

function syntheticEnv(): Record<string, string> {
  return {
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
    LANG: 'en_US.UTF-8',
    LC_ALL: 'en_US.UTF-8',
  };
}

function spawn(
  native: NativeModules,
  file: string,
  args: string[],
  cols = 80,
  rows = 24,
): PtyProcess {
  return native.pty.spawn(file, args, {
    name: 'xterm-color',
    cwd: '/tmp',
    env: syntheticEnv(),
    cols,
    rows,
  });
}

function waitForExit(
  process: PtyProcess,
  timeoutMs = PROBE_TIMEOUT_MS,
): Promise<{ exitCode: number; output: string }> {
  return new Promise((resolve, reject) => {
    let output = '';
    const data = process.onData((chunk) => {
      output += chunk;
      if (Buffer.byteLength(output) > 64 * 1024) {
        process.kill();
        reject(new Error('PTY diagnostic capacity reached'));
      }
    });
    const timeout = setTimeout(() => {
      data.dispose();
      process.kill();
      reject(new Error('PTY probe timed out'));
    }, timeoutMs);
    timeout.unref();
    process.onExit(({ exitCode }) => {
      clearTimeout(timeout);
      data.dispose();
      resolve({ exitCode, output });
    });
  });
}

export async function runPtySemantics(native: NativeModules): Promise<{
  input: boolean;
  unicode: boolean;
  resize: boolean;
  cleanExit: boolean;
  nonzeroExit: boolean;
  pids: number[];
}> {
  const unicode = 'synthetic-🙂-漢字';
  const interactive = spawn(native, '/bin/sh', [
    '-c',
    'IFS= read -r value; stty size; printf "%s" "$value"; exit 0',
  ]);
  interactive.resize(101, 43);
  interactive.write(`${unicode}\n`);
  const first = await waitForExit(interactive);
  const nonzero = spawn(native, '/bin/sh', ['-c', 'exit 7']);
  const second = await waitForExit(nonzero);
  return {
    input: first.output.includes('synthetic-'),
    unicode: first.output.includes(unicode),
    resize: first.output.includes('43 101'),
    cleanExit: first.exitCode === 0,
    nonzeroExit: second.exitCode === 7,
    pids: [interactive.pid, nonzero.pid],
  };
}

export function runPtyThroughput(native: NativeModules): Promise<{
  bytes: number;
  sha256: string;
  maxInFlightBytes: number;
  paused: boolean;
  cancelled: boolean;
  pids: number[];
}> {
  return new Promise((resolve, reject) => {
    const runtimeExecutable = globalThis.process.execPath;
    const ptyProcess = spawn(native, runtimeExecutable, [
      '--eval',
      `process.stdout.write(Buffer.alloc(${THROUGHPUT_BYTES}, 97))`,
    ]);
    const window = new CreditWindow();
    const hash = createHash('sha256');
    let bytes = 0;
    let paused = false;
    let settled = false;

    const finish = (error?: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (error) reject(error);
      else {
        const snapshot = window.snapshot();
        resolve({
          bytes,
          sha256: hash.digest('hex'),
          maxInFlightBytes: snapshot.maxInFlightBytes,
          paused,
          cancelled: snapshot.cancelled,
          pids: [ptyProcess.pid],
        });
      }
    };

    const consume = (chunks: Buffer[]): void => {
      for (const chunk of chunks) {
        setTimeout(() => {
          if (settled) return;
          bytes += chunk.length;
          hash.update(chunk);
          const next = window.grant(1);
          if (window.snapshot().credits > 0) ptyProcess.resume();
          consume(next);
        }, SYNTHETIC_CONSUMER_DELAY_MS);
      }
    };

    ptyProcess.onData((data) => {
      try {
        const chunks = window.enqueue(Buffer.from(data, 'utf8'));
        if (window.snapshot().credits === 0) {
          paused = true;
          ptyProcess.pause();
        }
        consume(chunks);
      } catch (error) {
        ptyProcess.kill();
        finish(error instanceof Error ? error : new Error('PTY stream failed'));
      }
    });
    ptyProcess.onExit(({ exitCode }) => {
      const waitForConsumer = (): void => {
        const snapshot = window.snapshot();
        if (snapshot.inFlightBytes > 0 || snapshot.queuedBytes > 0) {
          setImmediate(waitForConsumer);
          return;
        }
        if (exitCode !== 0 || bytes !== THROUGHPUT_BYTES) {
          finish(new Error('PTY throughput result invalid'));
        } else {
          finish();
        }
      };
      waitForConsumer();
    });
    const timeout = setTimeout(() => {
      window.cancel();
      ptyProcess.kill();
      finish(new Error('PTY throughput timed out'));
    }, PROBE_TIMEOUT_MS);
    timeout.unref();
  });
}

export function runPtyCancellation(
  native: NativeModules,
): Promise<{ cancelled: boolean; pids: number[] }> {
  return new Promise((resolve) => {
    const runtimeExecutable = globalThis.process.execPath;
    const ptyProcess = spawn(native, runtimeExecutable, [
      '--eval',
      "setInterval(() => process.stdout.write('x'.repeat(1024)), 1)",
    ]);
    let terminal = false;
    const timeout = setTimeout(() => {
      ptyProcess.kill();
      resolve({ cancelled: false, pids: [ptyProcess.pid] });
    }, 2_000);
    timeout.unref();
    ptyProcess.onData(() => {
      if (terminal) return;
      terminal = true;
      ptyProcess.kill();
    });
    ptyProcess.onExit(() => {
      clearTimeout(timeout);
      resolve({ cancelled: terminal, pids: [ptyProcess.pid] });
    });
  });
}

export function startPtyCancellationHold(
  native: NativeModules,
): Promise<{ cancelInProgress: boolean; pids: number[] }> {
  return new Promise((resolve, reject) => {
    const ptyProcess = spawn(native, globalThis.process.execPath, [
      '--eval',
      "process.on('SIGTERM',()=>{});process.stdout.write('ready');setInterval(()=>{},1000)",
    ]);
    const timeout = setTimeout(() => {
      ptyProcess.kill('SIGKILL');
      reject(new Error('PTY cancellation hold timed out'));
    }, 2_000);
    timeout.unref();
    let started = false;
    ptyProcess.onData(() => {
      if (started) return;
      started = true;
      ptyProcess.kill('SIGTERM');
      clearTimeout(timeout);
      resolve({ cancelInProgress: true, pids: [ptyProcess.pid] });
    });
    ptyProcess.onExit(() => {
      if (!started) {
        clearTimeout(timeout);
        reject(new Error('PTY cancellation ended before synchronization'));
      }
    });
  });
}

export function startCrashPausedPty(
  native: NativeModules,
  tempRoot: string,
): Promise<never> {
  return new Promise((_resolve, reject) => {
    const ptyProcess = spawn(native, globalThis.process.execPath, [
      '--eval',
      "setInterval(()=>process.stdout.write('x'.repeat(1024)),1)",
    ]);
    let synchronized = false;
    ptyProcess.onData(() => {
      if (synchronized) return;
      synchronized = true;
      ptyProcess.pause();
      void writeFile(
        join(tempRoot, 'crash-paused-pty.json'),
        JSON.stringify({ pids: [ptyProcess.pid] }),
        { mode: 0o600, flag: 'wx' },
      )
        .then(() => setTimeout(() => process.exit(70), 250))
        .catch(() => reject(new Error('PTY crash synchronization failed')));
    });
  });
}
