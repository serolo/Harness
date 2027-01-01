// GitService — worktree lifecycle + diff/refs over the system `git` binary
// (README §2: execa/simple-git wrapper). Phase 0 STUB: every method has a real,
// thought-through signature (params + return type) that later phases build
// against — a wrong signature here is a contract break — but the body throws
// `not implemented`. Implemented in Phase 1 (worktrees) + Phase 4 (diff/checkpoints).
//
// All operations shell out to `git -C <cwd> ...`; execa v9 (ESM-only) is used
// for fine-grained control over `--progress` stderr streaming.

import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';

import { execa, type Options, type ResultPromise } from 'execa';

import { AppError } from '@shared/errors';
import type { GitStashEntry, GitWorkingFile } from '@shared/git';
import {
  preparePtyCommand,
  type PtyCommandLaunch,
} from '../process/pty-command';

/**
 * Run the system git binary with stdio options that are safe for Electron's main
 * process. In packaged/GUI launches, inherited stdin can be absent or closed; always
 * ignore it while preserving captured stdout/stderr for callers and error details.
 */
type GitExecaResult = ResultPromise<{
  stdin: 'ignore';
  stdout: 'pipe';
  stderr: 'pipe';
  encoding: 'utf8';
  buffer: true;
}>;

interface NodePtyProcess {
  onData(listener: (data: string) => void): void;
  onExit(listener: (e: { exitCode: number }) => void): void;
  kill(signal?: string): void;
}

interface NodePtyModule {
  spawn(
    file: string,
    args: string[],
    options: {
      name?: string;
      cwd?: string;
      env?: Record<string, string>;
      cols?: number;
      rows?: number;
    },
  ): NodePtyProcess;
}

export interface GitPtyResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  command: string;
}

let nodePtyPromise: Promise<NodePtyModule> | undefined;

function loadNodePty(): Promise<NodePtyModule> {
  if (nodePtyPromise === undefined) {
    nodePtyPromise = import('node-pty').then(
      (m) =>
        (m as unknown as { default?: NodePtyModule }).default ??
        (m as unknown as NodePtyModule),
    );
  }
  return nodePtyPromise;
}

// Scope restrictions to this CLI request. Concurrent Desktop operations keep
// their own Git settings, including the EBADF retry path.
const restrictedGit = new AsyncLocalStorage<true | 'local'>();
// Local object inspection must never contact a promisor remote, including on
// older Apple Git and on the PTY retry path. An empty allowlist denies all transports.
export function withLocalGit<T>(operation: () => T): T {
  return restrictedGit.run('local', operation);
}
export function withRestrictedGit<T>(operation: () => T): T {
  return restrictedGit.run(true, operation);
}

// Use all effective scopes including worktree configuration. Restricted Git
// already excludes system and global configuration. Only exit 1 means no matches.
export async function assertNoGitFilters(repoPath: string): Promise<void> {
  const filters = await gitExeca(
    [
      '-C',
      repoPath,
      'config',
      '--includes',
      '--name-only',
      '--get-regexp',
      '^filter[.].*[.](clean|smudge|process)$',
    ],
    { reject: false },
  );
  if (filters.exitCode !== 1)
    throw new AppError(
      'conflict',
      'Cannot safely inspect Git filters. Review the checkout in Desktop.',
    );
}

export function gitExeca(
  args: readonly string[],
  options: Options = {},
): GitExecaResult {
  if (restrictedGit.getStore()) {
    args = [
      '-c',
      'core.hooksPath=/dev/null',
      '-c',
      'core.fsmonitor=false',
      '-c',
      'credential.helper=',
      '-c',
      'submodule.recurse=false',
      ...args,
    ];
    options = {
      ...options,
      env: {
        ...options.env,
        GIT_ALLOW_PROTOCOL:
          restrictedGit.getStore() === 'local' ? '' : 'https:ssh',
        GIT_TERMINAL_PROMPT: '0',
        GIT_SSH_COMMAND: '/usr/bin/ssh -o BatchMode=yes',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
      },
    };
  }
  const child = execa('git', args, {
    ...options,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    encoding: 'utf8',
    buffer: true,
  }) as GitExecaResult;

  const withEbadfFallback = child.catch((err: unknown) => {
    if (!isEbadfSpawnError(err)) throw err;
    return gitPtyExec(args, options);
  }) as GitExecaResult;

  Object.assign(withEbadfFallback, {
    stdout: child.stdout,
    stderr: child.stderr,
  });

  return withEbadfFallback;
}

/** Exported only for the cancellation regression around the EBADF PTY fallback. */
export async function gitPtyExec(
  args: readonly string[],
  options: Options,
): Promise<GitPtyResult> {
  options.cancelSignal?.throwIfAborted();
  const nodePty = await loadNodePty();
  options.cancelSignal?.throwIfAborted();
  const command = `git ${args.map(formatCommandArg).join(' ')}`;
  const captureDir = await mkdtemp(join(tmpdir(), 'harness-git-pty-'));
  const stdoutPath = join(captureDir, 'stdout');
  const stderrPath = join(captureDir, 'stderr');
  const commandEnv = {
    ...stringEnv(process.env),
    ...stringEnv(options.env as Record<string, unknown> | undefined),
  };
  const maxCaptureBytes =
    options.cancelSignal && typeof options.maxBuffer === 'number'
      ? options.maxBuffer
      : undefined;
  let launch: PtyCommandLaunch;
  try {
    options.cancelSignal?.throwIfAborted();
    launch = await preparePtyCommand({
      maxCaptureBytes,
      privateDirectory: captureDir,
      command: 'git',
      args,
      env: commandEnv,
      stdoutPath,
      stderrPath,
    });
    options.cancelSignal?.throwIfAborted();
  } catch (error) {
    await rm(captureDir, { recursive: true, force: true });
    throw error;
  }
  return new Promise<GitPtyResult>((resolvePromise, reject) => {
    let settled = false;
    const proc = nodePty.spawn(launch.shell, launch.args, {
      name: 'xterm-color',
      cwd: typeof options.cwd === 'string' ? options.cwd : undefined,
      env: launch.env,
      cols: 160,
      rows: 40,
    });

    const abort = (): void => {
      if (settled) return;
      try {
        proc.kill();
      } catch {
        // Best effort. Admission must not wait for a late PTY exit.
      }
      if (maxCaptureBytes !== undefined) {
        settled = true;
        reject(options.cancelSignal?.reason);
      }
    };

    options.cancelSignal?.addEventListener('abort', abort, { once: true });
    // Close the race between the pre-spawn check and listener registration.
    if (options.cancelSignal?.aborted) abort();

    proc.onExit(({ exitCode }) => {
      if (settled) return;
      settled = true;
      options.cancelSignal?.removeEventListener('abort', abort);
      void (async () => {
        const [stdout, stderr] = await Promise.all([
          readTextIfExists(stdoutPath),
          readTextIfExists(stderrPath),
        ]);
        if (exitCode === 0) {
          resolvePromise({
            stdout,
            stderr,
            exitCode,
            command,
          });
        } else {
          const err = new Error(
            `Command failed with exit code ${exitCode}: ${command}`,
          ) as Error & {
            stdout: string;
            stderr: string;
            exitCode: number;
            command: string;
            shortMessage: string;
          };
          err.stdout = stdout;
          err.stderr = stderr;
          err.exitCode = exitCode;
          err.command = command;
          err.shortMessage = err.message;
          reject(err);
        }
      })().catch(reject);
    });
  }).finally(() => rm(captureDir, { recursive: true, force: true }));
}

async function readTextIfExists(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return '';
  }
}

function isEbadfSpawnError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const code = (err as { code?: unknown }).code;
  return code === 'EBADF' || err.message.includes('EBADF');
}

function isIndexLockContention(err: unknown): boolean {
  const candidate = err as { stderr?: unknown; message?: unknown };
  const text = [candidate.stderr, candidate.message]
    .filter((value): value is string => typeof value === 'string')
    .join('\n');
  return /Unable to create [\s\S]*index\.lock[\s\S]*File exists/i.test(text);
}

function retryDelay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stringEnv(
  env: Record<string, unknown> | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (env === undefined) return out;
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === 'string') {
      out[key] = value;
    }
  }
  return out;
}

function formatCommandArg(arg: string): string {
  if (/^[A-Za-z0-9_./:=@%+-]+$/.test(arg)) return arg;
  return `'${arg.replace(/'/g, "'\\''")}'`;
}

// ---------------------------------------------------------------------------
// Existing Phase-0 interfaces (frozen — DO NOT modify)
// ---------------------------------------------------------------------------

/** One entry in a `git status --porcelain` result, normalized. */
export interface GitStatusEntry {
  /** Repo-relative path. For renames, the destination path. */
  path: string;
  /** Working-tree change vs the index/HEAD. */
  status: 'added' | 'modified' | 'deleted' | 'renamed' | 'untracked';
  /** Whether the change is staged (in the index). */
  staged: boolean;
}

/** Working-tree status for a worktree (spec §5.5 "Git" check row). */
export interface GitStatus {
  /** Current branch name, or `null` in detached-HEAD state. */
  branch: string | null;
  /** Per-file changes. */
  files: GitStatusEntry[];
  /** True when there are no tracked or untracked changes. */
  clean: boolean;
  /** Commits ahead of the upstream/base ref. */
  ahead: number;
  /** Commits behind the upstream/base ref. */
  behind: number;
}

/** A single changed file within a diff, with per-file line stats (spec §5.3). */
export interface DiffFile {
  /** Repo-relative path (destination path for renames). */
  path: string;
  /** Prior path when the file was renamed, else `null`. */
  oldPath: string | null;
  /** Change kind driving the file-tree badge. */
  change: 'added' | 'modified' | 'deleted' | 'renamed';
  /** Lines added / removed for the per-file stat badge. */
  additions: number;
  deletions: number;
}

