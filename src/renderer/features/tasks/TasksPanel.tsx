// TasksPanel — the "Tasks" center-tab view for the selected workspace (Phase 12). Wires
// `useTasks(workspaceId)` to the list of TaskRows + a "New task" button + the TaskForm
// dialog (create / edit / reschedule). Fetches the effective `agent.mode` once so the
// form can show the resolved inherited mode. All main access happens inside
// `useTasks` / a one-shot `settings:getEffective`, via `@renderer/ipc`.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CircleCheck, CircleOff, History, Plus, Search } from 'lucide-react';
import type { AgentMode } from '@shared/harness';
import type { PrSummary } from '@shared/github';
import type { ScheduledTask } from '@shared/tasks';
import type {
  KnowledgeConfig,
  WikiHistoryEntry,
  WikiPage,
  WikiPageSummary,
  WikiProposal,
  WikiSearchResult,
} from '@shared/knowledge';
import { invoke, onEvent } from '@renderer/ipc';
import { getRendererTransport } from '@renderer/ipc/transport';
import { Button, PanelTab, PanelTabBar } from '@renderer/components/ui';
import { useTasks } from './useTasks';
import { TaskRow } from './TaskRow';
import { TaskForm, type TaskFormValues } from './TaskForm';
import { KnowledgeFolderBrowser } from '../knowledge/KnowledgeFolderBrowser';
import { onOfflineSettingsRecovery } from '../knowledge/offlineSettingsRecovery';
import { Markdown } from '../chat/markdown';
import { AgentsPanel } from '../agents/AgentsPanel';
import { SkillsPanel } from '../skills/SkillsPanel';
import { JiraPanel } from '../jira/JiraPanel';
import { TerminalPanel } from '../terminal/TerminalPanel';
import { PullRequestPanel } from '../github/PullRequestPanel';
import { SessionActivityMap } from '../chat/SessionActivityMap';
import { useChatStore } from '@renderer/stores/chat';
import { useHarnessCapabilities } from '@renderer/stores/harness';
import { useWorkspacesStore } from '@renderer/stores/workspaces';

export interface TasksPanelProps {
  workspaceId: string | null;
  /** Keep previously mounted terminals alive without opening the selected checkout. */
  suspended?: boolean;
  terminalVisible?: boolean;
  projectId?: string | null;
  knowledgeVisible?: boolean;
  knowledgeReviewRequestId?: number;
  pullRequestOpenRequestId?: number;
  onPullRequestOpenHandled?: () => void;
  jiraOpenRequestId?: number;
  onJiraOpenHandled?: () => void;
  onConfigureActions?: () => void;
  workspacePr?: PrSummary | null;
  requestedTab?: WorkspaceToolTab;
  showTabBar?: boolean;
}

export type WorkspaceToolTab =
  | 'activity'
  | 'terminal'
  | 'tasks'
  | 'agents'
  | 'skills'
  | 'knowledge'
  | 'jira'
  | 'pull-request';

/** The open form dialog: create, or edit a specific task (optionally on the schedule field). */
type FormState =
  | { kind: 'closed' }
  | { kind: 'create' }
  | { kind: 'edit'; task: ScheduledTask; focusSchedule: boolean };

