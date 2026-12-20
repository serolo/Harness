import { randomUUID } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { lstat, open, readdir, realpath, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { AppError } from '../error';

const REGISTRY_NAME = 'retained-worktrees.json';
const MAX_REGISTRY_BYTES = 64 * 1024;
const MAX_LINK_BYTES = 4 * 1024;
const TEMPORARY_REGISTRY_NAME =
  /^retained-worktrees\.json\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.tmp$/u;
// Darwin's O_NOFOLLOW_ANY rejects symlinks in intermediate path components too.
const OPEN_WITHOUT_SYMLINKS =
  process.platform === 'darwin' ? 0x20000000 : constants.O_NOFOLLOW;

export interface WorktreeIdentity {
  device: string;
  inode: string;
  birthTime: string;
}

export interface RetainedWorktree {
  relativeName: string;
  branch: string;
  identity: WorktreeIdentity;
}

function unavailable(): AppError {
  return new AppError(
    'conflict',
    'synthetic retained worktree state is unavailable',
  );
}

function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw unavailable();
  }
  return value as Record<string, unknown>;
}

function readIdentity(value: unknown): WorktreeIdentity {
  const identity = record(value);
  const { device, inode, birthTime } = identity;
  if (
    Object.keys(identity).length !== 3 ||
    typeof device !== 'string' ||
    !/^\d{1,20}$/u.test(device) ||
    typeof inode !== 'string' ||
    !/^\d{1,20}$/u.test(inode) ||
    typeof birthTime !== 'string' ||
    !/^\d{1,20}$/u.test(birthTime)
  )
    throw unavailable();
  return { device, inode, birthTime };
}

function parseRegistry(value: unknown): Map<string, RetainedWorktree> {
  const header = record(value);
  if (Object.keys(header).length !== 2 || header.version !== 1)
    throw unavailable();
  const entries = new Map<string, RetainedWorktree>();
  for (const [id, raw] of Object.entries(record(header.worktrees))) {
    const entry = record(raw);
    const { relativeName, branch } = entry;
    if (
      id.length === 0 ||
      Buffer.byteLength(id) > 128 ||
      Object.keys(entry).length !== 3 ||
      typeof relativeName !== 'string' ||
      !/^[a-z0-9][a-z0-9-]{0,62}$/u.test(relativeName) ||
      typeof branch !== 'string' ||
      branch.length === 0 ||
      Buffer.byteLength(branch) > 256
    )
      throw unavailable();
    entries.set(id, {
      relativeName,
      branch,
      identity: readIdentity(entry.identity),
    });
  }
  return entries;
}

function identityOf(stat: BigIntStats): WorktreeIdentity {
  return {
    device: String(stat.dev),
    inode: String(stat.ino),
    birthTime: String(stat.birthtimeNs),
  };
}

export function sameWorktreeIdentity(
  left: WorktreeIdentity,
  right: WorktreeIdentity,
): boolean {
  return (
    left.device === right.device &&
    left.inode === right.inode &&
    left.birthTime === right.birthTime
  );
}

export async function pinWorktreeDirectory(
  path: string,
): Promise<WorktreeIdentity> {
  try {
    const stat = await lstat(path, { bigint: true });
    if (!stat.isDirectory() || (await realpath(path)) !== path)
      throw unavailable();
    return identityOf(stat);
  } catch {
    throw unavailable();
  }
}

async function readLinkFile(path: string): Promise<string> {
  const file = await open(
    path,
    constants.O_RDONLY | constants.O_NONBLOCK | OPEN_WITHOUT_SYMLINKS,
  );
  try {
    const stat = await file.stat();
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      (stat.mode & 0o022) !== 0 ||
      stat.size > MAX_LINK_BYTES
    )
      throw unavailable();
    const buffer = Buffer.alloc(MAX_LINK_BYTES + 1);
    let size = 0;
    while (size < buffer.length) {
      const result = await file.read(buffer, size, buffer.length - size, size);
      if (!result.bytesRead) break;
      size += result.bytesRead;
    }
    if (size !== stat.size) throw unavailable();
    return buffer.toString('utf8', 0, size);
  } finally {
    await file.close();
  }
}

