import { createConnection, createServer } from 'node:net';
import { ProcessRegistry, ProcessRunner } from '../process';
import { checkSetupClaim } from '../workspace/setupClaim';
import { existingSetup } from './existingSetup';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { execa } from 'execa';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { AppContext } from '../context';
import { openDb } from '../db';
import { ProjectSettingsRepo } from '../db/repos/projectSettings';
import { ProjectsRepo } from '../db/repos/projects';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { GitService } from '../git';
import { setUserDataRoot } from '../paths';
import { SettingsService } from '../settings';
import { WorkspaceManager } from '../workspace';
import * as naming from '../workspace/naming';
import * as ports from '../workspace/ports';
import { runSetup } from '../workspace/setup';
import { createControlServer } from './server';
import * as socket from './socket';
import { controlWorkspaces } from './workspaces';

vi.mock('../ipc/register', () => ({}));

const creation = z.object({
  workspaceId: z.string(),
  status: z.string(),
  progress: z.array(z.string()).optional(),
  remediation: z.string().optional(),
});

function fixtureSocket(credential: () => string) {
  // Debug clients bypass Keychain. Authenticate only at the disposable socket.
  const listen = socket.listen;

  let handle!: Parameters<typeof listen>[1];
  const spy = vi.spyOn(socket, 'listen').mockImplementation((dir, handler) => {
    handle = handler;
    return listen(dir, (frame, active, progress) =>
      handler({ ...(frame as object), token: credential() }, active, progress),
    );
  });
  const dispatch: typeof handle = (...args) => handle(...args);
  return { handle: dispatch, spy };
}

