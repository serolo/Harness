import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type {
  UsageCoachListQuery,
  UsageCoachListResult,
  UsageCoachRecommendation,
} from '@shared/usageCoach';
import { useUsageCoach } from './useUsageCoach';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function recommendation(title = 'Try a model once'): UsageCoachRecommendation {
  return {
    fingerprint: 'uc-12345678123456781234567812345678',
    ruleId: 'model.lower_cost_experiment.v1',
    supportingRuleIds: ['model.lower_cost_experiment.v1'],
    category: 'model',
    targetKey: 'model:codex:gpt-6.1-sol',
    title,
    rationale: 'A deterministic list-price comparison.',
    limitation: 'This does not measure answer quality.',
    confidence: 'low',
    observedSamples: 10,
    eligibleSamples: 10,
    coverage: {
      observed: 10,
      eligible: 10,
      percentage: 100,
      status: 'complete',
    },
    estimatedSavingsMicros: null,
    evidence: [],
    actions: [{ kind: 'explain', label: 'Explain' }],
  };
}

function response(
  query: UsageCoachListQuery,
  title = 'Try a model once',
): UsageCoachListResult {
  return {
    schemaVersion: 1,
    scope: query.scope,
    range: { startAt: query.startAt, endAt: query.endAt },
    recommendations: [recommendation(title)],
    unmetRequirements: [],
    explanationSupported: false,
  };
}

function installApi(invoke: ReturnType<typeof vi.fn>): void {
  (window as unknown as { api: unknown }).api = {
    invoke,
    on: vi.fn(() => () => {}),
    stream: vi.fn(),
    cancelStream: vi.fn(),
    getPathForFile: vi.fn(),
  };
}

afterEach(() => {
  delete (window as unknown as { api?: unknown }).api;
  vi.restoreAllMocks();
});

describe('useUsageCoach', () => {
  it('does not load until the Recommendations view is enabled', async () => {
    const query: UsageCoachListQuery = {
      scope: { kind: 'workspace', workspaceId: 'workspace-a' },
      startAt: 1,
      endAt: 2,
    };
    const invoke = vi.fn(() => Promise.resolve(response(query)));
    installApi(invoke);
    const { result, rerender } = renderHook(
      ({ enabled }) => useUsageCoach(query, enabled),
      { initialProps: { enabled: false } },
    );

    expect(result.current.data).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
    rerender({ enabled: true });

    await waitFor(() => expect(result.current.data).not.toBeNull());
    expect(invoke).toHaveBeenCalledWith('usageCoach:list', query);
  });

  it('ignores a late result from the previous exact scope', async () => {
    const queryA: UsageCoachListQuery = {
      scope: { kind: 'workspace', workspaceId: 'workspace-a' },
      startAt: 1,
      endAt: 2,
    };
    const queryB: UsageCoachListQuery = {
      scope: { kind: 'workspace', workspaceId: 'workspace-b' },
      startAt: 1,
      endAt: 2,
    };
    const first = deferred<UsageCoachListResult>();
    const second = deferred<UsageCoachListResult>();
    const invoke = vi.fn((_channel: string, request: UsageCoachListQuery) =>
      request.scope.kind === 'workspace' &&
      request.scope.workspaceId === 'workspace-a'
        ? first.promise
        : second.promise,
    );
    installApi(invoke);
    const { result, rerender } = renderHook(
      ({ query }) => useUsageCoach(query, true),
      { initialProps: { query: queryA } },
    );
    rerender({ query: queryB });

    await act(async () => second.resolve(response(queryB, 'Workspace B')));
    await waitFor(() =>
      expect(result.current.data?.recommendations[0]?.title).toBe(
        'Workspace B',
      ),
    );
    await act(async () => first.resolve(response(queryA, 'Workspace A')));
    expect(result.current.data?.recommendations[0]?.title).toBe('Workspace B');
    expect(result.current.staleResponseIgnored).toBe(true);
  });

  it('replaces the list with the main-revalidated disposition result', async () => {
    const query: UsageCoachListQuery = {
      scope: { kind: 'workspace', workspaceId: 'workspace-a' },
      startAt: 1,
      endAt: 2,
    };
    const initial = response(query);
    const hidden = {
      ...initial,
      recommendations: [recommendation('Try a model once')].map((item) => ({
        ...item,
        disposition: { state: 'snoozed' as const, snoozedUntil: 123 },
      })),
    };
    const invoke = vi.fn((channel: string) =>
      Promise.resolve(channel === 'usageCoach:list' ? initial : hidden),
    );
    installApi(invoke);
    const { result } = renderHook(() => useUsageCoach(query, true));
    await waitFor(() => expect(result.current.data).toEqual(initial));

    await act(async () =>
      result.current.setDisposition(
        'uc-12345678123456781234567812345678',
        'snoozed',
      ),
    );
    expect(invoke).toHaveBeenCalledWith('usageCoach:setDisposition', {
      ...query,
      fingerprint: 'uc-12345678123456781234567812345678',
      disposition: 'snoozed',
    });
    expect(result.current.data?.recommendations).toEqual(
      hidden.recommendations,
    );
  });

  it('keeps deterministic recommendations visible when optional explanation fails', async () => {
    const query: UsageCoachListQuery = {
      scope: { kind: 'workspace', workspaceId: 'workspace-a' },
      startAt: 1,
      endAt: 2,
    };
    const initial = response(query);
    const invoke = vi.fn((channel: string) =>
      channel === 'usageCoach:list'
        ? Promise.resolve(initial)
        : Promise.reject(new Error('analysis timed out')),
    );
    installApi(invoke);
    const { result } = renderHook(() => useUsageCoach(query, true));
    await waitFor(() => expect(result.current.data).toEqual(initial));

    await act(async () =>
      result.current.explain('uc-12345678123456781234567812345678'),
    );
    expect(result.current.data).toEqual(initial);
    expect(result.current.error).toBeNull();
    expect(result.current.status).toMatch(/deterministic evidence remains/i);
  });
});
