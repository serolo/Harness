import { StrictMode } from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { describe, it, vi, expect, afterEach } from 'vitest';
import type { DiffMenuInfo, DiffSet, FileDiff } from '@shared/review';
import { FixtureDiffReview } from './FixtureDiffReview';

const monaco = vi.hoisted(() => vi.fn());
vi.mock('@monaco-editor/react', () => ({
  DiffEditor: (props: { modified: string }) => {
    monaco(props);
    return <pre data-testid="rendered">{props.modified}</pre>;
  },
}));
const workspaceId = 'dev-workspace';
const sha = 'b'.repeat(40);
const menu: DiffMenuInfo = {
  currentBranch: 'feature',
  targetRef: 'main',
  branches: ['main', 'milestone'],
  commits: ['a'.repeat(40), sha].map((id, i) => ({
    sha: id,
    shortSha: id.slice(0, 7),
    subject: i ? 'First revision' : 'Newest revision',
    author: 'Harness',
    date: 100,
  })),
  uncommittedFileCount: 1,
  behind: 1,
  comparisonBehind: 1,
};
const path = 'notes/' + 'long '.repeat(30) + '東京.txt';
const list: DiffSet = {
  baseRef: 'HEAD',
  headRef: 'HEAD',
  files: ['story.txt', path, 'binary.dat'].map((name) => ({
    change: 'modified',
    oldPath: null,
    path: name,
    additions: 1,
    deletions: 1,
  })),
};
const query = { workspaceId, targetRef: 'main', scope: { kind: 'all' } };
const preview = (name: string, content = 'After'): FileDiff => ({
  path: name,
  oldContent: 'Before',
  newContent: content,
  hunks: [],
});
function mount() {
  const invoke = vi.fn(
    async (channel: string, arg: { targetRef?: string; path?: string }) => {
      switch (channel) {
        case 'diff:menu':
          return { ...menu, targetRef: arg.targetRef ?? 'main' };
        case 'diff:query':
          return list;
        case 'diff:fileQuery':
          return preview(arg.path!);
        default:
          throw new Error('Unexpected request');
      }
    },
  );
  const api = { invoke, on: vi.fn(), stream: vi.fn() };
  vi.stubGlobal('api', api);
  render(
    <StrictMode>
      <FixtureDiffReview workspaceId={workspaceId} />
    </StrictMode>,
  );
  return api;
}

afterEach(() => {
  vi.unstubAllGlobals();
  monaco.mockClear();
});

