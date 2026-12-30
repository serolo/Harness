import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Folder, FolderOpen, Plus, Trash2 } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import type { Project } from '@shared/models';
import { invoke } from '@renderer/ipc';
import { getRendererTransport } from '@renderer/ipc/transport';
import { Button } from '@renderer/components/ui/Button';
import { Dialog } from '@renderer/components/ui/Dialog';
import { useWorkspacesStore } from '@renderer/stores/workspaces';
import { useWorkspaces } from './hooks';
import { WorkspaceItem } from './WorkspaceItem';
import { compareProjectWorkspaces } from './workspaceOrdering';

export interface ProjectGroupProps {
  project: Project;
  onNewWorkspace?: (projectId: string) => void;
  readOnly?: boolean;
}

/** One independently collapsible project and all of its active workspace sessions. */
export function ProjectGroup({
  project,
  onNewWorkspace,
  readOnly = false,
}: ProjectGroupProps): React.JSX.Element {
  const queryClient = useQueryClient();
  const [expanded, setExpanded] = useState(true);
  const [showArchived, setShowArchived] = useState(false);
  const [removalDialog, setRemovalDialog] = useState<
    'confirm' | { message: string } | null
  >(null);
  const [removing, setRemoving] = useState(false);
  const [openPrByWorkspace, setOpenPrByWorkspace] = useState<
    Record<string, boolean>
  >({});
  const disclosureId = useId();
  const workspaceRegionId = `project-workspaces-${disclosureId.replaceAll(':', '')}`;
  const transport = getRendererTransport();
  const [ordinary] = useState(
    () =>
      'disposableWorkspaceReview' in transport &&
      transport.disposableWorkspaceReview === true,
  );
  const settingsOnly =
    ordinary &&
    project.repoPath === 'synthetic://dev-shell/project-registration';
  const removal = useRef<symbol | null>(null);
  useEffect(
    () => () => {
      removal.current = null;
    },
    [project.id],
  );
  const canCreate =
    !readOnly &&
    !settingsOnly &&
    (!transport.disposableSettings || project.id === 'dev-project');
  const canRestore =
    !readOnly &&
    project.id === 'dev-project' &&
    transport.confirmWorkspaceArchiveInApp === true;
  const { data, isError, isLoading } = useWorkspaces(project.id, canRestore);
  const workspaces = data ?? [];
  const archivedWorkspaces = canRestore
    ? workspaces.filter((workspace) => workspace.status === 'archived')
    : [];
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

  const removalTitle = `Remove “${project.name}” from Harness?`;
  const removalDescription =
    'The repository and archived chat history will stay on disk.';

  function handleRemoveProject(): void {
    const inApp = getRendererTransport().confirmProjectRemovalInApp === true;
    if (visibleWorkspaces.length > 0) {
      const message = `Archive ${visibleWorkspaces.length === 1 ? 'the active workspace' : `all ${visibleWorkspaces.length} active workspaces`} before removing “${project.name}” from Harness.`;
      if (inApp) setRemovalDialog({ message });
      else window.alert(message);
      return;
    }
    if (inApp) {
      setRemovalDialog('confirm');
    } else if (window.confirm(`${removalTitle}\n\n${removalDescription}`)) {
      void confirmRemoval(false);
    }
  }

  async function confirmRemoval(inApp: boolean): Promise<void> {
    if (removal.current) return;
    const action = Symbol();
    removal.current = action;
    if (inApp) setRemoving(true);
    try {
      await invoke('project:remove', { projectId: project.id });
      if (ordinary) {
        // A list started before the commit must not restore the removed row.
        await queryClient.cancelQueries({ queryKey: ['projects'] });
        if (removal.current !== action) {
          void queryClient.invalidateQueries({ queryKey: ['projects'] });
          return;
        }
        queryClient.removeQueries({ queryKey: ['workspaces', project.id] });
      }
      if (inApp) setRemovalDialog(null);
      removeProject(project.id);
      queryClient.setQueryData<Project[]>(['projects'], (current) =>
        current?.filter((candidate) => candidate.id !== project.id),
      );
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
    } catch (error) {
      if (ordinary) {
        void queryClient.invalidateQueries({ queryKey: ['projects'] });
        if (removal.current === action)
          setRemovalDialog({
            message:
              'Could not remove this project. Check for active workspaces and try again.',
          });
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      if (inApp) setRemovalDialog({ message });
      else window.alert(`Failed to remove project: ${message}`);
    } finally {
      if (removal.current === action) {
        removal.current = null;
        if (inApp) setRemoving(false);
      }
    }
  }

  function closeRemovalDialog(): void {
    if (!removing && !removal.current) setRemovalDialog(null);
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
        {canCreate && onNewWorkspace && (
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
        )}
        {!readOnly && (!ordinary || settingsOnly) && (
          <button
            type="button"
            onClick={handleRemoveProject}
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
        )}
      </div>
      {removalDialog && (
        <Dialog
          title={
            removalDialog === 'confirm'
              ? removalTitle
              : 'Project removal unavailable'
          }
          onClose={closeRemovalDialog}
          footer={
            <>
              <Button onClick={closeRemovalDialog} disabled={removing}>
                {removalDialog === 'confirm' ? 'Cancel' : 'Close'}
              </Button>
              {removalDialog === 'confirm' && (
                <Button
                  variant="danger"
                  data-testid="project-remove-confirm"
                  disabled={removing}
                  onClick={() => void confirmRemoval(true)}
                >
                  Remove project
                </Button>
              )}
            </>
          }
        >
          <p className="text-sm text-fg-2">
            {removalDialog === 'confirm'
              ? removalDescription
              : removalDialog.message}
          </p>
        </Dialog>
      )}

      <div
        id={workspaceRegionId}
        data-testid="project-workspaces"
        hidden={!expanded}
      >
        {(readOnly || settingsOnly) && isError ? (
          <p className="py-2 pl-6 pr-2 text-xs text-fg-3">
            Could not load workspaces.
          </p>
        ) : isLoading ? (
          <p className="py-2 pl-6 pr-2 text-xs text-fg-3">Loading sessions…</p>
        ) : settingsOnly ? (
          <p className="py-2 pl-6 pr-2 text-xs text-fg-3">
            Project settings only
          </p>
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
                readOnly={readOnly}
              />
            ))}
          </ul>
        )}
        {archivedWorkspaces.length > 0 ? (
          <>
            <button
              type="button"
              className="px-3 py-1 text-xs text-fg-2 hover:text-fg-1"
              aria-expanded={showArchived}
              aria-controls={`${workspaceRegionId}-archived`}
              onClick={() => setShowArchived((current) => !current)}
              data-testid="project-archived-toggle"
            >
              Archived workspaces ({archivedWorkspaces.length})
            </button>
            <ul
              id={`${workspaceRegionId}-archived`}
              className="flex flex-col gap-0.5"
              hidden={!showArchived}
            >
              {showArchived
                ? archivedWorkspaces.map((workspace) => (
                    <WorkspaceItem
                      key={workspace.id}
                      workspace={workspace}
                      isSelected={false}
                      onSelect={selectSession}
                    />
                  ))
                : null}
            </ul>
          </>
        ) : null}
      </div>
    </section>
  );
}
