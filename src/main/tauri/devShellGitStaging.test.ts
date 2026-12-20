import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  mkdtemp,
  mkdir,
  writeFile,
  realpath,
  readdir,
  readFile,
  appendFile,
  rename,
  symlink,
  link,
  chmod,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeTestDirectory } from '../test-utils';
import { execFileSync } from 'node:child_process';
import { decodeAppErrorMessage } from '@shared/errors';

import type { StagingPin } from './devShellGitStagingIndex';
import { DiffService } from '../diff';
import { GitService } from '../git';
import { openDb } from '../db';
import { DiffCommentsRepo } from '../db/repos/comments';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { ProjectsRepo } from '../db/repos/projects';
import type { GitWorkingState } from '@shared/git';
import { registerIpc } from '../ipc/register';
import type { AppContext } from '../context';

const send = vi.hoisted(() => vi.fn());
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
  BrowserWindow: {
    getAllWindows: () => [{ webContents: { isDestroyed: () => false, send } }],
    getFocusedWindow: () => null,
  },
  dialog: {},
  MessageChannelMain: class {},
  clipboard: {},
  nativeImage: {},
  shell: {},
}));

const workspaceId = 'dev-workspace';
const branch = 'feature/tauri-dev-shell';
const roots: string[] = [];
async function fixture() {
  const { seedDiffFixture } = await vi.importActual<{
    seedDiffFixture(repo: string, wt: string, branch: string): Promise<void>;
  }>('../../../scripts/tauri-dev-shell-diff-fixture.mjs');
  const temporary = await mkdtemp(join(tmpdir(), 'staging33-'));
  roots.push(temporary);
  const root = await realpath(temporary);
  const control = join(root, 'control');
  await mkdir(control, { mode: 0o700 });
  const repo = join(root, 'repository');
  const worktree = join(root, 'managed-worktrees', 'development');
  const profile = join(root, 'runtime-profile');
  await mkdir(join(root, 'managed-worktrees'), { mode: 0o700 });
  await mkdir(repo, { mode: 0o700 });
  await mkdir(profile, { mode: 0o700 });
  await writeFile(join(profile, 'app.db'), '', { mode: 0o600 });
  await seedDiffFixture(repo, worktree, branch);
  return { root, repo, worktree, profile, control };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;
const env = {
  PATH: '/usr/bin:/bin',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_OPTIONAL_LOCKS: '0',
  GIT_ALLOW_PROTOCOL: '',
  GIT_TERMINAL_PROMPT: '0',
};
function entries(worktree: string, index?: string) {
  const raw = execFileSync('/usr/bin/git', ['ls-files', '--stage', '-z'], {
    cwd: worktree,
    env: index ? { ...env, GIT_INDEX_FILE: index } : env,
    encoding: 'utf8',
  });
  const records = raw.split('\0');
  expect(records.pop()).toBe('');
  const map = new Map<string, string>();
  for (const record of records) {
    expect(record).toMatch(/^100(?:644|755) [a-f0-9]{40} 0\t[^\0]+$/u);
    const [entry, path] = record.split('\t');
    expect(map.has(path)).toBe(false);
    map.set(path, entry);
  }
  return map;
}

type Action = 'git:stage' | 'git:unstage';
const invoke = (channel: string, arg: unknown) =>
  handlers.get(channel)!({ sender: {} }, arg);
const list = () =>
  invoke('git:workingChanges', { workspaceId }) as Promise<GitWorkingState>;
const preview = (area: 'staged' | 'unstaged', path: string) =>
  invoke('git:fileChange', { workspaceId, area, path });
async function change(channel: Action, paths?: string[]) {
  send.mockClear();
  await expect(
    invoke(channel, paths ? { workspaceId, paths } : { workspaceId }),
  ).resolves.toBeUndefined();
  expect(send.mock.calls).toEqual([['diff:changed', { workspaceId }]]);
  return list();
}

afterEach(() => {
  for (const root of roots.splice(0)) removeTestDirectory(root);
});

async function isolated(spaces = false) {
  const { DevShellGitStaging } = await import('./devShellGitStaging');
  const { sealGitStagingFixture } = await vi.importActual<{
    sealGitStagingFixture(paths: Record<string, string>): Promise<{
      digest: string;
      initial: StagingPin;
      unchanged: () => Promise<boolean>;
    }>;
  }>('../../../scripts/tauri-dev-shell-git-staging-fixture.mjs');
  const twin = await fixture();
  if (spaces)
    await writeFile(
      join(twin.worktree, 'committed file.txt'),
      'edited with spaces\n',
    );
  const seal = await sealGitStagingFixture({
    repositoryRoot: twin.repo,
    worktreeRoot: twin.worktree,
    runtimeProfileRoot: twin.profile,
    controlRoot: twin.control,
  });
  const slots = join(twin.control, 'git-staging');
  const session = new DevShellGitStaging(
    twin.repo,
    twin.worktree,
    twin.profile,
    seal.digest,
    seal.initial,
  );
  let ticket = 0;
  let displayed = 0;
  const request = (arg: unknown, index = seal.initial, list = displayed) => ({
    feed: 1,
    ticket: ++ticket,
    arg,
    index,
    list,
  });
  const refresh = async (pin = seal.initial) => {
    const payload = request({ workspaceId }, pin, 0);
    const state = await session.invoke('git:workingChanges', payload);
    displayed = payload.ticket;
    return state;
  };
  return { twin, seal, slots, session, request, refresh };
}

describe.runIf(process.platform === 'darwin')(
  'registered Electron staging oracle',
  () => {
    let copy: Fixture;
    let db: ReturnType<typeof openDb>;
    let electron: DiffService;
    let git: GitService;
    beforeEach(async () => {
      copy = await fixture();
      for (const key of Object.keys(process.env))
        if (key.startsWith('GIT_')) vi.stubEnv(key, undefined);
      for (const [key, value] of Object.entries({ ...env, HOME: copy.root }))
        vi.stubEnv(key, value);
      db = openDb(join(copy.root, 'reference.db'));
      const project = await new ProjectsRepo(db).create({
        name: 'Reference',
        originUrl: '',
        defaultBranch: 'main',
        repoPath: copy.repo,
      });
      const workspace = await new WorkspacesRepo(db).create({
        name: 'Review',
        projectId: project.id,
        baseBranch: 'main',
        branch,
        worktreePath: copy.worktree,
        harness: 'codex',
        status: 'idle',
      });
      git = new GitService();
      electron = new DiffService({
        git,
        getWorkspace: async () => workspace,
        comments: new DiffCommentsRepo(db),
        emit: vi.fn(),
      });
      vi.spyOn(electron, 'watch').mockReturnValue({ stop: vi.fn() });
      registerIpc({
        git,
        diff: electron,
        workspaces: { get: async () => workspace },
      } as unknown as AppContext);
      send.mockClear();
    }, 15000);
    afterEach(async () => {
      try {
        electron?.stopAll();
        await db?.destroy();
        expect(electron.watch).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllEnvs();
        handlers.clear();
      }
    });

    it('rejects malformed IPC paths before any mutation or event', async () => {
      const initial = entries(copy.worktree);
      for (const action of ['git:stage', 'git:unstage']) {
        for (const arg of [
          {},
          ...[
            [],
            null,
            'x',
            [null],
            ['notes.txt', 2],
            ['../outside'],
            Array(10001).fill('notes.txt'),
          ].map((paths) => ({ workspaceId, paths })),
        ]) {
          const error = await invoke(action, arg).catch((e: Error) =>
            decodeAppErrorMessage(e.message),
          );
          expect(error).toMatchObject({ code: 'invalid_input' });
        }
      }
      expect(send).not.toHaveBeenCalled();
      expect(entries(copy.worktree)).toEqual(initial);
    });

    it('stages complete blobs, resets to HEAD and deduplicates first-seen names', async () => {
      const initial = entries(copy.worktree);
      expect(await list()).toMatchObject({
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
      const path = 'partial.txt';
      const head = 'One\nTwo\n',
        middle = 'Staged\nTwo\n',
        work = 'Staged\nUnstaged';
      expect(await preview('staged', path)).toMatchObject({
        oldContent: head,
        newContent: middle,
      });
      expect(await preview('unstaged', path)).toMatchObject({
        oldContent: middle,
        newContent: work,
      });
      await change('git:stage', [path]);
      expect(await preview('staged', path)).toMatchObject({
        oldContent: head,
        newContent: work,
      });
      await change('git:unstage', [path]);
      expect(await preview('unstaged', path)).toMatchObject({
        oldContent: head,
        newContent: work,
      });
      const current = entries(copy.worktree);
      expect(current.get(path)).not.toEqual(initial.get(path));
      initial.delete(path);
      current.delete(path);
      expect(current).toEqual(initial);
      const stage = vi.spyOn(git, 'stage');
      await change('git:stage', [
        'obsolete.txt',
        'notes.txt',
        'obsolete.txt',
        'empty.txt',
      ]);
      expect(stage).toHaveBeenCalledWith(copy.worktree, [
        'obsolete.txt',
        'notes.txt',
        'empty.txt',
      ]);
      const mixed = entries(copy.worktree);
      expect(mixed.has('obsolete.txt')).toBe(false);
      expect(mixed.has('notes.txt')).toBe(true);
      expect(mixed.get('empty.txt')).toBe(
        '100644 e69de29bb2d1d6434b8b29ae775ad8c2e48c5391 0',
      );
    }, 30000);

    it('leaves a staged deletion on destination-only reset and announces even empty All', async () => {
      const destination = await change('git:unstage', ['new.txt']);
      expect(destination.staged).toContainEqual(
        expect.objectContaining({ path: 'old.txt', change: 'deleted' }),
      );
      expect(destination.unstaged).toContainEqual(
        expect.objectContaining({ path: 'new.txt', change: 'added' }),
      );
      const removed = entries(copy.worktree);
      expect(removed.has('old.txt')).toBe(false);
      expect(removed.has('new.txt')).toBe(false);
      const reset = await change('git:unstage');
      expect(reset.staged).toEqual([]);
      expect(entries(copy.worktree).has('old.txt')).toBe(true);
      expect(await change('git:unstage')).toStrictEqual(reset);
      const staged = await change('git:stage');
      expect(staged.unstaged).toEqual([]);
      expect(staged.staged).toContainEqual(
        expect.objectContaining({
          path: 'new.txt',
          oldPath: 'old.txt',
          change: 'renamed',
        }),
      );
      expect(await change('git:stage')).toStrictEqual(staged);
    }, 30000);

    it('matches every Electron list, transition, event decision and selected preview on a fresh sealed twin', async () => {
      await writeFile(
        join(copy.worktree, 'committed file.txt'),
        'edited with spaces\n',
      );
      const { twin, seal, slots, session, request, refresh } =
        await isolated(true);
      const initial = entries(twin.worktree);
      let pin = seal.initial;
      const compare = async (state: GitWorkingState) => {
        expect(await refresh(pin)).toStrictEqual(state);
        expect(entries(twin.worktree, join(slots, pin.slot))).toEqual(
          entries(copy.worktree),
        );
        expect(entries(twin.worktree)).toEqual(initial);
        expect(await seal.unchanged()).toBe(true);
      };
      const file = async (area: 'staged' | 'unstaged', path: string) => {
        const read = session.invoke(
          'git:fileChange',
          request({ workspaceId, area, path }, pin),
        );
        if (['binary.dat', 'large.txt'].includes(path)) {
          await expect(read).rejects.toMatchObject({ code: 'conflict' });
        } else {
          expect(await read).toStrictEqual(await preview(area, path));
        }
      };
      const move = async (operation: Action, paths?: string[]) => {
        const payload = request(
          paths ? { workspaceId, paths } : { workspaceId },
          pin,
        );
        const expected = await change(operation, paths);
        const receipt = await session.invoke(operation, payload);
        const next = {
          slot: pin.slot === 'a' ? 'b' : 'a',
          revision: pin.revision + 1,
          sha256: expect.stringMatching(/^[a-f0-9]{64}$/u),
          dev: expect.any(String),
          ino: expect.any(String),
          ctimeNs: expect.any(String),
          size: expect.any(Number),
        };
        expect(receipt).toStrictEqual({
          event: 'diff:changed',
          workspaceId,
          operation,
          ticket: payload.ticket,
          feed: 1,
          list: payload.list,
          arg: payload.arg,
          previous: pin,
          index: next,
        });
        if (!('index' in receipt)) throw new Error('Missing candidate');
        pin = receipt.index;
        await compare(expected);
      };
      try {
        await compare(await list());
        await file('staged', 'partial.txt');
        await file('unstaged', 'partial.txt');
        await move('git:stage', ['partial.txt']);
        await file('staged', 'partial.txt');
        await move('git:unstage', ['partial.txt']);
        await file('unstaged', 'partial.txt');
        await move('git:stage', [
          'obsolete.txt',
          'notes.txt',
          'empty.txt',
          'notes.txt',
          'committed file.txt',
        ]);
        await file('staged', 'obsolete.txt');
        await file('staged', 'empty.txt');
        await file('staged', 'committed file.txt');
        await move('git:unstage', ['new.txt']);
        await file('staged', 'old.txt');
        await file('unstaged', 'new.txt');
        await move('git:unstage', ['東京.txt', 'binary.dat', 'large.txt']);
        await file('unstaged', 'binary.dat');
        await file('unstaged', 'large.txt');
        await file('unstaged', '東京.txt');
        await move('git:stage', ['東京.txt', 'large.txt', 'binary.dat']);
        await move('git:stage');
        await move('git:stage');
        await move('git:unstage');
        await move('git:unstage');
        await file('unstaged', 'partial.txt');
      } finally {
        await session.close();
      }
    }, 90000);
  },
);

describe.runIf(process.platform === 'darwin')(
  'staging session integrity',
  () => {
    let ctx: Awaited<ReturnType<typeof isolated>>;
    beforeEach(async () => {
      ctx = await isolated();
    }, 15000);
    afterEach(async () => {
      await ctx?.session.close();
    });
    const arg = { workspaceId, paths: ['partial.txt'] };

    it('denies stale list authority, malformed envelopes, wrong areas and mixed batches before preparing a candidate', async () => {
      const { refresh, request, session, slots, seal } = ctx;
      await refresh();
      const stale = request(arg);
      await refresh();
      await expect(
        session.invoke('git:stage', { ...request(arg), list: stale.list }),
      ).rejects.toThrow();
      for (const [channel, selection] of [
        ['git:stage', ['notes.txt', 'staged.txt']],
        ['git:unstage', ['partial.txt', 'story.txt']],
        ['git:unstage', ['old.txt']],
        ['git:stage', []],
        ['git:stage', ['PARTIAL.txt']],
        ['git:stage', Array(65).fill('partial.txt')],
        ['git:commit', ['partial.txt']],
      ] as const) {
        await refresh();
        await expect(
          session.invoke(channel, request({ workspaceId, paths: selection })),
        ).rejects.toMatchObject({ code: 'invalid_input' });
      }
      for (const forged of [
        { feed: 0 },
        { ticket: 0 },
        { arg: { ...arg, workspaceId: 'foreign' } },
        { GIT_INDEX_FILE: 'other' },
      ]) {
        await refresh();
        await expect(
          session.invoke('git:stage', { ...request(arg), ...forged }),
        ).rejects.toThrow();
      }
      expect(await readdir(slots)).toEqual(['a']);
      expect(await seal.unchanged()).toBe(true);
    }, 30000);
    it('drains superseded readers and rejects racing writes and refreshes while preserving the admitted candidate', async () => {
      const { refresh, request, session, seal } = ctx;
      await refresh();
      const read = session.invoke(
        'git:fileChange',
        request({ workspaceId, path: 'partial.txt', area: 'unstaged' }),
      );
      const accepted = session.invoke('git:stage', request(arg));
      const duplicate = session.invoke('git:stage', request(arg));
      const results = await Promise.allSettled([
        read,
        accepted,
        duplicate,
        refresh(),
      ]);
      expect(results).toMatchObject([
        { status: 'rejected' },
        {
          status: 'fulfilled',
          value: { previous: seal.initial, index: { slot: 'b', revision: 1 } },
        },
        { status: 'rejected' },
        { status: 'rejected' },
      ]);
      expect(await seal.unchanged()).toBe(true);
    }, 15000);
    it('discards an unacknowledged candidate when the next refresh still names the previous pin', async () => {
      const { refresh, request, session, seal } = ctx;
      const before = await refresh();
      const receipt = await session.invoke('git:stage', request(arg));
      if (!('index' in receipt)) throw new Error('Missing candidate');
      expect(await refresh()).toStrictEqual(before);
      await expect(refresh(receipt.index)).rejects.toThrow();
      expect(await seal.unchanged()).toBe(true);
    }, 15000);
    it('refuses an old pin and old list even when the same selection is presented again', async () => {
      const { refresh, request, session } = ctx;
      await refresh();
      const original = request(arg);
      const receipt = await session.invoke('git:stage', original);
      if (!('index' in receipt)) throw new Error('Missing candidate');
      await refresh(receipt.index);
      await expect(session.invoke('git:stage', original)).rejects.toThrow();
      await expect(refresh()).rejects.toThrow();
    }, 15000);
    it.each([
      'a.lock',
      'b.lock',
      'alias',
      'hardlink',
      'redirect',
      'directory swap',
      'restored active',
      'restored marker',
      'mode substitution',
      'object substitution',
    ])(
      'rejects %s without deleting foreign data or writing the original index',
      async (kind) => {
        const { refresh, request, session, slots, twin } = ctx;
        await refresh();
        const a = join(slots, 'a'),
          b = join(slots, 'b');
        const original = entries(twin.worktree);
        const sentinel = join(twin.control, 'foreign');
        await writeFile(sentinel, 'keep', { mode: 0o600 });
        if (kind.endsWith('.lock') || kind === 'alias')
          await writeFile(join(slots, kind), 'foreign', { mode: 0o600 });
        if (kind === 'redirect') await symlink(sentinel, b);
        if (kind === 'hardlink') await link(sentinel, b);
        if (kind === 'directory swap') {
          const saved = join(twin.control, 'original');
          await rename(slots, saved);
          await mkdir(slots, { mode: 0o700 });
          await rename(join(saved, 'a'), a);
        }
        if (kind.startsWith('restored')) {
          const file =
            kind === 'restored active'
              ? a
              : join(twin.control, '.fixture-git-staging');
          const bytes = await readFile(file);
          await appendFile(file, 'x');
          await writeFile(file, bytes);
        }
        if (kind === 'mode substitution')
          await chmod(join(twin.worktree, 'notes.txt'), 0o700);
        if (kind === 'object substitution') {
          const id = original.get('partial.txt')!.split(' ')[1];
          const object = join(
            twin.repo,
            '.git',
            'objects',
            id.slice(0, 2),
            id.slice(2),
          );
          await chmod(object, 0o600);
          await writeFile(object, 'changed');
        }
        await expect(
          session.invoke('git:stage', request(arg)),
        ).rejects.toMatchObject({
          code: 'conflict',
          message: expect.not.stringContaining(twin.root),
        });
        if (kind.endsWith('.lock') || kind === 'alias')
          expect(await readFile(join(slots, kind), 'utf8')).toBe('foreign');
        expect(await readFile(sentinel, 'utf8')).toBe('keep');
        expect(entries(twin.worktree)).toEqual(original);
      },
      15000,
    );
  },
);
