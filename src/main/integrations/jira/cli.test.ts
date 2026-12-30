import { beforeEach, describe, expect, it, vi } from 'vitest';

const { execaMock } = vi.hoisted(() => ({ execaMock: vi.fn() }));

vi.mock('execa', () => ({ execa: execaMock }));
vi.mock('../../process/executable', () => ({
  resolveExecutable: () => 'acli',
}));

import {
  assertJiraCustomFields,
  assertJiraProjectKeys,
  commentOnJiraIssue,
  getJiraIssue,
  getJiraIssueDetails,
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

  it('recommends unresolved issues for the signed-in Jira account without project keys', async () => {
    queueAuthenticated();
    execaMock.mockResolvedValueOnce({
      exitCode: 0,
      stdout: `[${issueJson()}]`,
      stderr: '',
    });
    await expect(listJiraIssues([], true)).resolves.toHaveLength(1);
    expect(execaMock).toHaveBeenLastCalledWith(
      'acli',
      expect.arrayContaining([
        '--jql',
        'assignee = currentUser() AND resolution = Unresolved ORDER BY updated DESC',
      ]),
      expect.objectContaining({ shell: false }),
    );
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

  it('loads bounded rich details using only fixed fields and validated custom IDs', async () => {
    queueAuthenticated();
    execaMock.mockResolvedValueOnce({
      exitCode: 0,
      stdout: JSON.stringify({
        key: 'TEAM-123',
        fields: {
          summary: 'Fix workspace integration',
          status: { name: 'In Progress' },
          issuetype: { name: 'Story' },
          priority: { name: 'High' },
          assignee: {
            displayName: 'Engineer',
            emailAddress: 'must-not-cross@example.com',
            accountId: 'secret-account-id',
          },
          reporter: { displayName: 'Reporter' },
          labels: ['backend'],
          created: '2026-11-01T10:00:00.000Z',
          updated: '2026-11-02T10:00:00.000Z',
          description: {
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [
                  {
                    type: 'text',
                    text: 'Read the design',
                    marks: [
                      {
                        type: 'link',
                        attrs: { href: 'https://example.com/design' },
                      },
                    ],
                  },
                ],
              },
            ],
          },
          environment: null,
          customfield_10482: {
            type: 'doc',
            content: [
              {
                type: 'table',
                content: [
                  {
                    type: 'tableRow',
                    content: [
                      {
                        type: 'tableHeader',
                        content: [
                          {
                            type: 'paragraph',
                            content: [{ type: 'text', text: 'Expected' }],
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        },
      }),
      stderr: '',
    });
    execaMock.mockResolvedValueOnce({
      exitCode: 0,
      stdout: JSON.stringify({
        comments: [
          {
            id: '10001',
            author: {
              displayName: 'QA',
              emailAddress: 'must-not-cross@example.com',
            },
            body: {
              type: 'doc',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'Validated' }],
                },
              ],
            },
            created: '2026-11-03T10:00:00.000Z',
            updated: '2026-11-03T11:00:00.000Z',
          },
        ],
        total: 2,
        isLast: false,
      }),
      stderr: '',
    });

    const details = await getJiraIssueDetails(
      'TEAM-123',
      [
        {
          fieldId: 'customfield_10482',
          label: 'Acceptance Criteria',
          section: 'key-details',
        },
      ],
      'https://example.atlassian.net',
    );

    expect(details).toMatchObject({
      key: 'TEAM-123',
      issueType: 'Story',
      priority: 'High',
      assignee: { displayName: 'Engineer' },
      customFields: [
        {
          fieldId: 'customfield_10482',
          label: 'Acceptance Criteria',
          value: { type: 'richText' },
        },
      ],
      comments: {
        total: 2,
        truncated: true,
        comments: [{ author: { displayName: 'QA' }, edited: true }],
      },
    });
    expect(JSON.stringify(details)).not.toMatch(
      /emailAddress|accountId|secret/,
    );
    expect(execaMock).toHaveBeenNthCalledWith(
      3,
      'acli',
      expect.arrayContaining([
        '--fields',
        expect.stringContaining('customfield_10482'),
      ]),
      expect.objectContaining({ shell: false, maxBuffer: 1_048_576 }),
    );
    expect(execaMock).toHaveBeenNthCalledWith(
      4,
      'acli',
      expect.arrayContaining(['--limit', '50', '--order=-created']),
      expect.objectContaining({ shell: false }),
    );
  });

  it('merges ACLI 1.3 comment-list strings with embedded comment metadata', async () => {
    queueAuthenticated();
    execaMock.mockResolvedValueOnce({
      exitCode: 0,
      stdout: JSON.stringify({
        key: 'TEAM-123',
        fields: {
          summary: 'Fix workspace integration',
          status: { name: 'In Progress' },
          issuetype: { name: 'Story' },
          priority: null,
          assignee: null,
          reporter: null,
          labels: [],
          parent: null,
          created: '2026-11-01T10:00:00.000Z',
          updated: '2026-11-02T10:00:00.000Z',
          description: null,
          environment: null,
          comment: {
            comments: [
              {
                id: '10001',
                author: {
                  displayName: 'QA Engineer',
                  emailAddress: 'must-not-cross@example.com',
                  accountId: 'must-not-cross',
                },
                body: {
                  type: 'doc',
                  version: 1,
                  content: [
                    {
                      type: 'paragraph',
                      content: [{ type: 'text', text: 'Embedded body' }],
                    },
                  ],
                },
                created: '2026-11-03T10:00:00.000Z',
                updated: '2026-11-03T11:00:00.000Z',
              },
            ],
            total: 1,
          },
        },
      }),
      stderr: '',
    });
    execaMock.mockResolvedValueOnce({
      exitCode: 0,
      stdout: JSON.stringify({
        comments: [
          {
            id: '10001',
            author: 'QA Engineer',
            body: 'Plain ACLI comment body',
            visibility: 'Public',
          },
          {
            id: '10002',
            author: 'must-not-cross@example.com',
            body: 'Compact comment without embedded metadata',
            created: '2026-11-04T10:00:00.000Z',
            updated: '2026-11-04T10:00:00.000Z',
          },
        ],
        total: 2,
        isLast: true,
      }),
      stderr: '',
    });

    const details = await getJiraIssueDetails(
      'TEAM-123',
      [],
      'https://example.atlassian.net',
    );

    expect(details.comments).toEqual({
      comments: [
        {
          id: '10001',
          author: { displayName: 'QA Engineer' },
          body: {
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [{ type: 'text', text: 'Embedded body' }],
              },
            ],
          },
          createdAt: '2026-11-03T10:00:00.000Z',
          updatedAt: '2026-11-03T11:00:00.000Z',
          edited: true,
          visibility: 'Public',
        },
        {
          id: '10002',
          author: { displayName: 'Jira user' },
          body: {
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [
                  {
                    type: 'text',
                    text: 'Compact comment without embedded metadata',
                  },
                ],
              },
            ],
          },
          createdAt: '2026-11-04T10:00:00.000Z',
          updatedAt: '2026-11-04T10:00:00.000Z',
          edited: false,
        },
      ],
      total: 2,
      truncated: false,
    });
    expect(JSON.stringify(details)).not.toMatch(
      /emailAddress|accountId|must-not-cross/,
    );
  });

  it('rejects a site switch immediately before issuing detail commands', async () => {
    execaMock
      .mockResolvedValueOnce({
        exitCode: 0,
        stdout: 'acli version 1.3.19-stable',
        stderr: '',
      })
      .mockResolvedValueOnce({
        exitCode: 0,
        stdout: AUTH_OUTPUT.replace(
          'example.atlassian.net',
          'other.atlassian.net',
        ),
        stderr: '',
      });

    await expect(
      getJiraIssueDetails('TEAM-123', [], 'https://example.atlassian.net'),
    ).rejects.toMatchObject({ code: 'integration' });
    expect(execaMock).toHaveBeenCalledTimes(2);
  });

  it('omits comments without authoritative timestamps and marks the page truncated', async () => {
    queueAuthenticated();
    execaMock.mockResolvedValueOnce({
      exitCode: 0,
      stdout: JSON.stringify({
        key: 'TEAM-123',
        fields: {
          summary: 'Fix workspace integration',
          status: { name: 'In Progress' },
          issuetype: { name: 'Story' },
          assignee: null,
          reporter: null,
          labels: [],
          created: '2026-11-01T10:00:00.000Z',
          updated: '2026-11-02T10:00:00.000Z',
          description: null,
          environment: null,
          comment: { comments: [] },
        },
      }),
      stderr: '',
    });
    execaMock.mockResolvedValueOnce({
      exitCode: 0,
      stdout: JSON.stringify({
        comments: [
          {
            id: '10001',
            author: { displayName: 'Engineer' },
            body: {
              type: 'doc',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'No timestamp' }],
                },
              ],
            },
          },
        ],
        total: 1,
        isLast: true,
      }),
      stderr: '',
    });

    const details = await getJiraIssueDetails(
      'TEAM-123',
      [],
      'https://example.atlassian.net',
    );
    expect(details.comments).toEqual({
      comments: [],
      total: 1,
      truncated: true,
    });
  });

  it('rejects custom field selectors before invoking ACLI', () => {
    expect(() =>
      assertJiraCustomFields([
        {
          fieldId: '--json',
          label: 'Unsafe',
          section: 'details',
        },
      ] as never),
    ).toThrow(/invalid Jira custom field/i);
    expect(() =>
      assertJiraCustomFields(
        Array.from({ length: 41 }, (_, index) => ({
          fieldId: `customfield_${index + 1}`,
          label: `Field ${index + 1}`,
          section: 'details' as const,
        })),
      ),
    ).toThrow(/at most 40/i);
    expect(execaMock).not.toHaveBeenCalled();
  });

  it('rejects over-deep ADF with a content-free integration error', async () => {
    let nested: unknown = { type: 'text', text: 'PRIVATE-CONTENT' };
    for (let depth = 0; depth < 22; depth += 1) {
      nested = { type: 'paragraph', content: [nested] };
    }
    queueAuthenticated();
    execaMock.mockResolvedValueOnce({
      exitCode: 0,
      stdout: JSON.stringify({
        key: 'TEAM-123',
        fields: {
          summary: 'Fix workspace integration',
          status: { name: 'In Progress' },
          issuetype: { name: 'Story' },
          labels: [],
          created: '2026-11-01T10:00:00.000Z',
          updated: '2026-11-02T10:00:00.000Z',
          description: { type: 'doc', content: [nested] },
          comment: { comments: [] },
        },
      }),
      stderr: '',
    });
    execaMock.mockResolvedValueOnce({
      exitCode: 0,
      stdout: JSON.stringify({ comments: [], total: 0, isLast: true }),
      stderr: '',
    });

    const load = getJiraIssueDetails(
      'TEAM-123',
      [],
      'https://example.atlassian.net',
    );
    await expect(load).rejects.toMatchObject({
      code: 'integration',
      message: 'Atlassian CLI returned invalid Jira data',
    });
    await expect(load).rejects.not.toThrow(/PRIVATE-CONTENT/);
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

it('classifies Jira readiness before looking up an issue', async () => {
  execaMock
    .mockReset()
    .mockResolvedValueOnce({ code: 'ENOENT', stdout: '', stderr: '' });
  await expect(getJiraIssue('TEAM-123')).rejects.toMatchObject({
    details: { reason: 'jira_cli_missing' },
  });
  execaMock
    .mockResolvedValueOnce({ exitCode: 0, stdout: '1', stderr: '' })
    .mockResolvedValueOnce({
      exitCode: 1,
      stdout: '',
      stderr: 'private details',
    });
  await expect(getJiraIssue('TEAM-123')).rejects.toMatchObject({
    details: { reason: 'jira_auth_required' },
  });
  expect(execaMock).toHaveBeenCalledTimes(3);
});
