import type { spawn, SpawnOptions } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import {
  appendFile,
  mkdtemp,
  readFile,
  realpath,
  rename,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DiffQuery, DiffSet, FileDiff } from '@shared/review';
import { openDbAtPath } from '../db/openAtPath';
import { ProjectsRepo } from '../db/repos/projects';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { removeTestDirectory } from '../test-utils';
import { DevShellPtyRegistry } from './devShellPty';
import { DevShellWorkspaceSession } from './devShellWorkspace';
import {
  DevShellWorkspaceReview,
  readOfflineAgentPins,
  readOfflineEnvironmentPins,
  readOfflineIntegrationsPins,
} from './devShellWorkspaceReview';

vi.mock('node:fs', async (load) => ({ ...(await load<typeof fs>()) }));

// As in the ordinary registration suite, use the Electron ABI for the real
// launcher seeder. All sandboxed Git invocations use the original executable.
vi.mock('node:child_process', async (load) => {
  const actual = await load<{ spawn: typeof spawn }>();
  return {
    ...actual,
    spawn: (file: string, args: string[], options: SpawnOptions) =>
      file === 'fixture-electron-node'
        ? actual.spawn(process.execPath, args, {
            ...options,
            env: { ...options.env, ELECTRON_RUN_AS_NODE: '1' },
          })
        : actual.spawn(file, args, options),
  };
});

const workspaceId = 'dev-workspace';
const path = 'README.md';
const query = {
  workspaceId,
  targetRef: 'main',
  scope: { kind: 'uncommitted' },
} as const satisfies DiffQuery;
const selected = { ...query, path };
const oldContent = '# Disposable Tauri development workspace\n';
const append = '\nTracked comparison edit.\n';
const net = {
  baseRef: 'HEAD',
  headRef: 'HEAD',
  files: [
    { path, oldPath: null, change: 'modified', additions: 2, deletions: 0 },
  ],
} satisfies DiffSet;
const preview = {
  path,
  oldContent,
  newContent: oldContent + append,
  hunks: [
    {
      oldStart: 1,
      oldLines: 1,
      newStart: 1,
      newLines: 3,
      lines: [
        ' # Disposable Tauri development workspace',
        '+',
        '+Tracked comparison edit.',
      ],
    },
  ],
} satisfies FileDiff;

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const dispose of cleanup.splice(0).reverse()) await dispose();
});

async function launch(changed = true) {
  const temp = await mkdtemp(join(tmpdir(), 'harness-tauri-dev-shell-'));
  cleanup.push(() => removeTestDirectory(temp));
  const root = await realpath(temp);
  const { createSyntheticFixture } = await vi.importActual<{
    createSyntheticFixture(options: Record<string, unknown>): Promise<{
      repositoryRoot: string;
      runtimeProfileRoot: string;
      managedWorktreeRoot: string;
      lifecycleJournalRoot: string;
      worktreeRoot: string;
    }>;
  }>('../../../scripts/tauri-dev-shell.mjs');
  const {
    worktreeRoot,
    repositoryRoot,
    runtimeProfileRoot,
    managedWorktreeRoot,
    lifecycleJournalRoot,
  } = await createSyntheticFixture({
    ordinaryReview: true,
    sessionRoot: root,
    stagePlan: {
      externalBinaryTarget: 'fixture-electron-node',
      resourceTarget: process.cwd(),
    },
  });
  const readme = join(worktreeRoot, path);
  if (changed) await appendFile(readme, append);
  const { prepareWorkspaceReview, workspaceReviewSeal } =
    await vi.importActual<{
      prepareWorkspaceReview(root: string): Promise<string>;
      workspaceReviewSeal(root: string): string;
    }>('../../../scripts/tauri-dev-shell-workspace-review.mjs');
  const digest = await prepareWorkspaceReview(root);
  const db = openDbAtPath(join(runtimeProfileRoot, 'app.db'));
  cleanup.push(() => db.destroy());
  const projects = new ProjectsRepo(db);
  const workspaces = new WorkspacesRepo(db);
  const workspace = await DevShellWorkspaceSession.open({
    authority: {
      repositoryRoot,
      runtimeProfileRoot,
      managedWorktreeRoot,
      lifecycleJournalRoot,
      gitExecutable: '/usr/bin/git',
      projectId: 'dev-project',
      initialWorkspaceId: workspaceId,
    },
    projects,
    workspaces,
    ptys: new DevShellPtyRegistry(new Map(), { spawn: vi.fn() }),
    emit: vi.fn(),
  });
  cleanup.push(() => workspace.close());
  const open = (seal = digest) => {
    const review = new DevShellWorkspaceReview(root, seal, workspace);
    cleanup.push(() => review.close());
    return review;
  };
  const review = open();
  const list = (ticket: number, arg: unknown = query, feed = 1) =>
    review.request('diff:query', { feed, ticket, arg });
  const file = (
    ticket: number,
    list: number,
    arg: unknown = selected,
    feed = 1,
  ) => review.request('diff:fileQuery', { feed, ticket, list, arg });
  const snapshot = async () => ({
    checkout: workspaceReviewSeal(root),
    workspace: await workspaces.getById(workspaceId),
    project: await projects.getById('dev-project'),
    marker: await readFile(join(root, 'control', 'workspace-review.json')),
  });
  return { list, file, review, snapshot, db, workspaces, open, root, readme };
}

