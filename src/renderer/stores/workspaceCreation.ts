import { create } from 'zustand';

import type { CreateWorkspaceReq } from '@shared/models';
import { subscribeStream } from '@renderer/ipc';
import { startWorkspaceScripts } from '@renderer/features/terminal/startWorkspaceScripts';
import { useWorkspacesStore } from './workspaces';
import { useNavStore } from './nav';

export type WorkspaceCreationStatus = 'creating' | 'complete' | 'error';

export interface WorkspaceCreation {
  runId: string;
  projectId: string;
  workspaceId: string | null;
  phase: string;
  lines: string[];
  status: WorkspaceCreationStatus;
  error: string | null;
}

interface WorkspaceCreationState {
  current: WorkspaceCreation | null;
  clear: () => void;
}

export const useWorkspaceCreationStore = create<WorkspaceCreationState>(
  (set) => ({
    current: null,
    clear: () => set({ current: null }),
  }),
);

/**
 * Start creation independently of the modal that launched it. The stream deliberately
 * lives outside React so closing/unmounting the modal never cancels setup output.
 */
export function createWorkspaceInBackground(
  request: CreateWorkspaceReq,
  onCreated: (workspaceId: string) => void,
): string {
  const runId = globalThis.crypto.randomUUID();
  const prStartup =
    request.sourceKind === 'pr' ? request.setupSteps : undefined;
  let createdId: string | undefined;
  useWorkspaceCreationStore.setState({
    current: {
      runId,
      projectId: request.projectId,
      workspaceId: null,
      phase: 'Creating workspace…',
      lines: [],
      status: 'creating',
      error: null,
    },
  });

  void subscribeStream('workspace:create', request, (chunk) => {
    if (chunk.kind === 'created') createdId = chunk.workspace.id;
    const current = useWorkspaceCreationStore.getState().current;
    if (current === null || current.runId !== runId) return;

    if (chunk.kind === 'created') {
      useWorkspaceCreationStore.setState({
        current: {
          ...current,
          workspaceId: chunk.workspace.id,
          phase:
            prStartup === undefined ? 'Running setup…' : 'Finishing checkout…',
        },
      });
      onCreated(chunk.workspace.id);
      return;
    }
    if (chunk.kind === 'setupLog') {
      useWorkspaceCreationStore.setState({
        current: {
          ...current,
          lines: [...current.lines.slice(-199), chunk.chunk.slice(-4096)],
        },
      });
      return;
    }
    useWorkspaceCreationStore.setState({
      current: {
        ...current,
        phase: chunk.message ?? chunk.phase,
      },
    });
  })
    .then(async () => {
      const current = useWorkspaceCreationStore.getState().current;
      if (current?.runId === runId) {
        useWorkspaceCreationStore.setState({
          current: { ...current, phase: 'Workspace ready', status: 'complete' },
        });
      }
      if (createdId && prStartup !== undefined) {
        const workspaceId = createdId;
        try {
          if (
            useWorkspacesStore.getState().selectedWorkspaceId === workspaceId
          ) {
            useNavStore.getState().navigate({ workspaceId, pane: 'terminal' });
          }
          await startWorkspaceScripts(workspaceId, prStartup);
        } catch {
          // The failed run displays its error in the terminal. The workspace exists.
        }
      }
    })
    .catch((error: unknown) => {
      const current = useWorkspaceCreationStore.getState().current;
      if (current === null || current.runId !== runId) return;
      const message = error instanceof Error ? error.message : String(error);
      useWorkspaceCreationStore.setState({
        current: {
          ...current,
          phase:
            current.workspaceId === null
              ? 'Workspace creation failed'
              : 'Workspace setup failed',
          status: 'error',
          error: message,
        },
      });
    });
  return runId;
}
