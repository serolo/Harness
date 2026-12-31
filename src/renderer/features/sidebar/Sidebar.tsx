// Persistent project tree: project membership stays visible while each workspace list collapses independently.

import { listenScriptTabs } from '../terminal/scriptTabs';
import { onEvent } from '@renderer/ipc';
import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, FolderPlus, X } from 'lucide-react';
import { useWorkspacesStore } from '@renderer/stores/workspaces';
import { useUiStore } from '@renderer/stores/ui';
import { useProjects, useWorkspaceEvents } from './hooks';
import { AddProjectMenu } from './AddProjectMenu';
import { NewWorkspaceDialog } from './NewWorkspaceDialog';
import { ProjectGroup } from './ProjectGroup';
import { RecentWorkspaceItem } from './RecentWorkspaceItem';
import { useWorkspaceCreationStore } from '@renderer/stores/workspaceCreation';

export function Sidebar(): React.JSX.Element {
  useWorkspaceEvents();
  useEffect(listenScriptTabs, []);
  const [cliProgress, setCliProgress] = useState<Record<string, string>>({});
  useEffect(
    () =>
      onEvent('control:workspaceProgress', ({ runId, message }) => {
        setCliProgress((previous) => {
          const next = { ...previous };
          if (message === null) delete next[runId];
          else next[runId] = message;
          return next;
        });
      }),
    [],
  );

  const selectedProjectId = useWorkspacesStore((s) => s.selectedProjectId);
  const selectProject = useWorkspacesStore((s) => s.selectProject);
  const setProjects = useWorkspacesStore((s) => s.setProjects);
  const workspaces = useWorkspacesStore((s) => s.workspaces);
  const selectedWorkspaceId = useWorkspacesStore((s) => s.selectedWorkspaceId);
  const recentWorkspaceIds = useWorkspacesStore((s) => s.recentWorkspaceIds);
  const selectWorkspace = useWorkspacesStore((s) => s.selectWorkspace);
  const { data: projects = [] } = useProjects();

  const dialogOpen = useUiStore((s) => s.newWorkspaceOpen);
  const setDialogOpen = useUiStore((s) => s.setNewWorkspaceOpen);
  const [addProjectOpen, setAddProjectOpen] = useState(false);
  const [recentsOpen, setRecentsOpen] = useState(true);
  const creation = useWorkspaceCreationStore((state) => state.current);
  const clearCreation = useWorkspaceCreationStore((state) => state.clear);
  const recentWorkspaces = useMemo(() => {
    const byId = new Map(
      workspaces.map((workspace) => [workspace.id, workspace]),
    );
    return recentWorkspaceIds.flatMap((id) => {
      const workspace = byId.get(id);
      return workspace && workspace.status !== 'archived' ? [workspace] : [];
    });
  }, [recentWorkspaceIds, workspaces]);

  useEffect(() => {
    setProjects(projects);
    if (selectedProjectId === null && projects.length > 0) {
      selectProject(projects[0].id);
    }
  }, [projects, selectProject, selectedProjectId, setProjects]);

  function openNewWorkspace(projectId: string): void {
    selectProject(projectId);
    setDialogOpen(true);
  }

  return (
    <nav
      className="flex h-full flex-col gap-3 px-3 py-4"
      aria-label="Workspaces"
      data-testid="sidebar"
    >
      <div
        className="sidebar-scrollbar -mr-3 flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pr-3"
        data-testid="sidebar-scroll-area"
      >
        <div className="flex items-center justify-between">
          <h2 className="px-1 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-fg-3">
            Projects
          </h2>
          <button
            type="button"
            onClick={() => setAddProjectOpen((value) => !value)}
            className="rounded-1 p-1.5 text-fg-3 transition-colors duration-fast ease-out hover:bg-bg-3 hover:text-fg-1"
            data-testid="add-project-button"
            title="Add project"
            aria-label="Add project"
          >
            <FolderPlus className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {addProjectOpen ? (
          <div className="rounded-2 border border-border-1 bg-surface-card p-2">
            <AddProjectMenu onDone={() => setAddProjectOpen(false)} />
          </div>
        ) : null}

        {projects.length === 0 ? (
          <p
            className="px-1 py-2 text-sm text-fg-3"
            data-testid="sidebar-empty"
          >
            No projects yet.
          </p>
        ) : (
          projects.map((project) => (
            <ProjectGroup
              key={project.id}
              project={project}
              onNewWorkspace={openNewWorkspace}
            />
          ))
        )}

        <section className="mt-4" aria-labelledby="recents-heading">
          <h2 id="recents-heading">
            <button
              type="button"
              className="flex w-full items-center gap-1 rounded-1 px-1 py-1.5 text-left font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-fg-3 transition-colors hover:text-fg-2"
              onClick={() => setRecentsOpen((open) => !open)}
              aria-expanded={recentsOpen}
              aria-controls="recent-workspaces"
              aria-label={recentsOpen ? 'Collapse recents' : 'Expand recents'}
            >
              <span>Recents</span>
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform ${recentsOpen ? '' : '-rotate-90'}`}
                aria-hidden="true"
              />
            </button>
          </h2>
          {recentsOpen ? (
            <div id="recent-workspaces" className="mt-1">
              {recentWorkspaces.length === 0 ? (
                <p className="px-2 py-2 text-xs text-fg-3">
                  No recent workspaces yet.
                </p>
              ) : (
                <ul className="flex flex-col gap-0.5">
                  {recentWorkspaces.map((workspace) => (
                    <RecentWorkspaceItem
                      key={workspace.id}
                      workspace={workspace}
                      isSelected={workspace.id === selectedWorkspaceId}
                      onSelect={selectWorkspace}
                    />
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </section>
      </div>

      {Object.entries(cliProgress).map(([id, message]) => (
        <div
          key={id}
          role="status"
          className="shrink-0 rounded-2 border border-border p-3 text-xs text-fg-2"
        >
          <strong>CLI workspace</strong>
          <p className="mt-1 break-words">{message}</p>
        </div>
      ))}
      {creation?.status === 'error' ? (
        <div
          role="alert"
          className="shrink-0 rounded-2 border border-danger/30 bg-danger-muted p-3"
          data-testid="workspace-creation-error"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-danger"
              aria-hidden
            />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-danger">
                {creation.phase}
              </p>
              <p className="mt-1 break-words text-xs text-fg-2">
                {creation.error ?? 'An unknown error occurred.'}
              </p>
              {creation.workspaceId === null ? (
                <button
                  type="button"
                  className="mt-2 text-xs font-medium text-accent hover:underline"
                  onClick={() => {
                    clearCreation();
                    selectProject(creation.projectId);
                    setDialogOpen(true);
                  }}
                >
                  Try again
                </button>
              ) : (
                <button
                  type="button"
                  className="mt-2 text-xs font-medium text-accent hover:underline"
                  onClick={() => selectWorkspace(creation.workspaceId)}
                >
                  Open workspace
                </button>
              )}
            </div>
            <button
              type="button"
              aria-label="Dismiss workspace creation error"
              className="rounded-1 p-1 text-fg-3 hover:bg-bg-3 hover:text-fg-1"
              onClick={clearCreation}
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>
        </div>
      ) : null}

      {dialogOpen && (
        <NewWorkspaceDialog
          key={selectedProjectId}
          projectId={selectedProjectId}
          onClose={() => setDialogOpen(false)}
        />
      )}
    </nav>
  );
}
