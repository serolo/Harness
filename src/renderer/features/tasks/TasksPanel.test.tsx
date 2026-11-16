// TasksPanel test (Phase 12). Runs under jsdom with a stubbed `window.api` (the only main
// access point), mirroring ChecksPanel.test.tsx so the real `@renderer/ipc` funnel + real
// components run.
//
// Covers: the list renders a state badge per task; a `missed` row shows Reschedule + Run
// now; the create form submits `task:create` with the chosen model; and a `task:changed`
// event triggers a refetch.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from '@testing-library/react';

import { TasksPanel } from './TasksPanel';
import { useTasksStore } from '@renderer/stores/tasks';
import { useWorkspacesStore } from '@renderer/stores/workspaces';
import { useChatStore } from '@renderer/stores/chat';
import type { ScheduledTask } from '@shared/tasks';
import type { Project, Workspace } from '@shared/models';
import type { MetaAgentSummary } from '@shared/agents';
import type { PrSummary } from '@shared/github';
import type {
  KnowledgeConfig,
  WikiHistoryEntry,
  WikiPageSummary,
  WikiProposal,
  WikiSearchResult,
} from '@shared/knowledge';

vi.mock('../terminal/TerminalPanel', () => ({
  TerminalPanel: ({
    workspaceId,
    embedded,
  }: {
    workspaceId: string;
    embedded?: boolean;
  }) => (
    <div
      data-testid={`embedded-terminal-${workspaceId}`}
      data-embedded={embedded}
    >
      <div data-testid="terminal-toolbar-actions">Run {workspaceId}</div>
    </div>
  ),
}));

vi.mock('../github/PullRequestPanel', () => ({
  PullRequestPanel: ({ workspaceId }: { workspaceId: string }) => (
    <div data-testid="mock-pull-request-panel">PR for {workspaceId}</div>
  ),
}));

vi.mock('../jira/JiraPanel', () => ({
  JiraPanel: ({ workspaceId }: { workspaceId: string }) => (
    <div data-testid="mock-jira-panel">Jira for {workspaceId}</div>
  ),
}));

interface ApiStub {
  invoke: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  stream: ReturnType<typeof vi.fn>;
}

function makeTask(over: Partial<ScheduledTask>): ScheduledTask {
  return {
    id: 'task-1',
    workspaceId: 'ws1',
    prompt: 'do the thing',
    model: null,
    mode: null,
    scheduledAt: null,
    state: 'pending',
    origin: 'user',
    turnId: null,
    errorMessage: null,
    createdAt: 1,
    updatedAt: 1,
    harnessOverride: null,
    ...over,
  };
}

function renderTasksTab(
  workspaceId: string,
  projectId?: string,
): ReturnType<typeof render> {
  const result = render(
    <TasksPanel workspaceId={workspaceId} projectId={projectId} />,
  );
  fireEvent.click(screen.getByTestId('workspace-tab-tasks'));
  return result;
}

const TASKS: ScheduledTask[] = [
  makeTask({ id: 'a', state: 'scheduled', scheduledAt: Date.now() + 60_000 }),
  makeTask({ id: 'b', state: 'missed', prompt: 'was missed' }),
];

interface Installed {
  api: ApiStub;
  listeners: Record<string, ((payload: unknown) => void)[]>;
  unsubscribe: ReturnType<typeof vi.fn>;
}

function installApi(
  tasks: ScheduledTask[],
  knowledge?: {
    config: KnowledgeConfig;
    pages: WikiPageSummary[];
    history?: WikiHistoryEntry[];
    proposals?: WikiProposal[];
    searchResults?: WikiSearchResult[];
  },
  agents: MetaAgentSummary[] = [],
): Installed {
  const listeners: Record<string, ((payload: unknown) => void)[]> = {};
  const unsubscribe = vi.fn();

  const invoke = vi.fn((channel: string) => {
    switch (channel) {
      case 'task:list':
        return Promise.resolve(tasks);
      case 'settings:getEffective':
        return Promise.resolve({ agent: { mode: 'default' } });
      case 'slash:list':
        return Promise.resolve([
          {
            name: 'harness-plan',
            template: '/harness-plan $ARGS',
            description: 'Create an implementation plan',
          },
        ]);
      case 'metaAgent:list':
        return Promise.resolve(agents);
      case 'knowledge:config':
        return Promise.resolve(knowledge?.config);
      case 'knowledge:initialize':
        return Promise.resolve({ commit: 'abc' });
      case 'knowledge:listPages':
        return Promise.resolve(knowledge?.pages ?? []);
      case 'knowledge:search':
        return Promise.resolve(knowledge?.searchResults ?? []);
      case 'knowledge:history':
        return Promise.resolve(knowledge?.history ?? []);
      case 'knowledge:listProposals':
        return Promise.resolve(knowledge?.proposals ?? []);
      case 'knowledge:acceptProposal':
        return Promise.resolve(
          knowledge?.proposals?.[0]
            ? { ...knowledge.proposals[0], status: 'accepted' }
            : undefined,
        );
      case 'knowledge:rejectProposal':
        return Promise.resolve(
          knowledge?.proposals?.[0]
            ? { ...knowledge.proposals[0], status: 'rejected' }
            : undefined,
        );
      case 'task:create':
      case 'task:update':
        return Promise.resolve(makeTask({}));
      case 'task:runNow':
      case 'task:markDone':
        return Promise.resolve(makeTask({}));
      case 'task:delete':
        return Promise.resolve(undefined);
      default:
        return Promise.resolve(undefined);
    }
  });

  const api: ApiStub = {
    invoke,
    on: vi.fn((event: string, cb: (payload: unknown) => void) => {
      (listeners[event] ??= []).push(cb);
      return unsubscribe;
    }),
    stream: vi.fn(() => Promise.resolve()),
  };
  (window as unknown as { api: ApiStub }).api = api;
  return { api, listeners, unsubscribe };
}

