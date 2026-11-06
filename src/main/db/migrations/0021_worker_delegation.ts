// Migration 0021 — content-free evidence for bounded worker delegation.
//
// This is an additive metrics table. Older binaries ignore it. Rolling back may
// drop `worker_invocations`; the only loss is delegation history/aggregates.

import type { Database as SqliteDb } from 'better-sqlite3';
import type { Migration } from './index';

function isApplied(db: SqliteDb): boolean {
  const row = db
    .prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'worker_invocations'`,
    )
    .get() as { name?: string } | undefined;
  return row?.name === 'worker_invocations';
}

function up(db: SqliteDb): void {
  db.exec(`
    CREATE TABLE worker_invocations (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
      turn_id TEXT REFERENCES turns(id) ON DELETE SET NULL,
      operation TEXT NOT NULL CHECK(operation IN ('bulk_read', 'code_write')),
      provider TEXT NOT NULL CHECK(provider IN ('gemini', 'kimi')),
      model TEXT,
      status TEXT NOT NULL CHECK(status IN ('completed', 'failed', 'fallback', 'cancelled')),
      file_count INTEGER NOT NULL CHECK(file_count >= 0),
      input_bytes INTEGER NOT NULL CHECK(input_bytes >= 0),
      output_bytes INTEGER NOT NULL CHECK(output_bytes >= 0),
      worker_input_tokens INTEGER,
      worker_output_tokens INTEGER,
      worker_total_tokens INTEGER,
      worker_usage_reported INTEGER NOT NULL CHECK(worker_usage_reported IN (0, 1)),
      estimated_avoided_tokens INTEGER NOT NULL CHECK(estimated_avoided_tokens >= 0),
      latency_ms INTEGER NOT NULL CHECK(latency_ms >= 0),
      fallback_reason TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX idx_worker_invocations_project_created
      ON worker_invocations(project_id, created_at);
    CREATE INDEX idx_worker_invocations_turn
      ON worker_invocations(turn_id);
  `);
}

export const migration0021WorkerDelegation: Migration = {
  version: 21,
  isApplied,
  up,
};
