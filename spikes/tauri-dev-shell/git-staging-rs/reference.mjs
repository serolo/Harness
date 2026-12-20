// Run only in the disposable Node process, with a new real Git checkout per
// sequence. Substitute just Electron's registration and delivery endpoints.
import { deepStrictEqual, ok, strictEqual } from 'node:assert';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useGitWorkbench } from '../../../src/renderer/features/diff/useGitWorkbench';
import { decodeAppErrorMessage } from '../../../src/shared/errors';
import { registerIpc } from '../../../src/main/ipc/register';
import { GitService } from '../../../src/main/git';
import { DiffService } from '../../../src/main/diff';
import { seedDiffFixture } from '../../../scripts/tauri-dev-shell-diff-fixture.mjs';
import { handlers, events, on } from './electron.mjs';

const workspaceId = 'dev-workspace';
const row = ({ path, oldPath, change, additions, deletions }) => [
  path,
  oldPath,
  change,
  additions,
  deletions,
];
const rows = (state) => [state.unstaged.map(row), state.staged.map(row)];
const invoke = (name, arg) => handlers.get(name)({ sender: {} }, arg);

function observe(tree) {
  const git = (...args) =>
    execFileSync('/usr/bin/git', ['-C', tree, ...args], {
      timeout: 5000,
      encoding: 'utf8',
      maxBuffer: 262144,
    });
  const raw = () => [
    git('diff', '--name-status', '-z'),
    git('diff', '--numstat', '-z'),
    git('diff', '--cached', '--name-status', '-z'),
    git('diff', '--cached', '--numstat', '-z'),
    git('ls-files', '--others', '--exclude-standard', '-z'),
  ];
  const entries = (text) => {
    const records = text.split('\0');
    strictEqual(records.pop(), '');
    return records.map((record) => {
      const [, mode, id, path] =
        /^(100(?:644|755)) (?:blob )?([0-9a-f]{40})(?: 0)?\t(.+)$/u.exec(
          record,
        );
      return [path, mode, id];
    });
  };
  const index = () => entries(git('ls-files', '--stage', '-z'));
  const head = entries(git('ls-tree', '-rz', 'HEAD'));
  const blobs = new Map();
  for (const [, , id] of [...head, ...index()]) {
    if (!blobs.has(id)) blobs.set(id, git('cat-file', 'blob', id));
  }
  const worktree = () =>
    readdirSync(tree)
      .filter((name) => name !== '.git')
      .sort()
      .map((path) => {
        const data = readFileSync(join(tree, path));
        const id = createHash('sha1')
          .update('blob ' + data.length + '\0')
          .update(data)
          .digest('hex');
        blobs.set(id, data.toString('utf8'));
        return [path, '100644', id];
      });
  // Retain every logical object ID. Only text within the preview budget
  // is supplied as content to the pure comparison.
  const files = worktree();
  const catalog = {
    head,
    worktree: files,
    blobs: [...blobs].filter(
      ([, data]) => !data.includes('\0') && Buffer.byteLength(data) <= 65536,
    ),
  };
  return {
    raw,
    index,
    catalog,
    verify: () => deepStrictEqual(worktree(), files),
  };
}

async function recordOne(sample, git, checkout) {
  const { operation, area, path, paths } = sample;
  const arg = paths === undefined ? { workspaceId } : { workspaceId, paths };
  const { catalog, index, raw } = checkout;
  const input = {
    operation,
    arg,
    area,
    path,
    ...catalog,
    current: index(),
    before: raw(),
  };
  const calls = [],
    previews = [];
  let code = null;
  let listing;
  // Record the handler's validated arguments, preserving duplicate order.
  const method = operation === 'git:stage' ? 'stage' : 'unstage';
  const original = git[method];
  git[method] = function (root, names) {
    calls.push(names ?? null);
    return original.call(this, root, names);
  };
  events.length = 0;
  window.api = {
    on,
    async invoke(channel, request) {
      if (channel === 'git:workingChanges') {
        // The event and explicit refresh may race. They observe one Git state.
        listing ??= invoke(channel, request);
        return listing;
      }
      if (channel === 'git:fileChange') {
        previews.push(request);
        // Selection is driven by the hook. Read its final comparison from
        // the real service below even when a retained selection did not refetch.
        return null;
      }
      strictEqual(channel, operation);
      deepStrictEqual(request, arg);
      listing = undefined;
      try {
        strictEqual(await invoke(channel, request), undefined);
      } catch (error) {
        code = decodeAppErrorMessage(error.message)?.code;
        strictEqual(code, 'invalid_input');
        throw error;
      }
    },
  };
  try {
    listing = Promise.resolve(
      await invoke('git:workingChanges', { workspaceId }),
    );
    const before = await listing;
    ok(before[area].some((file) => file.path === path));
    const { result } = renderHook(() => useGitWorkbench(workspaceId));
    await act(async () => {
      await listing;
    });
    await act(async () => result.current.select({ area, path }));
    deepStrictEqual(result.current.selection, { area, path });
    let moved;
    await act(async () => {
      moved = await result.current[method](paths);
    });
    strictEqual(moved, code === null);
    strictEqual(calls.length, moved ? 1 : 0);
    deepStrictEqual(events, moved ? [['diff:changed', { workspaceId }]] : []);
    const after = await (listing ??
      invoke('git:workingChanges', { workspaceId }));
    deepStrictEqual(result.current.state, after);
    const selected = result.current.selection;
    let preview = null;
    if (selected) {
      const request = { workspaceId, ...selected };
      deepStrictEqual(previews.at(-1), request);
      const detail = await invoke('git:fileChange', request);
      preview = [
        selected.area,
        detail.path,
        detail.oldContent,
        detail.newContent,
      ];
    }
    checkout.verify();
    input.after = raw();
    const expected = [
      code,
      calls[0] ?? null,
      index(),
      rows(before),
      rows(after),
      preview,
      events.slice(),
    ];
    return { input, expected };
  } finally {
    cleanup();
    git[method] = original;
    delete window.api;
  }
}

export async function* observations(sequences) {
  for (const sequence of sequences) {
    const root = mkdtempSync(join(realpathSync(process.cwd()), 'case-'));
    const repo = join(root, 'repository'),
      managed = join(root, 'managed-worktrees');
    mkdirSync(repo, { mode: 0o700 });
    mkdirSync(managed, { mode: 0o700 });
    const worktreePath = join(managed, 'development');
    await seedDiffFixture(repo, worktreePath, 'feature/tauri-dev-shell');
    writeFileSync(
      join(worktreePath, 'committed file.txt'),
      'edited with spaces\n',
    );
    const checkout = observe(worktreePath);
    const git = new GitService();
    const get = async () => ({ worktreePath, baseBranch: 'main' });
    const diff = new DiffService({ git, getWorkspace: get });
    diff.watch = () => {
      throw Error('Unexpected watcher');
    };
    handlers.clear();
    registerIpc({ git, diff, workspaces: { get } });
    try {
      for (const sample of sequence)
        yield await recordOne(sample, git, checkout);
    } finally {
      diff.stopAll();
      handlers.clear();
    }
  }
}
