import { DevShellPtyRegistry } from './devShellPty';
import { DevShellWorkspaceSession } from './devShellWorkspace';
import { DevShellWorkspaceReview } from './devShellWorkspaceReview';
import { DevShellAnalytics } from './devShellAnalytics';
import { execa } from 'execa';
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  mkdtemp,
  mkdir,
  link,
  symlink,
  rename,
  unlink,
  readFile,
  writeFile,
  realpath,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeTestDirectory } from '../test-utils';
import { DiffService } from '../diff';
import { GitService } from '../git';
import { openDb } from '../db';
import { DiffCommentsRepo } from '../db/repos/comments';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { ProjectsRepo } from '../db/repos/projects';
import { ObservabilityAnalyticsRepo } from '../db/repos/observabilityAnalytics';
import type { GitWorkingState } from '@shared/git';
import { registerIpc } from '../ipc/register';
import type { AppContext } from '../context';

const handlers = vi.hoisted(
  () => new Map<string, (event: unknown, arg: unknown) => Promise<unknown>>(),
);
vi.mock('electron', () => ({
  app: {
    getName: () => 'test',
    getVersion: () => '0.0.0',
    getPath: () => '/tmp',
    isPackaged: false,
  },
  ipcMain: {
    handle: (
      name: string,
      fn: (event: unknown, arg: unknown) => Promise<unknown>,
    ) => handlers.set(name, fn),
    on: vi.fn(),
    removeHandler: vi.fn(),
    removeAllListeners: vi.fn(),
  },
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
  dialog: {},
  MessageChannelMain: class {},
  clipboard: {},
  nativeImage: {},
  shell: {},
}));

const workspaceId = 'dev-workspace';
const branch = 'feature/tauri-dev-shell';

const file = { workspaceId, path: 'README.md' };
const list = { workspaceId, path: '' };
const preview = { ...file, area: 'unstaged' };
const temporary: string[] = [];
let ticket = 0;
let session: DevShellWorkspaceReview;
const read = (route: string, arg: unknown, feed = 1) =>
  session.request(route, { arg, feed, ticket: ++ticket });
