import { createHash } from 'node:crypto';
import {
  copyFile,
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  unlink,
  type FileHandle,
} from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import BetterSqlite3 from 'better-sqlite3';
import { AppError } from '../error';
import { openCurrentSchemaReadOnly } from './openAtPath';

const DATABASE_FILE = 'app.db';
const OWNERSHIP_FILE = '.read-model-owner';
const DESTINATION_PREFIX = 'tauri-read-model-';

export const SNAPSHOT_AUXILIARY_FILES = [
  'root-directory.json',
  'settings.toml',
  join('secrets', 'read-model-fixture.enc'),
] as const;

const ALLOWED_SOURCE_FILES = new Set([
  DATABASE_FILE,
  `${DATABASE_FILE}-wal`,
  `${DATABASE_FILE}-shm`,
  ...SNAPSHOT_AUXILIARY_FILES,
]);
const ALLOWED_SOURCE_DIRECTORIES = new Set(['secrets']);

export interface ProfileOwnership {
  readonly ownerId: string;
  release(): Promise<void>;
}

export interface ProfileSourceIntegrity {
  readonly digests: Readonly<Record<string, string>>;
  readonly projectCount: number;
  readonly workspaceCount: number;
  readonly logicalDigest: string;
}

export interface ProfileSnapshot {
  readonly profileRoot: string;
  readonly databasePath: string;
  readonly sourceIntegrity: ProfileSourceIntegrity;
  release(): Promise<void>;
}

export interface CreateProfileSnapshotOptions {
  readonly sourceProfileRoot: string;
  readonly destinationParent: string;
  readonly ownerId: string;
  /** Spike-only synchronization hook used to prove close during online backup. */
  readonly beforeBackup?: () => Promise<void>;
}

function isConfined(parent: string, child: string): boolean {
  const fromParent = relative(parent, child);
  return (
    fromParent !== '' &&
    fromParent !== '..' &&
    !fromParent.startsWith(`..${sep}`) &&
    !isAbsolute(fromParent)
  );
}

async function canonicalDirectory(
  path: string,
  label: string,
): Promise<string> {
  if (!isAbsolute(path) || resolve(path) !== path) {
    throw new AppError('invalid_input', `${label} must be canonical.`);
  }
  try {
    const entry = await lstat(path);
    if (!entry.isDirectory() || entry.isSymbolicLink()) {
      throw new AppError('invalid_input', `${label} must be a directory.`);
    }
    return await realpath(path);
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('not_found', `${label} does not exist.`);
  }
}

async function assertPrivateDirectory(path: string): Promise<void> {
  const entry = await stat(path);
  if (process.platform !== 'win32' && (entry.mode & 0o077) !== 0) {
    throw new AppError('invalid_input', 'Destination parent must be private.');
  }
  if (
    process.getuid !== undefined &&
    process.platform !== 'win32' &&
    entry.uid !== process.getuid()
  ) {
    throw new AppError(
      'invalid_input',
      'Destination parent has another owner.',
    );
  }
}

async function listRelativeEntries(
  root: string,
  current = root,
): Promise<string[]> {
  const result: string[] = [];
  for (const entry of await readdir(current, { withFileTypes: true })) {
    const absolutePath = join(current, entry.name);
    const relativePath = relative(root, absolutePath);
    if (entry.isSymbolicLink()) {
      throw new AppError('invalid_input', 'Source profile contains a symlink.');
    }
    if (entry.isDirectory()) {
      result.push(`${relativePath}/`);
      result.push(...(await listRelativeEntries(root, absolutePath)));
    } else if (entry.isFile()) {
      result.push(relativePath);
    } else {
      throw new AppError(
        'invalid_input',
        'Source profile contains an unsupported artifact.',
      );
    }
  }
  return result.sort();
}

async function validateSourceProfile(sourceRoot: string): Promise<void> {
  const entries = await listRelativeEntries(sourceRoot);
  for (const entry of entries) {
    if (entry.endsWith('/')) {
      if (!ALLOWED_SOURCE_DIRECTORIES.has(entry.slice(0, -1))) {
        throw new AppError(
          'invalid_input',
          'Source profile contains an extra artifact.',
        );
      }
    } else if (!ALLOWED_SOURCE_FILES.has(entry)) {
      throw new AppError(
        'invalid_input',
        'Source profile contains an extra artifact.',
      );
    }
  }

  for (const required of [DATABASE_FILE, ...SNAPSHOT_AUXILIARY_FILES]) {
    if (!entries.includes(required)) {
      throw new AppError('invalid_input', 'Source profile is incomplete.');
    }
  }
}

async function digest(path: string): Promise<string> {
  return createHash('sha256')
    .update(await readFile(path))
    .digest('hex');
}

