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
import { DevShellDiff } from './devShellDiff';
import { diffDigest } from './devShellDiffGit';
import { DiffService } from '../diff';
import { GitService } from '../git';
import { openDb } from '../db';
import { DiffCommentsRepo } from '../db/repos/comments';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { ProjectsRepo } from '../db/repos/projects';
import type { DiffScope } from '@shared/review';

const workspaceId = 'dev-workspace';
const branch = 'feature/tauri-dev-shell';
const query = {
  workspaceId,
  targetRef: 'main',
  scope: { kind: 'all' },
} as const;
let temporary: string,
  root: string,
  repo: string,
  worktree: string,
  profile: string,
  digest: string;
let session: DevShellDiff;
let ticket = 0;
const read = (channel: string, arg: unknown, feed = 1) =>
  session.invoke(channel, { ticket: ++ticket, feed, arg });

describe.runIf(process.platform === 'darwin')(
  'offline diff read authority',
  () => {
    beforeAll(async () => {
      const { seedDiffFixture } = await vi.importActual<{
        seedDiffFixture(
          repo: string,
          wt: string,
          branch: string,
        ): Promise<void>;
      }>('../../../scripts/tauri-dev-shell-diff-fixture.mjs');
      temporary = await mkdtemp(join(tmpdir(), 'diff-test-'));
      root = await realpath(temporary);
      repo = join(root, 'repository');
      worktree = join(root, 'managed-worktrees', 'development');
      profile = join(root, 'runtime-profile');
      await mkdir(join(root, 'managed-worktrees'), { mode: 0o700 });
      await mkdir(repo, { mode: 0o700 });
      await mkdir(profile, { mode: 0o700 });
      await writeFile(join(profile, 'app.db'), '', { mode: 0o600 });
      await seedDiffFixture(repo, worktree, branch);
      digest = await diffDigest(repo, worktree, profile);
    }, 15000);

    afterAll(async () => {
      if (temporary) removeTestDirectory(temporary);
    });

    beforeEach(() => {
      session = new DevShellDiff(repo, worktree, profile, digest);
      ticket = 0;
    });
    afterEach(async () => {
      await session?.close();
      expect(await diffDigest(repo, worktree, profile)).toBe(digest);
    });
    it('refuses stale file requests after replacing the selection', async () => {
      await read('diff:menu', { workspaceId, targetRef: 'main' });
      await read('diff:query', query);
      await read('diff:query', { ...query, scope: { kind: 'uncommitted' } });
      await expect(
        read('diff:fileQuery', { ...query, path: 'story.txt' }),
      ).rejects.toThrow();
    });
    it('blocks binary and oversize previews while keeping the list usable', async () => {
      await read('diff:menu', { workspaceId, targetRef: 'main' });
      await read('diff:query', query);
      for (const path of ['binary.dat', 'large.txt']) {
        await expect(
          read('diff:fileQuery', { ...query, path }),
        ).rejects.toThrow();
      }
      await expect(
        read('diff:fileQuery', { ...query, path: 'story.txt' }),
      ).resolves.toMatchObject({
        oldContent: 'Before\n',
        newContent: 'After\n',
      });
    });
    it('agrees with Electron services for each scope and supported file without starting a watcher', async () => {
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
      const electron = new DiffService({
        git: new GitService(),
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
        const menu = await electron.menu(workspaceId);
        expect(await read('diff:menu', { workspaceId })).toStrictEqual(menu);
        expect(menu.commits).toHaveLength(3);
        const scopes: DiffScope[] = [
          { kind: 'all' },
          { kind: 'uncommitted' },
          ...menu.commits.map(({ sha }) => ({ kind: 'commit' as const, sha })),
        ];
        for (const scope of scopes) {
          const request = { workspaceId, targetRef: menu.targetRef, scope };
          const { baseRef, headRef, files } =
            await electron.getDiffForQuery(request);
          expect(await read('diff:query', request)).toStrictEqual({
            baseRef,
            headRef,
            files,
          });
          if (scope.kind === 'commit' && scope.sha === menu.commits[0]?.sha)
            expect(files).toEqual([]);
          for (const { path } of files) {
            if (['binary.dat', 'large.txt'].includes(path)) continue;
            const expected = await electron.fileDiffForQuery(request, path);
            expect(
              await read('diff:fileQuery', { ...request, path }),
            ).toStrictEqual(expected);
          }
        }
        const second = await electron.menu(workspaceId, 'milestone');
        expect(second.commits.length).toBeLessThan(menu.commits.length);
        expect(
          await read('diff:menu', { workspaceId, targetRef: 'milestone' }),
        ).toStrictEqual(second);
        await expect(
          read('diff:query', {
            workspaceId,
            targetRef: 'milestone',
            scope: { kind: 'commit', sha: menu.commits[2]?.sha },
          }),
        ).rejects.toThrow();
      } finally {
        vi.unstubAllEnvs();
        electron.stopAll();
        await db.destroy();
      }
    }, 60000);
    it('requires a fresh menu and selected list for this feed and monotonic ticket', async () => {
      const arg = { ...query, path: 'story.txt' };
      await expect(read('diff:query', query)).rejects.toThrow();
      await read('diff:menu', { workspaceId, targetRef: 'main' });
      await expect(read('diff:fileQuery', arg)).rejects.toThrow();
      await read('diff:query', query);
      await expect(
        session.invoke('diff:fileQuery', { ticket, feed: 1, arg }),
      ).rejects.toThrow();
      await expect(read('diff:fileQuery', arg, 2)).rejects.toThrow();
      await read('diff:menu', { workspaceId, targetRef: 'main' }, 2);
      await expect(read('diff:query', query, 1)).rejects.toThrow();
    });
    it('rejects unknown routes, malformed and foreign input, revision syntax and unlisted paths', async () => {
      for (const route of [
        'git:workingChanges',
        'diff:get',
        'comment:list',
        'git:setBaseBranch',
        'workspace:update',
        '__harness:fixtureDiffEnabled',
      ]) {
        await expect(read(route, { workspaceId })).rejects.toThrow();
      }
      for (const arg of [
        null,
        { workspaceId: 'other' },
        { workspaceId, extra: 1 },
        ...[
          'main~1',
          '--help',
          'main:story.txt',
          'refs/heads/main',
          'HEAD',
          'main..milestone',
        ].map((targetRef) => ({ workspaceId, targetRef })),
      ]) {
        await expect(read('diff:menu', arg)).rejects.toThrow();
      }
      await read('diff:menu', { workspaceId, targetRef: 'main' });
      for (const scope of [
        { kind: 'all', sha: '0'.repeat(40) },
        { kind: 'commit', sha: 'abcd' },
        { kind: 'commit', sha: '0'.repeat(40) },
        { kind: 'unsupported' },
      ]) {
        await expect(read('diff:query', { ...query, scope })).rejects.toThrow();
      }
      await read('diff:query', query);
      for (const path of [
        '.git',
        'a/../story.txt',
        '/story.txt',
        'story.txt/',
        './story.txt',
        'a//story.txt',
        'story.txt\n',
        'a\\story.txt',
        'C:/story.txt',
        '*.txt',
        ':(glob)*',
        'other.txt',
        'story.txt\0',
        'x'.repeat(513),
      ]) {
        await expect(
          read('diff:fileQuery', { ...query, path }),
        ).rejects.toThrow();
      }
      await expect(
        read('diff:fileQuery', {
          ...query,
          path: 'story.txt',
          oldPath: 'other.txt',
        }),
      ).rejects.toThrow();
    });
  },
);
