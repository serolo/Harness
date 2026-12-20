import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import type { NativeModules, PtyProcess } from './native';
import {
  CreditWindow,
  MAX_IN_FLIGHT_BYTES,
  PTY_CHUNK_BYTES,
  PTY_CREDIT_WINDOW,
  runPtyCancellation,
  runPtySemantics,
  runPtyThroughput,
  startPtyCreditStream,
} from './pty';

function checksum(chunks: readonly Buffer[]): string {
  const hash = createHash('sha256');
  for (const chunk of chunks) hash.update(chunk);
  return hash.digest('hex');
}

class SyntheticDatabase {
  constructor(_path: string) {}
  exec(): void {}
  prepare(): { get(): { value: string } } {
    return { get: () => ({ value: 'ready' }) };
  }
  close(): void {}
}

abstract class FakePty implements PtyProcess {
  readonly pid = 42;
  protected dataListener: ((data: string) => void) | undefined;
  protected exitListener:
    ((event: { exitCode: number; signal?: number }) => void) | undefined;
  protected exited = false;

  onData(listener: (data: string) => void): { dispose(): void } {
    this.dataListener = listener;
    this.start();
    return {
      dispose: () => {
        if (this.dataListener === listener) this.dataListener = undefined;
      },
    };
  }

  onExit(listener: (event: { exitCode: number; signal?: number }) => void): {
    dispose(): void;
  } {
    this.exitListener = listener;
    this.start();
    return {
      dispose: () => {
        if (this.exitListener === listener) this.exitListener = undefined;
      },
    };
  }

  abstract write(data: string): void;
  abstract resize(cols: number, rows: number): void;
  abstract pause(): void;
  abstract resume(): void;
  protected abstract start(): void;

  kill(): void {
    this.exit(0);
  }

  protected exit(exitCode: number): void {
    if (this.exited) return;
    this.exited = true;
    this.exitListener?.({ exitCode });
  }
}

class ThroughputPty extends FakePty {
  private offset = 0;
  private paused = false;
  private scheduled = false;
  pauseCount = 0;

  write(): void {}
  resize(): void {}

  pause(): void {
    this.paused = true;
    this.pauseCount += 1;
  }

  resume(): void {
    this.paused = false;
    this.schedulePump();
  }

  protected start(): void {
    this.schedulePump();
  }

  private schedulePump(): void {
    if (this.scheduled || this.exited || this.paused) return;
    this.scheduled = true;
    setImmediate(() => {
      this.scheduled = false;
      this.pump();
    });
  }

  private pump(): void {
    const total = 10 * 1024 * 1024;
    while (!this.paused && this.offset < total && this.dataListener) {
      const size = Math.min(PTY_CHUNK_BYTES, total - this.offset);
      this.offset += size;
      this.dataListener('a'.repeat(size));
    }
    if (this.offset === total) this.exit(0);
  }
}

class SemanticsPty extends FakePty {
  private readonly exitCode: number;
  private input = '';
  private cols = 80;
  private rows = 24;
  private scheduled = false;

  constructor(exitCode: number) {
    super();
    this.exitCode = exitCode;
  }

  write(data: string): void {
    this.input = data.trim();
    this.schedule();
  }

  resize(cols: number, rows: number): void {
    this.cols = cols;
    this.rows = rows;
  }

  pause(): void {}
  resume(): void {}

  protected start(): void {
    this.schedule();
  }

  private schedule(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    setImmediate(() => {
      if (this.exited || !this.exitListener) return;
      if (this.exitCode === 0 && (!this.dataListener || !this.input)) return;
      if (this.exitCode === 0) {
        this.dataListener?.(`${this.rows} ${this.cols}\r\n${this.input}`);
      }
      this.exit(this.exitCode);
    });
  }
}

class CancellationPty extends FakePty {
  private scheduled = false;
  write(): void {}
  resize(): void {}
  pause(): void {}
  resume(): void {}
  protected start(): void {
    if (this.scheduled || !this.dataListener) return;
    this.scheduled = true;
    setImmediate(() => this.dataListener?.('synthetic'));
  }
}

function nativeWith(spawn: () => PtyProcess): NativeModules {
  return {
    Database: SyntheticDatabase,
    pty: { spawn },
    versions: { betterSqlite3: '12.11.1', nodePty: '1.1.0' },
  };
}