beforeEach(() => {
  window.localStorage.removeItem('harness:model-preferences');
  useTasksStore.setState({ tasksByWorkspace: {} });
  useChatStore.setState({
    byWorkspace: {},
    busyByWorkspace: {},
    taskTurnsByWorkspace: {},
    activityContextByWorkspace: {},
  });
  useWorkspacesStore.setState({
    projects: [
      {
        id: 'project-1',
        name: 'Harness',
        originUrl: '',
        defaultBranch: 'main',
        repoPath: '/repo',
        createdAt: 1,
      } satisfies Project,
      {
        id: 'project-2',
        name: 'Companion',
        originUrl: '',
        defaultBranch: 'main',
        repoPath: '/companion',
        createdAt: 2,
      } satisfies Project,
    ],
    workspaces: [
      {
        id: 'ws1',
        projectId: 'project-1',
        name: 'current',
        branch: 'current',
        baseBranch: 'main',
        worktreePath: '/repo/current',
        status: 'idle',
        sourceKind: null,
        sourceRef: null,
        harness: 'claude_code',
        port: null,
        createdAt: 1,
        archivedAt: null,
        prNumber: null,
      } satisfies Workspace,
      {
        id: 'ws2',
        projectId: 'project-1',
        name: 'target',
        branch: 'target',
        baseBranch: 'main',
        worktreePath: '/repo/target',
        status: 'idle',
        sourceKind: null,
        sourceRef: null,
        harness: 'claude_code',
        port: null,
        createdAt: 2,
        archivedAt: null,
        prNumber: null,
      } satisfies Workspace,
      {
        id: 'ws3',
        projectId: 'project-2',
        name: 'remote',
        branch: 'remote',
        baseBranch: 'main',
        worktreePath: '/companion/remote',
        status: 'idle',
        sourceKind: null,
        sourceRef: null,
        harness: 'codex',
        port: null,
        createdAt: 3,
        archivedAt: null,
        prNumber: null,
      } satisfies Workspace,
      {
        id: 'archived',
        projectId: 'project-2',
        name: 'old',
        branch: 'old',
        baseBranch: 'main',
        worktreePath: null,
        status: 'archived',
        sourceKind: null,
        sourceRef: null,
        harness: 'codex',
        port: null,
        createdAt: 4,
        archivedAt: 5,
        prNumber: null,
      } satisfies Workspace,
    ],
    selectedWorkspaceId: 'ws1',
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  delete (window as unknown as { api?: unknown }).api;
});

describe('TasksPanel rendering', () => {
  it('offers Live session alongside the workspace tools and opens it on request', async () => {
    installApi(TASKS);
    render(<TasksPanel workspaceId="ws1" projectId="project-1" />);

    const header = screen.getByTestId('workspace-tools-header');
    expect(
      within(header)
        .getAllByRole('tab')
        .map((tab) => tab.textContent),
    ).toEqual([
      'Live session',
      'Terminal',
      'Tasks',
      'Agents',
      'Skills',
      'Jira',
      'Pull Request',
      'Knowledge',
    ]);

    expect(
      within(header).getByRole('tab', { name: 'Live session' }),
    ).toHaveAttribute('aria-selected', 'false');
    expect(
      within(header).getByRole('tab', { name: 'Terminal' }),
    ).toHaveAttribute('aria-selected', 'true');

    expect(await screen.findByTestId('embedded-terminal-ws1')).toHaveAttribute(
      'data-embedded',
      'true',
    );
    fireEvent.click(within(header).getByRole('tab', { name: 'Live session' }));
    expect(
      screen.getByTestId('session-activity-context-empty'),
    ).toHaveTextContent('Select a chat or task tab');
    expect(screen.getByTestId('workspace-activity-content')).toHaveClass(
      'overflow-hidden',
    );
    expect(screen.getByTestId('workspace-activity-content')).not.toHaveClass(
      'overflow-y-auto',
    );
    expect(screen.queryByTestId('task-new')).not.toBeInTheDocument();
    expect(header).not.toContainElement(
      screen.getByTestId('terminal-toolbar-actions'),
    );
    expect(screen.getByTestId('embedded-terminal-ws1')).toContainElement(
      screen.getByTestId('terminal-toolbar-actions'),
    );
  });

  it('follows the selected manual/task scope and clears activity for file tabs', async () => {
    installApi(TASKS);
    useChatStore.setState({
      byWorkspace: {
        ws1: [
          {
            turnId: 'turn-a',
            status: 'completed',
            contextId: 'context-a',
            events: [
              {
                kind: 'session_activity',
                operationId: 'only-a',
                station: 'files',
                status: 'completed',
                at: 10,
                label: 'File operation',
                source: 'harness',
                action: 'file_read',
              },
            ],
          },
          {
            turnId: 'turn-task',
            status: 'completed',
            contextId: null,
            events: [
              {
                kind: 'session_activity',
                operationId: 'only-task',
                station: 'shell',
                status: 'completed',
                at: 20,
                label: 'Shell operation',
                source: 'harness',
                action: 'shell_command',
              },
            ],
          },
        ],
      },
      activityContextByWorkspace: {
        ws1: { contextId: 'context-a', label: 'Manual chat' },
      },
    });

    render(
      <TasksPanel
        workspaceId="ws1"
        projectId="project-1"
        requestedTab="activity"
      />,
    );
    expect(
      within(await screen.findByTestId('session-activity-feed')).getByText(
        'Read file',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('Run shell command')).not.toBeInTheDocument();

    act(() => {
      useChatStore.getState().setActivityContext('ws1', {
        contextId: 'task:scheduled',
        label: 'Scheduled task',
        taskTurnIds: ['turn-task'],
      });
    });
    expect(
      within(await screen.findByTestId('session-activity-feed')).getByText(
        'Run shell command',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('Read file')).not.toBeInTheDocument();

    act(() => {
      useChatStore.getState().setActivityContext('ws1', undefined);
    });
    expect(screen.getByTestId('session-activity-context-empty')).toBeVisible();
    expect(screen.queryByText('Run shell command')).not.toBeInTheDocument();
  });

  it('keeps Pull Request addressable and shows an explicit unavailable state', () => {
    installApi(TASKS);
    const openPr: PrSummary = {
      number: 42,
      url: 'https://github.com/acme/repo/pull/42',
      title: 'Open PR',
      draft: false,
      mergeableState: 'clean',
      state: 'open',
    };
    const { rerender } = render(
      <TasksPanel
        workspaceId="ws1"
        projectId="project-1"
        workspacePr={openPr}
      />,
    );

    fireEvent.click(screen.getByTestId('workspace-tab-pull-request'));
    expect(screen.getByTestId('mock-pull-request-panel')).toHaveTextContent(
      'PR for ws1',
    );

    rerender(
      <TasksPanel
        workspaceId="ws1"
        projectId="project-1"
        workspacePr={{ ...openPr, state: 'merged' }}
      />,
    );

    expect(screen.getByTestId('workspace-tab-pull-request')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByTestId('pull-request-unavailable')).toHaveTextContent(
      'No pull request found',
    );
  });

  it('opens the internal PR tab when requested by the workspace banner', async () => {
    installApi(TASKS);
    const openPr: PrSummary = {
      number: 42,
      url: 'https://github.com/acme/repo/pull/42',
      title: 'Open PR',
      draft: false,
      mergeableState: 'clean',
      state: 'open',
    };

    render(
      <TasksPanel
        workspaceId="ws1"
        projectId="project-1"
        workspacePr={openPr}
        pullRequestOpenRequestId={1}
      />,
    );

    await waitFor(() =>
      expect(screen.getByTestId('workspace-tab-pull-request')).toHaveAttribute(
        'aria-selected',
        'true',
      ),
    );
    expect(screen.getByTestId('mock-pull-request-panel')).toHaveTextContent(
      'PR for ws1',
    );
  });

  it('opens the internal Jira tab when requested by the workspace banner', async () => {
    installApi(TASKS);

    render(
      <TasksPanel
        workspaceId="ws1"
        projectId="project-1"
        jiraOpenRequestId={1}
      />,
    );

    await waitFor(() =>
      expect(screen.getByTestId('workspace-tab-jira')).toHaveAttribute(
        'aria-selected',
        'true',
      ),
    );
    expect(screen.getByTestId('mock-jira-panel')).toHaveTextContent(
      'Jira for ws1',
    );
  });

  it('renders a state badge per task', async () => {
    installApi(TASKS);
    renderTasksTab('ws1');

    expect(
      await screen.findByTestId('task-state-scheduled'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('workspace-tools-header')).toHaveAttribute(
      'data-ui',
      'panel-tab-bar',
    );
    expect(screen.getByTestId('task-state-missed')).toBeInTheDocument();
  });

  it('shows Reschedule + Run now on a missed task', async () => {
    installApi(TASKS);
    renderTasksTab('ws1');

    expect(await screen.findByTestId('task-reschedule-b')).toBeInTheDocument();
    expect(screen.getByTestId('task-run-b')).toBeInTheDocument();
  });

  it('marks a scheduled agent snapshot stale and refreshes it only on explicit action', async () => {
    const agent: MetaAgentSummary = {
      id: 'project:project-1:reviewer',
      projectId: 'project-1',
      slug: 'reviewer',
      origin: 'project',
      name: 'Reviewer',
      description: 'Reviews work',
      revision: 'revision-new',
      valid: true,
      diagnostics: [],
      requiredProviders: ['codex'],
      capabilities: ['delegate'],
      available: true,
      unavailableReasons: [],
      editable: true,
    };
    const task = makeTask({
      id: 'agent-task',
      agentId: agent.id,
      agentName: agent.name,
      agentRevision: 'revision-old',
    });
    const { api } = installApi([task], undefined, [agent]);
    renderTasksTab('ws1', 'project-1');

    expect(await screen.findByText(/stale snapshot/)).toBeInTheDocument();
    expect(api.invoke).not.toHaveBeenCalledWith(
      'task:update',
      expect.anything(),
    );

    fireEvent.click(screen.getByTestId('task-refresh-agent-agent-task'));
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('task:update', {
        id: task.id,
        agentId: agent.id,
      }),
    );
  });

  it('does not call a stored snapshot stale when the current registry revision is unknown', async () => {
    const task = makeTask({
      id: 'unknown-agent-revision',
      agentId: 'project:project-1:missing-agent',
      agentName: 'Removed or unavailable agent',
      agentRevision: 'stored-revision',
    });
    installApi([task], undefined, []);

    renderTasksTab('ws1', 'project-1');

    expect(await screen.findByText(/stored-r/)).toBeInTheDocument();
    expect(screen.queryByText(/stale snapshot/)).toBeNull();
  });

  it('checks whether project knowledge is available in a neighboring tab', async () => {
    const { api } = installApi(TASKS, {
      config: {
        enabled: true,
        storage: 'local',
        proposalMode: 'review_required',
        injectContext: true,
        extractAfterTurn: true,
        search: {
          enabled: true,
          provider: 'basic',
          maxResults: 12,
          rerank: true,
        },
        format: { name: 'okf', version: '0.1' },
      },
      pages: [
        {
          id: 'overview',
          path: 'overview.md',
          title: 'Project overview',
          type: 'Project Overview',
          status: 'canonical',
          tags: [],
        },
      ],
      history: [
        {
          commit: 'abcdef1234567890',
          subject: 'Update project overview',
          author: 'Harness Knowledge',
          timestamp: Date.UTC(2026, 6, 28, 12, 0),
        },
      ],
    });
    renderTasksTab('ws1', 'project-1');

    fireEvent.click(screen.getByTestId('workspace-tab-knowledge'));

    expect(
      await screen.findByTestId('workspace-knowledge-available'),
    ).toHaveTextContent('Available · OKF 0.1 · 1 pages');
    expect(screen.getByText('Project overview')).toBeInTheDocument();
    expect(api.invoke).toHaveBeenCalledWith('knowledge:config', {
      projectId: 'project-1',
    });

    fireEvent.click(screen.getByTestId('knowledge-view-history'));
    expect(
      await screen.findByTestId('knowledge-history-list'),
    ).toHaveTextContent('Update project overview');
    expect(screen.getByTestId('knowledge-history-list')).toHaveTextContent(
      'Harness Knowledge',
    );
    expect(screen.getByTestId('knowledge-history-list')).toHaveTextContent(
      'abcdef1',
    );
    expect(api.invoke).toHaveBeenCalledWith('knowledge:history', {
      projectId: 'project-1',
    });
  });

  it('opens the neighboring Skills tab and loads both provider catalogues', async () => {
    const { api } = installApi(TASKS);
    renderTasksTab('ws1', 'project-1');

    fireEvent.click(screen.getByTestId('workspace-tab-skills'));

    expect(await screen.findByTestId('skills-panel')).toBeInTheDocument();
    expect(api.invoke).toHaveBeenCalledWith('slash:list', {
      workspaceId: 'ws1',
      harness: 'claude_code',
    });
    expect(api.invoke).toHaveBeenCalledWith('slash:list', {
      workspaceId: 'ws1',
      harness: 'codex',
    });
  });

  it('explains how to enable knowledge when it is unavailable', async () => {
    installApi(TASKS, {
      config: {
        enabled: false,
        storage: 'local',
        proposalMode: 'review_required',
        injectContext: true,
        extractAfterTurn: true,
        search: {
          enabled: true,
          provider: 'basic',
          maxResults: 12,
          rerank: true,
        },
        format: { name: 'okf', version: '0.1' },
      },
      pages: [],
    });
    renderTasksTab('ws1', 'project-1');

    fireEvent.click(screen.getByTestId('workspace-tab-knowledge'));

    expect(
      await screen.findByTestId('workspace-knowledge-unavailable'),
    ).toHaveTextContent('Knowledge is disabled');
    expect(
      screen.getByText(/Settings → Repo → Project knowledge/),
    ).toBeInTheDocument();
  });

  it('searches knowledge pages and opens a result', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const searchResults: WikiSearchResult[] = [
      {
        pageId: 'auth',
        path: 'architecture/auth.md',
        title: 'Authentication flow',
        snippet: 'OAuth2 token exchange…',
        status: 'canonical',
      },
    ];
    const { api } = installApi(TASKS, {
      config: {
        enabled: true,
        storage: 'local',
        proposalMode: 'review_required',
        injectContext: true,
        extractAfterTurn: true,
        search: {
          enabled: true,
          provider: 'basic',
          maxResults: 12,
          rerank: true,
        },
        format: { name: 'okf', version: '0.1' },
      },
      pages: [
        {
          id: 'overview',
          path: 'overview.md',
          title: 'Project overview',
          type: 'Project Overview',
          status: 'canonical',
          tags: [],
        },
      ],
      searchResults,
    });
    renderTasksTab('ws1', 'project-1');

    fireEvent.click(screen.getByTestId('workspace-tab-knowledge'));
    await screen.findByTestId('workspace-knowledge-available');

    const input = screen.getByTestId('knowledge-search-input');
    fireEvent.change(input, { target: { value: 'auth' } });

    await vi.advanceTimersByTimeAsync(300);

    expect(api.invoke).toHaveBeenCalledWith('knowledge:search', {
      projectId: 'project-1',
      query: 'auth',
    });
    expect(
      await screen.findByTestId('knowledge-search-results'),
    ).toHaveTextContent('Authentication flow');
    expect(screen.getByText('OAuth2 token exchange…')).toBeInTheDocument();

    api.invoke.mockImplementation((channel: string) => {
      if (channel === 'knowledge:getPage') {
        return Promise.resolve({
          id: 'auth',
          path: 'architecture/auth.md',
          title: 'Authentication flow',
          type: 'Architecture',
          status: 'canonical',
          tags: [],
          content: '---\ntitle: Authentication flow\n---\n\n# Auth',
          body: '# Auth',
          frontmatter: { title: 'Authentication flow' },
        });
      }
      return Promise.resolve(undefined);
    });

    fireEvent.click(screen.getByText('Authentication flow'));
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('knowledge:getPage', {
        projectId: 'project-1',
        path: 'architecture/auth.md',
      }),
    );

    vi.useRealTimers();
  });

  it('shows empty state when search finds no matches', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    installApi(TASKS, {
      config: {
        enabled: true,
        storage: 'local',
        proposalMode: 'review_required',
        injectContext: true,
        extractAfterTurn: true,
        search: {
          enabled: true,
          provider: 'basic',
          maxResults: 12,
          rerank: true,
        },
        format: { name: 'okf', version: '0.1' },
      },
      pages: [
        {
          id: 'overview',
          path: 'overview.md',
          title: 'Project overview',
          type: 'Project Overview',
          status: 'canonical',
          tags: [],
        },
      ],
      searchResults: [],
    });
    renderTasksTab('ws1', 'project-1');

    fireEvent.click(screen.getByTestId('workspace-tab-knowledge'));
    await screen.findByTestId('workspace-knowledge-available');

    const input = screen.getByTestId('knowledge-search-input');
    fireEvent.change(input, { target: { value: 'nonexistent' } });

    await vi.advanceTimersByTimeAsync(300);

    expect(
      await screen.findByTestId('knowledge-search-empty'),
    ).toHaveTextContent('No matching pages found.');
    vi.useRealTimers();
  });

  it('preserves expanded knowledge folders across workspace tool tabs', async () => {
    installApi(TASKS, {
      config: {
        enabled: true,
        storage: 'local',
        proposalMode: 'review_required',
        injectContext: true,
        extractAfterTurn: true,
        search: {
          enabled: true,
          provider: 'basic',
          maxResults: 12,
          rerank: true,
        },
        format: { name: 'okf', version: '0.1' },
      },
      pages: [
        {
          id: 'setup',
          path: 'sources/claude/setup.md',
          title: 'Setup',
          type: 'Document',
          status: 'canonical',
          tags: [],
        },
      ],
    });
    renderTasksTab('ws1', 'project-1');

    fireEvent.click(screen.getByTestId('workspace-tab-knowledge'));
    fireEvent.click(
      await screen.findByRole('button', { name: /sources 1 page/i }),
    );
    expect(
      screen.getByRole('button', { name: /claude 1 page/i }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('workspace-tab-tasks'));
    fireEvent.click(screen.getByTestId('workspace-tab-knowledge'));

    expect(
      await screen.findByRole('button', { name: /claude 1 page/i }),
    ).toBeInTheDocument();
  });

  it('opens review from chat navigation and approves a proposed OKF change', async () => {
    const proposal: WikiProposal = {
      id: 'proposal-1',
      projectId: 'project-1',
      workspaceId: 'ws1',
      turnId: 'turn-1',
      baseWikiCommit: 'abc',
      title: 'Document cabin semantics',
      summary: 'Records the union decision.',
      operations: [
        {
          op: 'create',
          path: 'decisions/cabin.md',
          content:
            '---\ntype: Decision\nstatus: canonical\n---\n\n# Cabin semantics',
        },
      ],
      status: 'pending_review',
      createdAt: 1,
    };
    const knowledge = {
      config: {
        enabled: true,
        storage: 'local' as const,
        proposalMode: 'review_required' as const,
        injectContext: true,
        extractAfterTurn: true,
        search: {
          enabled: true,
          provider: 'basic' as const,
          maxResults: 12,
          rerank: true,
        },
        format: { name: 'okf' as const, version: '0.1' as const },
      },
      pages: [],
      proposals: [proposal],
    };
    const { api } = installApi(TASKS, knowledge);

    render(
      <TasksPanel
        workspaceId="ws1"
        projectId="project-1"
        knowledgeReviewRequestId={1}
      />,
    );

    expect(
      await screen.findByTestId('knowledge-proposal-list'),
    ).toHaveTextContent('Document cabin semantics');
    fireEvent.click(screen.getByRole('button', { name: 'Approve changes' }));
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('knowledge:acceptProposal', {
        projectId: 'project-1',
        proposalId: 'proposal-1',
      }),
    );
  });

  it('submits a trimmed rejection reason and removes the reviewed proposal', async () => {
    const proposal: WikiProposal = {
      id: 'proposal-1',
      projectId: 'project-1',
      workspaceId: 'ws1',
      baseWikiCommit: 'abc',
      title: 'Document cabin semantics',
      summary: 'Records the union decision.',
      operations: [
        {
          op: 'create',
          path: 'decisions/cabin.md',
          content:
            '---\ntype: Decision\nstatus: canonical\n---\n\n# Cabin semantics',
        },
      ],
      status: 'pending_review',
      createdAt: 1,
    };
    const knowledge = {
      config: {
        enabled: true,
        storage: 'local' as const,
        proposalMode: 'review_required' as const,
        injectContext: true,
        extractAfterTurn: true,
        search: {
          enabled: true,
          provider: 'basic' as const,
          maxResults: 12,
          rerank: true,
        },
        format: { name: 'okf' as const, version: '0.1' as const },
      },
      pages: [],
      proposals: [proposal],
    };
    const { api } = installApi(TASKS, knowledge);

    render(
      <TasksPanel
        workspaceId="ws1"
        projectId="project-1"
        knowledgeReviewRequestId={1}
      />,
    );

    const reason = await screen.findByRole('textbox', {
      name: 'Rejection reason for Document cabin semantics',
    });
    fireEvent.change(reason, {
      target: { value: '  Superseded by ADR-42.  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('knowledge:rejectProposal', {
        projectId: 'project-1',
        proposalId: 'proposal-1',
        reason: 'Superseded by ADR-42.',
      }),
    );
    await waitFor(() =>
      expect(
        screen.queryByText('Document cabin semantics'),
      ).not.toBeInTheDocument(),
    );
  });
});

describe('TasksPanel create form', () => {
  it('does not expose workspace selection', async () => {
    installApi([]);
    renderTasksTab('ws1');

    fireEvent.click(await screen.findByTestId('task-new'));

    expect(
      screen.queryByTestId('task-workspace-select'),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Workspace')).not.toBeInTheDocument();
  });

  it('uses the chat composer layout without cost or context controls', async () => {
    installApi([]);
    renderTasksTab('ws1');

    fireEvent.click(await screen.findByTestId('task-new'));

    expect(screen.getByTestId('task-composer')).toContainElement(
      screen.getByTestId('task-prompt'),
    );
    expect(screen.getByTestId('task-composer-controls')).toContainElement(
      screen.getByTestId('task-model-select'),
    );
    expect(screen.getByTestId('task-composer-controls')).toContainElement(
      screen.getByTestId('task-effort-select'),
    );
    expect(screen.queryByTestId('composer-cost')).not.toBeInTheDocument();
    expect(screen.queryByTestId('composer-context')).not.toBeInTheDocument();
  });

  it('shows the resolved default model and mode without workspace-default text', async () => {
    installApi([]);
    renderTasksTab('ws1');

    fireEvent.click(await screen.findByTestId('task-new'));

    expect(screen.getByTestId('task-model-select')).toHaveTextContent(
      'Opus 5.5',
    );
    expect(screen.getByTestId('task-effort-select')).toHaveTextContent('High');
    expect(screen.queryByText(/Workspace default/)).not.toBeInTheDocument();
  });

  it('offers workspace skills and expands the selected slash command on submit', async () => {
    const { api } = installApi([]);
    renderTasksTab('ws1');

    fireEvent.click(await screen.findByTestId('task-new'));
    fireEvent.change(screen.getByTestId('task-prompt'), {
      target: { value: '/harness' },
    });
    fireEvent.click(
      await screen.findByTestId('task-slash-command-harness-plan'),
    );
    fireEvent.change(screen.getByTestId('task-prompt'), {
      target: { value: '/harness-plan build the task modal' },
    });
    fireEvent.click(screen.getByTestId('task-form-submit'));

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith(
        'task:create',
        expect.objectContaining({
          prompt: '/harness-plan build the task modal',
        }),
      ),
    );
  });

  it('submits plan mode and attached files from composer controls', async () => {
    const { api } = installApi([]);
    renderTasksTab('ws1');

    fireEvent.click(await screen.findByTestId('task-new'));
    fireEvent.change(screen.getByTestId('task-prompt'), {
      target: { value: 'review the brief' },
    });
    fireEvent.click(screen.getByTestId('task-plan'));
    expect(screen.getByTestId('task-plan')).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    fireEvent.click(screen.getByTestId('task-attach'));
    api.invoke.mockResolvedValueOnce('/tmp/brief.md');
    fireEvent.click(screen.getByTestId('task-attach-file'));
    expect(await screen.findByText('📄 brief.md')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('task-form-submit'));

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith(
        'task:create',
        expect.objectContaining({
          mode: 'plan',
          attachments: [{ type: 'file', path: '/tmp/brief.md' }],
        }),
      ),
    );
  });

  it('submits the selected reasoning effort', async () => {
    const { api } = installApi([]);
    renderTasksTab('ws1');

    fireEvent.click(await screen.findByTestId('task-new'));
    fireEvent.change(screen.getByTestId('task-prompt'), {
      target: { value: 'review the implementation' },
    });
    fireEvent.click(screen.getByTestId('task-effort-select'));
    fireEvent.click(screen.getByTestId('task-effort-low'));
    fireEvent.click(screen.getByTestId('task-form-submit'));

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith(
        'task:create',
        expect.objectContaining({ effort: 'low' }),
      ),
    );
  });

  it('schedules after a predefined minute or hour delay', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const { api } = installApi([]);
    renderTasksTab('ws1');

    fireEvent.click(await screen.findByTestId('task-new'));
    expect(screen.getByTestId('task-schedule-now')).toBeChecked();
    expect(
      screen.queryByTestId('task-relative-schedule'),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId('task-schedule')).not.toBeInTheDocument();
    fireEvent.change(screen.getByTestId('task-prompt'), {
      target: { value: 'run after the delay' },
    });
    fireEvent.click(screen.getByTestId('task-schedule-relative'));
    fireEvent.click(screen.getByTestId('task-relative-preset-240'));

    expect(screen.getByTestId('task-relative-schedule')).toHaveTextContent(
      'Runs in 4 hours',
    );
    expect(screen.getByTestId('task-relative-preset-1440')).toHaveTextContent(
      '1 day',
    );
    expect(screen.queryByTestId('task-schedule')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('task-form-submit'));

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith(
        'task:create',
        expect.objectContaining({
          scheduledAt: 15_400_000,
        }),
      ),
    );
  });

  it('submits the current workspace and normalized cross-provider model', async () => {
    const { api } = installApi([]);
    renderTasksTab('ws1');

    // Open the form.
    fireEvent.click(await screen.findByTestId('task-new'));

    // Fill the prompt + pick a model preset.
    fireEvent.change(screen.getByTestId('task-prompt'), {
      target: { value: 'run the suite' },
    });
    fireEvent.click(screen.getByTestId('task-model-select'));
    fireEvent.click(
      screen.getByTestId('task-model-option-codex-gpt-5-6-terra'),
    );

    fireEvent.click(screen.getByTestId('task-form-submit'));

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith(
        'task:create',
        expect.objectContaining({
          workspaceId: 'ws1',
          prompt: 'run the suite',
          model: 'gpt-5.6-terra',
          harnessOverride: 'codex',
        }),
      ),
    );
    expect(useWorkspacesStore.getState().selectedWorkspaceId).toBe('ws1');
  });

  it('renders the full model menu outside the clipping task modal', async () => {
    installApi([]);
    renderTasksTab('ws1');

    fireEvent.click(await screen.findByTestId('task-new'));
    fireEvent.click(screen.getByTestId('task-model-select'));

    const menu = screen.getByTestId('task-model-menu');
    expect(menu.parentElement).toBe(document.body);
    expect(menu).toHaveClass('fixed', 'max-h-[calc(100vh-32px)]');
  });

  it('uses the exact Claude model selected from the Chat catalogue', async () => {
    const { api } = installApi([]);
    renderTasksTab('ws1');

    fireEvent.click(await screen.findByTestId('task-new'));
    fireEvent.change(screen.getByTestId('task-prompt'), {
      target: { value: 'review everything' },
    });
    fireEvent.click(screen.getByTestId('task-model-select'));
    fireEvent.click(screen.getByTestId('task-model-option-claude-opus-5-5'));
    fireEvent.click(screen.getByTestId('task-form-submit'));

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith(
        'task:create',
        expect.objectContaining({
          model: 'claude-opus-5-5',
          harnessOverride: 'claude_code',
        }),
      ),
    );
  });
});

