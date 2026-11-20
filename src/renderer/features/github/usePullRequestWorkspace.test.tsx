import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { PullRequestWorkspaceSnapshot } from '@shared/github';
import { createQueryClient } from '@renderer/app/providers';
import { usePullRequestWorkspace } from './usePullRequestWorkspace';

function snapshot(
  workspaceId: string,
  itemId: string,
): PullRequestWorkspaceSnapshot {
  return {
    workspaceId,
    viewer: { login: 'me', viewer: true },
    pullRequest: {
      summary: {
        number: 42,
        url: 'https://github.com/acme/repo/pull/42',
        title: workspaceId,
        draft: false,
        mergeableState: 'clean',
        state: 'open',
      },
      author: null,
      body: '',
      baseBranch: 'main',
      headBranch: 'feature',
      createdAt: '2026-01-01T00:00:00Z',
    },
    activity: {
      items: [
        {
          kind: 'comment',
          id: itemId,
          author: { login: 'me', viewer: true },
          body: itemId,
          createdAt: '2026-01-01T00:00:00Z',
          viewerDidAuthor: true,
        },
      ],
      hasNextPage: true,
      nextCursor: 'cursor-2',
    },
    threads: [],
    reviews: [],
    requestedReviewers: [],
    checks: {
      state: 'success',
      total: 0,
      successful: 0,
      pending: 0,
      failed: 0,
      skipped: 0,
      checks: [],
    },
    capabilities: {
      canComment: true,
      canReview: true,
      canRequestReviewers: false,
      canResolveThreads: false,
      canClose: true,
      canReopen: false,
      canMerge: false,
      canManageMergeQueue: false,
    },
    mergeQueue: { supported: false, eligible: false },
    warnings: [],
    fetchedAt: 1,
  };
}

function snapshotWithChecks(
  workspaceId: string,
  itemId: string,
  statuses: Array<'queued' | 'in_progress' | 'completed'>,
): PullRequestWorkspaceSnapshot {
  const base = snapshot(workspaceId, itemId);
  const checks = statuses.map((status, index) => ({
    id: `${workspaceId}-check-${index}`,
    name: `check ${index}`,
    status,
    conclusion: status === 'completed' ? ('success' as const) : null,
    required: index === 0,
  }));
  const active = checks.filter((check) => check.status !== 'completed').length;

  return {
    ...base,
    checks: {
      state: active > 0 ? 'pending' : 'success',
      total: checks.length,
      successful: checks.length - active,
      pending: active,
      failed: 0,
      skipped: 0,
      checks,
    },
  };
}

function installApi(invoke: ReturnType<typeof vi.fn>): void {
  (window as unknown as { api: unknown }).api = {
    invoke,
    on: vi.fn(() => () => {}),
    stream: vi.fn(),
  };
}

function wrapper({ children }: { children: ReactNode }): React.JSX.Element {
  return (
    <QueryClientProvider client={createQueryClient()}>
      {children}
    </QueryClientProvider>
  );
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (window as unknown as { api?: unknown }).api;
});

