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
import { ProcessRegistry, ProcessRunner } from '../process';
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
      workspaces: controlWorkspaces(
        {
          db,
          workspaces,
          process: new ProcessRunner(new ProcessRegistry(), async () => {}),
        } as AppContext,
        vi.fn(),
      ),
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
        setup?: string[],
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
              ...(setup?.length === 0
                ? ['--no-setup']
                : (setup?.flatMap((name) => ['--setup', name]) ?? [])),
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
            ...(setup ? { setup } : {}),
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
        const result = await submit(transport, transport + '-legacy-skip', []);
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
      await stored.save(projectId, {
        scripts: {
          setup: ' ',
          run: [{ name: 'Build', command: 'echo built >> build-marker' }],
        },
      });
      for (const transport of ['cli', 'mcp']) {
        runner.mockClear();
        const result = await submit(transport, transport + '-blank-default', [
          'Build',
        ]);
        expect(result.status).toBe('idle');
        expect(runner).toHaveBeenCalledOnce();
        expect(runner.mock.calls[0]![0]).toBe(' ');
        const ws = await workspaces.get(result.workspaceId);
        expect(
          readFileSync(join(ws!.worktreePath!, 'build-marker'), 'utf8'),
        ).toBe('built\n');
      }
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
          const create = () =>
            submit(transport, requestId, skip ? [] : undefined);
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

