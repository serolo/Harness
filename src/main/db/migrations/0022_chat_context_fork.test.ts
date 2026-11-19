import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import BetterSqlite3 from 'better-sqlite3';

import { runMigrations } from './index';

let tmpDir: string;
let db: BetterSqlite3.Database;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'harness-chat-fork-migration-'));
  db = new BetterSqlite3(join(tmpDir, 'test.db'));
});

afterEach(() => {
  db.close();
  rmSync(tmpDir, { recursive: true, force: true });
});

describe('migration 0022 chat context fork seed', () => {
  it('adds backward-compatible fork seed columns and stays idempotent', () => {
    runMigrations(db);

    const columns = db
      .prepare('PRAGMA table_info(chat_contexts)')
      .all() as Array<{
      name: string;
      notnull: number;
      dflt_value: string | null;
    }>;
    expect(columns).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'fork_session',
          notnull: 1,
          dflt_value: '0',
        }),
        expect.objectContaining({ name: 'initial_harness' }),
        expect.objectContaining({ name: 'initial_model' }),
      ]),
    );
    expect(db.pragma('user_version', { simple: true })).toBe(27);

    runMigrations(db);
    expect(db.pragma('user_version', { simple: true })).toBe(27);
    const names = (
      db.prepare('PRAGMA table_info(chat_contexts)').all() as Array<{
        name: string;
      }>
    ).map((column) => column.name);
    expect(names.filter((name) => name === 'fork_session')).toHaveLength(1);
  });
});
