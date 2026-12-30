import { StrictMode } from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@shared/errors';
import type { DiffSet, FileDiff } from '@shared/review';
import { DisposableWorkspaceReview } from './DisposableWorkspaceReview';

const editor = vi.hoisted(() => vi.fn());
vi.mock('@monaco-editor/react', () => ({
  DiffEditor: (props: { original: string; modified: string }) => {
    editor(props);
    return (
      <pre data-testid="combined-sides">
        {props.original}→{props.modified}
      </pre>
    );
  },
}));

const workspaceId = 'dev-workspace';
const query = {
  workspaceId,
  targetRef: 'main',
  scope: { kind: 'uncommitted' },
};
const alpha = 'alpha.txt';
const bravo = 'bravo.txt';
const list: DiffSet = {
  baseRef: 'HEAD',
  headRef: 'HEAD',
  files: [alpha, bravo].map((path) => ({
    path,
    oldPath: null,
    change: 'modified',
    additions: 1,
    deletions: 1,
  })),
};
const empty: DiffSet = { ...list, files: [] };
const preview = (path: string, newContent = 'final'): FileDiff => ({
  path,
  oldContent: 'original',
  newContent,
  hunks: [],
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { resolve, reject, promise };
}

function pane(id: string) {
  return (
    <StrictMode>
      <DisposableWorkspaceReview workspaceId={id} requestedView="changes" />
    </StrictMode>
  );
}

function mount(id = workspaceId) {
  const read = vi.fn(async (channel: string, arg: { path?: string }) => {
    if (channel === 'diff:query') return list;
    if (channel === 'diff:fileQuery' && arg.path) return preview(arg.path);
    throw Error('Unexpected command');
  });
  const invoke = vi.fn(async (channel: string, arg: { path?: string }) => {
    if (channel === 'git:workingChanges')
      return {
        branch: 'feature/tauri-dev-shell',
        upstream: null,
        ahead: 0,
        behind: 0,
        staged: [],
        unstaged: [],
      };
    if (channel === 'workspace:listDirectory') return [];
    return read(channel, arg);
  });
  const api = { invoke, on: vi.fn(), stream: vi.fn() };
  vi.stubGlobal('api', api);
  return { ...render(pane(id)), read, ...api };
}
function openCombined() {
  fireEvent.click(screen.getByRole('tab', { name: 'Combined' }));
}
function refresh() {
  fireEvent.click(screen.getByRole('button', { name: /refresh/i }));
}
function row(path: string) {
  return screen.findByRole('button', {
    name: new RegExp(path.replace('.', '\\.')),
  });
}
function expectHidden() {
  expect(screen.queryByTestId('combined-sides')).toBeNull();
  expect(
    screen.queryByText(
      /sensitive-canary|Working tree clean|No net changes from HEAD/i,
    ),
  ).toBeNull();
}
afterEach(() => {
  editor.mockClear();
  vi.unstubAllGlobals();
});

describe('Combined review in the ordinary Development pane', () => {
  it('preserves default Changes and lazily loads the selected path using only the two fixed queries', async () => {
    const { invoke, on, stream, read } = mount();
    await screen.findByText('Working tree clean.');
    expect(read).not.toHaveBeenCalled();
    invoke.mockClear();
    openCombined();
    const target = await row(alpha);
    expect(invoke.mock.calls).toEqual([['diff:query', query]]);
    expectHidden();
    target.focus();
    expect(target).toHaveFocus();
    fireEvent.click(target);
    expect(await screen.findByTestId('combined-sides')).toHaveTextContent(
      'original→final',
    );
    expect(target).toHaveAttribute('aria-pressed', 'true');
    expect(editor).toHaveBeenLastCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({
          readOnly: true,
          domReadOnly: true,
          originalEditable: false,
          links: false,
          contextmenu: false,
          renderSideBySide: true,
        }),
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Unified' }));
    expect(editor).toHaveBeenLastCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({ renderSideBySide: false }),
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Side-by-side' }));
    expect(editor).toHaveBeenLastCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({ renderSideBySide: true }),
      }),
    );
    expect(invoke.mock.calls).toEqual([
      ['diff:query', query],
      ['diff:fileQuery', { ...query, path: alpha }],
    ]);
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(
      screen.queryByRole('button', {
        name: /comment|stage|commit\b|show anyway|discard|checkpoint/i,
      }),
    ).toBeNull();
    expect(on).not.toHaveBeenCalled();
    expect(stream).not.toHaveBeenCalled();
  });

  it('shows no net change only after the list resolves and never reports a clean index', async () => {
    const { read } = mount();
    const pending = deferred<DiffSet>();
    read.mockReturnValueOnce(pending.promise);
    openCombined();
    await waitFor(() => expect(read).toHaveBeenCalledOnce());
    expectHidden();
    await act(async () => pending.resolve(empty));
    expect(
      await screen.findByText(/No net changes from HEAD/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Working tree clean/i)).toBeNull();
    expect(read.mock.calls).toEqual([['diff:query', query]]);
  });

  it('clears visible content on Refresh, masks an unavailable list and waits for an explicit new read', async () => {
    const { read } = mount();
    openCombined();
    fireEvent.click(await row(alpha));
    await screen.findByTestId('combined-sides');
    const pending = deferred<DiffSet>();
    read.mockReturnValueOnce(pending.promise);
    refresh();
    expectHidden();
    expect(screen.queryByRole('button', { name: /alpha\.txt/ })).toBeNull();
    await act(async () =>
      pending.reject(new AppError('conflict', 'sensitive-canary')),
    );
    await screen.findByRole('alert');
    expectHidden();
    expect(read).toHaveBeenCalledTimes(3);
    refresh();
    await row(alpha);
    expect(screen.queryByRole('alert')).toBeNull();
    expectHidden();
    expect(read.mock.calls.slice(2)).toEqual([
      ['diff:query', query],
      ['diff:query', query],
    ]);
  });

  it('removes the previous side while the next preview loads and does not retry a failed preview', async () => {
    const { read } = mount();
    openCombined();
    fireEvent.click(await row(alpha));
    await screen.findByTestId('combined-sides');
    const pending = deferred<FileDiff>();
    read.mockReturnValueOnce(pending.promise);
    fireEvent.click(await row(bravo));
    expectHidden();
    await act(async () =>
      pending.reject(new AppError('conflict', 'sensitive-canary')),
    );
    await screen.findByRole('alert');
    expectHidden();
    expect(read.mock.calls).toEqual([
      ['diff:query', query],
      ['diff:fileQuery', { ...query, path: alpha }],
      ['diff:fileQuery', { ...query, path: bravo }],
    ]);
    refresh();
    await waitFor(() => expect(read).toHaveBeenCalledTimes(4));
    expect(read.mock.lastCall).toEqual(['diff:query', query]);
    expectHidden();
  });

  it('drops both stale successes and stale failures after A → B → A', async () => {
    const { read } = mount();
    openCombined();
    const first = await row(alpha);
    const oldA = deferred<FileDiff>();
    const oldB = deferred<FileDiff>();
    read.mockReturnValueOnce(oldA.promise).mockReturnValueOnce(oldB.promise);
    fireEvent.click(first);
    fireEvent.click(await row(bravo));
    fireEvent.click(first);
    const sides = await screen.findByTestId('combined-sides');
    await act(async () => {
      oldA.resolve(preview(alpha, 'stale'));
      oldB.reject(new Error('obsolete'));
    });
    expect(sides).toBeInTheDocument();
    expect(sides).toHaveTextContent('original→final');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(read.mock.calls.slice(1).map(([, arg]) => arg.path)).toEqual([
      alpha,
      bravo,
      alpha,
    ]);
  });

  it('retires a pending preview on Refresh even if the new list includes the same path', async () => {
    const { read } = mount();
    openCombined();
    const first = await row(alpha);
    const stale = deferred<FileDiff>();
    read.mockReturnValueOnce(stale.promise);
    fireEvent.click(first);
    refresh();
    fireEvent.click(await row(alpha));
    await screen.findByTestId('combined-sides');
    await act(async () => stale.resolve(preview(alpha, 'stale')));
    expect(screen.getByTestId('combined-sides')).toHaveTextContent(
      'original→final',
    );
    expect(read.mock.calls.map(([channel]) => channel)).toEqual([
      'diff:query',
      'diff:fileQuery',
      'diff:query',
      'diff:fileQuery',
    ]);
  });

  it('retires the selection on a view change, workspace replacement and unmount', async () => {
    const { read, rerender, unmount } = mount();
    openCombined();
    fireEvent.click(await row(alpha));
    await screen.findByTestId('combined-sides');
    fireEvent.click(screen.getByRole('tab', { name: /All files/ }));
    expectHidden();
    openCombined();
    await row(alpha);
    expectHidden();
    const pending = deferred<FileDiff>();
    read.mockReturnValueOnce(pending.promise);
    fireEvent.click(await row(alpha));
    rerender(pane('other'));
    await act(async () => pending.resolve(preview(alpha, 'stale')));
    expectHidden();
    expect(screen.queryByRole('tab', { name: 'Combined' })).toBeNull();
    rerender(pane(workspaceId));
    openCombined();
    const target = await row(alpha);
    expectHidden();
    const last = deferred<FileDiff>();
    read.mockReturnValueOnce(last.promise);
    fireEvent.click(target);
    unmount();
    await act(async () => last.resolve(preview(alpha, 'late')));
    expect(
      editor.mock.calls.every(([props]) => props.modified === 'final'),
    ).toBe(true);
    expect(read).toHaveBeenCalledTimes(6);
  });
});
