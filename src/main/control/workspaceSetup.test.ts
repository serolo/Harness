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
import { ProcessRunner, ProcessRegistry } from '../process';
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
  setupOutcome: z.object({ status: z.string(), reason: z.string().optional() }),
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
it.runIf(cli && process.platform !== 'win32').each(['cli', 'mcp'])(
  'uses project Setup once through %s',
  async (transport) => {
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
      snapshot: async () => ({}),
      workspaces: controlWorkspaces(
        {
          db,
          workspaces,
          process: new ProcessRunner(new ProcessRegistry(), (id, status) =>
            workspaces.setStatus(id, status),
          ),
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
      const refusal = await client.callTool({
        name: 'create_workspace',
        arguments: { projectId, base: 'main', setup: 'default' },
      });
      expect(refusal.isError).toBe(true);
      const clientId = await pair(['workspace', 'setup', 'observe']);
      const poll = async (transport: string, operationId: string) => {
        if (transport === 'cli') {
          const { stdout } = await execa(
            cli!,
            [
              '--no-start',
              '--json',
              'operation',
              'watch',
              '--operation',
              operationId,
            ],
            { env, extendEnv: false },
          );
          return JSON.parse(stdout).data as unknown;
        }
        const result = await client.callTool({
          name: 'get_operation',
          arguments: { operationId },
        });
        expect(result.isError).not.toBe(true);
        return result.structuredContent;
      };
      const submit = async (
        transport: string,
        requestId: string,
        skip = false,
        mode = '',
      ) => {
        const named = mode === 'named' || mode === 'port';
        const readyPort = mode === 'port' ? 60541 : undefined;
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
              ...(named ? ['--setup', 'default'] : []),
              ...(readyPort ? ['--ready-port', String(readyPort)] : []),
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
            ...(skip
              ? { setup: [] }
              : named
                ? { setup: ['default'], readyPort }
                : mode === 'alias'
                  ? { setup: 'default' }
                  : {}),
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
      {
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
      {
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
      {
        const result = await submit(transport, transport + '-valid-legacy');
        const ws = await workspaces.get(result.workspaceId);
        expect(
          readFileSync(join(ws!.worktreePath!, 'valid-marker'), 'utf8'),
        ).toBe('accepted\n');
      }
      expect(runner).toHaveBeenCalledTimes(1);
      expect(approve).not.toHaveBeenCalled();
      expect(await stored.get(projectId)).toBeNull();
      expect(existsSync(legacy)).toBe(true);
      server.updateGrant({
        clientId,
        expectedRevision: 1,
        policy: { version: 1, mode: 'ask', actions: [] },
      });
      {
        for (const mode of [
          'success',
          'failure',
          'signal',
          'skip',
          'none',
          'named',
          'port',
          ...(transport === 'mcp' ? ['alias'] : []),
        ]) {
          const requestId = transport + '-' + mode;
          const skip = mode === 'skip';
          const failed = ['failure', 'signal', 'port'].includes(mode);
          const named = mode === 'named' || mode === 'port';
          stages.length = 0;
          const config = {
            scripts:
              mode === 'none'
                ? {}
                : {
                    run: [
                      { name: 'default', command: 'echo startup >> marker' },
                    ],
                    setup:
                      mode === 'signal'
                        ? 'echo "$MARK $WORKSPACE_PATH" >> marker && kill -TERM $$'
                        : 'echo "$MARK $WORKSPACE_PATH" >> marker && exit "$RESULT"',
                  },
            env: { MARK: requestId, RESULT: mode === 'failure' ? '7' : '0' },
          };
          await stored.save(projectId, config);
          const create = () => submit(transport, requestId, skip, mode);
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
          let liveId: string | undefined;
          if (mode === 'success') {
            const run = runner.getMockImplementation()!;
            runner.mockImplementationOnce(async (...args) => {
              // Use the other transport while stdio is busy with creation.
              const page = await poll(
                transport === 'cli' ? 'mcp' : 'cli',
                requestId,
              );
              liveId = z
                .object({
                  done: z.literal(false),
                  events: z.array(
                    z.object({
                      workspaceId: z.string(),
                      setupOutcome: z.object({ status: z.literal('running') }),
                    }),
                  ),
                })
                .parse(page).events[0]!.workspaceId;
              return run(...args);
            });
          }
          const result = await create();
          if (mode === 'success') expect(result.workspaceId).toBe(liveId);
          const setupOutcome = skip
            ? { status: 'skipped', reason: 'explicit_opt_out' }
            : mode === 'none'
              ? { status: 'not_configured' }
              : failed
                ? {
                    status: 'failed',
                    reason: named ? 'startup' : 'project_setup',
                  }
                : { status: 'succeeded' };
          expect(result.setupOutcome).toEqual(setupOutcome);
          const page = await poll(transport, requestId);
          expect(page).toMatchObject({
            done: true,
            events: [
              {
                type: 'terminal',
                workspaceId: result.workspaceId,
                setupOutcome,
              },
            ],
          });
          expect(JSON.stringify([page, result])).not.toMatch(
            /WORKSPACE_PATH|RESULT|MARK|echo startup/,
          );
          const finalStage = failed
            ? []
            : [skip ? 'Workspace created without Setup' : 'Workspace ready'];
          const status = failed ? 'needs_attention' : 'idle';
          expect(result).toMatchObject({ status });
          expect(result.progress).toEqual([
            'Preparing checkout',
            'Workspace saved',
            ...(skip || mode === 'none' ? [] : ['Running project Setup']),
            ...(named ? ['Running saved startup script'] : []),
            ...finalStage,
          ]);
          expect(stages).toEqual([
            'Preparing checkout',
            'Workspace saved',
            ...(skip || mode === 'none'
              ? []
              : ['Running project Setup', 'Setup started', 'Setup finished']),
            ...(named ? ['Running saved startup script'] : []),
            ...finalStage,
          ]);
          if (failed) expect(result.remediation).toBeTruthy();
          const replay =
            mode === 'alias'
              ? await submit(transport, requestId)
              : await create();
          expect(replay).toMatchObject({
            workspaceId: result.workspaceId,
            status,
            setupOutcome,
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
          if (mode === 'port')
            expect(result.progress).not.toContain('Workspace ready');
          if (skip || mode === 'none') {
            expect(runner).not.toHaveBeenCalled();
            expect(existsSync(marker)).toBe(false);
          } else if (mode !== 'port') {
            expect(runner, requestId).toHaveBeenCalledTimes(1);
            expect(await runner.mock.results[0]!.value).toEqual({
              exitCode: mode === 'signal' ? -1 : mode === 'failure' ? 7 : 0,
            });
            expect(readFileSync(marker, 'utf8')).toBe(
              requestId +
                ' ' +
                cwd +
                '\n' +
                (mode === 'named' ? 'startup\n' : ''),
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
            expect(result.structuredContent).toMatchObject({
              events: [{ setupOutcome: { status: 'pending' } }],
            });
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
      // This mock checkout has no lifecycle runner.
      await stored.save(projectId, {});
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
