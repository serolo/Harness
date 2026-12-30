import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { invoke } from '@renderer/ipc';
import { getRendererTransport } from '@renderer/ipc/transport';
import type { DiffQuery, DiffSet, FileDiff } from '@shared/review';

interface CombinedState {
  list?: DiffSet;
  path?: string;
  file?: FileDiff;
  error?: 'list' | 'preview' | 'interrupted';
}

function query(workspaceId: string): DiffQuery {
  return { workspaceId, targetRef: 'main', scope: { kind: 'uncommitted' } };
}

// The same destination may occur in several listings and be selected more
// than once. Only the most recent action can publish either data or an error.
export function useCombinedDiff(workspaceId: string) {
  const serial = useRef(0);
  const [state, setState] = useState<CombinedState>({});

  const refresh = useCallback(async () => {
    const id = ++serial.current;
    setState({});
    try {
      const list = await invoke('diff:query', query(workspaceId));
      if (id === serial.current) setState({ list });
    } catch {
      if (id === serial.current) setState({ error: 'list' });
    }
  }, [workspaceId]);

  useLayoutEffect(() => {
    const id = ++serial.current;
    const transport = getRendererTransport();
    const interrupted = () => {
      ++serial.current;
      setState({ error: 'interrupted' });
    };
    const release =
      'bindCombinedReview' in transport &&
      typeof transport.bindCombinedReview === 'function'
        ? transport.bindCombinedReview(interrupted)
        : undefined;
    // Let StrictMode retire its initial mount before issuing a real read.
    queueMicrotask(() => {
      if (id === serial.current) void refresh();
    });
    return () => {
      ++serial.current;
      release?.();
    };
  }, [refresh]);

  async function select(path: string) {
    const { list } = state;
    if (!list?.files.some((row) => row.path === path)) return;
    const id = ++serial.current;
    setState({ list, path });
    try {
      const file = await invoke('diff:fileQuery', {
        ...query(workspaceId),
        path,
      });
      if (file.path !== path) throw new Error('Selection changed');
      if (id === serial.current) setState({ list, path, file });
    } catch {
      if (id === serial.current) setState({ error: 'preview' });
    }
  }

  return { state, refresh, select };
}