describe('PTY credit window', () => {
  it('never releases more than eight 32 KiB chunks without credit', () => {
    const window = new CreditWindow();
    const released: Buffer[] = [];

    for (let index = 0; index < PTY_CREDIT_WINDOW + 2; index += 1) {
      released.push(...window.enqueue(Buffer.alloc(PTY_CHUNK_BYTES, index)));
    }

    expect(released).toHaveLength(PTY_CREDIT_WINDOW);
    expect(released.every((chunk) => chunk.length <= PTY_CHUNK_BYTES)).toBe(
      true,
    );
    expect(released.reduce((total, chunk) => total + chunk.length, 0)).toBe(
      MAX_IN_FLIGHT_BYTES,
    );
    expect(window.snapshot()).toMatchObject({
      credits: 0,
      queuedBytes: 2 * PTY_CHUNK_BYTES,
      cancelled: false,
    });
  });

  it('releases queued chunks only when matching credit returns', () => {
    const window = new CreditWindow(1);
    const first = Buffer.from('first');
    const second = Buffer.from('second');
    expect(window.enqueue(first)).toEqual([first]);
    expect(window.enqueue(second)).toEqual([]);

    expect(window.grant(1)).toEqual([second]);
    expect(window.snapshot()).toMatchObject({ credits: 0, queuedBytes: 0 });
    expect(window.grant(1)).toEqual([]);
    expect(window.snapshot().credits).toBe(1);
  });

  it('splits producer output into bounded chunks without changing bytes', () => {
    const window = new CreditWindow(3);
    const input = Buffer.alloc(PTY_CHUNK_BYTES * 2 + 17);
    for (let index = 0; index < input.length; index += 1) {
      input[index] = index % 251;
    }

    const output = window.enqueue(input);

    expect(output.map((chunk) => chunk.length)).toEqual([
      PTY_CHUNK_BYTES,
      PTY_CHUNK_BYTES,
      17,
    ]);
    expect(Buffer.concat(output)).toEqual(input);
    expect(checksum(output)).toBe(checksum([input]));
  });

  it('cancellation clears queued ownership and ignores late output/credit', () => {
    const window = new CreditWindow(1);
    expect(window.enqueue(Buffer.alloc(PTY_CHUNK_BYTES * 2))).toHaveLength(1);
    expect(window.snapshot().queuedBytes).toBe(PTY_CHUNK_BYTES);

    window.cancel();

    expect(window.snapshot()).toMatchObject({
      credits: 0,
      queuedBytes: 0,
      cancelled: true,
    });
    expect(window.grant(PTY_CREDIT_WINDOW)).toEqual([]);
    expect(window.enqueue(Buffer.from('late'))).toEqual([]);
  });

  it.each([-1, Number.NaN, 1.5, PTY_CREDIT_WINDOW + 1])(
    'rejects an unsafe initial credit count %s',
    (credits) => {
      expect(() => new CreditWindow(credits)).toThrow();
    },
  );

  it.each([0, -1, Number.NaN, 1.5, PTY_CREDIT_WINDOW + 1])(
    'rejects an unsafe credit grant %s',
    (credits) => {
      expect(() => new CreditWindow().grant(credits)).toThrow();
    },
  );
});

describe('synthetic PTY proof', () => {
  it('proves input, Unicode, observed resize, and both exit categories', async () => {
    let launches = 0;
    const result = await runPtySemantics(
      nativeWith(() => new SemanticsPty(launches++ === 0 ? 0 : 7)),
    );

    expect(result).toEqual({
      input: true,
      unicode: true,
      resize: true,
      cleanExit: true,
      nonzeroExit: true,
      pids: [42, 42],
    });
  });

  it('delivers exactly 10 MiB with a stable checksum and bounded high-water', async () => {
    const process = new ThroughputPty();
    const result = await runPtyThroughput(nativeWith(() => process));
    const expected = createHash('sha256')
      .update(Buffer.alloc(10 * 1024 * 1024, 97))
      .digest('hex');

    expect(result).toMatchObject({
      bytes: 10 * 1024 * 1024,
      sha256: expected,
      paused: true,
      cancelled: false,
    });
    expect(result.maxInFlightBytes).toBeLessThanOrEqual(MAX_IN_FLIGHT_BYTES);
    expect(process.pauseCount).toBeGreaterThan(0);
  });

  it('cancels the producer after first output and settles once', async () => {
    const process = new CancellationPty();
    await expect(
      runPtyCancellation(nativeWith(() => process)),
    ).resolves.toMatchObject({ cancelled: true, pids: [42] });
  });

  it('keeps the producer paused until authenticated peer credit arrives', async () => {
    const process = new ThroughputPty();
    const chunks: Buffer[] = [];
    let stream!: ReturnType<typeof startPtyCreditStream>;
    const completed = new Promise<{
      bytes: number;
      maxInFlightBytes: number;
      paused: boolean;
      cancelled: boolean;
      pids: number[];
    }>((resolve, reject) => {
      stream = startPtyCreditStream(
        nativeWith(() => process),
        (chunk) => {
          chunks.push(chunk);
          setImmediate(() => stream.grant(1));
        },
        resolve,
        () => reject(new Error('stream failed')),
      );
    });

    await new Promise((resolve) => setImmediate(resolve));
    expect(chunks).toHaveLength(0);
    expect(process.pauseCount).toBeGreaterThan(0);
    stream.grant(PTY_CREDIT_WINDOW);

    await expect(completed).resolves.toMatchObject({
      bytes: 10 * 1024 * 1024,
      maxInFlightBytes: MAX_IN_FLIGHT_BYTES,
      paused: true,
      cancelled: false,
      pids: [42],
    });
    expect(chunks.every((chunk) => chunk.length <= PTY_CHUNK_BYTES)).toBe(true);
    expect(checksum(chunks)).toBe(
      'b5eec3f68ef64d15e82dad91ff908582c5f081e61a62e22427af9bec2cd35f8d',
    );
  });
});
