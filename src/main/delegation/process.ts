import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { AppError } from '@shared/errors';

export const WORKER_TIMEOUT_MS = 180_000;
export const MAX_WORKER_STDOUT_BYTES = 1024 * 1024;
export const MAX_WORKER_STDERR_BYTES = 64 * 1024;

function fixedWorkerFailure(stderr: string): string {
  const normalized = stderr.toLowerCase();
  if (
    /(?:auth(?:entication|orization)?|unauth|forbidden|credential|api[ _-]?key|sign[ -]?in|login)/.test(
      normalized,
    )
  ) {
    return 'worker authentication failed';
  }
  if (/(?:rate.?limit|quota|resource exhausted)/.test(normalized)) {
    return 'worker quota or rate limit reached';
  }
  return 'worker CLI failed';
}

export function collectBounded(
  child: ChildProcessWithoutNullStreams,
  input: string,
  signal: AbortSignal,
  timeoutMs = WORKER_TIMEOUT_MS,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    let stdout = Buffer.alloc(0);
    let stderr = Buffer.alloc(0);
    let settled = false;
    const finish = (
      error?: Error,
      result?: { stdout: string; stderr: string },
    ): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      signal.removeEventListener('abort', onAbort);
      if (error) reject(error);
      else resolve(result!);
    };
    const terminate = (): void => {
      child.kill('SIGTERM');
      const hardStop = setTimeout(() => child.kill('SIGKILL'), 2_000);
      hardStop.unref();
    };
    const onAbort = (): void => {
      terminate();
      finish(new AppError('harness', 'worker invocation cancelled'));
    };
    const timeout = setTimeout(() => {
      terminate();
      finish(new AppError('harness', 'worker invocation timed out'));
    }, timeoutMs);
    timeout.unref();
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) {
      onAbort();
      return;
    }
    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length + chunk.length > MAX_WORKER_STDOUT_BYTES) {
        terminate();
        finish(new AppError('io', 'worker output exceeded the safety limit'));
        return;
      }
      stdout = Buffer.concat([stdout, chunk]);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      const remaining = MAX_WORKER_STDERR_BYTES - stderr.length;
      if (remaining > 0) {
        stderr = Buffer.concat([stderr, chunk.subarray(0, remaining)]);
      }
    });
    child.once('error', () => {
      finish(new AppError('harness', 'worker CLI is unavailable'));
    });
    child.once('close', (code) => {
      const out = stdout.toString('utf8');
      const err = stderr.toString('utf8');
      if (code !== 0) {
        finish(new AppError('harness', fixedWorkerFailure(err)));
        return;
      }
      finish(undefined, { stdout: out, stderr: err });
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(input);
  });
}
