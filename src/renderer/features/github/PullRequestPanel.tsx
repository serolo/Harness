import { useEffect, useState } from 'react';
import {
  CheckSquare,
  ExternalLink,
  FileDiff,
  GitCommitHorizontal,
  GitPullRequest,
  ListChecks,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import type { PrActor, PrSummary } from '@shared/github';
import { Button } from '@renderer/components/ui';
import { invoke } from '@renderer/ipc';
import {
  pullRequestPresentation,
  pullRequestStatus,
  pullRequestWorkSignal,
} from './prPresentation';
import {
  PrActivityTimeline,
  type PrActivityFilter,
} from './PrActivityTimeline';
import { PrCommentComposer } from './PrCommentComposer';
import { PrReviewSidebar } from './PrReviewSidebar';
import {
  PrBodyCard,
  PrChecksView,
  PrCommitsView,
  PrReadinessOverview,
} from './PrWorkspaceViews';
import { usePullRequestWorkspace } from './usePullRequestWorkspace';

export interface PullRequestPanelProps {
  workspaceId: string;
  pullRequest: PrSummary;
}

type PrWorkspaceView = 'overview' | 'commits' | 'checks';

function formattedDate(value: string | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.valueOf())
    ? null
    : date.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year:
          date.getFullYear() === new Date().getFullYear()
            ? undefined
            : 'numeric',
      });
}

function HeaderAvatar({ actor }: { actor: PrActor | null }): React.JSX.Element {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [actor?.avatarUrl]);

  if (actor?.avatarUrl && !failed) {
    return (
      <img
        src={actor.avatarUrl}
        alt=""
        referrerPolicy="no-referrer"
        className="h-6 w-6 rounded-full border border-border-1 bg-bg-3 object-cover"
        onError={() => setFailed(true)}
      />
    );
  }

  return (
    <span className="flex h-6 w-6 items-center justify-center rounded-full border border-border-1 bg-bg-3 font-mono text-2xs uppercase text-fg-2">
      {(actor?.login ?? 'ghost').slice(0, 2)}
    </span>
  );
}

