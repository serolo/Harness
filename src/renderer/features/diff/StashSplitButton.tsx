// Split Stash action: save current changes from the main button, or restore a
// recent stash from the adjacent dropdown without widening renderer authority.

import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { Archive, ChevronDown, RotateCcw } from 'lucide-react';
import type { GitStashEntry } from '@shared/git';
import { Button, Checkbox, Dialog, Tooltip } from '@renderer/components/ui';
import type { GitWorkbenchAction } from './useGitWorkbench';

interface StashSplitButtonProps {
  canStash: boolean;
  busy: GitWorkbenchAction | null;
  stashes: GitStashEntry[];
  loading: boolean;
  error: string | null;
  onLoad: () => Promise<void>;
  onStash: () => Promise<boolean>;
  onApply: (stashRef: string, deleteAfterApply: boolean) => Promise<boolean>;
}

function relativeTime(timestamp: number): string {
  const elapsed = Math.max(0, Date.now() - timestamp);
  const minutes = Math.floor(elapsed / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

export function StashSplitButton({
  canStash,
  busy,
  stashes,
  loading,
  error,
  onLoad,
  onStash,
  onApply,
}: StashSplitButtonProps): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const [selectedStash, setSelectedStash] = useState<GitStashEntry | null>(
    null,
  );
  const [deleteAfterApply, setDeleteAfterApply] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({});
  const rootRef = useRef<HTMLDivElement>(null);
  const stashTitle = canStash
    ? 'Stash staged, unstaged, and untracked changes.'
    : 'No local changes to stash.';
  const stashMenuTitle = 'View and apply recent stashes.';

  const positionMenu = (): void => {
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    setMenuStyle({
      position: 'fixed',
      top: rect.bottom + 4,
      right: Math.max(16, window.innerWidth - rect.right),
    });
  };

  useEffect(() => {
    if (!open) return;
    const closeOnOutsideClick = (event: MouseEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false);
    };
    const reposition = (): void => positionMenu();
    document.addEventListener('mousedown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      document.removeEventListener('mousedown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
    };
  }, [open]);

  const toggleMenu = (): void => {
    if (open) {
      setOpen(false);
      return;
    }
    positionMenu();
    setApplyError(null);
    setOpen(true);
    void onLoad();
  };

  const chooseStash = (stash: GitStashEntry): void => {
    setOpen(false);
    setSelectedStash(stash);
    setDeleteAfterApply(false);
    setApplyError(null);
  };

  const closeApplyDialog = (): void => {
    if (applying) return;
    setSelectedStash(null);
    setApplyError(null);
  };

  const applySelectedStash = async (): Promise<void> => {
    if (!selectedStash || applying) return;
    setApplying(true);
    setApplyError(null);
    const applied = await onApply(selectedStash.ref, deleteAfterApply);
    setApplying(false);
    if (applied) {
      setSelectedStash(null);
      setOpen(false);
    } else {
      setApplyError('Could not apply this stash. It was kept for recovery.');
    }
  };

  return (
    <div className="relative flex" ref={rootRef}>
      <Tooltip content={stashTitle} side="bottom">
        <Button
          variant="ghost"
          size="sm"
          className="rounded-r-none pr-2 text-fg-2"
          data-testid="git-stash"
          disabled={busy !== null || !canStash}
          title={stashTitle}
          onClick={() => void onStash()}
        >
          <Archive className="h-4 w-4" aria-hidden="true" />
          {busy === 'stash' ? 'Stashing…' : 'Stash'}
        </Button>
      </Tooltip>
      <Tooltip content={stashMenuTitle} side="bottom">
        <Button
          variant="ghost"
          size="sm"
          className="w-7 rounded-l-none border-l border-border-1 !px-0 text-fg-2"
          aria-label="Show recent stashes"
          aria-haspopup="menu"
          aria-expanded={open}
          data-testid="git-stash-menu"
          disabled={busy !== null}
          title={stashMenuTitle}
          onClick={toggleMenu}
        >
          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
      </Tooltip>

      {open ? (
        <div
          role="menu"
          aria-label="Recent stashes"
          className="z-[100] w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-4 border border-border-1 bg-surface-overlay shadow-4"
          style={menuStyle}
          data-testid="git-stash-list"
        >
          <div className="border-b border-border-1 px-3 py-2">
            <p className="text-xs font-semibold text-fg-1">Recent stashes</p>
            <p className="mt-0.5 text-2xs text-fg-3">
              Restore staged and working-tree content
            </p>
          </div>
          <div className="max-h-80 overflow-y-auto p-1.5">
            {loading ? (
              <p className="px-2.5 py-3 text-xs text-fg-3">Loading stashes…</p>
            ) : error ? (
              <p className="px-2.5 py-3 text-xs text-danger">{error}</p>
            ) : stashes.length === 0 ? (
              <p className="px-2.5 py-3 text-xs text-fg-3">
                No recent stashes.
              </p>
            ) : (
              stashes.map((stash) => (
                <button
                  key={stash.ref}
                  type="button"
                  role="menuitem"
                  className="flex w-full items-start gap-2.5 rounded-2 px-2.5 py-2 text-left outline-none transition-colors hover:bg-bg-3 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring disabled:opacity-45"
                  aria-label={`Apply ${stash.message}`}
                  disabled={busy !== null}
                  onClick={() => chooseStash(stash)}
                >
                  <RotateCcw
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-fg-3"
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs text-fg-1">
                      {stash.message}
                    </span>
                    <span className="mt-0.5 block font-mono text-2xs text-fg-3">
                      {stash.ref} · {relativeTime(stash.createdAt)}
                    </span>
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      ) : null}

      {selectedStash ? (
        <Dialog
          title="Apply Stash"
          width={560}
          onClose={closeApplyDialog}
          data-testid="git-apply-stash-dialog"
          footer={
            <>
              <Button
                variant="ghost"
                disabled={applying}
                onClick={closeApplyDialog}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                disabled={applying}
                onClick={() => void applySelectedStash()}
              >
                {applying ? 'Applying…' : 'Apply'}
              </Button>
            </>
          }
        >
          <p className="text-sm text-fg-2">
            Apply changes from this stash to your working directory.
          </p>

          <div className="mt-4 flex min-w-0 items-center gap-3 rounded-2 border border-border-1 bg-surface-card px-3 py-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent-muted text-accent">
              <Archive className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm text-fg-1">
                {selectedStash.message}
              </span>
              <span className="mt-0.5 block font-mono text-2xs text-fg-3">
                {selectedStash.ref}
              </span>
            </span>
          </div>

          <div className="mt-4 pl-1">
            <Checkbox
              checked={deleteAfterApply}
              disabled={applying}
              onChange={setDeleteAfterApply}
              label="Delete stash after applying"
            />
            <p className="ml-[23px] mt-1 text-xs text-fg-3">
              The stash will be kept if applying causes a conflict.
            </p>
          </div>

          {applyError ? (
            <p className="mt-4 rounded-2 border border-danger bg-danger-muted px-3 py-2 text-xs text-danger">
              {applyError}
            </p>
          ) : null}
        </Dialog>
      ) : null}
    </div>
  );
}
