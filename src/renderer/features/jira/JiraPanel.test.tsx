import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';

import type { JiraIssueDetails, JiraIssueSummary } from '@shared/jira';
import type { Workspace } from '@shared/models';
import { JiraPanel } from './JiraPanel';

const issue = {
  key: 'TEAM-123',
  title: 'Fix workspace integration',
  status: 'In Progress',
  site: 'https://example.atlassian.net',
  url: 'https://example.atlassian.net/browse/TEAM-123',
  attachedAt: 1,
  refreshedAt: 2,
};

const details: JiraIssueDetails = {
  ...issue,
  issueType: 'Story',
  priority: 'Medium',
  assignee: { displayName: 'Ada Lovelace' },
  reporter: { displayName: 'Grace Hopper' },
  labels: ['desktop'],
  createdAt: '2026-11-10T12:00:00.000Z',
  updatedAt: '2026-11-11T12:00:00.000Z',
  description: {
    type: 'doc' as const,
    content: [
      {
        type: 'paragraph' as const,
        content: [{ type: 'text' as const, text: 'Rich Jira description' }],
      },
    ],
  },
  customFields: [],
  comments: { comments: [], total: 0, truncated: false },
};

const workspace = {
  id: 'ws-1',
  projectId: 'project-1',
  name: 'demo',
  branch: 'agent/demo',
  baseBranch: 'main',
  worktreePath: '/tmp/demo',
  status: 'idle',
  sourceKind: null,
  sourceRef: null,
  harness: 'codex',
  port: null,
  createdAt: 1,
  archivedAt: null,
  prNumber: null,
  jiraIssue: issue,
} satisfies Workspace;