export function PullRequestPanel({
  workspaceId,
  pullRequest,
}: PullRequestPanelProps): React.JSX.Element {
  const [filter, setFilter] = useState<PrActivityFilter>('all');
  const [view, setView] = useState<PrWorkspaceView>('overview');
  const controller = usePullRequestWorkspace(workspaceId, pullRequest.number);
  const snapshot = controller.snapshot;

  if (controller.loading && snapshot === null) {
    return (
      <div
        className="flex h-full items-center justify-center text-sm text-fg-3"
        data-testid="pr-workspace-loading"
      >
        Loading pull request…
      </div>
    );
  }

  if (snapshot === null) {
    return (
      <div
        className="flex h-full flex-col items-center justify-center gap-3 p-5 text-center"
        data-testid="pr-workspace-error"
      >
        <ShieldAlert className="h-6 w-6 text-danger" aria-hidden />
        <div>
          <p className="text-sm font-medium text-fg-1">
            Could not load this pull request.
          </p>
          <p className="mt-1 text-xs text-fg-3">{controller.error?.message}</p>
        </div>
        <Button
          size="sm"
          onClick={() => void controller.refresh().catch(() => undefined)}
        >
          Retry
        </Button>
      </div>
    );
  }

  const summary = snapshot.pullRequest.summary;
  const presentation = pullRequestPresentation(summary);
  const status = pullRequestStatus(summary);
  const signal = pullRequestWorkSignal(summary);
  const busy = controller.busyAction !== null;
  const openedAt = formattedDate(snapshot.pullRequest.createdAt);
  const isOpen = summary.state?.toLowerCase() === 'open';
  const commitCount = controller.activity.filter(
    (item) => item.kind === 'commit',
  ).length;
  const commentCount =
    controller.activity.filter(
      (item) => item.kind === 'comment' || item.kind === 'review',
    ).length +
    snapshot.threads.reduce(
      (total, thread) => total + thread.comments.length,
      0,
    );
  const navigation = [
    { id: 'overview' as const, label: 'Overview', Icon: ListChecks },
    {
      id: 'commits' as const,
      label: 'Commits',
      Icon: GitCommitHorizontal,
      count: commitCount,
    },
    {
      id: 'checks' as const,
      label: 'Checks',
      Icon: CheckSquare,
      count: snapshot.checks.total,
    },
  ];

  return (
    <div
      className="flex h-full min-h-0 flex-col bg-surface-app"
      data-testid="pull-request-panel"
    >
      <header
        className="shrink-0 bg-transparent px-4 py-4"
        data-testid="pr-header"
      >
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2
              className="font-display text-lg font-semibold leading-tight tracking-tight text-fg-1 2xl:text-xl"
              title={summary.title}
            >
              <span>{summary.title}</span>{' '}
              <span className="font-normal text-fg-3">#{summary.number}</span>
            </h2>
            <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-2 text-xs text-fg-3">
              <span
                className={`inline-flex h-7 items-center gap-1.5 rounded-full px-3 font-semibold ${presentation.badgeClass}`}
              >
                <GitPullRequest className="h-3.5 w-3.5" aria-hidden />
                {status}
              </span>
              <HeaderAvatar actor={snapshot.pullRequest.author} />
              <strong className="font-semibold text-fg-2">
                {snapshot.pullRequest.author?.login ?? 'ghost'}
              </strong>
              <span>
                {openedAt
                  ? `opened on ${openedAt}`
                  : 'opened this pull request'}
              </span>
              <code className="rounded-2 bg-accent-muted px-2 py-1 text-xs text-accent">
                {snapshot.pullRequest.baseBranch}
              </code>
              <span aria-label="receives changes from">←</span>
              <code className="rounded-2 bg-accent-muted px-2 py-1 text-xs text-accent">
                {snapshot.pullRequest.headBranch}
              </code>
              {signal ? (
                <span className="font-medium text-warn">· {signal}</span>
              ) : null}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              disabled={controller.refreshing}
              aria-label="Refresh pull request"
              onClick={() => void controller.refresh().catch(() => undefined)}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${controller.refreshing ? 'animate-spin' : ''}`}
                aria-hidden
              />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                void invoke('github:openPrUrl', { url: summary.url }).catch(
                  () => undefined,
                )
              }
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden />
              GitHub
            </Button>
          </div>
        </div>
      </header>

      <nav
        className="shrink-0 border-b border-border-1 bg-transparent px-3"
        aria-label="Pull request sections"
        data-testid="pr-navigation"
      >
        <div
          className="mx-auto flex w-full max-w-[1120px] items-center gap-1 overflow-x-auto"
          role="tablist"
          aria-label="Pull request views"
        >
          {navigation.map(({ id, label, Icon, count }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={view === id}
              className={`relative flex h-11 shrink-0 items-center gap-2 px-3 text-sm transition-colors ${
                view === id
                  ? 'font-semibold text-fg-1 after:absolute after:inset-x-1 after:bottom-0 after:h-0.5 after:rounded-full after:bg-accent'
                  : 'text-fg-3 hover:text-fg-1'
              }`}
              onClick={() => setView(id)}
            >
              <Icon className="h-4 w-4" aria-hidden />
              {label}
              {count !== undefined ? (
                <span className="rounded-full bg-bg-4 px-2 py-0.5 text-2xs text-fg-2">
                  {count}
                </span>
              ) : null}
            </button>
          ))}
          <button
            type="button"
            role="tab"
            aria-selected="false"
            className="flex h-11 shrink-0 items-center gap-2 px-3 text-sm text-fg-3 transition-colors hover:text-fg-1"
            title="Open Files changed on GitHub"
            onClick={() =>
              void invoke('github:openPrUrl', {
                url: `${summary.url.replace(/\/$/, '')}/files`,
              }).catch(() => undefined)
            }
          >
            <FileDiff className="h-4 w-4" aria-hidden />
            Files changed
            <ExternalLink className="h-3 w-3" aria-hidden />
          </button>
        </div>
      </nav>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[1120px] p-3 2xl:p-4">
          {snapshot.warnings.length > 0 ? (
            <div
              className="mb-3 rounded-3 border border-warn bg-warn-muted px-3 py-2 text-xs text-warn"
              role="status"
            >
              {snapshot.warnings.map((warning) => warning.message).join(' · ')}
            </div>
          ) : null}
          {controller.error ? (
            <div
              className="mb-3 flex items-center justify-between gap-3 rounded-3 border border-danger bg-danger-muted px-3 py-2 text-xs text-danger"
              role="alert"
            >
              <span>{controller.error.message}</span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void controller.refresh().catch(() => undefined)}
              >
                Retry
              </Button>
            </div>
          ) : null}

          {view === 'commits' ? (
            <PrCommitsView activity={controller.activity} />
          ) : view === 'checks' ? (
            <PrChecksView snapshot={snapshot} />
          ) : (
            <div className="space-y-4">
              <PrReadinessOverview
                snapshot={snapshot}
                commentCount={commentCount}
                onShowChecks={() => setView('checks')}
                onShowComments={() => {
                  document
                    .getElementById('pr-conversation')
                    ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
              />
              <div className="grid grid-cols-1 gap-4 2xl:grid-cols-[minmax(0,1fr)_280px]">
                <main className="min-w-0 space-y-4">
                  <PrBodyCard body={snapshot.pullRequest.body} />
                  <section
                    id="pr-conversation"
                    className="scroll-mt-3 space-y-4"
                  >
                    <div className="flex items-center justify-between border-b border-border-1 pb-2">
                      <h3 className="font-display text-lg font-semibold text-fg-1">
                        Activity
                      </h3>
                      <span className="text-xs text-fg-3">
                        {commentCount} comment{commentCount === 1 ? '' : 's'}
                      </span>
                    </div>
                    {(snapshot.capabilities.canComment ||
                      snapshot.capabilities.canReview) &&
                    isOpen ? (
                      <PrCommentComposer
                        canComment={snapshot.capabilities.canComment}
                        canReview={snapshot.capabilities.canReview}
                        busy={busy}
                        onComment={controller.addComment}
                        onReview={controller.submitReview}
                      />
                    ) : null}
                    <PrActivityTimeline
                      items={controller.activity}
                      threads={snapshot.threads}
                      viewerLogin={snapshot.viewer.login}
                      filter={filter}
                      busy={busy}
                      hasNextPage={controller.hasNextPage}
                      loadingMore={controller.loadingMore}
                      onFilterChange={setFilter}
                      onReply={controller.replyToThread}
                      onSetResolved={controller.setThreadResolved}
                      onLoadMore={controller.loadMore}
                    />
                  </section>
                </main>
                <div className="min-w-0">
                  <PrReviewSidebar
                    snapshot={snapshot}
                    activity={controller.activity}
                    busy={busy}
                    showChecks={false}
                    onSearchReviewers={controller.searchReviewers}
                    onRequestReviewers={controller.requestReviewers}
                    onRemoveReviewer={controller.removeReviewer}
                    onRerequestReview={controller.rerequestReview}
                    onMerge={controller.merge}
                    onSetMergeQueue={controller.setMergeQueue}
                    onSetPrState={controller.setPrState}
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
