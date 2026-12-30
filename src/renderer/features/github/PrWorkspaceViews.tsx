import {
  CheckCircle2,
  CircleSlash2,
  Clock3,
  GitCommitHorizontal,
  LoaderCircle,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type {
  PrActivityItem,
  PrCheckRun,
  PullRequestWorkspaceSnapshot,
} from '@shared/github';
import { Markdown } from '@renderer/features/chat/markdown';
import { invoke } from '@renderer/ipc';

function actorName(
  actor: Extract<PrActivityItem, { kind: 'commit' }>['author'],
): string {
  return actor?.login ?? 'ghost';
}

function shortDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.valueOf())
    ? value
    : date.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
}

type CheckDisplayState =
  'failed' | 'in_progress' | 'queued' | 'skipped' | 'successful';

type CheckDisplayCounts = Record<CheckDisplayState, number>;

function checkState(check: PrCheckRun): CheckDisplayState {
  if (check.status === 'queued') return 'queued';
  if (check.status === 'in_progress') return 'in_progress';
  if (check.conclusion === 'success') return 'successful';
  if (
    check.conclusion === 'skipped' ||
    check.conclusion === 'neutral' ||
    check.conclusion === 'stale'
  ) {
    return 'skipped';
  }
  return 'failed';
}

function visibleCheckSummary(
  counts: CheckDisplayCounts,
  states: CheckDisplayState[],
): string {
  const labels: Record<CheckDisplayState, string> = {
    failed: 'failing',
    in_progress: 'in progress',
    queued: 'queued',
    skipped: 'skipped',
    successful: 'successful',
  };
  return states
    .filter((state) => counts[state] > 0)
    .map((state) => `${counts[state]} ${labels[state]}`)
    .join(', ');
}

function checkCounts(checks: PrCheckRun[]): CheckDisplayCounts {
  const counts: CheckDisplayCounts = {
    failed: 0,
    in_progress: 0,
    queued: 0,
    skipped: 0,
    successful: 0,
  };
  for (const check of checks) counts[checkState(check)] += 1;
  return counts;
}

function readiness(
  snapshot: PullRequestWorkspaceSnapshot,
  counts: CheckDisplayCounts,
): {
  title: string;
  detail: string;
  tone: 'danger' | 'ok' | 'warn';
} {
  const mergeable = snapshot.pullRequest.summary.mergeableState.toLowerCase();
  if (mergeable === 'dirty' || mergeable === 'conflicting') {
    return {
      title: 'Merge conflicts',
      detail: 'Resolve the merge conflicts before this pull request can merge.',
      tone: 'danger',
    };
  }
  if (counts.failed > 0 || mergeable === 'blocked') {
    return {
      title: 'This pull request is not ready to merge',
      detail: `${counts.failed || 'Some'} check${counts.failed === 1 ? '' : 's'} must be resolved before merging.`,
      tone: 'danger',
    };
  }
  if (snapshot.checks.pending > 0) {
    const activeSummary = visibleCheckSummary(counts, [
      'in_progress',
      'queued',
      'successful',
    ]);
    return {
      title: "Some checks haven't completed yet",
      detail: activeSummary
        ? `${activeSummary}.`
        : 'Checks have not completed.',
      tone: 'warn',
    };
  }
  if (mergeable === 'behind') {
    return {
      title: 'This branch is behind the base branch',
      detail: 'Update the branch before this pull request can merge.',
      tone: 'warn',
    };
  }
  return {
    title: 'This pull request is ready to merge',
    detail: `${counts.successful} successful check${counts.successful === 1 ? '' : 's'} and no merge conflicts.`,
    tone: 'ok',
  };
}

function ProgressBar({
  values,
}: {
  values: Array<{ value: number; className: string }>;
}): React.JSX.Element {
  const total = values.reduce((sum, item) => sum + item.value, 0);
  return (
    <div className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-bg-4">
      {values.map((item, index) =>
        item.value > 0 ? (
          <span
            key={index}
            className={item.className}
            style={{
              width: `${total === 0 ? 0 : (item.value / total) * 100}%`,
            }}
          />
        ) : null,
      )}
    </div>
  );
}

