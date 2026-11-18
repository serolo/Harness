import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  render,
  cleanup,
  screen,
  fireEvent,
  waitFor,
} from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createQueryClient } from '@renderer/app/providers';
import { Sidebar } from './Sidebar';
import { useWorkspacesStore } from '@renderer/stores/workspaces';
import { useWorkspaceCreationStore } from '@renderer/stores/workspaceCreation';
import { useUiStore } from '@renderer/stores/ui';
import type { PrSummary } from '@shared/github';
import type { Project, Workspace } from '@shared/models';

interface ApiStub {
  invoke: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  stream: ReturnType<typeof vi.fn>;
}

type OnCallback = (payload: unknown) => void;

function installApi(
  projects: Project[],
  workspaces: Workspace[],
  workspaceListPending = false,
  workspacePrs: Record<string, PrSummary | null> = {},
): {
  fireEvent: (event: string, payload: unknown) => void;
  invoke: ReturnType<typeof vi.fn>;
} {
  const callbacks: Record<string, OnCallback[]> = {};
  let activeProjects = [...projects];
  const invoke = vi.fn(
    (channel: string, req?: { projectId?: string; workspaceId?: string }) => {
      if (channel === 'project:list') return Promise.resolve(activeProjects);
      if (channel === 'project:remove') {
        activeProjects = activeProjects.filter(
          (project) => project.id !== req?.projectId,
        );
        return Promise.resolve(undefined);
      }
      if (channel === 'workspace:list') {
        if (workspaceListPending) return new Promise(() => {});
        return Promise.resolve(
          workspaces.filter(
            (workspace) => workspace.projectId === req?.projectId,
          ),
        );
      }
      if (channel === 'github:getWorkspacePr') {
        return Promise.resolve(
          req?.workspaceId ? (workspacePrs[req.workspaceId] ?? null) : null,
        );
      }
      if (channel === 'workspace:suggestNames') {
        return Promise.resolve({
          workspaceName: 'paris',
          worktreeName: 'paris',
          branchName: 'paris',
        });
      }
      if (channel === 'app:ping') return Promise.resolve('ok');
      return Promise.resolve(undefined);
    },
  );
  const on = vi.fn((event: string, cb: OnCallback) => {
    (callbacks[event] ??= []).push(cb);
    return () => {
      callbacks[event] = (callbacks[event] ?? []).filter(
        (entry) => entry !== cb,
      );
    };
  });
  const api: ApiStub = { invoke, on, stream: vi.fn(() => Promise.resolve()) };
  (window as unknown as { api: ApiStub }).api = api;
  return {
    invoke,
    fireEvent: (event, payload) =>
      (callbacks[event] ?? []).forEach((callback) => callback(payload)),
  };
}

const PROJECT_ONE: Project = {
  id: 'proj-1',
  name: 'my-repo',
  originUrl: 'https://github.com/x/y',
  defaultBranch: 'main',
  repoPath: '/tmp/my-repo',
  createdAt: 1,
};

const PROJECT_TWO: Project = {
  ...PROJECT_ONE,
  id: 'proj-2',
  name: 'second-repo',
  repoPath: '/tmp/second-repo',
  createdAt: 2,
};

function workspace(id: string, projectId: string, name: string): Workspace {
  return {
    id,
    projectId,
    name,
    branch: `agent/${name}`,
    baseBranch: 'main',
    worktreePath: `/tmp/${name}`,
    status: 'idle',
    sourceKind: 'none',
    sourceRef: null,
    harness: 'claude_code',
    port: null,
    createdAt: 1,
    archivedAt: null,
    prNumber: null,
  };
}

const WORKSPACE_ONE = workspace('ws-1', PROJECT_ONE.id, 'paris');
const WORKSPACE_TWO = workspace('ws-2', PROJECT_TWO.id, 'tokyo');

function renderSidebar(): void {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <Sidebar />
    </QueryClientProvider>,
  );
}

function resetStore(): void {
  window.localStorage.removeItem('harness:last-workspace-id');
  useWorkspacesStore.setState({
    projects: [],
    workspaces: [],
    selectedWorkspaceId: null,
    selectedProjectId: null,
  });
  useWorkspaceCreationStore.setState({ current: null });
  useUiStore.setState({ newWorkspaceOpen: false });
}

beforeEach(resetStore);

afterEach(() => {
  // Keep the IPC bridge alive until async dialog/sidebar effects have unmounted.
  cleanup();
  vi.restoreAllMocks();
  delete (window as unknown as { api?: unknown }).api;
  resetStore();
});

