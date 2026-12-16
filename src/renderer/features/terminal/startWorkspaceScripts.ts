import type { WorkspaceSetupStep } from '@shared/models';
import { subscribeStream } from '@renderer/ipc';
import { useTerminalStore } from './terminalStore';

const MAX_OUTPUT = 64 * 1024;

/** Resolve on readiness while keeping the output stream alive for running servers. */
export function startWorkspaceScripts(
  workspaceId: string,
  steps: WorkspaceSetupStep[],
): Promise<void> {
  const { openTab, updateStartupRun } = useTerminalStore.getState();
  const tabs = new Map<string, string>();
  let lastTabId: string | undefined;
  let ready = false;
  return new Promise((resolve, reject) => {
    void subscribeStream(
      'workspace:runSetup',
      { workspaceId, steps },
      (chunk) => {
        if (chunk.kind === 'ready') {
          ready = true;
          resolve();
          return;
        }
        if (chunk.kind === 'step') {
          // The only implicit step is the project's lifecycle setup. Its
          // synthetic name may vary to avoid colliding with a custom script.
          const custom = steps.some(
            (step) => step.scriptName === chunk.scriptName,
          );
          lastTabId = openTab(workspaceId, {
            title: chunk.title,
            ...(custom
              ? { scriptName: chunk.scriptName }
              : { actionId: 'lifecycle:setup' }),
            startupRun: { output: '', status: 'Starting…' },
          });
          tabs.set(chunk.scriptName, lastTabId);
          return;
        }
        const tabId = tabs.get(chunk.scriptName);
        if (!tabId) return;
        updateStartupRun(workspaceId, tabId, (run) => {
          if (chunk.kind === 'started')
            return { ...run, runId: chunk.runId, status: 'Running' };
          if (chunk.kind === 'exit')
            return {
              ...run,
              runId: undefined,
              status:
                chunk.code === null ? 'Stopped' : `Exited (${chunk.code})`,
            };
          return {
            ...run,
            output: (run.output + chunk.chunk).slice(-MAX_OUTPUT),
          };
        });
      },
    )
      .then(() => {
        if (!ready) throw new Error('Startup ended before scripts were ready.');
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        // On startup failure main also stops any earlier servers. Their
        // individual exit frames may never arrive on the failed stream.
        for (const id of tabs.values()) {
          if (id !== lastTabId) {
            updateStartupRun(workspaceId, id, (run) =>
              run.runId ? { ...run, runId: undefined, status: 'Stopped' } : run,
            );
          }
        }
        const tabId =
          lastTabId ??
          openTab(workspaceId, {
            title: 'Startup scripts',
            startupRun: { output: '', status: 'Startup failed' },
          });
        updateStartupRun(workspaceId, tabId, (run) => ({
          ...run,
          runId: undefined,
          output: `${run.output}\n${message}\n`.slice(-MAX_OUTPUT),
          status: 'Startup failed',
        }));
        reject(error);
      });
  });
}
