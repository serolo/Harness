import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  GitCommitHorizontal,
  GitPullRequest,
  MessageSquare,
  MoreHorizontal,
  SmilePlus,
  X,
} from 'lucide-react';
import type {
  PrActivityItem,
  PrActor,
  PrReviewThreadDetail,
} from '@shared/github';
import { Button, Input, Textarea } from '@renderer/components/ui';
import { Markdown } from '@renderer/features/chat/markdown';

export type PrActivityFilter = 'all' | 'unresolved' | 'mine';

export interface PrActivityTimelineProps {
  items: PrActivityItem[];
  threads: PrReviewThreadDetail[];
  viewerLogin: string;
  filter: PrActivityFilter;
  busy: boolean;
  hasNextPage: boolean;
  loadingMore: boolean;
  onFilterChange: (filter: PrActivityFilter) => void;
  onReply: (threadId: string, body: string) => Promise<void>;
  onSetResolved: (threadId: string, resolved: boolean) => Promise<void>;
  onLoadMore: () => Promise<void>;
}

function actorIsViewer(actor: PrActor | null): boolean {
  return actor?.viewer === true;
}

function activityIsMine(item: PrActivityItem): boolean {
  switch (item.kind) {
    case 'comment':
      return item.viewerDidAuthor || actorIsViewer(item.author);
    case 'review':
      return actorIsViewer(item.author);
    case 'commit':
      return actorIsViewer(item.author);
    case 'event':
      return actorIsViewer(item.actor);
  }
}

function activityTime(item: PrActivityItem): number {
  const value = item.kind === 'commit' ? item.authoredAt : item.createdAt;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : Number.NEGATIVE_INFINITY;
}

function threadIsMine(thread: PrReviewThreadDetail): boolean {
  return thread.comments.some(
    (comment) => comment.viewerDidAuthor || actorIsViewer(comment.author),
  );
}

function threadReviewId(thread: PrReviewThreadDetail): string | undefined {
  for (const comment of thread.comments) {
    if (comment.reviewId) return comment.reviewId;
  }
  return undefined;
}

function threadDiffContext(thread: PrReviewThreadDetail): string | undefined {
  for (const comment of thread.comments) {
    const diffHunk = comment.diffHunk;
    if (!diffHunk) continue;
    const lines = diffHunk
      .split('\n')
      .map((line) => line.trimEnd())
      .filter((line) => line.trim() !== '' && !line.startsWith('@@'));
    return lines.at(-1) ?? diffHunk.trim();
  }
  return undefined;
}

function relativeTime(value: string): string {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return value;
  const seconds = Math.round((timestamp - Date.now()) / 1_000);
  const formatter = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  const abs = Math.abs(seconds);
  if (abs < 60) return formatter.format(seconds, 'second');
  const minutes = Math.round(seconds / 60);
  if (Math.abs(minutes) < 60) return formatter.format(minutes, 'minute');
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return formatter.format(hours, 'hour');
  return formatter.format(Math.round(hours / 24), 'day');
}

function actorName(actor: PrActor | null): string {
  return actor?.login || 'ghost';
}