describe('Sidebar project tree', () => {
  it('renders every project without a project selection dropdown', async () => {
    installApi([PROJECT_ONE, PROJECT_TWO], [WORKSPACE_ONE, WORKSPACE_TWO]);
    renderSidebar();

    expect(await screen.findByText('my-repo')).toBeInTheDocument();
    expect(screen.getByText('second-repo')).toBeInTheDocument();
    expect(screen.queryByLabelText('Select project')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('project-group')).toHaveLength(2);
  });

  it('expands each project to show that project’s sessions', async () => {
    installApi([PROJECT_ONE, PROJECT_TWO], [WORKSPACE_ONE, WORKSPACE_TWO]);
    renderSidebar();

    expect(await screen.findByText('paris')).toBeInTheDocument();
    expect(screen.queryByText('tokyo')).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByTestId('project-toggle')[1]);
    expect(await screen.findByText('tokyo')).toBeInTheDocument();
  });

  it('opens the project containing the restored current workspace', async () => {
    window.localStorage.setItem('harness:last-workspace-id', WORKSPACE_TWO.id);
    installApi([PROJECT_ONE, PROJECT_TWO], [WORKSPACE_ONE, WORKSPACE_TWO]);
    renderSidebar();

    expect(await screen.findByText('tokyo')).toBeInTheDocument();
    expect(useWorkspacesStore.getState()).toMatchObject({
      selectedWorkspaceId: WORKSPACE_TWO.id,
      selectedProjectId: PROJECT_TWO.id,
    });
    expect(screen.getAllByTestId('project-toggle')[1]).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(screen.getAllByTestId('project-toggle')[0]).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(screen.queryByText('paris')).not.toBeInTheDocument();
  });

  it('closes the previous project when another project is opened', async () => {
    installApi([PROJECT_ONE, PROJECT_TWO], [WORKSPACE_ONE, WORKSPACE_TWO]);
    renderSidebar();

    expect(await screen.findByText('paris')).toBeInTheDocument();
    fireEvent.click(screen.getAllByTestId('project-toggle')[1]);

    expect(await screen.findByText('tokyo')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getAllByTestId('project-toggle')[0]).toHaveAttribute(
        'aria-expanded',
        'false',
      ),
    );
    expect(screen.queryByText('paris')).not.toBeInTheDocument();
  });

  it('omits archived workspaces from the project list', async () => {
    const archivedWorkspace: Workspace = {
      ...workspace('ws-archived', PROJECT_ONE.id, 'finished-session'),
      status: 'archived',
      archivedAt: 2,
    };
    installApi([PROJECT_ONE], [WORKSPACE_ONE, archivedWorkspace]);
    renderSidebar();

    expect(await screen.findByText('paris')).toBeInTheDocument();
    expect(screen.queryByText('finished-session')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('workspace-item')).toHaveLength(1);
  });

  it('sorts pinned workspaces before unpinned siblings', async () => {
    const first = workspace('ws-first', PROJECT_ONE.id, 'first');
    const pinned = {
      ...workspace('ws-pinned', PROJECT_ONE.id, 'pinned'),
      isPinned: true,
    };
    installApi([PROJECT_ONE], [first, pinned]);
    renderSidebar();

    const rows = await screen.findAllByTestId('workspace-item');
    expect(rows.map((row) => row.getAttribute('data-workspace-id'))).toEqual([
      'ws-pinned',
      'ws-first',
    ]);
  });

  it('sorts by pin override, active pull request, then newest creation date', async () => {
    const pinnedClosed = {
      ...workspace('ws-pinned', PROJECT_ONE.id, 'pinned-closed'),
      isPinned: true,
      prNumber: 90,
      createdAt: 100,
    };
    const openNewest = {
      ...workspace('ws-open', PROJECT_ONE.id, 'open-newest'),
      // A null persisted number proves branch-discovered PRs affect the ordering.
      prNumber: null,
      createdAt: 900,
    };
    const queued = {
      ...workspace('ws-queued', PROJECT_ONE.id, 'queued'),
      prNumber: 92,
      createdAt: 800,
    };
    const draft = {
      ...workspace('ws-draft', PROJECT_ONE.id, 'draft'),
      prNumber: 93,
      createdAt: 700,
    };
    const closedNewest = {
      ...workspace('ws-closed', PROJECT_ONE.id, 'closed-newest'),
      prNumber: 94,
      createdAt: 1_000,
    };
    const withoutPr = {
      ...workspace('ws-no-pr', PROJECT_ONE.id, 'without-pr'),
      createdAt: 600,
    };
    const pr = (
      number: number,
      state: string,
      extra: Partial<PrSummary> = {},
    ): PrSummary => ({
      number,
      url: `https://github.com/x/y/pull/${number}`,
      title: `PR ${number}`,
      draft: false,
      mergeableState: 'clean',
      state,
      ...extra,
    });

    installApi(
      [PROJECT_ONE],
      [withoutPr, draft, closedNewest, queued, openNewest, pinnedClosed],
      false,
      {
        'ws-pinned': pr(90, 'closed'),
        'ws-open': pr(91, 'open'),
        'ws-queued': pr(92, 'queued', { mergeQueueState: 'queued' }),
        'ws-draft': pr(93, 'open', { draft: true }),
        'ws-closed': pr(94, 'closed'),
      },
    );
    renderSidebar();

    await waitFor(() =>
      expect(
        screen
          .getAllByTestId('workspace-item')
          .map((row) => row.getAttribute('data-workspace-id')),
      ).toEqual([
        'ws-pinned',
        'ws-open',
        'ws-queued',
        'ws-draft',
        'ws-closed',
        'ws-no-pr',
      ]),
    );
  });

  it('uses descending workspace id as a deterministic tie-breaker for equal dates', async () => {
    const zulu = {
      ...workspace('ws-zulu', PROJECT_ONE.id, 'zulu'),
      createdAt: 500,
    };
    const alpha = {
      ...workspace('ws-alpha', PROJECT_ONE.id, 'alpha'),
      createdAt: 500,
    };
    installApi([PROJECT_ONE], [alpha, zulu]);
    renderSidebar();

    await waitFor(() =>
      expect(
        screen
          .getAllByTestId('workspace-item')
          .map((row) => row.getAttribute('data-workspace-id')),
      ).toEqual(['ws-zulu', 'ws-alpha']),
    );
  });

  it('offers a new-workspace action on every project', async () => {
    installApi([PROJECT_ONE, PROJECT_TWO], []);
    renderSidebar();
    await waitFor(() =>
      expect(screen.getAllByTestId('project-new-workspace')).toHaveLength(2),
    );
  });

  it('explains that active workspaces must be archived before project removal', async () => {
    const api = installApi([PROJECT_ONE], [WORKSPACE_ONE]);
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    renderSidebar();

    fireEvent.click(await screen.findByLabelText('Remove project my-repo'));

    expect(alert).toHaveBeenCalledWith(
      'Archive the active workspace before removing “my-repo” from Harness.',
    );
    expect(api.invoke).not.toHaveBeenCalledWith(
      'project:remove',
      expect.anything(),
    );
  });

  it('removes an inactive project after confirmation and selects the next project', async () => {
    const api = installApi([PROJECT_ONE, PROJECT_TWO], []);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderSidebar();

    fireEvent.click(await screen.findByLabelText('Remove project my-repo'));

    await waitFor(() =>
      expect(screen.queryByText('my-repo')).not.toBeInTheDocument(),
    );
    expect(api.invoke).toHaveBeenCalledWith('project:remove', {
      projectId: PROJECT_ONE.id,
    });
    expect(useWorkspacesStore.getState().selectedProjectId).toBe(
      PROJECT_TWO.id,
    );
    expect(window.confirm).toHaveBeenCalledWith(
      'Remove “my-repo” from Harness?\n\nThe repository and archived chat history will stay on disk.',
    );
  });

  it('updates a visible session from workspace status events', async () => {
    const events = installApi([PROJECT_ONE], [WORKSPACE_ONE]);
    renderSidebar();
    await screen.findByText('paris');

    events.fireEvent('workspace:status', {
      workspaceId: WORKSPACE_ONE.id,
      status: 'working',
    });
    await waitFor(() =>
      expect(screen.getByTestId('status-badge')).toHaveAttribute(
        'data-status',
        'working',
      ),
    );
  });

  it('shows the add-project action when there are no projects', async () => {
    installApi([], []);
    renderSidebar();
    expect(await screen.findByTestId('sidebar-empty')).toHaveTextContent(
      'No projects yet.',
    );
    expect(screen.getByTestId('add-project-button')).toBeEnabled();
  });

  it('does not loop or blank the app while workspace lists are pending', async () => {
    installApi([PROJECT_ONE], [], true);
    renderSidebar();

    expect(await screen.findByText('my-repo')).toBeInTheDocument();
    expect(screen.getByText('Loading sessions…')).toBeInTheDocument();
    expect(screen.getByTestId('sidebar')).toBeInTheDocument();
  });

  it('surfaces a creation failure that happens before a workspace exists', async () => {
    installApi([PROJECT_ONE], []);
    useWorkspaceCreationStore.setState({
      current: {
        runId: 'run-1',
        projectId: PROJECT_ONE.id,
        workspaceId: null,
        phase: 'Workspace creation failed',
        lines: [],
        status: 'error',
        error: 'Could not create worktree: branch already exists',
      },
    });
    renderSidebar();

    const alert = await screen.findByTestId('workspace-creation-error');
    expect(alert).toHaveTextContent(
      'Could not create worktree: branch already exists',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(useUiStore.getState().newWorkspaceOpen).toBe(true);
    expect(useWorkspaceCreationStore.getState().current).toBeNull();
  });
});
