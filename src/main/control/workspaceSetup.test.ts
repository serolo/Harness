import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { execa } from 'execa';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { AppContext } from '../context';
import { HarnessSupervisor } from '../harness/supervisor';
import { MockHarness } from '../harness/mock';
import { TurnRecorder } from '../harness/turns';
import { TurnsRepo } from '../db/repos/turns';
import { EventsRepo } from '../db/repos/events';
import { openDb } from '../db';
import { ProjectSettingsRepo } from '../db/repos/projectSettings';
import { ProjectsRepo } from '../db/repos/projects';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { ProcessRegistry, ProcessRunner } from '../process';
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
it
  .runIf(cli && process.platform !== 'win32')
  .each(['setup', 'archive-cli', 'archive-mcp'])(
  'uses project Setup once through CLI and stdio MCP (%s)',
  async (scenario) => {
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
    const registry = new ProcessRegistry();
    const runs = new ProcessRunner(registry, async () => {});
    const stop = vi.fn();
    const acknowledge = vi.fn();
    const git = new GitService();
    const workspaces = new WorkspaceManager({
      repos: { projects, workspaces: new WorkspacesRepo(db) },
      git,
      naming,
      ports,
      settings: new SettingsService(),
      runSetup: runner,
      stopWorkspaceProcesses: stop,
      emit: vi.fn(),
    });
    const harness = new HarnessSupervisor({
      recorder: new TurnRecorder({
        turns: new TurnsRepo(db),
        events: new EventsRepo(db),
      }),
      getWorkspace: (id) => workspaces.get(id),
      setStatus: (id, status) => workspaces.setStatus(id, status),
      emit: vi.fn(),
      notifications: {
        turnDone: vi.fn(),
      } as unknown as AppContext['notifications'],
    });
    harness.register(
      new MockHarness({
        defaultDelayMs: 0,
        script: () => [
          { event: { kind: 'text', delta: 'streaming' }, delayMs: 30000 },
        ],
      }),
    );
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
          git,
          process: runs,
          harness,
          notifications: { acknowledge },
          metaHarness: { assertWorkspaceAvailable: vi.fn() },
        } as unknown as AppContext,
        vi.fn(),
      ),
    });
    let token: string;
    const { handle, spy } = fixtureSocket(() => token);
    try {
      const repo = join(home, 'repo');
      await execa('git', ['init', '-b', 'main', repo]);
      writeFileSync(join(repo, 'tracked'), 'original');
      await execa('git', ['-C', repo, 'add', 'tracked']);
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
      const clientId = await pair(
        scenario === 'setup'
          ? ['workspace', 'setup']
          : ['workspace', 'archive', 'observe', 'setup'],
      );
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

      if (scenario !== 'setup') {
        const transport = scenario === 'archive-cli' ? 'cli' : 'mcp';
        const config = { scripts: { setup: 'echo prepared >> marker' } };
        await stored.save(projectId, config);
        writeFileSync(join(repo, '.git', 'info', 'exclude'), 'marker\n');
        const { workspaceId } = await submit(transport, 'original');
        const path = (await workspaces.get(workspaceId))!.worktreePath!;
        let requestId = 'archive-original';
        const command = async (...args: string[]) => {
          const { stdout } = await execa(
            cli!,
            ['--no-start', '--json', '--request-id', requestId, ...args],
            { env, extendEnv: false, reject: false },
          );
          return JSON.parse(stdout);
        };
        const archive = async (target = workspaceId) => {
          if (transport === 'cli') {
            const reply = await command(
              'workspace',
              'archive',
              target,
              '--project',
              projectId,
            );
            return reply.ok ? reply.data : reply;
          }
          return (
            await client.callTool({
              name: 'archive_workspace',
              arguments: { projectId, workspaceId: target, requestId },
            })
          ).structuredContent;
        };
        const conflict = { error: { code: 'conflict' } };
        const poll = async (status: string, target = workspaceId) => {
          const page =
            transport === 'cli'
              ? (await command('operation', 'watch', '--operation', requestId))
                  .data
              : (
                  await client.callTool({
                    name: 'get_operation',
                    arguments: { operationId: requestId },
                  })
                ).structuredContent;
          expect(page).toMatchObject({
            done: true,
            events: [{ workspaceId: target, operationId: requestId, status }],
          });
        };
        approve.mockClear();
        writeFileSync(join(path, 'tracked'), 'changed');
        expect(await archive()).toMatchObject(conflict);
        await poll('failed');
        writeFileSync(join(path, 'tracked'), 'original');
        const extra = join(path, 'extra');
        writeFileSync(extra, 'untracked');
        expect(await archive()).toMatchObject(conflict);
        rmSync(extra);
        let finish!: (code: number | null) => void;
        const exited = new Promise<number | null>((resolve) => {
          finish = resolve;
        });
        await runs.start(
          { workspaceId, cwd: path, name: 'fixture', command: 'sleep 1' },
          { onLog: vi.fn(), onExit: finish },
        );
        expect(await archive()).toMatchObject(conflict);
        expect(runs.listRunning(workspaceId)).toHaveLength(1);
        expect(await exited).toBe(0);
        const startTurn = async () => {
          let started!: () => void;
          const streaming = new Promise<void>((resolve) => {
            started = resolve;
          });
          await harness.startTurn(
            workspaceId,
            {
              workspaceDir: path,
              prompt: 'fixture',
              attachments: [],
              mcpConfig: [],
              permissionPolicy: {},
            },
            {
              push: (event) => {
                if (event.kind === 'text') started();
              },
              end: vi.fn(),
              error: vi.fn(),
            },
            'claude_code',
          );
          await streaming;
          await workspaces.setStatus(workspaceId, 'idle');
          expect(harness.isActive(workspaceId)).toBe(true);
          expect((await workspaces.get(workspaceId))?.status).toBe('idle');
        };
        const finishTurn = async () => {
          await harness.interrupt(workspaceId);
          await vi.waitFor(async () =>
            expect((await workspaces.get(workspaceId))?.status).toBe(
              'needs_attention',
            ),
          );
          await workspaces.setStatus(workspaceId, 'idle');
        };
        await startTurn();
        try {
          expect(await archive()).toMatchObject(conflict);
          expect(harness.isActive(workspaceId)).toBe(true);
        } finally {
          await finishTurn();
        }
        const child = {
          id: 'observed',
          workspaceId,
          kind: 'run' as const,
          stop: vi.fn(async () => {}),
        };
        registry.register(child);
        expect(await archive()).toMatchObject(conflict);
        expect(child.stop).not.toHaveBeenCalled();
        registry.unregister(child.id);
        let release!: () => void;
        registry.register({
          ...child,
          stop: () =>
            new Promise<void>((resolve) => {
              release = resolve;
            }),
        });
        const stopping = registry.stop(child.id);
        try {
          expect(await archive()).toMatchObject(conflict);
        } finally {
          release();
          await stopping;
        }
        expect(await archive()).toMatchObject(conflict);
        registry.unregister(child.id);
        await stored.save(projectId, {
          scripts: { archive: 'echo unsafe >> marker' },
        });
        expect(await archive()).toMatchObject(conflict);
        await stored.save(projectId, config);
        expect(approve).not.toHaveBeenCalled();
        approve.mockResolvedValueOnce(false);
        expect(await archive()).toMatchObject({ error: { code: 'denied' } });
        const preview = approve.mock.calls[0]![0];
        for (const field of [
          projectId,
          workspaceId,
          'Checkout: KEEP',
          'Changed files: 0',
          'Archive script: none',
          'Observed running processes: 0',
        ])
          expect(preview).toContain(field);
        approve.mockImplementationOnce(async () => {
          writeFileSync(extra, 'stale');
          return true;
        });
        expect(await archive()).toMatchObject(conflict);
        rmSync(extra);
        approve.mockImplementationOnce(async () => {
          registry.register(child);
          return true;
        });
        expect(await archive()).toMatchObject(conflict);
        registry.unregister(child.id);
        approve.mockImplementationOnce(async () => {
          await startTurn();
          return true;
        });
        try {
          expect(await archive()).toMatchObject(conflict);
          expect(harness.isActive(workspaceId)).toBe(true);
        } finally {
          await finishTurn();
        }
        expect((await workspaces.get(workspaceId))?.status).toBe('idle');
        const now = Date.now();
        const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
        try {
          approve.mockImplementationOnce(async () => {
            clock.mockReturnValue(now + 60000);
            return true;
          });
          expect(await archive()).toMatchObject(conflict);
        } finally {
          clock.mockRestore();
        }
        // Same path, branch, HEAD and contents, but a different root inode.
        approve.mockImplementationOnce(async () => {
          renameSync(path, path + '-saved');
          mkdirSync(path);
          for (const file of ['tracked', '.git', 'marker'])
            writeFileSync(
              join(path, file),
              readFileSync(join(path + '-saved', file)),
            );
          return true;
        });
        expect(await archive()).toMatchObject(conflict);
        renameSync(path, path + '-substitute');
        renameSync(path + '-saved', path);
        const result = await archive();
        expect(result).toMatchObject({ workspaceId, status: 'archived' });
        await poll('archived');
        approve.mockClear();
        expect(await archive()).toEqual(result);
        expect(await archive('different')).toMatchObject(conflict);
        expect(approve).not.toHaveBeenCalled();
        expect((await workspaces.get(workspaceId))?.worktreePath).toBe(path);
        expect(stop).not.toHaveBeenCalled();
        expect(child.stop).not.toHaveBeenCalled();
        const replacement = await submit(transport, 'replacement');
        const next = (await workspaces.get(replacement.workspaceId))!
          .worktreePath!;
        expect(next).not.toBe(path);
        for (const dir of [path, next])
          expect(readFileSync(join(dir, 'marker'), 'utf8')).toBe('prepared\n');
        expect(runner).toHaveBeenCalledTimes(2);

        // Lose confirmation after the real DB write. Neither client may retry it.
        requestId = 'archive-uncertain';
        acknowledge.mockImplementationOnce(() => {
          throw new Error('lost completion');
        });
        expect(await archive(replacement.workspaceId)).toMatchObject({
          error: { code: 'outcome_unknown' },
        });
        await poll('outcome_unknown', replacement.workspaceId);
        expect(await archive(replacement.workspaceId)).toMatchObject({
          error: { code: 'outcome_unknown' },
        });
        expect(acknowledge).toHaveBeenCalledTimes(2);
        expect((await workspaces.get(replacement.workspaceId))?.status).toBe(
          'archived',
        );
        expect(stop).not.toHaveBeenCalled();
        return;
      }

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