interface ApiStub {
  invoke: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  stream: ReturnType<typeof vi.fn>;
  emitWorkspaceUpdated?: (workspace: Workspace) => void;
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

function installApi(
  withIssue = true,
  linkedIssue: typeof issue = issue,
  statusColors?: Array<{
    status: string;
    color:
      'gray' | 'blue' | 'purple' | 'orange' | 'teal' | 'red' | 'green' | 'pink';
  }>,
  detailPayload: JiraIssueDetails = details,
): ApiStub {
  let workspaceUpdated:
    ((payload: { workspace: Workspace }) => void) | undefined;
  let current: Workspace = {
    ...workspace,
    jiraIssue: withIssue ? linkedIssue : null,
  };
  const invoke = vi.fn((channel: string, arg?: unknown) => {
    if (channel === 'workspace:get') return Promise.resolve(current);
    if (channel === 'settings:getProject' && statusColors) {
      return Promise.resolve({
        settings: { jira: { projectKeys: [], statusColors, customFields: [] } },
      });
    }
    if (channel === 'jira:getDetails') {
      const activeIssue = current.jiraIssue ?? linkedIssue;
      return Promise.resolve({
        ...detailPayload,
        ...activeIssue,
        ...(activeIssue.key === linkedIssue.key
          ? {}
          : {
              description: {
                type: 'doc' as const,
                content: [
                  {
                    type: 'paragraph' as const,
                    content: [
                      {
                        type: 'text' as const,
                        text: 'Replacement issue details',
                      },
                    ],
                  },
                ],
              },
            }),
      });
    }
    if (channel === 'jira:listIssues') {
      return Promise.resolve([{ ...linkedIssue }]);
    }
    if (channel === 'jira:attach') {
      current = { ...current, jiraIssue: linkedIssue };
      return Promise.resolve(linkedIssue);
    }
    if (channel === 'jira:detach') {
      current = { ...current, jiraIssue: null };
      return Promise.resolve(undefined);
    }
    if (
      channel === 'jira:comment' ||
      channel === 'jira:transition' ||
      channel === 'jira:refresh'
    ) {
      return Promise.resolve(linkedIssue);
    }
    if (channel === 'jira:openIssue') return Promise.resolve(undefined);
    return Promise.reject(new Error(`unexpected ${channel}: ${String(arg)}`));
  });
  const api = {
    invoke,
    on: vi.fn(
      (
        event: string,
        callback: (payload: { workspace: Workspace }) => void,
      ) => {
        if (event === 'workspace:updated') workspaceUpdated = callback;
        return () => {
          workspaceUpdated = undefined;
        };
      },
    ),
    stream: vi.fn(() => Promise.resolve()),
    emitWorkspaceUpdated: (next: Workspace) => {
      current = next;
      workspaceUpdated?.({ workspace: next });
    },
  };
  (window as unknown as { api: ApiStub }).api = api;
  return api;
}

beforeEach(() => installApi());

afterEach(() => {
  vi.restoreAllMocks();
  delete (window as unknown as { api?: unknown }).api;
});

describe('JiraPanel', () => {
  it.each([
    ['Ready For QA', 'orange'],
    ['On QA', 'teal'],
  ])(
    'uses the configured Jira color in the issue description for %s',
    async (status, color) => {
      installApi(true, { ...issue, status });
      render(<JiraPanel workspaceId="ws-1" projectId="project-1" />);

      expect(await screen.findByTestId('jira-issue-card')).toHaveClass(
        `border-jira-${color}/40`,
        `bg-jira-${color}-muted`,
      );
      expect(screen.getByTestId('jira-issue-status')).toHaveClass(
        `bg-jira-${color}-muted`,
        `text-jira-${color}`,
      );
    },
  );

  it('uses a custom repository mapping for a project-specific status', async () => {
    installApi(true, { ...issue, status: 'UX Review' }, [
      { status: 'UX Review', color: 'pink' },
    ]);
    render(<JiraPanel workspaceId="ws-1" projectId="project-custom" />);

    const card = await screen.findByTestId('jira-issue-card');
    await waitFor(() => {
      expect(card).toHaveClass('border-jira-pink/40', 'bg-jira-pink-muted');
      expect(screen.getByTestId('jira-issue-status')).toHaveClass(
        'bg-jira-pink-muted',
        'text-jira-pink',
      );
    });
  });

  it('requires explicit submit for comments and confirmation for transitions', async () => {
    const api = installApi();
    render(<JiraPanel workspaceId="ws-1" projectId="project-1" />);
    expect(await screen.findByText('TEAM-123')).toBeInTheDocument();

    fireEvent.change(screen.getByTestId('jira-comment-input'), {
      target: { value: 'Ready for review' },
    });
    fireEvent.click(screen.getByTestId('jira-comment-submit'));
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('jira:comment', {
        workspaceId: 'ws-1',
        body: 'Ready for review',
      }),
    );
    await waitFor(() =>
      expect(
        api.invoke.mock.calls.filter(([channel]) =>
          Object.is(channel, 'jira:getDetails'),
        ),
      ).toHaveLength(2),
    );

    fireEvent.change(screen.getByTestId('jira-transition-status'), {
      target: { value: 'Done' },
    });
    fireEvent.click(screen.getByTestId('jira-transition-request'));
    expect(api.invoke).not.toHaveBeenCalledWith(
      'jira:transition',
      expect.anything(),
    );
    fireEvent.click(screen.getByTestId('jira-transition-confirm'));
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('jira:transition', {
        workspaceId: 'ws-1',
        targetStatus: 'Done',
      }),
    );
    await waitFor(() =>
      expect(
        api.invoke.mock.calls.filter(([channel]) =>
          Object.is(channel, 'jira:getDetails'),
        ),
      ).toHaveLength(3),
    );
  });