/** A computed diff: the file list plus the raw unified patch (spec §5.3). */
export interface GitDiff {
  /** The two endpoints the diff was computed between. */
  baseRef: string;
  headRef: string;
  /** Changed files with stats. */
  files: DiffFile[];
  /** The raw unified-diff patch text (fed to Monaco/Shiki in the renderer). */
  patch: string;
}

// ---------------------------------------------------------------------------
// Phase-1 new exported types
// ---------------------------------------------------------------------------

/**
 * A single progress event emitted while `git clone --progress` is running.
 * The `percent` is parsed from git's human-readable stderr lines.
 */
export type CloneProgress = {
  phase: 'counting' | 'compressing' | 'receiving' | 'resolving';
  percent: number;
};

/** Metadata about an opened git repository. */
export interface RepoInfo {
  /** The `origin` remote URL, or empty string when no remote is configured. */
  originUrl: string;
  /** The default branch (e.g. `main` or `master`). */
  defaultBranch: string;
}

/** Parse `git worktree list --porcelain` with either Unix or Windows newlines. */
export function parseWorktreeList(stdout: string): WorktreeInfo[] {
  const worktrees: WorktreeInfo[] = [];
  const nulTerminated = stdout.includes('\0');
  const blocks = nulTerminated
    ? stdout.split(/\0\0+/)
    : stdout.split(/\r?\n(?:\r?\n)+/);

  for (const block of blocks) {
    const lines = nulTerminated
      ? block.split('\0').filter((line) => line !== '')
      : block.trim().split(/\r?\n/);
    if (lines.length === 0 || lines[0] === '') continue;

    let path = '';
    let head = '';
    let branch: string | null = null;

    for (const line of lines) {
      if (line.startsWith('worktree ')) {
        path = line.slice('worktree '.length).trim();
      } else if (line.startsWith('HEAD ')) {
        head = line.slice('HEAD '.length).trim();
      } else if (line.startsWith('branch ')) {
        const ref = line.slice('branch '.length).trim();
        branch = ref.startsWith('refs/heads/')
          ? ref.slice('refs/heads/'.length)
          : ref;
      } else if (line.trim() === 'detached') {
        branch = null;
      }
    }

    if (path !== '' && head !== '') worktrees.push({ path, head, branch });
  }

  return worktrees;
}

/** One entry from `git worktree list --porcelain`. */
export interface WorktreeInfo {
  /** Absolute path of the worktree on disk. */
  path: string;
  /** Short branch name, or `null` when the worktree is in detached-HEAD state. */
  branch: string | null;
  /** The SHA1 of the HEAD commit in this worktree. */
  head: string;
}

/** HEAD state for a worktree, optionally with ahead/behind vs a base ref. */
export interface HeadInfo {
  /** The full SHA1 of HEAD. */
  sha: string;
  /** Short branch name, or `null` when in detached-HEAD state. */
  branch: string | null;
  /** Commits in HEAD that are NOT in `baseRef` (0 when no baseRef was given). */
  ahead: number;
  /** Commits in `baseRef` that are NOT in HEAD (0 when no baseRef was given). */
  behind: number;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Map a human-readable git progress label (as it appears in stderr) to the
 * {@link CloneProgress} `phase` discriminant.
 */
const PROGRESS_PHASE_MAP: Record<string, CloneProgress['phase'] | undefined> = {
  'Counting objects': 'counting',
  'Compressing objects': 'compressing',
  'Receiving objects': 'receiving',
  'Resolving deltas': 'resolving',
};

/**
 * Parse all `\r`- or `\n`-delimited lines from a chunk of git progress stderr
 * output and return the `CloneProgress` events found therein.
 *
 * Git uses carriage-return (`\r`) to overwrite the current terminal line while
 * work is ongoing, then `\n` when it moves to the next phase.  We split on
 * both so we capture every intermediate update.
 */
function parseCloneProgressChunk(chunk: string): CloneProgress[] {
  // Split on \r and/or \n so we handle in-place-update lines correctly.
  const lines = chunk.split(/[\r\n]/);
  const events: CloneProgress[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === '') continue;

    // git progress lines look like:
    //   "Counting objects:  42% (123/456)"
    //   "Receiving objects: 100% (456/456), done."
    const match = /^([A-Za-z ]+?):\s+(\d+)%/.exec(trimmed);
    if (match === null) continue;

    const label = match[1].trim();
    const percent = parseInt(match[2], 10);
    const phase = PROGRESS_PHASE_MAP[label];

    if (phase !== undefined && !isNaN(percent)) {
      events.push({ phase, percent });
    }
  }

  return events;
}

/**
 * Normalize any thrown value from an execa call into an {@link AppError} with
 * code `'git'`.  The helper is reused by every method that shells out via execa
 * so error formatting is consistent across the service.
 *
 * Special-cases:
 *   - `ENOENT` → git binary not found on PATH.
 *   - Any other execa failure → wrap `.stderr` + `.command`.
 *   - Already-AppError → re-throw unchanged.
 */
function toGitError(e: unknown, fallbackCmd: string): AppError {
  if (e instanceof AppError) {
    return e;
  }

  // ENOENT: the `git` binary is not on PATH (or path typo in the call site).
  const code = (e as { code?: string }).code;
  if (code === 'ENOENT') {
    return new AppError('git', 'git executable not found on PATH', {
      cmd: fallbackCmd,
    });
  }

  // execa failure: it exposes `.stderr`, `.shortMessage`, and `.command`.
  const asExeca = e as {
    stderr?: string;
    shortMessage?: string;
    command?: string;
  };

  const stderr = asExeca.stderr ?? '';
  // Execa's short message only says that the process exited non-zero. Git's stderr
  // contains the actionable reason (missing ref, occupied directory, checked-out
  // branch), so surface it while retaining the generic text as a fallback.
  const message =
    stderr.trim() ||
    asExeca.shortMessage ||
    (e instanceof Error ? e.message : 'git error');
  const cmd = asExeca.command ?? fallbackCmd;

  return new AppError('git', message, { stderr, cmd });
}

/** Remove a failed fetch's dangling origin-tracking ref if it still has the same missing object. */
async function repairDanglingOriginRef(
  repoPath: string,
  error: unknown,
): Promise<boolean> {
  const stderr = (error as { stderr?: unknown } | null)?.stderr;
  if (
    typeof stderr !== 'string' ||
    !stderr.includes('did not send all necessary objects')
  ) {
    return false;
  }
  const ref = /^fatal: bad object (refs\/remotes\/origin\/\S+)\s*$/m.exec(
    stderr,
  )?.[1];
  if (!ref || ref === 'refs/remotes/origin/HEAD') return false;

  try {
    const { stdout } = await gitExeca(
      [
        '-C',
        repoPath,
        'for-each-ref',
        '--format=%(refname)%09%(objectname)%09%(symref)',
        '--',
        ref,
      ],
      { stripFinalNewline: false },
    );
    const entry = stdout
      .split(/\r?\n/)
      .map((line) => line.split('\t'))
      .find(([name]) => name === ref);
    if (!entry) return false;
    const [, oid, symref] = entry;
    if (symref !== '' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(oid))
      return false;

    const objectMissing = await gitExeca(
      ['-C', repoPath, '--no-replace-objects', 'cat-file', '-e', oid],
      { env: { GIT_NO_LAZY_FETCH: '1' } },
    ).then(
      () => false,
      (failure: unknown) =>
        (failure as { exitCode?: unknown } | null)?.exitCode === 1,
    );
    if (!objectMissing) return false;

    await gitExeca([
      '-C',
      repoPath,
      'update-ref',
      '--no-deref',
      '-d',
      ref,
      oid,
    ]);
    return true;
  } catch {
    // A concurrent ref update or a failed inspection leaves Git's original error intact.
    return false;
  }
}

const GIT_OBJECT_ID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const REPAIR_FETCH_FLAGS = [
  'fetch',
  '--no-tags',
  '--no-write-fetch-head',
  '--no-auto-maintenance',
  '--refmap=',
];
const REPAIR_ENV = {
  LC_ALL: 'C',
  GIT_NO_LAZY_FETCH: '1',
  GIT_TERMINAL_PROMPT: '0',
};

function isBrokenFetchPack(error: unknown): boolean {
  const stderr = (error as { stderr?: unknown } | null)?.stderr;
  return (
    typeof stderr === 'string' && /pack has \d+ unresolved delta/.test(stderr)
  );
}

async function missingCheckoutObjects(
  repoPath: string,
  objectId: string,
  signal: AbortSignal,
): Promise<string[]> {
  const options = { env: REPAIR_ENV, cancelSignal: signal };
  const missing = async (oid: string) => {
    try {
      await gitExeca(
        ['-C', repoPath, '--no-replace-objects', 'cat-file', '-e', oid],
        options,
      );
      return false;
    } catch (error) {
      if ((error as { exitCode?: unknown } | null)?.exitCode === 1) return true;
      throw error;
    }
  };
  if (await missing(objectId)) return [objectId];
  const commit = await gitExeca(
    ['-C', repoPath, 'cat-file', 'commit', objectId],
    options,
  );
  const tree = commit.stdout.split('\n', 1)[0]?.replace(/^tree /, '') ?? '';
  if (!GIT_OBJECT_ID.test(tree)) {
    throw new AppError(
      'git',
      'Git could not determine the workspace checkout tree.',
    );
  }
  // Apple Git 2.39 aborts rev-list before --missing=print can report a
  // missing starting tree. Repair that tree before walking its children.
  if (await missing(tree)) return [tree];
  const { stdout } = await gitExeca(
    [
      '-C',
      repoPath,
      'rev-list',
      '--objects',
      '--quiet',
      '--missing=print',
      '--no-object-names',
      tree,
    ],
    options,
  );
  return [
    ...new Set(
      stdout
        .split(/\r?\n/)
        .filter((line) => line.startsWith('?'))
        .map((line) => line.slice(1)),
    ),
  ].filter((oid) => GIT_OBJECT_ID.test(oid));
}

