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
  tmpDir = mkdtempSync(join(tmpdir(), 'harness-workspace-metrics-migration-'));
  dbFile = join(tmpDir, 'test.db');
});

afterEach(async () => {
  await db?.destroy();
  db = undefined;
  removeTestDirectory(tmpDir);
});

describe('migration 0025 workspace worker metrics', () => {
  it('adds the workspace/time access path and remains idempotent', async () => {
    db = openDb(dbFile);
    const raw = new BetterSqlite3(dbFile, { readonly: true });
    try {
      expect(raw.pragma('user_version', { simple: true })).toBe(27);
      const indexes = raw.pragma('index_list(worker_invocations)') as Array<{
        name: string;
      }>;
      expect(indexes.map((index) => index.name)).toContain(
        'idx_worker_invocations_workspace_created',
      );
      const columns = raw.pragma(
        "index_info('idx_worker_invocations_workspace_created')",
      ) as Array<{ name: string }>;
      expect(columns.map((column) => column.name)).toEqual([
        'workspace_id',
        'created_at',
      ]);
    } finally {
      raw.close();
    }

    await db.destroy();
    db = undefined;
    expect(() => {
      db = openDb(dbFile);
    }).not.toThrow();
    const reopened = new BetterSqlite3(dbFile, { readonly: true });
    try {
      const matchingIndexes = reopened
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_worker_invocations_workspace_created'",
        )
        .all();
      expect(matchingIndexes).toHaveLength(1);
    } finally {
      reopened.close();
    }
  });
});