describe('usePullRequestWorkspace', () => {
  it('polls every 15 seconds while queued or in-progress checks exist and stops once all checks are terminal', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const invoke = vi
      .fn()
      .mockResolvedValueOnce(
        snapshotWithChecks('ws-1', 'active', ['queued', 'in_progress']),
      )
      .mockResolvedValueOnce(
        snapshotWithChecks('ws-1', 'complete', ['completed', 'completed']),
      );
    installApi(invoke);

    const { result } = renderHook(() => usePullRequestWorkspace('ws-1', 42), {
      wrapper,
    });
    await waitFor(() =>
      expect(result.current.snapshot?.checks.pending).toBe(2),
    );

    await act(async () => vi.advanceTimersByTimeAsync(15_000));
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    expect(result.current.snapshot?.checks.pending).toBe(0);

    await act(async () => vi.advanceTimersByTimeAsync(45_000));
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('stops polling after an automatic refresh fails and retains the last successful snapshot', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const invoke = vi
      .fn()
      .mockResolvedValueOnce(
        snapshotWithChecks('ws-1', 'active', ['in_progress']),
      )
      .mockRejectedValueOnce(new Error('GitHub rate limited the refresh'));
    installApi(invoke);

    const { result } = renderHook(() => usePullRequestWorkspace('ws-1', 42), {
      wrapper,
    });
    await waitFor(() =>
      expect(result.current.snapshot?.checks.pending).toBe(1),
    );

    await act(async () => vi.advanceTimersByTimeAsync(15_000));
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    expect(result.current.snapshot?.activity.items[0]?.id).toBe('active');
    expect(result.current.error?.message).toBe(
      'GitHub rate limited the refresh',
    );

    await act(async () => vi.advanceTimersByTimeAsync(45_000));
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('does not overlap an unresolved polling request with another interval', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let resolveRefresh!: (value: PullRequestWorkspaceSnapshot) => void;
    const refresh = new Promise<PullRequestWorkspaceSnapshot>((resolve) => {
      resolveRefresh = resolve;
    });
    const invoke = vi
      .fn()
      .mockResolvedValueOnce(
        snapshotWithChecks('ws-1', 'active', ['queued', 'in_progress']),
      )
      .mockReturnValueOnce(refresh);
    installApi(invoke);

    const { result } = renderHook(() => usePullRequestWorkspace('ws-1', 42), {
      wrapper,
    });
    await waitFor(() =>
      expect(result.current.snapshot?.checks.pending).toBe(2),
    );

    await act(async () => vi.advanceTimersByTimeAsync(15_000));
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    await act(async () => vi.advanceTimersByTimeAsync(45_000));
    expect(invoke).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveRefresh(
        snapshotWithChecks('ws-1', 'complete', ['completed', 'completed']),
      );
      await refresh;
    });
    await waitFor(() =>
      expect(result.current.snapshot?.checks.pending).toBe(0),
    );
  });

  it('cancels active-check polling when the hook unmounts', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const invoke = vi
      .fn()
      .mockResolvedValue(snapshotWithChecks('ws-1', 'active', ['in_progress']));
    installApi(invoke);

    const { result, unmount } = renderHook(
      () => usePullRequestWorkspace('ws-1', 42),
      { wrapper },
    );
    await waitFor(() =>
      expect(result.current.snapshot?.checks.pending).toBe(1),
    );
    unmount();

    await act(async () => vi.advanceTimersByTimeAsync(45_000));
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('does not continue polling the previous pull request after its identity changes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const invoke = vi.fn((_channel: string, request: { workspaceId: string }) =>
      Promise.resolve(
        request.workspaceId === 'ws-old'
          ? snapshotWithChecks('ws-old', 'old', ['queued'])
          : snapshotWithChecks('ws-new', 'new', ['completed']),
      ),
    );
    installApi(invoke);

    const { result, rerender } = renderHook(
      ({ workspaceId }) => usePullRequestWorkspace(workspaceId, 42),
      { initialProps: { workspaceId: 'ws-old' }, wrapper },
    );
    await waitFor(() =>
      expect(result.current.snapshot?.workspaceId).toBe('ws-old'),
    );

    rerender({ workspaceId: 'ws-new' });
    await waitFor(() =>
      expect(result.current.snapshot?.workspaceId).toBe('ws-new'),
    );
    await act(async () => vi.advanceTimersByTimeAsync(45_000));

    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke).toHaveBeenNthCalledWith(1, 'github:getPrWorkspace', {
      workspaceId: 'ws-old',
    });
    expect(invoke).toHaveBeenNthCalledWith(2, 'github:getPrWorkspace', {
      workspaceId: 'ws-new',
    });
  });

  it('deduplicates cursor activity and keeps pagination workspace-scoped', async () => {
    const invoke = vi.fn((channel: string) => {
      if (channel === 'github:getPrWorkspace')
        return Promise.resolve(snapshot('ws-1', 'first'));
      if (channel === 'github:getPrActivityPage')
        return Promise.resolve({
          items: [
            snapshot('ws-1', 'first').activity.items[0],
            snapshot('ws-1', 'second').activity.items[0],
          ],
          hasNextPage: false,
          nextCursor: null,
        });
      return Promise.resolve(undefined);
    });
    installApi(invoke);

    const { result } = renderHook(() => usePullRequestWorkspace('ws-1', 42), {
      wrapper,
    });
    await waitFor(() => expect(result.current.snapshot).not.toBeNull());

    await act(async () => result.current.loadMore());

    expect(result.current.activity.map((item) => item.id)).toEqual([
      'first',
      'second',
    ]);
    expect(invoke).toHaveBeenCalledWith('github:getPrActivityPage', {
      workspaceId: 'ws-1',
      cursor: 'cursor-2',
    });
  });

  it('retains the last successful snapshot when a refresh fails', async () => {
    const invoke = vi
      .fn()
      .mockResolvedValueOnce(snapshot('ws-1', 'stable'))
      .mockRejectedValueOnce(new Error('rate limited'));
    installApi(invoke);

    const { result } = renderHook(() => usePullRequestWorkspace('ws-1', 42), {
      wrapper,
    });
    await waitFor(() =>
      expect(result.current.snapshot?.workspaceId).toBe('ws-1'),
    );

    await act(async () => result.current.refresh());

    expect(result.current.snapshot?.workspaceId).toBe('ws-1');
    expect(result.current.error?.message).toBe('rate limited');
  });

  it('does not let a late response from the previous workspace replace the new one', async () => {
    let resolveOld!: (value: PullRequestWorkspaceSnapshot) => void;
    const old = new Promise<PullRequestWorkspaceSnapshot>((resolve) => {
      resolveOld = resolve;
    });
    const invoke = vi.fn((_channel: string, req: { workspaceId: string }) =>
      req.workspaceId === 'ws-old'
        ? old
        : Promise.resolve(snapshot('ws-new', 'new')),
    );
    installApi(invoke);

    const { result, rerender } = renderHook(
      ({ workspaceId }) => usePullRequestWorkspace(workspaceId, 42),
      { initialProps: { workspaceId: 'ws-old' }, wrapper },
    );
    rerender({ workspaceId: 'ws-new' });
    await waitFor(() =>
      expect(result.current.snapshot?.workspaceId).toBe('ws-new'),
    );

    await act(async () => resolveOld(snapshot('ws-old', 'old')));

    expect(result.current.snapshot?.workspaceId).toBe('ws-new');
    expect(result.current.activity.map((item) => item.id)).toEqual(['new']);
  });

  it('discards a late activity page after the workspace changes', async () => {
    let resolveOldPage!: (value: {
      items: PullRequestWorkspaceSnapshot['activity']['items'];
      hasNextPage: boolean;
      nextCursor: null;
    }) => void;
    const oldPage = new Promise<{
      items: PullRequestWorkspaceSnapshot['activity']['items'];
      hasNextPage: boolean;
      nextCursor: null;
    }>((resolve) => {
      resolveOldPage = resolve;
    });
    const invoke = vi.fn((channel: string, req: { workspaceId: string }) => {
      if (channel === 'github:getPrWorkspace') {
        return Promise.resolve(
          snapshot(
            req.workspaceId,
            req.workspaceId === 'ws-old' ? 'old-first' : 'new-first',
          ),
        );
      }
      if (channel === 'github:getPrActivityPage') return oldPage;
      return Promise.resolve(undefined);
    });
    installApi(invoke);

    const { result, rerender } = renderHook(
      ({ workspaceId }) => usePullRequestWorkspace(workspaceId, 42),
      { initialProps: { workspaceId: 'ws-old' }, wrapper },
    );
    await waitFor(() =>
      expect(result.current.activity.map((item) => item.id)).toEqual([
        'old-first',
      ]),
    );

    act(() => void result.current.loadMore());
    rerender({ workspaceId: 'ws-new' });
    await waitFor(() =>
      expect(result.current.activity.map((item) => item.id)).toEqual([
        'new-first',
      ]),
    );

    await act(async () => {
      resolveOldPage({
        items: [snapshot('ws-old', 'old-late').activity.items[0]],
        hasNextPage: false,
        nextCursor: null,
      });
      await oldPage;
    });

    expect(result.current.activity.map((item) => item.id)).toEqual([
      'new-first',
    ]);
    expect(result.current.loadingMore).toBe(false);
  });

  it('discards a late mutation snapshot after the workspace changes', async () => {
    let resolveMutation!: (value: {
      snapshot: PullRequestWorkspaceSnapshot;
    }) => void;
    const mutation = new Promise<{
      snapshot: PullRequestWorkspaceSnapshot;
    }>((resolve) => {
      resolveMutation = resolve;
    });
    const invoke = vi.fn((channel: string, req: { workspaceId: string }) => {
      if (channel === 'github:getPrWorkspace') {
        return Promise.resolve(snapshot(req.workspaceId, req.workspaceId));
      }
      if (channel === 'github:addPrComment') return mutation;
      return Promise.resolve(undefined);
    });
    installApi(invoke);

    const { result, rerender } = renderHook(
      ({ workspaceId }) => usePullRequestWorkspace(workspaceId, 42),
      { initialProps: { workspaceId: 'ws-old' }, wrapper },
    );
    await waitFor(() => expect(result.current.snapshot).not.toBeNull());

    let pending!: Promise<void>;
    act(() => {
      pending = result.current.addComment('old comment');
    });
    rerender({ workspaceId: 'ws-new' });
    await waitFor(() =>
      expect(result.current.snapshot?.workspaceId).toBe('ws-new'),
    );

    await act(async () => {
      resolveMutation({ snapshot: snapshot('ws-old', 'old-mutated') });
      await pending;
    });

    expect(result.current.snapshot?.workspaceId).toBe('ws-new');
    expect(result.current.activity.map((item) => item.id)).toEqual(['ws-new']);
    expect(result.current.busyAction).toBeNull();
  });
});
