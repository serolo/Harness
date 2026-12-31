import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ScriptTab } from '@shared/ipc';
import { listenScriptTabs, showScriptTab } from './scriptTabs';
import { runningAction, useTerminalStore } from './terminalStore';

const tab = (
  executionId: string,
  status: ScriptTab['status'] = 'exited',
): ScriptTab => ({
  workspaceId: 'w',
  executionId,
  actionId: 'custom:first:api',
  name: 'api',
  title: 'API',
  output: 'output ' + executionId,
  status,
  exitCode: status === 'running' ? null : 0,
});
const store = useTerminalStore.getState;
const tabs = () => store().tabsByWorkspace.w ?? [];
beforeEach(() =>
  useTerminalStore.setState({ tabsByWorkspace: {}, activeTabByWorkspace: {} }),
);
afterEach(() => {
  vi.unstubAllGlobals();
});
it('keeps duplicate custom names independent and matches startup tabs by name', () => {
  showScriptTab(tab('active', 'running'));
  expect(runningAction(tabs(), 'custom:first:api', 'api')).toBeDefined();
  expect(runningAction(tabs(), 'custom:second:api', 'api')).toBeUndefined();
  const id = store().openTab('w', {
    scriptName: 'api',
    startupRun: { runId: 'startup', status: 'Running', output: '' },
  });
  expect(runningAction(tabs(), 'custom:second:api', 'api')?.id).toBe(id);
});
it('discards host-evicted output, preserving running, manual and startup tabs even across a stale snapshot', async () => {
  const listeners = new Map<string, (value: unknown) => void>();
  let resolve!: (rows: ScriptTab[]) => void;
  const snapshot = new Promise<ScriptTab[]>((done) => {
    resolve = done;
  });
  vi.stubGlobal('api', {
    invoke: () => snapshot,
    on: (key: string, cb: (v: unknown) => void) => {
      listeners.set(key, cb);
      return () => listeners.delete(key);
    },
  });
  const manual = store().openTab('w', {
    actionId: 'manual',
    scriptName: 'api',
  });
  store().setActionStatus('w', manual, 'finished');
  const startup = store().openTab('w', {
    startupRun: { status: 'Exited', output: 'keep' },
  });
  showScriptTab(tab('missed-eviction'));
  const off = listenScriptTabs();
  try {
    const emit = (t: ScriptTab) => listeners.get('terminal:scriptTab')!(t);
    const evict = (executionId: string) =>
      listeners.get('terminal:scriptEvicted')?.({
        workspaceId: 'w',
        executionId,
      });
    emit(tab('active', 'running'));
    emit(tab('old'));
    evict('old');
    for (let i = 0; i < 100; i++) emit(tab(String(i)));
    evict('active');
    resolve([tab('old')]);
    await snapshot;
    await Promise.resolve();
    expect(
      tabs().filter((t) => t.startupRun?.executionId && !t.startupRun.runId),
    ).toHaveLength(100);
    expect(tabs().some((t) => t.startupRun?.output === 'output old')).toBe(
      false,
    );
    expect(
      tabs().some((t) => t.startupRun?.executionId === 'missed-eviction'),
    ).toBe(false);
    expect(tabs().map((t) => t.id)).toEqual(
      expect.arrayContaining([manual, startup]),
    );
    expect(tabs().some((t) => t.startupRun?.executionId === 'active')).toBe(
      true,
    );
  } finally {
    off();
  }
  expect(listeners.size).toBe(0);
});
