// Migration 0023 — bounded, content-free local OpenTelemetry span projections.
//
// Older binaries ignore this additive table. Rolling back may drop
// `observability_spans`; only derived local analytics history is lost. Turns,
// transcripts, billing, worker evidence, and user settings remain authoritative.

import type { Database as SqliteDb } from 'better-sqlite3';
import type { Migration } from './index';

function isApplied(db: SqliteDb): boolean {
  const row = db
    .prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'observability_spans'`,
    )
    .get() as { name?: string } | undefined;
  return row?.name === 'observability_spans';
}

function up(db: SqliteDb): void {
  db.exec(`
    CREATE TABLE observability_spans (
      trace_id TEXT NOT NULL CHECK(length(trace_id) = 32),
      span_id TEXT NOT NULL CHECK(length(span_id) = 16),
      parent_span_id TEXT CHECK(parent_span_id IS NULL OR length(parent_span_id) = 16),
      name TEXT NOT NULL CHECK(name IN (
        'harness.agent.turn',
        'harness.worker.invoke',
        'harness.checkpoint.snapshot',
        'harness.diff.reconcile',
        'harness.checks.refresh',
        'harness.knowledge.reconcile'
      )),
      scope_name TEXT NOT NULL CHECK(length(scope_name) BETWEEN 1 AND 128),
      scope_version TEXT CHECK(scope_version IS NULL OR length(scope_version) <= 64),
      start_time INTEGER NOT NULL,
      end_time INTEGER NOT NULL CHECK(end_time >= start_time),
      duration_ms REAL NOT NULL CHECK(duration_ms >= 0),
      status_code INTEGER NOT NULL CHECK(status_code IN (0, 1, 2)),
      error_type TEXT CHECK(error_type IS NULL OR error_type IN (
        'application', 'provider', 'timeout', 'cancelled', 'validation', 'unknown'
      )),
      attributes_json TEXT NOT NULL CHECK(length(CAST(attributes_json AS BLOB)) <= 16384),
      resource_json TEXT NOT NULL CHECK(length(CAST(resource_json AS BLOB)) <= 2048),
      events_json TEXT NOT NULL CHECK(length(CAST(events_json AS BLOB)) <= 32768),
      local_entity_type TEXT CHECK(
        local_entity_type IS NULL OR local_entity_type IN ('turn', 'worker', 'post_turn')
      ),
      local_entity_id TEXT CHECK(
        local_entity_id IS NULL OR length(local_entity_id) BETWEEN 1 AND 128
      ),
      created_at INTEGER NOT NULL,
      PRIMARY KEY(trace_id, span_id)
    );
    CREATE INDEX idx_observability_spans_time
      ON observability_spans(created_at);
    CREATE INDEX idx_observability_spans_trace
      ON observability_spans(trace_id, start_time);
    CREATE INDEX idx_observability_spans_entity_time
      ON observability_spans(local_entity_type, local_entity_id, created_at);
  `);
}

export const migration0023ObservabilitySpans: Migration = {
  version: 23,
  isApplied,
  up,
};