describe('offline review', () => {
  it('fetches lazily and passes only read-only options to the bundled viewer', async () => {
    const { invoke, on, stream } = mount();
    const row = await screen.findByRole('button', { name: /東京.txt/u });
    expect(invoke.mock.calls).toEqual([
      ['diff:menu', { workspaceId }],
      ['diff:query', query],
    ]);
    row.focus();
    expect(row).toHaveFocus();
    fireEvent.click(row);
    expect(await screen.findByTestId('rendered')).toHaveTextContent('After');
    expect(row).toHaveAttribute('aria-pressed', 'true');
    expect(monaco).toHaveBeenLastCalledWith(
      expect.objectContaining({
        original: 'Before',
        modified: 'After',
        options: expect.objectContaining({
          links: false,
          compactMode: true,
          readOnly: true,
          domReadOnly: true,
          originalEditable: false,
          contextmenu: false,
          renderSideBySide: true,
          hideUnchangedRegions: expect.objectContaining({
            enabled: true,
            contextLineCount: 3,
          }),
        }),
      }),
    );
    expect(
      screen.queryByText(/comment|stage file|show anyway/i),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Unified' }));
    expect(monaco).toHaveBeenLastCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({ renderSideBySide: false }),
      }),
    );
    expect(invoke.mock.calls.slice(2)).toEqual([
      ['diff:fileQuery', { ...query, path }],
    ]);
    expect(on).not.toHaveBeenCalled();
    expect(stream).not.toHaveBeenCalled();
  });

  it('disposes both models only after Monaco detaches them and installs no comment listener', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /story.txt/u }));
    await screen.findByTestId('rendered');
    const original = { dispose: vi.fn(), isDisposed: () => false };
    const modified = { dispose: vi.fn(), isDisposed: () => false };
    const onMouseDown = vi.fn();
    const onDidDispose = vi.fn<(callback: () => void) => void>();
    const editor = {
      getModel: vi.fn(() => ({ original, modified })),
      getOriginalEditor: () => ({ onMouseDown }),
      getModifiedEditor: () => ({ onMouseDown }),
      onDidDispose,
    };
    const props = monaco.mock.lastCall?.[0];
    expect(props).toMatchObject({
      keepCurrentOriginalModel: true,
      keepCurrentModifiedModel: true,
      onMount: expect.any(Function),
    });
    props.onMount(editor);
    expect(onMouseDown).not.toHaveBeenCalled();
    expect(onDidDispose).toHaveBeenCalledOnce();
    await Promise.resolve();
    for (const model of [original, modified])
      expect(model.dispose).not.toHaveBeenCalled();
    // The wrapper can no longer retrieve models after the editor detaches.
    editor.getModel.mockImplementation(() => {
      throw new Error('editor detached');
    });
    onDidDispose.mock.calls[0][0]();
    for (const model of [original, modified])
      expect(model.dispose).not.toHaveBeenCalled();
    await Promise.resolve();
    for (const model of [original, modified])
      expect(model.dispose).toHaveBeenCalledOnce();
  });

  it('discards both late successes and late failures after A → B → A', async () => {
    const { invoke } = mount();
    const first = await screen.findByRole('button', { name: /story.txt/u });
    let resolve!: (value: FileDiff) => void;
    let reject!: (reason: Error) => void;
    invoke.mockImplementationOnce(
      () =>
        new Promise<FileDiff>((done) => {
          resolve = done;
        }),
    );
    invoke.mockImplementationOnce(
      () =>
        new Promise<FileDiff>((_, fail) => {
          reject = fail;
        }),
    );
    fireEvent.click(first);
    fireEvent.click(screen.getByRole('button', { name: /東京.txt/u }));
    fireEvent.click(first);
    expect(await screen.findByTestId('rendered')).toHaveTextContent('After');
    await act(async () => {
      resolve(preview('story.txt', 'stale'));
      reject(new Error('obsolete'));
    });
    expect(screen.getByTestId('rendered')).toHaveTextContent('After');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(
      invoke.mock.calls.slice(2).map(([, request]) => request.path),
    ).toEqual(['story.txt', path, 'story.txt']);
  });

  it('uses the selected older commit, changes targets locally and resets scope and preview', async () => {
    const { invoke } = mount();
    const picker = await screen.findByRole('combobox', {
      name: 'Review commit',
    });
    expect(screen.getByRole('option', { name: /First revision/ })).toHaveValue(
      sha,
    );
    fireEvent.change(picker, { target: { value: sha } });
    fireEvent.click(await screen.findByRole('button', { name: /story.txt/ }));
    await screen.findByTestId('rendered');
    fireEvent.change(screen.getByRole('combobox', { name: 'Review target' }), {
      target: { value: 'milestone' },
    });
    expect(screen.queryByTestId('rendered')).not.toBeInTheDocument();
    await screen.findByTestId('diff-view-empty');
    expect(screen.getByRole('combobox', { name: 'Review commit' })).toHaveValue(
      '',
    );
    const commit = { ...query, scope: { kind: 'commit', sha } };
    expect(invoke.mock.calls.slice(2)).toEqual([
      ['diff:query', commit],
      ['diff:fileQuery', { ...commit, path: 'story.txt' }],
      ['diff:menu', { workspaceId, targetRef: 'milestone' }],
      ['diff:query', { ...query, targetRef: 'milestone' }],
    ]);
    invoke.mockResolvedValueOnce({ ...list, files: [] });
    fireEvent.click(
      screen.getByRole('button', { name: 'Uncommitted changes' }),
    );
    await screen.findByText('No changed files.');
    expect(invoke).toHaveBeenLastCalledWith('diff:query', {
      workspaceId,
      targetRef: 'milestone',
      scope: { kind: 'uncommitted' },
    });
  });

  it('sanitizes blocked and lost replies, forbids overrides and recovers only on Refresh', async () => {
    const { invoke } = mount();
    const row = await screen.findByRole('button', { name: /story.txt/ });
    invoke.mockRejectedValueOnce(new Error('sensitive stderr'));
    fireEvent.click(screen.getByRole('button', { name: /binary.dat/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Preview unavailable',
    );
    expect(screen.queryByText(/sensitive stderr/)).not.toBeInTheDocument();
    invoke.mockResolvedValueOnce(preview('story.txt', 'x\n'.repeat(5001)));
    fireEvent.click(row);
    await screen.findByTestId('diff-view-large-guard');
    expect(
      screen.queryByRole('button', { name: /Show anyway/i }),
    ).not.toBeInTheDocument();
    expect(monaco).not.toHaveBeenCalled();
    invoke.mockRejectedValueOnce(new Error('sensitive stderr'));
    fireEvent.click(
      screen.getByRole('button', { name: 'Uncommitted changes' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Comparison unavailable',
    );
    expect(invoke).toHaveBeenCalledTimes(5);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() =>
      expect(screen.getByTestId('diff-view-empty')).toBeInTheDocument(),
    );
    expect(invoke.mock.calls.slice(5)).toEqual([
      ['diff:menu', { workspaceId }],
      ['diff:query', query],
    ]);
  });
});
