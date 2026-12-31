import type { ScriptTab } from '@shared/ipc';
import { invoke, onEvent } from '@renderer/ipc';
import { useTerminalStore } from './terminalStore';

// The host owns these PTYs. Opening a run-output tab must never spawn again.
export function showScriptTab(tab: ScriptTab) {
  const {
    workspaceId,
    executionId,
    actionId,
    title,
    name,
    output,
    status,
    exitCode,
  } = tab;
  const store = useTerminalStore.getState();
  const existing = store.tabsByWorkspace[workspaceId]?.find(
    (t) => t.startupRun?.executionId === executionId,
  );
  const startupRun = {
    executionId,
    output,
    runId: status === 'running' ? executionId : undefined,
    status: exitCode === null ? status : status + ' (' + exitCode + ')',
  };
  if (existing)
    store.updateStartupRun(workspaceId, existing.id, () => startupRun);
  else
    store.openTab(workspaceId, {
      title,
      actionId,
      scriptName: name,
      startupRun,
    });
}

function discardCompleted(workspaceId: string, executionId: string) {
  const store = useTerminalStore.getState();
  const tab = store.tabsByWorkspace[workspaceId]?.find(
    (t) => t.startupRun?.executionId === executionId,
  );
  if (tab && !tab.startupRun?.runId) store.closeTab(workspaceId, tab.id);
}

export function listenScriptTabs() {
  let loading = true;
  const updated = new Set<string>();
  const off = onEvent('terminal:scriptTab', (tab) => {
    if (loading) updated.add(tab.executionId);
    showScriptTab(tab);
  });
  const offEviction = onEvent(
    'terminal:scriptEvicted',
    ({ workspaceId, executionId }) => {
      if (loading) updated.add(executionId);
      discardCompleted(workspaceId, executionId);
    },
  );
  void invoke('terminal:scriptTabs', undefined)
    .then((tabs) => {
      if (!loading) return;
      // Reconcile any evictions missed while the listener was unmounted.
      const retained = new Set(tabs.map((t) => t.executionId));
      for (const [workspaceId, local] of Object.entries(
        useTerminalStore.getState().tabsByWorkspace,
      )) {
        for (const tab of local) {
          const id = tab.startupRun?.executionId;
          if (id && !updated.has(id) && !retained.has(id))
            discardCompleted(workspaceId, id);
        }
      }
      for (const tab of tabs)
        if (!updated.has(tab.executionId)) showScriptTab(tab);
    })
    .catch(() => {})
    .finally(() => {
      loading = false;
      updated.clear();
    });
  return () => {
    loading = false;
    off();
    offEviction();
  };
}
