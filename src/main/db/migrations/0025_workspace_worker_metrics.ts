// Migration 0025 — support bounded worker metrics for one workspace.
//
// This additive index does not change stored evidence. Older binaries ignore it.
// Rollback may drop `idx_worker_invocations_workspace_created`; queries remain
// correct and only lose the workspace/time access-path optimization.

import type { Migration } from './index';

const INDEX_NAME = 'idx_worker_invocations_workspace_created';

export const migration0025WorkspaceWorkerMetrics: Migration = {
  version: 25,
  isApplied(db) {
    const workerTable = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'worker_invocations'",
      )
      .get() as { name?: string } | undefined;
    if (workerTable?.name !== 'worker_invocations') return true;

    const index = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name = ?",
      )
      .get(INDEX_NAME) as { name?: string } | undefined;
    return index?.name === INDEX_NAME;
  },
  up(db) {
    db.exec(`
      CREATE INDEX IF NOT EXISTS ${INDEX_NAME}
        ON worker_invocations(workspace_id, created_at);
    `);
  },
};
