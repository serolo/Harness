import {
  mkdir,
  mkdtemp,
  realpath,
  writeFile,
  readFile,
  symlink,
  link,
  rename,
  appendFile,
} from 'node:fs/promises';
import { sql } from 'kysely';
import { tmpdir } from 'node:os';
import type * as FileSystem from 'node:fs';
import { opendirSync, renameSync, symlinkSync, unlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { join } from 'node:path';
import { execa } from 'execa';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDbAtPath } from '../db/openAtPath';
import { ProjectsRepo } from '../db/repos/projects';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { removeTestDirectory } from '../test-utils';
import { insertDevelopment } from './devShellOrdinaryChatSeed';
import { DevShellPtyRegistry } from './devShellPty';
import {
  DevShellWorkspaceSession,
  type DevShellWorkspaceDependencies,
} from './devShellWorkspace';

const projectId = 'dev-project';
vi.mock('node:fs', async (load) => {
  const actual = await load<typeof FileSystem>();
  return { ...actual, opendirSync: vi.fn(actual.opendirSync) };
});
const owner = 'main:1';
const request = { projectId, location: 'project', sourceKind: 'branch' };
const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function launch() {
  const temp = await mkdtemp(join(tmpdir(), 'harness-tauri-dev-shell-'));
  cleanup.push(() => removeTestDirectory(temp));
  const root = await realpath(temp);
  const repo = join(root, 'repository');
  const runtimeProfileRoot = join(root, 'runtime-profile');
  const managedWorktreeRoot = join(root, 'managed-worktrees');
  const lifecycleJournalRoot = join(root, 'control', 'lifecycle-journal');
  const worktree = join(managedWorktreeRoot, 'development');
  for (const path of [
    repo,
    runtimeProfileRoot,
    managedWorktreeRoot,
    lifecycleJournalRoot,
  ])
    await mkdir(path, { recursive: true, mode: 0o700 });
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
        GIT_OPTIONAL_LOCKS: '0',
      },
    });
  await git('init', '-b', 'main');
  await git('config', 'user.email', 'tauri-dev-shell@example.invalid');
  await git('config', 'user.name', 'Harness Tauri Development');
  const file = join(repo, 'README.md');
  await writeFile(file, '# Disposable Tauri development workspace\n', {
    mode: 0o600,
  });
  await git('add', 'README.md');
  await git('commit', '-m', 'Seed disposable Tauri workspace');
  await git('worktree', 'add', '-b', 'feature/tauri-dev-shell', worktree);
  const { prepareWorkspaceReview, workspaceReviewSeal } =
    await vi.importActual<{
      prepareWorkspaceReview(root: string): Promise<string>;
      workspaceReviewSeal(root: string): string;
    }>('../../../scripts/tauri-dev-shell-workspace-review.mjs');
  for (const slot of [
    '.tauri-agents-a',
    '.tauri-agents-b',
    '.tauri-environment-a',
    '.tauri-environment-b',
    '.tauri-integrations-a',
    '.tauri-integrations-b',
  ])
    await writeFile(join(runtimeProfileRoot, slot), '', {
      mode: 0o600,
      flag: 'wx',
    });
  const digest = await prepareWorkspaceReview(root);
  const seal = () => workspaceReviewSeal(root);
  const database = openDbAtPath(join(runtimeProfileRoot, 'app.db'));
  cleanup.push(() => database.destroy());
  await insertDevelopment(database, repo, worktree, 'idle');
  const workspaces = new WorkspacesRepo(database);
  const spawn = vi.fn();
  const ptys = new DevShellPtyRegistry(new Map(), { spawn });
  const register = vi.spyOn(ptys, 'registerWorkspace');
  const events: unknown[] = [];
  const policy = { willDeleteWorktree: true, revision: 0 };
  let now = 10_000;
  const deps: DevShellWorkspaceDependencies = {
    authority: {
      runtimeProfileRoot,
      repositoryRoot: repo,
      managedWorktreeRoot,
      lifecycleJournalRoot,
      gitExecutable: '/usr/bin/git',
      projectId,
      initialWorkspaceId: 'dev-workspace',
    },
    workspaces,
    projects: new ProjectsRepo(database),
    ptys,
    emit: (event, payload) => events.push({ event, payload }),
    getDefaultHarness: async () => 'claude_code',
    getArchivePolicy: async () => ({ ...policy }),
    now: () => now,
    projectFolder: { digest, database },
  };
  const open = async () => {
    const session = await DevShellWorkspaceSession.open(deps);
    cleanup.push(() => session.close());
    return session;
  };
  let session = await open();
  const restart = async () => {
    await session.close();
    session = await open();
  };
  const stream = (
    route: 'workspace:create' | 'workspace:archiveStream',
    arg: unknown,
    signal = new AbortController().signal,
    feed = owner,
  ) =>
    session.runStream(route, arg, feed, signal, {
      chunk: (chunk) => events.push(chunk),
      isCancelled: () => signal.aborted,
    });
  const create = async (name?: string) => {
    const before = events.length;
    await stream(
      'workspace:create',
      name === undefined ? request : { ...request, name },
    );
    const id = (
      events
        .slice(before)
        .find((chunk) => (chunk as { kind?: string }).kind === 'created') as {
        workspace: { id: string };
      }
    ).workspace.id;
    return id;
  };
  const invoke = (
    route: Parameters<typeof session.invoke>[0],
    id: string,
    feed = owner,
  ) => session.invoke(route, { id }, feed);
  const preview = (id: string) => invoke('workspace:archivePreview', id);
  const archive = async (id: string) => {
    await preview(id);
    await invoke('workspace:archive', id);
  };
  const restore = (id: string) => invoke('workspace:restore', id);
  const list = async () =>
    (await workspaces.listByProject(projectId)).filter(
      (row) => row.location === 'project',
    );
  return {
    policy,
    retire: (feed?: string) => session.retireWorkspaceFeed(feed),
    replace: (feed: string) => session.observeWorkspaceFeed(feed),
    expire: () => {
      now += 60_000;
    },
    renameBranch: (id: string) =>
      session.invoke(
        'workspace:update',
        { id, name: 'renamed', renameBranch: true },
        owner,
      ),
    repo,
    git,
    file,
    root,
    worktree,
    database,
    workspaces,
    events,
    deps,
    restart,
    register,
    seal,
    stream,
    create,
    invoke,
    preview,
    archive,
    restore,
    list,
  };
}
describe.runIf(process.platform === 'darwin' && process.arch === 'arm64')(
  'ordinary project folder lifecycle',
  () => {
    it('commits creation without changing the checkout or registering it for a terminal, including on restart', async () => {
      const f = await launch();
      const original = f.seal();
      const id = await f.create('  My checkout  ');
      expect(id).not.toBe('dev-workspace');
      const saved = await f.workspaces.getById(id);
      expect(saved).toMatchObject({
        projectId,
        name: 'My checkout',
        location: 'project',
        status: 'idle',
        branch: 'main',
        baseBranch: 'main',
        sourceKind: 'branch',
        sourceRef: null,
        prNumber: null,
        archivedAt: null,
        worktreePath: f.repo,
        harness: 'claude_code',
        port: expect.any(Number),
      });
      const workspace = {
        ...saved,
        worktreePath: 'synthetic://dev-shell/workspace/' + id,
      };
      expect(f.events.slice(-2)).toEqual([
        { event: 'workspace:created', payload: { workspace } },
        { kind: 'created', workspace },
      ]);
      f.events.length = 0;
      await f.restart();
      expect(f.events).toEqual([]);
      expect(await f.list()).toEqual([saved]);
      expect(f.register.mock.calls).toEqual([
        ['dev-workspace', f.worktree],
        ['dev-workspace', f.worktree],
      ]);
      expect(f.seal()).toBe(original);
    });

    it('revalidates the checked-out branch instead of restoring a stale branch or a second live owner', async () => {
      const f = await launch();
      const first = await f.create();
      expect(await f.workspaces.getById(first)).toMatchObject({
        name: 'current',
      });
      await f.archive(first);
      await f.restart();
      const second = await f.create('Second');
      const before = await f.list();
      await expect(f.restore(first)).rejects.toMatchObject({
        code: 'conflict',
      });
      expect(await f.list()).toEqual(before);
      await f.archive(second);
      await f.git('switch', '-c', 'other');
      await f.restart();
      f.events.length = 0;
      await expect(f.restore(first)).resolves.toMatchObject({
        id: first,
        status: 'idle',
        branch: 'other',
        archivedAt: null,
      });
      expect(f.events).toEqual([
        {
          event: 'workspace:status',
          payload: { workspaceId: first, status: 'idle' },
        },
      ]);
      expect(await f.workspaces.getById(first)).toMatchObject({
        branch: 'other',
        baseBranch: 'main',
        worktreePath: f.repo,
      });
      expect((await f.git('branch', '--show-current')).stdout).toBe('other');
      expect(
        f.register.mock.calls.every(([id]) => id === 'dev-workspace'),
      ).toBe(true);
    });

    it('serializes simultaneous creates and create versus restore', async () => {
      const f = await launch();
      const concurrent = await Promise.allSettled([
        f.create('A'),
        f.create('B'),
      ]);
      expect(concurrent.filter((x) => x.status === 'fulfilled')).toHaveLength(
        1,
      );
      const rows = await f.list();
      expect(rows).toHaveLength(1);
      await f.archive(rows[0].id);
      const next = await Promise.allSettled([
        f.restore(rows[0].id),
        f.create('C'),
      ]);
      expect(next.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
      expect(
        (await f.list()).filter((row) => row.status !== 'archived'),
      ).toHaveLength(1);
    });

    it.each([true, false])(
      'retains staged, unstaged and untracked bytes with delete on archive = %s',
      async (willDelete) => {
        const f = await launch();
        f.policy.willDeleteWorktree = willDelete;
        const id = await f.create();
        const extra = join(f.repo, 'scratch.txt');
        await writeFile(f.file, 'staged');
        await f.git('add', 'README.md');
        await writeFile(f.file, 'unstaged');
        await writeFile(extra, 'untracked');
        const snapshot = () =>
          Promise.all(
            [
              f.file,
              extra,
              join(f.repo, '.git', 'index'),
              join(f.repo, '.git', 'HEAD'),
              join(f.repo, '.git', 'refs', 'heads', 'main'),
            ].map((path) => readFile(path)),
          );
        const initial = await snapshot();
        expect(await f.preview(id)).toEqual({
          hasUncommittedChanges: true,
          changedFileCount: 2,
          willDeleteWorktree: false,
        });
        f.events.length = 0;
        await f.stream('workspace:archiveStream', { id });
        const sentinel = 'synthetic://dev-shell/workspace/' + id;
        expect(f.events.slice(-2)).toEqual([
          {
            event: 'workspace:archived',
            payload: { workspaceId: id, worktreePath: sentinel },
          },
          { kind: 'phase', phase: 'complete', message: expect.any(String) },
        ]);
        expect(f.events).not.toContainEqual(
          expect.objectContaining({ phase: 'worktree' }),
        );
        expect(await f.workspaces.getById(id)).toMatchObject({
          worktreePath: f.repo,
          archivedAt: expect.any(Number),
          status: 'archived',
        });
        await f.restart();
        await expect(f.restore(id)).resolves.toMatchObject({
          worktreePath: sentinel,
          status: 'idle',
        });
        expect(await snapshot()).toEqual(initial);
        expect(JSON.stringify(f.events)).not.toContain(f.repo);
      },
    );

    it.each(['navigation', 'replacement read', 'shutdown'])(
      'rolls back a paused command after %s retires its feed',
      async (reason) => {
        const f = await launch();
        const id = await f.create();
        if (reason !== 'replacement read') await f.archive(id);
        else await f.preview(id);
        const before = await f.workspaces.getById(id);
        f.events.length = 0;
        let release!: () => void;
        const barrier = new Promise<void>((resolve) => {
          release = resolve;
        });
        let written = false;
        const update = WorkspacesRepo.prototype.update;
        vi.spyOn(WorkspacesRepo.prototype, 'update').mockImplementationOnce(
          async function (this: WorkspacesRepo, key, patch) {
            const saved = await update.call(this, key, patch);
            written = true;
            await barrier;
            return saved;
          },
        );
        const command =
          reason === 'replacement read'
            ? f.invoke('workspace:archive', id)
            : f.restore(id);
        try {
          await vi.waitFor(() => expect(written).toBe(true));
          if (reason === 'replacement read') f.replace('main:2');
          else f.retire(reason === 'shutdown' ? undefined : owner);
        } finally {
          release();
        }
        await expect(command).rejects.toThrow();
        expect(await f.workspaces.getById(id)).toEqual(before);
        expect(f.events).toEqual([]);
        await expect(f.preview(id)).rejects.toThrow();
        if (reason === 'navigation') {
          f.replace('main:2');
          f.retire(owner);
          await f.invoke('workspace:restore', id, 'main:2');
          expect(await f.workspaces.getById(id)).toMatchObject({
            status: 'idle',
          });
        }
      },
    );

    it('requires the same feed, current policy, dirty content and unexpired preview', async () => {
      const f = await launch();
      const id = await f.create();
      f.events.length = 0;
      const archive = () => f.invoke('workspace:archive', id, 'main:2');
      const preview = () => f.invoke('workspace:archivePreview', id, 'main:2');
      await expect(f.invoke('workspace:archive', id)).rejects.toThrow();
      await f.preview(id);
      // A new document cannot spend the old lease, nor may the retired
      // document spend a lease from its successor.
      await expect(archive()).rejects.toThrow();
      await preview();
      await expect(f.invoke('workspace:archive', id)).rejects.toThrow();
      await preview();
      f.policy.revision++;
      await expect(archive()).rejects.toThrow();
      await preview();
      f.expire();
      await expect(archive()).rejects.toThrow();
      await writeFile(f.file, 'one');
      await preview();
      await writeFile(f.file, 'two');
      await expect(archive()).rejects.toThrow();
      await writeFile(f.file, 'one');
      await expect(archive()).rejects.toThrow();
      await preview();
      await f.restart();
      await expect(archive()).rejects.toThrow();
      expect(f.events).toEqual([]);
      expect(await f.workspaces.getById(id)).toMatchObject({ status: 'idle' });
    });

    it('denies foreign owners, mixed request variants, branch overrides and invalid or duplicate display names', async () => {
      const f = await launch();
      for (const invalid of [
        { projectId: 'registered' },
        { location: null },
        { sourceKind: 'pr' },
        { sourceRef: 'main' },
        { worktreeName: 'current' },
        { baseBranch: 'main' },
        { branch: 'feature/unsafe' },
        { harness: 'codex' },
        { path: f.repo },
        { setupSteps: [] },
        ...[
          '',
          '   ',
          '***',
          'x\u200by',
          'x\ny',
          'a'.repeat(129),
          ' Development ',
        ].map((name) => ({ name })),
      ])
        await expect(
          f.stream('workspace:create', { ...request, ...invalid }),
        ).rejects.toThrow();
      await expect(
        f.stream('workspace:create', request, undefined, 'other:1'),
      ).rejects.toThrow();
      expect(await f.list()).toEqual([]);
      const id = await f.create();
      await expect(f.renameBranch(id)).rejects.toThrow();
      expect((await f.git('branch', '--show-current')).stdout).toBe('main');
    });

    it('preserves the name and location rules when a separate worktree is created', async () => {
      const f = await launch();
      const id = await f.create('Previous');
      await f.archive(id);
      await f.stream('workspace:create', {
        projectId,
        name: 'Previous',
        worktreeName: 'sibling',
        branch: 'sibling',
        baseBranch: 'main',
        sourceKind: 'branch',
        location: 'worktree',
      });
      await expect(f.restore(id)).rejects.toMatchObject({ code: 'conflict' });
      const current = await f.create('Primary');
      expect(await f.workspaces.getById(current)).toMatchObject({
        location: 'project',
        branch: 'main',
        worktreePath: f.repo,
      });
      expect(f.register.mock.calls.map(([, path]) => path)).not.toContain(
        f.repo,
      );
    });

    it('cancels before commit and rolls back failed inserts without publishing or altering Git', async () => {
      const f = await launch();
      const before = f.seal();
      const abort = new AbortController();
      abort.abort();
      await expect(
        f.stream('workspace:create', request, abort.signal),
      ).rejects.toThrow();
      expect(await f.list()).toEqual([]);
      await sql`CREATE TRIGGER block_insert BEFORE INSERT ON workspaces BEGIN SELECT RAISE(ABORT,'fixture'); END`.execute(
        f.database,
      );
      await expect(f.create()).rejects.toThrow();
      expect(await f.list()).toEqual([]);
      expect(JSON.stringify(f.events)).not.toContain('created');
      await sql`DROP TRIGGER block_insert`.execute(f.database);
      const id = await f.create();
      await f.preview(id);
      await expect(
        f.stream('workspace:archiveStream', { id }, abort.signal),
      ).rejects.toThrow();
      expect(await f.workspaces.getById(id)).toMatchObject({ status: 'idle' });
      expect(f.seal()).toBe(before);
    });

    it.each(['blob', 'malformed commit'])(
      'rejects a branch pointing at a real loose %s object',
      async (kind) => {
        const f = await launch();
        const id = await f.create();
        await f.archive(id);
        const git = join(f.repo, '.git');
        let oid: string;
        if (kind === 'blob') {
          oid = (await f.git('rev-parse', 'HEAD:README.md')).stdout;
        } else {
          // Correct zlib stream, type, length and content-addressed filename.
          // The payload still lacks a commit tree and author metadata.
          const payload = 'invalid commit\n';
          const object = Buffer.from(
            'commit ' + payload.length + '\0' + payload,
          );
          oid = createHash('sha1').update(object).digest('hex');
          const directory = join(git, 'objects', oid.slice(0, 2));
          await mkdir(directory, { recursive: true });
          await writeFile(join(directory, oid.slice(2)), deflateSync(object), {
            flag: 'wx',
          });
        }
        const ref = join(git, 'refs/heads/main');
        await writeFile(ref, oid + '\n');
        f.events.length = 0;
        await expect(f.create('Rejected')).rejects.toMatchObject({
          code: 'conflict',
        });
        await expect(f.restore(id)).rejects.toMatchObject({ code: 'conflict' });
        expect(await f.list()).toEqual([
          expect.objectContaining({ id, status: 'archived' }),
        ]);
        expect(f.events).toEqual([]);
        expect(await readFile(ref, 'utf8')).toBe(oid + '\n');
      },
    );

    it('rejects detached creation and restore without checking out another branch', async () => {
      const f = await launch();
      const id = await f.create();
      await f.archive(id);
      await f.git('switch', '--detach');
      await expect(f.create('Detached')).rejects.toThrow();
      await expect(f.restore(id)).rejects.toThrow();
      expect((await f.git('branch', '--show-current')).stdout).toBe('');
      expect(await f.workspaces.getById(id)).toMatchObject({
        status: 'archived',
      });
    });

    it.each([
      ['HEAD', 'ref: refs/heads/feature/tauri-dev-shell\n'],
      ['worktrees/development/HEAD', 'ref: refs/heads/main\n'],
      ['worktrees/development/commondir', '../../other\n'],
      ['worktrees/development/gitdir', '/invalid/.git\n'],
      ['../../managed-worktrees/development/.git', 'gitdir: /invalid\n'],
    ])(
      'rejects a conflicting checkout registration at %s',
      async (file, value) => {
        const f = await launch();
        const path = join(f.repo, '.git', file);
        await writeFile(path, value);
        await expect(f.create('Occupied')).rejects.toThrow();
        expect(await readFile(path, 'utf8')).toBe(value);
        expect(f.events).toHaveLength(0);
      },
    );

    it.each(['symlink', 'hardlink', 'config', 'metadata'])(
      'rejects a %s substitution after admission',
      async (attack) => {
        const f = await launch();
        const id = await f.create();
        const outside = join(f.root, 'private.txt');
        await writeFile(outside, 'do not touch');
        if (attack === 'symlink') await symlink(outside, join(f.repo, 'alias'));
        if (attack === 'hardlink') await link(outside, join(f.repo, 'alias'));
        if (attack === 'config')
          await appendFile(
            join(f.repo, '.git', 'config'),
            '\n[include]\n path = ../other\n',
          );
        if (attack === 'metadata') {
          await rename(join(f.repo, '.git'), join(f.root, 'old'));
          await symlink(join(f.root, 'old'), join(f.repo, '.git'));
        }
        await expect(f.preview(id)).rejects.toThrow();
        expect(await readFile(outside, 'utf8')).toBe('do not touch');
        expect(await f.workspaces.getById(id)).toMatchObject({
          status: 'idle',
        });
      },
    );

    it.each(['symbolic', 'hard', 'oversized'])(
      'denies %s registry input before replay',
      async (kind) => {
        const f = await launch();
        const path = join(
          f.deps.authority.lifecycleJournalRoot,
          'workspace-paths.json',
        );
        const target = join(f.root, 'separate.json');
        await rename(path, path + '.original');
        await writeFile(target, '{}', { mode: 0o600 });
        if (kind === 'symbolic') await symlink(target, path);
        else if (kind === 'hard') await link(target, path);
        else await writeFile(path, '{}' + ' '.repeat(200000));
        await expect(DevShellWorkspaceSession.open(f.deps)).rejects.toThrow();
        expect(await readFile(target, 'utf8')).toBe('{}');
      },
    );

    it.each(['.git/worktrees', 'nested'])(
      'rejects a transient directory substitution at %s before reading any entries',
      async (relative) => {
        const f = await launch();
        const path = join(f.repo, relative);
        const outside = join(f.root, 'separate');
        await mkdir(outside);
        if (relative === 'nested') await mkdir(path);
        const actual = await vi.importActual<typeof FileSystem>('node:fs');
        let opened = false;
        let read = false;
        vi.mocked(opendirSync).mockImplementation((name, options) => {
          if (name !== path || opened) return actual.opendirSync(name, options);
          opened = true;
          renameSync(path, path + '.saved');
          symlinkSync(outside, path);
          try {
            const dir = actual.opendirSync(path, options);
            const next = dir.readSync.bind(dir);
            vi.spyOn(dir, 'readSync').mockImplementation(() => {
              read = true;
              return next();
            });
            return dir;
          } finally {
            unlinkSync(path);
            renameSync(path + '.saved', path);
          }
        });
        await expect(f.create('Replaced')).rejects.toThrow();
        expect(opened).toBe(true);
        expect(read).toBe(false);
      },
    );

    it('rejects a forged archived project path before restoring or admitting a replacement session', async () => {
      const f = await launch();
      const id = await f.create();
      await f.archive(id);
      await f.workspaces.update(id, { worktreePath: f.worktree });
      await expect(f.restore(id)).rejects.toThrow();
      await expect(f.restart()).rejects.toThrow();
      expect(await f.workspaces.getById(id)).toMatchObject({
        status: 'archived',
      });
    });

    it('recovers multiple archived primary registrations without replaying events', async () => {
      const f = await launch();
      const original = f.seal();
      const first = await f.create('First');
      await f.archive(first);
      const second = await f.create('Second');
      await f.archive(second);
      f.events.length = 0;
      await f.restart();
      expect(f.events).toEqual([]);
      await expect(f.restore(first)).resolves.toMatchObject({
        id: first,
        location: 'project',
        status: 'idle',
      });
      await expect(f.restore(second)).rejects.toMatchObject({
        code: 'conflict',
      });
      expect(await f.workspaces.getById(second)).toMatchObject({
        worktreePath: f.repo,
        status: 'archived',
      });
      expect(
        f.register.mock.calls.every(([id]) => id === 'dev-workspace'),
      ).toBe(true);
      expect(f.seal()).toBe(original);
    });

    it('revokes a dirty preview when the primary switches and follows the new branch on restore', async () => {
      const f = await launch();
      const id = await f.create();
      await writeFile(f.file, 'staged');
      await f.git('add', 'README.md');
      await writeFile(f.file, 'unstaged');
      await expect(f.preview(id)).resolves.toMatchObject({
        changedFileCount: 1,
      });
      await f.git('switch', '-c', 'topic/other');
      await expect(f.invoke('workspace:archive', id)).rejects.toMatchObject({
        code: 'conflict',
      });
      await f.archive(id);
      await f.restart();
      await expect(f.restore(id)).resolves.toMatchObject({
        branch: 'topic/other',
        baseBranch: 'main',
      });
      expect(await readFile(f.file, 'utf8')).toBe('unstaged');
      expect((await f.git('show', ':README.md')).stdout).toBe('staged');
    });

    // Phase 4f intentionally extends the Rust candidate beyond this Node guard.
    it('follows a separately created branch only after checkout', async () => {
      const f = await launch();
      const id = await f.create();
      await f.archive(id);
      await f.git('branch', 'topic/later', 'main');
      await f.restart();
      await expect(f.restore(id)).resolves.toMatchObject({
        branch: 'main',
        baseBranch: 'main',
      });
      await f.archive(id);
      await f.git('switch', 'topic/later');
      await expect(f.restore(id)).resolves.toMatchObject({
        branch: 'topic/later',
        baseBranch: 'main',
      });
      expect((await f.git('branch', '--show-current')).stdout).toBe(
        'topic/later',
      );
    });

    it('restores on the checked out leaf of a new branch chain', async () => {
      const f = await launch();
      const id = await f.create();
      await f.archive(id);
      await f.git('branch', 'zulu', 'main');
      await f.git('branch', 'middle', 'zulu');
      await f.git('branch', 'alpha', 'middle');
      await f.git('switch', 'alpha');
      await f.restart();
      await expect(f.restore(id)).resolves.toMatchObject({
        branch: 'alpha',
        baseBranch: 'main',
      });
      expect((await f.git('branch', '--show-current')).stdout).toBe('alpha');
    });

    it('keeps the daily project archived after Git renames its active branch', async () => {
      const f = await launch();
      await f.git('switch', '-c', 'topic/start');
      const id = await f.create();
      await f.archive(id);
      await f.git('branch', '-m', 'topic/renamed');
      f.events.length = 0;
      await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
      expect(f.events).toEqual([]);
      expect(await f.workspaces.getById(id)).toMatchObject({
        branch: 'topic/start',
        status: 'archived',
      });
      expect((await f.git('branch', '--show-current')).stdout).toBe(
        'topic/renamed',
      );
    });

    it('detects a rename and return even when the branch and tip match again', async () => {
      const f = await launch();
      await f.git('switch', '-c', 'topic/start');
      const id = await f.create();
      await f.archive(id);
      const tip = (await f.git('rev-parse', 'HEAD')).stdout;
      await f.git('branch', '-m', 'topic/intermediate');
      await f.git('branch', '-m', 'topic/start');
      f.events.length = 0;
      await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
      expect(f.events).toEqual([]);
      expect(await f.workspaces.getById(id)).toMatchObject({
        branch: 'topic/start',
        status: 'archived',
      });
      expect((await f.git('rev-parse', 'HEAD')).stdout).toBe(tip);
    });

    it('keeps the daily registration archived after switching through renamed branches', async () => {
      const f = await launch();
      await f.git('switch', '-c', 'topic/draft');
      const id = await f.create();
      await f.archive(id);
      await f.git('branch', '-m', 'topic/review');
      await f.git('switch', 'main');
      await f.git('branch', '-m', 'topic/review', 'topic/ready');
      await f.git('switch', 'topic/ready');
      f.events.length = 0;
      await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
      expect(f.events).toEqual([]);
      expect(await f.workspaces.getById(id)).toMatchObject({
        branch: 'topic/draft',
        status: 'archived',
      });
      expect((await f.git('branch', '--show-current')).stdout).toBe(
        'topic/ready',
      );
    });

    it.each([false, true])(
      'preserves the archive after separate renames (shared temporary name %s)',
      async (reuse) => {
        const f = await launch();
        await f.git('branch', 'topic/second');
        await f.git('switch', '-c', 'topic/first');
        const id = await f.create();
        await f.archive(id);
        if (reuse) await f.git('branch', '-m', 'holding');
        await f.git('branch', '-m', 'ready/first');
        if (reuse) await f.git('branch', '-m', 'topic/second', 'holding');
        await f.git(
          'branch',
          '-m',
          reuse ? 'holding' : 'topic/second',
          'ready/second',
        );
        await f.git('switch', 'ready/second');
        f.events.length = 0;
        await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
        expect(f.events).toEqual([]);
        expect(await f.workspaces.getById(id)).toMatchObject({
          branch: 'topic/first',
          status: 'archived',
        });
        expect((await f.git('branch', '--show-current')).stdout).toBe(
          'ready/second',
        );
      },
    );

    it('preserves the archive when a third branch borrows original and final names', async () => {
      const f = await launch();
      await f.git('branch', 'beta');
      await f.git('branch', 'draft');
      await f.git('switch', '-c', 'alpha');
      const id = await f.create();
      await f.archive(id);
      await f.git('branch', '-m', 'published');
      await f.git('branch', '-m', 'draft', 'alpha');
      await f.git('branch', '-m', 'alpha', 'ready');
      await f.git('branch', '-m', 'ready', 'released');
      await f.git('branch', '-m', 'beta', 'ready');
      await f.git('switch', 'released');
      f.events.length = 0;
      await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
      expect(f.events).toEqual([]);
      expect(await f.workspaces.getById(id)).toMatchObject({
        branch: 'alpha',
        status: 'archived',
      });
      expect((await f.git('branch', '--show-current')).stdout).toBe('released');
    });

    it('leaves the daily project archived after a branch name swap', async () => {
      const f = await launch();
      await f.git('branch', 'second');
      await f.git('switch', '-c', 'first');
      const id = await f.create();
      await f.archive(id);
      await f.git('branch', '-m', 'holding');
      await f.git('branch', '-m', 'second', 'first');
      await f.git('branch', '-m', 'second');
      f.events.length = 0;
      await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
      expect(f.events).toEqual([]);
      expect(await f.workspaces.getById(id)).toMatchObject({
        branch: 'first',
        status: 'archived',
      });
      expect((await f.git('branch', '--show-current')).stdout).toBe('second');
    });

    it('preserves the daily registration when three branch names rotate', async () => {
      const f = await launch();
      await f.git('branch', 'second');
      await f.git('branch', 'third');
      await f.git('switch', '-c', 'first');
      const id = await f.create();
      await f.archive(id);
      await f.git('branch', '-m', 'holding');
      await f.git('branch', '-m', 'third', 'first');
      await f.git('branch', '-m', 'second', 'third');
      await f.git('branch', '-m', 'second');
      f.events.length = 0;
      await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
      expect(f.events).toEqual([]);
      expect(await f.workspaces.getById(id)).toMatchObject({
        branch: 'first',
        status: 'archived',
      });
      expect((await f.git('branch', '--show-current')).stdout).toBe('second');
    });

    it.each(['temp-two', 'temp-one'])(
      'preserves the archive when the second swap uses %s',
      async (temporary) => {
        const f = await launch();
        for (const name of ['second', 'third', 'fourth'])
          await f.git('branch', name);
        await f.git('switch', '-c', 'first');
        const id = await f.create();
        await f.archive(id);
        await f.git('branch', '-m', 'temp-one');
        if (temporary === 'temp-one') await f.git('branch', '-m', 'holding');
        await f.git('branch', '-m', 'third', temporary);
        await f.git('branch', '-m', 'second', 'first');
        await f.git('branch', '-m', 'fourth', 'third');
        await f.git('branch', '-m', 'second');
        await f.git('branch', '-m', temporary, 'fourth');
        await f.git('switch', 'fourth');
        f.events.length = 0;
        await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
        expect(f.events).toEqual([]);
        expect(await f.workspaces.getById(id)).toMatchObject({
          branch: 'first',
          status: 'archived',
        });
        expect((await f.git('branch', '--show-current')).stdout).toBe('fourth');
      },
    );

    it('preserves the archived registration after a swap and an independent rename', async () => {
      const f = await launch();
      await f.git('branch', 'second');
      await f.git('branch', 'third');
      await f.git('switch', '-c', 'first');
      const id = await f.create();
      await f.archive(id);
      await f.git('branch', '-m', 'holding');
      await f.git('branch', '-m', 'third', 'in-progress');
      await f.git('branch', '-m', 'second', 'first');
      await f.git('switch', 'in-progress');
      await f.git('branch', '-m', 'holding', 'second');
      await f.git('branch', '-m', 'finished');
      f.events.length = 0;
      await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
      expect(f.events).toEqual([]);
      expect(await f.workspaces.getById(id)).toMatchObject({
        branch: 'first',
        status: 'archived',
      });
      expect((await f.git('branch', '--show-current')).stdout).toBe('finished');
    });

    it('keeps the registration archived when branches fill successive vacancies', async () => {
      const f = await launch();
      await f.git('branch', 'second');
      await f.git('branch', 'third');
      await f.git('switch', '-c', 'first');
      const id = await f.create();
      await f.archive(id);
      await f.git('branch', '-m', 'published');
      await f.git('branch', '-m', 'second', 'first');
      await f.git('switch', 'third');
      await f.git('branch', '-m', 'second');
      f.events.length = 0;
      await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
      expect(f.events).toEqual([]);
      expect(await f.workspaces.getById(id)).toMatchObject({
        branch: 'first',
        status: 'archived',
      });
      expect((await f.git('branch', '--show-current')).stdout).toBe('second');
    });

    it.each(['draft', 'review'])(
      'keeps the archive when the second branch in an open chain uses %s',
      async (temporary) => {
        const f = await launch();
        await f.git('branch', 'second');
        await f.git('switch', '-c', 'first');
        const id = await f.create();
        await f.archive(id);
        await f.git('branch', '-m', 'review');
        if (temporary === 'review') await f.git('branch', '-m', 'holding');
        await f.git('branch', '-m', 'second', temporary);
        await f.git('switch', temporary);
        await f.git('branch', '-m', 'first');
        await f.git(
          'branch',
          '-m',
          temporary === 'review' ? 'holding' : 'review',
          'published',
        );
        await f.git('switch', 'published');
        f.events.length = 0;
        await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
        expect(f.events).toEqual([]);
        expect(await f.workspaces.getById(id)).toMatchObject({
          branch: 'first',
          status: 'archived',
        });
        expect((await f.git('branch', '--show-current')).stdout).toBe(
          'published',
        );
      },
    );

    it.each(['draft', 'review'])(
      'keeps the registration archived when the second swap participant uses %s',
      async (temporary) => {
        const f = await launch();
        await f.git('branch', 'second');
        await f.git('switch', '-c', 'first');
        const id = await f.create();
        await f.archive(id);
        await f.git('branch', '-m', 'review');
        await f.git('branch', '-m', 'ready');
        await f.git('branch', '-m', 'second', temporary);
        await f.git('switch', temporary);
        await f.git('branch', '-m', 'ready', 'second');
        await f.git('branch', '-m', 'first');
        f.events.length = 0;
        await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
        expect(f.events).toEqual([]);
        expect(await f.workspaces.getById(id)).toMatchObject({
          branch: 'first',
          status: 'archived',
        });
        expect((await f.git('branch', '--show-current')).stdout).toBe('first');
      },
    );

    it.each([false, true])(
      'keeps the archive after deleting the former branch and renaming the survivor (borrow deleted name %s)',
      async (borrow) => {
        const f = await launch();
        await f.git('branch', 'survivor');
        await f.git('switch', '-c', 'topic/done');
        const id = await f.create();
        await f.archive(id);
        await f.git('switch', 'survivor');
        if (borrow) {
          await f.git('branch', '-d', 'topic/done');
          await f.git('branch', '-m', 'topic/done');
        }
        await f.git('branch', '-m', 'published');
        if (!borrow) await f.git('branch', '-d', 'topic/done');
        f.events.length = 0;
        await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
        expect(f.events).toEqual([]);
        expect(await f.workspaces.getById(id)).toMatchObject({
          branch: 'topic/done',
          status: 'archived',
        });
        expect((await f.git('branch', '--show-current')).stdout).toBe(
          'published',
        );
        expect((await f.git('branch', '--list', 'topic/done')).stdout).toBe('');
      },
    );

    it.each([
      { counts: [0] },
      { counts: [0, 0] },
      { counts: [0, 0, 0] },
      { counts: [0, 0, 0, 0, 0] },
      { counts: [1, 1, 1, 1] },
      { counts: [2, 2, 2, 2] },
      { counts: [3, 3, 3, 3] },
      { counts: [0, 2, 1, 3, 4] },
      { counts: [2, 3, 1, 2], interleaved: ['north'] },
      { counts: [3, 2, 3, 2], interleaved: ['north', 'east'] },
      { counts: [4, 4, 4, 4], interleaved: ['north', 'east'] },
    ])(
      'preserves the archive across creation cycles with commit counts $counts',
      async ({ counts, interleaved }) => {
        const f = await launch();
        const cycles = counts.map((commits, i) => ({
          commits,
          prefix: i === 0 ? '' : `group-${i}-`,
        }));
        for (const { prefix } of cycles) {
          for (const name of [
            'alpha',
            'beta',
            'gamma',
            'delta',
            'epsilon',
            'zeta',
          ]) {
            await f.git('branch', prefix + name);
          }
        }
        await f.git('switch', 'alpha');
        const id = await f.create();
        await f.archive(id);
        await f.git('switch', 'main');
        for (const { prefix, commits } of cycles) {
          const rename = (from: string, to: string) =>
            f.git('branch', '-m', prefix + from, prefix + to);
          const create = (name: string, source: string) =>
            f.git('branch', prefix + name, prefix + source);
          for (const [first, second, via] of [
            ['alpha', 'beta', 'north'],
            ['gamma', 'delta', 'east'],
          ] as const) {
            await rename(first, via);
            await rename(second, first);
            await rename(via, second);
          }
          if (counts.length >= 3) {
            // Link the cycles through the same temporary name.
            await f.git('branch', '-m', prefix + 'epsilon', 'shared');
            await f.git('branch', '-m', 'shared', prefix + 'west');
          } else {
            await rename('epsilon', 'west');
          }
          await create('north', 'west');
          await rename('west', 'published');
          await rename('zeta', 'epsilon');
          await create('east', 'north');
          await create('west', 'east');
          if (interleaved) continue;
          if (commits === 0 && counts.some((n) => n > 0)) {
            await f.git('switch', prefix + 'north');
            await f.git('switch', 'main');
          }
          if (commits > 0) {
            const branch = prefix + 'north';
            await f.git('switch', branch);
            for (let generation = 1; generation < commits; generation++) {
              const child = `midway-${generation}`;
              await writeFile(f.file, prefix + child);
              await f.git('add', 'README.md');
              await f.git('commit', '-m', prefix + child);
              await create(child, 'north');
              await f.git('switch', prefix + child);
              await f.git('switch', branch);
            }
            await writeFile(f.file, branch);
            await f.git('add', 'README.md');
            await f.git('commit', '-m', branch);
            await f.git('switch', 'main');
          }
          for (const name of ['north', 'east', 'west']) {
            await create(name + '-one', name);
            await create(name + '-two', name);
          }
        }
        if (interleaved) {
          for (let round = 1; round <= Math.max(...counts); round++) {
            for (const { prefix, commits } of cycles) {
              if (round > commits) continue;
              const parent =
                prefix + interleaved[(round - 1) % interleaved.length];
              const child = prefix + 'round-' + round;
              if (round === 1 && interleaved.length > 1) {
                // Keep the original east tip while north advances.
                await f.git('branch', prefix + 'initial', prefix + 'east');
              }
              await f.git('switch', parent);
              await writeFile(f.file, child);
              await f.git('add', 'README.md');
              await f.git('commit', '-m', child);
              await f.git('branch', child, parent);
              if (interleaved.length === 2 && round > 2 && commits > 3) {
                // Visit the same parent's first child after its second commit.
                await f.git(
                  'switch',
                  prefix + 'round-' + (round - interleaved.length),
                );
              }
              if (round === 2) {
                const early =
                  prefix + (interleaved.length > 1 ? 'initial' : 'round-1');
                await f.git('branch', '-m', early, prefix + 'holding');
                await f.git('switch', prefix + 'holding');
                await f.git('switch', parent);
                await f.git(
                  'branch',
                  '-m',
                  prefix + 'holding',
                  prefix + 'early',
                );
              }
            }
          }
        }
        await f.git('switch', 'west');
        f.events.length = 0;
        await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
        expect(f.events).toEqual([]);
        expect(await f.workspaces.getById(id)).toMatchObject({
          branch: 'alpha',
          status: 'archived',
        });
        expect((await f.git('branch', '--show-current')).stdout).toBe('west');
      },
    );

    it('preserves the archive when two swaps and a chain share both intermediate branches', async () => {
      const f = await launch();
      await f.git('branch', 'gamma');
      await f.git('switch', '-c', 'alpha');
      const id = await f.create();
      await f.archive(id);
      await f.git('switch', 'main');
      await f.git('branch', '-d', 'alpha', 'gamma');
      await f.git('branch', 'alpha', 'main');
      await f.git('branch', '-m', 'alpha', 'bridge');
      await f.git('branch', '-m', 'bridge', 'left');
      await f.git('branch', 'gamma', 'main');
      await f.git('branch', '-m', 'gamma', 'relay');
      await f.git('branch', 'bridge', 'relay');
      await f.git('branch', '-m', 'relay', 'right');
      await f.git('switch', '-c', 'relay', 'bridge');
      for (const [name, parent, target] of [
        ['beta', 'bridge', 'alpha'],
        ['delta', 'relay', 'gamma'],
        ['draft', 'bridge', 'published'],
        ['topic', 'relay', 'draft'],
      ] as const) {
        await f.git('branch', name, parent);
        await f.git('branch', '-m', name, target);
      }
      await f.git('branch', '-m', 'left', 'beta');
      await f.git('branch', '-m', 'right', 'delta');
      f.events.length = 0;
      await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
      expect(f.events).toEqual([]);
      expect(await f.workspaces.getById(id)).toMatchObject({
        branch: 'alpha',
        status: 'archived',
      });
      expect((await f.git('branch', '--show-current')).stdout).toBe('relay');
    });

    it.each(['direct', 'indirect', 'shared'])(
      'preserves the archive after two mixed swaps share a %s creation source',
      async (kind) => {
        const f = await launch();
        await f.git('branch', 'gamma');
        await f.git('switch', '-c', 'alpha');
        const id = await f.create();
        await f.archive(id);
        await f.git('switch', 'main');
        await f.git('branch', '-d', 'alpha', 'gamma');
        await f.git('switch', '-c', 'alpha', 'main');
        const borrowed = kind === 'shared' ? 'bridge' : 'beta';
        await f.git('branch', '-m', borrowed);
        await f.git('switch', '-c', 'gamma', 'main');
        await f.git('branch', '-m', 'relay');
        const keepSource = async () => {
          await f.git('branch', 'bridge', 'relay');
          await f.git('branch', 'saved', 'bridge');
          await f.git('branch', '-m', 'relay', 'right');
        };
        if (kind === 'indirect') await keepSource();
        await f.git('switch', borrowed);
        await f.git('branch', '-m', 'left');
        if (kind === 'shared') await keepSource();
        await f.git('branch', 'beta', kind === 'direct' ? 'relay' : 'saved');
        if (kind === 'direct') await f.git('branch', '-m', 'relay', 'right');
        await f.git('branch', 'delta', kind === 'shared' ? 'bridge' : 'beta');
        await f.git('branch', '-m', 'beta', 'alpha');
        await f.git('branch', '-m', 'delta', 'gamma');
        await f.git('branch', '-m', 'left', 'beta');
        await f.git('branch', '-m', 'right', 'delta');
        f.events.length = 0;
        await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
        expect(f.events).toEqual([]);
        expect(await f.workspaces.getById(id)).toMatchObject({
          branch: 'alpha',
          status: 'archived',
        });
        expect((await f.git('branch', '--show-current')).stdout).toBe('beta');
      },
    );

    it.each(['fresh', 'recreated'])(
      'preserves the archive when a recreated branch borrows a %s branch name',
      async (kind) => {
        const f = await launch();
        const archived = kind === 'fresh' ? 'alpha' : 'beta';
        if (kind === 'recreated') await f.git('branch', 'alpha');
        await f.git('switch', '-c', archived);
        const id = await f.create();
        await f.archive(id);
        await f.git('switch', 'main');
        await f.git('branch', '-d', 'alpha');
        if (kind === 'recreated') await f.git('branch', '-d', 'beta');
        await f.git('switch', '-c', 'alpha', 'main');
        await f.git('branch', '-m', 'beta');
        await f.git('branch', '-m', 'published');
        await f.git('switch', '-c', 'beta', 'published');
        await f.git('branch', '-m', 'ready');
        f.events.length = 0;
        await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
        expect(f.events).toEqual([]);
        expect(await f.workspaces.getById(id)).toMatchObject({
          branch: archived,
          status: 'archived',
        });
        expect((await f.git('branch', '--show-current')).stdout).toBe('ready');
        expect(
          (await f.git('branch', '--list', 'published')).stdout.trim(),
        ).toBe('published');
      },
    );

    it('keeps the archive after a recreated branch moves to a new name', async () => {
      const f = await launch();
      await f.git('switch', '-c', 'topic');
      const id = await f.create();
      await f.archive(id);
      await f.git('switch', 'main');
      await f.git('branch', '-d', 'topic');
      await f.git('switch', '-c', 'topic', 'main');
      await f.git('branch', '-m', 'published');
      f.events.length = 0;
      await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
      expect(f.events).toEqual([]);
      expect(await f.workspaces.getById(id)).toMatchObject({
        branch: 'topic',
        status: 'archived',
      });
      expect((await f.git('branch', '--show-current')).stdout).toBe(
        'published',
      );
      expect((await f.git('branch', '--list', 'topic')).stdout).toBe('');
    });

    it('keeps the archive when a branch is recreated from its own child', async () => {
      const f = await launch();
      await f.git('switch', '-c', 'topic');
      const id = await f.create();
      await f.archive(id);
      await f.git('switch', '-c', 'child', 'topic');
      await f.git('branch', '-d', 'topic');
      await f.git('switch', '-c', 'topic', 'child');
      f.events.length = 0;
      await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
      expect(f.events).toEqual([]);
      expect(await f.workspaces.getById(id)).toMatchObject({
        branch: 'topic',
        status: 'archived',
      });
      expect((await f.git('branch', '--show-current')).stdout).toBe('topic');
      expect((await f.git('branch', '--list', 'child')).stdout.trim()).toBe(
        'child',
      );
    });

    it('keeps the archive when Git recreates a name after a temporary visit', async () => {
      const f = await launch();
      await f.git('branch', 'draft');
      await f.git('switch', '-c', 'review');
      const id = await f.create();
      await f.archive(id);
      await f.git('switch', 'draft');
      await f.git('branch', '-d', 'review');
      await f.git('branch', '-m', 'review');
      await f.git('branch', '-m', 'published');
      await f.git('switch', '-c', 'review', 'published');
      f.events.length = 0;
      await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
      expect(f.events).toEqual([]);
      expect(await f.workspaces.getById(id)).toMatchObject({
        branch: 'review',
        status: 'archived',
      });
      expect((await f.git('branch', '--show-current')).stdout).toBe('review');
      expect((await f.git('branch', '--list', 'published')).stdout.trim()).toBe(
        'published',
      );
    });

    it('preserves the archived row across creation, rename and merged deletion', async () => {
      const f = await launch();
      await f.git('branch', 'retired');
      await f.git('switch', '-c', 'draft');
      const id = await f.create();
      await f.archive(id);
      await f.git('branch', '-m', 'published');
      await f.git('switch', '-c', 'follow-up');
      await f.git('branch', '-d', 'retired');
      f.events.length = 0;
      await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
      expect(f.events).toEqual([]);
      expect(await f.workspaces.getById(id)).toMatchObject({
        branch: 'draft',
        status: 'archived',
      });
      expect((await f.git('branch', '--show-current')).stdout).toBe(
        'follow-up',
      );
      expect((await f.git('branch', '--list', 'retired')).stdout).toBe('');
    });

    it('keeps the archive when a new branch takes a temporary name', async () => {
      const f = await launch();
      await f.git('switch', '-c', 'draft');
      const id = await f.create();
      await f.archive(id);
      await f.git('branch', '-m', 'review');
      await f.git('branch', '-m', 'published');
      await f.git('switch', '-c', 'review', 'published');
      f.events.length = 0;
      await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
      expect(f.events).toEqual([]);
      expect(await f.workspaces.getById(id)).toMatchObject({
        branch: 'draft',
        status: 'archived',
      });
      expect((await f.git('branch', '--show-current')).stdout).toBe('review');
      expect((await f.git('branch', '--list', 'published')).stdout.trim()).toBe(
        'published',
      );
    });

    it('preserves the archived row when a newly created branch is renamed before restart', async () => {
      const f = await launch();
      const id = await f.create();
      await f.archive(id);
      await f.git('switch', '-c', 'draft');
      await f.git('branch', '-m', 'review');
      await f.git('branch', '-m', 'release/ready');
      f.events.length = 0;
      await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
      expect(f.events).toEqual([]);
      expect(await f.workspaces.getById(id)).toMatchObject({
        branch: 'main',
        status: 'archived',
      });
      expect((await f.git('branch', '--show-current')).stdout).toBe(
        'release/ready',
      );
    });

    it('preserves the archive after checkout from a temporary branch name', async () => {
      const f = await launch();
      const id = await f.create();
      await f.archive(id);
      await f.git('branch', 'draft', 'main');
      await f.git('branch', '-m', 'draft', 'review');
      await f.git('branch', 'child', 'review');
      await f.git('branch', '-m', 'review', 'published');
      await f.git('switch', 'child');
      f.events.length = 0;
      await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
      expect(f.events).toEqual([]);
      expect(await f.workspaces.getById(id)).toMatchObject({
        branch: 'main',
        status: 'archived',
      });
      expect((await f.git('branch', '--show-current')).stdout).toBe('child');
    });

    it('keeps the archive when a new swap participant supplies a child branch', async () => {
      const f = await launch();
      await f.git('branch', 'existing');
      const id = await f.create();
      await f.archive(id);
      await f.git('branch', 'draft', 'main');
      await f.git('branch', '-m', 'draft', 'holding');
      await f.git('branch', 'child', 'holding');
      await f.git('branch', '-m', 'existing', 'draft');
      await f.git('branch', '-m', 'holding', 'existing');
      await f.git('switch', 'child');
      f.events.length = 0;
      await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
      expect(f.events).toEqual([]);
      expect(await f.workspaces.getById(id)).toMatchObject({
        branch: 'main',
        status: 'archived',
      });
      expect((await f.git('branch', '--show-current')).stdout).toBe('child');
    });

    it('keeps the archive when a temporary name connects two swaps', async () => {
      const f = await launch();
      await f.git('branch', 'first');
      await f.git('branch', 'second');
      const id = await f.create();
      await f.archive(id);
      await f.git('branch', 'parent', 'main');
      await f.git('branch', '-m', 'parent', 'holding');
      await f.git('branch', 'child', 'holding');
      await f.git('branch', '-m', 'child', 'waiting');
      await f.git('branch', '-m', 'first', 'parent');
      await f.git('branch', '-m', 'second', 'child');
      await f.git('branch', '-m', 'holding', 'first');
      await f.git('branch', '-m', 'waiting', 'second');
      await f.git('switch', 'second');
      f.events.length = 0;
      await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
      expect(f.events).toEqual([]);
      expect(await f.workspaces.getById(id)).toMatchObject({
        branch: 'main',
        status: 'archived',
      });
      expect((await f.git('branch', '--show-current')).stdout).toBe('second');
    });

    it.each([
      ['first', false],
      ['relay', false],
      ['relay', true],
    ] as const)(
      'keeps the archive when a second swap inherits the new tip through %s (round trip %s)',
      async (sourceName, roundTrip) => {
        const f = await launch();
        await f.git('branch', 'first');
        await f.git('branch', 'second');
        await f.git('switch', '-c', 'base');
        await writeFile(f.file, 'source');
        await f.git('add', 'README.md');
        await f.git('commit', '-m', 'Source');
        const source = (await f.git('rev-parse', 'HEAD')).stdout;
        await f.git('switch', 'main');
        const id = await f.create();
        await f.archive(id);
        await f.git('branch', 'parent', 'base');
        await f.git('branch', '-m', 'parent', 'holding');
        await f.git('branch', '-m', 'first', 'parent');
        await f.git('branch', '-m', 'holding', 'first');
        if (sourceName === 'relay') {
          await f.git('branch', 'bridge', 'first');
          await f.git('branch', '-m', 'bridge', 'relay');
        }
        await f.git('branch', 'child', sourceName);
        if (roundTrip) await f.git('branch', '-m', 'relay', 'bridge');
        await f.git('branch', '-m', 'child', 'waiting');
        await f.git('branch', '-m', 'second', 'child');
        await f.git('branch', '-m', 'waiting', 'second');
        await f.git('switch', 'second');
        f.events.length = 0;
        await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
        expect(f.events).toEqual([]);
        expect(await f.workspaces.getById(id)).toMatchObject({
          branch: 'main',
          status: 'archived',
        });
        expect((await f.git('rev-parse', 'HEAD')).stdout).toBe(source);
        expect((await f.git('branch', '--show-current')).stdout).toBe('second');
      },
    );

    it('preserves the archived registration when a new branch swaps names with an existing branch', async () => {
      const f = await launch();
      await f.git('switch', '-c', 'existing');
      const id = await f.create();
      await f.archive(id);
      await f.git('switch', '-c', 'fresh');
      await f.git('branch', '-m', 'holding');
      await f.git('branch', '-m', 'existing', 'fresh');
      await f.git('branch', '-m', 'existing');
      f.events.length = 0;
      await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
      expect(f.events).toEqual([]);
      expect(await f.workspaces.getById(id)).toMatchObject({
        branch: 'existing',
        status: 'archived',
      });
      expect((await f.git('branch', '--show-current')).stdout).toBe('existing');
    });

    it('preserves the archive when two new branches swap before restart', async () => {
      const f = await launch();
      const id = await f.create();
      await f.archive(id);
      await f.git('branch', 'left', 'main');
      await f.git('branch', 'right', 'left');
      await f.git('switch', 'right');
      await f.git('branch', '-m', 'holding');
      await f.git('branch', '-m', 'left', 'right');
      await f.git('branch', '-m', 'left');
      f.events.length = 0;
      await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
      expect(f.events).toEqual([]);
      expect(await f.workspaces.getById(id)).toMatchObject({
        branch: 'main',
        status: 'archived',
      });
      expect((await f.git('branch', '--show-current')).stdout).toBe('left');
    });

    it('keeps the daily project archived when Git deletes its former branch', async () => {
      const f = await launch();
      await f.git('switch', '-c', 'topic/done');
      const id = await f.create();
      await f.archive(id);
      await f.git('switch', 'main');
      await f.git('branch', '-d', 'topic/done');
      f.events.length = 0;
      await expect(f.restart()).rejects.toMatchObject({ code: 'conflict' });
      expect(f.events).toEqual([]);
      expect(await f.workspaces.getById(id)).toMatchObject({
        branch: 'topic/done',
        status: 'archived',
      });
      expect((await f.git('branch', '--list', 'topic/done')).stdout).toBe('');
    });

    it('keeps the daily project archived when a branch advances beyond the launch commit', async () => {
      const f = await launch();
      const id = await f.create();
      await f.archive(id);
      await f.git('switch', '-c', 'topic/notes');
      await writeFile(f.file, 'topic');
      await f.git('add', 'README.md');
      await f.git('commit', '-m', 'Edit notes');
      const tip = (await f.git('rev-parse', 'HEAD')).stdout;
      await f.git('switch', 'main');
      expect((await f.git('rev-parse', 'HEAD')).stdout).not.toBe(tip);
      await f.git('switch', 'topic/notes');
      f.events.length = 0;
      await expect(f.restore(id)).rejects.toMatchObject({ code: 'conflict' });
      expect(f.events).toEqual([]);
      expect(await f.workspaces.getById(id)).toMatchObject({
        status: 'archived',
      });
      expect((await f.git('rev-parse', 'HEAD')).stdout).toBe(tip);
      expect(await readFile(f.file, 'utf8')).toBe('topic');
    });
  },
);
