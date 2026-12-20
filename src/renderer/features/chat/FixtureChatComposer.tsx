import { useId } from 'react';
import { ArrowUp, Square } from 'lucide-react';
import { Button } from '@renderer/components/ui';
import {
  validFixturePrompt,
  type FixtureComposerState,
} from './useFixtureChatStream';

type Props = FixtureComposerState & {
  refresh: () => void;
};

export function FixtureChatComposer({
  draft,
  setDraft,
  phase,
  resuming,
  blocked,
  draftOnly,
  firstMessage,
  uncertain,
  canRefresh,
  refresh,
  submit,
  interrupt,
}: Props): React.JSX.Element {
  const hint = useId();
  const invalid = draft.trim() !== '' && !validFixturePrompt(draft);
  const canSend =
    !draftOnly &&
    !blocked &&
    !phase &&
    !uncertain &&
    !invalid &&
    draft.trim() !== '';
  const force = phase === 'force';
  return (
    <form
      className="mx-auto w-full max-w-[1120px] shrink-0 px-6 pb-4"
      aria-label="Offline simulated chat"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSend && !firstMessage) submit();
      }}
    >
      <div className="rounded-3 border border-border-2 bg-surface-panel p-3 focus-within:border-accent">
        <textarea
          aria-label="Test message"
          aria-describedby={hint}
          aria-invalid={invalid}
          data-testid="chat-fixture-prompt"
          rows={2}
          placeholder="Type a test message…"
          className="w-full resize-none bg-transparent text-sm text-fg-1 outline-none placeholder:text-fg-3"
          readOnly={(!!phase && !resuming) || uncertain}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key !== 'Enter' ||
              event.shiftKey ||
              event.nativeEvent.isComposing ||
              event.keyCode === 229
            )
              return;
            event.preventDefault();
            if (canSend && !firstMessage) submit();
          }}
        />
        <div className="flex items-center justify-between gap-3">
          <span id={hint} role="status" className="text-xs text-fg-3">
            {uncertain
              ? 'Couldn’t confirm this turn. Refresh saved history before sending again.'
              : draftOnly
                ? 'Draft only. This tab cannot send. Reloading discards your draft.'
                : blocked && !phase
                  ? 'Wait for the current reply or tab change to finish before sending.'
                  : invalid
                    ? 'Use plain text up to 1,024 UTF-8 bytes. Only line breaks are allowed as control characters.'
                    : 'Use test text only. Quitting discards these messages.'}
          </span>
          {uncertain ? (
            <Button
              data-testid="chat-fixture-refresh"
              disabled={!canRefresh}
              onClick={refresh}
            >
              Refresh
            </Button>
          ) : phase ? (
            <Button
              data-testid={force ? 'chat-fixture-force' : 'chat-fixture-stop'}
              variant={force ? 'danger' : 'secondary'}
              disabled={phase !== 'sending' && !force}
              onClick={interrupt}
            >
              <Square size={12} aria-hidden />
              {force
                ? 'Force stop'
                : phase === 'confirming'
                  ? 'Saving…'
                  : phase === 'sending'
                    ? 'Stop'
                    : 'Stopping…'}
            </Button>
          ) : (
            // Retire the Send DOM target before Stop becomes available.
            // A duplicate activation must never interrupt the new reply.
            <Button
              key="send"
              type={firstMessage ? 'button' : 'submit'}
              onClick={firstMessage && canSend ? submit : undefined}
              data-testid="chat-fixture-send"
              variant="primary"
              disabled={!canSend}
            >
              <ArrowUp size={14} aria-hidden />
              {firstMessage ? 'Send first message' : 'Send'}
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}
