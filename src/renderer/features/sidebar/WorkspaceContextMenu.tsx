import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Archive,
  Check,
  ChevronRight,
  CircleDashed,
  Link,
  Mail,
  MailOpen,
  Pencil,
  Pin,
  PinOff,
  Ticket,
} from 'lucide-react';
import type { Workspace, WorkspaceStatus } from '@shared/models';

interface Point {
  x: number;
  y: number;
}

export interface WorkspaceContextMenuProps {
  workspace: Workspace;
  point: Point;
  onClose: () => void;
  onToggleUnread: () => void;
  onTogglePin: () => void;
  onSetStatus: (status: WorkspaceStatus) => void;
  onRename: () => void;
  onCopyLink: () => void;
  onJira: () => void;
  onArchive: () => void;
  archiveOnly?: boolean;
  autoFocus?: boolean;
  returnFocusRef?: RefObject<HTMLElement | null>;
}

const STATUS_OPTIONS: Array<{
  status: Exclude<WorkspaceStatus, 'archived'>;
  label: string;
  dotClass: string;
}> = [
  { status: 'idle', label: 'Idle', dotClass: 'bg-status-idle' },
  { status: 'working', label: 'Working', dotClass: 'bg-status-working' },
  {
    status: 'needs_attention',
    label: 'Ready',
    dotClass: 'bg-accent',
  },
  { status: 'running', label: 'Running', dotClass: 'bg-status-running' },
];

const MENU_ITEM =
  'flex w-full items-center gap-3 rounded-2 px-3 py-2 text-left text-sm text-fg-1 outline-none transition-colors hover:bg-bg-4 focus:bg-bg-4';

