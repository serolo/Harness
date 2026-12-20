// Read-only authority for one launcher-sealed worktree. Only the two routed
// reads use this session. A list authorizes exact area and destination pairs.
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import type {
  GitWorkingArea,
  GitWorkingFile,
  GitWorkingState,
} from '@shared/git';
import type { FileDiff } from '@shared/review';
import { AppError } from '../error';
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
import {
  comparisonCounts,
  comparisonRefs,
  fileSources,
  statusHeader,
  workingFiles,
  workingHunks,
} from './devShellGitWorkbenchProjection';

const MAX_ROWS = 64;
const MAX_HUNKS = 256;
export const MAX_RESPONSE = 1024 * 1024 - 4096; // Reserve the authenticated frame and escaped request ID.
export const REQUEST_TIMEOUT = 10000;
const BRANCH = 'feature/tauri-dev-shell';
const DIFF = ['diff', '--no-ext-diff', '--no-textconv'];
const EMPTY_BLOB = 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391';

export function invalid(): never {
  throw new AppError('invalid_input', 'Invalid disposable workbench request.');
}

export function exact(
  value: unknown,
  ...keys: string[]
): Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype ||
    Reflect.ownKeys(value).length !== keys.length ||
    !keys.every((key) => {
      const field = Object.getOwnPropertyDescriptor(value, key);
      return field?.enumerable && Object.hasOwn(field, 'value');
    })
  )
    invalid();
  return value as Record<string, unknown>;
}

export function positive(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0)
    invalid();
  return value;
}

function checkRows(rows: GitWorkingFile[]) {
  const seen = new Set<string>();
  for (const { path, oldPath } of rows) {
    if (
      !validPath(path) ||
      (oldPath !== null && !validPath(oldPath)) ||
      seen.has(path)
    )
      unavailable();
    seen.add(path);
  }
}

async function readRows(git: DiffGit) {
  const files = workingFiles(
    await git.text(...DIFF, '--name-status', '-z'),
    await git.text(...DIFF, '--numstat', '-z'),
    await git.text(...DIFF, '--cached', '--name-status', '-z'),
    await git.text(...DIFF, '--cached', '--numstat', '-z'),
    await git.text('ls-files', '--others', '--exclude-standard', '-z'),
  );
  if (files.unstaged.length + files.staged.length > MAX_ROWS) unavailable();
  checkRows(files.unstaged);
  checkRows(files.staged);
  return files;
}

export async function readWorkingState(git: DiffGit): Promise<GitWorkingState> {
  const header = (await git.text('status', '--porcelain=v1', '-b')).split(
    '\n',
    1,
  )[0];
  const status = statusHeader(header);
  if (
    status.branch !== BRANCH ||
    header.split(' [', 1)[0] !== '## ' + BRANCH + '...main' ||
    ![status.ahead, status.behind].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    )
  )
    unavailable();
  const files = await readRows(git);
  const warnings: string[] = [];
  // Only failures of optional Git calls may degrade to a warning. Corrupt
  // outputs and lost ownership always invalidate the entire request.
  async function optional(label: string, ...args: string[]) {
    try {
      return await git.text(...args);
    } catch (error) {
      if (!(error instanceof AppError) || error.code !== 'git') throw error;
      warnings.push(label + ': Git comparison failed.');
      return null;
    }
  }
  const upstream = await optional(
    'Could not resolve the upstream branch',
    'rev-parse',
    '--abbrev-ref',
    '@{upstream}',
  );
  if (upstream !== null && upstream !== 'main') unavailable();
  const names = await optional(
    'Could not list comparison branches',
    'for-each-ref',
    '--format=%(refname:short)',
    'refs/heads',
  );
  const branches = names === null ? [] : names.split('\n');
  if (
    names !== null &&
    (branches.length !== 3 ||
      ![BRANCH, 'main', 'milestone'].every((b) => branches.includes(b)))
  )
    unavailable();
  const refs = comparisonRefs(status.branch, 'main', branches);
  async function compare(ref: string | null) {
    if (!ref) return null;
    if (ref !== 'main') unavailable();
    const counts = await optional(
      'Could not compare branches',
      'rev-list',
      '--left-right',
      '--count',
      'HEAD...main',
    );
    if (counts === null) return null;
    const parts = /^(\d{1,9})\s+(\d{1,9})$/u.exec(counts);
    if (!parts) unavailable();
    return { ahead: Number(parts[1]), behind: Number(parts[2]) };
  }
  const publish = await compare(refs.publishComparisonRef);
  const base =
    refs.baseRef === refs.publishComparisonRef
      ? publish
      : await compare(refs.baseRef);
  return {
    ...status,
    upstream,
    ...files,
    ...comparisonCounts(refs, publish, base),
    ...(warnings.length ? { comparisonWarning: warnings.join('\n') } : {}),
  };
}

// Parse precisely one regular stage-zero entry. Multiple records, unresolved
// stages, gitlinks, links, aliases and placeholder IDs confer no authority.
export function parseIndexEntry(text: string, path: string): string | null {
  if (!validPath(path)) unavailable();
  if (text === '') return null;
  const match = /^100(?:644|755) ([0-9a-f]{40}) 0\t([^\0]+)\0$/u.exec(text);
  if (!match || match[2] !== path || /^0+$/u.test(match[1])) unavailable();
  return match[1];
}

