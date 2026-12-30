import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, RefreshCw } from 'lucide-react';

import type { JiraCliStatus } from '@shared/jira';
import { Button } from '@renderer/components/ui';
import { invoke } from '@renderer/ipc';
import { OnboardingLoginTerminal } from '../onboarding/OnboardingLoginTerminal';
import { jiraConnectionPolicy } from './jiraConnectionPolicy';

export function JiraSettingsPanel(): React.JSX.Element {
  const [status, setStatus] = useState<JiraCliStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loginOpen, setLoginOpen] = useState(false);

  const refresh = useCallback(async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      setStatus(await invoke('jira:cliStatus', undefined));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function logout(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await invoke('jira:logout', undefined);
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setBusy(false);
    }
  }

  const policy = jiraConnectionPolicy(status, busy);
  return (
    <div className="py-5" data-testid="jira-auth-panel">
      <div className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-fg-1">Jira Cloud</h2>
          <p className="mt-1 text-sm leading-relaxed text-fg-2">
            Harness uses the official Atlassian CLI OAuth session. Jira
            credentials are never copied into Harness settings.
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => void refresh()}
          disabled={policy.disabled}
          data-testid="jira-auth-refresh"
        >
          <RefreshCw className="h-4 w-4" aria-hidden />
          Refresh
        </Button>
      </div>

      <div className="rounded-3 border border-border-1 bg-surface-well p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="text-base font-semibold text-fg-1">
                Atlassian CLI
              </h3>
              {policy.connected ? (
                <span className="rounded-full bg-ok-muted px-2 py-0.5 text-xs text-ok">
                  Connected
                </span>
              ) : (
                <span className="rounded-full bg-bg-4 px-2 py-0.5 text-xs text-fg-3">
                  Not connected
                </span>
              )}
            </div>
            <p className="mt-2 text-sm text-fg-2">
              {policy.connected && status
                ? `${status.site}${status.email ? ` · ${status.email}` : ''}`
                : (status?.message ?? 'Checking Atlassian CLI…')}
            </p>
            {status?.version ? (
              <p className="mt-1 text-xs text-fg-3">{status.version}</p>
            ) : null}
          </div>
          <div className="flex shrink-0 gap-2">
            {policy.signIn ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setLoginOpen(true)}
                disabled={policy.disabled}
                data-testid="jira-login"
              >
                {policy.signIn}
              </Button>
            ) : (
              <a
                href="https://developer.atlassian.com/cloud/acli/guides/install-acli/"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-sm font-medium text-link hover:text-link-hover"
              >
                Install ACLI
                <ExternalLink className="h-3.5 w-3.5" aria-hidden />
              </a>
            )}
            {policy.logout ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => void logout()}
                disabled={policy.disabled}
                data-testid="jira-logout"
              >
                Log out
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      {policy.connected ? (
        <div className="mt-3 flex items-start gap-3 rounded-3 border border-ok bg-ok-muted p-4">
          <CheckCircle2 className="mt-0.5 h-5 w-5 text-ok" aria-hidden />
          <div>
            <div className="text-sm font-semibold text-fg-1">
              Active site only
            </div>
            <p className="mt-1 text-xs text-fg-2">
              V1 uses the single Jira Cloud site currently active in ACLI.
              Switch back to an attached workspace&apos;s site before writing to
              it.
            </p>
          </div>
        </div>
      ) : null}

      {error ? (
        <div
          className="mt-3 rounded-2 border border-danger bg-danger-muted px-3 py-2 text-sm text-danger"
          data-testid="jira-auth-error"
        >
          {error}
        </div>
      ) : null}

      {loginOpen ? (
        <OnboardingLoginTerminal
          provider="jira"
          force
          onFinished={(authenticated) => {
            if (authenticated) void refresh();
          }}
          onClose={() => setLoginOpen(false)}
          onError={setError}
        />
      ) : null}
    </div>
  );
}
