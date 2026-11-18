import { useState } from 'react';

import type { JiraCommentPage } from '@shared/jira';
import { Button } from '@renderer/components/ui';
import { JiraRichText } from './JiraRichText';

export function JiraActivity({
  comments,
  draft,
  busy,
  onDraftChange,
  onSubmit,
}: {
  comments: JiraCommentPage;
  draft: string;
  busy: boolean;
  onDraftChange: (value: string) => void;
  onSubmit: () => void;
}): React.JSX.Element {
  const [tab, setTab] = useState<'all' | 'comments'>('comments');

  return (
    <section
      className="mt-8 border-t border-border-1 pt-7"
      aria-labelledby="jira-activity-heading"
    >
      <h2
        id="jira-activity-heading"
        className="font-display text-lg font-semibold text-fg-1"
      >
        Activity
      </h2>
      <div
        className="mt-3 flex border-b border-border-1"
        role="tablist"
        aria-label="Jira activity"
      >
        {(['all', 'comments'] as const).map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            aria-selected={tab === name}
            onClick={() => setTab(name)}
            className={`border-b-2 px-3 py-2 text-sm font-medium capitalize ${
              tab === name
                ? 'border-accent text-fg-1'
                : 'border-transparent text-fg-3 hover:text-fg-1'
            }`}
          >
            {name}
          </button>
        ))}
      </div>

      <div className="mt-5 flex items-start gap-3">
        <Initials name="You" />
        <div className="min-w-0 flex-1">
          <textarea
            value={draft}
            onChange={(event) => onDraftChange(event.target.value)}
            maxLength={10_000}
            rows={3}
            disabled={busy}
            placeholder="Add a comment…"
            aria-label="Jira comment"
            data-testid="jira-comment-input"
            className="w-full resize-y rounded-2 border border-border-2 bg-surface-well px-3 py-2 text-sm text-fg-1 outline-none placeholder:text-fg-3 focus:border-accent"
          />
          <div className="mt-2 flex justify-end">
            <Button
              type="button"
              variant="secondary"
              disabled={busy || draft.trim() === ''}
              onClick={onSubmit}
              data-testid="jira-comment-submit"
            >
              Add comment
            </Button>
          </div>
        </div>
      </div>

      <div className="mt-7 space-y-6" data-testid="jira-comments">
        {comments.comments.length === 0 ? (
          <p className="text-sm text-fg-3">No comments yet.</p>
        ) : (
          comments.comments.map((comment) => {
            const created = formatDate(comment.createdAt);
            const updated = formatDate(comment.updatedAt);
            const hasDistinctUpdate = comment.updatedAt !== comment.createdAt;

            return (
              <article key={comment.id} className="flex items-start gap-3">
                <Initials name={comment.author.displayName} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <h3 className="text-sm font-semibold text-fg-1">
                      {comment.author.displayName}
                    </h3>
                    <time
                      className="text-xs text-fg-3"
                      dateTime={comment.createdAt}
                      aria-label={`Created ${created}`}
                    >
                      Created {created}
                    </time>
                    {hasDistinctUpdate ? (
                      <time
                        className="text-xs text-fg-3"
                        dateTime={comment.updatedAt}
                        aria-label={`Updated ${updated}${comment.edited ? ', edited' : ''}`}
                      >
                        Updated {updated}
                        {comment.edited ? ' (edited)' : ''}
                      </time>
                    ) : comment.edited ? (
                      <span
                        className="text-xs text-fg-3"
                        aria-label="Edited comment"
                      >
                        (edited)
                      </span>
                    ) : null}
                    {comment.visibility ? (
                      <span
                        className="rounded-full bg-bg-4 px-2 py-0.5 text-2xs text-fg-2"
                        aria-label={`Visibility: ${comment.visibility}`}
                      >
                        {comment.visibility}
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-2">
                    <JiraRichText document={comment.body} />
                  </div>
                </div>
              </article>
            );
          })
        )}
      </div>

      {comments.truncated ? (
        <p className="mt-6 border-t border-border-1 pt-4 text-xs text-fg-3">
          Showing the latest {comments.comments.length} of {comments.total}{' '}
          comments. Open in Jira to see earlier comments.
        </p>
      ) : null}
    </section>
  );
}

function Initials({ name }: { name: string }): React.JSX.Element {
  const initials =
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join('') || '?';
  return (
    <span
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent-muted text-xs font-semibold text-accent"
      aria-hidden
    >
      {initials}
    </span>
  );
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}
