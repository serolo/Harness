import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  LocalAnalyticsDashboard,
  LocalAnalyticsDashboardQuery,
  LocalAnalyticsMetricId,
} from '@shared/observability';
import type { AppContext } from '../context';
import * as database from '../db/openAtPath';
import { ObservabilityAnalyticsRepo } from '../db/repos/observabilityAnalytics';
import { ScheduledTasksRepo } from '../db/repos/tasks';
import { TurnsRepo } from '../db/repos/turns';
import { registerIpc } from '../ipc/register';
import { DevShellAnalytics } from './devShellAnalytics';
import * as fixture from './devShellAnalyticsSeed';
import type { DevShellWorkspaceReview } from './devShellWorkspaceReview';

const handlers = vi.hoisted(
  () => new Map<string, (event: unknown, arg: unknown) => Promise<unknown>>(),
);
vi.mock('electron', () => ({
  app: {
    getName: () => 'test',
    getVersion: () => '0.0.0',
    getPath: () => '/tmp',
    isPackaged: false,
  },
  ipcMain: {
    handle: (
      name: string,
      fn: (event: unknown, arg: unknown) => Promise<unknown>,
    ) => handlers.set(name, fn),
    on: vi.fn(),
    removeHandler: vi.fn(),
    removeAllListeners: vi.fn(),
  },
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
  dialog: {},
  MessageChannelMain: class {},
  clipboard: {},
  nativeImage: {},
  shell: {},
}));

const day = 86_400_000;
const epoch = Date.UTC(2026, 1, 14, 12);
const workspaceId = 'dev-workspace';
const all = {
  scope: { kind: 'all' },
  startAt: Date.UTC(2026, 1, 1),
  endAt: Date.UTC(2026, 2, 1),
  comparison: 'previous_period',
} as const;
const workspace = {
  scope: { kind: 'workspace', workspaceId },
  startAt: epoch + 1 - 366 * day,
  endAt: epoch + 1,
  comparison: 'none',
} as const;
const request = (arg: unknown, ticket = 1, feed = 1) => ({
  feed,
  ticket,
  epoch,
  arg,
});
function metric(
  dashboard: LocalAnalyticsDashboard,
  id: LocalAnalyticsMetricId,
) {
  const value = dashboard.metrics.find((entry) => entry.metricId === id);
  expect(value, id).toBeDefined();
  return value!;
}
const services: DevShellAnalytics[] = [];
function launch(
  withVerifiedWorkspace: DevShellWorkspaceReview['withVerifiedWorkspace'] = (
    use,
  ) => use(),
) {
  const service = new DevShellAnalytics({ withVerifiedWorkspace });
  services.push(service);
  return service;
}

afterEach(async () => {
  await Promise.all(services.splice(0).map((service) => service.close()));
  vi.restoreAllMocks();
  handlers.clear();
});

