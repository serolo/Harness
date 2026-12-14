import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IpcMainInvokeEvent } from 'electron';

const capturedHandlers = new Map<string, unknown>();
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
    shell: {},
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
import type { AppContext } from '../context';
import { registerIpc } from './register';

type Handler = (event: IpcMainInvokeEvent, req: unknown) => Promise<unknown>;
const EVENT = { sender: {} } as unknown as IpcMainInvokeEvent;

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

describe('GitHub PR workspace IPC boundary', () => {
  let prWorkflow: Record<string, ReturnType<typeof vi.fn>>;

  beforeEach(() => {
    capturedHandlers.clear();
    prWorkflow = {
      getWorkspaceSnapshot: vi.fn(async () => ({ workspaceId: 'ws-1' })),
      getActivityPage: vi.fn(async () => ({ items: [] })),
      addComment: vi.fn(async () => ({ snapshot: {} })),
      replyToThread: vi.fn(async () => ({ snapshot: {} })),
      setThreadResolved: vi.fn(async () => ({ snapshot: {} })),
      submitReview: vi.fn(async () => ({ snapshot: {} })),
      searchReviewers: vi.fn(async () => ({ items: [] })),
      requestReviewers: vi.fn(async () => ({ snapshot: {} })),
      removeReviewer: vi.fn(async () => ({ snapshot: {} })),
      rerequestReview: vi.fn(async () => ({ snapshot: {} })),
      setState: vi.fn(async () => ({ snapshot: {} })),
      setMergeQueue: vi.fn(async () => ({ snapshot: {} })),
    };
    registerIpc({
      prWorkflow,
      telemetry: { capture: vi.fn() },
    } as unknown as AppContext);
  });

  it('registers every narrow PR workspace command', () => {
    for (const channel of [
      'github:getPrWorkspace',
      'github:getPrActivityPage',
      'github:addPrComment',
      'github:replyPrThread',
      'github:setPrThreadResolved',
      'github:submitPrReview',
      'github:searchPrReviewers',
      'github:requestPrReviewers',
      'github:removePrReviewer',
      'github:rerequestPrReview',
      'github:setPrState',
      'github:setPrMergeQueue',
    ]) {
      expect(capturedHandlers.has(channel), channel).toBe(true);
    }
  });

  it('recommends unapproved reviews without a workspace in the same repository', async () => {
    const request = vi.fn().mockResolvedValueOnce({
      status: 200,
      headers: {},
      data: { login: 'reviewer-example' },
    });
    const graphql = vi.fn().mockResolvedValueOnce({
      search: {
        nodes: [10, 20, 30, 40, 50].map((number) => ({
          number,
          title: `PR ${number}`,
          url: `https://github.com/org/repo/pull/${number}`,
          state: 'OPEN',
          reviews: {
            nodes: number === 50 ? [{ state: 'APPROVED' }] : [],
          },
        })),
      },
    });
    const project = {
      id: 'project-1',
      name: 'repo',
      origin_url: 'git@github.com:org/repo.git',
      default_branch: 'main',
      repo_path: '/tmp/repo',
      created_at: 1,
      directory_name: 'repo',
    };
    const db = {
      selectFrom: (table: string) => {
        const query = {
          selectAll: () => query,
          innerJoin: () => query,
          select: () => query,
          where: () => query,
          executeTakeFirst: async () =>
            table === 'projects' ? project : undefined,
          execute: async () => [
            {
              project_id: 'project-1',
              origin_url: project.origin_url,
              pr_number: 10,
              source_kind: 'branch',
              source_ref: null,
            },
            {
              project_id: 'project-2',
              origin_url: 'https://github.com/ORG/Repo',
              pr_number: null,
              source_kind: 'pr',
              source_ref: '20',
            },
            {
              project_id: 'other',
              origin_url: 'git@github.com:org/other.git',
              pr_number: 30,
              source_kind: 'pr',
              source_ref: '30',
            },
          ],
        };
        return query;
      },
    };
    registerIpc({
      db,
      git: { open: vi.fn(async () => ({ originUrl: project.origin_url })) },
      integrations: { github: vi.fn(async () => ({ request, graphql })) },
    } as unknown as AppContext);
    await expect(
      call('github:listWorkspacePrs', { projectId: 'project-1' }),
    ).resolves.toMatchObject([{ number: 30 }, { number: 40 }]);
    expect(request.mock.calls.map(([route]) => route)).toEqual(['GET /user']);
    expect(graphql).toHaveBeenCalledOnce();
  });

  it('rejects malformed identities, oversized content, and open-ended actions before service calls', async () => {
    expect(await errorCode('github:getPrWorkspace', { workspaceId: '' })).toBe(
      'invalid_input',
    );
    expect(
      await errorCode('github:addPrComment', {
        workspaceId: 'ws-1',
        body: 'x'.repeat(65_537),
      }),
    ).toBe('invalid_input');
    expect(
      await errorCode('github:replyPrThread', {
        workspaceId: 'ws-1',
        threadId: 'bad\nthread',
        body: 'reply',
      }),
    ).toBe('invalid_input');
    expect(
      await errorCode('github:submitPrReview', {
        workspaceId: 'ws-1',
        action: 'admin_override',
        body: 'no',
      }),
    ).toBe('invalid_input');
    expect(
      await errorCode('github:requestPrReviewers', {
        workspaceId: 'ws-1',
        reviewers: [],
      }),
    ).toBe('invalid_input');
    expect(
      await errorCode('github:setPrMergeQueue', {
        workspaceId: 'ws-1',
        action: 'force',
      }),
    ).toBe('invalid_input');

    expect(prWorkflow.getWorkspaceSnapshot).not.toHaveBeenCalled();
    expect(prWorkflow.addComment).not.toHaveBeenCalled();
    expect(prWorkflow.replyToThread).not.toHaveBeenCalled();
    expect(prWorkflow.submitReview).not.toHaveBeenCalled();
    expect(prWorkflow.requestReviewers).not.toHaveBeenCalled();
    expect(prWorkflow.setMergeQueue).not.toHaveBeenCalled();
  });

  it('passes only bounded workspace-scoped values to mutations', async () => {
    await call('github:addPrComment', {
      workspaceId: 'ws-1',
      body: ' Ready to ship ',
    });
    await call('github:setPrThreadResolved', {
      workspaceId: 'ws-1',
      threadId: 'PRRT_123',
      resolved: true,
    });
    await call('github:requestPrReviewers', {
      workspaceId: 'ws-1',
      reviewers: [
        { kind: 'user', login: 'alice' },
        { kind: 'team', slug: 'platform' },
      ],
    });

    expect(prWorkflow.addComment).toHaveBeenCalledWith(
      'ws-1',
      ' Ready to ship ',
    );
    expect(prWorkflow.setThreadResolved).toHaveBeenCalledWith(
      'ws-1',
      'PRRT_123',
      true,
    );
    expect(prWorkflow.requestReviewers).toHaveBeenCalledWith('ws-1', [
      { kind: 'user', login: 'alice' },
      { kind: 'team', slug: 'platform' },
    ]);
  });
});