const cli = process.env.HARNESS_TEST_CLI;
it.runIf(cli && process.platform !== 'win32')(
  'uses project Setup once through CLI and stdio MCP',
  async () => {
    const home = mkdtempSync('/tmp/harness-setup-');
    setUserDataRoot(home);
    const db = openDb(join(home, 'test.db'));
    const client = new Client({ name: 'setup-test', version: '1' });
    const approve = vi.fn(async (_detail: string) => true);
    const projects = new ProjectsRepo(db);
    const stored = new ProjectSettingsRepo(db);
    const stages: string[] = [];
    const runner = vi.fn(async (...args: Parameters<typeof runSetup>) => {
      stages.push('Setup started');
      const result = await runSetup(...args);
      stages.push('Setup finished');
      return result;
    });
    const workspaces = new WorkspaceManager({
      repos: { projects, workspaces: new WorkspacesRepo(db) },
      git: new GitService(),
      naming,
      ports,
      settings: new SettingsService(),
      runSetup: runner,
      stopWorkspaceProcesses: vi.fn(),
      emit: vi.fn(),
    });
    const server = createControlServer({
      dir: join(home, '.harness', 'control'),
      approve,
      onStage: ({ message }) => {
        if (message) stages.push(message);
      },
      projects: async () => ({ projects: [] }),
      workspaces: controlWorkspaces({ db, workspaces } as AppContext, vi.fn()),
    });
    let token: string;
    const { handle, spy } = fixtureSocket(() => token);
    try {
      const repo = join(home, 'repo');
      await execa('git', ['init', '-b', 'main', repo]);
      await execa('git', [
        '-C',
        repo,
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.com',
        'commit',
        '--allow-empty',
        '-m',
        'initial',
      ]);
      const { id: projectId } = await projects.create({
        name: 'fixture',
        originUrl: '',
        repoPath: repo,
        defaultBranch: 'main',
      });
      await server.enable();
      const pair = async (scopes: string[]) => {
        const reply = (await handle(
          {
            version: 1,
            requestId: 'pair',
            method: 'pair',
            params: {
              label: 'Fixture',
              code: '123456',
              scopes,
              projectIds: [projectId],
              expiresIn: 3600,
            },
          },
          () => true,
          vi.fn(),
        )) as { data: { token: string; clientId: string } };
        token = reply.data.token;
        return reply.data.clientId;
      };
      await pair(['workspace']);
      const env = { HOME: home, HARNESS_TEST_FIXTURE: '2' };
      await client.connect(
        new StdioClientTransport({ command: cli!, args: ['mcp'], env }),
      );
      const denied = await client.callTool({
        name: 'create_workspace',
        arguments: { projectId, base: 'main', requestId: 'denied' },
      });
      expect(denied.isError).toBe(true);
      expect(await workspaces.list(projectId)).toEqual([]);
      const clientId = await pair(['workspace', 'setup']);
      const submit = async (
        transport: string,
        requestId: string,
        skip = false,
      ) => {
        if (transport === 'cli') {
          const { stdout } = await execa(
            cli!,
            [
              '--no-start',
              '--json',
              '--request-id',
              requestId,
              'workspace',
              'create',
              '--project',
              projectId,
              '--base',
              'main',
              '--branch',
              requestId,
              ...(skip ? ['--no-setup'] : []),
            ],
            { env, extendEnv: false },
          );
          return creation.parse(JSON.parse(stdout).data);
        }
        const result = await client.callTool({
          name: 'create_workspace',
          arguments: {
            projectId,
            requestId,
            base: 'main',
            branch: requestId,
            ...(skip ? { setup: [] } : {}),
          },
        });
        expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
        return creation.parse(result.structuredContent);
      };

      // Only the disposable key may auto-approve this synthetic repository.
      server.updateGrant({
        clientId,
        expectedRevision: 0,
        policy: {
          version: 1,
          mode: 'unattended',
          actions: ['workspace.create', 'workspace.setup'],
        },
      });
      const dir = join(repo, '.harness');
      mkdirSync(dir);
      const legacy = join(dir, 'settings.toml');
      writeFileSync(
        legacy,
        '[scripts]\nsetup = "echo rejected >> rejected-marker"\n',
      );
      writeFileSync(join(dir, 'settings.local.toml'), '[scripts\ninvalid');
      approve.mockClear();
      for (const transport of ['cli', 'mcp']) {
        const result = await submit(transport, transport + '-legacy');
        const ws = await workspaces.get(result.workspaceId);
        expect(result.status).toBe('idle');
        expect
          .soft(
            existsSync(join(ws!.worktreePath!, 'rejected-marker')),
            transport,
          )
          .toBe(false);
      }
      expect(approve).not.toHaveBeenCalled();
      expect(runner).not.toHaveBeenCalled();
      expect(await stored.get(projectId)).toBeNull();
      expect(existsSync(legacy)).toBe(true);
      // A valid legacy script still needs to respect explicit opt-out.
      writeFileSync(join(dir, 'settings.local.toml'), '');
      for (const transport of ['cli', 'mcp']) {
        const result = await submit(
          transport,
          transport + '-legacy-skip',
          true,
        );
        expect(result.status).toBe('idle');
      }
      expect(runner).not.toHaveBeenCalled();
      expect(approve).not.toHaveBeenCalled();
      writeFileSync(
        legacy,
        '[scripts]\nsetup = "echo accepted >> valid-marker"\n',
      );
      for (const transport of ['cli', 'mcp']) {
        const result = await submit(transport, transport + '-valid-legacy');
        const ws = await workspaces.get(result.workspaceId);
        expect(
          readFileSync(join(ws!.worktreePath!, 'valid-marker'), 'utf8'),
        ).toBe('accepted\n');
      }
      expect(runner).toHaveBeenCalledTimes(2);
      expect(approve).not.toHaveBeenCalled();
      expect(await stored.get(projectId)).toBeNull();
      expect(existsSync(legacy)).toBe(true);
      server.updateGrant({
        clientId,
        expectedRevision: 1,
        policy: { version: 1, mode: 'ask', actions: [] },
      });
      for (const transport of ['cli', 'mcp']) {
        for (const mode of ['success', 'failure', 'skip', 'none']) {
          const requestId = transport + '-' + mode;
          const skip = mode === 'skip';
          const failed = mode === 'failure';
          stages.length = 0;
          const config = {
            scripts:
              mode === 'none'
                ? {}
                : {
                    setup:
                      'echo "$MARK $WORKSPACE_PATH" >> marker && exit "$RESULT"',
                  },
            env: { MARK: requestId, RESULT: failed ? '7' : '0' },
          };
          await stored.save(projectId, config);
          const create = () => submit(transport, requestId, skip);
          approve.mockClear();
          runner.mockClear();
          if (requestId === 'mcp-success') {
            // A refused operation has no reservation. Retry with the same ID.
            approve.mockResolvedValueOnce(false);
            const refused = await client.callTool({
              name: 'create_workspace',
              arguments: {
                projectId,
                requestId,
                base: 'main',
                branch: requestId,
              },
            });
            expect(refused.isError).toBe(true);
            expect(runner).not.toHaveBeenCalled();
            expect(approve).toHaveBeenCalledOnce();
            approve.mockClear();
            approve.mockImplementationOnce(async () => {
              await stored.save(projectId, {
                ...config,
                scripts: { setup: 'exit 42' },
              });
              return true;
            });
            const stale = await client.callTool({
              name: 'create_workspace',
              arguments: {
                projectId,
                requestId,
                base: 'main',
                branch: requestId,
              },
            });
            expect(stale.isError).toBe(true);
            expect(runner).not.toHaveBeenCalled();
            await stored.save(projectId, config);
            approve.mockClear();
          }
          const result = await create();
          const status = failed ? 'needs_attention' : 'idle';
          expect(result).toMatchObject({ status });
          expect(result.progress).toEqual([
            'Preparing checkout',
            'Workspace saved',
            ...(failed ? [] : ['Workspace ready']),
          ]);
          expect(stages).toEqual([
            'Preparing checkout',
            'Workspace saved',
            ...(skip || mode === 'none'
              ? []
              : ['Setup started', 'Setup finished']),
            ...(failed ? [] : ['Workspace ready']),
          ]);
          if (failed) expect(result.remediation).toBeTruthy();
          expect(await create()).toMatchObject({
            workspaceId: result.workspaceId,
            status,
          });
          expect(approve).toHaveBeenCalledTimes(1);
          const detail = approve.mock.calls[0]![0];
          expect(detail).toContain(
            skip
              ? 'Setup: disabled'
              : mode === 'none'
                ? 'Default setup: none'
                : 'Default setup: run',
          );
          expect(detail).not.toMatch(/WORKSPACE_PATH|RESULT|MARK/);
          const ws = await workspaces.get(result.workspaceId);
          expect(ws?.status).toBe(status);
          const cwd = ws!.worktreePath!;
          expect(cwd).not.toBe(repo);
          const marker = join(cwd, 'marker');
          if (skip || mode === 'none') {
            expect(runner).not.toHaveBeenCalled();
            expect(existsSync(marker)).toBe(false);
          } else {
            expect(runner, requestId).toHaveBeenCalledTimes(1);
            expect(await runner.mock.results[0]!.value).toEqual({
              exitCode: failed ? 7 : 0,
            });
            expect(readFileSync(marker, 'utf8')).toBe(
              requestId + ' ' + cwd + '\n',
            );
          }
        }
      }
    } finally {
      await client.close();
      server.close();
      spy.mockRestore();
      await db.destroy();
      setUserDataRoot(undefined);
      rmSync(home, { recursive: true, force: true });
    }
  },
  30000,
);

