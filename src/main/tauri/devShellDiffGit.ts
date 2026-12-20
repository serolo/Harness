import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  readdirSync,
  realpathSync,
  type Stats,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { AppError } from '../error';

const MAX_ENTRIES = 256;
const MAX_SEALED_BYTES = 2 * 1024 * 1024;
const MAX_STDOUT = 256 * 1024;
const MAX_STDERR = 8 * 1024;
export const MAX_SIDE = 64 * 1024;
export const MAX_PATCH = 128 * 1024;
const COMMAND_TIMEOUT = 5000;
// Darwin's O_NOFOLLOW_ANY refuses a link in any component, including a
// directory exchanged after validation. libuv only exposes O_NOFOLLOW.
export const NO_LINKS =
  process.platform === 'darwin' ? 0x20000000 : constants.O_NOFOLLOW;
const OPEN_READ = constants.O_RDONLY | constants.O_NONBLOCK | NO_LINKS;

export function unavailable(): never {
  throw new AppError(
    'conflict',
    'Disposable checkout unavailable. Refresh the comparison.',
  );
}

export function tooLarge(): never {
  throw new AppError('conflict', 'File too large for preview.');
}

function owned(stat: Stats) {
  if (stat.uid !== process.getuid?.() || stat.mode & 0o022) unavailable();
}

function same(left: Stats, right: Stats) {
  return (
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.size === right.size &&
    left.mode === right.mode &&
    left.nlink === right.nlink &&
    left.ctimeMs === right.ctimeMs
  );
}

function readRegular(path: string, expected: Stats, limit: number): Buffer {
  owned(expected);
  if (!expected.isFile() || expected.nlink !== 1) unavailable();
  if (expected.size > limit) tooLarge();
  const fd = openSync(path, OPEN_READ);
  try {
    if (!same(expected, fstatSync(fd))) unavailable();
    const data = Buffer.alloc(expected.size + 1);
    let size = 0;
    while (size < data.length) {
      const next = readSync(fd, data, size, data.length - size, null);
      if (!next) break;
      size += next;
    }
    if (
      size !== expected.size ||
      !same(expected, fstatSync(fd)) ||
      !same(expected, lstatSync(path))
    )
      unavailable();
    return data.subarray(0, size);
  } finally {
    closeSync(fd);
  }
}

export function sealedRead(path: string, limit: number): Buffer {
  return readRegular(path, lstatSync(path), limit);
}

export function validPath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    !value.startsWith('-') &&
    Buffer.byteLength(value) <= 512 &&
    !/[\p{Cc}\\:*?[\]]/u.test(value) &&
    Buffer.from(value).toString('utf8') === value &&
    value
      .split('/')
      .every(
        (part) =>
          part !== '' &&
          part !== '.' &&
          part !== '..' &&
          !/^\.git(?:[. ]*)$/iu.test(part),
      )
  );
}

// This is a fixed synthetic checkout. Disallow all configuration other than
// the init defaults, quotePath and the one local tracking relationship.
function verifyConfig(bytes: Buffer) {
  const lines = bytes
    .toString('utf8')
    .trim()
    .split('\n')
    .map((line) => line.trim().toLowerCase());
  if (
    lines[0] !== '[core]' ||
    lines.slice(-3).join('\n') !==
      '[branch "feature/tauri-dev-shell"]\nremote = .\nmerge = refs/heads/main' ||
    !lines
      .slice(1, -3)
      .every((line) =>
        /^(?:repositoryformatversion = 0|(?:filemode|logallrefupdates|ignorecase|precomposeunicode) = (?:true|false)|(?:bare|quotepath) = false)$/u.test(
          line,
        ),
      )
  )
    unavailable();
}

