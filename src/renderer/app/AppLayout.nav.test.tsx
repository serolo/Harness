// Deep-link navigation (Phase 6, Track E2). A `nav:deepLink` broadcast (main resolved
// an `harness://…` URL) must select the target workspace. Chat, diff, and terminal now
// have fixed locations, so navigation no longer switches a center tab. Runs under jsdom
// with a stubbed `window.api`; captures the event listeners so the test can fire
// `nav:deepLink` like main would.

import * as transport from '@renderer/ipc/transport';
import type { LocalAnalyticsDashboardQuery } from '@shared/observability';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { StrictMode } from 'react';
import {
  render,
  screen,
  waitFor,
  within,
  act,
  fireEvent,
} from '@testing-library/react';

import { AppLayout } from '@renderer/app/AppLayout';
import { Providers } from '@renderer/app/providers';
import { useWorkspacesStore } from '@renderer/stores/workspaces';
import { useNavStore } from '@renderer/stores/nav';
import { useTerminalStore } from '@renderer/features/terminal/terminalStore';
import { useComposerStore } from '@renderer/stores/composer';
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

function contextCoachResult(workspaceId: string) {
  return {
    schemaVersion: 1,
    scope: { kind: 'workspace', workspaceId },
    range: { startAt: 1, endAt: 2 },
    recommendations: [
      {
        fingerprint: 'uc-12345678123456781234567812345678',
        ruleId: 'feature.context_reset.v1',
        supportingRuleIds: ['feature.context_reset.v1'],
        category: 'feature',
        targetKey: 'feature:context',
        title: 'Review the active context',
        rationale: 'Measured context pressure is elevated.',
        limitation: 'This is descriptive evidence, not a quality score.',
        confidence: 'medium',
        observedSamples: 6,
        eligibleSamples: 6,
        coverage: {
          observed: 6,
          eligible: 6,
          percentage: 100,
          status: 'complete',
        },
        estimatedSavingsMicros: null,
        evidence: [],
        actions: [
          {
            kind: 'try_model',
            harness: 'codex',
            model: 'gpt-6.2-sol',
            label: 'Try suggested model',
          },
          {
            kind: 'open_feature',
            feature: 'context',
            label: 'Open feature',
          },
          { kind: 'snooze', days: 30, label: 'Snooze 30 days' },
          { kind: 'dismiss', label: 'Dismiss' },
          { kind: 'explain', label: 'Explain' },
        ],
      },
    ],
    unmetRequirements: [],
    explanationSupported: false,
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
  useComposerStore.setState({
    pendingModelTrialByWorkspace: {},
    activeContextByWorkspace: {},
  });
});

