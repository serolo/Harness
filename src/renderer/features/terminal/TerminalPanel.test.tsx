import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';

import { TerminalPanel } from './TerminalPanel';
import { publishProjectActionsChanged } from './projectActionUpdates';
import { dispatchTerminalControl } from './terminalControls';
import { useTerminalStore } from './terminalStore';

vi.mock('./TerminalTab', () => ({
  TerminalTab: ({
    tabId,
    initialCommand,
  }: {
    tabId: string;
    initialCommand?: string;
  }) => (
    <div
      data-testid={`terminal-surface-${tabId}`}
      data-initial-command={initialCommand}
    />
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
  vi.restoreAllMocks();
  delete (window as unknown as { api?: unknown }).api;
});

describe('TerminalPanel', () => {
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

  it('opens a named terminal and queues the selected project action command', async () => {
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
        initialCommand: 'npm run test',
      });
      expect(
        screen.getByTestId(`terminal-surface-${tabs[1]!.id}`),
      ).toHaveAttribute('data-initial-command', 'npm run test');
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
        initialCommand: 'npm install',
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