// ---------------------------------------------------------------------------
// Phase-4 diff parsing helpers
// ---------------------------------------------------------------------------

/**
 * A single hunk parsed from a unified-diff patch. Reused by the DiffService
 * (`src/main/diff`) to build per-file hunk views — kept pure and exported so
 * it can be imported without an execa round-trip.
 */
export interface UnifiedHunk {
  /** 1-based start line of the hunk on the OLD side. */
  oldStart: number;
  /** Number of lines the hunk spans on the OLD side. */
  oldLines: number;
  /** 1-based start line of the hunk on the NEW side. */
  newStart: number;
  /** Number of lines the hunk spans on the NEW side. */
  newLines: number;
  /** The raw body lines of the hunk (context / `+` / `-`), header excluded. */
  lines: string[];
}

/**
 * Parse the hunks from a unified-diff patch (as produced by `git diff`).
 *
 * Walks `@@ -oldStart,oldLines +newStart,newLines @@` headers; the line counts
 * are optional in the git format (a missing count means `1`). Body lines are
 * accumulated until the next hunk header or the next file's `diff --git` /
 * `index ` / `--- ` / `+++ ` framing lines. Pure and side-effect free.
 */
export function parseUnifiedHunks(patch: string): UnifiedHunk[] {
  const hunks: UnifiedHunk[] = [];
  let current: UnifiedHunk | null = null;

  for (const line of patch.split('\n')) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);

    if (header !== null) {
      // Start of a new hunk — flush the previous one first.
      if (current !== null) hunks.push(current);
      current = {
        oldStart: parseInt(header[1], 10),
        oldLines: header[2] === undefined ? 1 : parseInt(header[2], 10),
        newStart: parseInt(header[3], 10),
        newLines: header[4] === undefined ? 1 : parseInt(header[4], 10),
        lines: [],
      };
      continue;
    }

    if (current === null) continue;

    // A new file's framing lines close the current hunk; the git "\ No newline
    // at end of file" marker and real body lines belong to the hunk.
    if (
      line.startsWith('diff --git') ||
      line.startsWith('index ') ||
      line.startsWith('--- ') ||
      line.startsWith('+++ ')
    ) {
      hunks.push(current);
      current = null;
      continue;
    }

    current.lines.push(line);
  }

  if (current !== null) hunks.push(current);
  return hunks;
}

/** One parsed `--name-status -z` entry (change kind + old/new paths). */
interface NameStatusEntry {
  /** First char of the raw status column: A/M/D/R/C/T. */
  code: string;
  /** Source path for renames/copies, else `null`. */
  oldPath: string | null;
  /** Destination (current) path. */
  newPath: string;
}

/**
 * Parse `git diff --name-status -z` output into typed entries.
 *
 * The `-z` form NUL-terminates every field; rename/copy records emit the status
 * token followed by TWO path tokens (old, new), all other records emit the
 * status token followed by ONE path token. Parsing the raw NUL stream avoids
 * the ambiguous ` => ` / brace substitution of the non-`-z` rename format.
 */
function parseNameStatusZ(out: string): NameStatusEntry[] {
  const tokens = out.split('\0');
  const entries: NameStatusEntry[] = [];
  let i = 0;

  while (i < tokens.length) {
    const status = tokens[i];
    // Trailing empty token after the final NUL, or stray blanks.
    if (status === undefined || status === '') {
      i += 1;
      continue;
    }

    const code = status[0];
    if (code === 'R' || code === 'C') {
      // Rename/copy: <status>\0<old>\0<new>
      entries.push({
        code,
        oldPath: tokens[i + 1] ?? null,
        newPath: tokens[i + 2] ?? '',
      });
      i += 3;
    } else {
      // Add/modify/delete/type-change: <status>\0<path>
      entries.push({ code, oldPath: null, newPath: tokens[i + 1] ?? '' });
      i += 2;
    }
  }

  return entries;
}

/** Per-file line stats from `git diff --numstat`. */
interface NumstatEntry {
  additions: number;
  deletions: number;
}

/**
 * Parse `git diff --numstat -z` output into a map keyed by the (destination)
 * path. Binary files report `-` for both counts → normalized to 0. Rename/copy
 * records carry an empty path field followed by the old + new path tokens; we
 * key the stats on the NEW path so they merge with the name-status entries.
 */
function parseNumstatZ(out: string): Map<string, NumstatEntry> {
  const tokens = out.split('\0');
  const map = new Map<string, NumstatEntry>();
  let i = 0;

  while (i < tokens.length) {
    const chunk = tokens[i];
    if (chunk === undefined || chunk === '') {
      i += 1;
      continue;
    }

    // A stats chunk is "<add>\t<del>\t<path?>" — the path is present for normal
    // records and empty for renames (the paths follow as separate tokens).
    const parts = chunk.split('\t');
    const additions = parts[0] === '-' ? 0 : parseInt(parts[0], 10) || 0;
    const deletions = parts[1] === '-' ? 0 : parseInt(parts[1], 10) || 0;
    const pathField = parts[2] ?? '';

    if (pathField === '') {
      // Rename/copy: the old + new paths are the next two tokens.
      const newPath = tokens[i + 2] ?? '';
      if (newPath !== '') map.set(newPath, { additions, deletions });
      i += 3;
    } else {
      map.set(pathField, { additions, deletions });
      i += 1;
    }
  }

  return map;
}

/** Map a git name-status letter to the frozen {@link DiffFile.change} union. */
function mapDiffChange(code: string): DiffFile['change'] {
  switch (code) {
    case 'A':
      return 'added';
    case 'D':
      return 'deleted';
    case 'R':
      return 'renamed';
    // Copies create a new path (no `copied` in the frozen union) and type
    // changes are content changes — fold both into the nearest kind.
    case 'C':
      return 'added';
    default:
      // 'M', 'T', and any unexpected letter → treat as a content modification.
      return 'modified';
  }
}

/** Parsed fields from a `git status --porcelain=v1 -b` header line. */
interface StatusHeader {
  branch: string | null;
  ahead: number;
  behind: number;
}

/**
 * Parse the `## ...` branch header emitted by `git status --porcelain=v1 -b`.
 *
 * Handled forms:
 *   - `## main...origin/main [ahead 1, behind 2]` → branch `main`, ahead/behind
 *   - `## main...origin/main`                     → branch `main`, 0/0
 *   - `## main`                                    → branch `main`, no upstream
 *   - `## HEAD (no branch)`                        → detached → `null`
 *   - `## No commits yet on main`                  → unborn branch `main`
 */
function parseStatusHeader(header: string): StatusHeader {
  const body = header.replace(/^## /, '');

  // Ahead/behind live in a trailing `[ahead N, behind M]` bracket.
  let ahead = 0;
  let behind = 0;
  const bracket = /\[([^\]]+)\]\s*$/.exec(body);
  if (bracket !== null) {
    const a = /ahead (\d+)/.exec(bracket[1]);
    const b = /behind (\d+)/.exec(bracket[1]);
    if (a !== null) ahead = parseInt(a[1], 10);
    if (b !== null) behind = parseInt(b[1], 10);
  }

  // The branch portion precedes the bracket and any `...upstream` suffix.
  const branchPart = body.replace(/\s*\[[^\]]+\]\s*$/, '').trim();

  if (branchPart.startsWith('HEAD (no branch)')) {
    return { branch: null, ahead, behind };
  }

  const unborn = /^No commits yet on (.+)$/.exec(branchPart);
  if (unborn !== null) {
    return { branch: unborn[1].trim(), ahead, behind };
  }

  const dots = branchPart.indexOf('...');
  const branch = dots >= 0 ? branchPart.slice(0, dots) : branchPart;
  return { branch, ahead, behind };
}

/** Map a porcelain-v1 XY status pair to the frozen {@link GitStatusEntry}. */
function mapPorcelainStatus(x: string, y: string): GitStatusEntry['status'] {
  // Prefer the index (staged) column when it carries the change; otherwise use
  // the worktree column. Untracked (`??`) is handled by the caller.
  const primary = x !== ' ' ? x : y;
  switch (primary) {
    case 'A':
      return 'added';
    case 'D':
      return 'deleted';
    case 'R':
    case 'C':
      return 'renamed';
    default:
      // 'M', 'T', 'U' (unmerged), and anything unexpected → modified.
      return 'modified';
  }
}

// ---------------------------------------------------------------------------
// GitService
// ---------------------------------------------------------------------------

/**
 * Thin typed wrapper over the system `git` binary. One instance is shared via
 * `AppContext`; every method targets an explicit repo/worktree path (the service
 * is stateless — it never assumes a "current" directory).
 *
 * All git I/O uses `execa` v9 (ESM-only) for fine-grained control over the
 * `--progress` stderr stream.  Every failure from execa is normalized into an
 * {@link AppError} with code `'git'` via the private {@link toGitError} helper.
 *
 * Phase-1 implements: clone, open, defaultBranch, fetch, branchExists,
 * addWorktree, removeWorktree, worktreeList, headInfo, mergeBase.
 *
 * Phase-4 implements: status, diff, commitTree, updateRef, resetHard.
 */
export class GitService {
  // -------------------------------------------------------------------------
  // Phase 1 — worktree / ref lifecycle
  // -------------------------------------------------------------------------