describe('AppLayout deep-link navigation', () => {
  it('reveals the browser only for the selected chat and closes it when switching to Chrome', async () => {
    let claudeChromeEnabled = false;
    const { api, listeners } = installApi((channel) => {
      if (channel === 'settings:getEffective')
        return { agent: { claudeChromeEnabled } };
      return channel === 'chat:contexts:list'
        ? [
            {
              id: 'chat-a',
              workspaceId: 'ws-a',
              label: 'Browser test',
              initialHarness: null,
              initialSessionId: null,
            },
          ]
        : undefined;
    });
    useWorkspacesStore.setState({
      selectedWorkspaceId: 'ws-a',
      selectedProjectId: 'project-1',
    });
    const { unmount } = render(
      <StrictMode>
        <Providers>
          <AppLayout />
        </Providers>
      </StrictMode>,
    );
    await waitFor(() =>
      expect(useComposerStore.getState().activeContextByWorkspace['ws-a']).toBe(
        'chat-a',
      ),
    );
    await screen.findByTestId('right-tool-browser');
    const reveal = (workspaceId: string, contextId: string) =>
      act(() => {
        listeners['browser:reveal']?.at(-1)?.({
          workspaceId,
          contextId,
          requestId: 'request',
        });
      });
    reveal('ws-b', 'chat-a');
    reveal('ws-a', 'chat-b');
    expect(screen.queryByTestId('browser-panel')).not.toBeInTheDocument();
    reveal('ws-a', 'chat-a');
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith(
        'browser:control',
        expect.objectContaining({
          action: 'ready',
          requestId: 'request',
          workspaceId: 'ws-a',
          contextId: 'chat-a',
        }),
      ),
    );
    expect(
      api.invoke.mock.calls.filter(
        ([channel, req]) =>
          channel === 'browser:control' && req.action === 'open',
      ),
    ).toHaveLength(1);
    const switchChrome = (enabled: boolean) => {
      claudeChromeEnabled = enabled;
      act(() => listeners['settings:changed']?.forEach((cb) => cb({})));
    };
    switchChrome(true);
    await waitFor(() =>
      expect(
        screen.queryByTestId('right-tool-browser'),
      ).not.toBeInTheDocument(),
    );
    expect(screen.queryByTestId('browser-panel')).not.toBeInTheDocument();
    expect(api.invoke).toHaveBeenCalledWith(
      'browser:control',
      expect.objectContaining({ action: 'close', contextId: 'chat-a' }),
    );
    reveal('ws-a', 'chat-a');
    expect(screen.getByTestId('right-pane')).toHaveClass('hidden');
    switchChrome(false);
    expect(await screen.findByTestId('right-tool-browser')).toBeEnabled();
    expect(screen.queryByTestId('browser-panel')).not.toBeInTheDocument();
    unmount();
  });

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
  it('opens sidebar Usage with Harness-global analytics despite a selected project', async () => {
    const { api } = installApi((channel, request) =>
      channel === 'observability:dashboard'
        ? {
            ...emptyAnalyticsDashboard(),
            scope: (request as { scope: unknown }).scope,
          }
        : undefined,
    );
    useWorkspacesStore.setState({
      selectedWorkspaceId: null,
      selectedProjectId: 'project-selected',
      workspaces: [],
    });

    render(
      <Providers>
        <AppLayout />
      </Providers>,
    );
    fireEvent.click(screen.getByTestId('open-usage'));

    const usageDialog = screen.getByRole('dialog', { name: 'Usage' });
    expect(screen.getByTestId('usage-overlay')).toContainElement(usageDialog);
    expect(usageDialog).toHaveClass('h-full', 'w-full');
    expect(usageDialog).not.toHaveClass('rounded-4', 'border', 'shadow-4');
    expect(usageDialog).toHaveStyle({ width: '100%', height: '100%' });
    expect(await screen.findByText('Harness usage')).toBeVisible();
    expect(api.invoke).toHaveBeenCalledWith(
      'observability:dashboard',
      expect.objectContaining({
        scope: { kind: 'all' },
        comparison: 'previous_period',
      }),
    );
    expect(
      api.invoke.mock.calls.some(
        ([channel]) =>
          channel === 'usage:monthly' || channel === 'delegation:monthly',
      ),
    ).toBe(false);
    expect(screen.queryByText('Selected project')).not.toBeInTheDocument();
  });

  it('keeps the workspace shell and active right tool mounted while Usage is open and restores them after close', async () => {
    const workspace = {
      id: 'ws-usage-shell',
      projectId: 'project-usage-shell',
      name: 'Usage shell workspace',
      branch: 'agent/usage-shell',
      status: 'idle',
    } as Workspace;
    installApi((channel, request) =>
      channel === 'observability:dashboard'
        ? {
            ...emptyAnalyticsDashboard(),
            scope: (request as { scope: unknown }).scope,
          }
        : undefined,
    );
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

    fireEvent.click(screen.getByTestId('right-tool-terminal'));
    expect(await screen.findByTestId('terminal-panel')).toBeInTheDocument();
    expect(screen.getByTestId('right-pane')).toHaveClass('flex');

    fireEvent.click(screen.getByTestId('open-usage'));
    expect(await screen.findByTestId('usage-overlay')).toBeInTheDocument();
    expect(screen.getByTestId('app-layout')).toBeInTheDocument();
    expect(screen.getByTestId('right-pane')).toHaveClass('flex');
    expect(screen.getByTestId('terminal-panel')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close usage' }));
    await waitFor(() =>
      expect(screen.queryByTestId('usage-overlay')).not.toBeInTheDocument(),
    );
    expect(screen.getByTestId('right-pane')).toHaveClass('flex');
    expect(screen.getByTestId('terminal-panel')).toBeInTheDocument();
    expect(useWorkspacesStore.getState().selectedWorkspaceId).toBe(
      workspace.id,
    );
  });

  it('uses the standard right-tool body surface behind workspace metrics', async () => {
    const workspace = {
      id: 'ws-metrics-surface',
      projectId: 'project-metrics-surface',
      name: 'Surface workspace',
      branch: 'agent/metrics-surface',
      status: 'idle',
    } as Workspace;
    installApi((channel, request) =>
      channel === 'observability:dashboard'
        ? {
            ...emptyAnalyticsDashboard(),
            scope: (request as { scope: unknown }).scope,
          }
        : undefined,
    );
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
    fireEvent.click(screen.getByTestId('open-workspace-metrics'));

    expect(await screen.findByTestId('right-metrics-pane')).toBeVisible();
    expect(screen.getByTestId('right-work-area')).toHaveClass('bg-surface-app');
  });

  it('keeps open workspace metrics synchronized with the selected workspace', async () => {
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
    const { api } = installApi((channel, request) =>
      channel === 'observability:dashboard'
        ? {
            ...emptyAnalyticsDashboard(),
            scope: (request as { scope: unknown }).scope,
          }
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
    expect(await screen.findByTestId('right-pane')).toHaveClass('flex');
    expect(screen.getByTestId('right-panel-header')).toHaveTextContent(
      'Workspace Metrics',
    );
    expect(screen.getByTestId('right-metrics-pane')).toHaveTextContent(
      'Alpha workspace',
    );
    expect(screen.getByTestId('right-work-area')).toHaveClass('bg-surface-app');
    expect(screen.getByTestId('center-pane')).toContainElement(
      screen.getByTestId('chat-panel'),
    );
    expect(
      screen.queryByTestId('workspace-metrics-overlay'),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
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
    await waitFor(() =>
      expect(screen.getByTestId('right-metrics-pane')).toHaveTextContent(
        'Beta workspace',
      ),
    );
    expect(screen.getByTestId('right-metrics-pane')).not.toHaveTextContent(
      'Alpha workspace',
    );
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith(
        'observability:dashboard',
        expect.objectContaining({
          scope: { kind: 'workspace', workspaceId: workspaceB.id },
        }),
      ),
    );

    fireEvent.click(openMetrics);
    expect(screen.getByTestId('right-pane')).toHaveClass('hidden');

    fireEvent.click(openMetrics);
    expect(await screen.findByTestId('right-metrics-pane')).toHaveTextContent(
      'Beta workspace',
    );
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith(
        'observability:dashboard',
        expect.objectContaining({
          scope: { kind: 'workspace', workspaceId: workspaceB.id },
        }),
      ),
    );

    fireEvent.click(screen.getByTestId('close-right-pane'));
    expect(screen.getByTestId('right-pane')).toHaveClass('hidden');
    await waitFor(() => expect(openMetrics).toHaveFocus());

    fireEvent.click(openMetrics);
    expect(await screen.findByTestId('right-metrics-pane')).toHaveTextContent(
      'Beta workspace',
    );
    act(() => {
      useWorkspacesStore.setState({
        selectedWorkspaceId: null,
        selectedProjectId: null,
      });
    });
    await waitFor(() =>
      expect(screen.getByTestId('right-pane')).toHaveClass('hidden'),
    );
    expect(screen.queryByTestId('right-metrics-pane')).not.toBeInTheDocument();
    expect(openMetrics).toBeDisabled();

    fireEvent.click(screen.getByTestId('right-tool-terminal'));
    expect(screen.getByTestId('right-panel-header')).toHaveTextContent(
      'Terminal',
    );
    expect(screen.queryByTestId('right-metrics-pane')).not.toBeInTheDocument();
  });

  it('captures a fresh stable analytics range each time metrics is explicitly reopened', async () => {
    const dayMs = 24 * 60 * 60 * 1_000;
    let fakeNow = Date.UTC(2026, 0, 15, 12);
    vi.spyOn(Date, 'now').mockImplementation(() => fakeNow);
    const workspace = {
      id: 'ws-range',
      projectId: 'project-range',
      name: 'Range workspace',
      branch: 'agent/range',
      status: 'idle',
    } as Workspace;
    const { api } = installApi((channel, request) => {
      if (channel === 'observability:dashboard') {
        return {
          ...emptyAnalyticsDashboard(),
          scope: (request as { scope: unknown }).scope,
        };
      }
      if (channel === 'observability:dashboardPanel') {
        const panelRequest = request as {
          scope: unknown;
          startAt: number;
          endAt: number;
          panel: string;
        };
        return {
          schemaVersion: 2,
          scope: panelRequest.scope,
          range: {
            startAt: panelRequest.startAt,
            endAt: panelRequest.endAt,
          },
          panel: panelRequest.panel,
          metrics: [],
          trends: [],
          comparisons: [],
          associations: [],
          traces: [],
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

    const openMetrics = screen.getByTestId('open-workspace-metrics');
    fireEvent.click(openMetrics);
    await waitFor(() =>
      expect(
        api.invoke.mock.calls.filter(
          ([channel]) => channel === 'observability:dashboard',
        ),
      ).toHaveLength(1),
    );
    const firstOverviewRequest = api.invoke.mock.calls.find(
      ([channel]) => channel === 'observability:dashboard',
    )?.[1] as { startAt: number; endAt: number };
    expect(firstOverviewRequest).toEqual(
      expect.objectContaining({
        startAt: fakeNow - 366 * dayMs,
        endAt: fakeNow,
      }),
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Cost & Tokens' }));
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith(
        'observability:dashboardPanel',
        expect.objectContaining({
          startAt: firstOverviewRequest.startAt,
          endAt: firstOverviewRequest.endAt,
          panel: 'cost_tokens',
        }),
      ),
    );

    fireEvent.click(openMetrics);
    expect(screen.getByTestId('right-pane')).toHaveClass('hidden');
    fakeNow += 7 * dayMs;
    fireEvent.click(openMetrics);
    await waitFor(() => {
      const overviewRequests = api.invoke.mock.calls
        .filter(([channel]) => channel === 'observability:dashboard')
        .map(([, request]) => request as { startAt: number; endAt: number });
      expect(
        overviewRequests.some((request) => request.endAt === fakeNow),
      ).toBe(true);
    });
    const secondOverviewRequest = api.invoke.mock.calls
      .filter(([channel]) => channel === 'observability:dashboard')
      .map(([, request]) => request as { startAt: number; endAt: number })
      .find((request) => request.endAt === fakeNow);
    expect(secondOverviewRequest).toBeDefined();
    if (!secondOverviewRequest) throw new Error('missing reopened range');
    expect(secondOverviewRequest).toEqual(
      expect.objectContaining({
        startAt: fakeNow - 366 * dayMs,
        endAt: fakeNow,
      }),
    );
    expect(secondOverviewRequest.endAt).not.toBe(firstOverviewRequest.endAt);

    fireEvent.click(screen.getByRole('tab', { name: 'Cost & Tokens' }));
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith(
        'observability:dashboardPanel',
        expect.objectContaining({
          startAt: secondOverviewRequest.startAt,
          endAt: secondOverviewRequest.endAt,
          panel: 'cost_tokens',
        }),
      ),
    );
  });

  it('retargets recommendation actions to the newly selected workspace and context', async () => {
    const workspaceA = {
      id: 'ws-context-a',
      projectId: 'project-context',
      name: 'Context source',
      branch: 'agent/context-a',
      status: 'idle',
    } as Workspace;
    const workspaceB = {
      id: 'ws-context-b',
      projectId: 'project-context',
      name: 'Later selection',
      branch: 'agent/context-b',
      status: 'idle',
    } as Workspace;
    const { api } = installApi((channel, request) => {
      if (channel === 'observability:dashboard') {
        return {
          ...emptyAnalyticsDashboard(),
          scope: (request as { scope: unknown }).scope,
        };
      }
      if (channel === 'usageCoach:list') {
        const workspaceId = (
          request as {
            scope: { kind: 'workspace'; workspaceId: string };
          }
        ).scope.workspaceId;
        return contextCoachResult(workspaceId);
      }
      return undefined;
    });
    useWorkspacesStore.setState({
      selectedWorkspaceId: workspaceA.id,
      selectedProjectId: workspaceA.projectId,
      workspaces: [workspaceA, workspaceB],
    });
    useComposerStore.setState({
      activeContextByWorkspace: {
        [workspaceA.id]: 'context-a',
        [workspaceB.id]: 'context-b',
      },
    });

    render(
      <Providers>
        <AppLayout />
      </Providers>,
    );

    fireEvent.click(screen.getByTestId('open-workspace-metrics'));
    expect(await screen.findByTestId('right-metrics-pane')).toHaveTextContent(
      'Context source',
    );
    act(() => {
      useWorkspacesStore.setState({
        selectedWorkspaceId: workspaceB.id,
        selectedProjectId: workspaceB.projectId,
      });
    });

    await waitFor(() =>
      expect(screen.getByTestId('right-metrics-pane')).toHaveTextContent(
        'Later selection',
      ),
    );
    act(() => {
      useComposerStore.getState().setActiveContext(workspaceB.id, 'context-b');
    });

    fireEvent.click(screen.getByRole('tab', { name: 'Recommendations' }));
    const tryModel = await screen.findByRole('button', {
      name: 'Try suggested model',
    });
    await waitFor(() => expect(tryModel).toBeEnabled());
    fireEvent.click(tryModel);

    await waitFor(() =>
      expect(useWorkspacesStore.getState().selectedWorkspaceId).toBe(
        workspaceB.id,
      ),
    );
    expect(
      useComposerStore.getState().pendingModelTrialByWorkspace[workspaceB.id],
    ).toEqual({
      harness: 'codex',
      model: 'gpt-6.2-sol',
      contextId: 'context-b',
    });
    expect(
      useComposerStore.getState().pendingModelTrialByWorkspace[workspaceA.id],
    ).toBeUndefined();
    expect(screen.getByTestId('right-pane')).toHaveClass('hidden');
    expect(screen.queryByTestId('right-metrics-pane')).not.toBeInTheDocument();
    expect(screen.getByTestId('open-workspace-metrics')).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith(
        'usageCoach:recordAction',
        expect.objectContaining({
          scope: { kind: 'workspace', workspaceId: workspaceB.id },
          fingerprint: 'uc-12345678123456781234567812345678',
          action: 'tried',
        }),
      ),
    );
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

    fireEvent.click(await screen.findByTestId('right-tool-pull-request'));
    expect(screen.getByTestId('right-panel-header')).toHaveTextContent(
      'Pull Request',
    );
    expect(screen.getByTestId('right-tool-pull-request')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('shows Jira and Pull Request actions only when the selected workspace can open them', async () => {
    const unavailableWorkspace = {
      id: 'ws-unavailable-actions',
      projectId: 'project-actions',
      name: 'No linked actions',
      branch: 'feature/no-actions',
      status: 'idle',
      jiraIssue: null,
    } as Workspace;
    const linkedWorkspace = {
      id: 'ws-linked-actions',
      projectId: 'project-actions',
      name: 'Linked actions',
      branch: 'feature/linked-actions',
      status: 'idle',
      prNumber: 42,
      jiraIssue: {
        key: 'W2BT-4242',
        title: 'Keep workspace actions relevant',
        status: 'In Progress',
        site: 'whereto.atlassian.net',
        url: 'https://whereto.atlassian.net/browse/W2BT-4242',
        attachedAt: 1,
        refreshedAt: 1,
      },
    } as Workspace;
    const closedPrWorkspace = {
      id: 'ws-closed-pr-actions',
      projectId: 'project-actions',
      name: 'Closed PR actions',
      branch: 'feature/closed-pr',
      status: 'idle',
      prNumber: 43,
    } as Workspace;
    installApi((channel, request) => {
      if (channel !== 'github:getWorkspacePr') return undefined;
      const workspaceId = (request as { workspaceId: string }).workspaceId;
      if (workspaceId === linkedWorkspace.id) {
        return {
          number: 42,
          title: 'Keep workspace actions relevant',
          url: 'https://github.com/serolo/Harness/pull/42',
          state: 'open',
          draft: false,
          mergeableState: 'clean',
          mergeQueueState: null,
        };
      }
      if (workspaceId === closedPrWorkspace.id) {
        return {
          number: 43,
          title: 'Already closed',
          url: 'https://github.com/serolo/Harness/pull/43',
          state: 'closed',
          draft: false,
          mergeableState: 'unknown',
          mergeQueueState: null,
        };
      }
      return null;
    });
    useWorkspacesStore.setState({
      selectedWorkspaceId: unavailableWorkspace.id,
      selectedProjectId: unavailableWorkspace.projectId,
      workspaces: [unavailableWorkspace, linkedWorkspace, closedPrWorkspace],
    });

    render(
      <Providers>
        <AppLayout />
      </Providers>,
    );

    await waitFor(() =>
      expect(window.api.invoke).toHaveBeenCalledWith('github:getWorkspacePr', {
        workspaceId: unavailableWorkspace.id,
      }),
    );
    expect(screen.queryByTestId('right-tool-jira')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('right-tool-pull-request'),
    ).not.toBeInTheDocument();

    act(() => {
      useWorkspacesStore.setState({
        selectedWorkspaceId: linkedWorkspace.id,
      });
    });

    const jiraAction = await screen.findByTestId('right-tool-jira');
    const pullRequestAction = await screen.findByTestId(
      'right-tool-pull-request',
    );
    const terminalAction = screen.getByTestId('right-tool-terminal');
    const filesAction = screen.getByTestId('right-tool-files');
    expect(
      terminalAction.compareDocumentPosition(jiraAction) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      jiraAction.compareDocumentPosition(pullRequestAction) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      pullRequestAction.compareDocumentPosition(filesAction) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    act(() => jiraAction.focus());
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Jira');
    expect(jiraAction).toHaveAccessibleName('Open Jira');
    act(() => jiraAction.blur());
    await waitFor(() =>
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument(),
    );

    act(() => pullRequestAction.focus());
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'Pull Request',
    );
    expect(pullRequestAction).toHaveAccessibleName('Open Pull Request');
    act(() => pullRequestAction.blur());

    act(() => {
      useWorkspacesStore.setState({
        selectedWorkspaceId: closedPrWorkspace.id,
      });
    });

    await waitFor(() =>
      expect(window.api.invoke).toHaveBeenCalledWith('github:getWorkspacePr', {
        workspaceId: closedPrWorkspace.id,
      }),
    );
    await waitFor(() =>
      expect(
        screen.queryByTestId('right-tool-pull-request'),
      ).not.toBeInTheDocument(),
    );
    expect(screen.queryByTestId('right-tool-jira')).not.toBeInTheDocument();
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

  it('opens Live session from the header and keeps terminal content separately addressable', async () => {
    const { listeners } = installApi();
    render(
      <Providers>
        <AppLayout />
      </Providers>,
    );

    act(() => {
      listeners['nav:deepLink']?.forEach((cb) => cb({ workspaceId: 'ws-4' }));
    });

    fireEvent.click(screen.getByTestId('right-tool-activity'));
    expect(screen.getByTestId('right-tool-activity')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByTestId('right-panel-header')).toHaveTextContent(
      'Live session',
    );
    expect(screen.getByTestId('right-tasks-pane')).toContainElement(
      screen.getByTestId('workspace-activity-content'),
    );
    expect(screen.queryByTestId('terminal-panel')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('right-tool-terminal'));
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

describe('ordinary disposable analytics navigation', () => {
  const workspace = {
    id: 'dev-workspace',
    projectId: 'dev-project',
    name: 'Development',
    branch: 'feature/tauri-dev-shell',
    status: 'idle',
    archivedAt: null,
  } as Workspace;
  function openShell(
    read: (request: LocalAnalyticsDashboardQuery) => unknown,
    offline = false,
  ) {
    const { api } = installApi((channel, request) => {
      if (channel === 'observability:dashboard')
        return read(request as LocalAnalyticsDashboardQuery);
      if (channel === 'workspace:list') return [workspace];
      if (channel === 'chat:contexts:list')
        return [
          {
            id: '01923456-aaaa-7abc-8bcd-0123456789ab',
            workspaceId: workspace.id,
            label: 'Untitled',
            initialSessionId: null,
            position: 0,
            createdAt: 1,
          },
        ];
      if (offline && channel === 'github:getWorkspacePr')
        return Promise.reject({
          __appError: true,
          code: 'integration',
          message: 'no GitHub account connected',
        });
      return undefined;
    });
    const { invoke, onEvent, subscribeStream, getPathForFile } =
      transport.getRendererTransport();
    const review = {
      invoke,
      onEvent,
      subscribeStream,
      getPathForFile,
      disposableWorkspaceReview: true as const,
    };
    vi.spyOn(transport, 'getRendererTransport').mockReturnValue(review);
    useWorkspacesStore.setState({
      selectedWorkspaceId: workspace.id,
      selectedProjectId: workspace.projectId,
      workspaces: [workspace],
    });
    render(
      <Providers loadRuntimeTheme={false}>
        <AppLayout />
      </Providers>,
    );
    return () =>
      api.invoke.mock.calls.filter(([channel]) =>
        /^(observability|usageCoach):/.test(channel),
      );
  }

  it('shows verified disconnection without enabling issue insertion in the composer', async () => {
    openShell(() => undefined, true);
    const status = await screen.findByTestId('github-pr-error');
    expect(status).toHaveAttribute('data-offline-disconnected', 'true');
    expect(status).toHaveTextContent(/no GitHub account connected/i);
    expect(status.querySelector('button')).toBeNull();
    expect(screen.queryByTestId('chat-pr-banner')).toBeNull();
    expect(await screen.findByTestId('chat-fixture-prompt')).toBeEnabled();
    expect(screen.queryByTestId('composer-plus')).toBeNull();
    expect(screen.queryByTestId('composer-plus-issue')).toBeNull();
    expect(screen.queryByTestId('composer-model')).toBeNull();
    expect(window.api.invoke).not.toHaveBeenCalledWith(
      'github:listIssues',
      expect.anything(),
    );
  });

  function result(
    { scope, startAt, endAt }: LocalAnalyticsDashboardQuery,
    turns: number,
  ) {
    return {
      ...emptyAnalyticsDashboard(),
      scope,
      range: { startAt, endAt },
      metrics: [
        {
          metricId: 'turns.total',
          evidence: 'measured',
          unit: 'count',
          value: turns,
          coverage: {
            eligible: turns,
            observed: turns,
            percentage: 100,
            status: 'complete',
          },
        },
      ],
    };
  }

  it('restricts global Usage and retires pending Metrics on close without recreating a terminal', async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    let first = true;
    const reads = openShell((query) => {
      if (query.scope.kind === 'all') return result(query, 4);
      if (!first) return result(query, 3);
      first = false;
      return pending.then(() => result(query, 71));
    });
    fireEvent.click(screen.getByTestId('right-tool-terminal'));
    const terminal = await screen.findByTestId(/^terminal-surface-/);
    fireEvent.click(screen.getByTestId('open-usage'));
    const usage = within(screen.getByRole('dialog', { name: 'Usage' }));
    expect(await usage.findByTestId('metric-turns.total')).toHaveTextContent(
      '4 of 4 observed',
    );
    expect(usage.getByText(/synthetic/i)).toBeVisible();
    expect(usage.queryByRole('tablist')).toBeNull();
    expect(usage.queryByRole('button', { name: /clear/i })).toBeNull();
    fireEvent.click(usage.getByRole('button', { name: 'Close usage' }));
    expect(screen.queryByTestId('usage-overlay')).toBeNull();

    const metrics = screen.getByTestId('open-workspace-metrics');
    fireEvent.click(metrics);
    await waitFor(() => expect(reads()).toHaveLength(2));
    fireEvent.click(screen.getByTestId('close-right-pane'));
    expect(screen.queryByTestId('analytics-dashboard')).toBeNull();
    fireEvent.click(metrics);
    const pane = within(await screen.findByTestId('right-metrics-pane'));
    expect(await pane.findByTestId('metric-turns.total')).toHaveTextContent(
      '3 of 3 observed',
    );
    expect(pane.getByText(/synthetic/i)).toBeVisible();
    expect(pane.queryByRole('tablist')).toBeNull();
    await act(async () => release());
    expect(pane.getByTestId('metric-turns.total')).toHaveTextContent(
      '3 of 3 observed',
    );
    fireEvent.click(screen.getByTestId('right-tool-terminal'));
    expect(screen.queryByTestId('analytics-dashboard')).toBeNull();
    expect(screen.getByTestId(/^terminal-surface-/)).toBe(terminal);
    const scoped = [
      'observability:dashboard',
      expect.objectContaining({
        scope: { kind: 'workspace', workspaceId: workspace.id },
        comparison: 'none',
      }),
    ];
    expect(reads()).toEqual([
      [
        'observability:dashboard',
        expect.objectContaining({
          scope: { kind: 'all' },
          comparison: 'previous_period',
        }),
      ],
      scoped,
      scoped,
    ]);
  });

  it.each([
    ['another workspace', [{ ...workspace, id: 'other' }]],
    [
      'archival',
      [{ ...workspace, status: 'archived' as const, archivedAt: 1 }],
    ],
    ['lost registration', []],
  ] as const)(
    'drops existing metrics on %s without widening scope',
    async (_reason, workspaces) => {
      const reads = openShell((query) => result(query, 3));
      fireEvent.click(screen.getByTestId('open-workspace-metrics'));
      await screen.findByTestId('metric-turns.total');
      act(() => {
        useWorkspacesStore.setState({
          selectedWorkspaceId: workspaces.at(0)?.id ?? workspace.id,
          workspaces: [...workspaces],
        });
      });
      expect(screen.queryByTestId('metric-turns.total')).toBeNull();
      expect(screen.getByTestId('right-pane')).toHaveTextContent(
        /unavailable/i,
      );
      expect(reads()).toHaveLength(1);
    },
  );
});
