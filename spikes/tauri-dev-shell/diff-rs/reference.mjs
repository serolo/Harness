import { deepStrictEqual } from 'node:assert';
import { writeFileSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { GitService, parseUnifiedHunks } from '../../../src/main/git';
import { DiffService } from '../../../src/main/diff';
import { seedDiffFixture } from '../../../scripts/tauri-dev-shell-diff-fixture.mjs';
import { setTranscript } from './transcript.mjs';

// Execute actual service methods. Only Git transport, the synthetic checkout
// lookup and the background watcher are substituted in the reference build.
export async function verifyElectron(sample, actual) {
  setTranscript(sample);
  const { branches, upstream, merge, scope, pending, text, base } = sample;
  const worktreePath = process.cwd();
  const git = new GitService();
  git.listBranches = async () => branches;
  git.upstreamBranch = async () => upstream;
  git.headInfo = async () => ({ behind: 0 });
  git.mergeBase = async () => merge;
  git.status = async () => ({
    branch: 'test',
    behind: 0,
    files: pending.map((path) => ({ path, status: 'modified' })),
  });
  const service = new DiffService({
    git,
    getWorkspace: async () => ({ baseBranch: base, worktreePath }),
  });
  service.watch = () => ({ stop() {} });
  const workspaceId = 'dev-workspace';
  const { targetRef } = await service.menu(workspaceId);
  const query = { workspaceId, targetRef, scope };
  const comparison = await service.getDiffForQuery(query);
  const uncommitted = { ...query, scope: { kind: 'uncommitted' } };
  const filtered = await service.getDiffForQuery(uncommitted);
  const raw = await git.diff(worktreePath, 'HEAD');

  // An actual untracked file exercises DiffService's private counting and
  // added-file helpers without exporting either from the production module.
  const path = 'extra-observation.txt';
  writeFileSync(join(worktreePath, path), text);
  git.status = async () => ({ files: [{ path, status: 'untracked' }] });
  const added = await service.getDiffForQuery(uncommitted);
  const detail = await service.fileDiffForQuery(uncommitted, path);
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
  deepStrictEqual(JSON.parse(actual), [
    targetRef,
    comparison.baseRef,
    comparison.headRef,
    raw.files.map(row),
    filtered.files.map(row),
    parseUnifiedHunks(sample.patch).map(hunk),
    added.files.at(-1).additions,
    detail.hunks.map(hunk),
  ]);
  service.stopAll();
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
  const pending = git('diff', '--name-only', '-z', 'HEAD')
    .split('\0')
    .filter(Boolean);
  for (const base of ['main', 'milestone']) {
    const merge = git('merge-base', 'HEAD', base).trim();
    const commits = git('rev-list', merge + '..HEAD')
      .trim()
      .split('\n');
    for (const scope of [
      { kind: 'all' },
      { kind: 'uncommitted' },
      ...commits.map((sha) => ({ kind: 'commit', sha })),
    ]) {
      const refs =
        scope.kind === 'commit'
          ? [scope.sha + '^', scope.sha]
          : [scope.kind === 'all' ? merge : 'HEAD'];
      const names = git('diff', '--name-status', '-z', ...refs);
      const stats = git('diff', '--numstat', '-z', ...refs);
      const patch = git(
        'diff',
        ...refs,
        '--',
        'story.txt',
        'sections.txt',
      ).replace(/\n$/u, '');
      const text = readFileSync(join(tree, 'notes.txt'), 'utf8');
      result.push({
        branches,
        upstream,
        base,
        scope,
        merge,
        names,
        stats,
        pending,
        patch,
        text,
      });
    }
  }
  return result;
}
