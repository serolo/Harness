import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Agents } from './agents';
import { App } from './main';
import { api } from './transport';

vi.mock('./transport', () => ({
  api: {
    state: vi.fn(),
    changes: vi.fn(),
    diff: vi.fn(),
    navigate: vi.fn(),
    list: vi.fn(),
    pick: vi.fn(),
    selectWorkspace: vi.fn(),
    startAgent: vi.fn(),
    readAgent: vi.fn(),
    writeAgent: vi.fn(),
    resizeAgent: vi.fn(),
    stopAgent: vi.fn(),
    quitAgents: vi.fn(),
  },
}));

const terminals = vi.hoisted(() => ({
  input: [] as Array<(data: string) => void>,
  resize: [] as Array<(size: { cols: number; rows: number }) => void>,
  output: vi.fn(),
}));
vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class {
    fit() {}
  },
}));
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    cols = 80;
    rows = 24;
    parser = { registerOscHandler: () => ({ dispose() {} }) };
    loadAddon() {}
    open() {}
    focus() {}
    dispose() {}
    onData(send: (data: string) => void) {
      terminals.input.push(send);
      return { dispose() {} };
    }
    onResize(resize: (size: { cols: number; rows: number }) => void) {
      terminals.resize.push(resize);
      return { dispose() {} };
    }
    write(data: Uint8Array, done?: () => void) {
      terminals.output(data);
      done?.();
    }
  },
}));

const backend = vi.mocked(api);
const workspace = { id: 'docs', name: 'Docs', folder: 'docs', file: '' };
const project = {
  id: 'example',
  name: 'Example',
  path: '/fixture/Example',
  branch: 'main',
  available: true,
  workspaces: [workspace],
  activeWorkspace: workspace.id,
};

function mount() {
  const onRunning = vi.fn();
  const onFiles = vi.fn();
  render(
    <Agents
      project={project}
      workspace={workspace}
      busy={false}
      onRunning={onRunning}
      onFiles={onFiles}
    >
      <p>Example files</p>
    </Agents>,
  );
  return { onRunning, onFiles };
}

function click(name: string) {
  fireEvent.click(screen.getByRole('button', { name }));
}