describe.runIf(process.platform === 'darwin' && process.arch === 'arm64')(
  'ordinary combined diff',
  () => {
    it.each(['repository', 'managed-worktrees/development'])(
      'requires README-only membership in %s for ordinary and legacy settings',
      async (dir) => {
        const { root, open, snapshot } = await launch(false);
        const marker = join(root, 'control', 'workspace-review.json');
        const source = JSON.parse((await snapshot()).marker.toString()) as {
          manifest: [string, number[], string[] | string | null][];
          combined?: unknown;
        };
        const readers = [
          readOfflineAgentPins,
          readOfflineEnvironmentPins,
          readOfflineIntegrationsPins,
        ];
        for (const legacy of [false, true]) {
          const data = structuredClone(source);
          if (legacy) delete data.combined;
          const row = data.manifest.find(([name]) => name === dir);
          if (!row || !Array.isArray(row[2])) throw Error('missing directory');
          for (const extra of [false, true]) {
            if (extra) row[2].push('alpha.txt');
            const bytes = JSON.stringify(data);
            await writeFile(marker, bytes);
            const seal = createHash('sha256').update(bytes).digest('hex');
            expect.soft(open(seal).combinedOnly).toBe(extra);
            for (const read of readers) {
              if (extra) expect.soft(() => read(root, seal)).toThrow();
              else expect(read(root, seal)).toHaveProperty('profile');
            }
          }
        }
      },
      15000,
    );

    it('checks the opened file against its original manifest before reading a byte', async () => {
      const { list, file, readme } = await launch();
      await list(1);
      const original = await vi.importActual<typeof fs>('node:fs');
      const { ino } = original.lstatSync(readme);
      // Only metadata changes. The first path check sees the original file.
      // All later observations, including descriptor stats, agree on a new ID.
      let checked = false;
      vi.spyOn(fs, 'lstatSync').mockImplementation((name) => {
        const info = original.lstatSync(name);
        if (name === readme) {
          if (checked) info.ino++;
          checked = true;
        }
        return info;
      });
      vi.spyOn(fs, 'fstatSync').mockImplementation((fd) => {
        const info = original.fstatSync(fd);
        if (info.ino === ino) info.ino++;
        return info;
      });
      const read = vi.fn();
      vi.spyOn(fs, 'readSync').mockImplementation((fd, ...args) => {
        if (original.fstatSync(fd).ino === ino) read();
        return original.readSync(fd, ...args);
      });
      await expect(file(2, 1)).rejects.toMatchObject({ code: 'conflict' });
      expect(checked).toBe(true);
      expect(read).not.toHaveBeenCalled();
    }, 15000);

    it('returns an empty HEAD comparison without granting README selection on a clean checkout', async () => {
      const { list, file, snapshot } = await launch(false);
      const before = await snapshot();
      await expect(list(1)).resolves.toStrictEqual({ ...net, files: [] });
      await expect(file(2, 1)).rejects.toThrow();
      expect(await snapshot()).toStrictEqual(before);
    }, 15000);

    it('delivers the exact lazy HEAD preview and keeps both area and Files permissions independent', async () => {
      const { list, file, review, snapshot } = await launch();
      const before = await snapshot();
      const gitFile = { workspaceId, path, area: 'unstaged' };
      await review.request('workspace:listDirectory', {
        feed: 1,
        ticket: 1,
        arg: { workspaceId, path: '' },
      });
      await review.request('git:workingChanges', {
        feed: 1,
        ticket: 1,
        arg: { workspaceId },
      });
      await expect(file(1, 1)).rejects.toThrow();
      await expect(list(2)).resolves.toStrictEqual(net);
      await expect(file(3, 2)).resolves.toStrictEqual(preview);
      await expect(
        review.request('workspace:readFile', {
          feed: 1,
          ticket: 2,
          arg: { workspaceId, path },
        }),
      ).resolves.toStrictEqual({ path, content: preview.newContent });
      await expect(
        review.request('git:fileChange', { feed: 1, ticket: 2, arg: gitFile }),
      ).resolves.toStrictEqual(preview);
      await expect(file(4, 2)).resolves.toStrictEqual(preview);
      expect(await snapshot()).toStrictEqual(before);
    }, 15000);

    it('retires the same-path preview on rejected refresh, list replacement, feed replacement and close', async () => {
      const { list, file, review } = await launch();
      await expect(list(1)).resolves.toStrictEqual(net);
      await expect(list(2, { ...query, targetRef: 'HEAD' })).rejects.toThrow();
      await expect(file(3, 1)).rejects.toThrow();
      await list(4);
      await list(5);
      await expect(file(6, 4)).rejects.toThrow();
      await list(7);
      await expect(file(8, 7)).resolves.toStrictEqual(preview);
      await expect(file(8, 7)).rejects.toThrow();
      await expect(file(9, 7, selected, 2)).rejects.toThrow();
      await expect(list(10, query, 2)).resolves.toStrictEqual(net);
      await expect(file(11, 10, selected, 1)).rejects.toThrow();
      review.close();
      await expect(file(12, 10, selected, 2)).rejects.toThrow();
    }, 15000);

    it('supersedes an in-flight selection before returning bytes, including at the identical destination', async () => {
      const { list, file } = await launch();
      await expect(list(1)).resolves.toStrictEqual(net);
      // Both requests enter before the serialized SQLite owner can resume.
      const first = file(2, 1);
      const second = file(3, 1);
      await Promise.all([
        expect(first).rejects.toThrow(),
        expect(second).resolves.toStrictEqual(preview),
      ]);
      const pending = file(4, 1);
      const refresh = list(5);
      await Promise.all([
        expect(pending).rejects.toThrow(),
        expect(refresh).resolves.toStrictEqual(net),
      ]);
      await expect(file(6, 5)).resolves.toStrictEqual(preview);
    }, 15000);

    it('requires exact request shapes, current list membership and a private list identity', async () => {
      const { list, file, review } = await launch();
      let sequence = 0;
      await expect(list(++sequence)).resolves.toStrictEqual(net);
      const getter = vi.fn(() => 'uncommitted');
      for (const arg of [
        { ...query, workspaceId: 'other' },
        { ...query, targetRef: 'refs/heads/main' },
        { ...query, scope: { kind: 'all' } },
        { ...query, scope: { kind: 'commit', sha: '1'.repeat(40) } },
        { ...query, scope: { kind: 'uncommitted', extra: true } },
        { ...query, scope: Object.create(query.scope) },
        {
          ...query,
          scope: Object.defineProperty({}, 'kind', {
            get: getter,
            enumerable: true,
          }),
        },
        { ...query, path },
      ])
        await expect(list(++sequence, arg)).rejects.toThrow();
      expect(getter).not.toHaveBeenCalled();
      for (const arg of [
        ...[
          '.git',
          'readme.md',
          '../README.md',
          '/README.md',
          'a\\README.md',
          'README.md\0',
          'new.txt',
        ].map((path) => ({ ...selected, path })),
        { ...selected, area: 'unstaged' },
        { ...selected, targetRef: 'HEAD' },
        { ...selected, workspaceId: 'other' },
        { ...selected, scope: { kind: 'all' } },
      ]) {
        const id = ++sequence;
        await list(id);
        await expect(file(++sequence, id, arg)).rejects.toThrow();
      }
      for (const fields of [
        {},
        { list: 0 },
        { list: '1' },
        { list: Number.MAX_SAFE_INTEGER + 1 },
      ]) {
        await list(++sequence);
        await expect(
          review.request('diff:fileQuery', {
            feed: 1,
            ticket: ++sequence,
            arg: selected,
            ...fields,
          }),
        ).rejects.toThrow();
      }
      for (const route of [
        'diff:menu',
        'diff:commits',
        'diff:get',
        'diff:file',
        'git:stage',
        'git:unstage',
      ]) {
        await expect(
          review.request(route, { feed: 1, ticket: ++sequence, arg: query }),
        ).rejects.toThrow();
      }
    }, 15000);

    for (const route of ['diff:query', 'diff:fileQuery'] as const) {
      it.each([
        ['projects', 100, 'before'],
        ['projects', 100, 'during'],
        ['workspaces', 200, 'before'],
        ['workspaces', 200, 'during'],
      ] as const)(
        `withholds ${route} if %s.created_at (%i) changes %s the read`,
        async (table, createdAt, phase) => {
          const { db, workspaces, review, list, file } = await launch();
          const deliver = vi.fn();
          const setTime = (value: number) =>
            db
              .updateTable(table)
              .set({ created_at: value })
              .where(
                'id',
                '=',
                table === 'projects' ? 'dev-project' : workspaceId,
              )
              .executeTakeFirstOrThrow();
          await review.request('workspace:listDirectory', {
            feed: 1,
            ticket: 1,
            arg: { workspaceId, path: '' },
          });
          await review.request('git:workingChanges', {
            feed: 1,
            ticket: 1,
            arg: { workspaceId },
          });
          await expect(list(1)).resolves.toStrictEqual(net);
          if (phase === 'before') await setTime(createdAt + 1);
          else {
            // Return the original registration at admission. Only the
            // delivery check sees the subsequent SQLite change.
            const get = workspaces.getById.bind(workspaces);
            vi.spyOn(workspaces, 'getById').mockImplementationOnce(
              async (id) => {
                const row = await get(id);
                await setTime(createdAt + 1);
                return row;
              },
            );
          }
          const read = vi.spyOn(fs, 'readSync');
          const payload =
            route === 'diff:query'
              ? { feed: 1, ticket: 2, arg: query }
              : { feed: 1, ticket: 2, list: 1, arg: selected };
          await expect(
            review.request(route, payload, deliver).then(() => 'delivered'),
          ).rejects.toMatchObject({ code: 'conflict' });
          expect(deliver).not.toHaveBeenCalled();
          if (phase === 'before') expect(read).not.toHaveBeenCalled();
          else expect(read).toHaveBeenCalled();
          read.mockRestore();
          // An invalid Combined owner leaves the two area leases intact.
          await expect(
            review.request('workspace:readFile', {
              feed: 1,
              ticket: 2,
              arg: { workspaceId, path },
            }),
          ).resolves.toStrictEqual({ path, content: preview.newContent });
          await expect(
            review.request('git:fileChange', {
              feed: 1,
              ticket: 2,
              arg: { workspaceId, path, area: 'unstaged' },
            }),
          ).resolves.toStrictEqual(preview);
          await setTime(createdAt);
          await expect(file(3, 1)).rejects.toThrow();
        },
        15000,
      );
    }

    it('rejects selection and refresh after SQLite registration is archived', async () => {
      const { list, file, workspaces } = await launch();
      await expect(list(1)).resolves.toStrictEqual(net);
      await workspaces.update(workspaceId, {
        status: 'archived',
        archivedAt: 12345,
        worktreePath: null,
      });
      await expect(file(2, 1)).rejects.toMatchObject({ code: 'conflict' });
      await expect(list(3)).rejects.toMatchObject({ code: 'conflict' });
    }, 15000);

    it.each(['readme', 'marker', 'index', 'symlink'] as const)(
      'refuses %s replacement, even on refresh or restart with the original digest',
      async (kind) => {
        const { list, file, open, root, readme } = await launch();
        await expect(list(1)).resolves.toStrictEqual(net);
        const target =
          kind === 'marker'
            ? join(root, 'control', 'workspace-review.json')
            : kind === 'index'
              ? join(
                  root,
                  'repository',
                  '.git',
                  'worktrees',
                  'development',
                  'index',
                )
              : readme;
        const backup = join(root, 'original');
        await rename(target, backup);
        if (kind === 'symlink') await symlink(backup, target);
        else await writeFile(target, await readFile(backup), { mode: 0o600 });
        await expect(file(2, 1)).rejects.toMatchObject({ code: 'conflict' });
        await expect(list(3)).rejects.toMatchObject({ code: 'conflict' });
        await expect(
          open().request('diff:query', { feed: 2, ticket: 1, arg: query }),
        ).rejects.toMatchObject({ code: 'conflict' });
      },
      15000,
    );
  },
);
