import { Pin } from 'lucide-react';
import type { Workspace } from '@shared/models';
import { StatusBadge } from './StatusBadge';

interface RecentWorkspaceItemProps {
  workspace: Workspace;
  isSelected: boolean;
  onSelect: (workspaceId: string) => void;
}

/** A lightweight navigation shortcut without duplicating workspace-side queries. */
export function RecentWorkspaceItem({
  workspace,
  isSelected,
  onSelect,
}: RecentWorkspaceItemProps): React.JSX.Element {
  return (
    <li data-testid="recent-workspace-item" data-workspace-id={workspace.id}>
      <button
        type="button"
        onClick={() => onSelect(workspace.id)}
        aria-current={isSelected ? 'true' : undefined}
        className={`flex w-full min-w-0 items-center gap-2 rounded-2 px-2 py-1.5 text-left outline-none transition-colors duration-fast ease-out focus-visible:ring-2 focus-visible:ring-focus-ring ${
          isSelected ? 'bg-bg-3 text-fg-1' : 'text-fg-2 hover:bg-bg-3'
        }`}
      >
        <span className="min-w-0 flex-1 truncate text-sm font-medium">
          {workspace.name}
        </span>
        {workspace.isPinned ? (
          <Pin className="h-3 w-3 shrink-0 text-fg-3" aria-label="Pinned" />
        ) : null}
        <StatusBadge status={workspace.status} />
      </button>
    </li>
  );
}
