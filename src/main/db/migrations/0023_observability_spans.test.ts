import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import BetterSqlite3 from 'better-sqlite3';

import { removeTestDirectory } from '../../test-utils';
import { openDb, type AppDatabase } from '../index';

let tmpDir: string;
let dbFile: string;
let db: AppDatabase;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'harness-observability-migration-'));
  dbFile = join(tmpDir, 'test.db');
  db = openDb(dbFile);
});

afterEach(async () => {
  await db.destroy();
  removeTestDirectory(tmpDir);
});

describe('migration 0023 observability spans', () => {
  it('creates only bounded metadata columns and the required query indexes', () => {
    const raw = new BetterSqlite3(dbFile, { readonly: true });
    try {
      const columns = raw.pragma('table_info(observability_spans)') as Array<{
        name: string;
        notnull: number;
      }>;
      expect(columns.map((column) => column.name)).toEqual([
        'trace_id',
        'span_id',
        'parent_span_id',
        'name',
        'scope_name',
        'scope_version',
        'start_time',
        'end_time',
        'duration_ms',
        'status_code',
        'error_type',
        'attributes_json',
        'resource_json',
        'events_json',
        'local_entity_type',
        'local_entity_id',
        'created_at',
      ]);
      expect(columns.map((column) => column.name)).not.toEqual(
        expect.arrayContaining([
          'prompt',
          'response',
          'path',
          'command',
          'error_message',
          'account_id',
          'session_id',
        ]),
      );
      expect(
        columns.find((column) => column.name === 'parent_span_id')?.notnull,
      ).toBe(0);
      expect(
        columns.find((column) => column.name === 'local_entity_id')?.notnull,
      ).toBe(0);

      const indexes = raw.pragma('index_list(observability_spans)') as Array<{
        name: string;
      }>;
      expect(indexes.map((index) => index.name)).toEqual(
        expect.arrayContaining([
          'idx_observability_spans_time',
          'idx_observability_spans_trace',
          'idx_observability_spans_entity_time',
        ]),
      );
    } finally {
      raw.close();
    }
  });

  it('enforces span identity and numeric duration constraints', () => {
    const raw = new BetterSqlite3(dbFile);
    try {
      const insert = raw.prepare(`
        INSERT INTO observability_spans (
          trace_id, span_id, parent_span_id, name, scope_name, scope_version,
          start_time, end_time, duration_ms, status_code, error_type,
          attributes_json, resource_json, events_json,
          local_entity_type, local_entity_id, created_at
        ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, NULL, '{}', '{}', '[]', NULL, NULL, ?)
      `);
      insert.run(
        'a'.repeat(32),
        'b'.repeat(16),
        'harness.agent.turn',
        'harness',
        '1.0.0',
        100,
        110,
        10,
        1,
        110,
      );

      expect(() =>
        insert.run(
          'a'.repeat(32),
          'b'.repeat(16),
          'harness.agent.turn',
          'harness',
          '1.0.0',
          100,
          99,
          -1,
          1,
          110,
        ),
      ).toThrow();
      expect(() =>
        raw
          .prepare(
            `INSERT INTO observability_spans (
              trace_id, span_id, name, scope_name, start_time, end_time,
              duration_ms, status_code, error_type, attributes_json,
              resource_json, events_json, created_at
            ) VALUES (?, ?, 'harness.agent.turn', 'harness', 1, 2, 1, 2,
              'private raw error', '{}', '{}', '[]', 2)`,
          )
          .run('c'.repeat(32), 'd'.repeat(16)),
      ).toThrow();
    } finally {
      raw.close();
    }
  });
});
