import { StrictMode } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@shared/errors';
import type { GitWorkingState } from '@shared/git';
import { FixtureGitStaging } from './FixtureGitStaging';

vi.mock('@monaco-editor/react', () => ({
  DiffEditor: ({
    original,
    modified,
    options,
  }: {
    original: string;
    modified: string;
    options: { renderSideBySide: boolean };
  }) => (
    <pre
      data-testid="preview"
      data-layout={options.renderSideBySide ? 'split' : 'unified'}
    >
      {original}→{modified}
    </pre>
  ),
}));
const workspaceId = 'dev-workspace';
const scope = { workspaceId };
const partial = 'partial.txt';
const row = (path: string) => ({
  path,
  change: 'modified' as const,
  oldPath: null,
  additions: 1,
  deletions: 1,
});
const state: GitWorkingState = {
  branch: 'feature',
  upstream: 'main',
  ahead: 3,
  behind: 1,
  unstaged: [row(partial), row('notes.txt')],
  staged: [
    { ...row('new.txt'), change: 'renamed', oldPath: 'old.txt' },
    row(partial),
    row('binary.dat'),
  ],
};
const button = (name: string) => screen.getByRole('button', { name });
const check = (name: string) =>
  screen.getByRole('checkbox', { name: 'Select ' + name });
const select = (area: string, path: string) =>
  fireEvent.click(screen.getByTestId('git-file-' + area + '-' + path));