async function fixture(changed: boolean) {
  // Keep the OS spelling for the cleanup helper; the launcher requires real paths.
  const temp = await mkdtemp(join(tmpdir(), 'harness-tauri-dev-shell-'));
  temporary.push(temp);
  const root = await realpath(temp);
  for (const folder of [
    'control',
    'repository',
    'managed-worktrees',
    'runtime-profile',
  ])
    await mkdir(join(root, folder), { mode: 0o700 });
  for (const slot of [
    '.tauri-agents-a',
    '.tauri-agents-b',
    '.tauri-environment-a',
    '.tauri-environment-b',
    '.tauri-integrations-a',
    '.tauri-integrations-b',
  ])
    await writeFile(join(root, 'runtime-profile', slot), '', {
      mode: 0o600,
      flag: 'wx',
    });
  const repo = join(root, 'repository');
  const worktree = join(root, 'managed-worktrees', 'development');
  const git = (...args: string[]) =>
    execa('/usr/bin/git', args, {
      cwd: repo,
      extendEnv: false,
      env: {
        PATH: '/usr/bin:/bin',
        HOME: root,
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_TEMPLATE_DIR: '',
        GIT_ALLOW_PROTOCOL: '',
        GIT_TERMINAL_PROMPT: '0',
      },
    });
  await git('init', '-b', 'main');
  await git('config', 'user.email', 'tauri-dev-shell@example.invalid');
  await git('config', 'user.name', 'Harness Tauri Development');
  const base = '# Disposable Tauri development workspace\n';
  await writeFile(join(repo, file.path), base, { mode: 0o600 });
  await git('add', file.path);
  await git('commit', '-m', 'Seed disposable Tauri workspace');
  await git('worktree', 'add', '-b', branch, worktree);
  const path = join(worktree, file.path);
  if (changed) await writeFile(path, base + '\nTracked comparison edit.\n');
  return { root, repo, worktree, path };
}
async function launch(changed = true) {
  const checkout = await fixture(changed);
  const { root, worktree } = checkout;
  const { prepareWorkspaceReview } = await vi.importActual<{
    prepareWorkspaceReview(root: string): Promise<string>;
  }>('../../../scripts/tauri-dev-shell-workspace-review.mjs');
  const digest = await prepareWorkspaceReview(root);
  const guard = {
    withReviewWorkspace: async <T>(
      id: string,
      use: (path: string, verify: () => Promise<void>) => Promise<T>,
    ) => {
      expect(id).toBe(workspaceId);
      return use(worktree, async () => {});
    },
  };
  session = new DevShellWorkspaceReview(root, digest, guard);
  return { ...checkout, digest, guard, prepareWorkspaceReview };
}
describe.runIf(process.platform === 'darwin' && process.arch === 'arm64')(
  'ordinary disposable checkout',
  () => {
    afterEach(() => {
      session?.close();
      ticket = 0;
      vi.unstubAllEnvs();
      handlers.clear();
      for (const root of temporary.splice(0)) removeTestDirectory(root);
    });
    it.each([false, true])(
      'matches Electron IPC on an independent checkout, changed=%s',
      async (changed) => {
        const sealed = await launch(changed);
        const { root, repo, worktree } = await fixture(changed);
        const db = openDb(join(root, 'reference.db'));
        const project = await new ProjectsRepo(db).create({
          name: 'Reference',
          originUrl: '',
          defaultBranch: 'main',
          repoPath: repo,
        });
        const workspace = await new WorkspacesRepo(db).create({
          name: 'Review',
          projectId: project.id,
          baseBranch: 'main',
          branch,
          worktreePath: worktree,
          harness: 'codex',
          status: 'idle',
        });
        const git = new GitService();
        const electron = new DiffService({
          git,
          getWorkspace: async () => workspace,
          comments: new DiffCommentsRepo(db),
          emit: vi.fn(),
        });
        vi.spyOn(electron, 'watch').mockReturnValue({ stop: vi.fn() });
        // Constrain the reference gitExeca calls to the same machine-local inputs.
        vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null');
        vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
        vi.stubEnv('GIT_OPTIONAL_LOCKS', '0');
        vi.stubEnv('GIT_ALLOW_PROTOCOL', '');
        vi.stubEnv('GIT_TERMINAL_PROMPT', '0');
        try {
          registerIpc({
            git,
            diff: electron,
            workspaces: { get: async () => workspace },
          } as unknown as AppContext);
          const invoke = (channel: string, arg: unknown) =>
            handlers.get(channel)!({ sender: {} }, arg);
          const state = (await invoke('git:workingChanges', {
            workspaceId,
          })) as GitWorkingState;
          const entries = (await invoke('workspace:listDirectory', list)) as {
            name: string;
          }[];
          expect(entries.map((e) => e.name).sort()).toEqual([
            '.git',
            'README.md',
          ]);
          expect(await read('workspace:listDirectory', list)).toStrictEqual(
            entries.filter((e) => e.name !== '.git'),
          );
          expect(
            await read('git:workingChanges', { workspaceId }),
          ).toStrictEqual(state);
          expect(state.unstaged).toHaveLength(changed ? 1 : 0);
          expect(await read('workspace:readFile', file)).toStrictEqual(
            await invoke('workspace:readFile', file),
          );
          if (changed)
            expect(await read('git:fileChange', preview)).toStrictEqual(
              await invoke('git:fileChange', preview),
            );
          else await expect(read('git:fileChange', preview)).rejects.toThrow();
          expect(await readFile(sealed.path)).toEqual(
            await readFile(join(worktree, file.path)),
          );
        } finally {
          electron.stopAll();
          await db.destroy();
        }
      },
      30000,
    );
    it('binds each selection to the current list and feed and revokes it on close', async () => {
      await launch();
      await expect(read('workspace:readFile', file)).rejects.toThrow();
      await expect(read('git:fileChange', preview)).rejects.toThrow();
      await read('workspace:listDirectory', list);
      await read('git:workingChanges', { workspaceId });
      await expect(
        session.request('git:fileChange', { feed: 1, ticket, arg: preview }),
      ).rejects.toThrow();
      await expect(
        read('git:fileChange', { ...preview, area: 'staged' }),
      ).rejects.toThrow();
      for (const path of [
        '.git',
        'README.MD',
        '../README.md',
        './README.md',
        'README.md\0',
        '/README.md',
        'a\\README.md',
      ])
        await expect(
          read('workspace:readFile', { workspaceId, path }),
        ).rejects.toThrow();
      await expect(read('workspace:readFile', file, 2)).rejects.toThrow();
      await read('workspace:listDirectory', list, 2);
      await expect(read('workspace:readFile', file, 1)).rejects.toThrow();
      session.close();
      await expect(read('workspace:listDirectory', list, 3)).rejects.toThrow();
    }, 15000);
    async function withRegistration(
      use: (registration: {
        db: ReturnType<typeof openDb>;
        projects: ProjectsRepo;
        workspaces: WorkspacesRepo;
        root: string;
        repo: string;
        worktree: string;
        projectId: string;
      }) => Promise<void>,
    ) {
      const { root, repo, worktree, digest } = await launch();
      const lifecycleJournalRoot = join(root, 'control', 'lifecycle-journal');
      await mkdir(lifecycleJournalRoot, { mode: 0o700 });
      const db = openDb(join(root, 'runtime-profile', 'app.db'));
      const projects = new ProjectsRepo(db);
      const workspaces = new WorkspacesRepo(db);
      const projectId = 'dev-project';
      let workspace: DevShellWorkspaceSession | undefined;
      try {
        const project = await projects.create({
          name: 'Tauri Development',
          originUrl: 'https://invalid.example/dev-shell.git',
          defaultBranch: 'main',
          repoPath: repo,
        });
        await db
          .updateTable('projects')
          .set({ id: projectId, created_at: 100 })
          .where('id', '=', project.id)
          .execute();
        const seed = await workspaces.create({
          projectId,
          name: 'Development',
          baseBranch: 'main',
          branch,
          worktreePath: worktree,
          status: 'idle',
          harness: 'codex',
          sourceKind: 'branch',
          sourceRef: branch,
        });
        await db
          .updateTable('workspaces')
          .set({ id: workspaceId, created_at: 200 })
          .where('id', '=', seed.id)
          .execute();
        workspace = await DevShellWorkspaceSession.open({
          authority: {
            runtimeProfileRoot: join(root, 'runtime-profile'),
            repositoryRoot: repo,
            managedWorktreeRoot: join(root, 'managed-worktrees'),
            lifecycleJournalRoot,
            gitExecutable: '/usr/bin/git',
            projectId,
            initialWorkspaceId: workspaceId,
          },
          projects,
          workspaces,
          ptys: new DevShellPtyRegistry(new Map(), { spawn: vi.fn() }),
          emit: vi.fn(),
        });
        session.close();
        session = new DevShellWorkspaceReview(root, digest, workspace);
        await use({
          db,
          projects,
          workspaces,
          root,
          repo,
          worktree,
          projectId,
        });
      } finally {
        await workspace?.close();
        await db.destroy();
      }
    }

    it.each([
      ['projects', 100, 'before'],
      ['projects', 100, 'during'],
      ['workspaces', 200, 'before'],
      ['workspaces', 200, 'during'],
    ] as const)(
      'denies analytics if %s.created_at (%i) changes %s a read',
      async (table, createdAt, phase) => {
        await withRegistration(async ({ db, projectId }) => {
          const analytics = new DevShellAnalytics(session);
          const epoch = Date.UTC(2026, 1, 14);
          const deliver = vi.fn();
          const repo = ObservabilityAnalyticsRepo.prototype;
          const dashboard = repo.dashboard;
          const query = vi.spyOn(repo, 'dashboard');
          const setTime = (value: number) =>
            db
              .updateTable(table)
              .set({ created_at: value })
              .where('id', '=', table === 'projects' ? projectId : workspaceId)
              .execute();
          try {
            await read('workspace:listDirectory', list);
            await read('git:workingChanges', { workspaceId });
            for (const scope of [
              { kind: 'all' },
              { kind: 'workspace', workspaceId },
            ]) {
              const request = (ticket: number) =>
                analytics
                  .request(
                    {
                      epoch,
                      feed: 1,
                      ticket,
                      arg: {
                        scope,
                        startAt: epoch,
                        endAt: epoch + 1,
                        comparison:
                          scope.kind === 'all' ? 'previous_period' : 'none',
                      },
                    },
                    deliver,
                  )
                  .then(() => 'delivered');
              await expect(request(1)).resolves.toBe('delivered');
              deliver.mockClear();
              query.mockClear();
              if (phase === 'before') await setTime(createdAt + 1);
              else
                query.mockImplementationOnce(async function (
                  this: ObservabilityAnalyticsRepo,
                  arg,
                ) {
                  const result = await dashboard.call(this, arg);
                  await setTime(createdAt + 1);
                  return result;
                });
              await expect(request(2)).rejects.toMatchObject({
                code: 'conflict',
              });
              expect(query).toHaveBeenCalledTimes(phase === 'before' ? 0 : 1);
              expect(deliver).not.toHaveBeenCalled();
              // Analytics denial must leave both Tauri 35 preview leases intact.
              await read('workspace:readFile', file);
              await read('git:fileChange', preview);
              await setTime(createdAt);
            }
          } finally {
            query.mockRestore();
            await analytics.close();
          }
        });
      },
      15000,
    );
    it('checks the registered SQLite workspace without changing Git or database state', async () => {
      await withRegistration(
        async ({ projects, workspaces, root, repo, worktree, projectId }) => {
          const snapshot = async () =>
            Promise.all([
              projects.getById(projectId),
              workspaces.getById(workspaceId),
              readFile(join(repo, '.git/worktrees/development/index')),
              readFile(join(repo, '.git/refs/heads', branch)),
              readFile(join(worktree, file.path)),
            ]);
          const before = await snapshot();
          await read('workspace:listDirectory', list);
          await read('workspace:readFile', file);
          await read('git:workingChanges', { workspaceId });
          await read('git:fileChange', preview);
          expect(await snapshot()).toStrictEqual(before);
          await workspaces.update(workspaceId, { branch: 'unexpected' });
          await expect(read('git:fileChange', preview)).rejects.toMatchObject({
            code: 'conflict',
          });
          await workspaces.update(workspaceId, {
            branch,
            status: 'archived',
            archivedAt: Date.now(),
            worktreePath: null,
          });
          await expect(
            read('workspace:listDirectory', list),
          ).rejects.toMatchObject({ code: 'conflict' });
          await workspaces.update(workspaceId, {
            status: 'idle',
            archivedAt: null,
            worktreePath: worktree,
          });
          await rename(worktree, join(root, 'prior-checkout'));
          await mkdir(worktree);
          await expect(
            read('workspace:listDirectory', list),
          ).rejects.toMatchObject({ code: 'conflict' });
        },
      );
    }, 15000);
    it('ignores ambient Git configuration and catches a change across the final ownership check', async () => {
      vi.stubEnv('GIT_CONFIG_COUNT', '1');
      vi.stubEnv('GIT_CONFIG_KEY_0', 'core.bare');
      vi.stubEnv('GIT_CONFIG_VALUE_0', 'true');
      vi.stubEnv('GIT_DIR', '/invalid');
      const { root, digest, path, worktree } = await launch();
      session.close();
      session = new DevShellWorkspaceReview(root, digest, {
        withReviewWorkspace: (_id, use) =>
          use(worktree, async () => {
            await rename(path, join(root, 'prior-readme'));
            await writeFile(path, 'swapped');
          }),
      });
      await expect(read('workspace:listDirectory', list)).rejects.toMatchObject(
        { code: 'conflict' },
      );
    }, 15000);
    it('holds the exact index identity in the workflow seal across launcher handoff', async () => {
      const { root, repo } = await fixture(false);
      const { workspaceReviewSeal, prepareWorkspaceReview } =
        await vi.importActual<{
          workspaceReviewSeal(root: string): string;
          prepareWorkspaceReview(root: string): Promise<string>;
        }>('../../../scripts/tauri-dev-shell-workspace-review.mjs');
      const before = workspaceReviewSeal(root);
      expect(before).toMatch(/^[0-9a-f]{64}$/u);
      await prepareWorkspaceReview(root);
      expect(workspaceReviewSeal(root)).toEqual(before);
      const index = join(repo, '.git/worktrees/development/index');
      const prior = join(root, 'old-index');
      await rename(index, prior);
      await writeFile(index, await readFile(prior));
      expect(workspaceReviewSeal(root)).not.toEqual(before);
    }, 15000);
    it.each([
      'extra file',
      'restored directory names',
      'symlinked parent',
      'config',
      'index',
      'another checkout',
      'marker replacement',
      'symlink',
      'hardlink',
      'same bytes replacement',
      'content',
      'marker',
    ])(
      'rejects %s drift at selection, refresh and restart',
      async (kind) => {
        const { path, worktree, root, digest, guard, prepareWorkspaceReview } =
          await launch();
        await expect(prepareWorkspaceReview(root)).rejects.toThrow();
        await read('workspace:listDirectory', list);
        await read('git:workingChanges', { workspaceId });
        const copy = join(root, 'copy');
        if (kind === 'restored directory names') {
          const transient = join(worktree, 'transient');
          await writeFile(transient, '');
          await unlink(transient);
        }
        if (kind === 'symlinked parent') {
          const parent = join(root, 'managed-worktrees');
          await rename(parent, copy);
          await symlink(copy, parent);
        }
        if (kind === 'config')
          await writeFile(join(root, 'repository/.git/config'), '[unexpected]');
        if (kind === 'another checkout')
          await mkdir(join(root, 'managed-worktrees', 'other'));
        if (kind === 'index' || kind === 'marker replacement') {
          const target = join(
            root,
            kind === 'index'
              ? 'repository/.git/worktrees/development/index'
              : 'control/workspace-review.json',
          );
          await rename(target, copy);
          await writeFile(target, await readFile(copy), { mode: 0o600 });
        }
        if (kind === 'extra file')
          await writeFile(join(worktree, 'other'), 'extra');
        if (kind === 'hardlink') await link(path, copy);
        if (kind === 'content') await writeFile(path, 'mutated');
        if (kind === 'marker')
          await writeFile(join(root, 'control', 'workspace-review.json'), '{}');
        if (kind === 'symlink' || kind === 'same bytes replacement') {
          await rename(path, copy);
          if (kind === 'symlink') await symlink(copy, path);
          else await writeFile(path, await readFile(copy));
        }
        await expect(read('workspace:readFile', file)).rejects.toThrow();
        await expect(read('git:fileChange', preview)).rejects.toThrow();
        await expect(read('workspace:listDirectory', list)).rejects.toThrow();
        session.close();
        session = new DevShellWorkspaceReview(root, digest, guard);
        await expect(
          read('git:workingChanges', { workspaceId }),
        ).rejects.toThrow();
      },
      15000,
    );
  },
);
it
  .runIf(process.platform === 'darwin' && process.arch === 'arm64')
  .each([
    'bad utf8',
    'NUL',
    'too large',
    'unexpected content',
    'link',
    'unknown directory',
    'directory link',
    'entry limit',
  ])(
  'refuses %s before launcher handoff',
  async (kind) => {
    try {
      const { path, root } = await fixture(false);
      const { prepareWorkspaceReview } = await vi.importActual<{
        prepareWorkspaceReview(root: string): Promise<string>;
      }>('../../../scripts/tauri-dev-shell-workspace-review.mjs');
      if (kind === 'link') await link(path, join(root, 'linked'));
      else if (kind === 'unknown directory')
        await mkdir(join(root, 'repository/.git/other'));
      else if (kind === 'directory link') {
        const directory = join(root, 'repository/.git/objects/info');
        const original = join(root, 'original');
        await rename(directory, original);
        await symlink(original, directory);
      } else if (kind === 'entry limit') {
        for (let i = 0; i < 129; i++)
          await mkdir(
            join(
              root,
              'repository/.git/objects',
              i.toString(16).padStart(2, '0'),
            ),
            { recursive: true },
          );
      } else
        await writeFile(
          path,
          kind === 'bad utf8'
            ? Buffer.from([255])
            : kind === 'NUL'
              ? '\0'
              : kind === 'too large'
                ? 'x'.repeat(65537)
                : 'untracked canary',
        );
      await expect(prepareWorkspaceReview(root)).rejects.toThrow(
        'workspace-review-unavailable',
      );
      await expect(
        readFile(join(root, 'control', 'workspace-review.json')),
      ).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      for (const root of temporary.splice(0)) removeTestDirectory(root);
    }
  },
  15000,
);