async function objectId(git: DiffGit, source: 'HEAD' | 'index', path: string) {
  if (source === 'HEAD') {
    const tree = await git.text('ls-tree', '-z', 'HEAD', '--', path);
    if (!tree) return null;
    const match = /^100(?:644|755) blob ([0-9a-f]{40})\t([^\0]+)\0$/u.exec(
      tree,
    );
    if (!match || match[2] !== path || /^0+$/u.test(match[1])) unavailable();
    return match[1];
  }
  const id = parseIndexEntry(
    await git.text('ls-files', '--stage', '-z', '--', path),
    path,
  );
  if (id === EMPTY_BLOB) {
    // An intent-to-add entry also uses the empty blob ID. Its visibility
    // changes between these two cached comparisons, unlike a real empty file.
    const changes = (option: string) =>
      git.text(...DIFF, '--cached', option, '--name-status', '-z', '--', path);
    if (
      (await changes('--ita-visible-in-index')) !==
      (await changes('--ita-invisible-in-index'))
    )
      unavailable();
  }
  return id;
}

function previewText(bytes: Buffer) {
  try {
    return preview(bytes);
  } catch (error) {
    if (error instanceof TypeError)
      throw new AppError('conflict', 'Binary file preview unavailable.');
    throw error;
  }
}

async function blob(
  git: DiffGit,
  source: 'HEAD' | 'index',
  path: string,
  absent: boolean,
) {
  const id = await objectId(git, source, path);
  if (id === null && absent) return '';
  if (id === null || absent) unavailable();
  const size = await git.text('cat-file', '-s', id);
  if (!/^\d+$/u.test(size)) unavailable();
  if (Number(size) > MAX_SIDE) tooLarge();
  const bytes = await git.run(['cat-file', 'blob', id], MAX_SIDE);
  if (bytes.length !== Number(size)) unavailable();
  return previewText(bytes);
}

function workingFile(tree: string, path: string, deleted: boolean) {
  const target = join(tree, path);
  if (!deleted) return previewText(sealedRead(target, MAX_SIDE));
  if (lstatSync(target, { throwIfNoEntry: false })) unavailable();
  return '';
}

export async function readPreview(
  git: DiffGit,
  tree: string,
  area: GitWorkingArea,
  entry: GitWorkingFile,
): Promise<FileDiff> {
  const { oldSource, newSource, oldPath, path, cached } = fileSources(
    area,
    entry,
  );
  const oldContent = await blob(
    git,
    oldSource,
    oldPath,
    entry.change === 'added' && entry.oldPath === null,
  );
  const deleted = entry.change === 'deleted';
  const newContent =
    newSource === 'worktree'
      ? workingFile(tree, path, deleted)
      : await blob(git, newSource, path, deleted);
  const patch = utf8(
    await git.run(
      [
        ...DIFF,
        ...(cached ? ['--cached'] : []),
        '--',
        ...(oldPath === path ? [] : [oldPath]),
        path,
      ],
      MAX_PATCH,
      false,
      true,
    ),
  ).replace(/\r?\n$/u, '');
  const hunks = workingHunks(entry, oldContent, newContent, patch);
  if (hunks.length > MAX_HUNKS) tooLarge();
  return { path, oldContent, newContent, hunks };
}

export class DevShellGitWorkbench {
  private ticket = 0;
  private feed = 0;
  private active?: AbortController;
  private list?: GitWorkingState;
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
      // Never forward a local diagnostic across the authenticated boundary.
    }
    this.close();
    unavailable();
  }

  close() {
    this.closed = true;
    this.active?.abort();
    this.list = undefined;
  }

  async invoke(
    channel: string,
    payload: unknown,
  ): Promise<GitWorkingState | FileDiff> {
    const envelope = exact(payload, 'ticket', 'feed', 'arg');
    const ticket = positive(envelope.ticket);
    const feed = positive(envelope.feed);
    if (this.closed || feed < this.feed || ticket <= this.ticket) unavailable();
    this.ticket = ticket;
    this.active?.abort();
    const refresh = channel === 'git:workingChanges';
    if (feed !== this.feed || refresh) this.list = undefined;
    this.feed = feed;
    if (!refresh && channel !== 'git:fileChange') invalid();
    const arg = exact(
      envelope.arg,
      'workspaceId',
      ...(refresh ? [] : ['area', 'path']),
    );
    if (arg.workspaceId !== 'dev-workspace') invalid();
    const owner = new AbortController();
    this.active = owner;
    const timer = setTimeout(() => owner.abort(), REQUEST_TIMEOUT);
    const verify = () => {
      if (owner.signal.aborted || this.ticket !== ticket) unavailable();
      this.verify();
    };
    try {
      verify();
      const git = new DiffGit(this.tree, verify, owner.signal);
      if (refresh) {
        const list = await readWorkingState(git);
        verify();
        if (Buffer.byteLength(JSON.stringify(list)) > MAX_RESPONSE) tooLarge();
        this.list = list;
        return list;
      }
      const { area, path } = arg;
      if ((area !== 'staged' && area !== 'unstaged') || !validPath(path))
        invalid();
      const entry = this.list?.[area].find((row) => row.path === path);
      if (!entry) invalid();
      if (this.smoke && area === 'unstaged' && path === 'pause.txt')
        await git.run(['cat-file', '--batch'], 0, true);
      const current = (await readRows(git))[area].find(
        (row) => row.path === path,
      );
      if (
        !current ||
        current.oldPath !== entry.oldPath ||
        current.change !== entry.change
      ) {
        this.list = undefined;
        unavailable();
      }
      const file = await readPreview(git, this.tree, area, current);
      verify();
      if (Buffer.byteLength(JSON.stringify(file)) > MAX_RESPONSE) tooLarge();
      return file;
    } catch (error) {
      verify();
      if (error instanceof AppError) throw error;
      throw new AppError('git', 'Unable to read disposable Git changes.');
    } finally {
      clearTimeout(timer);
      if (this.active === owner) this.active = undefined;
    }
  }
}
