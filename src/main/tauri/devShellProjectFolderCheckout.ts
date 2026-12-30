// The launcher pins repository identity before the first PTY can run. Unlike
// Development review, the primary checkout may be dirty. Its bytes are bound
// to one operation or preview, never substituted into the review manifest.
import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  opendirSync,
  openSync,
  type Stats,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { execa } from 'execa';
import type { Workspace } from '@shared/models';
import { AppError } from '../error';
import { NO_LINKS, sealedRead, utf8, validPath } from './devShellDiffGit';
import { readWorkspaceReview } from './devShellWorkspaceReview';
import { attachedBranch } from './devShellProjectFolderPolicy';

const MAX_ENTRIES = 256;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_DEPTH = 12;
const READ_DIRECTORY =
  constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NONBLOCK | NO_LINKS;
function conflict(): never {
  throw new AppError(
    'conflict',
    'The synthetic project checkout changed or is unavailable.',
  );
}

function verifyPin(info: Stats, stamp: number[]) {
  if (
    info.dev !== stamp[0] ||
    info.ino !== stamp[1] ||
    info.mode !== stamp[2] ||
    info.uid !== process.getuid?.() ||
    info.mode & 0o022
  )
    conflict();
}

// Node opens a directory stream by name. Darwin does not support opendir
// on /dev/fd/N. Before reading even one entry, check that the stream open
// did not race a rename of any component under the disposable session.
export function checkedStream(repository: string, path: string, fd: number) {
  const root = dirname(repository);
  const snapshot = () => {
    const versions: string[] = [];
    for (let current = path; ; current = dirname(current)) {
      if (current !== root && !current.startsWith(root + '/')) conflict();
      const handle = openSync(current, READ_DIRECTORY);
      try {
        const stat = fstatSync(handle, { bigint: true });
        if (current === path) {
          const pinned = fstatSync(fd, { bigint: true });
          if (stat.dev !== pinned.dev || stat.ino !== pinned.ino) conflict();
        }
        versions.push([stat.dev, stat.ino, stat.ctimeNs].join(':'));
      } finally {
        closeSync(handle);
      }
      if (current === root) return versions.join('/');
    }
  };
  const before = snapshot();
  const dir = opendirSync(path, { bufferSize: 4 });
  try {
    if (snapshot() !== before) conflict();
    return dir;
  } catch (error) {
    dir.closeSync();
    throw error;
  }
}

// Never follow a registration's gitdir or commondir. Derive both ends from
// the launcher's canonical roots and compare the files as untrusted data.
function registrations(repository: string, primary: string) {
  const linked = new Map<string, string>();
  const occupied = new Set([primary.toLowerCase()]);
  const worktrees = join(repository, '.git', 'worktrees');
  let fd: number;
  try {
    fd = openSync(worktrees, READ_DIRECTORY);
  } catch (error) {
    // Git removes this directory when the last worktree is removed.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return linked;
    throw error;
  }
  try {
    const info = fstatSync(fd);
    const stamp = [info.dev, info.ino, info.mode];
    verifyPin(info, stamp);
    const dir = checkedStream(repository, worktrees, fd);
    try {
      for (let child = dir.readSync(); child; child = dir.readSync()) {
        const name = child.name;
        if (
          linked.size >= MAX_ENTRIES ||
          !child.isDirectory() ||
          !/^[a-z0-9][a-z0-9-]{0,62}$/u.test(name)
        )
          conflict();
        const admin = join(worktrees, name);
        const tree = join(dirname(repository), 'managed-worktrees', name);
        const pointer = join(tree, '.git');
        const read = (path: string) => utf8(sealedRead(path, 4096));
        const head = /^ref: refs\/heads\/(.+)\n$/u.exec(
          read(join(admin, 'HEAD')),
        );
        const branch = head?.[1];
        if (
          !branch ||
          branch.length > 256 ||
          !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/u.test(branch) ||
          branch.includes('..') ||
          occupied.has(branch.toLowerCase()) ||
          read(join(admin, 'commondir')) !== '../..\n' ||
          read(join(admin, 'gitdir')) !== pointer + '\n' ||
          read(pointer) !== 'gitdir: ' + admin + '\n'
        )
          conflict();
        occupied.add(branch.toLowerCase());
        linked.set(tree, branch);
      }
    } finally {
      dir.closeSync();
    }
    verifyPin(lstatSync(worktrees), stamp);
    if (fstatSync(fd).ctimeMs !== info.ctimeMs) conflict();
    return linked;
  } finally {
    closeSync(fd);
  }
}

