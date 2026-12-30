import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createControlServer } from './server';

type Reply = {
  ok: boolean;
  data?: { token: string; clientId: string; paired: boolean; host: string };
  error?: { code: string };
};

const project = { projectId: 'p1', name: 'Demo' };
const pair = {
  label: 'Test',
  code: '123456',
  scopes: ['metadata', 'register'],
  projectIds: ['p1'],
  expiresIn: 3600,
};
const cli = process.env.HARNESS_TEST_CLI;

describe.skipIf(process.platform === 'win32')(
  'Desktop control v1 compatibility',
  () => {
    let home: string;
    let dir: string;
    let server: ReturnType<typeof createControlServer>;
    const approve = vi.fn(async (_message: string) => true);
    const projects = vi.fn(
      async (
        method: string,
        _params: Record<string, string>,
        ids: string[],
      ) => {
        if (method === 'project.list')
          return { projects: ids.includes(project.projectId) ? [project] : [] };
        return project;
      },
    );

    const workspace = {
      projectId: 'p1',
      workspaceId: 'w1',
      name: 'Feature',
      status: 'idle',
    };
    const workspaces = vi.fn<
      NonNullable<Parameters<typeof createControlServer>[0]['workspaces']>
    >(async (method: string) =>
      method === 'workspace.list' ? { workspaces: [workspace] } : workspace,
    );
    function host() {
      return createControlServer({ dir, approve, projects, workspaces });
    }
    function send(body: string): Promise<Reply> {
      return new Promise((resolve, reject) => {
        const socket = createConnection(join(dir, 'default.sock'));
        let response = '';
        socket.once('connect', () => socket.write(body + '\n'));
        socket.once('error', reject);
        socket.setTimeout(3000, () =>
          socket.destroy(new Error('control request timeout')),
        );
        socket.on('data', (chunk: Buffer) => {
          response += chunk.toString();
          if (response.includes('\n')) {
            socket.destroy();
            try {
              resolve(JSON.parse(response));
            } catch (error) {
              reject(error);
            }
          }
        });
        socket.once('close', () =>
          reject(new Error('closed without response')),
        );
      });
    }
    function request(
      method: string,
      params: object = {},
      token?: string,
      requestId = 'req1',
    ) {
      return send(
        JSON.stringify({ version: 1, requestId, method, params, token }),
      );
    }
    beforeEach(async () => {
      home = mkdtempSync('/tmp/harness-control-');
      dir = join(home, '.harness', 'control');
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      approve.mockClear();
      projects.mockClear();
      workspaces.mockClear();
      server = host();
      expect(server.status().enabled).toBe(false);
      await server.enable();
    });
    afterEach(() => {
      server.close();
      rmSync(home, { recursive: true, force: true });
    });

    it('limits discovery and refuses project access before an explicit pairing', async () => {
      expect(statSync(join(dir, 'default.sock')).mode & 0o777).toBe(0o600);
      expect(await request('doctor')).toMatchObject({
        version: 1,
        requestId: 'req1',
        ok: true,
        data: { host: 'electron', paired: false },
      });
      expect(await request('project.list')).toMatchObject({
        ok: false,
        error: { code: 'denied' },
      });
      approve.mockResolvedValueOnce(false);
      expect(await request('pair', pair)).toMatchObject({
        ok: false,
        error: { code: 'denied' },
      });
      expect(approve).toHaveBeenCalledWith(expect.stringContaining('123456'));
      expect(projects).not.toHaveBeenCalled();
      expect(server.status().clients).toHaveLength(0);
    });

    it('refuses a second listener without displacing the live endpoint', async () => {
      const other = host();
      try {
        await expect(other.enable()).rejects.toThrow();
        expect(await request('doctor')).toMatchObject({
          ok: true,
          data: { host: 'electron' },
        });
      } finally {
        other.close();
      }
    });

    it('rejects oversized requests before dispatch', async () => {
      expect(await send('a'.repeat(1024 * 1024))).toMatchObject({
        ok: false,
        error: { code: 'frame_too_large' },
      });
      expect(approve).not.toHaveBeenCalled();
      expect(projects).not.toHaveBeenCalled();
    });

    it('rechecks the grant after waiting for an interactive approval', async () => {
      const grant = (await request('pair', pair)).data!;
      approve.mockImplementationOnce(async () => {
        server.revoke(grant.clientId);
        return true;
      });
      expect(
        await request('project.add', { path: home }, grant.token, 'write1'),
      ).toMatchObject({ ok: false });
      expect(projects).not.toHaveBeenCalled();
    });
    it('rejects unknown envelope fields and malformed bodies before approval', async () => {
      for (const body of [
        { version: 2, method: 'pair', params: pair, requestId: 'req1' },
        {
          version: 1,
          method: 'pair',
          params: pair,
          requestId: 'req1',
          admin: true,
        },
        {
          version: 1,
          method: 'pair',
          params: { ...pair, scopes: ['shell'] },
          requestId: 'req1',
        },
        {
          version: 1,
          method: 'doctor',
          params: { all: true },
          requestId: 'req1',
        },
      ]) {
        expect(await send(JSON.stringify(body))).toMatchObject({
          ok: false,
          error: { code: 'invalid_request' },
        });
      }
      expect(approve).not.toHaveBeenCalled();
      expect(projects).not.toHaveBeenCalled();
    });

    it('restricts resources, deduplicates retries across restart, and revokes the session', async () => {
      const grant = (await request('pair', pair)).data!;
      expect(grant.token).toBeTruthy();
      expect(
        await request('project.list', { all: true }, grant.token),
      ).toMatchObject({ ok: false, error: { code: 'invalid_request' } });
      expect(JSON.stringify(server.status())).not.toContain(grant.token);
      expect(
        await request('project.get', { projectId: 'p2' }, grant.token),
      ).toMatchObject({ ok: false });
      expect(
        await request('project.remove', { projectId: 'p1' }, grant.token),
      ).toMatchObject({ ok: false });
      expect(projects).not.toHaveBeenCalled();
      const add = (path: string) =>
        request('project.add', { path }, grant.token, 'write1');
      expect(await add(home)).toMatchObject({ ok: true, data: project });
      server.close();
      server = host();
      await server.enable();
      expect(await add(home)).toMatchObject({ ok: true, data: project });
      expect(await add(home + '/other')).toMatchObject({
        ok: false,
        error: { code: 'conflict' },
      });
      expect(projects).toHaveBeenCalledTimes(1);
      expect(await request('project.list', {}, grant.token)).toMatchObject({
        ok: true,
        data: { projects: [project] },
      });
      server.revoke(grant.clientId);
      expect(await request('project.list', {}, grant.token)).toMatchObject({
        ok: false,
        error: { code: 'denied' },
      });
      expect(projects).toHaveBeenCalledTimes(2);
    });

    it('grants metadata only for the paired project and separates create, setup and archive privileges', async () => {
      const { token } = (
        await request('pair', { ...pair, scopes: ['metadata', 'workspace'] })
      ).data!;
      const ids = { projectId: 'p1', workspaceId: 'w1' };
      expect(
        await request('workspace.list', { projectId: 'p1' }, token),
      ).toMatchObject({ ok: true, data: { workspaces: [workspace] } });
      expect(await request('workspace.get', ids, token)).toMatchObject({
        ok: true,
        data: workspace,
      });
      expect(await request('workspace.open', ids, token)).toMatchObject({
        ok: true,
        data: workspace,
      });
      workspaces.mockClear();
      for (const [method, params] of [
        ['workspace.archive', ids],
        ['workspace.list', { projectId: 'p2' }],
        ['workspace.open', { ...ids, projectId: 'p2' }],
        ['workspace.create', { projectId: 'p1', base: 'main' }],
        ['workspace.create', { projectId: 'p1', pr: 3, setup: ['server'] }],
      ] as const)
        expect(await request(method, params, token)).toMatchObject({
          ok: false,
          error: { code: 'denied' },
        });
      expect(workspaces).not.toHaveBeenCalled();
      expect(
        await request(
          'workspace.create',
          { projectId: 'p1', base: 'main', setup: [] },
          token,
        ),
      ).toMatchObject({ ok: true, data: workspace });
    });

    it('persists workspace IDs across retries and never replays setup or archive on restart', async () => {
      const { token } = (
        await request('pair', {
          ...pair,
          scopes: ['workspace', 'setup', 'archive'],
        })
      ).data!;
      const create = (pr: number) =>
        request(
          'workspace.create',
          { projectId: 'p1', pr, setup: ['server'] },
          token,
          'create',
        );
      const archive = () =>
        request(
          'workspace.archive',
          { workspaceId: 'w1', projectId: 'p1' },
          token,
          'retire',
        );
      expect(await create(12)).toMatchObject({ ok: true, data: workspace });
      expect(await archive()).toMatchObject({ ok: true, data: workspace });
      server.close();
      server = host();
      await server.enable();
      expect(await create(12)).toMatchObject({ ok: true, data: workspace });
      expect(await create(13)).toMatchObject({
        ok: false,
        error: { code: 'conflict' },
      });
      expect(await archive()).toMatchObject({ ok: true, data: workspace });
      expect(workspaces).toHaveBeenCalledTimes(2);
    });

    it('rejects ambiguous workspace sources and injected setup options before approval', async () => {
      const { token } = (
        await request('pair', { ...pair, scopes: ['workspace', 'setup'] })
      ).data!;
      approve.mockClear();
      for (const params of [
        {},
        { pr: 0 },
        { current: true, pr: 1 },
        { jira: 'EX-123', base: 'main' },
        { base: 'main', setup: [{ command: 'bad' }] },
        { pr: 1, sha: 'forged' },
      ]) {
        expect(
          await request(
            'workspace.create',
            { projectId: 'p1', ...params },
            token,
          ),
        ).toMatchObject({ ok: false });
      }
      expect(workspaces).not.toHaveBeenCalled();
      expect(approve).not.toHaveBeenCalled();
    });

    it('recovers a saved workspace checkpoint after setup interruption without reissuing creation', async () => {
      const { token } = (
        await request('pair', { ...pair, scopes: ['workspace', 'setup'] })
      ).data!;
      workspaces.mockImplementationOnce(
        async (
          _method,
          _params,
          _check,
          _approve,
          _progress,
          _allowSetup,
          checkpoint,
        ) => {
          checkpoint!('w1', 'Feature');
          throw new Error('simulated interruption');
        },
      );
      const create = () =>
        request(
          'workspace.create',
          { projectId: 'p1', base: 'main' },
          token,
          'interrupt',
        );
      await create();
      server.close();
      server = host();
      await server.enable();
      expect(await create()).toMatchObject({
        ok: true,
        data: {
          workspaceId: 'w1',
          name: 'Feature',
          status: 'needs_attention',
          remediation: expect.any(String),
        },
      });
      expect(workspaces).toHaveBeenCalledTimes(1);
    });

    // The Rust CI job supplies its debug binary; ordinary npm tests need no local Rust toolchain.
    it.runIf(cli)(
      'speaks to the native Rust CLI using a disposable HOME',
      async () => {
        const run = (...args: string[]) =>
          promisify(execFile)(
            cli!,
            [
              '--no-start',
              '--json',
              '--timeout',
              '2',
              '--request-id',
              'req1',
              ...args,
            ],
            { env: { HOME: home, HARNESS_TEST_FIXTURE: '2' }, timeout: 5000 },
          );
        const { stdout } = await run('doctor');
        expect(JSON.parse(stdout)).toMatchObject({
          ok: true,
          requestId: 'req1',
          data: { host: 'electron', paired: false },
        });
        await expect(run('project', 'list')).rejects.toMatchObject({ code: 3 });
        await expect(
          run('workspace', 'list', '--project', 'p1'),
        ).rejects.toMatchObject({ code: 3 });
        expect(workspaces).not.toHaveBeenCalled();
        expect(projects).not.toHaveBeenCalled();
      },
    );
  },
);
