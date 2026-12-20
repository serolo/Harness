// This module is bundled only for the scratch oracle process. It exercises
// registration and calls the same handlers and services Electron runs.
import { deepStrictEqual, ok } from 'node:assert';
import {
  writeFileSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  mkdtempSync,
} from 'node:fs';
import { join, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { GitService, parseUnifiedHunks } from '../../../src/main/git';
import { DiffService } from '../../../src/main/diff';
import { registerIpc } from '../../../src/main/ipc/register';
import { seedDiffFixture } from '../../../scripts/tauri-dev-shell-diff-fixture.mjs';
import { reads, setTranscript } from './transcript.mjs';
import { handlers } from './electron.mjs';

const row = ({ path, oldPath, change, additions, deletions }) => [
  path,
  oldPath,
  change,
  additions,
  deletions,
];
const hunk = ({ oldStart, oldLines, newStart, newLines, lines }) => [
  oldStart,
  oldLines,
  newStart,
  newLines,
  lines,
];

export async function verifyElectron(sample, actual) {
  setTranscript(sample);
  const { path, area, base, branches, upstream, counts } = sample;
  ok(
    path
      .split('/')
      .every(
        (part) => part && part !== '.' && part !== '..' && !part.includes('\\'),
      ),
  );
  const worktreePath = mkdtempSync(join(realpathSync(process.cwd()), 'case-'));
  const get = async () => ({ worktreePath, baseBranch: base });
  const git = new GitService();
  git.listBranches = async () => branches;
  git.upstreamBranch = async () => upstream;
  git.aheadBehind = async (_, ref) => {
    if (!Object.hasOwn(counts, ref)) throw Error('Comparison unavailable');
    return counts[ref];
  };
  const diff = new DiffService({ git, getWorkspace: get });
  diff.watch = () => {
    throw Error('Unexpected watcher');
  };
  handlers.clear();
  registerIpc({ git, diff, workspaces: { get } });
  const workspaceId = 'dev-workspace';
  try {
    const state = await handlers.get('git:workingChanges')(
      { sender: {} },
      { workspaceId },
    );
    if (Object.keys(counts).length === 0 && branches.includes('origin/main'))
      ok(state.comparisonWarning?.includes('Could not compare branches'));
    const selected = state[area].find((entry) => entry.path === path);
    ok(selected);
    if (area === 'unstaged' && selected.change !== 'deleted') {
      const file = join(worktreePath, path);
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      writeFileSync(file, sample.newContent, { flag: 'wx', mode: 0o600 });
    }
    const detail = await handlers.get('git:fileChange')(
      { sender: {} },
      { workspaceId, area, path },
    );
    deepStrictEqual(
      [detail.path, detail.oldContent, detail.newContent],
      [path, sample.oldContent, sample.newContent],
    );
    if (sample.patch)
      deepStrictEqual(detail.hunks, parseUnifiedHunks(sample.patch));
    const [cached, specs] = reads.pop();
    const [
      [source, oldPath],
      [target, destination] = ['worktree', detail.path],
    ] = reads;
    deepStrictEqual(specs, oldPath === path ? [path] : [oldPath, path]);
    deepStrictEqual(JSON.parse(actual), [
      state.branch,
      state.upstream,
      state.ahead,
      state.behind,
      state.publishRef,
      state.publishAhead,
      state.publishBehind,
      state.baseRef,
      state.baseBehind,
      state.unstaged.map(row),
      state.staged.map(row),
      [source, target, oldPath, destination, cached],
      detail.hunks.map(hunk),
    ]);
  } finally {
    diff.stopAll();
  }
}
export async function gitSamples() {
  const root = realpathSync(process.cwd());
  const repo = join(root, 'repository'),
    managed = join(root, 'managed-worktrees');
  mkdirSync(repo, { mode: 0o700 });
  mkdirSync(managed, { mode: 0o700 });
  const tree = join(managed, 'development');
  await seedDiffFixture(repo, tree, 'feature/tauri-dev-shell');
  const git = (...args) =>
    execFileSync('/usr/bin/git', ['-C', tree, ...args], {
      encoding: 'utf8',
      timeout: 5000,
      maxBuffer: 262144,
      env: {
        PATH: '/usr/bin:/bin',
        HOME: root,
        GIT_OPTIONAL_LOCKS: '0',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_ALLOW_PROTOCOL: '',
        GIT_TERMINAL_PROMPT: '0',
      },
    });
  const result = [];
  const branches = git(
    'for-each-ref',
    '--format=%(refname:short)',
    'refs/heads',
  )
    .trim()
    .split('\n');
  const upstream = git('rev-parse', '--abbrev-ref', '@{u}').trim();
  const [ahead, behind] = git(
    'rev-list',
    '--left-right',
    '--count',
    'HEAD...main',
  )
    .trim()
    .split(/\s+/u)
    .map(Number);
  const shared = {
    branches,
    upstream,
    base: 'main',
    counts: { main: { ahead, behind } },
    header: git('status', '--porcelain=v1', '-b').split('\n')[0],
    stagedNames: git('diff', '--cached', '--name-status', '-z'),
    stagedStats: git('diff', '--cached', '--numstat', '-z'),
    unstagedNames: git('diff', '--name-status', '-z'),
    unstagedStats: git('diff', '--numstat', '-z'),
    others: git('ls-files', '--others', '--exclude-standard', '-z'),
  };
  for (const [area, path, oldPath = path, added = false] of [
    ['staged', 'partial.txt'],
    ['unstaged', 'partial.txt'],
    ['staged', 'new.txt', 'old.txt'],
    ['staged', '東京.txt', undefined, true],
    ['unstaged', 'obsolete.txt'],
    ['unstaged', 'sections.txt'],
    ['unstaged', 'notes.txt', undefined, true],
    ['unstaged', 'empty.txt', undefined, true],
  ]) {
    const staged = area === 'staged';
    const oldContent = added
      ? ''
      : git('show', (staged ? 'HEAD:' : ':') + oldPath);
    const newContent = staged
      ? git('show', ':' + path)
      : path === 'obsolete.txt'
        ? ''
        : readFileSync(join(tree, path), 'utf8');
    const patch = git(
      'diff',
      ...(staged ? ['--cached'] : []),
      '--',
      ...new Set([oldPath, path]),
    ).replace(/\n$/u, '');
    result.push({ ...shared, path, area, oldContent, newContent, patch });
  }
  return result;
}
