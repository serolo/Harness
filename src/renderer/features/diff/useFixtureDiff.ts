import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  DiffMenuInfo,
  DiffScope,
  DiffSet,
  FileDiff,
} from '@shared/review';
import { invoke } from '@renderer/ipc';

interface ReviewState {
  menu?: DiffMenuInfo;
  scope: DiffScope;
  list?: DiffSet;
  path?: string;
  file?: FileDiff;
  error?: 'comparison' | 'preview';
}

const initial: ReviewState = { scope: { kind: 'all' } };

// Each accepted parent result authorizes just the next level of reads.
// Never let a late success *or failure* restore a superseded selection.
export function useFixtureDiff(workspaceId: string) {
  const serial = useRef(0);
  const [state, setState] = useState(initial);

  const compare = useCallback(
    async (menu: DiffMenuInfo, scope: DiffScope) => {
      const id = ++serial.current;
      setState({ menu, scope });
      try {
        const list = await invoke('diff:query', {
          workspaceId,
          targetRef: menu.targetRef,
          scope,
        });
        if (serial.current === id) setState({ menu, scope, list });
      } catch {
        if (serial.current === id) setState({ scope, error: 'comparison' });
      }
    },
    [workspaceId],
  );

  const refresh = useCallback(
    async (targetRef?: string) => {
      const id = ++serial.current;
      setState(initial);
      try {
        const menu = await invoke(
          'diff:menu',
          targetRef === undefined
            ? { workspaceId }
            : { workspaceId, targetRef },
        );
        if (serial.current === id) await compare(menu, initial.scope);
      } catch {
        if (serial.current === id)
          setState({ ...initial, error: 'comparison' });
      }
    },
    [compare, workspaceId],
  );

  useEffect(() => {
    // Defer the first request through StrictMode's setup/cleanup probe.
    const id = ++serial.current;
    queueMicrotask(() => {
      if (serial.current === id) void refresh();
    });
    return () => {
      serial.current++;
    };
  }, [refresh]);

  async function select(path: string) {
    const { menu, scope, list } = state;
    if (!menu || !list?.files.some((row) => row.path === path)) return;
    const id = ++serial.current;
    const next = { menu, scope, list, path };
    setState(next);
    try {
      const file = await invoke('diff:fileQuery', {
        workspaceId,
        targetRef: menu.targetRef,
        scope,
        path,
      });
      if (file.path !== path) throw new Error('Selection changed');
      if (serial.current === id) setState({ ...next, file });
    } catch {
      if (serial.current === id) setState({ ...next, error: 'preview' });
    }
  }
  return {
    state,
    refresh,
    select,
    choose: (scope: DiffScope) => {
      if (state.menu) void compare(state.menu, scope);
    },
  };
}