  /**
   * Clone a repository into `destPath` with optional live progress reporting.
   *
   * Spawns `git clone --progress <originUrl> <destPath>` and attaches a `data`
   * listener to the child process's stderr stream.  Git writes its
   * human-readable progress output (e.g. `Receiving objects:  99% …`) to stderr
   * with carriage-return (`\r`) separators; those lines are parsed into
   * {@link CloneProgress} events and forwarded to `onProgress` as they arrive.
   *
   * Auth is handled entirely by the user's credential helper / SSH agent — no
   * token handling here (Phase 5).
   *
   * @returns the absolute path of the created clone (`destPath`).
   */
  async clone(
    originUrl: string,
    destPath: string,
    onProgress?: (p: CloneProgress) => void,
    opts: { signal?: AbortSignal; httpsOnly?: boolean } = {},
  ): Promise<string> {
    const args = ['clone', '--progress', originUrl, destPath];

    try {
      // Spawn the clone process.  We must NOT use `await execa(...)` as a
      // one-liner because we need to attach a stderr listener BEFORE awaiting
      // the process exit.  execa v9 returns the child-process object directly
      // when called without await — we attach the listener then await.
      const cp = gitExeca(args, {
        cancelSignal: opts.signal,
        ...(opts.httpsOnly
          ? { env: { GIT_ALLOW_PROTOCOL: 'https', GIT_TERMINAL_PROMPT: '0' } }
          : {}),
      });

      if (onProgress !== undefined) {
        cp.stderr?.on('data', (buf: Buffer | string) => {
          const chunk = typeof buf === 'string' ? buf : buf.toString('utf8');
          const events = parseCloneProgressChunk(chunk);
          for (const event of events) {
            onProgress(event);
          }
        });
      }

      await cp;
    } catch (e) {
      throw toGitError(e, `git ${args.join(' ')}`);
    }

    return destPath;
  }

