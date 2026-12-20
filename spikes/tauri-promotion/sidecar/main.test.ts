import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';

import { afterEach, describe, expect, it } from 'vitest';

const children: ChildProcessWithoutNullStreams[] = [];

afterEach(async () => {
  await Promise.all(
    children.splice(0).map(async (child) => {
      if (child.exitCode === null) child.kill('SIGKILL');
      if (child.exitCode === null) await once(child, 'exit');
    }),
  );
});

function launch(): ChildProcessWithoutNullStreams {
  const child = spawn(process.execPath, ['sidecar/main.mjs'], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  children.push(child);
  return child;
}

function nextFrame(child: ChildProcessWithoutNullStreams): Promise<unknown> {
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  return new Promise((resolve, reject) => {
    lines.once('line', (line) => {
      lines.close();
      try {
        resolve(JSON.parse(line));
      } catch (error) {
        reject(error);
      }
    });
    child.once('exit', (code) => reject(new Error(`sidecar exited ${code}`)));
  });
}

function writeFrame(
  child: ChildProcessWithoutNullStreams,
  value: unknown,
): void {
  child.stdin.write(`${JSON.stringify(value)}\n`);
}

describe('promotion sidecar authentication boundary', () => {
  it('requires bootstrap authentication and permits deterministic shutdown', async () => {
    const child = launch();
    const token = 'a'.repeat(64);
    const ready = nextFrame(child);
    writeFrame(child, { kind: 'bootstrap', token });
    await expect(ready).resolves.toEqual({ kind: 'ready', version: 1 });

    const acknowledged = nextFrame(child);
    writeFrame(child, { kind: 'shutdown', token });
    await expect(acknowledged).resolves.toEqual({ kind: 'shutdown_ack' });
    const [exitCode] = await once(child, 'exit');
    expect(exitCode).toBe(0);
  });

  it('fails closed on a wrong generation token without echoing it', async () => {
    const child = launch();
    const token = 'b'.repeat(64);
    const ready = nextFrame(child);
    writeFrame(child, { kind: 'bootstrap', token });
    await ready;

    writeFrame(child, { kind: 'shutdown', token: 'c'.repeat(64) });
    const [exitCode] = await once(child, 'exit');
    expect(exitCode).toBe(70);
    expect(await streamText(child.stderr)).not.toContain(token);
  });

  it('loads a resident benchmark backend before a PTY is opened', async () => {
    const child = launch();
    const token = 'd'.repeat(64);
    const ready = nextFrame(child);
    writeFrame(child, { kind: 'bootstrap', token });
    await ready;

    const resident = nextFrame(child);
    writeFrame(child, { kind: 'benchmark_resident', token });
    await expect(resident).resolves.toEqual({
      kind: 'benchmark_resident',
      sqlite: true,
      pty: true,
    });
    const closed = nextFrame(child);
    writeFrame(child, { kind: 'shutdown', token });
    await expect(closed).resolves.toEqual({ kind: 'shutdown_ack' });
  });

  it('rejects malformed and oversized frames before privileged work', async () => {
    for (const frame of ['not-json\n', `${'x'.repeat(64 * 1024 + 1)}\n`]) {
      const child = launch();
      child.stdin.write(frame);
      const [exitCode] = await once(child, 'exit');
      expect(exitCode).toBe(70);
    }
  });
});

async function streamText(
  stream: ChildProcessWithoutNullStreams['stderr'],
): Promise<string> {
  let output = '';
  for await (const chunk of stream) output += String(chunk);
  return output;
}
