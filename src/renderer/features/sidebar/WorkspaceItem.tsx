// A single workspace row in the sidebar list.
//
// Renders:
//   - City name (primary label)
//   - Compact lifecycle indicator
//   - More-actions menu trigger (active and settled only)
//   - Restore button (archived only)
//
// Archive remains available from the context menu; restore stays inline for archived rows.
//
// Archived rows render dimmed. The selected row is highlighted.

import { useEffect, useId, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  CircleQuestionMark,
  GitMerge,
  GitPullRequest,
  GitPullRequestArrow,
  GitPullRequestClosed,
  GitPullRequestDraft,
  LoaderCircle,
  MoreHorizontal,
  Pin,
  RotateCcw,
  Ticket,
  TicketCheck,
  TicketX,
} from 'lucide-react';
import type { PrSummary } from '@shared/github';
import type { WorkspaceJiraIssue } from '@shared/jira';
import type { Workspace, WorkspaceStatus } from '@shared/models';
import type { JiraStatusColorRule } from '@shared/settings';
import { invoke } from '@renderer/ipc';
import { getRendererTransport } from '@renderer/ipc/transport';
import { useWorkspacesStore } from '@renderer/stores/workspaces';
import { useWorkspaceCreationStore } from '@renderer/stores/workspaceCreation';
import { useWorkspaceArchiveStore } from '@renderer/stores/workspaceArchive';
import {
  Button,
  Checkbox,
  Dialog,
  Input,
  Tooltip,
} from '@renderer/components/ui';
import { useWorkspacePr } from '@renderer/features/github/useWorkspacePr';
import { jiraStatusPresentation } from '@renderer/features/jira/statusPresentation';
import { useProjectJiraSettings } from '@renderer/features/jira/useProjectJiraSettings';
import {
  archiveWorkspaceWithConfirmation,
  reportWorkspaceLifecycleError,
  restoreWorkspaceWithConfirmation,
  workspaceDeepLink,
} from '@renderer/features/workspace/actions';
import { StatusBadge } from './StatusBadge';
import { WorkspaceContextMenu } from './WorkspaceContextMenu';
import { isActivePullRequest } from './workspaceOrdering';

function PullRequestStateIcon({
  pullRequest,
}: {
  pullRequest: PrSummary;
}): React.JSX.Element {
  const state = pullRequest.state?.toLowerCase();
  const queueState = pullRequest.mergeQueueState?.toLowerCase();
  const common = {
    'aria-label': `Pull request #${pullRequest.number}`,
    'data-testid': 'workspace-pr-icon',
  };
  const tooltipForStatus = (status: string): React.JSX.Element => (
    <span className="block max-w-72">
      <span className="block font-semibold">
        #{pullRequest.number} · {status}
      </span>
      <span className="mt-0.5 block truncate font-normal text-fg-2">
        {pullRequest.title}
      </span>
    </span>
  );

  // Terminal lifecycle states win over draft/queue metadata, which can briefly remain
  // true in cached GitHub payloads after a PR is closed or merged.
  if (state === 'merged') {
    return (
      <Tooltip content={tooltipForStatus('Merged')}>
        <GitMerge
          {...common}
          className="h-5 w-5 shrink-0 text-pr-merged"
          aria-label={`${common['aria-label']} is merged`}
        />
      </Tooltip>
    );
  }
  if (state === 'closed') {
    return (
      <Tooltip content={tooltipForStatus('Closed')}>
        <GitPullRequestClosed
          {...common}
          className="h-5 w-5 shrink-0 text-pr-closed"
          aria-label={`${common['aria-label']} is closed`}
        />
      </Tooltip>
    );
  }
  if (state === 'queued' || queueState !== undefined) {
    return (
      <Tooltip content={tooltipForStatus('Queued for merge')}>
        <GitPullRequestArrow
          {...common}
          className="h-5 w-5 shrink-0 text-pr-queued"
          aria-label={`${common['aria-label']} is queued for merge`}
        />
      </Tooltip>
    );
  }
  if (pullRequest.draft) {
    return (
      <Tooltip content={tooltipForStatus('Draft')}>
        <GitPullRequestDraft
          {...common}
          className="h-5 w-5 shrink-0 text-pr-draft"
          aria-label={`${common['aria-label']} is draft`}
        />
      </Tooltip>
    );
  }
  if (state !== 'open') {
    return (
      <Tooltip content={tooltipForStatus('Unknown state')}>
        <CircleQuestionMark
          {...common}
          className="h-5 w-5 shrink-0 text-fg-3"
          aria-label={`${common['aria-label']} has unknown state`}
        />
      </Tooltip>
    );
  }
  return (
    <Tooltip content={tooltipForStatus('Open')}>
      <GitPullRequest
        {...common}
        className="h-5 w-5 shrink-0 text-pr-open"
        aria-label={`${common['aria-label']} is open`}
      />
    </Tooltip>
  );
}

