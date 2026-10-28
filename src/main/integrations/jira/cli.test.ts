import { beforeEach, describe, expect, it, vi } from 'vitest';

const { execaMock } = vi.hoisted(() => ({ execaMock: vi.fn() }));

vi.mock('execa', () => ({ execa: execaMock }));
vi.mock('../../process/executable', () => ({
  resolveExecutable: () => 'acli',
}));

import {
  assertJiraProjectKeys,
  commentOnJiraIssue,
  getJiraIssue,
  jiraCliStatus,
  jiraIssueKeyFromInput,
  listJiraIssues,
  transitionJiraIssue,
} from './cli';

const AUTH_OUTPUT = `✓ Authenticated
  Site: example.atlassian.net
  Email: engineer@example.com
  Authentication Type: oauth`;

function queueAuthenticated(): void {
  execaMock
    .mockResolvedValueOnce({
      exitCode: 0,
      stdout: 'acli version 1.3.19-stable',
      stderr: '',
    })
    .mockResolvedValueOnce({ exitCode: 0, stdout: AUTH_OUTPUT, stderr: '' });
}

function issueJson(key = 'TEAM-123'): string {
  return JSON.stringify({
    key,
    fields: {
      summary: 'Fix workspace integration',
      status: { name: 'In Progress' },
    },
  });
}

describe('Jira ACLI boundary', () => {
  beforeEach(() => execaMock.mockReset());

  it('reports a missing executable without leaking a spawn error', async () => {
    execaMock.mockResolvedValueOnce({ code: 'ENOENT', stdout: '', stderr: '' });

    await expect(jiraCliStatus()).resolves.toEqual({
      available: false,
      authenticated: false,
      message: 'Atlassian CLI is not installed.',
    });
  });

  it('parses the active OAuth site, email, and version', async () => {
    queueAuthenticated();

    await expect(jiraCliStatus()).resolves.toEqual({
      available: true,
      authenticated: true,
      site: 'https://example.atlassian.net',
      email: 'engineer@example.com',
      version: 'acli version 1.3.19-stable',
      message: 'Atlassian CLI is authenticated.',
    });
  });

  it('builds picker JQL exclusively from validated project keys', async () => {
    queueAuthenticated();
    execaMock.mockResolvedValueOnce({
      exitCode: 0,
      stdout: `[${issueJson()}]`,
      stderr: '',
    });

    await expect(listJiraIssues(['TEAM', 'DEV2'])).resolves.toEqual([
      {
        key: 'TEAM-123',
        title: 'Fix workspace integration',
        status: 'In Progress',
        site: 'https://example.atlassian.net',
        url: 'https://example.atlassian.net/browse/TEAM-123',
      },
    ]);
    expect(execaMock).toHaveBeenLastCalledWith(
      'acli',
      [
        'jira',
        'workitem',
        'search',
        '--jql',
        'project in (TEAM, DEV2) AND resolution = Unresolved ORDER BY updated DESC',
        '--limit',
        '50',
        '--fields',
        'key,summary,status',
        '--json',
      ],
      expect.objectContaining({ shell: false, timeout: 15_000 }),
    );
  });

  it('rejects project-key syntax that could alter JQL', () => {
    expect(() =>
      assertJiraProjectKeys(['TEAM) OR assignee IS NOT EMPTY']),
    ).toThrow(/project keys/i);
  });

  it('accepts only issue keys or browse URLs on the active site', () => {
    expect(
      jiraIssueKeyFromInput(
        'https://example.atlassian.net/browse/TEAM-123',
        'https://example.atlassian.net',
      ),
    ).toBe('TEAM-123');
    expect(() =>
      jiraIssueKeyFromInput(
        'https://other.atlassian.net/browse/TEAM-123',
        'https://example.atlassian.net',
      ),
    ).toThrow(/active Jira Cloud site/i);
    expect(() =>
      jiraIssueKeyFromInput('TEAM-1 --json', 'https://example.atlassian.net'),
    ).toThrow(/uppercase Jira issue key/i);
  });

  it('views an exact key with a fixed field allowlist', async () => {
    queueAuthenticated();
    execaMock.mockResolvedValueOnce({
      exitCode: 0,
      stdout: issueJson(),
      stderr: '',
    });

    await getJiraIssue('TEAM-123');

    expect(execaMock).toHaveBeenLastCalledWith(
      'acli',
      [
        'jira',
        'workitem',
        'view',
        'TEAM-123',
        '--fields',
        'key,summary,status',
        '--json',
      ],
      expect.objectContaining({ shell: false }),
    );
  });

  it('passes comments and confirmed transitions as single argv values', async () => {
    queueAuthenticated();
    execaMock.mockResolvedValueOnce({ exitCode: 0, stdout: '{}', stderr: '' });
    await commentOnJiraIssue('TEAM-123', 'Ready; $(touch nope)');
    expect(execaMock).toHaveBeenLastCalledWith(
      'acli',
      [
        'jira',
        'workitem',
        'comment',
        'create',
        '--key',
        'TEAM-123',
        '--body',
        'Ready; $(touch nope)',
        '--json',
      ],
      expect.objectContaining({ shell: false }),
    );

    queueAuthenticated();
    execaMock.mockResolvedValueOnce({ exitCode: 0, stdout: '{}', stderr: '' });
    await transitionJiraIssue('TEAM-123', 'Code Review; --yes');
    expect(execaMock).toHaveBeenLastCalledWith(
      'acli',
      [
        'jira',
        'workitem',
        'transition',
        '--key',
        'TEAM-123',
        '--status',
        'Code Review; --yes',
        '--json',
        '--yes',
      ],
      expect.objectContaining({ shell: false }),
    );
  });

  it('sanitizes CLI failures instead of returning Jira output', async () => {
    queueAuthenticated();
    execaMock.mockRejectedValueOnce(
      new Error('timed out with secret@example.com and PRIVATE-123'),
    );

    await expect(getJiraIssue('TEAM-123')).rejects.toMatchObject({
      code: 'integration',
      message: 'Could not load Jira work item',
    });
  });
});
