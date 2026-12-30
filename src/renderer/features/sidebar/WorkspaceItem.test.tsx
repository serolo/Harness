import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createQueryClient } from '@renderer/app/providers';
import type { Workspace } from '@shared/models';
import { useWorkspaceCreationStore } from '@renderer/stores/workspaceCreation';
import { useWorkspaceArchiveStore } from '@renderer/stores/workspaceArchive';
import { WorkspaceItem } from './WorkspaceItem';

const WORKSPACE: Workspace = {
  id: 'ws-1',
  projectId: 'project-1',
  name: 'paris',
  branch: 'agent/paris',
  baseBranch: 'main',
  worktreePath: '/tmp/paris',
  status: 'idle',
  sourceKind: 'none',
  sourceRef: null,
  harness: 'claude_code',
  port: 3001,
  createdAt: 1,
  archivedAt: null,
  prNumber: null,
  location: 'worktree',
};

function renderItem(
  workspace: Workspace = WORKSPACE,
  isSelected = false,
  onSelect: (id: string) => void = () => {},
): ReturnType<typeof render> {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <ul>
        <WorkspaceItem
          workspace={workspace}
          isSelected={isSelected}
          onSelect={onSelect}
        />
      </ul>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  useWorkspaceCreationStore.setState({ current: null });
  useWorkspaceArchiveStore.setState({ current: null });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (window as unknown as { api?: unknown }).api;
  delete (navigator as unknown as { clipboard?: unknown }).clipboard;
});

function installWorkspaceUpdateApi(): ReturnType<typeof vi.fn> {
  const invoke = vi.fn((channel: string, req: Record<string, unknown>) => {
    if (channel === 'workspace:update') {
      return Promise.resolve({ ...WORKSPACE, ...req });
    }
    return Promise.resolve(undefined);
  });
  (window as unknown as { api: unknown }).api = {
    invoke,
    on: vi.fn(),
    stream: vi.fn(),
  };
  return invoke;
}

