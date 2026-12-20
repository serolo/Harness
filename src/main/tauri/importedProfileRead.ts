import { constants } from 'node:fs';
import {
  lstat,
  open,
  readFile,
  realpath,
  unlink,
  type FileHandle,
} from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';

import type { Project, Workspace } from '@shared/models';
import { sql } from 'kysely';

import { openCurrentSchemaReadOnly } from '../db/openAtPath';
import { ProjectsRepo } from '../db/repos/projects';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { AppError } from '../error';
import {
  createReadModelRoutes,
  READ_MODEL_ROUTE_CHANNELS,
  type ReadModelRouteChannel,
  type ReadModelRoutes,
} from '../ipc/readModelRoutes';
const IMPORTED_PROFILE_OWNER_MARKER = '.tauri-profile-owner';
export const IMPORTED_PROFILE_GUARD = '.tauri-profile-guard';

/** Stable Darwin inode. The kernel releases this exclusive lock on process exit. */
export async function lockImportedProfileGuard(
  root: string,
  existingOnly = false,
): Promise<FileHandle | undefined> {
  if (process.platform !== 'darwin') return undefined;
  // Darwin <sys/fcntl.h> O_EXLOCK. Node does not export this flag.
  const exclusiveLock = 0x20;
  let file: FileHandle | undefined;
  try {
    const path = join(root, IMPORTED_PROFILE_GUARD);
    file = await open(
      path,
      constants.O_RDWR |
        constants.O_NOFOLLOW |
        constants.O_NONBLOCK |
        exclusiveLock |
        (existingOnly ? 0 : constants.O_CREAT),
      0o600,
    );
    const stat = await file.stat();
    const entry = await lstat(path);
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.size !== 0 ||
      stat.uid !== process.getuid?.() ||
      (stat.mode & 0o777) !== 0o600 ||
      stat.dev !== entry.dev ||
      stat.ino !== entry.ino
    )
      throw new Error('guard');
    return file;
  } catch {
    await file?.close();
    throw new AppError(
      'conflict',
      'Imported profile ownership guard unavailable.',
    );
  }
}

export const IMPORTED_READ_ROUTES = READ_MODEL_ROUTE_CHANNELS;
export const IMPORTED_PROJECT_PATH = 'imported://profile/project';
export const IMPORTED_WORKSPACE_PATH = 'imported://profile/workspace';

export interface OpenImportedProfileReadOptions {
  readonly profileRoot: string;
  readonly ownershipRoot?: string;
  readonly generation: number;
  readonly requirePublishedGeneration?: true;
  readonly ownerToken?: string;
  readonly approvedRepositoryPath?: string;
}

export interface ImportedProfileReadSession {
  readonly routes: ReadModelRoutes;
  invoke(route: string, request: unknown): Promise<unknown>;
  authorizesRepositoryProject(projectId: string): Promise<boolean>;
  close(): Promise<void>;
}

function project(project: Project): Project {
  return { ...project, originUrl: '', repoPath: IMPORTED_PROJECT_PATH };
}

function projectWorkspace(workspace: Workspace): Workspace {
  return {
    ...workspace,
    jiraIssue: null,
    sourceRef: workspace.sourceKind === 'branch' ? workspace.branch : null,
    worktreePath:
      workspace.worktreePath === null ? null : IMPORTED_WORKSPACE_PATH,
  };
}