const shell = () => screen.getByTestId('fixture-git-staging');
const preview = () => screen.findByTestId('preview');
function deferred() {
  let resolve!: (value?: unknown) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<unknown>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function mount(initial = state) {
  const move = deferred();
  let current = initial;
  let version = 0;
  const invoke = vi.fn(
    async (
      channel: string,
      arg: { area?: string; path?: string },
    ): Promise<unknown> => {
      switch (channel) {
        case 'git:workingChanges':
          version++;
          return current;
        case 'git:fileChange':
          if (arg.path === 'binary.dat')
            throw new AppError('conflict', 'Binary file preview unavailable.');
          return {
            path: arg.path,
            oldContent: arg.area === 'staged' ? 'HEAD' : 'index',
            newContent: arg.path + ' ' + version,
            hunks: [],
          };
        case 'git:stage':
        case 'git:unstage':
          return move.promise;
        default:
          throw new Error('Unexpected route');
      }
    },
  );
  type Listener = (event: { workspaceId: string }) => void;
  const listeners = new Set<Listener>();
  const on = vi.fn((_: string, listener: Listener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  });
  const emit = (id = workspaceId) => {
    for (const listener of listeners) listener({ workspaceId: id });
  };
  const stream = vi.fn();
  vi.stubGlobal('api', { invoke, on, stream });
  const { unmount } = render(
    <StrictMode>
      <FixtureGitStaging workspaceId={workspaceId} />
    </StrictMode>,
  );
  const writes = () =>
    invoke.mock.calls.filter(
      ([channel]) => channel === 'git:stage' || channel === 'git:unstage',
    );
  return {
    invoke,
    on,
    stream,
    move,
    emit,
    unmount,
    listeners,
    writes,
    setList: (next: GitWorkingState) => {
      current = next;
    },
  };
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('disposable Git staging', () => {
  it.each(['event first', 'completion first'])(
    'coalesces %s and one write into one fresh comparison on the retained area',
    async (order) => {
      const { invoke, on, move, emit, setList, writes, listeners, unmount } =
        mount();
      await preview();
      expect(listeners.size).toBe(1);
      expect(on).toHaveBeenCalledWith('diff:changed', expect.any(Function));
      const before = shell().getAttribute('data-list');
      expect(before).toBeTruthy();
      select('staged', partial);
      expect(await preview()).toHaveTextContent('HEAD→partial.txt 1');
      setList({ ...state, unstaged: [row('notes.txt')] });
      const submit = button('Stage partial.txt');
      fireEvent.click(submit);
      fireEvent.click(submit);
      expect(writes()).toEqual([['git:stage', { ...scope, paths: [partial] }]]);
      expect(shell()).not.toHaveAttribute('data-list');
      expect(button('Refresh')).toBeDisabled();
      expect(screen.queryByTestId('preview')).not.toBeInTheDocument();
      await act(async () => {
        emit('foreign');
        if (order === 'event first') emit();
        else move.resolve();
      });
      expect(invoke).toHaveBeenCalledTimes(4);
      await act(async () => {
        emit();
        emit();
        move.resolve();
      });
      expect(await preview()).toHaveTextContent('HEAD→partial.txt 2');
      expect(Number(shell().getAttribute('data-list'))).toBeGreaterThan(
        Number(before),
      );
      expect(invoke.mock.calls.slice(4)).toEqual([
        ['git:workingChanges', scope],
        ['git:fileChange', { ...scope, area: 'staged', path: partial }],
      ]);
      unmount();
      expect(listeners.size).toBe(0);
    },
  );

  it('keeps checked membership separate across areas and clears it on every new listing', async () => {
    const { invoke, move, emit, writes } = mount();
    await preview();
    const staged = check('staged partial.txt');
    staged.focus();
    expect(staged).toHaveFocus();
    fireEvent.click(staged);
    expect(check('unstaged partial.txt')).not.toBeChecked();
    const batch = screen.getByTestId('move-selected-unstaged');
    expect(batch).toBeDisabled();
    fireEvent.click(batch);
    expect(writes()).toHaveLength(0);
    fireEvent.click(check('unstaged notes.txt'));
    fireEvent.click(check('unstaged partial.txt'));
    expect(screen.getByTestId('git-file-unstaged-partial.txt')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(invoke).toHaveBeenCalledTimes(2);
    fireEvent.click(batch);
    expect(writes()).toEqual([
      ['git:stage', { ...scope, paths: ['notes.txt', partial] }],
    ]);
    await act(async () => {
      move.resolve();
      emit();
    });
    await preview();
    for (const input of screen.getAllByRole('checkbox'))
      expect(input).not.toBeChecked();
    fireEvent.click(check('staged new.txt'));
    fireEvent.click(button('Refresh'));
    await preview();
    expect(check('staged new.txt')).not.toBeChecked();
  });

  it('unstages only a rename destination and falls back to the first unstaged row', async () => {
    const { setList, writes, move, emit } = mount();
    await preview();
    select('staged', 'new.txt');
    await preview();
    setList({
      ...state,
      staged: [row('old.txt')],
      unstaged: [row('notes.txt'), row('new.txt')],
    });
    fireEvent.click(button('Unstage new.txt'));
    expect(writes()).toEqual([
      ['git:unstage', { ...scope, paths: ['new.txt'] }],
    ]);
    await act(async () => {
      emit();
      move.resolve();
    });
    expect(await preview()).toHaveTextContent('index→notes.txt 2');
  });

  it.each(['Stage', 'Unstage'])(
    'omits paths only on explicit %s all and disables empty actions',
    async (label) => {
      const { setList, writes, move, emit, invoke } = mount();
      await preview();
      fireEvent.click(check('unstaged notes.txt'));
      setList({ ...state, staged: [], unstaged: [] });
      fireEvent.click(button(label + ' all'));
      expect(writes()).toStrictEqual([
        [label === 'Stage' ? 'git:stage' : 'git:unstage', scope],
      ]);
      await act(async () => {
        move.resolve();
        emit();
      });
      expect(
        await screen.findByText('Working tree clean.'),
      ).toBeInTheDocument();
      expect(button('Stage all')).toBeDisabled();
      expect(button('Unstage all')).toBeDisabled();
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
      expect(invoke).toHaveBeenCalledTimes(4);
    },
  );

  it.each(['rejected', 'missing event'])(
    'requires manual Refresh after %s with no retry or stale content',
    async (reason) => {
      const { move, emit, writes, invoke } = mount();
      await preview();
      vi.useFakeTimers();
      fireEvent.click(button('Stage partial.txt'));
      await act(async () => {
        if (reason === 'rejected') {
          emit();
          move.reject(new Error('private git failure'));
        } else {
          emit('foreign');
          move.resolve();
        }
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1501);
      });
      vi.useRealTimers();
      expect(screen.getByTestId('workbench-error')).toHaveTextContent(
        /Refresh/,
      );
      expect(screen.queryByText(/private/)).not.toBeInTheDocument();
      expect(screen.queryByTestId('preview')).not.toBeInTheDocument();
      expect(screen.queryByTestId('git-change-lists')).not.toBeInTheDocument();
      await act(async () => emit());
      expect(invoke).toHaveBeenCalledTimes(3);
      fireEvent.click(button('Refresh'));
      expect(await preview()).toHaveTextContent('partial.txt 2');
      expect(writes()).toHaveLength(1);
    },
  );

  it('ignores superseded previews after a move and falls back to the first staged row', async () => {
    const { invoke, setList, move, emit } = mount();
    await preview();
    const pending = deferred();
    invoke.mockReturnValueOnce(pending.promise);
    select('unstaged', 'notes.txt');
    setList({ ...state, unstaged: [] });
    fireEvent.click(button('Stage notes.txt'));
    await act(async () => {
      move.resolve();
      emit();
    });
    expect(await preview()).toHaveTextContent('HEAD→new.txt 2');
    await act(async () => pending.reject(new Error('late')));
    expect(screen.getByTestId('preview')).toHaveTextContent('HEAD→new.txt 2');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('keeps blocked files movable, uses local layout controls and omits live features even in a narrow pane', async () => {
    const { stream, writes, unmount, move, invoke } = mount();
    expect(await preview()).toHaveAttribute('data-layout', 'split');
    fireEvent.click(button('Unified'));
    expect(await preview()).toHaveAttribute('data-layout', 'unified');
    const grid = screen.getByTestId('git-workbench-grid');
    vi.spyOn(grid, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 320, 400),
    );
    const resize = screen.getByRole('separator', {
      name: 'Resize change lists and File Changes',
    });
    fireEvent.keyDown(resize, { key: 'ArrowRight' });
    expect(Number(resize.getAttribute('aria-valuenow'))).toBeLessThanOrEqual(
      160,
    );
    select('staged', 'binary.dat');
    expect(
      await screen.findByTestId('workbench-preview-error'),
    ).toHaveTextContent('Binary file preview unavailable.');
    expect(
      screen.queryByRole('button', {
        name: /^(?:commit|push|pull|stash|comment|discard|show anyway)/i,
      }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    fireEvent.click(button('Unstage binary.dat'));
    expect(writes()).toEqual([
      ['git:unstage', { ...scope, paths: ['binary.dat'] }],
    ]);
    unmount();
    await act(async () => move.resolve());
    expect(invoke).toHaveBeenCalledTimes(4);
    expect(stream).not.toHaveBeenCalled();
  });
});