  /**
   * Validate that `repoPath` is a git repository and return its origin URL
   * plus default branch.
   *
   * - Origin URL: `git remote get-url origin` (tolerates "no remote" → `''`).
   * - Default branch: resolved via {@link defaultBranch}.
   */
  async open(
    repoPath: string,
    options: { localOnly?: boolean } = {},
  ): Promise<RepoInfo> {
    // Confirm it is actually a git repository.
    try {
      await gitExeca(['-C', repoPath, 'rev-parse', '--git-dir']);
    } catch (e) {
      throw toGitError(e, `git -C ${repoPath} rev-parse --git-dir`);
    }

    // Read the origin URL, tolerating "no such remote" gracefully.
    let originUrl = '';
    try {
      const result = await gitExeca([
        '-C',
        repoPath,
        'remote',
        'get-url',
        'origin',
      ]);
      originUrl = result.stdout.trim();
    } catch (e) {
      // `git remote get-url origin` exits non-zero when there is no remote;
      // that is an expected condition — surface as empty string.
      const asExeca = e as { exitCode?: number; code?: string };
      if (asExeca.code === 'ENOENT') {
        // Git itself not found — escalate.
        throw toGitError(e, `git -C ${repoPath} remote get-url origin`);
      }
      // Non-zero exit = no remote configured; keep originUrl as ''.
    }

    // External registration must never probe a repository-defined remote.
    const branch = options.localOnly
      ? await gitExeca([
          '-C',
          repoPath,
          'symbolic-ref',
          '--short',
          'refs/remotes/origin/HEAD',
        ])
          .then((result) => result.stdout.trim().replace(/^origin\//, ''))
          .catch(async () =>
            (
              await gitExeca([
                '-C',
                repoPath,
                'symbolic-ref',
                '--short',
                'HEAD',
              ])
            ).stdout.trim(),
          )
      : await this.defaultBranch(repoPath);

    return { originUrl, defaultBranch: branch };
  }

  /**
   * Resolve the default branch for `repoPath` using a three-level fallback:
   *
   * 1. `git symbolic-ref --short refs/remotes/origin/HEAD` — fastest; set
   *    automatically by `git clone` and `git remote set-head origin --auto`.
   *    The returned value is like `origin/main`; we strip the `origin/` prefix.
   * 2. `git remote show origin` — parses the `HEAD branch:` line.  Works even
   *    when the local `origin/HEAD` symref was never set, but is slower (makes
   *    a network call to the remote).
   * 3. `git rev-parse --abbrev-ref HEAD` — last resort for fully local repos
   *    with no remote at all; returns the current local branch.
   */
  async defaultBranch(repoPath: string): Promise<string> {
    // Attempt 1: fast local symref lookup.
    try {
      const result = await gitExeca([
        '-C',
        repoPath,
        'symbolic-ref',
        '--short',
        'refs/remotes/origin/HEAD',
      ]);
      const raw = result.stdout.trim();
      // Strip the leading "origin/" prefix if present (e.g. "origin/main" → "main").
      return raw.startsWith('origin/') ? raw.slice('origin/'.length) : raw;
    } catch {
      // Non-zero exit means the symref is not set — fall through to attempt 2.
    }

    // Attempt 2: query the remote (may involve a network round-trip). Bounded by a
    // timeout so an unreachable/slow remote cannot hang the IPC handler — on timeout
    // we fall through to the local-HEAD attempt below.
    try {
      const result = await gitExeca(
        ['-C', repoPath, 'remote', 'show', 'origin'],
        {
          timeout: 5000,
        },
      );
      const lines = result.stdout.split('\n');
      for (const line of lines) {
        // The relevant line looks like:  "  HEAD branch: main"
        const match = /^\s*HEAD branch:\s+(.+)$/.exec(line);
        if (match !== null) {
          return match[1].trim();
        }
      }
    } catch {
      // No remote, or remote is unreachable — fall through to attempt 3.
    }

    // Attempt 3: local HEAD (works for bare / no-remote repos).
    try {
      const result = await gitExeca([
        '-C',
        repoPath,
        'rev-parse',
        '--abbrev-ref',
        'HEAD',
      ]);
      return result.stdout.trim();
    } catch (e) {
      throw toGitError(e, `git -C ${repoPath} rev-parse --abbrev-ref HEAD`);
    }
  }

  /**
   * Refresh remote refs from `origin`.
   * `git -C <repoPath> fetch origin --prune`
   */
  async fetch(repoPath: string): Promise<void> {
    const args = ['-C', repoPath, 'fetch', 'origin', '--prune'];
    try {
      await gitExeca(args);
    } catch (e) {
      throw toGitError(e, `git ${args.join(' ')}`);
    }
  }

  /**
   * List local heads and origin-tracking refs that can be used as base refs.
   *
   * Values are returned in the exact short ref form git accepts (`main`,
   * `feature/x`, `origin/main`, ...). `origin/HEAD` is excluded because it is a
   * symbolic convenience ref, not a branch the user should choose directly.
   */
  async listBranches(repoPath: string): Promise<string[]> {
    const args = [
      '-C',
      repoPath,
      'for-each-ref',
      '--format=%(refname:short)',
      'refs/heads',
      'refs/remotes/origin',
    ];
    try {
      const result = await gitExeca(args);
      const seen = new Set<string>();
      for (const line of result.stdout.split('\n')) {
        const branch = line.trim();
        if (branch === '' || branch === 'origin/HEAD') continue;
        seen.add(branch);
      }
      return [...seen].sort((a, b) => a.localeCompare(b));
    } catch (e) {
      throw toGitError(e, `git ${args.join(' ')}`);
    }
  }

  /**
   * Fetch a pull request's head into a local branch (spec §5.6 create-from-PR).
   *
   * Fetches `refs/pull/<prNumber>/head` from `origin` into `refs/heads/<localBranch>`. GitHub
   * exposes every PR's tip commit under the `pull/<n>/head` ref on the origin remote,
   * so after this fetch a worktree can be created directly from `<localBranch>`
   * (checkout, not `-b`) instead of branching off a base ref.
   *
   * SAME-REPO-FIRST assumption (v1): the PR head is fetched from `origin`, which
   * resolves for a PR opened from a branch of the origin repository. A PR opened from
   * a fork lives in the fork's repo and would need that remote/clone; that is out of
   * scope for v1 (the caller documents the same assumption).
   *
   * `prNumber` is validated to be a positive integer; `localBranch` is app-derived
   * (never raw user input). Both are combined into a single argv refspec element and
   * passed to `execa` as an argument array — never interpolated into a shell string.
   */
  async fetchPullRequestHead(
    repoPath: string,
    prNumber: number,
    localBranch: string | null,
  ): Promise<void> {
    // Defensive: the refspec embeds prNumber, so reject anything but a positive int
    // before it can shape the ref (the caller derives it from an untrusted source_ref).
    if (!Number.isInteger(prNumber) || prNumber <= 0) {
      throw new AppError('git', `invalid pull request number: ${prNumber}`, {
        prNumber,
      });
    }

    const refspec =
      localBranch === null
        ? `refs/pull/${prNumber}/head`
        : `refs/pull/${prNumber}/head:refs/heads/${localBranch}`;
    const args = [
      '-C',
      repoPath,
      'fetch',
      '--no-tags',
      '--refmap=',
      'origin',
      refspec,
    ];
    const maxRepairs = 3;
    let refetch = false;
    for (let attempt = 0; ; attempt += 1) {
      try {
        if (refetch) {
          await gitExeca(
            [
              '-C',
              repoPath,
              ...REPAIR_FETCH_FLAGS,
              '--refetch',
              'origin',
              refspec,
            ],
            { env: REPAIR_ENV, cancelSignal: AbortSignal.timeout(180_000) },
          );
        } else {
          await gitExeca(args, { env: { LC_ALL: 'C' } });
        }
        return;
      } catch (e) {
        if (!refetch && isBrokenFetchPack(e)) {
          refetch = true;
          continue;
        }
        if (
          attempt >= maxRepairs ||
          !(await repairDanglingOriginRef(repoPath, e))
        ) {
          throw toGitError(e, `git ${args.join(' ')}`);
        }
      }
    }
  }

  /**
   * Repair only objects needed by a workspace checkout, before worktree add
   * can leave a branch behind. Fetches object IDs and never updates refs.
   */
  async ensureCheckoutObjects(
    repoPath: string,
    ref: string,
    onRepair?: () => void,
  ): Promise<void> {
    const signal = AbortSignal.timeout(180_000);
    const options = { env: REPAIR_ENV, cancelSignal: signal };
    let repairStarted = false;
    try {
      const { stdout: objectId } = await gitExeca(
        ['-C', repoPath, 'rev-parse', '--verify', '--end-of-options', ref],
        options,
      );
      if (!GIT_OBJECT_ID.test(objectId.trim())) {
        throw new AppError(
          'git',
          'Git could not resolve the workspace checkout.',
        );
      }
      for (let round = 0; ; round += 1) {
        const missing = await missingCheckoutObjects(
          repoPath,
          objectId.trim(),
          signal,
        );
        if (!missing.length) return;
        if (round === 3 || missing.length > 128) {
          throw new AppError(
            'git',
            `Checkout still needs ${missing.length} missing Git object(s).`,
          );
        }
        if (!repairStarted) {
          repairStarted = true;
          onRepair?.();
        }
        try {
          await gitExeca(
            ['-C', repoPath, ...REPAIR_FETCH_FLAGS, 'origin', ...missing],
            options,
          );
        } catch (error) {
          if (!isBrokenFetchPack(error)) throw error;
          await gitExeca(
            [
              '-C',
              repoPath,
              ...REPAIR_FETCH_FLAGS,
              '--refetch',
              'origin',
              ...missing,
            ],
            options,
          );
        }
      }
    } catch (error) {
      const reason = toGitError(error, 'git workspace checkout check').message;
      if (repairStarted || signal.aborted) {
        throw new AppError(
          'git',
          `Could not repair missing Git objects from origin for the workspace. ${reason}`,
        );
      }
      throw toGitError(error, 'git workspace checkout check');
    }
  }

  /**
   * Check whether a local branch exists in `repoPath`.
   *
   * Resolve the exact branch ref without checking its target object. A dangling
   * branch still exists and must be reused or repaired without recreating it.
   *
   * The non-zero exit for a missing branch is entirely normal and is NOT
   * wrapped into an `AppError`.  Only hard failures such as git-not-on-PATH
   * (ENOENT) propagate as errors.
   */
  async branchExists(repoPath: string, name: string): Promise<boolean> {
    const args = [
      '-C',
      repoPath,
      'rev-parse',
      '--verify',
      '--end-of-options',
      `refs/heads/${name}`,
    ];
    try {
      const { stdout } = await gitExeca(args);
      return GIT_OBJECT_ID.test(stdout.trim());
    } catch (e) {
      // ENOENT = git binary not found — that IS an error.
      const code = (e as { code?: string }).code;
      if (code === 'ENOENT') {
        throw toGitError(e, `git ${args.join(' ')}`);
      }
      // Any other non-zero exit: branch simply does not exist.
      return false;
    }
  }

  /**
   * Rename a local branch without moving any worktree directory.
   *
   * `git branch -m <oldName> <newName>` updates the branch ref; if the branch is
   * checked out in a linked worktree, Git updates that worktree's HEAD metadata
   * while leaving the checkout path unchanged.
   */
  async renameBranch(
    repoPath: string,
    oldName: string,
    newName: string,
  ): Promise<void> {
    const args = ['-C', repoPath, 'branch', '-m', oldName, newName];
    try {
      await gitExeca(args);
    } catch (e) {
      throw toGitError(e, `git ${args.join(' ')}`);
    }
  }

  /**
   * Add a git worktree at `worktreePath`.
   *
   * When `createBranch` is `true`, passes `-b <branch> <baseRef>` so that a
   * new branch is created off `baseRef`.  When `false`, checks out the
   * already-existing `branch` directly.
   *
   * The caller determines `createBranch` via {@link branchExists} to avoid
   * clobbering an existing branch.
   *
   * @param repoPath     - Absolute path to the bare/main repo clone.
   * @param worktreePath - Absolute destination path for the new worktree.
   * @param branch       - Branch name to create or check out.
   * @param baseRef      - The ref to branch from when `createBranch` is true.
   * @param createBranch - When `true`, passes `-b`; when `false`, checks out.
   */
  async addWorktree(
    repoPath: string,
    worktreePath: string,
    branch: string,
    baseRef: string,
    createBranch: boolean,
  ): Promise<void> {
    const args = createBranch
      ? ['-C', repoPath, 'worktree', 'add', worktreePath, '-b', branch, baseRef]
      : ['-C', repoPath, 'worktree', 'add', worktreePath, branch];

    try {
      await gitExeca(args);
    } catch (e) {
      throw toGitError(e, `git ${args.join(' ')}`);
    }
  }

  /** Repair linked-worktree metadata after app-owned directories are moved. */
  async repairWorktrees(
    repoPath: string,
    worktreePaths: string[],
  ): Promise<void> {
    if (worktreePaths.length === 0) return;
    const args = ['-C', repoPath, 'worktree', 'repair', ...worktreePaths];
    try {
      await gitExeca(args);
    } catch (e) {
      throw toGitError(e, `git ${args.join(' ')}`);
    }
  }

  /**
   * Remove a git worktree.
   * `git -C <repoPath> worktree remove [--force] <worktreePath>`
   *
   * @param force - Pass `--force` to remove a worktree that has local changes
   *                or is locked.  Should be used for archiving (phase doc §8).
   */
  async removeWorktree(
    repoPath: string,
    worktreePath: string,
    force?: boolean,
  ): Promise<void> {
    const args = [
      '-C',
      repoPath,
      'worktree',
      'remove',
      ...(force === true ? ['--force'] : []),
      worktreePath,
    ];

    try {
      await gitExeca(args);
    } catch (e) {
      throw toGitError(e, `git ${args.join(' ')}`);
    }
  }

  /**
   * List all worktrees for `repoPath` by parsing `git worktree list --porcelain`.
   *
   * The porcelain format emits blank-line-delimited stanzas, each of the form:
   * ```
   * worktree /abs/path
   * HEAD <sha>
   * branch refs/heads/<name>   ← or the literal word "detached"
   * ```
   * We map each stanza to a {@link WorktreeInfo}.
   */
  async worktreeList(repoPath: string): Promise<WorktreeInfo[]> {
    const args = ['-C', repoPath, 'worktree', 'list', '--porcelain', '-z'];
    let stdout: string;
    try {
      const result = await gitExeca(args);
      stdout = result.stdout;
    } catch (e) {
      throw toGitError(e, `git ${args.join(' ')}`);
    }

    return parseWorktreeList(stdout);
  }

  /**
   * Count commits on each side of one comparison ref and `HEAD`.
   * The ref is passed as one argv token; callers must supply a Git-derived or
   * otherwise validated ref rather than renderer input.
   */
  async aheadBehind(
    worktreePath: string,
    baseRef: string,
  ): Promise<{ ahead: number; behind: number }> {
    const args = [
      '-C',
      worktreePath,
      'rev-list',
      '--left-right',
      '--count',
      `${baseRef}...HEAD`,
    ];
    try {
      const result = await gitExeca(args);
      const parts = result.stdout.trim().split(/\s+/);
      return {
        behind: Number.parseInt(parts[0] ?? '0', 10) || 0,
        ahead: Number.parseInt(parts[1] ?? '0', 10) || 0,
      };
    } catch (e) {
      throw toGitError(e, `git ${args.join(' ')}`);
    }
  }

  /**
   * Retrieve HEAD state for a worktree, optionally with ahead/behind counts
   * relative to a `baseRef`.
   *
   * - sha    : `git rev-parse HEAD`
   * - branch : `git rev-parse --abbrev-ref HEAD` (the literal `HEAD` → detached → null)
   * - ahead/behind : `git rev-list --left-right --count <baseRef>...HEAD`
   *                  left count = commits only in baseRef = behind
   *                  right count = commits only in HEAD = ahead
   *   When `baseRef` is omitted, both are 0.
   */
  async headInfo(worktreePath: string, baseRef?: string): Promise<HeadInfo> {
    // SHA
    let sha: string;
    try {
      const result = await gitExeca(['-C', worktreePath, 'rev-parse', 'HEAD']);
      sha = result.stdout.trim();
    } catch (e) {
      throw toGitError(e, `git -C ${worktreePath} rev-parse HEAD`);
    }

    // Branch
    let branch: string | null;
    try {
      const result = await gitExeca([
        '-C',
        worktreePath,
        'rev-parse',
        '--abbrev-ref',
        'HEAD',
      ]);
      const raw = result.stdout.trim();
      // git outputs the literal string "HEAD" when in detached-HEAD state.
      branch = raw === 'HEAD' ? null : raw;
    } catch (e) {
      throw toGitError(e, `git -C ${worktreePath} rev-parse --abbrev-ref HEAD`);
    }

    // Ahead / behind
    let ahead = 0;
    let behind = 0;

    if (baseRef !== undefined) {
      const counts = await this.aheadBehind(worktreePath, baseRef);
      ahead = counts.ahead;
      behind = counts.behind;
    }

    return { sha, branch, ahead, behind };
  }

  /**
   * Find the common ancestor of two refs.
   * `git -C <worktreePath> merge-base <a> <b>`
   *
   * @returns the trimmed SHA1 of the merge-base commit.
   */
  async mergeBase(worktreePath: string, a: string, b: string): Promise<string> {
    const args = ['-C', worktreePath, 'merge-base', a, b];
    try {
      const result = await gitExeca(args);
      return result.stdout.trim();
    } catch (e) {
      throw toGitError(e, `git ${args.join(' ')}`);
    }
  }

  // -------------------------------------------------------------------------
  // Phase 4 — diff + checkpoint plumbing
  // -------------------------------------------------------------------------

  /**
   * Normalized `git status` for a worktree (spec §5.5).
   *
   * Runs `git status --porcelain=v1 -b`: the leading `## ...` header carries the
   * branch (or detached-HEAD) plus the `[ahead N, behind M]` counts vs the
   * upstream (absent → 0/0), and each subsequent `XY <path>` line is normalized
   * into a {@link GitStatusEntry}. `clean` is derived from the file count.
   */
  async status(
    worktreePath: string,
    opts: { signal?: AbortSignal } = {},
  ): Promise<GitStatus> {
    const args = ['-C', worktreePath, 'status', '--porcelain=v1', '-b'];
    let stdout: string;
    try {
      // Status is a read-only monitor operation. Prevent Git's optional index refresh
      // from briefly creating index.lock and racing user-triggered writes such as Pull.
      const result = await gitExeca(args, {
        cancelSignal: opts.signal,
        env: { GIT_OPTIONAL_LOCKS: '0' },
      });
      stdout = result.stdout;
    } catch (e) {
      throw toGitError(e, `git ${args.join(' ')}`);
    }

    // Split on newlines only (paths may contain other whitespace but not \n in
    // the non-`-z` porcelain form, which quotes such names).
    const lines = stdout.split('\n');

    let branch: string | null = null;
    let ahead = 0;
    let behind = 0;
    const files: GitStatusEntry[] = [];

    for (const line of lines) {
      if (line === '') continue;

      if (line.startsWith('## ')) {
        const parsed = parseStatusHeader(line);
        branch = parsed.branch;
        ahead = parsed.ahead;
        behind = parsed.behind;
        continue;
      }

      // Every entry line is "XY <path>" (a two-char status then a space).
      const code = line.slice(0, 2);
      const rest = line.slice(3);

      if (code === '??') {
        files.push({ path: rest, status: 'untracked', staged: false });
        continue;
      }

      const x = code[0];
      const y = code[1];
      const staged = x !== ' ' && x !== '?';

      // Renames/copies render as "old -> new"; the destination is the path.
      let path = rest;
      if (x === 'R' || x === 'C' || y === 'R' || y === 'C') {
        const arrow = rest.indexOf(' -> ');
        if (arrow >= 0) path = rest.slice(arrow + ' -> '.length);
      }

      files.push({ path, status: mapPorcelainStatus(x, y), staged });
    }

    return { branch, files, clean: files.length === 0, ahead, behind };
  }

  /**
   * Return the two comparisons that make up an interactive Git workbench:
   * HEAD→index (`staged`) and index→working tree (`unstaged`). A path with partially
   * staged edits intentionally appears in both arrays. Untracked paths are appended to
   * the unstaged side because `git diff` does not report them.
   */
  async workingChanges(worktreePath: string): Promise<{
    unstaged: GitWorkingFile[];
    staged: GitWorkingFile[];
  }> {
    const readOnlyEnv = { GIT_OPTIONAL_LOCKS: '0' };
    const run = (args: string[]) =>
      gitExeca(['-C', worktreePath, ...args], { env: readOnlyEnv });

    try {
      const [unstagedNames, unstagedStats, stagedNames, stagedStats, others] =
        await Promise.all([
          run(['diff', '--name-status', '-z']),
          run(['diff', '--numstat', '-z']),
          run(['diff', '--cached', '--name-status', '-z']),
          run(['diff', '--cached', '--numstat', '-z']),
          run(['ls-files', '--others', '--exclude-standard', '-z']),
        ]);

      const toFiles = (names: string, stats: string): GitWorkingFile[] => {
        const statMap = parseNumstatZ(stats);
        return parseNameStatusZ(names)
          .filter((entry) => entry.newPath !== '')
          .map((entry) => {
            const lineStats = statMap.get(entry.newPath) ?? {
              additions: 0,
              deletions: 0,
            };
            return {
              path: entry.newPath,
              oldPath: entry.oldPath,
              change: mapDiffChange(entry.code),
              additions: lineStats.additions,
              deletions: lineStats.deletions,
            };
          });
      };

      const unstaged = toFiles(unstagedNames.stdout, unstagedStats.stdout);
      const knownUnstaged = new Set(unstaged.map((file) => file.path));
      for (const path of others.stdout.split('\0')) {
        if (path === '' || knownUnstaged.has(path)) continue;
        unstaged.push({
          path,
          oldPath: null,
          change: 'added',
          additions: 0,
          deletions: 0,
        });
      }

      return {
        unstaged,
        staged: toFiles(stagedNames.stdout, stagedStats.stdout),
      };
    } catch (e) {
      throw toGitError(e, `git -C ${worktreePath} working changes`);
    }
  }

  /** Stage selected repo-relative paths, or every change when paths is omitted. */
  async stage(worktreePath: string, paths?: string[]): Promise<void> {
    if (paths?.length === 0) return;
    const args = ['-C', worktreePath, 'add'];
    if (paths === undefined) args.push('-A');
    else args.push('--', ...paths);
    try {
      await gitExeca(args);
    } catch (e) {
      throw toGitError(e, `git -C ${worktreePath} add`);
    }
  }

  /** Unstage selected repo-relative paths, or the complete index when omitted. */
  async unstage(worktreePath: string, paths?: string[]): Promise<void> {
    if (paths?.length === 0) return;
    const args = ['-C', worktreePath, 'reset'];
    if (paths !== undefined) args.push('--', ...paths);
    try {
      await gitExeca(args);
    } catch (e) {
      throw toGitError(e, `git -C ${worktreePath} reset`);
    }
  }

  /**
   * Diff the worktree against `baseRef` (spec §5.3 — typically the merge-base of
   * HEAD and `origin/<base>`; the caller resolves that via {@link mergeBase}).
   *
   * A bare `git diff <baseRef>` compares the `baseRef` tree to the WORKING TREE,
   * so uncommitted changes are included (intentional — this is NOT `base..HEAD`).
   * The file list is built from `--name-status -z` (change kind + rename paths)
   * merged with `--numstat -z` (per-file line counts); `patch` is the raw
   * unified diff. `headRef` is reported as the literal `'HEAD'`.
   */
  async diff(worktreePath: string, baseRef: string): Promise<GitDiff> {
    const nameStatusArgs = [
      '-C',
      worktreePath,
      'diff',
      '--name-status',
      '-z',
      baseRef,
    ];
    const numstatArgs = [
      '-C',
      worktreePath,
      'diff',
      '--numstat',
      '-z',
      baseRef,
    ];
    const patchArgs = ['-C', worktreePath, 'diff', baseRef];

    let nameStatusOut: string;
    let numstatOut: string;
    let patch: string;
    try {
      // Independent read-only queries — run them concurrently.
      const [nameStatus, numstat, patchResult] = await Promise.all([
        gitExeca(nameStatusArgs),
        gitExeca(numstatArgs),
        gitExeca(patchArgs),
      ]);
      nameStatusOut = nameStatus.stdout;
      numstatOut = numstat.stdout;
      patch = patchResult.stdout;
    } catch (e) {
      throw toGitError(e, `git -C ${worktreePath} diff ${baseRef}`);
    }

    const stats = parseNumstatZ(numstatOut);
    const files: DiffFile[] = parseNameStatusZ(nameStatusOut).map((entry) => {
      const stat = stats.get(entry.newPath);
      return {
        path: entry.newPath,
        oldPath: entry.oldPath,
        change: mapDiffChange(entry.code),
        additions: stat?.additions ?? 0,
        deletions: stat?.deletions ?? 0,
      };
    });

    return { baseRef, headRef: 'HEAD', files, patch };
  }

  /**
   * Diff two committed refs without including index/worktree changes. The caller owns
   * ref validation; refs are always passed as separate argv entries and never through a
   * shell. Used by the Git menu's single-commit scope.
   */
  async diffBetween(
    worktreePath: string,
    baseRef: string,
    headRef: string,
  ): Promise<GitDiff> {
    const nameStatusArgs = [
      '-C',
      worktreePath,
      'diff',
      '--name-status',
      '-z',
      baseRef,
      headRef,
    ];
    const numstatArgs = [
      '-C',
      worktreePath,
      'diff',
      '--numstat',
      '-z',
      baseRef,
      headRef,
    ];
    const patchArgs = ['-C', worktreePath, 'diff', baseRef, headRef];

    try {
      const [nameStatus, numstat, patchResult] = await Promise.all([
        gitExeca(nameStatusArgs),
        gitExeca(numstatArgs),
        gitExeca(patchArgs),
      ]);
      const stats = parseNumstatZ(numstat.stdout);
      const files: DiffFile[] = parseNameStatusZ(nameStatus.stdout).map(
        (entry) => {
          const stat = stats.get(entry.newPath);
          return {
            path: entry.newPath,
            oldPath: entry.oldPath,
            change: mapDiffChange(entry.code),
            additions: stat?.additions ?? 0,
            deletions: stat?.deletions ?? 0,
          };
        },
      );
      return { baseRef, headRef, files, patch: patchResult.stdout };
    } catch (e) {
      throw toGitError(e, `git -C ${worktreePath} diff ${baseRef} ${headRef}`);
    }
  }

  /**
   * Snapshot the worktree WITHOUT touching branch history (spec §5.4 checkpoints):
   * stage everything into a SCRATCH index, then `git commit-tree` a tree object.
   *
   * The real `.git/index` is never touched — a per-call temp file is used via
   * `GIT_INDEX_FILE` (set in the execa `env`, never process-wide). The commit is
   * created with a stable app identity and, when `parents` is given, threaded to
   * those parent commits (one `-p <sha>` each) so checkpoints form a chain.
   *
   * @returns the created commit SHA (stored under `refs/checkpoints/...`).
   */
  async commitTree(
    worktreePath: string,
    message: string,
    parents?: string[],
  ): Promise<string> {
    // Per-call scratch index so the user's real index is never mutated.
    const tmpIndex = join(tmpdir(), `harness-idx-${randomUUID()}`);
    const indexEnv = { ...process.env, GIT_INDEX_FILE: tmpIndex };

    try {
      // Seed the scratch index from HEAD, then stage all worktree changes into
      // it (adds, mods, and deletions) — the real index is untouched.
      await gitExeca(['-C', worktreePath, 'read-tree', 'HEAD'], {
        env: indexEnv,
      });
      await gitExeca(['-C', worktreePath, 'add', '-A'], { env: indexEnv });

      const treeResult = await gitExeca(['-C', worktreePath, 'write-tree'], {
        env: indexEnv,
      });
      const tree = treeResult.stdout.trim();
      if (tree === '') {
        throw new AppError('git', 'git write-tree returned an empty tree SHA', {
          cmd: `git -C ${worktreePath} write-tree`,
        });
      }

      // Build the commit object directly (no branch/HEAD update).
      const commitArgs = ['-C', worktreePath, 'commit-tree', tree];
      for (const parent of parents ?? []) {
        commitArgs.push('-p', parent);
      }
      commitArgs.push('-m', message);

      // commit-tree needs an author/committer identity; use a stable app one so
      // checkpoints don't depend on the user's git config.
      const commitEnv = {
        ...process.env,
        GIT_AUTHOR_NAME: 'harness',
        GIT_AUTHOR_EMAIL: 'harness@localhost',
        GIT_COMMITTER_NAME: 'harness',
        GIT_COMMITTER_EMAIL: 'harness@localhost',
      };
      const commitResult = await gitExeca(commitArgs, { env: commitEnv });
      return commitResult.stdout.trim();
    } catch (e) {
      throw toGitError(e, `git -C ${worktreePath} commit-tree`);
    } finally {
      // Best-effort cleanup of the scratch index (ignore-missing).
      await rm(tmpIndex, { force: true });
    }
  }

  /**
   * Point a ref (e.g. `refs/checkpoints/<ws>/<idx>`) at a commit SHA.
   *
   * `refName` is validated to live under `refs/` before acting — this method
   * must never be coaxed into moving a branch head or an arbitrary symbolic
   * name; checkpoints only ever write `refs/checkpoints/*`.
   */
  async updateRef(
    worktreePath: string,
    refName: string,
    sha: string,
  ): Promise<void> {
    if (!refName.startsWith('refs/')) {
      throw new AppError('git', `refusing to update non-ref name: ${refName}`, {
        refName,
      });
    }

    const args = ['-C', worktreePath, 'update-ref', refName, sha];
    try {
      await gitExeca(args);
    } catch (e) {
      throw toGitError(e, `git ${args.join(' ')}`);
    }
  }

  /**
   * Restore the worktree files to a ref (spec §5.4 revert). Destructive — the
   * caller is responsible for the confirm + auto-backup checkpoint first.
   *
   * Deliberately does NOT move the branch/HEAD and NEVER runs `git clean`:
   *   1. Read `ref`'s tree into a SCRATCH index and `checkout-index -a -f` it,
   *      restoring every tracked file (and re-creating files deleted since `ref`)
   *      WITHOUT updating HEAD or the real index.
   *   2. `checkout-index` cannot remove files that exist now but not in `ref`, so
   *      delete each such path explicitly. Tracked additions come from
   *      `git diff --name-status` (`ref`→HEAD and `ref`→worktree, status `A`);
   *      UNtracked files created after the checkpoint come from `git ls-files
   *      --others` (NOT `git clean` — that is hook-blocked) minus the paths present
   *      in `ref`'s tree (which `checkout-index` restores). Every path is resolved
   *      against and confined to the worktree root before `fs.rm` (no traversal).
   */
  async resetHard(worktreePath: string, ref: string): Promise<void> {
    const tmpIndex = join(tmpdir(), `harness-idx-${randomUUID()}`);
    const indexEnv = { ...process.env, GIT_INDEX_FILE: tmpIndex };
    const root = resolve(worktreePath);

    try {
      // Determine which paths exist now but are absent from `ref` BEFORE we mutate
      // the worktree. Status 'A' vs `ref` means "added since ref" → must be deleted.
      //   - ref→HEAD  : files committed after the checkpoint.
      //   - ref→(worktree): tracked files added but not yet committed.
      const toDelete = new Set<string>();
      for (const range of [[ref, 'HEAD'], [ref]]) {
        const args = [
          '-C',
          worktreePath,
          'diff',
          '--name-status',
          '-z',
          ...range,
        ];
        const result = await gitExeca(args);
        for (const entry of parseNameStatusZ(result.stdout)) {
          if (entry.code === 'A' && entry.newPath !== '') {
            toDelete.add(entry.newPath);
          }
        }
      }

      // Untracked files created after the checkpoint are invisible to `git diff`
      // (which only reports tracked changes), so enumerate them via `ls-files --others`
      // — NOT `git clean`, which the security-guard hook hard-blocks. A file that IS in
      // `ref`'s tree is restored by `checkout-index` below (keep it); only paths absent
      // from `ref`'s tree were genuinely created after the checkpoint → delete them.
      const refTree = new Set<string>();
      const lsTree = await gitExeca([
        '-C',
        worktreePath,
        'ls-tree',
        '-r',
        '--name-only',
        '-z',
        ref,
      ]);
      for (const p of lsTree.stdout.split('\0')) {
        if (p !== '') refTree.add(p);
      }
      const others = await gitExeca([
        '-C',
        worktreePath,
        'ls-files',
        '--others',
        '--exclude-standard',
        '-z',
      ]);
      for (const p of others.stdout.split('\0')) {
        if (p !== '' && !refTree.has(p)) toDelete.add(p);
      }

      // Restore tracked files to the `ref` tree without moving HEAD/branch.
      await gitExeca(['-C', worktreePath, 'read-tree', ref], {
        env: indexEnv,
      });
      await gitExeca(['-C', worktreePath, 'checkout-index', '-a', '-f'], {
        env: indexEnv,
      });

      // Remove the files added after `ref`, each confined to the worktree root.
      for (const relPath of toDelete) {
        const abs = resolve(worktreePath, relPath);
        if (abs !== root && !abs.startsWith(root + sep)) {
          // A resolved path escaping the worktree root is never expected from
          // git output — refuse rather than delete outside the workspace.
          throw new AppError(
            'git',
            `refusing to delete path outside worktree: ${relPath}`,
            { path: relPath },
          );
        }
        await rm(abs, { force: true });
      }
    } catch (e) {
      throw toGitError(e, `git -C ${worktreePath} resetHard ${ref}`);
    } finally {
      await rm(tmpIndex, { force: true });
    }
  }

  // -------------------------------------------------------------------------
  // Phase 5 — commit + push (branch publishing)
  // -------------------------------------------------------------------------

  /**
   * Stage every change and commit the worktree onto the current branch
   * (spec §5.6 "publish"): `git add -A` then `git commit -m <message>`.
   *
   * Unlike {@link commitTree} (which builds a detached checkpoint object without
   * moving HEAD), this DOES advance the branch head. It reuses the SAME stable
   * app committer/author identity as {@link commitTree} so the commit never
   * depends on the user's local `git config user.*` being set.
   *
   * No-op-safe: when nothing is staged (a clean working tree), `git commit`
   * would exit non-zero with "nothing to commit". We detect the empty index up
   * front via `git status --porcelain` and surface a clear, typed {@link AppError}
   * (code `'git'`) rather than leaking an opaque commit failure to the caller.
   *
   * `message` is untrusted input: it is passed as a single argv element to
   * `git commit -m`, never interpolated into a shell string.
   *
   * @returns the new HEAD commit SHA created by the commit.
   */
  async commit(
    worktreePath: string,
    message: string,
    opts: { signal?: AbortSignal } = {},
  ): Promise<{ sha: string }> {
    // Stage every change (adds, modifications, and deletions) into the index.
    const addArgs = ['-C', worktreePath, 'add', '-A'];
    try {
      await gitExeca(addArgs, { cancelSignal: opts.signal });
    } catch (e) {
      throw toGitError(e, `git ${addArgs.join(' ')}`);
    }

    return this.commitStaged(worktreePath, message, opts);
  }

  /**
   * Commit exactly the current index without staging additional worktree changes.
   * The workbench uses this method so its Staged pane is the precise commit boundary.
   */
  async commitStaged(
    worktreePath: string,
    message: string,
    opts: { signal?: AbortSignal } = {},
  ): Promise<{ sha: string }> {
    const stagedArgs = [
      '-C',
      worktreePath,
      'diff',
      '--cached',
      '--name-only',
      '-z',
    ];
    let stagedPaths: string;
    try {
      stagedPaths = (await gitExeca(stagedArgs, { cancelSignal: opts.signal }))
        .stdout;
    } catch (e) {
      throw toGitError(e, `git -C ${worktreePath} diff --cached --name-only`);
    }
    if (stagedPaths === '') {
      throw new AppError('git', 'nothing to commit (no staged changes)', {
        cmd: `git -C ${worktreePath} commit`,
      });
    }

    // Commit with the same stable app identity as commitTree so the branch advance
    // never depends on the user's git config. The message remains one argv element.
    const commitEnv = {
      ...process.env,
      GIT_AUTHOR_NAME: 'harness',
      GIT_AUTHOR_EMAIL: 'harness@localhost',
      GIT_COMMITTER_NAME: 'harness',
      GIT_COMMITTER_EMAIL: 'harness@localhost',
    };
    const commitArgs = ['-C', worktreePath, 'commit', '-m', message];
    try {
      await gitExeca(commitArgs, {
        env: commitEnv,
        cancelSignal: opts.signal,
      });
    } catch (e) {
      // Include the fixed command shape only (not the message) in the fallback.
      throw toGitError(e, `git -C ${worktreePath} commit -m <message>`);
    }

    // Report the new HEAD the commit produced.
    const shaArgs = ['-C', worktreePath, 'rev-parse', 'HEAD'];
    try {
      const result = await gitExeca(shaArgs, { cancelSignal: opts.signal });
      return { sha: result.stdout.trim() };
    } catch (e) {
      throw toGitError(e, `git ${shaArgs.join(' ')}`);
    }
  }

  /** Stash tracked, staged, and untracked worktree changes under a fixed safe label. */
  async stash(worktreePath: string): Promise<void> {
    const args = [
      '-C',
      worktreePath,
      'stash',
      'push',
      '--include-untracked',
      '-m',
      'Harness workbench stash',
    ];
    try {
      await gitExeca(args);
    } catch (e) {
      throw toGitError(e, `git -C ${worktreePath} stash push`);
    }
  }

  /** List local stashes without exposing raw log output above the Git boundary. */
  async listStashes(worktreePath: string): Promise<GitStashEntry[]> {
    const args = [
      '-C',
      worktreePath,
      'stash',
      'list',
      '--max-count=100',
      '--format=%gd%x00%gs%x00%ct',
    ];
    try {
      const result = await gitExeca(args, {
        env: { GIT_OPTIONAL_LOCKS: '0' },
      });
      if (result.stdout === '') return [];
      return result.stdout
        .split('\n')
        .map((record) => {
          const [ref = '', message = '', seconds = ''] = record.split('\0');
          return {
            ref,
            message,
            createdAt: Number.parseInt(seconds, 10) * 1_000,
          };
        })
        .filter(
          (entry) =>
            /^stash@\{\d+\}$/.test(entry.ref) &&
            entry.message !== '' &&
            Number.isFinite(entry.createdAt),
        );
    } catch (e) {
      throw toGitError(e, `git -C ${worktreePath} stash list`);
    }
  }

  /**
   * Apply one current stash entry, including its index state. `pop` is used only
   * when deletion was requested because Git retains that stash if applying fails.
   */
  async applyStash(
    worktreePath: string,
    stashRef: string,
    deleteAfterApply: boolean,
  ): Promise<void> {
    const stashes = await this.listStashes(worktreePath);
    if (!stashes.some((entry) => entry.ref === stashRef)) {
      throw new AppError('invalid_input', 'unknown stash reference');
    }
    const operation = deleteAfterApply ? 'pop' : 'apply';
    const args = ['-C', worktreePath, 'stash', operation, '--index', stashRef];
    try {
      await gitExeca(args);
    } catch (e) {
      throw toGitError(e, `git -C ${worktreePath} stash ${operation}`);
    }
  }

  /** Restore one current stash entry and remove it after a conflict-free apply. */
  async popStash(worktreePath: string, stashRef: string): Promise<void> {
    await this.applyStash(worktreePath, stashRef, true);
  }

  /**
   * Publish a single branch to a remote (spec §5.6):
   * `git -C <worktreePath> push [-u] <remote> <branch>`.
   *
   * HARD REQUIREMENT — this pushes ONLY the named branch ref. We deliberately
   * NEVER pass `--all`, `--tags`, or `--mirror`: app-local refs such as
   * `refs/checkpoints/*` must stay on the user's disk and must never be
   * published to the remote. `remote` and `branch` are untrusted and are passed
   * as separate argv elements, never shell-interpolated.
   *
   * Authentication is delegated entirely to the user's git credential helper /
   * SSH agent — no token is ever embedded into the remote URL here.
   *
   * @param opts.setUpstream - when `true`, pass `-u` so the branch is configured
   *                           to track `<remote>/<branch>` after the first push.
   */
  async push(
    worktreePath: string,
    remote: string,
    branch: string,
    opts?: { setUpstream?: boolean; signal?: AbortSignal },
  ): Promise<void> {
    const args = ['-C', worktreePath, 'push'];
    if (opts?.setUpstream === true) args.push('-u');
    // Fully-qualified single-branch refspec only — no --all/--tags/--mirror, so local
    // refs/checkpoints/* stay local. The `refs/heads/<branch>:refs/heads/<branch>` form
    // also hardens against argument-injection: the positional token begins with
    // `refs/heads/`, so a branch name that starts with `-` can never be parsed as an option.
    args.push(remote, `refs/heads/${branch}:refs/heads/${branch}`);

    try {
      await gitExeca(args, { cancelSignal: opts?.signal });
    } catch (e) {
      throw toGitError(e, `git ${args.join(' ')}`);
    }
  }

  /**
   * Update the checked-out branch from its configured upstream without creating a merge
   * commit. `--ff-only` guarantees this operation either fast-forwards or leaves HEAD
   * unchanged when the histories diverge.
   */
  async pullFastForward(worktreePath: string): Promise<void> {
    const args = ['-C', worktreePath, 'pull', '--ff-only'];
    await this.runFastForwardPull(args);
  }

  /**
   * Fast-forward the checked-out branch from one explicit branch on origin.
   * A fully-qualified refspec keeps a branch beginning with `-` from becoming
   * an option, and `--ff-only` guarantees that Git never creates a merge commit.
   */
  async pullRemoteBranchFastForward(
    worktreePath: string,
    remote: 'origin',
    branch: string,
  ): Promise<void> {
    const args = [
      '-C',
      worktreePath,
      'pull',
      '--ff-only',
      '--no-rebase',
      remote,
      `refs/heads/${branch}`,
    ];
    await this.runFastForwardPull(args);
  }

  private async runFastForwardPull(args: string[]): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await gitExeca(args);
        return;
      } catch (e) {
        // A read-only external Git process may hold index.lock for a few milliseconds.
        // Retry boundedly, but never delete the lock: a persistent lock may belong to a
        // real commit/rebase and must remain under the user's control.
        if (attempt < 2 && isIndexLockContention(e)) {
          await retryDelay(100 * (attempt + 1));
          continue;
        }
        throw toGitError(e, `git ${args.join(' ')}`);
      }
    }
  }

  /**
   * Whether the current branch has a configured upstream tracking ref.
   *
   * Uses `git rev-parse --abbrev-ref --symbolic-full-name @{u}`:
   *   - exit 0 → an upstream is configured → `true`
   *   - non-zero → no upstream (never pushed / no tracking branch) → `false`
   *
   * Mirrors {@link branchExists}: the non-zero exit for "no upstream" is a
   * normal condition and is NOT wrapped; only a missing git binary (ENOENT)
   * propagates as an {@link AppError}.
   */
  async hasUpstream(
    worktreePath: string,
    opts: { signal?: AbortSignal } = {},
  ): Promise<boolean> {
    const args = [
      '-C',
      worktreePath,
      'rev-parse',
      '--abbrev-ref',
      '--symbolic-full-name',
      '@{u}',
    ];
    try {
      await gitExeca(args, { cancelSignal: opts.signal });
      return true;
    } catch (e) {
      // ENOENT = git binary not found — that IS an error.
      const code = (e as { code?: string }).code;
      if (code === 'ENOENT') {
        throw toGitError(e, `git ${args.join(' ')}`);
      }
      // Any other non-zero exit: no upstream configured for this branch.
      return false;
    }
  }

  /**
   * Return the current branch's configured upstream tracking ref (for example
   * `origin/main`), or `null` when the branch has no upstream. This is live Git state,
   * unlike the workspace's persisted creation-time base branch.
   */
  async upstreamBranch(worktreePath: string): Promise<string | null> {
    const args = [
      '-C',
      worktreePath,
      'rev-parse',
      '--abbrev-ref',
      '--symbolic-full-name',
      '@{u}',
    ];
    try {
      const result = await gitExeca(args);
      const upstream = result.stdout.trim();
      return upstream === '' ? null : upstream;
    } catch (e) {
      if ((e as { code?: string }).code === 'ENOENT') {
        throw toGitError(e, `git ${args.join(' ')}`);
      }
      return null;
    }
  }

  /**
   * Make an existing, caller-validated ref the checked-out branch's upstream.
   * This changes branch configuration only; it never checks out, merges, or resets.
   */
  async setUpstreamBranch(
    worktreePath: string,
    targetRef: string,
  ): Promise<void> {
    const args = [
      '-C',
      worktreePath,
      'branch',
      `--set-upstream-to=${targetRef}`,
    ];
    try {
      await gitExeca(args);
    } catch (e) {
      throw toGitError(e, `git ${args.join(' ')}`);
    }
  }

  /** Remove the checked-out branch's configured upstream without moving HEAD. */
  async unsetUpstreamBranch(worktreePath: string): Promise<void> {
    const args = ['-C', worktreePath, 'branch', '--unset-upstream'];
    try {
      await gitExeca(args);
    } catch (e) {
      throw toGitError(e, `git ${args.join(' ')}`);
    }
  }

  /**
   * The current branch name for a worktree.
   * `git -C <worktreePath> rev-parse --abbrev-ref HEAD`.
   *
   * Returns the literal `'HEAD'` in detached-HEAD state (git's own output),
   * matching the raw form used by {@link headInfo} before it normalizes to
   * `null`; callers that need detached detection should compare against `'HEAD'`.
   */
  async currentBranch(worktreePath: string): Promise<string> {
    const args = ['-C', worktreePath, 'rev-parse', '--abbrev-ref', 'HEAD'];
    try {
      const result = await gitExeca(args);
      return result.stdout.trim();
    } catch (e) {
      throw toGitError(e, `git ${args.join(' ')}`);
    }
  }
}
