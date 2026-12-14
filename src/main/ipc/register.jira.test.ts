import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IpcMainInvokeEvent } from 'electron';

const capturedHandlers = new Map<string, unknown>();
const { openExternal } = vi.hoisted(() => ({
  openExternal: vi.fn(async () => undefined),
}));
vi.mock('electron', () => {
  const noop = (): void => {};
  const app = new Proxy(
    {
      isPackaged: false,
      getName: () => 'test',
      getVersion: () => '0.0.0',
      getPath: () => '/tmp',
    } as Record<string, unknown>,
    { get: (target, key) => (key in target ? target[key as string] : noop) },
  );
  return {
    app,
    clipboard: {},
    dialog: {},
    nativeImage: {},
    shell: { openExternal },
    BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
    ipcMain: {
      handle: (channel: string, handler: unknown) =>
        capturedHandlers.set(channel, handler),
      on: noop,
      removeHandler: noop,
      removeAllListeners: noop,
    },
    MessageChannelMain: class {},
  };
});

import { decodeAppErrorMessage } from '@shared/errors';
import type { Workspace } from '@shared/models';
import type { AppContext } from '../context';
import { registerIpc } from './register';

type Handler = (event: IpcMainInvokeEvent, req: unknown) => Promise<unknown>;
const EVENT = { sender: {} } as unknown as IpcMainInvokeEvent;
const jiraIssue = {
  site: 'https://example.atlassian.net',
  key: 'TEAM-123',
  title: 'Fix integration',
  status: 'In Progress',
  url: 'https://example.atlassian.net/browse/TEAM-123',
  attachedAt: 1,
  refreshedAt: 2,
};
const workspace = {
  id: 'workspace-1',
  projectId: 'project-1',
  jiraIssue,
} as Workspace;

async function call(channel: string, req: unknown): Promise<unknown> {
  const handler = capturedHandlers.get(channel) as Handler | undefined;
  if (!handler) throw new Error(`missing handler: ${channel}`);
  return handler(EVENT, req);
}

async function errorCode(channel: string, req: unknown): Promise<string> {
  try {
    await call(channel, req);
    return 'OK';
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    return decodeAppErrorMessage(message)?.code ?? 'UNKNOWN';
  }
}

describe('Jira IPC boundary', () => {
  let jira: {
    status: ReturnType<typeof vi.fn>;
    logout: ReturnType<typeof vi.fn>;
    attach: ReturnType<typeof vi.fn>;
    detach: ReturnType<typeof vi.fn>;
    refresh: ReturnType<typeof vi.fn>;
    comment: ReturnType<typeof vi.fn>;
    transition: ReturnType<typeof vi.fn>;
    details: ReturnType<typeof vi.fn>;
    listIssues: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    capturedHandlers.clear();
    openExternal.mockClear();
    jira = {
      status: vi.fn(async () => ({ available: true, authenticated: true })),
      logout: vi.fn(async () => undefined),
      attach: vi.fn(async () => workspace),
      detach: vi.fn(async () => ({ ...workspace, jiraIssue: null })),
      refresh: vi.fn(async () => workspace),
      comment: vi.fn(async () => workspace),
      transition: vi.fn(async () => workspace),
      details: vi.fn(async () => ({ key: 'TEAM-123' })),
      listIssues: vi.fn(async () => [
        jiraIssue,
        { ...jiraIssue, key: 'TEAM-456' },
      ]),
    };
    const db = {
      selectFrom: (table: string) => {
        const query = {
          selectAll: () => query,
          select: () => query,
          where: () => query,
          execute: async () =>
            table === 'workspaces' ? [{ jira_issue_key: 'TEAM-123' }] : [],
          executeTakeFirst: async () =>
            table === 'projects'
              ? {
                  id: 'project-1',
                  name: 'Project',
                  origin_url: '',
                  default_branch: 'main',
                  repo_path: '/tmp/project',
                  created_at: 1,
                  directory_name: 'project',
                }
              : {
                  settings_json: JSON.stringify({
                    jira: {
                      customFields: [
                        {
                          fieldId: 'customfield_10482',
                          label: 'Acceptance Criteria',
                          section: 'key-details',
                        },
                      ],
                    },
                  }),
                },
        };
        return query;
      },
    };
    registerIpc({
      jira,
      db,
      workspaces: { get: vi.fn(async () => workspace) },
      telemetry: { capture: vi.fn() },
    } as unknown as AppContext);
  });

  it('registers every appended Jira command', () => {
    for (const channel of [
      'jira:cliStatus',
      'jira:logout',
      'jira:listIssues',
      'jira:listWorkspaceRecommendations',
      'jira:getIssue',
      'jira:attach',
      'jira:detach',
      'jira:refresh',
      'jira:comment',
      'jira:transition',
      'jira:openIssue',
      'jira:getDetails',
    ]) {
      expect(capturedHandlers.has(channel), channel).toBe(true);
    }
  });

  it('excludes assigned Jira recommendations linked to another workspace', async () => {
    await expect(
      call('jira:listWorkspaceRecommendations', { projectId: 'project-1' }),
    ).resolves.toMatchObject([{ key: 'TEAM-456' }]);
    expect(jira.listIssues).toHaveBeenCalledWith([], true);
  });

  it('resolves detail field mappings from the workspace project in main', async () => {
    await expect(
      call('jira:getDetails', { workspaceId: 'workspace-1' }),
    ).resolves.toEqual({ key: 'TEAM-123' });
    expect(jira.details).toHaveBeenCalledWith('workspace-1', [
      {
        fieldId: 'customfield_10482',
        label: 'Acceptance Criteria',
        section: 'key-details',
      },
    ]);

    expect(await errorCode('jira:getDetails', { workspaceId: '' })).toBe(
      'invalid_input',
    );
  });

  it('narrows identifiers and bounded mutation text before service calls', async () => {
    expect(
      await errorCode('jira:attach', {
        workspaceId: '',
        issueKeyOrUrl: 'TEAM-123',
      }),
    ).toBe('invalid_input');
    expect(
      await errorCode('jira:comment', {
        workspaceId: 'workspace-1',
        body: 'x'.repeat(10_001),
      }),
    ).toBe('invalid_input');
    expect(
      await errorCode('jira:transition', {
        workspaceId: 'workspace-1',
        targetStatus: 'Done\n--yes',
      }),
    ).toBe('invalid_input');
    expect(jira.attach).not.toHaveBeenCalled();
    expect(jira.comment).not.toHaveBeenCalled();
    expect(jira.transition).not.toHaveBeenCalled();
  });

  it('passes only the workspace id plus explicit action text to writes', async () => {
    await expect(
      call('jira:comment', {
        workspaceId: 'workspace-1',
        body: ' Ready ',
      }),
    ).resolves.toEqual(jiraIssue);
    expect(jira.comment).toHaveBeenCalledWith('workspace-1', 'Ready');

    await expect(
      call('jira:transition', {
        workspaceId: 'workspace-1',
        targetStatus: 'Done',
      }),
    ).resolves.toEqual(jiraIssue);
    expect(jira.transition).toHaveBeenCalledWith('workspace-1', 'Done');
  });

  it('opens only the URL reconstructed from persisted site and key', async () => {
    await call('jira:openIssue', { workspaceId: 'workspace-1' });
    expect(openExternal).toHaveBeenCalledWith(
      'https://example.atlassian.net/browse/TEAM-123',
    );
  });
});
