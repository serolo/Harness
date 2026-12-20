import { join } from 'node:path';
import type {
  DiffFileEntry,
  DiffMenuInfo,
  DiffScope,
  DiffSet,
  FileDiff,
} from '@shared/review';
import { AppError } from '../error';
import {
  addedFileHunks,
  comparison,
  countLines,
  defaultTarget,
  diffEntries,
  parseUnifiedHunks,
  pendingFiles,
} from './devShellDiffProjection';
import {
  DiffGit,
  MAX_PATCH,
  MAX_SIDE,
  diffDigest,
  preview,
  sealedRead,
  tooLarge,
  unavailable,
  utf8,
  validPath,
} from './devShellDiffGit';

const MAX_ROWS = 64;
const MAX_COMMITS = 32;
const MAX_REFS = 16;
const MAX_HUNKS = 256;
const REQUEST_TIMEOUT = 10000;
const SHA = /^[a-f0-9]{40}$/u;
const DIFF = ['diff', '--no-ext-diff', '--no-textconv'];
const BRANCH = 'feature/tauri-dev-shell';

type Menu = {
  info: DiffMenuInfo;
  mergeBase: string;
  paths: string[];
  untracked: string[];
};
type Selection = { scope: DiffScope; list: DiffSet };

function invalid(): never {
  throw new AppError('invalid_input', 'Invalid disposable comparison.');
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}

function exact(value: Record<string, unknown>, ...keys: string[]) {
  if (
    Object.keys(value).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(value, key))
  )
    invalid();
}

function positive(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0)
    invalid();
  return value;
}

function parseScope(input: unknown, menu: Menu): DiffScope {
  const value = record(input);
  if (value.kind === 'all' || value.kind === 'uncommitted') {
    exact(value, 'kind');
    return { kind: value.kind };
  }
  exact(value, 'kind', 'sha');
  if (
    value.kind !== 'commit' ||
    typeof value.sha !== 'string' ||
    !SHA.test(value.sha) ||
    !menu.info.commits.some((commit) => commit.sha === value.sha)
  )
    invalid();
  return { kind: 'commit', sha: value.sha };
}

function nulFields(text: string) {
  if (!text) return [];
  if (!text.endsWith('\0')) unavailable();
  return text.slice(0, -1).split('\0');
}

function parseStatus(text: string) {
  const fields = nulFields(text);
  const paths: string[] = [];
  const untracked: string[] = [];
  for (let i = 0; i < fields.length; i++) {
    const code = fields[i].slice(0, 2);
    const path = fields[i].slice(3);
    if (
      fields[i][2] !== ' ' ||
      !/^(?:[ MADRC][ MAD]|\?\?)$/u.test(code) ||
      !validPath(path) ||
      paths.includes(path)
    )
      unavailable();
    if (code === '??') untracked.push(path);
    if ((code[0] === 'R' || code[0] === 'C') && !validPath(fields[++i]))
      unavailable();
    paths.push(path);
  }
  if (paths.length > MAX_ROWS) unavailable();
  return { paths, untracked };
}

function parseLog(text: string): DiffMenuInfo['commits'] {
  if (!text) return [];
  if (!text.endsWith('\x1e')) unavailable();
  const records = text.slice(0, -1).split('\x1e\n');
  if (records.length > MAX_COMMITS) unavailable();
  return records.map((raw) => {
    const parts = raw.split('\x1f');
    const [sha, shortSha, subject, author, seconds] = parts;
    if (
      parts.length !== 5 ||
      !SHA.test(sha) ||
      !/^[0-9a-f]{4,40}$/u.test(shortSha) ||
      !sha.startsWith(shortSha) ||
      !/^[0-9]{1,12}$/u.test(seconds) ||
      [subject, author].some(
        (value) =>
          !value || Buffer.byteLength(value) > 512 || /\p{Cc}/u.test(value),
      )
    )
      unavailable();
    return { sha, shortSha, subject, author, date: Number(seconds) * 1000 };
  });
}

// Accept ordinary blobs only, even on the historical side of a comparison.
// A missing entry is permitted only when the summary confirms an add/delete.
async function blobs(git: DiffGit, ref: string) {
  const entries = nulFields(await git.text('ls-tree', '-r', '-z', ref));
  if (entries.length > MAX_ROWS) unavailable();
  const byPath = new Map<string, string>();
  for (const line of entries) {
    const record = /^100(?:644|755) blob ([0-9a-f]{40})\t(.+)$/u.exec(line);
    if (!record || !validPath(record[2]) || byPath.has(record[2]))
      unavailable();
    byPath.set(record[2], record[1]);
  }
  return byPath;
}

