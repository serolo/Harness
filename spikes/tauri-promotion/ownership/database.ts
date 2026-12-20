import { existsSync } from 'node:fs';
import { join } from 'node:path';
import BetterSqlite3 from 'better-sqlite3';
import { sql } from 'kysely';
import {
  LATEST_SCHEMA_VERSION,
  getUserVersion,
} from '../../../src/main/db/migrations';
import { openDbAtPath } from '../../../src/main/db/openAtPath';

export type OpenMode = 'seed' | 'current' | 'recover';

const projectId = 'ownership-proof';
const uncommittedId = 'ownership-uncommitted';
const insertProject =
  'INSERT INTO projects (id, name, origin_url, default_branch, repo_path, created_at, directory_name) VALUES (?, ?, ?, ?, ?, ?, ?)';

export function isOpenMode(mode: unknown): mode is OpenMode {
  return mode === 'seed' || mode === 'current' || mode === 'recover';
}

async function initialize(path: string, layout: string): Promise<void> {
  if (existsSync(path)) throw new Error('already-initialized');
  const db = openDbAtPath(path);
  try {
    await sql`SELECT 1`.execute(db);
    await db
      .insertInto('projects')
      .values({
        id: projectId,
        name: 'baseline',
        origin_url: 'fixture',
        default_branch: 'main',
        repo_path: layout,
        created_at: 0,
        directory_name: 'ownership-proof',
        archived_at: null,
      })
      .execute();
  } finally {
    await db.destroy();
  }
}

export async function openProofDatabase(profile: string, mode: OpenMode) {
  const path = join(profile, 'app.db');
  if (mode === 'seed') await initialize(path, profile);
  // Keep recovery on this handle. The normal writable opener can repair schema.
  const db = new BetterSqlite3(path, { fileMustExist: true });
  try {
    if (
      getUserVersion(db) !== LATEST_SCHEMA_VERSION ||
      db.pragma('journal_mode', { simple: true }) !== 'wal'
    )
      throw new Error('fixture-schema');
    try {
      db.prepare(
        'SELECT id, name, origin_url, default_branch, repo_path, created_at, directory_name, archived_at FROM projects LIMIT 0',
      ).all();
      db.prepare(
        'SELECT id, project_id, name, branch, base_branch, worktree_path, status, archived_at, location, is_unread, is_pinned, jira_issue_key FROM workspaces LIMIT 0',
      ).all();
    } catch {
      throw new Error('fixture-schema');
    }
    db.pragma('foreign_keys = ON');
    db.pragma('wal_autocheckpoint = 0');
    db.pragma('synchronous = FULL');
    if (mode === 'seed') db.pragma('wal_checkpoint(TRUNCATE)');
    const version = db.prepare('SELECT sqlite_version() AS version').get() as {
      version: string;
    };
    const baseline = db.prepare(
      'SELECT name, created_at AS revision FROM projects WHERE id = ?',
    );
    const update = db.prepare(
      'UPDATE projects SET name = ?, created_at = created_at + 1 WHERE id = ?',
    );
    const count = db.prepare(
      'SELECT count(*) AS value FROM projects WHERE id = ?',
    );
    let checkedRecovery = mode !== 'recover';
    return {
      sqlite: version.version,
      perform(operation: string): string {
        if (operation === 'verify-crash' && !checkedRecovery) {
          const row = baseline.get(projectId) as
            { name: string; revision: number } | undefined;
          const pending = count.get(uncommittedId) as { value: number };
          if (
            row?.name !== 'committed' ||
            row.revision !== 1 ||
            pending.value !== 0 ||
            db.pragma('integrity_check', { simple: true }) !== 'ok' ||
            (db.pragma('foreign_key_check') as unknown[]).length !== 0
          )
            throw new Error('integrity');
          if (update.run('recovered', projectId).changes !== 1)
            throw new Error('fixture-data');
          checkedRecovery = true;
          return 'recovered';
        }
        if (!checkedRecovery) throw new Error('recovery-unverified');
        if (operation === 'commit') {
          if (
            db.inTransaction ||
            update.run('committed', projectId).changes !== 1
          )
            throw new Error('fixture-data');
          return 'committed';
        }
        if (operation === 'dirty') {
          const row = baseline.get(projectId) as
            { name: string; revision: number } | undefined;
          if (
            row?.name !== 'committed' ||
            row.revision !== 1 ||
            db.inTransaction
          )
            throw new Error('fixture-data');
          db.exec('BEGIN IMMEDIATE');
          db.prepare(insertProject).run(
            uncommittedId,
            'in-flight',
            'fixture',
            'main',
            profile,
            3,
            uncommittedId,
          );
          return 'dirty';
        }
        if (operation === 'verify-clean' || operation === 'verify-handback') {
          const row = baseline.get(projectId) as
            { name: string; revision: number } | undefined;
          const expected = operation === 'verify-clean' ? 1 : 2;
          const goodName =
            row?.name === 'committed' ||
            (operation === 'verify-handback' && row?.name === 'recovered');
          if (!goodName || row?.revision !== expected)
            throw new Error('fixture-data');
          return 'verified';
        }
        throw new Error('invalid-operation');
      },
      close(): void {
        if (db.inTransaction) db.exec('ROLLBACK');
        db.close();
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

export type ProofDatabase = Awaited<ReturnType<typeof openProofDatabase>>;