describe('WorkspaceItem context menu', () => {
  it('keeps an idle workspace visually quiet', () => {
    renderItem();

    expect(screen.getByText('paris')).toBeInTheDocument();
    expect(screen.queryByText('idle')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('workspace-status-indicator'),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('agent/paris')).not.toBeInTheDocument();
    expect(screen.queryByText('Claude Code')).not.toBeInTheDocument();
    expect(screen.queryByText(':3001')).not.toBeInTheDocument();
  });

  it('uses compact accessible lifecycle indicators instead of status text', () => {
    const working = renderItem({ ...WORKSPACE, status: 'working' });
    const spinner = screen.getByTestId('workspace-status-indicator');
    expect(spinner).toHaveAttribute('aria-hidden', 'true');
    expect(spinner).toHaveClass('animate-spin', 'h-3', 'w-3', 'text-fg-3');
    expect(spinner).toHaveClass(
      'group-hover:opacity-0',
      'group-focus-within:opacity-0',
    );
    const workingTrailingSlot = screen.getByTestId(
      'workspace-trailing-status-actions',
    );
    const workingSelectionButton = screen.getByText('paris').closest('button');
    expect(workingSelectionButton).toHaveAccessibleName('paris');
    expect(workingSelectionButton).toHaveAccessibleDescription(
      'Status: working',
    );
    expect(workingTrailingSlot).toContainElement(spinner);
    expect(workingSelectionButton).not.toContainElement(spinner);
    expect(screen.queryByText('working')).not.toBeInTheDocument();
    working.unmount();

    renderItem({ ...WORKSPACE, status: 'needs_attention' });
    const readyDot = screen.getByTestId('workspace-status-indicator');
    expect(readyDot).toHaveAttribute('aria-hidden', 'true');
    const readySelectionButton = screen.getByText('paris').closest('button');
    expect(readySelectionButton).toHaveAccessibleName('paris');
    expect(readySelectionButton).toHaveAccessibleDescription('Status: ready');
    expect(readyDot).toHaveClass('h-2', 'w-2', 'rounded-full', 'bg-accent');
    expect(readyDot).toHaveClass(
      'group-hover:opacity-0',
      'group-focus-within:opacity-0',
    );
    expect(screen.queryByText('attention')).not.toBeInTheDocument();
  });

  it('uses a compact neutral selected-row treatment', () => {
    renderItem(WORKSPACE, true);

    const selectionButton = screen.getByText('paris').closest('button');
    expect(selectionButton).not.toBeNull();
    const row = selectionButton!.parentElement;
    expect(row).toHaveClass('w-full', 'bg-bg-3', 'text-fg-1');
    expect(row).not.toHaveClass('border-accent-border', 'bg-accent-muted');
    expect(row?.className).not.toContain(
      'shadow-[inset_2px_0_0_var(--accent)]',
    );
    expect(selectionButton!).toHaveClass('pl-6', 'pr-2', 'py-1.5');
    expect(selectionButton!).not.toHaveClass('px-2');
    expect(selectionButton!).not.toHaveClass('py-2');
  });

  it('only swaps the lifecycle marker for More while preserving other row indicators', () => {
    renderItem({
      ...WORKSPACE,
      status: 'needs_attention',
      isUnread: true,
      isPinned: true,
    });

    const lifecycle = screen.getByTestId('workspace-status-indicator');
    const trailingSlot = screen.getByTestId(
      'workspace-trailing-status-actions',
    );
    const selectionButton = screen.getByText('paris').closest('button');
    expect(selectionButton).not.toBeNull();
    expect(trailingSlot).toHaveClass('relative');
    expect(trailingSlot).toContainElement(lifecycle);
    expect(selectionButton).not.toContainElement(lifecycle);
    expect(lifecycle).toHaveClass(
      'group-hover:opacity-0',
      'group-focus-within:opacity-0',
    );
    const moreActions = screen.getByTestId('workspace-more-actions');
    expect(trailingSlot).toContainElement(moreActions);
    expect(moreActions).toHaveClass(
      'group-hover:opacity-100',
      'group-focus-within:opacity-100',
    );
    expect(screen.getByTestId('workspace-unread-dot')).not.toHaveClass(
      'group-hover:opacity-0',
      'group-focus-within:opacity-0',
    );
    expect(screen.getByTestId('workspace-pinned-icon')).not.toHaveClass(
      'group-hover:opacity-0',
      'group-focus-within:opacity-0',
    );
  });

  it.each([
    { status: 'needs_attention' as const, label: 'Ready' },
    { status: 'working' as const, label: 'working' },
  ])(
    'keeps More visible and $label hidden while its menu owns focus',
    ({ status }) => {
      renderItem({ ...WORKSPACE, status });

      const lifecycle = screen.getByTestId('workspace-status-indicator');
      const actions = screen.getByRole('button', {
        name: 'More actions for workspace paris',
      });

      fireEvent.click(actions);

      expect(actions).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getAllByRole('menuitem')[0]).toHaveFocus();
      expect(actions).toHaveClass('opacity-100');
      expect(lifecycle).toHaveClass('opacity-0');

      fireEvent.keyDown(document, { key: 'Escape' });

      expect(actions).toHaveAttribute('aria-expanded', 'false');
      expect(actions).not.toHaveClass('opacity-100');
      expect(lifecycle).not.toHaveClass('opacity-0');
    },
  );

  it('keeps running status with the workspace label instead of swapping it with More', () => {
    renderItem({ ...WORKSPACE, status: 'running' });

    const lifecycle = screen.getByTestId('workspace-status-indicator');
    const selectionButton = screen.getByText('paris').closest('button');
    const trailingSlot = screen.getByTestId(
      'workspace-trailing-status-actions',
    );
    expect(selectionButton).not.toBeNull();
    expect(selectionButton).toContainElement(lifecycle);
    expect(trailingSlot).not.toContainElement(lifecycle);
    expect(lifecycle).toHaveClass('h-2.5', 'w-2.5', 'bg-status-running');
    for (const className of [
      'group-hover:opacity-0',
      'group-focus-within:opacity-0',
      'opacity-0',
    ]) {
      expect(lifecycle).not.toHaveClass(className);
    }
  });

  it('opens the existing workspace menu from a hover/focus dots action without selecting', () => {
    const onSelect = vi.fn();
    renderItem(WORKSPACE, false, onSelect);

    expect(screen.queryByTestId('archive-btn')).not.toBeInTheDocument();
    const actions = screen.getByRole('button', {
      name: 'More actions for workspace paris',
    });
    expect(actions).toHaveClass(
      'opacity-0',
      'group-hover:opacity-100',
      'group-focus-within:opacity-100',
    );

    actions.focus();
    expect(actions).toHaveFocus();
    fireEvent.click(actions);

    expect(onSelect).not.toHaveBeenCalled();
    const menu = screen.getByTestId('workspace-context-menu');
    expect(menu).toBeInTheDocument();
    expect(screen.getByTestId('workspace-menu-archive')).toBeInTheDocument();
    expect(screen.getAllByRole('menuitem')[0]).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(
      screen.queryByTestId('workspace-context-menu'),
    ).not.toBeInTheDocument();
    expect(actions).toHaveFocus();
  });

  it('supports standard keyboard navigation across top-level dots-menu actions', () => {
    renderItem();
    const actions = screen.getByRole('button', {
      name: 'More actions for workspace paris',
    });
    fireEvent.click(actions);
    const items = screen.getAllByRole('menuitem');
    expect(items[0]).toHaveFocus();

    fireEvent.keyDown(items[0], { key: 'ArrowDown' });
    expect(items[1]).toHaveFocus();

    fireEvent.keyDown(items[1], { key: 'End' });
    expect(items.at(-1)).toHaveFocus();

    fireEvent.keyDown(items.at(-1)!, { key: 'ArrowUp' });
    expect(items.at(-2)).toHaveFocus();

    fireEvent.keyDown(items.at(-2)!, { key: 'Home' });
    expect(items[0]).toHaveFocus();
  });

  it('keeps arrow and boundary-key navigation inside the status submenu', () => {
    renderItem();
    fireEvent.click(
      screen.getByRole('button', {
        name: 'More actions for workspace paris',
      }),
    );
    fireEvent.click(screen.getByTestId('workspace-menu-status'));
    const statusItems = screen.getAllByRole('menuitemradio');
    statusItems[0].focus();

    fireEvent.keyDown(statusItems[0], { key: 'ArrowDown' });
    expect(statusItems[1]).toHaveFocus();

    fireEvent.keyDown(statusItems[1], { key: 'End' });
    expect(statusItems.at(-1)).toHaveFocus();

    fireEvent.keyDown(statusItems.at(-1)!, { key: 'ArrowUp' });
    expect(statusItems.at(-2)).toHaveFocus();

    fireEvent.keyDown(statusItems.at(-2)!, { key: 'Home' });
    expect(statusItems[0]).toHaveFocus();
    expect(screen.getByTestId('workspace-status-submenu')).toContainElement(
      document.activeElement as HTMLElement | null,
    );
  });

  it('returns focus to the dots trigger after shortcuts and normal menu actions', async () => {
    const invoke = installWorkspaceUpdateApi();
    renderItem();
    const actions = screen.getByRole('button', {
      name: 'More actions for workspace paris',
    });

    fireEvent.click(actions);
    fireEvent.keyDown(document, { key: 'r' });
    expect(
      screen.queryByTestId('workspace-context-menu'),
    ).not.toBeInTheDocument();
    expect(actions).toHaveFocus();
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('workspace:update', {
        id: 'ws-1',
        isUnread: true,
      }),
    );

    fireEvent.click(actions);
    fireEvent.keyDown(document, { key: 'p' });
    expect(
      screen.queryByTestId('workspace-context-menu'),
    ).not.toBeInTheDocument();
    expect(actions).toHaveFocus();
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('workspace:update', {
        id: 'ws-1',
        isPinned: true,
      }),
    );

    fireEvent.click(actions);
    fireEvent.click(screen.getByTestId('workspace-menu-unread'));
    expect(
      screen.queryByTestId('workspace-context-menu'),
    ).not.toBeInTheDocument();
    expect(actions).toHaveFocus();
  });

  it('names the needs-attention status Ready and uses the same blue swatch', () => {
    renderItem();
    fireEvent.contextMenu(screen.getByTestId('workspace-item'));
    fireEvent.click(screen.getByTestId('workspace-menu-status'));

    const ready = screen.getByTestId('workspace-status-needs_attention');
    expect(ready).toHaveTextContent('Ready');
    expect(ready).not.toHaveTextContent('Needs attention');
    expect(ready.querySelector('span')).toHaveClass(
      'h-2.5',
      'w-2.5',
      'bg-accent',
    );
  });

  it.each([
    ['To Do', 'text-jira-gray'],
    ['In Progress', 'text-jira-blue'],
    ['Code Review', 'text-jira-purple'],
    ['Ready For QA', 'text-jira-orange'],
    ['On QA', 'text-jira-teal'],
    ['Needs Attention', 'text-jira-red'],
    ['Done', 'text-jira-green'],
  ])(
    'shows the linked Jira issue icon for status %s',
    async (status, colorClass) => {
      renderItem({
        ...WORKSPACE,
        jiraIssue: {
          site: 'https://example.atlassian.net',
          key: 'W2BT-18107',
          title: 'Share Trip remains in needs attention',
          status,
          url: 'https://example.atlassian.net/browse/W2BT-18107',
          attachedAt: 1,
          refreshedAt: 1,
        },
      });

      expect(
        screen.getByLabelText(`Jira issue W2BT-18107 is ${status}`),
      ).toHaveClass(colorClass);
    },
  );

  it('shows Jira key, state, and title in the issue icon tooltip', async () => {
    renderItem({
      ...WORKSPACE,
      jiraIssue: {
        site: 'https://example.atlassian.net',
        key: 'W2BT-18107',
        title: 'Share Trip remains in needs attention',
        status: 'Code Review',
        url: 'https://example.atlassian.net/browse/W2BT-18107',
        attachedAt: 1,
        refreshedAt: 1,
      },
    });

    fireEvent.pointerMove(screen.getByTestId('workspace-jira-icon'), {
      pointerType: 'mouse',
    });
    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip).toHaveTextContent('W2BT-18107 · Code Review');
    expect(tooltip).toHaveTextContent('Share Trip remains in needs attention');
  });

  it.each([
    ['open', false, 'Pull request #42 is open', 'text-pr-open'],
    ['open', true, 'Pull request #42 is draft', 'text-pr-draft'],
    ['closed', false, 'Pull request #42 is closed', 'text-pr-closed'],
    ['merged', false, 'Pull request #42 is merged', 'text-pr-merged'],
    ['closed', true, 'Pull request #42 is closed', 'text-pr-closed'],
    ['merged', true, 'Pull request #42 is merged', 'text-pr-merged'],
  ])(
    'shows the linked pull request icon for %s (draft: %s)',
    async (state, draft, accessibleName, colorClass) => {
      const invoke = vi.fn((channel: string) =>
        Promise.resolve(
          channel === 'github:getWorkspacePr'
            ? {
                number: 42,
                url: 'https://github.com/acme/repo/pull/42',
                title: 'Improve workspace list',
                draft,
                mergeableState: 'unknown',
                state,
              }
            : undefined,
        ),
      );
      (window as unknown as { api: unknown }).api = {
        invoke,
        on: vi.fn(),
        stream: vi.fn(),
      };

      renderItem({ ...WORKSPACE, prNumber: 42 });

      expect(await screen.findByLabelText(accessibleName)).toHaveClass(
        colorClass,
      );
      expect(invoke).toHaveBeenCalledWith('github:getWorkspacePr', {
        workspaceId: WORKSPACE.id,
      });
    },
  );

  it.each([
    [
      { state: 'open', mergeQueueState: 'awaiting_checks' },
      'Pull request #42 is queued for merge',
      'text-pr-queued',
    ],
    [
      { state: 'queued' },
      'Pull request #42 is queued for merge',
      'text-pr-queued',
    ],
    [
      { state: 'unexpected-api-state' },
      'Pull request #42 has unknown state',
      'text-fg-3',
    ],
  ])(
    'renders a distinct accessible icon for nonstandard PR state %#',
    async (pr, accessibleName, colorClass) => {
      const invoke = vi.fn((channel: string) =>
        Promise.resolve(
          channel === 'github:getWorkspacePr'
            ? {
                number: 42,
                url: 'https://github.com/acme/repo/pull/42',
                title: 'Improve workspace list',
                draft: false,
                mergeableState: 'unknown',
                ...pr,
              }
            : undefined,
        ),
      );
      (window as unknown as { api: unknown }).api = {
        invoke,
        on: vi.fn(),
        stream: vi.fn(),
      };

      renderItem({ ...WORKSPACE, prNumber: 42 });

      expect(await screen.findByLabelText(accessibleName)).toHaveClass(
        colorClass,
      );
    },
  );

  it('uses a distinct icon shape for every pull request state', async () => {
    let response: {
      state: string;
      draft: boolean;
      mergeQueueState?: string;
    } = { state: 'open', draft: false };
    const invoke = vi.fn((channel: string) =>
      Promise.resolve(
        channel === 'github:getWorkspacePr'
          ? {
              number: 42,
              url: 'https://github.com/acme/repo/pull/42',
              title: 'Improve workspace list',
              draft: response.draft,
              mergeableState: 'unknown',
              state: response.state,
              mergeQueueState: response.mergeQueueState,
            }
          : undefined,
      ),
    );
    (window as unknown as { api: unknown }).api = {
      invoke,
      on: vi.fn(),
      stream: vi.fn(),
    };

    const cases = [
      { state: 'open', draft: false },
      { state: 'open', draft: true },
      {
        state: 'open',
        draft: false,
        mergeQueueState: 'awaiting_checks',
      },
      { state: 'closed', draft: false },
      { state: 'merged', draft: false },
      { state: 'unexpected-api-state', draft: false },
    ];
    const iconShapes = new Set<string>();

    for (const testCase of cases) {
      response = testCase;
      const view = renderItem({ ...WORKSPACE, prNumber: 42 });
      const icon = await screen.findByTestId('workspace-pr-icon');
      iconShapes.add(icon.innerHTML);
      view.unmount();
    }

    expect(iconShapes.size).toBe(cases.length);
  });

  it.each([
    [{ state: 'open' }, 'Open'],
    [{ state: 'open', draft: true }, 'Draft'],
    [{ state: 'queued' }, 'Queued for merge'],
    [{ state: 'open', mergeQueueState: 'awaiting_checks' }, 'Queued for merge'],
    [{ state: 'closed', draft: true }, 'Closed'],
    [{ state: 'merged', mergeQueueState: 'awaiting_checks' }, 'Merged'],
    [{ state: 'unexpected-api-state' }, 'Unknown state'],
  ])('shows the matching PR state tooltip on hover: %s', async (pr, label) => {
    const invoke = vi.fn(() =>
      Promise.resolve({
        number: 42,
        url: 'https://github.com/acme/repo/pull/42',
        title: 'Improve workspace list',
        draft: false,
        mergeableState: 'unknown',
        ...pr,
      }),
    );
    (window as unknown as { api: unknown }).api = {
      invoke,
      on: vi.fn(),
      stream: vi.fn(),
    };

    renderItem({ ...WORKSPACE, prNumber: 42 });
    const icon = await screen.findByTestId('workspace-pr-icon');
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    fireEvent.pointerMove(icon, { pointerType: 'mouse' });
    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip).toHaveTextContent(`#42 · ${label}`);
    expect(tooltip).toHaveTextContent('Improve workspace list');
  });

  it('refreshes a mounted row when the live pull request state changes', async () => {
    vi.useFakeTimers();
    let state = 'open';
    const invoke = vi.fn((channel: string) =>
      Promise.resolve(
        channel === 'github:getWorkspacePr'
          ? {
              number: 42,
              url: 'https://github.com/acme/repo/pull/42',
              title: 'Improve workspace list',
              draft: false,
              mergeableState: 'unknown',
              state,
            }
          : undefined,
      ),
    );
    (window as unknown as { api: unknown }).api = {
      invoke,
      on: vi.fn(),
      stream: vi.fn(),
    };

    renderItem({ ...WORKSPACE, prNumber: 42 }, true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(
      screen.getByLabelText('Pull request #42 is open'),
    ).toBeInTheDocument();

    state = 'closed';
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_001);
      // TanStack Query schedules observer notifications after the refetch resolves.
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(invoke.mock.calls.length).toBeGreaterThan(1);
    expect(
      screen.getByLabelText('Pull request #42 is closed'),
    ).toBeInTheDocument();
    vi.useRealTimers();
  });

  it('does not poll live pull request state for an unselected row', async () => {
    vi.useFakeTimers();
    const invoke = vi.fn((channel: string) =>
      Promise.resolve(
        channel === 'github:getWorkspacePr'
          ? {
              number: 42,
              url: 'https://github.com/acme/repo/pull/42',
              title: 'Improve workspace list',
              draft: false,
              mergeableState: 'unknown',
              state: 'open',
            }
          : undefined,
      ),
    );
    (window as unknown as { api: unknown }).api = {
      invoke,
      on: vi.fn(),
      stream: vi.fn(),
    };

    renderItem({ ...WORKSPACE, prNumber: 42 }, false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(
      screen.getByLabelText('Pull request #42 is open'),
    ).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_001);
    });

    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('discovers a pull request from the workspace branch without a stored PR number', async () => {
    const invoke = vi.fn((channel: string) =>
      Promise.resolve(
        channel === 'github:getWorkspacePr'
          ? {
              number: 43,
              url: 'https://github.com/acme/repo/pull/43',
              title: 'Branch-discovered PR',
              draft: false,
              mergeableState: 'clean',
              state: 'open',
            }
          : undefined,
      ),
    );
    (window as unknown as { api: unknown }).api = {
      invoke,
      on: vi.fn(),
      stream: vi.fn(),
    };

    renderItem();

    expect(
      await screen.findByLabelText('Pull request #43 is open'),
    ).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith('github:getWorkspacePr', {
      workspaceId: WORKSPACE.id,
    });
  });

  it('shows background lifecycle progress on the matching workspace row', () => {
    useWorkspaceArchiveStore.setState({
      current: {
        workspaceId: WORKSPACE.id,
        workspaceName: WORKSPACE.name,
        phase: 'Stopping processes…',
        lines: [],
        status: 'running',
        error: null,
      },
    });

    renderItem();

    expect(
      screen.getByTestId('workspace-operation-progress'),
    ).toHaveTextContent('archiving');
    expect(screen.queryByTestId('archive-btn')).not.toBeInTheDocument();
  });

  it('opens on right click and persists unread, pin, and status actions', async () => {
    const invoke = installWorkspaceUpdateApi();
    renderItem();

    fireEvent.contextMenu(screen.getByTestId('workspace-item'), {
      clientX: 40,
      clientY: 60,
    });
    expect(screen.getByTestId('workspace-context-menu')).toBeInTheDocument();
    expect(screen.getByText('Mark as unread')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('workspace-menu-unread'));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('workspace:update', {
        id: 'ws-1',
        isUnread: true,
      }),
    );

    fireEvent.contextMenu(screen.getByTestId('workspace-item'));
    fireEvent.click(screen.getByTestId('workspace-menu-pin'));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('workspace:update', {
        id: 'ws-1',
        isPinned: true,
      }),
    );

    fireEvent.contextMenu(screen.getByTestId('workspace-item'));
    fireEvent.click(screen.getByTestId('workspace-menu-status'));
    fireEvent.click(screen.getByTestId('workspace-status-needs_attention'));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('workspace:update', {
        id: 'ws-1',
        status: 'needs_attention',
      }),
    );
  });

  it('renames from a modal and copies the stable workspace deep link', async () => {
    const invoke = installWorkspaceUpdateApi();
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    renderItem();

    fireEvent.contextMenu(screen.getByTestId('workspace-item'));
    fireEvent.click(screen.getByTestId('workspace-menu-rename'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    const input = screen.getByTestId('workspace-rename-input');
    fireEvent.change(input, { target: { value: 'Fix workspace menu' } });
    expect(
      screen.getByTestId('workspace-rename-branch-checkbox'),
    ).not.toBeChecked();
    fireEvent.click(screen.getByText('Rename'));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('workspace:update', {
        id: 'ws-1',
        name: 'Fix workspace menu',
      }),
    );

    fireEvent.contextMenu(screen.getByTestId('workspace-item'));
    fireEvent.click(screen.getByTestId('workspace-menu-copy-link'));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith('harness://workspace/ws-1'),
    );
  });

  it('can rename the branch while leaving the worktree path unchanged', async () => {
    const invoke = installWorkspaceUpdateApi();
    renderItem();

    fireEvent.contextMenu(screen.getByTestId('workspace-item'));
    fireEvent.click(screen.getByTestId('workspace-menu-rename'));
    const input = screen.getByTestId('workspace-rename-input');
    fireEvent.change(input, {
      target: { value: 'W2BT-21830/prev-stay-room (#42)' },
    });
    expect(
      screen.getByText('agent/paris -> agent/w2bt-21830-prev-stay-room-42'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('workspace-rename-branch-checkbox'));
    fireEvent.click(screen.getByText('Rename'));

    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('workspace:update', {
        id: 'ws-1',
        name: 'W2BT-21830/prev-stay-room (#42)',
        renameBranch: true,
      }),
    );
  });
});

