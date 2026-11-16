import { useState } from 'react';
import type { PrReviewAction } from '@shared/github';
import { Button, Select, Textarea } from '@renderer/components/ui';
import { Markdown } from '@renderer/features/chat/markdown';

type ComposerAction = 'comment' | 'review_comment' | PrReviewAction;

export interface PrCommentComposerProps {
  canComment: boolean;
  canReview: boolean;
  busy: boolean;
  onComment: (body: string) => Promise<void>;
  onReview: (action: PrReviewAction, body?: string) => Promise<void>;
}

const ACTIONS = [
  { value: 'comment', label: 'Comment' },
  { value: 'review_comment', label: 'Review comment' },
  { value: 'approve', label: 'Approve' },
  { value: 'request_changes', label: 'Request changes' },
];

export function PrCommentComposer({
  canComment,
  canReview,
  busy,
  onComment,
  onReview,
}: PrCommentComposerProps): React.JSX.Element {
  const [mode, setMode] = useState<'write' | 'preview'>('write');
  const [action, setAction] = useState<ComposerAction>('comment');
  const [body, setBody] = useState('');
  const reviewAction = action !== 'comment';
  const allowed = reviewAction ? canReview : canComment;
  const bodyRequired = action !== 'approve';
  const disabled = busy || !allowed || (bodyRequired && body.trim() === '');

  async function submit(): Promise<void> {
    const text = body.trim();
    if (action === 'comment') await onComment(text);
    else {
      await onReview(
        action === 'review_comment' ? 'comment' : action,
        text === '' ? undefined : text,
      );
    }
    setBody('');
    setMode('write');
  }

  return (
    <section
      className="overflow-hidden rounded-3 border border-border-1 bg-surface-card"
      aria-label="Add pull request comment"
      data-testid="pr-comment-composer"
    >
      <header className="flex items-center justify-between border-b border-border-1 bg-surface-panel px-2">
        <div className="flex" role="tablist" aria-label="Comment editor mode">
          {(['write', 'preview'] as const).map((option) => (
            <button
              key={option}
              type="button"
              role="tab"
              aria-selected={mode === option}
              className={`border-b-2 px-3 py-2 text-xs font-medium capitalize transition-colors duration-fast ${
                mode === option
                  ? 'border-accent text-fg-1'
                  : 'border-transparent text-fg-3 hover:text-fg-1'
              }`}
              onClick={() => setMode(option)}
            >
              {option}
            </button>
          ))}
        </div>
        <span className="text-2xs text-fg-3">
          Markdown supported · links only
        </span>
      </header>

      <div className="p-3">
        {mode === 'write' ? (
          <Textarea
            value={body}
            rows={5}
            maxLength={65_536}
            className="w-full"
            placeholder={
              allowed
                ? 'Leave a comment…'
                : 'Your GitHub account cannot perform this action.'
            }
            disabled={busy || !allowed}
            data-testid="pr-comment-input"
            onChange={(event) => setBody(event.target.value)}
          />
        ) : (
          <div
            className="min-h-[108px] rounded-2 border border-border-1 bg-surface-well px-3 py-2 text-sm text-fg-1"
            data-testid="pr-comment-preview"
          >
            {body.trim() ? (
              <Markdown text={body} />
            ) : (
              <span className="text-fg-3">Nothing to preview.</span>
            )}
          </div>
        )}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-2xs text-fg-3">
            File uploads are not available through GitHub’s public comment API.
          </span>
          <div className="flex items-center gap-2">
            <Select
              value={action}
              options={ACTIONS}
              disabled={busy}
              aria-label="Comment action"
              data-testid="pr-comment-action"
              onChange={(event) =>
                setAction(event.target.value as ComposerAction)
              }
            />
            <Button
              variant={action === 'request_changes' ? 'danger' : 'primary'}
              disabled={disabled}
              data-testid="pr-comment-submit"
              onClick={() => void submit().catch(() => undefined)}
            >
              {busy
                ? 'Submitting…'
                : ACTIONS.find((option) => option.value === action)?.label}
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
