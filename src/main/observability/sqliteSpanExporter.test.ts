import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ReadableSpan } from '@opentelemetry/sdk-trace-base';

import { removeTestDirectory } from '../test-utils';
import { openDb, type AppDatabase } from '../db';
import { ObservabilityRepo } from '../db/repos/observability';
import { SqliteSpanExporter } from './sqliteSpanExporter';
import type { SanitizedPortableSpan } from './sqliteSpanExporter';

let tmpDir: string;
let db: AppDatabase;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'harness-sqlite-span-exporter-'));
  db = openDb(join(tmpDir, 'test.db'));
});

afterEach(async () => {
  await db.destroy();
  removeTestDirectory(tmpDir);
});

function readableSpan(overrides: Partial<ReadableSpan> = {}): ReadableSpan {
  return {
    name: 'harness.agent.turn',
    kind: 0,
    spanContext: () => ({
      traceId: 'a'.repeat(32),
      spanId: 'b'.repeat(16),
      traceFlags: 1,
    }),
    parentSpanContext: undefined,
    startTime: [1_000, 0],
    endTime: [1_001, 250_000_000],
    status: { code: 1 },
    attributes: {
      'gen_ai.provider.name': 'codex',
      'harness.turn.outcome': 'completed',
      prompt: 'private prompt',
      path: '/Users/person/private/repo',
    },
    links: [],
    events: [
      {
        name: 'harness.agent.tool_used',
        time: [1_000, 500_000_000],
        attributes: {
          'harness.tool.category': 'read',
          input: '/Users/person/private/repo/secret.ts',
        },
        droppedAttributesCount: 0,
      },
    ],
    duration: [1, 250_000_000],
    ended: true,
    resource: {
      attributes: {
        'service.name': 'harness',
        'service.version': '1.2.3',
        'host.name': 'private-host',
      },
      asyncAttributesPending: false,
    },
    instrumentationScope: { name: 'harness', version: '1.0.0' },
    droppedAttributesCount: 0,
    droppedEventsCount: 0,
    droppedLinksCount: 0,
    ...overrides,
  } as ReadableSpan;
}

function exportSpans(
  exporter: SqliteSpanExporter,
  spans: ReadableSpan[],
): Promise<{ code: number; error?: Error }> {
  return new Promise((resolve) => exporter.export(spans, resolve));
}

