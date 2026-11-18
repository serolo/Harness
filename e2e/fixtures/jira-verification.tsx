import { createRoot } from 'react-dom/client';

import type { JiraIssueDetails } from '@shared/jira';
import type { Workspace } from '@shared/models';
import { JiraPanel } from '@renderer/features/jira/JiraPanel';
import '@renderer/index.css';

const issue = {
  key: 'W2BT-23898',
  title: '[BE] T1.V4 Reminders – Edit/Resend Flow',
  status: 'In Progress',
  site: 'https://example.atlassian.net',
  url: 'https://example.atlassian.net/browse/W2BT-23898',
  attachedAt: 1_794_336_000_000,
  refreshedAt: 1_794_336_600_000,
};

const workspace = {
  id: 'jira-verification-workspace',
  projectId: 'jira-verification-project',
  name: 'jira-web-parity',
  branch: 'agent/jira-web-parity',
  baseBranch: 'main',
  worktreePath: '/tmp/jira-web-parity',
  status: 'idle',
  sourceKind: null,
  sourceRef: null,
  harness: 'codex',
  port: null,
  createdAt: 1_794_336_000_000,
  archivedAt: null,
  prNumber: null,
  jiraIssue: issue,
} satisfies Workspace;

const details: JiraIssueDetails = {
  ...issue,
  issueType: 'Story',
  priority: 'Medium',
  assignee: { displayName: 'Sebastian Romero' },
  reporter: { displayName: 'Anna Elter' },
  labels: ['automation-ac-ready', 'not-for-qa'],
  parent: { key: 'W2BT-20766', title: 'Traveller reminders' },
  createdAt: '2026-11-10T12:00:00.000Z',
  updatedAt: '2026-11-17T18:00:00.000Z',
  description: {
    type: 'doc',
    content: [
      {
        type: 'heading',
        level: 3,
        content: [{ type: 'text', text: 'Context' }],
      },
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'Reminder settings are editable per traveller from Edit Invite. Editing or resending one traveller restarts only that traveller’s reminders.',
          },
        ],
      },
      {
        type: 'heading',
        level: 3,
        content: [{ type: 'text', text: 'What to build' }],
      },
      {
        type: 'bulletList',
        content: [
          {
            type: 'listItem',
            content: [
              {
                type: 'paragraph',
                content: [
                  {
                    type: 'text',
                    text: 'Update reminder settings using the same object shape as create.',
                  },
                ],
              },
            ],
          },
          {
            type: 'listItem',
            content: [
              {
                type: 'paragraph',
                content: [
                  {
                    type: 'text',
                    text: 'Reset the anchor date and recompute the next reminder.',
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
  customFields: [
    {
      fieldId: 'customfield_10482',
      label: 'Acceptance Criteria',
      section: 'key-details',
      value: {
        type: 'richText',
        document: {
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
                          content: [{ type: 'text', text: 'Scenario' }],
                        },
                      ],
                    },
                    {
                      type: 'tableHeader',
                      content: [
                        {
                          type: 'paragraph',
                          content: [{ type: 'text', text: 'Expected result' }],
                        },
                      ],
                    },
                  ],
                },
                {
                  type: 'tableRow',
                  content: [
                    {
                      type: 'tableCell',
                      content: [
                        {
                          type: 'paragraph',
                          content: [{ type: 'text', text: 'Edit traveller' }],
                        },
                      ],
                    },
                    {
                      type: 'tableCell',
                      content: [
                        {
                          type: 'paragraph',
                          content: [
                            {
                              type: 'text',
                              text: 'Only that traveller’s schedule changes.',
                            },
                          ],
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
        createdAt: '2026-11-10T15:39:00.000Z',
        updatedAt: '2026-11-10T16:05:00.000Z',
        edited: true,
        visibility: 'Engineering',
        body: {
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: 'QA validation checks cover edit, resend, disable, and cancellation paths.',
                },
              ],
            },
          ],
        },
      },
    ],
    total: 1,
    truncated: false,
  },
};

const api = {
  invoke: async (channel: string): Promise<unknown> => {
    switch (channel) {
      case 'workspace:get':
        return workspace;
      case 'jira:getDetails':
        return details;
      case 'jira:listIssues':
        return [];
      case 'settings:getProject':
        return {
          settings: {
            jira: {
              projectKeys: ['W2BT'],
              statusColors: [{ status: 'In Progress', color: 'blue' }],
              customFields: [],
            },
          },
        };
      default:
        throw new Error(`Unexpected verification IPC call: ${channel}`);
    }
  },
  on: (): (() => void) => () => undefined,
  stream: (): Promise<void> => Promise.resolve(),
  cancelStream: (): void => undefined,
  getPathForFile: (): string => '',
};

(window as unknown as { api: typeof api }).api = api;
document.documentElement.dataset.theme = 'dark';

const root = document.getElementById('root');
if (!root) throw new Error('Missing Jira verification root');

createRoot(root).render(
  <main className="min-h-full bg-surface-app text-fg-1">
    <div className="mx-auto flex min-h-full w-full bg-surface-panel">
      <JiraPanel
        workspaceId="jira-verification-workspace"
        projectId="jira-verification-project"
      />
    </div>
  </main>,
);