// Both launcher and sidecar calculate this value independently. No baseline
// is ever learned from the checkout on restart. Include identities as well as
// contents so a byte-identical replacement cannot retain access.
export function diffDigest(
  repository: string,
  tree: string,
  profile: string,
): string {
  const hash = createHash('sha256');
  let bytes = 0;
  let count = 0;
  const root = dirname(repository);
  const git = join(repository, '.git');
  const linked = join(git, 'worktrees', 'development');
  if (
    repository !== join(root, 'repository') ||
    tree !== join(root, 'managed-worktrees', 'development') ||
    profile !== join(root, 'runtime-profile') ||
    realpathSync(root) !== root
  )
    unavailable();
  const linkage = new Map([
    [join(tree, '.git'), 'gitdir: ' + linked + '\n'],
    [join(linked, 'commondir'), '../..\n'],
    [join(linked, 'gitdir'), join(tree, '.git') + '\n'],
    [join(linked, 'HEAD'), 'ref: refs/heads/feature/tauri-dev-shell\n'],
  ]);
  const config = join(git, 'config');
  let hasConfig = false;
  function visit(path: string, depth: number) {
    if (++count > MAX_ENTRIES || depth > 12) unavailable();
    const info = lstatSync(path);
    owned(info);
    hash.update(
      JSON.stringify([
        path,
        info.dev,
        info.ino,
        info.mode,
        info.size,
        info.ctimeMs,
      ]),
    );
    if (info.isDirectory()) {
      if (realpathSync(path) !== path) unavailable();
      const fd = openSync(path, OPEN_READ | constants.O_DIRECTORY);
      try {
        if (!same(info, fstatSync(fd))) unavailable();
        const names = readdirSync(path).sort();
        if (path === profile && (names.length !== 1 || names[0] !== 'app.db'))
          unavailable();
        if (names.length + count > MAX_ENTRIES) unavailable();
        for (const name of names) visit(join(path, name), depth + 1);
        if (!same(info, lstatSync(path))) unavailable();
      } finally {
        closeSync(fd);
      }
      return;
    }
    bytes += info.size;
    if (bytes > MAX_SEALED_BYTES) unavailable();
    const data = readRegular(path, info, MAX_SEALED_BYTES);
    if (path === config) {
      verifyConfig(data);
      hasConfig = true;
    }
    if (linkage.has(path)) {
      if (data.toString('utf8') !== linkage.get(path)) unavailable();
      linkage.delete(path);
    }
    if (path.startsWith(git + '/')) {
      const name = path.slice(git.length + 1);
      if (
        !/^(?:config|HEAD|index|COMMIT_EDITMSG|objects\/[0-9a-f]{2}\/[0-9a-f]{38}|logs\/HEAD|(?:logs\/)?refs\/heads\/(?:main|milestone|feature\/tauri-dev-shell)|worktrees\/development\/(?:HEAD|commondir|gitdir|index|logs\/HEAD|ORIG_HEAD|COMMIT_EDITMSG))$/u.test(
          name,
        )
      )
        unavailable();
    }
    hash.update(data);
  }
  for (const path of [root, dirname(tree), repository, profile]) {
    const info = lstatSync(path);
    owned(info);
    if (!info.isDirectory() || info.mode & 0o077 || realpathSync(path) !== path)
      unavailable();
    hash.update(
      JSON.stringify([
        path,
        info.dev,
        info.ino,
        path === root ? null : info.ctimeMs,
      ]),
    );
  }
  for (const path of [repository, tree, profile]) visit(path, 0);
  if (!hasConfig || linkage.size) unavailable();
  return hash.digest('hex');
}

export function utf8(bytes: Buffer): string {
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
    bytes,
  );
}

export function preview(bytes: Buffer) {
  if (bytes.includes(0))
    throw new AppError('conflict', 'Binary file preview unavailable.');
  return utf8(bytes);
}

const GIT_DEFAULTS = [
  '--no-pager',
  '--no-replace-objects',
  '--literal-pathspecs',
  '-c',
  'core.hooksPath=/dev/null',
  '-c',
  'core.fsmonitor=false',
  '-c',
  'core.attributesFile=/dev/null',
  '-c',
  'core.excludesFile=/dev/null',
  '-c',
  'credential.helper=',
  '-c',
  'protocol.allow=never',
  '-c',
  'submodule.recurse=false',
  '-c',
  'diff.ignoreSubmodules=all',
];

