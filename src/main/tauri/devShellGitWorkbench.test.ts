import {
  beforeAll,
  afterAll,
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
} from 'vitest';
import { mkdtemp, mkdir, writeFile, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeTestDirectory } from '../test-utils';
import { DevShellGitWorkbench } from './devShellGitWorkbench';
import { diffDigest } from './devShellDiffGit';
import { DiffService } from '../diff';
import { GitService } from '../git';
import { openDb } from '../db';
import { DiffCommentsRepo } from '../db/repos/comments';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { ProjectsRepo } from '../db/repos/projects';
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
let temporary: string,
  root: string,
  repo: string,
  worktree: string,
  profile: string,
  digest: string;
let session: DevShellGitWorkbench;
let ticket = 0;
const read = (channel: string, arg: unknown, feed = 1) =>
  session.invoke(channel, { ticket: ++ticket, feed, arg });

async function fixture() {
  const { seedDiffFixture } = await vi.importActual<{
    seedDiffFixture(repo: string, wt: string, branch: string): Promise<void>;
  }>('../../../scripts/tauri-dev-shell-diff-fixture.mjs');
  const temporary = await mkdtemp(join(tmpdir(), 'workbench32-'));
  const root = await realpath(temporary);
  const repo = join(root, 'repository');
  const worktree = join(root, 'managed-worktrees', 'development');
  const profile = join(root, 'runtime-profile');
  await mkdir(join(root, 'managed-worktrees'), { mode: 0o700 });
  await mkdir(repo, { mode: 0o700 });
  await mkdir(profile, { mode: 0o700 });
  await writeFile(join(profile, 'app.db'), '', { mode: 0o600 });
  await seedDiffFixture(repo, worktree, branch);
  return { temporary, root, repo, worktree, profile };
}

