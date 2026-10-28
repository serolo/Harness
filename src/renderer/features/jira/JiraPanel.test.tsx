import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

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
}

function installApi(
  withIssue = true,
  linkedIssue: typeof issue = issue,
  statusColors?: Array<{
    status: string;
    color:
      'gray' | 'blue' | 'purple' | 'orange' | 'teal' | 'red' | 'green' | 'pink';
  }>,
): ApiStub {
  let current: Workspace = {
    ...workspace,
    jiraIssue: withIssue ? linkedIssue : null,
  };
  const invoke = vi.fn((channel: string, arg?: unknown) => {
    if (channel === 'workspace:get') return Promise.resolve(current);
    if (channel === 'settings:getProject' && statusColors) {
      return Promise.resolve({
        settings: { jira: { projectKeys: [], statusColors } },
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
    on: vi.fn(() => () => {}),
    stream: vi.fn(() => Promise.resolve()),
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
});