it.runIf(process.platform !== 'win32')(
  'observes approved Jira lookup before reservation and retries stale previews',
  async () => {
    const home = mkdtempSync('/tmp/harness-watch-');
    setUserDataRoot(home);
    const db = openDb(join(home, 'test.db'));
    const dir = join(home, '.harness', 'control');
    const client = new Client({ name: 'watch-test', version: '1' });
    const projects = new ProjectsRepo(db);
    const { id: projectId } = await projects.create({
      name: 'demo',
      originUrl: '',
      repoPath: home,
      defaultBranch: 'main',
    });
    const stored = new ProjectSettingsRepo(db);
    const config = {
      scripts: {
        setup: 'private-command',
        run: [{ name: 'api', command: 'private-start' }],
      },
    };
    const issue = { key: 'EX-3' };
    const getIssue = vi.fn(async () => issue);
    const create = vi.fn(async () => ({
      id: 'w1',
      name: 'Demo',
      projectId,
      status: 'idle',
    }));
    const ctx = {
      db,
      jira: { getIssue, associationForCreate: () => issue },
      workspaces: { create },
    } as unknown as AppContext;
    const approve = vi.fn(async () => true);
    const server = createControlServer({
      dir,
      approve,
      projects: async () => ({ projectId, name: 'demo' }),
      snapshot: async () => ({}),
      workspaces: controlWorkspaces(ctx, vi.fn()),
    });
    let token: string;
    const { handle, spy } = fixtureSocket(() => token);
    const call = (
      method: string,
      params: object,
      requestId: string,
      key?: string,
      active = () => true,
    ) =>
      handle(
        { version: 1, method, params, requestId, token: key },
        active,
        vi.fn(),
      );
    const pair = async (scopes: string[]) => {
      const reply = (await call(
        'pair',
        {
          label: 'Fixture',
          code: '123456',
          scopes,
          projectIds: [projectId],
          expiresIn: 3600,
        },
        'pair',
      )) as { data: { token: string } };
      return reply.data.token;
    };
    try {
      await server.enable();
      const owner = await pair(['workspace', 'setup', 'observe']);
      token = owner;
      const other = await pair(['observe']);
      const blind = await pair(['workspace', 'setup']);
      if (cli)
        await client.connect(
          new StdioClientTransport({
            command: cli,
            args: ['mcp'],
            env: { HOME: home, HARNESS_TEST_FIXTURE: '2' },
          }),
        );
      const operationId = 'jira-watch';
      const watch = (key = token, cursor?: string) =>
        call('operation.watch', { operationId, cursor }, 'read', key);
      const missing = { ok: false, error: { code: 'not_found' } };
      let cursor: string | undefined;
      for (const mode of ['default', 'named', 'cancelled', 'removed']) {
        if (mode === 'removed')
          token = await pair(['workspace', 'setup', 'observe', 'remove']);
        const setup = mode === 'named' ? ['api'] : undefined;
        // Start the first preview with a rejected legacy file. Repairing
        // the local layer during lookup must not authorize the newly valid Setup.
        const local = join(home, '.harness', 'settings.local.toml');
        if (mode === 'default') {
          writeFileSync(
            join(home, '.harness', 'settings.toml'),
            '[scripts]\nsetup = "legacy"\n',
          );
          writeFileSync(local, '[scripts\ninvalid');
        } else await stored.save(projectId, config);
        const params = { projectId, jira: issue.key, setup };
        let release!: () => void;
        const wait = new Promise<void>((resolve) => {
          release = resolve;
        });
        getIssue.mockClear().mockImplementationOnce(async () => {
          await wait;
          return issue;
        });
        approve.mockImplementationOnce(async () => {
          expect(await watch()).toMatchObject(missing);
          return true;
        });
        let active = true;
        const pending = call(
          'workspace.create',
          params,
          operationId,
          token,
          () => active,
        );
        try {
          await vi.waitFor(() => expect(getIssue).toHaveBeenCalledOnce());
          const running = {
            done: false,
            events: [
              { operationId, status: 'running', stage: 'Resolving Jira issue' },
            ],
          };
          const page = await watch();
          expect(page).toMatchObject({ ok: true, data: running });
          if (cursor)
            expect(await watch(token, cursor)).toMatchObject({
              ok: true,
              data: {
                events: [{ type: 'resync_required' }, { type: 'snapshot' }],
              },
            });
          cursor = z
            .object({ data: z.object({ cursor: z.string() }) })
            .parse(page).data.cursor;
          expect(await watch(token, cursor)).toMatchObject({
            ok: true,
            data: { done: false, events: [] },
          });
          expect(
            JSON.parse(readFileSync(join(dir, 'default.electron.json'), 'utf8'))
              .ledger,
          ).toEqual([]);
          if (cli) {
            const result = await client.callTool({
              name: 'get_operation',
              arguments: { operationId },
            });
            expect(result.structuredContent).toMatchObject(running);
          }
          expect(await watch(other)).toMatchObject(missing);
          expect(await watch(blind)).toMatchObject({
            ok: false,
            error: { code: 'denied' },
          });
          expect(
            await call('workspace.create', params, operationId, token),
          ).toMatchObject({ ok: false, error: { code: 'conflict' } });
          expect(getIssue).toHaveBeenCalledOnce();
          if (mode === 'removed') {
            // Remove membership only in this fixture's synthetic grant.
            expect(
              await call('project.remove', { projectId }, 'remove', token),
            ).toMatchObject({ ok: true });
            expect(await watch()).toMatchObject({
              ok: false,
              error: { code: 'denied' },
            });
          } else if (mode === 'cancelled') active = false;
          else if (mode === 'default') writeFileSync(local, '');
          else await stored.save(projectId, {});
        } finally {
          release();
          await pending;
        }
        expect(await pending).toMatchObject({
          ok: false,
          error: {
            code:
              mode === 'cancelled' || mode === 'removed'
                ? 'denied'
                : 'conflict',
          },
        });
        expect(await watch()).toMatchObject(missing);
        expect(create).not.toHaveBeenCalled();
      }
      token = owner;
      getIssue.mockImplementationOnce(async () => {
        cursor = z
          .object({ data: z.object({ cursor: z.string() }) })
          .parse(await watch()).data.cursor;
        return issue;
      });
      const retry = () =>
        call(
          'workspace.create',
          { projectId, jira: issue.key },
          operationId,
          token,
        );
      const result = await retry();
      expect(result).toMatchObject({ ok: true, data: { workspaceId: 'w1' } });
      expect(await retry()).toMatchObject({
        ok: true,
        data: { workspaceId: 'w1' },
      });
      expect(create).toHaveBeenCalledOnce();
      expect(await watch(token, cursor)).toMatchObject({
        ok: true,
        data: {
          done: true,
          events: [
            { type: 'progress', stage: 'Preparing checkout' },
            { type: 'progress', stage: 'Workspace ready' },
            { type: 'terminal', workspaceId: 'w1' },
          ],
        },
      });
      expect(await watch()).toMatchObject({
        ok: true,
        data: { done: true, events: [{ workspaceId: 'w1' }] },
      });
    } finally {
      await client.close();
      server.close();
      spy.mockRestore();
      await db.destroy();
      setUserDataRoot(undefined);
      rmSync(home, { recursive: true, force: true });
    }
  },
);

