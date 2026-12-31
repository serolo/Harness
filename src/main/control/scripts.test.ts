import { execFile } from 'node:child_process';
import {
  renameSync,
  mkdtempSync,
  rmSync,
  mkdirSync,
  realpathSync,
} from 'node:fs';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import type { AppContext } from '../context';
import { WorkspaceManager, type WorkspaceManagerDeps } from '../workspace';
import { PtyService } from '../pty';
import { runSetupSteps, resolveSetupSteps } from '../workspace/setupSteps';
import { ProcessRegistry, ProcessRunner, type RunHandlers } from '../process';
import { ScriptExecutions } from '../pty/scripts';
import { controlScripts } from './scripts';
import { createControlServer } from './server';
import { listen } from './socket';

const cli = process.env.HARNESS_TEST_CLI;
describe.skipIf(process.platform === 'win32')('saved workspace scripts', () => {
  let home: string,
    dir: string,
    token: string,
    pty: PtyService,
    server: ReturnType<typeof createControlServer>;
  const stopWorkspace = vi.fn(async () => {});
  let manager: WorkspaceManager;
  let registry: ProcessRegistry;
  const approve = vi.fn(async () => true);
  const events = vi.fn();
  const evictions = vi.fn();
  const ids = { projectId: 'p', workspaceId: 'a' };
  const start = { ...ids, actionId: 'custom:0:api' };
  const run = [
    {
      name: 'api',
      groups: ['stack'],
      command:
        'echo "$WORKSPACE_NAME $MARK $PWD"; sleep 60 & echo child=$!; wait',
    },
    { name: 'web', groups: ['stack'], command: 'sleep 60' },
    { name: 'fail', command: 'exit 7' },
    { name: 'ok', command: 'exit 0' },
  ];
  const pair = {
    label: 'Fixture',
    projectIds: ['p'],
    code: '123456',
    expiresIn: 60,
    scopes: ['scripts', 'metadata'],
  };
  async function request(
    method: string,
    params: object,
    requestId = 'r',
    key: string | undefined = token,
  ) {
    const socket = createConnection(join(dir, 'default.sock'));
    socket.setTimeout(5000, () => socket.destroy(new Error('timeout')));
    socket.write(
      JSON.stringify({
        version: 1,
        method,
        requestId,
        params,
        token: method === 'pair' ? undefined : key,
      }) + '\n',
    );
    let result = '';
    for await (const data of socket) result += data;
    return JSON.parse(result);
  }
  beforeEach(async () => {
    vi.stubEnv('SHELL', '/bin/sh');
    home = realpathSync(mkdtempSync('/tmp/seb-'));
    dir = join(home, '.harness', 'control');
    for (const id of ['a', 'b']) mkdirSync(join(home, id));
    registry = new ProcessRegistry(new ScriptExecutions(events, evictions));
    pty = new PtyService(registry);
    manager = new WorkspaceManager({
      repos: {
        workspaces: {
          getById: async (id: string) => ({
            id,
            projectId: id === 'foreign' ? 'q' : 'p',
            worktreePath: join(home, id),
            name: id,
            status: 'idle',
          }),
          update: async () => {},
        },
        projects: { getById: async () => null },
      },
      settings: {
        get: () => ({ scripts: {}, git: { deleteWorktreeOnArchive: false } }),
      },
      stopWorkspaceProcesses: stopWorkspace,
      emit: () => {},
    } as unknown as WorkspaceManagerDeps);
    const ctx = {
      pty,
      process: new ProcessRunner(registry, async () => {}),
      workspaces: manager,
    } as unknown as AppContext;
    const settings = async () => ({
      scripts: { run, archive: 'exit 2' },
      env: { HOME: home, MARK: 'fixture' },
    });
    server = createControlServer({
      dir,
      approve,
      projects: async () => ({ projects: [] }),
      scripts: controlScripts(
        ctx,
        settings as unknown as Parameters<typeof controlScripts>[1],
      ),
    });
    await server.enable();
    token = (await request('pair', pair, 'pair', 'unused')).data.token;
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    server.close();
    await Promise.all(
      pty.scripts
        .tabs()
        .map((t) => pty.scripts.stop(t.workspaceId, t.executionId)),
    );
    rmSync(home, { recursive: true, force: true });
  });
  it('discovers names without programs, runs idle members once, stops only the approved trees', async () => {
    const catalog = (await request('script.list', ids)).data;
    expect(catalog.groups).toEqual([
      {
        actionId: 'group:stack',
        name: 'stack',
        members: [start.actionId, 'custom:0:web'],
      },
    ]);
    expect(JSON.stringify(catalog)).not.toMatch(/sleep|exit|archive|MARK/);
    const first = await request('script.start', start);
    expect(first.ok).toBe(true);
    const [executionId] = first.data.executionIds;
    expect(await request('script.start', start)).toEqual(first);
    expect(
      (await request('script.start', { ...start, actionId: 'group:stack' }))
        .error.code,
    ).toBe('conflict');
    const group = await request(
      'script.start',
      { ...start, actionId: 'group:stack' },
      'group',
    );
    expect(group.data.executionIds).toHaveLength(1);
    await request('script.start', { ...start, workspaceId: 'b' }, 'other');
    await vi.waitFor(() =>
      expect(pty.scripts.tabs()[0].output).toContain('child='),
    );
    const tab = pty.scripts.tabs()[0];
    expect(tab.output).toContain('a fixture ' + join(home, 'a'));
    expect(events).toHaveBeenCalledWith(
      expect.objectContaining({ executionId }),
    );
    const pid = Number(tab.output.match(/child=(\d+)/)?.[1]);
    expect(pid).toBeGreaterThan(1);
    expect(
      (await request('script.stop', { ...ids, workspaceId: 'b', executionId }))
        .error.code,
    ).toBe('not_found');
    const stop = await request('script.stop', { ...ids, executionId });
    expect(stop.ok).toBe(true);
    expect(await request('script.stop', { ...ids, executionId })).toEqual(stop);
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow());
    expect(pty.scripts.list('p', 'a').map((r) => r.status)).toEqual([
      'stopped',
      'running',
    ]);
    const all = await request('script.stopAll', ids);
    expect(all.data).toEqual(group.data);
    await request('script.start', start, 'next');
    expect(await request('script.stopAll', ids)).toEqual(all);
    for (const w of ['a', 'b'])
      expect(pty.scripts.list('p', w).at(-1)?.status).toBe('running');
  }, 15000);
  it('refuses a launch approved during archive teardown without consuming its retry ID', async () => {
    let finish!: () => void;
    const paused = new Promise<void>((resolve) => {
      finish = resolve;
    });
    let archive!: Promise<void>;
    approve.mockImplementationOnce(async () => {
      archive = manager.archive('a');
      await vi.waitFor(() => expect(stopped).toBe(true));
      return true;
    });
    let stopped = false;
    stopWorkspace.mockImplementationOnce(async () => {
      stopped = true;
      await paused;
    });
    try {
      expect((await request('script.start', start)).error?.code).toBe(
        'conflict',
      );
      expect(pty.scripts.tabs()).toHaveLength(0);
      expect(
        (await request('script.start', { ...start, workspaceId: 'b' }, 'b')).ok,
      ).toBe(true);
    } finally {
      finish();
      await archive;
    }
    expect((await request('script.start', start)).ok).toBe(true);
  });
  it('isolates incompatible actions and excludes their whole group', async () => {
    const initial = run.length;
    run.push(
      { name: 'x'.repeat(513), command: 'exit 1', groups: ['stack'] },
      { name: 'bad\nname', command: 'exit 1' },
      { name: 'good', command: 'exit 0', groups: ['bad\ngroup'] },
    );
    try {
      const catalog = (await request('script.list', ids)).data;
      expect(catalog?.actions.map((a: { name: string }) => a.name)).toEqual([
        'api',
        'web',
        'fail',
        'ok',
        'good',
      ]);
      expect(catalog.groups).toEqual([]);
      expect(
        (await request('script.start', { ...start, actionId: 'group:stack' }))
          .error.code,
      ).toBe('not_found');
      expect((await request('script.start', start)).ok).toBe(true);
    } finally {
      run.length = initial;
    }
  });
  it('keeps the most recent completions even if they launched first', () => {
    const track = (n: number) =>
      pty.scripts.track(
        {
          projectId: 'p',
          remote: true,
          action: {
            id: start.actionId,
            kind: 'custom',
            title: 'api',
            scriptName: 'api',
            command: 'exit 0',
          },
        },
        'a',
        String(n),
        process.pid,
      );
    const oldest = track(0);
    for (let i = 1; i <= 100; i++) track(i).exit(0);
    oldest.exit(0);
    const ids = pty.scripts.tabs().map((t) => t.executionId);
    expect(ids).toHaveLength(100);
    expect(ids).toContain('0');
    expect(ids).not.toContain('1');
    expect(evictions).toHaveBeenCalledWith({
      workspaceId: 'a',
      executionId: '1',
    });
  });
  it('waits for a TERM-resistant child after its shell exits', async () => {
    run.push({
      name: 'resist',
      command: `trap 'exit 0' TERM; (trap '' TERM HUP; echo ready; exec sleep 12) & echo worker=$!; wait`,
    });
    try {
      const {
        executionIds: [executionId],
      } = (
        await request('script.start', { ...ids, actionId: 'custom:0:resist' })
      ).data;
      await vi.waitFor(() =>
        expect(pty.scripts.tabs()[0].output).toMatch(/ready/),
      );
      const pid = Number(
        pty.scripts.tabs()[0].output.match(/worker=(\d+)/)?.[1],
      );
      expect(pid).toBeGreaterThan(1);
      const result = request('script.stop', { ...ids, executionId });
      await new Promise((resolve) => setTimeout(resolve, 350));
      const midway = pty.scripts.tabs()[0].status;
      const drained = pty.scripts.drainWorkspace('a');
      expect((await result).ok).toBe(true);
      await drained;
      expect(() => process.kill(pid, 0)).toThrow();
      expect(midway).toBe('running');
      expect(pty.scripts.tabs()[0].status).toBe('stopped');
    } finally {
      run.pop();
    }
  });
  it('joins orphaned script stops across workspaces on shutdown', async () => {
    run.push({
      name: 'stubborn',
      command: `trap 'exit 0' TERM; (trap '' TERM HUP; echo ready; exec sleep 12) & echo worker=$!; wait`,
    });
    const stops: Promise<void>[] = [];
    try {
      for (const workspaceId of ['a', 'b'])
        expect(
          (
            await request(
              'script.start',
              { ...ids, workspaceId, actionId: 'custom:0:stubborn' },
              workspaceId,
            )
          ).ok,
        ).toBe(true);
      await vi.waitFor(() =>
        expect(
          pty.scripts
            .tabs()
            .filter(
              (t) => t.output.includes('ready') && t.output.includes('worker='),
            ),
        ).toHaveLength(2),
      );
      const pids = pty.scripts
        .tabs()
        .map((t) => Number(t.output.match(/worker=(\d+)/)?.[1]));
      for (const t of pty.scripts.tabs())
        stops.push(pty.scripts.stop(t.workspaceId, t.executionId));
      await vi.waitFor(() => expect(registry.list()).toHaveLength(0));
      for (const pid of pids) {
        expect(pid).toBeGreaterThan(1);
        expect(() => process.kill(pid, 0)).not.toThrow();
      }
      const quitting = registry.killAll();
      expect(() => registry.scripts.reserveStartup('a', ['api'])).toThrow();
      await quitting;
      for (const pid of pids) expect(() => process.kill(pid, 0)).toThrow();
      expect(pty.scripts.tabs().map((t) => t.status)).toEqual([
        'stopped',
        'stopped',
      ]);
    } finally {
      await Promise.allSettled(stops);
      run.pop();
    }
  });
  async function beginStartup() {
    const workspace = await manager.get('a');
    const steps = resolveSetupSteps(
      [
        { scriptName: 'ok', waitFor: 'exit' },
        { scriptName: 'api', waitFor: 'exit' },
      ],
      run,
    );
    let finish!: () => void;
    const launch = vi.fn(
      async ({ name }: { name: string }, handlers: RunHandlers) => {
        if (name === 'ok') finish = () => handlers.onExit(0, 1);
        else handlers.onExit(0, 1);
        return name;
      },
    );
    const done = runSetupSteps(
      { registry, start: launch },
      workspace!,
      steps,
      { PATH: '/bin:/usr/bin' },
      new AbortController().signal,
      () => {},
    );
    await vi.waitFor(() => expect(launch).toHaveBeenCalledOnce());
    return async () => {
      finish();
      await done;
      expect(launch).toHaveBeenCalledTimes(2);
    };
  }
  it('reserves later startup steps against individual, group and direct PTY starts', async () => {
    const finish = await beginStartup();
    try {
      expect((await request('script.start', start)).error?.code).toBe(
        'conflict',
      );
      const group = await request(
        'script.start',
        { ...ids, actionId: 'group:stack' },
        'group',
      );
      expect(group.data.executionIds).toHaveLength(1);
      expect(pty.scripts.tabs().map((t) => t.name)).toEqual(['web']);
      await expect(
        pty.spawn(
          {
            workspaceId: 'a',
            cwd: home,
            saved: {
              remote: false,
              projectId: 'p',
              action: {
                kind: 'custom',
                id: start.actionId,
                title: 'API',
                scriptName: 'api',
                command: 'exit 0',
              },
            },
          },
          { push: vi.fn(), end: vi.fn(), error: vi.fn() },
        ),
      ).rejects.toMatchObject({ code: 'conflict' });
      expect(
        (await request('script.start', { ...start, workspaceId: 'b' }, 'other'))
          .ok,
      ).toBe(true);
    } finally {
      await finish();
    }
    expect((await request('script.start', start)).ok).toBe(true);
  });
  it('rechecks startup reservations after approval and prevents reverse-order collisions', async () => {
    let finish!: () => Promise<void>;
    approve.mockImplementationOnce(async () => {
      finish = await beginStartup();
      return true;
    });
    try {
      expect((await request('script.start', start)).error?.code).toBe(
        'conflict',
      );
    } finally {
      await finish();
    }
    expect((await request('script.start', start)).ok).toBe(true);
    const launch = vi.fn(async (_spec: unknown, h: RunHandlers) => {
      h.onExit(0, 1);
      return 'api';
    });
    await expect(
      runSetupSteps(
        { registry, start: launch },
        (await manager.get('a'))!,
        resolveSetupSteps([{ scriptName: 'api', waitFor: 'exit' }], run),
        { PATH: '/bin:/usr/bin' },
        new AbortController().signal,
        vi.fn(),
      ),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(launch).not.toHaveBeenCalled();
  });
  it('includes manual actions in busy selection and scoped stops', async () => {
    const action = {
      id: start.actionId,
      scriptName: 'api',
      title: 'API',
      kind: 'custom' as const,
      command: 'sleep 30',
    };
    const ended = vi.fn();
    const executionId = await pty.spawn(
      {
        workspaceId: 'a',
        cwd: home,
        saved: { projectId: 'p', action, remote: false },
      },
      { push: () => {}, end: ended, error: () => {} },
    );
    try {
      expect((await request('script.start', start)).error.code).toBe(
        'conflict',
      );
      expect(
        (await request('script.executions', ids)).data.executions,
      ).toMatchObject([{ executionId, status: 'running' }]);
      expect(pty.scripts.tabs()).toHaveLength(0);
      expect((await request('script.stopAll', ids)).data.executionIds).toEqual([
        executionId,
      ]);
      await vi.waitFor(() => expect(ended).toHaveBeenCalledOnce());
    } finally {
      await pty.scripts.stop('a', executionId);
    }
  });
  it('keeps automatic stop permission separate from launch and stop-all', async () => {
    const grant = server.grantDetails()[0];
    const executionId = (await request('script.start', start)).data
      .executionIds[0];
    server.updateGrant({
      clientId: grant.clientId,
      expectedRevision: grant.revision,
      policy: { version: 1, mode: 'unattended', actions: ['script.stop'] },
    });
    approve.mockClear();
    expect(
      (
        await request(
          'script.start',
          { ...start, actionId: 'custom:0:web' },
          'two',
        )
      ).error.code,
    ).toBe('denied');
    expect((await request('script.stopAll', ids)).error.code).toBe('denied');
    expect((await request('script.stop', { ...ids, executionId })).ok).toBe(
      true,
    );
    expect(approve).not.toHaveBeenCalled();
  });
  it('leaves a raw agent PTY untouched and rejects its ID', async () => {
    const agent = await pty.spawnRaw({
      workspaceId: 'a',
      cwd: home,
      shell: '/bin/sh',
      args: ['-c', 'sleep 30'],
    });
    const exited = vi.fn();
    agent.onExit(exited);
    try {
      await request('script.start', start);
      expect(
        (await request('script.stop', { ...ids, executionId: agent.ptyId }))
          .error.code,
      ).toBe('not_found');
      expect((await request('script.stopAll', ids)).ok).toBe(true);
      expect(exited).not.toHaveBeenCalled();
    } finally {
      await agent.kill();
    }
  });
  it('does not act after an approval observer times out', async () => {
    let release!: (value: boolean) => void;
    approve.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const socket = createConnection(join(dir, 'default.sock'));
    socket.write(
      JSON.stringify({
        version: 1,
        method: 'script.start',
        params: start,
        token,
        requestId: 'timeout',
      }) + '\n',
    );
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    socket.destroy();
    await new Promise((resolve) => setTimeout(resolve, 50));
    release(true);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(pty.scripts.tabs()).toHaveLength(0);
    expect((await request('script.start', start, 'timeout')).ok).toBe(true);
  });
  it('reports terminal failure and success without exposing output', async () => {
    for (const name of ['fail', 'ok'])
      await request(
        'script.start',
        { ...ids, actionId: 'custom:0:' + name },
        name,
      );
    await vi.waitFor(async () =>
      expect(
        (await request('script.executions', ids)).data.executions,
      ).toMatchObject([
        { status: 'failed', exitCode: 7 },
        { status: 'exited', exitCode: 0 },
      ]),
    );
  });
  it('denies unpaired, restricted, expired, cross-project and unapproved writes', async () => {
    const limited = (
      await request(
        'pair',
        { ...pair, scopes: ['metadata'] },
        'limited',
        'unused',
      )
    ).data.token;
    const {
      executionIds: [executionId],
    } = (await request('script.start', start, 'valid')).data;
    for (const [method, params] of [
      ['script.start', { ...start, actionId: 'custom:0:web' }],
      ['script.stop', { ...ids, executionId }],
      ['script.stopAll', ids],
    ] as const) {
      for (const key of ['bad', limited])
        expect((await request(method, params, 'deny', key)).error.code).toBe(
          'denied',
        );
      expect(
        (await request(method, { ...params, workspaceId: 'foreign' })).error
          .code,
      ).toBe('denied');
      expect(
        (await request(method, { ...params, projectId: 'q' })).error.code,
      ).toBe('denied');
      approve.mockResolvedValueOnce(false);
      expect((await request(method, params)).error.code).toBe('denied');
      const now = Date.now();
      vi.spyOn(Date, 'now').mockReturnValue(now + 61000);
      expect((await request(method, params)).error.code).toBe('denied');
      vi.restoreAllMocks();
    }
    expect(
      (await request('script.start', { ...start, command: 'exit 1' })).error
        .code,
    ).toBe('invalid_request');
    expect(
      (
        await request('script.start', {
          ...start,
          actionId: 'lifecycle:archive',
        })
      ).error.code,
    ).toBe('not_found');
    expect(pty.scripts.tabs()).toMatchObject([{ status: 'running' }]);
  });
  it('rejects a replaced checkout and retries safely with the same ID', async () => {
    approve.mockImplementationOnce(async () => {
      renameSync(join(home, 'a'), join(home, 'old'));
      mkdirSync(join(home, 'a'));
      return true;
    });
    expect((await request('script.start', start)).error.code).toBe('conflict');
    expect(pty.scripts.tabs()).toHaveLength(0);
    expect((await request('script.start', start)).ok).toBe(true);
  });
  it('rejects stale preview and expiry during approval without consuming a retry', async () => {
    const original = run[0].command;
    approve.mockImplementationOnce(async () => {
      run[0].command = 'exit 9';
      return true;
    });
    try {
      expect((await request('script.start', start)).error.code).toBe(
        'conflict',
      );
    } finally {
      run[0].command = original;
    }
    approve.mockImplementationOnce(async () => {
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61000);
      return true;
    });
    expect((await request('script.start', start)).error.code).toBe('denied');
    vi.restoreAllMocks();
    expect(pty.scripts.tabs()).toHaveLength(0);
    expect((await request('script.start', start)).ok).toBe(true);
  });
  it.runIf(cli)(
    'smokes real CLI and MCP against one disposable Desktop grant',
    async () => {
      const root = join(home, 'relay');
      const relay = join(root, '.harness', 'control');
      mkdirSync(relay, { recursive: true, mode: 0o700 });
      const close = await listen(relay, async (frame) => {
        const f = frame as {
          method: string;
          params: object;
          requestId: string;
        };
        return request(f.method, f.params, f.requestId);
      });
      const env = { HOME: root, HARNESS_TEST_FIXTURE: '2' };
      const client = new Client({ name: 'script-test', version: '1' });
      const command = async (...args: string[]) =>
        JSON.parse(
          (
            await promisify(execFile)(
              cli!,
              [
                'script',
                ...args,
                '--project',
                'p',
                '--workspace',
                'a',
                '--json',
              ],
              { env, timeout: 5000 },
            )
          ).stdout,
        ).data;
      try {
        await client.connect(
          new StdioClientTransport({ command: cli!, args: ['mcp'], env }),
        );
        expect((await client.listTools()).tools.map((t) => t.name)).toEqual(
          expect.arrayContaining([
            'list_scripts',
            'list_script_executions',
            'start_script',
            'stop_script',
            'stop_all_scripts',
          ]),
        );
        const catalog = await command('list');
        const actionId = catalog.groups[0].actionId;
        const launched = await command(
          'start',
          '--action',
          actionId,
          '--request-id',
          'shared',
        );
        expect(launched.executionIds).toHaveLength(2);
        const call = async (name: string, args: object = {}) =>
          (await client.callTool({ name, arguments: { ...ids, ...args } }))
            .structuredContent;
        expect(await call('list_scripts')).toEqual(catalog);
        expect(
          await call('start_script', { actionId, requestId: 'shared' }),
        ).toEqual({ ...launched, requestId: 'shared' });
        expect(await call('list_script_executions')).toEqual(
          await command('executions'),
        );
        const [executionId, other] = launched.executionIds;
        expect(await call('stop_script', { executionId })).toMatchObject({
          executionIds: [executionId],
        });
        expect(await command('stop-all')).toEqual({ executionIds: [other] });
      } finally {
        await client.close();
        close();
      }
    },
    15000,
  );
});
