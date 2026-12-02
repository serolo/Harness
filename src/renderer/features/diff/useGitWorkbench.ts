// State and typed IPC actions for the Fork-style Git workbench. The renderer receives
// only repo-relative paths and normalized DTOs; all filesystem and Git authority remains
// in main behind the shared command map.

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  GitStashEntry,
  GitWorkingArea,
  GitWorkingState,
} from '@shared/git';
import type { FileDiff } from '@shared/review';
import { invoke, onEvent } from '@renderer/ipc';

export interface GitWorkbenchSelection {
  path: string;
  area: GitWorkingArea;
}

export type GitWorkbenchAction =
  'pull' | 'push' | 'stash' | 'unstash' | 'stage' | 'unstage' | 'commit';

export interface UseGitWorkbench {
  state: GitWorkingState | null;
  loading: boolean;
  selection: GitWorkbenchSelection | null;
  select: (selection: GitWorkbenchSelection) => void;
  fileDiff: FileDiff | null;
  loadingFileDiff: boolean;
  busy: GitWorkbenchAction | null;
  error: string | null;
  stashes: GitStashEntry[];
  loadingStashes: boolean;
  stashError: string | null;
  loadStashes: () => Promise<void>;
  pull: () => Promise<boolean>;
  pullBase: () => Promise<boolean>;
  push: () => Promise<boolean>;
  stash: () => Promise<boolean>;
  applyStash: (stashRef: string, deleteAfterApply: boolean) => Promise<boolean>;
  stage: (paths?: string[]) => Promise<boolean>;
  unstage: (paths?: string[]) => Promise<boolean>;
  commit: (subject: string, description: string) => Promise<boolean>;
}

export function useGitWorkbench(workspaceId: string | null): UseGitWorkbench {
  const [state, setState] = useState<GitWorkingState | null>(null);
  const [loading, setLoading] = useState(false);
  const [selection, setSelection] = useState<GitWorkbenchSelection | null>(
    null,
  );
  const [fileDiff, setFileDiff] = useState<FileDiff | null>(null);
  const [loadingFileDiff, setLoadingFileDiff] = useState(false);
  const [busy, setBusy] = useState<GitWorkbenchAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stashes, setStashes] = useState<GitStashEntry[]>([]);
  const [loadingStashes, setLoadingStashes] = useState(false);
  const [stashError, setStashError] = useState<string | null>(null);
  const refreshRequest = useRef(0);
  const stashRequest = useRef(0);

  const refresh = useCallback(async (): Promise<void> => {
    if (!workspaceId) return;
    const request = ++refreshRequest.current;
    setLoading(true);
    try {
      const next = await invoke('git:workingChanges', { workspaceId });
      if (request === refreshRequest.current) {
        setState(next);
        setError(null);
      }
    } catch (error) {
      if (request === refreshRequest.current) {
        setError(
          error instanceof Error
            ? error.message
            : 'Could not refresh Git changes.',
        );
      }
    } finally {
      if (request === refreshRequest.current) setLoading(false);
    }
  }, [workspaceId]);

  const loadStashes = useCallback(async (): Promise<void> => {
    if (!workspaceId) return;
    const request = ++stashRequest.current;
    setLoadingStashes(true);
    setStashError(null);
    try {
      const next = await invoke('git:listStashes', { workspaceId });
      if (request === stashRequest.current) setStashes(next);
    } catch {
      if (request === stashRequest.current) {
        setStashError('Could not load recent stashes.');
      }
    } finally {
      if (request === stashRequest.current) setLoadingStashes(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    refreshRequest.current += 1;
    stashRequest.current += 1;
    setState(null);
    setSelection(null);
    setFileDiff(null);
    setError(null);
    setStashes([]);
    setStashError(null);
    setLoadingStashes(false);
    if (!workspaceId) return;
    void refresh();
    return onEvent('diff:changed', (payload) => {
      if (payload.workspaceId === workspaceId) void refresh();
    });
  }, [workspaceId, refresh]);

  // Keep a stable valid selection and open the first unstaged file by default, matching
  // desktop Git clients. A partially staged path remains distinct in each pane.
  useEffect(() => {
    if (!state) return;
    const stillPresent = selection
      ? state[selection.area].some((file) => file.path === selection.path)
      : false;
    if (stillPresent) return;
    const first = state.unstaged[0]
      ? { path: state.unstaged[0].path, area: 'unstaged' as const }
      : state.staged[0]
        ? { path: state.staged[0].path, area: 'staged' as const }
        : null;
    setSelection(first);
  }, [state, selection]);

  useEffect(() => {
    if (!workspaceId || !selection) {
      setFileDiff(null);
      setLoadingFileDiff(false);
      return;
    }
    let active = true;
    setFileDiff(null);
    setLoadingFileDiff(true);
    void invoke('git:fileChange', { workspaceId, ...selection })
      .then((next) => {
        if (active) setFileDiff(next);
      })
      .catch(() => {
        if (active) setError('Could not load this file change.');
      })
      .finally(() => {
        if (active) setLoadingFileDiff(false);
      });
    return () => {
      active = false;
    };
  }, [workspaceId, selection]);

  const mutate = useCallback(
    async (
      action: GitWorkbenchAction,
      operation: () => Promise<unknown>,
      refreshAfterError = false,
    ): Promise<boolean> => {
      if (!workspaceId || busy !== null) return false;
      setBusy(action);
      setError(null);
      try {
        await operation();
        await refresh();
        return true;
      } catch {
        if (refreshAfterError) await refresh();
        setError(`Could not ${action} the current workspace.`);
        return false;
      } finally {
        setBusy(null);
      }
    },
    [workspaceId, busy, refresh],
  );

  return {
    state,
    loading,
    selection,
    select: setSelection,
    fileDiff,
    loadingFileDiff,
    busy,
    error,
    stashes,
    loadingStashes,
    stashError,
    loadStashes,
    pull: () =>
      mutate('pull', () =>
        invoke('git:pullBranch', { workspaceId: workspaceId! }),
      ),
    pullBase: () =>
      mutate('pull', () =>
        invoke('git:pullBase', { workspaceId: workspaceId! }),
      ),
    push: () =>
      mutate('push', () => invoke('git:push', { workspaceId: workspaceId! })),
    stash: () =>
      mutate('stash', async () => {
        await invoke('git:stash', { workspaceId: workspaceId! });
        await loadStashes();
      }),
    applyStash: (stashRef, deleteAfterApply) =>
      mutate(
        'unstash',
        async () => {
          try {
            await invoke('git:applyStash', {
              workspaceId: workspaceId!,
              stashRef,
              deleteAfterApply,
            });
          } finally {
            await loadStashes();
          }
        },
        true,
      ),
    stage: (paths) =>
      mutate('stage', () =>
        invoke('git:stage', {
          workspaceId: workspaceId!,
          ...(paths === undefined ? {} : { paths }),
        }),
      ),
    unstage: (paths) =>
      mutate('unstage', () =>
        invoke('git:unstage', {
          workspaceId: workspaceId!,
          ...(paths === undefined ? {} : { paths }),
        }),
      ),
    commit: (subject, description) =>
      mutate('commit', () =>
        invoke('git:commit', {
          workspaceId: workspaceId!,
          subject,
          ...(description.trim() === '' ? {} : { description }),
        }),
      ),
  };
}
