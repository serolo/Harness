import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  MergeMethod,
  PrActivityItem,
  PrMutationResult,
  PrReviewerCandidatePage,
  PrReviewerSelection,
  PrReviewAction,
  PullRequestWorkspaceSnapshot,
} from '@shared/github';
import type { CommandChannel, CommandReq } from '@shared/ipc';
import { AppError } from '@shared/errors';
import { invoke, onEvent } from '@renderer/ipc';

type MutationChannel =
  | 'github:addPrComment'
  | 'github:replyPrThread'
  | 'github:setPrThreadResolved'
  | 'github:submitPrReview'
  | 'github:requestPrReviewers'
  | 'github:removePrReviewer'
  | 'github:rerequestPrReview'
  | 'github:setPrState'
  | 'github:setPrMergeQueue';

const ACTIVE_CHECK_REFETCH_INTERVAL_MS = 15_000;

function hasActiveChecks(
  snapshot: PullRequestWorkspaceSnapshot | undefined,
): boolean {
  return (
    snapshot?.checks.checks.some(
      (check) => check.status === 'queued' || check.status === 'in_progress',
    ) ?? false
  );
}

export interface UsePullRequestWorkspace {
  snapshot: PullRequestWorkspaceSnapshot | null;
  activity: PrActivityItem[];
  loading: boolean;
  refreshing: boolean;
  loadingMore: boolean;
  hasNextPage: boolean;
  busyAction: string | null;
  error: AppError | null;
  refresh: () => Promise<void>;
  loadMore: () => Promise<void>;
  addComment: (body: string) => Promise<void>;
  replyToThread: (threadId: string, body: string) => Promise<void>;
  setThreadResolved: (threadId: string, resolved: boolean) => Promise<void>;
  submitReview: (action: PrReviewAction, body?: string) => Promise<void>;
  searchReviewers: (
    query: string,
    cursor?: string,
  ) => Promise<PrReviewerCandidatePage>;
  requestReviewers: (reviewers: PrReviewerSelection[]) => Promise<void>;
  removeReviewer: (reviewer: PrReviewerSelection) => Promise<void>;
  rerequestReview: (reviewer: PrReviewerSelection) => Promise<void>;
  setPrState: (state: 'open' | 'closed') => Promise<void>;
  setMergeQueue: (action: 'enqueue' | 'dequeue') => Promise<void>;
  merge: (method: MergeMethod) => Promise<void>;
}

