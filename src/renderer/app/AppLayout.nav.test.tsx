// Deep-link navigation (Phase 6, Track E2). A `nav:deepLink` broadcast (main resolved
// an `harness://…` URL) must select the target workspace. Chat, diff, and terminal now
// have fixed locations, so navigation no longer switches a center tab. Runs under jsdom
// with a stubbed `window.api`; captures the event listeners so the test can fire
// `nav:deepLink` like main would.

import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  render,
  screen,
  waitFor,
  act,
  fireEvent,
} from '@testing-library/react';

import { AppLayout } from '@renderer/app/AppLayout';
import { Providers } from '@renderer/app/providers';
import { useWorkspacesStore } from '@renderer/stores/workspaces';
import { useNavStore } from '@renderer/stores/nav';
import { useTerminalStore } from '@renderer/features/terminal/terminalStore';
import type { Workspace } from '@shared/models';

// AppLayout now opens a terminal as soon as a workspace is selected. Keep these shell
// navigation tests focused on layout behavior rather than mounting xterm in jsdom.
vi.mock('@renderer/features/terminal/TerminalTab', () => ({
  TerminalTab: ({ tabId }: { tabId: string }) => (
    <div data-testid={`terminal-surface-${tabId}`} />
  ),
}));

interface ApiStub {
  invoke: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  stream: ReturnType<typeof vi.fn>;
}

function emptyAnalyticsDashboard() {
  return {
    schemaVersion: 2,
    scope: { kind: 'workspace', workspaceId: 'ws-metrics-a' },
    range: { startAt: 1, endAt: 2 },
    previousRange: null,
    metrics: [],
    catalog: [],
  };
}

/** Install a stubbed api, capturing event listeners so tests can fire broadcasts. */
function installApi(
  override?: (channel: string, request: unknown) => unknown,
): {
  api: ApiStub;
  listeners: Record<string, ((payload: unknown) => void)[]>;
} {
  const listeners: Record<string, ((payload: unknown) => void)[]> = {};
  const invoke = vi.fn((channel: string, request: unknown) => {
    const overridden = override?.(channel, request);
    if (overridden !== undefined) return Promise.resolve(overridden);
    switch (channel) {
      case 'app:ping':
        return Promise.resolve('ok');
      case 'project:list':
      case 'workspace:list':
      case 'diff:commits':
      case 'checkpoint:list':
      case 'comment:list':
      case 'harness:list':
      case 'run:list':
      case 'task:list':
      case 'workspace:listOpenApps':
        return Promise.resolve([]);
      case 'chat:history':
        return Promise.resolve({ turns: [] });
      case 'update:getStatus':
        return Promise.resolve({ state: 'idle', currentVersion: '1.0.0' });
      case 'diff:get':
        return Promise.resolve({ baseRef: 'main', headRef: 'HEAD', files: [] });
      case 'workspace:archivePreview':
        return Promise.resolve({
          hasUncommittedChanges: false,
          changedFileCount: 0,
          willDeleteWorktree: true,
        });
      case 'settings:getEffective':
      case 'settings:getProvenance':
        // Contract-honest objects so the settings overlay renders (getEffective never
        // returns undefined in production); the panel's getAtPath tolerates gaps.
        return Promise.resolve({});
      default:
        return Promise.resolve(undefined);
    }
  });
  const api: ApiStub = {
    invoke,
    on: vi.fn((event: string, cb: (payload: unknown) => void) => {
      (listeners[event] ??= []).push(cb);
      return () => {};
    }),
    stream: vi.fn(() => Promise.resolve()),
  };
  (window as unknown as { api: ApiStub }).api = api;
  return { api, listeners };
}

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  delete (window as unknown as { api?: unknown }).api;
  useWorkspacesStore.setState({
    selectedWorkspaceId: null,
    workspaces: [],
    selectedProjectId: null,
  });
  useNavStore.setState({ target: null });
  useTerminalStore.setState({
    tabsByWorkspace: {},
    activeTabByWorkspace: {},
    bigTerminal: false,
  });
});

