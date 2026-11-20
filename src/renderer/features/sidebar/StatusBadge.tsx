// Compact lifecycle indicator rendered after the workspace name.

import { LoaderCircle } from 'lucide-react';
import type { WorkspaceStatus } from '@shared/models';

export interface StatusBadgeProps {
  status: WorkspaceStatus;
  forceHidden?: boolean;
}

/**
 * A visually minimal lifecycle marker with an accessible name. Idle intentionally
 * renders nothing so quiet workspaces do not compete with unread and integration state.
 */
export function StatusBadge({
  status,
  forceHidden = false,
}: StatusBadgeProps): React.JSX.Element | null {
  if (status === 'idle') return null;

  if (status === 'working') {
    return (
      <LoaderCircle
        className={`h-3.5 w-3.5 shrink-0 animate-spin text-fg-3 transition-opacity group-hover:opacity-0 group-focus-within:opacity-0 motion-reduce:animate-none ${forceHidden ? 'opacity-0' : 'opacity-100'}`}
        aria-label="Status: working"
        data-status={status}
        data-testid="workspace-status-indicator"
      />
    );
  }

  const presentation =
    status === 'needs_attention'
      ? { label: 'ready', className: 'bg-accent' }
      : status === 'running'
        ? { label: 'running', className: 'bg-status-running' }
        : { label: 'archived', className: 'bg-status-archived' };

  return (
    <span
      className={`h-2.5 w-2.5 shrink-0 rounded-full ${presentation.className} ${status === 'needs_attention' ? `transition-opacity group-hover:opacity-0 group-focus-within:opacity-0 ${forceHidden ? 'opacity-0' : 'opacity-100'}` : ''}`}
      aria-label={`Status: ${presentation.label}`}
      data-status={status}
      data-testid="workspace-status-indicator"
    />
  );
}
