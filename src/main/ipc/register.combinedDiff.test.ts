// Independent Electron reference for the disposable combined view. Never use
// the Tauri capture, projection or fixture generator to derive expectations.
import { execa } from 'execa';
import {
  mkdtemp,
  readFile,
  realpath,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileDiff } from '@shared/review';
import {
  combinedDiffCases,
  combinedDiffBoundaries,
  combinedDiffReadme,
  type CombinedDiffCase,
  type SeedFiles,
} from '../../test/tauriCombinedDiff';
import type { AppContext } from '../context';
import { openDb } from '../db';
import { DiffCommentsRepo } from '../db/repos/comments';
import { ProjectsRepo } from '../db/repos/projects';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { DiffService } from '../diff';
import { GitService } from '../git';
import { removeTestDirectory } from '../test-utils';
import { registerIpc } from './register';

type Handler = (event: unknown, arg: unknown) => Promise<unknown>;
const handlers = vi.hoisted(() => new Map<string, Handler>());
vi.mock('electron', () => ({
  app: {
    getName: () => 'test',
    getVersion: () => '0.0.0',
    getPath: () => '/tmp',
    isPackaged: false,
  },
  ipcMain: {
    handle: (name: string, fn: Handler) => handlers.set(name, fn),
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

const branch = 'feature/tauri-dev-shell';

async function apply(root: string, files: SeedFiles) {
  for (const [name, content] of Object.entries(files)) {
    const path = join(root, name);
    if (content === null) await unlink(path);
    else await writeFile(path, content, { mode: 0o600 });
  }
}

let temporary: string | undefined;
afterEach(() => {
  handlers.clear();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  if (temporary) removeTestDirectory(temporary);
  temporary = undefined;
});

const invoke = (channel: string, arg: unknown) =>
  handlers.get(channel)!({ sender: {} }, arg);
async function reference(
  seed: Pick<CombinedDiffCase, 'head' | 'index' | 'tree'>,
  run: (status: string) => Promise<void>,
) {
  temporary = await mkdtemp(join(tmpdir(), 'combined-reference-'));
  const root = await realpath(temporary);
  const repo = join(root, 'repository');
  const tree = join(root, 'development');
  // Git invoked from a parent Git hook can inherit another checkout's
  // GIT_DIR and GIT_INDEX_FILE even when the working directory changes.
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('GIT_')) vi.stubEnv(key, undefined);
  }
  vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null');
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  vi.stubEnv('GIT_TEMPLATE_DIR', '');
  vi.stubEnv('GIT_OPTIONAL_LOCKS', '0');
  vi.stubEnv('GIT_ALLOW_PROTOCOL', '');
  vi.stubEnv('GIT_TERMINAL_PROMPT', '0');
  const git = (cwd: string, ...args: string[]) => execa('git', args, { cwd });
  await git(root, 'init', '-b', 'main', repo);
  await git(repo, 'config', 'user.email', 'tauri-dev-shell@example.invalid');
  await git(repo, 'config', 'user.name', 'Harness Tauri Development');
  await apply(repo, { 'README.md': combinedDiffReadme, ...seed.head });
  await git(repo, 'add', '-A');
  await git(repo, 'commit', '-m', 'Seed disposable Tauri workspace');
  await git(repo, 'worktree', 'add', '-b', branch, tree);
  if (seed.index) {
    await apply(tree, seed.index);
    await git(tree, 'add', '-A');
  }
  if (seed.tree) await apply(tree, seed.tree);
  const status = async () =>
    (await git(tree, 'status', '--porcelain=v1')).stdout;
  const indexPath = (await git(tree, 'rev-parse', '--git-path', 'index'))
    .stdout;
  const before = await readFile(indexPath);
  const initial = await status();
  const db = openDb(join(root, 'reference.db'));
  try {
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
      worktreePath: tree,
      harness: 'codex',
      status: 'idle',
    });
    const service = new GitService();
    const diff = new DiffService({
      git: service,
      getWorkspace: async () => workspace,
      comments: new DiffCommentsRepo(db),
      emit: vi.fn(),
    });
    vi.spyOn(diff, 'watch').mockReturnValue({ stop: vi.fn() });
    try {
      registerIpc({
        git: service,
        diff,
        workspaces: { get: async () => workspace },
      } as unknown as AppContext);
      await run(initial);
      expect(await status()).toBe(initial);
      expect(await readFile(indexPath)).toStrictEqual(before);
    } finally {
      diff.stopAll();
    }
  } finally {
    await db.destroy();
  }
}

const query = {
  workspaceId: 'dev-workspace',
  targetRef: 'main',
  scope: { kind: 'uncommitted' },
};
describe.runIf(process.platform === 'darwin' && process.arch === 'arm64')(
  'Electron combined uncommitted reference',
  () => {
    it.each(combinedDiffCases)(
      'returns the net HEAD-to-working-tree DTOs for $name',
      async (seed) => {
        await reference(seed, async (status) => {
          expect(status).toBe(seed.status);
          await expect(invoke('diff:query', query)).resolves.toStrictEqual({
            baseRef: 'HEAD',
            headRef: 'HEAD',
            files: seed.rows.map(({ entry }) => entry),
          });
          for (const { entry, preview } of seed.rows) {
            await expect(
              invoke('diff:fileQuery', { ...query, path: entry.path }),
            ).resolves.toStrictEqual(preview);
          }
          if (seed.name === 'canceled') {
            await expect(
              invoke('diff:menu', {
                workspaceId: query.workspaceId,
                targetRef: 'main',
              }),
            ).resolves.toMatchObject({ uncommittedFileCount: 1 });
          }
        });
      },
      30000,
    );

    // These are deliberate Tauri restrictions. Electron returns decoded text,
    // including replacement characters, and has no 64 KiB preview ceiling.
    it.each(combinedDiffBoundaries)(
      'documents the Electron preview boundary for $name',
      async ({ path, bytes, additions }) => {
        await reference({ tree: { [path]: bytes } }, async (status) => {
          expect(status).toBe('?? ' + path);
          await expect(invoke('diff:query', query)).resolves.toStrictEqual({
            baseRef: 'HEAD',
            headRef: 'HEAD',
            files: [
              { path, oldPath: null, change: 'added', additions, deletions: 0 },
            ],
          });
          const file = (await invoke('diff:fileQuery', {
            ...query,
            path,
          })) as FileDiff;
          expect(file.path).toBe(path);
          expect(file.oldContent).toBe('');
          expect(file.newContent === bytes.toString('utf8')).toBe(true);
        });
      },
      30000,
    );

    it('rejects an unknown target and an escaping path before preview', async () => {
      await reference({}, async () => {
        await expect(
          invoke('diff:query', { ...query, targetRef: 'unlisted' }),
        ).rejects.toThrow('unknown target branch');
        await expect(
          invoke('diff:fileQuery', { ...query, path: '../README.md' }),
        ).rejects.toThrow('file path must stay inside workspace');
      });
    }, 30000);
  },
);
