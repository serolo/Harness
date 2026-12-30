// Migration 0022 — durable one-shot provider fork seeds for chat contexts.
//
// Existing contexts receive inert defaults and older binaries ignore these additive
// columns. A safe downgrade may leave them in place. Physically removing them requires
// SQLite's table-copy procedure and must preserve every existing chat_contexts row.

import type { Database as SqliteDb } from 'better-sqlite3';
import type { Migration } from './index';

const REQUIRED_COLUMNS = [
  'fork_session',
  'initial_harness',
  'initial_model',
] as const;

function isApplied(db: SqliteDb): boolean {
  const tableExists =
    db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'chat_contexts'",
      )
      .get() !== undefined;
  if (!tableExists) return true;
  const columns = new Set(
    (db.pragma('table_info(chat_contexts)') as Array<{ name: string }>).map(
      (column) => column.name,
    ),
  );
  return REQUIRED_COLUMNS.every((column) => columns.has(column));
}

function up(db: SqliteDb): void {
  const columns = new Set(
    (db.pragma('table_info(chat_contexts)') as Array<{ name: string }>).map(
      (column) => column.name,
    ),
  );
  if (!columns.has('fork_session')) {
    db.exec(
      'ALTER TABLE chat_contexts ADD COLUMN fork_session INTEGER NOT NULL DEFAULT 0 CHECK(fork_session IN (0, 1));',
    );
  }
  if (!columns.has('initial_harness')) {
    db.exec('ALTER TABLE chat_contexts ADD COLUMN initial_harness TEXT;');
  }
  if (!columns.has('initial_model')) {
    db.exec('ALTER TABLE chat_contexts ADD COLUMN initial_model TEXT;');
  }
}

export const migration0022ChatContextFork: Migration = {
  version: 22,
  isApplied,
  up,
};
