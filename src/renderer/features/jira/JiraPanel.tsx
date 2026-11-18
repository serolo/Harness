import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ExternalLink, RefreshCw, Ticket } from 'lucide-react';

import type { JiraIssueDetails, JiraIssueSummary } from '@shared/jira';
import type { Workspace } from '@shared/models';
import { Button, Input } from '@renderer/components/ui';
import { invoke, onEvent } from '@renderer/ipc';
import { JiraActivity } from './JiraActivity';
import { JiraDetailsView } from './JiraDetailsView';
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
  const [details, setDetails] = useState<JiraIssueDetails | null>(null);
  const [recent, setRecent] = useState<JiraIssueSummary[]>([]);
  const [exact, setExact] = useState('');
  const [comment, setComment] = useState('');
  const [targetStatus, setTargetStatus] = useState('');
  const [confirmStatus, setConfirmStatus] = useState<string | null>(null);
  const [mutationBusy, setMutationBusy] = useState(false);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);
  const activeIssueKey = useRef<string | null>(null);
  const generation = useRef(0);

  const loadWorkspace = useCallback(
    async (
      expectedGeneration = generation.current,
    ): Promise<Workspace | null> => {
      const next = await invoke('workspace:get', { id: workspaceId });
      if (generation.current !== expectedGeneration) return next;
      const nextIssueKey = next?.jiraIssue?.key ?? null;
      if (activeIssueKey.current !== nextIssueKey) {
        request.current += 1;
        setDetails(null);
        setComment('');
      }
      activeIssueKey.current = nextIssueKey;
      setWorkspace(next);
      return next;
    },
    [workspaceId],
  );

  const loadDetails = useCallback(
    async (expectedGeneration = generation.current): Promise<void> => {
      const isCurrentGeneration = generation.current === expectedGeneration;
      const id = isCurrentGeneration ? ++request.current : request.current;
      if (isCurrentGeneration) setDetailsLoading(true);
      try {
        const next = await invoke('jira:getDetails', { workspaceId });
        if (
          request.current === id &&
          generation.current === expectedGeneration
        ) {
          setDetails(next);
          setError(null);
        }
      } catch (reason) {
        if (request.current === id && generation.current === expectedGeneration)
          setError(message(reason));
      } finally {
        if (request.current === id && generation.current === expectedGeneration)
          setDetailsLoading(false);
      }
    },
    [workspaceId],
  );

  const loadRecent = useCallback(
    async (expectedGeneration = generation.current): Promise<void> => {
      if (!projectId) {
        if (generation.current === expectedGeneration) setRecent([]);
        return;
      }
      const requestedProjectId = projectId;
      try {
        const next = await invoke('jira:listIssues', {
          projectId: requestedProjectId,
        });
        if (generation.current === expectedGeneration) setRecent(next);
      } catch (reason) {
        if (generation.current === expectedGeneration)
          setError(message(reason));
      }
    },
    [projectId],
  );

  useEffect(() => {
    const effectGeneration = ++generation.current;
    request.current += 1;
    activeIssueKey.current = null;
    setWorkspace(null);
    setDetails(null);
    setRecent([]);
    setComment('');
    setTargetStatus('');
    setConfirmStatus(null);
    setMutationBusy(false);
    setError(null);
    void Promise.all([
      loadWorkspace(effectGeneration),
      loadRecent(effectGeneration),
    ])
      .then(([next]) => {
        if (next?.jiraIssue) void loadDetails(effectGeneration);
      })
      .catch((reason) => {
        if (generation.current === effectGeneration) setError(message(reason));
      });
    const off = onEvent('workspace:updated', ({ workspace: next }) => {
      if (next.id !== workspaceId) return;
      const nextIssueKey = next.jiraIssue?.key ?? null;
      const associationChanged = activeIssueKey.current !== nextIssueKey;
      if (associationChanged) {
        request.current += 1;
        setDetails(null);
        setComment('');
        activeIssueKey.current = nextIssueKey;
      }
      setWorkspace(next);
      if (!next.jiraIssue) {
        return;
      }
      if (associationChanged) void loadDetails();
    });
    return () => {
      generation.current += 1;
      request.current += 1;
      off();
    };
  }, [loadDetails, loadRecent, loadWorkspace, workspaceId]);

  async function mutate(
    action: () => Promise<unknown>,
    refresh = true,
  ): Promise<boolean> {
    const operationGeneration = generation.current;
    setMutationBusy(true);
    setError(null);
    try {
      await action();
      if (generation.current !== operationGeneration) return false;
      const next = await loadWorkspace(operationGeneration);
      if (
        generation.current === operationGeneration &&
        refresh &&
        next?.jiraIssue
      )
        await loadDetails(operationGeneration);
      return generation.current === operationGeneration;
    } catch (reason) {
      if (generation.current === operationGeneration) setError(message(reason));
      return false;
    } finally {
      if (generation.current === operationGeneration) setMutationBusy(false);
    }
  }

  function attach(value: string): void {
    void mutate(() =>
      invoke('jira:attach', { workspaceId, issueKeyOrUrl: value }),
    ).then((ok) => {
      if (ok) setExact('');
    });
  }

  const issue = workspace?.jiraIssue ?? null;
  const jiraSettings = useProjectJiraSettings(issue ? projectId : null);
  const presentation = issue
    ? jiraStatusPresentation(issue.status, jiraSettings.statusColors)
    : null;

  return (
    <div
      className="min-h-0 flex-1 overflow-y-auto p-5"
      data-testid="jira-panel"
    >
      {issue ? (
        <>
          <header
            className={`rounded-3 border p-4 ${presentation?.surfaceClass ?? 'border-border-1 bg-surface-panel'}`}
            data-testid="jira-issue-card"
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Ticket
                    className={`h-4 w-4 ${presentation?.iconClass ?? 'text-fg-3'}`}
                    aria-hidden
                  />
                  <span className="text-sm font-semibold text-fg-2">
                    {issue.key}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs ${presentation?.badgeClass ?? 'bg-bg-4 text-fg-2'}`}
                    data-testid="jira-issue-status"
                  >
                    {issue.status}
                  </span>
                </div>
                <h1 className="mt-2 font-display text-xl font-semibold leading-tight text-fg-1">
                  {details?.title ?? issue.title}
                </h1>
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
                  disabled={mutationBusy || detailsLoading}
                  data-testid="jira-refresh"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Refresh
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => void invoke('jira:openIssue', { workspaceId })}
                  data-testid="jira-open"
                >
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden /> Open in
                  Jira
                </Button>
              </div>
            </div>
          </header>

          {details ? (
            <>
              <JiraDetailsView details={details} />
              <JiraActivity
                comments={details.comments}
                draft={comment}
                busy={mutationBusy}
                onDraftChange={setComment}
                onSubmit={() => {
                  const body = comment.trim();
                  void mutate(() =>
                    invoke('jira:comment', { workspaceId, body }),
                  ).then((ok) => {
                    if (ok) setComment('');
                  });
                }}
              />
            </>
          ) : detailsLoading ? (
            <div className="py-12 text-center text-sm text-fg-3">
              Loading Jira details…
            </div>
          ) : null}

          <details className="mt-8 border-t border-border-1 pt-5">
            <summary className="flex cursor-pointer list-none items-center gap-2 text-xs font-semibold uppercase tracking-caps text-fg-3">
              <ChevronDown className="h-3.5 w-3.5" aria-hidden /> Issue actions
            </summary>
            <div className="mt-4 space-y-5">
              <IssueAssociation
                issue={issue}
                exact={exact}
                busy={mutationBusy}
                recent={recent}
                onExactChange={setExact}
                onAttach={attach}
                onDetach={() => {
                  if (
                    window.confirm(`Detach ${issue.key} from this workspace?`)
                  )
                    void mutate(
                      () => invoke('jira:detach', { workspaceId }),
                      false,
                    );
                }}
              />
              <section>
                <h3 className="text-xs font-semibold uppercase tracking-caps text-fg-3">
                  Transition
                </h3>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Input
                    value={targetStatus}
                    maxLength={120}
                    onChange={(event) => {
                      setTargetStatus(event.target.value);
                      setConfirmStatus(null);
                    }}
                    placeholder="In Progress"
                    disabled={mutationBusy}
                    data-testid="jira-transition-status"
                    className="min-w-48 flex-1"
                  />
                  {confirmStatus === targetStatus.trim() &&
                  confirmStatus !== '' ? (
                    <Button
                      type="button"
                      variant="primary"
                      disabled={mutationBusy}
                      onClick={() =>
                        void mutate(() =>
                          invoke('jira:transition', {
                            workspaceId,
                            targetStatus: confirmStatus,
                          }),
                        ).then((ok) => {
                          if (ok) {
                            setTargetStatus('');
                            setConfirmStatus(null);
                          }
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
                      disabled={mutationBusy || targetStatus.trim() === ''}
                      onClick={() => setConfirmStatus(targetStatus.trim())}
                      data-testid="jira-transition-request"
                    >
                      Review transition
                    </Button>
                  )}
                </div>
              </section>
            </div>
          </details>
        </>
      ) : (
        <>
          <div className="border-b border-border-1 pb-5 text-sm text-fg-2">
            No Jira work item is attached to this workspace.
          </div>
          <IssueAssociation
            issue={null}
            exact={exact}
            busy={mutationBusy}
            recent={recent}
            onExactChange={setExact}
            onAttach={attach}
          />
        </>
      )}

      {error ? (
        <div
          className="mt-5 flex items-center justify-between gap-3 border border-danger/30 bg-danger-muted px-3 py-2 text-sm text-danger"
          data-testid="jira-panel-error"
        >
          <span>{error}</span>
          {issue ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => void loadDetails()}
            >
              Retry
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function IssueAssociation({
  issue,
  exact,
  busy,
  recent,
  onExactChange,
  onAttach,
  onDetach,
}: {
  issue: Workspace['jiraIssue'];
  exact: string;
  busy: boolean;
  recent: JiraIssueSummary[];
  onExactChange: (value: string) => void;
  onAttach: (value: string) => void;
  onDetach?: () => void;
}): React.JSX.Element {
  return (
    <section className="mt-5">
      <h3 className="text-xs font-semibold uppercase tracking-caps text-fg-3">
        {issue ? 'Replace issue' : 'Attach issue'}
      </h3>
      <div className="mt-2 flex flex-wrap gap-2">
        <Input
          value={exact}
          onChange={(event) => onExactChange(event.target.value)}
          placeholder="TEAM-123 or active-site URL"
          disabled={busy}
          data-testid="jira-attach-input"
          className="min-w-48 flex-1"
        />
        <Button
          type="button"
          variant="primary"
          disabled={busy || exact.trim() === ''}
          onClick={() => onAttach(exact.trim())}
          data-testid="jira-attach-submit"
        >
          {issue ? 'Replace' : 'Attach'}
        </Button>
        {issue && onDetach ? (
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={onDetach}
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
                onClick={() => onAttach(row.key)}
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
  );
}

function message(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}
