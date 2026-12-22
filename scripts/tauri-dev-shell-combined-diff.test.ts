// Construct fresh linked checkouts from the independently verified Electron
// examples. Neither the launcher's recipe table nor its result builder is an
// oracle for these tests.
import * as childProcess from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import {
  appendFile,
  chmod,
  link,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  projectCombined,
  type CombinedCapture,
} from '../src/main/tauri/devShellCombinedDiff';
import { MAX_RESPONSE } from '../src/main/tauri/devShellGitWorkbench';
import {
  DEV_SHELL_MAX_RESPONSE_FRAME_BYTES,
  encodeDevShellFrame,
} from '../src/main/tauri/devShellSidecar';
import { removeTestDirectory } from '../src/main/test-utils';
import {
  combinedDiffBoundaries,
  combinedDiffCases,
  combinedDiffReadme,
  type SeedFiles,
} from '../src/test/tauriCombinedDiff';
import {
  DevShellWorkspaceReview,
  readOfflineAgentPins,
  readOfflineEnvironmentPins,
  readOfflineIntegrationsPins,
  readWorkspaceReview,
} from '../src/main/tauri/devShellWorkspaceReview';
import {
  combinedReviewSeal,
  prepareCombinedReview,
  prepareWorkspaceReview,
  workspaceGitEnvironment,
  workspaceReviewSeal,
} from './tauri-dev-shell-workspace-review.mjs';

vi.mock('node:fs', async (load) => ({ ...(await load<typeof fs>()) }));
vi.mock('node:child_process', async (load) => ({
  ...(await load<typeof childProcess>()),
}));

const workspaceId = 'dev-workspace';
const query = {
  workspaceId,
  targetRef: 'main',
  scope: { kind: 'uncommitted' },
};
const readme = 'README.md';
const alpha = 'alpha.txt';
const branch = 'feature/tauri-dev-shell';
const digest = (bytes: Buffer) =>
  createHash('sha256').update(bytes).digest('hex');
const cases = [
  ...combinedDiffCases,
  ...combinedDiffBoundaries
    .filter(({ path }) => path === 'binary.bin')
    .map(({ name, path, bytes, additions }) => ({
      name,
      tree: { [path]: bytes },
      rows: [
        {
          entry: {
            path,
            oldPath: null,
            change: 'added',
            additions,
            deletions: 0,
          },
          preview: null,
        },
      ],
      head: undefined,
      index: undefined,
    })),
];

async function apply(root: string, files: SeedFiles) {
  for (const [name, bytes] of Object.entries(files)) {
    if (bytes === null) await unlink(join(root, name));
    else await writeFile(join(root, name), bytes, { mode: 0o600 });
  }
}

// Larger limits cannot be reached by the closed launch recipes or the 16 KiB
// marker. Exercise projection directly with matching witnesses so a refusal
// cannot just reflect an inequality with the previously captured result.
function projection(
  bound: 'rows' | 'old' | 'new' | 'hunks' | 'patch',
  n: number,
) {
  const files = Array.from({ length: bound === 'rows' ? n : 1 }, (_, i) => ({
    path: i === 0 ? alpha : 'row' + i + '.txt',
    change: 'modified' as const,
    oldPath: null,
    additions: 1,
    deletions: 1,
  }));
  const oldContent = 'a'.repeat(bound === 'old' ? n - 1 : 1) + '\n';
  const newContent = 'b'.repeat(bound === 'new' ? n - 1 : 1) + '\n';
  const hunks = Array.from({ length: bound === 'hunks' ? n : 1 }, (_, i) => ({
    oldStart: i + 1,
    oldLines: 1,
    newStart: i + 1,
    newLines: 1,
    lines: ['-' + oldContent.trimEnd(), '+' + newContent.trimEnd()],
  }));
  const body = hunks
    .map((h) =>
      ['@@ -' + h.oldStart + ' +' + h.newStart + ' @@', ...h.lines].join('\n'),
    )
    .join('\n');
  const patch =
    bound === 'patch'
      ? 'diff --git '.padEnd(n - body.length - 1, ' ') + '\n' + body
      : body;
  const capture: CombinedCapture = {
    kind: 'isolated',
    recipe: 'partial',
    expected: {
      list: { baseRef: 'HEAD', headRef: 'HEAD', files },
      previews: [{ path: alpha, oldContent, newContent, hunks }],
    },
    observations: {
      status: files.map(({ path }) => 'MM ' + path + '\0').join(''),
      names: files.map(({ path }) => 'M\0' + path + '\0').join(''),
      stats: files.map(({ path }) => '1\t1\t' + path + '\0').join(''),
      heads: Object.fromEntries(files.map(({ path }) => [path, oldContent])),
      patches: Object.fromEntries(files.map(({ path }) => [path, patch])),
    },
  };
  const bytes = new Map(
    files.map(({ path }) => [path, Buffer.from(newContent)]),
  );
  return projectCombined(capture, bytes, bound === 'rows' ? undefined : alpha);
}

