import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  act,
  render,
  cleanup,
  screen,
  fireEvent,
  waitFor,
  within,
} from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createQueryClient } from '@renderer/app/providers';
import * as rendererTransport from '@renderer/ipc/transport';
import { Sidebar } from './Sidebar';
import { useWorkspacesStore } from '@renderer/stores/workspaces';
import { useWorkspaceCreationStore } from '@renderer/stores/workspaceCreation';
import { useUiStore } from '@renderer/stores/ui';
import { ArchiveWorkspaceDialog } from '@renderer/features/workspace/ArchiveWorkspaceDialog';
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
      <ArchiveWorkspaceDialog />
    </QueryClientProvider>,
  );
}

function resetStore(): void {
  window.localStorage.removeItem('harness:last-workspace-id');
  window.localStorage.removeItem('harness:recent-workspace-ids');
  useWorkspacesStore.setState({
    projects: [],
    workspaces: [],
    selectedWorkspaceId: null,
    selectedProjectId: null,
    recentWorkspaceIds: [],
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

  it('opens every project by default and toggles project folders independently', async () => {
    installApi([PROJECT_ONE, PROJECT_TWO], [WORKSPACE_ONE, WORKSPACE_TWO]);
    renderSidebar();

    expect(await screen.findByText('paris')).toBeInTheDocument();
    expect(await screen.findByText('tokyo')).toBeInTheDocument();
    const projectGroups = screen.getAllByTestId('project-group');
    const firstProjectToggle = within(projectGroups[0]).getByRole('button', {
      name: 'Collapse project my-repo',
    });
    const secondProjectToggle = within(projectGroups[1]).getByRole('button', {
      name: 'Collapse project second-repo',
    });
    expect(firstProjectToggle).toHaveAttribute('aria-expanded', 'true');
    expect(secondProjectToggle).toHaveAttribute('aria-expanded', 'true');
    const firstWorkspaceRegionId =
      firstProjectToggle.getAttribute('aria-controls');
    const secondWorkspaceRegionId =
      secondProjectToggle.getAttribute('aria-controls');
    expect(firstWorkspaceRegionId).toMatch(/^project-workspaces-/);
    expect(secondWorkspaceRegionId).toMatch(/^project-workspaces-/);
    expect(firstWorkspaceRegionId).not.toBe(secondWorkspaceRegionId);
    expect(
      projectGroups[0].querySelector(`#${firstWorkspaceRegionId}`),
    ).toBeInTheDocument();
    expect(
      projectGroups[1].querySelector(`#${secondWorkspaceRegionId}`),
    ).toBeInTheDocument();
    expect(
      within(projectGroups[0]).getByTestId('project-folder-icon'),
    ).toHaveAttribute('data-icon', 'folder-open');
    expect(
      within(projectGroups[1]).getByTestId('project-folder-icon'),
    ).toHaveAttribute('data-icon', 'folder-open');

    fireEvent.click(firstProjectToggle);

    expect(within(projectGroups[0]).getByText('paris')).not.toBeVisible();
    expect(
      within(projectGroups[0]).getByTestId('project-workspaces'),
    ).toHaveAttribute('hidden');
    expect(screen.getByText('tokyo')).toBeInTheDocument();
    expect(secondProjectToggle).toHaveAttribute('aria-expanded', 'true');
    const collapsedToggle = within(projectGroups[0]).getByRole('button', {
      name: 'Expand project my-repo',
    });
    expect(collapsedToggle).toHaveAttribute('aria-expanded', 'false');
    expect(
      within(projectGroups[0]).getByTestId('project-folder-icon'),
    ).toHaveAttribute('data-icon', 'folder');
    expect(within(projectGroups[0]).getByText('my-repo')).toBeVisible();
    expect(collapsedToggle).toHaveTextContent(/^my-repo$/);
    expect(
      within(projectGroups[0]).getByLabelText('New workspace in my-repo'),
    ).toBeInTheDocument();
    expect(
      within(projectGroups[0]).getByLabelText('Remove project my-repo'),
    ).toBeInTheDocument();

    fireEvent.click(collapsedToggle);

    expect(await screen.findByText('paris')).toBeInTheDocument();
    expect(screen.getByText('tokyo')).toBeInTheDocument();
    expect(
      within(projectGroups[0]).getByRole('button', {
        name: 'Collapse project my-repo',
      }),
    ).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByTestId('project-workspaces')).toHaveLength(2);
    for (const workspaceList of screen.getAllByTestId('project-workspaces')) {
      expect(workspaceList).not.toHaveClass('border-l');
    }
  });

  it('uses full-width project rows with hover actions and inner workspace indentation', async () => {
    installApi([PROJECT_ONE], [WORKSPACE_ONE]);
    renderSidebar();

    await screen.findByText('paris');
    const projectGroup = screen.getByTestId('project-group');
    const projectToggle = within(projectGroup).getByRole('button', {
      name: 'Collapse project my-repo',
    });
    const projectHeader = projectToggle.parentElement;
    expect(projectHeader).not.toBeNull();
    expect(projectHeader).toHaveClass('w-full', 'hover:bg-bg-3');
    expect(projectToggle).toHaveTextContent(/^my-repo$/);

    const newWorkspace = within(projectGroup).getByRole('button', {
      name: 'New workspace in my-repo',
    });
    const removeProject = within(projectGroup).getByRole('button', {
      name: 'Remove project my-repo',
    });
    for (const action of [newWorkspace, removeProject]) {
      expect(action).toHaveClass(
        'opacity-0',
        'group-hover:opacity-100',
        'group-focus-within:opacity-100',
        'focus-visible:opacity-100',
      );
    }

    const workspaceRegion =
      within(projectGroup).getByTestId('project-workspaces');
    expect(workspaceRegion).not.toHaveClass('ml-2', 'pl-2');

    fireEvent.click(newWorkspace);

    expect(projectToggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('keeps workspace observers mounted while a project is collapsed', async () => {
    const { invoke } = installApi([PROJECT_ONE], [WORKSPACE_ONE]);
    const queryClient = createQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <Sidebar />
      </QueryClientProvider>,
    );

    await screen.findByText('paris');
    const workspacePrQuery = queryClient.getQueryCache().find({
      queryKey: [
        'workspace-pr',
        WORKSPACE_ONE.id,
        WORKSPACE_ONE.branch,
        WORKSPACE_ONE.prNumber,
      ],
    });
    expect(workspacePrQuery?.getObserversCount()).toBe(1);
    const githubLookups = (): number =>
      invoke.mock.calls.filter(
        ([channel]) => channel === 'github:getWorkspacePr',
      ).length;
    await waitFor(() => expect(githubLookups()).toBe(1));

    fireEvent.click(
      screen.getByRole('button', { name: 'Collapse project my-repo' }),
    );

    expect(screen.getByTestId('project-workspaces')).not.toBeVisible();
    expect(workspacePrQuery?.getObserversCount()).toBe(1);

    fireEvent.click(
      screen.getByRole('button', { name: 'Expand project my-repo' }),
    );

    expect(screen.getByTestId('project-workspaces')).toBeVisible();
    expect(workspacePrQuery?.getObserversCount()).toBe(1);
    expect(githubLookups()).toBe(1);
  });

  it('keeps the complete Projects section in the compact edge-aligned scroll region', async () => {
    installApi([PROJECT_ONE], [WORKSPACE_ONE]);
    renderSidebar();

    await screen.findByText('paris');
    const scrollArea = screen.getByTestId('sidebar-scroll-area');
    expect(scrollArea).toHaveClass(
      'sidebar-scrollbar',
      'overflow-y-auto',
      '-mr-3',
      'pr-3',
    );
    expect(
      scrollArea.contains(screen.getByRole('heading', { name: 'Projects' })),
    ).toBe(true);
    const addProjectButton = screen.getByTestId('add-project-button');
    expect(scrollArea.contains(addProjectButton)).toBe(true);
    expect(
      scrollArea.contains(screen.getByRole('heading', { name: 'Recents' })),
    ).toBe(true);

    fireEvent.click(addProjectButton);

    expect(scrollArea.contains(screen.getByTestId('add-project'))).toBe(true);
    expect(screen.getByTestId('sidebar')).not.toHaveClass('sidebar-scrollbar');
  });

  it('restores the current workspace without hiding sibling projects', async () => {
    window.localStorage.setItem('harness:last-workspace-id', WORKSPACE_TWO.id);
    installApi([PROJECT_ONE, PROJECT_TWO], [WORKSPACE_ONE, WORKSPACE_TWO]);
    renderSidebar();

    expect(await screen.findByText('tokyo')).toBeInTheDocument();
    expect(screen.getByText('paris')).toBeInTheDocument();
    expect(useWorkspacesStore.getState()).toMatchObject({
      selectedWorkspaceId: WORKSPACE_TWO.id,
      selectedProjectId: PROJECT_TWO.id,
    });
  });

  it('keeps every project visible when selecting across projects', async () => {
    installApi([PROJECT_ONE, PROJECT_TWO], [WORKSPACE_ONE, WORKSPACE_TWO]);
    renderSidebar();

    const workspaceRows = await screen.findAllByTestId('workspace-item');
    fireEvent.click(within(workspaceRows[1]).getAllByRole('button')[0]);

    expect(screen.getAllByText('tokyo')).not.toHaveLength(0);
    expect(screen.getAllByText('paris')).not.toHaveLength(0);
    expect(useWorkspacesStore.getState().selectedProjectId).toBe(
      PROJECT_TWO.id,
    );
  });

  it('shows a default-open Recents section with a clear empty state', async () => {
    installApi([PROJECT_ONE], [WORKSPACE_ONE]);
    renderSidebar();

    expect(
      await screen.findByRole('heading', { name: 'Recents' }),
    ).toBeVisible();
    expect(screen.getByText('No recent workspaces yet.')).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Collapse recents' }),
    ).toHaveAttribute('aria-expanded', 'true');
  });

  it('orders recent shortcuts by selection, deduplicates them, and selects across projects', async () => {
    installApi([PROJECT_ONE, PROJECT_TWO], [WORKSPACE_ONE, WORKSPACE_TWO]);
    renderSidebar();

    const workspaceRows = await screen.findAllByTestId('workspace-item');
    const workspaceOneButton = within(workspaceRows[0]).getAllByRole(
      'button',
    )[0];
    const workspaceTwoButton = within(workspaceRows[1]).getAllByRole(
      'button',
    )[0];
    fireEvent.click(workspaceOneButton);
    fireEvent.click(workspaceTwoButton);
    fireEvent.click(workspaceOneButton);

    await waitFor(() =>
      expect(
        screen
          .getAllByTestId('recent-workspace-item')
          .map((row) => row.getAttribute('data-workspace-id')),
      ).toEqual([WORKSPACE_ONE.id, WORKSPACE_TWO.id]),
    );

    act(() => useWorkspacesStore.getState().selectWorkspace(null));
    const recentWorkspaceTwo = screen
      .getAllByTestId('recent-workspace-item')
      .find(
        (row) => row.getAttribute('data-workspace-id') === WORKSPACE_TWO.id,
      );
    expect(recentWorkspaceTwo).toBeDefined();
    fireEvent.click(within(recentWorkspaceTwo!).getByRole('button'));

    expect(useWorkspacesStore.getState()).toMatchObject({
      selectedWorkspaceId: WORKSPACE_TWO.id,
      selectedProjectId: PROJECT_TWO.id,
    });
    const selectedRecentButton = within(recentWorkspaceTwo!).getByRole(
      'button',
    );
    expect(selectedRecentButton).toHaveAttribute('aria-current', 'true');
    expect(selectedRecentButton).toHaveClass('bg-bg-3', 'text-fg-1', 'py-1.5');
    expect(selectedRecentButton).not.toHaveClass(
      'border-accent-border',
      'bg-accent-muted',
      'py-2',
    );
    expect(selectedRecentButton.className).not.toContain(
      'shadow-[inset_2px_0_0_var(--accent)]',
    );
    expect(within(workspaceRows[1]).getAllByRole('button')[0]).toHaveAttribute(
      'aria-current',
      'true',
    );
  });

  it('collapses only Recents while leaving every project workspace visible', async () => {
    installApi([PROJECT_ONE, PROJECT_TWO], [WORKSPACE_ONE, WORKSPACE_TWO]);
    renderSidebar();

    const workspaceRows = await screen.findAllByTestId('workspace-item');
    fireEvent.click(within(workspaceRows[0]).getAllByRole('button')[0]);
    expect(await screen.findByTestId('recent-workspace-item')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Collapse recents' }));

    expect(
      screen.queryByTestId('recent-workspace-item'),
    ).not.toBeInTheDocument();
    expect(screen.getByText('paris')).toBeInTheDocument();
    expect(screen.getByText('tokyo')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Expand recents' }),
    ).toHaveAttribute('aria-expanded', 'false');
  });

  it('removes an archived workspace from Recents', async () => {
    installApi([PROJECT_ONE], [WORKSPACE_ONE]);
    renderSidebar();

    const workspaceRow = await screen.findByTestId('workspace-item');
    fireEvent.click(within(workspaceRow).getAllByRole('button')[0]);
    expect(await screen.findByTestId('recent-workspace-item')).toHaveAttribute(
      'data-workspace-id',
      WORKSPACE_ONE.id,
    );

    act(() => useWorkspacesStore.getState().markArchived(WORKSPACE_ONE.id));

    expect(
      screen.queryByTestId('recent-workspace-item'),
    ).not.toBeInTheDocument();
    expect(screen.getByText('No recent workspaces yet.')).toBeVisible();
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

  it('keeps archived rows inside the synthetic project tree and surfaces restore conflicts in the app', async () => {
    const project = { ...PROJECT_ONE, id: 'dev-project' };
    const archived: Workspace = {
      ...workspace('dev-workspace', project.id, 'finished-session'),
      status: 'archived',
      worktreePath: 'synthetic://dev-shell/workspace/dev-workspace',
    };
    const { invoke } = installApi([project], [archived]);
    const fallback = invoke.getMockImplementation()!;
    invoke.mockImplementation((route, request) =>
      route === 'workspace:restore'
        ? Promise.reject(new Error('A live workspace already has this name.'))
        : fallback(route, request),
    );
    const electron = rendererTransport.getRendererTransport();
    vi.spyOn(rendererTransport, 'getRendererTransport').mockReturnValue({
      confirmWorkspaceArchiveInApp: true,
      invoke: electron.invoke.bind(electron),
      onEvent: electron.onEvent.bind(electron),
      subscribeStream: electron.subscribeStream.bind(electron),
      getPathForFile: electron.getPathForFile.bind(electron),
    });
    const nativeConfirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const nativeAlert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    renderSidebar();

    const archivedToggle = await screen.findByTestId('project-archived-toggle');
    expect(invoke).toHaveBeenCalledWith('workspace:list', {
      projectId: project.id,
      includeArchived: true,
    });
    expect(screen.queryByTestId('restore-btn')).not.toBeInTheDocument();
    fireEvent.click(archivedToggle);
    const restore = screen.getByTestId('restore-btn');
    fireEvent.click(
      screen.getByRole('button', { name: 'Collapse project my-repo' }),
    );
    expect(restore).not.toBeVisible();
    fireEvent.click(
      screen.getByRole('button', { name: 'Expand project my-repo' }),
    );
    fireEvent.click(restore);
    const dialog = await screen.findByTestId('workspace-restore-dialog');
    expect(dialog).toHaveTextContent('Restore using the preserved checkout.');
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    });
    expect(invoke).not.toHaveBeenCalledWith(
      'workspace:restore',
      expect.anything(),
    );
    fireEvent.click(screen.getByTestId('restore-btn'));
    fireEvent.click(await screen.findByTestId('workspace-restore-confirm'));
    expect(
      await screen.findByRole('dialog', {
        name: 'Failed to restore workspace',
      }),
    ).toHaveTextContent('A live workspace already has this name.');
    expect(nativeConfirm).not.toHaveBeenCalled();
    expect(nativeAlert).not.toHaveBeenCalled();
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

    await screen.findByText('paris');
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

  it('requires the in-app confirmation when the transport opts in', async () => {
    const api = installApi([PROJECT_ONE, PROJECT_TWO], []);
    const electron = rendererTransport.getRendererTransport();
    vi.spyOn(rendererTransport, 'getRendererTransport').mockReturnValue({
      confirmProjectRemovalInApp: true,
      invoke: electron.invoke.bind(electron),
      onEvent: electron.onEvent.bind(electron),
      subscribeStream: electron.subscribeStream.bind(electron),
      getPathForFile: electron.getPathForFile.bind(electron),
    });
    const nativeConfirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderSidebar();

    const remove = await screen.findByLabelText('Remove project my-repo');
    fireEvent.click(remove);
    const dialog = await screen.findByRole('dialog', {
      name: 'Remove “my-repo” from Harness?',
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(api.invoke).not.toHaveBeenCalledWith(
      'project:remove',
      expect.anything(),
    );
    expect(nativeConfirm).not.toHaveBeenCalled();

    fireEvent.click(remove);
    fireEvent.click(await screen.findByTestId('project-remove-confirm'));
    await waitFor(() =>
      expect(screen.queryByText('my-repo')).not.toBeInTheDocument(),
    );
    expect(api.invoke).toHaveBeenCalledWith('project:remove', {
      projectId: PROJECT_ONE.id,
    });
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
      expect(screen.getByTestId('workspace-status-indicator')).toHaveAttribute(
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
