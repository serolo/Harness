import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { removeTestDirectory } from '../../test-utils';
import { openDb, type AppDatabase } from '../index';
import {
  ObservabilityRepo,
  type ObservabilitySpanInsert,
} from './observability';
import { ProjectsRepo } from './projects';
import { ScheduledTasksRepo } from './tasks';
import { TurnsRepo } from './turns';
import { WorkerInvocationsRepo } from './workerInvocations';
import { WorkspacesRepo } from './workspaces';

let tmpDir: string;
let db: AppDatabase;
const TEST_NOW = Date.UTC(2026, 10, 15);

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'harness-observability-repo-'));
  db = openDb(join(tmpDir, 'test.db'));
});

afterEach(async () => {
  await db.destroy();
  removeTestDirectory(tmpDir);
});

function span(
  id: number,
  overrides: Partial<ObservabilitySpanInsert> = {},
): ObservabilitySpanInsert {
  return {
    traceId: id.toString(16).padStart(32, '0'),
    spanId: id.toString(16).padStart(16, '0'),
    parentSpanId: null,
    name: 'harness.agent.turn',
    scopeName: 'harness',
    scopeVersion: '1.0.0',
    startTime: id * 100,
    endTime: id * 100 + 25,
    durationMs: 25,
    statusCode: 1,
    errorType: null,
    attributesJson: JSON.stringify({ 'harness.turn.outcome': 'completed' }),
    resourceJson: JSON.stringify({ 'service.name': 'harness' }),
    localEntityType: 'turn',
    localEntityId: `turn-${id}`,
    createdAt: TEST_NOW + id * 100 + 25,
    ...overrides,
  };
}

