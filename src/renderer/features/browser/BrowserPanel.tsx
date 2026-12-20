import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  Check,
  Globe,
  LoaderCircle,
  RotateCw,
  Route,
  X,
} from 'lucide-react';
import { Button, IconButton, Input, Textarea } from '@renderer/components/ui';
import { useBrowser } from './useBrowser';

interface BrowserPanelProps {
  workspaceId: string;
  contextId: string;
  requestId?: string;
}

export function BrowserPanel({
  workspaceId,
  contextId,
  requestId,
}: BrowserPanelProps): React.JSX.Element {
  const [reviewing, setReviewing] = useState(false);
  const { viewport, state, ready, send, error, clearError } = useBrowser(
    workspaceId,
    contextId,
    reviewing,
    requestId,
  );
  const [draft, setDraft] = useState<string>();
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [submitted, setSubmitted] = useState<string>();
  const steps = state?.steps ?? [];
  const url = state?.url ?? '';
  const paused = state?.sharingPaused ?? false;
  const address = draft ?? url;
  const issue = error || (!reviewing && state?.error);
  const proposal = {
    action: 'propose' as const,
    title: title.trim(),
    note: note.trim(),
    steps,
  };
  const fingerprint = JSON.stringify(proposal);
  const saved = submitted === fingerprint;

  async function propose(): Promise<void> {
    if (saving || saved || !steps.length || !proposal.title) return;
    setSaving(true);
    if (await send(proposal)) setSubmitted(fingerprint);
    setSaving(false);
  }

  return (
    <section
      className="flex h-full min-w-0 flex-col bg-surface-panel"
      aria-label="Browser"
      data-testid="browser-panel"
    >
      {!reviewing && (
        <form
          onBlur={(event) => {
            // A draft must not impersonate the displayed site's address.
            if (!event.currentTarget.contains(event.relatedTarget))
              setDraft(undefined);
          }}
          className="flex shrink-0 items-center gap-0.5 px-2 pt-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!ready || !address.trim()) return;
            setDraft(undefined);
            void send({ action: 'navigate', url: address.trim() });
          }}
        >
          <IconButton
            label="Back"
            disabled={!state?.canGoBack}
            onClick={() => void send({ action: 'back' })}
          >
            <ArrowLeft size={15} />
          </IconButton>
          <IconButton
            label="Forward"
            disabled={!state?.canGoForward}
            onClick={() => void send({ action: 'forward' })}
          >
            <ArrowRight size={15} />
          </IconButton>
          <IconButton
            label={state?.loading ? 'Stop loading' : 'Reload'}
            disabled={!url && !state?.loading}
            onClick={() =>
              void send({ action: state?.loading ? 'stop' : 'reload' })
            }
          >
            {state?.loading ? <X size={15} /> : <RotateCw size={14} />}
          </IconButton>
          <Input
            className="ml-1 min-w-0 flex-1"
            aria-label="Browser address"
            autoFocus={!requestId}
            autoComplete="off"
            spellCheck={false}
            placeholder="Enter URL"
            maxLength={4096}
            value={address}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => setDraft(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setDraft(undefined);
            }}
          />
          <IconButton
            type="submit"
            label="Go"
            disabled={!ready || !address.trim()}
          >
            <ArrowRight size={15} />
          </IconButton>
        </form>
      )}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-1 border-b border-border-1 p-2">
        {reviewing ? (
          <>
            <Button
              size="sm"
              variant="ghost"
              disabled={saving}
              onClick={() => {
                clearError();
                setReviewing(false);
              }}
            >
              <ArrowLeft size={14} /> Back to page
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={saving || !steps.length}
              onClick={async () => {
                if (await send({ action: 'clear' })) {
                  setTitle('');
                  setNote('');
                  setReviewing(false);
                }
              }}
            >
              Clear steps
            </Button>
          </>
        ) : (
          <>
            <Button
              size="sm"
              variant={paused ? 'primary' : 'ghost'}
              disabled={
                !ready || (paused && (state?.loading || draft !== undefined))
              }
              title={
                paused
                  ? 'Allow this chat to use the site from your next message'
                  : 'Keep browsing without giving this chat access'
              }
              onClick={() =>
                void send({
                  action: 'share',
                  enabled: paused,
                  expectedUrl: url,
                })
              }
            >
              <Bot size={15} /> {paused ? 'Resume sharing' : 'Pause sharing'}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label="Review steps"
              title="Review this path for Knowledge. Chat access stops during review."
              disabled={!steps.length}
              onClick={() => {
                clearError();
                setReviewing(true);
              }}
            >
              <Route size={14} /> {steps.length}{' '}
              {steps.length === 1 ? 'step' : 'steps'}
            </Button>
          </>
        )}
      </div>
      {(state?.shared || paused) && !reviewing && (
        <p
          role="status"
          className="bg-accent-muted px-3 py-2 text-xs text-fg-1"
        >
          {paused
            ? 'Sharing paused. This chat cannot use the browser.'
            : 'Shared with this chat. Claude Code or Codex can use this site from your next message outside plan mode.'}
        </p>
      )}
      {issue && (
        <p
          role="alert"
          className="break-words bg-danger-muted px-3 py-2 text-xs text-danger"
        >
          {issue}
        </p>
      )}
      {reviewing ? (
        <form
          className="min-h-0 flex-1 space-y-4 overflow-auto p-4 text-sm text-fg-2"
          onSubmit={(event) => {
            event.preventDefault();
            void propose();
          }}
        >
          <div>
            <h2 className="mb-1 text-base font-semibold text-fg-1">
              Validation path
            </h2>
            <p>
              Check the last 40 steps for private details. Only approved
              proposals become searchable in project Knowledge.
            </p>
          </div>
          <ol className="list-decimal space-y-2 break-words rounded-2 border border-border-1 bg-surface-well py-3 pl-10 pr-3 font-mono text-xs marker:text-fg-3">
            {steps.map((step, index) => (
              <li key={index}>{step}</li>
            ))}
          </ol>
          <label className="block">
            Validation title
            <Input
              className="mt-1 w-full"
              placeholder="Check the checkout flow"
              required
              maxLength={80}
              value={title}
              disabled={saving}
              onChange={(event) => setTitle(event.currentTarget.value)}
            />
          </label>
          <label className="block">
            Notes (optional)
            <Textarea
              className="mt-1 w-full"
              placeholder="What should happen? What did you observe?"
              rows={4}
              maxLength={500}
              value={note}
              disabled={saving}
              onChange={(event) => setNote(event.currentTarget.value)}
            />
          </label>
          {saved ? (
            <p role="status" className="flex items-center gap-2 text-ok">
              <Check size={16} /> Pending review in More → Knowledge → Review.
            </p>
          ) : (
            <Button
              type="submit"
              size="sm"
              variant="primary"
              disabled={saving || !title.trim() || !steps.length}
            >
              {saving ? 'Submitting…' : 'Propose to Knowledge'}
            </Button>
          )}
        </form>
      ) : (
        <div
          className="min-h-0 flex-1 overflow-auto bg-surface-app"
          ref={viewport}
          data-testid="browser-viewport"
        >
          {!url && !state?.loading ? (
            <div className="mx-auto flex min-h-full max-w-xs flex-col items-center justify-center gap-3 p-5 text-center text-sm text-fg-2">
              <Globe size={28} className="text-fg-3" strokeWidth={1.5} />
              <h2 className="text-base font-semibold text-fg-1">
                Test a page beside your chat
              </h2>
              <p>
                Enter a site address or local server URL like{' '}
                <code className="text-fg-1">localhost:3000</code>.
              </p>
              <p>
                {paused
                  ? 'Resume sharing to let this chat use the site.'
                  : 'Sites you open are automatically shared with this chat. You can pause sharing before opening a site.'}{' '}
                Review steps before closing or switching chats to keep a path in
                Knowledge.
              </p>
            </div>
          ) : state?.loading ? (
            <LoaderCircle
              aria-label="Loading page"
              className="mx-auto mt-8 animate-spin text-fg-3"
              size={18}
            />
          ) : null}
        </div>
      )}
    </section>
  );
}
