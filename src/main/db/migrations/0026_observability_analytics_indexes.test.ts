import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import BetterSqlite3 from 'better-sqlite3';

import { removeTestDirectory } from '../../test-utils';
import { openDb, type AppDatabase } from '../index';

let tmpDir: string;
let dbFile: string;
let db: AppDatabase | undefined;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'harness-observability-indexes-'));
  dbFile = join(tmpDir, 'test.db');
});

afterEach(async () => {
  await db?.destroy();
  db = undefined;
  removeTestDirectory(tmpDir);
});

function indexColumns(raw: BetterSqlite3.Database, name: string): string[] {
  return (
    raw.pragma(`index_info('${name}')`) as Array<{
      name: string;
    }>
  ).map((column) => column.name);
}

describe('migration 0026 observability analytics indexes', () => {
  it('adds only the bounded analytics access paths with the intended column order', () => {
    db = openDb(dbFile);
    const raw = new BetterSqlite3(dbFile, { readonly: true });
    try {
      expect(raw.pragma('user_version', { simple: true })).toBe(28);
      expect(indexColumns(raw, 'idx_turns_workspace_started')).toEqual([
        'workspace_id',
        'started_at',
      ]);
      expect(
        indexColumns(raw, 'idx_scheduled_tasks_workspace_updated'),
      ).toEqual(['workspace_id', 'updated_at']);
      expect(
        indexColumns(raw, 'idx_agent_runs_source_workspace_created'),
      ).toEqual(['source_workspace_id', 'created_at']);
      expect(indexColumns(raw, 'idx_agent_dispatches_created_run')).toEqual([
        'created_at',
        'run_id',
      ]);
    } finally {
      raw.close();
    }
  });

  it('repairs a missing index even when user_version is already 28', async () => {
    db = openDb(dbFile);
    await db.destroy();
    db = undefined;

    const damaged = new BetterSqlite3(dbFile);
    try {
      damaged.exec('DROP INDEX idx_turns_workspace_started');
      expect(damaged.pragma('user_version', { simple: true })).toBe(28);
    } finally {
      damaged.close();
    }

    expect(() => {
      db = openDb(dbFile);
    }).not.toThrow();

    const repaired = new BetterSqlite3(dbFile, { readonly: true });
    try {
      expect(indexColumns(repaired, 'idx_turns_workspace_started')).toEqual([
        'workspace_id',
        'started_at',
      ]);
      expect(repaired.pragma('user_version', { simple: true })).toBe(28);
    } finally {
      repaired.close();
    }
  });

  it('is idempotent when every access path already exists', async () => {
    db = openDb(dbFile);
    await db.destroy();
    db = undefined;

    expect(() => {
      db = openDb(dbFile);
    }).not.toThrow();

    const raw = new BetterSqlite3(dbFile, { readonly: true });
    try {
      const names = raw
        .prepare(
          `SELECT name FROM sqlite_master
           WHERE type = 'index' AND name = 'idx_turns_workspace_started'`,
        )
        .all();
      expect(names).toHaveLength(1);
    } finally {
      raw.close();
    }
  });
});
