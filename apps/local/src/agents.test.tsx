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
  fields: [] as HTMLTextAreaElement[],
  input: [] as Array<(data: string) => void>,
  resize: [] as Array<(size: { cols: number; rows: number }) => void>,
  output: vi.fn(),
  dispose: vi.fn(),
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
    opened = false;
    field = document.createElement('textarea');
    open(host: HTMLElement) {
      host.append(this.field);
      terminals.fields.push(this.field);
      this.opened = true;
    }
    focus() {
      this.field.focus();
    }
    blur() {
      this.field.blur();
    }
    dispose() {
      if (this.opened) terminals.dispose();
    }
    onData(send: (data: string) => void) {
      terminals.input.push(send);
      this.field.addEventListener('keydown', (event) => send(event.key), true);
      this.field.addEventListener('paste', () => send('pasted'));
      this.field.addEventListener('input', () => send('typed'), true);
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

const codexSession = {
  id: project.id,
  workspace: workspace.id,
  provider: 'codex',
  token: 'codex-session',
} as const;
const claudeSession = {
  id: project.id,
  workspace: workspace.id,
  provider: 'claude',
  token: 'claude-session',
} as const;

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
  backend.startAgent.mockImplementation(async (id, workspace, provider) => ({
    id,
    workspace,
    provider,
    token: provider + '-session',
  }));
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
  terminals.fields.length = 0;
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
    expect(backend.readAgent).toHaveBeenCalledWith(claudeSession);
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
      expect(backend.writeAgent).toHaveBeenCalledWith(codexSession, 'hello\r');
      expect(backend.resizeAgent).toHaveBeenCalledWith(codexSession, 92, 30);
      expect(backend.writeAgent).toHaveBeenCalledWith(claudeSession, '\x03');
    });
    expect(backend.startAgent).toHaveBeenCalledTimes(2);
    expect(backend.stopAgent).not.toHaveBeenCalled();
    click('Stop Claude Code');
    await waitFor(() =>
      expect(backend.stopAgent).toHaveBeenCalledWith(claudeSession),
    );
    expect(onRunning).toHaveBeenLastCalledWith(true);
    click('Codex');
    click('Stop Codex');
    await waitFor(() => expect(onRunning).toHaveBeenLastCalledWith(false));
    expect(backend.stopAgent).toHaveBeenCalledWith(codexSession);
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
      expect(backend.readAgent).toHaveBeenCalledWith(claudeSession),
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

  it('keeps two Codex sessions isolated through rapid switches and background exit', async () => {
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
    const initial = await backend.state();
    backend.selectWorkspace.mockImplementation(async (_, activeWorkspace) => ({
      ...initial,
      projects: [{ ...initial.projects[0], activeWorkspace }],
    }));
    let exit!: (value: { bytes: number[]; exit: number }) => void;
    backend.readAgent.mockReturnValueOnce(
      new Promise((resolve) => {
        exit = resolve;
      }),
    );
    const second = { ...codexSession, workspace: 'other', token: 'second' };
    backend.startAgent.mockResolvedValueOnce(second);
    async function switchTo(name: string) {
      click(name);
      await waitFor(() =>
        expect(
          screen.getByRole('button', { name }).getAttribute('aria-current'),
        ).toBe('true'),
      );
    }
    terminals.fields[0].focus();
    await switchTo('Other');
    expect(document.activeElement).not.toBe(terminals.fields[0]);
    fireEvent.keyDown(document, { key: 'o', metaKey: true });
    expect(backend.pick).not.toHaveBeenCalled();
    await launch('Codex');
    const [hidden, current] = terminals.fields;
    hidden.focus();
    expect(document.activeElement).not.toBe(hidden);
    fireEvent.keyDown(hidden, { key: 'hidden' });
    fireEvent.paste(hidden);
    fireEvent.input(hidden);
    // Terminal-generated replies use onData without a DOM input event.
    terminals.input[0]('\x1b[5;12R');
    fireEvent.keyDown(current, { key: 'B' });
    fireEvent.paste(current);
    await switchTo('Docs');
    click('Codex');
    terminals.input[0]('A');
    await switchTo('Other');
    await switchTo('Docs');
    expect(backend.stopAgent).not.toHaveBeenCalled();
    expect(backend.startAgent).toHaveBeenCalledTimes(2);
    exit({ bytes: [66], exit: 9 });
    await waitFor(() =>
      expect(terminals.output).toHaveBeenCalledWith(new Uint8Array([66])),
    );
    click('Codex');
    click('Stop Codex');
    expect(backend.stopAgent.mock.calls).toEqual([[codexSession]]);
    expect(backend.writeAgent.mock.calls).toEqual([
      [codexSession, '\x1b[5;12R'],
      [second, 'B'],
      [second, 'pasted'],
      [codexSession, 'A'],
    ]);
    await switchTo('Other');
    click('Codex');
    expect(screen.getByRole('status').textContent).toBe('Exit code 9');
  });

  it('never attaches to a launch reply for a different workspace', async () => {
    backend.startAgent.mockResolvedValueOnce({
      ...codexSession,
      workspace: 'other',
    });
    mount();
    click('Codex');
    click('Start Codex');
    await screen.findByText(/Cannot verify the session owner/);
    expect(backend.readAgent).not.toHaveBeenCalled();
    expect(backend.stopAgent).not.toHaveBeenCalled();
    expect(terminals.input).toHaveLength(0);
  });

  it('reports a missing session without claiming a stop or relaunching', async () => {
    backend.readAgent.mockRejectedValueOnce(
      'Session unavailable. Process status unknown.',
    );
    const { onRunning } = mount();
    click('Codex');
    expect(screen.getByText(/not restored after restart/)).toBeTruthy();
    click('Start Codex');
    await screen.findByText(/Process status unknown/);
    expect(onRunning).toHaveBeenLastCalledWith(false);
    expect(backend.startAgent).toHaveBeenCalledTimes(1);
    expect(backend.stopAgent).not.toHaveBeenCalled();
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

it('retains the prior terminal and exit status on rejected restart', async () => {
  backend.readAgent.mockResolvedValueOnce({ bytes: [65], exit: 7 });
  mount();
  click('Codex');
  click('Start Codex');
  await screen.findByText('Exit code 7');
  backend.startAgent.mockRejectedValueOnce('Two sessions are already active.');
  click('Start Codex');
  await screen.findByText(/Two sessions/);
  expect(screen.getByRole('status').textContent).toBe('Exit code 7');
  expect(terminals.dispose).not.toHaveBeenCalled();
  click('Start Codex');
  await screen.findByRole('button', { name: 'Stop Codex' });
  expect(terminals.dispose).toHaveBeenCalledTimes(1);
});

it('retains the last stopped session until the checkout is restored', async () => {
  const snapshot = (available: boolean) => ({
    projects: [{ ...project, available }],
    selected: project.id,
    settings: { theme: 'dark' as const, fontSize: 13, wrap: false },
  });
  backend.state
    .mockResolvedValueOnce(snapshot(true))
    .mockResolvedValueOnce(snapshot(false))
    .mockResolvedValue(snapshot(true));
  backend.list.mockResolvedValue([]);
  render(<App />);
  await screen.findByText('Codex');
  await launch('Codex');
  click('Refresh');
  fireEvent.click(
    await screen.findByRole('button', { name: 'Stop Codex in Docs' }),
  );
  await screen.findByText('Edits save to disk');
  expect(screen.queryByRole('button', { name: 'Codex' })).toBeNull();
  click('Refresh');
  fireEvent.click(await screen.findByRole('button', { name: 'Codex' }));
  expect(screen.getByRole('status').textContent).toBe('Stop requested');
  expect(terminals.dispose).not.toHaveBeenCalled();
});

it.each([true, false])(
  'refreshes Changes on another workspace exit only for a shared checkout (%s)',
  async (shared) => {
    const other = {
      ...workspace,
      id: 'other',
      name: 'Other',
      worktree: shared
        ? undefined
        : { branch: 'other', base: 'main', path: '/trees/other', ready: true },
    };
    const view = (item: typeof workspace) => (
      <Agents
        project={{
          ...project,
          activeWorkspace: item.id,
          workspaces: [workspace, other],
        }}
        workspace={item}
        busy={false}
        onRunning={vi.fn()}
        onFiles={vi.fn()}
      >
        files
      </Agents>
    );
    let finish!: () => void;
    backend.readAgent.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve({ bytes: [], exit: 0 });
      }),
    );
    backend.changes.mockResolvedValue([]);
    const { rerender } = render(view(workspace));
    await launch('Codex');
    rerender(view(other));
    click('Changes');
    await screen.findByText('No changes.');
    finish();
    await screen.findByText('Exit code 0');
    expect(backend.changes.mock.calls).toEqual(
      Array(shared ? 2 : 1).fill([project.id, other.id]),
    );
  },
);
