import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';

import { collectBounded, MAX_WORKER_STDOUT_BYTES } from './process';

interface FakeChild extends ChildProcessWithoutNullStreams {
  kill: ReturnType<typeof vi.fn>;
  stdin: PassThrough;
  stdout: PassThrough;
  stderr: PassThrough;
}

function childProcess(): FakeChild {
  const child = new EventEmitter() as FakeChild;
  Object.assign(child, {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: vi.fn(() => true),
  });
  return child;
}

describe('collectBounded', () => {
  it('returns bounded output after a successful close', async () => {
    const child = childProcess();
    const input: string[] = [];
    child.stdin.setEncoding('utf8');
    child.stdin.on('data', (chunk: string) => input.push(chunk));
    const result = collectBounded(
      child,
      'source over stdin',
      new AbortController().signal,
      1_000,
    );

    child.stdout.write('answer');
    child.stderr.write('diagnostic');
    child.emit('close', 0);

    await expect(result).resolves.toEqual({
      stdout: 'answer',
      stderr: 'diagnostic',
    });
    expect(input.join('')).toBe('source over stdin');
  });

  it('terminates an invocation that exceeds the stdout limit', async () => {
    const child = childProcess();
    const result = collectBounded(
      child,
      '',
      new AbortController().signal,
      1_000,
    );

    child.stdout.write(Buffer.alloc(MAX_WORKER_STDOUT_BYTES + 1, 0x61));

    await expect(result).rejects.toThrow(
      'worker output exceeded the safety limit',
    );
    expect(child.kill).toHaveBeenCalledWith('SIGTERM');
  });

  it('terminates on timeout without relying on wall-clock sleeps', async () => {
    vi.useFakeTimers();
    try {
      const child = childProcess();
      const result = collectBounded(
        child,
        '',
        new AbortController().signal,
        50,
      );
      const assertion = expect(result).rejects.toThrow(
        'worker invocation timed out',
      );

      await vi.advanceTimersByTimeAsync(51);

      await assertion;
      expect(child.kill).toHaveBeenCalledWith('SIGTERM');
    } finally {
      vi.useRealTimers();
    }
  });

  it('terminates immediately when the turn aborts', async () => {
    const child = childProcess();
    const controller = new AbortController();
    const result = collectBounded(child, '', controller.signal, 1_000);

    controller.abort();

    await expect(result).rejects.toThrow('worker invocation cancelled');
    expect(child.kill).toHaveBeenCalledWith('SIGTERM');
  });

  it('retains only fixed provider failure categories, never provider stderr', async () => {
    const child = childProcess();
    const result = collectBounded(
      child,
      '',
      new AbortController().signal,
      1_000,
    );

    child.stderr.write(
      'authentication failed while parsing SOURCE_BODY_DO_NOT_RETAIN at /private/repo.ts',
    );
    child.emit('close', 1);

    const error = await result.catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('worker authentication failed');
    expect((error as Error).message).not.toContain('SOURCE_BODY_DO_NOT_RETAIN');
  });
});
