import { GitBranch, RefreshCw } from 'lucide-react';
import type { GitWorkingState } from '@shared/git';
import { Button } from '@renderer/components/ui';
import { DiffView } from './DiffView';
import { GitChangePanes } from './GitWorkbench';
import type { FixtureStagingActions } from './useFixtureGitStaging';
import { useFixtureGitWorkbench } from './useFixtureGitWorkbench';

function BranchSummary({
  state,
}: {
  state: GitWorkingState;
}): React.JSX.Element {
  return (
    <div
      data-testid="workbench-metadata"
      className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-border-1 bg-surface-card px-4 py-2 text-xs tabular-nums text-fg-2"
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <GitBranch
          aria-hidden="true"
          className="h-3.5 w-3.5 shrink-0 text-fg-3"
        />
        <span className="truncate font-mono text-fg-1">
          {state.branch ?? 'Detached HEAD'}
        </span>
      </span>
      {state.upstream ? (
        <span className="truncate">
          Tracking <span className="font-mono">{state.upstream}</span> ·{' '}
          {state.ahead} ahead · {state.behind} behind
        </span>
      ) : (
        <span>No upstream</span>
      )}
      {state.publishRef ? (
        <span className="truncate">
          Publish to {state.publishRef} · {state.publishAhead} ahead ·{' '}
          {state.publishBehind} behind
        </span>
      ) : (
        !state.comparisonWarning &&
        state.publishAhead !== undefined && (
          <span className="text-fg-3">
            {state.publishAhead} unpublished{' '}
            {state.publishAhead === 1 ? 'commit' : 'commits'}
          </span>
        )
      )}
      {state.baseRef && (
        <span className="truncate">
          Base {state.baseRef} · {state.baseBehind} behind
        </span>
      )}
      {state.comparisonWarning && (
        <span
          role="status"
          className="w-full whitespace-pre-wrap break-words text-warn"
        >
          {state.comparisonWarning}
        </span>
      )}
    </div>
  );
}

export function FixtureGitWorkbench({
  workspaceId,
  preferSplit,
}: {
  workspaceId: string;
  preferSplit?: boolean;
}): React.JSX.Element {
  const workbench = useFixtureGitWorkbench(workspaceId);
  return <FixtureGitWorkbenchView {...workbench} preferSplit={preferSplit} />;
}

export function FixtureGitWorkbenchView({
  review,
  refresh,
  select,
  staging,
  preferSplit,
}: ReturnType<typeof useFixtureGitWorkbench> & {
  preferSplit?: boolean;
  staging?: FixtureStagingActions;
}): React.JSX.Element {
  const generation =
    staging && review.status === 'ready'
      ? review.listing.generation
      : undefined;
  return (
    <section
      className="flex h-full min-w-0 flex-1 flex-col bg-surface-card text-fg-1"
      data-testid={staging ? 'fixture-git-staging' : 'fixture-git-workbench'}
      data-list={generation}
      aria-label="Git workbench"
    >
      <header className="flex min-w-0 flex-wrap items-center gap-3 border-b border-border-1 bg-surface-panel px-4 py-3">
        <h1 className="text-sm font-semibold">Changes</h1>
        <span className="rounded-full bg-bg-3 px-2 py-0.5 text-2xs text-fg-2">
          {staging ? 'Disposable index' : 'Read only'}
        </span>
        <Button
          size="sm"
          data-testid="workbench-refresh"
          className="ml-auto"
          disabled={staging?.moving}
          onClick={() => void refresh()}
        >
          <RefreshCw aria-hidden="true" className="mr-1.5 h-3.5 w-3.5" />
          Refresh
        </Button>
      </header>
      {review.status === 'ready' ? (
        <>
          <BranchSummary state={review.listing.state} />
          <div className="min-h-0 flex-1">
            <GitChangePanes
              state={review.listing.state}
              selection={review.selection}
              batchGeneration={generation}
              actions={
                staging
                  ? {
                      busy: null,
                      onStage: (paths) => staging.move('unstaged', paths),
                      onUnstage: (paths) => staging.move('staged', paths),
                    }
                  : null
              }
              onSelect={(pair) => void select(review.listing, pair)}
            >
              <section
                data-testid="git-file-changes"
                aria-label="File changes"
                className="flex min-h-0 min-w-0 flex-col overflow-hidden bg-surface-card"
              >
                {!review.selection ? (
                  <p role="status" className="m-auto text-sm text-fg-3">
                    Working tree clean.
                  </p>
                ) : (
                  <>
                    <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border-1 bg-surface-panel px-3 text-xs">
                      <span className="shrink-0 font-semibold">
                        {review.selection.area === 'staged'
                          ? 'Staged'
                          : 'Unstaged'}
                      </span>
                      <span className="truncate text-fg-3">
                        {review.selection.area === 'staged'
                          ? 'HEAD → Index'
                          : 'Index → Working tree'}
                      </span>
                    </div>
                    {review.blocked ? (
                      <p
                        role="alert"
                        data-testid="workbench-preview-error"
                        className="m-auto p-4 text-sm text-fg-2"
                      >
                        {review.blocked}
                      </p>
                    ) : (
                      <div className="min-h-0 flex-1">
                        <DiffView
                          key={`${review.listing.generation}:${review.selection.area}:${review.selection.path}`}
                          restricted
                          preferSplit={preferSplit}
                          path={review.selection.path}
                          fileDiff={review.file ?? null}
                          loading={!review.file}
                        />
                      </div>
                    )}
                  </>
                )}
              </section>
            </GitChangePanes>
          </div>
        </>
      ) : review.status === 'lost' ? (
        <p
          role="alert"
          data-testid="workbench-error"
          className="m-auto p-4 text-sm text-fg-2"
        >
          Git changes unavailable. Refresh to reload the workspace.
        </p>
      ) : (
        <p role="status" className="m-auto text-sm text-fg-3">
          {staging?.moving ? 'Updating index…' : 'Loading changes…'}
        </p>
      )}
    </section>
  );
}