describe('TasksPanel edit form', () => {
  it('does not expose or mutate task workspace assignment', async () => {
    const { api } = installApi([makeTask({ id: 'editable' })]);
    renderTasksTab('ws1');

    fireEvent.click(await screen.findByTestId('task-edit-editable'));
    expect(
      screen.queryByTestId('task-workspace-select'),
    ).not.toBeInTheDocument();
    fireEvent.change(screen.getByTestId('task-prompt'), {
      target: { value: 'updated prompt' },
    });
    fireEvent.click(screen.getByTestId('task-form-submit'));

    await waitFor(() => {
      const update = api.invoke.mock.calls.find(
        ([channel]) => channel === 'task:update',
      );
      expect(update?.[1]).toEqual(
        expect.objectContaining({
          id: 'editable',
          prompt: 'updated prompt',
        }),
      );
      expect(update?.[1]).not.toHaveProperty('workspaceId');
    });
  });
});

describe('TasksPanel task:changed subscription', () => {
  it('refetches when a task:changed event fires for this workspace', async () => {
    const { api, listeners } = installApi(TASKS);
    renderTasksTab('ws1');

    await screen.findByTestId('task-state-scheduled');
    const before = api.invoke.mock.calls.filter(
      (c) => c[0] === 'task:list',
    ).length;

    listeners['task:changed']?.forEach((cb) => cb({ workspaceId: 'ws1' }));

    await waitFor(() => {
      const after = api.invoke.mock.calls.filter(
        (c) => c[0] === 'task:list',
      ).length;
      expect(after).toBeGreaterThan(before);
    });
  });
});