describe('AppLayout deep-link navigation', () => {
  it('selects the workspace and keeps diff in the right pane on a nav:deepLink event', async () => {
    const { listeners } = installApi();
    render(
      <Providers>
        <AppLayout />
      </Providers>,
    );

    expect(screen.queryByTestId('center-tabs')).not.toBeInTheDocument();
    expect(screen.queryByTestId('right-work-area')).not.toBeInTheDocument();

    // Fire the broadcast main would send after resolving `harness://workspace/ws-9/diff`.
    act(() => {
      listeners['nav:deepLink']?.forEach((cb) =>
        cb({ workspaceId: 'ws-9', pane: 'diff' }),
      );
    });

    await waitFor(() => {
      expect(useWorkspacesStore.getState().selectedWorkspaceId).toBe('ws-9');
      expect(screen.getByTestId('right-pane')).toHaveClass('flex');
      expect(screen.getByTestId('right-git-pane')).toContainElement(
        screen.getByTestId('diff-panel'),
      );
    });
    // The pending nav target was consumed (won't re-fire).
    expect(useNavStore.getState().target).toBeNull();
  });

  it('selects the workspace and keeps chat centered for a bare link', async () => {
    const { listeners } = installApi();
    render(
      <Providers>
        <AppLayout />
      </Providers>,
    );

    act(() => {
      listeners['nav:deepLink']?.forEach((cb) => cb({ workspaceId: 'ws-3' }));
    });

    await waitFor(() =>
      expect(useWorkspacesStore.getState().selectedWorkspaceId).toBe('ws-3'),
    );
    expect(screen.getByTestId('center-pane')).toContainElement(
      screen.getByTestId('chat-panel'),
    );
  });
});

