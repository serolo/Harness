import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock3,
  GitCommitHorizontal,
  GitMerge,
  MoreHorizontal,
  RefreshCw,
  Search,
  UserPlus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import type {
  MergeMethod,
  PrActivityItem,
  PrActor,
  PrReviewerCandidate,
  PrReviewerCandidatePage,
  PrReviewerSelection,
  PullRequestWorkspaceSnapshot,
} from '@shared/github';
import { Button, Input, Select } from '@renderer/components/ui';
import { invoke } from '@renderer/ipc';

export interface PrReviewSidebarProps {
  snapshot: PullRequestWorkspaceSnapshot;
  activity: PrActivityItem[];
  busy: boolean;
  onSearchReviewers: (
    query: string,
    cursor?: string,
  ) => Promise<PrReviewerCandidatePage>;
  onRequestReviewers: (reviewers: PrReviewerSelection[]) => Promise<void>;
  onRemoveReviewer: (reviewer: PrReviewerSelection) => Promise<void>;
  onRerequestReview: (reviewer: PrReviewerSelection) => Promise<void>;
  onMerge: (method: MergeMethod) => Promise<void>;
  onSetMergeQueue: (action: 'enqueue' | 'dequeue') => Promise<void>;
  onSetPrState?: (state: 'open' | 'closed') => Promise<void>;
  showChecks?: boolean;
}

function reviewerSelection(
  reviewer: PullRequestWorkspaceSnapshot['requestedReviewers'][number],
): PrReviewerSelection {
  return reviewer.kind === 'user'
    ? { kind: 'user', login: reviewer.login }
    : { kind: 'team', slug: reviewer.slug };
}

function candidateSelection(
  candidate: PrReviewerCandidate,
): PrReviewerSelection {
  return candidate.kind === 'user'
    ? { kind: 'user', login: candidate.login }
    : { kind: 'team', slug: candidate.slug };
}

function reviewerLabel(
  reviewer: PullRequestWorkspaceSnapshot['requestedReviewers'][number],
): string {
  return reviewer.kind === 'user' ? reviewer.login : reviewer.name;
}

function candidateLabel(candidate: PrReviewerCandidate): string {
  return candidate.kind === 'user'
    ? candidate.displayName
      ? `${candidate.displayName} · @${candidate.login}`
      : `@${candidate.login}`
    : `${candidate.name} · ${candidate.slug}`;
}

function selectionKey(reviewer: PrReviewerSelection): string {
  return reviewer.kind === 'user'
    ? `user:${reviewer.login.toLowerCase()}`
    : `team:${reviewer.slug.toLowerCase()}`;
}

function selectionLabel(reviewer: PrReviewerSelection): string {
  return reviewer.kind === 'user' ? reviewer.login : reviewer.slug;
}

function completedReviewers(
  snapshot: PullRequestWorkspaceSnapshot,
  activity: PrActivityItem[],
): PrReviewerSelection[] {
  const active = new Set(
    snapshot.requestedReviewers.map((reviewer) =>
      selectionKey(reviewerSelection(reviewer)),
    ),
  );
  const prior = new Map<string, PrReviewerSelection>();
  for (const review of snapshot.reviews) {
    if (review.author && !review.author.viewer) {
      const reviewer: PrReviewerSelection = {
        kind: 'user',
        login: review.author.login,
      };
      prior.set(selectionKey(reviewer), reviewer);
    }
  }
  for (const item of activity) {
    if (
      item.kind === 'event' &&
      item.reviewer &&
      (item.event === 'review_requested' ||
        item.event === 'review_request_removed')
    ) {
      prior.set(selectionKey(item.reviewer), item.reviewer);
    }
  }
  return [...prior.values()].filter(
    (reviewer) => !active.has(selectionKey(reviewer)),
  );
}