async function blob(git: DiffGit, ref: string, path: string, absent: boolean) {
  const id = (await blobs(git, ref)).get(path);
  if (absent && !id) return '';
  if (absent || !id) unavailable();
  const size = await git.text('cat-file', '-s', id);
  if (!/^\d+$/u.test(size)) unavailable();
  if (Number(size) > MAX_SIDE) tooLarge();
  const data = await git.run(['cat-file', 'blob', id], MAX_SIDE);
  if (data.length !== Number(size)) unavailable();
  return preview(data);
}

async function menu(git: DiffGit, requested: unknown): Promise<Menu> {
  const refs = (
    await git.text(
      'for-each-ref',
      '--format=%(refname:short)%00%(upstream:short)%00%(HEAD)',
      'refs/heads',
    )
  ).split('\n');
  if (refs.length > MAX_REFS) unavailable();
  const branches: string[] = [];
  let currentBranch = '';
  let upstream: string | null = null;
  for (const ref of refs) {
    const fields = ref.split('\0');
    const [name, tracking, head] = fields;
    if (
      fields.length !== 3 ||
      ![BRANCH, 'milestone', 'main'].includes(name) ||
      branches.includes(name) ||
      !['*', ' '].includes(head)
    )
      unavailable();
    branches.push(name);
    if (head === '*') {
      currentBranch = name;
      upstream = tracking || null;
    }
  }
  if (currentBranch !== BRANCH || upstream !== 'main' || branches.length !== 3)
    unavailable();
  branches.sort((a, b) => a.localeCompare(b));
  const targetRef =
    requested === undefined
      ? defaultTarget(branches, upstream, 'main')
      : requested;
  if (typeof targetRef !== 'string' || !branches.includes(targetRef)) invalid();
  const mergeBase = await git.text('merge-base', 'HEAD', targetRef);
  if (!SHA.test(mergeBase)) unavailable();
  const status = parseStatus(
    await git.text('status', '--porcelain=v1', '-z', '--untracked-files=all'),
  );
  const commits = parseLog(
    await git.text(
      'log',
      mergeBase + '..HEAD',
      '--pretty=format:%H%x1f%h%x1f%s%x1f%an%x1f%ct%x1e',
    ),
  );
  const behindCount = async (branch: string) => {
    const count = await git.text('rev-list', '--count', 'HEAD..' + branch);
    if (!/^\d+$/u.test(count) || Number(count) > MAX_COMMITS) unavailable();
    return Number(count);
  };
  const behind = await behindCount(upstream);
  const comparisonBehind =
    targetRef === upstream ? behind : await behindCount(targetRef);
  return {
    info: {
      currentBranch,
      targetRef,
      branches,
      commits,
      uncommittedFileCount: status.paths.length,
      behind,
      comparisonBehind,
    },
    mergeBase,
    ...status,
  };
}

function range({ baseRef, headRef }: Pick<DiffSet, 'baseRef' | 'headRef'>) {
  return headRef === 'HEAD' ? [baseRef] : [baseRef, headRef];
}

async function query(
  git: DiffGit,
  tree: string,
  menu: Menu,
  scope: DiffScope,
): Promise<DiffSet> {
  const refs = comparison(scope, menu.mergeBase);
  const revisions = range(refs);
  const names = await git.text(...DIFF, '--name-status', '-z', ...revisions);
  const stats = await git.text(...DIFF, '--numstat', '-z', ...revisions);
  let files = diffEntries(names, stats);
  if (
    files.some(
      (file) =>
        !validPath(file.path) ||
        (file.oldPath !== null && !validPath(file.oldPath)),
    )
  )
    unavailable();
  if (scope.kind === 'uncommitted') files = pendingFiles(files, menu.paths);
  if (scope.kind !== 'commit') {
    for (const path of menu.untracked) {
      if (files.some((file) => file.path === path)) continue;
      const additions = countLines(
        utf8(sealedRead(join(tree, path), MAX_SIDE)),
      );
      files.push({
        path,
        oldPath: null,
        change: 'added',
        additions,
        deletions: 0,
      });
    }
  }
  if (files.length > MAX_ROWS) unavailable();
  return { ...refs, files };
}

