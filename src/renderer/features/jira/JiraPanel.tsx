import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, RefreshCw, Ticket } from 'lucide-react';

import type { JiraIssueSummary } from '@shared/jira';
import type { Workspace } from '@shared/models';
import { Button, Input } from '@renderer/components/ui';
import { invoke, onEvent } from '@renderer/ipc';
import { jiraStatusPresentation } from './statusPresentation';
import { useProjectJiraSettings } from './useProjectJiraSettings';

export function JiraPanel({
  workspaceId,
  projectId,
}: {
  workspaceId: string;
  projectId: string | null;
}): React.JSX.Element {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [recent, setRecent] = useState<JiraIssueSummary[]>([]);
  const [exact, setExact] = useState('');
  const [comment, setComment] = useState('');
  const [targetStatus, setTargetStatus] = useState('');
  const [confirmStatus, setConfirmStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadWorkspace = useCallback(async (): Promise<void> => {
    setWorkspace(await invoke('workspace:get', { id: workspaceId }));
  }, [workspaceId]);

  const loadRecent = useCallback(async (): Promise<void> => {
    if (!projectId) return;
    try {
      setRecent(await invoke('jira:listIssues', { projectId }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }, [projectId]);

  useEffect(() => {
    setError(null);
    void Promise.all([loadWorkspace(), loadRecent()]).catch((reason) =>
      setError(reason instanceof Error ? reason.message : String(reason)),
    );
    const off = onEvent('workspace:updated', ({ workspace: next }) => {
      if (next.id === workspaceId) setWorkspace(next);
    });
    return off;
  }, [loadRecent, loadWorkspace, workspaceId]);

  async function mutate(action: () => Promise<unknown>): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await action();
      await loadWorkspace();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  function attach(issueKeyOrUrl: string): void {
    void mutate(() =>
      invoke('jira:attach', { workspaceId, issueKeyOrUrl }),
    ).then(() => setExact(''));
  }

  const issue = workspace?.jiraIssue ?? null;
  const jiraSettings = useProjectJiraSettings(issue ? projectId : null);
  const issuePresentation = issue
    ? jiraStatusPresentation(issue.status, jiraSettings.statusColors)
    : null;

  return (
    <div
      className="min-h-0 flex-1 overflow-y-auto p-5"
      data-testid="jira-panel"
    >
      {issue ? (
        <section
          className={`rounded-3 border p-4 ${issuePresentation?.surfaceClass ?? 'border-border-1 bg-surface-panel'}`}
          data-testid="jira-issue-card"
        >
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Ticket
                  className={`h-4 w-4 ${issuePresentation?.iconClass ?? 'text-fg-3'}`}
                  aria-hidden
                />
                <span className="text-sm font-semibold text-fg-1">
                  {issue.key}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-xs ${issuePresentation?.badgeClass ?? 'bg-bg-4 text-fg-2'}`}
                  data-testid="jira-issue-status"
                >
                  {issue.status}
                </span>
              </div>
              <p className="mt-2 text-sm text-fg-1">{issue.title}</p>
              <p className="mt-1 text-2xs text-fg-3">
                Refreshed {new Date(issue.refreshedAt).toLocaleString()}
              </p>
            </div>
            <div className="flex shrink-0 gap-1">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() =>
                  void mutate(() => invoke('jira:refresh', { workspaceId }))
                }
                disabled={busy}
                data-testid="jira-refresh"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                Refresh
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => void invoke('jira:openIssue', { workspaceId })}
                data-testid="jira-open"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                Open
              </Button>
            </div>
          </div>
        </section>
      ) : (
        <div className="rounded-3 border border-border-1 bg-surface-panel p-4 text-sm text-fg-2">
          No Jira work item is attached to this workspace.
        </div>
      )}

      <section className="mt-5">
        <h3 className="text-xs font-semibold uppercase tracking-caps text-fg-3">
          {issue ? 'Replace issue' : 'Attach issue'}
        </h3>
        <div className="mt-2 flex gap-2">
          <Input
            value={exact}
            onChange={(event) => setExact(event.target.value)}
            placeholder="TEAM-123 or active-site URL"
            disabled={busy}
            data-testid="jira-attach-input"
            className="min-w-0 flex-1"
          />
          <Button
            type="button"
            variant="primary"
            disabled={busy || exact.trim() === ''}
            onClick={() => attach(exact.trim())}
            data-testid="jira-attach-submit"
          >
            {issue ? 'Replace' : 'Attach'}
          </Button>
          {issue ? (
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                if (
                  window.confirm(`Detach ${issue.key} from this workspace?`)
                ) {
                  void mutate(() => invoke('jira:detach', { workspaceId }));
                }
              }}
              data-testid="jira-detach"
            >
              Detach
            </Button>
          ) : null}
        </div>
        {recent.length > 0 ? (
          <ul className="mt-3 space-y-1">
            {recent.map((row) => (
              <li key={row.key}>
                <button
                  type="button"
                  onClick={() => attach(row.key)}
                  disabled={busy}
                  className="flex w-full items-center justify-between gap-3 rounded-2 border border-transparent bg-surface-well px-3 py-2 text-left hover:border-border-2 disabled:opacity-50"
                  data-testid="jira-recent-item"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm text-fg-1">
                      {row.title}
                    </span>
                    <span className="text-xs text-fg-3">
                      {row.key} · {row.status}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      {issue ? (
        <>
          <section className="mt-6 border-t border-border-1 pt-5">
            <h3 className="text-xs font-semibold uppercase tracking-caps text-fg-3">
              Comment
            </h3>
            <textarea
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              maxLength={10_000}
              rows={4}
              disabled={busy}
              data-testid="jira-comment-input"
              className="mt-2 w-full resize-y rounded-2 border border-border-1 bg-surface-well px-3 py-2 text-sm text-fg-1 outline-none focus:border-accent"
            />
            <Button
              type="button"
              variant="secondary"
              disabled={busy || comment.trim() === ''}
              onClick={() =>
                void mutate(() =>
                  invoke('jira:comment', {
                    workspaceId,
                    body: comment.trim(),
                  }),
                ).then(() => setComment(''))
              }
              data-testid="jira-comment-submit"
              className="mt-2"
            >
              Add comment
            </Button>
          </section>

          <section className="mt-6 border-t border-border-1 pt-5">
            <h3 className="text-xs font-semibold uppercase tracking-caps text-fg-3">
              Transition
            </h3>
            <div className="mt-2 flex gap-2">
              <Input
                value={targetStatus}
                maxLength={120}
                onChange={(event) => {
                  setTargetStatus(event.target.value);
                  setConfirmStatus(null);
                }}
                placeholder="In Progress"
                disabled={busy}
                data-testid="jira-transition-status"
                className="min-w-0 flex-1"
              />
              {confirmStatus === targetStatus.trim() && confirmStatus !== '' ? (
                <Button
                  type="button"
                  variant="primary"
                  disabled={busy}
                  onClick={() =>
                    void mutate(() =>
                      invoke('jira:transition', {
                        workspaceId,
                        targetStatus: confirmStatus,
                      }),
                    ).then(() => {
                      setTargetStatus('');
                      setConfirmStatus(null);
                    })
                  }
                  data-testid="jira-transition-confirm"
                >
                  Confirm {confirmStatus}
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy || targetStatus.trim() === ''}
                  onClick={() => setConfirmStatus(targetStatus.trim())}
                  data-testid="jira-transition-request"
                >
                  Review transition
                </Button>
              )}
            </div>
          </section>
        </>
      ) : null}

      {error ? (
        <p
          className="mt-4 rounded-2 border border-danger/30 bg-danger-muted px-3 py-2 text-sm text-danger"
          data-testid="jira-panel-error"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
