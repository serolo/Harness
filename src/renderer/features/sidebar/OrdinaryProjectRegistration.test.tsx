import { QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '@renderer/app/providers';
import * as transport from '@renderer/ipc/transport';
import { useWorkspacesStore } from '@renderer/stores/workspaces';
import { Sidebar } from './Sidebar';

const seed = {
  id: 'dev-project',
  name: 'Tauri Development',
  repoPath: 'synthetic://dev-shell/repository',
  createdAt: 100,
  defaultBranch: 'main',
  originUrl: '',
};
const registered = {
  ...seed,
  id: '01923456-aaaa-7abc-8bcd-0123456789ab',
  name: 'Onboarding Repository',
  repoPath: 'synthetic://dev-shell/project-registration',
  createdAt: 200,
};
const token = 'j'.repeat(32);
const select = () => screen.getByRole('button', { name: /Add local repo/ });
const toggle = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Add project' }));
const state = useWorkspacesStore.getState;

async function launch(ordinary = true) {
  const pick = vi.fn<() => Promise<string | null>>().mockResolvedValue(token);
  const remove = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  const add = vi
    .fn<() => Promise<typeof registered>>()
    .mockResolvedValue(registered);
  const stream = vi.fn();
  let projects = [seed];
  const invoke = vi.fn(async (channel: string) => {
    switch (channel) {
      case 'project:list':
        return projects;
      case 'workspace:list':
        return [];
      case 'project:pickDirectory':
        return pick();
      case 'project:add': {
        const result = await add();
        projects = [registered, seed];
        return result;
      }
      case 'project:remove':
        await remove();
        projects = [seed];
        return undefined;
      default:
        return undefined;
    }
  });
  const bridge = {
    disposableWorkspaceReview: ordinary,
    confirmProjectRemovalInApp: true,
    disposableSettings: true as const,
    invoke: invoke as unknown as transport.RendererTransport['invoke'],
    subscribeStream: stream,
    onEvent: () => () => undefined,
    getPathForFile: () => '',
  };
  vi.spyOn(transport, 'getRendererTransport').mockReturnValue(bridge);
  useWorkspacesStore.setState({
    projects: [seed],
    selectedProjectId: seed.id,
    selectedWorkspaceId: null,
    workspaces: [],
    recentWorkspaceIds: [],
  });
  const client = createQueryClient();
  render(
    <QueryClientProvider client={client}>
      <Sidebar />
    </QueryClientProvider>,
  );
  await screen.findByText(seed.name);
  toggle();
  return {
    pick,
    add,
    remove,
    invoke,
    stream,
    async refreshAfterCommit() {
      projects = [seed];
      await client.invalidateQueries({ queryKey: ['projects'] });
    },
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useWorkspacesStore.setState(useWorkspacesStore.getInitialState(), true);
});

describe('ordinary registration in the real sidebar', () => {
  it('explains offline restrictions before navigation and blocks clone submission', async () => {
    const { stream } = await launch();
    expect(screen.getByText(/Cloning is unavailable offline/)).toBeVisible();
    expect(select()).toBeEnabled();
    const clone = screen.getByRole('button', { name: /Clone URL/ });
    expect(clone).toBeEnabled();
    fireEvent.click(clone);
    const entry = screen.getByRole('textbox');
    expect(entry).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Clone' })).toBeDisabled();
    fireEvent.change(entry, {
      target: { value: 'https://example.invalid/test' },
    });
    fireEvent.submit(entry.closest('form')!);
    expect(stream).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(select()).toBeEnabled();
  });
  it('does not change the clone form outside the ordinary grant', async () => {
    await launch(false);
    expect(screen.queryByText(/Cloning is unavailable offline/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Clone URL/ }));
    expect(screen.getByRole('textbox')).toBeEnabled();
  });
  it('keeps the seed selected on cancellation and ignores an old picker after the menu reopens', async () => {
    const { pick, add } = await launch();
    pick.mockResolvedValueOnce(null);
    fireEvent.click(select());
    await waitFor(() => expect(select()).toBeEnabled());
    let finish!: (selected: string) => void;
    pick.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    fireEvent.click(select());
    fireEvent.click(select());
    expect(pick).toHaveBeenCalledTimes(2);
    toggle();
    toggle();
    await act(async () => finish(token));
    expect(add).not.toHaveBeenCalled();
    expect(state().selectedProjectId).toBe(seed.id);
    expect(select()).toBeEnabled();
  });
  it('reports a bounded error, requires a fresh pick and waits for the committed list before selection', async () => {
    const { pick, add } = await launch();
    pick.mockRejectedValueOnce(Error('private-canary'));
    fireEvent.click(select());
    expect(await screen.findByText(/Could not add the project/)).toBeVisible();
    expect(screen.queryByText(/private-canary/)).toBeNull();
    expect(add).not.toHaveBeenCalled();
    add.mockResolvedValueOnce({ ...registered, id: 'missing-row' });
    fireEvent.click(select());
    expect(await screen.findByText(/Project unavailable/)).toBeVisible();
    expect(state().selectedProjectId).toBe(seed.id);
    expect(pick).toHaveBeenCalledTimes(2);
  });
  it.each([true, false])(
    'reconciles a lost removal reply after the refreshed list unmounts the project (still selected: %s)',
    async (stillSelected) => {
      const { remove, refreshAfterCommit } = await launch();
      fireEvent.click(select());
      const trash = await screen.findByLabelText(
        'Remove project ' + registered.name,
      );
      expect(state().selectedProjectId).toBe(registered.id);
      let lost!: () => void;
      remove.mockReturnValueOnce(
        new Promise((_, reject) => {
          lost = () => reject(Error('lost-reply-canary'));
        }),
      );
      fireEvent.click(trash);
      fireEvent.click(await screen.findByTestId('project-remove-confirm'));
      expect(remove).toHaveBeenCalledTimes(1);
      if (!stillSelected)
        act(() =>
          useWorkspacesStore.setState({
            selectedProjectId: seed.id,
            selectedWorkspaceId: 'dev-workspace',
          }),
        );
      // Membership changed before the pending removal could deliver its reply.
      await act(refreshAfterCommit);
      await waitFor(() =>
        expect(screen.queryByText(registered.name)).toBeNull(),
      );
      expect(state().projects).toEqual([seed]);
      await act(async () => lost());
      expect(state().selectedProjectId).toBe(seed.id);
      expect(state().selectedWorkspaceId).toBe(
        stillSelected ? null : 'dev-workspace',
      );
      expect(remove).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('dialog')).toBeNull();
    },
  );
  it('keeps the new row Settings-only, requires confirmation and restores Development after removal', async () => {
    const { invoke, remove } = await launch();
    expect(screen.queryByLabelText('Remove project ' + seed.name)).toBeNull();
    fireEvent.click(select());
    const trash = await screen.findByLabelText(
      'Remove project ' + registered.name,
    );
    expect(invoke).toHaveBeenCalledWith('project:add', { localPath: token });
    expect(state().selectedProjectId).toBe(registered.id);
    expect(
      screen.queryByLabelText('New workspace in ' + registered.name),
    ).toBeNull();
    expect(
      screen.getByLabelText('New workspace in ' + seed.name),
    ).toBeEnabled();
    fireEvent.click(trash);
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Cancel',
      }),
    );
    expect(remove).not.toHaveBeenCalled();
    remove.mockRejectedValueOnce(Error('private-canary'));
    fireEvent.click(trash);
    fireEvent.click(await screen.findByTestId('project-remove-confirm'));
    expect(
      await screen.findByText(/Could not remove this project/),
    ).toBeVisible();
    expect(screen.queryByText(/private-canary/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(trash);
    const confirm = await screen.findByTestId('project-remove-confirm');
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(screen.queryByText(registered.name)).toBeNull());
    expect(remove).toHaveBeenCalledTimes(2);
    expect(invoke).toHaveBeenCalledWith('project:remove', {
      projectId: registered.id,
    });
    expect(state().selectedProjectId).toBe(seed.id);
  });
});
