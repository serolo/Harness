import BetterSqlite3 from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from './index';

let db: BetterSqlite3.Database;

beforeEach(() => {
  db = new BetterSqlite3(':memory:');
});

afterEach(() => db.close());

describe('reserved migration 0028', () => {
  it('advances the schema version without creating the preview table', () => {
    runMigrations(db);

    expect(db.pragma('user_version', { simple: true })).toBe(28);
    expect(
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE name = 'evidence_review_runs'",
        )
        .get(),
    ).toBeUndefined();
  });

  it('preserves review data in a database opened by the preview', () => {
    runMigrations(db);
    // Only the column used to assert data preservation is needed here.
    db.exec(`
      CREATE TABLE evidence_review_runs (id TEXT PRIMARY KEY);
      INSERT INTO evidence_review_runs VALUES ('previous-review');
    `);

    runMigrations(db);

    expect(db.pragma('user_version', { simple: true })).toBe(28);
    expect(db.prepare('SELECT id FROM evidence_review_runs').all()).toEqual([
      { id: 'previous-review' },
    ]);
  });
});