/** Screenshot-matched right-click menu for one live workspace. */
export function WorkspaceContextMenu({
  workspace,
  point,
  onClose,
  onToggleUnread,
  onTogglePin,
  onSetStatus,
  onRename,
  onCopyLink,
  onJira,
  onArchive,
  archiveOnly = false,
  autoFocus = false,
  returnFocusRef,
}: WorkspaceContextMenuProps): React.JSX.Element {
  const menuRef = useRef<HTMLDivElement>(null);
  const firstItemRef = useRef<HTMLButtonElement>(null);
  const [position, setPosition] = useState(point);
  const [statusOpen, setStatusOpen] = useState(false);
  const submenuOnLeft = point.x > window.innerWidth - 520;

  const closeAndReturnFocus = useCallback((): void => {
    onClose();
    returnFocusRef?.current?.focus();
  }, [onClose, returnFocusRef]);

  useLayoutEffect(() => {
    const rect = menuRef.current?.getBoundingClientRect();
    if (!rect) return;
    const margin = 8;
    setPosition({
      x: Math.max(
        margin,
        Math.min(point.x, window.innerWidth - rect.width - margin),
      ),
      y: Math.max(
        margin,
        Math.min(point.y, window.innerHeight - rect.height - margin),
      ),
    });
  }, [point]);

  useEffect(() => {
    if (autoFocus) firstItemRef.current?.focus();
  }, [autoFocus]);

  useEffect(() => {
    const closeOnPointer = (event: MouseEvent): void => {
      if (!menuRef.current?.contains(event.target as Node)) onClose();
    };
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeAndReturnFocus();
        return;
      }
      if (archiveOnly || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key.toLowerCase() === 'r') {
        event.preventDefault();
        closeAndReturnFocus();
        onToggleUnread();
      } else if (event.key.toLowerCase() === 'p') {
        event.preventDefault();
        closeAndReturnFocus();
        onTogglePin();
      }
    };
    document.addEventListener('mousedown', closeOnPointer);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', closeOnPointer);
      document.removeEventListener('keydown', handleKey);
    };
  }, [archiveOnly, closeAndReturnFocus, onClose, onTogglePin, onToggleUnread]);

  function moveFocusWithinMenu(
    event: React.KeyboardEvent,
    items: HTMLButtonElement[],
  ): boolean {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      return false;
    }
    if (items.length === 0) return false;

    event.preventDefault();
    const currentIndex = items.indexOf(
      document.activeElement as HTMLButtonElement,
    );
    const nextIndex =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? items.length - 1
          : event.key === 'ArrowDown'
            ? (Math.max(currentIndex, -1) + 1) % items.length
            : currentIndex <= 0
              ? items.length - 1
              : currentIndex - 1;
    items[nextIndex]?.focus();
    return true;
  }

  function handleMenuNavigation(event: React.KeyboardEvent): void {
    if (
      !(event.target instanceof HTMLElement) ||
      event.target.dataset.menuLevel !== 'top'
    ) {
      return;
    }
    moveFocusWithinMenu(
      event,
      Array.from(
        menuRef.current?.querySelectorAll<HTMLButtonElement>(
          '[data-menu-level="top"]',
        ) ?? [],
      ),
    );
  }

  function handleStatusNavigation(event: React.KeyboardEvent): void {
    const handled = moveFocusWithinMenu(
      event,
      Array.from(
        event.currentTarget.querySelectorAll<HTMLButtonElement>(
          '[role="menuitemradio"]',
        ),
      ),
    );
    if (handled) event.stopPropagation();
  }

  function run(action: () => void): void {
    closeAndReturnFocus();
    action();
  }

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={`Workspace actions for ${workspace.name}`}
      data-testid="workspace-context-menu"
      className="fixed z-50 w-72 rounded-4 border border-border-2 bg-surface-overlay p-1.5 shadow-4"
      style={{ left: position.x, top: position.y }}
      onKeyDown={handleMenuNavigation}
    >
      {!archiveOnly && (
        <>
          <button
            ref={firstItemRef}
            type="button"
            role="menuitem"
            data-menu-level="top"
            className={MENU_ITEM}
            data-testid="workspace-menu-jira"
            onClick={() => run(onJira)}
          >
            <Ticket className="h-5 w-5 text-fg-2" aria-hidden="true" />
            <span>
              {workspace.jiraIssue ? 'Change Jira issue' : 'Attach Jira issue'}
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            data-menu-level="top"
            className={MENU_ITEM}
            data-testid="workspace-menu-unread"
            onClick={() => run(onToggleUnread)}
          >
            {workspace.isUnread ? (
              <MailOpen className="h-5 w-5 text-fg-2" aria-hidden="true" />
            ) : (
              <Mail className="h-5 w-5 text-fg-2" aria-hidden="true" />
            )}
            <span className="min-w-0 flex-1">
              {workspace.isUnread ? 'Mark as read' : 'Mark as unread'}
            </span>
            <span className="text-xs text-fg-3">R</span>
          </button>

          <button
            type="button"
            role="menuitem"
            data-menu-level="top"
            className={MENU_ITEM}
            data-testid="workspace-menu-pin"
            onClick={() => run(onTogglePin)}
          >
            {workspace.isPinned ? (
              <PinOff className="h-5 w-5 text-fg-2" aria-hidden="true" />
            ) : (
              <Pin className="h-5 w-5 text-fg-2" aria-hidden="true" />
            )}
            <span className="min-w-0 flex-1">
              {workspace.isPinned ? 'Unpin' : 'Pin'}
            </span>
            <span className="text-xs text-fg-3">P</span>
          </button>

          <div
            className="relative"
            onMouseEnter={() => setStatusOpen(true)}
            onMouseLeave={() => setStatusOpen(false)}
          >
            <button
              type="button"
              role="menuitem"
              data-menu-level="top"
              aria-haspopup="menu"
              aria-expanded={statusOpen}
              className={MENU_ITEM}
              data-testid="workspace-menu-status"
              onClick={() => setStatusOpen((open) => !open)}
            >
              <CircleDashed className="h-5 w-5 text-fg-2" aria-hidden="true" />
              <span className="min-w-0 flex-1">Set status</span>
              <ChevronRight className="h-4 w-4 text-fg-3" aria-hidden="true" />
            </button>

            {statusOpen ? (
              <div
                role="menu"
                data-testid="workspace-status-submenu"
                onKeyDown={handleStatusNavigation}
                className={`absolute top-0 w-52 rounded-3 border border-border-2 bg-surface-overlay p-1.5 shadow-4 ${
                  submenuOnLeft
                    ? 'right-[calc(100%-4px)]'
                    : 'left-[calc(100%-4px)]'
                }`}
              >
                {STATUS_OPTIONS.map((option) => (
                  <button
                    key={option.status}
                    type="button"
                    role="menuitemradio"
                    aria-checked={workspace.status === option.status}
                    className={MENU_ITEM}
                    data-testid={`workspace-status-${option.status}`}
                    onClick={() =>
                      run(() => onSetStatus(option.status as WorkspaceStatus))
                    }
                  >
                    <span
                      className={`h-2.5 w-2.5 rounded-full ${option.dotClass}`}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1">{option.label}</span>
                    {workspace.status === option.status ? (
                      <Check
                        className="h-4 w-4 text-accent"
                        aria-hidden="true"
                      />
                    ) : null}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <button
            type="button"
            role="menuitem"
            data-menu-level="top"
            className={MENU_ITEM}
            data-testid="workspace-menu-rename"
            onClick={() => run(onRename)}
          >
            <Pencil className="h-5 w-5 text-fg-2" aria-hidden="true" />
            <span>Rename</span>
          </button>

          <button
            type="button"
            role="menuitem"
            data-menu-level="top"
            className={MENU_ITEM}
            data-testid="workspace-menu-copy-link"
            onClick={() => run(onCopyLink)}
          >
            <Link className="h-5 w-5 text-fg-2" aria-hidden="true" />
            <span>Copy link</span>
          </button>

          <div className="my-1 border-t border-border-1" role="separator" />
        </>
      )}
      <button
        ref={archiveOnly ? firstItemRef : undefined}
        type="button"
        role="menuitem"
        data-menu-level="top"
        className={`${MENU_ITEM} text-fg-2 hover:text-fg-1`}
        data-testid="workspace-menu-archive"
        onClick={() => run(onArchive)}
      >
        <Archive className="h-5 w-5 text-fg-2" aria-hidden="true" />
        <span className="min-w-0 flex-1">Archive</span>
        <span className="text-xs text-fg-3">⌘⇧A</span>
      </button>
    </div>,
    document.body,
  );
}