export async function readSyntheticWorktreeLink(
  worktree: string,
  repository: string,
): Promise<void> {
  try {
    const dotGit = join(worktree, '.git');
    const pointer = await readLinkFile(dotGit);
    const target = /^gitdir: ([^\r\n]+)\n$/u.exec(pointer)?.[1];
    if (
      !target ||
      dirname(target) !== join(repository, '.git', 'worktrees') ||
      (await realpath(target)) !== target
    )
      throw unavailable();
    const [backlink, common] = await Promise.all([
      readLinkFile(join(target, 'gitdir')),
      readLinkFile(join(target, 'commondir')),
    ]);
    if (backlink !== `${dotGit}\n` || common !== '../..\n') throw unavailable();
  } catch {
    throw unavailable();
  }
}

class ProfileDirectory {
  constructor(
    readonly path: string,
    private readonly identity: WorktreeIdentity,
  ) {}

  async assertPinned(): Promise<void> {
    if (
      !sameWorktreeIdentity(
        this.identity,
        await pinWorktreeDirectory(this.path),
      )
    ) {
      throw unavailable();
    }
  }

  async cleanTemporaryFiles(): Promise<void> {
    await this.assertPinned();
    for (const name of await readdir(this.path)) {
      if (!TEMPORARY_REGISTRY_NAME.test(name)) continue;
      const path = join(this.path, name);
      const stat = await lstat(path, { bigint: true });
      if (!privateFile(stat)) throw unavailable();
      await this.assertPinned();
      await rm(path);
    }
  }
}

function privateFile(stat: BigIntStats): boolean {
  return (
    stat.isFile() &&
    stat.nlink === 1n &&
    (stat.mode & 0o077n) === 0n &&
    stat.uid === BigInt(process.getuid?.() ?? -1)
  );
}

async function readRegistry(
  profile: ProfileDirectory,
): Promise<Map<string, RetainedWorktree>> {
  const path = join(profile.path, REGISTRY_NAME);
  await profile.assertPinned();
  const file = await open(
    path,
    constants.O_RDONLY | constants.O_NONBLOCK | OPEN_WITHOUT_SYMLINKS,
  ).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw unavailable();
  });
  if (!file) return new Map();
  try {
    const stat = await file.stat({ bigint: true });
    if (!privateFile(stat) || stat.size > BigInt(MAX_REGISTRY_BYTES))
      throw unavailable();
    const bytes = Buffer.alloc(Number(stat.size) + 1);
    let size = 0;
    while (size < bytes.length) {
      const result = await file.read(bytes, size, bytes.length - size, size);
      if (!result.bytesRead) break;
      size += result.bytesRead;
    }
    await profile.assertPinned();
    if (size !== Number(stat.size)) throw unavailable();
    return parseRegistry(
      JSON.parse(bytes.toString('utf8', 0, size)) as unknown,
    );
  } catch {
    throw unavailable();
  } finally {
    await file.close();
  }
}

/** Stores the identity required to reopen an archived checkout. The DB owns lifecycle status. */
export class DevShellRetainedWorktrees {
  private constructor(
    private readonly profile: ProfileDirectory,
    private entries: Map<string, RetainedWorktree>,
  ) {}

  static async open(path: string): Promise<DevShellRetainedWorktrees> {
    const profile = new ProfileDirectory(
      path,
      await pinWorktreeDirectory(path),
    );
    const entries = await readRegistry(profile);
    await profile.cleanTemporaryFiles();
    return new DevShellRetainedWorktrees(profile, entries);
  }

  get(workspaceId: string): RetainedWorktree | undefined {
    return this.entries.get(workspaceId);
  }

  async keep(
    workspaceId: string,
    checkout: RetainedWorktree,
    retainedIds: ReadonlySet<string>,
  ): Promise<void> {
    // Drop records left by cancelled preparation and successful restores when writing the next record.
    const entries = new Map(
      [...this.entries].filter(([id]) => retainedIds.has(id)),
    );
    entries.set(workspaceId, checkout);
    const worktrees = Object.fromEntries(entries);
    const contents = `${JSON.stringify({ version: 1, worktrees })}\n`;
    if (Buffer.byteLength(contents) > MAX_REGISTRY_BYTES) throw unavailable();
    const path = join(this.profile.path, REGISTRY_NAME);
    const temporary = `${path}.${randomUUID()}.tmp`;
    await this.profile.assertPinned();
    const file = await open(
      temporary,
      constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_EXCL |
        OPEN_WITHOUT_SYMLINKS,
      0o600,
    );
    try {
      try {
        await file.writeFile(contents);
        await file.sync();
      } finally {
        await file.close();
      }
      await this.profile.assertPinned();
      await rename(temporary, path);
      await this.profile.assertPinned();
      this.entries = entries;
    } catch {
      await this.profile.assertPinned();
      await rm(temporary, { force: true });
      throw unavailable();
    }
  }
}