function JiraIssueStateIcon({
  issue,
  statusColors,
}: {
  issue: WorkspaceJiraIssue;
  statusColors: readonly JiraStatusColorRule[];
}): React.JSX.Element {
  const status = issue.status.trim();
  const presentation = jiraStatusPresentation(status, statusColors);
  const common = {
    'aria-label': `Jira issue ${issue.key} is ${status}`,
    'data-testid': 'workspace-jira-icon',
  };
  const tooltip = (
    <span className="block max-w-72">
      <span className="block font-semibold">
        {issue.key} · {status}
      </span>
      <span className="mt-0.5 block truncate font-normal text-fg-2">
        {issue.title}
      </span>
    </span>
  );
  const StatusIcon =
    presentation.color === 'green'
      ? TicketCheck
      : presentation.color === 'red'
        ? TicketX
        : Ticket;

  return (
    <Tooltip content={tooltip}>
      <StatusIcon
        {...common}
        className={`h-5 w-5 shrink-0 ${presentation.iconClass}`}
      />
    </Tooltip>
  );
}

function branchSlug(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 63);
}

function branchNameForWorkspaceName(
  currentBranch: string,
  name: string,
): string | null {
  const slug = branchSlug(name);
  if (slug === '') return null;
  const slash = currentBranch.lastIndexOf('/');
  if (slash <= 0) return slug;
  return `${currentBranch.slice(0, slash)}/${slug}`;
}

export interface WorkspaceItemProps {
  workspace: Workspace;
  isSelected: boolean;
  onSelect: (id: string) => void;
  readOnly?: boolean;
  /** Reports confirmed live PR state so the project list can reorder reactively. */
  onPullRequestOpenChange?: (workspaceId: string, isOpen: boolean) => void;
}

/**
 * Renders one workspace row inside the sidebar list.
 * Provides a compact navigation target plus menu-based active-workspace actions.
 */
