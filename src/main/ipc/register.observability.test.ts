import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IpcMainInvokeEvent } from 'electron';

const capturedHandlers = new Map<string, unknown>();
vi.mock('electron', () => {
  const noop = (): void => {};
  const app = new Proxy(
    {
      isPackaged: false,
      getName: () => 'test',
      getVersion: () => '0.0.0',
      getPath: () => '/tmp',
    } as Record<string, unknown>,
    { get: (target, key) => (key in target ? target[key as string] : noop) },
  );
  return {
    app,
    dialog: {},
    nativeImage: {},
    BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
    ipcMain: {
      handle: (channel: string, handler: unknown) =>
        capturedHandlers.set(channel, handler),
      on: noop,
      removeHandler: noop,
      removeAllListeners: noop,
    },
    MessageChannelMain: class {},
  };
});

import { decodeAppErrorMessage } from '@shared/errors';
import type { AppContext } from '../context';
import { openDb, type AppDatabase } from '../db';
import { ProjectsRepo } from '../db/repos/projects';
import { ObservabilityRepo } from '../db/repos/observability';
import { TurnsRepo } from '../db/repos/turns';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { registerIpc } from './register';

type Handler = (event: IpcMainInvokeEvent, req: unknown) => Promise<unknown>;
const EVENT = { sender: {} } as unknown as IpcMainInvokeEvent;

async function call(channel: string, req: unknown): Promise<unknown> {
  const handler = capturedHandlers.get(channel) as Handler | undefined;
  if (!handler) throw new Error(`missing handler: ${channel}`);
  return handler(EVENT, req);
}

async function errorCode(channel: string, req: unknown): Promise<string> {
  try {
    await call(channel, req);
    return 'OK';
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    return decodeAppErrorMessage(message)?.code ?? 'UNKNOWN';
  }
}

