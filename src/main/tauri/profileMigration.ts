import { createHash, randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import {
  chmod,
  lstat,
  link,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  rmdir,
  stat,
  unlink,
  writeFile,
  type FileHandle,
} from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

import BetterSqlite3 from 'better-sqlite3';
import { parse as parseToml } from 'smol-toml';

import { AppError } from '../error';
import {
  getUserVersion,
  LATEST_SCHEMA_VERSION,
  runMigrations,
} from '../db/migrations';
import {
  IMPORTED_PROFILE_GUARD,
  lockImportedProfileGuard,
} from './importedProfileRead';

export const IMPORTED_PROFILE_DIRECTORY = 'generations';
export const IMPORTED_PROFILE_POINTER = 'current.json';
export const IMPORTED_PROFILE_OWNER_MARKER = '.tauri-profile-owner';

const DATABASE_FILE = 'app.db';
const MANIFEST_FILE = 'migration-manifest.json';
const REAUTHENTICATION_FILE = 'reauthentication.json';
const CANDIDATE_PREFIX = '.profile-v1.candidate-';
const ROLLBACK_POINTER = 'rollback.json';
const UUID_PATTERN = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const RECOVERED_PREFIX = '.recovered-';

function isRecoveredEntry(name: string): boolean {
  return new RegExp(`^\\.recovered-${UUID_PATTERN}$`, 'u').test(name);
}
const MAX_CONFIG_BYTES = 1024 * 1024;
const MAX_DATABASE_ARTIFACT_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_PROJECTS = 512;
const MAX_WORKSPACES = 2_048;
const MAX_INTEGRATIONS = 512;
const MAX_ENCODED_READ_BYTES = 1024 * 1024;

export type ProfileMigrationMode = 'dry-run' | 'apply' | 'rollback' | 'recover';

export interface ProfileMigrationLocations {
  readonly sourceProfileRoot: string;
  readonly destinationParent: string;
}

export interface ProfileMigrationOptions extends ProfileMigrationLocations {
  readonly mode?: ProfileMigrationMode;
  readonly ownerId?: string;
  readonly afterLeaseAcquired?: () => void;
  readonly beforeInjectedFault?: () => void;
  readonly faultAt?:
    | 'after-backup'
    | 'after-config'
    | 'after-validation'
    | 'before-publish'
    | 'after-generation-publish'
    | 'after-pointer-commit';
}

function injectFault(
  options: ProfileMigrationOptions,
  phase: NonNullable<ProfileMigrationOptions['faultAt']>,
): void {
  if (options.faultAt !== phase) return;
  options.beforeInjectedFault?.();
  throw failure('io', 'fault');
}

export interface ProfileMigrationResult {
  readonly status:
    'ready' | 'applied' | 'unchanged' | 'rolled-back' | 'recovered';
  readonly schemaVersion: number;
  readonly sourceSchemaVersion: number;
  readonly projectCount: number;
  readonly workspaceCount: number;
  readonly integrationCount: number;
  readonly preservedSettings: boolean;
  readonly preservedRootPreference: boolean;
  readonly credentials: 'reauthentication_required' | 'none';
}

interface SourceInspection extends ProfileMigrationResult {
  readonly databaseDigest: string;
  readonly walDigest: string;
  readonly settings: Buffer | undefined;
  readonly rootPreference: Buffer | undefined;
  readonly databaseDevice: number;
  readonly databaseInode: number;
}

interface MigrationManifest {
  readonly version: 1;
  readonly sourceSchemaVersion: number;
  readonly schemaVersion: number;
  readonly projectCount: number;
  readonly workspaceCount: number;
  readonly integrationCount: number;
  readonly preservedSettings: boolean;
  readonly preservedRootPreference: boolean;
  readonly credentials: 'reauthentication_required' | 'none';
}

interface ProfilePointer {
  readonly version: 1;
  readonly generation: string;
  readonly previousGeneration: string | null;
}

function failure(
  code: ConstructorParameters<typeof AppError>[0],
  category: string,
): AppError {
  return new AppError(code, 'Tauri profile migration failed.', { category });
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
  category: string,
): Promise<string> {
  if (!isAbsolute(path) || resolve(path) !== path)
    throw failure('invalid_input', category);
  try {
    const entry = await lstat(path);
    const canonical = await realpath(path);
    if (!entry.isDirectory() || entry.isSymbolicLink() || canonical !== path) {
      throw failure('invalid_input', category);
    }
    return canonical;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw failure('not_found', category);
  }
}

async function assertPrivateDirectory(path: string): Promise<void> {
  const entry = await stat(path);
  if (process.platform !== 'win32' && (entry.mode & 0o077) !== 0) {
    throw failure('invalid_input', 'destination-permissions');
  }
  if (
    process.getuid !== undefined &&
    process.platform !== 'win32' &&
    entry.uid !== process.getuid()
  ) {
    throw failure('invalid_input', 'destination-owner');
  }
}

async function regularFile(
  path: string,
  required: boolean,
): Promise<Buffer | undefined> {
  let handle: FileHandle | undefined;
  try {
    const entry = await lstat(path);
    if (!entry.isFile() || entry.isSymbolicLink() || entry.nlink !== 1) {
      throw failure('invalid_input', 'source-artifact');
    }
    if (entry.size > MAX_CONFIG_BYTES)
      throw failure('invalid_input', 'source-artifact-size');
    handle = await open(
      path,
      fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK,
    );
    const opened = await handle.stat();
    if (
      !opened.isFile() ||
      opened.nlink !== 1 ||
      opened.size !== entry.size ||
      opened.dev !== entry.dev ||
      opened.ino !== entry.ino
    ) {
      throw failure('invalid_input', 'source-artifact');
    }
    const bytes = Buffer.alloc(opened.size + 1);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    if (bytesRead !== opened.size) throw failure('conflict', 'source-changed');
    return bytes.subarray(0, bytesRead);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !required)
      return undefined;
    if (error instanceof AppError) throw error;
    throw failure(required ? 'not_found' : 'io', 'source-artifact');
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

function validateSettings(bytes: Buffer | undefined): boolean {
  if (bytes === undefined) return false;
  try {
    parseToml(bytes.toString('utf8'));
    return true;
  } catch {
    throw failure('invalid_input', 'settings-invalid');
  }
}

function validateRootPreference(bytes: Buffer | undefined): boolean {
  if (bytes === undefined) return false;
  try {
    const value: unknown = JSON.parse(bytes.toString('utf8'));
    const path = (value as { path?: unknown } | null)?.path;
    if (
      typeof value !== 'object' ||
      value === null ||
      Array.isArray(value) ||
      Object.keys(value).length !== 1 ||
      typeof path !== 'string' ||
      !isAbsolute(path) ||
      resolve(path) !== path
    ) {
      throw new Error('invalid');
    }
    return true;
  } catch {
    throw failure('invalid_input', 'root-preference-invalid');
  }
}

function scalarCount(database: BetterSqlite3.Database, table: string): number {
  return (
    database.prepare(`SELECT count(*) AS count FROM ${table}`).get() as {
      count: number;
    }
  ).count;
}

async function artifactDigest(path: string, copyTo?: string): Promise<string> {
  let handle: FileHandle | undefined;
  let output: FileHandle | undefined;
  try {
    const entry = await lstat(path);
    if (
      !entry.isFile() ||
      entry.isSymbolicLink() ||
      entry.nlink !== 1 ||
      entry.size > MAX_DATABASE_ARTIFACT_BYTES
    ) {
      throw failure('invalid_input', 'source-database');
    }
    handle = await open(
      path,
      fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK,
    );
    const opened = await handle.stat();
    if (
      !opened.isFile() ||
      opened.nlink !== 1 ||
      opened.size !== entry.size ||
      opened.dev !== entry.dev ||
      opened.ino !== entry.ino
    ) {
      throw failure('invalid_input', 'source-database');
    }
    const hash = createHash('sha256');
    if (copyTo !== undefined) output = await open(copyTo, 'wx', 0o600);
    const buffer = Buffer.allocUnsafe(64 * 1024);
    let position = 0;
    while (position < opened.size) {
      const { bytesRead } = await handle.read(
        buffer,
        0,
        Math.min(buffer.length, opened.size - position),
        position,
      );
      if (bytesRead === 0) break;
      hash.update(buffer.subarray(0, bytesRead));
      if (output !== undefined) {
        let written = 0;
        while (written < bytesRead) {
          const { bytesWritten } = await output.write(
            buffer,
            written,
            bytesRead - written,
            position + written,
          );
          if (bytesWritten === 0) throw failure('io', 'snapshot-write');
          written += bytesWritten;
        }
      }
      position += bytesRead;
    }
    const current = await lstat(path);
    if (
      position !== opened.size ||
      current.dev !== opened.dev ||
      current.ino !== opened.ino ||
      current.size !== opened.size ||
      current.mtimeMs !== opened.mtimeMs ||
      current.ctimeMs !== opened.ctimeMs
    ) {
      throw failure('conflict', 'source-changed');
    }
    return hash.digest('hex');
  } catch (error) {
    if (
      (error as NodeJS.ErrnoException).code === 'ENOENT' &&
      handle === undefined
    )
      return 'absent';
    throw error;
  } finally {
    await handle?.close().catch(() => undefined);
    await output?.close();
  }
}

async function assertNoRollbackJournal(databasePath: string): Promise<void> {
  try {
    await lstat(`${databasePath}-journal`);
    throw failure('conflict', 'source-rollback-journal');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

async function inspectSource(
  sourceRoot: string,
  scratch: string,
): Promise<SourceInspection> {
  const databasePath = join(sourceRoot, DATABASE_FILE);
  const entry = await lstat(databasePath).catch(() => undefined);
  if (
    entry === undefined ||
    !entry.isFile() ||
    entry.isSymbolicLink() ||
    entry.nlink !== 1
  ) {
    throw failure('invalid_input', 'source-database');
  }
  const settings = await regularFile(join(sourceRoot, 'settings.toml'), false);
  const rootPreference = await regularFile(
    join(sourceRoot, 'root-directory.json'),
    false,
  );
  await assertNoRollbackJournal(databasePath);
  const detached = join(scratch, DATABASE_FILE);
  // SQLite can create or update WAL shared-memory files even on readonly opens.
  // Give it only a verified, private copy of the main file and committed WAL bytes.
  const databaseDigest = await artifactDigest(databasePath, detached);
  const walDigest = await artifactDigest(
    `${databasePath}-wal`,
    `${detached}-wal`,
  );
  if (
    databaseDigest === 'absent' ||
    databaseDigest !== (await artifactDigest(databasePath)) ||
    walDigest !== (await artifactDigest(`${databasePath}-wal`))
  ) {
    throw failure('conflict', 'source-changed');
  }
  await assertNoRollbackJournal(databasePath);
  const database = new BetterSqlite3(detached, {
    readonly: false,
    fileMustExist: true,
  });
  try {
    const sourceSchemaVersion = getUserVersion(database);
    if (sourceSchemaVersion > LATEST_SCHEMA_VERSION)
      throw failure('conflict', 'schema-newer');
    if (
      sourceSchemaVersion < 1 ||
      database.pragma('quick_check', { simple: true }) !== 'ok' ||
      (database.pragma('foreign_key_check') as unknown[]).length !== 0
    ) {
      throw failure('db', 'candidate-integrity');
    }
    const integrationCount =
      sourceSchemaVersion >= 6 ? scalarCount(database, 'integrations') : 0;
    const projectCount = scalarCount(database, 'projects');
    const workspaceCount = scalarCount(database, 'workspaces');
    if (sourceSchemaVersion === LATEST_SCHEMA_VERSION)
      assertReadCapacity(database);
    return {
      status: 'ready',
      sourceSchemaVersion,
      schemaVersion: LATEST_SCHEMA_VERSION,
      projectCount,
      workspaceCount,
      integrationCount,
      preservedSettings: validateSettings(settings),
      preservedRootPreference: validateRootPreference(rootPreference),
      credentials: integrationCount > 0 ? 'reauthentication_required' : 'none',
      databaseDigest,
      walDigest,
      settings,
      rootPreference,
      databaseDevice: entry.dev,
      databaseInode: entry.ino,
    };
  } finally {
    database.close();
  }
}

function assertCapacity(value: SourceInspection): void {
  if (
    value.projectCount > MAX_PROJECTS ||
    value.workspaceCount > MAX_WORKSPACES ||
    value.integrationCount > MAX_INTEGRATIONS
  ) {
    throw failure('conflict', 'profile-capacity');
  }
}

function toManifest(value: SourceInspection): MigrationManifest {
  return {
    version: 1,
    sourceSchemaVersion: value.sourceSchemaVersion,
    schemaVersion: value.schemaVersion,
    projectCount: value.projectCount,
    workspaceCount: value.workspaceCount,
    integrationCount: value.integrationCount,
    preservedSettings: value.preservedSettings,
    preservedRootPreference: value.preservedRootPreference,
    credentials: value.credentials,
  };
}

function publicResult(
  status: ProfileMigrationResult['status'],
  value: SourceInspection | MigrationManifest,
): ProfileMigrationResult {
  return {
    status,
    schemaVersion: value.schemaVersion,
    sourceSchemaVersion: value.sourceSchemaVersion,
    projectCount: value.projectCount,
    workspaceCount: value.workspaceCount,
    integrationCount: value.integrationCount,
    preservedSettings: value.preservedSettings,
    preservedRootPreference: value.preservedRootPreference,
    credentials: value.credentials,
  };
}

async function syncPath(path: string): Promise<void> {
  const handle = await open(path, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function acquireLease(
  parent: string,
  ownerId: string,
): Promise<{ check(): Promise<void>; release(): Promise<void> }> {
  if (!/^[A-Za-z0-9_-]{1,128}$/u.test(ownerId))
    throw failure('invalid_input', 'owner');
  const marker = join(parent, IMPORTED_PROFILE_OWNER_MARKER);
  const markerBytes = `${JSON.stringify({ version: 1, ownerId })}\n`;
  let handle: FileHandle | undefined;
  let ownedDevice: number | undefined;
  let ownedInode: number | undefined;
  const guard = await lockImportedProfileGuard(parent).catch(() => {
    throw failure('conflict', 'migration-owned');
  });
  try {
    handle = await open(marker, 'wx', 0o600);
    await handle.writeFile(markerBytes, 'utf8');
    await handle.sync();
    const owned = await handle.stat();
    ownedDevice = owned.dev;
    ownedInode = owned.ino;
  } catch (error) {
    await handle?.close().catch(() => undefined);
    await guard?.close();
    if ((error as NodeJS.ErrnoException).code === 'EEXIST')
      throw failure('conflict', 'migration-owned');
    throw failure('io', 'migration-owner');
  }
  const check = async () => {
    const entry = await lstat(marker).catch(() => undefined);
    if (
      entry === undefined ||
      !entry.isFile() ||
      entry.isSymbolicLink() ||
      entry.nlink !== 1 ||
      entry.dev !== ownedDevice ||
      entry.ino !== ownedInode ||
      entry.size !== Buffer.byteLength(markerBytes) ||
      (process.platform !== 'win32' && (entry.mode & 0o077) !== 0) ||
      (await readFile(marker, 'utf8')) !== markerBytes
    ) {
      throw failure('conflict', 'migration-owner-changed');
    }
    const current = await lstat(marker);
    if (current.dev !== ownedDevice || current.ino !== ownedInode) {
      throw failure('conflict', 'migration-owner-changed');
    }
  };
  return {
    check,
    async release() {
      try {
        await check();
        await unlink(marker);
      } finally {
        await handle?.close();
        await guard?.close();
      }
    },
  };
}

async function readManifest(
  profileRoot: string,
): Promise<MigrationManifest | undefined> {
  try {
    await lstat(profileRoot);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw failure('conflict', 'destination-unknown');
  }
  try {
    const root = await canonicalDirectory(profileRoot, 'destination-profile');
    const bytes = await regularFile(join(root, MANIFEST_FILE), true);
    const manifest = JSON.parse(
      bytes?.toString('utf8') ?? 'null',
    ) as MigrationManifest;
    if (
      typeof manifest !== 'object' ||
      manifest === null ||
      Object.keys(manifest).length !== 9 ||
      ![
        'version',
        'sourceSchemaVersion',
        'schemaVersion',
        'projectCount',
        'workspaceCount',
        'integrationCount',
        'preservedSettings',
        'preservedRootPreference',
        'credentials',
      ].every((key) => Object.hasOwn(manifest, key)) ||
      manifest.version !== 1 ||
      ![
        manifest.sourceSchemaVersion,
        manifest.schemaVersion,
        manifest.projectCount,
        manifest.workspaceCount,
        manifest.integrationCount,
      ].every((value) => Number.isSafeInteger(value) && value >= 0) ||
      typeof manifest.preservedSettings !== 'boolean' ||
      typeof manifest.preservedRootPreference !== 'boolean' ||
      !['reauthentication_required', 'none'].includes(manifest.credentials)
    ) {
      throw new Error('invalid');
    }
    return manifest;
  } catch {
    throw failure('conflict', 'destination-unknown');
  }
}

async function validateCandidate(
  candidateRoot: string,
  source: SourceInspection,
): Promise<void> {
  const databasePath = join(candidateRoot, DATABASE_FILE);
  const database = new BetterSqlite3(databasePath);
  try {
    runMigrations(database);
    if (
      database.pragma('quick_check', { simple: true }) !== 'ok' ||
      (database.pragma('foreign_key_check') as unknown[]).length !== 0 ||
      getUserVersion(database) !== LATEST_SCHEMA_VERSION
    ) {
      throw failure('db', 'candidate-integrity');
    }
    if (
      scalarCount(database, 'projects') !== source.projectCount ||
      scalarCount(database, 'workspaces') !== source.workspaceCount ||
      scalarCount(database, 'integrations') !== source.integrationCount
    ) {
      throw failure('db', 'candidate-parity');
    }
    assertReadCapacity(database);
    database.pragma('wal_checkpoint(TRUNCATE)');
    if (
      database.pragma('journal_mode = DELETE', { simple: true }) !== 'delete'
    ) {
      throw failure('db', 'candidate-journal-mode');
    }
  } finally {
    database.close();
  }
  await chmod(databasePath, 0o600);
}

function assertReadCapacity(database: BetterSqlite3.Database): void {
  const projectFields = { id: 128, name: 512, default_branch: 512 };
  const workspaceFields = {
    project_id: 128,
    id: 128,
    name: 512,
    branch: 512,
    base_branch: 512,
  };
  const responseBytes = new Map<string, number>();
  const inspect = (
    table: 'projects' | 'workspaces',
    fields: Record<string, number>,
    invalidMetadata: string,
  ) => {
    // Reject oversized SQLite values before materializing them in JavaScript.
    const invalidText = Object.entries(fields)
      .map(
        ([field, max]) =>
          `(typeof(${field}) <> 'text' OR length(CAST(${field} AS BLOB)) NOT BETWEEN 1 AND ${max})`,
      )
      .join(' OR ');
    if (
      database
        .prepare(
          `SELECT 1 FROM ${table} WHERE ${invalidText} OR (${invalidMetadata}) LIMIT 1`,
        )
        .get()
    ) {
      throw failure('conflict', 'profile-read-shape');
    }
    const rows = database
      .prepare(`SELECT ${Object.keys(fields).join(', ')} FROM ${table}`)
      .raw()
      .iterate() as Iterable<string[]>;
    for (const values of rows) {
      if (
        values.some((value) => value.trim() !== value || /\p{Cc}/u.test(value))
      ) {
        throw failure('conflict', 'profile-read-shape');
      }
      const group = table === 'projects' ? '' : values[0]!;
      // Reserve space for the authenticated envelope, other DTO fields, and duplicate branch ref.
      const total =
        (responseBytes.get(group) ?? 1024) +
        512 +
        2 * Buffer.byteLength(JSON.stringify(values));
      if (total > MAX_ENCODED_READ_BYTES)
        throw failure('conflict', 'profile-capacity');
      responseBytes.set(group, total);
    }
  };
  const boundedRawColumns = (columns: string[]) =>
    columns
      .map(
        (column) =>
          `(${column} IS NOT NULL AND (typeof(${column}) <> 'text' OR length(CAST(${column} AS BLOB)) > 4096))`,
      )
      .join(' OR ');
  const invalidCreatedAt =
    "typeof(created_at) <> 'integer' OR created_at NOT BETWEEN 0 AND 9007199254740991";
  inspect(
    'projects',
    projectFields,
    `${invalidCreatedAt} OR ${boundedRawColumns(['origin_url', 'repo_path', 'directory_name'])}`,
  );
  inspect(
    'workspaces',
    workspaceFields,
    `
    ${invalidCreatedAt}
    OR (archived_at IS NOT NULL AND (typeof(archived_at) <> 'integer' OR archived_at NOT BETWEEN 0 AND 9007199254740991))
    OR status IS NULL OR status NOT IN ('idle', 'working', 'needs_attention', 'running', 'archived')
    OR harness IS NULL OR harness NOT IN ('claude_code', 'codex', 'cursor')
    OR location IS NULL OR location NOT IN ('worktree', 'project')
    OR (port IS NOT NULL AND (typeof(port) <> 'integer' OR port NOT BETWEEN 1 AND 65535))
    OR (pr_number IS NOT NULL AND (typeof(pr_number) <> 'integer' OR pr_number NOT BETWEEN 1 AND 9007199254740991))
    OR (source_kind IS NOT NULL AND source_kind NOT IN ('none', 'branch', 'pr', 'github_issue', 'linear_issue', 'jira_issue'))
    OR ${boundedRawColumns(['worktree_path', 'source_ref', 'jira_site', 'jira_issue_key', 'jira_issue_title', 'jira_issue_status'])}
  `,
  );
}

async function copyConfiguration(
  candidateRoot: string,
  source: SourceInspection,
): Promise<void> {
  if (!source.preservedSettings && !source.preservedRootPreference) return;
  const preserved = join(candidateRoot, 'preserved-electron');
  await mkdir(preserved, { mode: 0o700 });
  if (source.settings !== undefined) {
    const path = join(preserved, 'settings.toml');
    await writeFile(path, source.settings, {
      mode: 0o600,
      flag: 'wx',
    });
    await syncPath(path);
  }
  if (source.rootPreference !== undefined) {
    const path = join(preserved, 'root-directory.json');
    await writeFile(path, source.rootPreference, { mode: 0o600, flag: 'wx' });
    await syncPath(path);
  }
  await syncPath(preserved);
}

async function writeMetadata(
  candidateRoot: string,
  source: SourceInspection,
): Promise<void> {
  const manifestPath = join(candidateRoot, MANIFEST_FILE);
  const reauthPath = join(candidateRoot, REAUTHENTICATION_FILE);
  await writeFile(manifestPath, `${JSON.stringify(toManifest(source))}\n`, {
    mode: 0o600,
    flag: 'wx',
  });
  await writeFile(
    reauthPath,
    `${JSON.stringify({ version: 1, state: source.credentials, integrationCount: source.integrationCount })}\n`,
    { mode: 0o600, flag: 'wx' },
  );
  await Promise.all([
    syncPath(manifestPath),
    syncPath(reauthPath),
    syncPath(join(candidateRoot, DATABASE_FILE)),
  ]);
  await syncPath(candidateRoot);
}

async function equivalentGeneration(
  currentRoot: string,
  candidateRoot: string,
): Promise<boolean> {
  const [currentManifest, candidateManifest] = await Promise.all([
    readManifest(currentRoot),
    readManifest(candidateRoot),
  ]);
  if (
    currentManifest === undefined ||
    candidateManifest === undefined ||
    JSON.stringify(currentManifest) !== JSON.stringify(candidateManifest)
  ) {
    return false;
  }
  const [currentDatabase, candidateDatabase] = await Promise.all([
    artifactDigest(join(currentRoot, DATABASE_FILE)),
    artifactDigest(join(candidateRoot, DATABASE_FILE)),
  ]);
  if (currentDatabase !== candidateDatabase) return false;
  for (const name of ['settings.toml', 'root-directory.json']) {
    const [current, candidate] = await Promise.all([
      regularFile(join(currentRoot, 'preserved-electron', name), false),
      regularFile(join(candidateRoot, 'preserved-electron', name), false),
    ]);
    if (
      (current === undefined) !== (candidate === undefined) ||
      (current !== undefined &&
        candidate !== undefined &&
        !current.equals(candidate))
    ) {
      return false;
    }
  }
  return true;
}

async function assertSourceDatabaseIdentity(
  sourceRoot: string,
  source: SourceInspection,
): Promise<void> {
  const entry = await lstat(join(sourceRoot, DATABASE_FILE));
  if (
    !entry.isFile() ||
    entry.isSymbolicLink() ||
    entry.nlink !== 1 ||
    entry.dev !== source.databaseDevice ||
    entry.ino !== source.databaseInode
  ) {
    throw failure('conflict', 'source-changed');
  }
}

function assertPointer(value: unknown): ProfilePointer {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    Object.keys(value).length !== 3 ||
    (value as { version?: unknown }).version !== 1 ||
    typeof (value as { generation?: unknown }).generation !== 'string' ||
    !/^[a-f0-9-]{36}$/u.test((value as { generation: string }).generation) ||
    ((value as { previousGeneration?: unknown }).previousGeneration !== null &&
      (typeof (value as { previousGeneration?: unknown }).previousGeneration !==
        'string' ||
        !/^[a-f0-9-]{36}$/u.test(
          (value as { previousGeneration: string }).previousGeneration,
        )))
  ) {
    throw failure('conflict', 'destination-unknown');
  }
  return value as ProfilePointer;
}

async function readPointer(
  parent: string,
): Promise<ProfilePointer | undefined> {
  return readNamedPointer(parent, IMPORTED_PROFILE_POINTER);
}

async function readNamedPointer(
  parent: string,
  name: string,
): Promise<ProfilePointer | undefined> {
  const path = join(parent, name);
  try {
    const bytes = await regularFile(path, false);
    return bytes === undefined
      ? undefined
      : assertPointer(JSON.parse(bytes.toString('utf8')));
  } catch {
    throw failure('conflict', 'destination-unknown');
  }
}

function generationRoot(parent: string, generation: string): string {
  return join(parent, IMPORTED_PROFILE_DIRECTORY, generation);
}

async function writePointer(
  parent: string,
  name: string,
  pointer: ProfilePointer,
  options: { noReplace?: boolean; onCommit?: () => void } = {},
): Promise<void> {
  const target = join(parent, name);
  const temporary = join(parent, `.${name}.${randomUUID()}`);
  await writeFile(temporary, `${JSON.stringify(pointer)}\n`, {
    mode: 0o600,
    flag: 'wx',
  });
  try {
    await syncPath(temporary);
    if (options.noReplace) {
      await link(temporary, target);
    } else {
      await rename(temporary, target);
    }
    options.onCommit?.();
    if (options.noReplace) await unlink(temporary);
    await syncPath(parent);
  } finally {
    await unlink(temporary).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
}

export async function resolveImportedProfileRoot(
  destinationParent: string,
): Promise<string> {
  const parent = await canonicalDirectory(
    destinationParent,
    'destination-parent',
  );
  const pointer = await readPointer(parent);
  if (pointer === undefined) throw failure('not_found', 'destination-missing');
  const root = generationRoot(parent, pointer.generation);
  await readManifest(root);
  return canonicalDirectory(root, 'destination-profile');
}

async function publish(
  parent: string,
  candidate: string,
  source: SourceInspection,
  options: ProfileMigrationOptions,
): Promise<ProfileMigrationResult> {
  const pointer = await readPointer(parent);
  let current: MigrationManifest | undefined;
  if (pointer === undefined) {
    const entries = await readdir(parent);
    if (
      entries.some(
        (entry) =>
          entry !== IMPORTED_PROFILE_OWNER_MARKER &&
          entry !== IMPORTED_PROFILE_GUARD &&
          !isRecoveredEntry(entry) &&
          join(parent, entry) !== candidate,
      )
    ) {
      throw failure('conflict', 'destination-unknown');
    }
    try {
      await lstat(join(parent, IMPORTED_PROFILE_DIRECTORY));
      throw failure('conflict', 'destination-unknown');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  } else {
    current = await readManifest(generationRoot(parent, pointer.generation));
    if (current === undefined) throw failure('conflict', 'destination-unknown');
  }
  if (
    pointer !== undefined &&
    (await equivalentGeneration(
      generationRoot(parent, pointer.generation),
      candidate,
    ))
  ) {
    await rm(candidate, { recursive: true, force: true });
    if (current === undefined) throw failure('conflict', 'destination-unknown');
    return publicResult('unchanged', current);
  }
  if (pointer?.previousGeneration !== null && pointer !== undefined) {
    throw failure('conflict', 'previous-generation-exists');
  }
  const generations = join(parent, IMPORTED_PROFILE_DIRECTORY);
  if (pointer === undefined) await mkdir(generations, { mode: 0o700 });
  await canonicalDirectory(generations, 'destination-generations');
  await assertPrivateDirectory(generations);
  const generation = randomUUID();
  const published = generationRoot(parent, generation);
  let created = false;
  let committed = false;
  try {
    await mkdir(published, { mode: 0o700 });
    created = true;
    for (const name of await readdir(candidate)) {
      await rename(join(candidate, name), join(published, name));
    }
    await syncPath(published);
    await syncPath(generations);
    await syncPath(parent);
    injectFault(options, 'after-generation-publish');
    await writePointer(
      parent,
      IMPORTED_PROFILE_POINTER,
      {
        version: 1,
        generation,
        previousGeneration: pointer?.generation ?? null,
      },
      {
        noReplace: pointer === undefined,
        onCommit() {
          committed = true;
          injectFault(options, 'after-pointer-commit');
        },
      },
    );
  } catch (error) {
    if (created && !committed) {
      await rm(published, { recursive: true, force: true });
      await syncPath(generations);
    }
    if (!committed && pointer === undefined) {
      await rmdir(generations);
      await syncPath(parent);
    }
    if (error instanceof AppError) throw error;
    throw failure('io', 'publish');
  }
  return publicResult('applied', source);
}

async function rollback(parent: string): Promise<ProfileMigrationResult> {
  const pointer = await readPointer(parent);
  const previousRollback = await readNamedPointer(parent, ROLLBACK_POINTER);
  if (pointer === undefined) {
    if (previousRollback === undefined)
      throw failure('not_found', 'destination-missing');
    const quarantined = await readManifest(
      generationRoot(parent, previousRollback.generation),
    );
    if (quarantined === undefined)
      throw failure('conflict', 'destination-unknown');
    return publicResult('rolled-back', quarantined);
  }
  const current = await readManifest(
    generationRoot(parent, pointer.generation),
  );
  if (current === undefined) throw failure('conflict', 'destination-unknown');
  if (
    previousRollback?.previousGeneration !== null &&
    previousRollback?.previousGeneration === pointer.generation
  ) {
    return publicResult('rolled-back', current);
  }
  await writePointer(parent, ROLLBACK_POINTER, pointer);
  let prior: MigrationManifest | undefined;
  if (pointer.previousGeneration === null) {
    await unlink(join(parent, IMPORTED_PROFILE_POINTER));
    await syncPath(parent);
  } else {
    prior = await readManifest(
      generationRoot(parent, pointer.previousGeneration),
    );
    if (prior === undefined) throw failure('conflict', 'destination-unknown');
    await writePointer(parent, IMPORTED_PROFILE_POINTER, {
      version: 1,
      generation: pointer.previousGeneration,
      previousGeneration: null,
    });
  }
  return publicResult('rolled-back', prior ?? current);
}

/** Recover only known rehearsal artifacts while the Darwin kernel proves exclusive access. */
async function recoverProfile(parent: string): Promise<ProfileMigrationResult> {
  const guard = await lockImportedProfileGuard(parent, true).catch(() => {
    throw failure('conflict', 'recovery-ownership');
  });
  if (guard === undefined) throw failure('conflict', 'unsupported-platform');
  try {
    const entries = await readdir(parent);
    const marker = join(parent, IMPORTED_PROFILE_OWNER_MARKER);
    const owner = await regularFile(marker, false);
    if (owner !== undefined && owner.length !== 0) {
      const value = JSON.parse(owner.toString('utf8')) as Record<
        string,
        unknown
      > | null;
      const keys = value === null ? [] : Object.keys(value);
      const migration =
        keys.length === 2 &&
        typeof value?.ownerId === 'string' &&
        /^[A-Za-z0-9_-]{1,128}$/u.test(value.ownerId);
      const reader =
        keys.length === 3 &&
        Number.isSafeInteger(value?.generation) &&
        typeof value?.ownerToken === 'string' &&
        /^[A-Za-z0-9+/]{22}==$/u.test(value.ownerToken);
      if (value?.version !== 1 || !(migration || reader))
        throw failure('conflict', 'recovery-ownership');
    }
    const currentPath = join(parent, IMPORTED_PROFILE_POINTER);
    const currentEntry = await lstat(currentPath).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      },
    );
    let linkedTemporary: string | undefined;
    let current: ProfilePointer | undefined;
    if (currentEntry?.nlink === 2) {
      const pointerTemp = new RegExp(
        `^\\.current\\.json\\.${UUID_PATTERN}$`,
        'u',
      );
      const matches = [];
      for (const name of entries.filter((entry) => pointerTemp.test(entry))) {
        const path = join(parent, name);
        const entry = await lstat(path);
        if (
          entry.isFile() &&
          entry.dev === currentEntry.dev &&
          entry.ino === currentEntry.ino
        )
          matches.push(path);
      }
      if (
        !currentEntry.isFile() ||
        currentEntry.uid !== process.getuid?.() ||
        currentEntry.size > 4096 ||
        (currentEntry.mode & 0o077) !== 0 ||
        matches.length !== 1
      )
        throw failure('conflict', 'recovery-pointer');
      linkedTemporary = matches[0];
      current = assertPointer(JSON.parse(await readFile(currentPath, 'utf8')));
    } else {
      current = await readPointer(parent);
    }
    if (currentEntry !== undefined && current === undefined)
      throw failure('conflict', 'recovery-pointer');
    const rolledBack = await readNamedPointer(parent, ROLLBACK_POINTER);
    const retained = new Set(
      [
        current?.generation,
        current?.previousGeneration,
        rolledBack?.generation,
        rolledBack?.previousGeneration,
      ].filter((name): name is string => typeof name === 'string'),
    );
    let currentManifest: MigrationManifest | undefined;
    for (const name of retained) {
      const manifest = await readManifest(generationRoot(parent, name));
      if (manifest === undefined)
        throw failure('conflict', 'recovery-generation');
      if (current?.generation === name) currentManifest = manifest;
    }

    const quarantine: string[] = [];
    const ownedCandidate = new RegExp(
      `^\\.profile-v1\\.candidate-${UUID_PATTERN}$`,
      'u',
    );
    const ownedTempPointer = new RegExp(
      `^\\.(?:current|rollback)\\.json\\.${UUID_PATTERN}$`,
      'u',
    );
    const generations = join(parent, IMPORTED_PROFILE_DIRECTORY);
    for (const entry of entries) {
      if (
        [
          IMPORTED_PROFILE_GUARD,
          IMPORTED_PROFILE_OWNER_MARKER,
          IMPORTED_PROFILE_POINTER,
          ROLLBACK_POINTER,
          IMPORTED_PROFILE_DIRECTORY,
        ].includes(entry) ||
        isRecoveredEntry(entry)
      )
        continue;
      const path = join(parent, entry);
      if (path === linkedTemporary) continue;
      if (ownedCandidate.test(entry)) {
        await assertPrivateDirectory(
          await canonicalDirectory(path, 'recovery-candidate'),
        );
      } else if (ownedTempPointer.test(entry)) {
        await readNamedPointer(parent, entry);
      } else {
        throw failure('conflict', 'destination-unknown');
      }
      quarantine.push(path);
    }
    if (entries.includes(IMPORTED_PROFILE_DIRECTORY)) {
      await assertPrivateDirectory(
        await canonicalDirectory(generations, 'recovery-generations'),
      );
      for (const name of await readdir(generations)) {
        if (retained.has(name)) continue;
        const path = generationRoot(parent, name);
        const allowed = [
          'app.db',
          MANIFEST_FILE,
          REAUTHENTICATION_FILE,
          'preserved-electron',
        ];
        if (!new RegExp(`^${UUID_PATTERN}$`, 'u').test(name))
          throw failure('conflict', 'recovery-generation');
        await assertPrivateDirectory(
          await canonicalDirectory(path, 'recovery-generation'),
        );
        if ((await readdir(path)).some((entry) => !allowed.includes(entry)))
          throw failure('conflict', 'recovery-generation');
        quarantine.push(path);
      }
    }
    if (quarantine.length > 16) throw failure('conflict', 'recovery-capacity');
    if (linkedTemporary !== undefined) await unlink(linkedTemporary);
    for (const path of quarantine) {
      const destination = join(parent, `${RECOVERED_PREFIX}${randomUUID()}`);
      await mkdir(destination, { mode: 0o700 });
      await rename(path, join(destination, 'artifact'));
      await syncPath(destination);
    }
    if (entries.includes(IMPORTED_PROFILE_DIRECTORY)) {
      if (retained.size === 0) await rmdir(generations);
      else await syncPath(generations);
    }
    if (owner !== undefined) await unlink(marker);
    await syncPath(parent);
    return publicResult(
      'recovered',
      currentManifest ?? {
        version: 1,
        schemaVersion: LATEST_SCHEMA_VERSION,
        sourceSchemaVersion: 0,
        projectCount: 0,
        workspaceCount: 0,
        integrationCount: 0,
        preservedSettings: false,
        preservedRootPreference: false,
        credentials: 'none',
      },
    );
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw failure('conflict', 'recovery-state');
  } finally {
    await guard.close();
  }
}

/** Resolve the only live profile locations accepted by the public macOS CLI. */
export function resolveMacProfileMigrationLocations(
  platform = process.platform,
  home = userInfo().homedir,
): ProfileMigrationLocations {
  if (platform !== 'darwin') throw failure('conflict', 'unsupported-platform');
  const support = join(home, 'Library', 'Application Support');
  return {
    sourceProfileRoot: join(support, 'Harness'),
    destinationParent: join(support, 'Harness Tauri Migration Rehearsal'),
  };
}

/** Copy-only coordinator. Injected roots are a test seam; the public CLI always uses fixed roots. */
export async function runProfileMigration(
  options: ProfileMigrationOptions,
): Promise<ProfileMigrationResult> {
  const mode = options.mode ?? 'dry-run';
  if (mode === 'rollback' || mode === 'recover') {
    if (
      !isAbsolute(options.destinationParent) ||
      resolve(options.destinationParent) !== options.destinationParent
    ) {
      throw failure('invalid_input', 'destination-parent');
    }
    let rollbackParent: string;
    try {
      rollbackParent = await canonicalDirectory(
        options.destinationParent,
        'destination-parent',
      );
    } catch (error) {
      if (error instanceof AppError && error.code === 'not_found')
        throw failure('not_found', 'destination-missing');
      throw error;
    }
    await assertPrivateDirectory(rollbackParent);
    if (mode === 'recover') return recoverProfile(rollbackParent);
    const rollbackLease = await acquireLease(
      rollbackParent,
      options.ownerId ?? `migration-${randomUUID()}`,
    );
    try {
      await rollbackLease.check();
      return await rollback(rollbackParent);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw failure('io', 'operation');
    } finally {
      await rollbackLease.release();
    }
  }
  const sourceRoot = await canonicalDirectory(
    options.sourceProfileRoot,
    'source-profile',
  );
  const scratch = await mkdtemp(
    join(await realpath(tmpdir()), 'harness-tauri-profile-check-'),
  );
  try {
    const source = await inspectSource(sourceRoot, scratch);
    await assertSourceUnchanged(sourceRoot, source);
    assertCapacity(source);
    if (mode === 'dry-run') return publicResult('ready', source);
    return await applyProfile(options, sourceRoot, scratch, source);
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw failure('io', 'operation');
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function assertSourceUnchanged(
  sourceRoot: string,
  source: SourceInspection,
): Promise<void> {
  const db = join(sourceRoot, DATABASE_FILE);
  await assertSourceDatabaseIdentity(sourceRoot, source);
  await assertNoRollbackJournal(db);
  const sameFile = async (name: string, original: Buffer | undefined) => {
    const latest = await regularFile(join(sourceRoot, name), false);
    return original === undefined
      ? latest === undefined
      : latest !== undefined && original.equals(latest);
  };
  if (
    (await artifactDigest(db)) !== source.databaseDigest ||
    (await artifactDigest(`${db}-wal`)) !== source.walDigest ||
    !(await sameFile('settings.toml', source.settings)) ||
    !(await sameFile('root-directory.json', source.rootPreference))
  ) {
    throw failure('conflict', 'source-changed');
  }
  await assertSourceDatabaseIdentity(sourceRoot, source);
}

async function applyProfile(
  options: ProfileMigrationOptions,
  sourceRoot: string,
  scratch: string,
  source: SourceInspection,
): Promise<ProfileMigrationResult> {
  if (
    !isAbsolute(options.destinationParent) ||
    resolve(options.destinationParent) !== options.destinationParent
  )
    throw failure('invalid_input', 'destination-parent');
  const destination = options.destinationParent;
  if (
    sourceRoot === destination ||
    isConfined(sourceRoot, destination) ||
    isConfined(destination, sourceRoot)
  ) {
    throw failure('invalid_input', 'profile-alias');
  }
  await canonicalDirectory(resolve(destination, '..'), 'destination-parent');
  await mkdir(destination, { mode: 0o700 }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
    },
  );
  const parent = await canonicalDirectory(
    options.destinationParent,
    'destination-parent',
  );
  await assertPrivateDirectory(parent);
  if (
    sourceRoot === parent ||
    isConfined(sourceRoot, parent) ||
    isConfined(parent, sourceRoot)
  )
    throw failure('invalid_input', 'profile-alias');
  const lease = await acquireLease(
    parent,
    options.ownerId ?? `migration-${randomUUID()}`,
  );
  try {
    options.afterLeaseAcquired?.();
    await lease.check();
    const candidate = join(parent, `${CANDIDATE_PREFIX}${randomUUID()}`);
    await mkdir(candidate, { mode: 0o700 });
    try {
      await assertSourceDatabaseIdentity(sourceRoot, source);
      const database = new BetterSqlite3(join(scratch, DATABASE_FILE), {
        readonly: true,
        fileMustExist: true,
      });
      try {
        await database.backup(join(candidate, DATABASE_FILE));
        await assertSourceDatabaseIdentity(sourceRoot, source);
      } finally {
        database.close();
      }
      injectFault(options, 'after-backup');
      await copyConfiguration(candidate, source);
      injectFault(options, 'after-config');
      await validateCandidate(candidate, source);
      await assertSourceUnchanged(sourceRoot, source);
      injectFault(options, 'after-validation');
      await writeMetadata(candidate, source);
      injectFault(options, 'before-publish');
      await lease.check();
      return await publish(parent, candidate, source, options);
    } finally {
      if (isConfined(parent, candidate))
        await rm(candidate, { recursive: true, force: true });
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw failure('io', 'operation');
  } finally {
    await lease.release();
  }
}
