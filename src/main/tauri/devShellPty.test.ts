import { describe, expect, it, vi } from 'vitest';

import {
  DEV_SHELL_PTY_CHUNK_BYTES,
  DEV_SHELL_PTY_CREDIT_WINDOW,
  DEV_SHELL_PTY_MAX_ACTIVE,
  DEV_SHELL_PTY_MAX_BUFFER_BYTES,
  DEV_SHELL_PTY_MAX_WRITE_BYTES,
  DevShellPtyRegistry,
  parseDevShellPtyOpen,
  type DevShellNativePty,
  type DevShellNativePtyProcess,
  type DevShellPtySink,
} from './devShellPty';

class FakeProcess implements DevShellNativePtyProcess {
  readonly pid = 4321;
  readonly write = vi.fn();
  readonly resize = vi.fn();
  readonly pause = vi.fn();
  readonly resume = vi.fn();
  readonly kill = vi.fn();
  private dataListener: ((data: string) => void) | undefined;
  private readonly exitListeners = new Set<
    (event: { exitCode: number; signal?: number }) => void
  >();

  onData(listener: (data: string) => void): { dispose(): void } {
    this.dataListener = listener;
    return { dispose: vi.fn() };
  }

  onExit(listener: (event: { exitCode: number; signal?: number }) => void): {
    dispose(): void;
  } {
    this.exitListeners.add(listener);
    return { dispose: () => this.exitListeners.delete(listener) };
  }

  emitData(data: string): void {
    this.dataListener?.(data);
  }

  emitExit(exitCode: number): void {
    for (const listener of this.exitListeners) listener({ exitCode });
  }
}

function fixture(): {
  native: DevShellNativePty;
  process: FakeProcess;
  registry: DevShellPtyRegistry;
  sink: DevShellPtySink;
  events: Array<{ kind: string; value?: unknown }>;
  spawn: ReturnType<typeof vi.fn>;
} {
  const process = new FakeProcess();
  const spawn = vi.fn(() => process);
  const native: DevShellNativePty = { spawn };
  const events: Array<{ kind: string; value?: unknown }> = [];
  const sink: DevShellPtySink = {
    started: (value) => events.push({ kind: 'started', value }),
    data: (value) => events.push({ kind: 'data', value }),
    end: (value) => events.push({ kind: 'end', value }),
    error: (value) => events.push({ kind: 'error', value }),
  };
  const registry = new DevShellPtyRegistry(
    new Map([['workspace-1', '/private/synthetic/worktree']]),
    native,
  );
  return { native, process, registry, sink, events, spawn };
}

