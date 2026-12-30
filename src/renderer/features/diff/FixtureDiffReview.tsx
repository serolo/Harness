import { GitCompare, RefreshCw } from 'lucide-react';
import { Button } from '@renderer/components/ui';
import { CommitFilter } from './CommitFilter';
import { FileTree } from './FileTree';
import { DiffView } from './DiffView';
import { useFixtureDiff } from './useFixtureDiff';

const selectStyle =
  'min-w-0 max-w-52 truncate rounded-2 border border-border-2 bg-surface-well px-2 py-1 text-xs text-fg-1';
export function FixtureDiffReview({
  workspaceId,
}: {
  workspaceId: string;
}): React.JSX.Element {
  const { state, refresh, choose, select } = useFixtureDiff(workspaceId);
  const { menu, scope, list, path, file, error } = state;
  return (
    <section
      className="flex h-full min-w-0 flex-1 flex-col bg-surface-card text-fg-1"
      data-testid="fixture-diff"
      aria-label="Git review"
    >
      <header className="flex flex-wrap items-center gap-3 border-b border-border-1 bg-surface-panel px-4 py-3">
        <GitCompare className="h-4 w-4 text-fg-3" aria-hidden="true" />
        <h1 className="text-sm font-semibold">Changes</h1>
        {menu && (
          <>
            <span className="truncate font-mono text-xs">
              {menu.currentBranch}
            </span>
            <label className="flex items-center gap-2 text-xs text-fg-3">
              against
              <select
                aria-label="Review target"
                className={selectStyle}
                value={menu.targetRef}
                onChange={(e) => void refresh(e.target.value)}
              >
                {menu.branches.map((ref) => (
                  <option key={ref}>{ref}</option>
                ))}
              </select>
            </label>
            <select
              aria-label="Review commit"
              className={selectStyle}
              value={
                scope.kind === 'commit'
                  ? scope.sha
                  : scope.kind === 'all'
                    ? ''
                    : 'uncommitted'
              }
              onChange={(e) => {
                const value = e.target.value;
                choose(
                  value === ''
                    ? { kind: 'all' }
                    : value === 'uncommitted'
                      ? { kind: 'uncommitted' }
                      : { kind: 'commit', sha: value },
                );
              }}
            >
              <option value="">All changes</option>
              <option value="uncommitted">Uncommitted changes</option>
              {menu.commits.map((c) => (
                <option value={c.sha} key={c.sha}>
                  {c.shortSha} · {c.subject}
                </option>
              ))}
            </select>
          </>
        )}
        <Button
          size="sm"
          data-testid="diff-refresh"
          className="ml-auto"
          onClick={() => void refresh(menu?.targetRef)}
        >
          <RefreshCw aria-hidden="true" className="mr-1.5 h-3.5 w-3.5" />{' '}
          Refresh
        </Button>
        {menu && (
          <CommitFilter
            info={menu}
            scope={scope}
            onTargetRefChange={refresh}
            onScopeChange={choose}
          />
        )}
      </header>
      {error === 'comparison' ? (
        <p role="alert" className="m-auto text-sm text-fg-2">
          Comparison unavailable. Refresh to reload the workspace.
        </p>
      ) : !list || !menu ? (
        <p role="status" className="m-auto text-sm text-fg-3">
          Loading changes…
        </p>
      ) : (
        <div className="flex min-h-0 flex-1">
          <div className="flex min-h-0 w-[30%] min-w-40 max-w-80 flex-col border-r border-border-1">
            <div className="flex flex-wrap items-center justify-between gap-1 border-b border-border-1 bg-surface-panel px-3 py-2 text-xs text-fg-2">
              <span>
                {list.files.length} {list.files.length === 1 ? 'file' : 'files'}
              </span>
              <Button
                size="sm"
                data-testid="diff-uncommitted"
                aria-pressed={scope.kind === 'uncommitted'}
                onClick={() =>
                  choose(
                    scope.kind === 'uncommitted'
                      ? { kind: 'all' }
                      : { kind: 'uncommitted' },
                  )
                }
              >
                Uncommitted changes
              </Button>
            </div>
            <div className="min-h-0 flex-1">
              <FileTree
                files={list.files}
                selectedPath={path ?? null}
                onSelect={(p) => void select(p)}
              />
            </div>
          </div>
          <div className="min-w-0 flex-1">
            {error === 'preview' ? (
              <p
                role="alert"
                data-testid="diff-preview-error"
                className="p-6 text-sm text-fg-2"
              >
                Preview unavailable. Binary files and files over 64 KiB cannot
                be displayed. If the workspace restarted, refresh the
                comparison.
              </p>
            ) : (
              list.files.length > 0 && (
                <DiffView
                  key={path}
                  path={path ?? null}
                  fileDiff={file ?? null}
                  loading={!!path && !file}
                  restricted
                />
              )
            )}
          </div>
        </div>
      )}
    </section>
  );
}