describe('ObservabilityRepo', () => {
  it('writes a batch and returns a bounded trace in chronological order', async () => {
    const repo = new ObservabilityRepo(db);
    await repo.insertBatch([
      span(2, {
        parentSpanId: '0000000000000001',
        name: 'harness.worker.invoke',
        localEntityType: 'worker',
        localEntityId: 'worker-2',
      }),
      span(1),
    ]);

    await expect(repo.listByTrace(span(1).traceId, 20)).resolves.toEqual([
      expect.objectContaining({
        spanId: span(1).spanId,
        name: 'harness.agent.turn',
        localEntityId: 'turn-1',
      }),
    ]);
    await expect(repo.listByTrace(span(2).traceId, 20)).resolves.toEqual([
      expect.objectContaining({
        spanId: span(2).spanId,
        name: 'harness.worker.invoke',
        localEntityId: 'worker-2',
      }),
    ]);
  });

  it('rolls back the whole batch when one row violates storage constraints', async () => {
    const repo = new ObservabilityRepo(db);
    await expect(
      repo.insertBatch([span(1), span(2, { traceId: '', durationMs: -1 })]),
    ).rejects.toBeDefined();

    const rows = await db
      .selectFrom('observability_spans')
      .select('span_id')
      .execute();
    expect(rows).toEqual([]);
  });

  it('prunes expired rows and enforces the newest-row cap deterministically', async () => {
    const repo = new ObservabilityRepo(db, {
      retentionMs: 1_000,
      maxRows: 3,
      now: () => 10_000,
    });
    await repo.insertBatch([
      span(1, { createdAt: 1_000 }),
      span(2, { createdAt: 9_001 }),
      span(3, { createdAt: 9_002 }),
      span(4, { createdAt: 9_003 }),
      span(5, { createdAt: 9_004 }),
    ]);

    await expect(repo.prune(10_000)).resolves.toEqual({
      expired: 0,
      overflow: 0,
    });
    const retained = await db
      .selectFrom('observability_spans')
      .select(['span_id', 'created_at'])
      .orderBy('created_at', 'asc')
      .execute();
    expect(retained.map((row) => row.created_at)).toEqual([
      9_002, 9_003, 9_004,
    ]);
  });

  it('clears only observability rows and reports the exact deleted count', async () => {
    const repo = new ObservabilityRepo(db);
    await repo.insertBatch([span(1), span(2)]);

    await expect(repo.clear()).resolves.toBe(2);
    await expect(repo.clear()).resolves.toBe(0);
    const tables = await db
      .selectFrom('turns')
      .select(({ fn }) => fn.countAll<number>().as('count'))
      .executeTakeFirstOrThrow();
    expect(Number(tables.count)).toBe(0);
  });

  it('projects authoritative turns and workers with bounded span-derived analytics', async () => {
    const startAt = Date.UTC(2026, 10, 1);
    const project = await new ProjectsRepo(db).create({
      name: 'Analytics',
      originUrl: '',
      defaultBranch: 'main',
      repoPath: tmpDir,
    });
    const workspace = await new WorkspacesRepo(db).create({
      projectId: project.id,
      name: 'Local',
      branch: 'agent/local',
      baseBranch: 'main',
      harness: 'codex',
      status: 'idle',
    });
    const turns = new TurnsRepo(db);
    const completed = await turns.create({
      workspaceId: workspace.id,
      idx: 0,
      status: 'streaming',
      harness: 'codex',
      model: 'gpt-6.1-sol',
      mode: 'default',
      startedAt: startAt + 100,
    });
    await turns.setStatus(completed.id, 'completed', {
      endedAt: startAt + 200,
      inputTokens: 1_000,
      outputTokens: 200,
      cachedInputTokens: 400,
      costMicros: 500_000,
    });
    const failed = await turns.create({
      workspaceId: workspace.id,
      idx: 1,
      status: 'streaming',
      harness: 'claude_code',
      model: 'claude-safe',
      mode: 'plan',
      startedAt: startAt + 300,
    });
    await turns.setStatus(failed.id, 'error', { endedAt: startAt + 500 });
    const interrupted = await turns.create({
      workspaceId: workspace.id,
      idx: 2,
      status: 'streaming',
      harness: 'cursor',
      startedAt: startAt + 600,
    });
    await turns.setStatus(interrupted.id, 'interrupted', {
      endedAt: startAt + 1_500,
    });

    const traceId = 'a'.repeat(32);
    const repo = new ObservabilityRepo(db);
    await repo.insertBatch([
      span(1, {
        traceId,
        spanId: '1'.repeat(16),
        startTime: startAt + 100,
        endTime: startAt + 200,
        durationMs: 100,
        localEntityId: completed.id,
        attributesJson: JSON.stringify({
          'harness.turn.outcome': 'completed',
          'harness.count.tool_uses': 4,
          'harness.count.file_edits': 2,
          'harness.count.questions': 1,
          'harness.count.permission_requests': 1,
          'harness.count.compactions': 1,
          'harness.time_to_first_output_ms': 10,
        }),
        eventsJson: JSON.stringify([
          {
            name: 'harness.agent.context_compacted',
            timeMs: startAt + 150,
            attributes: {
              'harness.compaction.pre_tokens': 900,
              'harness.compaction.post_tokens': 300,
            },
          },
          {
            name: 'harness.knowledge.status',
            timeMs: startAt + 160,
            attributes: { 'harness.knowledge.status': 'read' },
          },
        ]),
        createdAt: startAt + 200,
      }),
      span(2, {
        traceId: 'b'.repeat(32),
        spanId: '2'.repeat(16),
        startTime: startAt + 300,
        endTime: startAt + 500,
        durationMs: 200,
        statusCode: 2,
        errorType: 'provider',
        localEntityId: failed.id,
        attributesJson: JSON.stringify({
          'harness.turn.outcome': 'error',
          'harness.time_to_first_output_ms': 50,
        }),
        createdAt: startAt + 500,
      }),
      span(3, {
        traceId,
        spanId: '3'.repeat(16),
        parentSpanId: '1'.repeat(16),
        name: 'harness.worker.invoke',
        startTime: startAt + 120,
        endTime: startAt + 180,
        durationMs: 60,
        localEntityType: 'worker',
        localEntityId: 'worker-local-id',
        attributesJson: JSON.stringify({
          'gen_ai.provider.name': 'gemini',
          'harness.worker.operation': 'bulk_read',
          'harness.worker.outcome': 'completed',
        }),
        createdAt: startAt + 180,
      }),
    ]);
    await new WorkerInvocationsRepo(db).record({
      projectId: project.id,
      workspaceId: workspace.id,
      turnId: completed.id,
      fileCount: 2,
      evidence: {
        invocationId: 'worker-local-id',
        operation: 'bulk_read',
        provider: 'gemini',
        status: 'completed',
        inputBytes: 100,
        outputBytes: 50,
        usage: { totalTokens: 75 },
        estimatedCoordinatorTokensAvoided: 600,
        latencyMs: 60,
        createdAt: startAt + 120,
      },
    });

    const summary = await repo.summary({
      startAt,
      endAt: startAt + 24 * 60 * 60 * 1_000,
      projectId: project.id,
    });
    expect(summary).toMatchObject({
      coverage: { eligibleTurns: 3, instrumentedTurns: 2, percentage: 67 },
      overview: {
        turns: 3,
        completed: 1,
        error: 1,
        interrupted: 1,
        estimatedCostMicros: 500_000,
        inputTokens: 1_000,
        outputTokens: 200,
        cachedInputTokens: 400,
        completedRate: 33,
        errorRate: 33,
        interruptedRate: 33,
      },
      performance: {
        turnDurationP50Ms: 200,
        turnDurationP95Ms: 900,
        firstOutputP50Ms: 10,
        firstOutputP95Ms: 50,
      },
      interaction: {
        observedTurns: 2,
        toolUses: 4,
        fileEdits: 2,
        questions: 1,
        permissionRequests: 1,
        compactions: 1,
        toolUsesPerTurn: 2,
        fileEditsPerTurn: 1,
        questionsPerTurn: 0.5,
        permissionRequestsPerTurn: 0.5,
      },
      knowledge: {
        statusReported: 1,
        notConfigured: 0,
        read: 1,
        configuredRate: 100,
        usedRate: 100,
        noResultRate: 0,
        fallbackRate: 0,
      },
      efficiency: {
        cacheReadPercentage: 40,
        tokensPerCompletedTurn: 1_200,
        compactionPreTokens: 900,
        compactionPostTokens: 300,
      },
      delegation: {
        calls: 1,
        completedCalls: 1,
        workerTokens: 75,
        latencyP50Ms: 60,
        latencyP95Ms: 60,
        estimatedCoordinatorTokensAvoided: 600,
      },
    });
    expect(summary.daily).toEqual([
      {
        day: '2026-11-01',
        turns: 3,
        completed: 1,
        error: 1,
        interrupted: 1,
      },
    ]);
    expect(summary.breakdowns.origin).toEqual([{ label: 'unknown', turns: 3 }]);
    expect(summary.recentTraces).toHaveLength(2);

    const detail = await repo.traceDetail(traceId);
    expect(detail).toMatchObject({
      traceId,
      displayLabel: 'Turn 1',
      durationMs: 100,
      spans: [
        expect.objectContaining({
          name: 'harness.agent.turn',
          startOffsetMs: 0,
          durationMs: 100,
          outcome: 'completed',
        }),
        expect.objectContaining({
          name: 'harness.worker.invoke',
          startOffsetMs: 20,
          durationMs: 60,
          provider: 'gemini',
        }),
      ],
    });
    expect(detail?.events).toContainEqual(
      expect.objectContaining({
        name: 'harness.agent.context_compacted',
        offsetMs: 50,
      }),
    );
    expect(JSON.stringify(detail)).not.toContain('attributes_json');
    expect(JSON.stringify(detail)).not.toContain('worker-local-id');
  });

  it('defines empty, singleton, and abusive analytics range behavior', async () => {
    const repo = new ObservabilityRepo(db);
    const startAt = Date.UTC(2026, 6, 1);
    await expect(
      repo.summary({ startAt, endAt: startAt + 1 }),
    ).resolves.toMatchObject({
      coverage: { eligibleTurns: 0, instrumentedTurns: 0, percentage: 0 },
      performance: {
        turnDurationP50Ms: null,
        turnDurationP95Ms: null,
        firstOutputP50Ms: null,
        firstOutputP95Ms: null,
      },
    });
    await expect(
      repo.summary({
        startAt,
        endAt: startAt + 367 * 24 * 60 * 60 * 1_000,
      }),
    ).rejects.toThrow(/366 days/);
    await expect(repo.traceDetail('f'.repeat(32))).resolves.toBeNull();
  });

  it('keeps workspace summaries and trace detail isolated from sibling workspaces', async () => {
    const startAt = Date.UTC(2026, 10, 1);
    const project = await new ProjectsRepo(db).create({
      name: 'Shared project',
      originUrl: '',
      defaultBranch: 'main',
      repoPath: tmpDir,
    });
    const workspaces = new WorkspacesRepo(db);
    const workspaceA = await workspaces.create({
      projectId: project.id,
      name: 'Alpha',
      branch: 'agent/alpha',
      baseBranch: 'main',
      harness: 'codex',
      status: 'idle',
    });
    const workspaceB = await workspaces.create({
      projectId: project.id,
      name: 'Beta',
      branch: 'agent/beta',
      baseBranch: 'main',
      harness: 'claude_code',
      status: 'idle',
    });
    const turns = new TurnsRepo(db);
    const turnA = await turns.create({
      workspaceId: workspaceA.id,
      idx: 0,
      status: 'streaming',
      harness: 'codex',
      model: 'workspace-a-model',
      mode: 'default',
      startedAt: startAt + 100,
    });
    await turns.setStatus(turnA.id, 'completed', {
      endedAt: startAt + 300,
      inputTokens: 100,
      outputTokens: 10,
      costMicros: 1_000,
    });
    const turnB = await turns.create({
      workspaceId: workspaceB.id,
      idx: 0,
      status: 'streaming',
      harness: 'claude_code',
      model: 'workspace-b-model',
      mode: 'plan',
      startedAt: startAt + 400,
    });
    await turns.setStatus(turnB.id, 'error', {
      endedAt: startAt + 900,
      inputTokens: 9_000,
      outputTokens: 900,
      costMicros: 99_000,
    });
    const scheduled = await new ScheduledTasksRepo(db).create({
      workspaceId: workspaceA.id,
      prompt: 'private prompt never enters analytics',
    });
    await new ScheduledTasksRepo(db).setState(scheduled.id, 'done', {
      turnId: turnA.id,
    });

    const traceA = 'a'.repeat(32);
    const traceB = 'b'.repeat(32);
    const repo = new ObservabilityRepo(db);
    await repo.insertBatch([
      span(101, {
        traceId: traceA,
        spanId: '1'.repeat(16),
        startTime: startAt + 100,
        endTime: startAt + 300,
        durationMs: 200,
        localEntityId: turnA.id,
        attributesJson: JSON.stringify({
          'harness.turn.outcome': 'completed',
          'harness.count.tool_uses': 2,
        }),
        createdAt: startAt + 300,
      }),
      span(102, {
        traceId: traceB,
        spanId: '2'.repeat(16),
        startTime: startAt + 400,
        endTime: startAt + 900,
        durationMs: 500,
        statusCode: 2,
        errorType: 'provider',
        localEntityId: turnB.id,
        attributesJson: JSON.stringify({
          'harness.turn.outcome': 'error',
          'harness.count.tool_uses': 99,
        }),
        createdAt: startAt + 900,
      }),
    ]);
    const workerRepo = new WorkerInvocationsRepo(db);
    await workerRepo.record({
      projectId: project.id,
      workspaceId: workspaceA.id,
      turnId: turnA.id,
      fileCount: 1,
      evidence: {
        operation: 'bulk_read',
        provider: 'gemini',
        status: 'completed',
        inputBytes: 10,
        outputBytes: 5,
        usage: { totalTokens: 20 },
        estimatedCoordinatorTokensAvoided: 30,
        latencyMs: 40,
        createdAt: startAt + 150,
      },
    });
    await workerRepo.record({
      projectId: project.id,
      workspaceId: workspaceB.id,
      turnId: turnB.id,
      fileCount: 2,
      evidence: {
        operation: 'code_write',
        provider: 'kimi',
        status: 'failed',
        inputBytes: 100,
        outputBytes: 50,
        usage: { totalTokens: 2_000 },
        estimatedCoordinatorTokensAvoided: 3_000,
        latencyMs: 4_000,
        createdAt: startAt + 450,
      },
    });

    const summary = await repo.summaryForWorkspace({
      workspaceId: workspaceA.id,
      startAt,
      endAt: startAt + 24 * 60 * 60 * 1_000,
    });
    expect(summary).toMatchObject({
      coverage: { eligibleTurns: 1, instrumentedTurns: 1, percentage: 100 },
      overview: {
        turns: 1,
        completed: 1,
        error: 0,
        inputTokens: 100,
        outputTokens: 10,
        estimatedCostMicros: 1_000,
      },
      interaction: { toolUses: 2 },
      delegation: {
        calls: 1,
        completedCalls: 1,
        failedCalls: 0,
        workerTokens: 20,
        estimatedCoordinatorTokensAvoided: 30,
      },
      breakdowns: {
        provider: [{ label: 'codex', turns: 1 }],
        model: [{ label: 'workspace-a-model', turns: 1 }],
        mode: [{ label: 'default', turns: 1 }],
        origin: [{ label: 'scheduled', turns: 1 }],
      },
      recentTraces: [expect.objectContaining({ traceId: traceA })],
    });
    expect(JSON.stringify(summary)).not.toContain('workspace-b-model');
    await expect(
      repo.traceDetailForWorkspace(traceA, workspaceA.id),
    ).resolves.toMatchObject({ traceId: traceA, displayLabel: 'Turn 1' });
    await expect(
      repo.traceDetailForWorkspace(traceB, workspaceA.id),
    ).resolves.toBeNull();
  });
});