describe('WorkspaceItem archive safety', () => {
  it('keeps Restore as the only archived-row action and restores after confirmation', async () => {
    const invoke = vi.fn(() => Promise.resolve(undefined));
    (window as unknown as { api: unknown }).api = {
      invoke,
      on: vi.fn(),
      stream: vi.fn(),
    };
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderItem({
      ...WORKSPACE,
      status: 'archived',
      archivedAt: 2,
    });

    expect(screen.getByTestId('restore-btn')).toBeInTheDocument();
    const archivedLifecycle = screen.getByTestId('workspace-status-indicator');
    expect(archivedLifecycle).toHaveClass(
      'h-2.5',
      'w-2.5',
      'bg-status-archived',
    );
    expect(
      screen.queryByRole('button', {
        name: 'More actions for workspace paris',
      }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('restore-btn'));

    expect(confirm).toHaveBeenCalledWith(
      'Restore workspace "paris" using its preserved checkout?',
    );
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('workspace:restore', { id: 'ws-1' }),
    );
  });

  it('warns that dirty files will be deleted before archiving', async () => {
    const invoke = vi.fn((channel: string) => {
      if (channel === 'workspace:archivePreview') {
        return Promise.resolve({
          hasUncommittedChanges: true,
          changedFileCount: 2,
          willDeleteWorktree: true,
        });
      }
      return Promise.resolve(undefined);
    });
    (window as unknown as { api: unknown }).api = {
      invoke,
      on: vi.fn(),
      stream: vi.fn(() => Promise.resolve()),
    };
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderItem();

    fireEvent.contextMenu(screen.getByTestId('workspace-item'));
    fireEvent.click(screen.getByTestId('workspace-menu-archive'));

    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(confirm.mock.calls[0][0]).toContain(
      '2 uncommitted files will be permanently deleted',
    );
    await waitFor(() =>
      expect(
        (window as unknown as { api: { stream: ReturnType<typeof vi.fn> } }).api
          .stream,
      ).toHaveBeenCalledWith(
        'workspace:archiveStream',
        { id: 'ws-1' },
        expect.any(Function),
        expect.any(Object),
      ),
    );
  });

  it('explains that dirty files are preserved when deletion is disabled', async () => {
    const invoke = vi.fn((channel: string) =>
      Promise.resolve(
        channel === 'workspace:archivePreview'
          ? {
              hasUncommittedChanges: true,
              changedFileCount: 1,
              willDeleteWorktree: false,
            }
          : undefined,
      ),
    );
    (window as unknown as { api: unknown }).api = {
      invoke,
      on: vi.fn(),
      stream: vi.fn(() => Promise.resolve()),
    };
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderItem();

    fireEvent.contextMenu(screen.getByTestId('workspace-item'));
    fireEvent.click(screen.getByTestId('workspace-menu-archive'));

    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(confirm.mock.calls[0][0]).toContain(
      '1 uncommitted file will remain in the preserved checkout',
    );
    expect(invoke).not.toHaveBeenCalledWith(
      'workspace:archive',
      expect.anything(),
    );
  });
});
