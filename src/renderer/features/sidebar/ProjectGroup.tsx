import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Folder, FolderOpen, Plus, Trash2 } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import type { Project } from '@shared/models';
import { invoke } from '@renderer/ipc';
import { useWorkspacesStore } from '@renderer/stores/workspaces';
import { useWorkspaces } from './hooks';
import { WorkspaceItem } from './WorkspaceItem';
import { compareProjectWorkspaces } from './workspaceOrdering';

export interface ProjectGroupProps {
  project: Project;
  onNewWorkspace: (projectId: string) => void;
}

/** One independently collapsible project and all of its active workspace sessions. */
export function ProjectGroup({
  project,
  onNewWorkspace,
}: ProjectGroupProps): React.JSX.Element {
  const queryClient = useQueryClient();
  const [expanded, setExpanded] = useState(true);
  const [openPrByWorkspace, setOpenPrByWorkspace] = useState<
    Record<string, boolean>
  >({});
  const disclosureId = useId();
  const workspaceRegionId = `project-workspaces-${disclosureId.replaceAll(':', '')}`;
  const { data, isLoading } = useWorkspaces(project.id);
  const workspaces = data ?? [];
  const visibleWorkspaces = useMemo(
    () =>
      workspaces
        .filter((workspace) => workspace.status !== 'archived')
        .sort((left, right) =>
          compareProjectWorkspaces(left, right, openPrByWorkspace),
        ),
    [openPrByWorkspace, workspaces],
  );
  const selectedWorkspaceId = useWorkspacesStore((s) => s.selectedWorkspaceId);
  const selectWorkspace = useWorkspacesStore((s) => s.selectWorkspace);
  const selectProject = useWorkspacesStore((s) => s.selectProject);
  const setProjectWorkspaces = useWorkspacesStore(
    (s) => s.setProjectWorkspaces,
  );
  const removeProject = useWorkspacesStore((s) => s.removeProject);

  useEffect(() => {
    if (data !== undefined) {
      setProjectWorkspaces(project.id, data);
    }
  }, [data, project.id, setProjectWorkspaces]);

  function selectSession(workspaceId: string): void {
    selectProject(project.id);
    selectWorkspace(workspaceId);
  }

  const updateOpenPrState = useCallback(
    (workspaceId: string, isOpen: boolean): void => {
      setOpenPrByWorkspace((current) => {
        if (current[workspaceId] === isOpen) return current;
        return { ...current, [workspaceId]: isOpen };
      });
    },
    [],
  );

  async function handleRemoveProject(): Promise<void> {
    if (visibleWorkspaces.length > 0) {
      window.alert(
        `Archive ${visibleWorkspaces.length === 1 ? 'the active workspace' : `all ${visibleWorkspaces.length} active workspaces`} before removing “${project.name}” from Harness.`,
      );
      return;
    }
    const confirmed = window.confirm(
      `Remove “${project.name}” from Harness?\n\nThe repository and archived chat history will stay on disk.`,
    );
    if (!confirmed) return;
    try {
      await invoke('project:remove', { projectId: project.id });
      removeProject(project.id);
      queryClient.setQueryData<Project[]>(['projects'], (current) =>
        current?.filter((candidate) => candidate.id !== project.id),
      );
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      window.alert(`Failed to remove project: ${message}`);
    }
  }

  return (
    <section data-testid="project-group" data-project-id={project.id}>
      <div className="group flex w-full items-center rounded-2 transition-colors hover:bg-bg-3">
        <button
          type="button"
          onClick={() => setExpanded((current) => !current)}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-2 px-2 py-2 text-left text-xs font-semibold text-fg-2 outline-none transition-colors hover:text-fg-1 focus-visible:ring-2 focus-visible:ring-focus-ring"
          aria-expanded={expanded}
          aria-controls={workspaceRegionId}
          aria-label={`${expanded ? 'Collapse' : 'Expand'} project ${project.name}`}
        >
          {expanded ? (
            <FolderOpen
              data-testid="project-folder-icon"
              data-icon="folder-open"
              className="h-4 w-4 shrink-0 text-fg-3"
              aria-hidden="true"
            />
          ) : (
            <Folder
              data-testid="project-folder-icon"
              data-icon="folder"
              className="h-4 w-4 shrink-0 text-fg-3"
              aria-hidden="true"
            />
          )}
          <span className="min-w-0 flex-1 truncate">{project.name}</span>
        </button>
        <button
          type="button"
          onClick={() => onNewWorkspace(project.id)}
          className="mr-1 rounded-1 p-1.5 text-fg-3 opacity-0 transition-all hover:bg-bg-4 hover:text-fg-1 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          aria-label={`New workspace in ${project.name}`}
          title="New workspace"
          data-testid="project-new-workspace"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => void handleRemoveProject()}
          className="mr-1 rounded-1 p-1.5 text-fg-3 opacity-0 transition-all hover:bg-danger-muted hover:text-danger group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          aria-label={`Remove project ${project.name}`}
          title={
            visibleWorkspaces.length > 0
              ? 'Archive all workspaces before removing this project'
              : 'Remove project from Harness'
          }
          data-testid="project-remove"
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div
        id={workspaceRegionId}
        data-testid="project-workspaces"
        hidden={!expanded}
      >
        {isLoading ? (
          <p className="py-2 pl-6 pr-2 text-xs text-fg-3">Loading sessions…</p>
        ) : visibleWorkspaces.length === 0 ? (
          <p className="py-2 pl-6 pr-2 text-xs text-fg-3">No sessions yet.</p>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {visibleWorkspaces.map((workspace) => (
              <WorkspaceItem
                key={workspace.id}
                workspace={workspace}
                isSelected={workspace.id === selectedWorkspaceId}
                onSelect={selectSession}
                onPullRequestOpenChange={updateOpenPrState}
              />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
