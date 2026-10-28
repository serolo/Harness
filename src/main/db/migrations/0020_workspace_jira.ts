// Migration 0020 — one primary Jira Cloud work item per workspace.
//
// All columns are nullable so existing rows and downgraded binaries remain valid.
// Older builds ignore the additive fields. A full rollback requires SQLite's table-
// rebuild procedure (create the old workspaces shape, copy all non-Jira columns,
// swap tables, and recreate indexes); that intentionally discards only Jira cache data.

import type { Database as SqliteDb } from 'better-sqlite3';
import type { Migration } from './index';

const JIRA_COLUMNS = [
  'jira_site',
  'jira_issue_key',
  'jira_issue_title',
  'jira_issue_status',
  'jira_attached_at',
  'jira_refreshed_at',
] as const;

function columns(db: SqliteDb): Set<string> {
  return new Set(
    (db.pragma('table_info(workspaces)') as Array<{ name: string }>).map(
      (column) => column.name,
    ),
  );
}

function isApplied(db: SqliteDb): boolean {
  const names = columns(db);
  return JIRA_COLUMNS.every((name) => names.has(name));
}

function up(db: SqliteDb): void {
  const names = columns(db);
  const definitions: Record<(typeof JIRA_COLUMNS)[number], string> = {
    jira_site: 'TEXT',
    jira_issue_key: 'TEXT',
    jira_issue_title: 'TEXT',
    jira_issue_status: 'TEXT',
    jira_attached_at: 'INTEGER',
    jira_refreshed_at: 'INTEGER',
  };
  for (const name of JIRA_COLUMNS) {
    if (!names.has(name)) {
      db.exec(`ALTER TABLE workspaces ADD COLUMN ${name} ${definitions[name]}`);
    }
  }
}

export const migration0020WorkspaceJira: Migration = {
  version: 20,
  isApplied,
  up,
};
