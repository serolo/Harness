import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import BetterSqlite3 from 'better-sqlite3';

import { removeTestDirectory } from '../../test-utils';
import { openDb, type AppDatabase } from '../index';

let directory: string;
let databasePath: string;
let db: AppDatabase | undefined;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'harness-usage-coach-migration-'));
  databasePath = join(directory, 'test.db');
});

afterEach(async () => {
  await db?.destroy();
  db = undefined;
  removeTestDirectory(directory);
});

function tableNames(raw: BetterSqlite3.Database): string[] {
  return (
    raw
      .prepare(
        `SELECT name FROM sqlite_master
         WHERE type = 'table' AND name LIKE 'usage_coach_%'
         ORDER BY name`,
      )
      .all() as Array<{ name: string }>
  ).map((row) => row.name);
}

describe('migration 0027 usage coach', () => {
  it('adds only the local preference and bounded explanation tables', () => {
    db = openDb(databasePath);
    const raw = new BetterSqlite3(databasePath, { readonly: true });
    try {
      expect(raw.pragma('user_version', { simple: true })).toBe(27);
      expect(tableNames(raw)).toEqual([
        'usage_coach_explanations',
        'usage_coach_preferences',
      ]);
      expect(
        raw
          .prepare(`PRAGMA table_info('usage_coach_preferences')`)
          .all()
          .map((column) => (column as { name: string }).name),
      ).toEqual(
        expect.arrayContaining([
          'fingerprint',
          'scope_kind',
          'scope_id',
          'rule_id',
          'target_key',
          'evidence_digest',
          'pricing_version',
          'disposition',
          'snoozed_until',
        ]),
      );
      expect(
        raw
          .prepare(`PRAGMA table_info('usage_coach_explanations')`)
          .all()
          .map((column) => (column as { name: string }).name),
      ).toEqual(expect.arrayContaining(['evidence_digest', 'pricing_version']));
    } finally {
      raw.close();
    }
  });

  it('repairs a missing coach table even when user_version is already 27', async () => {
    db = openDb(databasePath);
    await db.destroy();
    db = undefined;

    const damaged = new BetterSqlite3(databasePath);
    try {
      damaged.exec('DROP TABLE usage_coach_explanations');
      expect(damaged.pragma('user_version', { simple: true })).toBe(27);
    } finally {
      damaged.close();
    }

    expect(() => {
      db = openDb(databasePath);
    }).not.toThrow();

    const repaired = new BetterSqlite3(databasePath, { readonly: true });
    try {
      expect(tableNames(repaired)).toEqual([
        'usage_coach_explanations',
        'usage_coach_preferences',
      ]);
      expect(repaired.pragma('user_version', { simple: true })).toBe(27);
    } finally {
      repaired.close();
    }
  });

  it('is idempotent after both tables and indexes exist', async () => {
    db = openDb(databasePath);
    await db.destroy();
    db = undefined;

    expect(() => {
      db = openDb(databasePath);
    }).not.toThrow();

    const raw = new BetterSqlite3(databasePath, { readonly: true });
    try {
      const indexes = raw
        .prepare(
          `SELECT name FROM sqlite_master
           WHERE type = 'index' AND name LIKE 'idx_usage_coach_%'
           ORDER BY name`,
        )
        .all();
      expect(indexes).toHaveLength(2);
    } finally {
      raw.close();
    }
  });

  it('repairs metadata columns on databases created by the earlier v27 shape', async () => {
    db = openDb(databasePath);
    await db.destroy();
    db = undefined;

    const stale = new BetterSqlite3(databasePath);
    try {
      stale.exec(`
        DROP TABLE usage_coach_explanations;
        DROP TABLE usage_coach_preferences;
        CREATE TABLE usage_coach_preferences (
          fingerprint TEXT PRIMARY KEY,
          scope_kind TEXT NOT NULL,
          scope_id TEXT NOT NULL,
          rule_id TEXT NOT NULL,
          target_key TEXT NOT NULL,
          disposition TEXT NOT NULL,
          snoozed_until INTEGER,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE usage_coach_explanations (
          fingerprint TEXT PRIMARY KEY,
          summary TEXT NOT NULL,
          caveat TEXT NOT NULL,
          provider TEXT NOT NULL,
          model TEXT,
          status TEXT NOT NULL,
          input_tokens INTEGER,
          output_tokens INTEGER,
          cost_micros INTEGER,
          generated_at INTEGER NOT NULL
        );
        PRAGMA user_version = 27;
      `);
    } finally {
      stale.close();
    }

    db = openDb(databasePath);
    await db.destroy();
    db = undefined;

    const repaired = new BetterSqlite3(databasePath, { readonly: true });
    try {
      for (const table of [
        'usage_coach_preferences',
        'usage_coach_explanations',
      ]) {
        const columns = repaired
          .prepare(`PRAGMA table_info(${table})`)
          .all()
          .map((column) => (column as { name: string }).name);
        expect(columns).toEqual(
          expect.arrayContaining(['evidence_digest', 'pricing_version']),
        );
      }
    } finally {
      repaired.close();
    }
  });
});
