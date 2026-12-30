import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useQuery } from '@tanstack/react-query';

import { Providers } from '@renderer/app/providers';
import { Button } from '@renderer/components/ui/Button';
import { Sidebar } from '@renderer/features/sidebar/Sidebar';
import { invoke } from '@renderer/ipc';
import { useWorkspacesStore } from '@renderer/stores/workspaces';
import '@renderer/index.css';

interface ImportedProfileProps {
  canInspectRepository?: boolean;
}

type BranchCheck =
  | { state: 'idle' | 'pending' | 'unavailable' }
  | { state: 'checked'; branch: string };

function LocalCheckoutBranch({
  projectId,
}: {
  projectId: string;
}): React.JSX.Element {
  const [check, setCheck] = useState<BranchCheck>({ state: 'idle' });

  async function checkBranch(): Promise<void> {
    setCheck({ state: 'pending' });
    try {
      const { branch } = await invoke('project:getCurrentBranch', {
        projectId,
      });
      setCheck({ state: 'checked', branch });
    } catch {
      setCheck({ state: 'unavailable' });
    }
  }

  return (
    <div className="mt-4">
      <Button
        data-testid="local-checkout-branch-check"
        disabled={check.state === 'pending'}
        onClick={() => void checkBranch()}
      >
        Check local checkout branch
      </Button>
      {check.state !== 'idle' && (
        <div
          role="status"
          className="mt-2 break-words text-sm text-fg-2"
          data-testid="local-checkout-branch-result"
        >
          {check.state === 'checked' ? (
            <dl>
              <dt className="text-xs text-fg-3">Local checkout branch</dt>
              <dd className="text-fg-1">
                {check.branch === 'HEAD' ? 'Detached HEAD' : check.branch}
              </dd>
            </dl>
          ) : check.state === 'pending' ? (
            'Checking local checkout branch…'
          ) : (
            'Local checkout branch unavailable'
          )}
        </div>
      )}
    </div>
  );
}

/** Read-model UI for the imported Tauri profile. Electron mounts the full app. */
export function ImportedProfile({
  canInspectRepository = false,
}: ImportedProfileProps): React.JSX.Element {
  const selectedId = useWorkspacesStore((state) => state.selectedWorkspaceId);
  const detail = useQuery({
    queryKey: ['imported-workspace', selectedId],
    queryFn: () => invoke('workspace:get', { id: selectedId! }),
    enabled: selectedId !== null,
  });
  const workspace = detail.data;
  const projectName = useWorkspacesStore(
    (state) =>
      state.projects.find((project) => project.id === workspace?.projectId)
        ?.name,
  );

  return (
    <div className="flex h-screen flex-col bg-bg-0 text-fg-1">
      <header className="flex min-h-[var(--titlebar-height)] flex-wrap items-center gap-x-3 gap-y-1 border-b border-border-1 px-4 py-2 pl-[96px]">
        <span className="text-sm font-semibold">Harness</span>
        <span className="rounded-1 border border-border-2 px-2 py-0.5 text-xs text-fg-2">
          Read-only profile
        </span>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside className="w-64 max-w-[45%] shrink-0 border-r border-border-1 bg-surface-panel">
          <Sidebar readOnly />
        </aside>
        <main className="sidebar-scrollbar min-w-0 flex-1 overflow-y-auto p-6">
          {workspace ? (
            <section className="mx-auto max-w-xl">
              {projectName && (
                <p className="mb-1 break-words text-sm text-fg-3">
                  {projectName}
                </p>
              )}
              <h1
                className="break-words text-xl font-semibold"
                data-testid="workspace-title"
              >
                {workspace.name}
              </h1>
              <dl className="mt-6 grid gap-4 rounded-3 border border-border-1 bg-surface-card p-4">
                {[
                  ['Branch', workspace.branch],
                  ['Base branch', workspace.baseBranch],
                  [
                    'Status',
                    workspace.status === 'needs_attention'
                      ? 'Needs attention'
                      : workspace.status,
                  ],
                ].map(([label, value]) => (
                  <div className="grid gap-1" key={label}>
                    <dt className="text-xs text-fg-3">{label}</dt>
                    <dd className="break-words text-sm text-fg-1">{value}</dd>
                  </div>
                ))}
              </dl>
              {canInspectRepository && (
                <LocalCheckoutBranch
                  key={JSON.stringify([workspace.id, workspace.projectId])}
                  projectId={workspace.projectId}
                />
              )}
            </section>
          ) : (
            <p
              className="text-sm text-fg-2"
              role={detail.isError ? 'alert' : 'status'}
            >
              {selectedId === null
                ? 'Select a workspace to view its details.'
                : detail.isError
                  ? 'Could not load workspace details.'
                  : detail.isPending
                    ? 'Loading workspace details…'
                    : 'This workspace could not be found.'}
            </p>
          )}
        </main>
      </div>
    </div>
  );
}

export function mountImportedProfile(props: ImportedProfileProps = {}): void {
  const root = document.getElementById('root');
  if (!root) throw new Error('Imported profile renderer root unavailable.');
  createRoot(root).render(
    <StrictMode>
      <Providers loadRuntimeTheme={false}>
        <ImportedProfile {...props} />
      </Providers>
    </StrictMode>,
  );
}