describe('ordinary disposable analytics', () => {
  it('matches the registered Electron handler with disconnected health, including empty and non-empty prior periods', async () => {
    const db = database.openDbAtPath(':memory:');
    try {
      await fixture.seedDevShellAnalytics(db, epoch);
      const retainedRowCount = vi
        .fn()
        .mockRejectedValue(new Error('unavailable'));
      registerIpc({
        db,
        observability: { repo: { retainedRowCount } },
      } as unknown as AppContext);
      const electron = handlers.get('observability:dashboard')!;
      const service = launch();
      const queries: LocalAnalyticsDashboardQuery[] = [
        all,
        workspace,
        { ...workspace, startAt: all.startAt, endAt: all.endAt },
        { ...all, startAt: epoch, endAt: epoch + 90 * day },
        { ...all, startAt: epoch - day, endAt: epoch },
        { ...all, startAt: 1, endAt: 10 },
        { ...all, startAt: 0, endAt: 1 },
      ];
      for (const [i, query] of queries.entries()) {
        const response = await service.request(request(query, i + 1));
        expect(response).toStrictEqual(await electron({ sender: {} }, query));
      }
      expect(retainedRowCount).toHaveBeenCalledTimes(queries.length);
    } finally {
      await db.destroy();
    }
  });

  it('shares one private read-only SQLite store across concurrent scopes and reproduces it after restart', async () => {
    const open = vi.spyOn(database, 'openDbAtPath');
    const service = launch();
    expect(open).not.toHaveBeenCalled();
    const [monthly, rolling] = await Promise.all([
      service.request(request(all)),
      service.request(request(workspace)),
    ]);
    expect(open.mock.calls).toStrictEqual([[':memory:']]);
    const db = open.mock.results[0].value as database.AppDatabase;
    const destroy = vi.spyOn(db, 'destroy');
    await expect(db.deleteFrom('turns').execute()).rejects.toMatchObject({
      code: 'SQLITE_READONLY',
    });
    expect(monthly.schemaVersion).toBe(2);
    expect(metric(monthly, 'turns.total').value).toBe(4);
    expect(metric(monthly, 'turns.completed').value).toBe(2);
    expect(metric(monthly, 'turns.error').value).toBe(1);
    expect(metric(monthly, 'turns.interrupted').value).toBe(1);
    expect(metric(monthly, 'tokens.input')).toStrictEqual({
      metricId: 'tokens.input',
      evidence: 'measured',
      unit: 'tokens',
      value: 600,
      coverage: { eligible: 4, observed: 3, percentage: 75, status: 'partial' },
    });
    expect(metric(monthly, 'tokens.output')).toMatchObject({
      value: 120,
      coverage: { eligible: 4, observed: 4, status: 'complete' },
    });
    expect(metric(monthly, 'cost.estimated')).toMatchObject({
      value: 375_000,
      unit: 'usd_micros',
      evidence: 'estimated',
      coverage: { eligible: 4, observed: 2, percentage: 50, status: 'partial' },
    });
    expect(metric(monthly, 'health.export_attempts')).toMatchObject({
      value: null,
      coverage: { eligible: 0, status: 'unavailable' },
    });
    expect(metric(rolling, 'turns.total').value).toBe(3);
    expect(metric(rolling, 'tokens.input')).toMatchObject({
      value: 150,
      coverage: {
        eligible: 3,
        observed: 2,
        percentage: 66.67,
        status: 'partial',
      },
    });
    expect(metric(rolling, 'tokens.output')).toMatchObject({
      value: 20,
      coverage: { eligible: 3, observed: 3 },
    });
    expect(metric(rolling, 'cost.estimated')).toMatchObject({
      value: 150_000,
      coverage: { eligible: 3, observed: 2 },
    });
    expect(metric(rolling, 'tokens.cache_write')).toMatchObject({
      value: null,
      coverage: { eligible: 3, observed: 0, status: 'partial' },
    });
    expect(rolling.previousRange).toBeNull();
    expect(rolling).not.toHaveProperty('periodComparisons');
    await Promise.all([service.close(), service.close()]);
    expect(destroy).toHaveBeenCalledOnce();
    await expect(service.request(request(all, 2))).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(launch().request(request(all))).resolves.toStrictEqual(
      monthly,
    );
    expect(open.mock.calls).toStrictEqual([[':memory:'], [':memory:']]);
  });

  it('includes the lower endpoint only and keeps measured zero distinct from missing evidence', async () => {
    const service = launch();
    const current = await service.request(
      request({ ...all, startAt: epoch, endAt: epoch + 90 * day }),
    );
    expect(current.previousRange).toStrictEqual({
      startAt: epoch - 90 * day,
      endAt: epoch,
    });
    expect(current.periodComparisons).toEqual(
      expect.arrayContaining([
        {
          metricId: 'turns.total',
          unit: 'count',
          current: 4,
          previous: 1,
          delta: 3,
        },
        {
          metricId: 'tokens.input',
          unit: 'tokens',
          current: 600,
          previous: 50,
          delta: 550,
        },
        {
          metricId: 'tokens.output',
          unit: 'tokens',
          current: 120,
          previous: 0,
          delta: 120,
        },
        {
          metricId: 'tokens.cache_write',
          unit: 'tokens',
          current: null,
          previous: null,
          delta: null,
        },
        {
          metricId: 'cost.estimated',
          unit: 'usd_micros',
          current: 375_000,
          previous: 25_000,
          delta: 350_000,
        },
      ]),
    );
    const empty = await service.request(
      request({ ...all, startAt: epoch + 1, endAt: epoch + 2 }, 2),
    );
    expect(metric(empty, 'turns.total')).toMatchObject({
      value: 0,
      coverage: { eligible: 0, status: 'unavailable' },
    });
    expect(empty.periodComparisons).toEqual(
      expect.arrayContaining([
        {
          metricId: 'turns.total',
          unit: 'count',
          current: 0,
          previous: 4,
          delta: -4,
        },
        {
          metricId: 'tokens.input',
          unit: 'tokens',
          current: null,
          previous: 600,
          delta: null,
        },
      ]),
    );
    await expect(
      service.request(request({ ...all, startAt: 1, endAt: 3 }, 3)),
    ).resolves.toMatchObject({ previousRange: { startAt: 0, endAt: 1 } });
  });

  it('excludes reverted and streaming rows and keeps sibling span, worker and scheduled evidence out of the same workspace interval', async () => {
    const seed = fixture.seedDevShellAnalytics;
    vi.spyOn(fixture, 'seedDevShellAnalytics').mockImplementationOnce(
      async (db, time) => {
        await seed(db, time);
        const turns = new TurnsRepo(db);
        for (const status of ['streaming', 'completed'] as const) {
          const turn = await turns.create({
            workspaceId,
            idx: await turns.nextIdx(workspaceId),
            startedAt: time,
            status,
          });
          await db
            .updateTable('turns')
            .set({
              input_tokens: 9876,
              reverted_at: status === 'completed' ? time : null,
            })
            .where('id', '=', turn.id)
            .execute();
        }
        const sibling = 'analytics-sibling';
        const turn = await db
          .selectFrom('turns')
          .innerJoin('workspaces', 'workspaces.id', 'turns.workspace_id')
          .select(['turns.id', 'workspaces.project_id'])
          .where('turns.workspace_id', '=', sibling)
          .executeTakeFirstOrThrow();
        await db
          .insertInto('observability_spans')
          .values({
            trace_id: '1'.repeat(32),
            span_id: '2'.repeat(16),
            name: 'harness.agent.turn',
            scope_name: 'com.harness.desktop',
            start_time: time,
            end_time: time + 1,
            duration_ms: 1,
            status_code: 1,
            attributes_json: JSON.stringify({ 'harness.count.tool_uses': 23 }),
            resource_json: '{}',
            events_json: '[]',
            local_entity_type: 'turn',
            local_entity_id: turn.id,
            created_at: time,
          })
          .execute();
        await db
          .insertInto('worker_invocations')
          .values({
            id: 'worker',
            workspace_id: sibling,
            project_id: turn.project_id,
            turn_id: turn.id,
            operation: 'bulk_read',
            provider: 'gemini',
            status: 'completed',
            file_count: 1,
            input_bytes: 18,
            output_bytes: 8,
            worker_total_tokens: 43,
            worker_usage_reported: 1,
            estimated_avoided_tokens: 0,
            latency_ms: 1,
            created_at: time,
          })
          .execute();
        const task = await new ScheduledTasksRepo(db).create({
          workspaceId: sibling,
          prompt: '',
          origin: 'limit_resume',
        });
        await db
          .updateTable('scheduled_tasks')
          .set({ state: 'done', turn_id: turn.id, updated_at: time })
          .where('id', '=', task.id)
          .execute();
      },
    );
    const service = launch();
    const global = await service.request(request(all));
    const scoped = await service.request(
      request({ ...workspace, startAt: all.startAt, endAt: all.endAt }),
    );
    for (const [id, total, local] of [
      ['turns.total', 4, 2],
      ['tokens.input', 600, 100],
      ['interaction.tool_uses', 23, null],
      ['workers.tokens', 43, null],
      ['scheduled.limit_resume', 1, 0],
    ] as const) {
      expect(metric(global, id).value, id).toBe(total);
      expect(metric(scoped, id).value, id).toBe(local);
    }
  });

  it('rejects malformed records, injected authority and coercions before opening SQLite or running a getter', async () => {
    const service = launch();
    const open = vi.spyOn(database, 'openDbAtPath');
    const getter = vi.fn(() => 'all');
    const invalid = [
      null,
      undefined,
      [],
      'all',
      {},
      { scope: all.scope },
      { ...all, comparison: 'none' },
      { ...workspace, comparison: 'previous_period' },
      { ...all, scope: { kind: 'project', projectId: 'dev-project' } },
      { ...all, scope: { kind: 'all', workspaceId } },
      {
        ...all,
        scope: Object.defineProperty({}, 'kind', {
          get: getter,
          enumerable: true,
        }),
      },
      { ...all, scope: Object.create({ kind: 'all' }) },
      Object.assign(Object.create({ extra: true }), all),
      { ...all, [Symbol('extra')]: true },
      Object.defineProperty({ ...all }, 'extra', { value: true }),
      ...[
        'epoch',
        'ticket',
        'feed',
        'path',
        'anchor',
        'nonce',
        'sql',
        'seed',
      ].map((field) => ({ ...all, [field]: 'injected' })),
      ...[
        'analytics-sibling',
        '',
        null,
        undefined,
        'dev-workspace ',
        'other',
      ].map((id) => ({
        ...workspace,
        scope: { kind: 'workspace', workspaceId: id },
      })),
      ...[null, [], false, 0, 'all'].map((scope) => ({ ...all, scope })),
      ...[NaN, Infinity, 0.5, -1, '1', true, null].map((startAt) => ({
        ...all,
        startAt,
        endAt: 2,
      })),
      { ...all, startAt: epoch, endAt: epoch },
      { ...all, startAt: epoch + 1, endAt: epoch },
      { ...all, startAt: 0, endAt: 366 * day + 1 },
      {
        ...all,
        startAt: Number.MAX_SAFE_INTEGER,
        endAt: Number.MAX_SAFE_INTEGER + 1,
      },
    ];
    const valid = request(all);
    for (const bad of [
      null,
      [],
      all,
      { ...valid, path: 'injected' },
      { ticket: 1, feed: 1, arg: all },
      ...['feed', 'ticket', 'epoch'].flatMap((key) =>
        ['1', 0, -1, 1.1, NaN, Number.MAX_SAFE_INTEGER + 1].map((n) => ({
          ...valid,
          [key]: n,
        })),
      ),
      ...invalid.map((arg) => request(arg)),
    ])
      await expect(service.request(bad)).rejects.toMatchObject({
        code: 'invalid_input',
      });
    expect(getter).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it('pins epoch, feed and latest tickets separately per scope before awaiting the registration check', async () => {
    let resume!: () => void;
    const blocked = new Promise<void>((resolve) => {
      resume = resolve;
    });
    let first = true;
    const service = launch(async (use) => {
      if (first) {
        first = false;
        await blocked;
      }
      return use();
    });
    const stale = service.request(request(all));
    const next = service.request(request({ ...all, startAt: 1, endAt: 2 }, 2));
    const independent = service.request(request(workspace));
    resume();
    await Promise.all([
      expect(stale).rejects.toMatchObject({ code: 'conflict' }),
      expect(next).resolves.toMatchObject({ range: { startAt: 1, endAt: 2 } }),
      expect(independent).resolves.toMatchObject({ scope: workspace.scope }),
    ]);
    await expect(service.request(request(all, 2))).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(
      service.request({ ...request(all, 3), epoch: epoch + 1 }),
    ).rejects.toMatchObject({ code: 'conflict' });
    await service.request(request(workspace, 4, 2));
    await expect(service.request(request(all, 5, 1))).rejects.toMatchObject({
      code: 'conflict',
    });
  });

  it.each([all, workspace])(
    'requires active ownership before and after each $scope.kind read',
    async (arg) => {
      let checks = 0;
      const service = launch(async (use) => {
        checks++;
        if (checks === 1) throw new Error('unregistered');
        const result = await use();
        if (checks === 2) throw new Error('replaced');
        return result;
      });
      const read = vi.spyOn(ObservabilityAnalyticsRepo.prototype, 'dashboard');
      await expect(service.request(request(arg))).rejects.toMatchObject({
        code: 'conflict',
      });
      expect(read).not.toHaveBeenCalled();
      await expect(service.request(request(arg, 2))).rejects.toMatchObject({
        code: 'conflict',
      });
      expect(read).toHaveBeenCalledOnce();
    },
  );

  it('sanitizes setup failure and destroys the failed handle before returning', async () => {
    const service = launch();
    const closed = vi.fn();
    vi.spyOn(fixture, 'seedDevShellAnalytics').mockImplementationOnce(
      async (db) => {
        const destroy = db.destroy.bind(db);
        vi.spyOn(db, 'destroy').mockImplementation(async () => {
          await destroy();
          closed();
        });
        throw new Error('private setup diagnostic');
      },
    );
    const failure = service.request(request(all));
    await expect(failure).rejects.toMatchObject({
      code: 'conflict',
      message: expect.not.stringContaining('private setup diagnostic'),
    });
    expect(closed).toHaveBeenCalledOnce();
    await expect(service.request(request(all, 2))).resolves.toMatchObject({
      scope: all.scope,
    });
  });

  it('discards a result retired before the final ownership check', async () => {
    let signal!: () => void;
    let resume!: () => void;
    const ready = new Promise<void>((resolve) => {
      signal = resolve;
    });
    const blocked = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const service = launch(async (use) => {
      const result = await use();
      signal();
      await blocked;
      return result;
    });
    const pending = service.request(request(all));
    await ready;
    const closing = service.close();
    resume();
    await expect(pending).rejects.toMatchObject({ code: 'conflict' });
    await closing;
  });
});
