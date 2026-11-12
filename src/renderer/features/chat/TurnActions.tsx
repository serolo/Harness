import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  GitFork,
  Square,
  TextSelect,
  Volume2,
} from 'lucide-react';
import { Tooltip } from '@renderer/components/ui';
import { invoke } from '@renderer/ipc';

const FEEDBACK_DURATION_MS = 3_000;

export interface TurnActionsProps {
  responseMarkdown: string;
  responseElementId: string;
  canFork: boolean;
  onFork?: () => void | Promise<void>;
  /** Controlled state used by Transcript so only one response presents as speaking. */
  isReading?: boolean;
  /** Stops an already-active response before this response starts. */
  onBeforeRead?: () => void | Promise<void>;
  onReadingChange?: (reading: boolean) => void;
}

function selectResponse(elementId: string): boolean {
  const target = document.getElementById(elementId);
  const selection = window.getSelection();
  if (!target || !selection) return false;
  const range = document.createRange();
  range.selectNodeContents(target);
  selection.removeAllRanges();
  selection.addRange(range);
  return true;
}

export function TurnActions({
  responseMarkdown,
  responseElementId,
  canFork,
  onFork,
  isReading,
  onBeforeRead,
  onReadingChange,
}: TurnActionsProps): React.JSX.Element {
  const [internalReading, setInternalReading] = useState(false);
  const [announcement, setAnnouncement] = useState({ id: 0, message: '' });
  const [forkPending, setForkPending] = useState(false);
  const [speechPending, setSpeechPending] = useState(false);
  const feedbackTimeoutRef = useRef<number | undefined>(undefined);
  const forkPendingRef = useRef(false);
  const speechPendingRef = useRef(false);
  const reading = isReading ?? internalReading;
  // Chromium can leave `navigator.platform` empty (and the property is deprecated),
  // so use the user agent only as a fallback. A populated platform remains
  // authoritative, which prevents a stale UA token from exposing macOS actions.
  const reportedPlatform = navigator.platform || navigator.userAgent;
  const isMacOS = /mac|darwin/i.test(reportedPlatform);

  const announce = (message: string): void => {
    if (feedbackTimeoutRef.current !== undefined) {
      window.clearTimeout(feedbackTimeoutRef.current);
    }
    // The id changes even when the message does not, so repeated actions produce a
    // fresh live-region update instead of being coalesced by assistive technology.
    setAnnouncement((current) => ({ id: current.id + 1, message }));
    feedbackTimeoutRef.current = window.setTimeout(() => {
      setAnnouncement((current) => ({
        id: current.id,
        message: '',
      }));
      feedbackTimeoutRef.current = undefined;
    }, FEEDBACK_DURATION_MS);
  };

  useEffect(
    () => () => {
      if (feedbackTimeoutRef.current !== undefined) {
        window.clearTimeout(feedbackTimeoutRef.current);
      }
    },
    [],
  );

  const copyResponse = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(responseMarkdown);
      announce('Copied');
    } catch {
      announce('Copy unavailable');
    }
  };

  const forkFromHere = async (): Promise<void> => {
    if (forkPendingRef.current || !onFork) return;
    forkPendingRef.current = true;
    setForkPending(true);
    try {
      await onFork();
      announce('Forked chat opened');
    } catch {
      announce('Unable to fork from this turn');
    } finally {
      forkPendingRef.current = false;
      setForkPending(false);
    }
  };

  const selectResponseText = (): void => {
    if (!selectResponse(responseElementId)) {
      announce('Response selection unavailable');
      return;
    }
    announce('Response text selected');
  };

  const setReading = (nextReading: boolean): void => {
    if (isReading === undefined) setInternalReading(nextReading);
    onReadingChange?.(nextReading);
  };

  const toggleNativeSpeech = async (): Promise<void> => {
    if (speechPendingRef.current) return;
    const action = reading ? 'stop' : 'start';
    if (action === 'start' && !selectResponse(responseElementId)) {
      announce('Response selection unavailable');
      return;
    }
    speechPendingRef.current = true;
    setSpeechPending(true);
    try {
      if (action === 'start') {
        if (onBeforeRead) await onBeforeRead();
        // Awaiting the previous response's stop can move focus or collapse the DOM
        // selection. Reapply this response boundary immediately before AppKit reads it.
        if (!selectResponse(responseElementId)) {
          announce('Response selection unavailable');
          return;
        }
      }
      await invoke('speech:control', { action });
      setReading(action === 'start');
      announce(action === 'start' ? 'Reading response' : 'Speech stopped');
    } catch {
      announce('Native speech unavailable');
    } finally {
      speechPendingRef.current = false;
      setSpeechPending(false);
    }
  };

  const buttonClass =
    'inline-flex h-8 w-8 items-center justify-center rounded-2 text-fg-3 transition-colors hover:bg-bg-3 hover:text-fg-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

  return (
    <div className="flex min-h-8 items-center gap-1" data-testid="turn-actions">
      <Tooltip content="Copy response" side="bottom" asChild>
        <button
          type="button"
          className={buttonClass}
          aria-label="Copy response"
          onClick={() => void copyResponse()}
        >
          {announcement.message === 'Copied' ? (
            <Check className="h-4 w-4" aria-hidden />
          ) : (
            <Copy className="h-4 w-4" aria-hidden />
          )}
        </button>
      </Tooltip>

      {canFork && onFork ? (
        <Tooltip content="Fork from here" side="bottom" asChild>
          <button
            type="button"
            className={buttonClass}
            aria-label="Fork from here"
            aria-busy={forkPending}
            disabled={forkPending}
            onClick={() => void forkFromHere()}
          >
            <GitFork className="h-4 w-4" aria-hidden />
          </button>
        </Tooltip>
      ) : null}

      {isMacOS ? (
        <Tooltip
          content={reading ? 'Stop read aloud' : 'Read aloud'}
          side="bottom"
          asChild
        >
          <button
            type="button"
            className={buttonClass}
            aria-label={reading ? 'Stop read aloud' : 'Read aloud'}
            aria-busy={speechPending}
            disabled={speechPending}
            onClick={() => void toggleNativeSpeech()}
          >
            {reading ? (
              <Square className="h-3.5 w-3.5 fill-current" aria-hidden />
            ) : (
              <Volume2 className="h-4 w-4" aria-hidden />
            )}
          </button>
        </Tooltip>
      ) : null}

      <Tooltip content="Select response text" side="bottom" asChild>
        <button
          type="button"
          className={buttonClass}
          aria-label="Select response text"
          onClick={selectResponseText}
        >
          <TextSelect className="h-4 w-4" aria-hidden />
        </button>
      </Tooltip>

      <span className="sr-only" role="status" aria-live="polite">
        {announcement.message ? (
          <span key={announcement.id}>{announcement.message}</span>
        ) : null}
      </span>
    </div>
  );
}
