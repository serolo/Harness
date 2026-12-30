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
  },
);
