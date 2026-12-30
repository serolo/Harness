// Migration 0026 — bounded access paths for evidence-aware local analytics.
//
// This migration is additive and stores no new telemetry. Older binaries safely
// ignore these indexes. A rollback may drop only the indexes below; projections
// remain correct and merely return to slower source-table scans.

import type { Database as SqliteDb } from 'better-sqlite3';
import type { Migration } from './index';

const INDEXES = [
  {
    name: 'idx_turns_workspace_started',
    table: 'turns',
    columns: ['workspace_id', 'started_at'],
  },
  {
    name: 'idx_scheduled_tasks_workspace_updated',
    table: 'scheduled_tasks',
    columns: ['workspace_id', 'updated_at'],
  },
  {
    name: 'idx_agent_runs_source_workspace_created',
    table: 'agent_runs',
    columns: ['source_workspace_id', 'created_at'],
  },
  {
    name: 'idx_agent_dispatches_created_run',
    table: 'agent_dispatches',
    columns: ['created_at', 'run_id'],
  },
] as const;

function tableHasColumns(
  db: SqliteDb,
  table: (typeof INDEXES)[number]['table'],
  columns: readonly string[],
): boolean {
  const tableExists = db
    .prepare(
      `SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1`,
    )
    .get(table);
  if (tableExists === undefined) return false;
  const available = new Set(
    (db.pragma(`table_info('${table}')`) as Array<{ name: string }>).map(
      (column) => column.name,
    ),
  );
  return columns.every((column) => available.has(column));
}

function existingIndexes(db: SqliteDb): Set<string> {
  const rows = db
    .prepare(
      `SELECT name FROM sqlite_master
       WHERE type = 'index' AND name IN (${INDEXES.map(() => '?').join(', ')})`,
    )
    .all(...INDEXES.map((index) => index.name)) as Array<{ name: string }>;
  return new Set(rows.map((row) => row.name));
}

export const migration0026ObservabilityAnalyticsIndexes: Migration = {
  version: 26,
  isApplied(db) {
    const existing = existingIndexes(db);
    return INDEXES.every(
      (index) =>
        !tableHasColumns(db, index.table, index.columns) ||
        existing.has(index.name),
    );
  },
  up(db) {
    for (const index of INDEXES) {
      if (!tableHasColumns(db, index.table, index.columns)) continue;
      db.exec(
        `CREATE INDEX IF NOT EXISTS ${index.name} ON ${index.table}(${index.columns.join(', ')})`,
      );
    }
  },
};
