// Electron-neutral SQLite construction. This module is safe to include in a
// packaged Node sidecar because it does not import Electron or the app path tree.

import { lstatSync, realpathSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import BetterSqlite3, { type Database as SqliteDatabase } from 'better-sqlite3';
import { Kysely, SqliteDialect } from 'kysely';
import { AppError } from '../error';
import {
  getUserVersion,
  LATEST_SCHEMA_VERSION,
  runMigrations,
} from './migrations';
import type { Database } from './schema';

export type AppDatabase = Kysely<Database>;

const REQUIRED_READ_MODEL_COLUMNS = {
  projects: [
    'id',
    'name',
    'origin_url',
    'default_branch',
    'repo_path',
    'created_at',
    'directory_name',
    'archived_at',
  ],
  workspaces: [
    'id',
    'project_id',
    'name',
    'branch',
    'base_branch',
    'worktree_path',
    'status',
    'source_kind',
    'source_ref',
    'harness',
    'port',
    'created_at',
    'archived_at',
    'pr_number',
    'location',
    'is_unread',
    'is_pinned',
    'jira_site',
    'jira_issue_key',
    'jira_issue_title',
    'jira_issue_status',
    'jira_attached_at',
    'jira_refreshed_at',
  ],
} as const;

function wrapDatabase(sqlite: SqliteDatabase): AppDatabase {
  return new Kysely<Database>({
    dialect: new SqliteDialect({ database: sqlite }),
  });
}

/** Open an explicit path with the same writable pragmas/migrations as Electron. */
export function openDbAtPath(path: string): AppDatabase {
  const sqlite = new BetterSqlite3(path);
  try {
    sqlite.pragma('journal_mode = WAL');
    sqlite.pragma('foreign_keys = ON');
    runMigrations(sqlite);
    return wrapDatabase(sqlite);
  } catch (error) {
    sqlite.close();
    throw error;
  }
}

function canonicalExistingDatabasePath(path: string): string {
  if (!isAbsolute(path) || resolve(path) !== path) {
    throw new AppError('invalid_input', 'Database path must be canonical.');
  }

  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new AppError(
        'invalid_input',
        'Database path must be a regular file.',
      );
    }
    return realpathSync(path);
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('not_found', 'Database file does not exist.');
  }
}

function assertCurrentReadModelSchema(sqlite: SqliteDatabase): void {
  if (getUserVersion(sqlite) !== LATEST_SCHEMA_VERSION) {
    throw new AppError('conflict', 'Database migration is required.', {
      category: 'migration_required',
    });
  }

  for (const [table, requiredColumns] of Object.entries(
    REQUIRED_READ_MODEL_COLUMNS,
  )) {
    const rows = sqlite
      .prepare(`SELECT name FROM pragma_table_info('${table}')`)
      .all() as { name: string }[];
    const actualColumns = new Set(rows.map((row) => row.name));
    if (requiredColumns.some((column) => !actualColumns.has(column))) {
      throw new AppError('conflict', 'Database migration is required.', {
        category: 'migration_required',
      });
    }
  }
}

/**
 * Open an existing current-schema database without migrations or write pragmas.
 * The handle owns its native connection and must be closed with `destroy()`.
 */
export function openCurrentSchemaReadOnly(path: string): AppDatabase {
  const canonicalPath = canonicalExistingDatabasePath(path);
  let sqlite: SqliteDatabase | undefined;
  try {
    sqlite = new BetterSqlite3(canonicalPath, {
      readonly: true,
      fileMustExist: true,
    });
    assertCurrentReadModelSchema(sqlite);
    return wrapDatabase(sqlite);
  } catch (error) {
    sqlite?.close();
    if (error instanceof AppError) throw error;
    throw new AppError('db', 'Database could not be opened read-only.');
  }
}