describe.runIf(process.platform === 'darwin')('offline Git workbench', () => {
  beforeAll(async () => {
    ({ temporary, root, repo, worktree, profile } = await fixture());
    digest = await diffDigest(repo, worktree, profile);
  }, 15000);

  afterAll(async () => {
    if (temporary) removeTestDirectory(temporary);
  });

  beforeEach(() => {
    session = new DevShellGitWorkbench(repo, worktree, profile, digest);
    ticket = 0;
  });
  afterEach(async () => {
    await session?.close();
    expect(await diffDigest(repo, worktree, profile)).toBe(digest);
  });
  it('isolates staged and unstaged areas even for a partially staged path', async () => {
    await read('git:workingChanges', { workspaceId });
    const preview = (area: string, path: string) =>
      read('git:fileChange', { workspaceId, area, path });
    await expect(preview('staged', 'story.txt')).rejects.toThrow();
    await expect(preview('unstaged', 'staged.txt')).rejects.toThrow();
    await expect(preview('staged', 'partial.txt')).resolves.toMatchObject({
      oldContent: 'One\nTwo\n',
      newContent: 'Staged\nTwo\n',
    });
    await expect(preview('unstaged', 'partial.txt')).resolves.toMatchObject({
      oldContent: 'Staged\nTwo\n',
      newContent: 'Staged\nUnstaged',
    });
  });
  it('matches both real Electron handlers on one sealed checkout', async () => {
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
      expect(state).toMatchObject({
        branch,
        upstream: 'main',
        ahead: 3,
        behind: 1,
        publishRef: null,
        publishAhead: 3,
        publishBehind: 0,
        baseRef: null,
        baseBehind: 0,
      });
      expect(state.unstaged).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: 'notes.txt',
            change: 'added',
            additions: 0,
            deletions: 0,
          }),
          expect.objectContaining({ path: 'obsolete.txt', change: 'deleted' }),
        ]),
      );
      expect(state.staged).toContainEqual(
        expect.objectContaining({
          path: 'new.txt',
          oldPath: 'old.txt',
          change: 'renamed',
        }),
      );
      expect(await read('git:workingChanges', { workspaceId })).toStrictEqual(
        state,
      );
      for (const area of ['staged', 'unstaged'] as const) {
        for (const { path } of state[area]) {
          const arg = { workspaceId, area, path };
          if (['binary.dat', 'large.txt'].includes(path)) {
            await expect(read('git:fileChange', arg)).rejects.toThrow();
            continue;
          }
          const expected = await invoke('git:fileChange', arg);
          expect(await read('git:fileChange', arg)).toStrictEqual(expected);
        }
      }
      expect(electron.watch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
      electron.stopAll();
      handlers.clear();
      await db.destroy();
    }
  }, 60000);
  it('requires fresh listing on reload and rejects stale ticket, failed refresh and closed session', async () => {
    const preview = { workspaceId, area: 'staged', path: 'partial.txt' };
    await expect(read('git:fileChange', preview)).rejects.toThrow();
    await read('git:workingChanges', { workspaceId });
    await expect(
      session.invoke('git:fileChange', { ticket, feed: 1, arg: preview }),
    ).rejects.toThrow();
    await expect(read('git:fileChange', preview, 2)).rejects.toThrow();
    await read('git:workingChanges', { workspaceId }, 2);
    await expect(
      read('git:workingChanges', { workspaceId }, 1),
    ).rejects.toThrow();
    await expect(
      read('git:workingChanges', { workspaceId, extra: true }, 2),
    ).rejects.toThrow();
    await expect(read('git:fileChange', preview, 2)).rejects.toThrow();
    session.close();
    await expect(
      read('git:workingChanges', { workspaceId }, 2),
    ).rejects.toThrow();
  });
  it('never returns superseded successes even after switching back to the same pair', async () => {
    await read('git:workingChanges', { workspaceId });
    const preview = (area: string) =>
      read('git:fileChange', { workspaceId, area, path: 'partial.txt' });
    const results = await Promise.allSettled([
      preview('staged'),
      preview('unstaged'),
      preview('staged'),
    ]);
    expect(results).toMatchObject([
      { status: 'rejected' },
      { status: 'rejected' },
      {
        status: 'fulfilled',
        value: { oldContent: 'One\nTwo\n', newContent: 'Staged\nTwo\n' },
      },
    ]);
  });
  it('denies unrelated routes, foreign workspaces, source paths and path aliases', async () => {
    for (const channel of [
      'git:stage',
      'git:unstage',
      'git:commit',
      'git:stash',
      'git:push',
      'git:pull',
      'diff:menu',
      'diff:query',
      'diff:fileQuery',
      'workspace:update',
      '__harness:fixtureGitWorkbenchEnabled',
    ]) {
      await expect(read(channel, { workspaceId })).rejects.toThrow();
    }
    for (const arg of [
      null,
      { workspaceId: 'foreign' },
      { workspaceId, area: 'staged' },
    ]) {
      await expect(read('git:workingChanges', arg)).rejects.toThrow();
    }
    await read('git:workingChanges', { workspaceId });
    const file = { workspaceId, area: 'staged', path: 'partial.txt' };
    for (const arg of [
      { workspaceId, path: file.path },
      { ...file, workspaceId: 'foreign' },
      { ...file, area: 'Staged' },
      { ...file, oldPath: file.path },
      ...[
        'old.txt',
        './partial.txt',
        '../partial.txt',
        'partial.txt/',
        'partial.txt\0',
        '.git/config',
        'sub/../partial.txt',
        'sub\\partial.txt',
        'C:/partial.txt',
        '/partial.txt',
        ':(glob)*',
        '--help',
        'HEAD:partial.txt',
        'PARTIAL.txt',
        'committed file.txt',
      ].map((path) => ({ ...file, path })),
    ]) {
      await expect(read('git:fileChange', arg)).rejects.toThrow();
    }
  });
});

it.runIf(process.platform === 'darwin')(
  'blocks invalid UTF-8 as binary and allows a valid preview without relisting',
  async () => {
    const copy = await fixture();
    try {
      await writeFile(
        join(copy.worktree, 'notes.txt'),
        Buffer.from([0xc3, 0x28]),
      );
      const seal = await diffDigest(copy.repo, copy.worktree, copy.profile);
      const isolated = new DevShellGitWorkbench(
        copy.repo,
        copy.worktree,
        copy.profile,
        seal,
      );
      try {
        await isolated.invoke('git:workingChanges', {
          ticket: 1,
          feed: 1,
          arg: { workspaceId },
        });
        const preview = (ticket: number, path: string) =>
          isolated.invoke('git:fileChange', {
            ticket,
            feed: 1,
            arg: { workspaceId, area: 'unstaged', path },
          });
        await expect(preview(2, 'notes.txt')).rejects.toMatchObject({
          code: 'conflict',
          message: 'Binary file preview unavailable.',
        });
        await expect(preview(3, 'partial.txt')).resolves.toMatchObject({
          oldContent: 'Staged\nTwo\n',
          newContent: 'Staged\nUnstaged',
        });
      } finally {
        await isolated.close();
      }
      expect(await diffDigest(copy.repo, copy.worktree, copy.profile)).toBe(
        seal,
      );
    } finally {
      removeTestDirectory(copy.temporary);
    }
  },
  15000,
);