function SidebarAvatar({
  actor,
}: {
  actor: Pick<PrActor, 'login' | 'avatarUrl'>;
}): React.JSX.Element {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [actor.avatarUrl]);
  if (actor.avatarUrl && !failed) {
    return (
      <img
        src={actor.avatarUrl}
        alt={`${actor.login} avatar`}
        referrerPolicy="no-referrer"
        className="h-6 w-6 shrink-0 rounded-full border border-border-1 bg-bg-3 object-cover"
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <span
      aria-label={`${actor.login} avatar`}
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border-1 bg-bg-3 font-mono text-2xs uppercase text-fg-2"
    >
      {actor.login.slice(0, 2)}
    </span>
  );
}

function SidebarSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <section className="border-b border-border-1 py-4 first:pt-0">
      <header className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-fg-2">{title}</h3>
        <MoreHorizontal className="h-4 w-4 text-fg-3" aria-hidden />
      </header>
      {children}
    </section>
  );
}

function EmptyMetadata(): React.JSX.Element {
  return <p className="text-xs text-fg-3">None yet</p>;
}

function normalizeLabelColor(color: string): string {
  const value = color.replace(/^#/, '');
  if (/^[0-9a-f]{6}$/i.test(value)) return `#${value}`;
  if (/^[0-9a-f]{3}$/i.test(value)) {
    return `#${[...value].map((digit) => `${digit}${digit}`).join('')}`;
  }
  return '#6e7781';
}

export function PrReviewSidebar({
  snapshot,
  activity,
  busy,
  onSearchReviewers,
  onRequestReviewers,
  onRemoveReviewer,
  onRerequestReview,
  onMerge,
  onSetMergeQueue,
  onSetPrState,
}: PrReviewSidebarProps): React.JSX.Element {
  const [reviewerQuery, setReviewerQuery] = useState('');
  const [candidates, setCandidates] = useState<PrReviewerCandidate[]>([]);
  const [candidateCursor, setCandidateCursor] = useState<string | null>(null);
  const [hasMoreCandidates, setHasMoreCandidates] = useState(false);
  const [searchedQuery, setSearchedQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const searchGeneration = useRef(0);
  const [mergeMethod, setMergeMethod] = useState<MergeMethod>('squash');
  const latestReviews = useMemo(() => {
    const latest = new Map<string, (typeof snapshot.reviews)[number]>();
    for (const review of snapshot.reviews) {
      if (!review.author) continue;
      const key = review.author.login.toLowerCase();
      const previous = latest.get(key);
      const submittedAt = Date.parse(review.submittedAt ?? '');
      const previousSubmittedAt = Date.parse(previous?.submittedAt ?? '');
      if (
        !previous ||
        !Number.isFinite(previousSubmittedAt) ||
        (Number.isFinite(submittedAt) && submittedAt >= previousSubmittedAt)
      ) {
        latest.set(key, review);
      }
    }
    return [...latest.values()];
  }, [snapshot.reviews]);
  const approvals = latestReviews.filter(
    (review) => review.state === 'approved',
  );
  const changesRequested = latestReviews.filter(
    (review) => review.state === 'changes_requested',
  );
  const priorReviewers = useMemo(
    () => completedReviewers(snapshot, activity),
    [activity, snapshot],
  );
  const commits = activity.filter((item) => item.kind === 'commit').length;
  const sidebar = snapshot.sidebar;

  useEffect(() => {
    searchGeneration.current += 1;
    setCandidates([]);
    setCandidateCursor(null);
    setHasMoreCandidates(false);
    setSearchedQuery('');
    setReviewerQuery('');
  }, [snapshot.pullRequest.summary.number, snapshot.workspaceId]);

  async function search(cursor?: string): Promise<void> {
    const generation = ++searchGeneration.current;
    const query = cursor ? searchedQuery : reviewerQuery.trim();
    setSearching(true);
    try {
      const page = await onSearchReviewers(query, cursor);
      if (generation !== searchGeneration.current) return;
      setCandidates((current) =>
        cursor ? [...current, ...page.items] : page.items,
      );
      setCandidateCursor(page.nextCursor);
      setHasMoreCandidates(page.hasNextPage);
      setSearchedQuery(query);
    } catch {
      if (generation !== searchGeneration.current) return;
      if (!cursor) setCandidates([]);
      setCandidateCursor(null);
      setHasMoreCandidates(false);
    } finally {
      if (generation === searchGeneration.current) setSearching(false);
    }
  }

  const checks = snapshot.checks;
  const mergeBlocked =
    !snapshot.capabilities.canMerge ||
    checks.state !== 'success' ||
    changesRequested.length > 0;
  const isOpen = snapshot.pullRequest.summary.state?.toLowerCase() === 'open';
  const canChangeState =
    onSetPrState !== undefined &&
    (isOpen ? snapshot.capabilities.canClose : snapshot.capabilities.canReopen);

  return (
    <aside aria-label="Pull request status" data-testid="pr-review-sidebar">
      <SidebarSection title="Activity">
        <div className="space-y-2">
          {[
            { label: 'Commits', count: commits, Icon: GitCommitHorizontal },
            { label: 'Approvals', count: approvals.length, Icon: CheckCircle2 },
            {
              label: 'Changes requested',
              count: changesRequested.length,
              Icon: XCircle,
            },
          ].map(({ label, count, Icon }) => (
            <div key={label} className="flex items-center gap-2 text-xs">
              <Icon className="h-4 w-4 text-fg-3" aria-hidden />
              <span className="min-w-0 flex-1 text-fg-2">{label}</span>
              <span className="rounded-full bg-bg-3 px-2 py-0.5 font-medium text-fg-1">
                {count}
              </span>
            </div>
          ))}
        </div>
      </SidebarSection>

      <SidebarSection title="Reviewers">
        <div className="space-y-1.5">
          {snapshot.requestedReviewers.map((reviewer) => {
            const selection = reviewerSelection(reviewer);
            const label = reviewerLabel(reviewer);
            return (
              <div
                key={`${reviewer.kind}-${reviewer.kind === 'user' ? reviewer.login : reviewer.slug}`}
                className="flex min-h-8 items-center gap-2"
              >
                <SidebarAvatar
                  actor={{ login: label, avatarUrl: reviewer.avatarUrl }}
                />
                <span className="min-w-0 flex-1 truncate text-xs font-medium text-fg-1">
                  {label}
                </span>
                <Clock3
                  className="h-3.5 w-3.5 text-warn"
                  aria-label="Review pending"
                />
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove ${label}`}
                  disabled={busy || !snapshot.capabilities.canRequestReviewers}
                  onClick={() =>
                    void onRemoveReviewer(selection).catch(() => undefined)
                  }
                >
                  <X className="h-3 w-3" aria-hidden />
                </Button>
              </div>
            );
          })}
          {priorReviewers.map((reviewer) => {
            const label = selectionLabel(reviewer);
            const review =
              reviewer.kind === 'user'
                ? latestReviews.find(
                    (item) =>
                      item.author?.login.toLowerCase() === label.toLowerCase(),
                  )
                : undefined;
            const approved = review?.state === 'approved';
            const requestedChanges = review?.state === 'changes_requested';
            const StatusIcon = approved
              ? CheckCircle2
              : requestedChanges
                ? XCircle
                : Clock3;
            return (
              <div
                key={`prior-${selectionKey(reviewer)}`}
                className="flex min-h-8 items-center gap-2"
              >
                <SidebarAvatar
                  actor={{
                    login: label,
                    avatarUrl: review?.author?.avatarUrl,
                  }}
                />
                <span className="min-w-0 flex-1 truncate text-xs font-medium text-fg-1">
                  {label}
                </span>
                <StatusIcon
                  className={`h-3.5 w-3.5 ${approved ? 'text-ok' : requestedChanges ? 'text-danger' : 'text-fg-3'}`}
                  aria-label={
                    approved
                      ? 'Approved'
                      : requestedChanges
                        ? 'Changes requested'
                        : 'Reviewed'
                  }
                />
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Request another review from ${label}`}
                  disabled={busy || !snapshot.capabilities.canRequestReviewers}
                  onClick={() =>
                    void onRerequestReview(reviewer).catch(() => undefined)
                  }
                >
                  <RefreshCw className="h-3 w-3" aria-hidden />
                </Button>
              </div>
            );
          })}
          {snapshot.requestedReviewers.length === 0 &&
          priorReviewers.length === 0 ? (
            <p className="text-xs text-fg-3">No reviews requested.</p>
          ) : null}
        </div>

        {snapshot.capabilities.canRequestReviewers ? (
          <div className="mt-3">
            <div className="flex gap-1">
              <Input
                value={reviewerQuery}
                className="min-w-0 flex-1"
                placeholder="Find reviewer…"
                aria-label="Find reviewer"
                onChange={(event) => setReviewerQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void search();
                }}
              />
              <Button
                size="sm"
                variant="ghost"
                disabled={searching || reviewerQuery.trim() === ''}
                onClick={() => void search()}
              >
                <Search className="h-3.5 w-3.5" aria-hidden />
              </Button>
            </div>
            {candidates.length > 0 || hasMoreCandidates ? (
              <div className="mt-1 max-h-36 overflow-y-auto rounded-2 border border-border-1 bg-surface-well">
                {candidates.map((candidate) => (
                  <button
                    key={`${candidate.kind}-${candidate.kind === 'user' ? candidate.login : candidate.slug}`}
                    type="button"
                    className="flex w-full items-center gap-2 border-b border-border-1 px-2 py-2 text-left text-xs text-fg-2 last:border-0 hover:bg-bg-3 hover:text-fg-1"
                    disabled={busy}
                    onClick={() => {
                      void onRequestReviewers([candidateSelection(candidate)])
                        .then(() => {
                          setCandidates([]);
                          setReviewerQuery('');
                        })
                        .catch(() => undefined);
                    }}
                  >
                    <UserPlus className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    <span className="truncate">
                      {candidateLabel(candidate)}
                    </span>
                  </button>
                ))}
                {candidates.length === 0 ? (
                  <p className="px-2 py-2 text-xs text-fg-3">
                    No matches on this page.
                  </p>
                ) : null}
                {hasMoreCandidates && candidateCursor ? (
                  <button
                    type="button"
                    className="w-full px-2 py-2 text-center text-xs font-medium text-accent hover:bg-bg-3"
                    disabled={searching}
                    onClick={() => void search(candidateCursor)}
                  >
                    {searching ? 'Loading…' : 'Load more reviewers'}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : (
          <p className="mt-2 text-xs text-fg-3">
            You do not have permission to manage reviewers for this pull
            request.
          </p>
        )}
      </SidebarSection>

      <SidebarSection title="Assignees">
        {sidebar?.assignees.length ? (
          <div className="space-y-2">
            {sidebar.assignees.map((assignee) => (
              <div
                key={assignee.login}
                className="flex items-center gap-2 text-xs font-medium text-fg-1"
              >
                <SidebarAvatar actor={assignee} />
                <span className="truncate">{assignee.login}</span>
              </div>
            ))}
          </div>
        ) : (
          <EmptyMetadata />
        )}
      </SidebarSection>

      <SidebarSection title="Labels">
        {sidebar?.labels.length ? (
          <div className="flex flex-wrap gap-1.5">
            {sidebar.labels.map((label) => (
              <span
                key={label.name}
                className="inline-flex items-center rounded-full px-2.5 py-1 text-2xs font-semibold"
                data-testid={`pr-label-${label.name}`}
                style={{
                  backgroundColor: normalizeLabelColor(label.color),
                  color: '#ffffff',
                }}
              >
                {label.name}
              </span>
            ))}
          </div>
        ) : (
          <EmptyMetadata />
        )}
      </SidebarSection>

      <SidebarSection title="Projects">
        <EmptyMetadata />
      </SidebarSection>

      <SidebarSection title="Milestone">
        {sidebar?.milestone ? (
          sidebar.milestone.url ? (
            <button
              type="button"
              className="text-left text-xs font-medium text-link hover:text-link-hover"
              onClick={() =>
                void invoke('external:openUrl', {
                  url: sidebar.milestone?.url ?? '',
                }).catch(() => undefined)
              }
            >
              {sidebar.milestone.title}
            </button>
          ) : (
            <p className="text-xs font-medium text-fg-1">
              {sidebar.milestone.title}
            </p>
          )
        ) : (
          <EmptyMetadata />
        )}
      </SidebarSection>

      <SidebarSection title="Development">
        <EmptyMetadata />
      </SidebarSection>
      <SidebarSection title="Deployments">
        <EmptyMetadata />
      </SidebarSection>

      <SidebarSection title="Participants">
        {sidebar?.participants.length ? (
          <div className="flex flex-wrap gap-1.5">
            {sidebar.participants.map((participant) => (
              <span key={participant.login} title={participant.login}>
                <SidebarAvatar actor={participant} />
              </span>
            ))}
          </div>
        ) : (
          <div className="flex items-center gap-2 text-xs text-fg-3">
            <Users className="h-4 w-4" aria-hidden /> None yet
          </div>
        )}
      </SidebarSection>

      <section className="space-y-2 pt-4" aria-label="Pull request lifecycle">
        {snapshot.mergeQueue.supported ? (
          <Button
            fullWidth
            variant={snapshot.mergeQueue.state ? 'secondary' : 'primary'}
            disabled={
              busy ||
              !snapshot.capabilities.canManageMergeQueue ||
              (!snapshot.mergeQueue.state && !snapshot.mergeQueue.eligible)
            }
            onClick={() =>
              void onSetMergeQueue(
                snapshot.mergeQueue.state ? 'dequeue' : 'enqueue',
              ).catch(() => undefined)
            }
          >
            <GitMerge className="h-3.5 w-3.5" aria-hidden />
            {snapshot.mergeQueue.state
              ? 'Leave merge queue'
              : 'Merge when ready'}
          </Button>
        ) : (
          <div className="flex gap-2">
            <Select
              value={mergeMethod}
              options={[
                { value: 'squash', label: 'Squash' },
                { value: 'merge', label: 'Merge' },
                { value: 'rebase', label: 'Rebase' },
              ]}
              disabled={busy || mergeBlocked}
              aria-label="Merge strategy"
              onChange={(event) =>
                setMergeMethod(event.target.value as MergeMethod)
              }
            />
            <Button
              variant="primary"
              className="min-w-0 flex-1"
              disabled={busy || mergeBlocked}
              onClick={() => {
                if (
                  window.confirm(
                    `Merge pull request #${snapshot.pullRequest.summary.number} using ${mergeMethod}?`,
                  )
                ) {
                  void onMerge(mergeMethod).catch(() => undefined);
                }
              }}
            >
              <GitMerge className="h-3.5 w-3.5" aria-hidden /> Merge
            </Button>
          </div>
        )}
        {snapshot.mergeQueue.supported &&
        !snapshot.capabilities.canManageMergeQueue ? (
          <p className="text-2xs text-fg-3">
            You do not have permission to manage the merge queue.
          </p>
        ) : !snapshot.mergeQueue.supported &&
          !snapshot.capabilities.canMerge ? (
          <p className="text-2xs text-fg-3">
            You do not have permission to merge this pull request.
          </p>
        ) : mergeBlocked ? (
          <p className="text-2xs text-fg-3">
            Passing checks and review clearance are required before merge.
          </p>
        ) : null}

        {canChangeState ? (
          <Button
            fullWidth
            variant={isOpen ? 'danger' : 'secondary'}
            disabled={busy}
            onClick={() => {
              const nextState = isOpen ? 'closed' : 'open';
              const verb = isOpen ? 'close' : 'reopen';
              if (
                window.confirm(
                  `${verb[0].toUpperCase()}${verb.slice(1)} pull request #${snapshot.pullRequest.summary.number}?`,
                )
              ) {
                void onSetPrState?.(nextState).catch(() => undefined);
              }
            }}
          >
            {isOpen ? 'Close pull request' : 'Reopen pull request'}
          </Button>
        ) : null}
      </section>
    </aside>
  );
}
