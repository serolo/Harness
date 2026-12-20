import { StrictMode } from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { describe, it, vi, expect, afterEach } from 'vitest';
import { AppError } from '@shared/errors';
import type { GitWorkingState } from '@shared/git';
import { FixtureGitWorkbench } from './FixtureGitWorkbench';

const monaco = vi.hoisted(() => vi.fn());
vi.mock('@monaco-editor/react', () => ({
  DiffEditor: (props: { modified: string }) => {
    monaco(props);
    return <pre data-testid="rendered">{props.modified}</pre>;
  },
}));
const workspaceId = 'dev-workspace';
const path = 'new name 東京.txt';
const row = {
  path,
  oldPath: null,
  change: 'modified' as const,
  additions: 1,
  deletions: 1,
};
const state: GitWorkingState = {
  branch: 'feature',
  upstream: 'main',
  ahead: 3,
  behind: 1,
  publishAhead: 3,
  unstaged: [row],
  staged: [{ ...row, change: 'renamed', oldPath: 'old.txt' }],
};
const preview = (oldContent: string, newContent: string) => ({
  path,
  oldContent,
  newContent,
  hunks: [],
});
const list = ['git:workingChanges', { workspaceId }];
const file = (area: string) => ['git:fileChange', { workspaceId, path, area }];
const button = (area: string) => screen.getByTestId(`git-file-${area}-${path}`);
const refresh = () => fireEvent.click(screen.getByTestId('workbench-refresh'));
function mount(initial: unknown = state) {
  const invoke = vi.fn(
    async (channel: string, arg: { area?: string }): Promise<unknown> => {
      switch (channel) {
        case 'git:workingChanges':
          return initial;
        case 'git:fileChange':
          return arg.area === 'staged'
            ? preview('HEAD', 'Index')
            : preview('Index', 'Working tree');
        default:
          throw new Error('Unexpected request');
      }
    },
  );
  const api = { invoke, on: vi.fn(), stream: vi.fn() };
  vi.stubGlobal('api', api);
  render(
    <StrictMode>
      <FixtureGitWorkbench workspaceId={workspaceId} />
    </StrictMode>,
  );
  return api;
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  monaco.mockClear();
});
describe('offline Git workbench', () => {
  it('reviews both sides of a staged rename, resizes and changes layout with only read calls', async () => {
    const save = vi.spyOn(Storage.prototype, 'setItem');
    const { invoke, on, stream } = mount();
    expect(screen.getByText('Loading changes…')).toBeInTheDocument();
    await screen.findByTestId('rendered');
    expect(screen.getByTestId('workbench-metadata')).toHaveTextContent(
      /feature.*main.*3 ahead.*1 behind.*3 unpublished commits/,
    );
    expect(button('unstaged')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Index → Working tree')).toBeInTheDocument();
    expect(monaco).toHaveBeenLastCalledWith(
      expect.objectContaining({
        original: 'Index',
        modified: 'Working tree',
        options: expect.objectContaining({
          readOnly: true,
          domReadOnly: true,
          originalEditable: false,
          contextmenu: false,
          links: false,
          compactMode: true,
          renderSideBySide: true,
        }),
      }),
    );
    const old = screen.getByTestId('rendered');
    button('staged').focus();
    expect(button('staged')).toHaveFocus();
    fireEvent.click(button('staged'));
    expect(old).not.toBeInTheDocument();
    await screen.findByTestId('rendered');
    expect(screen.getByText('HEAD → Index')).toBeInTheDocument();
    expect(button('staged')).toHaveAttribute('aria-pressed', 'true');
    expect(button('unstaged')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Unified' }));
    expect(monaco).toHaveBeenLastCalledWith(
      expect.objectContaining({
        original: 'HEAD',
        modified: 'Index',
        options: expect.objectContaining({ renderSideBySide: false }),
      }),
    );
    for (const [name, key] of [
      ['Resize change lists and File Changes', 'ArrowRight'],
      ['Resize Unstaged and Staged sections', 'ArrowDown'],
    ]) {
      const separator = screen.getByRole('separator', { name });
      const before = Number(separator.getAttribute('aria-valuenow'));
      fireEvent.keyDown(separator, { key });
      expect(Number(separator.getAttribute('aria-valuenow'))).toBeGreaterThan(
        before,
      );
    }
    expect(
      screen.queryByRole('button', {
        name: /^(?:stage |unstage |commit|push|pull|stash|comment|discard|show anyway)/i,
      }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(invoke.mock.calls).toEqual([list, file('unstaged'), file('staged')]);
    expect(save).not.toHaveBeenCalled();
    expect(on).not.toHaveBeenCalled();
    expect(stream).not.toHaveBeenCalled();
  });
  it('selects the first staged row when unstaged is empty and releases both models after detach', async () => {
    const { invoke } = mount({ ...state, unstaged: [] });
    await screen.findByTestId('rendered');
    expect(screen.getByText('No unstaged files.')).toBeInTheDocument();
    expect(button('staged')).toHaveAttribute('title', path);
    expect(invoke.mock.calls).toEqual([list, file('staged')]);
    const original = { dispose: vi.fn(), isDisposed: () => false };
    const modified = { dispose: vi.fn(), isDisposed: () => false };
    const detach = vi.fn<(fn: () => void) => void>();
    const onMouseDown = vi.fn();
    const props = monaco.mock.lastCall?.[0];
    props.onMount({
      getModel: () => ({ original, modified }),
      onDidDispose: detach,
      getModifiedEditor: () => ({ onMouseDown }),
    });
    expect(onMouseDown).not.toHaveBeenCalled();
    invoke.mockRejectedValueOnce(new Error('private'));
    refresh();
    expect(screen.queryByTestId('rendered')).not.toBeInTheDocument();
    detach.mock.calls[0][0]();
    for (const model of [original, modified])
      expect(model.dispose).not.toHaveBeenCalled();
    await screen.findByRole('alert');
    for (const model of [original, modified])
      expect(model.dispose).toHaveBeenCalledOnce();
    expect(screen.queryByTestId('git-change-lists')).not.toBeInTheDocument();
    expect(invoke.mock.calls).toEqual([list, file('staged'), list]);
  });
  it('retains the exact pair on Refresh and switches only when it disappears', async () => {
    const { invoke } = mount();
    await screen.findByTestId('rendered');
    fireEvent.click(button('staged'));
    await screen.findByTestId('rendered');
    refresh();
    expect(screen.queryByTestId('rendered')).not.toBeInTheDocument();
    await screen.findByTestId('rendered');
    expect(button('staged')).toHaveAttribute('aria-pressed', 'true');
    invoke.mockResolvedValueOnce({ ...state, staged: [] });
    refresh();
    await screen.findByTestId('rendered');
    expect(button('unstaged')).toHaveAttribute('aria-pressed', 'true');
    expect(invoke.mock.calls).toEqual([
      list,
      file('unstaged'),
      file('staged'),
      list,
      file('staged'),
      list,
      file('unstaged'),
    ]);
  });
  it('drops delayed success and failure across A → B → A even with the same destination', async () => {
    const { invoke } = mount();
    let first!: (v: unknown) => void, second!: (e: unknown) => void;
    invoke
      .mockResolvedValueOnce(state)
      .mockImplementationOnce(
        () =>
          new Promise((res) => {
            first = res;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((_, rej) => {
            second = rej;
          }),
      );
    await screen.findByText('Index → Working tree');
    fireEvent.click(button('staged'));
    fireEvent.click(button('unstaged'));
    await screen.findByTestId('rendered');
    await act(async () => {
      first(preview('stale', 'late'));
      second(new Error('private'));
    });
    expect(screen.getByTestId('rendered')).toHaveTextContent('Working tree');
    expect(invoke.mock.calls).toEqual([
      list,
      file('unstaged'),
      file('staged'),
      file('unstaged'),
    ]);
  });
  it('ignores a late list after a clean Refresh and displays the comparison warning', async () => {
    let resolve!: (v: unknown) => void;
    const { invoke } = mount(
      new Promise((res) => {
        resolve = res;
      }),
    );
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    const comparisonWarning =
      'Could not compare branches: Git comparison failed.';
    invoke.mockResolvedValueOnce({
      ...state,
      comparisonWarning,
      upstream: null,
      unstaged: [],
      staged: [],
    });
    refresh();
    await screen.findByText('Working tree clean.');
    await act(async () => resolve(state));
    expect(screen.getByText('No upstream')).toBeInTheDocument();
    expect(screen.getByText(comparisonWarning)).toBeInTheDocument();
    expect(screen.queryByText(/unpublished/)).not.toBeInTheDocument();
    expect(invoke.mock.calls).toEqual([list, list]);
  });
  it.each(['Binary file preview unavailable.', 'File too large for preview.'])(
    'keeps rows usable for %s',
    async (message) => {
      const { invoke } = mount();
      await screen.findByTestId('rendered');
      invoke.mockRejectedValueOnce(new AppError('conflict', message));
      fireEvent.click(button('staged'));
      expect(await screen.findByRole('alert')).toHaveTextContent(message);
      expect(screen.queryByTestId('rendered')).not.toBeInTheDocument();
      fireEvent.click(button('unstaged'));
      await screen.findByTestId('rendered');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    },
  );
  it.each(['worker loss', 'wrong path', 'lookalike error'])(
    'revokes previews on %s until explicit Refresh',
    async (kind) => {
      const { invoke } = mount();
      await screen.findByTestId('rendered');
      if (kind === 'wrong path')
        invoke.mockResolvedValueOnce({
          ...preview('private', 'private'),
          path: 'other',
        });
      else
        invoke.mockRejectedValueOnce(
          kind === 'worker loss'
            ? new AppError('conflict', 'private')
            : new Error('Binary file preview unavailable.'),
        );
      fireEvent.click(button('staged'));
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Refresh to reload',
      );
      expect(screen.queryByTestId('rendered')).not.toBeInTheDocument();
      expect(screen.queryByTestId('git-change-lists')).not.toBeInTheDocument();
      expect(screen.queryByText(/private/)).not.toBeInTheDocument();
      expect(invoke).toHaveBeenCalledTimes(3);
      refresh();
      await screen.findByTestId('rendered');
      expect(invoke.mock.calls.slice(3)).toEqual([list, file('staged')]);
    },
  );
});