  it('attaches an exact issue key to an unassociated workspace', async () => {
    const api = installApi(false);
    render(<JiraPanel workspaceId="ws-1" projectId="project-1" />);
    expect(
      await screen.findByText(
        'No Jira work item is attached to this workspace.',
      ),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByTestId('jira-attach-input'), {
      target: { value: 'TEAM-123' },
    });
    fireEvent.click(screen.getByTestId('jira-attach-submit'));

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('jira:attach', {
        workspaceId: 'ws-1',
        issueKeyOrUrl: 'TEAM-123',
      }),
    );
  });

  it('attaches a selected recent issue and loads its details', async () => {
    const api = installApi(false);
    render(<JiraPanel workspaceId="ws-1" projectId="project-1" />);

    expect(
      await screen.findByText(
        'No Jira work item is attached to this workspace.',
      ),
    ).toBeInTheDocument();
    fireEvent.click(await screen.findByTestId('jira-recent-item'));

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('jira:attach', {
        workspaceId: 'ws-1',
        issueKeyOrUrl: 'TEAM-123',
      }),
    );
    expect(await screen.findByTestId('jira-issue-card')).toHaveTextContent(
      'TEAM-123',
    );
    expect(await screen.findByText('Rich Jira description')).toBeVisible();
    expect(screen.getByTestId('jira-attach-input')).toHaveValue('');
  });

  it('detaches the attached issue and clears its details', async () => {
    const api = installApi();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<JiraPanel workspaceId="ws-1" projectId="project-1" />);

    expect(await screen.findByText('Rich Jira description')).toBeVisible();
    fireEvent.click(screen.getByTestId('jira-detach'));

    expect(confirm).toHaveBeenCalledWith(
      'Detach TEAM-123 from this workspace?',
    );
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('jira:detach', {
        workspaceId: 'ws-1',
      }),
    );
    expect(
      await screen.findByText(
        'No Jira work item is attached to this workspace.',
      ),
    ).toBeVisible();
    expect(screen.queryByText('Rich Jira description')).toBeNull();
    expect(screen.queryByTestId('jira-comment-input')).toBeNull();
  });

  it('opens the attached issue through the Jira IPC boundary', async () => {
    const api = installApi();
    render(<JiraPanel workspaceId="ws-1" projectId="project-1" />);

    fireEvent.click(await screen.findByTestId('jira-open'));

    expect(api.invoke).toHaveBeenCalledWith('jira:openIssue', {
      workspaceId: 'ws-1',
    });
  });

  it('renders rich details, configured fields, and bounded comment activity', async () => {
    installApi(true, issue, undefined, {
      ...details,
      customFields: [
        {
          fieldId: 'customfield_10482',
          label: 'Acceptance Criteria',
          section: 'key-details',
          value: { type: 'text', text: 'Traveller reminder is rescheduled' },
        },
        {
          fieldId: 'customfield_10016',
          label: 'Story Points',
          section: 'details',
          value: { type: 'number', value: 3 },
        },
      ],
      comments: {
        comments: [
          {
            id: 'comment-1',
            author: { displayName: 'Venu Example' },
            createdAt: '2026-11-10T12:00:00.000Z',
            updatedAt: '2026-11-10T13:00:00.000Z',
            edited: true,
            body: {
              type: 'doc',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'QA validation checks' }],
                },
              ],
            },
          },
        ],
        total: 51,
        truncated: true,
      },
    });
    render(<JiraPanel workspaceId="ws-1" projectId="project-1" />);

    expect(
      await screen.findByText('Rich Jira description'),
    ).toBeInTheDocument();
    expect(screen.getByText('Acceptance Criteria')).toBeInTheDocument();
    expect(
      screen.getByText('Traveller reminder is rescheduled'),
    ).toBeInTheDocument();
    expect(screen.getByText('Story Points')).toBeInTheDocument();
    expect(screen.getByText('Venu Example')).toBeInTheDocument();
    expect(screen.getByText('QA validation checks')).toBeInTheDocument();
    expect(
      screen.getByText(/Open in Jira to see earlier comments/),
    ).toBeInTheDocument();
  });

  it('clears stale details and drafts before loading an externally replaced issue', async () => {
    const api = installApi();
    render(<JiraPanel workspaceId="ws-1" projectId="project-1" />);
    expect(
      await screen.findByText('Rich Jira description'),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('jira-comment-input'), {
      target: { value: 'Do not carry me across issues' },
    });

    const replacement = {
      ...workspace,
      jiraIssue: {
        ...issue,
        key: 'TEAM-456',
        title: 'Replacement issue',
        url: 'https://example.atlassian.net/browse/TEAM-456',
      },
    } satisfies Workspace;
    act(() => api.emitWorkspaceUpdated?.(replacement));

    expect(screen.queryByText('Rich Jira description')).toBeNull();
    expect(
      await screen.findByText('Replacement issue details'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('jira-comment-input')).toHaveValue('');
  });

  it('clears a details error after a successful retry', async () => {
    const api = installApi();
    render(<JiraPanel workspaceId="ws-1" projectId="project-1" />);
    expect(
      await screen.findByText('Rich Jira description'),
    ).toBeInTheDocument();

    const originalInvoke = api.invoke.getMockImplementation();
    let rejectNextDetails = true;
    api.invoke.mockImplementation((channel: string, arg?: unknown) => {
      if (channel === 'jira:getDetails' && rejectNextDetails) {
        rejectNextDetails = false;
        return Promise.reject(new Error('Details temporarily unavailable'));
      }
      return originalInvoke?.(channel, arg);
    });
    fireEvent.click(screen.getByTestId('jira-refresh'));

    expect(
      await screen.findByText('Details temporarily unavailable'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() =>
      expect(screen.queryByText('Details temporarily unavailable')).toBeNull(),
    );
    expect(screen.getByText('Rich Jira description')).toBeInTheDocument();
  });

  it('ignores late workspace and detail responses after switching workspaces', async () => {
    const firstWorkspace = deferred<Workspace>();
    const firstDetails = deferred<JiraIssueDetails>();
    const secondIssue = {
      ...issue,
      key: 'TEAM-456',
      title: 'Second workspace issue',
      url: 'https://example.atlassian.net/browse/TEAM-456',
    };
    const secondWorkspace: Workspace = {
      ...workspace,
      id: 'ws-2',
      name: 'second',
      jiraIssue: secondIssue,
    };
    const secondDetails: JiraIssueDetails = {
      ...details,
      ...secondIssue,
      description: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'Second workspace details' }],
          },
        ],
      },
    };
    const invoke = vi.fn((channel: string, arg?: unknown) => {
      const request = arg as { id?: string; workspaceId?: string } | undefined;
      if (channel === 'workspace:get' && request?.id === 'ws-1') {
        return firstWorkspace.promise;
      }
      if (channel === 'workspace:get' && request?.id === 'ws-2') {
        return Promise.resolve(secondWorkspace);
      }
      if (channel === 'jira:getDetails' && request?.workspaceId === 'ws-1') {
        return firstDetails.promise;
      }
      if (channel === 'jira:getDetails' && request?.workspaceId === 'ws-2') {
        return Promise.resolve(secondDetails);
      }
      if (channel === 'jira:listIssues') return Promise.resolve([]);
      return Promise.reject(new Error(`unexpected ${channel}`));
    });
    (window as unknown as { api: ApiStub }).api = {
      invoke,
      on: vi.fn(() => () => {}),
      stream: vi.fn(() => Promise.resolve()),
    };

    const view = render(<JiraPanel workspaceId="ws-1" projectId="project-1" />);
    view.rerender(<JiraPanel workspaceId="ws-2" projectId="project-1" />);

    expect(await screen.findByText('Second workspace details')).toBeVisible();
    firstWorkspace.resolve(workspace);
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('jira:getDetails', {
        workspaceId: 'ws-1',
      }),
    );
    firstDetails.resolve(details);

    await waitFor(() => {
      expect(screen.getByText('TEAM-456')).toBeVisible();
      expect(screen.getByText('Second workspace details')).toBeVisible();
      expect(screen.queryByText('Rich Jira description')).toBeNull();
    });
  });

  it('ignores a mutation that settles after switching workspaces', async () => {
    const commentResult = deferred<unknown>();
    const secondIssue = {
      ...issue,
      key: 'TEAM-456',
      title: 'Second workspace issue',
      url: 'https://example.atlassian.net/browse/TEAM-456',
    };
    const secondWorkspace: Workspace = {
      ...workspace,
      id: 'ws-2',
      name: 'second',
      jiraIssue: secondIssue,
    };
    const invoke = vi.fn((channel: string, arg?: unknown) => {
      const request = arg as { id?: string; workspaceId?: string } | undefined;
      if (channel === 'workspace:get') {
        return Promise.resolve(
          request?.id === 'ws-2' ? secondWorkspace : workspace,
        );
      }
      if (channel === 'jira:getDetails') {
        return Promise.resolve({
          ...details,
          ...(request?.workspaceId === 'ws-2' ? secondIssue : issue),
          description: {
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [
                  {
                    type: 'text',
                    text:
                      request?.workspaceId === 'ws-2'
                        ? 'Second details'
                        : 'First details',
                  },
                ],
              },
            ],
          },
        });
      }
      if (channel === 'jira:listIssues') return Promise.resolve([]);
      if (channel === 'jira:comment') return commentResult.promise;
      return Promise.reject(new Error(`unexpected ${channel}`));
    });
    (window as unknown as { api: ApiStub }).api = {
      invoke,
      on: vi.fn(() => () => {}),
      stream: vi.fn(() => Promise.resolve()),
    };

    const view = render(<JiraPanel workspaceId="ws-1" projectId="project-1" />);
    expect(await screen.findByText('First details')).toBeVisible();
    fireEvent.change(screen.getByTestId('jira-comment-input'), {
      target: { value: 'Comment for A' },
    });
    fireEvent.click(screen.getByTestId('jira-comment-submit'));
    view.rerender(<JiraPanel workspaceId="ws-2" projectId="project-1" />);
    expect(await screen.findByText('Second details')).toBeVisible();

    await act(async () => commentResult.resolve(undefined));
    await waitFor(() => expect(screen.getByText('TEAM-456')).toBeVisible());
    expect(screen.getByText('Second details')).toBeVisible();
    expect(screen.queryByText('First details')).toBeNull();
    expect(
      invoke.mock.calls.filter(
        ([channel, arg]) =>
          channel === 'workspace:get' &&
          (arg as { id?: string } | undefined)?.id === 'ws-1',
      ),
    ).toHaveLength(1);
  });

  it('scopes recent issues to the active project and clears them for no project', async () => {
    const firstProjectIssues = deferred<JiraIssueSummary[]>();
    const projectBIssue = { ...issue, key: 'B-2', title: 'Project B issue' };
    const projectAIssue = { ...issue, key: 'A-1', title: 'Project A issue' };
    const invoke = vi.fn((channel: string, arg?: unknown) => {
      if (channel === 'workspace:get') {
        return Promise.resolve({ ...workspace, jiraIssue: null });
      }
      if (channel === 'jira:listIssues') {
        return (arg as { projectId: string }).projectId === 'project-a'
          ? firstProjectIssues.promise
          : Promise.resolve([projectBIssue]);
      }
      return Promise.reject(new Error(`unexpected ${channel}`));
    });
    (window as unknown as { api: ApiStub }).api = {
      invoke,
      on: vi.fn(() => () => {}),
      stream: vi.fn(() => Promise.resolve()),
    };

    const view = render(<JiraPanel workspaceId="ws-1" projectId="project-a" />);
    view.rerender(<JiraPanel workspaceId="ws-1" projectId="project-b" />);
    expect(await screen.findByText('Project B issue')).toBeVisible();
    await act(async () => firstProjectIssues.resolve([projectAIssue]));
    expect(screen.queryByText('Project A issue')).toBeNull();

    view.rerender(<JiraPanel workspaceId="ws-1" projectId={null} />);
    await waitFor(() =>
      expect(screen.queryByText('Project B issue')).toBeNull(),
    );
  });
});
