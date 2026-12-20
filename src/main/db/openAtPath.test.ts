import { mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import BetterSqlite3 from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { AppError } from '../error';
import { removeTestDirectory } from '../test-utils';
import { LATEST_SCHEMA_VERSION } from './migrations';
import {
  openCurrentSchemaReadOnly,
  openDbAtPath,
  type AppDatabase,
} from './openAtPath';

let root: string | undefined;
let database: AppDatabase | undefined;

afterEach(async () => {
  await database?.destroy();
  database = undefined;
  if (root) removeTestDirectory(root);
  root = undefined;
});

function createCurrentDatabase(): string {
  root = mkdtempSync(join(tmpdir(), 'harness-open-path-'));
  const path = join(root, 'app.db');
  database = openDbAtPath(path);
  return path;
}

describe('openDbAtPath', () => {
  it('opens a migrated WAL database without importing Electron path discovery', async () => {
    const path = createCurrentDatabase();
    await database?.destroy();
    database = undefined;

    const sqlite = new BetterSqlite3(path, { readonly: true });
    try {
      expect(sqlite.pragma('journal_mode', { simple: true })).toBe('wal');
      expect(sqlite.pragma('user_version', { simple: true })).toBe(
        LATEST_SCHEMA_VERSION,
      );
    } finally {
      sqlite.close();
    }
  });
});

describe('openCurrentSchemaReadOnly', () => {
  it('opens the existing canonical database without changing its bytes', async () => {
    const path = createCurrentDatabase();
    await database?.destroy();
    database = undefined;
    const before = readFileSync(path);

    database = openCurrentSchemaReadOnly(path);
    expect(await database.selectFrom('projects').selectAll().execute()).toEqual(
      [],
    );
    await database.destroy();
    database = undefined;

    expect(readFileSync(path)).toEqual(before);
  });

  it('rejects missing, symlinked, and non-current databases without creating them', async () => {
    root = mkdtempSync(join(tmpdir(), 'harness-open-path-'));
    const missing = join(root, 'missing.db');
    expect(() => openCurrentSchemaReadOnly(missing)).toThrow(AppError);

    const old = join(root, 'old.db');
    const raw = new BetterSqlite3(old);
    raw.exec('CREATE TABLE projects (id TEXT PRIMARY KEY)');
    raw.pragma('user_version = 1');
    raw.close();
    expect(() => openCurrentSchemaReadOnly(old)).toThrowError(
      expect.objectContaining({
        code: 'conflict',
        details: { category: 'migration_required' },
      }),
    );

    const link = join(root, 'linked.db');
    symlinkSync(old, link);
    expect(() => openCurrentSchemaReadOnly(link)).toThrowError(
      expect.objectContaining({ code: 'invalid_input' }),
    );
    expect(() => readFileSync(missing)).toThrow();
  });

  it('rejects a database whose version marker lies about required read-model columns', () => {
    root = mkdtempSync(join(tmpdir(), 'harness-open-path-'));
    const path = join(root, 'invalid.db');
    writeFileSync(path, Buffer.alloc(0));
    const raw = new BetterSqlite3(path);
    raw.exec('CREATE TABLE projects (id TEXT PRIMARY KEY)');
    raw.pragma(`user_version = ${LATEST_SCHEMA_VERSION}`);
    raw.close();

    expect(() => openCurrentSchemaReadOnly(path)).toThrowError(
      expect.objectContaining({
        code: 'conflict',
        details: { category: 'migration_required' },
      }),
    );
  });
});
