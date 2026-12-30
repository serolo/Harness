import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { describe, it, vi, expect, afterEach } from 'vitest';
import { StrictMode } from 'react';
import { DisposableWorkspaceReview } from './DisposableWorkspaceReview';
import { AppError } from '@shared/errors';

vi.mock('@monaco-editor/react', () => ({
  DiffEditor: ({
    original,
    modified,
    options,
  }: {
    original: string;
    modified: string;
    options: { compactMode: boolean; renderSideBySide: boolean };
  }) => (
    <pre
      data-testid="two-sides"
      data-split={options.renderSideBySide && !options.compactMode}
    >
      {original}→{modified}
    </pre>
  ),
}));
const workspaceId = 'dev-workspace';
const path = 'README.md';
const state = {
  branch: 'feature/tauri-dev-shell',
  upstream: null,
  staged: [],
  unstaged: [],
  ahead: 0,
  behind: 0,
};
const entry = { path, name: path, kind: 'file' };
const content =
  '# Title\n<script>danger()</script>\n[link](https://example.invalid)\n';
function mount(view: 'changes' | 'all', invoke: ReturnType<typeof vi.fn>) {
  const api = { invoke, on: vi.fn(() => () => {}), stream: vi.fn() };
  vi.stubGlobal('api', api);
  const wrapper = render(
    <DisposableWorkspaceReview
      workspaceId={workspaceId}
      requestedView={view}
    />,
  );
  return { ...wrapper, api };
}
afterEach(() => {
  vi.unstubAllGlobals();
});
describe('Files and Changes in the ordinary disposable right pane', () => {
  it('shows exact inert text and closes without dispatching live diff or chat calls', async () => {
    const invoke = vi.fn(async (channel: string) =>
      channel === 'workspace:listDirectory' ? [entry] : { path, content },
    );
    const { api } = mount('all', invoke);
    fireEvent.click(await screen.findByRole('button', { name: path }));
    const text = await screen.findByTestId('workspace-review-text');
    expect(text.textContent).toBe(content);
    expect(text.querySelector('script,a,button,textarea')).toBeNull();
    fireEvent.click(screen.getByTestId('workspace-review-close'));
    expect(text).not.toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith('workspace:readFile', {
      workspaceId,
      path,
    });
    expect(invoke.mock.calls.map(([name]) => name)).toEqual(
      expect.arrayContaining(['workspace:listDirectory', 'workspace:readFile']),
    );
    expect(
      invoke.mock.calls.every(([name]) =>
        ['workspace:listDirectory', 'workspace:readFile'].includes(name),
      ),
    ).toBe(true);
    expect(api.stream).not.toHaveBeenCalled();
  });
  it('never displays false clean counts on a rejected list, then reloads through explicit Refresh', async () => {
    const invoke = vi
      .fn()
      .mockRejectedValueOnce(new AppError('conflict', 'sensitive-canary'))
      .mockResolvedValue(state);
    mount('changes', invoke);
    await screen.findByRole('alert');
    expect(
      screen.queryByText(/working tree clean|sensitive-canary/i),
    ).toBeNull();
    expect(screen.queryByTestId('git-staged-section')).toBeNull();
    expect(screen.queryByTestId('git-unstaged-section')).toBeNull();
    fireEvent.click(screen.getByTestId('workbench-refresh'));
    await screen.findByText('Working tree clean.');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(invoke.mock.calls).toEqual(
      Array(2).fill(['git:workingChanges', { workspaceId }]),
    );
  });
  it('discards stale file requests on tab changes and displays index before working tree', async () => {
    let resolve!: (v: { path: string; content: string }) => void;
    const old = new Promise<{ path: string; content: string }>((r) => {
      resolve = r;
    });
    const invoke = vi.fn(async (channel: string) => {
      if (channel === 'workspace:listDirectory') return [entry];
      if (channel === 'workspace:readFile') return old;
      if (channel === 'git:workingChanges')
        return {
          ...state,
          unstaged: [
            {
              path,
              oldPath: null,
              change: 'modified',
              additions: 1,
              deletions: 0,
            },
          ],
        };
      if (channel === 'git:fileChange')
        return { path, oldContent: 'base', newContent: 'modified', hunks: [] };
      throw Error('unexpected');
    });
    mount('all', invoke);
    fireEvent.click(await screen.findByRole('button', { name: path }));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('workspace:readFile', {
        workspaceId,
        path,
      }),
    );
    fireEvent.click(screen.getByRole('tab', { name: /Changes/ }));
    await act(async () => resolve({ path, content }));
    expect((await screen.findByTestId('two-sides')).textContent).toBe(
      'base→modified',
    );
    expect(screen.queryByTestId('workspace-review-text')).toBeNull();
    expect(invoke).toHaveBeenCalledWith('git:fileChange', {
      workspaceId,
      path,
      area: 'unstaged',
    });
    expect(
      screen.queryByRole('button', {
        name: /^(stage|unstage|push|pull|commit|stash)/i,
      }),
    ).toBeNull();
    const expand = screen.getByTestId('workspace-review-expand');
    const before = screen.getByTestId('two-sides');
    expect(before).toHaveAttribute('data-split', 'true');
    fireEvent.click(expand);
    expect(expand).toHaveAttribute('aria-pressed', 'true');
    fireEvent.keyDown(expand, { key: 'Escape' });
    expect(expand).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('two-sides')).toBe(before);
    fireEvent.click(screen.getByRole('tab', { name: /All files/ }));
    await screen.findByRole('button', { name: path });
    expect(screen.queryByTestId('two-sides')).toBeNull();
    expect(screen.queryByTestId('workspace-review-text')).toBeNull();
  });

  it('closes an unfinished preview and never lets it replace the second selection of the same path', async () => {
    let resolve!: (v: { path: string; content: string }) => void;
    const old = new Promise<{ path: string; content: string }>((r) => {
      resolve = r;
    });
    const invoke = vi
      .fn()
      .mockResolvedValueOnce([entry])
      .mockReturnValueOnce(old)
      .mockResolvedValueOnce({ path, content: 'newer' });
    mount('all', invoke);
    const select = await screen.findByRole('button', { name: path });
    fireEvent.click(select);
    fireEvent.click(await screen.findByTestId('workspace-review-close'));
    fireEvent.click(select);
    expect(
      (await screen.findByTestId('workspace-review-text')).textContent,
    ).toBe('newer');
    await act(async () => resolve({ path, content }));
    expect(screen.getByTestId('workspace-review-text').textContent).toBe(
      'newer',
    );
  });
  it('uses a single listing under StrictMode, clears blocked data and requires an explicit refresh', async () => {
    const invoke = vi
      .fn()
      .mockResolvedValueOnce([entry])
      .mockRejectedValueOnce(new Error('private'))
      .mockResolvedValueOnce([entry])
      .mockResolvedValueOnce({ path, content });
    vi.stubGlobal('api', { invoke });
    render(
      <StrictMode>
        <DisposableWorkspaceReview
          workspaceId={workspaceId}
          requestedView="all"
        />
      </StrictMode>,
    );
    const select = await screen.findByRole('button', { name: path });
    expect(invoke).toHaveBeenCalledOnce();
    fireEvent.click(select);
    expect(await screen.findByRole('alert')).not.toHaveTextContent('private');
    expect(select).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('workspace-review-refresh'));
    fireEvent.click(await screen.findByRole('button', { name: path }));
    await screen.findByTestId('workspace-review-text');
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(screen.queryByTestId('workspace-review-text')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('Session closed');
  });
  it('drops a pending preview through a rapid tab round trip', async () => {
    let finish!: (v: { path: string; content: string }) => void;
    const pending = new Promise<{ path: string; content: string }>(
      (resolve) => {
        finish = resolve;
      },
    );
    const invoke = vi
      .fn()
      .mockResolvedValueOnce([entry])
      .mockReturnValueOnce(pending)
      .mockResolvedValue([entry]);
    mount('all', invoke);
    fireEvent.click(await screen.findByRole('button', { name: path }));
    fireEvent.click(screen.getByRole('tab', { name: 'Changes' }));
    fireEvent.click(screen.getByRole('tab', { name: 'All files' }));
    await screen.findByRole('button', { name: path });
    await act(async () => finish({ path, content }));
    expect(screen.queryByTestId('workspace-review-text')).toBeNull();
  });
  it('removes old content when the workspace changes without consulting live routes', async () => {
    const invoke = vi
      .fn()
      .mockResolvedValueOnce([entry])
      .mockResolvedValueOnce({ path, content });
    const { rerender } = mount('all', invoke);
    fireEvent.click(await screen.findByRole('button', { name: path }));
    await screen.findByTestId('workspace-review-text');
    invoke.mockClear();
    rerender(
      <DisposableWorkspaceReview
        workspaceId="not-authorized"
        requestedView="all"
      />,
    );
    expect(screen.queryByTestId('workspace-review-text')).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });
});
