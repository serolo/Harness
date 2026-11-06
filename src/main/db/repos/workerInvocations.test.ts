import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import BetterSqlite3 from 'better-sqlite3';

import type { WorkerDelegationEvidence } from '@shared/delegation';
import { openDb, type AppDatabase } from '../index';
import { ProjectsRepo } from './projects';
import { TurnsRepo } from './turns';
import { WorkspacesRepo } from './workspaces';
import { WorkerInvocationsRepo } from './workerInvocations';

let root: string;
let dbPath: string;
let db: AppDatabase;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'harness-worker-invocations-'));
  dbPath = join(root, 'test.db');
  db = openDb(dbPath);
});

afterEach(async () => {
  await db.destroy();
  rmSync(root, { recursive: true, force: true });
});

async function seedIdentity(name = 'demo'): Promise<{
  projectId: string;
  workspaceId: string;
  turnId: string;
}> {
  const project = await new ProjectsRepo(db).create({
    name,
    originUrl: '',
    defaultBranch: 'main',
    repoPath: `/tmp/${name}`,
  });
  const workspace = await new WorkspacesRepo(db).create({
    projectId: project.id,
    name,
    branch: `agent/${name}`,
    baseBranch: 'main',
    harness: 'claude_code',
    status: 'idle',
  });
  const turn = await new TurnsRepo(db).create({
    workspaceId: workspace.id,
    idx: 0,
    status: 'streaming',
  });
  return {
    projectId: project.id,
    workspaceId: workspace.id,
    turnId: turn.id,
  };
}

function evidence(
  overrides: Partial<WorkerDelegationEvidence> = {},
): WorkerDelegationEvidence {
  return {
    invocationId: 'invocation-1',
    operation: 'bulk_read',
    provider: 'gemini',
    model: 'gemini-2.5-flash',
    status: 'completed',
    paths: ['src/large.ts'],
    inputBytes: 4_096,
    outputBytes: 256,
    usage: { inputTokens: 1_024, outputTokens: 64, totalTokens: 1_088 },
    estimatedCoordinatorTokensAvoided: 900,
    latencyMs: 1_500,
    createdAt: 1_785_000_000_000,
    ...overrides,
  };
}

describe('migration 0021 worker_invocations', () => {
  it('creates a metadata-only table with the expected indexes and constraints', () => {
    const raw = new BetterSqlite3(dbPath, { readonly: true });
    try {
      const columns = raw.pragma('table_info(worker_invocations)') as Array<{
        name: string;
      }>;
      expect(columns.map((column) => column.name)).toEqual([
        'id',
        'project_id',
        'workspace_id',
        'turn_id',
        'operation',
        'provider',
        'model',
        'status',
        'file_count',
        'input_bytes',
        'output_bytes',
        'worker_input_tokens',
        'worker_output_tokens',
        'worker_total_tokens',
        'worker_usage_reported',
        'estimated_avoided_tokens',
        'latency_ms',
        'fallback_reason',
        'created_at',
      ]);
      expect(columns.map((column) => column.name)).not.toEqual(
        expect.arrayContaining([
          'source',
          'content',
          'prompt',
          'answer',
          'generated_code',
          'stderr',
        ]),
      );
      const indexes = raw.pragma('index_list(worker_invocations)') as Array<{
        name: string;
      }>;
      expect(indexes.map((index) => index.name)).toEqual(
        expect.arrayContaining([
          'idx_worker_invocations_project_created',
          'idx_worker_invocations_turn',
        ]),
      );
    } finally {
      raw.close();
    }
  });
});