describe('development-shell PTY input boundary', () => {
  it('keeps requestClose pending until exit and rejects when a PTY outlives both signals', async () => {
    vi.useFakeTimers();
    const { registry, sink, process, events } = fixture();
    const ptyId = registry.open('main', { workspaceId: 'workspace-1' }, sink);
    try {
      const first = registry.requestClose('main', { ptyId });
      const duplicate = registry.requestClose('main', { ptyId });
      const outcome = vi.fn();
      const pending = Promise.allSettled([first, duplicate]).then(outcome);
      await expect(
        registry.requestClose('foreign', { ptyId }),
      ).rejects.toMatchObject({ code: 'not_found' });
      await vi.advanceTimersByTimeAsync(1000);
      expect(outcome).not.toHaveBeenCalled();
      expect(process.kill.mock.calls).toEqual([['SIGHUP'], ['SIGKILL']]);
      await vi.advanceTimersByTimeAsync(1000);
      await pending;
      const failure = {
        status: 'rejected',
        reason: expect.objectContaining({ code: 'internal' }),
      };
      expect(outcome).toHaveBeenCalledWith([failure, failure]);
      expect(events.map((event) => event.kind)).toEqual(['started']);
      const retry = registry.requestClose('main', { ptyId });
      expect(process.kill).toHaveBeenLastCalledWith('SIGHUP');
      process.emitExit(0);
      await expect(retry).resolves.toBe(true);
      expect(events.map((event) => event.kind)).toEqual(['started', 'end']);
    } finally {
      process.emitExit(1);
      vi.useRealTimers();
    }
  });

  it('rejects malformed and foreign requestClose without termination, then closes an owned id exactly once', async () => {
    const { registry, sink, process } = fixture();
    const ptyId = registry.open('main', { workspaceId: 'workspace-1' }, sink);
    for (const request of [
      null,
      {},
      { ptyId: 5 },
      { ptyId: 'not-an-id' },
      { ptyId: 'ABCDEF12-1234-4567-8123-012345678901' },
      { ptyId: 'abcdef12-1234-5567-8123-012345678901' },
      { ptyId: 'abcdef12-1234-4567-0123-012345678901' },
      { ptyId, owner: 'main' },
    ]) {
      await expect(
        registry.requestClose('main', request),
      ).rejects.toMatchObject({ code: 'invalid_input' });
    }
    await expect(
      registry.requestClose('other', { ptyId }),
    ).rejects.toMatchObject({ code: 'not_found' });
    expect(process.kill).not.toHaveBeenCalled();
    const first = registry.requestClose('main', { ptyId });
    const duplicate = registry.requestClose('main', { ptyId });
    expect(process.kill).toHaveBeenCalledOnce();
    process.emitExit(0);
    await expect(Promise.all([first, duplicate])).resolves.toEqual([
      true,
      true,
    ]);
    await expect(registry.requestClose('main', { ptyId })).resolves.toBe(true);
    expect(process.kill).toHaveBeenCalledOnce();
  });

  it('applies defaults and rejects unknown, missing, and out-of-range fields', () => {
    expect(parseDevShellPtyOpen({ workspaceId: 'workspace-1' })).toEqual({
      workspaceId: 'workspace-1',
      cols: 80,
      rows: 24,
    });
    for (const request of [
      null,
      {},
      { workspaceId: '' },
      { workspaceId: 'workspace-1', cols: 19 },
      { workspaceId: 'workspace-1', rows: 201 },
      { workspaceId: 'workspace-1', worktreePath: '/tmp/escape' },
    ]) {
      expect(() => parseDevShellPtyOpen(request)).toThrow(
        expect.objectContaining({ code: 'invalid_input' }),
      );
    }
  });

  it('uses only the bootstrap workspace map and publishes started before output', () => {
    const { registry, sink, spawn, process, events } = fixture();
    const ptyId = registry.open(
      'owner-1',
      { workspaceId: 'workspace-1', cols: 100, rows: 30 },
      sink,
    );
    process.emitData('ready');

    expect(spawn).toHaveBeenCalledWith('/bin/zsh', ['-l'], {
      name: 'xterm-256color',
      cwd: '/private/synthetic/worktree',
      env: {
        PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
        LANG: 'en_US.UTF-8',
        LC_ALL: 'en_US.UTF-8',
        TERM: 'xterm-256color',
      },
      cols: 100,
      rows: 30,
    });
    expect(events).toEqual([
      { kind: 'started', value: ptyId },
      { kind: 'data', value: 'ready' },
    ]);
    expect(() =>
      registry.open('owner-1', { workspaceId: 'missing' }, sink),
    ).toThrow(expect.objectContaining({ code: 'not_found' }));
  });

  it('writes Unicode, resizes, scopes IDs to their owner, and closes idempotently', () => {
    const { registry, sink, process, events } = fixture();
    const ptyId = registry.open(
      'owner-1',
      { workspaceId: 'workspace-1' },
      sink,
    );

    registry.write('owner-1', { ptyId, data: 'printf 雪\r' });
    registry.resize('owner-1', { ptyId, cols: 120, rows: 40 });
    expect(process.write).toHaveBeenCalledWith('printf 雪\r');
    expect(process.resize).toHaveBeenCalledWith(120, 40);
    expect(() => registry.write('owner-2', { ptyId, data: 'escape' })).toThrow(
      expect.objectContaining({ code: 'not_found' }),
    );
    expect(registry.close('owner-1', { ptyId })).toBe(true);
    expect(registry.close('owner-1', { ptyId })).toBe(false);
    expect(process.kill).toHaveBeenCalledOnce();
    expect(events.at(-1)).toEqual({ kind: 'end', value: null });
  });

  it('rejects oversized writes, invalid resize dimensions, and extra command fields', () => {
    const { registry, sink } = fixture();
    const ptyId = registry.open(
      'owner-1',
      { workspaceId: 'workspace-1' },
      sink,
    );

    expect(() =>
      registry.write('owner-1', {
        ptyId,
        data: 'x'.repeat(DEV_SHELL_PTY_MAX_WRITE_BYTES + 1),
      }),
    ).toThrow(expect.objectContaining({ code: 'invalid_input' }));
    expect(() =>
      registry.resize('owner-1', { ptyId, cols: 0, rows: 24 }),
    ).toThrow(expect.objectContaining({ code: 'invalid_input' }));
    expect(() =>
      registry.close('owner-1', { ptyId, path: '/tmp/escape' }),
    ).toThrow(expect.objectContaining({ code: 'invalid_input' }));
  });
});