it.runIf(process.platform !== 'win32')(
  'runs approved existing Setup once and isolates progress and checkout effects',
  async () => {
    const home = mkdtempSync('/tmp/har9-');
    setUserDataRoot(home);
    const db = openDb(join(home, 'fixture.db'));
    const projects = new ProjectsRepo(db);
    const stored = new ProjectSettingsRepo(db);
    const registry = new ProcessRegistry();
    const git = new GitService();
    const workspaces = new WorkspaceManager({
      repos: { projects, workspaces: new WorkspacesRepo(db) },
      git,
      naming,
      ports,
      settings: new SettingsService(),
      runSetup,
      stopWorkspaceProcesses: vi.fn(),
      emit: vi.fn(),
    });
    const ctx = {
      db,
      git,
      workspaces,
      process: new ProcessRunner(registry, async () => {}),
      metaHarness: { assertWorkspaceAvailable: async () => {} },
    } as unknown as AppContext;
    const dir = join(home, '.harness', 'control');
    const approve = vi.fn(async (_detail: string) => true);
    const server = createControlServer({
      dir,
      approve,
      projects: async () => ({ projects: [] }),
      snapshot: async () => ({}),
      setup: existingSetup(ctx),
    });
    const client = new Client({ name: 'existing-setup', version: '1' });
    let token = '';
    const { handle, spy } = fixtureSocket(() => token);
    const call = async (
      method: string,
      params: object,
      requestId = 'test',
      credential = token,
    ) =>
      handle(
        {
          version: 1,
          method,
          params,
          requestId,
          token: credential || undefined,
        },
        () => true,
        vi.fn(),
      );
    try {
      const repo = join(home, 'repo');
      await execa('git', ['init', '-b', 'main', repo]);
      await execa('git', [
        '-C',
        repo,
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=test@example.com',
        'commit',
        '--allow-empty',
        '-m',
        'fixture',
      ]);
      const { id: projectId } = await projects.create({
        name: 'Fixture',
        originUrl: '',
        repoPath: repo,
        defaultBranch: 'main',
      });
      const create = (name: string) =>
        workspaces.create(
          { projectId, name, branch: name, baseBranch: 'main' },
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          { check: () => {}, skipSetup: true },
        );
      const first = await create('alpha');
      const other = await create('beta');
      const target = { projectId, workspaceId: first.id };
      const marker = join(first.worktreePath!, 'marker');
      await server.enable();
      const pair = async (scopes: string[]) =>
        z.object({ data: z.object({ token: z.string() }) }).parse(
          await call(
            'pair',
            {
              label: 'Fixture',
              projectIds: [projectId],
              scopes,
              expiresIn: 3600,
              code: '123456',
            },
            'pair',
            '',
          ),
        ).data.token;
      const blind = await pair(['observe']);
      token = await pair(['setup', 'observe']);
      const env = { HOME: home, HARNESS_TEST_FIXTURE: '2' };
      if (cli)
        await client.connect(
          new StdioClientTransport({ command: cli, args: ['mcp'], env }),
        );
      const submit = async (requestId: string, extra: object = {}) => {
        const args = { ...target, ...extra };
        const result = cli
          ? (
              await client.callTool({
                name: 'run_setup',
                arguments: { ...args, requestId },
              })
            ).structuredContent
          : z
              .object({ data: z.unknown() })
              .parse(await call('workspace.setup', args, requestId)).data;
        return z.object({ operationId: z.string() }).parse(result).operationId;
      };
      const watch = async (operationId: string) => {
        const result = cli
          ? (
              await client.callTool({
                name: 'get_operation',
                arguments: { operationId },
              })
            ).structuredContent
          : z
              .object({ data: z.unknown() })
              .parse(await call('operation.watch', { operationId })).data;
        expect(JSON.stringify(result)).not.toMatch(/canary|marker|WORKSPACE/);
        return z
          .object({
            events: z.array(
              z.object({
                status: z.string(),
                workspaceId: z.literal(first.id),
                steps: z.array(z.unknown()),
              }),
            ),
          })
          .parse(result)
          .events.at(-1)!;
      };
      expect(
        await call('workspace.setup', target, 'wrong', blind),
      ).toMatchObject({ error: { code: 'denied' } });
      expect(
        await call('workspace.setup', { ...target, projectId: 'other' }),
      ).toMatchObject({ error: { code: 'denied' } });
      for (const invalid of [
        { command: 'false' },
        { env: {} },
        { readyPort: 1234 },
        { setup: ['api'], readyPort: 80 },
        { setup: ['a', 'a'] },
        { setup: [] },
      ])
        expect(
          await call('workspace.setup', { ...target, ...invalid }),
        ).toMatchObject({ error: { code: 'invalid_request' } });
      const skipped = await submit('skip');
      expect(await watch(skipped)).toMatchObject({ status: 'skipped' });
      const config = {
        scripts: {
          setup: 'echo "$WORKSPACE_PATH $PORT $CHECK" >> marker; sleep 1',
        },
        env: { PATH: '/usr/bin:/bin', CHECK: 'canary' },
      };
      await stored.save(projectId, config);
      approve.mockResolvedValueOnce(false);
      if (cli) {
        const denied = await client.callTool({
          name: 'run_setup',
          arguments: { ...target, requestId: 'denied' },
        });
        expect(denied.isError).toBe(true);
      } else {
        expect(await call('workspace.setup', target, 'denied')).toMatchObject({
          error: { code: 'denied' },
        });
      }
      approve.mockImplementationOnce(async () => {
        await stored.save(projectId, {});
        return true;
      });
      expect(await call('workspace.setup', target, 'stale')).toMatchObject({
        error: { code: 'conflict' },
      });
      await stored.save(projectId, config);
      approve.mockImplementationOnce(async () => {
        await execa('git', [
          '-C',
          first.worktreePath!,
          'switch',
          '-c',
          'changed',
        ]);
        return true;
      });
      expect(await call('workspace.setup', target, 'swapped')).toMatchObject({
        error: { code: 'conflict' },
      });
      await execa('git', ['-C', first.worktreePath!, 'switch', 'alpha']);
      let release!: () => void;
      const dialog = new Promise<boolean>((resolve) => {
        release = () => resolve(true);
      });
      approve.mockClear().mockImplementationOnce(() => dialog);
      const deniedCount = () =>
        readFileSync(join(dir, 'default.electron.json'), 'utf8').split(
          '"outcome":"denied"',
        ).length;
      const before = deniedCount();
      if (cli) {
        const abort = new AbortController();
        const pending = client
          .callTool(
            {
              name: 'run_setup',
              arguments: { ...target, requestId: 'abandoned' },
            },
            undefined,
            { signal: abort.signal },
          )
          .catch(() => undefined);
        await vi.waitFor(() => expect(approve).toHaveBeenCalledOnce());
        abort.abort();
        await pending;
      } else {
        const peer = createConnection(join(dir, 'default.sock'));
        peer.write(
          JSON.stringify({
            version: 1,
            requestId: 'abandoned',
            method: 'workspace.setup',
            params: target,
          }) + '\n',
        );
        await vi.waitFor(() => expect(approve).toHaveBeenCalledOnce());
        peer.destroy();
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
      release();
      await vi.waitFor(() => expect(deniedCount()).toBe(before + 1));
      expect(existsSync(marker)).toBe(false);
      const operationId = cli
        ? z
            .object({ data: z.object({ operationId: z.string() }) })
            .parse(
              JSON.parse(
                (
                  await execa(
                    cli,
                    [
                      '--no-start',
                      '--json',
                      '--request-id',
                      'default',
                      'workspace',
                      'setup',
                      first.id,
                      '--project',
                      projectId,
                      '--default',
                    ],
                    { env, extendEnv: false },
                  )
                ).stdout,
              ),
            ).data.operationId
        : await submit('default', { default: true });
      expect(await watch(operationId)).toMatchObject({ status: 'running' });
      expect(await submit('default', { default: true })).toBe(operationId);
      await expect(
        ctx.process.start(
          {
            workspaceId: first.id,
            name: 'blocked',
            command: 'echo forbidden >> marker',
            cwd: first.worktreePath!,
            env: {},
            mode: 'single',
          },
          { onLog: vi.fn(), onExit: vi.fn() },
        ),
      ).rejects.toMatchObject({ code: 'conflict' });
      expect(
        await call('operation.watch', { operationId }, 'watch', blind),
      ).toMatchObject({ error: { code: 'not_found' } });
      expect(await call('workspace.setup', target, 'busy')).toMatchObject({
        error: { code: 'conflict' },
      });
      await expect(workspaces.archive(first.id)).rejects.toMatchObject({
        code: 'conflict',
      });
      await vi.waitFor(
        async () =>
          expect(await watch(operationId)).toMatchObject({
            status: 'succeeded',
            steps: [{ exitCode: 0 }],
          }),
        { timeout: 4000 },
      );
      expect(readFileSync(marker, 'utf8')).toBe(
        first.worktreePath + ' ' + first.port + ' canary\n',
      );
      await stored.save(projectId, {
        ...config,
        scripts: { setup: 'echo canary; exit 7' },
      });
      const failed = await submit('failure');
      await vi.waitFor(async () =>
        expect(await watch(failed)).toMatchObject({
          status: 'failed',
          steps: [{ exitCode: 7 }],
        }),
      );
      expect(await submit('failure')).toBe(failed);
      server.close();
      await server.enable();
      expect(await submit('failure')).toBe(failed);
      expect(await watch(failed)).toMatchObject({
        status: 'failed',
        steps: [{ exitCode: 7 }],
      });
      expect(
        await call(
          'workspace.setup',
          { ...target, setup: ['other'] },
          'failure',
        ),
      ).toMatchObject({ error: { code: 'conflict' } });
      // An interrupted observation cannot authorize a second execution.
      await stored.save(projectId, {
        ...config,
        scripts: { setup: 'echo once >> interrupted; sleep 1' },
      });
      const interrupted = await submit('interrupted');
      server.close();
      await server.enable();
      expect(await submit('interrupted')).toBe(interrupted);
      expect(await watch(interrupted)).toMatchObject({ status: 'unknown' });
      await vi.waitFor(() => checkSetupClaim(first.id), { timeout: 4000 });
      expect(
        readFileSync(join(first.worktreePath!, 'interrupted'), 'utf8'),
      ).toBe('once\n');
      const probe = createServer();
      await new Promise<void>((resolve) =>
        probe.listen(0, '127.0.0.1', resolve),
      );
      const address = probe.address();
      if (!address || typeof address === 'string') throw new Error('No port');
      const port = address.port;
      await new Promise<void>((resolve) => probe.close(() => resolve()));
      await stored.save(projectId, {
        ...config,
        env: { ...config.env, FIXTURE_NODE: process.execPath },
        scripts: {
          setup: 'echo default >> marker',
          run: [
            { name: 'one', command: 'echo first >> marker' },
            {
              name: 'api',
              command: `echo api >> marker; ELECTRON_RUN_AS_NODE=1 exec "$FIXTURE_NODE" -e 'require("net").createServer().listen(${port}, "127.0.0.1");setTimeout(()=>process.exit(),5000)'`,
            },
          ],
        },
      });
      const named = await submit('named', {
        setup: ['one', 'api'],
        readyPort: port,
      });
      await vi.waitFor(
        async () =>
          expect(await watch(named)).toMatchObject({
            status: 'succeeded',
            steps: [{ exitCode: 0 }, { exitCode: 0 }, { portOpen: port }],
          }),
        { timeout: 5000 },
      );
      expect(readFileSync(marker, 'utf8')).toMatch(/default\nfirst\napi\n$/);
      expect(existsSync(join(other.worktreePath!, 'marker'))).toBe(false);
      expect(
        await call('workspace.setup', target, 'live-server'),
      ).toMatchObject({ error: { code: 'conflict' } });
      const clientId = server
        .grantDetails()
        .find((g) => g.scopes.includes('setup'))!.clientId;
      approve.mockImplementationOnce(async () => {
        server.revoke(clientId);
        return true;
      });
      expect(
        await call(
          'workspace.setup',
          { ...target, workspaceId: other.id },
          'revoked',
        ),
      ).toMatchObject({ error: { code: 'denied' } });
      expect(existsSync(join(other.worktreePath!, 'marker'))).toBe(false);
      expect(approve.mock.calls.flat().join(' ')).not.toMatch(
        /marker|canary|TCPServer/,
      );
      expect(
        readFileSync(join(dir, 'default.electron.json'), 'utf8'),
      ).not.toMatch(/marker|canary|TCPServer/);
    } finally {
      await client.close();
      server.close();
      spy.mockRestore();
      await registry.killAll();
      await db.destroy();
      setUserDataRoot(undefined);
      rmSync(home, { recursive: true, force: true });
    }
  },
  30000,
);
