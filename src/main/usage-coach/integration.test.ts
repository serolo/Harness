import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { HarnessSupervisor } from '../harness/supervisor';
import type { EphemeralAnalysisService } from '../harness/ephemeralAnalysis';
import { openDb, type AppDatabase } from '../db';
import { ProjectsRepo } from '../db/repos/projects';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { TurnsRepo } from '../db/repos/turns';
import {
  ObservabilityRepo,
  type ObservabilitySpanInsert,
} from '../db/repos/observability';
import { ObservabilityAnalyticsRepo } from '../db/repos/observabilityAnalytics';
import { UsageCoachRepo } from '../db/repos/usageCoach';
import { removeTestDirectory } from '../test-utils';
import { UsageCoachService } from './service';

const START = Date.UTC(2026, 10, 1);
const END = Date.UTC(2026, 11, 1);

let directory: string;
let db: AppDatabase;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'harness-usage-coach-integration-'));
  db = openDb(join(directory, 'test.db'));
});

afterEach(async () => {
  await db.destroy();
  removeTestDirectory(directory);
});

function span(
  ordinal: number,
  turnId: string,
  attributes: Record<string, unknown>,
  events: unknown[],
): ObservabilitySpanInsert {
  return {
    traceId: ordinal.toString(16).padStart(32, '0'),
    spanId: ordinal.toString(16).padStart(16, '0'),
    parentSpanId: null,
    name: 'harness.agent.turn',
    scopeName: 'com.harness.desktop',
    scopeVersion: '1.0.0',
    startTime: START + ordinal * 1_000,
    endTime: START + ordinal * 1_000 + 500,
    durationMs: 500,
    statusCode: 1,
    errorType: null,
    attributesJson: JSON.stringify(attributes),
    resourceJson: JSON.stringify({ 'service.name': 'harness' }),
    eventsJson: JSON.stringify(events),
    localEntityType: 'turn',
    localEntityId: turnId,
    createdAt: START + ordinal * 1_000 + 500,
  };
}

async function addTurn(input: {
  workspaceId: string;
  index: number;
  model?: string;
  privateBait?: string;
}): Promise<void> {
  const startedAt = START + 10_000 + input.index * 1_000;
  const turns = new TurnsRepo(db);
  const turn = await turns.create({
    workspaceId: input.workspaceId,
    idx: input.index,
    status: 'streaming',
    harness: 'claude_code',
    model: input.model ?? 'claude-sonnet-5-5',
    mode: 'default',
    startedAt,
  });
  await turns.setStatus(turn.id, 'completed', {
    endedAt: startedAt + 500,
    inputTokens: 20_000,
    outputTokens: 2_000,
    cachedInputTokens: 5_000,
    cacheWriteInputTokens: 1_000,
    costMicros: 45_000,
  });
  await new ObservabilityRepo(db).insertBatch([
    span(
      input.index + 1,
      turn.id,
      {
        'gen_ai.request.model': input.model ?? 'claude-sonnet-5-5',
        'gen_ai.response.model': input.model ?? 'claude-sonnet-5-5',
        'harness.turn.outcome': 'completed',
        'harness.turn.origin': 'manual',
        'harness.agent.effort': 'high',
        'harness.context.latest_input_tokens': 20_000,
        'harness.context.latest_output_tokens': 2_000,
        'harness.count.compactions': 0,
        'harness.count.skills_available': 2,
        'harness.count.skills_accessed': 0,
        ...(input.privateBait
          ? { 'harness.private.prompt': input.privateBait }
          : {}),
      },
      [
        {
          name: 'harness.agent.tool_summary',
          timeMs: startedAt + 250,
          attributes: {
            'harness.tool.count.read': 1,
            'harness.tool.count.search': 1,
            'harness.tool.count.edit': 1,
          },
        },
        {
          name: 'harness.knowledge.status',
          timeMs: startedAt + 300,
          attributes: { 'harness.knowledge.status': 'not_configured' },
        },
      ],
    ),
  ]);
}

function service(
  repo: UsageCoachRepo,
  analysisOverrides: Partial<EphemeralAnalysisService> = {},
): UsageCoachService {
  const harness = {
    listHarnesses: vi.fn(async () => [
      {
        id: 'claude_code',
        detect: { installed: true, authenticated: true },
        capabilities: {},
      },
    ]),
  } as unknown as HarnessSupervisor;
  const analysis = {
    isAvailable: vi.fn(() => false),
    analyze: vi.fn(),
    shutdown: vi.fn(async () => undefined),
    ...analysisOverrides,
  } as unknown as EphemeralAnalysisService;
  return new UsageCoachService({
    analytics: async () => new ObservabilityAnalyticsRepo(db),
    repo,
    harness,
    analysis,
    pricingVersion: () => 'integration-pricing-v1',
    now: () => Date.UTC(2026, 10, 19),
  });
}