export function PrReadinessOverview({
  snapshot,
  commentCount,
  onShowComments,
  onShowChecks,
}: {
  snapshot: PullRequestWorkspaceSnapshot;
  commentCount: number;
  onShowComments: () => void;
  onShowChecks: () => void;
}): React.JSX.Element {
  const counts = checkCounts(snapshot.checks.checks);
  const state = readiness(snapshot, counts);
  const approvals = snapshot.reviews.filter(
    (review) => review.state === 'approved',
  ).length;
  const unresolved = snapshot.threads.filter(
    (thread) => !thread.resolved,
  ).length;
  const tone = {
    danger: { icon: XCircle, iconClass: 'bg-danger-muted text-danger' },
    ok: { icon: ShieldCheck, iconClass: 'bg-ok-muted text-ok' },
    warn: { icon: Clock3, iconClass: 'bg-warn-muted text-warn' },
  }[state.tone];
  const Icon = tone.icon;

  return (
    <section
      className="overflow-hidden rounded-4 border border-border-1 bg-surface-card shadow-1"
      data-testid="pr-readiness-overview"
    >
      <div className="flex items-center gap-3 px-4 py-3.5">
        <span
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${tone.iconClass}`}
        >
          <Icon className="h-5 w-5" aria-hidden />
        </span>
        <div className="min-w-0">
          <h3 className="font-display text-md font-semibold text-fg-1">
            {state.title}
          </h3>
          <p className="mt-0.5 text-xs text-fg-3">{state.detail}</p>
        </div>
      </div>
      <div className="grid grid-cols-3 divide-x divide-border-1 border-t border-border-1 bg-surface-panel">
        <button
          type="button"
          className="px-3 py-3 text-left hover:bg-bg-3"
          onClick={onShowChecks}
        >
          <span className="text-xs font-semibold text-fg-1">Checks</span>
          <span className="ml-1.5 text-xs text-fg-3">
            {counts.failed > 0
              ? `${counts.failed} failing`
              : counts.in_progress > 0
                ? `${counts.in_progress} in progress`
                : counts.queued > 0
                  ? `${counts.queued} queued`
                  : 'Passing'}
          </span>
          <ProgressBar
            values={[
              { value: counts.successful, className: 'bg-ok' },
              { value: counts.in_progress, className: 'bg-accent' },
              { value: counts.queued, className: 'bg-warn' },
              { value: counts.skipped, className: 'bg-fg-3' },
              { value: counts.failed, className: 'bg-danger' },
            ]}
          />
        </button>
        <button
          type="button"
          className="px-3 py-3 text-left hover:bg-bg-3"
          onClick={onShowComments}
        >
          <span className="text-xs font-semibold text-fg-1">Comments</span>
          <span className="ml-1.5 text-xs text-fg-3">
            {unresolved > 0
              ? `${unresolved} unresolved`
              : `${commentCount} total`}
          </span>
          <ProgressBar
            values={[
              {
                value: Math.max(commentCount - unresolved, 0),
                className: 'bg-ok',
              },
              { value: unresolved, className: 'bg-fg-3' },
            ]}
          />
        </button>
        <div className="px-3 py-3">
          <span className="text-xs font-semibold text-fg-1">Approvals</span>
          <span className="ml-1.5 text-xs text-fg-3">
            {approvals > 0 ? `${approvals} approved` : 'Pending'}
          </span>
          <ProgressBar
            values={[
              { value: approvals, className: 'bg-ok' },
              {
                value: Math.max(snapshot.requestedReviewers.length, 1),
                className: 'bg-fg-3',
              },
            ]}
          />
        </div>
      </div>
    </section>
  );
}

export function PrBodyCard({ body }: { body: string }): React.JSX.Element {
  return (
    <section className="rounded-4 border border-border-1 bg-surface-card p-4 shadow-1">
      <h3 className="border-b border-border-1 pb-3 font-display text-lg font-semibold text-fg-1">
        Summary
      </h3>
      <div className="min-h-20 pt-3 text-sm text-fg-1" data-testid="pr-body">
        {body.trim() ? (
          <Markdown text={body} />
        ) : (
          <p className="text-fg-3">No description provided.</p>
        )}
      </div>
    </section>
  );
}

export function PrCommitsView({
  activity,
}: {
  activity: PrActivityItem[];
}): React.JSX.Element {
  const groups = new Map<
    string,
    Extract<PrActivityItem, { kind: 'commit' }>[]
  >();
  for (const item of activity) {
    if (item.kind !== 'commit') continue;
    const key = shortDate(item.authoredAt);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }

  return (
    <section className="space-y-5" data-testid="pr-commits-view">
      {groups.size === 0 ? (
        <div className="rounded-4 border border-border-1 bg-surface-card py-12 text-center text-sm text-fg-3">
          No commits are available in the loaded activity.
        </div>
      ) : (
        [...groups.entries()].map(([date, commits]) => (
          <div key={date}>
            <div className="mb-2 flex items-center gap-2 text-sm text-fg-3">
              <GitCommitHorizontal className="h-4 w-4" aria-hidden />
              <span>Commits on {date}</span>
            </div>
            <div className="overflow-hidden rounded-4 border border-border-1 bg-surface-card shadow-1">
              {commits.map((commit) => (
                <article
                  key={commit.id}
                  className="flex items-center gap-4 border-b border-border-1 px-4 py-3 last:border-0"
                >
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-sm font-semibold text-fg-1">
                      {commit.messageHeadline}
                    </h3>
                    <p className="mt-1 text-xs text-fg-3">
                      {actorName(commit.author)} committed on{' '}
                      {shortDate(commit.authoredAt)}
                    </p>
                  </div>
                  <code className="shrink-0 text-xs text-fg-3">
                    {commit.abbreviatedOid}
                  </code>
                </article>
              ))}
            </div>
          </div>
        ))
      )}
    </section>
  );
}

const CHECK_GROUPS = [
  { key: 'failed', label: 'failing', Icon: XCircle, iconClass: 'text-danger' },
  {
    key: 'in_progress',
    label: 'in progress',
    Icon: LoaderCircle,
    iconClass: 'animate-spin text-accent motion-reduce:animate-none',
  },
  { key: 'queued', label: 'queued', Icon: Clock3, iconClass: 'text-warn' },
  {
    key: 'skipped',
    label: 'skipped',
    Icon: CircleSlash2,
    iconClass: 'text-fg-3',
  },
  {
    key: 'successful',
    label: 'successful',
    Icon: CheckCircle2,
    iconClass: 'text-ok',
  },
] as const;

export function PrChecksView({
  snapshot,
}: {
  snapshot: PullRequestWorkspaceSnapshot;
}): React.JSX.Element {
  const counts = checkCounts(snapshot.checks.checks);
  const summary = visibleCheckSummary(counts, [
    'failed',
    'in_progress',
    'queued',
    'skipped',
    'successful',
  ]);
  return (
    <section
      className="overflow-hidden rounded-4 border border-border-1 bg-surface-card shadow-1"
      data-testid="pr-checks-view"
    >
      <header className="border-b border-border-1 px-4 py-3">
        <h2 className="font-display text-md font-semibold text-fg-1">
          Checks for this pull request
        </h2>
        <p className="mt-0.5 text-xs text-fg-3" aria-live="polite">
          {summary ? `${summary}.` : 'No checks reported.'}
        </p>
      </header>
      <div className="p-3">
        {CHECK_GROUPS.map(({ key, label, Icon, iconClass }) => {
          const checks = snapshot.checks.checks.filter(
            (check) => checkState(check) === key,
          );
          if (checks.length === 0) return null;
          return (
            <div key={key} className="mb-4 last:mb-0">
              <h3 className="mb-1 px-1 text-xs font-semibold text-fg-3">
                {checks.length} {label} check{checks.length === 1 ? '' : 's'}
              </h3>
              <div className="divide-y divide-border-1 rounded-3 border border-border-1">
                {checks.map((check) => (
                  <button
                    key={check.id}
                    type="button"
                    className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-bg-3 disabled:cursor-default"
                    disabled={!check.detailsUrl}
                    onClick={() => {
                      if (check.detailsUrl) {
                        void invoke('external:openUrl', {
                          url: check.detailsUrl,
                        }).catch(() => undefined);
                      }
                    }}
                  >
                    <Icon
                      className={`h-4 w-4 shrink-0 ${iconClass}`}
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1 truncate text-sm text-fg-1">
                      {check.name}
                    </span>
                    {check.required ? (
                      <span className="rounded-full border border-border-1 px-2 py-0.5 text-2xs text-fg-3">
                        Required
                      </span>
                    ) : null}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
        {snapshot.checks.checks.length === 0 ? (
          <p className="py-10 text-center text-sm text-fg-3">
            No checks reported.
          </p>
        ) : null}
      </div>
    </section>
  );
}