describe('development-shell PTY flow control and lifecycle', () => {
  it('adds lifecycle workspaces and closes their PTYs before unregistering', () => {
    const { registry, sink, process, spawn, events } = fixture();

    registry.registerWorkspace('workspace-2', '/private/synthetic/worktree-2');
    registry.open('owner-1', { workspaceId: 'workspace-2' }, sink);
    expect(spawn).toHaveBeenLastCalledWith(
      '/bin/zsh',
      ['-l'],
      expect.objectContaining({ cwd: '/private/synthetic/worktree-2' }),
    );

    registry.unregisterWorkspace('workspace-2');
    expect(process.kill).toHaveBeenCalledOnce();
    expect(events.at(-1)).toEqual({ kind: 'end', value: null });
    expect(() =>
      registry.open('owner-1', { workspaceId: 'workspace-2' }, sink),
    ).toThrow(expect.objectContaining({ code: 'not_found' }));
  });

  it('fences opens and escalates until an existing PTY exit is observed', async () => {
    vi.useFakeTimers();
    try {
      const { registry, sink, process } = fixture();
      registry.open('owner-1', { workspaceId: 'workspace-1' }, sink);

      const closing = registry.unregisterWorkspaceAndWait('workspace-1');
      expect(() =>
        registry.open('owner-2', { workspaceId: 'workspace-1' }, sink),
      ).toThrow(expect.objectContaining({ code: 'not_found' }));
      expect(process.kill).toHaveBeenCalledWith('SIGHUP');

      await vi.advanceTimersByTimeAsync(1_000);
      expect(process.kill).toHaveBeenCalledWith('SIGKILL');
      process.emitExit(0);
      await expect(closing).resolves.toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('retains an explicit close until workspace teardown observes process exit', async () => {
    const { registry, sink, process } = fixture();
    const ptyId = registry.open(
      'owner-1',
      { workspaceId: 'workspace-1' },
      sink,
    );

    expect(registry.close('owner-1', { ptyId })).toBe(true);
    const closingWorkspace = registry.unregisterWorkspaceAndWait('workspace-1');
    let settled = false;
    void closingWorkspace.then(() => {
      settled = true;
    });
    await Promise.resolve();

    expect(settled).toBe(false);
    expect(process.kill).toHaveBeenCalledWith('SIGHUP');
    expect(() =>
      registry.open('owner-2', { workspaceId: 'workspace-1' }, sink),
    ).toThrow(expect.objectContaining({ code: 'not_found' }));

    process.emitExit(0);
    await expect(closingWorkspace).resolves.toBeUndefined();
    expect(settled).toBe(true);
  });

  it('pauses at the credit window and completes only after acknowledgements', () => {
    const { registry, sink, process, events } = fixture();
    const ptyId = registry.open(
      'owner-1',
      { workspaceId: 'workspace-1' },
      sink,
    );
    for (let index = 0; index < DEV_SHELL_PTY_CREDIT_WINDOW; index += 1) {
      process.emitData('x'.repeat(DEV_SHELL_PTY_CHUNK_BYTES));
    }

    expect(process.pause).toHaveBeenCalled();
    expect(events.filter((event) => event.kind === 'data')).toHaveLength(
      DEV_SHELL_PTY_CREDIT_WINDOW,
    );
    process.emitExit(7);
    expect(events.some((event) => event.kind === 'end')).toBe(false);

    registry.grant('owner-1', ptyId, DEV_SHELL_PTY_CREDIT_WINDOW);
    expect(events.at(-1)).toEqual({ kind: 'end', value: 7 });
    expect(process.kill).not.toHaveBeenCalled();
  });

  it('fails closed when queued output exceeds the bounded buffer', () => {
    const { registry, sink, process, events } = fixture();
    registry.open('owner-1', { workspaceId: 'workspace-1' }, sink);
    for (let index = 0; index < DEV_SHELL_PTY_CREDIT_WINDOW; index += 1) {
      process.emitData('x'.repeat(DEV_SHELL_PTY_CHUNK_BYTES));
    }
    process.emitData('x'.repeat(DEV_SHELL_PTY_MAX_BUFFER_BYTES + 1));

    expect(events.some((event) => event.kind === 'error')).toBe(true);
    expect(process.kill).toHaveBeenCalledOnce();
  });

  it('preserves a multibyte Unicode code point across a chunk boundary', () => {
    const { registry, sink, process, events } = fixture();
    registry.open('owner-1', { workspaceId: 'workspace-1' }, sink);
    const output = `${'a'.repeat(DEV_SHELL_PTY_CHUNK_BYTES - 1)}雪`;

    process.emitData(output);

    expect(
      events
        .filter((event) => event.kind === 'data')
        .map((event) => event.value)
        .join(''),
    ).toBe(output);
  });

  it('enforces capacity and kills every owned PTY on shutdown', () => {
    const processes: FakeProcess[] = [];
    const native: DevShellNativePty = {
      spawn: vi.fn(() => {
        const process = new FakeProcess();
        processes.push(process);
        return process;
      }),
    };
    const registry = new DevShellPtyRegistry(
      new Map([['workspace-1', '/private/synthetic/worktree']]),
      native,
    );
    const sink: DevShellPtySink = {
      started: vi.fn(),
      data: vi.fn(),
      end: vi.fn(),
      error: vi.fn(),
    };
    for (let index = 0; index < DEV_SHELL_PTY_MAX_ACTIVE; index += 1) {
      registry.open(`owner-${index}`, { workspaceId: 'workspace-1' }, sink);
    }
    expect(() =>
      registry.open('owner-overflow', { workspaceId: 'workspace-1' }, sink),
    ).toThrow(expect.objectContaining({ code: 'conflict' }));

    registry.closeAll();
    expect(
      processes.every((process) => process.kill.mock.calls.length === 1),
    ).toBe(true);
  });
});
