import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type {
  LocalAnalyticsMetricId,
  LocalAnalyticsMetricValue,
} from '@shared/observability';
import { removeTestDirectory } from '../../test-utils';
import { openDb, type AppDatabase } from '../index';
import {
  ObservabilityRepo,
  type ObservabilitySpanInsert,
} from './observability';
import { ObservabilityAnalyticsRepo } from './observabilityAnalytics';
import { ProjectsRepo } from './projects';
import { TurnsRepo } from './turns';
import { WorkspacesRepo } from './workspaces';

const RANGE_START = Date.UTC(2026, 10, 1);
const RANGE_END = Date.UTC(2026, 11, 1);

let tmpDir: string;
let db: AppDatabase;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'harness-observability-v2-'));
  db = openDb(join(tmpDir, 'test.db'));
});

afterEach(async () => {
  await db.destroy();
  removeTestDirectory(tmpDir);
});

function metric(
  values: readonly LocalAnalyticsMetricValue[],
  id: LocalAnalyticsMetricId,
): LocalAnalyticsMetricValue {
  const value = values.find((candidate) => candidate.metricId === id);
  expect(value, `missing metric ${id}`).toBeDefined();
  return value!;
}

function span(
  id: number,
  turnId: string,
  attributes: Record<string, unknown>,
  events: unknown[] = [],
): ObservabilitySpanInsert {
  return {
    traceId: id.toString(16).padStart(32, '0'),
    spanId: id.toString(16).padStart(16, '0'),
    parentSpanId: null,
    name: 'harness.agent.turn',
    scopeName: 'com.harness.desktop',
    scopeVersion: '1.0.0',
    startTime: RANGE_START + id * 1_000,
    endTime: RANGE_START + id * 1_000 + 500,
    durationMs: 500,
    statusCode: 1,
    errorType: null,
    attributesJson: JSON.stringify(attributes),
    resourceJson: JSON.stringify({ 'service.name': 'harness' }),
    eventsJson: JSON.stringify(events),
    localEntityType: 'turn',
    localEntityId: turnId,
    createdAt: RANGE_START + id * 1_000 + 500,
  };
}

async function createWorkspace(name: string): Promise<{
  projectId: string;
  workspaceId: string;
}> {
  const project = await new ProjectsRepo(db).create({
    name: `${name} project`,
    originUrl: '',
    defaultBranch: 'main',
    repoPath: join(tmpDir, name),
  });
  const workspace = await new WorkspacesRepo(db).create({
    projectId: project.id,
    name,
    branch: `agent/${name.toLowerCase()}`,
    baseBranch: 'main',
    harness: 'codex',
    status: 'idle',
  });
  return { projectId: project.id, workspaceId: workspace.id };
}

async function createCompletedTurn(input: {
  workspaceId: string;
  idx: number;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  cacheWriteInputTokens?: number;
  costMicros?: number;
}): Promise<string> {
  const repo = new TurnsRepo(db);
  const startedAt = RANGE_START + 10_000 + input.idx * 1_000;
  const turn = await repo.create({
    workspaceId: input.workspaceId,
    idx: input.idx,
    status: 'streaming',
    harness: 'codex',
    model: input.model,
    mode: 'default',
    startedAt,
  });
  await repo.setStatus(turn.id, 'completed', {
    endedAt: startedAt + 500,
    inputTokens: input.inputTokens,
    outputTokens: input.outputTokens,
    cachedInputTokens: input.cachedInputTokens,
    cacheWriteInputTokens: input.cacheWriteInputTokens,
    costMicros: input.costMicros,
  });
  return turn.id;
}

async function createTerminalTurn(input: {
  workspaceId: string;
  idx: number;
  status: 'completed' | 'error' | 'interrupted';
  startedAt?: number;
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  cacheWriteInputTokens?: number;
  costMicros?: number;
}): Promise<string> {
  const repo = new TurnsRepo(db);
  const startedAt = input.startedAt ?? RANGE_START + 10_000 + input.idx * 1_000;
  const turn = await repo.create({
    workspaceId: input.workspaceId,
    idx: input.idx,
    status: 'streaming',
    harness: 'codex',
    mode: 'default',
    startedAt,
  });
  await repo.setStatus(turn.id, input.status, {
    endedAt: startedAt + 500,
    inputTokens: input.inputTokens,
    outputTokens: input.outputTokens,
    cachedInputTokens: input.cachedInputTokens,
    cacheWriteInputTokens: input.cacheWriteInputTokens,
    costMicros: input.costMicros,
  });
  return turn.id;
}