async function fileQuery(
  git: DiffGit,
  tree: string,
  selection: Selection,
  entry: DiffFileEntry,
): Promise<FileDiff> {
  const { path, change, oldPath } = entry;
  const { baseRef, headRef } = selection.list;
  const oldContent = await blob(
    git,
    baseRef,
    oldPath ?? path,
    change === 'added' && !oldPath,
  );
  const newContent =
    selection.scope.kind === 'commit'
      ? await blob(git, headRef, path, change === 'deleted')
      : change === 'deleted'
        ? ''
        : preview(sealedRead(join(tree, path), MAX_SIDE));
  const patch = utf8(
    await git.run(
      [
        ...DIFF,
        ...range(selection.list),
        '--',
        ...(oldPath ? [oldPath] : []),
        path,
      ],
      MAX_PATCH,
    ),
  ).replace(/\r?\n$/u, '');
  const hunks =
    selection.scope.kind === 'uncommitted' &&
    change === 'added' &&
    !oldContent &&
    !patch
      ? addedFileHunks(newContent)
      : parseUnifiedHunks(patch);
  if (hunks.length > MAX_HUNKS) tooLarge();
  return { path, oldContent, newContent, hunks };
}

export class DevShellDiff {
  private ticket = 0;
  private feed = 0;
  private active?: AbortController;
  private current?: Menu;
  private selection?: Selection;
  private closed = false;

  constructor(
    private readonly repository: string,
    private readonly tree: string,
    private readonly profile: string,
    private readonly digest: string,
    private readonly smoke = false,
  ) {
    this.verify();
  }

  verify() {
    if (this.closed) unavailable();
    try {
      if (diffDigest(this.repository, this.tree, this.profile) === this.digest)
        return;
    } catch {
      // No filesystem diagnostics can cross the sidecar error boundary.
    }
    this.close();
    unavailable();
  }

  close() {
    this.closed = true;
    this.active?.abort();
    this.current = undefined;
    this.selection = undefined;
  }

  async invoke(
    channel: string,
    payload: unknown,
  ): Promise<DiffMenuInfo | DiffSet | FileDiff> {
    const envelope = record(payload);
    exact(envelope, 'ticket', 'feed', 'arg');
    const ticket = positive(envelope.ticket);
    const feed = positive(envelope.feed);
    if (this.closed || feed < this.feed || ticket <= this.ticket) unavailable();
    this.ticket = ticket;
    this.active?.abort();
    if (feed !== this.feed || channel === 'diff:menu') {
      this.current = undefined;
      this.selection = undefined;
      this.feed = feed;
    }
    if (channel === 'diff:query') this.selection = undefined;
    const arg = record(envelope.arg);
    if (arg.workspaceId !== 'dev-workspace') invalid();
    const owner = new AbortController();
    this.active = owner;
    const timer = setTimeout(() => owner.abort(), REQUEST_TIMEOUT);
    const verify = () => {
      if (owner.signal.aborted || this.ticket !== ticket) unavailable();
      this.verify();
    };
    try {
      const git = new DiffGit(this.tree, verify, owner.signal);
      verify();
      if (channel === 'diff:menu') {
        exact(
          arg,
          'workspaceId',
          ...(Object.hasOwn(arg, 'targetRef') ? ['targetRef'] : []),
        );
        const value = await menu(git, arg.targetRef);
        verify();
        this.current = value;
        return value.info;
      }
      if (channel !== 'diff:query' && channel !== 'diff:fileQuery') invalid();
      const current = this.current;
      if (!current || arg.targetRef !== current.info.targetRef) invalid();
      exact(
        arg,
        'workspaceId',
        'targetRef',
        'scope',
        ...(channel === 'diff:fileQuery' ? ['path'] : []),
      );
      const scope = parseScope(arg.scope, current);
      if (channel === 'diff:query') {
        const list = await query(git, this.tree, current, scope);
        verify();
        this.selection = { scope, list };
        return list;
      }
      const selection = this.selection;
      if (
        !selection ||
        JSON.stringify(selection.scope) !== JSON.stringify(scope) ||
        !validPath(arg.path)
      )
        invalid();
      const entry = selection.list.files.find((file) => file.path === arg.path);
      if (!entry) invalid();
      // A verified seal covers status, the index and every object in the
      // current list. No new membership is inferred from a renderer path.
      if (this.smoke && entry.path === 'pause.txt')
        await git.run(['cat-file', '--batch'], 0, true);
      const file = await fileQuery(git, this.tree, selection, entry);
      verify();
      // Keep headroom for the authenticated frame and escaped request id.
      if (Buffer.byteLength(JSON.stringify(file)) > 1024 * 1024 - 4096)
        tooLarge();
      return file;
    } catch (error) {
      if (owner.signal.aborted || this.ticket !== ticket) unavailable();
      if (error instanceof AppError) throw error;
      throw new AppError('git', 'Unable to read the disposable comparison.');
    } finally {
      clearTimeout(timer);
      if (this.active === owner) this.active = undefined;
    }
  }
}
