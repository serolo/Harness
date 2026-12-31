import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { execa } from 'execa';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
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
    // Debug clients bypass Keychain. Authenticate only at the disposable socket.
    const listen = socket.listen;
    let token: string;
    let handle!: Parameters<typeof listen>[1];
    const spy = vi
      .spyOn(socket, 'listen')
      .mockImplementation((dir, handler) => {
        handle = handler;
        return listen(dir, (frame, active, progress) =>
          handler({ ...(frame as object), token }, active, progress),
        );
      });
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
        )) as { data: { token: string } };
        token = reply.data.token;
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
      await pair(['workspace', 'setup']);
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
          const create = async () => {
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
            expect(result.isError, JSON.stringify(result.content)).not.toBe(
              true,
            );
            return creation.parse(result.structuredContent);
          };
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