describe('ObservabilityAnalyticsRepo', () => {
  it('returns honest empty and unavailable states instead of fabricating zero samples', async () => {
    const dashboard = await new ObservabilityAnalyticsRepo(db).dashboard({
      scope: { kind: 'all' },
      startAt: RANGE_START,
      endAt: RANGE_END,
      comparison: 'none',
    });

    expect(dashboard.schemaVersion).toBe(2);
    expect(metric(dashboard.metrics, 'turns.total')).toMatchObject({
      value: 0,
      evidence: 'measured',
      coverage: { eligible: 0, observed: 0 },
    });
    expect(
      metric(dashboard.metrics, 'latency.first_visible_output_p50'),
    ).toMatchObject({
      value: null,
      coverage: { eligible: 0, observed: 0, status: 'unavailable' },
    });
    expect(metric(dashboard.metrics, 'provider.true_ttft')).toMatchObject({
      value: null,
      evidence: 'unavailable',
      coverage: { status: 'unavailable' },
    });
    for (const id of [
      'errors.provider',
      'errors.application',
      'errors.watchdog',
    ] as const) {
      expect(metric(dashboard.metrics, id)).toMatchObject({
        value: null,
        coverage: { eligible: 0, observed: 0, status: 'unavailable' },
      });
    }
    expect(
      dashboard.catalog.find((entry) => entry.id === 'provider.true_ttft'),
    ).toMatchObject({
      evidence: 'unavailable',
      exportable: false,
      unavailableReason: expect.stringContaining('not provider time'),
    });
  });

  it('projects authoritative usage, pricing coverage, and distinct requested/resolved models', async () => {
    const { workspaceId } = await createWorkspace('Single');
    const turnId = await createCompletedTurn({
      workspaceId,
      idx: 0,
      model: 'requested-model',
      inputTokens: 1_000,
      outputTokens: 200,
      cachedInputTokens: 300,
      cacheWriteInputTokens: 120,
      costMicros: 500_000,
    });
    await new ObservabilityRepo(db).insertBatch([
      span(1, turnId, {
        'gen_ai.request.model': 'requested-model',
        'gen_ai.response.model': 'resolved-model',
        'harness.turn.outcome': 'completed',
        'harness.time_to_first_output_ms': 50,
      }),
    ]);

    const repo = new ObservabilityAnalyticsRepo(db);
    const dashboard = await repo.dashboard({
      scope: { kind: 'workspace', workspaceId },
      startAt: RANGE_START,
      endAt: RANGE_END,
      comparison: 'none',
    });
    expect(metric(dashboard.metrics, 'tokens.input').value).toBe(1_000);
    expect(metric(dashboard.metrics, 'tokens.output').value).toBe(200);
    expect(metric(dashboard.metrics, 'tokens.cache_read').value).toBe(300);
    expect(metric(dashboard.metrics, 'tokens.cache_write').value).toBe(120);
    expect(metric(dashboard.metrics, 'cost.estimated')).toMatchObject({
      value: 500_000,
      evidence: 'estimated',
    });
    expect(metric(dashboard.metrics, 'coverage.priced_turns')).toMatchObject({
      value: 100,
      coverage: { eligible: 1, observed: 1, status: 'complete' },
    });

    const traces = await repo.panel({
      scope: { kind: 'workspace', workspaceId },
      startAt: RANGE_START,
      endAt: RANGE_END,
      comparison: 'none',
      panel: 'traces',
    });
    expect(traces.traces).toEqual([
      expect.objectContaining({
        requestedModel: 'requested-model',
        resolvedModel: 'resolved-model',
        firstVisibleOutputMs: 50,
      }),
    ]);
  });

  it('keeps every aggregate and trace inside the exact requested workspace', async () => {
    const project = await new ProjectsRepo(db).create({
      name: 'Shared',
      originUrl: '',
      defaultBranch: 'main',
      repoPath: tmpDir,
    });
    const workspaces = new WorkspacesRepo(db);
    const alpha = await workspaces.create({
      projectId: project.id,
      name: 'Alpha',
      branch: 'agent/alpha',
      baseBranch: 'main',
      harness: 'codex',
      status: 'idle',
    });
    const beta = await workspaces.create({
      projectId: project.id,
      name: 'Beta',
      branch: 'agent/beta',
      baseBranch: 'main',
      harness: 'codex',
      status: 'idle',
    });
    const alphaTurn = await createCompletedTurn({
      workspaceId: alpha.id,
      idx: 0,
      inputTokens: 100,
    });
    const betaTurn = await createCompletedTurn({
      workspaceId: beta.id,
      idx: 0,
      inputTokens: 900,
    });
    const spans = new ObservabilityRepo(db);
    await spans.insertBatch([
      span(2, alphaTurn, { 'harness.turn.outcome': 'completed' }),
      span(3, betaTurn, { 'harness.turn.outcome': 'completed' }),
    ]);

    const analytics = new ObservabilityAnalyticsRepo(db);
    const result = await analytics.dashboard({
      scope: { kind: 'workspace', workspaceId: alpha.id },
      startAt: RANGE_START,
      endAt: RANGE_END,
      comparison: 'none',
    });
    expect(metric(result.metrics, 'turns.total').value).toBe(1);
    expect(metric(result.metrics, 'tokens.input').value).toBe(100);

    await expect(
      analytics.traceDetail({
        scope: { kind: 'workspace', workspaceId: alpha.id },
        traceId: span(3, betaTurn, {}).traceId,
      }),
    ).resolves.toBeNull();
  });

  it('uses bounded summary events for exact categories and degrades malformed historical JSON to partial coverage', async () => {
    const { workspaceId } = await createWorkspace('Categories');
    const exactTurn = await createCompletedTurn({ workspaceId, idx: 0 });
    const malformedTurn = await createCompletedTurn({ workspaceId, idx: 1 });
    await new ObservabilityRepo(db).insertBatch([
      span(
        4,
        exactTurn,
        {
          'harness.turn.outcome': 'completed',
          'harness.count.tool_uses': 5,
          'harness.count.permission_requests': 2,
        },
        [
          {
            name: 'harness.agent.tool_summary',
            timeMs: RANGE_START + 4_100,
            attributes: {
              'harness.tool.count.read': 3,
              'harness.tool.count.write': 2,
              'harness.tool.count.edit': 0,
              'harness.tool.count.search': 0,
              'harness.tool.count.shell': 0,
              'harness.tool.count.web': 0,
              'harness.tool.count.mcp': 0,
              'harness.tool.count.agent': 0,
              'harness.tool.count.skill': 0,
              'harness.tool.count.todo': 0,
              'harness.tool.count.other': 0,
              'harness.tool.count.private_path_/Users/alice/secret': 999,
            },
          },
        ],
      ),
      span(5, malformedTurn, {
        'harness.turn.outcome': 'completed',
        'harness.count.tool_uses': 1,
      }),
    ]);
    await db
      .updateTable('observability_spans')
      .set({ events_json: '{malformed' })
      .where('local_entity_id', '=', malformedTurn)
      .execute();

    const panel = await new ObservabilityAnalyticsRepo(db).panel({
      scope: { kind: 'workspace', workspaceId },
      startAt: RANGE_START,
      endAt: RANGE_END,
      comparison: 'none',
      panel: 'interactions_context',
    });

    const read = panel.comparisons.find((row) => row.label === 'read');
    expect(read).toMatchObject({ label: 'read', sampleSize: 3 });
    expect(metric(read?.metrics ?? [], 'interaction.tool_uses')).toMatchObject({
      value: 3,
      coverage: { eligible: 2, observed: 1, status: 'partial' },
    });
    expect(panel.comparisons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: 'write', sampleSize: 2 }),
      ]),
    );
    expect(metric(panel.metrics, 'interaction.tool_uses')).toMatchObject({
      value: 6,
      coverage: { eligible: 2, observed: 2, status: 'complete' },
    });
    expect(JSON.stringify(panel)).not.toContain('malformed');
    expect(JSON.stringify(panel)).not.toContain('/Users/alice/secret');
  });

  it('uses completed turns for per-completed usage and never converts unpriced usage to zero cost', async () => {
    const { workspaceId } = await createWorkspace('Honest formulas');
    await createTerminalTurn({
      workspaceId,
      idx: 0,
      status: 'completed',
      inputTokens: 80,
      outputTokens: 20,
    });
    await createTerminalTurn({
      workspaceId,
      idx: 1,
      status: 'error',
      inputTokens: 900,
      outputTokens: 100,
    });

    const dashboard = await new ObservabilityAnalyticsRepo(db).dashboard({
      scope: { kind: 'workspace', workspaceId },
      startAt: RANGE_START,
      endAt: RANGE_END,
      comparison: 'none',
    });
    expect(
      metric(dashboard.metrics, 'tokens.per_completed_turn'),
    ).toMatchObject({
      value: 100,
      coverage: { eligible: 1, observed: 1 },
    });
    expect(metric(dashboard.metrics, 'cost.estimated')).toMatchObject({
      value: null,
      coverage: { eligible: 2, observed: 0, status: 'partial' },
    });
  });

  it('returns null rather than zero for daily usage with no reported sample', async () => {
    const { workspaceId } = await createWorkspace('Missing daily usage');
    await createCompletedTurn({ workspaceId, idx: 0 });

    const panel = await new ObservabilityAnalyticsRepo(db).panel({
      scope: { kind: 'workspace', workspaceId },
      startAt: RANGE_START,
      endAt: RANGE_START + 2 * 24 * 60 * 60 * 1_000,
      comparison: 'none',
      panel: 'cost_tokens',
    });
    const inputValues = panel.trends.flatMap((point) =>
      point.values.filter((value) => value.metricId === 'tokens.input'),
    );
    const costValues = panel.trends.flatMap((point) =>
      point.values.filter((value) => value.metricId === 'cost.estimated'),
    );
    expect(inputValues).not.toHaveLength(0);
    expect(inputValues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ value: null, observed: 0 }),
      ]),
    );
    expect(costValues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ value: null, observed: 0 }),
      ]),
    );
  });

  it('keeps token-field coverage independent when only output usage is reported', async () => {
    const { workspaceId } = await createWorkspace('Output-only usage');
    await createTerminalTurn({
      workspaceId,
      idx: 0,
      status: 'completed',
      outputTokens: 75,
    });

    const dashboard = await new ObservabilityAnalyticsRepo(db).dashboard({
      scope: { kind: 'workspace', workspaceId },
      startAt: RANGE_START,
      endAt: RANGE_END,
      comparison: 'none',
    });
    expect(metric(dashboard.metrics, 'tokens.output')).toMatchObject({
      value: 75,
      coverage: { eligible: 1, observed: 1, status: 'complete' },
    });
    for (const id of [
      'tokens.input',
      'tokens.cache_read',
      'tokens.cache_write',
    ] as const) {
      expect(metric(dashboard.metrics, id), id).toMatchObject({
        value: null,
        coverage: { eligible: 1, observed: 0, status: 'partial' },
      });
    }
  });

  it('does not fabricate zero for missing span-derived interaction, context, or skill fields', async () => {
    const { workspaceId } = await createWorkspace('Missing span facts');
    const turnId = await createTerminalTurn({
      workspaceId,
      idx: 0,
      status: 'completed',
    });
    await new ObservabilityRepo(db).insertBatch([
      span(75, turnId, { 'harness.turn.outcome': 'completed' }),
    ]);

    const dashboard = await new ObservabilityAnalyticsRepo(db).dashboard({
      scope: { kind: 'workspace', workspaceId },
      startAt: RANGE_START,
      endAt: RANGE_END,
      comparison: 'none',
    });
    for (const id of [
      'interaction.tool_uses',
      'interaction.file_edits',
      'interaction.questions',
      'interaction.permission_requests',
      'interaction.todo_updates',
      'context.compactions',
      'context.reported_tokens',
      'context.compaction_duration',
      'context.compaction_reduction',
      'skills.available',
      'skills.accessed',
    ] as const) {
      expect(metric(dashboard.metrics, id).value, id).toBeNull();
    }
  });

  it('prefers exact compaction rollups after event caps and marks historical event fallback partial', async () => {
    const exact = await createWorkspace('Exact compaction');
    const exactTurn = await createTerminalTurn({
      workspaceId: exact.workspaceId,
      idx: 0,
      status: 'completed',
    });
    await new ObservabilityRepo(db).insertBatch([
      span(
        76,
        exactTurn,
        {
          'harness.turn.outcome': 'completed',
          'harness.compaction.total_duration_ms': 25,
          'harness.compaction.total_reduction_tokens': 600,
        },
        Array.from({ length: 32 }, (_, index) => ({
          name: 'harness.agent.tool_used',
          timeMs: RANGE_START + index,
          attributes: { 'harness.tool.category': 'read' },
        })),
      ),
    ]);
    const exactDashboard = await new ObservabilityAnalyticsRepo(db).dashboard({
      scope: { kind: 'workspace', workspaceId: exact.workspaceId },
      startAt: RANGE_START,
      endAt: RANGE_END,
      comparison: 'none',
    });
    expect(
      metric(exactDashboard.metrics, 'context.compaction_duration'),
    ).toMatchObject({
      value: 25,
      coverage: { status: 'complete' },
    });
    expect(
      metric(exactDashboard.metrics, 'context.compaction_reduction'),
    ).toMatchObject({
      value: 600,
      coverage: { status: 'complete' },
    });

    const historical = await createWorkspace('Historical compaction');
    const historicalTurn = await createTerminalTurn({
      workspaceId: historical.workspaceId,
      idx: 0,
      status: 'completed',
    });
    await new ObservabilityRepo(db).insertBatch([
      span(77, historicalTurn, { 'harness.turn.outcome': 'completed' }, [
        {
          name: 'harness.agent.context_compacted',
          timeMs: RANGE_START + 1,
          attributes: {
            'harness.compaction.duration_ms': 10,
            'harness.compaction.pre_tokens': 300,
            'harness.compaction.post_tokens': 100,
          },
        },
      ]),
    ]);
    const historicalDashboard = await new ObservabilityAnalyticsRepo(
      db,
    ).dashboard({
      scope: { kind: 'workspace', workspaceId: historical.workspaceId },
      startAt: RANGE_START,
      endAt: RANGE_END,
      comparison: 'none',
    });
    for (const [id, value] of [
      ['context.compaction_duration', 10],
      ['context.compaction_reduction', 200],
    ] as const) {
      expect(metric(historicalDashboard.metrics, id), id).toMatchObject({
        value,
        evidence: 'partial',
        coverage: {
          status: 'partial',
          note: expect.stringMatching(/historical|event/i),
        },
      });
    }
  });

  it('projects an actual previous period with current, prior, and delta values', async () => {
    const { workspaceId } = await createWorkspace('Previous period');
    const currentStart = RANGE_START + 4 * 24 * 60 * 60 * 1_000;
    const currentEnd = currentStart + 2 * 24 * 60 * 60 * 1_000;
    await createTerminalTurn({
      workspaceId,
      idx: 0,
      status: 'completed',
      startedAt: currentStart - 24 * 60 * 60 * 1_000,
      inputTokens: 40,
    });
    await createTerminalTurn({
      workspaceId,
      idx: 1,
      status: 'completed',
      startedAt: currentStart + 1_000,
      inputTokens: 100,
    });
    await createTerminalTurn({
      workspaceId,
      idx: 2,
      status: 'error',
      startedAt: currentStart + 2_000,
      inputTokens: 20,
    });

    const dashboard = await new ObservabilityAnalyticsRepo(db).dashboard({
      scope: { kind: 'workspace', workspaceId },
      startAt: currentStart,
      endAt: currentEnd,
      comparison: 'previous_period',
    });
    expect(dashboard.previousRange).toEqual({
      startAt: currentStart - (currentEnd - currentStart),
      endAt: currentStart,
    });
    expect(dashboard.periodComparisons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          metricId: 'turns.total',
          current: 2,
          previous: 1,
          delta: 1,
        }),
        expect.objectContaining({
          metricId: 'tokens.input',
          current: 120,
          previous: 40,
          delta: 80,
        }),
      ]),
    );
  });

  it('keeps the required decision families represented by stable catalog metrics', async () => {
    const dashboard = await new ObservabilityAnalyticsRepo(db).dashboard({
      scope: { kind: 'all' },
      startAt: RANGE_START,
      endAt: RANGE_END,
      comparison: 'none',
    });
    const ids = new Set(dashboard.catalog.map((entry) => entry.id));
    for (const id of [
      'errors.provider',
      'errors.application',
      'errors.watchdog',
      'interaction.file_edits_create',
      'interaction.file_edits_modify',
      'interaction.file_edits_delete',
      'knowledge.searches',
      'knowledge.reads',
      'knowledge.results',
      'knowledge.truncated',
      'workers.failed',
      'workers.cancelled',
      'workers.input_bytes',
      'workers.output_bytes',
      'agents.failed',
      'agents.cancelled',
      'agents.dispatch_failed',
      'agents.max_depth',
      'post_turn.checkpoint_errors',
      'post_turn.diff_errors',
      'post_turn.checks_errors',
      'post_turn.knowledge_errors',
      'health.export_attempts',
      'health.export_successes',
      'health.rejected_spans',
      'health.last_successful_export_at',
      'health.dropped_spans',
    ] as const) {
      expect(ids, `catalog is missing ${id}`).toContain(id);
    }
  });

  it('measures scheduled queue delay from the linked turn start and repairs unknown provenance', async () => {
    const { workspaceId } = await createWorkspace('Scheduled provenance');
    const scheduledAt = RANGE_START + 20_000;
    const turnId = await createTerminalTurn({
      workspaceId,
      idx: 0,
      status: 'completed',
      startedAt: scheduledAt + 350,
    });
    await db
      .insertInto('scheduled_tasks')
      .values({
        id: 'scheduled-provenance-task',
        workspace_id: workspaceId,
        prompt: 'content must not influence analytics',
        model: null,
        mode: null,
        scheduled_at: scheduledAt,
        state: 'done',
        origin: 'user',
        turn_id: turnId,
        error_message: null,
        created_at: scheduledAt - 1_000,
        // Deliberately far later: using updated_at would fabricate queue latency.
        updated_at: scheduledAt + 50_000,
        harness_override: null,
        attachments_json: '[]',
        effort: null,
        agent_id: null,
        agent_name: null,
        agent_revision: null,
        agent_snapshot_json: null,
        agent_snapshot_digest: null,
        meta_run_id: null,
      })
      .execute();
    await new ObservabilityRepo(db).insertBatch([
      span(90, turnId, {
        'harness.turn.outcome': 'completed',
        // Old instrumentation wrote unknown. Authoritative task linkage repairs it.
        'harness.turn.origin': 'unknown',
      }),
    ]);

    const repo = new ObservabilityAnalyticsRepo(db);
    const automation = await repo.panel({
      scope: { kind: 'workspace', workspaceId },
      startAt: RANGE_START,
      endAt: RANGE_END,
      comparison: 'none',
      panel: 'automation_agents',
    });
    expect(metric(automation.metrics, 'scheduled.queue_delay')).toMatchObject({
      value: 350,
      coverage: { eligible: 1, observed: 1 },
    });

    const traces = await repo.panel({
      scope: { kind: 'workspace', workspaceId },
      startAt: RANGE_START,
      endAt: RANGE_END,
      comparison: 'none',
      panel: 'traces',
    });
    expect(traces.traces).toContainEqual(
      expect.objectContaining({
        traceId: span(90, turnId, {}).traceId,
        origin: 'scheduled',
      }),
    );
  });

  it('caps post-turn coverage and excludes all auxiliary evidence owned by reverted turns', async () => {
    const { workspaceId } = await createWorkspace('Reverted evidence');
    const retainedTurn = await createTerminalTurn({
      workspaceId,
      idx: 0,
      status: 'completed',
    });
    const revertedTurn = await createTerminalTurn({
      workspaceId,
      idx: 1,
      status: 'completed',
    });
    const operationNames = [
      'harness.checkpoint.snapshot',
      'harness.diff.reconcile',
      'harness.checks.refresh',
      'harness.knowledge.reconcile',
    ] as const;
    const operationSpans: ObservabilitySpanInsert[] = [];
    let id = 100;
    for (const turnId of [retainedTurn, revertedTurn]) {
      // Duplicate retries must never inflate a percentage above 100%.
      for (const name of [...operationNames, ...operationNames]) {
        operationSpans.push({
          ...span(id++, turnId, { 'harness.operation.outcome': 'completed' }),
          name,
          localEntityType: 'turn',
          localEntityId: turnId,
        });
      }
    }
    await new ObservabilityRepo(db).insertBatch(operationSpans);
    await db
      .insertInto('events')
      .values({
        id: 'reverted-knowledge-event',
        turn_id: revertedTurn,
        kind: 'knowledge_extraction',
        payload_json: JSON.stringify({
          kind: 'knowledge_extraction',
          result: 'proposed',
        }),
        ts: RANGE_START + 15_000,
      })
      .execute();
    await new TurnsRepo(db).markRevertedAfter(workspaceId, 0);

    const dashboard = await new ObservabilityAnalyticsRepo(db).dashboard({
      scope: { kind: 'workspace', workspaceId },
      startAt: RANGE_START,
      endAt: RANGE_END,
      comparison: 'none',
    });
    expect(metric(dashboard.metrics, 'turns.total').value).toBe(1);
    expect(metric(dashboard.metrics, 'coverage.post_turn')).toMatchObject({
      value: 100,
      coverage: { eligible: 4, observed: 4 },
    });
    expect(metric(dashboard.metrics, 'knowledge.extractions').value).toBe(0);
  });

  it('reports matched and unmatched minimum-sample cohorts, including agent-reported skill use', async () => {
    const { projectId, workspaceId } = await createWorkspace(
      'Association cohorts',
    );
    const turnIds: string[] = [];
    const spans: ObservabilitySpanInsert[] = [];
    for (let idx = 0; idx < 6; idx += 1) {
      const status = idx === 2 || idx >= 4 ? 'error' : 'completed';
      const turnId = await createTerminalTurn({
        workspaceId,
        idx,
        status,
      });
      turnIds.push(turnId);
      spans.push(
        span(
          200 + idx,
          turnId,
          { 'harness.turn.outcome': status },
          idx < 3
            ? [
                {
                  name: 'harness.knowledge.retrieved',
                  timeMs: RANGE_START + 30_000 + idx,
                  attributes: {},
                },
              ]
            : [],
        ),
      );
    }
    await new ObservabilityRepo(db).insertBatch(spans);
    await db
      .insertInto('agent_runs')
      .values({
        id: 'association-run',
        project_id: projectId,
        source_workspace_id: workspaceId,
        coordinator_workspace_id: workspaceId,
        agent_id: 'builtin:test',
        agent_name: 'Test agent',
        agent_revision: '1',
        snapshot_json: '{}',
        snapshot_digest: '0'.repeat(64),
        goal: 'private and irrelevant',
        allow_push: 0,
        allow_open_pr: 0,
        status: 'completed',
        final_summary: null,
        error: null,
        created_at: RANGE_START + 5_000,
        started_at: RANGE_START + 6_000,
        ended_at: RANGE_START + 40_000,
        coordinator_skill_usage_json: JSON.stringify({
          reported: false,
          skills: [],
        }),
      })
      .execute();
    await db
      .insertInto('agent_dispatches')
      .values(
        turnIds.map((turnId, idx) => ({
          id: `association-dispatch-${idx}`,
          run_id: 'association-run',
          parent_dispatch_id: null,
          role: 'test',
          purpose: 'implement' as const,
          child_agent_slug: 'test-child',
          workspace_id: workspaceId,
          branch: null,
          turn_id: turnId,
          session_id: null,
          harness: 'codex' as const,
          model: null,
          status: 'completed' as const,
          summary: null,
          changed_files_json: '[]',
          diff_stat: null,
          error: null,
          created_at: RANGE_START + 7_000 + idx,
          started_at: RANGE_START + 8_000 + idx,
          ended_at: RANGE_START + 9_000 + idx,
          skill_usage_json: JSON.stringify({
            reported: idx < 3,
            skills: idx < 3 ? [{ slug: 'test', digest: 'a'.repeat(64) }] : [],
          }),
          debate_stage: null,
          debate_round: null,
        })),
      )
      .execute();

    const dashboard = await new ObservabilityAnalyticsRepo(db).panel({
      scope: { kind: 'workspace', workspaceId },
      startAt: RANGE_START,
      endAt: RANGE_END,
      comparison: 'none',
      panel: 'knowledge_delegation',
    });
    for (const label of ['Knowledge used', 'Skill reported']) {
      const association = dashboard.associations.find(
        (candidate) => candidate.label === label,
      );
      expect(association, `missing association ${label}`).toBeDefined();
      expect(association?.cohorts).toEqual([
        expect.objectContaining({ sampleSize: 3, eligible: true }),
        expect.objectContaining({ sampleSize: 3, eligible: true }),
      ]);
      expect(association?.explanation.toLowerCase()).toContain(
        'establish causation',
      );
    }
    expect(
      dashboard.associations
        .find((association) => association.label === 'Skill reported')
        ?.cohorts?.map((cohort) => cohort.label),
    ).toEqual(['Skill reported', 'No skill reported']);
  });
});
