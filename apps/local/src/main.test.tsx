import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './main';
import { api, type State } from './transport';

vi.mock('./transport', () => ({
  api: {
    state: vi.fn(),
    changes: vi.fn(),
    diff: vi.fn(),
    pick: vi.fn(),
    select: vi.fn(),
    forget: vi.fn(),
    list: vi.fn(),
    read: vi.fn(),
    beginEdit: vi.fn(),
    saveEdit: vi.fn(),
    endEdit: vi.fn(),
    navigate: vi.fn(),
    settings: vi.fn(),
    createWorkspace: vi.fn(),
    createWorktree: vi.fn(),
    createEntry: vi.fn(),
    selectWorkspace: vi.fn(),
    renameWorkspace: vi.fn(),
    removeWorkspace: vi.fn(),
  },
}));

const backend = vi.mocked(api);
const empty: State = {
  projects: [],
  selected: null,
  settings: { theme: 'dark', fontSize: 13, wrap: false },
};
const main = { id: 'main-work', name: 'Main', folder: '', file: '' };
const docs = {
  id: 'docs-work',
  name: 'Docs',
  folder: 'docs',
  file: 'docs/README.md',
};
const project = {
  id: 'repo-id',
  name: 'Example',
  path: '/fixture/Example',
  branch: 'topic/demo',
  available: true,
  workspaces: [main],
  activeWorkspace: main.id,
};
const saved: State = { ...empty, projects: [project], selected: project.id };
const readme = { name: 'README.md', directory: false };

beforeEach(() => {
  backend.navigate.mockResolvedValue(undefined);
  // jsdom lacks native dialog methods, including on conditionally mounted editors.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
  vi.resetAllMocks();
});

describe('Harness Local', () => {
  it('opens a repository through the picker and navigates relative paths, rendering files as text', async () => {
    backend.state.mockResolvedValue(empty);
    backend.pick.mockResolvedValue(saved);
    backend.list
      .mockResolvedValue([{ name: 'docs', directory: true }])
      .mockResolvedValueOnce([{ name: 'docs', directory: true }])
      .mockResolvedValueOnce([readme]);
    backend.read.mockResolvedValue('<strong>untrusted text</strong>');
    render(<App />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Choose folder' }),
    );
    expect(backend.pick).toHaveBeenCalledWith();
    fireEvent.click(await screen.findByRole('button', { name: 'docs' }));
    expect(screen.getByText('topic/demo')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'README.md' }));
    expect(backend.list).toHaveBeenNthCalledWith(1, project.id, main.id, '');
    expect(backend.list).toHaveBeenNthCalledWith(
      2,
      project.id,
      main.id,
      'docs',
    );
    expect(backend.read).toHaveBeenCalledWith(
      project.id,
      main.id,
      'docs/README.md',
    );
    expect(
      await screen.findByText('<strong>untrusted text</strong>'),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Parent folder' }));
    expect(screen.queryByRole('region', { name: 'File preview' })).toBeNull();
    expect(await screen.findByRole('button', { name: 'docs' })).toBeTruthy();
    expect(backend.list).toHaveBeenLastCalledWith(project.id, main.id, '');
    expect(backend.navigate.mock.calls).toEqual([
      [project.id, main.id, 'docs', ''],
      [project.id, main.id, 'docs', 'docs/README.md'],
      [project.id, main.id, '', ''],
    ]);
  });

  it('ignores delayed reads from an earlier selection after opening another file', async () => {
    let finish!: (text: string) => void;
    const pending = new Promise<string>((resolve) => {
      finish = resolve;
    });
    backend.state.mockResolvedValue(saved);
    backend.list.mockResolvedValue([
      readme,
      { name: 'later.rs', directory: false },
    ]);
    backend.read
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce('current file');
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'README.md' }));
    expect(backend.read).toHaveBeenCalledWith(project.id, main.id, 'README.md');
    fireEvent.click(screen.getByRole('button', { name: 'later.rs' }));
    expect(await screen.findByText('current file')).toBeTruthy();
    await act(async () => {
      finish('stale contents');
      await pending;
    });
    expect(screen.queryByText('stale contents')).toBeNull();
    expect(screen.getByText('current file')).toBeTruthy();
  });

  it('shows saved worktree paths before forgetting an unavailable source', async () => {
    const worktree = {
      branch: 'topic',
      base: 'main',
      path: '/fixture/worktrees/retained',
      expectedExportPath: '/fixture/.git/worktrees/retained/harness-export',
      ready: false,
    };
    backend.state.mockResolvedValue({
      ...saved,
      selected: null,
      projects: [
        {
          ...project,
          available: false,
          workspaces: [main, { ...docs, worktree }],
        },
      ],
    });
    render(<App />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Forget Example' }),
    );
    expect(await screen.findByText(worktree.path)).toBeTruthy();
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(worktree.expectedExportPath)).toBeTruthy();
    expect(dialog.getByText(/unverified/i)).toBeTruthy();
    expect(backend.forget).not.toHaveBeenCalled();
  });

  it('waits for confirmation before forgetting a saved project', async () => {
    backend.state.mockResolvedValue(saved);
    backend.list.mockResolvedValue([]);
    backend.forget.mockResolvedValue(empty);
    render(<App />);
    const forget = await screen.findByRole('button', {
      name: 'Forget Example',
    });
    fireEvent.click(forget);
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Cancel',
      }),
    );
    expect(backend.forget).not.toHaveBeenCalled();
    fireEvent.click(forget);
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Forget',
      }),
    );
    expect(backend.forget).toHaveBeenCalledWith(project.id);
    expect(await screen.findByText('No saved repositories')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Forget Example' })).toBeNull();
  });

  it('does not browse an unavailable saved checkout and shows picker errors', async () => {
    backend.state.mockResolvedValue({
      ...saved,
      projects: [{ ...project, available: false }],
    });
    backend.pick.mockRejectedValue('Choose a Git repository.');
    render(<App />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Choose repository' }),
    );
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Choose a Git repository.',
    );
    expect(backend.list).not.toHaveBeenCalled();
    expect(backend.read).not.toHaveBeenCalled();
  });
});