function dedupeActivity(items: PrActivityItem[]): PrActivityItem[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

/** Live, mutation-aware controller for one already-discovered workspace PR. */
export function usePullRequestWorkspace(
  workspaceId: string,
  prNumber: number,
): UsePullRequestWorkspace {
  const queryClient = useQueryClient();
  const queryKey = useMemo(
    () => ['github-pr-workspace', workspaceId, prNumber] as const,
    [prNumber, workspaceId],
  );
  const identityKey = `${workspaceId}:${prNumber}`;
  const identityRef = useRef({ key: identityKey, generation: 0 });
  if (identityRef.current.key !== identityKey) {
    identityRef.current = {
      key: identityKey,
      generation: identityRef.current.generation + 1,
    };
  }
  const currentGeneration = identityRef.current.generation;
  const isCurrent = useCallback(
    (generation: number): boolean =>
      identityRef.current.key === identityKey &&
      identityRef.current.generation === generation,
    [identityKey],
  );
  const query = useQuery<PullRequestWorkspaceSnapshot, Error>({
    queryKey,
    queryFn: () => invoke('github:getPrWorkspace', { workspaceId }),
    retry: false,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    // Poll only while GitHub still has active work. React Query serializes fetches for
    // this query key, so a slow refresh cannot create overlapping IPC requests.
    refetchInterval: (activeQuery) => {
      if (activeQuery.state.error !== null) return false;
      return hasActiveChecks(activeQuery.state.data)
        ? ACTIVE_CHECK_REFETCH_INTERVAL_MS
        : false;
    },
  });
  const [extraActivity, setExtraActivity] = useState<PrActivityItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<AppError | null>(null);

  useEffect(() => {
    setExtraActivity([]);
    const data = query.data;
    if (
      data?.workspaceId === workspaceId &&
      data.pullRequest.summary.number === prNumber
    ) {
      setNextCursor(data.activity.nextCursor);
      setHasNextPage(data.activity.hasNextPage);
    } else {
      setNextCursor(null);
      setHasNextPage(false);
    }
  }, [query.data, prNumber, workspaceId]);

  useEffect(() => {
    setLoadingMore(false);
    setBusyAction(null);
    setActionError(null);
  }, [identityKey]);

  useEffect(
    () =>
      onEvent('checks:updated', ({ workspaceId: changedWorkspaceId }) => {
        if (changedWorkspaceId === workspaceId) void query.refetch();
      }),
    [query.refetch, workspaceId],
  );

  const applyMutationResult = useCallback(
    async (result: PrMutationResult, generation: number): Promise<void> => {
      if (
        !isCurrent(generation) ||
        result.snapshot.workspaceId !== workspaceId ||
        result.snapshot.pullRequest.summary.number !== prNumber
      ) {
        return;
      }
      queryClient.setQueryData(queryKey, result.snapshot);
      setExtraActivity([]);
      setNextCursor(result.snapshot.activity.nextCursor);
      setHasNextPage(result.snapshot.activity.hasNextPage);
      await queryClient.invalidateQueries({
        queryKey: ['workspace-pr', workspaceId],
      });
    },
    [isCurrent, prNumber, queryClient, queryKey, workspaceId],
  );

  const mutate = useCallback(
    async <C extends MutationChannel>(
      channel: C,
      request: CommandReq<C>,
    ): Promise<void> => {
      const generation = currentGeneration;
      setBusyAction(channel);
      setActionError(null);
      try {
        const result = (await invoke(channel, request)) as PrMutationResult;
        await applyMutationResult(result, generation);
      } catch (reason) {
        if (isCurrent(generation)) {
          setActionError(
            reason instanceof AppError
              ? reason
              : new AppError('internal', 'GitHub action failed', reason),
          );
        }
        throw reason;
      } finally {
        if (isCurrent(generation)) setBusyAction(null);
      }
    },
    [applyMutationResult, currentGeneration, isCurrent],
  );

  const loadMore = useCallback(async (): Promise<void> => {
    if (!hasNextPage || nextCursor === null || loadingMore) return;
    const generation = currentGeneration;
    setLoadingMore(true);
    setActionError(null);
    try {
      const page = await invoke('github:getPrActivityPage', {
        workspaceId,
        cursor: nextCursor,
      });
      if (!isCurrent(generation)) return;
      setExtraActivity((items) => dedupeActivity([...items, ...page.items]));
      setNextCursor(page.nextCursor);
      setHasNextPage(page.hasNextPage);
    } catch (reason) {
      if (isCurrent(generation)) {
        setActionError(
          reason instanceof AppError
            ? reason
            : new AppError(
                'internal',
                'Could not load more PR activity',
                reason,
              ),
        );
      }
    } finally {
      if (isCurrent(generation)) setLoadingMore(false);
    }
  }, [
    currentGeneration,
    hasNextPage,
    isCurrent,
    loadingMore,
    nextCursor,
    workspaceId,
  ]);

  const searchReviewers = useCallback(
    async (
      search: string,
      cursor?: string,
    ): Promise<PrReviewerCandidatePage> => {
      const generation = identityRef.current.generation;
      const page = await invoke('github:searchPrReviewers', {
        workspaceId,
        query: search.trim(),
        ...(cursor ? { cursor } : {}),
      });
      if (!isCurrent(generation)) {
        return { items: [], hasNextPage: false, nextCursor: null };
      }
      return page;
    },
    [isCurrent, workspaceId],
  );

  const queryError = query.error
    ? query.error instanceof AppError
      ? query.error
      : new AppError('internal', query.error.message, query.error)
    : null;
  const snapshot =
    query.data?.workspaceId === workspaceId &&
    query.data.pullRequest.summary.number === prNumber
      ? query.data
      : null;
  const activity = dedupeActivity([
    ...(snapshot?.activity.items ?? []),
    ...extraActivity,
  ]);

  return {
    snapshot,
    activity,
    loading: query.isLoading,
    refreshing: query.isFetching && !query.isLoading,
    loadingMore,
    hasNextPage,
    busyAction,
    error: actionError ?? queryError,
    refresh: async () => {
      setActionError(null);
      await query.refetch();
    },
    loadMore,
    addComment: (body) => mutate('github:addPrComment', { workspaceId, body }),
    replyToThread: (threadId, body) =>
      mutate('github:replyPrThread', { workspaceId, threadId, body }),
    setThreadResolved: (threadId, resolved) =>
      mutate('github:setPrThreadResolved', {
        workspaceId,
        threadId,
        resolved,
      }),
    submitReview: (action, body) =>
      mutate('github:submitPrReview', { workspaceId, action, body }),
    searchReviewers,
    requestReviewers: (reviewers) =>
      mutate('github:requestPrReviewers', { workspaceId, reviewers }),
    removeReviewer: (reviewer) =>
      mutate('github:removePrReviewer', { workspaceId, reviewer }),
    rerequestReview: (reviewer) =>
      mutate('github:rerequestPrReview', { workspaceId, reviewer }),
    setPrState: (state) => mutate('github:setPrState', { workspaceId, state }),
    setMergeQueue: (action) =>
      mutate('github:setPrMergeQueue', { workspaceId, action }),
    merge: async (method) => {
      const generation = identityRef.current.generation;
      setBusyAction('pr:merge');
      setActionError(null);
      try {
        await invoke('pr:merge', { workspaceId, method });
        if (!isCurrent(generation)) return;
        await queryClient.invalidateQueries({
          queryKey: ['workspace-pr', workspaceId],
        });
        await query.refetch();
      } catch (reason) {
        if (isCurrent(generation)) {
          setActionError(
            reason instanceof AppError
              ? reason
              : new AppError(
                  'internal',
                  'Could not merge pull request',
                  reason,
                ),
          );
        }
        throw reason;
      } finally {
        if (isCurrent(generation)) setBusyAction(null);
      }
    },
  };
}

// Keep the channel generic visible to TypeScript so future command additions cannot
// accidentally turn the hook's mutation funnel into an untyped string surface.
export type PullRequestMutationChannel = Extract<
  MutationChannel,
  CommandChannel
>;
