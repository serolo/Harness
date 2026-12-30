// Migration 0024 — soft-remove projects from the active project list.
//
// A project owns durable workspace/chat history through foreign keys, so project
// removal must not delete its row. `archived_at` lets the UI hide a project while
// preserving those records and every repository/worktree path on disk.
//
// ROLLBACK / BACK-COMPAT NOTE: rollback is `UPDATE projects SET archived_at = NULL`
// followed by a table rebuild without this column if required. Older app versions
// ignore the additive column and may show removed projects again; they do not lose
// data. No filesystem content is moved or deleted by this migration.

import type { Migration } from './index';

export const migration0024ProjectArchival: Migration = {
  version: 24,
  isApplied(db) {
    const columns = db.pragma('table_info(projects)') as Array<{
      name: string;
    }>;
    // Some historical repair tests intentionally construct only the table they
    // are repairing. Treat a missing projects table as not applicable; a normal
    // Harness database always creates projects in migration 0001.
    return (
      columns.length === 0 ||
      columns.some((column) => column.name === 'archived_at')
    );
  },
  up(db) {
    db.exec('ALTER TABLE projects ADD COLUMN archived_at INTEGER;');
  },
};