describe('WorkerInvocationsRepo', () => {
  it('persists content-free evidence and bounds the fallback reason', async () => {
    const identity = await seedIdentity();
    const fallbackReason = `provider failed\n${'x'.repeat(500)}\tsecret`;

    await new WorkerInvocationsRepo(db).record({
      ...identity,
      fileCount: 2,
      evidence: evidence({
        status: 'fallback',
        usage: undefined,
        fallbackReason,
      }),
    });

    const row = await db
      .selectFrom('worker_invocations')
      .selectAll()
      .where('id', '=', 'invocation-1')
      .executeTakeFirstOrThrow();
    expect(row).toMatchObject({
      operation: 'bulk_read',
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      status: 'fallback',
      file_count: 2,
      input_bytes: 4_096,
      output_bytes: 256,
      worker_input_tokens: null,
      worker_output_tokens: null,
      worker_total_tokens: null,
      worker_usage_reported: 0,
      estimated_avoided_tokens: 900,
      latency_ms: 1_500,
    });
    expect(row.fallback_reason).toHaveLength(300);
    expect(row.fallback_reason).not.toMatch(/[\r\n\t]/);
    expect(JSON.stringify(row)).not.toContain('src/large.ts');
  });

  it('aggregates one project and half-open month with a true median', async () => {
    const julyStart = new Date(2026, 6, 1).getTime();
    const augustStart = new Date(2026, 7, 1).getTime();
    const primary = await seedIdentity('primary');
    const other = await seedIdentity('other');
    const repo = new WorkerInvocationsRepo(db);

    const records: Array<Partial<WorkerDelegationEvidence>> = [
      {
        invocationId: 'completed-read',
        status: 'completed',
        inputBytes: 8_000,
        usage: { inputTokens: 2_000, outputTokens: 100 },
        estimatedCoordinatorTokensAvoided: 1_800,
        latencyMs: 100,
        createdAt: julyStart,
      },
      {
        invocationId: 'fallback-write',
        operation: 'code_write',
        provider: 'kimi',
        status: 'fallback',
        inputBytes: 2_000,
        usage: { outputTokens: 80 },
        estimatedCoordinatorTokensAvoided: 0,
        latencyMs: 300,
        createdAt: julyStart + 1,
      },
      {
        invocationId: 'failed-read',
        status: 'failed',
        inputBytes: 1_000,
        usage: undefined,
        estimatedCoordinatorTokensAvoided: 0,
        latencyMs: 200,
        createdAt: augustStart - 1,
      },
      {
        invocationId: 'cancelled-read',
        status: 'cancelled',
        inputBytes: 500,
        usage: undefined,
        estimatedCoordinatorTokensAvoided: 0,
        latencyMs: 9_999,
        createdAt: augustStart,
      },
    ];
    for (const record of records) {
      await repo.record({
        ...primary,
        fileCount: 1,
        evidence: evidence(record),
      });
    }
    await repo.record({
      ...other,
      fileCount: 1,
      evidence: evidence({
        invocationId: 'other-project',
        inputBytes: 99_999,
        latencyMs: 50,
        createdAt: julyStart + 2,
      }),
    });

    await expect(
      repo.monthly(primary.projectId, '2026-07', julyStart, augustStart),
    ).resolves.toEqual({
      projectId: primary.projectId,
      month: '2026-07',
      calls: 3,
      completedCalls: 1,
      fallbackCalls: 1,
      failedCalls: 1,
      cancelledCalls: 0,
      bytesShunted: 11_000,
      workerInputTokens: 2_000,
      workerOutputTokens: 180,
      workerTotalTokens: 2_180,
      workerUsageReportedCalls: 2,
      estimatedCoordinatorTokensAvoided: 1_800,
      medianLatencyMs: 200,
    });
  });

  it('returns zero totals and a null median for an empty month', async () => {
    const identity = await seedIdentity();

    await expect(
      new WorkerInvocationsRepo(db).monthly(
        identity.projectId,
        '2026-07',
        new Date(2026, 6, 1).getTime(),
        new Date(2026, 7, 1).getTime(),
      ),
    ).resolves.toMatchObject({
      calls: 0,
      completedCalls: 0,
      fallbackCalls: 0,
      failedCalls: 0,
      cancelledCalls: 0,
      bytesShunted: 0,
      workerInputTokens: 0,
      workerOutputTokens: 0,
      workerTotalTokens: 0,
      workerUsageReportedCalls: 0,
      estimatedCoordinatorTokensAvoided: 0,
      medianLatencyMs: null,
    });
  });
});