it.runIf(cli && process.platform !== 'win32')(
  'discovers only current, granted Setup metadata through the compiled CLI and stdio MCP',
  async () => {
    const home = mkdtempSync('/tmp/harness-list-');
    setUserDataRoot(home);
    const db = openDb(join(home, 'test.db'));
    const client = new Client({ name: 'discovery-test', version: '1' });
    const projects = new ProjectsRepo(db);
    const stored = new ProjectSettingsRepo(db);
    const create = vi.fn();
    const approve = vi.fn(async () => true);
    const server = createControlServer({
      dir: join(home, '.harness', 'control'),
      approve,
      projects: async () => ({ projects: [] }),
      workspaces: controlWorkspaces(
        { db, workspaces: { create } } as unknown as AppContext,
        vi.fn(),
      ),
    });
    let token: string;
    const { handle, spy } = fixtureSocket(() => token);
    try {
      const add = async (name: string) => {
        const repoPath = join(home, name);
        mkdirSync(repoPath);
        return (
          await projects.create({
            name,
            originUrl: '',
            repoPath,
            defaultBranch: 'main',
          })
        ).id;
      };
      const projectId = await add('repo');
      const other = await add('other');
      await stored.save(other, {
        scripts: { run: [{ name: 'private-other', command: 'private-body' }] },
      });
      await server.enable();
      const pair = async (scopes: string[]) => {
        const result = await handle(
          {
            version: 1,
            method: 'pair',
            requestId: 'pair',
            params: {
              label: 'Fixture',
              code: '123456',
              scopes,
              projectIds: [projectId, 'missing'],
              expiresIn: 3600,
            },
          },
          () => true,
          vi.fn(),
        );
        token = z
          .object({ data: z.object({ token: z.string() }) })
          .parse(result).data.token;
        approve.mockClear();
      };
      const env = { HOME: home, HARNESS_TEST_FIXTURE: '2' };
      await pair(['setup']);
      await client.connect(
        new StdioClientTransport({ command: cli!, args: ['mcp'], env }),
      );
      const list = async (id: string, expected: object | number) => {
        const result = await execa(
          cli!,
          [
            '--no-start',
            '--json',
            'workspace',
            'list-setup-scripts',
            '--project',
            id,
          ],
          { env, extendEnv: false, reject: false },
        );
        const mcp = await client.callTool({
          name: 'list_setup_scripts',
          arguments: { projectId: id },
        });
        const output = JSON.stringify([result.stdout, result.stderr, mcp]);
        expect(output).not.toContain('private-');
        expect(output).not.toContain(token);
        expect(output).not.toContain(home);
        expect(output).not.toContain('settings.local.toml');
        if (typeof expected === 'number') {
          expect(result.exitCode, output).toBe(expected);
          expect(mcp.isError, output).toBe(true);
          expect(mcp.structuredContent).toMatchObject({
            error: { code: expected === 3 ? 'denied' : 'not_found' },
          });
          return;
        }
        expect(result.exitCode, output).toBe(0);
        expect(JSON.parse(result.stdout).data).toEqual({
          projectId,
          ...expected,
        });
        expect(mcp.structuredContent).toEqual({ projectId, ...expected });
      };
      await list(projectId, 3);
      await pair(['metadata']);
      await list(other, 3);
      await list('missing', 4);
      await list(projectId, { defaultSetup: 'none', scripts: [] });
      expect(await stored.get(projectId)).toBeNull();
      const dir = join(home, 'repo', '.harness');
      mkdirSync(dir);
      const legacy = join(dir, 'settings.toml');
      writeFileSync(legacy, '[scripts]\nsetup="private-default"');
      await list(projectId, { defaultSetup: 'configured', scripts: [] });
      expect(existsSync(legacy)).toBe(true);
      expect(await stored.get(projectId)).toBeNull();
      writeFileSync(legacy, '[scripts]\nsetup=["private-invalid"]');
      await list(projectId, {
        defaultSetup: 'none',
        scripts: [],
        rejectedLayer: true,
      });
      const api = {
        name: 'API dev',
        command: 'private-api',
        label: 'private-label',
      };
      const build = { name: 'Build', command: 'private-build' };
      await stored.save(projectId, {
        env: { TEST: 'private-env' },
        scripts: {
          setup: 'private-default',
          archive: 'private-archive',
          run: [build, api],
        },
      });
      await list(projectId, {
        defaultSetup: 'configured',
        scripts: [
          { name: 'Build', status: 'available' },
          { name: 'API dev', status: 'available' },
        ],
      });
      expect(
        (
          await client.callTool({
            name: 'create_workspace',
            arguments: { projectId, current: true, setup: ['Build'] },
          })
        ).isError,
      ).toBe(true);
      expect(approve).not.toHaveBeenCalled();
      const local = join(dir, 'settings.local.toml');
      writeFileSync(
        local,
        '[scripts]\nsetup="private-override"\nrun = [private-secret',
      );
      await pair(['metadata', 'workspace', 'setup']);
      // Stop at the workspace manager boundary, before any command can run.
      create.mockResolvedValueOnce({
        id: 'w1',
        projectId,
        name: 'fixture',
        status: 'needs_attention',
      });
      const preview = await client.callTool({
        name: 'create_workspace',
        arguments: {
          projectId,
          current: true,
          setup: ['Build', 'API dev'],
          requestId: 'fallback',
        },
      });
      expect(preview.isError).not.toBe(true);
      expect(JSON.stringify(preview)).not.toContain('private-');
      expect(create).toHaveBeenCalledOnce();
      expect(create.mock.calls[0]![0]).toMatchObject({
        setupSteps: [{ scriptName: 'Build' }, { scriptName: 'API dev' }],
      });
      expect(create.mock.calls[0]![6]).toMatchObject({
        approvedSettings: {
          scripts: { setup: 'private-default', run: [build, api] },
        },
      });
      create.mockClear();
      await pair(['metadata']);
      await list(projectId, {
        rejectedLayer: true,
        defaultSetup: 'configured',
        scripts: [
          { name: 'Build', status: 'available' },
          { name: 'API dev', status: 'available' },
        ],
      });
      rmSync(local);
      await stored.save(projectId, { scripts: { setup: ' ' } });
      await list(projectId, { defaultSetup: 'invalid', scripts: [] });
      for (const setup of [' ', '']) {
        await stored.save(projectId, {
          scripts: {
            setup,
            run: [build, api, api, { name: 'empty', command: ' ' }],
          },
        });
        await list(projectId, {
          defaultSetup: 'invalid',
          scripts: [
            { name: 'Build', status: 'available' },
            { name: 'API dev', status: 'ambiguous' },
            { name: 'API dev', status: 'ambiguous' },
            { name: 'empty', status: 'invalid' },
          ],
        });
      }
      expect(approve).not.toHaveBeenCalled();
      await stored.save(projectId, {
        scripts: {
          run: [
            api,
            { ...api, command: 'private-other' },
            { name: 'empty', command: ' ' },
            { name: 'private-\nunsafe', command: 'private-bad' },
          ],
        },
      });
      await list(projectId, {
        defaultSetup: 'none',
        scripts: [
          { name: 'API dev', status: 'ambiguous' },
          { name: 'API dev', status: 'ambiguous' },
          { name: 'empty', status: 'invalid' },
          { name: null, status: 'invalid' },
        ],
      });
      expect(approve).not.toHaveBeenCalled();
      await pair(['metadata', 'workspace', 'setup']);
      for (const name of ['Build', 'API dev']) {
        const response = await client.callTool({
          name: 'create_workspace',
          arguments: {
            projectId,
            current: true,
            setup: [name],
            requestId: name === 'Build' ? 'stale' : 'duplicate',
          },
        });
        expect(response.isError).toBe(true);
        expect(response.structuredContent).toMatchObject({
          error: { code: name === 'Build' ? 'not_found' : 'invalid_request' },
        });
        const attempt = await execa(
          cli!,
          [
            '--no-start',
            '--json',
            'workspace',
            'create',
            '--project',
            projectId,
            '--current',
            '--setup',
            name,
          ],
          { env, extendEnv: false, reject: false },
        );
        expect(attempt.exitCode).toBe(name === 'Build' ? 4 : 2);
        expect(attempt.stdout + attempt.stderr).not.toContain('private-');
        expect(JSON.stringify(response)).not.toContain('private-');
      }
      expect(approve).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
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
