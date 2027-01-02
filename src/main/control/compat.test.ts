import type * as CryptoModule from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createControlServer } from './server';
import { listen } from './socket';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

type Reply = {
  ok: boolean;
  data?: {
    token: string;
    clientId: string;
    operationId: string;
    paired: boolean;
    host: string;
    scopes?: string[];
  };
  error?: { code: string };
};

const forcedId = vi.hoisted(() => ({ value: '' }));
vi.mock('node:crypto', async (importOriginal) => {
  const crypto = await importOriginal<typeof CryptoModule>();
  return { ...crypto, randomUUID: () => forcedId.value || crypto.randomUUID() };
});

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
    >(
      async (
        method,
        params,
        _check,
        confirm,
        _progress,
        _setup,
        _checkpoint,
        begin,
      ) => {
        if (
          method === 'workspace.archive' ||
          (method === 'workspace.create' &&
            (params.pr || !Array.isArray(params.setup) || params.setup.length))
        ) {
          await confirm(
            'Resolved preview',
            method === 'workspace.archive'
              ? { archiveScript: false }
              : undefined,
          );
          begin?.();
        }
        return method === 'workspace.list'
          ? { workspaces: [workspace] }
          : workspace;
      },
    );
    const chats = vi.fn(
      async (
        _method: string,
        _params: Record<string, unknown>,
        _projects: string[],
        confirm: (detail: string) => Promise<boolean>,
        check: (projectId?: string) => void,
      ) => {
        check('p1');
        await confirm('Submit prompt');
        return { turnId: 'turn-1' };
      },
    );
    it('denies chat replay after project removal', async () => {
      const { token } = (
        await request('pair', { ...pair, scopes: ['submit', 'remove'] })
      ).data!;
      const submit = () =>
        request(
          'chat.send',
          { chatId: 'c1', message: 'review' },
          token,
          'access-1',
        );
      expect(await submit()).toMatchObject({ ok: true });
      expect(
        await request('project.remove', { projectId: 'p1' }, token),
      ).toMatchObject({ ok: true });
      expect(await submit()).toMatchObject({
        ok: false,
        error: { code: 'denied' },
      });
      expect(chats).toHaveBeenCalledTimes(1);
    });
    const task = {
      taskId: 't1',
      workspaceId: 'w1',
      status: 'running',
      runId: 'r1',
    };
    const controls = vi.fn<
      NonNullable<Parameters<typeof createControlServer>[0]['actions']>
    >(async (method, _params, _ids, confirm, check) => {
      check('p1');
      if (method === 'task.list') return { tasks: [task] };
      if (method === 'task.status') return task;
      if (method === 'question.list') return { questions: [] };
      await confirm('Control');
      return method === 'task.run' ? task : { turnId: 'turn-1' };
    });
    function host() {
      return createControlServer({
        dir,
        approve,
        projects,
        workspaces,
        chats,
        actions: controls,
        questions: controls,
        snapshot: async (scope, key, _ids, check) => {
          check('p1');
          return {
            workspaceId: 'w1',
            status: 'running',
            ...(scope === 'session' ? { turnId: key } : {}),
          };
        },
      });
    }
    it('prevents creation from shadowing a setup operation for the same grant', async () => {
      server.close();
      server = createControlServer({
        dir,
        projects,
        approve,
        workspaces,
        snapshot: async () => ({}),
        setup: async (_input, _check, confirm, admit) => {
          await confirm('fixture');
          admit([])('succeeded', []);
          return { completion: Promise.resolve() };
        },
      });
      await server.enable();
      const grant = { ...pair, scopes: ['setup', 'observe', 'workspace'] };
      const token = (await request('pair', grant)).data!.token;
      const peer = (await request('pair', grant)).data!.token;
      const setup = () =>
        request(
          'workspace.setup',
          { projectId: 'p1', workspaceId: 'w2' },
          token,
          'prepare',
        );
      const first = await setup();
      const operationId = first.data!.operationId;
      const create = (key: string) =>
        request(
          'workspace.create',
          { projectId: 'p1', base: 'main', setup: [] },
          key,
          operationId,
        );
      await expect(create(token)).resolves.toMatchObject({
        error: { code: 'conflict' },
      });
      expect(workspaces).not.toHaveBeenCalled();
      expect(await setup()).toEqual(first);
      expect(await create(peer)).toMatchObject({ ok: true });
      expect(await create(peer)).toMatchObject({ ok: true });
      expect(workspaces).toHaveBeenCalledOnce();
      for (const [key, workspaceId] of [
        [token, 'w2'],
        [peer, 'w1'],
      ])
        expect(
          await request('operation.watch', { operationId }, key),
        ).toMatchObject({ data: { events: [{ workspaceId }] } });
    });
    it('reserves creation IDs during preview and after durable admission against generated setup IDs', async () => {
      server.close();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const live = vi.fn();
      server = createControlServer({
        dir,
        projects,
        approve,
        snapshot: async () => ({}),
        workspaces: async (
          _method,
          _params,
          _check,
          confirm,
          _progress,
          _allow,
          _save,
          begin,
        ) => {
          await confirm('preview');
          live();
          await gate;
          begin!();
          return workspace;
        },
        setup: async (_input, _check, confirm, admit) => {
          await confirm('fixture');
          admit([])('succeeded', []);
          return { completion: Promise.resolve() };
        },
      });
      await server.enable();
      const token = (
        await request('pair', {
          ...pair,
          scopes: ['workspace', 'setup', 'observe'],
        })
      ).data!.token;
      const id = '57da17e9-8156-4ed0-b5bb-94e3755931bf';
      const creation = request(
        'workspace.create',
        { projectId: 'p1', base: 'main' },
        token,
        id,
      );
      const setup = () =>
        request(
          'workspace.setup',
          { projectId: 'p1', workspaceId: 'w2' },
          token,
          'prepare',
        );
      try {
        await vi.waitFor(() => expect(live).toHaveBeenCalledOnce());
        forcedId.value = id;
        expect(await setup()).toMatchObject({ error: { code: 'conflict' } });
        release();
        expect(await creation).toMatchObject({ ok: true });
        expect(await setup()).toMatchObject({ error: { code: 'conflict' } });
        expect(
          await request('operation.watch', { operationId: id }, token),
        ).toMatchObject({ data: { events: [{ workspaceId: 'w1' }] } });
      } finally {
        forcedId.value = '';
        release();
        await creation;
      }
    });
    it('keeps creation observation private to the paired creator', async () => {
      const grants = { ...pair, scopes: ['workspace', 'observe'] };
      const { token } = (await request('pair', grants)).data!;
      const other = (await request('pair', grants)).data!;
      const operationId = 'create-private';
      expect(
        await request(
          'workspace.create',
          { projectId: 'p1', base: 'main', setup: [] },
          token,
          operationId,
        ),
      ).toMatchObject({ ok: true });
      expect(
        await request('operation.watch', { operationId }, token),
      ).toMatchObject({
        ok: true,
        data: {
          done: true,
          events: [{ type: 'terminal', workspaceId: 'w1', operationId }],
        },
      });
      expect(
        await request('operation.watch', { operationId }, other.token),
      ).toMatchObject({ ok: false, error: { code: 'not_found' } });
    });
    it('requires observe and checks project access on every watch', async () => {
      const basic = (await request('pair', pair)).data!;
      const observer = (
        await request('pair', { ...pair, scopes: ['observe', 'remove'] })
      ).data!;
      for (const [method, params] of [
        ['session.watch', { turnId: 'turn-1' }],
        ['session.wait', { turnId: 'turn-1' }],
        ['workspace.watch', { workspaceId: 'w1' }],
      ] as const) {
        expect(await request(method, params, basic.token)).toMatchObject({
          ok: false,
          error: { code: 'denied' },
        });
        expect(await request(method, params, observer.token)).toMatchObject({
          ok: true,
          data: {
            done: false,
            events: [{ type: 'snapshot', workspaceId: 'w1', ...params }],
          },
        });
      }
      await request('project.remove', { projectId: 'p1' }, observer.token);
      expect(
        await request('session.watch', { turnId: 'turn-1' }, observer.token),
      ).toMatchObject({ ok: false, error: { code: 'denied' } });
    });
    it('separates task and question inspection from execution', async () => {
      const { token } = (
        await request('pair', { ...pair, scopes: ['tasks', 'questions'] })
      ).data!;
      expect(
        await request('task.list', { workspaceId: 'w1' }, token),
      ).toMatchObject({ ok: true, data: { tasks: [task] } });
      expect(
        await request('task.status', { taskId: 't1' }, token),
      ).toMatchObject({ ok: true, data: task });
      expect(
        await request('question.list', { chatId: 'c1' }, token),
      ).toMatchObject({ ok: true, data: { questions: [] } });
    });
    it.each([
      ['session.stop', 'stop', 'finish', { turnId: 'turn-1' }],
      ['session.finish', 'finish', 'stop', { turnId: 'turn-1' }],
      ['task.run', 'run', 'tasks', { taskId: 't1' }],
      [
        'question.answer',
        'answer',
        'questions',
        {
          questionId: 'q1.turn-1.' + 'a'.repeat(32),
          answers: [{ choices: [0] }],
        },
      ],
    ] as const)(
      'gates %s independently and replays one approved result',
      async (method, grant, wrong, params) => {
        const denied = (await request('pair', { ...pair, scopes: [wrong] }))
          .data!;
        expect(await request(method, params, denied.token)).toMatchObject({
          ok: false,
          error: { code: 'denied' },
        });
        expect(controls).not.toHaveBeenCalled();
        const { token } = (await request('pair', { ...pair, scopes: [grant] }))
          .data!;
        const run = () => request(method, params, token, 'mutation');
        const first = await run();
        expect(first).toMatchObject({
          ok: true,
          data: method === 'task.run' ? task : { turnId: 'turn-1' },
        });
        expect(await run()).toEqual(first);
        expect(controls).toHaveBeenCalledTimes(1);
      },
    );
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
      workspaces.mockReset();
      chats.mockClear();
      controls.mockClear();
      server = host();
      expect(server.status().enabled).toBe(false);
      await server.enable();
    });
    afterEach(() => {
      server.close();
      rmSync(home, { recursive: true, force: true });
    });

    it('serves MCP discovery and scoped reads while another approval is pending', async () => {
      const { token } = (await request('pair', pair)).data!;
      let release!: (allowed: boolean) => void;
      const pending = new Promise<boolean>((resolve) => {
        release = resolve;
      });
      approve.mockClear().mockImplementationOnce(() => pending);
      const add = request('project.add', { path: home }, token, 'write1');
      try {
        await vi.waitFor(() => expect(approve).toHaveBeenCalledOnce());
        expect(
          await request('doctor', { includeScopes: true }, token),
        ).toMatchObject({
          ok: true,
          data: { paired: true, scopes: pair.scopes },
        });
        expect(await request('project.list', {}, token)).toMatchObject({
          ok: true,
          data: { projects: [project] },
        });
        expect(
          await request('project.add', { path: home }, token, 'write2'),
        ).toMatchObject({
          ok: false,
          error: { code: 'conflict' },
        });
        expect(approve).toHaveBeenCalledOnce();
        expect(projects).toHaveBeenCalledTimes(1);
      } finally {
        release(true);
      }
      expect(await add).toMatchObject({ ok: true, data: project });
    });

    it('only discloses granted scopes to an authenticated opt-in doctor request', async () => {
      const { token, clientId } = (await request('pair', pair)).data!;
      const query = { includeScopes: true };
      expect((await request('doctor', {}, token)).data).not.toHaveProperty(
        'scopes',
      );
      expect((await request('doctor', query)).data?.scopes ?? []).toEqual([]);
      expect(await request('doctor', query, token)).toMatchObject({
        ok: true,
        data: { paired: true, scopes: pair.scopes },
      });
      server.revoke(clientId);
      expect(
        (await request('doctor', query, token)).data?.scopes ?? [],
      ).toEqual([]);
    });

    it('separates metadata, history, chat management and submission grants', async () => {
      const { token } = (await request('pair', pair)).data!;
      for (const [method, params] of [
        ['chat.history', { chatId: 'c1', last: 1 }],
        ['chat.create', { workspaceId: 'w1' }],
        ['chat.send', { chatId: 'c1', message: 'Please review' }],
      ] as const) {
        expect(await request(method, params, token)).toMatchObject({
          ok: false,
          error: { code: 'denied' },
        });
      }
      expect(chats).not.toHaveBeenCalled();
    });

    it('replays an accepted submission after lost acknowledgement across restart without redispatch', async () => {
      const { token } = (await request('pair', { ...pair, scopes: ['submit'] }))
        .data!;
      const submit = (message: string) =>
        request('chat.send', { chatId: 'c1', message }, token, 'send-1');
      const expected = { ok: true, data: { turnId: 'turn-1' } };
      expect(await submit('review')).toMatchObject(expected);
      server.close();
      server = host();
      await server.enable();
      expect(await submit('review')).toMatchObject(expected);
      expect(await submit('other')).toMatchObject({
        ok: false,
        error: { code: 'conflict' },
      });
      expect(chats).toHaveBeenCalledTimes(1);
      expect(chats.mock.calls[0]?.[2]).toEqual(['p1']);
    });

    it('rejects unsupported input and hidden overrides before dispatch', async () => {
      const { token } = (await request('pair', { ...pair, scopes: ['submit'] }))
        .data!;
      for (const payload of [
        { message: '   ' },
        { message: 'a\0b' },
        { message: 'å'.repeat(32769) },
        { message: '/clear' },
        { message: 'x', sessionId: 'provider-secret' },
      ]) {
        expect(
          await request('chat.send', { chatId: 'c1', ...payload }, token),
        ).toMatchObject({ ok: false });
      }
      expect(chats).not.toHaveBeenCalled();
    });

    it('keeps an approved send alive if the client disconnects before acknowledgement', async () => {
      const { token } = (await request('pair', { ...pair, scopes: ['submit'] }))
        .data!;
      const params = { chatId: 'c1', message: 'review' };
      const method = 'chat.send';
      const requestId = 'disconnected';
      const socket = createConnection(join(dir, 'default.sock'));
      let launched!: () => void;
      const ready = new Promise<void>((resolve) => {
        launched = resolve;
      });
      const closed = new Promise<void>((resolve, reject) => {
        socket.once('close', () => resolve());
        socket.once('error', reject);
      });
      chats.mockImplementationOnce(
        async (_method, _params, _ids, confirm, check) => {
          check('p1');
          await confirm('Submit prompt');
          launched();
          await closed;
          return { turnId: 'detached-turn' };
        },
      );
      socket.write(
        JSON.stringify({ version: 1, requestId, method, params, token }) + '\n',
      );
      await ready;
      socket.destroy();
      await closed;
      expect(await request(method, params, token, requestId)).toMatchObject({
        ok: true,
        data: { turnId: 'detached-turn' },
      });
      expect(chats).toHaveBeenCalledTimes(1);
    });

    it('reserves the request across concurrent sends and rechecks revocation during approval', async () => {
      const { token, clientId } = (
        await request('pair', { ...pair, scopes: ['submit'] })
      ).data!;
      const submit = () =>
        request(
          'chat.send',
          { chatId: 'c1', message: 'review' },
          token,
          'concurrent',
        );
      let release!: () => void;
      const blocked = new Promise<void>((resolve) => {
        release = resolve;
      });
      let entered!: () => void;
      const ready = new Promise<void>((resolve) => {
        entered = resolve;
      });
      approve.mockImplementationOnce(async () => {
        entered();
        await blocked;
        return true;
      });
      const first = submit();
      await ready;
      try {
        expect(await submit()).toMatchObject({
          ok: false,
          error: { code: 'outcome_unknown' },
        });
        expect(chats).toHaveBeenCalledTimes(1);
        server.revoke(clientId);
      } finally {
        release();
      }
      expect(await first).toMatchObject({ ok: false });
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
      expect(approve).toHaveBeenCalledWith(
        expect.stringContaining('123456'),
        expect.objectContaining({ kind: 'pair', code: '123456' }),
      );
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
      workspaces.mockReset();
      chats.mockClear();
      controls.mockClear();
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

    it('retries an archive denial with the same request ID after restart', async () => {
      const { token } = (
        await request('pair', { ...pair, scopes: ['archive'] })
      ).data!;
      const archive = () =>
        request(
          'workspace.archive',
          { projectId: 'p1', workspaceId: 'w1' },
          token,
          'archive-retry',
        );
      approve.mockResolvedValueOnce(false);
      expect(await archive()).toMatchObject({
        ok: false,
        error: { code: 'denied' },
      });
      server.close();
      server = host();
      await server.enable();
      expect(await archive()).toMatchObject({ ok: true, data: workspace });
      expect(workspaces).toHaveBeenCalledTimes(2);
    });
    it('retries a changed archive preview but retains uncertainty after mutation starts', async () => {
      const { token } = (
        await request('pair', { ...pair, scopes: ['archive'] })
      ).data!;
      const archive = () =>
        request(
          'workspace.archive',
          { projectId: 'p1', workspaceId: 'w1' },
          token,
          'archive-race',
        );
      workspaces.mockImplementationOnce(async (_m, _p, _check, confirm) => {
        await confirm('Original preview', { archiveScript: false });
        throw new Error('conflict');
      });
      expect(await archive()).toMatchObject({
        ok: false,
        error: { code: 'conflict' },
      });
      workspaces.mockImplementationOnce(
        async (
          _m,
          _p,
          _check,
          confirm,
          _progress,
          _setup,
          _checkpoint,
          begin,
        ) => {
          await confirm('Updated preview', { archiveScript: false });
          begin?.();
          throw new Error('interrupted after starting archive');
        },
      );
      expect(await archive()).toMatchObject({
        ok: false,
        error: { code: 'execution_failed' },
      });
      server.close();
      server = host();
      await server.enable();
      expect(await archive()).toMatchObject({
        ok: false,
        error: { code: 'outcome_unknown' },
      });
      expect(workspaces).toHaveBeenCalledTimes(2);
    });
    it('asks once for a resolved PR preview and never approves raw parameters first', async () => {
      const { token } = (
        await request('pair', { ...pair, scopes: ['workspace'] })
      ).data!;
      approve.mockClear();
      expect(
        await request(
          'workspace.create',
          { projectId: 'p1', pr: 22, setup: [] },
          token,
          'pr-approval',
        ),
      ).toMatchObject({ ok: true });
      expect(approve).toHaveBeenCalledTimes(1);
      expect(approve).toHaveBeenCalledWith(
        expect.stringContaining('Resolved preview'),
        expect.objectContaining({
          kind: 'operation',
          method: 'workspace.create',
        }),
      );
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
          preview,
          _progress,
          _allowSetup,
          checkpoint,
          begin,
        ) => {
          await preview('Default setup: run');
          begin?.();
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

    it('returns actionable ACLI guidance through the Desktop socket', async () => {
      const { token } = (
        await request('pair', { ...pair, scopes: ['workspace'] })
      ).data!;
      workspaces.mockRejectedValueOnce(new Error('jira_auth_required'));
      expect(
        await request(
          'workspace.create',
          { projectId: 'p1', jira: 'EX-3', setup: [] },
          token,
          'jira-auth',
        ),
      ).toMatchObject({
        ok: false,
        error: {
          code: 'jira_auth_required',
          message: expect.stringContaining('acli jira auth login --web'),
        },
      });
    });

    it.runIf(cli)(
      'shares trusted sends across Rust CLI and MCP during another key’s prompt',
      async () => {
        const other = (await request('pair', pair)).data!;
        const key = (await request('pair', { ...pair, scopes: ['submit'] }))
          .data!;
        server.updateGrant({
          clientId: key.clientId,
          expectedRevision: 0,
          policy: { version: 1, mode: 'unattended', actions: ['chat.send'] },
        });
        // Debug Rust clients never read Keychain. Supply only the disposable
        // credential at the fixture socket, forwarding to the real control server.
        const root = join(home, 'client');
        const relay = join(root, '.harness', 'control');
        mkdirSync(relay, { recursive: true, mode: 0o700 });
        const close = await listen(relay, async (frame) =>
          send(
            JSON.stringify({
              ...(frame as object),
              token: key.token,
            }),
          ),
        );
        const env = { HOME: root, HARNESS_TEST_FIXTURE: '2' };
        const client = new Client({ name: 'trusted-key-test', version: '1' });
        let release!: (allow: boolean) => void;
        const pending = new Promise<boolean>((resolve) => {
          release = resolve;
        });
        approve.mockClear().mockImplementationOnce(() => pending);
        const waiting = request(
          'project.add',
          { path: home },
          other.token,
          'other',
        );
        try {
          await vi.waitFor(() => expect(approve).toHaveBeenCalledOnce());
          await client.connect(
            new StdioClientTransport({ command: cli!, args: ['mcp'], env }),
          );
          const sendMessage = (requestId: string) =>
            client.callTool({
              name: 'send_message',
              arguments: { chatId: 'c1', message: 'Review', requestId },
            });
          expect((await sendMessage('first')).structuredContent).toMatchObject({
            turnId: 'turn-1',
          });
          const { stdout } = await promisify(execFile)(
            cli!,
            [
              '--no-start',
              '--json',
              '--request-id',
              'second',
              'chat',
              'send',
              '--chat',
              'c1',
              'Review',
            ],
            { env, timeout: 5000 },
          );
          expect(JSON.parse(stdout)).toMatchObject({
            ok: true,
            data: { turnId: 'turn-1' },
          });
          expect((await sendMessage('second')).structuredContent).toMatchObject(
            { turnId: 'turn-1' },
          );
          expect(chats).toHaveBeenCalledTimes(2);
          expect(approve).toHaveBeenCalledOnce();
        } finally {
          release(false);
          await waiting;
          await client.close();
          close();
        }
      },
    );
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
        expect(JSON.parse(stdout).data).not.toHaveProperty('automation');
        const diagnostic = await run('doctor', '--automation');
        expect(JSON.parse(diagnostic.stdout).data.automation).toMatchObject({
          readTools: [],
          writeTools: [],
          clientApproval: 'unknown',
          guidance: expect.stringContaining('pair'),
        });
        await expect(run('project', 'list')).rejects.toMatchObject({ code: 3 });
        await expect(
          run('workspace', 'list', '--project', 'p1'),
        ).rejects.toMatchObject({ code: 3 });
        await expect(
          run('chat', 'send', '--chat', 'c1', 'review'),
        ).rejects.toMatchObject({ code: 3 });
        await expect(
          run('session', 'status', '--turn', 'turn1'),
        ).rejects.toMatchObject({ code: 3 });
        expect(chats).not.toHaveBeenCalled();
        expect(workspaces).not.toHaveBeenCalled();
        expect(projects).not.toHaveBeenCalled();
      },
    );
  },
);