describe('TasksPanel knowledge:changed subscription', () => {
  it('refetches visible knowledge pages and proposals for the changed project', async () => {
    const knowledge = {
      config: {
        enabled: true,
        storage: 'local' as const,
        proposalMode: 'review_required' as const,
        injectContext: true,
        extractAfterTurn: true,
        search: {
          enabled: true,
          provider: 'basic' as const,
          maxResults: 12,
          rerank: true,
        },
        format: { name: 'okf' as const, version: '0.1' as const },
      },
      pages: [],
      proposals: [],
    };
    const { api, listeners } = installApi(TASKS, knowledge);
    render(
      <TasksPanel
        workspaceId="ws1"
        projectId="project-1"
        knowledgeReviewRequestId={1}
      />,
    );

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('knowledge:listProposals', {
        projectId: 'project-1',
      }),
    );
    const pagesBefore = api.invoke.mock.calls.filter(
      ([channel]) => channel === 'knowledge:listPages',
    ).length;
    const proposalsBefore = api.invoke.mock.calls.filter(
      ([channel]) => channel === 'knowledge:listProposals',
    ).length;

    listeners['knowledge:changed']?.forEach((callback) =>
      callback({ projectId: 'project-1' }),
    );

    await waitFor(() => {
      expect(
        api.invoke.mock.calls.filter(
          ([channel]) => channel === 'knowledge:listPages',
        ).length,
      ).toBeGreaterThan(pagesBefore);
      expect(
        api.invoke.mock.calls.filter(
          ([channel]) => channel === 'knowledge:listProposals',
        ).length,
      ).toBeGreaterThan(proposalsBefore);
    });
  });
});