// The authenticated wire carries a slot, never a pathname. The linked seed
// is read only to attest the initial entries after a supervised restart.
export type StagingSlot = 'a' | 'b';
const MAX_STDIN = 256 * 1024;
const STAGING_DEFAULTS = [
  // Plumbing updates leave empty stat fields. A subsequent porcelain diff
  // can rewrite the index to refresh them despite GIT_OPTIONAL_LOCKS=0.
  '-c',
  'diff.autoRefreshIndex=false',
  '-c',
  'core.sharedRepository=0600',
  '-c',
  'core.splitIndex=false',
  '-c',
  'maintenance.auto=false',
  '-c',
  'gc.auto=0',
];

function stagingPath(tree: string, slot: StagingSlot | 'seed') {
  const root = dirname(dirname(tree));
  if (slot === 'seed')
    return join(root, 'repository/.git/worktrees/development/index');
  if (slot !== 'a' && slot !== 'b') unavailable();
  return join(root, 'control/git-staging', slot);
}

// The caller owns a single bounded request, including its child. Resolve on
// close (after stdio drains) rather than on exit or an early abort event.
export class DiffGit {
  constructor(
    private readonly tree: string,
    private readonly verify: () => void,
    private readonly signal: AbortSignal,
    private readonly slot?: StagingSlot | 'seed',
  ) {}

  async run(
    args: string[],
    limit = MAX_STDOUT,
    hold = false,
    previewOutput = false,
    input?: Buffer,
  ): Promise<Buffer> {
    this.signal.throwIfAborted();
    if (
      (this.slot === 'seed' && args[0] !== 'ls-files') ||
      (input !== undefined &&
        (!this.slot ||
          hold ||
          input.byteLength > MAX_STDIN ||
          !['update-index', 'cat-file'].includes(args[0])))
    )
      unavailable();
    this.verify();
    const defaults = this.slot
      ? [...GIT_DEFAULTS, ...STAGING_DEFAULTS]
      : GIT_DEFAULTS;
    const result = await new Promise<Buffer>((resolve, reject) => {
      const child = spawn('/usr/bin/git', [...defaults, ...args], {
        cwd: this.tree,
        env: {
          PATH: '/usr/bin:/bin',
          LC_ALL: 'C',
          HOME: '/var/empty',
          XDG_CONFIG_HOME: '/var/empty',
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_ATTR_NOSYSTEM: '1',
          GIT_TERMINAL_PROMPT: '0',
          GIT_OPTIONAL_LOCKS: '0',
          GIT_ALLOW_PROTOCOL: '',
          GIT_NO_LAZY_FETCH: '1',
          ...(this.slot
            ? { GIT_INDEX_FILE: stagingPath(this.tree, this.slot) }
            : {}),
        },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      const chunks: Buffer[] = [];
      let failed = false;
      let length = 0;
      let errors = 0;
      const abort = () => {
        failed = true;
        child.kill('SIGKILL');
      };
      this.signal.addEventListener('abort', abort, { once: true });
      const timer = setTimeout(abort, COMMAND_TIMEOUT);
      // Only an authenticated first-generation smoke can keep cat-file
      // waiting for input, so shutdown can exercise a real in-flight child.
      const barrier = hold
        ? setTimeout(() => child.stdin.end(), 3000)
        : undefined;
      child.on('error', () => {
        failed = true;
      });
      child.stdin.on('error', abort);
      child.stdout.on('error', abort);
      child.stderr.on('error', abort);
      child.stdout.on('data', (chunk: Buffer) => {
        length += chunk.length;
        if (length > limit) abort();
        else chunks.push(chunk);
      });
      child.stderr.on('data', (chunk: Buffer) => {
        errors += chunk.length;
        if (errors > MAX_STDERR) abort();
      });
      child.once('close', (code) => {
        clearTimeout(timer);
        clearTimeout(barrier);
        this.signal.removeEventListener('abort', abort);
        if (previewOutput && length > limit && !this.signal.aborted)
          reject(new AppError('conflict', 'File too large for preview.'));
        else if (failed || code !== 0 || this.signal.aborted)
          reject(
            new AppError('git', 'Unable to read the disposable comparison.'),
          );
        else resolve(Buffer.concat(chunks));
      });
      if (!hold) child.stdin.end(input);
    });
    this.signal.throwIfAborted();
    this.verify();
    return result;
  }

  async text(...args: string[]) {
    return utf8(await this.run(args)).replace(/\r?\n$/u, '');
  }
}