export function WorkspaceItem({
  workspace,
  isSelected,
  onSelect,
  onPullRequestOpenChange,
  readOnly = false,
}: WorkspaceItemProps): React.JSX.Element {
  const queryClient = useQueryClient();
  const upsertWorkspace = useWorkspacesStore((state) => state.upsertWorkspace);
  const isCreating = useWorkspaceCreationStore(
    (state) =>
      state.current?.workspaceId === workspace.id &&
      state.current.status === 'creating',
  );
  const isArchiving = useWorkspaceArchiveStore(
    (state) =>
      state.current?.workspaceId === workspace.id &&
      state.current.status === 'running',
  );
  const isArchived = workspace.status === 'archived';
  const archiveOnly =
    workspace.location === 'project' &&
    getRendererTransport().disposableSettings === true;
  const { data: pullRequest } = useWorkspacePr({
    workspaceId: readOnly || isArchived || archiveOnly ? null : workspace.id,
    branch: workspace.branch,
    prNumber: workspace.prNumber,
    poll: isSelected,
  });
  const jiraSettings = useProjectJiraSettings(
    !readOnly && workspace.jiraIssue ? workspace.projectId : null,
  );
  useEffect(() => {
    if (pullRequest === undefined) return;
    onPullRequestOpenChange?.(workspace.id, isActivePullRequest(pullRequest));
  }, [onPullRequestOpenChange, pullRequest, workspace.id]);
  const [contextPoint, setContextPoint] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const [contextOpenedFromActions, setContextOpenedFromActions] =
    useState(false);
  const actionsButtonRef = useRef<HTMLButtonElement>(null);
  const actionsMenuOpen = contextOpenedFromActions && contextPoint !== null;
  const lifecycleDescriptionId = useId();
  const trailingLifecycleDescription =
    !isCreating &&
    !isArchiving &&
    !isArchived &&
    (workspace.status === 'working' || workspace.status === 'needs_attention')
      ? `Status: ${workspace.status === 'working' ? 'working' : 'ready'}`
      : null;
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameDraft, setRenameDraft] = useState(workspace.name);
  const [renameBranch, setRenameBranch] = useState(false);

  /** Invalidate the workspaces cache for this project after a mutating action. */
  function invalidate(): void {
    void queryClient.invalidateQueries({
      queryKey: ['workspaces', workspace.projectId],
    });
  }

  async function handleArchive(): Promise<void> {
    try {
      if (await archiveWorkspaceWithConfirmation(workspace)) invalidate();
    } catch (err) {
      reportWorkspaceLifecycleError('archive', err);
    }
  }

  async function updateWorkspace(patch: {
    name?: string;
    renameBranch?: boolean;
    status?: WorkspaceStatus;
    isUnread?: boolean;
    isPinned?: boolean;
  }): Promise<Workspace | null> {
    try {
      const updated = await invoke('workspace:update', {
        id: workspace.id,
        ...patch,
      });
      queryClient.setQueryData<Workspace[]>(
        ['workspaces', workspace.projectId],
        (previous) =>
          previous?.map((row) => (row.id === updated.id ? updated : row)),
      );
      upsertWorkspace(updated);
      return updated;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      window.alert(`Failed to update workspace: ${message}`);
      return null;
    }
  }

  function handleSelect(): void {
    onSelect(workspace.id);
    if (!readOnly && !archiveOnly && workspace.isUnread) {
      void updateWorkspace({ isUnread: false });
    }
  }

  function startRename(): void {
    setRenameDraft(workspace.name);
    setRenameBranch(false);
    setRenameOpen(true);
  }

  async function commitRename(): Promise<void> {
    const nextName = renameDraft.trim();
    if (nextName === '' || nextName === workspace.name) {
      setRenameOpen(false);
      return;
    }
    const nextBranch = branchNameForWorkspaceName(workspace.branch, nextName);
    await updateWorkspace({
      name: nextName,
      ...(renameBranch && nextBranch !== null && nextBranch !== workspace.branch
        ? { renameBranch: true }
        : {}),
    });
    setRenameOpen(false);
  }

  async function copyLink(): Promise<void> {
    try {
      await navigator.clipboard.writeText(workspaceDeepLink(workspace.id));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      window.alert(`Failed to copy workspace link: ${message}`);
    }
  }

  async function attachJira(): Promise<void> {
    const value = window.prompt(
      workspace.jiraIssue
        ? `Change Jira issue (currently ${workspace.jiraIssue.key})`
        : 'Attach Jira issue key or active-site URL',
      workspace.jiraIssue?.key ?? '',
    );
    if (value === null || value.trim() === '') return;
    try {
      await invoke('jira:attach', {
        workspaceId: workspace.id,
        issueKeyOrUrl: value.trim(),
      });
      const updated = await invoke('workspace:get', { id: workspace.id });
      if (updated) {
        queryClient.setQueryData<Workspace[]>(
          ['workspaces', workspace.projectId],
          (previous) =>
            previous?.map((row) => (row.id === updated.id ? updated : row)),
        );
        upsertWorkspace(updated);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      window.alert(`Failed to attach Jira issue: ${message}`);
    }
  }

  async function handleRestore(): Promise<void> {
    try {
      if (await restoreWorkspaceWithConfirmation(workspace)) invalidate();
    } catch (err) {
      reportWorkspaceLifecycleError('restore', err);
    }
  }

  function closeContextMenu(): void {
    setContextPoint(null);
    setContextOpenedFromActions(false);
  }

  return (
    <li
      className={isArchived ? 'opacity-50' : ''}
      data-testid="workspace-item"
      data-workspace-id={workspace.id}
      onContextMenu={(event) => {
        if (readOnly || isArchived) return;
        event.preventDefault();
        setContextOpenedFromActions(false);
        setContextPoint({ x: event.clientX, y: event.clientY });
      }}
    >
      <div
        className={`group flex w-full items-center rounded-2 transition-colors duration-fast ease-out ${
          isSelected ? 'bg-bg-3 text-fg-1' : 'text-fg-2 hover:bg-bg-3'
        }`}
      >
        {trailingLifecycleDescription ? (
          <span id={lifecycleDescriptionId} className="sr-only">
            {trailingLifecycleDescription}
          </span>
        ) : null}
        <button
          type="button"
          onClick={handleSelect}
          aria-current={isSelected ? 'true' : undefined}
          aria-describedby={
            trailingLifecycleDescription ? lifecycleDescriptionId : undefined
          }
          className="min-w-0 flex-1 rounded-2 py-1.5 pl-6 pr-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <div className="flex items-center gap-2">
            {pullRequest ? (
              <PullRequestStateIcon pullRequest={pullRequest} />
            ) : null}
            {workspace.jiraIssue ? (
              <JiraIssueStateIcon
                issue={workspace.jiraIssue}
                statusColors={jiraSettings.statusColors}
              />
            ) : null}
            {workspace.isUnread ? (
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent"
                aria-label="Unread"
                data-testid="workspace-unread-dot"
              />
            ) : null}
            <span
              className={`min-w-0 flex-1 truncate text-sm ${
                workspace.isUnread ? 'font-semibold text-fg-1' : 'font-medium'
              }`}
            >
              {workspace.name}
            </span>
            {workspace.isPinned ? (
              <Pin
                className="h-3 w-3 shrink-0 text-fg-3"
                aria-label="Pinned"
                data-testid="workspace-pinned-icon"
              />
            ) : null}
            {isCreating || isArchiving ? (
              <span
                className="inline-flex shrink-0 items-center gap-1 text-2xs font-medium text-fg-2"
                data-testid="workspace-operation-progress"
              >
                <LoaderCircle
                  className="h-3 w-3 animate-spin text-accent motion-reduce:animate-none"
                  aria-hidden
                />
                {isArchiving ? 'archiving' : 'creating'}
              </span>
            ) : isArchived || workspace.status === 'running' ? (
              <StatusBadge status={workspace.status} />
            ) : null}
          </div>
        </button>

        {isArchived ? (
          !readOnly && (
            <button
              type="button"
              onClick={() => void handleRestore()}
              className="mr-1.5 rounded-1 p-1.5 text-fg-3 transition-colors duration-fast ease-out hover:bg-bg-3 hover:text-fg-1"
              data-testid="restore-btn"
              aria-label={`Restore workspace ${workspace.name}`}
              title="Restore workspace"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )
        ) : isCreating || isArchiving ? null : (
          <div
            className="relative mr-1.5 h-7 w-7 shrink-0"
            data-testid="workspace-trailing-status-actions"
          >
            <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
              {workspace.status === 'working' ||
              workspace.status === 'needs_attention' ? (
                <StatusBadge
                  status={workspace.status}
                  forceHidden={actionsMenuOpen}
                  decorative
                />
              ) : null}
            </span>
            {!readOnly && (
              <button
                ref={actionsButtonRef}
                type="button"
                onMouseDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  if (contextOpenedFromActions && contextPoint !== null) {
                    closeContextMenu();
                    return;
                  }
                  const rect = event.currentTarget.getBoundingClientRect();
                  setContextOpenedFromActions(true);
                  setContextPoint({ x: rect.right, y: rect.bottom });
                }}
                className={`absolute inset-0 flex items-center justify-center rounded-1 text-fg-3 transition-all duration-fast ease-out hover:bg-bg-3 hover:text-fg-1 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${actionsMenuOpen ? 'opacity-100' : 'opacity-0'}`}
                data-testid="workspace-more-actions"
                aria-label={`More actions for workspace ${workspace.name}`}
                aria-haspopup="menu"
                aria-expanded={actionsMenuOpen}
                title="More actions"
              >
                <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        )}
      </div>

      {!readOnly && contextPoint ? (
        <WorkspaceContextMenu
          workspace={workspace}
          archiveOnly={archiveOnly}
          point={contextPoint}
          onClose={closeContextMenu}
          autoFocus={contextOpenedFromActions}
          returnFocusRef={
            contextOpenedFromActions ? actionsButtonRef : undefined
          }
          onToggleUnread={() =>
            void updateWorkspace({ isUnread: !workspace.isUnread })
          }
          onTogglePin={() =>
            void updateWorkspace({ isPinned: !workspace.isPinned })
          }
          onSetStatus={(status) => void updateWorkspace({ status })}
          onRename={startRename}
          onCopyLink={() => void copyLink()}
          onJira={() => void attachJira()}
          onArchive={() => void handleArchive()}
        />
      ) : null}

      {!readOnly && renameOpen ? (
        <RenameWorkspaceDialog
          workspace={workspace}
          draft={renameDraft}
          onDraftChange={setRenameDraft}
          renameBranch={renameBranch}
          onRenameBranchChange={setRenameBranch}
          onCancel={() => setRenameOpen(false)}
          onSubmit={() => void commitRename()}
        />
      ) : null}
    </li>
  );
}