describe('combined review byte and count ceilings', () => {
  it.each([
    ['rows', 64],
    ['old', 65536],
    ['new', 65536],
    ['patch', 131072],
    ['hunks', 256],
  ] as const)('accepts the %s limit and refuses one over it', (bound, n) => {
    expect(() => projection(bound, n)).not.toThrow();
    expect(() => projection(bound, n + 1)).toThrow();
  });

  it('counts escaped JSON, headers and authentication bytes at the response ceiling', () => {
    expect(MAX_RESPONSE).toBe(1024 * 1024 - 4096);
    const encode = (newContent: string) =>
      encodeDevShellFrame(
        {
          version: 1,
          generation: 1,
          sequence: 1,
          requestId: '"'.repeat(128),
          kind: 'response',
          payload: { path: alpha, oldContent: '', newContent, hunks: [] },
        },
        Buffer.alloc(32),
        DEV_SHELL_MAX_RESPONSE_FRAME_BYTES,
      );
    const size = 1024 * 1024;
    // The outer 4-byte length prefix is outside the authenticated frame.
    const room = size + 4 - encode('').length;
    const text = '\n'.repeat(Math.floor(room / 2)) + 'a'.repeat(room % 2);
    expect(encode(text).length).toBe(size + 4);
    expect(() => encode(text + 'a')).toThrow('frame-size');
  });
});

const owned: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of owned.splice(0)) removeTestDirectory(dir);
});

