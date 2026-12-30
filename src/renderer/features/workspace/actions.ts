import type { Workspace } from '@shared/models';
import { invoke } from '@renderer/ipc';
import { getRendererTransport } from '@renderer/ipc/transport';
import { archiveWorkspaceInBackground } from '@renderer/stores/workspaceArchive';
import { create } from 'zustand';

interface ArchiveConfirmation {
  action: 'archive' | 'restore';
  title: string;
  details: string[];
  willDeleteWorktree: boolean;
  settle(confirmed: boolean): void;
}

export const useArchiveConfirmation = create<{
  current: ArchiveConfirmation | null;
  error: { title: string; message: string } | null;
}>(() => ({ current: null, error: null }));
const pendingArchives = new Set<string>();
let prompting = false;

export function dismissArchiveConfirmation(): void {
  useArchiveConfirmation.getState().current?.settle(false);
}

export function dismissWorkspaceLifecycleError(): void {
  useArchiveConfirmation.setState({ error: null });
}

export function reportWorkspaceLifecycleError(
  action: 'archive' | 'restore',
  error: unknown,
): void {
  const title = `Failed to ${action} workspace`;
  const message = error instanceof Error ? error.message : String(error);
  if (getRendererTransport().confirmWorkspaceArchiveInApp) {
    useArchiveConfirmation.setState({ error: { title, message } });
  } else {
    window.alert(`${title}: ${message}`);
  }
}

function confirmInApp(
  confirmation: Omit<ArchiveConfirmation, 'settle'>,
): Promise<boolean> {
  return new Promise((resolve) => {
    useArchiveConfirmation.setState({
      current: {
        ...confirmation,
        settle(confirmed) {
          useArchiveConfirmation.setState({ current: null });
          resolve(confirmed);
        },
      },
    });
  });
}

/** Archive with the same dirty-worktree warning from every UI entry point. */
export async function archiveWorkspaceWithConfirmation(
  workspace: Workspace,
): Promise<boolean> {
  if (!getRendererTransport().confirmWorkspaceArchiveInApp) {
    return archiveWithPrompt(workspace, ({ title, details }) =>
      window.confirm(`${title}\n\n${details.join('\n')}`),
    );
  }
  if (prompting || pendingArchives.has(workspace.id)) return false;
  prompting = true;
  pendingArchives.add(workspace.id);
  let submitted = false;
  try {
    return await archiveWithPrompt(workspace, confirmInApp, (completion) => {
      submitted = true;
      void completion.finally(() => pendingArchives.delete(workspace.id));
    });
  } finally {
    prompting = false;
    if (!submitted) pendingArchives.delete(workspace.id);
  }
}

async function archiveWithPrompt(
  workspace: Workspace,
  confirm: (
    request: Omit<ArchiveConfirmation, 'settle'>,
  ) => boolean | Promise<boolean>,
  onSubmit?: (completion: Promise<void>) => void,
): Promise<boolean> {
  const preview = await invoke('workspace:archivePreview', {
    id: workspace.id,
  });
  const details: string[] = [];
  if (preview.hasUncommittedChanges) {
    details.push(
      preview.willDeleteWorktree
        ? `Warning: ${preview.changedFileCount} uncommitted file${preview.changedFileCount === 1 ? '' : 's'} will be permanently deleted with the worktree.`
        : `${preview.changedFileCount} uncommitted file${preview.changedFileCount === 1 ? '' : 's'} will remain in the preserved checkout.`,
    );
  }
  details.push(
    preview.willDeleteWorktree
      ? 'The managed worktree will be removed from disk.'
      : 'The checkout will be kept on disk.',
  );
  const confirmed = await confirm({
    action: 'archive',
    title: `Archive workspace "${workspace.name}"?`,
    details,
    willDeleteWorktree: preview.willDeleteWorktree,
  });
  if (!confirmed) return false;

  const completion = archiveWorkspaceInBackground(workspace);
  onSubmit?.(completion);
  return true;
}

export async function restoreWorkspaceWithConfirmation(
  workspace: Workspace,
): Promise<boolean> {
  const title = `Restore workspace "${workspace.name}"?`;
  const message = workspace.worktreePath
    ? `Restore workspace "${workspace.name}" using its preserved checkout?`
    : `${title} A new worktree will be re-created from the branch.`;
  if (!getRendererTransport().confirmWorkspaceArchiveInApp) {
    if (!window.confirm(message)) return false;
    await invoke('workspace:restore', { id: workspace.id });
    return true;
  }
  if (prompting || pendingArchives.has(workspace.id)) return false;
  prompting = true;
  try {
    const confirmed = await confirmInApp({
      action: 'restore',
      title,
      details: [
        workspace.worktreePath
          ? 'Restore using the preserved checkout.'
          : 'A new worktree will be re-created from the branch.',
      ],
      willDeleteWorktree: false,
    });
    if (!confirmed) return false;
    await invoke('workspace:restore', { id: workspace.id });
    return true;
  } finally {
    prompting = false;
  }
}

/** Stable link understood by the app's registered deep-link resolver. */
export function workspaceDeepLink(workspaceId: string): string {
  return `harness://workspace/${encodeURIComponent(workspaceId)}`;
}