async function ordinaryRecordCounts(workspaceId: string): Promise<{
  turns: number;
  pricedTurns: number;
  events: number;
  spans: number;
  checkpoints: number;
}> {
  const [turns, pricedTurns, events, spans, checkpoints] = await Promise.all([
    db
      .selectFrom('turns')
      .select(({ fn }) => fn.countAll<number>().as('count'))
      .where('workspace_id', '=', workspaceId)
      .executeTakeFirstOrThrow(),
    db
      .selectFrom('turns')
      .select(({ fn }) => fn.countAll<number>().as('count'))
      .where('workspace_id', '=', workspaceId)
      .where('cost_micros', 'is not', null)
      .executeTakeFirstOrThrow(),
    db
      .selectFrom('events')
      .innerJoin('turns', 'turns.id', 'events.turn_id')
      .select(({ fn }) => fn.countAll<number>().as('count'))
      .where('turns.workspace_id', '=', workspaceId)
      .executeTakeFirstOrThrow(),
    db
      .selectFrom('observability_spans')
      .select(({ fn }) => fn.countAll<number>().as('count'))
      .executeTakeFirstOrThrow(),
    db
      .selectFrom('checkpoints')
      .select(({ fn }) => fn.countAll<number>().as('count'))
      .where('workspace_id', '=', workspaceId)
      .executeTakeFirstOrThrow(),
  ]);
  return {
    turns: Number(turns.count),
    pricedTurns: Number(pricedTurns.count),
    events: Number(events.count),
    spans: Number(spans.count),
    checkpoints: Number(checkpoints.count),
  };
}