function verifyAuthority(
  repository: string,
  digest: string,
  rows?: Workspace[],
) {
  const root = dirname(repository);
  if (repository !== join(root, 'repository')) conflict();
  const { manifest } = readWorkspaceReview(root, digest);
  for (const relative of [
    '',
    'control',
    'managed-worktrees',
    'repository',
    'repository/.git',
    'repository/.git/config',
  ]) {
    const entry = manifest.find(([path]) => path === relative);
    if (!entry) conflict();
    const path = join(root, relative);
    const info = lstatSync(path);
    verifyPin(info, entry[1]);
    if (relative === 'repository/.git/config') {
      if (
        info.ctimeMs !== entry[1][4] ||
        createHash('sha256').update(sealedRead(path, 4096)).digest('hex') !==
          entry[2]
      )
        conflict();
    } else if (!info.isDirectory()) conflict();
  }

  // The launcher creates exactly one commit. A new branch can point to it,
  // but arbitrary OIDs (even valid Git blobs) cannot authorize a workspace.
  // Pin both the ref value and the compressed object to the original manifest.
  const head = utf8(sealedRead(join(repository, '.git', 'HEAD'), 256));
  const branch = /^ref: refs\/heads\/(.+)\n$/u.exec(head)?.[1] ?? null;
  if (!attachedBranch(branch)) conflict();
  const ref = utf8(
    sealedRead(join(repository, '.git', 'refs', 'heads', branch), 64),
  );
  if (
    !/^[0-9a-f]{40}\n$/u.test(ref) ||
    !lstatSync(join(repository, '.git', 'index')).isFile()
  )
    conflict();
  const originalRef = manifest.find(
    ([path]) => path === 'repository/.git/refs/heads/main',
  );
  const object =
    'repository/.git/objects/' + ref.slice(0, 2) + '/' + ref.slice(2, 40);
  const originalObject = manifest.find(([path]) => path === object);
  if (
    !originalRef ||
    !originalObject ||
    createHash('sha256').update(ref).digest('hex') !== originalRef[2] ||
    createHash('sha256')
      .update(sealedRead(join(root, object), MAX_BYTES))
      .digest('hex') !== originalObject[2]
  )
    conflict();
  const linked = registrations(repository, branch);
  if (rows) {
    for (const row of rows) {
      if (row.location !== 'worktree') continue;
      if (row.worktreePath === null && row.status === 'archived') continue;
      if (!row.worktreePath || linked.get(row.worktreePath) !== row.branch)
        conflict();
      linked.delete(row.worktreePath);
    }
    if (linked.size) conflict();
  }
  return branch;
}

export function verifyProjectAuthority(
  repository: string,
  digest: string,
  rows?: Workspace[],
) {
  try {
    verifyAuthority(repository, digest, rows);
  } catch {
    conflict();
  }
}

function inspect(repository: string, digest: string) {
  verifyAuthority(repository, digest);
  // Refuse redirects, executable Git configuration, links and excessive
  // input before the only read-only status command. Include even ignored
  // bytes and staging metadata in the single-use preview fingerprint.
  const hash = createHash('sha256');
  let total = 0,
    entries = 0;
  function visit(relative: string, depth: number) {
    if (++entries > MAX_ENTRIES || depth > MAX_DEPTH) conflict();
    const path = join(repository, relative);
    const info = lstatSync(path);
    const stamp = [info.dev, info.ino, info.mode, info.ctimeMs, info.size];
    verifyPin(info, stamp);
    hash.update(JSON.stringify([relative, ...stamp]));
    if (
      relative &&
      relative !== '.git' &&
      !relative.startsWith('.git/') &&
      !validPath(relative)
    )
      conflict();
    if (info.isDirectory()) {
      const fd = openSync(path, READ_DIRECTORY);
      try {
        verifyPin(fstatSync(fd), stamp);
        const dir = checkedStream(repository, path, fd);
        const names: string[] = [];
        try {
          for (let child = dir.readSync(); child; child = dir.readSync()) {
            if (
              names.length + entries >= MAX_ENTRIES ||
              (!child.isFile() && !child.isDirectory())
            )
              conflict();
            names.push(child.name);
          }
        } finally {
          dir.closeSync();
        }
        for (const name of names.sort())
          visit(relative ? relative + '/' + name : name, depth + 1);
        if (fstatSync(fd).ctimeMs !== info.ctimeMs) conflict();
      } finally {
        closeSync(fd);
      }
      verifyPin(lstatSync(path), stamp);
      return;
    }
    if (
      relative.startsWith('.git/') &&
      !/^\.git\/(?:HEAD|index|config|COMMIT_EDITMSG|ORIG_HEAD|objects\/[a-f0-9]{2}\/[a-f0-9]{38}|logs\/HEAD|(?:logs\/)?refs\/heads\/[a-zA-Z0-9._/-]+|worktrees\/[a-zA-Z0-9_-]+\/(?:HEAD|commondir|gitdir|index|logs\/HEAD|ORIG_HEAD|COMMIT_EDITMSG))$/u.test(
        relative,
      )
    )
      conflict();
    total += info.size;
    if (total > MAX_BYTES) conflict();
    hash.update(sealedRead(path, info.size));
  }
  visit('', 0);
  const branch = verifyAuthority(repository, digest);
  return { branch, fingerprint: hash.digest('hex') };
}

export function projectCheckout(repository: string, digest: string) {
  try {
    return inspect(repository, digest);
  } catch {
    return conflict();
  }
}

export async function projectChanges(repository: string, digest: string) {
  const before = projectCheckout(repository, digest);
  try {
    const { stdout } = await execa(
      '/usr/bin/git',
      [
        '--no-pager',
        '--no-replace-objects',
        '--no-optional-locks',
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
        'status',
        '--porcelain=v1',
        '-z',
        '--ignore-submodules=all',
        '--untracked-files=all',
      ],
      {
        cwd: repository,
        env: {
          PATH: '/usr/bin:/bin',
          LANG: 'C',
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_OPTIONAL_LOCKS: '0',
          GIT_ALLOW_PROTOCOL: '',
          GIT_TERMINAL_PROMPT: '0',
        },
        extendEnv: false,
        stdin: 'ignore',
        timeout: 5000,
        maxBuffer: 64 * 1024,
        stripFinalNewline: false,
      },
    );
    const records = stdout.split('\0');
    if (
      records.pop() !== '' ||
      before.fingerprint !== projectCheckout(repository, digest).fingerprint
    )
      conflict();
    let changedFileCount = 0;
    for (let i = 0; i < records.length; i++) {
      const entry = records[i];
      if (entry.length < 4 || entry[2] !== ' ') conflict();
      if (/[RC]/u.test(entry.slice(0, 2)) && !records[++i]) conflict();
      changedFileCount++;
    }
    return { ...before, changedFileCount };
  } catch {
    return conflict();
  }
}
