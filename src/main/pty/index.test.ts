// PtyService (Phase 3, Task 4): a real node-pty round-trip — spawn a shell in a cwd,
// write input, and see it echoed back over the stream; resize is safe; kill/close ends
// the stream AND deregisters from the shared ProcessRegistry (no leaked PTY). Loads the
// native `node-pty` module, so it runs under the Electron vitest harness.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, vi } from 'vitest';

import type { StreamSink } from '@shared/ipc';
import { ProcessRegistry } from '../process';
import { PtyService, type PtyChunk } from './index';

/** A sink that accumulates data + records stream completion. */
function collector(): {
  sink: StreamSink<PtyChunk>;
  data: () => string;
  isEnded: () => boolean;
} {
  const chunks: string[] = [];
  let ended = false;
  return {
    sink: {
      push: (c) => chunks.push(c.data),
      end: () => (ended = true),
      error: () => {},
    },
    data: () => chunks.join(''),
    isEnded: () => ended,
  };
}

async function until(pred: () => boolean, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > timeoutMs)
      throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe('PtyService', () => {
  it.runIf(process.platform === 'darwin')(
    'loads the login profile only for default interactive macOS tabs',
    async () => {
      const dir = mkdtempSync(join(tmpdir(), 'harness-login-'));
      const pty = new PtyService(new ProcessRegistry());
      vi.stubEnv('SHELL', '/bin/zsh');
      try {
        writeFileSync(
          join(dir, '.zprofile'),
          'export PATH="/login-test/bin:$PATH"\n',
        );
        const options = { workspaceId: 'w', cwd: dir, env: { ZDOTDIR: dir } };
        const probe =
          'echo "login=$options[login] interactive=$options[interactive] first=$path[1]"';
        const tab = collector();
        const id = await pty.spawn(options, tab.sink);
        pty.write(id, probe + '\rexit\r');
        await until(tab.isEnded);
        expect(tab.data()).toContain(
          'login=on interactive=on first=/login-test/bin',
        );

        for (const override of [
          { args: ['-i', '-c', probe] },
          { actionCommand: probe },
        ]) {
          const job = collector();
          await pty.spawn({ ...options, ...override }, job.sink);
          await until(job.isEnded);
          expect(job.data()).toContain('login=off interactive=on');
        }
      } finally {
        pty.killAll();
        vi.unstubAllEnvs();
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it.runIf(process.platform === 'win32')(
    'preserves quotes in Windows action commands',
    async () => {
      const pty = new PtyService(new ProcessRegistry());
      const job = collector();
      try {
        await pty.spawn(
          {
            workspaceId: 'w',
            cwd: process.cwd(),
            actionCommand: 'echo "quoted value" && echo done',
          },
          job.sink,
        );
        await until(job.isEnded);
        expect(job.data()).toContain('"quoted value"');
        expect(job.data()).toContain('done');
      } finally {
        pty.killAll();
      }
    },
  );

  it.skipIf(process.platform === 'win32')(
    'tracks separate action lifetimes through natural exit and Ctrl+C',
    async () => {
      const reg = new ProcessRegistry();
      const pty = new PtyService(reg);
      const options = {
        workspaceId: 'w',
        cwd: process.cwd(),
        shell: '/bin/sh',
      };
      const server = collector();
      const job = collector();
      const id = await pty.spawn(
        { ...options, actionCommand: 'printf ready && exec sleep 30' },
        server.sink,
      );
      try {
        await pty.spawn(
          {
            ...options,
            actionCommand: "printf '%s' \"it's\"\r\nprintf ' done'\nexit 7",
          },
          job.sink,
        );
        await until(() => job.isEnded() && server.data().includes('ready'));
        expect(job.data()).toContain("it's done");
        expect(reg.list('w').map((entry) => entry.id)).toEqual([id]);
        expect(await pty.requestClose(id, async () => false)).toBe(false);
        pty.write(id, '\x03');
        await until(server.isEnded);
        expect(reg.list('w')).toEqual([]);
      } finally {
        pty.killAll();
      }
    },
  );

  it('never launches a cancelled action', async () => {
    const reg = new ProcessRegistry();
    const pty = new PtyService(reg);
    await expect(
      pty.spawn(
        {
          workspaceId: 'w',
          cwd: process.cwd(),
          actionCommand: 'echo cancelled',
          signal: AbortSignal.abort(),
        },
        collector().sink,
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(reg.list('w')).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')(
    'asks before closing a shell with a running child and honors cancel',
    async () => {
      const reg = new ProcessRegistry();
      const pty = new PtyService(reg);
      const sink = collector();
      const id = await pty.spawn(
        {
          workspaceId: 'w',
          cwd: process.cwd(),
          shell: '/bin/sh',
          args: ['-i'],
        },
        sink.sink,
      );
      try {
        const confirm = vi.fn(async (_unknown: boolean) => false);
        expect(await pty.requestClose(id, confirm)).toBe(true);
        expect(confirm).not.toHaveBeenCalled();
        pty.write(id, "sleep 30 & printf '%s%s\\n' child- ready\r");
        await until(() => sink.data().includes('child-ready'));
        expect(await pty.requestClose(id, confirm)).toBe(false);
        expect(confirm).toHaveBeenCalledWith(false);
        expect(reg.list('w')).toHaveLength(1);
        confirm.mockResolvedValue(true);
        expect(await pty.requestClose(id, confirm)).toBe(true);
        await until(() => sink.isEnded());
        expect(reg.list('w')).toEqual([]);
      } finally {
        pty.kill(id);
      }
    },
  );
  it('echoes written input back over the stream and registers the pty', async () => {
    const reg = new ProcessRegistry();
    const pty = new PtyService(reg);
    const sink = collector();

    const id = await pty.spawn(
      { workspaceId: 'w', cwd: process.cwd(), env: {} },
      sink.sink,
    );
    expect(typeof id).toBe('string');
    expect(reg.list('w').map((h) => h.id)).toEqual([id]); // registered for teardown
    expect(reg.list('w')[0].kind).toBe('pty');

    pty.write(id, 'echo pty-roundtrip\r');
    await until(() => sink.data().includes('pty-roundtrip'));
    expect(sink.data()).toContain('pty-roundtrip');

    pty.kill(id);
    await until(() => reg.list('w').length === 0);
  });

  it('resize is safe and kill ends the stream + deregisters', async () => {
    const reg = new ProcessRegistry();
    const pty = new PtyService(reg);
    const sink = collector();

    const id = await pty.spawn(
      { workspaceId: 'w', cwd: process.cwd() },
      sink.sink,
    );
    expect(() => pty.resize(id, 120, 40)).not.toThrow();
    expect(reg.list('w')).toHaveLength(1);

    pty.kill(id);
    await until(() => reg.list('w').length === 0); // onExit deregistered the handle
    expect(reg.list('w')).toEqual([]);
    await until(() => sink.isEnded());
    expect(sink.isEnded()).toBe(true); // stream ended on shell exit

    // write/resize after death are safe no-ops (id is gone from the map)
    expect(() => pty.write(id, 'noop')).not.toThrow();
    expect(() => pty.resize(id, 10, 10)).not.toThrow();
  });

  it('spawnRaw surfaces raw output + the exit CODE (raw-terminal fallback)', async () => {
    const reg = new ProcessRegistry();
    const pty = new PtyService(reg);

    // Run a shell that prints then exits with a known nonzero code — the raw-terminal
    // transcript relies on that code to choose turn_end (0) vs error (nonzero).
    const rawCommand =
      process.platform === 'win32'
        ? {
            shell: process.env.COMSPEC || 'cmd.exe',
            args: ['/d', '/s', '/c', '<nul set /p =raw-out & exit /b 3'],
          }
        : {
            shell: '/bin/sh',
            args: ['-c', 'printf raw-out; exit 3'],
          };
    const handle = await pty.spawnRaw({
      workspaceId: 'w',
      cwd: process.cwd(),
      ...rawCommand,
    });
    expect(typeof handle.ptyId).toBe('string');
    expect(reg.list('w')).toEqual([
      expect.objectContaining({ id: handle.ptyId, kind: 'agent' }),
    ]);

    let out = '';
    let exitCode: number | undefined;
    handle.onData((chunk) => (out += chunk));
    handle.onExit((e) => (exitCode = e.exitCode));

    await until(() => exitCode !== undefined);
    expect(out).toContain('raw-out'); // raw bytes forwarded (not ANSI-stripped)
    expect(exitCode).toBe(3); // the exit CODE reached onExit
    expect(reg.list('w')).toEqual([]);

    // After exit the pty is gone from the service map — kill is a safe no-op.
    expect(() => handle.kill()).not.toThrow();
  });

  it('runs the internal Electron PTY launcher in headless Node mode', async () => {
    const reg = new ProcessRegistry();
    const pty = new PtyService(reg);
    const handle = await pty.spawnRaw({
      workspaceId: 'w',
      cwd: process.cwd(),
      shell: process.execPath,
      args: ['-e', "process.stdout.write('node-mode')"],
      env: { ELECTRON_RUN_AS_NODE: '1' },
    });

    let out = '';
    let exitCode: number | undefined;
    handle.onData((chunk) => (out += chunk));
    handle.onExit((e) => (exitCode = e.exitCode));

    try {
      await until(() => exitCode !== undefined);
      expect(out).toContain('node-mode');
      expect(exitCode).toBe(0);
    } finally {
      handle.kill();
    }
  });

  it('writes protocol bytes through a raw agent PTY handle', async () => {
    const reg = new ProcessRegistry();
    const pty = new PtyService(reg);
    const handle = await pty.spawnRaw({
      workspaceId: 'w',
      cwd: process.cwd(),
      shell: process.execPath,
      args: [
        '-e',
        "process.stdin.once('data', b => { process.stdout.write(b); process.exit(0) })",
      ],
      env: { ELECTRON_RUN_AS_NODE: '1' },
    });
    let out = '';
    let exitCode: number | undefined;
    handle.onData((chunk) => (out += chunk));
    handle.onExit((event) => (exitCode = event.exitCode));
    handle.write('protocol-roundtrip\n');

    await until(() => exitCode !== undefined);
    expect(out).toContain('protocol-roundtrip');
    expect(exitCode).toBe(0);
    expect(reg.list('w')).toEqual([]);
  });
});