async function launch(provider: 'Claude Code' | 'Codex') {
  click(provider);
  click('Start ' + provider);
  await screen.findByRole('button', { name: 'Stop ' + provider });
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  backend.startAgent.mockImplementation(
    async (_id, _ws, provider) => provider + '-session',
  );
  // Leave the next read pending so a test controls all incoming output.
  backend.readAgent.mockImplementation(() => new Promise(() => {}));
  backend.writeAgent.mockResolvedValue(undefined);
  backend.resizeAgent.mockResolvedValue(undefined);
  backend.stopAgent.mockResolvedValue(undefined);
  backend.quitAgents.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
  terminals.input.length = 0;
  terminals.resize.length = 0;
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('Harness Local agent terminals', () => {
  it('requires an explicit start and shows the repository and real shell warning first', async () => {
    mount();
    click('Claude Code');
    const launchPanel = within(
      screen.getByRole('region', { name: 'Claude Code terminal' }),
    );
    expect(launchPanel.getByText(/real shell/i)).toBeTruthy();
    expect(launchPanel.getByText(/\/fixture\/Example/)).toBeTruthy();
    click('Files');
    expect(backend.startAgent).not.toHaveBeenCalled();
    await launch('Codex');
    expect(backend.startAgent.mock.calls).toEqual([
      [project.id, workspace.id, 'codex', 80, 24],
    ]);
  });

  it('routes input, resize and output to the correct session across Files and provider switches', async () => {
    const { onFiles, onRunning } = mount();
    const bytes = [27, 91, 50, 74, 240, 159, 166, 128];
    backend.readAgent.mockResolvedValueOnce({ bytes, exit: null });
    await launch('Claude Code');
    await waitFor(() =>
      expect(terminals.output).toHaveBeenCalledWith(new Uint8Array(bytes)),
    );
    expect(backend.readAgent).toHaveBeenCalledWith('claude-session');
    click('Files');
    expect(screen.getByText('Example files')).toBeTruthy();
    expect(onFiles).toHaveBeenCalled();
    await launch('Codex');
    await waitFor(() => expect(terminals.input).toHaveLength(2));
    terminals.input[1]('hello\r');
    terminals.resize[1]({ cols: 92, rows: 30 });
    click('Claude Code');
    terminals.input[0]('\x03');
    await waitFor(() => {
      expect(backend.writeAgent).toHaveBeenCalledWith(
        'codex-session',
        'hello\r',
      );
      expect(backend.resizeAgent).toHaveBeenCalledWith('codex-session', 92, 30);
      expect(backend.writeAgent).toHaveBeenCalledWith('claude-session', '\x03');
    });
    expect(backend.startAgent).toHaveBeenCalledTimes(2);
    expect(backend.stopAgent).not.toHaveBeenCalled();
    click('Stop Claude Code');
    await waitFor(() =>
      expect(backend.stopAgent).toHaveBeenCalledWith('claude-session'),
    );
    expect(onRunning).toHaveBeenLastCalledWith(true);
    click('Codex');
    click('Stop Codex');
    await waitFor(() => expect(onRunning).toHaveBeenLastCalledWith(false));
    expect(backend.stopAgent).toHaveBeenCalledWith('codex-session');
  });

  it('displays launch failures and allows retry without a phantom session', async () => {
    backend.startAgent.mockRejectedValueOnce('Claude executable unavailable');
    mount();
    click('Claude Code');
    click('Start Claude Code');
    expect(
      await screen.findByText(/Claude executable unavailable/),
    ).toBeTruthy();
    expect(backend.readAgent).not.toHaveBeenCalled();
    click('Start Claude Code');
    await waitFor(() =>
      expect(backend.readAgent).toHaveBeenCalledWith('claude-session'),
    );
    expect(backend.startAgent).toHaveBeenCalledTimes(2);
  });

  it('displays an exit code and waits for an explicit restart', async () => {
    backend.readAgent.mockResolvedValueOnce({ bytes: [65], exit: 7 });
    const { onRunning } = mount();
    click('Codex');
    click('Start Codex');
    await screen.findByText(/exit code 7/i);
    expect(terminals.output).toHaveBeenCalledWith(new Uint8Array([65]));
    expect(onRunning).toHaveBeenLastCalledWith(false);
    expect(backend.startAgent).toHaveBeenCalledTimes(1);
    click('Start Codex');
    await screen.findByRole('button', { name: 'Stop Codex' });
    expect(backend.startAgent).toHaveBeenCalledTimes(2);
  });

  it('keeps the repository and workspace fixed until the last agent stops', async () => {
    backend.state.mockResolvedValue({
      projects: [
        {
          ...project,
          workspaces: [
            workspace,
            {
              id: 'other',
              name: 'Other',
              folder: '',
              file: '',
              worktree: {
                path: '/trees/other',
                branch: 'other',
                base: 'main',
                ready: true,
              },
            },
          ],
        },
      ],
      selected: project.id,
      settings: { theme: 'dark', fontSize: 13, wrap: false },
    });
    backend.list
      .mockResolvedValueOnce([{ name: 'guides', directory: true }])
      .mockResolvedValue([]);
    backend.navigate.mockResolvedValue(undefined);
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'guides' }));
    await waitFor(() =>
      expect(backend.list).toHaveBeenLastCalledWith(
        project.id,
        workspace.id,
        'docs/guides',
      ),
    );
    await launch('Codex');
    await screen.findByText('Stop agents to switch workspaces');
    click('Other');
    fireEvent.keyDown(document, { key: 'o', metaKey: true });
    expect(backend.pick).not.toHaveBeenCalled();
    expect(backend.selectWorkspace).not.toHaveBeenCalled();
    click('Files');
    await waitFor(() => expect(backend.list).toHaveBeenCalledTimes(3));
    expect(backend.list).toHaveBeenLastCalledWith(
      project.id,
      workspace.id,
      'docs/guides',
    );
    click('Codex');
    click('Stop Codex');
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Other' }).hasAttribute('disabled'),
      ).toBe(false),
    );
  });

  it('protects running sessions from a window close even while browsing files', async () => {
    mount();
    await launch('Claude Code');
    click('Files');
    fireEvent(window, new Event('harness-close-agents'));
    await screen.findByRole('dialog');
    click('Cancel');
    expect(backend.quitAgents).not.toHaveBeenCalled();
    expect(backend.stopAgent).not.toHaveBeenCalled();
    fireEvent(window, new Event('harness-close-agents'));
    click('Stop all and quit');
    await waitFor(() => expect(backend.quitAgents).toHaveBeenCalledTimes(1));
  });
});

it('refreshes changes when a background agent exits', async () => {
  let finish!: (output: { bytes: number[]; exit: number }) => void;
  backend.readAgent.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  backend.changes
    .mockResolvedValueOnce([])
    .mockResolvedValue([{ side: 'untracked', path: 'agent.txt', status: '?' }]);
  mount();
  await launch('Codex');
  click('Changes');
  expect(await screen.findByText('No changes.')).toBeTruthy();
  finish({ bytes: [], exit: 0 });
  expect(await screen.findByText('agent.txt')).toBeTruthy();
  expect(backend.changes).toHaveBeenLastCalledWith(project.id, workspace.id);
});
