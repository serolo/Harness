import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';

import type { TerminalActionInfo, WorkspaceStartupChunk } from '@shared/ipc';
import * as rendererTransport from '@renderer/ipc/transport';
import { useWorkspaceArchiveStore } from '@renderer/stores/workspaceArchive';
import { useWorkspaceCreationStore } from '@renderer/stores/workspaceCreation';
import { TerminalPanel } from './TerminalPanel';
import { startWorkspaceScripts } from './startWorkspaceScripts';
import { publishProjectActionsChanged } from './projectActionUpdates';
import { dispatchTerminalControl } from './terminalControls';
import { useTerminalStore } from './terminalStore';
import { attachTerminalPty, beginTerminalSession } from './terminalSessions';

vi.mock('./TerminalTab', () => ({
  TerminalTab: ({ tabId, actionId }: { tabId: string; actionId?: string }) => (
    <div data-testid={`terminal-surface-${tabId}`} data-action-id={actionId} />
  ),
}));

vi.mock('./terminalControls', () => ({
  dispatchTerminalControl: vi.fn(),
}));

interface ApiStub {
  invoke: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  stream: ReturnType<typeof vi.fn>;
}

beforeEach(() => {
  vi.mocked(dispatchTerminalControl).mockClear();
  const api: ApiStub = {
    invoke: vi.fn((channel: string) =>
      Promise.resolve(channel === 'terminal:listActions' ? [] : undefined),
    ),
    on: vi.fn(() => () => {}),
    stream: vi.fn(() => Promise.resolve()),
  };
  (window as unknown as { api: ApiStub }).api = api;
  useTerminalStore.setState({
    tabsByWorkspace: {},
    activeTabByWorkspace: {},
    bigTerminal: false,
  });
});

afterEach(() => {
  useWorkspaceCreationStore.getState().clear();
  useWorkspaceArchiveStore.getState().clear();
  vi.restoreAllMocks();
  delete (window as unknown as { api?: unknown }).api;
});

const apiAction: TerminalActionInfo = {
  id: 'custom:0:api',
  title: 'API',
  command: 'npm run api',
  kind: 'custom',
  scriptName: 'api',
};
const webAction: TerminalActionInfo = {
  id: 'custom:1:web',
  title: 'Web',
  command: 'npm run web',
  kind: 'custom',
  scriptName: 'web',
};

function panel(workspaceId = 'ws1') {
  return (
    <TerminalPanel
      workspaceId={workspaceId}
      collapsed={false}
      onToggleCollapsed={vi.fn()}
      onConfigureActions={vi.fn()}
    />
  );
}

