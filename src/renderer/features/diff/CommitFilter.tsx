// Git changes overflow menu: target branch, change scope, and latest commit.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  EllipsisVertical,
  Search,
} from 'lucide-react';
import type { DiffMenuInfo, DiffScope } from '@shared/review';
import { IconButton } from '@renderer/components/ui';

export interface CommitFilterProps {
  info: DiffMenuInfo | null;
  scope: DiffScope;
  onTargetRefChange: (targetRef: string) => Promise<void>;
  onScopeChange: (scope: DiffScope) => void;
  /** History always shows branch-only commits; retain only its target/base selector. */
  branchOnly?: boolean;
}

function relativeTime(timestamp: number): string {
  const elapsed = Math.max(0, Date.now() - timestamp);
  const minutes = Math.floor(elapsed / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function CommitFilter({
  info,
  scope,
  onTargetRefChange,
  onScopeChange,
  branchOnly = false,
}: CommitFilterProps): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const [branchesOpen, setBranchesOpen] = useState(false);
  const [branchQuery, setBranchQuery] = useState('');
  const [selectingTarget, setSelectingTarget] = useState<string | null>(null);
  const [targetError, setTargetError] = useState<string | null>(null);
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({});
  const rootRef = useRef<HTMLDivElement>(null);
  const branchSearchRef = useRef<HTMLInputElement>(null);

  const filteredBranches = useMemo(() => {
    const query = branchQuery.trim().toLocaleLowerCase();
    if (query === '') return info?.branches ?? [];
    return (info?.branches ?? []).filter((branch) =>
      branch.toLocaleLowerCase().includes(query),
    );
  }, [branchQuery, info?.branches]);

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
    positionMenu();
    const onPointerDown = (event: MouseEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false);
    };
    const onReposition = (): void => positionMenu();
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onReposition);
    window.addEventListener('scroll', onReposition, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
    };
  }, [open]);

  useEffect(() => {
    if (open && branchesOpen) branchSearchRef.current?.focus();
  }, [open, branchesOpen]);

  const chooseScope = (next: DiffScope): void => {
    onScopeChange(next);
    setOpen(false);
  };

  const chooseTarget = (targetRef: string): void => {
    setTargetError(null);
    setSelectingTarget(targetRef);
    void onTargetRefChange(targetRef)
      .then(() => {
        setSelectingTarget(null);
        setBranchQuery('');
        setOpen(false);
      })
      .catch(() => {
        setSelectingTarget(null);
        setTargetError('Could not change the target branch.');
      });
  };

  const latestCommit = info?.commits[0] ?? null;

  return (
    <div className="relative" ref={rootRef}>
      <IconButton
        label="More Git actions"
        size="md"
        active={open}
        data-testid="git-more"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          setBranchesOpen(false);
          setBranchQuery('');
          setTargetError(null);
          positionMenu();
          setOpen((current) => !current);
        }}
      >
        <EllipsisVertical className="h-4 w-4" aria-hidden="true" />
      </IconButton>

      {open ? (
        <div
          role="menu"
          className="z-[100] w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-4 border border-border-1 bg-surface-overlay shadow-4"
          style={menuStyle}
          data-testid="commit-filter-menu"
        >
          <button
            type="button"
            role="menuitem"
            className="group flex w-full items-center gap-3 px-4 py-3 text-left text-sm outline-none transition-colors duration-fast hover:bg-bg-3 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring"
            data-testid="git-target-branch"
            aria-expanded={branchesOpen}
            aria-controls="git-target-branch-options"
            onClick={() => {
              setBranchQuery('');
              setTargetError(null);
              setBranchesOpen((current) => !current);
            }}
          >
            <span className="shrink-0 text-fg-3">Target branch</span>
            <span className="ml-auto min-w-0 flex-1 truncate text-right font-medium text-fg-1">
              {info?.targetRef ?? 'Loading…'}
            </span>
            <span className="shrink-0 text-xs font-medium text-accent transition-colors duration-fast group-hover:text-accent-hover">
              Change
            </span>
            {branchesOpen ? (
              <ChevronUp
                className="h-4 w-4 shrink-0 text-fg-2"
                aria-hidden="true"
              />
            ) : (
              <ChevronDown
                className="h-4 w-4 shrink-0 text-fg-2"
                aria-hidden="true"
              />
            )}
          </button>

          {branchesOpen ? (
            <div
              id="git-target-branch-options"
              role="group"
              aria-label="Target branch options"
              className="border-t border-border-1"
            >
              <div className="p-2">
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-3"
                    aria-hidden="true"
                  />
                  <input
                    ref={branchSearchRef}
                    type="search"
                    value={branchQuery}
                    placeholder="Search branches"
                    aria-label="Search branches"
                    className="h-8 w-full rounded-2 border border-border-2 bg-surface-well pl-8 pr-2.5 text-sm text-fg-1 outline-none placeholder:text-fg-3 focus:border-accent-border focus:shadow-[0_0_0_2px_var(--focus-ring)]"
                    data-testid="git-target-search"
                    onChange={(event) => setBranchQuery(event.target.value)}
                    onKeyDown={(event) => event.stopPropagation()}
                  />
                </div>
                {(info?.comparisonBehind ?? 0) > 0 ? (
                  <p
                    className="mt-2 px-1 text-xs text-fg-3"
                    data-testid="git-target-status"
                  >
                    Current branch is {info?.comparisonBehind}{' '}
                    {info?.comparisonBehind === 1 ? 'commit' : 'commits'} behind
                    this target.
                  </p>
                ) : null}
                {selectingTarget ? (
                  <p className="mt-2 px-1 text-xs text-fg-3">
                    Changing target to {selectingTarget}…
                  </p>
                ) : targetError ? (
                  <p
                    role="alert"
                    className="mt-2 px-1 text-xs text-danger"
                    data-testid="git-target-error"
                  >
                    {targetError}
                  </p>
                ) : null}
              </div>
              <div className="max-h-44 overflow-y-auto border-t border-border-1 py-1">
                {filteredBranches.length > 0 ? (
                  filteredBranches.map((branch) => (
                    <button
                      key={branch}
                      type="button"
                      role="menuitemradio"
                      aria-checked={branch === info?.targetRef}
                      disabled={selectingTarget !== null}
                      className="flex w-full items-center gap-3 px-4 py-2 text-left text-sm text-fg-2 hover:bg-bg-3 hover:text-fg-1"
                      data-testid={`git-target-option-${branch}`}
                      onClick={() => chooseTarget(branch)}
                    >
                      <span className="min-w-0 flex-1 truncate">{branch}</span>
                      {branch === info?.targetRef ? (
                        <Check
                          className="h-4 w-4 shrink-0"
                          aria-hidden="true"
                        />
                      ) : null}
                    </button>
                  ))
                ) : (
                  <p
                    className="px-4 py-3 text-sm text-fg-3"
                    data-testid="git-target-no-results"
                  >
                    No branches found.
                  </p>
                )}
              </div>
            </div>
          ) : null}

          {branchOnly ? null : (
            <div className="border-t border-border-1 p-2">
              <button
                type="button"
                role="menuitemradio"
                aria-checked={scope.kind === 'all'}
                className={`flex w-full items-center rounded-3 px-3 py-2.5 text-left text-sm font-medium text-fg-1 ${
                  scope.kind === 'all' ? 'bg-bg-4' : 'hover:bg-bg-3'
                }`}
                data-testid="git-scope-all"
                onClick={() => chooseScope({ kind: 'all' })}
              >
                All changes
                {scope.kind === 'all' ? (
                  <Check className="ml-auto h-4 w-4" aria-hidden="true" />
                ) : null}
              </button>
              <button
                type="button"
                role="menuitemradio"
                aria-checked={scope.kind === 'uncommitted'}
                className={`mt-1 flex w-full items-center rounded-3 px-3 py-2.5 text-left hover:bg-bg-3 ${
                  scope.kind === 'uncommitted' ? 'bg-bg-4' : ''
                }`}
                data-testid="git-scope-uncommitted"
                onClick={() => chooseScope({ kind: 'uncommitted' })}
              >
                <span>
                  <span className="block text-sm font-medium text-fg-1">
                    Uncommitted changes
                  </span>
                  <span className="mt-0.5 block text-xs text-fg-3">
                    {info?.uncommittedFileCount ?? 0}{' '}
                    {(info?.uncommittedFileCount ?? 0) === 1 ? 'file' : 'files'}{' '}
                    changed
                  </span>
                </span>
                {scope.kind === 'uncommitted' ? (
                  <Check
                    className="ml-auto h-4 w-4 text-fg-2"
                    aria-hidden="true"
                  />
                ) : (
                  <span className="ml-auto text-xs text-fg-3">⌥U</span>
                )}
              </button>
            </div>
          )}

          {!branchOnly && latestCommit ? (
            <button
              type="button"
              role="menuitemradio"
              aria-checked={
                scope.kind === 'commit' && scope.sha === latestCommit.sha
              }
              className={`flex w-full items-center border-t border-border-1 px-4 py-3 text-left hover:bg-bg-3 ${
                scope.kind === 'commit' && scope.sha === latestCommit.sha
                  ? 'bg-bg-4'
                  : ''
              }`}
              data-testid={`git-scope-commit-${latestCommit.sha}`}
              onClick={() =>
                chooseScope({ kind: 'commit', sha: latestCommit.sha })
              }
            >
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-fg-1">
                  {latestCommit.subject}
                </span>
                <span className="mt-0.5 block truncate text-xs text-fg-3">
                  {latestCommit.shortSha} · {latestCommit.author} ·{' '}
                  {relativeTime(latestCommit.date)}
                </span>
              </span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
