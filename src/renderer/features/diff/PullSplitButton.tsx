import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { ArrowDown, ChevronDown } from 'lucide-react';
import { Button, Tooltip } from '@renderer/components/ui';
import type { GitWorkbenchAction } from './useGitWorkbench';

interface PullSplitButtonProps {
  busy: GitWorkbenchAction | null;
  dirty: boolean;
  publishRef: string | null;
  publishBehind: number;
  baseRef: string | null;
  baseBehind: number;
  onPull: () => Promise<boolean>;
  onPullBase: () => Promise<boolean>;
}

function CountBadge({ count, testId }: { count: number; testId: string }) {
  if (count <= 0) return null;
  return (
    <span
      aria-hidden="true"
      className="inline-flex h-4 min-w-4 items-center justify-center rounded-full border border-border-2 bg-bg-4 px-1 text-[10px] font-semibold tabular-nums text-fg-1"
      data-testid={testId}
    >
      {count}
    </span>
  );
}

export function PullSplitButton({
  busy,
  dirty,
  publishRef,
  publishBehind,
  baseRef,
  baseBehind,
  onPull,
  onPullBase,
}: PullSplitButtonProps): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({});
  const rootRef = useRef<HTMLDivElement>(null);
  const pullDisabled = busy !== null || dirty || publishRef === null;
  const pullTitle = dirty
    ? 'Commit, stash, or discard local changes before pulling.'
    : publishRef === null
      ? 'Push this branch once before pulling its remote counterpart.'
      : publishBehind > 0
        ? `Current branch is behind ${publishRef} by ${publishBehind} commit${publishBehind === 1 ? '' : 's'}.`
        : `Fast-forward from ${publishRef}.`;
  const menuTitle = baseRef
    ? `More pull options for ${baseRef}.`
    : 'No origin base branch is available.';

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
    setOpen(true);
  };

  const pullBase = async (): Promise<void> => {
    if (dirty || busy !== null || baseRef === null) return;
    if (await onPullBase()) setOpen(false);
  };

  return (
    <div className="relative flex" ref={rootRef}>
      <Tooltip content={pullTitle} side="bottom">
        <Button
          variant="ghost"
          size="sm"
          className="rounded-r-none pr-2 text-fg-2"
          data-testid="git-pull"
          disabled={pullDisabled}
          title={pullTitle}
          onClick={() => void onPull()}
        >
          <ArrowDown className="h-4 w-4" aria-hidden="true" />
          {busy === 'pull' ? 'Pulling…' : 'Pull'}
          <CountBadge count={publishBehind} testId="git-pull-count" />
        </Button>
      </Tooltip>
      <Tooltip content={menuTitle} side="bottom">
        <Button
          variant="ghost"
          size="sm"
          className="w-7 rounded-l-none border-l border-border-1 !px-0 text-fg-2"
          aria-label="Show pull options"
          aria-haspopup="menu"
          aria-expanded={open}
          data-testid="git-pull-menu"
          disabled={busy !== null || baseRef === null}
          title={menuTitle}
          onClick={toggleMenu}
        >
          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
      </Tooltip>

      {open && baseRef ? (
        <div
          role="menu"
          aria-label="Pull options"
          className="z-[100] w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-4 border border-border-1 bg-surface-overlay p-1.5 shadow-4"
          style={menuStyle}
          data-testid="git-pull-options"
        >
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-start gap-2.5 rounded-2 px-2.5 py-2 text-left outline-none transition-colors hover:bg-bg-3 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-45"
            disabled={dirty || busy !== null}
            onClick={() => void pullBase()}
          >
            <ArrowDown
              className="mt-0.5 h-4 w-4 shrink-0 text-fg-3"
              aria-hidden="true"
            />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2 text-xs font-medium text-fg-1">
                <span className="truncate">Fast-forward from {baseRef}</span>
                <CountBadge count={baseBehind} testId="git-pull-base-count" />
              </span>
              <span className="mt-0.5 block text-2xs text-fg-3">
                Update the current branch without creating a merge commit.
              </span>
            </span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
