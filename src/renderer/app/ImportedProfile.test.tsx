import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Project, Workspace } from '@shared/models';
import { useWorkspacesStore } from '@renderer/stores/workspaces';
import { Providers } from './providers';
import { ImportedProfile } from './ImportedProfile';

const project: Project = {
  id: 'project-a',
  name: 'Copied project',
  originUrl: '',
  defaultBranch: 'main',
  repoPath: 'imported://profile/project',
  createdAt: 1,
};
const workspace: Workspace = {
  id: 'workspace-a',
  projectId: project.id,
  name: 'Copied workspace',
  branch: 'feature/demo',
  baseBranch: 'main',
  worktreePath: 'imported://profile/workspace',
  status: 'idle',
  harness: 'codex',
  sourceKind: null,
  sourceRef: null,
  port: null,
  createdAt: 1,
  archivedAt: null,
  prNumber: null,
  isUnread: true,
};
const otherProject: Project = {
  ...project,
  id: 'project-b',
  name: 'Other copied project',
};
const otherWorkspace: Workspace = {
  ...workspace,
  id: 'workspace-b',
  name: 'Other copied workspace',
  projectId: otherProject.id,
  isUnread: false,
};
const checkBranchLabel = 'Check local checkout branch';

function installApi({
  rejectDetail = false,
  includeOtherProject = false,
  checkBranch,
}: {
  rejectDetail?: boolean;
  includeOtherProject?: boolean;
  checkBranch?: (projectId: string) => Promise<{ branch: string }>;
} = {}) {
  const invoke = vi.fn(
    async (channel: string, request?: { id?: string; projectId?: string }) => {
      if (channel === 'project:list') {
        return includeOtherProject ? [project, otherProject] : [project];
      }
      if (channel === 'workspace:list') {
        return request?.projectId === otherProject.id
          ? [otherWorkspace]
          : [workspace];
      }
      if (channel === 'workspace:get' && !rejectDetail) {
        return request?.id === otherWorkspace.id ? otherWorkspace : workspace;
      }
      if (
        channel === 'project:getCurrentBranch' &&
        request?.projectId &&
        checkBranch
      ) {
        return checkBranch(request.projectId);
      }
      throw new Error('Unavailable in the test profile');
    },
  );
  const on = vi.fn(() => () => undefined);
  vi.stubGlobal('api', { invoke, on });
  return { invoke, on };
}

