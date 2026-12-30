import { initialSelection } from './fixtureGitSelection';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppError } from '@shared/errors';
import type { GitWorkingState } from '@shared/git';
import type { FileDiff } from '@shared/review';
import { invoke } from '@renderer/ipc';
import type { GitWorkbenchSelection } from './useGitWorkbench';

interface Listing {
  generation: number;
  state: GitWorkingState;
}

type Review =
  | { status: 'loading' | 'lost' }
  | {
      status: 'ready';
      listing: Listing;
      selection: GitWorkbenchSelection | null;
      file?: FileDiff;
      blocked?: string;
    };

export function useFixtureGitWorkbench(workspaceId: string) {
  const [review, setReview] = useState<Review>({ status: 'loading' });
  const serial = useRef(0);
  const current = useRef<Listing | null>(null);
  // Remember the pair for an explicit refresh, never the old content or authority.
  const preferred = useRef<GitWorkbenchSelection | null>(null);

  const select = useCallback(
    async (listing: Listing, selection: GitWorkbenchSelection) => {
      if (
        current.current !== listing ||
        !listing.state[selection.area].some(
          (file) => file.path === selection.path,
        )
      )
        return;
      // FileDiff carries no area. Even A → B → A needs a new request identity.
      const request = ++serial.current;
      preferred.current = selection;
      const pending = { status: 'ready', listing, selection } as const;
      setReview(pending);
      try {
        const file = await invoke('git:fileChange', {
          workspaceId,
          ...selection,
        });
        if (serial.current !== request) return;
        if (file.path !== selection.path) throw new Error('Selection changed');
        setReview({ ...pending, file });
      } catch (error) {
        if (serial.current !== request) return;
        if (
          error instanceof AppError &&
          error.code === 'conflict' &&
          (error.message === 'Binary file preview unavailable.' ||
            error.message === 'File too large for preview.')
        ) {
          setReview({ ...pending, blocked: error.message });
          return;
        }
        current.current = null;
        setReview({ status: 'lost' });
      }
    },
    [workspaceId],
  );

  const refresh = useCallback(async () => {
    const generation = ++serial.current;
    current.current = null;
    setReview({ status: 'loading' });
    try {
      const state = await invoke('git:workingChanges', { workspaceId });
      if (serial.current !== generation) return;
      const listing = { generation, state };
      const selection = initialSelection(state, preferred.current);
      current.current = listing;
      if (selection) void select(listing, selection);
      else {
        preferred.current = null;
        setReview({ status: 'ready', listing, selection: null });
      }
    } catch {
      if (serial.current === generation) setReview({ status: 'lost' });
    }
  }, [workspaceId, select]);

  useEffect(() => {
    // Avoid launching a duplicate read in the StrictMode setup/cleanup probe.
    const id = ++serial.current;
    queueMicrotask(() => {
      if (serial.current === id) void refresh();
    });
    return () => {
      ++serial.current;
      current.current = null;
      preferred.current = null;
    };
  }, [refresh]);

  return { review, refresh, select };
}