function RenameWorkspaceDialog({
  workspace,
  draft,
  onDraftChange,
  renameBranch,
  onRenameBranchChange,
  onCancel,
  onSubmit,
}: {
  workspace: Workspace;
  draft: string;
  onDraftChange: (value: string) => void;
  renameBranch: boolean;
  onRenameBranchChange: (checked: boolean) => void;
  onCancel: () => void;
  onSubmit: () => void;
}): React.JSX.Element {
  const nextName = draft.trim();
  const nextBranch = branchNameForWorkspaceName(workspace.branch, nextName);
  const canRenameBranch =
    nextName !== '' && nextBranch !== null && nextBranch !== workspace.branch;

  return (
    <Dialog
      title="Rename workspace"
      onClose={onCancel}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            disabled={nextName === ''}
            form="workspace-rename-form"
          >
            Rename
          </Button>
        </>
      }
    >
      <form
        id="workspace-rename-form"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
        className="space-y-4"
      >
        <label className="block">
          <span className="mb-1.5 block text-xs font-medium uppercase tracking-caps text-fg-3">
            Workspace name
          </span>
          <Input
            autoFocus
            value={draft}
            onChange={(event) => onDraftChange(event.target.value)}
            data-testid="workspace-rename-input"
            className="w-full"
          />
        </label>
        <div className="rounded-2 border border-border-1 bg-surface-well px-3 py-2">
          <Checkbox
            checked={renameBranch && canRenameBranch}
            onChange={onRenameBranchChange}
            disabled={!canRenameBranch}
            data-testid="workspace-rename-branch-checkbox"
            label={
              <span className="text-sm">
                Rename branch
                {nextBranch !== null && nextBranch !== workspace.branch ? (
                  <span className="mt-0.5 block text-xs text-fg-3">
                    {workspace.branch}
                    {' -> '}
                    {nextBranch}
                  </span>
                ) : null}
              </span>
            }
          />
          <p className="mt-2 text-xs text-fg-3">
            The worktree folder will not be renamed.
          </p>
        </div>
      </form>
    </Dialog>
  );
}