beforeEach(() => {
  localStorage.clear();
  useWorkspacesStore.setState({
    projects: [],
    workspaces: [],
    selectedWorkspaceId: null,
    selectedProjectId: null,
    recentWorkspaceIds: [],
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('navigates an unread workspace with read calls only and no unavailable controls', async () => {
  const { invoke, on } = installApi();
  const alert = vi.spyOn(window, 'alert').mockImplementation(() => undefined);
  render(
    <Providers loadRuntimeTheme={false}>
      <ImportedProfile />
    </Providers>,
  );
  expect(screen.getByText('Read-only profile')).toBeInTheDocument();
  const row = await screen.findByTestId('workspace-item');
  fireEvent.contextMenu(row);
  fireEvent.click(
    within(row).getByRole('button', { name: 'Unread Copied workspace' }),
  );
  expect(
    await screen.findByRole('heading', { name: 'Copied workspace' }),
  ).toBeInTheDocument();
  expect(screen.getByText('feature/demo')).toBeInTheDocument();
  expect(within(row).getByTestId('workspace-unread-dot')).toBeInTheDocument();
  expect(screen.queryByTestId('add-project-button')).toBeNull();
  expect(screen.queryByTestId('project-new-workspace')).toBeNull();
  expect(screen.queryByTestId('project-remove')).toBeNull();
  expect(screen.queryByTestId('workspace-more-actions')).toBeNull();
  expect(screen.queryByRole('button', { name: checkBranchLabel })).toBeNull();
  expect(screen.queryByRole('menu')).toBeNull();
  expect(alert).not.toHaveBeenCalled();
  expect(on).not.toHaveBeenCalled();
  expect(new Set(invoke.mock.calls.map(([channel]) => channel))).toEqual(
    new Set(['project:list', 'workspace:list', 'workspace:get']),
  );
});

it.each([
  { branch: 'feature/current', displayed: 'feature/current' },
  { branch: 'HEAD', displayed: 'Detached HEAD' },
])(
  'checks $displayed only when explicitly requested and keeps the imported branch separate',
  async ({ branch, displayed }) => {
    const checkBranch = vi.fn(async () => ({ branch }));
    const { invoke, on } = installApi({ checkBranch });
    render(
      <Providers loadRuntimeTheme={false}>
        <ImportedProfile canInspectRepository />
      </Providers>,
    );
    expect(screen.queryByRole('button', { name: checkBranchLabel })).toBeNull();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Unread Copied workspace' }),
    );
    const button = await screen.findByRole('button', {
      name: checkBranchLabel,
    });
    await act(async () => {
      fireEvent.focus(button);
      fireEvent.focus(window);
    });
    expect(checkBranch).not.toHaveBeenCalled();

    fireEvent.click(button);
    expect(await screen.findByText(displayed)).toBeInTheDocument();
    expect(screen.getByText('Local checkout branch')).toBeInTheDocument();
    expect(screen.getByText(workspace.branch)).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith('project:getCurrentBranch', {
      projectId: project.id,
    });
    expect(checkBranch).toHaveBeenCalledTimes(1);
    expect(on).not.toHaveBeenCalled();
  },
);

it('ignores results from a previous workspace and uses a local error without retrying', async () => {
  let resolveBranch: (value: { branch: string }) => void = () => undefined;
  const pendingBranch = new Promise<{ branch: string }>((resolve) => {
    resolveBranch = resolve;
  });
  const privateError = '/private/private-checkout-error';
  const checkBranch = vi.fn((projectId: string) =>
    projectId === project.id
      ? pendingBranch
      : Promise.reject(new Error(privateError)),
  );
  installApi({ checkBranch, includeOtherProject: true });
  render(
    <Providers loadRuntimeTheme={false}>
      <ImportedProfile canInspectRepository />
    </Providers>,
  );

  fireEvent.click(
    await screen.findByRole('button', { name: 'Unread Copied workspace' }),
  );
  const originalButton = await screen.findByRole('button', {
    name: checkBranchLabel,
  });
  fireEvent.click(originalButton);
  expect(originalButton).toBeDisabled();
  fireEvent.click(originalButton);
  expect(checkBranch).toHaveBeenCalledExactlyOnceWith(project.id);

  fireEvent.click(
    await screen.findByRole('button', { name: otherWorkspace.name }),
  );
  expect(
    await screen.findByRole('heading', { name: otherWorkspace.name }),
  ).toBeInTheDocument();
  const newButton = await screen.findByRole('button', {
    name: checkBranchLabel,
  });
  expect(newButton).toBeEnabled();
  expect(checkBranch).toHaveBeenCalledTimes(1);
  fireEvent.click(newButton);
  expect(
    await screen.findByText('Local checkout branch unavailable'),
  ).toBeInTheDocument();
  expect(screen.queryByText(privateError, { exact: false })).toBeNull();

  await act(async () => resolveBranch({ branch: 'feature/stale' }));
  expect(screen.queryByText('feature/stale')).toBeNull();
  expect(checkBranch.mock.calls).toEqual([[project.id], [otherProject.id]]);
});

it('still reports an actual failure loading workspace details', async () => {
  installApi({ rejectDetail: true });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ImportedProfile />
    </QueryClientProvider>,
  );
  fireEvent.click(
    within(await screen.findByTestId('workspace-item')).getByRole('button', {
      name: 'Unread Copied workspace',
    }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not load workspace details.',
  );
});
