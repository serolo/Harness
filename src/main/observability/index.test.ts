import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { removeTestDirectory } from '../test-utils';
import { openDb, type AppDatabase } from '../db';
import { ObservabilityService } from '.';

let tmpDir: string;
let db: AppDatabase;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'harness-observability-service-'));
  db = openDb(join(tmpDir, 'test.db'));
});

afterEach(async () => {
  await db.destroy();
  removeTestDirectory(tmpDir);
  vi.unstubAllGlobals();
});

describe('ObservabilityService', () => {
  it('records locally without initializing or calling a network transport', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const service = await ObservabilityService.create({
      db,
      serviceVersion: '1.2.3',
      environment: 'test',
      log: vi.fn(),
    });

    const span = service.tracer.startSpan('harness.agent.turn', {
      attributes: {
        'gen_ai.operation.name': 'invoke_agent',
        'gen_ai.provider.name': 'codex',
        'harness.turn.outcome': 'completed',
      },
    });
    span.end();
    await service.forceFlush();

    const row = await db
      .selectFrom('observability_spans')
      .select(['resource_json', 'attributes_json'])
      .executeTakeFirstOrThrow();
    expect(JSON.parse(row.resource_json)).toEqual({
      'service.name': 'harness',
      'service.version': '1.2.3',
      'os.type': process.platform,
      'host.arch': process.arch,
      'deployment.environment.name': 'test',
    });
    expect(JSON.parse(row.attributes_json)).toMatchObject({
      'gen_ai.provider.name': 'codex',
      'harness.turn.outcome': 'completed',
    });
    expect(fetch).not.toHaveBeenCalled();

    await service.shutdown();
  });

  it('flushes and shuts down idempotently even when no spans were created', async () => {
    const service = await ObservabilityService.create({
      db,
      serviceVersion: '1.2.3',
      environment: 'test',
      log: vi.fn(),
    });

    await expect(service.forceFlush()).resolves.toBeUndefined();
    await expect(service.shutdown()).resolves.toBeUndefined();
    await expect(service.shutdown()).resolves.toBeUndefined();
  });
});
