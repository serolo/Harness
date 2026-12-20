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
import * as rendererTransport from '@renderer/ipc/transport';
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

describe('disposable Knowledge browser', () => {
  const sample = {
    id: 'sample',
    path: 'sample.md',
    title: 'Sample page',
    type: 'Note',
    tags: [],
    status: 'canonical',
  } satisfies WikiPageSummary;
  const result: WikiSearchResult = {
    pageId: sample.id,
    path: sample.path,
    title: sample.title,
    snippet: 'Visible snippet',
    status: 'canonical',
  };
  const entry: WikiHistoryEntry = {
    commit: 'abcd123' + '0'.repeat(33),
    subject: 'Edit <strong>sample</strong>',
    author: 'Sample author',
    timestamp: 1715000000000,
  };
  const proposal: WikiProposal = {
    id: 'sample-update',
    projectId: 'dev-project',
    baseWikiCommit: entry.commit,
    title: 'Update sample',
    summary: 'Preview <em>sample</em> changes',
    status: 'pending_review',
    createdAt: entry.timestamp,
    operations: [
      { op: 'update', path: sample.path, content: 'Private operation body' },
    ],
  };
  const move: WikiProposal = {
    ...proposal,
    id: 'sample-move',
    title: 'Move guide',
    summary: 'Rename guide',
    operations: [{ op: 'move', from: 'guide.md', to: 'guide-new.md' }],
  };

  function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise<T>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    return { promise, resolve, reject };
  }

  function renderFixture(
    enabled = true,
    allowRejection = false,
    allowApproval = false,
  ) {
    const current: KnowledgeConfig = {
      enabled,
      storage: 'local',
      proposalMode: 'review_required',
      injectContext: false,
      extractAfterTurn: false,
      search: {
        enabled: true,
        provider: 'basic',
        maxResults: 12,
        rerank: false,
      },
      format: { name: 'okf', version: '0.1' },
    };
    const config = vi.fn(async () => structuredClone(current));
    const list = vi.fn(async (): Promise<WikiPageSummary[]> => [sample]);
    const page = {
      ...sample,
      body: 'Page body',
      content: 'Page body',
      frontmatter: {},
    };
    const getPage = vi.fn(async () => page);
    const history = vi.fn(async (): Promise<WikiHistoryEntry[]> => [entry]);
    const proposals = vi.fn(async (): Promise<WikiProposal[]> => [
      proposal,
      move,
    ]);
    const reject = vi.fn<(request: unknown) => Promise<WikiProposal>>();
    const accept = vi.fn<(request: unknown) => Promise<WikiProposal>>();
    const changed = (projectId = proposal.projectId) => {
      for (const listener of listeners['knowledge:changed'] ?? [])
        listener({ projectId });
    };
    const { api, listeners } = installApi(TASKS);
    const unsubscribe = vi.fn();
    const on = api.on.getMockImplementation()!;
    api.on.mockImplementation(
      (event: string, callback: (payload: unknown) => void) => {
        if (event !== 'settings:changed' && event !== 'knowledge:changed')
          return on(event, callback);
        (listeners[event] ??= []).push(callback);
        return () => {
          unsubscribe();
          listeners[event] = listeners[event].filter(
            (listener) => listener !== callback,
          );
        };
      },
    );
    const invalidate = () => {
      for (const listener of listeners['settings:changed'] ?? []) listener({});
    };
    const search = vi.fn(async (): Promise<WikiSearchResult[]> => [result]);
    const standardInvoke = api.invoke.getMockImplementation()!;
    api.invoke.mockImplementation((channel: string, ...args: unknown[]) => {
      if (channel === 'knowledge:config') return config();
      if (channel === 'knowledge:listPages') return list();
      if (channel === 'knowledge:search') return search();
      if (channel === 'knowledge:getPage') return getPage();
      if (channel === 'knowledge:history') return history();
      if (channel === 'knowledge:listProposals') return proposals();
      if (channel === 'knowledge:rejectProposal') return reject(args[0]);
      if (channel === 'knowledge:acceptProposal') return accept(args[0]);
      return standardInvoke(channel, ...args);
    });
    vi.spyOn(rendererTransport, 'getRendererTransport').mockReturnValue({
      disposableFixtureKnowledge: true,
      ...(allowApproval
        ? { disposableFixtureKnowledgeApproval: true as const }
        : {}),
      ...(allowRejection
        ? { disposableFixtureKnowledgeRejection: true as const }
        : {}),
      disposableSettings: true,
      invoke: api.invoke as rendererTransport.RendererTransport['invoke'],
      onEvent: api.on as rendererTransport.RendererTransport['onEvent'],
      subscribeStream: vi.fn(),
      getPathForFile: vi.fn(),
    });
    const props = {
      workspaceId: 'ws1',
      projectId: 'dev-project',
      requestedTab: 'knowledge',
      knowledgeReviewRequestId: 1,
    } as const;
    const view = render(<TasksPanel {...props} />);
    return {
      ...view,
      props,
      api,
      listeners,
      search,
      current,
      config,
      list,
      getPage,
      page,
      history,
      proposals,
      reject,
      accept,
      changed,
      unsubscribe,
      invalidate,
    };
  }

  afterEach(() => vi.useRealTimers());

  it('subscribes before the first config read while disabled, enables in place and detaches on close', async () => {
    const {
      props,
      api,
      config,
      list,
      listeners,
      current,
      invalidate,
      unsubscribe,
      rerender,
      unmount,
    } = renderFixture(false);
    expect(await screen.findByText('Knowledge is disabled')).toBeVisible();
    const index = api.on.mock.calls.findIndex(
      ([event]) => event === 'settings:changed',
    );
    expect(api.on.mock.invocationCallOrder[index]).toBeLessThan(
      config.mock.invocationCallOrder[0],
    );
    expect(list).not.toHaveBeenCalled();
    expect(listeners['knowledge:changed']).toBeUndefined();
    current.enabled = true;
    await act(async () => invalidate());
    expect(screen.getByTestId('knowledge-search-input')).toBeVisible();
    expect(list).toHaveBeenCalledOnce();
    rerender(<TasksPanel {...props} knowledgeVisible={false} />);
    expect(unsubscribe).toHaveBeenCalledOnce();
    await act(async () => invalidate());
    expect(config).toHaveBeenCalledTimes(2);
    rerender(<TasksPanel {...props} />);
    expect(await screen.findByTestId('knowledge-search-input')).toBeVisible();
    unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(2);
    expect(listeners['settings:changed']).toHaveLength(0);
  });

  it('revokes visible content immediately, preserves a still-authorized page and drops it on wiki disable', async () => {
    const { current, config, invalidate } = renderFixture();
    fireEvent.click(await screen.findByText(sample.title));
    expect(await screen.findByTestId('knowledge-page')).toHaveTextContent(
      'Page body',
    );
    const pending = deferred<KnowledgeConfig>();
    config.mockReturnValueOnce(pending.promise);
    act(invalidate);
    expect(screen.queryByText('Page body')).not.toBeInTheDocument();
    expect(screen.getByText(/checking project knowledge/i)).toBeVisible();
    await act(async () => pending.resolve(structuredClone(current)));
    expect(screen.getByTestId('knowledge-page')).toHaveTextContent('Page body');
    current.search.enabled = false;
    await act(async () => invalidate());
    expect(screen.getByTestId('knowledge-page')).toHaveTextContent('Page body');
    current.enabled = false;
    await act(async () => invalidate());
    expect(screen.getByText('Knowledge is disabled')).toBeVisible();
    expect(screen.queryByText('Page body')).not.toBeInTheDocument();
    current.enabled = true;
    await act(async () => invalidate());
    expect(screen.getByTestId('knowledge-search-disabled')).toBeVisible();
    expect(screen.queryByTestId('knowledge-page')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('knowledge-search-input'),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByText(sample.title));
    expect(await screen.findByTestId('knowledge-page')).toBeVisible();
  });

  it('refreshes the current query on a limit change and cancels a pending debounce when provider becomes None', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { current, invalidate, search, api } = renderFixture();
    fireEvent.change(await screen.findByTestId('knowledge-search-input'), {
      target: { value: ' sample ' },
    });
    await act(async () =>
      vi.advanceTimersByTimeAsync(300).then(() => undefined),
    );
    expect(screen.getByText('Visible snippet')).toBeVisible();
    search.mockResolvedValueOnce([{ ...result, snippet: 'New result' }]);
    current.search.maxResults = 1;
    await act(async () => invalidate());
    await act(async () =>
      vi.advanceTimersByTimeAsync(300).then(() => undefined),
    );
    expect(screen.getByText('New result')).toBeVisible();
    expect(screen.queryByText('Visible snippet')).not.toBeInTheDocument();
    const calls = api.invoke.mock.calls.filter(
      ([channel]) => channel === 'knowledge:search',
    );
    expect(calls).toEqual(
      Array(2).fill([
        'knowledge:search',
        { projectId: 'dev-project', query: 'sample' },
      ]),
    );
    fireEvent.change(screen.getByTestId('knowledge-search-input'), {
      target: { value: 'pending' },
    });
    current.search.provider = 'none';
    await act(async () => invalidate());
    await act(async () =>
      vi.advanceTimersByTimeAsync(300).then(() => undefined),
    );
    expect(search).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('knowledge-search-disabled')).toBeVisible();
    expect(
      screen.queryByTestId('knowledge-search-input'),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('New result')).not.toBeInTheDocument();
    expect(screen.getByText(sample.title)).toBeVisible();
    current.search.provider = 'basic';
    await act(async () => invalidate());
    expect(screen.getByTestId('knowledge-search-input')).toHaveValue('');
  });

  it.each(['resolve', 'reject'] as const)(
    'ignores late config, list, page and search %s after rapid toggles',
    async (outcome) => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { current, invalidate, config, list, page, getPage, search } =
        renderFixture();
      await screen.findByTestId('knowledge-search-input');
      const staleConfig = deferred<KnowledgeConfig>();
      const staleList = deferred<WikiPageSummary[]>();
      const stalePage = deferred<typeof page>();
      const staleSearch = deferred<WikiSearchResult[]>();
      const initial = structuredClone(current);
      search.mockReturnValueOnce(staleSearch.promise);
      fireEvent.change(screen.getByTestId('knowledge-search-input'), {
        target: { value: 'sample' },
      });
      await act(async () =>
        vi.advanceTimersByTimeAsync(300).then(() => undefined),
      );
      expect(search).toHaveBeenCalledOnce();
      current.search.enabled = false;
      await act(async () => invalidate());
      getPage.mockReturnValueOnce(stalePage.promise);
      fireEvent.click(screen.getByText(sample.title));
      expect(getPage).toHaveBeenCalledOnce();
      list.mockReturnValueOnce(staleList.promise);
      current.search.enabled = true;
      await act(async () => invalidate());
      expect(list.mock.results.at(-1)?.value).toBe(staleList.promise);
      config.mockReturnValueOnce(staleConfig.promise);
      act(invalidate);
      current.enabled = false;
      await act(async () => invalidate());
      expect(screen.getByText('Knowledge is disabled')).toBeVisible();
      await act(async () => {
        if (outcome === 'resolve') {
          staleConfig.resolve(initial);
          staleList.resolve([sample]);
          stalePage.resolve(page);
          staleSearch.resolve([result]);
        } else {
          for (const pending of [
            staleConfig,
            staleList,
            stalePage,
            staleSearch,
          ])
            pending.reject(new Error('private stale reply'));
        }
      });
      expect(screen.getByText('Knowledge is disabled')).toBeVisible();
      expect(
        screen.queryByText(
          /private stale reply|Page body|Visible snippet|Knowledge unavailable/i,
        ),
      ).not.toBeInTheDocument();
      current.enabled = true;
      await act(async () => invalidate());
      expect(screen.getByTestId('knowledge-search-input')).toHaveValue('');
      expect(
        screen.queryByTestId('knowledge-search-error'),
      ).not.toBeInTheDocument();
      expect(screen.queryByText('Visible snippet')).not.toBeInTheDocument();
    },
  );

  it('fails closed on a current Settings read error and recovers on a later invalidation', async () => {
    const { config, invalidate } = renderFixture();
    await screen.findByTestId('knowledge-search-input');
    config.mockRejectedValueOnce(new Error('private failure'));
    await act(async () => invalidate());
    expect(screen.getByText('Knowledge unavailable')).toBeVisible();
    expect(screen.queryByText('private failure')).not.toBeInTheDocument();
    expect(screen.queryByText(sample.title)).not.toBeInTheDocument();
    await act(async () => invalidate());
    expect(screen.getByTestId('knowledge-search-input')).toBeVisible();
  });

  it('uses only read routes, opens results, and ignores review deep links', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { api, listeners } = renderFixture();
    const input = await screen.findByTestId('knowledge-search-input');
    expect(input).toHaveAttribute('maxlength', '512');
    expect(screen.getByTestId('knowledge-view-content')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByTestId('knowledge-view-history')).toBeVisible();
    expect(screen.getByTestId('knowledge-view-review')).toBeVisible();
    expect(listeners['knowledge:changed']).toBeUndefined();
    fireEvent.change(input, { target: { value: ' sample ' } });
    expect(screen.getByText('Searching…')).toBeVisible();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    fireEvent.click(screen.getByTestId('knowledge-search-snippet'));
    expect(await screen.findByTestId('knowledge-page')).toHaveTextContent(
      'Page body',
    );
    expect(
      api.invoke.mock.calls.filter(([channel]) =>
        String(channel).startsWith('knowledge:'),
      ),
    ).toEqual([
      ['knowledge:config', { projectId: 'dev-project' }],
      ['knowledge:listPages', { projectId: 'dev-project' }],
      ['knowledge:search', { projectId: 'dev-project', query: 'sample' }],
      ['knowledge:getPage', { projectId: 'dev-project', path: sample.path }],
    ]);
    fireEvent.click(screen.getByTestId('knowledge-all-pages'));
    expect(screen.getByTestId('knowledge-search-input')).toHaveValue('');
  });

  describe('disposable approval mode', () => {
    const body = 'Queue jobs refresh expired entries on the next request.';
    const update: WikiProposal = {
      ...proposal,
      id: 'sample-queue',
      title: 'Clarify cache lifetime',
      operations: [{ op: 'update', path: 'guides/queue.md', content: body }],
    };
    const retry: WikiProposal = { ...move, id: 'sample-retry' };
    const accepted: WikiProposal = {
      ...update,
      status: 'accepted',
      acceptedCommit: 'c23a000000000000000000000000000000000001',
      reviewedAt: update.createdAt + 100,
    };
    const approve = () =>
      screen.getByRole('button', { name: 'Approve changes' });
    const reason = () =>
      screen.getByRole('textbox', {
        name: 'Rejection reason for ' + update.title,
      });
    async function openReview() {
      fireEvent.click(await screen.findByTestId('knowledge-view-review'));
      await screen.findByText(update.title);
    }
    function setup() {
      const fixture = renderFixture(true, true, true);
      fixture.proposals.mockResolvedValue([update, retry]);
      return fixture;
    }

    it('permits one update, keeps synthetic reasons bounded, and locks both decisions until readback', async () => {
      const { accept, reject, proposals } = setup();
      const pending = deferred<WikiProposal>();
      accept.mockReturnValueOnce(pending.promise);
      await openReview();
      const panel = screen.getByTestId('workspace-knowledge-available');
      expect(panel).toHaveTextContent(/disposable/i);
      expect(panel).toHaveTextContent(/synthetic text/i);
      expect(panel).not.toHaveTextContent(body);
      expect(within(panel).queryByRole('link')).toBeNull();
      const [queueReject, retryReject] = screen.getAllByRole('button', {
        name: 'Reject',
      });
      fireEvent.change(reason(), { target: { value: 'é'.repeat(129) } });
      expect(queueReject).toBeDisabled();
      fireEvent.change(reason(), { target: { value: 'Disposable draft' } });
      expect(queueReject).toBeEnabled();
      const button = approve();
      fireEvent.click(button);
      fireEvent.click(button);
      fireEvent.click(queueReject);
      fireEvent.click(retryReject);
      expect(retryReject).toBeDisabled();
      expect(reject).not.toHaveBeenCalled();
      expect(accept).toHaveBeenCalledExactlyOnceWith({
        projectId: update.projectId,
        proposalId: update.id,
      });
      proposals.mockResolvedValue([accepted, retry]);
      await act(async () => pending.resolve(accepted));
      expect(screen.queryByText(update.title)).toBeNull();
      expect(screen.queryByDisplayValue('Disposable draft')).toBeNull();
      expect(
        screen.queryByRole('button', { name: 'Approve changes' }),
      ).toBeNull();
      expect(screen.getByRole('button', { name: 'Reject' })).toBeEnabled();
    });

    it('does not offer approval on an unexpected operation and clears Review after losing the owner', async () => {
      const { proposals, config, changed, accept } = setup();
      proposals.mockResolvedValue([
        { ...update, operations: retry.operations },
        retry,
      ]);
      await openReview();
      expect(
        screen.queryByRole('button', { name: 'Approve changes' }),
      ).toBeNull();
      fireEvent.change(reason(), { target: { value: 'Transient draft' } });
      config.mockRejectedValueOnce(new Error('private owner error'));
      await act(async () => changed());
      expect(screen.getByText('Knowledge unavailable')).toBeVisible();
      expect(screen.queryByText(update.title)).toBeNull();
      expect(screen.queryByDisplayValue('Transient draft')).toBeNull();
      expect(screen.queryByText('private owner error')).toBeNull();
      expect(accept).not.toHaveBeenCalled();
    });

    it('keeps event-confirmed acceptance when the later reply fails', async () => {
      const { proposals, changed, accept } = setup();
      const pending = deferred<WikiProposal>();
      accept.mockReturnValueOnce(pending.promise);
      await openReview();
      fireEvent.click(approve());
      proposals.mockResolvedValue([accepted, retry]);
      await act(async () => changed());
      expect(screen.queryByText(update.title)).toBeNull();
      await act(async () => pending.reject(new Error('private lost reply')));
      expect(
        screen.queryByText(/not confirmed|private lost reply/i),
      ).toBeNull();
      expect(screen.getByRole('button', { name: 'Reject' })).toBeEnabled();
      expect(proposals).toHaveBeenCalledTimes(2);
      expect(accept).toHaveBeenCalledOnce();
    });

    it('reconciles a competing rejection without claiming approval or replaying', async () => {
      const { accept, proposals, changed } = setup();
      const pending = deferred<WikiProposal>();
      accept.mockReturnValueOnce(pending.promise);
      await openReview();
      fireEvent.click(approve());
      proposals.mockResolvedValue([
        { ...update, status: 'rejected', reviewedAt: update.createdAt + 100 },
        retry,
      ]);
      await act(async () => changed());
      expect(screen.queryByText(update.title)).toBeNull();
      await act(async () =>
        pending.reject(new Error('private timeout detail')),
      );
      expect(screen.queryByText(/private timeout detail/)).toBeNull();
      expect(
        screen.getByText(/not confirmed|another decision|rejected/i),
      ).toBeVisible();
      expect(accept).toHaveBeenCalledOnce();
    });

    it.each(['during', 'after', 'after failed'])(
      'retains a losing approval notice when a delayed event arrives %s verification',
      async (order) => {
        const { accept, proposals, changed } = setup();
        const pending = deferred<WikiProposal>();
        const stale = deferred<WikiProposal[]>();
        const outcome: WikiProposal[] = [
          { ...update, status: 'rejected', reviewedAt: update.createdAt + 100 },
          retry,
        ];
        accept.mockReturnValueOnce(pending.promise);
        await openReview();
        fireEvent.click(approve());
        if (order === 'during') proposals.mockReturnValueOnce(stale.promise);
        if (order === 'after failed')
          proposals.mockRejectedValueOnce(new Error('private read failure'));
        proposals.mockResolvedValue(outcome);
        await act(async () => pending.reject(new Error('private conflict')));
        expect(proposals).toHaveBeenCalledTimes(2);
        if (order === 'after failed')
          expect(screen.getByText(/could not be loaded/i)).toBeVisible();
        if (order === 'after')
          expect(
            screen.getByText(/not confirmed|another decision|rejected/i),
          ).toBeVisible();
        await act(async () => changed());
        if (order === 'during')
          await act(async () => stale.resolve([update, retry]));
        expect(screen.queryByText(update.title)).toBeNull();
        expect(screen.getByText(retry.title)).toBeVisible();
        expect(screen.queryByText('private conflict')).toBeNull();
        expect(
          screen.getByText(/not confirmed|another decision|rejected/i),
        ).toBeVisible();
        expect(accept).toHaveBeenCalledOnce();
      },
    );

    it('clears pending uncertainty only after a delayed event confirms approval', async () => {
      const { accept, proposals, changed } = setup();
      await openReview();
      accept.mockRejectedValueOnce(new Error('private timeout'));
      fireEvent.click(approve());
      await screen.findByText(/not confirmed/i);
      proposals.mockResolvedValue([accepted, retry]);
      await act(async () => changed());
      expect(screen.queryByText(/not confirmed|private timeout/i)).toBeNull();
      expect(screen.queryByText(update.title)).toBeNull();
      expect(screen.getByText(retry.title)).toBeVisible();
      expect(accept).toHaveBeenCalledOnce();
    });

    it('reconciles a lost reply after remount without repeating approval', async () => {
      const { props, rerender, accept, proposals } = setup();
      const pending = deferred<WikiProposal>();
      accept.mockReturnValueOnce(pending.promise);
      await openReview();
      fireEvent.change(reason(), { target: { value: 'Transient draft' } });
      fireEvent.click(approve());
      rerender(<TasksPanel {...props} knowledgeVisible={false} />);
      rerender(<TasksPanel {...props} />);
      await openReview();
      expect(reason()).toHaveValue('');
      expect(
        screen.getAllByRole('button', { name: 'Reject' })[0],
      ).toBeDisabled();
      proposals.mockResolvedValue([accepted, retry]);
      await act(async () =>
        pending.reject(new Error('private timeout detail')),
      );
      expect(screen.queryByText(update.title)).toBeNull();
      expect(screen.getByText(retry.title)).toBeVisible();
      expect(
        screen.queryByText(/not confirmed|private timeout detail/i),
      ).toBeNull();
      expect(accept).toHaveBeenCalledOnce();
    });

    it('retries a failed decision read through Review without replaying an uncertain write', async () => {
      const { accept, proposals } = setup();
      await openReview();
      proposals.mockRejectedValueOnce(new Error('private request failure'));
      accept.mockRejectedValueOnce(new Error('private timeout'));
      fireEvent.click(approve());
      await screen.findByText(/could not be loaded/i);
      expect(
        screen.queryByText(/private request failure|private timeout/),
      ).toBeNull();
      expect(
        screen.queryByRole('button', { name: 'Approve changes' }),
      ).toBeNull();
      proposals.mockResolvedValue([accepted, retry]);
      fireEvent.click(screen.getByTestId('knowledge-view-review'));
      expect(await screen.findByText(retry.title)).toBeVisible();
      expect(screen.queryByText(update.title)).toBeNull();
      expect(accept).toHaveBeenCalledOnce();
    });

    it('uses scoped events alone to refetch the current Review or History without navigating', async () => {
      const { history, proposals, changed, accept, list } = setup();
      await openReview();
      proposals.mockResolvedValue([accepted, retry]);
      await act(async () => changed('foreign'));
      expect(screen.getByText(update.title)).toBeVisible();
      await act(async () => changed());
      expect(screen.queryByText(update.title)).toBeNull();
      expect(history).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTestId('knowledge-view-history'));
      await screen.findByText(entry.subject);
      history.mockResolvedValue([
        { ...entry, subject: 'New revision', commit: accepted.acceptedCommit! },
        entry,
      ]);
      await act(async () => changed());
      expect(screen.getByText('New revision')).toBeVisible();
      expect(screen.getByTestId('knowledge-view-history')).toHaveAttribute(
        'aria-selected',
        'true',
      );
      expect(accept).not.toHaveBeenCalled();
      expect(proposals).toHaveBeenCalledTimes(2);
      expect(list).toHaveBeenCalledOnce();
    });

    it('reloads the open body under an unchanged page identity and denies stale reads after revocation', async () => {
      const {
        page,
        getPage,
        changed,
        current,
        invalidate,
        config,
        history,
        proposals,
      } = setup();
      fireEvent.click(await screen.findByText(sample.title));
      expect(await screen.findByTestId('knowledge-page')).toHaveTextContent(
        page.body,
      );
      getPage.mockResolvedValue({ ...page, body, content: body });
      await act(async () => changed('other'));
      expect(config).toHaveBeenCalledOnce();
      await act(async () => changed());
      expect(screen.getByTestId('knowledge-page')).toHaveTextContent(body);
      expect(screen.queryByText(page.body)).toBeNull();
      expect(history).not.toHaveBeenCalled();
      expect(proposals).not.toHaveBeenCalled();
      const late = deferred<typeof page>();
      getPage.mockReturnValueOnce(late.promise);
      await act(async () => changed());
      expect(screen.queryByText(body)).toBeNull();
      current.enabled = false;
      await act(async () => invalidate());
      await act(async () => late.resolve(page));
      expect(screen.getByText('Knowledge is disabled')).toBeVisible();
      expect(screen.queryByTestId('knowledge-page')).toBeNull();
      current.enabled = true;
      await act(async () => invalidate());
      expect(screen.getByTestId('knowledge-search-input')).toBeVisible();
    });

    it('cancels stale query work and replaces visible snippets only from the current revision', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { search, changed, current, invalidate } = setup();
      const tick = async () => {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(300);
        });
      };
      fireEvent.change(await screen.findByTestId('knowledge-search-input'), {
        target: { value: 'queue' },
      });
      await act(async () => changed());
      await tick();
      expect(search).toHaveBeenCalledOnce();
      expect(screen.getByTestId('knowledge-search-snippet')).toHaveTextContent(
        result.snippet,
      );
      const old = deferred<WikiSearchResult[]>();
      search.mockReturnValueOnce(old.promise);
      await act(async () => changed());
      expect(screen.queryByText(result.snippet)).toBeNull();
      await tick();
      search.mockResolvedValue([{ ...result, snippet: body }]);
      await act(async () => changed());
      await tick();
      await act(async () => old.resolve([result]));
      expect(screen.getByTestId('knowledge-search-input')).toHaveValue('queue');
      expect(screen.getByTestId('knowledge-search-snippet')).toHaveTextContent(
        body,
      );
      expect(search).toHaveBeenCalledTimes(3);
      current.search.provider = 'none';
      await act(async () => invalidate());
      await act(async () => changed());
      await tick();
      expect(screen.queryByText(body)).toBeNull();
      expect(search).toHaveBeenCalledTimes(3);
    });
  });

  describe('disposable rejection mode', () => {
    const rejected: WikiProposal = {
      ...proposal,
      status: 'rejected',
      reviewedAt: proposal.createdAt + 100,
    };
    const rejectedMove: WikiProposal = {
      ...move,
      status: 'rejected',
      reviewedAt: move.createdAt + 200,
    };
    const reason = () =>
      screen.getByRole('textbox', {
        name: 'Rejection reason for ' + proposal.title,
      });
    const rejectButton = () =>
      screen.getAllByRole('button', { name: 'Reject' })[0];
    async function openReview() {
      fireEvent.click(await screen.findByTestId('knowledge-view-review'));
      await screen.findByText(proposal.title);
    }

    it('shows only Reject, enforces UTF-8 bytes before trimming and locks out repeated clicks', async () => {
      const { reject, proposals, api } = renderFixture(true, true);
      expect(
        await screen.findByTestId('knowledge-view-content'),
      ).toHaveAttribute('aria-selected', 'true');
      expect(proposals).not.toHaveBeenCalled();
      await openReview();
      const panel = screen.getByTestId('workspace-knowledge-available');
      expect(panel).toHaveTextContent(/disposable session/i);
      expect(panel).toHaveTextContent(/synthetic text/i);
      expect(panel).not.toHaveTextContent('Private operation body');
      expect(within(panel).queryByRole('link')).toBeNull();
      expect(
        within(panel).queryByRole('button', { name: /approve|accept/i }),
      ).toBeNull();
      const input = reason();
      for (const value of [
        'é'.repeat(128) + 'x',
        ' ' + 'a'.repeat(256),
        'a\nb',
        '\u2029',
        '\ud800',
      ]) {
        fireEvent.change(input, { target: { value } });
        expect(rejectButton()).toBeDisabled();
      }
      expect(reject).not.toHaveBeenCalled();
      const pending = deferred<WikiProposal>();
      reject.mockReturnValueOnce(pending.promise);
      const value = '😀'.repeat(64);
      fireEvent.change(input, { target: { value } });
      const [first, second] = screen.getAllByRole('button', { name: 'Reject' });
      expect(first).toBeEnabled();
      fireEvent.click(first);
      fireEvent.click(first);
      fireEvent.click(second);
      expect(second).toBeDisabled();
      expect(reject).toHaveBeenCalledExactlyOnceWith({
        projectId: proposal.projectId,
        proposalId: proposal.id,
        reason: value,
      });
      proposals.mockResolvedValue([rejected, move]);
      await act(async () =>
        pending.resolve({ ...rejected, rejectionReason: value }),
      );
      expect(screen.queryByText(proposal.title)).toBeNull();
      expect(screen.getByText(move.title)).toBeVisible();
      expect(rejectButton()).toBeEnabled();
      expect(api.invoke.mock.calls.map(([channel]) => channel)).not.toContain(
        'knowledge:acceptProposal',
      );
    });

    it('refreshes from a scoped event alone and leaves inactive views alone', async () => {
      const { changed, proposals, reject, list, history, listeners, unmount } =
        renderFixture(true, true);
      await screen.findByTestId('knowledge-view-content');
      expect(listeners['knowledge:changed']).toHaveLength(1);
      await act(async () => changed());
      expect(proposals).not.toHaveBeenCalled();
      await openReview();
      await act(async () => changed('other'));
      expect(proposals).toHaveBeenCalledOnce();
      const pending = deferred<WikiProposal[]>();
      proposals.mockReturnValueOnce(pending.promise);
      act(() => changed());
      expect(screen.queryByText(proposal.title)).toBeNull();
      await act(async () => pending.resolve([rejected, rejectedMove]));
      expect(
        screen.getByText('No knowledge changes need review.'),
      ).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Reject' })).toBeNull();
      expect(screen.getByTestId('knowledge-view-review')).toHaveTextContent(
        /^Review$/,
      );
      expect(reject).not.toHaveBeenCalled();
      expect(history).not.toHaveBeenCalled();
      expect(list).toHaveBeenCalledOnce();
      unmount();
      expect(listeners['knowledge:changed']).toHaveLength(0);
    });

    it.each(['event first', 'lost reply', 'both lost'])(
      'reconciles a committed rejection with %s and no write replay',
      async (mode) => {
        const { reject, changed, proposals } = renderFixture(true, true);
        const pending = deferred<WikiProposal>();
        reject.mockReturnValueOnce(pending.promise);
        await openReview();
        fireEvent.change(reason(), { target: { value: '  Sample text  ' } });
        fireEvent.click(rejectButton());
        expect(reject).toHaveBeenCalledExactlyOnceWith({
          projectId: proposal.projectId,
          proposalId: proposal.id,
          reason: 'Sample text',
        });
        proposals.mockResolvedValue([rejected, move]);
        if (mode !== 'both lost') {
          await act(async () => changed());
          expect(screen.queryByText(proposal.title)).toBeNull();
        }
        await act(async () => {
          if (mode === 'event first') pending.resolve(rejected);
          else pending.reject(new Error('private timeout detail'));
        });
        expect(screen.getByText(move.title)).toBeVisible();
        expect(screen.queryByText(proposal.title)).toBeNull();
        expect(
          screen.queryByText(/private timeout detail|Sample text/),
        ).toBeNull();
        expect(screen.getByRole('textbox')).toHaveValue('');
        expect(reject).toHaveBeenCalledOnce();
      },
    );

    it('only permits an explicit retry after an uncertain failure resolves to pending', async () => {
      const { reject, proposals } = renderFixture(true, true);
      await openReview();
      const pending = deferred<WikiProposal[]>();
      proposals.mockReturnValueOnce(pending.promise);
      reject.mockRejectedValueOnce(new Error('private timeout detail'));
      fireEvent.change(reason(), { target: { value: '   ' } });
      fireEvent.click(rejectButton());
      await waitFor(() => expect(proposals).toHaveBeenCalledTimes(2));
      expect(screen.queryByRole('button', { name: 'Reject' })).toBeNull();
      expect(reject.mock.calls).toStrictEqual([
        [{ projectId: proposal.projectId, proposalId: proposal.id }],
      ]);
      await act(async () => pending.resolve([proposal, move]));
      expect(screen.getByText(/not confirmed/i)).toBeVisible();
      expect(reject).toHaveBeenCalledOnce();
      reject.mockResolvedValueOnce(rejected);
      proposals.mockResolvedValue([rejected, move]);
      fireEvent.click(rejectButton());
      await waitFor(() =>
        expect(screen.queryByText(proposal.title)).toBeNull(),
      );
      expect(reject).toHaveBeenCalledTimes(2);
    });

    it('drops stale rows and reason text when Settings revokes access before acknowledgement', async () => {
      const { changed, invalidate, current, proposals, reject } = renderFixture(
        true,
        true,
      );
      const pending = deferred<WikiProposal>();
      reject.mockReturnValueOnce(pending.promise);
      await openReview();
      fireEvent.change(reason(), { target: { value: 'Temporary reason' } });
      fireEvent.click(rejectButton());
      current.enabled = false;
      await act(async () => invalidate());
      expect(screen.getByText('Knowledge is disabled')).toBeVisible();
      await act(async () => {
        changed();
        pending.resolve(rejected);
      });
      expect(screen.getByText('Knowledge is disabled')).toBeVisible();
      expect(screen.queryByDisplayValue('Temporary reason')).toBeNull();
      expect(proposals).toHaveBeenCalledOnce();
      expect(reject).toHaveBeenCalledOnce();
    });

    it.each(['hide', 'archive', 'workspace', 'project'])(
      'does not let a late rejection disrupt the new scope after %s',
      async (transition) => {
        const { reject, props, rerender, listeners, unmount } = renderFixture(
          true,
          true,
        );
        const pending = deferred<WikiProposal>();
        reject.mockReturnValueOnce(pending.promise);
        await openReview();
        fireEvent.click(rejectButton());
        if (transition === 'hide') {
          rerender(<TasksPanel {...props} knowledgeVisible={false} />);
          expect(listeners['knowledge:changed']).toHaveLength(0);
          rerender(<TasksPanel {...props} />);
        } else if (transition === 'project')
          rerender(<TasksPanel {...props} projectId="new-project" />);
        else
          rerender(
            <TasksPanel
              {...props}
              workspaceId={transition === 'archive' ? null : 'ws2'}
            />,
          );
        await screen.findByTestId('knowledge-view-content');
        await act(async () =>
          pending.reject(new Error('private timeout detail')),
        );
        expect(screen.getByTestId('knowledge-view-content')).toHaveAttribute(
          'aria-selected',
          'true',
        );
        expect(
          screen.queryByText(/not confirmed|private timeout detail/i),
        ).toBeNull();
        expect(screen.queryByText(proposal.title)).toBeNull();
        expect(reject).toHaveBeenCalledOnce();
        unmount();
        expect(listeners['knowledge:changed']).toHaveLength(0);
      },
    );

    it('rechecks a remounted Review when a commit loses both reply and event', async () => {
      const { reject, props, proposals, rerender } = renderFixture(true, true);
      const pending = deferred<WikiProposal>();
      reject.mockReturnValueOnce(pending.promise);
      await openReview();
      fireEvent.click(rejectButton());
      rerender(<TasksPanel {...props} knowledgeVisible={false} />);
      rerender(<TasksPanel {...props} />);
      await openReview();
      proposals.mockResolvedValue([rejected, move]);
      await act(async () =>
        pending.reject(new Error('private timeout detail')),
      );
      expect(screen.queryByText(proposal.title)).toBeNull();
      expect(screen.getByText(move.title)).toBeVisible();
      expect(reject).toHaveBeenCalledOnce();
    });
  });

  it('reads only the selected sample view and displays History and Review as plain, read-only text', async () => {
    const { api, history, proposals, listeners } = renderFixture();
    const panel = await screen.findByTestId('workspace-knowledge-available');
    expect(panel).toHaveTextContent(/read-only samples/i);
    expect(history).not.toHaveBeenCalled();
    expect(proposals).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('knowledge-view-history'));
    const entries = await screen.findByTestId('knowledge-history-list');
    expect(screen.getByTestId('knowledge-view-history')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(entries).toHaveTextContent(entry.subject);
    expect(entries).toHaveTextContent(entry.author);
    const time = new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(entry.timestamp);
    expect(entries.textContent).toContain(time);
    expect(within(entries).getByText(entry.commit.slice(0, 7))).toBeVisible();
    expect(proposals).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('knowledge-view-review'));
    const preview = await screen.findByTestId('knowledge-proposal-list');
    expect(screen.getByTestId('knowledge-view-review')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(entries).not.toBeInTheDocument();
    for (const item of [proposal, move]) {
      expect(preview).toHaveTextContent(item.title);
      expect(preview).toHaveTextContent(item.summary);
    }
    expect(preview).toHaveTextContent('update: sample.md');
    expect(preview).toHaveTextContent('move: guide.md → guide-new.md');
    expect(panel).not.toHaveTextContent('Private operation body');
    expect(
      panel.querySelector('form, textarea, input, a, button:not([role="tab"])'),
    ).toBeNull();
    expect(listeners['knowledge:changed']).toBeUndefined();
    expect(
      api.invoke.mock.calls.filter(([channel]) =>
        String(channel).startsWith('knowledge:'),
      ),
    ).toEqual([
      ['knowledge:config', { projectId: 'dev-project' }],
      ['knowledge:listPages', { projectId: 'dev-project' }],
      ['knowledge:history', { projectId: 'dev-project' }],
      ['knowledge:listProposals', { projectId: 'dev-project' }],
    ]);
  });

  it.each([
    {
      view: 'history',
      read: 'history',
      text: entry.subject,
      error: 'Knowledge history could not be loaded.',
      empty: 'No knowledge changes yet.',
    },
    {
      view: 'review',
      read: 'proposals',
      text: proposal.title,
      error: 'Proposed knowledge changes could not be loaded.',
      empty: 'No knowledge changes need review.',
    },
  ] as const)(
    'distinguishes unavailable, empty and successful $view reads on explicit retries',
    async ({ view, read, text, error, empty }) => {
      const fixture = renderFixture();
      const select = await screen.findByTestId(`knowledge-view-${view}`);
      const fetch = fixture[read];
      fetch
        .mockRejectedValueOnce(new Error('private diagnostic'))
        .mockResolvedValueOnce([]);
      fireEvent.click(select);
      expect(await screen.findByText(error)).toBeVisible();
      expect(screen.queryByText('private diagnostic')).not.toBeInTheDocument();
      expect(fetch).toHaveBeenCalledOnce();
      fireEvent.click(select);
      expect(await screen.findByText(empty)).toBeVisible();
      expect(screen.queryByText(error)).not.toBeInTheDocument();
      fireEvent.click(select);
      expect(await screen.findByText(text)).toBeVisible();
      expect(fetch).toHaveBeenCalledTimes(3);
    },
  );

  it('rechecks Content when returning before a denied Review read resolves', async () => {
    const { proposals, list } = renderFixture();
    const pending = deferred<WikiProposal[]>();
    proposals.mockReturnValueOnce(pending.promise);
    expect(await screen.findByText(sample.title)).toBeVisible();
    fireEvent.click(screen.getByTestId('knowledge-view-review'));
    expect(proposals).toHaveBeenCalledOnce();
    list.mockRejectedValueOnce(new Error('private access failure'));
    fireEvent.click(screen.getByTestId('knowledge-view-content'));
    expect(list).toHaveBeenCalledTimes(2);
    await act(async () => pending.reject(new Error('stale proposal failure')));
    expect(
      screen.getByText(/knowledge pages could not be loaded/i),
    ).toBeVisible();
    expect(
      screen.queryByText(/private access|stale proposal|1 pages/),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(sample.title)).not.toBeInTheDocument();
  });

  it.each(['history', 'review'])(
    'drops cached Content when %s loses authorization without a Settings event, then permits an explicit retry',
    async (view) => {
      const { history, proposals, list } = renderFixture();
      expect(await screen.findByText(sample.title)).toBeVisible();
      const read = view === 'history' ? history : proposals;
      read.mockRejectedValueOnce(new Error('private access failure'));
      fireEvent.click(screen.getByTestId(`knowledge-view-${view}`));
      expect(await screen.findByText(/could not be loaded/i)).toBeVisible();
      const pending = deferred<WikiPageSummary[]>();
      list.mockReturnValueOnce(pending.promise);
      const content = screen.getByTestId('knowledge-view-content');
      fireEvent.click(content);
      expect(screen.queryByText(sample.title)).not.toBeInTheDocument();
      expect(screen.queryByText(/1 pages/)).not.toBeInTheDocument();
      expect(list).toHaveBeenCalledTimes(2);
      await act(async () =>
        pending.reject(new Error('private access failure')),
      );
      expect(
        screen.getByText(/knowledge pages could not be loaded/i),
      ).toBeVisible();
      expect(
        screen.queryByText(/private access failure|1 pages/),
      ).not.toBeInTheDocument();
      expect(screen.queryByText(sample.title)).not.toBeInTheDocument();
      fireEvent.click(content);
      expect(await screen.findByText(sample.title)).toBeVisible();
      expect(list).toHaveBeenCalledTimes(3);
      expect(read).toHaveBeenCalledOnce();
    },
  );

  it.each(['history', 'review'])(
    'revokes %s on Settings changes and refreshes only after authorization, independently of search',
    async (view) => {
      const { config, current, invalidate, history, proposals, list, search } =
        renderFixture();
      const read = view === 'history' ? history : proposals;
      const other = view === 'history' ? proposals : history;
      const text = view === 'history' ? entry.subject : proposal.title;
      fireEvent.click(await screen.findByTestId(`knowledge-view-${view}`));
      expect(await screen.findByText(text)).toBeVisible();
      const pending = deferred<KnowledgeConfig>();
      config.mockReturnValueOnce(pending.promise);
      act(invalidate);
      expect(screen.queryByText(text)).not.toBeInTheDocument();
      expect(screen.queryByText(/Review \(\d+\)/)).not.toBeInTheDocument();
      expect(read).toHaveBeenCalledOnce();
      current.search.enabled = false;
      await act(async () => pending.resolve(structuredClone(current)));
      expect(screen.getByText(text)).toBeVisible();
      current.search.enabled = true;
      current.search.provider = 'none';
      await act(async () => invalidate());
      expect(screen.getByText(text)).toBeVisible();
      expect(read).toHaveBeenCalledTimes(3);
      expect(other).not.toHaveBeenCalled();
      expect(list).toHaveBeenCalledOnce();
      expect(search).not.toHaveBeenCalled();
      current.enabled = false;
      await act(async () => invalidate());
      expect(screen.getByText('Knowledge is disabled')).toBeVisible();
      expect(screen.queryByText(text)).not.toBeInTheDocument();
      expect(
        screen.queryByRole('tablist', { name: 'Knowledge views' }),
      ).not.toBeInTheDocument();
      current.enabled = true;
      await act(async () => invalidate());
      expect(screen.getByTestId('knowledge-view-content')).toHaveAttribute(
        'aria-selected',
        'true',
      );
      expect(screen.getByTestId('knowledge-view-review')).toHaveTextContent(
        /^Review$/,
      );
      expect(read).toHaveBeenCalledTimes(3);
    },
  );

  it.each(['resolve', 'reject'])(
    'ignores late activity %s and completion after rapid tab changes',
    async (outcome) => {
      const { history, proposals } = renderFixture();
      const staleHistory = deferred<WikiHistoryEntry[]>();
      const staleReview = deferred<WikiProposal[]>();
      const latest = deferred<WikiHistoryEntry[]>();
      history
        .mockReturnValueOnce(staleHistory.promise)
        .mockReturnValueOnce(latest.promise);
      proposals.mockReturnValueOnce(staleReview.promise);
      fireEvent.click(await screen.findByTestId('knowledge-view-history'));
      expect(screen.getByText('Loading knowledge history…')).toBeVisible();
      fireEvent.click(screen.getByTestId('knowledge-view-review'));
      expect(screen.getByText('Loading proposed changes…')).toBeVisible();
      fireEvent.click(screen.getByTestId('knowledge-view-history'));
      expect(history).toHaveBeenCalledTimes(2);
      expect(proposals).toHaveBeenCalledOnce();
      await act(async () => {
        if (outcome === 'resolve') {
          staleHistory.resolve([{ ...entry, subject: 'Stale history' }]);
          staleReview.resolve([proposal]);
        } else {
          staleHistory.reject(new Error('private failure'));
          staleReview.reject(new Error('private failure'));
        }
      });
      expect(screen.getByText('Loading knowledge history…')).toBeVisible();
      expect(screen.getByTestId('knowledge-view-review')).toHaveTextContent(
        /^Review$/,
      );
      await act(async () => latest.resolve([entry]));
      expect(screen.getByText(entry.subject)).toBeVisible();
      expect(
        screen.queryByText(
          /Stale history|private failure|could not be loaded/i,
        ),
      ).not.toBeInTheDocument();
    },
  );

  it('keeps search failure local and reloads Content after reauthorizing Review', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { search, list, invalidate } = renderFixture();
    search.mockRejectedValueOnce(new Error('missing addon'));
    fireEvent.change(await screen.findByTestId('knowledge-search-input'), {
      target: { value: 'sample' },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(screen.getByTestId('knowledge-search-error')).toBeVisible();
    fireEvent.click(screen.getByTestId('knowledge-view-review'));
    expect(await screen.findByText(proposal.title)).toBeVisible();
    await act(async () => invalidate());
    expect(screen.getByText(proposal.title)).toBeVisible();
    expect(list).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByTestId('knowledge-view-content'));
    expect(await screen.findByText(sample.title)).toBeVisible();
    expect(list).toHaveBeenCalledTimes(2);
    expect(search).toHaveBeenCalledOnce();
    expect(
      screen.queryByTestId('knowledge-search-error'),
    ).not.toBeInTheDocument();
  });

  it.each(['debounce', 'search', 'page'])(
    'drops pending %s work on a switch to Review',
    async (work) => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { search, getPage, page } = renderFixture();
      const stalePage = deferred<typeof page>();
      const staleSearch = deferred<WikiSearchResult[]>();
      if (work === 'page') {
        getPage.mockReturnValueOnce(stalePage.promise);
        fireEvent.click(await screen.findByText(sample.title));
        expect(getPage).toHaveBeenCalledOnce();
      } else {
        search.mockReturnValueOnce(staleSearch.promise);
        fireEvent.change(await screen.findByTestId('knowledge-search-input'), {
          target: { value: 'pending' },
        });
        if (work === 'search') {
          await act(async () => {
            await vi.advanceTimersByTimeAsync(300);
          });
          expect(search).toHaveBeenCalledOnce();
        }
      }
      fireEvent.click(screen.getByTestId('knowledge-view-review'));
      await act(async () => {
        stalePage.resolve(page);
        staleSearch.resolve([result]);
        await vi.advanceTimersByTimeAsync(300);
      });
      if (work === 'debounce') expect(search).not.toHaveBeenCalled();
      expect(screen.getByText(proposal.title)).toBeVisible();
      fireEvent.click(screen.getByTestId('knowledge-view-content'));
      expect(await screen.findByTestId('knowledge-search-input')).toHaveValue(
        '',
      );
      expect(screen.queryByTestId('knowledge-page')).not.toBeInTheDocument();
      expect(screen.queryByText(result.snippet)).not.toBeInTheDocument();
    },
  );

  it.each(['hide', 'archive', 'workspace', 'project'])(
    'discards activity and pending replies on %s',
    async (transition) => {
      const { props, rerender, proposals, unmount, listeners } =
        renderFixture();
      const stale = deferred<WikiProposal[]>();
      proposals.mockReturnValueOnce(stale.promise);
      fireEvent.click(await screen.findByTestId('knowledge-view-history'));
      expect(await screen.findByText(entry.subject)).toBeVisible();
      fireEvent.click(screen.getByTestId('knowledge-view-review'));
      expect(proposals).toHaveBeenCalledOnce();
      if (transition === 'hide') {
        rerender(<TasksPanel {...props} knowledgeVisible={false} />);
        expect(listeners['settings:changed']).toHaveLength(0);
        rerender(<TasksPanel {...props} />);
      } else if (transition === 'project') {
        rerender(<TasksPanel {...props} projectId="other-project" />);
        rerender(<TasksPanel {...props} />);
      } else {
        rerender(
          <TasksPanel
            {...props}
            workspaceId={transition === 'archive' ? null : 'ws2'}
          />,
        );
      }
      expect(
        await screen.findByTestId('knowledge-view-content'),
      ).toHaveAttribute('aria-selected', 'true');
      await act(async () => stale.resolve([proposal]));
      expect(screen.getByTestId('knowledge-view-review')).toHaveTextContent(
        /^Review$/,
      );
      expect(screen.queryByText(proposal.title)).not.toBeInTheDocument();
      expect(screen.queryByText(entry.subject)).not.toBeInTheDocument();
      unmount();
      expect(listeners['settings:changed']).toHaveLength(0);
    },
  );

  it('keeps project pages available after archiving the last workspace, with a fresh browser', async () => {
    const { props, rerender } = renderFixture();
    fireEvent.change(await screen.findByTestId('knowledge-search-input'), {
      target: { value: 'sample' },
    });
    await screen.findByTestId('knowledge-search-results');
    rerender(<TasksPanel {...props} workspaceId={null} />);
    expect(await screen.findByTestId('knowledge-search-input')).toHaveValue('');
    expect(
      screen.queryByTestId('knowledge-search-results'),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByText(sample.title));
    expect(await screen.findByTestId('knowledge-page')).toHaveTextContent(
      'Page body',
    );
  });

  it('keeps stale replies out of failed and empty search states', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { search } = renderFixture();
    const input = await screen.findByTestId('knowledge-search-input');
    let resolveOld!: (results: WikiSearchResult[]) => void;
    search
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOld = resolve;
          }),
      )
      .mockRejectedValueOnce(new Error('private diagnostic'))
      .mockResolvedValueOnce([]);
    const change = async (value: string) => {
      fireEvent.change(input, { target: { value } });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(300);
      });
    };
    await change('old');
    await change('failure');
    await act(async () => resolveOld([result]));
    expect(screen.getByTestId('knowledge-search-error')).toBeVisible();
    expect(screen.queryByText('private diagnostic')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('knowledge-search-empty'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('knowledge-search-results'),
    ).not.toBeInTheDocument();
    await change('empty');
    expect(screen.getByTestId('knowledge-search-empty')).toBeVisible();
    expect(
      screen.queryByTestId('knowledge-search-error'),
    ).not.toBeInTheDocument();
  });

  it.each([
    { knowledgeVisible: false },
    { workspaceId: 'ws2' },
    { projectId: 'other' },
  ])(
    'clears pending searches when the workspace view changes to %j',
    async (change) => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { search, props, rerender } = renderFixture();
      let resolveOld!: (results: WikiSearchResult[]) => void;
      search.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOld = resolve;
          }),
      );
      fireEvent.change(await screen.findByTestId('knowledge-search-input'), {
        target: { value: 'first' },
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(300);
      });
      fireEvent.change(screen.getByTestId('knowledge-search-input'), {
        target: { value: 'pending' },
      });
      rerender(<TasksPanel {...props} {...change} />);
      rerender(<TasksPanel {...props} />);
      await act(async () => {
        resolveOld([result]);
        await vi.advanceTimersByTimeAsync(300);
      });
      expect(search).toHaveBeenCalledTimes(1);
      expect(await screen.findByTestId('knowledge-search-input')).toHaveValue(
        '',
      );
      expect(
        screen.queryByTestId('knowledge-search-results'),
      ).not.toBeInTheDocument();
    },
  );
});