describe('AppLayout terminal section', () => {
  it('opens workspace metrics for the captured workspace even after selection changes', async () => {
    const workspaceA = {
      id: 'ws-metrics-a',
      projectId: 'project-metrics',
      name: 'Alpha workspace',
      branch: 'agent/alpha',
      status: 'idle',
    } as Workspace;
    const workspaceB = {
      id: 'ws-metrics-b',
      projectId: 'project-metrics',
      name: 'Beta workspace',
      branch: 'agent/beta',
      status: 'idle',
    } as Workspace;
    const { api } = installApi((channel) =>
      channel === 'observability:dashboard'
        ? emptyAnalyticsDashboard()
        : undefined,
    );
    useWorkspacesStore.setState({
      selectedWorkspaceId: workspaceA.id,
      selectedProjectId: workspaceA.projectId,
      workspaces: [workspaceA, workspaceB],
    });

    render(
      <Providers>
        <AppLayout />
      </Providers>,
    );

    const openMetrics = screen.getByTestId('open-workspace-metrics');
    expect(openMetrics).toBeEnabled();
    fireEvent.click(openMetrics);
    expect(
      await screen.findByTestId('workspace-metrics-overlay'),
    ).toHaveTextContent('Alpha workspace');
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith(
        'observability:dashboard',
        expect.objectContaining({
          scope: { kind: 'workspace', workspaceId: workspaceA.id },
        }),
      ),
    );

    act(() => {
      useWorkspacesStore.setState({
        selectedWorkspaceId: workspaceB.id,
        selectedProjectId: workspaceB.projectId,
      });
    });
    expect(screen.getByTestId('workspace-metrics-overlay')).toHaveTextContent(
      'Alpha workspace',
    );
    expect(
      screen.getByTestId('workspace-metrics-overlay'),
    ).not.toHaveTextContent('Beta workspace');

    fireEvent.click(
      screen.getByRole('button', { name: 'Close workspace metrics' }),
    );
    expect(
      screen.queryByTestId('workspace-metrics-overlay'),
    ).not.toBeInTheDocument();
  });

  it('routes the selected workspace open PR into the workspace tools', async () => {
    const workspace = {
      id: 'ws-pr',
      projectId: 'project-pr',
      name: 'PR workspace',
      branch: 'feature/pr-tab',
      status: 'idle',
      prNumber: 42,
    } as Workspace;
    installApi((channel) => {
      if (channel === 'github:getWorkspacePr') {
        return {
          number: 42,
          title: 'Add the pull request workspace tab',
          url: 'https://github.com/serolo/Harness/pull/42',
          state: 'open',
          draft: false,
          mergeableState: 'clean',
          mergeQueueState: null,
        };
      }
      return undefined;
    });
    useWorkspacesStore.setState({
      selectedWorkspaceId: workspace.id,
      selectedProjectId: workspace.projectId,
      workspaces: [workspace],
    });

    render(
      <Providers>
        <AppLayout />
      </Providers>,
    );

    fireEvent.click(screen.getByTestId('right-tool-pull-request'));
    expect(screen.getByTestId('right-panel-header')).toHaveTextContent(
      'Pull Request',
    );
    expect(screen.getByTestId('right-tool-pull-request')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('opens the workspace project Actions settings from Configure', async () => {
    const workspace = {
      id: 'ws-actions',
      projectId: 'project-actions',
      name: 'Actions workspace',
      branch: 'main',
      status: 'idle',
    } as Workspace;
    const { api } = installApi((channel) => {
      if (channel === 'terminal:listActions') {
        return [
          {
            id: 'custom:test',
            title: 'Run tests',
            command: 'npm test',
            kind: 'custom',
          },
        ];
      }
      if (channel === 'project:list') {
        return [
          {
            id: workspace.projectId,
            name: 'Actions project',
            originUrl: '',
            defaultBranch: 'main',
            repoPath: '/src/actions-project',
            createdAt: 1,
          },
        ];
      }
      if (channel === 'settings:getProject') {
        return {
          settings: {
            scripts: {
              setup: '',
              archive: '',
              run: [{ name: 'Run tests', command: 'npm test' }],
            },
            jira: { projectKeys: [], statusColors: [] },
          },
          provenance: {},
          issues: [],
        };
      }
      return undefined;
    });
    useWorkspacesStore.setState({
      selectedWorkspaceId: workspace.id,
      selectedProjectId: workspace.projectId,
      workspaces: [workspace],
    });

    const { unmount } = render(
      <Providers>
        <AppLayout />
      </Providers>,
    );

    fireEvent.click(screen.getByTestId('right-tool-terminal'));
    const runButton = await screen.findByLabelText('Run project action');
    fireEvent.click(runButton);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Configure' }));

    await waitFor(() =>
      expect(screen.getByTestId('settings-overlay')).toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('settings:getProject', {
        projectId: workspace.projectId,
      }),
    );
    expect(screen.getByRole('button', { name: 'Projects' })).toHaveClass(
      'border-fg-1',
    );
    expect(screen.getByRole('tab', { name: 'Actions' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    unmount();
  });

  it('keeps visited workspace terminals mounted while switching workspaces', async () => {
    installApi();
    useWorkspacesStore.setState({
      selectedWorkspaceId: 'ws-a',
      selectedProjectId: 'project-1',
    });
    const { container } = render(
      <Providers>
        <AppLayout />
      </Providers>,
    );

    fireEvent.click(screen.getByTestId('right-tool-terminal'));

    await waitFor(() =>
      expect(
        container.querySelectorAll('[data-testid^="terminal-surface-"]'),
      ).toHaveLength(1),
    );

    act(() => {
      useWorkspacesStore.setState({ selectedWorkspaceId: 'ws-b' });
    });

    await waitFor(() =>
      expect(
        container.querySelectorAll('[data-testid^="terminal-surface-"]'),
      ).toHaveLength(2),
    );
  });

  it('hosts terminal content in the first workspace-tools tab', async () => {
    const { listeners } = installApi();
    render(
      <Providers>
        <AppLayout />
      </Providers>,
    );

    act(() => {
      listeners['nav:deepLink']?.forEach((cb) => cb({ workspaceId: 'ws-4' }));
    });

    fireEvent.click(screen.getByTestId('right-tool-terminal'));
    expect(screen.getByTestId('right-tool-terminal')).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    expect(await screen.findByTestId('terminal-panel')).toBeInTheDocument();
    expect(screen.getByTestId('right-tasks-pane')).toContainElement(
      screen.getByTestId('terminal-panel'),
    );
    expect(screen.queryByTestId('right-terminal-pane')).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText('Collapse terminal section'),
    ).not.toBeInTheDocument();
  });
});

describe('AppLayout menu:action dispatch (Track H1)', () => {
  it('opens one update modal for repeated downloaded broadcasts', async () => {
    const { listeners } = installApi();
    render(
      <Providers>
        <AppLayout />
      </Providers>,
    );
    await waitFor(() => expect(listeners['update:status']).toHaveLength(1));

    act(() => {
      listeners['update:status']?.forEach((cb) =>
        cb({
          state: 'downloaded',
          currentVersion: '1.0.0',
          version: '1.1.0',
        }),
      );
      listeners['update:status']?.forEach((cb) =>
        cb({
          state: 'downloaded',
          currentVersion: '1.0.0',
          version: '1.1.0',
        }),
      );
    });

    await waitFor(() =>
      expect(screen.getAllByTestId('update-modal')).toHaveLength(1),
    );
    expect(
      screen.getByRole('button', { name: 'Restart and update' }),
    ).toBeInTheDocument();
  });

  it('opens the settings overlay on the openSettings action', async () => {
    const { listeners } = installApi();
    render(
      <Providers>
        <AppLayout />
      </Providers>,
    );
    expect(screen.queryByTestId('settings-overlay')).toBeNull();

    act(() => {
      listeners['menu:action']?.forEach((cb) =>
        cb({ actionId: 'openSettings' }),
      );
    });
    await waitFor(() =>
      expect(screen.getByTestId('settings-overlay')).toBeInTheDocument(),
    );
    const dialogContent = screen.getByRole('dialog').firstElementChild;
    expect(dialogContent).toHaveClass('overflow-hidden');
    expect(dialogContent).not.toHaveClass('overflow-y-auto');
    expect(screen.getByRole('dialog')).toHaveStyle({
      width: '1360px',
      height: '860px',
    });
    expect(screen.getByRole('dialog')).toHaveClass('rounded-4', 'shadow-4');
  });

  it('reveals the fixed right pane on the showDiff action', async () => {
    const { listeners } = installApi();
    render(
      <Providers>
        <AppLayout />
      </Providers>,
    );

    expect(screen.queryByTestId('right-pane')).not.toBeInTheDocument();

    act(() => {
      listeners['menu:action']?.forEach((cb) => cb({ actionId: 'showDiff' }));
    });
    await waitFor(() =>
      expect(screen.getByTestId('right-git-pane')).toHaveClass('h-full'),
    );
  });

  it('selects the Nth workspace on selectWorkspace:N', async () => {
    const { listeners } = installApi();
    useWorkspacesStore.setState({
      selectedProjectId: 'p1',
      workspaces: [
        { id: 'w1', projectId: 'p1', status: 'idle' },
        { id: 'w2', projectId: 'p1', status: 'idle' },
      ] as unknown as Workspace[],
    });
    render(
      <Providers>
        <AppLayout />
      </Providers>,
    );

    act(() => {
      listeners['menu:action']?.forEach((cb) =>
        cb({ actionId: 'selectWorkspace:2' }),
      );
    });
    await waitFor(() =>
      expect(useWorkspacesStore.getState().selectedWorkspaceId).toBe('w2'),
    );
  });

  it('archives the selected workspace on archiveWorkspace', async () => {
    const { api, listeners } = installApi();
    const workspace = {
      id: 'w1',
      projectId: 'p1',
      name: 'selected workspace',
      status: 'idle',
    } as Workspace;
    useWorkspacesStore.setState({
      selectedWorkspaceId: workspace.id,
      selectedProjectId: workspace.projectId,
      workspaces: [workspace],
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(
      <Providers>
        <AppLayout />
      </Providers>,
    );

    act(() => {
      listeners['menu:action']?.forEach((cb) =>
        cb({ actionId: 'archiveWorkspace' }),
      );
    });

    await waitFor(() =>
      expect(api.stream).toHaveBeenCalledWith(
        'workspace:archiveStream',
        { id: 'w1' },
        expect.any(Function),
        expect.any(Object),
      ),
    );
  });
});
