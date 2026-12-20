import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import * as transport from '@renderer/ipc/transport';
import { useWorkspaceCreationStore } from '@renderer/stores/workspaceCreation';
import { useWorkspacesStore } from '@renderer/stores/workspaces';
import { NewWorkspaceDialog } from './NewWorkspaceDialog';

const id = 'dev-project';
const button = (key: string) => screen.getByTestId(key);
const submit = () => button('create-workspace-submit');
function open({
  projectId = id,
  mode = 'ordinary',
  read = async () => ({ branch: 'main' }),
}: {
  projectId?: string;
  mode?: 'ordinary' | 'authenticated' | 'missing';
  read?: () => Promise<{ branch: string }>;
} = {}) {
  const invoke = vi.fn(async (channel: string) => {
    switch (channel) {
      case 'project:getCurrentBranch':
        return read();
      case 'project:listBranches':
        return { defaultBranch: 'main', branches: ['main', 'other'] };
      case 'workspace:suggestNames':
        return {
          workspaceName: 'oslo',
          worktreeName: 'oslo',
          branchName: 'oslo',
        };
      case 'github:listPrs':
      case 'github:listIssues':
        return [];
      default:
        throw Error('unexpected request');
    }
  });
  const stream = vi.fn(
    async (
      _route: string,
      _arg: unknown,
      onChunk: (chunk: unknown) => void,
      _options?: { signal?: AbortSignal },
    ) => {
      onChunk({
        kind: 'created',
        workspace: { id: 'primary', projectId, location: 'project' },
      });
    },
  );
  vi.spyOn(transport, 'getRendererTransport').mockReturnValue({
    disposableSettings: true,
    ...(mode === 'ordinary'
      ? { disposableWorkspaceReview: true as const }
      : mode === 'authenticated'
        ? { disposableGithubReads: true as const }
        : {}),
    invoke: invoke as transport.RendererTransport['invoke'],
    subscribeStream: stream as transport.RendererTransport['subscribeStream'],
    onEvent: vi.fn(),
    getPathForFile: vi.fn(),
  });
  const close = vi.fn();
  const view = render(
    <NewWorkspaceDialog projectId={projectId} onClose={close} />,
  );
  return { invoke, stream, close, view };
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useWorkspaceCreationStore.setState({ current: null });
  useWorkspacesStore.setState({ selectedWorkspaceId: null });
});

describe('ordinary disposable workspace location', () => {
  it('cancels one pending create on close and ignores a late committed row', async () => {
    const { stream, close, view } = open();
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    stream.mockImplementationOnce(async (_channel, _request, receive) => {
      await waiting;
      receive({
        kind: 'created',
        workspace: { id: 'late', projectId: id, location: 'project' },
      });
    });
    await screen.findAllByTestId('branch-item');
    fireEvent.click(button('location-project'));
    await waitFor(() => expect(submit()).toBeEnabled());
    fireEvent.click(submit());
    fireEvent.click(submit());
    expect(stream).toHaveBeenCalledTimes(1);
    const signal = stream.mock.calls[0][3]?.signal;
    expect(signal?.aborted).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(signal?.aborted).toBe(true);
    view.unmount();
    await act(async () => {
      release();
      await waiting;
    });
    expect(close).toHaveBeenCalledTimes(1);
    expect(useWorkspacesStore.getState().selectedWorkspaceId).toBeNull();
    expect(useWorkspaceCreationStore.getState().current).toBeNull();
  });
  it('selects the project checkout from the issue preview and submits only a display name', async () => {
    const { invoke, stream, close } = open();
    await screen.findAllByTestId('branch-item');
    expect(button('location-worktree')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button('source-tab-issue'));
    expect(submit()).toBeDisabled();
    fireEvent.click(button('location-project'));
    expect(button('location-project')).toHaveAttribute('aria-pressed', 'true');
    expect(button('location-worktree')).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await waitFor(() =>
      expect(button('current-workspace-branch')).toHaveTextContent('main'),
    );
    expect(invoke).toHaveBeenCalledWith('project:getCurrentBranch', {
      projectId: id,
    });
    for (const key of [
      'source-section',
      'worktree-name-input',
      'branch-name-input',
    ])
      expect(screen.queryByTestId(key)).toBeNull();
    fireEvent.change(button('workspace-name-input'), {
      target: { value: '  Existing checkout  ' },
    });
    expect(submit()).toBeEnabled();
    fireEvent.click(submit());
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(stream).toHaveBeenCalledTimes(1);
    expect(stream.mock.calls[0].slice(0, 2)).toEqual([
      'workspace:create',
      {
        projectId: id,
        location: 'project',
        sourceKind: 'branch',
        name: 'Existing checkout',
      },
    ]);
    expect(useWorkspacesStore.getState().selectedWorkspaceId).toBe('primary');
  });
  it.each(['missing', 'authenticated', 'registered'] as const)(
    'keeps location controls out of %s sessions',
    async (mode) => {
      const { stream } = open(
        mode === 'registered' ? { projectId: 'registered' } : { mode },
      );
      if (mode !== 'registered') await screen.findAllByTestId('branch-item');
      expect(screen.queryByTestId('location-project')).toBeNull();
      expect(screen.queryByTestId('location-worktree')).toBeNull();
      expect(stream).not.toHaveBeenCalled();
    },
  );
  it('discards stale branch responses and cannot create before resolving the project checkout', async () => {
    let settle!: (value: { branch: string }) => void;
    const late = new Promise<{ branch: string }>((resolve) => {
      settle = resolve;
    });
    let current = false;
    const read = vi.fn(() =>
      current ? Promise.resolve({ branch: 'actual' }) : late,
    );
    const { stream } = open({ read });
    await screen.findAllByTestId('branch-item');
    fireEvent.click(button('location-project'));
    expect(submit()).toBeDisabled();
    fireEvent.click(submit());
    fireEvent.click(button('location-worktree'));
    current = true;
    fireEvent.click(button('location-project'));
    await waitFor(() =>
      expect(button('current-workspace-branch')).toHaveTextContent('actual'),
    );
    await act(async () => {
      settle({ branch: 'stale' });
      await late;
    });
    expect(button('current-workspace-branch')).toHaveTextContent('actual');
    expect(submit()).toBeEnabled();
    expect(stream).not.toHaveBeenCalled();
  });
  it.each(['detached', 'failed'])(
    'blocks creation on a %s branch read but keeps worktrees usable',
    async (kind) => {
      const { stream } = open({
        read: async () => {
          if (kind === 'failed') throw Error('unavailable');
          return { branch: 'HEAD' };
        },
      });
      await screen.findAllByTestId('branch-item');
      await act(async () => {
        fireEvent.click(button('location-project'));
      });
      expect(submit()).toBeDisabled();
      fireEvent.click(submit());
      expect(stream).not.toHaveBeenCalled();
      fireEvent.click(button('location-worktree'));
      expect(button('location-worktree')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      const main = (await screen.findAllByTestId('branch-item')).find(
        (row) => row.dataset.branchRef === 'main',
      );
      expect(main).toBeDefined();
      fireEvent.click(main!);
      expect(submit()).toBeEnabled();
      fireEvent.click(submit());
      await waitFor(() => expect(stream).toHaveBeenCalledTimes(1));
      expect(stream.mock.calls[0][1]).toMatchObject({
        projectId: id,
        sourceKind: 'branch',
        location: 'worktree',
        baseBranch: 'main',
        branch: 'oslo',
        worktreeName: 'oslo',
      });
    },
  );
});
