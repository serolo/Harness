import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import BetterSqlite3 from 'better-sqlite3';

import { runMigrations } from './index';

let tmpDir: string;
let db: BetterSqlite3.Database;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'harness-location-migration-'));
  db = new BetterSqlite3(join(tmpDir, 'test.db'));
  // A database marked v8 must contain the tables introduced through v8. Keep the
  // fixture minimal but structurally honest so later schema-probed migrations can
  // add their columns and access paths while this test isolates location repair.
  db.exec(`
    CREATE TABLE workspaces (id TEXT PRIMARY KEY);
    CREATE TABLE turns (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      started_at INTEGER NOT NULL,
      reverted_at INTEGER
    );
    CREATE TABLE scheduled_tasks (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      prompt TEXT NOT NULL,
      model TEXT,
      mode TEXT,
      scheduled_at INTEGER,
      state TEXT NOT NULL,
      origin TEXT NOT NULL,
      turn_id TEXT,
      error_message TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);
});

afterEach(() => {
  db.close();
  rmSync(tmpDir, { recursive: true, force: true });
});

function workspaceColumns(): string[] {
  return (db.pragma('table_info(workspaces)') as Array<{ name: string }>).map(
    (column) => column.name,
  );
}

describe('migration 0008 workspace location repair', () => {
  it('adds location when another migration already set user_version to 8', () => {
    db.pragma('user_version = 8');

    runMigrations(db);

    expect(workspaceColumns()).toContain('location');
    expect(db.pragma('user_version', { simple: true })).toBe(27);
    expect(() => runMigrations(db)).not.toThrow();
  });

  it('never lowers a newer user_version while repairing the missing column', () => {
    db.pragma('user_version = 11');

    runMigrations(db);

    expect(workspaceColumns()).toContain('location');
    expect(db.pragma('user_version', { simple: true })).toBe(27);
  });
});
