import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { execa } from 'execa';
import {
  promises as fs,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  renameSync,
} from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

import type { AppContext } from '../context';
import { openDb } from '../db';
import { ProjectSettingsRepo } from '../db/repos/projectSettings';
import { ProjectsRepo } from '../db/repos/projects';
import { WorkspacesRepo } from '../db/repos/workspaces';
import * as git from '../git';
import { setSetting } from '../settings/write';
import { terminalActionsForScripts } from '../ipc/terminalActions';
import { setUserDataRoot } from '../paths';
import * as ptyCommand from '../process/pty-command';
import { ProcessRegistry, ProcessRunner } from '../process';
import { PtyService } from '../pty';
import * as settingsStore from '../settings/projectStore';
import { WorkspaceManager } from '../workspace';
import { decideApproval } from './grantPolicy';
import { scriptMethods } from './scriptProtocol';
import { controlScripts } from './scripts';
import { createControlServer } from './server';
import * as socket from './socket';

// Force the same rejected spawn that selects the real Git PTY transport.
const fallback = vi.hoisted(() => ({
  enabled: false,
  finalOnly: false,
  heads: 0,
}));
vi.mock('execa', async (original) => {
  const actual = await original<{ execa: typeof execa }>();
  return {
    ...actual,
    execa: new Proxy(actual.execa, {
      apply(target, self, args) {
        if (
          fallback.enabled &&
          args[0] === 'git' &&
          (!fallback.finalOnly ||
            (args[1].includes('--abbrev-ref') && ++fallback.heads === 6))
        ) {
          return Promise.reject(
            Object.assign(new Error('fixture EBADF'), { code: 'EBADF' }),
          );
        }
        return Reflect.apply(target, self, args);
      },
    }),
  };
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

it('requires explicit scoped consent and rejects caller launch options', () => {
  const effects = { projectId: 'p' };
  const grant = {
    projectIds: ['p'],
    scopes: ['scripts'],
    expiresAt: Date.now() + 60000,
  };
  expect(decideApproval(grant, 'script.start', effects)).toBe('ask');
  expect(decideApproval(grant, 'script.start', { projectId: 'other' })).toBe(
    'deny',
  );
  expect(
    decideApproval({ ...grant, scopes: ['metadata'] }, 'script.start', effects),
  ).toBe('deny');
  for (const field of ['command', 'cwd', 'env', 'input'])
    expect(
      scriptMethods['script.start'].safeParse({
        ...effects,
        workspaceId: 'w',
        actionId: 'custom:0:test',
        [field]: 'override',
      }).success,
    ).toBe(false);
});

const cli = process.env.HARNESS_TEST_CLI;
it
  .runIf(cli && process.platform === 'darwin')
  .each([
    'approval and execution',
    'lifecycle',
    'line endings',
    'final admission',
    'partial launch',
    'linked project',
    'private IDs',
    'slow checkout',
    'copied pointer',
    'swapped owner',
    'late switch',
    'fallback checkout',
    'fallback timeout',
    'fallback oversized',
    'fallback malformed',
    'late database edit',
    'late local edit',
    'obsolete member',
    'large catalog',
    'NUL aliases',
    'settings FIFO',
    'stalled settings',
    'stalled target',
  ])(
  'compiled saved action control — %s',
  async (scenario) => {
    const home = mkdtempSync('/tmp/h2-');
    setUserDataRoot(home);
    const db = openDb(join(home, 'test.db'));
    const projects = new ProjectsRepo(db);
    const stored = new ProjectSettingsRepo(db);
    const rows = new WorkspacesRepo(db);
    const workspaces = new WorkspaceManager({
      repos: { projects, workspaces: rows },
    } as ConstructorParameters<typeof WorkspaceManager>[0]);
    const registry = new ProcessRegistry();
    const pty = new PtyService(registry);
    const runner = new ProcessRunner(registry, async () => {});
    const approve = vi.fn(async (_message: string) => true);
    const server = createControlServer({
      dir: join(home, '.harness', 'control'),
      approve,
      projects: async () => ({ projects: [] }),
      scripts: controlScripts({
        db,
        workspaces,
        pty,
        process: runner,
      } as AppContext),
    });
    const client = new Client({ name: 'action-test', version: '1' });
    let token = '';
    const { handle, spy } = fixtureSocket(() => token);
    try {
      const cwd = join(home, 'repo');
      await execa('git', ['init', '-b', 'main', cwd]);
      await execa('git', [
        '-C',
        cwd,
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.com',
        'commit',
        '--allow-empty',
        '-m',
        'fixture',
      ]);
      const repoPath =
        scenario === 'linked project' ? join(home, 'linked') : cwd;
      if (repoPath !== cwd)
        await execa('git', [
          '-C',
          cwd,
          'worktree',
          'add',
          '-b',
          'linked',
          repoPath,
        ]);
      const { id: projectId } = await projects.create({
        name: 'fixture',
        originUrl: '',
        repoPath,
        defaultBranch: 'main',
      });
      let worktreePath = cwd;
      if (scenario === 'copied pointer' || scenario === 'swapped owner') {
        const owner = join(home, 'owner');
        await execa('git', [
          '-C',
          cwd,
          'worktree',
          'add',
          '-b',
          'owner',
          owner,
        ]);
        worktreePath = join(home, 'target');
        if (scenario === 'swapped owner')
          await execa('git', [
            '-C',
            cwd,
            'worktree',
            'add',
            '-b',
            'target',
            worktreePath,
          ]);
        else mkdirSync(worktreePath);
        await fs.copyFile(join(owner, '.git'), join(worktreePath, '.git'));
      }
      const row = {
        projectId,
        name: 'demo',
        branch: 'main',
        baseBranch: 'main',
        harness: 'claude_code',
        status: 'idle',
        worktreePath,
      } as const;
      const { id: workspaceId } = await rows.create(row);
      const command =
        'echo "$MARK $WORKSPACE_NAME $WORKSPACE_PATH" >> marker; sleep 1';
      const run = [
        { name: 'one', command, groups: ['dev'] },
        { name: 'two', command: 'echo two >> second; exit 7', groups: ['dev'] },
        { name: 'alias', command },
      ];
      const save = (MARK: string) =>
        stored.save(projectId, { scripts: { run }, env: { MARK } });
      await save('synthetic');
      await server.enable();
      const pair = async (scopes: string[]) => {
        const result = (await handle(
          {
            version: 1,
            requestId: 'pair',
            method: 'pair',
            params: {
              label: 'test',
              code: '123456',
              scopes,
              projectIds: [projectId],
              expiresIn: 3600,
            },
          },
          () => true,
          vi.fn(),
        )) as { data: { token: string; clientId: string } };
        token = result.data.token;
        return result.data.clientId;
      };
      await pair(['metadata']);
      const env = { HOME: home, HARNESS_TEST_FIXTURE: '2' };
      const cliCall = (id: string, op: string, ...args: string[]) =>
        execa(
          cli!,
          [
            '--no-start',
            '--json',
            '--request-id',
            id,
            'script',
            op,
            '--project',
            projectId,
            '--workspace',
            workspaceId,
            ...args,
          ],
          { env, extendEnv: false, reject: false },
        );
      const start = (id: string) =>
        cliCall(id, 'start', '--action', 'custom:0:one');
      const list = await cliCall('catalog', 'list');
      expect(JSON.parse(list.stdout).data.groups).toEqual([
        {
          actionId: 'group:dev',
          name: 'dev',
          members: ['custom:0:one', 'custom:0:two'],
        },
      ]);
      expect(list.stdout).not.toMatch(/synthetic|echo/);
      expect((await start('denied')).exitCode).not.toBe(0);
      const clientId = await pair(['metadata', 'scripts']);
      server.updateGrant({
        clientId,
        expectedRevision: 0,
        policy: { version: 1, mode: 'unattended', actions: [] },
      });
      expect((await start('unattended')).exitCode).not.toBe(0);
      server.updateGrant({
        clientId,
        expectedRevision: 1,
        policy: { version: 1, mode: 'ask', actions: [] },
      });
      await client.connect(
        new StdioClientTransport({ command: cli!, args: ['mcp'], env }),
      );
      const call = (name: string, args = {}) =>
        client.callTool({
          name,
          arguments: { projectId, workspaceId, ...args },
        });
      const launch = (requestId: string, actionId = 'group:dev') =>
        call('start_script', { requestId, actionId });
      if (scenario === 'NUL aliases') {
        approve.mockClear();
        await stored.save(projectId, {
          scripts: {
            run: run.map((a) => ({
              ...a,
              command: 'echo duplicate >> marker\0' + a.name,
            })),
          },
        });
        expect((await launch('nulgroup')).isError).toBe(true);
        expect((await start('nulsingle')).exitCode).not.toBe(0);
        expect(approve).not.toHaveBeenCalled();
        expect(registry.saved.size).toBe(0);
        return;
      }
      const local = join(repoPath, '.harness', 'settings.local.toml');
      if (scenario === 'settings FIFO') {
        approve.mockClear();
        await fs.mkdir(join(repoPath, '.harness'));
        await fs.writeFile(local, ' '.repeat(1024 * 1024 + 1));
        expect((await call('list_scripts')).isError).toBe(true);
        await fs.unlink(local);
        await execa('/usr/bin/mkfifo', [local]);
        expect((await call('list_scripts')).isError).toBe(true);
        expect((await start('fifo')).exitCode).not.toBe(0);
        expect(approve).not.toHaveBeenCalled();
        return;
      }
      if (scenario === 'stalled settings') {
        approve.mockClear();
        const releases: (() => void)[] = [];
        const lstat = fs.lstat;
        const pending = vi
          .spyOn(fs, 'lstat')
          .mockImplementation(async (path, options) => {
            if (path === local)
              await new Promise<void>((resolve) => {
                releases.push(resolve);
              });
            return lstat(path, options);
          });
        try {
          const stalled = start('settings-stall');
          await vi.waitFor(
            () =>
              expect(pending.mock.calls.some(([file]) => file === local)).toBe(
                true,
              ),
            { timeout: 2000 },
          );
          expect((await cliCall('responsive', 'executions')).exitCode).toBe(0);
          expect(JSON.parse((await stalled).stdout).error?.code).toBe(
            'conflict',
          );
          releases.shift()?.();
          const disconnected = await cliCall(
            'settings-disconnect',
            'start',
            '--action',
            'custom:0:one',
            '--timeout',
            '1',
          );
          expect(disconnected.exitCode).not.toBe(0);
          expect(releases).toHaveLength(1);
          releases.shift()?.();
          await new Promise((resolve) => setTimeout(resolve, 150));
          expect(approve).not.toHaveBeenCalled();
          expect(registry.saved.size).toBe(0);
        } finally {
          pending.mockRestore();
        }
        return;
      }
      if (scenario === 'copied pointer' || scenario === 'swapped owner') {
        approve.mockClear();
        expect((await start('foreign')).exitCode).not.toBe(0);
        expect(approve).not.toHaveBeenCalled();
        expect(registry.saved.size).toBe(0);
        return;
      }
      if (scenario === 'late database edit' || scenario === 'late local edit') {
        const invoke = git.gitExeca;
        let heads = 0;
        const spy = vi
          .spyOn(git, 'gitExeca')
          .mockImplementation((args, options) => {
            const child = invoke(args, options);
            // Each preview reads HEAD twice. Hold the final Git result until
            // a real save through a different settings instance has finished.
            if (!args.includes('--abbrev-ref') || ++heads !== 6) return child;
            const edit =
              scenario === 'late database edit'
                ? new ProjectSettingsRepo(db).save(projectId, {
                    scripts: { run: [] },
                  })
                : Promise.resolve(
                    setSetting({
                      projectDir: cwd,
                      layer: 'project-local',
                      keyPath: 'env',
                      value: { MARK: 'changed' },
                    }),
                  );
            return Object.assign(
              Promise.all([child, edit]).then(([result]) => result),
              child,
            );
          });
        try {
          expect((await start('late-settings')).exitCode).not.toBe(0);
          expect(heads).toBe(6);
          expect(registry.saved.size).toBe(0);
        } finally {
          spy.mockRestore();
        }
        return;
      }
      if (scenario === 'obsolete member') {
        await pty.spawn(
          {
            workspaceId,
            cwd,
            actionId: 'custom:0:one',
            actionName: 'one',
            actionCommand: 'sleep 2',
          },
          { push() {}, end() {}, error() {} },
        );
        approve.mockClear();
        expect((await launch('obsolete')).isError).toBe(true);
        expect(approve).not.toHaveBeenCalled();
        await vi.waitFor(() => expect(registry.list()).toHaveLength(0), {
          timeout: 4000,
        });
        expect(existsSync(join(cwd, 'second'))).toBe(false);
        return;
      }
      if (scenario === 'large catalog') {
        const many = Array.from({ length: 4000 }, (_, i) => ({
          name: 'member' + i,
          command: 'echo ' + i,
          groups: ['many'],
        }));
        await stored.save(projectId, { scripts: { run: many } });
        const result = JSON.parse((await cliCall('large', 'list')).stdout);
        expect(result.data.groups[0].members).toHaveLength(many.length);
        expect((await launch('large', 'group:many')).isError).toBe(true);
        return;
      }
      if (scenario.startsWith('fallback ')) {
        const ts = await import('typescript');
        const launcherPath = join(home, 'launcher.cjs');
        await fs.writeFile(
          launcherPath,
          ts.transpileModule(
            readFileSync('src/main/pty-command-launcher.ts', 'utf8'),
            {
              compilerOptions: {
                module: ts.ModuleKind.CommonJS,
                target: ts.ScriptTarget.ES2022,
              },
            },
          ).outputText,
        );
        const normal = scenario === 'fallback checkout';
        const mockGit = join(home, 'git');
        const realGit = (await execa('/usr/bin/which', ['git'])).stdout;
        const body =
          scenario === 'fallback timeout'
            ? 'exec /bin/sleep 6'
            : scenario === 'fallback oversized'
              ? '/usr/bin/head -c 1048577 /dev/zero >&2\nprintf "%s" "$("$REAL_GIT" "$@")"'
              : '"$REAL_GIT" "$@"\nprintf "\\n"';
        await fs.writeFile(mockGit, '#!/bin/sh\n' + body + '\n', {
          mode: 0o700,
        });
        const prepare = ptyCommand.preparePtyCommand;
        const captures: string[] = [];
        const spy = vi
          .spyOn(ptyCommand, 'preparePtyCommand')
          .mockImplementation((options) => {
            captures.push(options.privateDirectory);
            return prepare({
              ...options,
              launcherPath,
              env: normal
                ? options.env
                : {
                    ...options.env,
                    REAL_GIT: realGit,
                    PATH: home + ':' + process.env.PATH,
                  },
            });
          });
        fallback.enabled = true;
        fallback.finalOnly = !normal;
        fallback.heads = 0;
        try {
          const started = Date.now();
          const reply = await start('fallback');
          fallback.enabled = false;
          expect(captures.length).toBe(normal ? 12 : 1);
          if (!normal) {
            expect(Date.now() - started).toBeLessThan(5500);
            expect(JSON.parse(reply.stdout).error?.code).toBe('conflict');
            expect(registry.saved.size).toBe(0);
            expect((await start('fallback')).exitCode).toBe(0);
          } else expect(reply.exitCode).toBe(0);
          await vi.waitFor(
            () => expect(captures.some((path) => existsSync(path))).toBe(false),
            { timeout: 2500 },
          );
          await vi.waitFor(() => expect(registry.list()).toHaveLength(0), {
            timeout: 4000,
          });
          expect(registry.saved.size).toBe(1);
        } finally {
          fallback.enabled = false;
          spy.mockRestore();
        }
        return;
      }
      if (scenario === 'late switch') {
        const load = settingsStore.previewProjectSettings;
        let count = 0;
        const spy = vi
          .spyOn(settingsStore, 'previewProjectSettings')
          .mockImplementation(async (...args) => {
            const value = await load(...args);
            if (++count === 3)
              await execa('git', ['-C', cwd, 'switch', '-c', 'external']);
            return value;
          });
        try {
          expect((await start('late')).exitCode).not.toBe(0);
          expect(count).toBe(3);
          expect(registry.saved.size).toBe(0);
        } finally {
          spy.mockRestore();
        }
        return;
      }
      if (scenario === 'stalled target') {
        const lstat = fs.lstat;
        const pending = vi
          .spyOn(fs, 'lstat')
          .mockImplementation(async (path, options) => {
            if (path === cwd) return new Promise<never>(() => {});
            return lstat(path, options);
          });
        try {
          approve.mockClear();
          expect(JSON.parse((await start('stalled')).stdout).error?.code).toBe(
            'conflict',
          );
          expect(approve).not.toHaveBeenCalled();
        } finally {
          pending.mockRestore();
        }
        return;
      }
      if (scenario === 'linked project') {
        expect((await start('linked')).exitCode).toBe(0);
        await vi.waitFor(() => expect(registry.list()).toHaveLength(0), {
          timeout: 4000,
        });
        expect(readFileSync(join(cwd, 'marker'), 'utf8')).toBe(
          'synthetic demo ' + cwd + '\n',
        );
        await execa('git', ['init', '-b', 'main', join(home, 'other')]);
        renameSync(repoPath, repoPath + '-old');
        renameSync(join(home, 'other'), repoPath);
        expect((await start('unrelated')).exitCode).not.toBe(0);
        return;
      }
      if (scenario === 'private IDs') {
        const scripts = {
          run: [
            { name: 'legacy', command: 'exit 0' },
            { name: 'legacy', command: 'exit 1' },
          ],
        };
        await stored.save(projectId, { scripts });
        const action = terminalActionsForScripts({
          ...scripts,
          run_mode: 'single',
        })[0];
        await pty.spawn(
          {
            workspaceId,
            cwd,
            actionId: action.id,
            actionName: action.scriptName,
            actionCommand: action.command,
          },
          { push() {}, end() {}, error() {} },
        );
        await vi.waitFor(() => expect(registry.list()).toHaveLength(0));
        expect(registry.saved.size).toBe(1);
        expect((await call('list_scripts')).structuredContent).toMatchObject({
          actions: [],
        });
        expect(
          (await call('list_script_executions')).structuredContent,
        ).toEqual({ executions: [] });
        return;
      }
      if (scenario === 'slow checkout') {
        const other = join(home, 'other');
        mkdirSync(other);
        await rows.create({ ...row, name: 'other', worktreePath: other });
        let scans = 0;
        const stat = fs.stat;
        const pending = vi
          .spyOn(fs, 'stat')
          .mockImplementation(async (path, options) => {
            if (path === other && ++scans === 4)
              return new Promise<never>(() => {});
            if (path === other && scans === 3) {
              await new Promise<void>((resolve) => setImmediate(resolve));
              registry.actionGeneration++;
            }
            return stat(path, options);
          });
        try {
          expect((await start('racing')).exitCode).not.toBe(0);
          expect(scans).toBe(3);
          approve.mockClear();
          const timeout = await start('slow');
          expect(JSON.parse(timeout.stdout).error.code).toBe('conflict');
          expect(approve).not.toHaveBeenCalled();
          expect(registry.saved.size).toBe(0);
        } finally {
          pending.mockRestore();
        }
        return;
      }
      if (scenario === 'lifecycle' || scenario === 'line endings') {
        const lf = 'echo launch >> launches\nsleep 2';
        const crlf = lf.replace('\n', '\r\n');
        await stored.save(projectId, {
          scripts: {
            setup: lf,
            archive: lf,
            run: [
              {
                name: 'one',
                command: scenario === 'lifecycle' ? lf : crlf,
                groups: ['same'],
              },
              { name: 'other', command: lf, groups: ['same'] },
            ],
          },
        });
        approve.mockClear();
        if (scenario === 'lifecycle') {
          for (const actionId of ['lifecycle:setup', 'lifecycle:archive']) {
            await pty.spawn(
              { workspaceId, cwd, actionId, actionCommand: lf },
              { push() {}, end() {}, error() {} },
            );
            expect(
              (await call('list_script_executions')).structuredContent,
            ).toEqual({ executions: [] });
            expect((await launch(actionId, 'custom:0:one')).isError).toBe(true);
            await vi.waitFor(() => expect(registry.list()).toHaveLength(0), {
              timeout: 4000,
            });
          }
          expect(approve).not.toHaveBeenCalled();
          expect(readFileSync(join(cwd, 'launches'), 'utf8')).toBe(
            'launch\nlaunch\n',
          );
        } else {
          expect((await launch('duplicate', 'group:same')).isError).toBe(true);
          expect(approve).not.toHaveBeenCalled();
          expect((await start('first')).exitCode).toBe(0);
          expect(
            (await launch('duplicate-live', 'custom:0:other')).isError,
          ).toBe(true);
          expect(() =>
            registry.assertNoRemoteDuplicate(
              workspaceId,
              cwd,
              'other',
              lf + '\0suffix',
            ),
          ).toThrow();
          expect(() =>
            registry.assertNoRemoteDuplicate(workspaceId, cwd, 'other', lf),
          ).toThrow();
          await vi.waitFor(() => expect(registry.list()).toHaveLength(0), {
            timeout: 4000,
          });
        }
        return;
      }
      if (scenario === 'final admission') {
        const get = workspaces.get.bind(workspaces);
        let reads = 0;
        vi.spyOn(workspaces, 'get').mockImplementation(async (id) => {
          if (++reads === 3) registry.actionGeneration++;
          return get(id);
        });
        expect((await start('retry')).exitCode).not.toBe(0);
        expect(registry.saved.size).toBe(0);
        server.close();
        await server.enable();
        expect((await start('retry')).exitCode).toBe(0);
        await vi.waitFor(() => expect(registry.list()).toHaveLength(0), {
          timeout: 4000,
        });
        expect(registry.saved.size).toBe(1);
        return;
      }
      if (scenario === 'partial launch') {
        const spawn = await pty.prepareActions();
        vi.spyOn(pty, 'prepareActions').mockResolvedValueOnce((options) => {
          if (options.actionName === 'two') throw new Error('native failure');
          return spawn(options);
        });
        expect((await launch('partial')).isError).toBe(true);
        await vi.waitFor(() => expect(registry.list()).toHaveLength(0), {
          timeout: 4000,
        });
        server.close();
        await server.enable();
        expect(JSON.stringify(await launch('partial'))).toContain(
          'outcome_unknown',
        );
        expect(registry.saved.size).toBe(1);
        return;
      }
      expect((await call('list_scripts')).structuredContent).toMatchObject(
        JSON.parse(list.stdout).data,
      );
      approve.mockClear().mockResolvedValueOnce(false);
      expect((await start('single')).exitCode).not.toBe(0);
      expect(approve.mock.calls[0][0]).toContain('custom:0:one');
      expect(approve.mock.calls[0][0]).not.toMatch(/synthetic|echo/);
      approve.mockImplementationOnce(async () => {
        await save('changed');
        return true;
      });
      expect((await start('stale')).exitCode).not.toBe(0);
      await save('synthetic');
      approve.mockImplementationOnce(async () => {
        renameSync(cwd, cwd + '-old');
        mkdirSync(cwd);
        return true;
      });
      expect((await start('replaced')).exitCode).not.toBe(0);
      rmSync(cwd, { recursive: true });
      renameSync(cwd + '-old', cwd);
      approve.mockImplementationOnce(async () => {
        await execa('git', ['-C', cwd, 'switch', '-c', 'changed']);
        return true;
      });
      expect((await start('branch')).exitCode).not.toBe(0);
      await execa('git', ['-C', cwd, 'switch', 'main']);
      expect(registry.saved.size).toBe(0);
      const single = await start('single');
      expect(single.exitCode, single.stdout).toBe(0);
      expect((await start('single')).stdout).toBe(single.stdout);
      expect((await launch('single')).isError).toBe(true);
      expect((await launch('alias', 'custom:0:alias')).isError).toBe(true);
      expect(
        (await call('list_script_executions')).structuredContent,
      ).toMatchObject({ executions: [{ status: 'running', name: 'one' }] });
      await vi.waitFor(() => expect(registry.list()).toHaveLength(0), {
        timeout: 4000,
      });
      expect(readFileSync(join(cwd, 'marker'), 'utf8')).toBe(
        'synthetic demo ' + cwd + '\n',
      );
      const group = await launch('group');
      expect(group.isError, JSON.stringify(group.content)).not.toBe(true);
      expect(group.structuredContent).toMatchObject({
        executionIds: [expect.any(String), expect.any(String)],
      });
      await vi.waitFor(() => expect(registry.list()).toHaveLength(0), {
        timeout: 4000,
      });
      expect(
        JSON.parse((await cliCall('state', 'executions')).stdout).data
          .executions,
      ).toMatchObject([
        { status: 'exited' },
        { status: 'exited' },
        { status: 'failed', exitCode: 7 },
      ]);
      expect(readFileSync(join(cwd, 'second'), 'utf8')).toBe('two\n');
      let release!: (ok: boolean) => void;
      approve.mockClear().mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = resolve;
          }),
      );
      const pending = launch('disconnect', 'custom:0:one').catch(
        () => undefined,
      );
      await vi.waitFor(() => expect(approve).toHaveBeenCalledOnce());
      await client.close();
      release(true);
      await pending;
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(registry.saved.size).toBe(3);
      approve.mockImplementationOnce(async () => {
        server.updateGrant({
          clientId,
          expectedRevision: 2,
          policy: { version: 1, mode: 'custom', actions: [] },
        });
        return true;
      });
      expect((await start('revision')).exitCode).not.toBe(0);
      approve.mockImplementationOnce(async () => {
        await workspaces
          .update('missing', { name: 'other' })
          .catch(() => undefined);
        return true;
      });
      expect((await start('lifecycle')).exitCode).not.toBe(0);
      approve.mockClear().mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = resolve;
          }),
      );
      const timedOut = await cliCall(
        'timeout',
        'start',
        '--action',
        'custom:0:one',
        '--timeout',
        '1',
      );
      expect(approve).toHaveBeenCalledOnce();
      expect(timedOut.exitCode).not.toBe(0);
      release(true);
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(registry.saved.size).toBe(3);
      await rows.create({ ...row, name: 'shared' });
      expect((await start('shared')).exitCode).not.toBe(0);
      expect(existsSync(join(cwd, 'marker'))).toBe(true);
    } finally {
      await client.close();
      server.close();
      spy.mockRestore();
      await db.destroy();
      setUserDataRoot(undefined);
      rmSync(home, { recursive: true, force: true });
    }
  },
  20000,
);