describe('Saved workspaces and settings', () => {
  it.each([false, null])(
    'blocks file and agent access when restored worktree readiness is %s',
    async (ready) => {
      const worktree = {
        path: '/trees/docs',
        base: 'main',
        branch: 'topic',
        ready,
      };
      backend.state.mockResolvedValue({
        ...saved,
        projects: [
          {
            ...project,
            activeWorkspace: docs.id,
            workspaces: [main, { ...docs, worktree }],
          },
        ],
      });
      render(<App />);
      expect(
        await screen.findByText(/Cannot verify this worktree/),
      ).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Codex' })).toBeNull();
      expect(backend.list).not.toHaveBeenCalled();
      expect(backend.read).not.toHaveBeenCalled();
      expect(
        screen.getByRole('button', { name: 'Main' }).hasAttribute('disabled'),
      ).toBe(false);
    },
  );

  it('ignores late listings and previews for identical paths across worktrees', async () => {
    const trees = ['One', 'Two'].map((name) => ({
      ...docs,
      name,
      id: name,
      worktree: {
        path: '/trees/' + name,
        base: 'main',
        branch: 'topic/' + name,
        ready: true,
      },
    }));
    const snapshot = (activeWorkspace: string) => ({
      ...saved,
      projects: [{ ...project, workspaces: [main, ...trees], activeWorkspace }],
    });
    backend.state.mockResolvedValue(snapshot('One'));
    backend.selectWorkspace.mockResolvedValue(snapshot('Two'));
    let list!: (rows: (typeof readme)[]) => void;
    let read!: (contents: string) => void;
    backend.list
      .mockReturnValueOnce(
        new Promise((resolve) => {
          list = resolve;
        }),
      )
      .mockResolvedValue([{ ...readme, name: 'second.md' }]);
    backend.read
      .mockReturnValueOnce(
        new Promise((resolve) => {
          read = resolve;
        }),
      )
      .mockResolvedValue('second preview');
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Two' }));
    expect(await screen.findByText('second preview')).toBeTruthy();
    expect(backend.list).toHaveBeenLastCalledWith(project.id, 'Two', 'docs');
    expect(backend.read).toHaveBeenLastCalledWith(project.id, 'Two', docs.file);
    await act(async () => {
      list([{ ...readme, name: 'first.md' }]);
      read('first preview');
    });
    expect(screen.getByText('second.md')).toBeTruthy();
    expect(screen.getByText('second preview')).toBeTruthy();
    expect(screen.queryByText('first.md')).toBeNull();
    expect(screen.queryByText('first preview')).toBeNull();
  });

  it('restores the active folder and preview, then switches without overwriting either workspace', async () => {
    const projects = [
      { ...project, workspaces: [main, docs], activeWorkspace: docs.id },
    ];
    backend.state.mockResolvedValue({ ...saved, projects });
    backend.selectWorkspace.mockResolvedValue({
      ...saved,
      projects: [{ ...projects[0], activeWorkspace: main.id }],
    });
    backend.list.mockImplementation(async (_, _workspace, path) =>
      path === 'docs' ? [readme] : [{ name: 'root.md', directory: false }],
    );
    backend.read.mockResolvedValue('restored contents');
    render(<App />);
    expect(await screen.findByText('restored contents')).toBeTruthy();
    expect(backend.list).toHaveBeenCalledWith(project.id, docs.id, 'docs');
    expect(backend.read).toHaveBeenCalledWith(
      project.id,
      docs.id,
      'docs/README.md',
    );
    expect(
      screen.getByRole('button', { name: 'Docs' }).getAttribute('aria-current'),
    ).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Main' }));
    expect(await screen.findByRole('button', { name: 'root.md' })).toBeTruthy();
    expect(backend.selectWorkspace).toHaveBeenCalledWith(project.id, main.id);
    expect(screen.queryByText('restored contents')).toBeNull();
    expect(backend.navigate).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'refreshes retained reservations before allowing Forget (refresh fails first: %s)',
    async (fails) => {
      const worktree = {
        branch: 'topic',
        base: 'main',
        path: '/retained/worktree',
        exportPath: '/example/.git/worktrees/retained/harness-export',
        ready: false,
      };
      backend.state.mockResolvedValueOnce(saved);
      if (fails)
        backend.state
          .mockRejectedValueOnce('offline')
          .mockRejectedValueOnce('still offline');
      backend.state.mockResolvedValue({
        ...saved,
        projects: [{ ...project, workspaces: [main, { ...docs, worktree }] }],
      });
      backend.list.mockResolvedValue([]);
      backend.createWorktree.mockRejectedValue('Reservation saved');
      render(<App />);
      fireEvent.click(
        await screen.findByRole('button', { name: 'New workspace' }),
      );
      fireEvent.change(screen.getByLabelText('Workspace name'), {
        target: { value: 'Docs' },
      });
      fireEvent.change(screen.getByLabelText('New branch'), {
        target: { value: 'topic' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Create' }));
      expect(await screen.findByText(/Reservation saved/)).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      if (fails) {
        expect(
          screen.getByText(/Workspace information may be out of date/),
        ).toBeTruthy();
        const forget = screen.getByRole('button', {
          name: 'Forget Example',
        }) as HTMLButtonElement;
        expect(forget.disabled).toBe(true);
        fireEvent.click(forget);
        expect(screen.queryByRole('dialog')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
        await screen.findByText(/still offline/);
        expect(forget.disabled).toBe(true);
        expect(backend.forget).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
      }
      expect(await screen.findByText('Incomplete or unavailable')).toBeTruthy();
      expect(screen.getByText(worktree.exportPath)).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Forget Example' }));
      expect(
        within(screen.getByRole('dialog')).getByText(worktree.exportPath),
      ).toBeTruthy();
      expect(
        within(screen.getByRole('dialog')).getByText(worktree.path),
      ).toBeTruthy();
    },
  );

  it('requires an explicit local base for a detached HEAD', async () => {
    const detached = {
      ...project,
      branch: null,
      detachedCommit: 'abcdef123456',
    };
    const state = { ...saved, projects: [detached] };
    backend.state.mockResolvedValue(state);
    backend.list.mockResolvedValue([]);
    backend.createWorktree.mockResolvedValue(state);
    render(<App />);
    expect(await screen.findByText(/Detached HEAD.*abcdef123456/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'New workspace' }));
    const base = screen.getByLabelText('Base branch') as HTMLInputElement;
    expect(base.value).toBe('');
    expect(base.required).toBe(true);
    fireEvent.change(screen.getByLabelText('Workspace name'), {
      target: { value: 'Docs' },
    });
    fireEvent.change(screen.getByLabelText('New branch'), {
      target: { value: 'topic' },
    });
    fireEvent.change(base, { target: { value: 'main' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    expect(backend.createWorktree).toHaveBeenCalledWith(
      project.id,
      'Docs',
      'topic',
      'main',
    );
  });

  it('creates an isolated branch without selecting it or moving the active checkout', async () => {
    const worktree = {
      branch: 'feature/docs',
      base: 'main',
      path: '/profile/worktrees/123',
      ready: true,
    };
    backend.state.mockResolvedValue(saved);
    backend.list.mockResolvedValue([]);
    backend.createWorktree.mockResolvedValue({
      ...saved,
      projects: [{ ...project, workspaces: [main, { ...docs, worktree }] }],
    });
    render(<App />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'New workspace' }),
    );
    for (const [label, value] of [
      ['Workspace name', 'Docs'],
      ['New branch', worktree.branch],
      ['Base branch', worktree.base],
    ]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    expect(await screen.findByRole('button', { name: 'Docs' })).toBeTruthy();
    expect(backend.createWorktree).toHaveBeenCalledWith(
      project.id,
      'Docs',
      worktree.branch,
      worktree.base,
    );
    fireEvent.click(screen.getByText(worktree.branch));
    expect(screen.getByText(worktree.path)).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Main' }).getAttribute('aria-current'),
    ).toBe('true');
    expect(backend.selectWorkspace).not.toHaveBeenCalled();
    expect(backend.createWorkspace).not.toHaveBeenCalled();
  });

  it('creates and renames a workspace and requires confirmation before removing it', async () => {
    const review = { ...docs, folder: '', file: '' };
    const two = {
      ...project,
      activeWorkspace: review.id,
      workspaces: [main, review],
    };
    backend.state.mockResolvedValue(saved);
    backend.list.mockResolvedValue([]);
    backend.createWorkspace.mockResolvedValue({ ...saved, projects: [two] });
    backend.renameWorkspace.mockResolvedValue({
      ...saved,
      projects: [{ ...two, workspaces: [main, { ...review, name: 'Review' }] }],
    });
    backend.removeWorkspace.mockResolvedValue(saved);
    render(<App />);
    const click = async (name: string) =>
      fireEvent.click(await screen.findByRole('button', { name }));
    await click('New workspace');
    fireEvent.click(screen.getByLabelText('Independent Git worktree'));
    fireEvent.change(screen.getByLabelText('Workspace name'), {
      target: { value: 'Docs' },
    });
    await click('Create');
    expect(backend.createWorkspace).toHaveBeenCalledWith(project.id, 'Docs');
    await click('Rename Docs');
    fireEvent.change(screen.getByLabelText('Workspace name'), {
      target: { value: 'Review' },
    });
    await click('Rename');
    expect(backend.renameWorkspace).toHaveBeenCalledWith(
      project.id,
      docs.id,
      'Review',
    );
    await click('Remove Review');
    await click('Cancel');
    expect(backend.removeWorkspace).not.toHaveBeenCalled();
    await click('Remove Review');
    await click('Remove');
    expect(backend.removeWorkspace).toHaveBeenCalledWith(project.id, docs.id);
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Review' })).toBeNull(),
    );
    expect(
      screen
        .getByRole('button', { name: 'Remove Main' })
        .hasAttribute('disabled'),
    ).toBe(true);
    expect(backend.forget).not.toHaveBeenCalled();
  });

  it('saves app-wide settings and applies them to the open preview', async () => {
    const settings: State['settings'] = {
      theme: 'light',
      fontSize: 19,
      wrap: true,
    };
    const state = {
      ...saved,
      projects: [{ ...project, workspaces: [docs], activeWorkspace: docs.id }],
    };
    backend.state.mockResolvedValue(state);
    backend.settings.mockResolvedValue({ ...state, settings });
    backend.list.mockResolvedValue([readme]);
    backend.read.mockResolvedValue('preview content');
    render(<App />);
    await screen.findByText('preview content');
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.change(screen.getByLabelText('Theme'), {
      target: { value: 'light' },
    });
    fireEvent.change(screen.getByLabelText('Font size'), {
      target: { value: '19' },
    });
    fireEvent.click(screen.getByLabelText('Wrap lines'));
    expect(backend.settings).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(backend.settings).toHaveBeenCalledWith(settings);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const preview = (await screen.findByText('preview content')).closest(
      'pre',
    )!;
    expect(preview.style.fontSize).toBe('19px');
    expect(preview.style.whiteSpace).toBe('pre-wrap');
    expect(preview.closest('[data-theme="light"]')).toBeTruthy();
  });

  it('surfaces a failed navigation write rather than silently losing the location', async () => {
    backend.state.mockResolvedValue(saved);
    backend.list.mockResolvedValue([readme]);
    backend.read.mockResolvedValue('text');
    backend.navigate.mockRejectedValue('Storage is full.');
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'README.md' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Storage is full.',
    );
  });
});

describe('Editing workspace files', () => {
  async function preview(contents: string) {
    backend.state.mockResolvedValue(saved);
    backend.list.mockResolvedValue([readme]);
    backend.read.mockResolvedValue(contents);
    backend.beginEdit.mockResolvedValue('edit-token');
    backend.saveEdit.mockImplementation(async (_token, next) => {
      backend.read.mockResolvedValue(next);
    });
    backend.endEdit.mockResolvedValue(undefined);
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'README.md' }));
    return screen.findByRole('button', { name: 'Edit' });
  }

  function click(name: string) {
    fireEvent.click(screen.getByRole('button', { name }));
  }

  async function edit(contents = 'original') {
    fireEvent.click(await preview(contents));
    return screen.findByRole('textbox', { name: 'File contents' });
  }

  it('saves with Cmd+S using the original line endings and refreshes the preview', async () => {
    const text = await edit('\uFEFFfirst\r\nsecond\r\n');
    expect(backend.beginEdit).toHaveBeenCalledWith(
      project.id,
      main.id,
      'README.md',
      '\uFEFFfirst\r\nsecond\r\n',
    );
    fireEvent.change(text, { target: { value: 'first\nnew\n' } });
    fireEvent.keyDown(text, { key: 's', metaKey: true });
    await waitFor(() =>
      expect(backend.saveEdit).toHaveBeenCalledWith(
        'edit-token',
        '\uFEFFfirst\r\nnew\r\n',
      ),
    );
    click('Done');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(backend.endEdit).toHaveBeenCalledWith('edit-token');
    await screen.findByText('first new');
  });

  it('retains the draft after a failed save, then allows saving an empty file', async () => {
    const text = await edit();
    backend.saveEdit.mockRejectedValueOnce('File changed on disk');
    fireEvent.change(text, { target: { value: 'my draft' } });
    click('Save');
    expect((await screen.findByRole('alert')).textContent).toContain(
      'File changed on disk',
    );
    expect(screen.getByDisplayValue('my draft')).toBe(text);
    expect(backend.endEdit).not.toHaveBeenCalled();
    fireEvent.change(text, { target: { value: '' } });
    click('Save');
    await waitFor(() =>
      expect(backend.saveEdit).toHaveBeenLastCalledWith('edit-token', ''),
    );
  });

  it('allows cancelling Done before explicitly discarding without a write', async () => {
    const text = await edit();
    fireEvent.change(text, { target: { value: 'draft' } });
    click('Done');
    click('Cancel');
    expect(screen.getByDisplayValue('draft')).toBe(text);
    expect(backend.endEdit).not.toHaveBeenCalled();
    click('Done');
    click('Discard');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(backend.endEdit).toHaveBeenCalledWith('edit-token');
    expect(backend.saveEdit).not.toHaveBeenCalled();
    expect(screen.getByText('original')).toBeTruthy();
  });

  it('defers native close until the user confirms and saving finishes', async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const text = await edit('');
    backend.saveEdit.mockReturnValueOnce(pending);
    fireEvent.change(text, { target: { value: 'draft' } });
    fireEvent(window, new Event('harness-close-editor'));
    expect(backend.saveEdit).not.toHaveBeenCalled();
    click('Save changes');
    await waitFor(() =>
      expect(backend.saveEdit).toHaveBeenCalledWith('edit-token', 'draft'),
    );
    expect(backend.endEdit).not.toHaveBeenCalled();
    await act(async () => {
      finish();
      await pending;
    });
    await screen.findByRole('button', { name: 'Edit' });
    expect(backend.endEdit).toHaveBeenCalledWith('edit-token', true);
  });

  it('shows a stale preview failure without opening an editor', async () => {
    const button = await preview('original');
    backend.beginEdit.mockRejectedValueOnce('Please reload');
    fireEvent.click(button);
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Please reload',
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(backend.saveEdit).not.toHaveBeenCalled();
  });

  it('does not silently normalize mixed line endings', async () => {
    const button = await preview('\uFEFFfirst\r\nsecond\n');
    expect(button.hasAttribute('disabled')).toBe(true);
  });
});