async function inspectSource(root: string): Promise<ProfileSourceIntegrity> {
  const digestFiles = [
    DATABASE_FILE,
    `${DATABASE_FILE}-wal`,
    ...SNAPSHOT_AUXILIARY_FILES,
  ];
  const digests: Record<string, string> = {};
  for (const file of digestFiles) {
    try {
      digests[file] = await digest(join(root, file));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  const sqlite = new BetterSqlite3(join(root, DATABASE_FILE), {
    readonly: true,
    fileMustExist: true,
  });
  try {
    const projectCount = sqlite
      .prepare('SELECT count(*) AS count FROM projects')
      .get() as { count: number };
    const workspaceCount = sqlite
      .prepare('SELECT count(*) AS count FROM workspaces')
      .get() as { count: number };
    const logicalRows = {
      projects: sqlite
        .prepare(
          'SELECT id, name, origin_url, default_branch, repo_path, created_at, directory_name, archived_at FROM projects ORDER BY id',
        )
        .all(),
      workspaces: sqlite
        .prepare(
          'SELECT id, project_id, name, branch, base_branch, worktree_path, status, source_kind, source_ref, harness, port, created_at, archived_at, pr_number, location, is_unread, is_pinned, jira_site, jira_issue_key, jira_issue_title, jira_issue_status, jira_attached_at, jira_refreshed_at FROM workspaces ORDER BY id',
        )
        .all(),
    };
    return {
      digests,
      projectCount: projectCount.count,
      workspaceCount: workspaceCount.count,
      logicalDigest: createHash('sha256')
        .update(JSON.stringify(logicalRows))
        .digest('hex'),
    };
  } finally {
    sqlite.close();
  }
}

function sameIntegrity(
  before: ProfileSourceIntegrity,
  after: ProfileSourceIntegrity,
): boolean {
  return (
    before.projectCount === after.projectCount &&
    before.workspaceCount === after.workspaceCount &&
    before.logicalDigest === after.logicalDigest &&
    JSON.stringify(before.digests) === JSON.stringify(after.digests)
  );
}

export async function acquireProfileOwnership(
  profileRoot: string,
  ownerId: string,
): Promise<ProfileOwnership> {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(ownerId)) {
    throw new AppError('invalid_input', 'Profile owner is invalid.');
  }
  const canonicalRoot = await canonicalDirectory(profileRoot, 'Profile root');
  const ownershipPath = join(canonicalRoot, OWNERSHIP_FILE);
  let handle: FileHandle | undefined;
  try {
    handle = await open(ownershipPath, 'wx', 0o600);
    await handle.writeFile(`${ownerId}\n`, 'utf8');
  } catch (error) {
    await handle?.close().catch(() => undefined);
    if (handle !== undefined) {
      await unlink(ownershipPath).catch(() => undefined);
    }
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new AppError('conflict', 'Profile copy is already owned.');
    }
    throw new AppError('io', 'Profile ownership could not be acquired.');
  }

  let released = false;
  return {
    ownerId,
    async release(): Promise<void> {
      if (released) return;
      released = true;
      await handle.close();
      try {
        await unlink(ownershipPath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    },
  };
}

export async function createProfileSnapshot(
  options: CreateProfileSnapshotOptions,
): Promise<ProfileSnapshot> {
  const sourceRoot = await canonicalDirectory(
    options.sourceProfileRoot,
    'Source profile root',
  );
  const destinationParent = await canonicalDirectory(
    options.destinationParent,
    'Destination parent',
  );
  await assertPrivateDirectory(destinationParent);
  if (
    sourceRoot === destinationParent ||
    isConfined(sourceRoot, destinationParent)
  ) {
    throw new AppError(
      'invalid_input',
      'Source and destination must be isolated.',
    );
  }
  await validateSourceProfile(sourceRoot);

  const readonlySource = openCurrentSchemaReadOnly(
    join(sourceRoot, DATABASE_FILE),
  );
  await readonlySource.destroy();
  const before = await inspectSource(sourceRoot);
  const profileRoot = await mkdtemp(
    join(destinationParent, DESTINATION_PREFIX),
  );
  await mkdir(join(profileRoot, 'secrets'), { mode: 0o700 });
  let ownership: ProfileOwnership | undefined;

  try {
    ownership = await acquireProfileOwnership(profileRoot, options.ownerId);
    await options.beforeBackup?.();
    const sourceSqlite = new BetterSqlite3(join(sourceRoot, DATABASE_FILE), {
      readonly: true,
      fileMustExist: true,
    });
    try {
      await sourceSqlite.backup(join(profileRoot, DATABASE_FILE));
    } finally {
      sourceSqlite.close();
    }
    await chmod(join(profileRoot, DATABASE_FILE), 0o600);
    for (const file of SNAPSHOT_AUXILIARY_FILES) {
      await copyFile(join(sourceRoot, file), join(profileRoot, file));
      await chmod(join(profileRoot, file), 0o600);
    }

    const destination = openCurrentSchemaReadOnly(
      join(profileRoot, DATABASE_FILE),
    );
    await destination.destroy();
    const after = await inspectSource(sourceRoot);
    if (!sameIntegrity(before, after)) {
      throw new AppError('io', 'Source profile changed during snapshot.');
    }

    let released = false;
    return {
      profileRoot,
      databasePath: join(profileRoot, DATABASE_FILE),
      sourceIntegrity: after,
      async release(): Promise<void> {
        if (released) return;
        released = true;
        await ownership?.release();
        if (!isConfined(destinationParent, profileRoot)) {
          throw new AppError(
            'invalid_input',
            'Snapshot cleanup escaped its owner root.',
          );
        }
        await rm(profileRoot, { recursive: true, force: true });
      },
    };
  } catch (error) {
    await ownership?.release().catch(() => undefined);
    if (isConfined(destinationParent, profileRoot)) {
      await rm(profileRoot, { recursive: true, force: true }).catch(
        () => undefined,
      );
    }
    if (error instanceof AppError) throw error;
    throw new AppError('io', 'Profile snapshot could not be created.');
  }
}