describe('local AI usage coach integration', () => {
  it('derives exact-scope advice, survives restart, and clears only derived coach data', async () => {
    const projects = new ProjectsRepo(db);
    const project = await projects.create({
      name: 'Coach project',
      originUrl: '',
      defaultBranch: 'main',
      repoPath: join(directory, 'project'),
    });
    const workspaces = new WorkspacesRepo(db);
    const target = await workspaces.create({
      projectId: project.id,
      name: 'Target',
      branch: 'agent/target',
      baseBranch: 'main',
      harness: 'claude_code',
      status: 'idle',
    });
    const sibling = await workspaces.create({
      projectId: project.id,
      name: 'Sibling',
      branch: 'agent/sibling',
      baseBranch: 'main',
      harness: 'claude_code',
      status: 'idle',
    });
    for (let index = 0; index < 10; index += 1) {
      await addTurn({ workspaceId: target.id, index });
    }
    const privateBait =
      'prompt https://private.invalid token=secret session=req-123 /Users/alice/private raw-error';
    await addTurn({
      workspaceId: sibling.id,
      index: 20,
      model: '/Users/alice/private/model',
      privateBait,
    });

    const scope = { kind: 'workspace', workspaceId: target.id } as const;
    const query = { scope, startAt: START, endAt: END };
    const repo = new UsageCoachRepo(db, () => Date.UTC(2026, 10, 19));
    const firstService = service(repo);
    const first = await firstService.list(query);

    expect(first.unmetRequirements).toEqual([]);
    expect(first.recommendations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          ruleId: 'model.lower_cost_experiment.v1',
          estimatedSavingsMicros: expect.any(Number),
        }),
        expect.objectContaining({
          ruleId: 'feature.project_knowledge.v1',
        }),
      ]),
    );
    expect(first.explanationSupported).toBe(false);
    expect(JSON.stringify(first)).not.toContain(privateBait);
    expect(JSON.stringify(first)).not.toContain('/Users/alice');

    const model = first.recommendations.find(
      (item) => item.ruleId === 'model.lower_cost_experiment.v1',
    )!;
    await firstService.setDisposition({
      ...query,
      fingerprint: model.fingerprint,
      disposition: 'snoozed',
    });
    await repo.storeExplanation({
      recommendation: model,
      summary: 'Bounded generated copy.',
      caveat: 'This does not measure quality.',
      provider: 'codex',
      model: 'gpt-6.1-sol',
      pricingVersion: 'integration-pricing-v1',
      inputTokens: 10,
      outputTokens: 5,
      costMicros: null,
    });

    const restarted = service(
      new UsageCoachRepo(db, () => Date.UTC(2026, 10, 19)),
    );
    expect((await restarted.list(query)).recommendations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fingerprint: model.fingerprint,
          disposition: expect.objectContaining({ state: 'snoozed' }),
        }),
      ]),
    );

    await restarted.clearDerivedExplanations();
    await new ObservabilityRepo(db).clear();
    expect(
      await db
        .selectFrom('turns')
        .select(({ fn }) => fn.countAll<number>().as('count'))
        .where('workspace_id', '=', target.id)
        .executeTakeFirstOrThrow(),
    ).toEqual({ count: 10 });
    await expect(repo.explanation(model.fingerprint)).resolves.toBeNull();
    await expect(repo.preferences(scope)).resolves.toEqual([
      expect.objectContaining({
        fingerprint: model.fingerprint,
        disposition: 'snoozed',
      }),
    ]);
    expect(
      await db
        .selectFrom('observability_spans')
        .select(({ fn }) => fn.countAll<number>().as('count'))
        .executeTakeFirstOrThrow(),
    ).toEqual({ count: 0 });
  });

  it('keeps explicit explanation success and failure outside the ordinary turn lifecycle', async () => {
    const projects = new ProjectsRepo(db);
    const project = await projects.create({
      name: 'Explanation boundary',
      originUrl: '',
      defaultBranch: 'main',
      repoPath: join(directory, 'explanation-project'),
    });
    const workspace = await new WorkspacesRepo(db).create({
      projectId: project.id,
      name: 'Explanation target',
      branch: 'agent/explanation-target',
      baseBranch: 'main',
      harness: 'claude_code',
      status: 'idle',
    });
    const privateSibling = await new WorkspacesRepo(db).create({
      projectId: project.id,
      name: 'Private sibling',
      branch: 'agent/private-sibling',
      baseBranch: 'main',
      harness: 'claude_code',
      status: 'idle',
    });
    for (let index = 0; index < 10; index += 1) {
      await addTurn({ workspaceId: workspace.id, index });
    }
    await addTurn({
      workspaceId: privateSibling.id,
      index: 20,
      model: '/Users/alice/private/model',
      privateBait:
        'prompt https://private.invalid token=secret session=req-123 /Users/alice/private raw-error',
    });

    const query = {
      scope: { kind: 'workspace', workspaceId: workspace.id } as const,
      startAt: START,
      endAt: END,
    };
    const before = await ordinaryRecordCounts(workspace.id);
    const repo = new UsageCoachRepo(db, () => Date.UTC(2026, 10, 19));
    const analyzeSuccess = vi.fn(async (_input: unknown) => {
      void _input;
      return {
        status: 'succeeded' as const,
        summary: 'Try the bounded experiment before changing a default.',
        caveat: 'This estimates list price and does not measure quality.',
        usage: {
          inputTokens: 11,
          outputTokens: 7,
          model: 'claude-haiku-5-5',
        },
      };
    });
    const successful = service(repo, {
      isAvailable: vi.fn((provider) => provider === 'claude_code'),
      analyze: analyzeSuccess,
    });
    const first = await successful.list(query);
    const recommendation = first.recommendations.find(
      (item) => item.ruleId === 'model.lower_cost_experiment.v1',
    );
    expect(recommendation).toBeDefined();

    const explained = await successful.explain({
      ...query,
      fingerprint: recommendation!.fingerprint,
    });
    expect(explained.explanation).toMatchObject({
      status: 'available',
      summary: 'Try the bounded experiment before changing a default.',
    });
    expect(analyzeSuccess).toHaveBeenCalledOnce();
    const runnerEnvelope = JSON.stringify(analyzeSuccess.mock.calls[0]?.[0]);
    expect(runnerEnvelope).not.toMatch(
      /prompt|private\.invalid|token=|session=|\/Users\/|raw-error/i,
    );
    await expect(ordinaryRecordCounts(workspace.id)).resolves.toEqual(before);

    await repo.clearExplanations();
    const failedRepo = new UsageCoachRepo(db, () => Date.UTC(2026, 10, 20));
    const analyzeFailure = vi.fn(async (_input: unknown) => {
      void _input;
      return {
        status: 'failed' as const,
        reason: 'provider_failure' as const,
      };
    });
    const failing = service(failedRepo, {
      isAvailable: vi.fn((provider) => provider === 'claude_code'),
      analyze: analyzeFailure,
    });
    const currentRecommendation = (
      await failing.list(query)
    ).recommendations.find(
      (item) => item.fingerprint === recommendation!.fingerprint,
    );
    expect(currentRecommendation).toBeDefined();
    const failed = await failing.explain({
      ...query,
      fingerprint: currentRecommendation!.fingerprint,
    });
    expect(failed.explanation).toEqual({ status: 'failed' });
    expect(analyzeFailure).toHaveBeenCalledOnce();
    await expect(ordinaryRecordCounts(workspace.id)).resolves.toEqual(before);
  });
});