describe('Creating files and folders', () => {
  beforeEach(() => {
    backend.state.mockResolvedValue(saved);
    backend.list.mockResolvedValue([]);
    backend.createEntry.mockResolvedValue(undefined);
    backend.read.mockResolvedValue('');
    backend.beginEdit.mockResolvedValue('new-file');
  });

  async function start(kind: 'file' | 'folder', name: string) {
    fireEvent.click(await screen.findByRole('button', { name: 'New ' + kind }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByRole('textbox'), { target: { value: name } });
    return dialog;
  }

  it('enters a newly created folder and opens a new file there for editing', async () => {
    render(<App />);
    const folder = await start('folder', 'Design notes');
    fireEvent.click(folder.getByRole('button', { name: 'Create' }));
    await waitFor(() =>
      expect(backend.list).toHaveBeenCalledWith(
        project.id,
        main.id,
        'Design notes',
      ),
    );
    expect(backend.createEntry.mock.calls).toEqual([
      [project.id, main.id, '', 'Design notes', true],
    ]);
    expect(backend.navigate).toHaveBeenCalledWith(
      project.id,
      main.id,
      'Design notes',
      '',
    );
    expect(backend.beginEdit).not.toHaveBeenCalled();
    const file = await start('file', 'notes.md');
    fireEvent.click(file.getByRole('button', { name: 'Create' }));
    await screen.findByRole('textbox', { name: 'File contents' });
    expect(backend.createEntry).toHaveBeenLastCalledWith(
      project.id,
      main.id,
      'Design notes',
      'notes.md',
      false,
    );
    expect(backend.navigate).toHaveBeenLastCalledWith(
      project.id,
      main.id,
      'Design notes',
      'Design notes/notes.md',
    );
    expect(backend.beginEdit).toHaveBeenCalledWith(
      project.id,
      main.id,
      'Design notes/notes.md',
      '',
    );
    expect(backend.saveEdit).not.toHaveBeenCalled();
  });

  it('keeps the attempted name on collision and leaves navigation alone on cancel', async () => {
    backend.createEntry.mockRejectedValueOnce('That item already exists.');
    render(<App />);
    const dialog = await start('file', 'existing.txt');
    fireEvent.click(dialog.getByRole('button', { name: 'Create' }));
    expect((await dialog.findByRole('alert')).textContent).toContain(
      'That item already exists.',
    );
    expect(dialog.getByDisplayValue('existing.txt')).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(backend.createEntry).toHaveBeenCalledTimes(1);
    expect(backend.navigate).not.toHaveBeenCalled();
    expect(backend.beginEdit).not.toHaveBeenCalled();
  });

  it('shows the created file after a location save failure without starting an edit or repeating the creation', async () => {
    backend.list
      .mockResolvedValueOnce([readme])
      .mockResolvedValue([readme, { name: 'new.txt', directory: false }]);
    backend.navigate.mockRejectedValueOnce('Storage is full.');
    render(<App />);
    await screen.findByRole('button', { name: 'README.md' });
    fireEvent.change(screen.getByLabelText('Filter this folder'), {
      target: { value: 'README' },
    });
    const dialog = await start('file', 'new.txt');
    fireEvent.click(dialog.getByRole('button', { name: 'Create' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Storage is full.',
    );
    expect(await screen.findByRole('button', { name: 'new.txt' })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(backend.createEntry).toHaveBeenCalledTimes(1);
    expect(backend.beginEdit).not.toHaveBeenCalled();
  });

  it('cancels without a write or a refresh shortcut escaping the name dialog', async () => {
    render(<App />);
    const dialog = await start('folder', 'draft');
    fireEvent.keyDown(dialog.getByRole('textbox'), { key: 'r', metaKey: true });
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(backend.createEntry).not.toHaveBeenCalled();
    expect(backend.state).toHaveBeenCalledTimes(1);
    expect(backend.navigate).not.toHaveBeenCalled();
  });
});

it('isolates late diffs across workspaces and refreshes the selected comparison', async () => {
  const other = { ...main, id: 'other', name: 'Other' };
  const snapshot = (activeWorkspace: string) => ({
    ...saved,
    projects: [{ ...project, workspaces: [main, other], activeWorkspace }],
  });
  backend.state
    .mockResolvedValueOnce(snapshot(main.id))
    .mockResolvedValue(snapshot(other.id));
  backend.selectWorkspace.mockResolvedValue(snapshot(other.id));
  backend.list.mockResolvedValue([]);
  const change = { path: 'same.txt', side: 'unstaged' as const, status: 'M' };
  backend.changes.mockResolvedValue([change]);
  let finish!: (text: string) => void;
  backend.diff
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce('second patch')
    .mockRejectedValueOnce('Binary file');
  render(<App />);
  const click = async (name: string) =>
    fireEvent.click(await screen.findByRole('button', { name }));
  await click('Changes');
  await click('same.txt Modified');
  await waitFor(() =>
    expect(backend.diff).toHaveBeenCalledWith(project.id, main.id, change),
  );
  await click('Other');
  await waitFor(() =>
    expect(
      screen
        .getByRole('button', { name: 'Other' })
        .getAttribute('aria-current'),
    ).toBe('true'),
  );
  await click('Changes');
  await click('same.txt Modified');
  expect(await screen.findByText('second patch')).toBeTruthy();
  await act(async () => finish('stale patch'));
  expect(screen.queryByText('stale patch')).toBeNull();
  await click('Refresh');
  expect(await screen.findByRole('alert')).toHaveProperty(
    'textContent',
    'Binary file',
  );
  expect(screen.queryByText('second patch')).toBeNull();
  expect(backend.diff).toHaveBeenLastCalledWith(project.id, other.id, change);
});