describe('SqliteSpanExporter', () => {
  it('persists one sanitized projection per completed span', async () => {
    const portableExport = vi.fn(
      async (_spans: readonly SanitizedPortableSpan[]) => undefined,
    );
    const exporter = new SqliteSpanExporter(
      new ObservabilityRepo(db, { now: () => 1_002_000 }),
      { sanitizedSinks: [{ export: portableExport }] },
    );

    await expect(
      exportSpans(exporter, [
        readableSpan({
          attributes: {
            'gen_ai.provider.name': 'codex',
            'harness.turn.outcome': 'completed',
            'harness.internal.local_entity.type': 'turn',
            'harness.internal.local_entity.id': 'local-turn-id',
            prompt: 'private prompt',
          },
        }),
      ]),
    ).resolves.toMatchObject({
      code: 0,
    });
    const row = await db
      .selectFrom('observability_spans')
      .selectAll()
      .executeTakeFirstOrThrow();
    expect(row).toMatchObject({
      trace_id: 'a'.repeat(32),
      span_id: 'b'.repeat(16),
      name: 'harness.agent.turn',
      duration_ms: 1_250,
    });
    expect(JSON.parse(row.attributes_json)).toEqual({
      'gen_ai.provider.name': 'codex',
      'harness.turn.outcome': 'completed',
    });
    expect(JSON.parse(row.resource_json)).toEqual({
      'service.name': 'harness',
      'service.version': '1.2.3',
    });
    expect(JSON.stringify(row)).not.toContain('private prompt');
    expect(JSON.stringify(row)).not.toContain('/Users/person');
    expect(JSON.stringify(row)).not.toContain('private-host');
    expect(portableExport).toHaveBeenCalledOnce();
    const portable = JSON.stringify(portableExport.mock.calls[0]?.[0]);
    expect(portable).not.toContain('local-turn-id');
    expect(portable).not.toContain('private prompt');
    expect(portable).toContain('harness.turn.outcome');
  });

  it('drops unknown spans rather than persisting an open-ended payload', async () => {
    const exporter = new SqliteSpanExporter(new ObservabilityRepo(db));

    await expect(
      exportSpans(exporter, [
        readableSpan({ name: 'third.party.dynamic.span' }),
      ]),
    ).resolves.toMatchObject({ code: 0 });
    const rows = await db
      .selectFrom('observability_spans')
      .select('span_id')
      .execute();
    expect(rows).toEqual([]);
  });

  it('reports export failure through the callback without throwing or leaking row data', async () => {
    const error = new Error(
      'database unavailable /Users/person/private token=secret',
    );
    const log = vi.fn();
    const repo = {
      insertBatch: vi.fn().mockRejectedValue(error),
    } as unknown as ObservabilityRepo;
    const exporter = new SqliteSpanExporter(repo, { log });

    await expect(
      exportSpans(exporter, [readableSpan()]),
    ).resolves.toMatchObject({
      code: 1,
      error: { message: 'local span export failed' },
    });
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(log.mock.calls)).not.toContain('/Users/person');
    expect(JSON.stringify(log.mock.calls)).not.toContain('token=secret');
  });

  it('isolates synchronous and asynchronous sanitized fan-out failures', async () => {
    const log = vi.fn();
    const exporter = new SqliteSpanExporter(
      new ObservabilityRepo(db, { now: () => 1_002_000 }),
      {
        log,
        sanitizedSinks: [
          {
            export: () => {
              throw new Error('/private/synchronous sink detail');
            },
          },
          {
            export: async () => {
              throw new Error('/private/asynchronous sink detail');
            },
          },
        ],
      },
    );

    await expect(exportSpans(exporter, [readableSpan()])).resolves.toEqual({
      code: 0,
    });
    expect(log).toHaveBeenCalledWith(
      '[observability] sanitized fan-out sink failed',
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain('/private');
  });

  it('reports expired and overflow pruning performed by routine exports', async () => {
    const uniqueSpan = (
      id: string,
      startMs: number,
      endMs: number,
    ): ReadableSpan =>
      readableSpan({
        spanContext: () => ({
          traceId: id.repeat(32),
          spanId: id.repeat(16),
          traceFlags: 1,
        }),
        startTime: [Math.floor(startMs / 1_000), (startMs % 1_000) * 1_000_000],
        endTime: [Math.floor(endMs / 1_000), (endMs % 1_000) * 1_000_000],
        duration: [0, (endMs - startMs) * 1_000_000],
      });
    const seedExporter = new SqliteSpanExporter(
      new ObservabilityRepo(db, {
        retentionMs: 100_000,
        maxRows: 10,
        now: () => 10_000,
      }),
    );
    await expect(
      exportSpans(seedExporter, [
        uniqueSpan('1', 900, 1_000),
        uniqueSpan('2', 8_901, 9_001),
        uniqueSpan('3', 8_902, 9_002),
      ]),
    ).resolves.toEqual({ code: 0 });

    const onPrune = vi.fn();
    const exporter = new SqliteSpanExporter(
      new ObservabilityRepo(db, {
        retentionMs: 1_000,
        maxRows: 2,
        now: () => 10_000,
        onPrune,
      }),
    );
    await expect(
      exportSpans(exporter, [uniqueSpan('4', 9_400, 9_500)]),
    ).resolves.toEqual({ code: 0 });

    expect(onPrune).toHaveBeenCalledWith({ expired: 1, overflow: 1 });
    await expect(
      db
        .selectFrom('observability_spans')
        .select(({ fn }) => fn.countAll<number>().as('count'))
        .executeTakeFirstOrThrow(),
    ).resolves.toMatchObject({ count: 2 });
  });

  it('keeps storage fail-open when prune health accounting throws', async () => {
    const exporter = new SqliteSpanExporter(
      new ObservabilityRepo(db, {
        now: () => 1_002_000,
        onPrune: () => {
          throw new Error('health recorder unavailable');
        },
      }),
    );

    await expect(exportSpans(exporter, [readableSpan()])).resolves.toEqual({
      code: 0,
    });
    await expect(
      db.selectFrom('observability_spans').select('span_id').execute(),
    ).resolves.toHaveLength(1);
  });

  it('shutdown is idempotent and rejects no subsequent lifecycle call', async () => {
    const exporter = new SqliteSpanExporter(new ObservabilityRepo(db));
    await expect(exporter.shutdown()).resolves.toBeUndefined();
    await expect(exporter.shutdown()).resolves.toBeUndefined();
  });
});