async function acquireReadOwnership(
  ownershipRoot: string,
  generation: number,
  ownerToken?: string,
): Promise<() => Promise<void>> {
  if (!Number.isSafeInteger(generation) || generation < 1) {
    throw new AppError(
      'invalid_input',
      'Imported profile generation is invalid.',
    );
  }
  const markerPath = join(ownershipRoot, IMPORTED_PROFILE_OWNER_MARKER);
  const marker = `${JSON.stringify({ version: 1, generation, ownerToken })}\n`;
  let handle: FileHandle | undefined;
  let ownedDevice: number | undefined;
  let ownedInode: number | undefined;
  try {
    handle = await open(markerPath, 'wx', 0o600);
    await handle.writeFile(marker, 'utf8');
    await handle.sync();
    const owned = await handle.stat();
    ownedDevice = owned.dev;
    ownedInode = owned.ino;
  } catch (error) {
    await handle?.close().catch(() => undefined);
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new AppError('conflict', 'Imported profile is already owned.');
    }
    throw new AppError('io', 'Imported profile ownership failed.');
  }
  let released = false;
  return async () => {
    if (released) return;
    const entry = await lstat(markerPath);
    if (
      !entry.isFile() ||
      entry.isSymbolicLink() ||
      entry.nlink !== 1 ||
      entry.dev !== ownedDevice ||
      entry.ino !== ownedInode ||
      (process.platform !== 'win32' && (entry.mode & 0o077) !== 0)
    ) {
      await handle?.close();
      throw new AppError('conflict', 'Imported profile ownership changed.');
    }
    if (
      entry.size !== Buffer.byteLength(marker) ||
      (await readFile(markerPath, 'utf8')) !== marker
    ) {
      await handle?.close().catch(() => undefined);
      throw new AppError('conflict', 'Imported profile ownership changed.');
    }
    const current = await lstat(markerPath);
    if (
      !current.isFile() ||
      current.isSymbolicLink() ||
      current.nlink !== 1 ||
      current.dev !== ownedDevice ||
      current.ino !== ownedInode
    ) {
      await handle?.close().catch(() => undefined);
      throw new AppError('conflict', 'Imported profile ownership changed.');
    }
    released = true;
    await handle?.close();
    await unlink(markerPath);
  };
}

async function privateProfileFile(
  path: string,
  maximum: number,
): Promise<void> {
  const entry = await lstat(path);
  if (
    !entry.isFile() ||
    entry.nlink !== 1 ||
    entry.size > maximum ||
    (entry.mode & 0o077) !== 0 ||
    entry.uid !== process.getuid?.()
  ) {
    throw new AppError('conflict', 'Imported profile file rejected.');
  }
}

async function readPrivateMetadata(path: string): Promise<unknown> {
  await privateProfileFile(path, 4096);
  const file = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await file.stat();
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      (stat.mode & 0o077) !== 0 ||
      stat.uid !== process.getuid?.()
    )
      throw new Error('metadata');
    const bytes = Buffer.alloc(4097);
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
    if (bytesRead > 4096 || bytesRead !== stat.size)
      throw new Error('metadata');
    return JSON.parse(bytes.subarray(0, bytesRead).toString('utf8')) as unknown;
  } finally {
    await file.close();
  }
}

async function assertPublishedGeneration(
  root: string,
  ownershipRoot: string,
): Promise<void> {
  const generations = join(ownershipRoot, 'generations');
  for (const directory of [ownershipRoot, generations, root]) {
    const entry = await lstat(directory);
    if (
      !entry.isDirectory() ||
      (entry.mode & 0o077) !== 0 ||
      entry.uid !== process.getuid?.() ||
      (await realpath(directory)) !== directory
    )
      throw new Error('directory');
  }
  const pointer = (await readPrivateMetadata(
    join(ownershipRoot, 'current.json'),
  )) as Record<string, unknown> | null;
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
  if (
    pointer === null ||
    Object.keys(pointer).length !== 3 ||
    pointer.version !== 1 ||
    typeof pointer.generation !== 'string' ||
    !uuid.test(pointer.generation) ||
    (pointer.previousGeneration !== null &&
      (typeof pointer.previousGeneration !== 'string' ||
        !uuid.test(pointer.previousGeneration) ||
        pointer.previousGeneration === pointer.generation)) ||
    join(generations, pointer.generation) !== root
  )
    throw new Error('pointer');
  const manifest = (await readPrivateMetadata(
    join(root, 'migration-manifest.json'),
  )) as Record<string, unknown> | null;
  if (
    manifest === null ||
    manifest.version !== 1 ||
    !Number.isSafeInteger(manifest.schemaVersion)
  )
    throw new Error('manifest');
  const dbPath = join(root, 'app.db');
  await privateProfileFile(dbPath, 2 * 1024 ** 3);
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const present = await lstat(`${dbPath}${suffix}`).then(
      () => true,
      (error: unknown) => {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
        throw error;
      },
    );
    if (present) throw new Error('DB artifact');
  }
  const db = await open(dbPath, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const header = Buffer.alloc(20);
    const { bytesRead } = await db.read(header, 0, header.length, 0);
    if (bytesRead !== header.length || header[18] !== 1 || header[19] !== 1)
      throw new Error('DB journal mode');
  } finally {
    await db.close();
  }
}

