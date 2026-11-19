// Migration 0027 — local AI Usage Coach preferences and bounded explanations.
//
// The coach persists only closed disposition metadata, a digest of allowlisted
// evidence, pricing version, sanitized generated copy, and bounded analysis status/
// accounting. It never stores prompts, provider sessions, raw errors, or workspace
// content. Older binaries safely ignore these additive tables. A rollback may drop
// both tables; only coach dismiss/snooze choices and explanation cache are lost.

import type { Database as SqliteDb } from 'better-sqlite3';
import type { Migration } from './index';

const REQUIRED_TABLES = [
  'usage_coach_preferences',
  'usage_coach_explanations',
] as const;

function hasTable(db: SqliteDb, name: string): boolean {
  return (
    db
      .prepare(
        `SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1`,
      )
      .get(name) !== undefined
  );
}

function hasColumn(db: SqliteDb, table: string, column: string): boolean {
  if (!hasTable(db, table)) return false;
  return (
    db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
  ).some((candidate) => candidate.name === column);
}

export const migration0027UsageCoach: Migration = {
  version: 27,
  isApplied(db) {
    return (
      REQUIRED_TABLES.every((table) => hasTable(db, table)) &&
      hasColumn(db, 'usage_coach_preferences', 'evidence_digest') &&
      hasColumn(db, 'usage_coach_preferences', 'pricing_version') &&
      hasColumn(db, 'usage_coach_explanations', 'evidence_digest') &&
      hasColumn(db, 'usage_coach_explanations', 'pricing_version')
    );
  },
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS usage_coach_preferences (
        fingerprint TEXT PRIMARY KEY CHECK(length(fingerprint) BETWEEN 8 AND 128),
        scope_kind TEXT NOT NULL CHECK(scope_kind IN ('all', 'project', 'workspace')),
        scope_id TEXT NOT NULL CHECK(length(scope_id) <= 128),
        rule_id TEXT NOT NULL CHECK(length(rule_id) BETWEEN 1 AND 96),
        target_key TEXT NOT NULL CHECK(length(target_key) BETWEEN 1 AND 192),
        evidence_digest TEXT NOT NULL CHECK(length(evidence_digest) BETWEEN 16 AND 128),
        pricing_version TEXT NOT NULL CHECK(length(pricing_version) BETWEEN 1 AND 128),
        disposition TEXT NOT NULL CHECK(disposition IN ('dismissed', 'snoozed')),
        snoozed_until INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_usage_coach_preferences_scope
        ON usage_coach_preferences(scope_kind, scope_id, updated_at);

      CREATE TABLE IF NOT EXISTS usage_coach_explanations (
        fingerprint TEXT PRIMARY KEY CHECK(length(fingerprint) BETWEEN 8 AND 128),
        summary TEXT NOT NULL CHECK(length(summary) BETWEEN 1 AND 600),
        caveat TEXT NOT NULL CHECK(length(caveat) BETWEEN 1 AND 240),
        provider TEXT NOT NULL CHECK(provider IN ('claude_code', 'codex', 'cursor')),
        model TEXT CHECK(model IS NULL OR length(model) BETWEEN 1 AND 128),
        evidence_digest TEXT NOT NULL CHECK(length(evidence_digest) BETWEEN 16 AND 128),
        pricing_version TEXT NOT NULL CHECK(length(pricing_version) BETWEEN 1 AND 128),
        status TEXT NOT NULL CHECK(status IN ('succeeded', 'failed', 'cancelled', 'timed_out')),
        input_tokens INTEGER CHECK(input_tokens IS NULL OR input_tokens >= 0),
        output_tokens INTEGER CHECK(output_tokens IS NULL OR output_tokens >= 0),
        cost_micros INTEGER CHECK(cost_micros IS NULL OR cost_micros >= 0),
        generated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_usage_coach_explanations_generated
        ON usage_coach_explanations(generated_at);
    `);

    // Databases produced by an earlier build of migration 0027 can already have
    // the tables while lacking these additive content-free metadata columns.
    // SQLite appends nullable columns safely; every new repository write fills them.
    if (!hasColumn(db, 'usage_coach_preferences', 'evidence_digest')) {
      db.exec(
        `ALTER TABLE usage_coach_preferences ADD COLUMN evidence_digest TEXT
         CHECK(evidence_digest IS NULL OR length(evidence_digest) BETWEEN 16 AND 128)`,
      );
    }
    if (!hasColumn(db, 'usage_coach_preferences', 'pricing_version')) {
      db.exec(
        `ALTER TABLE usage_coach_preferences ADD COLUMN pricing_version TEXT
         CHECK(pricing_version IS NULL OR length(pricing_version) BETWEEN 1 AND 128)`,
      );
    }
    if (!hasColumn(db, 'usage_coach_explanations', 'evidence_digest')) {
      db.exec(
        `ALTER TABLE usage_coach_explanations ADD COLUMN evidence_digest TEXT
         CHECK(evidence_digest IS NULL OR length(evidence_digest) BETWEEN 16 AND 128)`,
      );
    }
    if (!hasColumn(db, 'usage_coach_explanations', 'pricing_version')) {
      db.exec(
        `ALTER TABLE usage_coach_explanations ADD COLUMN pricing_version TEXT
         CHECK(pricing_version IS NULL OR length(pricing_version) BETWEEN 1 AND 128)`,
      );
    }
  },
};