function ActorMark({
  actor,
  size = 'md',
}: {
  actor: PrActor | null;
  size?: 'sm' | 'md';
}): React.JSX.Element {
  const avatar = actor?.avatarUrl;
  const [failed, setFailed] = useState(false);
  const sizeClass = size === 'sm' ? 'h-7 w-7' : 'h-8 w-8';
  useEffect(() => setFailed(false), [avatar]);
  if (avatar && !failed) {
    return (
      <img
        src={avatar}
        alt={`${actorName(actor)} avatar`}
        referrerPolicy="no-referrer"
        className={`${sizeClass} shrink-0 rounded-full border border-border-1 bg-bg-3 object-cover`}
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <span
      aria-label={`${actorName(actor)} avatar`}
      className={`flex ${sizeClass} shrink-0 items-center justify-center rounded-full border border-border-1 bg-bg-3 font-mono text-2xs uppercase text-fg-2`}
    >
      {actorName(actor).slice(0, 2)}
    </span>
  );
}

function actorIsBot(actor: PrActor | null): boolean {
  const login = actorName(actor).toLowerCase();
  return login.endsWith('[bot]') || login.endsWith('-bot');
}

function ReviewStateMark({
  state,
}: {
  state: Extract<PrActivityItem, { kind: 'review' }>['state'];
}): React.JSX.Element {
  if (state === 'approved') {
    return (
      <span
        className="absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-ok text-white ring-2 ring-surface-panel"
        aria-label="Approved"
      >
        <Check className="h-2.5 w-2.5" strokeWidth={3} aria-hidden />
      </span>
    );
  }
  if (state === 'changes_requested') {
    return (
      <span
        className="absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-danger text-white ring-2 ring-surface-panel"
        aria-label="Changes requested"
      >
        <X className="h-2.5 w-2.5" strokeWidth={3} aria-hidden />
      </span>
    );
  }
  return (
    <span
      className="absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-fg-3 text-surface-panel ring-2 ring-surface-panel"
      aria-label={state.replace('_', ' ')}
    >
      <MessageSquare className="h-2.5 w-2.5" aria-hidden />
    </span>
  );
}

function eventLabel(item: Extract<PrActivityItem, { kind: 'event' }>): string {
  const labels: Record<typeof item.event, string> = {
    closed: 'closed the pull request',
    reopened: 'reopened the pull request',
    merged: 'merged the pull request',
    ready_for_review: 'marked the pull request ready for review',
    converted_to_draft: 'converted the pull request to draft',
    review_requested: 'requested a review',
    review_request_removed: 'removed a review request',
    added_to_merge_queue: 'added the pull request to the merge queue',
    removed_from_merge_queue: 'removed the pull request from the merge queue',
  };
  return labels[item.event];
}

function ActivityRow({
  item,
  threads,
  busy,
  onReply,
  onSetResolved,
}: {
  item: PrActivityItem;
  threads: PrReviewThreadDetail[];
  busy: boolean;
  onReply: (threadId: string, body: string) => Promise<void>;
  onSetResolved: (threadId: string, resolved: boolean) => Promise<void>;
}): React.JSX.Element {
  if (item.kind === 'commit') {
    return (
      <div
        className="relative flex gap-3 py-3 pl-1"
        data-testid="pr-activity-commit"
      >
        <span className="mt-0.5 flex h-7 w-7 items-center justify-center rounded-full border border-border-1 bg-surface-panel text-fg-3">
          <GitCommitHorizontal className="h-3.5 w-3.5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1 pt-0.5 text-sm">
          <span className="font-medium text-fg-1">{item.messageHeadline}</span>
          <div className="mt-1 flex items-center gap-2 text-xs text-fg-3">
            <span>{actorName(item.author)}</span>
            <code className="rounded-1 bg-bg-3 px-1 py-0.5 text-2xs text-fg-2">
              {item.abbreviatedOid}
            </code>
            <span>{relativeTime(item.authoredAt)}</span>
          </div>
        </div>
      </div>
    );
  }

  if (item.kind === 'event') {
    return (
      <div
        className="relative flex items-center gap-3 py-3 pl-1 text-xs text-fg-2"
        data-testid="pr-activity-event"
      >
        <span className="flex h-7 w-7 items-center justify-center rounded-full border border-border-1 bg-surface-panel text-fg-3">
          <GitPullRequest className="h-3.5 w-3.5" aria-hidden />
        </span>
        <span>
          <strong className="font-medium text-fg-1">
            {actorName(item.actor)}
          </strong>{' '}
          {eventLabel(item)} · {relativeTime(item.createdAt)}
        </span>
      </div>
    );
  }

  const author = item.author;
  const isReview = item.kind === 'review';
  return (
    <article className="relative py-3" data-testid={`pr-activity-${item.kind}`}>
      <div className="min-w-0 overflow-hidden rounded-3 border border-border-1 bg-surface-card">
        <header className="flex min-h-12 items-center gap-2 border-b border-border-1 bg-surface-panel px-3 py-2 text-xs">
          <span className="relative mr-0.5">
            <ActorMark actor={author} />
            {isReview ? <ReviewStateMark state={item.state} /> : null}
          </span>
          <strong className="min-w-0 truncate text-sm font-semibold text-fg-1">
            {actorName(author)}
          </strong>
          {actorIsBot(author) ? (
            <span className="shrink-0 rounded-full border border-border-1 bg-surface-card px-1.5 py-0.5 text-2xs font-medium text-fg-2">
              Bot
            </span>
          ) : null}
          <span className="min-w-0 truncate text-fg-3">
            {isReview ? `${item.state.replace('_', ' ')} ` : 'commented '}
            {relativeTime(item.createdAt)}
          </span>
          <MoreHorizontal
            className="ml-auto h-4 w-4 shrink-0 text-fg-3"
            aria-hidden
          />
        </header>
        <div className="px-4 py-3 text-sm text-fg-1 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
          {item.body ? (
            <Markdown text={item.body} />
          ) : (
            <em className="text-fg-3">No summary</em>
          )}
        </div>
        {isReview && threads.length > 0 ? (
          <div
            className="space-y-3 px-4 pb-4"
            data-testid={`pr-review-threads-${item.id}`}
          >
            {threads.map((thread) => (
              <ThreadCard
                key={thread.id}
                thread={thread}
                busy={busy}
                embedded
                onReply={onReply}
                onSetResolved={onSetResolved}
              />
            ))}
          </div>
        ) : null}
      </div>
    </article>
  );
}

function ThreadCard({
  thread,
  busy,
  onReply,
  onSetResolved,
  embedded = false,
}: {
  thread: PrReviewThreadDetail;
  busy: boolean;
  onReply: (threadId: string, body: string) => Promise<void>;
  onSetResolved: (threadId: string, resolved: boolean) => Promise<void>;
  embedded?: boolean;
}): React.JSX.Element {
  const [reply, setReply] = useState('');
  const [collapsed, setCollapsed] = useState(false);
  const location = thread.path
    ? `${thread.path}${thread.line === undefined ? '' : `:${thread.line}`}`
    : 'General review thread';
  const diffContext = embedded ? threadDiffContext(thread) : undefined;
  const copyLocation = (): void => {
    void navigator.clipboard?.writeText(location).catch(() => undefined);
  };
  const submitReply = (): void => {
    const body = reply.trim();
    if (busy || body === '') return;
    void onReply(thread.id, body)
      .then(() => setReply(''))
      .catch(() => undefined);
  };
  return (
    <section
      className={
        embedded
          ? `overflow-hidden rounded-3 border border-border-1 bg-surface-card ${thread.resolved ? 'opacity-75' : ''}`
          : `my-3 overflow-hidden rounded-3 border ${
              thread.resolved
                ? 'border-border-1 opacity-75'
                : 'border-accent-border'
            } bg-surface-card`
      }
      data-testid={`pr-thread-${thread.id}`}
    >
      <header
        className={`flex items-center gap-2 border-b border-border-1 bg-surface-panel px-3 py-2 ${embedded ? 'min-h-10' : ''}`}
      >
        {embedded ? (
          <button
            type="button"
            className="-ml-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-1 text-fg-3 transition-colors duration-fast hover:bg-bg-3 hover:text-fg-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${location}`}
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((value) => !value)}
          >
            {collapsed ? (
              <ChevronRight className="h-4 w-4" aria-hidden />
            ) : (
              <ChevronDown className="h-4 w-4" aria-hidden />
            )}
          </button>
        ) : (
          <MessageSquare className="h-3.5 w-3.5 text-accent" aria-hidden />
        )}
        {embedded && thread.path ? (
          <>
            <code className="min-w-0 truncate text-xs font-semibold text-fg-1">
              {thread.path}
            </code>
            {thread.line === undefined ? null : (
              <span className="shrink-0 text-2xs text-fg-3">
                Line {thread.line}
              </span>
            )}
          </>
        ) : (
          <code className="min-w-0 flex-1 truncate text-xs text-fg-2">
            {location}
          </code>
        )}
        <span className="flex-1" />
        {thread.resolved ? (
          <span className="inline-flex items-center gap-1 text-2xs font-medium uppercase tracking-caps text-ok">
            <Check className="h-3 w-3" aria-hidden /> Resolved
          </span>
        ) : null}
        {embedded ? (
          <>
            <button
              type="button"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-1 text-fg-3 transition-colors duration-fast hover:bg-bg-3 hover:text-fg-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              aria-label={`Copy ${location}`}
              onClick={copyLocation}
            >
              <Copy className="h-3.5 w-3.5" aria-hidden />
            </button>
            <MoreHorizontal
              className="h-4 w-4 shrink-0 text-fg-3"
              aria-hidden
            />
          </>
        ) : null}
      </header>
      {!collapsed && diffContext ? (
        <div
          className={`grid grid-cols-[2.75rem_minmax(0,1fr)] overflow-x-auto border-b border-border-1 font-mono text-2xs leading-relaxed ${
            diffContext.startsWith('+')
              ? 'bg-diff-add-bg text-fg-1'
              : diffContext.startsWith('-')
                ? 'bg-diff-del-bg text-fg-1'
                : 'bg-surface-well text-fg-2'
          }`}
          data-testid={`pr-thread-diff-${thread.id}`}
        >
          <span className="select-none border-r border-border-1 px-2 py-2 text-right text-fg-3">
            {thread.line ?? ''}
          </span>
          <code className="whitespace-pre px-3 py-2">{diffContext}</code>
        </div>
      ) : null}
      {!collapsed ? (
        <div className="divide-y divide-border-1">
          {thread.comments.map((comment) => (
            <div key={comment.id} className="flex gap-3 px-4 py-3">
              <ActorMark actor={comment.author} size="sm" />
              <div className="min-w-0 flex-1 text-sm text-fg-1">
                <div className="mb-1.5 flex items-center gap-2 text-xs">
                  <strong className="text-sm font-semibold text-fg-1">
                    {actorName(comment.author)}
                  </strong>
                  {actorIsBot(comment.author) ? (
                    <span className="rounded-full border border-border-1 bg-surface-panel px-1.5 py-0.5 text-2xs font-medium text-fg-2">
                      Bot
                    </span>
                  ) : null}
                  <span className="text-fg-3">
                    {relativeTime(comment.createdAt)}
                  </span>
                </div>
                <div className="[&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
                  <Markdown text={comment.body} />
                </div>
                {embedded ? (
                  <span
                    className="mt-2 inline-flex h-6 w-6 items-center justify-center rounded-full border border-border-1 text-fg-3"
                    title="Reactions"
                    aria-label="Reactions"
                  >
                    <SmilePlus className="h-3.5 w-3.5" aria-hidden />
                  </span>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      ) : null}
      {!collapsed ? (
        <footer
          className={`border-t border-border-1 bg-surface-panel p-2 ${embedded ? 'flex items-center gap-2' : ''}`}
        >
          {embedded ? (
            <>
              {thread.viewerCanReply ? (
                <Input
                  value={reply}
                  maxLength={65_536}
                  className="min-w-0 flex-1 text-sm"
                  placeholder="Write a reply"
                  aria-label={`Reply to ${location}`}
                  disabled={busy}
                  onChange={(event) => setReply(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' || event.nativeEvent.isComposing)
                      return;
                    event.preventDefault();
                    submitReply();
                  }}
                />
              ) : (
                <span className="flex-1" />
              )}
              {thread.viewerCanResolve ? (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    void onSetResolved(thread.id, !thread.resolved).catch(
                      () => undefined,
                    );
                  }}
                >
                  {thread.resolved ? 'Reopen' : 'Resolve'}
                </Button>
              ) : null}
            </>
          ) : (
            <>
              {thread.viewerCanReply ? (
                <div className="flex items-end gap-2">
                  <Textarea
                    value={reply}
                    rows={2}
                    maxLength={65_536}
                    className="min-w-0 flex-1"
                    placeholder="Reply to this thread…"
                    aria-label={`Reply to ${location}`}
                    onChange={(event) => setReply(event.target.value)}
                  />
                  <Button
                    size="sm"
                    disabled={busy || reply.trim() === ''}
                    onClick={submitReply}
                  >
                    Reply
                  </Button>
                </div>
              ) : null}
              {thread.viewerCanResolve ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="mt-1"
                  disabled={busy}
                  onClick={() => {
                    void onSetResolved(thread.id, !thread.resolved).catch(
                      () => undefined,
                    );
                  }}
                >
                  {thread.resolved ? 'Reopen thread' : 'Resolve thread'}
                </Button>
              ) : null}
            </>
          )}
        </footer>
      ) : null}
    </section>
  );
}

export function PrActivityTimeline({
  items,
  threads,
  viewerLogin,
  filter,
  busy,
  hasNextPage,
  loadingMore,
  onFilterChange,
  onReply,
  onSetResolved,
  onLoadMore,
}: PrActivityTimelineProps): React.JSX.Element {
  const reviewIds = useMemo(
    () =>
      new Set(
        items
          .filter(
            (item): item is Extract<PrActivityItem, { kind: 'review' }> =>
              item.kind === 'review',
          )
          .map((review) => review.id),
      ),
    [items],
  );
  const filteredThreads = useMemo(
    () =>
      threads.filter((thread) => {
        if (filter === 'unresolved') return !thread.resolved;
        if (filter === 'mine') return threadIsMine(thread);
        return true;
      }),
    [filter, threads],
  );
  const threadsByReview = useMemo(() => {
    const grouped = new Map<string, PrReviewThreadDetail[]>();
    for (const thread of filteredThreads) {
      const reviewId = threadReviewId(thread);
      if (!reviewId || !reviewIds.has(reviewId)) continue;
      const group = grouped.get(reviewId) ?? [];
      group.push(thread);
      grouped.set(reviewId, group);
    }
    return grouped;
  }, [filteredThreads, reviewIds]);
  const visibleItems = useMemo(() => {
    const filtered =
      filter === 'mine'
        ? items.filter(
            (item) =>
              activityIsMine(item) ||
              (item.kind === 'review' && threadsByReview.has(item.id)),
          )
        : filter === 'unresolved'
          ? items.filter(
              (item) => item.kind === 'review' && threadsByReview.has(item.id),
            )
          : items;
    return filtered
      .map((item, index) => ({ item, index }))
      .sort(
        (left, right) =>
          activityTime(right.item) - activityTime(left.item) ||
          left.index - right.index,
      )
      .map(({ item }) => item);
  }, [filter, items, threadsByReview]);
  const visibleThreads = useMemo(
    () =>
      filteredThreads.filter((thread) => {
        const reviewId = threadReviewId(thread);
        return !reviewId || !reviewIds.has(reviewId);
      }),
    [filteredThreads, reviewIds],
  );
  const empty = visibleItems.length === 0 && visibleThreads.length === 0;

  return (
    <section
      aria-label="Pull request activity"
      data-testid="pr-activity-timeline"
    >
      <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-border-1 bg-surface-app/95 py-2 backdrop-blur">
        <div
          className="flex rounded-2 border border-border-1 bg-surface-panel p-0.5"
          role="tablist"
          aria-label="Activity filters"
        >
          {(['all', 'unresolved', 'mine'] as const).map((option) => (
            <button
              key={option}
              type="button"
              role="tab"
              aria-selected={filter === option}
              className={`rounded-1 px-2.5 py-1 text-xs font-medium capitalize transition-colors duration-fast ${
                filter === option
                  ? 'bg-bg-4 text-fg-1'
                  : 'text-fg-3 hover:text-fg-1'
              }`}
              onClick={() => onFilterChange(option)}
            >
              {option}
            </button>
          ))}
        </div>
        <span className="truncate text-2xs text-fg-3">
          Viewing as @{viewerLogin}
        </span>
      </div>

      {empty ? (
        <div className="py-10 text-center text-sm text-fg-3">
          No matching activity.
        </div>
      ) : (
        <div className="relative" data-testid="pr-activity-list">
          {visibleItems.map((item) => (
            <ActivityRow
              key={`${item.kind}-${item.id}`}
              item={item}
              threads={threadsByReview.get(item.id) ?? []}
              busy={busy}
              onReply={onReply}
              onSetResolved={onSetResolved}
            />
          ))}
          {visibleThreads.map((thread) => (
            <ThreadCard
              key={thread.id}
              thread={thread}
              busy={busy}
              onReply={onReply}
              onSetResolved={onSetResolved}
            />
          ))}
        </div>
      )}
      {hasNextPage && filter !== 'unresolved' ? (
        <Button
          variant="ghost"
          fullWidth
          disabled={loadingMore}
          onClick={() => void onLoadMore().catch(() => undefined)}
        >
          {loadingMore ? 'Loading activity…' : 'Load earlier activity'}
        </Button>
      ) : null}
    </section>
  );
}