/** Open the imported copy with the exact four read-model routes and no other authority. */
export async function openImportedProfileReadSession(
  options: OpenImportedProfileReadOptions,
): Promise<ImportedProfileReadSession> {
  if (
    !isAbsolute(options.profileRoot) ||
    resolve(options.profileRoot) !== options.profileRoot
  ) {
    throw new AppError('invalid_input', 'Imported profile root is invalid.');
  }
  const entry = await lstat(options.profileRoot).catch(() => undefined);
  if (entry === undefined || !entry.isDirectory() || entry.isSymbolicLink()) {
    throw new AppError('not_found', 'Imported profile is unavailable.');
  }
  const ownershipRoot = options.ownershipRoot ?? options.profileRoot;
  if (!isAbsolute(ownershipRoot) || resolve(ownershipRoot) !== ownershipRoot) {
    throw new AppError(
      'invalid_input',
      'Imported profile ownership root is invalid.',
    );
  }
  const ownershipEntry = await lstat(ownershipRoot).catch(() => undefined);
  if (
    ownershipEntry === undefined ||
    !ownershipEntry.isDirectory() ||
    ownershipEntry.isSymbolicLink()
  ) {
    throw new AppError(
      'not_found',
      'Imported profile ownership root is unavailable.',
    );
  }
  const guard = await lockImportedProfileGuard(ownershipRoot);
  const release = await acquireReadOwnership(
    ownershipRoot,
    options.generation,
    options.ownerToken,
  ).catch(async (error: unknown) => {
    await guard?.close();
    throw error;
  });
  const releaseOwnership = async () => {
    try {
      await release();
    } finally {
      await guard?.close();
    }
  };
  let database;
  try {
    if (options.requirePublishedGeneration) {
      await assertPublishedGeneration(options.profileRoot, ownershipRoot).catch(
        () => {
          throw new AppError(
            'conflict',
            'Imported profile generation rejected.',
          );
        },
      );
    }
    database = openCurrentSchemaReadOnly(join(options.profileRoot, 'app.db'));
    // Initialize the Kysely driver so destroy closes the native handle even if
    // the only request during this session was a ping.
    await sql`SELECT 1`.execute(database);
  } catch (error) {
    await database?.destroy();
    await releaseOwnership();
    throw error;
  }
  const projects = new ProjectsRepo(database);
  const routes = createReadModelRoutes({
    ping: () => 'ok',
    projects,
    workspaces: new WorkspacesRepo(database),
    project,
    workspace: projectWorkspace,
  });
  const allowed = new Set<string>(IMPORTED_READ_ROUTES);
  const approvedRepositoryPath =
    options.generation === 1 ? options.approvedRepositoryPath : undefined;
  let closePromise: Promise<void> | undefined;
  return {
    routes,
    async invoke(route, request) {
      if (!allowed.has(route)) {
        throw new AppError(
          'conflict',
          'Capability unavailable for imported profiles.',
        );
      }
      const normalized =
        (route === 'app:ping' || route === 'project:list') && request === null
          ? undefined
          : request;
      return routes[route as ReadModelRouteChannel](normalized as never);
    },
    async authorizesRepositoryProject(projectId) {
      if (approvedRepositoryPath === undefined || closePromise !== undefined) {
        return false;
      }
      // This path is only an equality check. Rust owns all checkout access.
      const candidate = await projects.getById(projectId);
      return (
        closePromise === undefined &&
        candidate?.repoPath === approvedRepositoryPath
      );
    },
    close() {
      closePromise ??= (async () => {
        await database.destroy();
        await releaseOwnership();
      })();
      return closePromise;
    },
  };
}
