import { useState } from 'react';
import { Button } from '@renderer/components/ui';
import type { RenderedTurn } from '@renderer/stores/chat';
import { OnboardingLoginTerminal } from '../onboarding/OnboardingLoginTerminal';

export function needsClaudeLogin(turn: RenderedTurn): boolean {
  return (
    turn.harness === 'claude_code' &&
    turn.status === 'error' &&
    turn.events.some(
      (event) =>
        event.kind === 'error' &&
        /failed to authenticate: this login reached its time limit|failed to authenticate:[^\n]*claude auth login|not logged in[. ·—-]+please run \/login/i.test(
          event.message,
        ),
    )
  );
}

export function ClaudeLoginRecovery({
  onRetry,
}: {
  onRetry?: () => Promise<void>;
}): React.JSX.Element {
  const [state, setState] = useState<
    'idle' | 'login' | 'failed' | 'ready' | 'sending' | 'retryFailed'
  >('idle');
  const signedIn =
    state === 'ready' || state === 'sending' || state === 'retryFailed';
  return (
    <section
      aria-label="Claude Code sign-in"
      className="mx-6 my-3 rounded-3 border border-border-1 bg-surface-panel p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div aria-live="polite">
          <p className="text-sm font-medium text-fg-1">
            {signedIn
              ? 'Signed in to Claude Code'
              : 'Claude Code needs you to sign in again'}
          </p>
          <p className="text-xs text-fg-2">
            {state === 'failed'
              ? 'Sign-in was not completed. Please try again.'
              : state === 'retryFailed'
                ? 'Could not resend the message. Try again.'
                : signedIn
                  ? onRetry
                    ? 'Your message has not been resent.'
                    : 'Send your message again with any attachments.'
                  : 'Sign in here to continue in this chat. Your draft will stay in place.'}
          </p>
        </div>
        {signedIn
          ? onRetry && (
              <Button
                variant="primary"
                disabled={state === 'sending'}
                onClick={() => {
                  setState('sending');
                  void onRetry().catch(() => setState('retryFailed'));
                }}
              >
                Retry message
              </Button>
            )
          : state !== 'login' && (
              <Button variant="primary" onClick={() => setState('login')}>
                Sign in to Claude Code
              </Button>
            )}
      </div>
      {state === 'login' && (
        <OnboardingLoginTerminal
          provider="claude"
          method="cli"
          force
          onFinished={(ok) => setState(ok ? 'ready' : 'failed')}
          onClose={() => setState('idle')}
          onError={() => setState('failed')}
        />
      )}
    </section>
  );
}