async function seed(name = 'partial') {
  const recipe = cases.find((s) => s.name === name)!;
  const temp = await mkdtemp(join(tmpdir(), 'harness-combined-'));
  owned.push(temp);
  const root = await realpath(temp);
  const repo = join(root, 'repository');
  const control = join(root, 'control');
  const tree = join(root, 'managed-worktrees', 'development');
  const profile = join(root, 'runtime-profile');
  const marker = join(control, 'workspace-review.json');
  for (const path of [repo, control, profile, join(root, 'managed-worktrees')])
    await mkdir(path, { mode: 0o700 });
  for (const area of ['agents', 'integrations', 'environment'])
    for (const slot of ['a', 'b'])
      await writeFile(join(profile, '.tauri-' + area + '-' + slot), '', {
        mode: 0o600,
        flag: 'wx',
      });
  const git = (cwd: string, ...args: string[]) =>
    childProcess.execFileSync('/usr/bin/git', args, {
      env: workspaceGitEnvironment(control),
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  git(repo, 'init', '-b', 'main');
  git(repo, 'config', 'user.email', 'tauri-dev-shell@example.invalid');
  git(repo, 'config', 'user.name', 'Harness Tauri Development');
  await apply(repo, { [readme]: combinedDiffReadme, ...recipe.head });
  git(repo, 'add', '-A');
  git(repo, 'commit', '-m', 'Seed disposable Tauri workspace');
  git(repo, 'worktree', 'add', '-b', branch, tree);
  if (recipe.index) {
    await apply(tree, recipe.index);
    git(tree, 'add', '-A');
  }
  if (recipe.tree) await apply(tree, recipe.tree);
  const isolated = name !== 'clean' && name !== 'changed';
  const seal = () =>
    isolated ? combinedReviewSeal(root, name) : workspaceReviewSeal(root);
  const capture = () =>
    isolated ? prepareCombinedReview(root, name) : prepareWorkspaceReview(root);
  const open = (hash: string, verify = async () => {}) =>
    new DevShellWorkspaceReview(root, hash, {
      withReviewWorkspace: async (id, use) => {
        expect(id).toBe(workspaceId);
        return use(tree, verify);
      },
    });
  return { root, repo, tree, marker, seal, capture, open, isolated, git };
}

const list = (review: DevShellWorkspaceReview, ticket = 1) =>
  review.request('diff:query', { feed: 1, ticket, arg: query });
const file = (
  review: DevShellWorkspaceReview,
  path: string,
  ticket = 2,
  deliver?: (v: unknown) => void,
) =>
  review.request(
    'diff:fileQuery',
    {
      feed: 1,
      ticket,
      list: 1,
      arg: { ...query, path },
    },
    deliver,
  );

async function assertIsolated(review: DevShellWorkspaceReview) {
  expect(review.combinedOnly).toBe(true);
  expect(review.revoked).toBe(true);
  const use = vi.fn();
  await expect(async () =>
    review.withFixtureWorkspace(workspaceId, use),
  ).rejects.toThrow();
  await expect(review.withVerifiedWorkspace(use)).rejects.toThrow();
  expect(use).not.toHaveBeenCalled();
  for (const [route, extra] of [
    ['workspace:listDirectory', { path: '' }],
    ['workspace:readFile', { path: readme }],
    ['git:workingChanges', {}],
    ['git:fileChange', { path: readme, area: 'unstaged' }],
  ] as const)
    await expect(
      review.request(route, {
        feed: 1,
        ticket: 1,
        arg: { workspaceId, ...extra },
      }),
    ).rejects.toThrow();
}

describe.runIf(process.platform === 'darwin' && process.arch === 'arm64')(
  'T56 launcher capture and supervised Node projection',
  () => {
    it.each(cases)(
      'matches the independent registered Electron results for $name',
      async ({ name, rows }) => {
        const { root, seal, capture, open, isolated, marker } =
          await seed(name);
        const before = seal();
        if (isolated)
          await expect(prepareWorkspaceReview(root)).rejects.toThrow();
        const hash = await capture();
        const bytes = await readFile(marker);
        expect(bytes.length).toBeLessThanOrEqual(16 * 1024);
        expect(digest(bytes)).toBe(hash);
        const expected = {
          list: {
            baseRef: 'HEAD',
            headRef: 'HEAD',
            files: rows.map(({ entry }) => entry),
          },
          previews: rows.flatMap(({ preview }) => (preview ? [preview] : [])),
        };
        expect(JSON.parse(bytes.toString()).combined).toMatchObject({
          kind: isolated ? 'isolated' : 'ordinary',
          recipe: name,
        });
        expect(JSON.parse(bytes.toString()).combined.expected).toStrictEqual(
          expected,
        );
        if (isolated) {
          for (const pins of [
            readOfflineAgentPins,
            readOfflineEnvironmentPins,
            readOfflineIntegrationsPins,
          ])
            expect(() => pins(root, hash)).toThrow();
        }
        for (const restart of [false, true]) {
          const review = open(hash);
          if (isolated) await assertIsolated(review);
          else expect(review.revoked).toBe(false);
          if (restart)
            await expect(
              file(review, rows[0]?.entry.path ?? readme, 1),
            ).rejects.toThrow();
          const first = restart ? 2 : 1;
          await expect(list(review, first)).resolves.toStrictEqual(
            expected.list,
          );
          let ticket = first;
          for (const { entry, preview } of rows) {
            const reply = review.request('diff:fileQuery', {
              feed: 1,
              ticket: ++ticket,
              list: first,
              arg: { ...query, path: entry.path },
            });
            if (preview) await expect(reply).resolves.toStrictEqual(preview);
            else await expect(reply).rejects.toThrow();
          }
          if (!rows.length && !restart)
            await expect(
              file(review, name === 'clean' ? readme : alpha),
            ).rejects.toThrow();
          review.close();
        }
        expect(seal()).toBe(before);
        expect(await readFile(marker)).toStrictEqual(bytes);
      },
      20000,
    );

    it.each([
      'symbolic link',
      'hard link',
      'FIFO',
      'oversized tree',
      'oversized HEAD file',
      'executable',
      'parent symlink',
      'hidden extra',
      'changed config',
      'changed index',
      'wrong staged bytes',
      'renamed root member',
    ])(
      'rejects %s before publication',
      async (kind) => {
        const { tree, root, repo, marker, capture, git } = await seed();
        const path = join(tree, alpha);
        const backup = join(root, 'sentinel');
        if (kind === 'parent symlink') {
          await rename(tree, backup);
          await symlink(backup, tree);
        } else if (kind === 'hard link') await link(path, backup);
        else if (kind === 'symbolic link') {
          await rename(path, backup);
          await symlink(backup, path);
        } else if (kind === 'FIFO') {
          await unlink(path);
          childProcess.execFileSync('/usr/bin/mkfifo', [path]);
        } else if (kind === 'executable') await chmod(path, 0o700);
        else if (kind === 'hidden extra')
          await writeFile(join(tree, '.hidden'), 'extra');
        else if (kind === 'changed config')
          await appendFile(
            join(repo, '.git', 'config'),
            '[other]\nkey = changed\n',
          );
        else if (kind === 'changed index') git(tree, 'add', alpha);
        else if (kind === 'wrong staged bytes') {
          const original = await readFile(path);
          await writeFile(path, 'wrong index\n');
          git(tree, 'add', alpha);
          await writeFile(path, original);
        } else if (kind === 'renamed root member')
          await rename(path, join(tree, 'other.txt'));
        else
          await writeFile(
            kind === 'oversized tree' ? path : join(repo, alpha),
            Buffer.alloc(65537, 97),
          );
        await expect(capture()).rejects.toThrow('workspace-review-unavailable');
        await expect(readFile(marker)).rejects.toMatchObject({
          code: 'ENOENT',
        });
      },
      15000,
    );

    it.each([
      ['parent path', 'on child open'],
      ['parent descriptor', 'on child open'],
      ['child path', 'on child open'],
      ['parent', 'after Git observations'],
      ['child', 'after Git observations'],
    ])(
      'refuses to read a child when the %s identity changes %s',
      async (which, when) => {
        const { tree, marker, capture } = await seed();
        const original = await vi.importActual<typeof fs>('node:fs');
        const child = join(tree, '.git');
        const target = which.startsWith('parent') ? tree : child;
        const targetId = original.lstatSync(target).ino;
        const childId = original.lstatSync(child).ino;
        // Only the metadata reported to the launcher changes. After Git,
        // both path and descriptor agree, but disagree with capture one.
        const git = vi.spyOn(childProcess, 'spawn');
        let opened = false;
        const changed = () =>
          when === 'on child open' ? opened : git.mock.calls.length > 0;
        vi.spyOn(fs, 'openSync').mockImplementation((name, ...args) => {
          const fd = original.openSync(name, ...args);
          if (name === child) opened = true;
          return fd;
        });
        const drift = vi.fn();
        vi.spyOn(fs, 'lstatSync').mockImplementation((name) => {
          const info = original.lstatSync(name);
          if (changed() && name === target && which !== 'parent descriptor') {
            drift();
            info.ino++;
          }
          return info;
        });
        vi.spyOn(fs, 'fstatSync').mockImplementation((fd) => {
          const info = original.fstatSync(fd);
          if (changed() && info.ino === targetId && !which.endsWith('path')) {
            drift();
            info.ino++;
          }
          return info;
        });
        const read = vi.fn();
        vi.spyOn(fs, 'readSync').mockImplementation((fd, ...args) => {
          if (changed() && original.fstatSync(fd).ino === childId) read();
          return original.readSync(fd, ...args);
        });
        await expect(capture()).rejects.toThrow('workspace-review-unavailable');
        expect(drift).toHaveBeenCalled();
        expect(read).not.toHaveBeenCalled();
        await expect(readFile(marker)).rejects.toMatchObject({
          code: 'ENOENT',
        });
      },
      15000,
    );

    it('rejects a different recipe, unexpected selector or marker collision', async () => {
      const { root, capture, marker } = await seed();
      for (const value of [
        'overlap',
        'clean',
        '../partial',
        'constructor',
        { recipe: 'partial' },
      ])
        await expect(prepareCombinedReview(root, value)).rejects.toThrow();
      await writeFile(marker, 'foreign', { mode: 0o600 });
      await expect(capture()).rejects.toThrow();
      expect(await readFile(marker, 'utf8')).toBe('foreign');
    }, 15000);

    it('authorizes only the selected destination, never the rename source or a spelling alias', async () => {
      const { capture, open } = await seed('renamed-edit');
      const review = open(await capture());
      await list(review);
      for (const [i, path] of [
        alpha,
        readme,
        '/renamed.txt',
        '../renamed.txt',
        'RENAMED.txt',
        'sub\\renamed.txt',
        'renamed.txt\0',
        '.git/config',
        '.hidden',
        './renamed.txt',
      ].entries())
        await expect(file(review, path, i + 2)).rejects.toThrow();
      review.close();
    }, 15000);

    it.each([
      'restored file',
      'restored checkout',
      'index',
      'ref',
      'config',
      'marker',
      'hard link',
      'parent link',
    ])(
      'withholds the pending reply and refuses restart after %s replacement',
      async (kind) => {
        const { root, repo, tree, marker, open, capture } = await seed();
        const hash = await capture();
        const backup = join(root, 'backup');
        const verify = vi.fn(async () => {});
        const review = open(hash, verify);
        await list(review);
        verify.mockImplementationOnce(async () => {
          const path = join(tree, alpha);
          if (kind === 'hard link') return link(path, backup);
          if (
            kind === 'restored file' ||
            kind === 'restored checkout' ||
            kind === 'parent link'
          ) {
            const source = kind === 'restored file' ? path : tree;
            await rename(source, backup);
            if (kind === 'parent link') await symlink(backup, tree);
            else await rename(backup, source);
          } else {
            const target =
              kind === 'index'
                ? join(repo, '.git/worktrees/development/index')
                : kind === 'config'
                  ? join(repo, '.git/config')
                  : kind === 'ref'
                    ? join(repo, '.git/refs/heads/feature/tauri-dev-shell')
                    : marker;
            await rename(target, backup);
            await writeFile(target, await readFile(backup), { mode: 0o600 });
          }
        });
        const deliver = vi.fn();
        await expect(file(review, alpha, 2, deliver)).rejects.toThrow();
        expect(verify).toHaveBeenCalledTimes(2);
        expect(deliver).not.toHaveBeenCalled();
        await expect(list(review, 3)).rejects.toThrow();
        review.close();
        const restarted = open(hash);
        await expect(list(restarted)).rejects.toThrow();
        await assertIsolated(restarted);
        restarted.close();
      },
      15000,
    );

    it('bounds the marker before decoding even with a matching digest', async () => {
      const { root, marker, capture } = await seed();
      await capture();
      const original = await readFile(marker, 'utf8');
      for (const length of [16384, 16385]) {
        const bytes = Buffer.from(original.padEnd(length, ' '));
        expect(bytes.length).toBe(length);
        await writeFile(marker, bytes);
        const read = () => readWorkspaceReview(root, digest(bytes));
        if (length === 16384) expect(read().combined?.recipe).toBe('partial');
        else expect(read).toThrow();
      }
    }, 15000);

    it('counts all checkout entries and bytes, including Git metadata, before sealing', async () => {
      const { root, repo, seal } = await seed();
      // Pad only the sealed filesystem, never run Git against the padding.
      const objects = join(repo, '.git/objects/aa');
      await mkdir(objects, { recursive: true, mode: 0o700 });
      let entries = 2; // session root and control
      let total = 0;
      for (const path of [repo, join(root, 'managed-worktrees')]) {
        const paths = await readdir(path, { recursive: true });
        entries += 1 + paths.length;
        for (const name of paths) {
          const info = await lstat(join(path, name));
          if (info.isFile()) total += info.size;
        }
      }
      const add = async (size: number) => {
        const name = join(objects, entries.toString(16).padStart(38, '0'));
        await writeFile(name, Buffer.alloc(size), { flag: 'wx', mode: 0o600 });
        entries++;
        total += size;
        return name;
      };
      while (total < 1024 * 1024)
        await add(Math.min(65536, 1024 * 1024 - total));
      expect(entries).toBeLessThan(128);
      const last = await add(0);
      while (entries < 128) await add(0);
      expect(seal()).toMatch(/^[0-9a-f]{64}$/);
      await writeFile(last, 'x');
      expect(seal).toThrow('workspace-review-unavailable');
      await writeFile(last, '');
      expect(seal()).toMatch(/^[0-9a-f]{64}$/);
      await add(0);
      expect(seal).toThrow('workspace-review-unavailable');
    }, 15000);

    it('expires an in-flight preview after ten seconds and retires its list', async () => {
      const { capture, open } = await seed();
      let elapsed = 0;
      let delay = 0;
      const review = open(await capture(), async () => {
        elapsed += delay;
      });
      const clock = vi
        .spyOn(performance, 'now')
        .mockImplementation(() => elapsed);
      try {
        await list(review);
        const deliver = vi.fn();
        delay = 9999;
        await file(review, alpha, 2, deliver);
        expect(deliver).toHaveBeenCalledOnce();
        delay = 10001;
        await expect(file(review, alpha, 3, deliver)).rejects.toThrow();
        delay = 0;
        await expect(file(review, alpha, 4, deliver)).rejects.toThrow();
        expect(deliver).toHaveBeenCalledOnce();
        await list(review, 5);
      } finally {
        clock.mockRestore();
        review.close();
      }
    }, 15000);
  },
);
