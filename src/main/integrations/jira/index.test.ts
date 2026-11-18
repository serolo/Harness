import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  status: vi.fn(),
  logout: vi.fn(),
  list: vi.fn(),
  get: vi.fn(),
  details: vi.fn(),
  comment: vi.fn(),
  transition: vi.fn(),
}));

vi.mock('./cli', () => ({
  jiraCliStatus: mocks.status,
  jiraCliLogout: mocks.logout,
  listJiraIssues: mocks.list,
  getJiraIssue: mocks.get,
  getJiraIssueDetails: mocks.details,
  commentOnJiraIssue: mocks.comment,
  transitionJiraIssue: mocks.transition,
}));

import type { Workspace } from '@shared/models';
import { JiraCliService } from './index';

const cached = {
  site: 'https://example.atlassian.net',
  key: 'TEAM-123',
  title: 'Cached title',
  status: 'To Do',
  url: 'https://example.atlassian.net/browse/TEAM-123',
  attachedAt: 10,
  refreshedAt: 20,
};

function workspace(jiraIssue: Workspace['jiraIssue'] = cached): Workspace {
  return {
    id: 'workspace-1',
    projectId: 'project-1',
    name: 'demo',
    branch: 'agent/demo',
    baseBranch: 'main',
    worktreePath: '/tmp/demo',
    status: 'idle',
    sourceKind: 'jira_issue',
    sourceRef: 'TEAM-123',
    harness: 'codex',
    port: null,
    createdAt: 1,
    archivedAt: null,
    prNumber: null,
    jiraIssue,
  };
}

function setup(initial = workspace()) {
  let current = initial;
  const repo = {
    getById: vi.fn(async () => current),
    update: vi.fn(
      async (_id: string, patch: { jiraIssue?: Workspace['jiraIssue'] }) => {
        current = { ...current, ...patch };
        return current;
      },
    ),
  };
  return {
    repo,
    service: new JiraCliService({
      workspaces: repo as never,
      now: () => 100_000,
    }),
    current: () => current,
  };
}

describe('JiraCliService workspace association', () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    mocks.status.mockResolvedValue({
      available: true,
      authenticated: true,
      site: cached.site,
    });
    mocks.get.mockResolvedValue({
      ...cached,
      title: 'Fresh title',
      status: 'In Progress',
    });
    mocks.comment.mockResolvedValue(undefined);
    mocks.transition.mockResolvedValue(undefined);
    mocks.details.mockResolvedValue({ key: 'TEAM-123' });
  });

  it('attaches and detaches atomically without changing creation provenance', async () => {
    const { service, current } = setup(workspace(null));
    await service.attach('workspace-1', 'TEAM-123');
    expect(current()).toMatchObject({
      sourceKind: 'jira_issue',
      sourceRef: 'TEAM-123',
      jiraIssue: {
        key: 'TEAM-123',
        title: 'Fresh title',
        attachedAt: 100_000,
        refreshedAt: 100_000,
      },
    });

    await service.detach('workspace-1');
    expect(current()).toMatchObject({
      sourceKind: 'jira_issue',
      sourceRef: 'TEAM-123',
      jiraIssue: null,
    });
  });

  it('resolves comment and transition targets only from persistence', async () => {
    const { service } = setup();
    await service.comment('workspace-1', 'Ready for review');
    expect(mocks.comment).toHaveBeenCalledWith('TEAM-123', 'Ready for review');

    await service.transition('workspace-1', 'Done');
    expect(mocks.transition).toHaveBeenCalledWith('TEAM-123', 'Done');
  });

  it('disables writes when ACLI is active on another site', async () => {
    mocks.status.mockResolvedValueOnce({
      available: true,
      authenticated: true,
      site: 'https://other.atlassian.net',
    });
    const { service } = setup();

    await expect(
      service.comment('workspace-1', 'Must not send'),
    ).rejects.toMatchObject({ code: 'integration' });
    expect(mocks.comment).not.toHaveBeenCalled();
  });

  it('loads non-persisted details for the persisted issue and active site', async () => {
    const { service, repo } = setup();
    const customFields = [
      {
        fieldId: 'customfield_10482',
        label: 'Acceptance Criteria',
        section: 'key-details' as const,
      },
    ];

    await expect(service.details('workspace-1', customFields)).resolves.toEqual(
      { key: 'TEAM-123' },
    );
    expect(mocks.details).toHaveBeenCalledWith(
      'TEAM-123',
      customFields,
      cached.site,
    );
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('blocks detail reads when ACLI is active on another site', async () => {
    mocks.details.mockRejectedValueOnce({
      code: 'integration',
      message: 'Switch Atlassian CLI back to the attached site',
    });
    const { service } = setup();

    await expect(service.details('workspace-1', [])).rejects.toMatchObject({
      code: 'integration',
    });
    expect(mocks.details).toHaveBeenCalledWith('TEAM-123', [], cached.site);
  });

  it('returns stale cached metadata when background refresh fails', async () => {
    mocks.status.mockRejectedValueOnce(new Error('offline'));
    const { service } = setup();

    await expect(service.issueForTurn(workspace())).resolves.toEqual(cached);
  });
});
