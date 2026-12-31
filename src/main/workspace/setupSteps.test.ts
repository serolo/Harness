import { createServer } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import type { Workspace } from '@shared/models';
import { ProcessRegistry, ProcessRunner, type RunHandlers } from '../process';
import { resolveSetupSteps, runSetupSteps } from './setupSteps';

const scripts = [
  { name: 'build', command: 'build' },
  { name: 'api', command: 'start-api' },
  { name: 'web', command: 'start-web' },
];
const workspace = {
  id: 'workspace',
  name: 'Workspace',
  worktreePath: '/fixture',
} as Workspace;

describe('workspace setup steps', () => {
  it('does not launch any terminal run for an empty startup selection', async () => {
    const start = vi.fn();
    const emit = vi.fn();
    await runSetupSteps(
      { start, registry: new ProcessRegistry() },
      workspace,
      [],
      {},
      new AbortController().signal,
      emit,
    );
    expect(start).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });

  it('streams output and completes a real saved command through ProcessRunner', async () => {
    const steps = resolveSetupSteps(
      [{ scriptName: 'example', waitFor: 'exit' }],
      [{ name: 'example', command: 'echo workspace-setup-example' }],
    );
    const registry = new ProcessRegistry();
    const runner = new ProcessRunner(registry, async () => {});
    const output: string[] = [];
    await runSetupSteps(
      runner,
      { ...workspace, worktreePath: process.cwd() },
      steps,
      {},
      new AbortController().signal,
      (chunk) => {
        if (chunk.kind === 'log' && chunk.scriptName === 'example')
          output.push(chunk.chunk);
      },
    );
    expect(output.join('')).toContain('workspace-setup-example');
    expect(registry.list()).toEqual([]);
  });

  it('resolves only configured script names and validates readiness ports', () => {
    expect(
      resolveSetupSteps(
        [{ scriptName: 'build', waitFor: 'exit', command: 'other' }],
        scripts,
      ),
    ).toEqual([{ scriptName: 'build', waitFor: 'exit', command: 'build' }]);
    expect(() =>
      resolveSetupSteps([{ scriptName: './custom', waitFor: 'exit' }], scripts),
    ).toThrow('no longer configured');
    expect(() =>
      resolveSetupSteps(
        [{ scriptName: 'api', waitFor: 'port', port: 65536 }],
        scripts,
      ),
    ).toThrow('Invalid');
  });

  it('waits for a build exit and loopback readiness before starting subsequent steps', async () => {
    const server = createServer((socket) => socket.end());
    // Reserve a port briefly to get a free local address for the API script.
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const address = server.address();
    if (address === null || typeof address === 'string')
      throw new Error('No test port');
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const steps = resolveSetupSteps(
      [
        { scriptName: 'build', waitFor: 'exit' },
        { scriptName: 'api', waitFor: 'port', port: address.port },
        { scriptName: 'web', waitFor: 'exit' },
      ],
      scripts,
    );
    const events: string[] = [];
    const registry = new ProcessRegistry();
    let exitServer!: () => void;
    const start = vi.fn(
      async ({ name }: { name: string }, handlers: RunHandlers) => {
        events.push(name);
        if (name === 'api') {
          exitServer = () => handlers.onExit(0, 5);
          server.listen(address.port, '127.0.0.1', () =>
            events.push('api listening'),
          );
        } else {
          setTimeout(() => {
            events.push(`${name} exited`);
            handlers.onExit(0, 5);
          }, 5);
        }
        return name;
      },
    );
    try {
      await runSetupSteps(
        { start, registry },
        workspace,
        steps,
        {},
        new AbortController().signal,
        vi.fn(),
      );
      expect(registry.scripts.startupBusy(workspace.id, 'api')).toBe(true);
      expect(registry.scripts.startupBusy(workspace.id, 'build')).toBe(false);
      exitServer();
      expect(registry.scripts.startupBusy(workspace.id, 'api')).toBe(false);
      expect(events).toEqual([
        'build',
        'build exited',
        'api',
        'api listening',
        'web',
        'web exited',
      ]);
      expect(start.mock.calls[1][0]).toMatchObject({
        mode: 'concurrent',
        env: { WORKSPACE_NAME: 'Workspace' },
      });
      expect(start.mock.calls[1][0]).not.toHaveProperty('env.PORT');
    } finally {
      if (server.listening)
        await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('prevents later scripts from starting after a failed step', async () => {
    const steps = resolveSetupSteps(
      [
        { scriptName: 'build', waitFor: 'exit' },
        { scriptName: 'web', waitFor: 'exit' },
      ],
      scripts,
    );
    const registry = new ProcessRegistry();
    const stop = vi.fn(async () => {});
    registry.register({
      id: 'build',
      workspaceId: workspace.id,
      kind: 'run',
      stop,
    });
    const start = vi.fn(async (_spec: unknown, handlers: RunHandlers) => {
      handlers.onExit(1, 10);
      return 'build';
    });
    await expect(
      runSetupSteps(
        { start, registry },
        workspace,
        steps,
        {},
        new AbortController().signal,
        vi.fn(),
      ),
    ).rejects.toThrow('exit 1');
    expect(start).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledOnce();
    expect(registry.scripts.startupBusy(workspace.id, 'web')).toBe(false);
  });
});