describe('TerminalPanel', () => {
  it.each(['same', 'replaced'])(
    'checks PTY identity after cancelling and reopening a disposable close dialog (%s PTY)',
    async (identity) => {
      const api = (window as unknown as { api: ApiStub }).api;
      vi.spyOn(rendererTransport, 'getRendererTransport').mockReturnValue({
        disposableSettings: true,
        invoke: api.invoke as rendererTransport.RendererTransport['invoke'],
        onEvent: vi.fn(),
        subscribeStream: vi.fn(),
        getPathForFile: vi.fn(),
      });
      render(panel());
      const close = await screen.findByRole('button', { name: 'Close Local' });
      const tabId = useTerminalStore.getState().tabsByWorkspace.ws1[0]!.id;
      const ptyId = '01234567-1234-4567-8123-012345678901';
      let detach!: () => void;
      act(() => {
        detach = attachTerminalPty(tabId, ptyId);
      });
      try {
        fireEvent.click(close);
        expect(api.invoke).not.toHaveBeenCalled();
        fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
        expect(api.invoke).not.toHaveBeenCalled();
        expect(screen.getByRole('tab', { name: 'Local' })).toBeVisible();
        fireEvent.click(close);
        const terminate = screen.getByRole('button', { name: 'Terminate' });
        if (identity === 'replaced') {
          act(() => {
            detach();
            detach = attachTerminalPty(
              tabId,
              '01234567-1234-4567-8123-012345678902',
            );
          });
          expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
          expect(terminate).not.toBeInTheDocument();
        }
        api.invoke.mockResolvedValueOnce(true);
        await act(async () => {
          fireEvent.click(terminate);
        });
        if (identity === 'replaced') {
          expect(api.invoke).not.toHaveBeenCalled();
          expect(screen.getByRole('tab', { name: 'Local' })).toBeVisible();
        } else {
          expect(api.invoke).toHaveBeenCalledTimes(1);
          expect(api.invoke).toHaveBeenCalledWith('pty:requestClose', {
            ptyId,
          });
          expect(
            screen.queryByRole('tab', { name: 'Local' }),
          ).not.toBeInTheDocument();
        }
      } finally {
        act(detach);
      }
    },
  );

  it('reserves automatic workspace lifecycle scripts while they run outside terminal tabs', async () => {
    const api = (window as unknown as { api: ApiStub }).api;
    api.invoke.mockResolvedValue([
      {
        id: 'lifecycle:setup',
        title: 'Setup',
        command: 'prepare',
        kind: 'setup',
      },
      {
        id: 'lifecycle:archive',
        title: 'Archive',
        command: 'cleanup',
        kind: 'archive',
      },
    ]);
    const store = useTerminalStore.getState();
    const previous = store.openTab('ws1', {
      title: 'Setup',
      actionId: 'lifecycle:setup',
    });
    store.setActionStatus('ws1', previous, 'finished');
    const progress = {
      workspaceId: 'ws1',
      phase: 'Running',
      lines: [],
      error: null,
    };
    useWorkspaceCreationStore.setState({
      current: {
        ...progress,
        projectId: 'project',
        runId: 'run',
        status: 'creating',
      },
    });
    render(panel());
    fireEvent.click(await screen.findByLabelText('Run project action'));
    expect(screen.queryByRole('menuitem', { name: 'Setup' })).toBeNull();
    expect(screen.getByLabelText('Rerun action')).toBeDisabled();
    expect(screen.getByRole('menuitem', { name: 'Archive' })).toBeEnabled();
    act(() => {
      useWorkspaceCreationStore.getState().clear();
      useWorkspaceArchiveStore.setState({
        current: { ...progress, workspaceName: 'Example', status: 'running' },
      });
    });
    expect(screen.getByRole('menuitem', { name: 'Setup' })).toBeEnabled();
    expect(screen.queryByRole('menuitem', { name: 'Archive' })).toBeNull();
    act(() => useWorkspaceArchiveStore.getState().clear());
    expect(screen.getByRole('menuitem', { name: 'Archive' })).toBeEnabled();
  });

  it('distinguishes two interactive scripts with the same name', async () => {
    const api = (window as unknown as { api: ApiStub }).api;
    api.invoke.mockResolvedValue([
      apiAction,
      { ...webAction, scriptName: apiAction.scriptName },
    ]);
    render(panel());
    const run = await screen.findByLabelText('Run project action');
    fireEvent.click(run);
    fireEvent.click(screen.getByRole('menuitem', { name: /API/ }));
    fireEvent.click(run);
    expect(screen.getByRole('menuitem', { name: /Web/ })).toBeEnabled();
  });

  it('hides a launched script immediately and restores it after the tab closes', async () => {
    const api = (window as unknown as { api: ApiStub }).api;
    api.invoke.mockResolvedValue([apiAction, webAction]);
    render(panel());
    const run = await screen.findByLabelText('Run project action');
    fireEvent.click(run);
    fireEvent.click(screen.getByRole('menuitem', { name: /API/ }));
    fireEvent.click(run);
    expect(
      screen.queryByRole('menuitem', { name: /API/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Web/ })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Close API' }));
    fireEvent.click(run);
    expect(screen.getByRole('menuitem', { name: /API/ })).toBeInTheDocument();
  });

  it('offers finished actions without closing output and prevents rerunning a stale tab over a live script', async () => {
    const api = (window as unknown as { api: ApiStub }).api;
    api.invoke.mockResolvedValue([apiAction]);
    const store = useTerminalStore.getState();
    const first = store.openTab('ws1', {
      title: 'Previous API',
      actionId: apiAction.id,
      scriptName: apiAction.scriptName,
    });
    render(panel());
    fireEvent.click(await screen.findByLabelText('Run project action'));
    expect(screen.queryByRole('menuitem', { name: /API/ })).toBeNull();
    act(() => store.setActionStatus('ws1', first, 'finished'));
    fireEvent.click(screen.getByRole('menuitem', { name: /API/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Previous API' }));
    expect(screen.getByLabelText('Rerun action')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Close API' }));
    expect(screen.getByLabelText('Rerun action')).toBeEnabled();
  });

  it('shows a newly saved group first with a horizontal divider before Setup', async () => {
    const api = (window as unknown as { api: ApiStub }).api;
    const setup = {
      id: 'lifecycle:setup',
      title: 'Setup script',
      command: 'install',
      kind: 'setup',
    };
    api.invoke.mockResolvedValueOnce([setup, apiAction, webAction]);
    render(panel());
    fireEvent.click(await screen.findByLabelText('Run project action'));
    const menu = screen.getByRole('menu');
    expect(within(menu).queryByRole('group')).toBeNull();
    api.invoke.mockResolvedValue([
      setup,
      ...[apiAction, webAction].map((action) => ({
        ...action,
        groups: ['Start Server'],
      })),
    ]);
    act(() => publishProjectActionsChanged('project-1'));
    const section = await within(menu).findByRole('group', {
      name: 'Script groups',
    });
    expect(menu.firstElementChild).toBe(section);
    expect(within(section).getByRole('menuitem')).toHaveTextContent(
      'Start Server',
    );
    const divider = section.nextElementSibling;
    expect(divider).toHaveAttribute('role', 'separator');
    expect(divider).toHaveAttribute('aria-orientation', 'horizontal');
    expect(divider?.nextElementSibling).toHaveTextContent('Setup script');
  });

  it('runs each available group member in its own tab and skips overlapping runs per workspace', async () => {
    const api = (window as unknown as { api: ApiStub }).api;
    api.invoke.mockResolvedValue([
      {
        id: 'lifecycle:setup',
        title: 'Setup script',
        command: 'npm install',
        kind: 'setup',
      },
      {
        id: 'lifecycle:archive',
        title: 'Archive script',
        command: 'npm run cleanup',
        kind: 'archive',
      },
      { ...apiAction, groups: ['Dev', 'Check'] },
      { ...webAction, groups: ['Dev'] },
      {
        id: 'custom:2:test',
        title: 'Tests',
        command: 'npm test',
        kind: 'custom',
        scriptName: 'test',
        groups: ['Check'],
      },
    ]);
    const { rerender } = render(panel('ws1'));
    const run = await screen.findByLabelText('Run project action');
    fireEvent.click(run);
    fireEvent.click(screen.getByRole('menuitem', { name: /Dev/ }));
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Local',
      'API',
      'Web',
    ]);
    fireEvent.click(run);
    expect(screen.queryByRole('menuitem', { name: /Dev/ })).toBeNull();
    expect(
      screen.queryByTestId('terminal-project-action-custom:0:api'),
    ).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: /Check/ }));
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Local',
      'API',
      'Web',
      'Tests',
    ]);
    fireEvent.click(run);
    expect(screen.queryByRole('menuitem', { name: /Check/ })).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'Configure' })).toBeEnabled();

    rerender(panel('ws2'));
    fireEvent.click(await screen.findByLabelText('Run project action'));
    expect(screen.getByRole('menuitem', { name: /Dev/ })).toBeEnabled();
    expect(
      screen.getByTestId('terminal-project-action-custom:0:api'),
    ).toBeEnabled();
  });

  it('matches workspace startup runs by script name and offers them again after exit', async () => {
    const api = (window as unknown as { api: ApiStub }).api;
    api.invoke.mockResolvedValue([apiAction]);
    let emit!: (chunk: WorkspaceStartupChunk) => void;
    let finish!: () => void;
    api.stream.mockImplementationOnce((_channel, _arg, onChunk) => {
      emit = onChunk;
      return new Promise<void>((resolve) => {
        finish = resolve;
      });
    });
    const startup = startWorkspaceScripts('ws1', [
      { scriptName: 'api', waitFor: 'port', port: 8080 },
    ]);
    emit({ kind: 'step', scriptName: 'api', title: 'Service' });
    emit({ kind: 'started', scriptName: 'api', runId: 'run-1' });
    emit({ kind: 'ready' });
    await startup;
    render(panel());
    fireEvent.click(await screen.findByLabelText('Run project action'));
    expect(screen.queryByRole('menuitem', { name: /API/ })).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'Configure' })).toBeEnabled();
    act(() => {
      emit({ kind: 'exit', scriptName: 'api', code: 0 });
      finish();
    });
    expect(screen.getByRole('menuitem', { name: /API/ })).toBeEnabled();
    expect(screen.getByRole('tab', { name: 'Service' })).toBeInTheDocument();
  });

  it('shows startup output in separate run tabs and stops the selected script', async () => {
    const api = (window as unknown as { api: ApiStub }).api;
    const { openTab } = useTerminalStore.getState();
    openTab('ws1', {
      title: 'Build',
      startupRun: { output: 'Build complete', status: 'Exited (0)' },
    });
    openTab('ws1', {
      title: 'Server',
      startupRun: {
        output: 'Server ready',
        status: 'Running',
        runId: 'server-run',
      },
    });
    render(
      <TerminalPanel
        workspaceId="ws1"
        collapsed={false}
        onToggleCollapsed={vi.fn()}
        onConfigureActions={vi.fn()}
      />,
    );
    await screen.findByLabelText('No project actions configured');
    expect(screen.getByRole('tab', { name: 'Server' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByLabelText('Server output')).toHaveTextContent(
      'Server ready',
    );
    expect(screen.getByLabelText('Build output')).not.toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Stop script' }));
    expect(api.invoke).toHaveBeenCalledWith('run:stop', {
      workspaceId: 'ws1',
      runId: 'server-run',
    });
    fireEvent.click(screen.getByRole('tab', { name: 'Build' }));
    expect(screen.getByLabelText('Build output')).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Stop script' }),
    ).not.toBeInTheDocument();
  });

  it('keeps the tab when termination is cancelled and closes it when confirmed', async () => {
    const api = (window as unknown as { api: ApiStub }).api;
    api.invoke.mockImplementation((channel: string) =>
      Promise.resolve(channel === 'terminal:listActions' ? [] : false),
    );
    render(
      <TerminalPanel
        workspaceId="ws1"
        collapsed={false}
        onToggleCollapsed={vi.fn()}
        onConfigureActions={vi.fn()}
      />,
    );
    const close = await screen.findByRole('button', { name: 'Close Local' });
    const tabId = useTerminalStore.getState().tabsByWorkspace.ws1[0]!.id;
    let detach!: () => void;
    act(() => {
      detach = attachTerminalPty(tabId, 'pty-1');
    });
    try {
      await act(async () => {
        fireEvent.click(close);
      });
      expect(api.invoke).toHaveBeenCalledWith('pty:requestClose', {
        ptyId: 'pty-1',
      });
      expect(screen.getByRole('tab', { name: 'Local' })).toBeInTheDocument();
      api.invoke.mockResolvedValueOnce(true);
      await act(async () => {
        fireEvent.click(close);
      });
      expect(
        screen.queryByRole('tab', { name: 'Local' }),
      ).not.toBeInTheDocument();
    } finally {
      act(detach);
    }
  });
  it('uses named local session tabs with compact creation controls', async () => {
    const onToggleCollapsed = vi.fn();
    render(
      <TerminalPanel
        workspaceId="ws1"
        collapsed={false}
        onToggleCollapsed={onToggleCollapsed}
        onConfigureActions={vi.fn()}
      />,
    );

    const firstTab = await screen.findByRole('tab', { name: 'Local' });
    expect(firstTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('terminal-tabs')).toHaveAttribute(
      'data-ui',
      'terminal-session-bar',
    );
    expect(screen.getByTestId('terminal-tabs')).toHaveClass('bg-transparent');
    expect(screen.getByTestId('terminal-panel')).not.toHaveClass(
      'rounded-4',
      'm-2',
      'shadow-1',
    );
    expect(screen.getByTestId('terminal-tabs')).not.toHaveTextContent(
      'Terminal',
    );
    expect(firstTab.closest('[data-terminal-kind]')).toHaveAttribute(
      'data-terminal-kind',
      'terminal',
    );
    expect(
      screen.getByTestId('terminal-tab-icon-terminal'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('terminal-tabs')).toContainElement(
      screen.getByTestId('terminal-project-actions'),
    );
    expect(screen.queryByText('Big Terminal')).not.toBeInTheDocument();
    expect(screen.queryByTestId('run-panel')).not.toBeInTheDocument();
    expect(useTerminalStore.getState().tabsByWorkspace.ws1).toHaveLength(1);

    fireEvent.click(screen.getByLabelText('New terminal'));
    expect(screen.getByRole('tab', { name: 'Local (2)' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(useTerminalStore.getState().tabsByWorkspace.ws1).toHaveLength(2);

    fireEvent.click(screen.getByLabelText('Terminal options'));
    expect(screen.getByRole('menu')).toHaveTextContent('New local terminal');

    fireEvent.click(screen.getByLabelText('Collapse terminal section'));
    expect(onToggleCollapsed).toHaveBeenCalledOnce();
  });

  it('opens a named terminal and passes the selected project action ID', async () => {
    const api = (window as unknown as { api: ApiStub }).api;
    api.invoke.mockImplementation((channel: string) =>
      Promise.resolve(
        channel === 'terminal:listActions'
          ? [
              {
                id: 'custom:test',
                title: 'Run tests',
                command: 'npm run test',
                kind: 'custom',
              },
              {
                id: 'custom:incomplete',
                title: 'Incomplete',
                command: '',
                kind: 'custom',
              },
            ]
          : undefined,
      ),
    );

    render(
      <TerminalPanel
        workspaceId="ws1"
        collapsed={false}
        onToggleCollapsed={vi.fn()}
        onConfigureActions={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(screen.getByLabelText('Run project action')).toBeEnabled(),
    );
    fireEvent.click(screen.getByLabelText('Run project action'));

    expect(await screen.findByRole('menu')).toHaveTextContent('Run tests');
    expect(screen.queryByText('Incomplete')).not.toBeInTheDocument();
    expect(screen.getAllByRole('separator')).toHaveLength(1);
    fireEvent.click(screen.getByRole('menuitem', { name: /Run tests/ }));

    await waitFor(() => {
      const tabs = useTerminalStore.getState().tabsByWorkspace.ws1;
      expect(tabs).toHaveLength(2);
      expect(tabs[1]).toMatchObject({
        title: 'Run tests',
        actionId: 'custom:test',
      });
      expect(
        screen.getByTestId(`terminal-surface-${tabs[1]!.id}`),
      ).toHaveAttribute('data-action-id', 'custom:test');
    });

    const runToolbar = screen.getByTestId('terminal-run-toolbar');
    expect(
      screen
        .getByRole('tab', { name: 'Run tests' })
        .closest('[data-terminal-kind]'),
    ).toHaveAttribute('data-terminal-kind', 'run');
    expect(screen.getByTestId('terminal-tab-icon-run')).toBeInTheDocument();
    fireEvent.click(within(runToolbar).getByLabelText('Rerun action'));
    fireEvent.click(within(runToolbar).getByLabelText('Stop action'));
    fireEvent.click(within(runToolbar).getByLabelText('Clear output'));

    const activeRunTab = useTerminalStore.getState().activeTabByWorkspace.ws1;
    expect(vi.mocked(dispatchTerminalControl).mock.calls).toEqual([
      [activeRunTab, 'rerun'],
      [activeRunTab, 'stop'],
      [activeRunTab, 'clear'],
    ]);
  });

  it('puts lifecycle scripts before custom actions with a divider between them', async () => {
    const api = (window as unknown as { api: ApiStub }).api;
    api.invoke.mockImplementation((channel: string) =>
      Promise.resolve(
        channel === 'terminal:listActions'
          ? [
              {
                id: 'lifecycle:setup',
                title: 'Setup script',
                command: 'npm install',
                kind: 'setup',
              },
              {
                id: 'lifecycle:archive',
                title: 'Archive script',
                command: 'npm run cleanup',
                kind: 'archive',
              },
              {
                id: 'custom:test',
                title: 'Run tests',
                command: 'npm test',
                kind: 'custom',
              },
            ]
          : undefined,
      ),
    );

    render(
      <TerminalPanel
        workspaceId="ws1"
        collapsed={false}
        onToggleCollapsed={vi.fn()}
        onConfigureActions={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(screen.getByLabelText('Run project action')).toBeEnabled(),
    );
    fireEvent.click(screen.getByLabelText('Run project action'));

    const menu = await screen.findByRole('menu');
    expect(menu).toHaveTextContent('Setup script');
    expect(menu).toHaveTextContent('Archive script');
    expect(menu).toHaveTextContent('Run tests');
    expect(screen.getAllByRole('separator')).toHaveLength(2);
    const setupAction = screen.getByTestId(
      'terminal-project-action-lifecycle:setup',
    );
    const archiveAction = screen.getByTestId(
      'terminal-project-action-lifecycle:archive',
    );
    expect(setupAction).toHaveTextContent(/^Setup script$/);
    expect(archiveAction).toHaveTextContent(/^Archive script$/);
    expect(screen.getByText('Setup script')).toHaveClass('font-semibold');
    expect(screen.getByText('Archive script')).toHaveClass('font-semibold');
    expect(screen.getByText('npm test')).toBeInTheDocument();
    expect(
      screen.getAllByRole('menuitem').map((item) => item.textContent),
    ).toEqual([
      expect.stringContaining('Setup script'),
      expect.stringContaining('Archive script'),
      expect.stringContaining('Run tests'),
      'Configure',
    ]);
    fireEvent.click(screen.getByRole('menuitem', { name: /Setup script/ }));

    await waitFor(() => {
      const tabs = useTerminalStore.getState().tabsByWorkspace.ws1;
      expect(tabs[1]).toMatchObject({
        title: 'Setup script',
        actionId: 'lifecycle:setup',
      });
    });
  });

  it('disables the play button when no project actions are configured', async () => {
    render(
      <TerminalPanel
        workspaceId="ws1"
        collapsed={false}
        onToggleCollapsed={vi.fn()}
        onConfigureActions={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(
        screen.getByLabelText('No project actions configured'),
      ).toBeDisabled(),
    );
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('refreshes the run menu when project actions are saved', async () => {
    const api = (window as unknown as { api: ApiStub }).api;
    let actions = [
      {
        id: 'custom:api',
        title: 'Start API',
        command: 'npm run api',
        kind: 'custom',
      },
    ];
    api.invoke.mockImplementation((channel: string) =>
      Promise.resolve(channel === 'terminal:listActions' ? actions : undefined),
    );

    render(
      <TerminalPanel
        workspaceId="ws1"
        collapsed={false}
        onToggleCollapsed={vi.fn()}
        onConfigureActions={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(screen.getByLabelText('Run project action')).toBeEnabled(),
    );
    actions = [
      ...actions,
      {
        id: 'custom:install',
        title: 'Install',
        command: './scripts/install.sh',
        kind: 'custom',
      },
    ];

    act(() => publishProjectActionsChanged('project-1'));

    await waitFor(() => expect(api.invoke).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByLabelText('Run project action'));
    expect(await screen.findByRole('menu')).toHaveTextContent('Install');
  });

  it('opens project action settings from Configure', async () => {
    const api = (window as unknown as { api: ApiStub }).api;
    api.invoke.mockImplementation((channel: string) =>
      Promise.resolve(
        channel === 'terminal:listActions'
          ? [
              {
                id: 'custom:test',
                title: 'Run tests',
                command: 'npm test',
                kind: 'custom',
              },
            ]
          : undefined,
      ),
    );
    const onConfigureActions = vi.fn();

    render(
      <TerminalPanel
        workspaceId="ws1"
        collapsed={false}
        onToggleCollapsed={vi.fn()}
        onConfigureActions={onConfigureActions}
      />,
    );

    await waitFor(() =>
      expect(screen.getByLabelText('Run project action')).toBeEnabled(),
    );
    expect(screen.getByLabelText('Run project action')).toHaveTextContent(
      'Run',
    );
    fireEvent.click(screen.getByLabelText('Run project action'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Configure' }));

    expect(onConfigureActions).toHaveBeenCalledOnce();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });
});

describe('disposable terminal close ownership', () => {
  const original = '01234567-1234-4567-8123-012345678901';
  const replacement = '01234567-1234-4567-8123-012345678902';
  const local = () => screen.getByRole('tab', { name: 'Local' });
  const close = () => screen.getByRole('button', { name: 'Close Local' });
  const terminate = () => screen.getByRole('button', { name: 'Terminate' });
  const releases: Array<() => void> = [];

  function attach(tabId: string, ptyId: string) {
    const release = attachTerminalPty(tabId, ptyId);
    releases.push(release);
    return release;
  }

  afterEach(() => {
    act(() => releases.splice(0).forEach((release) => release()));
  });

  function setup() {
    const { invoke } = (window as unknown as { api: ApiStub }).api;
    vi.spyOn(rendererTransport, 'getRendererTransport').mockReturnValue({
      disposableSettings: true,
      invoke: invoke as rendererTransport.RendererTransport['invoke'],
      onEvent: vi.fn(),
      subscribeStream: vi.fn(),
      getPathForFile: vi.fn(),
    });
    const tabId = useTerminalStore.getState().openTab('ws1');
    const session = beginTerminalSession(tabId);
    expect(session.start(original)).toBe(true);
    releases.push(session.dispose);
    const view = render(panel());
    return { invoke, tabId, detach: session.dispose, end: session.end, view };
  }

  function request(invoke: ApiStub['invoke']) {
    let resolve!: (allowed: boolean) => void;
    let reject!: (error: Error) => void;
    invoke.mockReturnValueOnce(
      new Promise<boolean>((yes, no) => {
        resolve = yes;
        reject = no;
      }),
    );
    fireEvent.click(close());
    fireEvent.click(terminate());
    return { resolve, reject };
  }

  it.each(['Enter', 'Escape', 'backdrop'])(
    'defaults to Cancel and dismisses on %s without dispatch',
    (key) => {
      const { invoke } = setup();
      close().focus();
      fireEvent.click(close());
      const cancel = screen.getByRole('button', { name: 'Cancel' });
      expect(cancel).toHaveFocus();
      if (key === 'backdrop')
        fireEvent.click(screen.getByRole('dialog').parentElement!);
      else if (fireEvent.keyDown(cancel, { key }) && key === 'Enter') {
        // jsdom does not synthesize the browser's keyboard activation click.
        fireEvent.click(cancel, { detail: 0 });
      }
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(close()).toHaveFocus();
      expect(local()).toBeVisible();
      expect(invoke).not.toHaveBeenCalled();
    },
  );

  it('consumes confirmation once and permits a fresh request only after a refusal', async () => {
    const { invoke } = setup();
    let reply!: (allowed: boolean) => void;
    invoke.mockReturnValueOnce(
      new Promise<boolean>((resolve) => {
        reply = resolve;
      }),
    );
    fireEvent.click(close());
    const button = terminate();
    act(() => {
      fireEvent.click(button, { detail: 0 });
      fireEvent.click(button);
    });
    fireEvent.click(close());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(invoke.mock.calls).toEqual([
      ['pty:requestClose', { ptyId: original }],
    ]);
    await act(async () => reply(false));
    expect(local()).toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    const retry = request(invoke);
    await act(async () => retry.resolve(true));
    expect(
      screen.queryByRole('tab', { name: 'Local' }),
    ).not.toBeInTheDocument();
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(useTerminalStore.getState().activeTabByWorkspace.ws1).toBeNull();
  });

  it('keeps an attached shell after timeout and requires fresh consent to retry', async () => {
    const { invoke } = setup();
    const first = request(invoke);
    await act(async () => first.reject(new Error('private host details')));
    expect(screen.getByRole('alert').textContent).toBe(
      'Harness could not close this terminal. Try again.',
    );
    expect(local()).toBeVisible();
    fireEvent.click(close());
    expect(invoke.mock.calls).toEqual([
      ['pty:requestClose', { ptyId: original }],
    ]);
    invoke.mockResolvedValueOnce(true);
    await act(async () => {
      fireEvent.click(terminate());
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('tab', { name: 'Local' }),
    ).not.toBeInTheDocument();
    expect(invoke.mock.calls).toEqual([
      ['pty:requestClose', { ptyId: original }],
      ['pty:requestClose', { ptyId: original }],
    ]);
  });

  it('after a timeout and a late exit closes the finished tab without a second host request', async () => {
    const { invoke, detach } = setup();
    const first = request(invoke);
    await act(async () => first.reject(new Error('timeout')));
    expect(screen.getByRole('alert')).toBeVisible();
    act(detach);
    expect(local()).toBeVisible();
    fireEvent.click(close());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('tab', { name: 'Local' }),
    ).not.toBeInTheDocument();
    expect(invoke.mock.calls).toEqual([
      ['pty:requestClose', { ptyId: original }],
    ]);
  });

  it.each(['success', 'failure', 'success after replacement exit'])(
    'ignores late %s from the previous shell',
    async (outcome) => {
      const { invoke, tabId, detach } = setup();
      const old = request(invoke);
      act(() => {
        const end = attach(tabId, replacement);
        detach();
        if (outcome === 'success after replacement exit') end();
      });
      await act(async () => {
        if (outcome === 'failure') old.reject(new Error('old session'));
        else old.resolve(true);
      });
      expect(local()).toBeVisible();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(invoke.mock.calls).toEqual([
        ['pty:requestClose', { ptyId: original }],
      ]);
    },
  );

  it('rechecks the live session when exit and Terminate arrive before the same render', () => {
    const { invoke, end } = setup();
    fireEvent.click(close());
    const button = terminate();
    act(() => {
      end();
      expect(button).toBeInTheDocument();
      fireEvent.click(button);
    });
    expect(invoke).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(local()).toBeVisible();
  });

  it('ignores close approval while a replacement is opening in the same mounted tab', async () => {
    const { invoke, tabId, detach } = setup();
    const old = request(invoke);
    let next!: ReturnType<typeof beginTerminalSession>;
    act(() => {
      next = beginTerminalSession(tabId);
      releases.push(next.dispose);
      detach();
    });
    expect(close()).toBeDisabled();
    await act(async () => old.resolve(true));
    expect(local()).toBeVisible();
    expect(close()).toBeDisabled();
    act(() => {
      expect(next.start(replacement)).toBe(true);
    });
    expect(close()).toBeEnabled();
    fireEvent.click(close());
    expect(terminate()).toBeVisible();
    expect(invoke.mock.calls).toEqual([
      ['pty:requestClose', { ptyId: original }],
    ]);
  });

  it('does not let an older request block or clear a newer request for the same tab', async () => {
    const { invoke, tabId, detach } = setup();
    const old = request(invoke);
    act(() => {
      attach(tabId, replacement);
      detach();
    });
    const current = request(invoke);
    await act(async () => old.reject(new Error('stale')));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(close());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(invoke.mock.calls).toEqual([
      ['pty:requestClose', { ptyId: original }],
      ['pty:requestClose', { ptyId: replacement }],
    ]);
    await act(async () => current.resolve(true));
    expect(
      screen.queryByRole('tab', { name: 'Local' }),
    ).not.toBeInTheDocument();
  });

  it('cannot consume a replacement tab while it is remounting without a started frame', async () => {
    const { invoke, view, detach } = setup();
    const old = request(invoke);
    view.unmount();
    act(detach);
    render(panel());
    await act(async () => old.resolve(true));
    expect(local()).toBeVisible();
    expect(invoke).toHaveBeenCalledOnce();
  });

  it('allows independent close requests and keeps the active sibling selected', async () => {
    const { invoke } = setup();
    act(() => {
      attach(
        useTerminalStore.getState().openTab('ws1', { title: 'Sibling' }),
        replacement,
      );
    });
    const first = request(invoke);
    invoke.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: 'Close Sibling' }));
    await act(async () => {
      fireEvent.click(terminate());
    });
    await act(async () => first.resolve(true));
    expect(
      screen.queryByRole('tab', { name: 'Local' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('tab', { name: 'Sibling', selected: true }),
    ).toBeVisible();
    expect(invoke.mock.calls).toEqual([
      ['pty:requestClose', { ptyId: original }],
      ['pty:requestClose', { ptyId: replacement }],
    ]);
  });
});
