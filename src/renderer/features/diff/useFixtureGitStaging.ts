import { useEffect, useRef, useState } from 'react';
import type { GitWorkingArea } from '@shared/git';
import { invoke, onEvent } from '@renderer/ipc';
import { useFixtureGitWorkbench } from './useFixtureGitWorkbench';

const CHANGE_EVENT_TIMEOUT_MS = 1500;

interface PendingMove {
  changed: () => void;
  cancel: () => void;
}

export interface FixtureStagingActions {
  moving: boolean;
  move: (area: GitWorkingArea, paths?: string[]) => Promise<boolean>;
}

export function useFixtureGitStaging(workspaceId: string): ReturnType<
  typeof useFixtureGitWorkbench
> & {
  staging: FixtureStagingActions;
} {
  const {
    review,
    refresh: reload,
    select,
  } = useFixtureGitWorkbench(workspaceId);
  const [status, setStatus] = useState<'idle' | 'moving' | 'lost'>('idle');
  const pending = useRef<PendingMove | null>(null);
  const consumed = useRef<number>();

  useEffect(() => {
    // The transport authenticates and correlates the private list ticket.
    // An unsolicited event can never initiate a read or recover a lost owner.
    let active = true;
    const unsubscribe = onEvent('diff:changed', (event) => {
      if (active && event.workspaceId === workspaceId)
        pending.current?.changed();
    });
    return () => {
      active = false;
      unsubscribe();
      pending.current?.cancel();
      pending.current = null;
    };
  }, [workspaceId]);

  const refresh = async (): Promise<void> => {
    if (pending.current) return;
    if (review.status === 'ready') consumed.current = review.listing.generation;
    setStatus('idle');
    await reload();
  };

  const move = async (
    area: GitWorkingArea,
    paths?: string[],
  ): Promise<boolean> => {
    if (
      status !== 'idle' ||
      pending.current ||
      review.status !== 'ready' ||
      (consumed.current ?? 0) >= review.listing.generation ||
      review.listing.state[area].length === 0 ||
      paths?.length === 0
    )
      return false;

    // Consume this list before invoking so even synchronous double clicks
    // cannot repeat the write. Hide outstanding previews until a new read.
    consumed.current = review.listing.generation;
    setStatus('moving');
    let operation!: PendingMove;
    const notification = new Promise<boolean>((resolve) => {
      operation = {
        changed: () => resolve(true),
        cancel: () => resolve(false),
      };
    });
    pending.current = operation;
    let timeout: number | undefined;
    try {
      await invoke(area === 'unstaged' ? 'git:stage' : 'git:unstage', {
        workspaceId,
        ...(paths === undefined ? {} : { paths }),
      });
      if (pending.current !== operation) return false;
      // Delivery can precede completion. Start the deadline only once the
      // write finishes, so slow Git work cannot cause an early retry.
      timeout = window.setTimeout(operation.cancel, CHANGE_EVENT_TIMEOUT_MS);
      const changed = await notification;
      if (pending.current !== operation) return false;
      if (changed) {
        await reload();
        if (pending.current !== operation) return false;
        setStatus('idle');
        return true;
      }
    } catch {
      // Publication is ambiguous on failure. Never retry or infer rollback.
      if (pending.current !== operation) return false;
    } finally {
      window.clearTimeout(timeout);
      if (pending.current === operation) pending.current = null;
    }
    setStatus('lost');
    return false;
  };

  return {
    review:
      status === 'idle'
        ? review
        : { status: status === 'moving' ? 'loading' : 'lost' },
    refresh,
    select,
    staging: { moving: status === 'moving', move },
  };
}