describe('local observability IPC boundary', () => {
  let root: string;
  let db: AppDatabase;
  let projectId: string;
  let workspaceId: string;
  let summary: ReturnType<typeof vi.fn>;
  let summaryForWorkspace: ReturnType<typeof vi.fn>;
  let traceDetail: ReturnType<typeof vi.fn>;
  let traceDetailForWorkspace: ReturnType<typeof vi.fn>;
  let clear: ReturnType<typeof vi.fn>;
  let forceFlush: ReturnType<typeof vi.fn>;
  let retainedRowCount: ReturnType<typeof vi.fn>;
  let healthSnapshot: ReturnType<typeof vi.fn>;
  let coachList: ReturnType<typeof vi.fn>;
  let coachSetDisposition: ReturnType<typeof vi.fn>;
  let coachExplain: ReturnType<typeof vi.fn>;
  let coachRecordAction: ReturnType<typeof vi.fn>;
  let coachClearExplanations: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    capturedHandlers.clear();
    root = mkdtempSync(join(tmpdir(), 'harness-observability-ipc-'));
    db = openDb(join(root, 'test.db'));
    projectId = (
      await new ProjectsRepo(db).create({
        name: 'Demo',
        originUrl: '',
        defaultBranch: 'main',
        repoPath: root,
      })
    ).id;
    workspaceId = (
      await new WorkspacesRepo(db).create({
        projectId,
        name: 'Workspace',
        branch: 'agent/workspace',
        baseBranch: 'main',
        harness: 'codex',
        status: 'idle',
      })
    ).id;
    summary = vi.fn(async (query) => ({ range: query }));
    summaryForWorkspace = vi.fn(async (query) => ({ range: query }));
    traceDetail = vi.fn(async (traceId) => ({ traceId }));
    traceDetailForWorkspace = vi.fn(async (traceId, scopedWorkspaceId) => ({
      traceId,
      workspaceId: scopedWorkspaceId,
    }));
    clear = vi.fn(async () => 7);
    forceFlush = vi.fn(async () => undefined);
    retainedRowCount = vi.fn(async () => 40_000);
    healthSnapshot = vi.fn(() => ({
      exportAttempts: 9,
      exportedSpans: 7,
      exportFailures: { storage: 2, fan_out: 1, timeout: 0, unknown: 0 },
      rejectedSpans: 2,
      truncatedSpans: 4,
      prunedExpiredSpans: 5,
      prunedOverflowSpans: 6,
      lastSuccessfulExportAt: 1_234,
      retentionPercentage: 80,
    }));
    coachList = vi.fn(async (query) => ({
      schemaVersion: 1,
      scope: query.scope,
      range: { startAt: query.startAt, endAt: query.endAt },
      recommendations: [],
      unmetRequirements: [],
      explanationSupported: false,
    }));
    coachSetDisposition = vi.fn(async (query) => coachList(query));
    coachExplain = vi.fn(async () => ({
      fingerprint: 'uc-12345678123456781234567812345678',
    }));
    coachRecordAction = vi.fn(async () => undefined);
    coachClearExplanations = vi.fn(async () => 2);
    registerIpc({
      db,
      usageCoach: {
        list: coachList,
        setDisposition: coachSetDisposition,
        explain: coachExplain,
        recordAction: coachRecordAction,
        clearDerivedExplanations: coachClearExplanations,
      },
      observability: {
        forceFlush,
        health: { snapshot: healthSnapshot },
        repo: {
          summary,
          summaryForWorkspace,
          traceDetail,
          traceDetailForWorkspace,
          clear,
          retainedRowCount,
        },
      },
    } as unknown as AppContext);
  });

  afterEach(async () => {
    await db.destroy();
    rmSync(root, { recursive: true, force: true });
  });

  it('accepts only bounded ranges and existing project scope', async () => {
    const startAt = Date.UTC(2026, 0, 1);
    const endAt = Date.UTC(2026, 1, 1);
    await expect(
      call('observability:summary', { startAt, endAt, projectId }),
    ).resolves.toEqual({ range: { startAt, endAt, projectId } });

    for (const request of [
      { startAt: endAt, endAt: startAt },
      { startAt: Number.NaN, endAt },
      { startAt, endAt: startAt + 367 * 24 * 60 * 60 * 1_000 },
      { startAt, endAt, projectId: 'x'.repeat(129) },
    ]) {
      expect(await errorCode('observability:summary', request)).toBe(
        'invalid_input',
      );
    }
    expect(
      await errorCode('observability:summary', {
        startAt,
        endAt,
        projectId: 'missing-project',
      }),
    ).toBe('not_found');
    expect(summary).toHaveBeenCalledOnce();
  });

  it('keeps the legacy unscoped trace channel non-readable while validating ids', async () => {
    const traceId = 'a'.repeat(32);
    await expect(call('observability:trace', { traceId })).resolves.toBeNull();
    for (const invalid of ['A'.repeat(32), 'a'.repeat(31), '../private']) {
      expect(await errorCode('observability:trace', { traceId: invalid })).toBe(
        'invalid_input',
      );
    }
    expect(traceDetail).not.toHaveBeenCalled();
  });

  it('validates workspace scope and forwards only an existing workspace', async () => {
    const startAt = Date.UTC(2026, 0, 1);
    const endAt = Date.UTC(2026, 1, 1);
    await expect(
      call('observability:workspaceSummary', {
        workspaceId,
        startAt,
        endAt,
      }),
    ).resolves.toEqual({ range: { workspaceId, startAt, endAt } });
    expect(summaryForWorkspace).toHaveBeenCalledWith({
      workspaceId,
      startAt,
      endAt,
    });

    for (const request of [
      { workspaceId: '', startAt, endAt },
      { workspaceId: ' workspace ', startAt, endAt },
      { workspaceId: 'bad\nworkspace', startAt, endAt },
      { workspaceId: 'x'.repeat(129), startAt, endAt },
      { workspaceId, startAt: endAt, endAt: startAt },
    ]) {
      expect(await errorCode('observability:workspaceSummary', request)).toBe(
        'invalid_input',
      );
    }
    expect(
      await errorCode('observability:workspaceSummary', {
        workspaceId: 'missing-workspace',
        startAt,
        endAt,
      }),
    ).toBe('not_found');
    expect(summaryForWorkspace).toHaveBeenCalledOnce();
    expect(summary).not.toHaveBeenCalled();
  });

  it('requires both a valid existing workspace and a bounded trace id', async () => {
    const traceId = 'c'.repeat(32);
    await expect(
      call('observability:workspaceTrace', { workspaceId, traceId }),
    ).resolves.toEqual({ traceId, workspaceId });
    expect(traceDetailForWorkspace).toHaveBeenCalledWith(traceId, workspaceId);

    expect(
      await errorCode('observability:workspaceTrace', {
        workspaceId,
        traceId: 'C'.repeat(32),
      }),
    ).toBe('invalid_input');
    expect(
      await errorCode('observability:workspaceTrace', {
        workspaceId: 'missing-workspace',
        traceId,
      }),
    ).toBe('not_found');
    expect(traceDetailForWorkspace).toHaveBeenCalledOnce();
    expect(traceDetail).not.toHaveBeenCalled();
  });

  it('flushes queued completed spans before clearing only derived rows', async () => {
    await expect(
      call('observability:clearLocalData', undefined),
    ).resolves.toEqual({ deletedCount: 7 });
    expect(forceFlush).toHaveBeenCalledOnce();
    expect(coachClearExplanations).toHaveBeenCalledOnce();
    expect(clear).toHaveBeenCalledOnce();
    expect(forceFlush.mock.invocationCallOrder[0]).toBeLessThan(
      clear.mock.invocationCallOrder[0]!,
    );
  });

  it('narrows coach list and actions to the validated exact scope', async () => {
    const startAt = Date.UTC(2026, 0, 1);
    const endAt = Date.UTC(2026, 1, 1);
    const scope = { kind: 'workspace', workspaceId } as const;

    await expect(
      call('usageCoach:list', {
        scope,
        startAt,
        endAt,
        prompt: 'this untrusted field must not cross the boundary',
      }),
    ).resolves.toMatchObject({ schemaVersion: 1, scope });
    expect(coachList).toHaveBeenCalledWith({ scope, startAt, endAt });

    await call('usageCoach:setDisposition', {
      scope,
      startAt,
      endAt,
      fingerprint: 'uc-12345678123456781234567812345678',
      disposition: 'snoozed',
    });
    expect(coachSetDisposition).toHaveBeenCalledWith({
      scope,
      startAt,
      endAt,
      fingerprint: 'uc-12345678123456781234567812345678',
      disposition: 'snoozed',
    });

    await call('usageCoach:recordAction', {
      scope,
      startAt,
      endAt,
      fingerprint: 'uc-12345678123456781234567812345678',
      action: 'tried',
    });
    expect(coachRecordAction).toHaveBeenCalledWith({
      scope,
      startAt,
      endAt,
      fingerprint: 'uc-12345678123456781234567812345678',
      action: 'tried',
    });
  });

  it('rejects invalid coach ranges, scope, fingerprints, and closed actions before service work', async () => {
    const startAt = Date.UTC(2026, 0, 1);
    const endAt = Date.UTC(2026, 1, 1);
    const valid = {
      scope: { kind: 'workspace', workspaceId },
      startAt,
      endAt,
      fingerprint: 'uc-12345678123456781234567812345678',
    };
    for (const [channel, request] of [
      ['usageCoach:list', { ...valid, startAt: endAt }],
      ['usageCoach:list', { ...valid, scope: { kind: 'tenant' } }],
      [
        'usageCoach:setDisposition',
        { ...valid, fingerprint: '../private', disposition: 'dismissed' },
      ],
      ['usageCoach:setDisposition', { ...valid, disposition: 'forever' }],
      ['usageCoach:explain', { ...valid, fingerprint: 'uc-ABCDEF12' }],
      ['usageCoach:recordAction', { ...valid, action: 'switch_model' }],
    ] as const) {
      expect(await errorCode(channel, request)).toBe('invalid_input');
    }
    expect(coachSetDisposition).not.toHaveBeenCalled();
    expect(coachExplain).not.toHaveBeenCalled();
    expect(coachRecordAction).not.toHaveBeenCalled();
  });

  it('accepts bounded V2 dashboard and panel queries for every scope', async () => {
    const startAt = Date.UTC(2026, 0, 1);
    const endAt = Date.UTC(2026, 1, 1);
    for (const scope of [
      { kind: 'all' },
      { kind: 'project', projectId },
      { kind: 'workspace', workspaceId },
    ]) {
      await expect(
        call('observability:dashboard', {
          scope,
          startAt,
          endAt,
          comparison: 'previous_period',
        }),
      ).resolves.toMatchObject({ schemaVersion: 2, scope });
      await expect(
        call('observability:dashboardPanel', {
          scope,
          startAt,
          endAt,
          comparison: 'none',
          panel: 'cost_tokens',
          dimension: 'model',
          limit: 10,
        }),
      ).resolves.toMatchObject({
        schemaVersion: 2,
        scope,
        panel: 'cost_tokens',
      });
    }
  });

  it('rejects invalid V2 ranges, enums, scopes, and row limits at the boundary', async () => {
    const startAt = Date.UTC(2026, 0, 1);
    const endAt = Date.UTC(2026, 1, 1);
    const valid = {
      scope: { kind: 'all' },
      startAt,
      endAt,
      comparison: 'none',
      panel: 'traces',
    };
    for (const [channel, request] of [
      ['observability:dashboard', { ...valid, startAt: endAt }],
      ['observability:dashboard', { ...valid, comparison: 'future' }],
      ['observability:dashboard', { ...valid, scope: { kind: 'tenant' } }],
      [
        'observability:dashboard',
        { ...valid, scope: { kind: 'project', projectId: 'missing' } },
      ],
      ['observability:dashboardPanel', { ...valid, panel: 'raw_spans' }],
      ['observability:dashboardPanel', { ...valid, dimension: 'workspace' }],
      ['observability:dashboardPanel', { ...valid, limit: 0 }],
      ['observability:dashboardPanel', { ...valid, limit: 11 }],
      ['observability:dashboardPanel', { ...valid, limit: 1.5 }],
    ] as const) {
      const expected =
        (request.scope as { kind?: string; projectId?: string }).projectId ===
        'missing'
          ? 'not_found'
          : 'invalid_input';
      expect(await errorCode(channel, request)).toBe(expected);
    }
  });

  it('enforces V2 trace ownership for project and workspace scopes', async () => {
    const turn = await new TurnsRepo(db).create({
      workspaceId,
      idx: 0,
      status: 'completed',
      harness: 'codex',
      startedAt: Date.UTC(2026, 0, 2),
    });
    const traceId = 'd'.repeat(32);
    await new ObservabilityRepo(db, {
      now: () => Date.UTC(2026, 0, 2) + 10,
    }).insertBatch([
      {
        traceId,
        spanId: 'e'.repeat(16),
        parentSpanId: null,
        name: 'harness.agent.turn',
        scopeName: 'com.harness.desktop',
        scopeVersion: '1.0.0',
        startTime: Date.UTC(2026, 0, 2),
        endTime: Date.UTC(2026, 0, 2) + 10,
        durationMs: 10,
        statusCode: 1,
        errorType: null,
        attributesJson: '{}',
        resourceJson: '{}',
        localEntityType: 'turn',
        localEntityId: turn.id,
        createdAt: Date.UTC(2026, 0, 2) + 10,
      },
    ]);
    const otherProject = await new ProjectsRepo(db).create({
      name: 'Other',
      originUrl: '',
      defaultBranch: 'main',
      repoPath: join(root, 'other'),
    });
    const otherWorkspace = await new WorkspacesRepo(db).create({
      projectId: otherProject.id,
      name: 'Other workspace',
      branch: 'agent/other',
      baseBranch: 'main',
      harness: 'codex',
      status: 'idle',
    });

    for (const scope of [
      { kind: 'all' },
      { kind: 'project', projectId },
      { kind: 'workspace', workspaceId },
    ]) {
      await expect(
        call('observability:scopedTrace', { scope, traceId }),
      ).resolves.toMatchObject({ traceId, scope });
    }
    await expect(
      call('observability:scopedTrace', {
        scope: { kind: 'project', projectId: otherProject.id },
        traceId,
      }),
    ).resolves.toBeNull();
    await expect(
      call('observability:scopedTrace', {
        scope: { kind: 'workspace', workspaceId: otherWorkspace.id },
        traceId,
      }),
    ).resolves.toBeNull();
  });

  it('projects bounded process health into the data-trust panel', async () => {
    const panel = (await call('observability:dashboardPanel', {
      scope: { kind: 'all' },
      startAt: Date.UTC(2026, 0, 1),
      endAt: Date.UTC(2026, 1, 1),
      comparison: 'none',
      panel: 'data_trust',
    })) as { metrics: Array<{ metricId: string; value: number | null }> };

    expect(panel.metrics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          metricId: 'health.export_failures',
          value: 3,
        }),
        expect.objectContaining({
          metricId: 'health.truncated_spans',
          value: 4,
        }),
        expect.objectContaining({ metricId: 'health.pruned_spans', value: 11 }),
        expect.objectContaining({
          metricId: 'health.retention_pressure',
          value: 80,
        }),
        expect.objectContaining({
          metricId: 'health.export_attempts',
          value: 9,
        }),
        expect.objectContaining({
          metricId: 'health.export_successes',
          value: 7,
        }),
        expect.objectContaining({
          metricId: 'health.rejected_spans',
          value: 2,
        }),
        expect.objectContaining({
          metricId: 'health.last_successful_export_at',
          value: 1_234,
        }),
        expect.objectContaining({
          metricId: 'health.dropped_spans',
          value: 8,
        }),
      ]),
    );
    expect(retainedRowCount).toHaveBeenCalled();
    expect(healthSnapshot).toHaveBeenCalledWith({
      retainedRows: 40_000,
      maxRows: expect.any(Number),
    });
  });
});