export function TasksPanel({
  workspaceId,
  suspended = false,
  terminalVisible = true,
  projectId = null,
  knowledgeVisible = true,
  knowledgeReviewRequestId = 0,
  pullRequestOpenRequestId = 0,
  onPullRequestOpenHandled = () => {},
  jiraOpenRequestId = 0,
  onJiraOpenHandled = () => {},
  onConfigureActions = () => {},
  workspacePr = null,
  requestedTab,
  showTabBar = true,
}: TasksPanelProps): React.JSX.Element {
  const fixtureKnowledge =
    getRendererTransport().disposableFixtureKnowledge === true;
  const { tasks, loading, error, updateTask, deleteTask, runNow, markDone } =
    useTasks(suspended ? null : workspaceId);
  const [form, setForm] = useState<FormState>({ kind: 'closed' });
  const [defaultMode, setDefaultMode] = useState<AgentMode | undefined>();
  const [agentRevisions, setAgentRevisions] = useState<Map<
    string,
    string
  > | null>(null);
  const [activeTab, setActiveTab] = useState<WorkspaceToolTab>(
    requestedTab ?? 'terminal',
  );
  const [terminalWorkspaceIds, setTerminalWorkspaceIds] = useState<string[]>(
    [],
  );
  const [expandedKnowledgeFolders, setExpandedKnowledgeFolders] = useState<
    Set<string>
  >(() => new Set());
  const [activityNow, setActivityNow] = useState(Date.now);
  const activityContext = useChatStore((state) =>
    workspaceId ? state.activityContextByWorkspace[workspaceId] : undefined,
  );
  const workspaceTurns = useChatStore((state) =>
    workspaceId ? state.byWorkspace[workspaceId] : undefined,
  );
  const workspaceHarness = useWorkspacesStore(
    (state) =>
      state.workspaces.find((workspace) => workspace.id === workspaceId)
        ?.harness,
  );
  const activityTurns = useMemo(() => {
    if (!activityContext || !workspaceTurns) return [];
    if (activityContext.taskTurnIds) {
      const ownedIds = new Set(activityContext.taskTurnIds);
      return workspaceTurns.filter((turn) => ownedIds.has(turn.turnId));
    }
    return workspaceTurns.filter(
      (turn) => turn.contextId === activityContext.contextId,
    );
  }, [activityContext, workspaceTurns]);
  const activityHarness =
    activityTurns.at(-1)?.harness ??
    activityContext?.initialHarness ??
    workspaceHarness;
  const activityCapabilities = useHarnessCapabilities(activityHarness);
  const activityEvents = useMemo(
    () =>
      activityTurns.flatMap((turn) =>
        turn.events.filter((event) => event.kind === 'session_activity'),
      ),
    [activityTurns],
  );
  const activityCostMicrosByOperationId = useMemo(() => {
    const costs = new Map<string, number>();
    for (const turn of activityTurns) {
      if (turn.costMicros === undefined) continue;
      for (const event of turn.events) {
        if (event.kind === 'session_activity') {
          costs.set(event.operationId, turn.costMicros);
        }
      }
    }
    return costs;
  }, [activityTurns]);
  const activityTotalCostMicros = useMemo(() => {
    const priced = activityTurns.filter(
      (turn) => turn.costMicros !== undefined,
    );
    return priced.length === 0
      ? undefined
      : priced.reduce((sum, turn) => sum + (turn.costMicros ?? 0), 0);
  }, [activityTurns]);

  useEffect(() => {
    setExpandedKnowledgeFolders(new Set());
  }, [projectId]);

  useEffect(() => {
    if (requestedTab) setActiveTab(requestedTab);
  }, [requestedTab]);

  const hasOpenPullRequest = workspacePr?.state?.toLowerCase() === 'open';

  useEffect(() => {
    if (knowledgeReviewRequestId > 0) setActiveTab('knowledge');
  }, [knowledgeReviewRequestId]);

  useEffect(() => {
    if (pullRequestOpenRequestId > 0) {
      setActiveTab('pull-request');
      onPullRequestOpenHandled();
    }
  }, [onPullRequestOpenHandled, pullRequestOpenRequestId]);

  useEffect(() => {
    if (jiraOpenRequestId > 0) {
      setActiveTab('jira');
      onJiraOpenHandled();
    }
  }, [jiraOpenRequestId, onJiraOpenHandled]);

  useEffect(() => {
    if (suspended || activeTab !== 'terminal' || !workspaceId) return;
    setTerminalWorkspaceIds((ids) =>
      ids.includes(workspaceId) ? ids : [...ids, workspaceId],
    );
  }, [activeTab, workspaceId, suspended]);

  useEffect(() => {
    if (activeTab !== 'activity') return;
    setActivityNow(Date.now());
    const interval = window.setInterval(() => setActivityNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [activeTab]);

  // Fetch the effective agent.mode once so the inherited option shows its actual value.
  useEffect(() => {
    let active = true;
    void invoke('settings:getEffective', undefined)
      .then((s) => {
        if (active) setDefaultMode(s.agent.mode);
      })
      .catch(() => {
        /* the label just omits the resolved mode on failure */
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!projectId) {
      setAgentRevisions(new Map());
      return;
    }
    let active = true;
    const load = (): void => {
      void invoke('metaAgent:list', { projectId })
        .then((agents) => {
          if (active)
            setAgentRevisions(
              new Map(agents.map((agent) => [agent.id, agent.revision])),
            );
        })
        .catch(() => {
          // Unknown is distinct from an authoritative empty registry; a transient
          // load failure must not mark every scheduled snapshot stale.
          if (active) setAgentRevisions(null);
        });
    };
    load();
    const off = onEvent('metaAgent:changed', (event) => {
      if (event.projectId === projectId) load();
    });
    return () => {
      active = false;
      off();
    };
  }, [projectId]);

  // The terminal host survives a hidden workbench. Reset the disposable
  // browser across closure, archive, and workspace switches.
  const knowledgePanel =
    activeTab === 'knowledge' && (!fixtureKnowledge || knowledgeVisible) ? (
      <WorkspaceKnowledgeStatus
        key={
          fixtureKnowledge
            ? JSON.stringify([projectId, workspaceId])
            : undefined
        }
        projectId={projectId}
        fixtureKnowledge={fixtureKnowledge}
        reviewRequestId={knowledgeReviewRequestId}
        expandedFolders={expandedKnowledgeFolders}
        onExpandedFoldersChange={setExpandedKnowledgeFolders}
      />
    ) : null;

  if (!workspaceId) {
    // Archiving the last workspace leaves its project and sample pages active.
    if (fixtureKnowledge && knowledgePanel && projectId) {
      return (
        <div className="flex h-full min-h-0 flex-col bg-surface-app">
          {knowledgePanel}
        </div>
      );
    }
    return (
      <div
        className="flex h-full items-center justify-center p-6 text-sm text-fg-3"
        data-testid="tasks-empty-workspace"
      >
        Select a workspace to view its tasks.
      </div>
    );
  }

  async function handleSubmit(values: TaskFormValues): Promise<void> {
    if (form.kind === 'edit') {
      await updateTask({
        id: form.task.id,
        prompt: values.prompt,
        model: values.model,
        mode: values.mode,
        scheduledAt: values.scheduledAt,
        harnessOverride: values.harnessOverride,
        attachments: values.attachments,
        effort: values.effort,
        agentId: values.agentId,
      });
    } else {
      // Create: the request type uses optional fields (no null), so map null → undefined.
      await invoke('task:create', {
        workspaceId: values.workspaceId,
        prompt: values.prompt,
        model: values.model ?? undefined,
        mode: values.mode ?? undefined,
        scheduledAt: values.scheduledAt ?? undefined,
        harnessOverride: values.harnessOverride ?? undefined,
        attachments: values.attachments,
        effort: values.effort ?? undefined,
        agentId: values.agentId ?? undefined,
      });
    }
  }

  return (
    <div
      className="flex h-full min-h-0 flex-col bg-surface-app"
      data-testid="tasks-panel"
    >
      {showTabBar ? (
        <PanelTabBar
          label="Workspace tools"
          testId="workspace-tools-header"
          actions={
            activeTab === 'tasks' ? (
              <Button
                variant="primary"
                size="sm"
                data-testid="task-new"
                onClick={() => setForm({ kind: 'create' })}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden />
                New task
              </Button>
            ) : null
          }
        >
          <PanelTab
            active={activeTab === 'activity'}
            testId="workspace-tab-activity"
            onClick={() => setActiveTab('activity')}
          >
            Live session
          </PanelTab>
          <PanelTab
            active={activeTab === 'terminal'}
            testId="workspace-tab-terminal"
            onClick={() => setActiveTab('terminal')}
          >
            Terminal
          </PanelTab>
          <PanelTab
            active={activeTab === 'tasks'}
            testId="workspace-tab-tasks"
            onClick={() => setActiveTab('tasks')}
          >
            Tasks
          </PanelTab>
          <PanelTab
            active={activeTab === 'agents'}
            testId="workspace-tab-agents"
            onClick={() => setActiveTab('agents')}
          >
            Agents
          </PanelTab>
          <PanelTab
            active={activeTab === 'skills'}
            testId="workspace-tab-skills"
            onClick={() => setActiveTab('skills')}
          >
            Skills
          </PanelTab>
          <PanelTab
            active={activeTab === 'jira'}
            testId="workspace-tab-jira"
            onClick={() => setActiveTab('jira')}
          >
            Jira
          </PanelTab>
          <PanelTab
            active={activeTab === 'pull-request'}
            testId="workspace-tab-pull-request"
            onClick={() => setActiveTab('pull-request')}
          >
            Pull Request
          </PanelTab>
          <PanelTab
            active={activeTab === 'knowledge'}
            testId="workspace-tab-knowledge"
            onClick={() => setActiveTab('knowledge')}
          >
            Knowledge
          </PanelTab>
        </PanelTabBar>
      ) : activeTab === 'tasks' ? (
        <div className="flex h-11 shrink-0 items-center justify-end border-b border-border-1 px-3">
          <Button
            variant="primary"
            size="sm"
            data-testid="task-new"
            onClick={() => setForm({ kind: 'create' })}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden />
            New task
          </Button>
        </div>
      ) : null}

      {activeTab === 'activity' ? (
        <div
          className="min-h-0 flex-1 overflow-hidden p-3"
          data-testid="workspace-activity-content"
        >
          {activityContext ? (
            <SessionActivityMap
              events={activityEvents}
              now={activityNow}
              fidelity={activityCapabilities?.activityFidelity}
              contextLabel={activityContext.label}
              harness={activityHarness}
              costMicrosByOperationId={activityCostMicrosByOperationId}
              totalCostMicros={activityTotalCostMicros}
              embedded
            />
          ) : (
            <div
              className="flex h-full min-h-48 items-center justify-center rounded-3 border border-border-1 bg-surface-panel p-6 text-center text-sm text-fg-3"
              data-testid="session-activity-context-empty"
            >
              Select a chat or task tab to view its session activity.
            </div>
          )}
        </div>
      ) : null}

      <div
        className={`min-h-0 flex-1 ${activeTab === 'terminal' ? '' : 'hidden'}`}
        data-testid="workspace-terminal-content"
      >
        {terminalWorkspaceIds.map((terminalWorkspaceId) => (
          <div
            key={terminalWorkspaceId}
            className={
              terminalWorkspaceId === workspaceId ? 'h-full' : 'hidden'
            }
          >
            <TerminalPanel
              workspaceId={terminalWorkspaceId}
              closeEligible={
                terminalVisible &&
                !suspended &&
                activeTab === 'terminal' &&
                workspaceId === terminalWorkspaceId
              }
              collapsed={false}
              embedded
              onConfigureActions={onConfigureActions}
              onToggleCollapsed={() => {}}
            />
          </div>
        ))}
      </div>

      {suspended ||
      activeTab === 'activity' ||
      activeTab === 'terminal' ? null : activeTab === 'agents' ? (
        <AgentsPanel projectId={projectId} workspaceId={workspaceId} />
      ) : activeTab === 'skills' ? (
        <SkillsPanel workspaceId={workspaceId} />
      ) : activeTab === 'jira' ? (
        <JiraPanel workspaceId={workspaceId} projectId={projectId} />
      ) : activeTab === 'pull-request' ? (
        hasOpenPullRequest && workspacePr ? (
          <PullRequestPanel
            workspaceId={workspaceId}
            pullRequest={workspacePr}
          />
        ) : (
          <div
            className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-8 text-center"
            data-testid="pull-request-unavailable"
          >
            <p className="text-sm font-semibold text-fg-1">
              No pull request found
            </p>
            <p className="max-w-sm text-xs leading-relaxed text-fg-3">
              Push this workspace branch and create a pull request to review it
              here.
            </p>
          </div>
        )
      ) : activeTab === 'knowledge' ? (
        knowledgePanel
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {error ? (
            <div
              className="flex h-full items-center justify-center p-6 text-sm text-danger"
              data-testid="tasks-error"
            >
              Could not load tasks.
            </div>
          ) : loading && tasks.length === 0 ? (
            <div
              className="flex h-full items-center justify-center p-6 text-sm text-fg-3"
              data-testid="tasks-loading"
            >
              Loading tasks…
            </div>
          ) : tasks.length === 0 ? (
            <div
              className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-fg-3"
              data-testid="tasks-empty"
            >
              <p>No tasks yet.</p>
              <p className="text-2xs">
                Create a task to run a prompt on a schedule, or on demand.
              </p>
            </div>
          ) : (
            tasks.map((task) => (
              <TaskRow
                key={task.id}
                task={task}
                onRunNow={(id) => void runNow(id)}
                onMarkDone={(id) => void markDone(id)}
                onEdit={(t, focusSchedule) =>
                  setForm({
                    kind: 'edit',
                    task: t,
                    focusSchedule: focusSchedule ?? false,
                  })
                }
                onDelete={(id) => void deleteTask(id)}
                onRefreshAgent={(task) =>
                  task.agentId
                    ? void updateTask({ id: task.id, agentId: task.agentId })
                    : undefined
                }
                agentRevisionStale={
                  task.agentId != null &&
                  agentRevisions !== null &&
                  agentRevisions.get(task.agentId) !== undefined &&
                  agentRevisions.get(task.agentId) !== task.agentRevision
                }
              />
            ))
          )}
        </div>
      )}

      {!suspended && form.kind !== 'closed' ? (
        <TaskForm
          mode={form.kind === 'create' ? 'create' : 'edit'}
          initial={form.kind === 'edit' ? form.task : undefined}
          focusSchedule={form.kind === 'edit' ? form.focusSchedule : false}
          defaultAgentMode={defaultMode}
          workspaceId={workspaceId}
          projectId={projectId}
          onSubmit={handleSubmit}
          onClose={() => setForm({ kind: 'closed' })}
        />
      ) : null}
    </div>
  );
}

type KnowledgeView = 'content' | 'review' | 'history';

function offlineSearchEnabled(config: KnowledgeConfig): boolean {
  return (
    config.enabled &&
    config.search.enabled &&
    config.search.provider === 'basic'
  );
}

// One synthetic project can be reviewed in this WebView. A sidecar commit can
// outlive the panel. Keep only the in-flight selector across remounts, never
// the reason or proposal. Reconcile the currently visible Review on settlement.
interface OfflineDecision {
  projectId: string;
  proposalId: string;
  expected: 'accepted' | 'rejected';
  observed: boolean;
}
let inFlightDecision: OfflineDecision | undefined;
const onDecisionSettled = new Set<(attempt: OfflineDecision) => void>();

function WorkspaceKnowledgeStatus({
  projectId,
  fixtureKnowledge,
  reviewRequestId,
  expandedFolders,
  onExpandedFoldersChange,
}: {
  projectId: string | null;
  fixtureKnowledge: boolean;
  reviewRequestId: number;
  expandedFolders: ReadonlySet<string>;
  onExpandedFoldersChange: (folders: Set<string>) => void;
}): React.JSX.Element {
  const rejectionEnabled =
    fixtureKnowledge &&
    getRendererTransport().disposableFixtureKnowledgeRejection === true;
  const approvalEnabled =
    rejectionEnabled &&
    getRendererTransport().disposableFixtureKnowledgeApproval === true;
  const [unconfirmed, setUnconfirmed] = useState<
    OfflineDecision['expected'] | null
  >(null);
  // A delayed event can supersede the settlement read. Carry the intended
  // outcome across Review refreshes without keeping any proposal or draft.
  const reviewCheck = useRef<Pick<
    OfflineDecision,
    'proposalId' | 'expected'
  > | null>(null);
  // Only retain the selection key across an invalidation. The body may have changed.
  const readerKey = useRef<Pick<WikiPage, 'id' | 'path'> | null>(null);
  const [config, setConfig] = useState<KnowledgeConfig | null>(null);
  const [pages, setPages] = useState<WikiPageSummary[] | null>(null);
  const [pagesFailed, setPagesFailed] = useState(false);
  const [selectedPage, setSelectedPage] = useState<WikiPage | null>(null);
  const [knowledgeView, setKnowledgeView] = useState<KnowledgeView>('content');
  const offlineView = useRef<KnowledgeView>('content');
  const [history, setHistory] = useState<WikiHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const [proposals, setProposals] = useState<WikiProposal[]>([]);
  const [proposalsLoading, setProposalsLoading] = useState(false);
  const [proposalsError, setProposalsError] = useState(false);
  const [approvingProposalId, setApprovingProposalId] = useState<string | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<WikiSearchResult[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const searchDebounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  // All disposable views share one request generation so changing tabs
  // invalidates a pending page, search, History or Review read immediately.
  const contentRequest = useRef(0);

  const currentQuery = useRef('');
  const handleSearchChange = useCallback(
    (query: string): void => {
      currentQuery.current = query;
      const request = ++contentRequest.current;
      setSearchQuery(query);
      setSearchFailed(false);
      if (searchDebounce.current) clearTimeout(searchDebounce.current);
      const trimmed = query.trim();
      if (!trimmed || projectId === null) {
        setSearchResults([]);
        setSearchLoading(false);
        return;
      }
      setSearchLoading(true);
      searchDebounce.current = setTimeout(() => {
        void invoke('knowledge:search', { projectId, query: trimmed })
          .then((results) => {
            if (request !== contentRequest.current) return;
            setSearchResults(results);
            setSearchLoading(false);
          })
          .catch(() => {
            if (request !== contentRequest.current) return;
            setSearchResults([]);
            setSearchFailed(fixtureKnowledge);
            setSearchLoading(false);
          });
      }, 250);
    },
    [fixtureKnowledge, projectId],
  );

  const clearActivity = useCallback(() => {
    setUnconfirmed(null);
    setHistory([]);
    setHistoryError(false);
    setHistoryLoading(false);
    setProposals([]);
    setProposalsError(false);
    setProposalsLoading(false);
  }, []);

  const openOfflineView = useCallback(
    (view: KnowledgeView): void => {
      if (!fixtureKnowledge || projectId === null) return;
      offlineView.current = view;
      if (view !== 'review') reviewCheck.current = null;
      readerKey.current = null;
      setKnowledgeView(view);
      setSelectedPage(null);
      clearActivity();
      // Owner loss may arrive as a rejected read without a Settings event.
      // Never retain a manifest across tabs, even during an in-flight read.
      setPages(null);
      setPagesFailed(false);
      handleSearchChange('');
      const request = contentRequest.current;
      const current = () => contentRequest.current === request;
      if (view === 'history') {
        setHistoryLoading(true);
        void invoke('knowledge:history', { projectId })
          .then((items) => {
            if (current()) setHistory(items);
          })
          .catch(() => {
            if (current()) setHistoryError(true);
          })
          .finally(() => {
            if (current()) setHistoryLoading(false);
          });
      } else if (view === 'review') {
        setProposalsLoading(true);
        void invoke('knowledge:listProposals', { projectId })
          .then((items) => {
            if (!current()) return;
            const pending = items.filter(
              (item) => item.status === 'pending_review',
            );
            const attempt = inFlightDecision;
            if (
              rejectionEnabled &&
              attempt?.projectId === projectId &&
              items.some(
                (item) =>
                  item.id === attempt.proposalId &&
                  item.status === attempt.expected,
              )
            ) {
              // The event already established the outcome. A lost reply cannot undo it.
              attempt.observed = true;
            }
            const verify = reviewCheck.current;
            if (
              verify &&
              items.some(
                (item) =>
                  item.id === verify.proposalId &&
                  item.status === verify.expected,
              )
            )
              reviewCheck.current = null;
            setUnconfirmed(reviewCheck.current?.expected ?? null);
            setProposals(pending);
          })
          .catch(() => {
            if (current()) setProposalsError(true);
          })
          .finally(() => {
            if (current()) setProposalsLoading(false);
          });
      } else {
        void invoke('knowledge:listPages', { projectId })
          .then((items) => {
            if (current()) setPages(items);
          })
          .catch(() => {
            if (current()) setPagesFailed(true);
          });
      }
    },
    [
      fixtureKnowledge,
      projectId,
      clearActivity,
      handleSearchChange,
      rejectionEnabled,
    ],
  );

  useEffect(() => {
    const clearView = (): void => {
      clearActivity();
      setConfig(null);
      setPages(null);
      setPagesFailed(false);
      setSearchResults([]);
      setSearchFailed(false);
      setSearchLoading(false);
      setError(false);
    };
    const clearQuery = (): void => {
      currentQuery.current = '';
      setSearchQuery('');
    };
    setSelectedPage(null);
    readerKey.current = null;
    reviewCheck.current = null;
    offlineView.current = 'content';
    setKnowledgeView('content');
    clearQuery();
    if (projectId === null) {
      clearView();
      setLoading(false);
      return;
    }

    let revision = 0;
    const invalidate = (): void => {
      revision++;
      contentRequest.current++;
      if (searchDebounce.current) clearTimeout(searchDebounce.current);
    };
    const load = (): void => {
      // Revoke the old view and pending work before any asynchronous read.
      // An empty Settings event can affect this project even while it is off.
      invalidate();
      const request = revision;
      setLoading(true);
      clearView();
      if (approvalEnabled) setSelectedPage(null);
      void invoke('knowledge:config', { projectId })
        .then(async (nextConfig) => {
          if (request !== revision) return;
          setConfig(nextConfig);
          if (fixtureKnowledge && !offlineSearchEnabled(nextConfig))
            clearQuery();
          if (!nextConfig.enabled) {
            reviewCheck.current = null;
            readerKey.current = null;
            setSelectedPage(null);
            if (fixtureKnowledge) {
              offlineView.current = 'content';
              setKnowledgeView('content');
            }
            return;
          }
          if (fixtureKnowledge && offlineView.current !== 'content') {
            openOfflineView(offlineView.current);
            return;
          }
          if (!fixtureKnowledge) {
            await invoke('knowledge:initialize', { projectId });
          }
          if (request !== revision) return;
          const nextPages = await invoke('knowledge:listPages', { projectId });
          if (request !== revision) return;
          setPages(nextPages);
          if (fixtureKnowledge) {
            const key = readerKey.current;
            if (
              !key ||
              !nextPages.some(
                ({ id, path }) => id === key.id && path === key.path,
              )
            ) {
              readerKey.current = null;
              setSelectedPage(null);
            } else if (approvalEnabled) {
              const fresh = await invoke('knowledge:getPage', {
                projectId,
                path: key.path,
              });
              if (request !== revision) return;
              if (fresh.id === key.id && fresh.path === key.path)
                setSelectedPage(fresh);
              else readerKey.current = null;
            }
            if (currentQuery.current.trim() && offlineSearchEnabled(nextConfig))
              handleSearchChange(currentQuery.current);
          }
        })
        .catch(() => {
          if (request !== revision) return;
          setError(true);
          reviewCheck.current = null;
          readerKey.current = null;
          setSelectedPage(null);
          clearQuery();
        })
        .finally(() => {
          if (request === revision) setLoading(false);
        });
    };
    const settle = (attempt: OfflineDecision) => {
      if (attempt.projectId !== projectId) return;
      setApprovingProposalId(null);
      if (attempt.observed) return;
      if (offlineView.current === 'review') {
        reviewCheck.current = {
          proposalId: attempt.proposalId,
          expected: attempt.expected,
        };
        load();
      } else if (approvalEnabled) load();
    };
    if (rejectionEnabled) {
      onDecisionSettled.add(settle);
      setApprovingProposalId(
        inFlightDecision?.projectId === projectId
          ? inFlightDecision.proposalId
          : null,
      );
    }
    const unsubscribeDecisions = rejectionEnabled
      ? onEvent('knowledge:changed', (event) => {
          if (
            event.projectId === projectId &&
            (approvalEnabled || offlineView.current === 'review')
          )
            load();
        })
      : undefined;
    const unsubscribe = fixtureKnowledge
      ? onEvent('settings:changed', () => load())
      : undefined;
    const unsubscribeRecovery = fixtureKnowledge
      ? onOfflineSettingsRecovery((affectedProject) => {
          if (affectedProject === projectId) load();
        })
      : undefined;
    load();
    return () => {
      invalidate();
      unsubscribe?.();
      unsubscribeRecovery?.();
      unsubscribeDecisions?.();
      onDecisionSettled.delete(settle);
    };
  }, [
    projectId,
    approvalEnabled,
    rejectionEnabled,
    fixtureKnowledge,
    handleSearchChange,
    clearActivity,
    openOfflineView,
  ]);

  useEffect(() => {
    if (fixtureKnowledge || projectId === null || !config?.enabled) return;
    let active = true;
    const reload = (): void => {
      void invoke('knowledge:listPages', { projectId })
        .then((items) => {
          if (active) setPages(items);
        })
        .catch(() => {
          if (active) setError(true);
        });

      if (selectedPage !== null) {
        void invoke('knowledge:getPage', {
          projectId,
          path: selectedPage.path,
        })
          .then((page) => {
            if (active) setSelectedPage(page);
          })
          .catch(() => {
            if (active) setSelectedPage(null);
          });
      }

      if (knowledgeView === 'review') {
        void invoke('knowledge:listProposals', { projectId })
          .then((items) => {
            if (active) {
              setProposals(
                items.filter(
                  (proposal) => proposal.status === 'pending_review',
                ),
              );
              setProposalsError(false);
            }
          })
          .catch(() => {
            if (active) setProposalsError(true);
          });
      }

      if (knowledgeView === 'history') {
        void invoke('knowledge:history', { projectId })
          .then((items) => {
            if (active) {
              setHistory(items);
              setHistoryError(false);
            }
          })
          .catch(() => {
            if (active) setHistoryError(true);
          });
      }
    };
    const unsubscribe = onEvent('knowledge:changed', (event) => {
      if (event.projectId === projectId) reload();
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [
    fixtureKnowledge,
    projectId,
    config?.enabled,
    knowledgeView,
    selectedPage?.path,
  ]);

  const openPage = (path: string): void => {
    if (projectId === null) return;
    const request = ++contentRequest.current;
    void invoke('knowledge:getPage', { projectId, path })
      .then((page) => {
        if (request === contentRequest.current) {
          if (fixtureKnowledge)
            readerKey.current = { id: page.id, path: page.path };
          setSelectedPage(page);
        }
      })
      .catch(() => {
        if (request === contentRequest.current) setError(true);
      });
  };

  const openHistory = (): void => {
    setKnowledgeView('history');
    setSelectedPage(null);
    if (projectId === null || history.length > 0 || historyLoading) return;
    setHistoryError(false);
    setHistoryLoading(true);
    void invoke('knowledge:history', { projectId })
      .then(setHistory)
      .catch(() => setHistoryError(true))
      .finally(() => setHistoryLoading(false));
  };

  const loadProposals = (): void => {
    if (projectId === null || proposalsLoading) return;
    setProposalsError(false);
    setProposalsLoading(true);
    void invoke('knowledge:listProposals', { projectId })
      .then((items) =>
        setProposals(
          items.filter((proposal) => proposal.status === 'pending_review'),
        ),
      )
      .catch(() => setProposalsError(true))
      .finally(() => setProposalsLoading(false));
  };

  const openReview = (): void => {
    setKnowledgeView('review');
    setSelectedPage(null);
    loadProposals();
  };

  const approveProposal = (proposalId: string): void => {
    if (projectId === null) return;
    setApprovingProposalId(proposalId);
    void invoke('knowledge:acceptProposal', { projectId, proposalId })
      .then(async () => {
        const [nextPages, nextProposals] = await Promise.all([
          invoke('knowledge:listPages', { projectId }),
          invoke('knowledge:listProposals', { projectId }),
        ]);
        setPages(nextPages);
        setProposals(
          nextProposals.filter(
            (proposal) => proposal.status === 'pending_review',
          ),
        );
        setHistory([]);
      })
      .catch(() => setProposalsError(true))
      .finally(() => setApprovingProposalId(null));
  };

  const decideSample = (
    proposalId: string,
    expected: OfflineDecision['expected'],
    reason = '',
  ): void => {
    if (
      !rejectionEnabled ||
      projectId === null ||
      inFlightDecision ||
      offlineView.current !== 'review' ||
      !config?.enabled ||
      (expected === 'accepted'
        ? !approvalEnabled || proposalId !== 'sample-queue'
        : !validSampleReason(reason))
    )
      return;
    const attempt: OfflineDecision = {
      projectId,
      proposalId,
      expected,
      observed: false,
    };
    // Claim synchronously so a second click cannot race React's disabled state.
    inFlightDecision = attempt;
    reviewCheck.current = null;
    setApprovingProposalId(proposalId);
    setUnconfirmed(null);
    const normalized = reason.replace(/^ +| +$/gu, '');
    const reconcile = () => {
      inFlightDecision = undefined;
      for (const listener of onDecisionSettled) listener(attempt);
    };
    // Both an acknowledgement and a timeout require authoritative state if
    // no scoped event has confirmed this ID. Never replay the mutation.
    const submission =
      expected === 'accepted'
        ? invoke('knowledge:acceptProposal', { projectId, proposalId })
        : invoke('knowledge:rejectProposal', {
            projectId,
            proposalId,
            ...(normalized ? { reason: normalized } : {}),
          });
    void submission.then(reconcile, reconcile);
  };

  const rejectProposal = (proposalId: string, reason: string): void => {
    if (projectId === null) return;
    setApprovingProposalId(proposalId);
    void invoke('knowledge:rejectProposal', {
      projectId,
      proposalId,
      reason: reason.trim() || undefined,
    })
      .then(() =>
        setProposals((current) =>
          current.filter((proposal) => proposal.id !== proposalId),
        ),
      )
      .catch(() => setProposalsError(true))
      .finally(() => setApprovingProposalId(null));
  };

  useEffect(() => {
    if (!fixtureKnowledge && reviewRequestId > 0 && config?.enabled)
      openReview();
    // The request id is the navigation trigger; config gates the initial async load.
  }, [fixtureKnowledge, reviewRequestId, config?.enabled]);

  if (projectId === null) {
    return (
      <KnowledgeMessage
        icon={CircleOff}
        title="No project selected"
        body="Select a workspace to check project knowledge."
      />
    );
  }
  if (loading) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center p-5 text-xs text-fg-3">
        Checking project knowledge…
      </div>
    );
  }
  if (error) {
    return (
      <KnowledgeMessage
        icon={CircleOff}
        title="Knowledge unavailable"
        body="Harness could not check this project's knowledge system."
      />
    );
  }
  if (!config?.enabled) {
    return (
      <KnowledgeMessage
        icon={CircleOff}
        title="Knowledge is disabled"
        body={
          fixtureKnowledge
            ? 'Enable it from Settings → Projects → Project knowledge.'
            : 'Enable it from Settings → Repo → Project knowledge.'
        }
      />
    );
  }

  const searchAvailable = !fixtureKnowledge || offlineSearchEnabled(config);
  const openContent = (): void => {
    if (!fixtureKnowledge) setKnowledgeView('content');
    else if (knowledgeView !== 'content' || pagesFailed)
      openOfflineView('content');
  };
  return (
    <div
      className="min-h-0 flex-1 overflow-y-auto bg-surface-app p-3"
      data-testid="workspace-knowledge-available"
    >
      <div className="mb-3 flex items-center gap-2 rounded-2 border border-success/30 bg-success/10 px-3 py-2 text-xs text-success">
        <CircleCheck className="h-4 w-4 shrink-0" aria-hidden />
        {approvalEnabled
          ? 'Disposable session · Changes are discarded on quit'
          : rejectionEnabled
            ? 'Disposable session · Reject only'
            : fixtureKnowledge
              ? 'Offline · Read-only samples'
              : 'Available'}{' '}
        · OKF {config.format.version}
        {pages ? ` · ${pages.length} pages` : null}
      </div>
      {!searchAvailable ? (
        <p
          role="status"
          className="mb-3 text-xs text-fg-2"
          data-testid="knowledge-search-disabled"
        >
          Search is disabled. You can still browse the sample pages.
        </p>
      ) : null}
      <div
        className="mb-3 flex border-b border-border-1"
        role="tablist"
        aria-label="Knowledge views"
      >
        <button
          type="button"
          role="tab"
          aria-selected={knowledgeView === 'content'}
          data-testid="knowledge-view-content"
          className={`border-b-2 px-3 py-2 text-xs font-semibold ${
            knowledgeView === 'content'
              ? 'border-accent text-fg-1'
              : 'border-transparent text-fg-3 hover:text-fg-1'
          }`}
          onClick={openContent}
        >
          Content
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={knowledgeView === 'review'}
          data-testid="knowledge-view-review"
          className={`border-b-2 px-3 py-2 text-xs font-semibold ${
            knowledgeView === 'review'
              ? 'border-accent text-fg-1'
              : 'border-transparent text-fg-3 hover:text-fg-1'
          }`}
          onClick={
            fixtureKnowledge ? () => openOfflineView('review') : openReview
          }
        >
          Review
          {proposals.length > 0 ? ` (${proposals.length})` : ''}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={knowledgeView === 'history'}
          data-testid="knowledge-view-history"
          className={`border-b-2 px-3 py-2 text-xs font-semibold ${
            knowledgeView === 'history'
              ? 'border-accent text-fg-1'
              : 'border-transparent text-fg-3 hover:text-fg-1'
          }`}
          onClick={
            fixtureKnowledge ? () => openOfflineView('history') : openHistory
          }
        >
          History
        </button>
      </div>
      {knowledgeView === 'content' && selectedPage ? (
        <button
          type="button"
          data-testid="knowledge-all-pages"
          onClick={() => {
            readerKey.current = null;
            setSelectedPage(null);
          }}
          className="mb-2 text-xs text-accent hover:underline"
        >
          ← All pages
        </button>
      ) : null}
      {knowledgeView === 'review' && rejectionEnabled && unconfirmed ? (
        <p role="status" className="mb-2 text-xs text-fg-2">
          {unconfirmed === 'accepted' ? 'Approval' : 'Rejection'} was not
          confirmed. Check the proposal before retrying.
        </p>
      ) : null}
      {knowledgeView === 'review' ? (
        <KnowledgeProposalReview
          proposals={proposals}
          loading={proposalsLoading}
          error={proposalsError}
          decisions={
            rejectionEnabled
              ? {
                  approvingProposalId,
                  disposable: true,
                  onReject: (id, reason) =>
                    decideSample(id, 'rejected', reason),
                  ...(approvalEnabled
                    ? {
                        onApprove: (id: string) => decideSample(id, 'accepted'),
                      }
                    : {}),
                }
              : fixtureKnowledge
                ? undefined
                : {
                    approvingProposalId,
                    onApprove: approveProposal,
                    onReject: rejectProposal,
                  }
          }
        />
      ) : knowledgeView === 'history' ? (
        <KnowledgeHistory
          entries={history}
          loading={historyLoading}
          error={historyError}
        />
      ) : pages === null ? (
        <p role="status" className="text-xs text-fg-3">
          {pagesFailed
            ? 'Knowledge pages could not be loaded. Select Content to retry.'
            : 'Loading knowledge pages…'}
        </p>
      ) : selectedPage ? (
        <div
          className="rounded-2 border border-border-1 bg-surface-panel p-3"
          data-testid="knowledge-page"
        >
          <div className="text-sm font-semibold text-fg-1">
            {selectedPage.title}
          </div>
          <div className="mt-1 text-2xs text-fg-3">
            {selectedPage.type} · {selectedPage.path}
          </div>
          <div className="mt-3">
            <Markdown text={selectedPage.body} />
          </div>
        </div>
      ) : (
        <>
          {searchAvailable ? (
            <div className="relative mb-3">
              <Search
                className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-3"
                aria-hidden
              />
              <input
                type="search"
                placeholder="Search knowledge pages…"
                aria-label="Search knowledge pages"
                data-testid="knowledge-search-input"
                maxLength={fixtureKnowledge ? 512 : undefined}
                className="w-full rounded-2 border border-border-1 bg-bg-3 py-1.5 pl-8 pr-3 text-xs text-fg-1 placeholder:text-fg-3 outline-none focus:border-accent focus:ring-1 focus:ring-accent"
                value={searchQuery}
                onChange={(e) => handleSearchChange(e.target.value)}
              />
            </div>
          ) : null}
          {searchAvailable && searchQuery.trim() ? (
            <KnowledgeSearchResults
              results={searchResults}
              loading={searchLoading}
              failed={searchFailed}
              onOpenPage={(path) => {
                openPage(path);
                currentQuery.current = '';
                setSearchQuery('');
                setSearchResults([]);
              }}
            />
          ) : (
            <KnowledgeFolderBrowser
              pages={pages}
              onOpenPage={openPage}
              compact
              expandedFolders={expandedFolders}
              onExpandedFoldersChange={onExpandedFoldersChange}
            />
          )}
        </>
      )}
    </div>
  );
}

interface ProposalDecisions {
  disposable?: true;
  approvingProposalId: string | null;
  onApprove?: (proposalId: string) => void;
  onReject: (proposalId: string, reason: string) => void;
}

function KnowledgeProposalReview({
  proposals,
  loading,
  error,
  decisions,
}: {
  proposals: WikiProposal[];
  loading: boolean;
  error: boolean;
  decisions?: ProposalDecisions;
}): React.JSX.Element {
  if (loading) {
    return (
      <div className="py-8 text-center text-xs text-fg-3">
        Loading proposed changes…
      </div>
    );
  }
  if (error) {
    return (
      <div className="rounded-2 border border-danger/30 bg-danger/10 p-3 text-xs text-danger">
        Proposed knowledge changes could not be loaded.
      </div>
    );
  }
  if (proposals.length === 0) {
    return (
      <div className="py-8 text-center text-xs text-fg-3">
        No knowledge changes need review.
      </div>
    );
  }
  return (
    <div className="space-y-3" data-testid="knowledge-proposal-list">
      {proposals.map((proposal) => (
        <KnowledgeProposalItem
          key={proposal.id}
          proposal={proposal}
          decisions={decisions}
        />
      ))}
    </div>
  );
}

function KnowledgeProposalItem({
  proposal,
  decisions,
}: {
  proposal: WikiProposal;
  decisions?: ProposalDecisions;
}): React.JSX.Element {
  return (
    <section className="rounded-2 border border-border-1 bg-surface-panel p-3">
      <h3 className="text-sm font-semibold text-fg-1">{proposal.title}</h3>
      <p className="mt-1 text-xs leading-relaxed text-fg-2">
        {proposal.summary}
      </p>
      <ul className="mt-3 space-y-1">
        {proposal.operations.map((operation, index) => (
          <li key={index} className="font-mono text-2xs text-fg-3">
            {operation.op === 'move'
              ? `${operation.op}: ${operation.from} → ${operation.to}`
              : `${operation.op}: ${operation.path}`}
          </li>
        ))}
      </ul>
      {decisions && <ProposalControls proposal={proposal} {...decisions} />}
    </section>
  );
}

function validSampleReason(reason: string): boolean {
  return (
    !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(reason) &&
    new TextEncoder().encode(reason).length <= 256
  );
}

function ProposalControls({
  proposal,
  approvingProposalId,
  disposable,
  onApprove,
  onReject,
}: ProposalDecisions & { proposal: WikiProposal }): React.JSX.Element {
  const [reason, setReason] = useState('');
  const busy = approvingProposalId !== null;
  const approving = approvingProposalId === proposal.id;
  const invalid = disposable === true && !validSampleReason(reason);
  const canApprove =
    !disposable ||
    (proposal.id === 'sample-queue' &&
      proposal.operations.length === 1 &&
      proposal.operations[0].op === 'update' &&
      proposal.operations[0].path === 'guides/queue.md');
  return (
    <>
      <label className="mt-3 block text-xs text-fg-2">
        Rejection reason
        <textarea
          aria-label={`Rejection reason for ${proposal.title}`}
          className="mt-1 w-full rounded-2 border border-border-1 bg-bg-3 px-3 py-2 text-xs text-fg-1"
          value={reason}
          disabled={disposable === true && busy}
          aria-invalid={invalid || undefined}
          onChange={(event) => setReason(event.target.value)}
        />
      </label>
      {disposable && (
        <p className="mt-1 text-2xs text-fg-3">
          Use synthetic text only. Reasons are discarded on quit.
        </p>
      )}
      {invalid && (
        <p role="alert" className="mt-1 text-xs text-danger">
          Use a single line of up to 256 UTF-8 bytes.
        </p>
      )}
      <div className="mt-3 flex gap-2">
        {onApprove && canApprove && (
          <Button
            variant="primary"
            size="sm"
            disabled={busy}
            onClick={() => onApprove(proposal.id)}
          >
            {approving ? 'Saving…' : 'Approve changes'}
          </Button>
        )}
        <Button
          variant="secondary"
          size="sm"
          disabled={busy || invalid}
          onClick={() => onReject(proposal.id, reason)}
        >
          Reject
        </Button>
      </div>
    </>
  );
}

function KnowledgeHistory({
  entries,
  loading,
  error,
}: {
  entries: WikiHistoryEntry[];
  loading: boolean;
  error: boolean;
}): React.JSX.Element {
  if (loading) {
    return (
      <div className="py-8 text-center text-xs text-fg-3">
        Loading knowledge history…
      </div>
    );
  }
  if (error) {
    return (
      <div className="rounded-2 border border-danger/30 bg-danger/10 p-3 text-xs text-danger">
        Knowledge history could not be loaded.
      </div>
    );
  }
  if (entries.length === 0) {
    return (
      <div className="py-8 text-center text-xs text-fg-3">
        No knowledge changes yet.
      </div>
    );
  }
  return (
    <ol className="space-y-2" data-testid="knowledge-history-list">
      {entries.map((entry) => (
        <li
          key={entry.commit}
          className="rounded-2 border border-border-1 bg-surface-panel px-3 py-3"
        >
          <div className="flex min-w-0 items-start gap-2">
            <History
              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-fg-3"
              aria-hidden
            />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-fg-1">{entry.subject}</p>
              <p className="mt-1 text-2xs text-fg-3">
                {entry.author} ·{' '}
                {new Intl.DateTimeFormat(undefined, {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                }).format(entry.timestamp)}
              </p>
            </div>
            <code className="shrink-0 text-2xs text-fg-3">
              {entry.commit.slice(0, 7)}
            </code>
          </div>
        </li>
      ))}
    </ol>
  );
}

function KnowledgeSearchResults({
  results,
  loading,
  failed,
  onOpenPage,
}: {
  results: WikiSearchResult[];
  loading: boolean;
  failed: boolean;
  onOpenPage: (path: string) => void;
}): React.JSX.Element {
  if (loading) {
    return (
      <div role="status" className="py-8 text-center text-xs text-fg-3">
        Searching…
      </div>
    );
  }
  if (failed) {
    return (
      <div
        role="alert"
        className="py-8 text-center text-xs text-danger"
        data-testid="knowledge-search-error"
      >
        Offline search failed. Clear the search to browse the sample pages.
      </div>
    );
  }
  if (results.length === 0) {
    return (
      <div
        className="py-8 text-center text-xs text-fg-3"
        data-testid="knowledge-search-empty"
      >
        No matching pages found.
      </div>
    );
  }
  return (
    <ul className="space-y-1" data-testid="knowledge-search-results">
      {results.map((result) => (
        <li key={result.path}>
          <button
            type="button"
            title={result.path}
            onClick={() => onOpenPage(result.path)}
            className="flex w-full items-start gap-2 rounded-2 px-2 py-1.5 text-left outline-none transition-colors duration-fast hover:bg-bg-3 focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <Search
              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-fg-3"
              aria-hidden
            />
            <span className="min-w-0">
              <span className="block truncate text-xs text-fg-1">
                {result.title}
              </span>
              {result.heading ? (
                <span className="block truncate text-2xs text-fg-2">
                  § {result.heading}
                </span>
              ) : null}
              <span
                data-testid="knowledge-search-snippet"
                className="mt-0.5 block text-2xs leading-relaxed text-fg-3 line-clamp-2"
              >
                {result.snippet}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function KnowledgeMessage({
  icon: Icon,
  title,
  body,
}: {
  icon: typeof CircleOff;
  title: string;
  body: string;
}): React.JSX.Element {
  return (
    <div
      className="flex min-h-0 flex-1 flex-col items-center justify-center p-6 text-center"
      data-testid="workspace-knowledge-unavailable"
    >
      <Icon className="h-6 w-6 text-fg-3" aria-hidden />
      <p className="mt-2 text-sm font-medium text-fg-2">{title}</p>
      <p className="mt-1 text-xs text-fg-3">{body}</p>
    </div>
  );
}
