// Persistent project tree: project membership stays visible while each workspace list collapses independently.

import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ChevronDown, FolderPlus, X } from 'lucide-react';
import { useWorkspacesStore } from '@renderer/stores/workspaces';
import { useUiStore } from '@renderer/stores/ui';
import { getRendererTransport } from '@renderer/ipc/transport';
import { useProjects, useWorkspaceEvents } from './hooks';
import { AddProjectMenu } from './AddProjectMenu';
import { NewWorkspaceDialog } from './NewWorkspaceDialog';
import { ProjectGroup } from './ProjectGroup';
import { RecentWorkspaceItem } from './RecentWorkspaceItem';
import { useWorkspaceCreationStore } from '@renderer/stores/workspaceCreation';

export function Sidebar({
  readOnly = false,
}: {
  readOnly?: boolean;
}): React.JSX.Element {
  // Viewing a saved conversation can clear needs_attention. Imported
  // profiles still have no event feed and never acknowledge viewed chats.
  useWorkspaceEvents(
    !readOnly || getRendererTransport().disposableFixtureChat === true,
  );

  const selectedProjectId = useWorkspacesStore((s) => s.selectedProjectId);
  const selectProject = useWorkspacesStore((s) => s.selectProject);
  const setProjects = useWorkspacesStore((s) => s.setProjects);
  const workspaces = useWorkspacesStore((s) => s.workspaces);
  const selectedWorkspaceId = useWorkspacesStore((s) => s.selectedWorkspaceId);
  const recentWorkspaceIds = useWorkspacesStore((s) => s.recentWorkspaceIds);
  const selectWorkspace = useWorkspacesStore((s) => s.selectWorkspace);
  const queryClient = useQueryClient();
  const { data: projects = [], isError, isPending, isSuccess } = useProjects();
  const transport = getRendererTransport();
  const ordinary =
    'disposableWorkspaceReview' in transport &&
    transport.disposableWorkspaceReview === true;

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
    if (ordinary) {
      // An add can refresh the cache and select its new ID before this effect runs.
      if (!isSuccess || queryClient.getQueryData(['projects']) !== projects)
        return;
      const previous = useWorkspacesStore.getState();
      if (previous.selectedProjectId !== selectedProjectId) return;
      // A committed removal can unmount ProjectGroup before its reply arrives.
      if (
        previous.projects.some(
          (row) =>
            row.id === selectedProjectId &&
            row.repoPath === 'synthetic://dev-shell/project-registration',
        ) &&
        !projects.some((row) => row.id === selectedProjectId) &&
        projects.some((row) => row.id === 'dev-project')
      ) {
        selectProject('dev-project');
      }
    }
    setProjects(projects);
    if (selectedProjectId === null && projects.length > 0) {
      selectProject(projects[0].id);
    }
  }, [
    isSuccess,
    ordinary,
    projects,
    queryClient,
    selectProject,
    selectedProjectId,
    setProjects,
  ]);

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
          {!readOnly && (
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
          )}
        </div>

        {!readOnly && addProjectOpen ? (
          <div className="rounded-2 border border-border-1 bg-surface-card p-2">
            <AddProjectMenu onDone={() => setAddProjectOpen(false)} />
          </div>
        ) : null}

        {projects.length === 0 ? (
          <p
            className="px-1 py-2 text-sm text-fg-3"
            data-testid="sidebar-empty"
          >
            {readOnly && isError
              ? 'Could not load imported projects.'
              : readOnly && isPending
                ? 'Loading projects…'
                : 'No projects yet.'}
          </p>
        ) : (
          projects.map((project) => (
            <ProjectGroup
              key={project.id}
              project={project}
              onNewWorkspace={readOnly ? undefined : openNewWorkspace}
              readOnly={readOnly}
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

      {!readOnly && creation?.status === 'error' ? (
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

      {!readOnly && dialogOpen && (
        <NewWorkspaceDialog
          key={selectedProjectId}
          projectId={selectedProjectId}
          onClose={() => setDialogOpen(false)}
        />
      )}
    </nav>
  );
}
