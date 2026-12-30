import type { ChatContextRecord, TurnRecord } from '@shared/models';
import type {
  LocalAnalyticsDashboardQuery,
  LocalAnalyticsDashboard,
} from '@shared/observability';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppError } from '@shared/errors';
import { RESUME_PROMPT } from '@shared/sessionRecovery';

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  runtimeMode: 'synthetic' as unknown,
  agentSignIn: false as unknown,
  githubProbe: vi.fn<() => unknown>(() => false),
  workspaceReview: false as unknown,
  fixtureDiff: false as unknown,
  fixtureGitWorkbench: false as unknown,
  fixtureGitStaging: false as unknown,
  fixtureChat: false as unknown,
  fixtureChatForkStream: false as unknown,
  fixtureChatResume: false as unknown,
  fixtureChatStream: false as unknown,
  fixtureChatEdit: false as unknown,
  fixtureChatActions: false as unknown,
  fixtureRuns: false as unknown,
  fixtureKnowledge: false as unknown,
  fixtureKnowledgeRejection: false as unknown,
  fixtureKnowledgeApproval: false as unknown,
  channelHandlers: [] as Array<(frame: unknown) => void>,
}));

vi.mock('@tauri-apps/api/core', () => {
  const synchronouslyResolved = <T>(value: T): Promise<T> => {
    const thenable = {
      then<TResult>(resolve: (resolved: T) => TResult | PromiseLike<TResult>) {
        try {
          const result = resolve(value);
          return result instanceof Promise
            ? result
            : synchronouslyResolved(result);
        } catch (error) {
          return Promise.reject(error);
        }
      },
    };
    return thenable as unknown as Promise<T>;
  };
  return {
    invoke: (
      command: string,
      args?: { request?: { channel?: string } },
    ): unknown =>
      args?.request?.channel === '__harness:workspaceReviewEnabled'
        ? synchronouslyResolved(mocks.workspaceReview)
        : args?.request?.channel === '__harness:runtimeMode'
          ? mocks.runtimeMode instanceof Promise
            ? mocks.runtimeMode
            : synchronouslyResolved(mocks.runtimeMode)
          : args?.request?.channel === '__harness:agentSignInEnabled'
            ? synchronouslyResolved(mocks.agentSignIn)
            : args?.request?.channel ===
                '__harness:fixtureChatForkStreamEnabled'
              ? synchronouslyResolved(mocks.fixtureChatForkStream)
              : args?.request?.channel === '__harness:fixtureChatResumeEnabled'
                ? synchronouslyResolved(mocks.fixtureChatResume)
                : args?.request?.channel ===
                    '__harness:fixtureChatStreamEnabled'
                  ? synchronouslyResolved(mocks.fixtureChatStream)
                  : args?.request?.channel ===
                      '__harness:fixtureChatActionsEnabled'
                    ? synchronouslyResolved(mocks.fixtureChatActions)
                    : args?.request?.channel ===
                        '__harness:fixtureChatEditEnabled'
                      ? synchronouslyResolved(mocks.fixtureChatEdit)
                      : args?.request?.channel ===
                          '__harness:fixtureChatEnabled'
                        ? synchronouslyResolved(mocks.fixtureChat)
                        : args?.request?.channel ===
                            '__harness:fixtureGithubReadsEnabled'
                          ? synchronouslyResolved(mocks.githubProbe())
                          : args?.request?.channel ===
                              '__harness:fixtureRunsEnabled'
                            ? synchronouslyResolved(mocks.fixtureRuns)
                            : args?.request?.channel ===
                                '__harness:fixtureKnowledgeEnabled'
                              ? synchronouslyResolved(mocks.fixtureKnowledge)
                              : args?.request?.channel ===
                                  '__harness:fixtureKnowledgeRejectionEnabled'
                                ? synchronouslyResolved(
                                    mocks.fixtureKnowledgeRejection,
                                  )
                                : args?.request?.channel ===
                                    '__harness:fixtureKnowledgeApprovalEnabled'
                                  ? synchronouslyResolved(
                                      mocks.fixtureKnowledgeApproval,
                                    )
                                  : args?.request?.channel ===
                                      '__harness:fixtureDiffEnabled'
                                    ? synchronouslyResolved(mocks.fixtureDiff)
                                    : args?.request?.channel ===
                                        '__harness:fixtureGitWorkbenchEnabled'
                                      ? synchronouslyResolved(
                                          mocks.fixtureGitWorkbench,
                                        )
                                      : args?.request?.channel ===
                                          '__harness:fixtureGitStagingEnabled'
                                        ? synchronouslyResolved(
                                            mocks.fixtureGitStaging,
                                          )
                                        : mocks.invoke(command, args),
    Channel: class FakeChannel<T> {
      constructor(handler: (frame: T) => void) {
        mocks.channelHandlers.push(handler as (frame: unknown) => void);
      }
    },
  };
});

import {
  createTauriRendererTransport,
  DEV_SHELL_BRIDGE_COMMANDS,
} from './transport';

type RuntimeInvoke = (channel: string, request: unknown) => Promise<unknown>;
type RuntimeStream = (
  channel: string,
  argument: unknown,
  onChunk: (chunk: unknown) => void,
  options?: { signal?: AbortSignal },
) => Promise<void>;

function mockRuntimeMode(
  mode: 'synthetic' | 'imported-read-only' | 'imported-repository-read-only',
): void {
  mocks.runtimeMode = mode;
  mocks.invoke.mockResolvedValue(undefined);
}

function invokeRuntime(): RuntimeInvoke {
  const transport = createTauriRendererTransport();
  mocks.invoke.mockClear();
  return transport.invoke.bind(transport) as unknown as RuntimeInvoke;
}

function streamRuntime(): RuntimeStream {
  const transport = createTauriRendererTransport();
  mocks.invoke.mockClear();
  return transport.subscribeStream.bind(transport) as unknown as RuntimeStream;
}

beforeEach(() => {
  mocks.invoke.mockReset();
  mockRuntimeMode('synthetic');
  mocks.agentSignIn = false;
  mocks.githubProbe.mockReset();
  mocks.workspaceReview = false;
  mocks.fixtureDiff = false;
  mocks.fixtureGitWorkbench = false;
  mocks.fixtureGitStaging = false;
  mocks.fixtureChat = false;
  mocks.fixtureChatResume = false;
  mocks.fixtureChatForkStream = false;
  mocks.fixtureChatStream = false;
  mocks.fixtureChatEdit = false;
  mocks.fixtureChatActions = false;
  mocks.fixtureRuns = false;
  mocks.fixtureKnowledge = false;
  mocks.fixtureKnowledgeRejection = false;
  mocks.fixtureKnowledgeApproval = false;
  mocks.channelHandlers = [];
  vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue(
    '00000000-0000-4000-8000-000000000006',
  );
});

afterEach(() => {
  window.dispatchEvent(new Event('pagehide'));
  vi.restoreAllMocks();
});

describe('offline diff discovery', () => {
  it('admits review only in the dedicated fixture and closes it on pagehide', async () => {
    const normal = createTauriRendererTransport();
    await normal.getRuntimeMode();
    expect(normal.disposableFixtureDiff).toBeUndefined();
    await expect(
      normal.invoke('diff:menu', { workspaceId: 'dev-workspace' }),
    ).rejects.toMatchObject({ code: 'conflict' });
    mocks.fixtureDiff = true;
    const viewer = createTauriRendererTransport();
    await viewer.getRuntimeMode();
    expect(viewer.disposableFixtureDiff).toBe(true);
    expect(viewer.disposableFixtureChat).toBeUndefined();
    mocks.invoke.mockClear();
    const invoke = viewer.invoke.bind(viewer) as unknown as RuntimeInvoke;
    for (const route of [
      'diff:get',
      'diff:file',
      'comment:list',
      'git:setBaseBranch',
      'workspace:update',
      'git:workingChanges',
      'git:fileChange',
      'settings:getEffective',
    ]) {
      await expect(
        invoke(route, { workspaceId: 'dev-workspace' }),
      ).rejects.toMatchObject({ code: 'conflict' });
    }
    expect(mocks.invoke).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('pagehide'));
    expect(viewer.disposableFixtureDiff).toBeUndefined();
  });
  it('rejects ambiguous discovery before granting synthetic tools', async () => {
    mocks.fixtureDiff = 'true';
    await expect(
      createTauriRendererTransport().getRuntimeMode(),
    ).rejects.toMatchObject({ code: 'conflict' });
  });
});

describe('offline Git workbench transport', () => {
  const workspaceId = 'dev-workspace';
  const file = { workspaceId, path: 'partial.txt', area: 'staged' } as const;
  it.each([
    'synthetic',
    'imported-read-only',
    'imported-repository-read-only',
  ] as const)('denies both reads by default in %s', async (mode) => {
    mockRuntimeMode(mode);
    const client = createTauriRendererTransport();
    await client.getRuntimeMode();
    expect(client.disposableFixtureGitWorkbench).toBeUndefined();
    await expect(
      client.invoke('git:workingChanges', { workspaceId }),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(client.invoke('git:fileChange', file)).rejects.toMatchObject({
      code: 'conflict',
    });
  });
  it('rejects conflicting and malformed workbench grants', async () => {
    for (const [diff, workbench] of [
      [true, true],
      [false, 'true'],
      [false, null],
      [false, {}],
    ]) {
      mocks.fixtureDiff = diff;
      mocks.fixtureGitWorkbench = workbench;
      await expect(
        createTauriRendererTransport().getRuntimeMode(),
      ).rejects.toMatchObject({ code: 'conflict' });
    }
  });
  it('keeps each selected area on the wire and revokes access on unload', async () => {
    mocks.fixtureGitWorkbench = true;
    const client = createTauriRendererTransport();
    await client.getRuntimeMode();
    expect(client.disposableFixtureGitWorkbench).toBe(true);
    expect(client.disposableFixtureDiff).toBeUndefined();
    expect(client.disposableFixtureChat).toBeUndefined();
    mocks.invoke.mockClear();
    await client.invoke('git:workingChanges', { workspaceId });
    await client.invoke('git:fileChange', file);
    await client.invoke('git:fileChange', { ...file, area: 'unstaged' });
    expect(mocks.invoke.mock.calls).toStrictEqual([
      [
        DEV_SHELL_BRIDGE_COMMANDS.invoke,
        {
          request: { channel: 'git:workingChanges', payload: { workspaceId } },
        },
      ],
      [
        DEV_SHELL_BRIDGE_COMMANDS.invoke,
        { request: { channel: 'git:fileChange', payload: file } },
      ],
      [
        DEV_SHELL_BRIDGE_COMMANDS.invoke,
        {
          request: {
            channel: 'git:fileChange',
            payload: { ...file, area: 'unstaged' },
          },
        },
      ],
    ]);
    window.dispatchEvent(new Event('pagehide'));
    expect(client.disposableFixtureGitWorkbench).toBeUndefined();
    await expect(client.invoke('git:fileChange', file)).rejects.toMatchObject({
      code: 'conflict',
    });
  });
  it('blocks alternate workspaces, malformed selections, mutation, review and streams before bridge dispatch', async () => {
    mocks.fixtureGitWorkbench = true;
    const client = createTauriRendererTransport();
    await client.getRuntimeMode();
    mocks.invoke.mockClear();
    const invoke = client.invoke.bind(client) as unknown as RuntimeInvoke;
    const stream = client.subscribeStream.bind(
      client,
    ) as unknown as RuntimeStream;
    const getter = vi.fn(() => file.path);
    for (const arg of [
      null,
      { workspaceId },
      { ...file, area: 'index' },
      { ...file, workspaceId: 'other' },
      { ...file, extra: 1 },
      { ...file, path: '雪'.repeat(171) },
      Object.defineProperty({ ...file }, 'path', { get: getter }),
    ]) {
      await expect(invoke('git:fileChange', arg)).rejects.toMatchObject({
        code: 'conflict',
      });
    }
    expect(getter).not.toHaveBeenCalled();
    for (const route of [
      'diff:menu',
      'diff:query',
      'diff:fileQuery',
      'git:stage',
      'git:unstage',
      'git:commit',
      'git:pull',
      'git:push',
      'git:stash',
      'comment:list',
      'workspace:update',
      'settings:getEffective',
    ]) {
      await expect(invoke(route, { workspaceId })).rejects.toMatchObject({
        code: 'conflict',
      });
    }
    await expect(invoke('git:workingChanges', file)).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(
      stream('pty:open', { workspaceId }, vi.fn()),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
});

describe('isolated message streams', () => {
  const selector = {
    workspaceId: 'dev-workspace',
    contextId: '01923456-aaaa-7abc-8bcd-0123456789ab',
  };
  const arg = {
    ...selector,
    prompt: 'line 1\nline 2',
    sessionId: null,
    attachments: [],
  };
  const owned = '00000000-0000-4000-8000-000000000007';
  async function open() {
    mocks.fixtureChat = true;
    mocks.fixtureChatStream = true;
    const client = createTauriRendererTransport();
    await client.getRuntimeMode();
    mocks.invoke.mockClear();
    vi.mocked(crypto.randomUUID).mockReturnValue(owned);
    return client;
  }
  it('discovers Resume independently from ordinary Send', async () => {
    expect((await open()).disposableFixtureChatResume).toBeUndefined();
    mocks.fixtureChatResume = true;
    expect((await open()).disposableFixtureChatResume).toBe(true);
  });
  const followUp = {
    ...arg,
    prompt:
      'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.',
  };
  const source = '01923456-aaaa-7abc-8bcd-0123456789ac';
  const first = { intent: 'first', expectedLatestTurnId: null } as const;
  it('keeps one-shot intent out of the frozen start argument', async () => {
    mocks.fixtureChatForkStream = true;
    const client = await open();
    expect(client.disposableFixtureChatForkStream).toBe(true);
    const pending = client.startFixtureForkStream!(arg, first, vi.fn());
    await vi.waitFor(() => expect(mocks.channelHandlers).toHaveLength(2));
    expect(mocks.invoke.mock.calls[0][1].request).toStrictEqual({
      id: owned,
      channel: 'turn:start',
      arg,
      forkStream: first,
    });
    mocks.channelHandlers[1]({ t: 'end' });
    await pending;
  });
  it('denies generic or stale fork requests and never evaluates forged selector accessors', async () => {
    const ordinary = await open();
    await expect(
      ordinary.startFixtureForkStream!(arg, first, vi.fn()),
    ).rejects.toMatchObject({ code: 'conflict' });
    mocks.fixtureChatForkStream = true;
    const client = await open();
    const get = vi.fn(() => null);
    const read = {
      intent: 'first',
      get expectedLatestTurnId() {
        return get();
      },
    };
    const conflict = { code: 'conflict' };
    for (const selector of [
      null,
      {},
      Object.create(first),
      { ...first, sessionId: null },
      { ...first, expectedLatestTurnId: source },
      { intent: 'resume', expectedLatestTurnId: null },
      { intent: 'resume', expectedLatestTurnId: source },
      { intent: 'send', expectedLatestTurnId: 'stale' },
      read,
    ])
      await expect(
        client.startFixtureForkStream!(arg, selector, vi.fn()),
      ).rejects.toMatchObject(conflict);
    for (const request of [
      { ...arg, sessionId: 'fixture-only-codex' },
      { ...arg, sessionId: undefined },
      { ...arg, model: 'fixture-model' },
      { ...arg, displayPrompt: 'other' },
      { ...arg, forkSession: true },
      { ...arg, attachments: ['invalid'] },
    ])
      await expect(
        client.startFixtureForkStream!(request as typeof arg, first, vi.fn()),
      ).rejects.toMatchObject(conflict);
    await expect(
      client.subscribeStream('turn:start', arg, vi.fn()),
    ).rejects.toMatchObject(conflict);
    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
  });
  it('places the source precondition only on the private stream envelope', async () => {
    mocks.fixtureChatResume = true;
    const client = await open();
    const pending = client.resumeFixtureChat!(followUp, source, vi.fn());
    await vi.waitFor(() => expect(mocks.channelHandlers).toHaveLength(2));
    expect(mocks.invoke.mock.calls[0][1].request).toStrictEqual({
      id: owned,
      channel: 'turn:start',
      arg: followUp,
      resumeSourceTurnId: source,
    });
    mocks.channelHandlers[1]({ t: 'end' });
    await pending;
  });
  it('rejects unauthorized Resume and forged arguments before opening a stream', async () => {
    const noGrant = await open();
    await expect(
      noGrant.resumeFixtureChat!(followUp, source, vi.fn()),
    ).rejects.toMatchObject({ code: 'conflict' });
    mocks.fixtureChatResume = true;
    const client = await open();
    const read = vi.fn(() => source);
    for (const request of [
      { ...followUp, mode: 'plan' as const },
      { ...followUp, sessionId: 'foreign' },
      { ...followUp, prompt: 'other' },
      { ...followUp, sessionId: undefined },
      { ...followUp, displayPrompt: 'hidden' },
      Object.defineProperty({ ...followUp }, 'prompt', { get: read }),
    ])
      await expect(
        client.resumeFixtureChat!(request, source, vi.fn()),
      ).rejects.toMatchObject({ code: 'conflict' });
    for (const invalid of ['', 'other', null as unknown as string])
      await expect(
        client.resumeFixtureChat!(followUp, invalid, vi.fn()),
      ).rejects.toMatchObject({ code: 'conflict' });
    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });
  it('requires an exact stream grant outside chat editing and actions', async () => {
    for (const [chat, edit, stream] of [
      [false, false, true],
      [true, true, true],
      [true, false, 1],
      [true, false, false],
      [true, false, 'true'],
    ]) {
      mocks.fixtureChat = chat;
      mocks.fixtureChatEdit = edit;
      mocks.fixtureChatStream = stream;
      const client = createTauriRendererTransport();
      await client.getRuntimeMode();
      expect(client.disposableFixtureChatStream).toBeUndefined();
      await expect(
        client.subscribeStream('turn:start', arg, vi.fn()),
      ).rejects.toMatchObject({ code: 'conflict' });
      await expect(
        client.invoke('turn:interruptContext', selector),
      ).rejects.toMatchObject({ code: 'conflict' });
    }
  });
  it('rejects extra authority and malformed text before invoking the broker', async () => {
    const client = await open();
    expect(client.disposableFixtureChatStream).toBe(true);
    const read = vi.fn(() => 'private');
    for (const request of [
      null,
      {},
      Object.create(arg),
      Object.defineProperty({ ...arg }, 'prompt', { get: read }),
      { ...arg, attachments: [{}] },
      { ...arg, sessionId: 'id' },
      { ...arg, sessionId: undefined },
      { ...arg, mode: 'default' },
      { ...arg, forkSession: true },
      { ...arg, harness: 'codex' },
      { ...arg, contextId: undefined },
      { ...arg, workspaceId: 'foreign' },
      ...['', '   ', '\n', '\u0000', '\ud800', 'a\rb', '🙂'.repeat(257)].map(
        (prompt) => ({ ...arg, prompt }),
      ),
    ])
      await expect(
        (client.subscribeStream.bind(client) as RuntimeStream)(
          'turn:start',
          request,
          vi.fn(),
        ),
      ).rejects.toMatchObject({ code: 'conflict' });
    expect(read).not.toHaveBeenCalled();
    const invoke = client.invoke.bind(client) as RuntimeInvoke;
    for (const route of [
      'turn:interrupt',
      'turn:forceInterrupt',
      'chat:clear',
      'chat:contexts:close',
    ])
      await expect(invoke(route, selector)).rejects.toMatchObject({
        code: 'conflict',
      });
    for (const route of [
      'turn:interruptContext',
      'turn:forceInterruptContext',
    ]) {
      await expect(
        invoke(route, { ...selector, streamId: owned }),
      ).rejects.toMatchObject({ code: 'conflict' });
      await expect(
        invoke(route, { workspaceId: 'dev-workspace' }),
      ).rejects.toMatchObject({ code: 'conflict' });
    }
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
  it('retains delivery after Stop, settles once and ignores post-end frames', async () => {
    const client = await open();
    const receive = vi.fn();
    const pending = client.subscribeStream('turn:start', arg, receive);
    await vi.waitFor(() => expect(mocks.channelHandlers).toHaveLength(2));
    const deliver = mocks.channelHandlers[1];
    const start = {
      kind: 'started',
      turnId: selector.contextId,
      mode: 'default',
      sessionId: '',
    };
    const terminal = { kind: 'event', event: { kind: 'turn_end' } };
    deliver({ t: 'chunk', chunk: start });
    await client.invoke('turn:interruptContext', selector);
    deliver({ t: 'chunk', chunk: terminal });
    deliver({ t: 'end' });
    deliver({ t: 'chunk', chunk: start });
    await pending;
    expect(receive.mock.calls).toEqual([[start], [terminal]]);
    expect(mocks.invoke.mock.calls.map(([cmd]) => cmd)).toEqual([
      DEV_SHELL_BRIDGE_COMMANDS.streamStart,
      DEV_SHELL_BRIDGE_COMMANDS.invoke,
    ]);
  });
  it.each(['abort', 'pagehide', 'throw'])(
    'cancels the original ID on %s before acknowledgement and again on a late start',
    async (mode) => {
      const client = await open();
      const controller = new AbortController();
      let release!: () => void;
      mocks.invoke.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            release = resolve;
          }),
      );
      const receive = vi.fn(() => {
        if (mode === 'throw') throw new Error('untrusted text');
      });
      const pending = client.subscribeStream('turn:start', arg, receive, {
        signal: controller.signal,
      });
      await vi.waitFor(() => expect(mocks.channelHandlers).toHaveLength(2));
      const deliver = mocks.channelHandlers[1];
      if (mode === 'abort') controller.abort();
      else if (mode === 'pagehide') window.dispatchEvent(new Event('pagehide'));
      else
        deliver({
          t: 'chunk',
          chunk: {
            kind: 'started',
            turnId: selector.contextId,
            mode: 'default',
            sessionId: '',
          },
        });
      await expect(pending).rejects.toMatchObject(
        mode === 'throw' ? { code: 'internal' } : { name: 'AbortError' },
      );
      const cancellations = () =>
        mocks.invoke.mock.calls.filter(
          ([cmd, body]) =>
            cmd === DEV_SHELL_BRIDGE_COMMANDS.streamCancel &&
            body.request.id === owned,
        );
      expect(cancellations()).toHaveLength(1);
      release();
      await vi.waitFor(() => expect(cancellations()).toHaveLength(2));
      deliver({ t: 'end' });
      deliver({ t: 'chunk', chunk: {} });
      expect(receive).toHaveBeenCalledTimes(mode === 'throw' ? 1 : 0);
    },
  );
});

describe('offline chat transport', () => {
  it('requires three positive grants and exact selectors to fork or clear', async () => {
    const workspaceId = 'dev-workspace';
    const id = '01923456-aaaa-7abc-8bcd-0123456789ab';
    const read = vi.fn(() => workspaceId);
    for (const [chat, edit, actions] of [
      [false, true, true],
      [true, false, true],
      [true, true, false],
      [true, true, 'true'],
      [true, true, true],
    ]) {
      mocks.fixtureChat = chat;
      mocks.fixtureChatEdit = edit;
      mocks.fixtureChatActions = actions;
      const transport = createTauriRendererTransport();
      await transport.getRuntimeMode();
      const allowed = chat === true && edit === true && actions === true;
      expect(transport.disposableFixtureChatActions).toBe(
        allowed ? true : undefined,
      );
      const call = transport.invoke.bind(transport) as RuntimeInvoke;
      for (const [route, p] of [
        ['chat:clear', { workspaceId }],
        ['chat:clearContext', { workspaceId, contextId: id }],
        ['chat:contexts:fork', { workspaceId, turnId: id }],
      ] as const) {
        if (allowed) await call(route, p);
        else
          await expect(call(route, p)).rejects.toMatchObject({
            code: 'conflict',
          });
        for (const invalid of [
          Object.create(p),
          {},
          null,
          [],
          { ...p, workspaceId: 'foreign' },
          { ...p, sessionId: 'forged' },
          { ...p, scope: 'workspace' },
          { ...p, [Symbol()]: 1 },
          Object.defineProperty({ ...p }, 'workspaceId', { get: read }),
        ]) {
          await expect(call(route, invalid)).rejects.toMatchObject({
            code: 'conflict',
          });
        }
      }
      for (const selector of [
        'task:turn',
        id.toUpperCase(),
        id.replace('-7', '-4'),
        '',
        undefined,
      ]) {
        await expect(
          call('chat:clearContext', { workspaceId, contextId: selector }),
        ).rejects.toMatchObject({ code: 'conflict' });
        await expect(
          call('chat:contexts:fork', { workspaceId, turnId: selector }),
        ).rejects.toMatchObject({ code: 'conflict' });
      }
      window.dispatchEvent(new Event('pagehide'));
      expect(transport.disposableFixtureChatActions).toBeUndefined();
      await expect(call('chat:clear', { workspaceId })).rejects.toMatchObject({
        code: 'conflict',
      });
    }
    expect(read).not.toHaveBeenCalled();
  });
  it('admits only exact edits with a separate positive grant', async () => {
    const contextId = '01923456-aaaa-7abc-8bcd-0123456789ab';
    const workspaceId = 'dev-workspace';
    mocks.fixtureChat = true;
    for (const enabled of [false, 'yes', true]) {
      mocks.fixtureChatEdit = enabled;
      const transport = createTauriRendererTransport();
      await transport.getRuntimeMode();
      expect(transport.disposableFixtureChat).toBe(true);
      expect(transport.disposableFixtureChatEdit).toBe(
        enabled === true ? true : undefined,
      );
      const call = transport.invoke.bind(transport) as RuntimeInvoke;
      for (const [name, payload] of [
        [
          'create',
          { workspaceId, initialSessionId: null, label: '🌱'.repeat(64) },
        ],
        ['rename', { contextId, label: 'New' }],
        ['close', { contextId }],
      ] as const) {
        const route = 'chat:contexts:' + name;
        if (enabled === true) await call(route, payload);
        else
          await expect(call(route, payload)).rejects.toMatchObject({
            code: 'conflict',
          });
        await expect(
          call(route, { ...payload, extra: true }),
        ).rejects.toMatchObject({ code: 'conflict' });
      }
      for (const label of [
        'x\n',
        'a\u0000',
        '\ud800',
        'a'.repeat(257),
        '🌱'.repeat(65),
        ' ',
        '\u2028',
      ]) {
        await expect(
          call('chat:contexts:rename', { contextId, label }),
        ).rejects.toMatchObject({ code: 'conflict' });
      }
      for (const obj of [
        { workspaceId, initialSessionId: 'provider' },
        { workspaceId: 'other' },
        { workspaceId, label: 123 },
        Object.create({ workspaceId }),
        {
          workspaceId,
          get label() {
            throw new Error('getter');
          },
        },
      ]) {
        await expect(call('chat:contexts:create', obj)).rejects.toMatchObject({
          code: 'conflict',
        });
      }
      await expect(
        call('chat:contexts:close', { contextId: 'task:id' }),
      ).rejects.toMatchObject({ code: 'conflict' });
      window.dispatchEvent(new Event('pagehide'));
      expect(transport.disposableFixtureChatEdit).toBeUndefined();
    }
  });
  it('closes the synthetic tool surface on ambiguous chat discovery', async () => {
    mocks.fixtureChat = 'true';
    const transport = createTauriRendererTransport();
    await expect(transport.getRuntimeMode()).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(
      transport.invoke('workspace:update', {
        id: 'dev-workspace',
        name: 'test',
      } as never),
    ).rejects.toMatchObject({ code: 'conflict' });
  });
  it('discards a pending chat result after pagehide', async () => {
    mocks.fixtureChat = true;
    const transport = createTauriRendererTransport();
    await transport.getRuntimeMode();
    let release!: () => void;
    mocks.invoke.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const pending = transport.invoke('chat:history', {
      workspaceId: 'dev-workspace',
    });
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    window.dispatchEvent(new Event('pagehide'));
    release();
    await expect(pending).rejects.toMatchObject({ code: 'conflict' });
  });
  it('allows only bounded workspace selectors and denies public streams', async () => {
    mocks.fixtureChat = true;
    const transport = createTauriRendererTransport();
    await transport.getRuntimeMode();
    expect(transport.disposableFixtureChat).toBe(true);
    const invoke = transport.invoke.bind(transport) as RuntimeInvoke;
    mocks.invoke.mockClear();
    for (const route of ['chat:history', 'chat:contexts:list']) {
      await invoke(route, { workspaceId: 'dev-workspace' });
      for (const bad of [
        null,
        {},
        { workspaceId: 'other' },
        { workspaceId: 'dev-empty', label: 'foreign' },
      ]) {
        await expect(invoke(route, bad)).rejects.toMatchObject({
          code: 'conflict',
        });
      }
    }
    await invoke('settings:getEffective', undefined);
    for (const route of [
      'chat:contexts:create',
      'chat:clear',
      'pty:close',
      'workspace:update',
      'settings:set',
      'github:listPrs',
    ]) {
      await expect(invoke(route, {})).rejects.toMatchObject({
        code: 'conflict',
      });
    }
    await expect(
      transport.subscribeStream(
        'pty:open',
        { workspaceId: 'dev-workspace' },
        vi.fn(),
      ),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(mocks.invoke).toHaveBeenCalledTimes(3);
  });
  it.each([
    'synthetic',
    'imported-read-only',
    'imported-repository-read-only',
  ] as const)('denies chat outside its mode (%s)', async (mode) => {
    mockRuntimeMode(mode);
    mocks.fixtureChat = mode === 'synthetic' ? 'true' : true;
    await expect(
      invokeRuntime()('chat:history', { workspaceId: 'dev-workspace' }),
    ).rejects.toMatchObject({ code: 'conflict' });
  });
});

describe('disposable GitHub picker grant', () => {
  const projectId = 'dev-project';
  const routes = [
    ['github:listWorkspacePrs', { projectId }],
    ['github:findOpenPr', { projectId, number: 42 }],
  ] as const;

  it('forwards exact requests only after the private discovery call and clears access on disposal', async () => {
    mocks.githubProbe.mockReturnValue(true);
    const transport = createTauriRendererTransport();
    await transport.getRuntimeMode();
    expect(transport.disposableGithubReads).toBe(true);
    for (const [channel, payload] of routes) {
      await transport.invoke(channel, payload);
      expect(mocks.invoke).toHaveBeenCalledWith(
        DEV_SHELL_BRIDGE_COMMANDS.invoke,
        { request: { channel, payload } },
      );
    }
    const invoke = transport.invoke.bind(transport) as unknown as RuntimeInvoke;
    await expect(
      invoke('__harness:fixtureGithubReadsEnabled', null),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(mocks.githubProbe).toHaveBeenCalledOnce();
    window.dispatchEvent(new Event('pagehide'));
    expect(transport.disposableGithubReads).toBeUndefined();
    await expect(transport.invoke(...routes[0])).rejects.toMatchObject({
      code: 'conflict',
    });
  });

  it.each([
    ['synthetic', false, false, false, false, true],
    ['synthetic', false, false, false, 'true', true],
    ['synthetic', true, false, false, true, false],
    ['synthetic', false, true, false, true, false],
    ['synthetic', false, 'false', false, true, false],
    ['synthetic', false, false, true, true, false],
    ['synthetic', false, false, 'false', true, false],
    ['imported-read-only', false, false, false, true, false],
    ['imported-repository-read-only', false, false, false, true, false],
  ] as const)(
    'denies ungranted GitHub picker reads in %s (agent %s, runs %s, knowledge %s, grant %s)',
    async (mode, agent, runs, knowledge, grant, probe) => {
      mockRuntimeMode(mode);
      mocks.agentSignIn = agent;
      mocks.fixtureRuns = runs;
      mocks.fixtureKnowledge = knowledge;
      mocks.githubProbe.mockReturnValue(grant);
      const transport = createTauriRendererTransport();
      await transport.getRuntimeMode();
      expect(mocks.githubProbe).toHaveBeenCalledTimes(probe ? 1 : 0);
      expect(transport.disposableGithubReads).toBeUndefined();
      mocks.invoke.mockClear();
      for (const [channel, payload] of routes) {
        await expect(transport.invoke(channel, payload)).rejects.toMatchObject({
          code: 'conflict',
        });
      }
      if (mode !== 'synthetic' || agent) {
        await expect(
          transport.invoke('pty:requestClose', {
            ptyId: '01234567-1234-4567-8123-012345678901',
          }),
        ).rejects.toMatchObject({ code: 'conflict' });
      }
      expect(mocks.invoke).not.toHaveBeenCalled();
    },
  );
});

const settingsCommands: Array<
  [channel: string, request: unknown, payload: unknown]
> = [
  ['settings:getEffective', undefined, null],
  ['settings:getProvenance', undefined, null],
  ['settings:getIssues', undefined, null],
  ['notifications:previewSound', { sound: 'ping' }, { sound: 'ping' }],
  ['notifications:previewSound', { sound: 'none' }, { sound: 'none' }],
  [
    'settings:set',
    { layer: 'user', keyPath: 'appearance.theme', value: 'light' },
    { layer: 'user', keyPath: 'appearance.theme', value: 'light' },
  ],
  [
    'settings:getProject',
    { projectId: 'dev-project' },
    { projectId: 'dev-project' },
  ],
  [
    'settings:setProject',
    {
      projectId: 'dev-project',
      keyPath: 'scripts.run_mode',
      value: 'concurrent',
    },
    {
      projectId: 'dev-project',
      keyPath: 'scripts.run_mode',
      value: 'concurrent',
    },
  ],
  [
    'settings:setProjectLayer',
    {
      projectId: 'dev-project',
      layer: 'project-local',
      keyPath: 'delegation.bulkReader.minLines',
      value: 850,
    },
    {
      projectId: 'dev-project',
      layer: 'project-local',
      keyPath: 'delegation.bulkReader.minLines',
      value: 850,
    },
  ],
];

it('publishes disposable Settings support after resolving synthetic mode', async () => {
  let resolveMode: ((mode: 'synthetic') => void) | undefined;
  mocks.runtimeMode = new Promise<'synthetic'>((resolve) => {
    resolveMode = resolve;
  });
  const transport = createTauriRendererTransport();
  expect(transport.disposableSettings).toBeUndefined();
  resolveMode?.('synthetic');
  await transport.getRuntimeMode();
  expect(transport.disposableSettings).toBe(true);
});

it.each(['imported-read-only', 'imported-repository-read-only'] as const)(
  'rejects every Settings command and event in %s before the native boundary',
  async (mode) => {
    mockRuntimeMode(mode);
    const transport = createTauriRendererTransport();
    await transport.getRuntimeMode();
    expect(transport.disposableSettings).toBeUndefined();
    const invoke = transport.invoke.bind(transport) as RuntimeInvoke;
    for (const [channel, request] of settingsCommands) {
      await expect(invoke(channel, request)).rejects.toMatchObject({
        code: 'conflict',
      });
    }
    const onSettings = vi.fn();
    transport.onEvent('settings:changed', onSettings);
    mocks.channelHandlers[0]?.({
      t: 'event',
      event: 'settings:changed',
      payload: {},
    });
    expect(onSettings).not.toHaveBeenCalled();
    expect(mocks.invoke).not.toHaveBeenCalled();
  },
);

describe('Tauri development-shell command boundary', () => {
  const project = { projectId: 'dev-project' };
  const knowledgeReads = [
    ['knowledge:config', project],
    ['knowledge:listPages', project],
    ['knowledge:getPage', { ...project, path: 'sample.md' }],
    ['knowledge:search', { ...project, query: 'sample' }],
    ['knowledge:history', project],
    ['knowledge:listProposals', project],
  ] as const;

  const reject = 'knowledge:rejectProposal';
  const decision = {
    ...project,
    proposalId: 'sample-queue',
    reason: 'Review later',
  };
  const change = { t: 'event', event: 'knowledge:changed', payload: project };
  const approve = 'knowledge:acceptProposal';
  const update = { ...project, proposalId: 'sample-queue' };

  it.each([
    [false, true, true],
    [true, false, true],
    [true, true, 1],
    [true, true, null],
    [true, true, 'true'],
    [true, true, { enabled: true }],
  ])(
    'requires exact Knowledge, rejection and approval grants (%j, %j, %j)',
    async (read, reject, accept) => {
      mocks.fixtureKnowledge = read;
      mocks.fixtureKnowledgeRejection = reject;
      mocks.fixtureKnowledgeApproval = accept;
      const transport = createTauriRendererTransport();
      await transport.getRuntimeMode();
      expect(transport.disposableFixtureKnowledgeApproval).toBeUndefined();
      mocks.invoke.mockClear();
      await expect(transport.invoke(approve, update)).rejects.toMatchObject({
        code: 'conflict',
      });
      expect(mocks.invoke).not.toHaveBeenCalled();
    },
  );

  it('blocks approval until feed registration and refuses private grant discovery from features', async () => {
    mocks.fixtureKnowledge =
      mocks.fixtureKnowledgeRejection =
      mocks.fixtureKnowledgeApproval =
        true;
    let release!: () => void;
    mocks.invoke.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const transport = createTauriRendererTransport();
    expect(transport.disposableFixtureKnowledgeApproval).toBeUndefined();
    await transport.getRuntimeMode();
    mocks.invoke.mockClear();
    const pending = transport.invoke(approve, update);
    await transport.getRuntimeMode();
    await Promise.resolve();
    expect(mocks.invoke).not.toHaveBeenCalled();
    release();
    await pending;
    expect(transport.disposableFixtureKnowledgeApproval).toBe(true);
    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith(
      DEV_SHELL_BRIDGE_COMMANDS.invoke,
      { request: { channel: approve, payload: update } },
    );
    mocks.invoke.mockClear();
    const invoke = transport.invoke.bind(transport) as RuntimeInvoke;
    for (const route of [
      '__harness:fixtureKnowledgeApprovalEnabled',
      'knowledge:createProposal',
      'knowledge:initialize',
      'knowledge:importZip',
    ])
      await expect(invoke(route, null)).rejects.toMatchObject({
        code: 'conflict',
      });
    expect(mocks.invoke).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('pagehide'));
    mocks.invoke.mockClear();
    await expect(transport.invoke(approve, update)).rejects.toMatchObject({
      code: 'conflict',
    });
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('blocks approval when event registration fails', async () => {
    mocks.fixtureKnowledge =
      mocks.fixtureKnowledgeRejection =
      mocks.fixtureKnowledgeApproval =
        true;
    mocks.invoke.mockRejectedValueOnce('private');
    const transport = createTauriRendererTransport();
    await transport.getRuntimeMode();
    mocks.invoke.mockClear();
    await expect(transport.invoke(approve, update)).rejects.toMatchObject({
      code: expect.stringMatching(/^(conflict|internal)$/),
    });
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it.each([false, null, 'true', 1, { enabled: true }])(
    'denies writes and events for malformed or missing rejection grant %j',
    async (grant) => {
      mocks.fixtureKnowledge = true;
      mocks.fixtureKnowledgeRejection = grant;
      const transport = createTauriRendererTransport();
      await transport.getRuntimeMode();
      expect(transport.disposableFixtureKnowledge).toBe(true);
      expect(transport.disposableFixtureKnowledgeRejection).toBeUndefined();
      const changeListener = vi.fn();
      transport.onEvent('knowledge:changed', changeListener);
      mocks.invoke.mockClear();
      await expect(transport.invoke(reject, decision)).rejects.toMatchObject({
        code: 'conflict',
      });
      mocks.channelHandlers[0](change);
      expect(changeListener).not.toHaveBeenCalled();
      expect(mocks.invoke).not.toHaveBeenCalled();
    },
  );

  it('registers before rejection and restores only scoped changes on a replacement transport', async () => {
    mocks.fixtureKnowledge = true;
    mocks.fixtureKnowledgeRejection = true;
    let release!: () => void;
    mocks.invoke.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const transport = createTauriRendererTransport();
    expect(transport.disposableFixtureKnowledgeRejection).toBeUndefined();
    await transport.getRuntimeMode();
    mocks.invoke.mockClear();
    const pending = transport.invoke(reject, decision);
    await transport.getRuntimeMode();
    await Promise.resolve();
    expect(mocks.invoke).not.toHaveBeenCalled();
    release();
    await pending;
    expect(transport.disposableFixtureKnowledgeRejection).toBe(true);
    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith(
      DEV_SHELL_BRIDGE_COMMANDS.invoke,
      { request: { channel: reject, payload: decision } },
    );
    mocks.invoke.mockClear();
    const invoke = transport.invoke.bind(transport) as RuntimeInvoke;
    for (const channel of [
      'knowledge:createProposal',
      'knowledge:acceptProposal',
      'knowledge:initialize',
      'knowledge:updateCatalog',
      '__harness:fixtureKnowledgeRejectionEnabled',
    ]) {
      await expect(invoke(channel, decision)).rejects.toMatchObject({
        code: 'conflict',
      });
    }
    expect(mocks.invoke).not.toHaveBeenCalled();
    const old = mocks.channelHandlers[0];
    const changed = vi.fn();
    const created = vi.fn();
    transport.onEvent('knowledge:proposalsCreated', created);
    const off = transport.onEvent('knowledge:changed', changed);
    for (const payload of [
      null,
      [],
      {},
      'dev-project',
      { projectId: 'foreign' },
      { ...project, reason: 'private' },
      { ...project, proposalId: decision.proposalId },
    ]) {
      old({ ...change, payload });
    }
    old({ ...change, extra: true });
    old({ ...change, event: 'knowledge:proposalsCreated' });
    expect(changed).not.toHaveBeenCalled();
    expect(created).not.toHaveBeenCalled();
    old(change);
    expect(changed).toHaveBeenCalledExactlyOnceWith(project);
    off();
    off();
    old(change);
    expect(changed).toHaveBeenCalledOnce();
    transport.onEvent('knowledge:changed', changed);
    window.dispatchEvent(new Event('pagehide'));
    const replacement = createTauriRendererTransport();
    await replacement.getRuntimeMode();
    const next = vi.fn();
    replacement.onEvent('knowledge:changed', next);
    old(change);
    mocks.channelHandlers[1](change);
    expect(changed).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledExactlyOnceWith(project);
    mocks.invoke.mockClear();
    await expect(transport.invoke(reject, decision)).rejects.toMatchObject({
      code: 'conflict',
    });
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('fails rejection closed on a failed feed and ignores stray delivery', async () => {
    mocks.fixtureKnowledge = true;
    mocks.fixtureKnowledgeRejection = true;
    mocks.invoke.mockRejectedValueOnce('private registration failure');
    const transport = createTauriRendererTransport();
    await transport.getRuntimeMode();
    const listener = vi.fn();
    transport.onEvent('knowledge:changed', listener);
    mocks.invoke.mockClear();
    await expect(transport.invoke(reject, decision)).rejects.toMatchObject({
      code: expect.stringMatching(/^(conflict|internal)$/),
    });
    mocks.channelHandlers[0](change);
    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
  });

  it('waits for the private event feed before forwarding any admitted Knowledge read', async () => {
    mocks.fixtureKnowledge = true;
    let release!: () => void;
    mocks.invoke.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const transport = createTauriRendererTransport();
    await transport.getRuntimeMode();
    expect(mocks.invoke).toHaveBeenCalledOnce();
    expect(mocks.invoke.mock.calls[0][0]).toBe(
      DEV_SHELL_BRIDGE_COMMANDS.streamStart,
    );
    mocks.invoke.mockClear();
    const pending = knowledgeReads.map(([route, request]) =>
      transport.invoke(route, request),
    );
    await transport.getRuntimeMode();
    await Promise.resolve();
    expect(mocks.invoke).not.toHaveBeenCalled();
    release();
    await Promise.all(pending);
    expect(mocks.invoke.mock.calls).toEqual(
      knowledgeReads.map(([channel, payload]) => [
        DEV_SHELL_BRIDGE_COMMANDS.invoke,
        { request: { channel, payload } },
      ]),
    );
  });

  it('fails every Knowledge read closed if Settings invalidations cannot register', async () => {
    mocks.fixtureKnowledge = true;
    mocks.invoke.mockRejectedValueOnce('/private/feed-diagnostic');
    const transport = createTauriRendererTransport();
    await transport.getRuntimeMode();
    mocks.invoke.mockClear();
    for (const [route, request] of knowledgeReads) {
      await expect(transport.invoke(route, request)).rejects.toMatchObject({
        code: 'internal',
        message: 'Tauri development-shell call failed.',
      });
    }
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('only forwards fixture Knowledge reads after exact native admission', async () => {
    mocks.fixtureKnowledge = true;
    const transport = createTauriRendererTransport();
    expect(transport.disposableFixtureKnowledge).toBeUndefined();
    await transport.getRuntimeMode();
    expect(transport.disposableFixtureKnowledge).toBe(true);
    mocks.invoke.mockClear();
    for (const [channel, payload] of knowledgeReads) {
      await transport.invoke(channel, payload);
      expect(mocks.invoke).toHaveBeenLastCalledWith('dev_shell_invoke', {
        request: { channel, payload },
      });
    }
    const invoke = transport.invoke.bind(transport) as RuntimeInvoke;
    for (const channel of [
      'knowledge:initialize',
      'knowledge:importZip',
      'knowledge:lint',
      'knowledge:createProposal',
      'knowledge:acceptProposal',
      'knowledge:rejectProposal',
      'knowledge:updateCatalog',
      'knowledge:qmdStatus',
      '__harness:fixtureKnowledgeEnabled',
    ]) {
      await expect(invoke(channel, project)).rejects.toMatchObject({
        code: 'conflict',
      });
    }
    expect(mocks.invoke).toHaveBeenCalledTimes(knowledgeReads.length);
    window.dispatchEvent(new Event('pagehide'));
    mocks.invoke.mockClear();
    for (const [channel, payload] of knowledgeReads) {
      await expect(transport.invoke(channel, payload)).rejects.toMatchObject({
        code: 'conflict',
      });
    }
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it.each([
    ['synthetic', false, false, false],
    ['synthetic', 'true', false, false],
    ['synthetic', true, true, false],
    ['synthetic', true, false, true],
    ['imported-read-only', true, false, false],
    ['imported-repository-read-only', true, false, false],
  ] as const)(
    'blocks Knowledge in %s with grant %s, runs %s, sign-in %s',
    async (mode, knowledge, runs, signIn) => {
      mockRuntimeMode(mode);
      mocks.fixtureKnowledge = knowledge;
      mocks.fixtureKnowledgeRejection = true;
      mocks.fixtureRuns = runs;
      mocks.agentSignIn = signIn;
      const transport = createTauriRendererTransport();
      await transport.getRuntimeMode();
      expect(transport.disposableFixtureKnowledge).toBeUndefined();
      mocks.invoke.mockClear();
      const listener = vi.fn();
      expect(transport.disposableFixtureKnowledgeRejection).toBeUndefined();
      transport.onEvent('knowledge:changed', listener);
      mocks.channelHandlers[0](change);
      expect(listener).not.toHaveBeenCalled();
      await expect(transport.invoke(reject, decision)).rejects.toMatchObject({
        code: 'conflict',
      });
      for (const [channel, payload] of knowledgeReads) {
        await expect(transport.invoke(channel, payload)).rejects.toMatchObject({
          code: 'conflict',
        });
      }
      expect(mocks.invoke).not.toHaveBeenCalled();
    },
  );

  it('only forwards fixture runs after the native broker advertises the grant', async () => {
    const req = { workspaceId: 'dev-workspace' };
    await expect(
      createTauriRendererTransport().invoke('run:list', req),
    ).rejects.toMatchObject({ code: 'conflict' });
    mocks.fixtureRuns = true;
    const transport = createTauriRendererTransport();
    await transport.getRuntimeMode();
    expect(transport.disposableFixtureRuns).toBe(true);
    mocks.invoke.mockResolvedValue([]);
    await expect(transport.invoke('run:list', req)).resolves.toEqual([]);
    expect(mocks.invoke).toHaveBeenCalledWith('dev_shell_invoke', {
      request: { channel: 'run:list', payload: req },
    });
    const chunks: unknown[] = [];
    const stream = transport.subscribeStream(
      'run:start',
      { ...req, scriptName: 'fixture-a' },
      (chunk) => chunks.push(chunk),
    );
    await vi.waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'dev_shell_stream_start',
        expect.objectContaining({
          request: expect.objectContaining({ channel: 'run:start' }),
        }),
      ),
    );
    mocks.channelHandlers.at(-1)?.({
      t: 'chunk',
      chunk: { kind: 'started', runId: 'run-a' },
    });
    mocks.channelHandlers.at(-1)?.({ t: 'end' });
    await stream;
    expect(chunks).toEqual([{ kind: 'started', runId: 'run-a' }]);
  });

  it('gates agent connections to an admitted synthetic window', async () => {
    const fallback = createTauriRendererTransport();
    await fallback.getRuntimeMode();
    expect(fallback.disposableAgentConnections).toBeUndefined();
    await expect(
      fallback.invoke('harness:list', undefined),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(
      fallback.disconnectDisposableAgent('claude'),
    ).rejects.toMatchObject({ code: 'conflict' });

    mocks.agentSignIn = true;
    for (const mode of [
      'imported-read-only',
      'imported-repository-read-only',
    ] as const) {
      mockRuntimeMode(mode);
      const imported = createTauriRendererTransport();
      await imported.getRuntimeMode();
      expect(imported.disposableAgentConnections).toBeUndefined();
      await expect(
        imported.invoke('harness:list', undefined),
      ).rejects.toMatchObject({ code: 'conflict' });
    }
  });

  it('admits only the provider connection operations in the authentication shell', async () => {
    mocks.agentSignIn = true;
    const transport = createTauriRendererTransport();
    await transport.getRuntimeMode();
    expect(transport.disposableAgentConnections).toBe(true);
    mocks.invoke.mockClear();
    await transport.invoke('harness:list', undefined);
    await transport.disconnectDisposableAgent('codex');
    const invoke = transport.invoke.bind(transport) as RuntimeInvoke;
    for (const [route, payload] of [
      ['pty:write', { ptyId: 'terminal', data: 'text' }],
      ['notifications:previewSound', { sound: 'ping' }],
      ['workspace:update', { id: 'dev-workspace', name: 'Changed' }],
      ['project:add', { localPath: '/arbitrary' }],
      ['agent:revealClaudeApiKey', undefined],
    ] as const) {
      await expect(invoke(route, payload)).rejects.toMatchObject({
        code: 'conflict',
      });
    }
    expect(
      mocks.invoke.mock.calls.map(([, value]) => value.request.channel),
    ).toEqual(['harness:list', '__harness:disconnectDisposableAgent']);
  });

  it('never emits a raw provider frame or a result for a different provider', async () => {
    mocks.agentSignIn = true;
    const transport = createTauriRendererTransport();
    await transport.getRuntimeMode();
    const eventFeedCount = mocks.channelHandlers.length;
    const chunk = vi.fn();
    const result = transport.subscribeStream(
      'onboarding:login',
      { provider: 'codex', method: 'cli' },
      chunk,
    );
    const rejected = expect(result).rejects.toMatchObject({
      code: expect.any(String),
    });
    await vi.waitFor(() =>
      expect(mocks.channelHandlers).toHaveLength(eventFeedCount + 1),
    );
    mocks.channelHandlers[eventFeedCount]?.({
      t: 'chunk',
      chunk: { kind: 'data', data: 'secret-canary' },
    });
    mocks.channelHandlers[eventFeedCount]?.({
      t: 'chunk',
      chunk: { kind: 'finished', provider: 'claude', authenticated: true },
    });
    mocks.channelHandlers[eventFeedCount]?.({ t: 'end' });
    await rejected;
    expect(chunk).not.toHaveBeenCalled();
  });

  it('waits for verified auth cancellation and retries only a cancel sent before stream registration', async () => {
    mocks.agentSignIn = true;
    const transport = createTauriRendererTransport();
    await transport.getRuntimeMode();
    const controller = new AbortController();
    let acknowledgeStart: () => void = () => undefined;
    let acknowledgeCleanup: () => void = () => undefined;
    const start = new Promise<void>((resolve) => {
      acknowledgeStart = resolve;
    });
    const cleanup = new Promise<boolean>((resolve) => {
      acknowledgeCleanup = () => resolve(true);
    });
    const cancel = vi
      .fn()
      .mockResolvedValue(true)
      .mockResolvedValueOnce(false)
      .mockReturnValueOnce(cleanup);
    mocks.invoke.mockImplementation((command) => {
      if (command === DEV_SHELL_BRIDGE_COMMANDS.streamStart) return start;
      if (command === DEV_SHELL_BRIDGE_COMMANDS.streamCancel) return cancel();
      return Promise.resolve(undefined);
    });
    const result = transport.subscribeStream(
      'onboarding:login',
      { provider: 'claude', method: 'cli' },
      vi.fn(),
      { signal: controller.signal },
    );
    let settled = false;
    const outcome = result.catch((error: unknown) => {
      settled = true;
      return error;
    });
    await vi.waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        DEV_SHELL_BRIDGE_COMMANDS.streamStart,
        expect.objectContaining({
          request: expect.objectContaining({ channel: 'onboarding:login' }),
        }),
      ),
    );
    controller.abort();
    await vi.waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
    expect(settled).toBe(false);
    acknowledgeStart();
    await vi.waitFor(() => expect(cancel).toHaveBeenCalledTimes(2));
    expect(settled).toBe(false);
    acknowledgeCleanup();
    await expect(outcome).resolves.toMatchObject({ name: 'AbortError' });
  });

  it.each<[channel: string, request: unknown, payload: unknown]>([
    ...settingsCommands,
    ['app:ping', undefined, null],
    ['project:list', undefined, null],
    ['project:pickDirectory', undefined, null],
    [
      'project:add',
      { localPath: 'fixture-selector' },
      { localPath: 'fixture-selector' },
    ],
    [
      'project:remove',
      { projectId: 'fixture-project' },
      { projectId: 'fixture-project' },
    ],
    [
      'project:listBranches',
      { projectId: 'project-1' },
      { projectId: 'project-1' },
    ],
    [
      'project:getCurrentBranch',
      { projectId: 'project-1' },
      { projectId: 'project-1' },
    ],
    ['workspace:list', { projectId: 'project-1' }, { projectId: 'project-1' }],
    ['workspace:get', { id: 'workspace-1' }, { id: 'workspace-1' }],
    [
      'workspace:suggestNames',
      { projectId: 'project-1' },
      { projectId: 'project-1' },
    ],
    ['workspace:archivePreview', { id: 'workspace-1' }, { id: 'workspace-1' }],
    ['workspace:archive', { id: 'workspace-1' }, { id: 'workspace-1' }],
    ['workspace:restore', { id: 'workspace-1' }, { id: 'workspace-1' }],
    [
      'workspace:update',
      { id: 'workspace-1', name: 'Renamed' },
      { id: 'workspace-1', name: 'Renamed' },
    ],
    [
      'github:getWorkspacePr',
      { workspaceId: 'workspace-1' },
      { workspaceId: 'workspace-1' },
    ],
    [
      'github:getPrWorkspace',
      { workspaceId: 'workspace-1' },
      { workspaceId: 'workspace-1' },
    ],
    [
      'github:getPrActivityPage',
      { workspaceId: 'workspace-1', cursor: 'cursor-1' },
      { workspaceId: 'workspace-1', cursor: 'cursor-1' },
    ],
    ['github:listPrs', { projectId: 'project-1' }, { projectId: 'project-1' }],
    [
      'github:listIssues',
      { projectId: 'project-1' },
      { projectId: 'project-1' },
    ],
    [
      'pty:write',
      { ptyId: 'pty-1', data: 'hello' },
      { ptyId: 'pty-1', data: 'hello' },
    ],
    [
      'pty:resize',
      { ptyId: 'pty-1', cols: 120, rows: 40 },
      { ptyId: 'pty-1', cols: 120, rows: 40 },
    ],
    ['pty:close', { ptyId: 'pty-1' }, { ptyId: 'pty-1' }],
    [
      'pty:requestClose',
      { ptyId: '01234567-1234-4567-8123-012345678901' },
      { ptyId: '01234567-1234-4567-8123-012345678901' },
    ],
  ])('allows reviewed command %s', async (channel, request, payload) => {
    const invoke = invokeRuntime();
    mocks.invoke.mockResolvedValue('ok');

    await expect(invoke(channel, request)).resolves.toBe('ok');
    expect(mocks.invoke).toHaveBeenCalledWith(
      DEV_SHELL_BRIDGE_COMMANDS.invoke,
      { request: { channel, payload } },
    );
  });

  it.each([
    'app:info',
    'settings:schema',
    'git:sshKeys',
    'terminal:listActions',
    'workspace:setBaseBranch',
    'run:stop',
    'github:connect',
    'github:accounts',
    'github:disconnect',
    'github:cliStatus',
    'github:connectGhCli',
    'github:logoutGhCli',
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
    'github:openPrUrl',
    'pr:open',
    'pr:push',
    'pr:merge',
  ])('rejects unsupported command %s before Rust', async (channel) => {
    await expect(invokeRuntime()(channel, undefined)).rejects.toMatchObject({
      code: 'conflict',
      message: 'Capability unavailable in the Tauri development shell.',
    });
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it.each(['imported-read-only', 'imported-repository-read-only'] as const)(
    'keeps project registration outside %s',
    async (mode) => {
      mockRuntimeMode(mode);
      const invoke = invokeRuntime();
      await expect(
        invoke('project:pickDirectory', undefined),
      ).rejects.toMatchObject({ code: 'conflict' });
      await expect(
        invoke('project:add', { localPath: 'fixture-selector' }),
      ).rejects.toMatchObject({ code: 'conflict' });
      await expect(
        invoke('project:remove', { projectId: 'fixture-project' }),
      ).rejects.toMatchObject({ code: 'conflict' });
      expect(mocks.invoke).not.toHaveBeenCalled();
    },
  );

  it('limits imported mode to four reads without registering events or streams', async () => {
    mockRuntimeMode('imported-read-only');
    const transport = createTauriRendererTransport();
    const listener = vi.fn();
    transport.onEvent('workspace:updated', listener);

    await expect(transport.invoke('project:list', undefined)).resolves.toBe(
      undefined,
    );
    await expect(
      transport.invoke('workspace:get', { id: 'dynamic-workspace' }),
    ).resolves.toBeUndefined();
    await expect(
      transport.invoke('workspace:update', {
        id: 'dynamic-workspace',
        name: 'private-name',
      }),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(
      transport.invoke('project:getCurrentBranch', {
        projectId: 'dynamic-project',
      }),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(
      transport.subscribeStream(
        'pty:open',
        { workspaceId: 'dynamic-workspace' },
        vi.fn(),
      ),
    ).rejects.toMatchObject({ code: 'conflict' });

    mocks.channelHandlers[0]?.({
      t: 'event',
      event: 'workspace:updated',
      payload: { workspace: { id: 'must-not-deliver' } },
    });
    expect(listener).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('pagehide'));
    expect(
      mocks.invoke.mock.calls.every(
        ([command]) => command === DEV_SHELL_BRIDGE_COMMANDS.invoke,
      ),
    ).toBe(true);
    expect(
      mocks.invoke.mock.calls.filter(
        ([command, args]) =>
          command === DEV_SHELL_BRIDGE_COMMANDS.invoke &&
          (args as { request?: { channel?: string } }).request?.channel !==
            '__harness:runtimeMode',
      ),
    ).toHaveLength(2);
  });

  it('allows the typed branch read only in opted-in imported mode and keeps other capabilities closed', async () => {
    mockRuntimeMode('imported-repository-read-only');
    const transport = createTauriRendererTransport();
    const listener = vi.fn();
    transport.onEvent('workspace:updated', listener);
    await expect(transport.getRuntimeMode()).resolves.toBe(
      'imported-repository-read-only',
    );

    const projectId = 'imported-project';
    const request = { projectId };
    mocks.invoke.mockResolvedValueOnce({ branch: 'feature/live' });
    await expect(
      transport.invoke('project:getCurrentBranch', request),
    ).resolves.toEqual({ branch: 'feature/live' });

    const invoke = transport.invoke.bind(transport) as RuntimeInvoke;
    for (const channel of [
      '__harness:authorizedRepositoryProject',
      'project:listBranches',
      'github:listPrs',
      'workspace:update',
      'pty:write',
    ]) {
      await expect(invoke(channel, request)).rejects.toMatchObject({
        code: 'conflict',
      });
    }
    await expect(
      transport.subscribeStream(
        'pty:open',
        { workspaceId: 'imported-workspace' },
        vi.fn(),
      ),
    ).rejects.toMatchObject({ code: 'conflict' });
    mocks.channelHandlers[0]?.({
      t: 'event',
      event: 'workspace:updated',
      payload: { workspace: { id: 'must-not-deliver' } },
    });
    window.dispatchEvent(new Event('pagehide'));
    expect(listener).not.toHaveBeenCalled();
    expect(mocks.invoke.mock.calls).toEqual([
      [
        DEV_SHELL_BRIDGE_COMMANDS.invoke,
        {
          request: { channel: 'project:getCurrentBranch', payload: request },
        },
      ],
    ]);
  });

  it('fails closed when Rust returns an invalid private runtime mode', async () => {
    mocks.runtimeMode = 'write-enabled';
    const transport = createTauriRendererTransport();

    await expect(transport.invoke('app:ping', undefined)).rejects.toMatchObject(
      {
        code: 'internal',
        message: 'Tauri development-shell mode failed.',
      },
    );
    expect(
      mocks.invoke.mock.calls.filter(
        ([command]) => command === DEV_SHELL_BRIDGE_COMMANDS.streamStart,
      ),
    ).toHaveLength(0);
  });

  it('does not register an event feed when disposed before mode resolution', async () => {
    let resolveMode: ((mode: 'synthetic') => void) | undefined;
    mocks.runtimeMode = new Promise<'synthetic'>((resolve) => {
      resolveMode = resolve;
    });
    const transport = createTauriRendererTransport();

    window.dispatchEvent(new Event('beforeunload'));
    resolveMode?.('synthetic');
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(
      mocks.invoke.mock.calls.filter(
        ([command]) => command === DEV_SHELL_BRIDGE_COMMANDS.streamStart,
      ),
    ).toHaveLength(0);
    await expect(transport.invoke('app:ping', undefined)).rejects.toMatchObject(
      {
        code: 'conflict',
        message: 'Tauri development-shell renderer transport is closed.',
      },
    );
  });

  it('revives serialized JSON errors but collapses raw privileged failures', async () => {
    const invoke = invokeRuntime();
    mocks.invoke
      .mockRejectedValueOnce(
        JSON.stringify({
          __appError: true,
          code: 'invalid_input',
          message: 'bounded rejection',
          details: { field: 'id' },
        }),
      )
      .mockRejectedValueOnce('/private/profile/path');

    const first = invoke('app:ping', undefined);
    await expect(first).rejects.toBeInstanceOf(AppError);
    await expect(first).rejects.toMatchObject({
      code: 'invalid_input',
      message: 'bounded rejection',
      details: { field: 'id' },
    });
    await expect(invoke('app:ping', undefined)).rejects.toMatchObject({
      code: 'internal',
      message: 'Tauri development-shell call failed.',
      details: undefined,
    });
  });

  it('registers one private event feed and isolates exact workspace listeners', async () => {
    const transport = createTauriRendererTransport();
    const first = vi.fn();
    const throwing = vi.fn(() => {
      throw new Error('consumer failed');
    });
    const unsubscribeFirst = transport.onEvent('workspace:updated', first);
    const unsubscribeThrowing = transport.onEvent(
      'workspace:updated',
      throwing,
    );
    const settingsChanged = vi.fn();
    const unsubscribeSettings = transport.onEvent(
      'settings:changed',
      settingsChanged,
    );

    await Promise.resolve();
    expect(mocks.invoke).toHaveBeenCalledWith(
      DEV_SHELL_BRIDGE_COMMANDS.streamStart,
      {
        request: {
          id: '00000000-0000-4000-8000-000000000006',
          channel: '__harness:workspaceEvents',
          arg: null,
        },
        onEvent: expect.anything(),
      },
    );

    mocks.channelHandlers[0]?.(null);
    for (const payload of [null, [], { keyPath: 'appearance.theme' }]) {
      mocks.channelHandlers[0]?.({
        t: 'event',
        event: 'settings:changed',
        payload,
      });
    }
    expect(settingsChanged).not.toHaveBeenCalled();
    mocks.channelHandlers[0]?.({
      t: 'event',
      event: 'settings:changed',
      payload: {},
    });
    expect(settingsChanged).toHaveBeenCalledExactlyOnceWith({});
    expect(first).not.toHaveBeenCalled();
    mocks.channelHandlers[0]?.({
      t: 'event',
      event: 'workspace:updated',
      payload: {},
      privatePath: '/private/profile',
    });

    mocks.channelHandlers[0]?.({
      t: 'event',
      event: 'workspace:updated',
      payload: { workspace: { id: 'workspace-1' } },
    });
    expect(first).toHaveBeenCalledOnce();
    expect(throwing).toHaveBeenCalledOnce();

    unsubscribeFirst();
    unsubscribeFirst();
    unsubscribeThrowing();
    unsubscribeSettings();
    mocks.channelHandlers[0]?.({
      t: 'event',
      event: 'settings:changed',
      payload: {},
    });
    expect(settingsChanged).toHaveBeenCalledTimes(1);
    mocks.channelHandlers[0]?.({
      t: 'event',
      event: 'workspace:updated',
      payload: { workspace: { id: 'late' } },
    });
    expect(first).toHaveBeenCalledOnce();
  });

  it('cancels the private feed once and detaches stale delivery on page exit', async () => {
    const transport = createTauriRendererTransport();
    const listener = vi.fn();
    const settingsChanged = vi.fn();
    transport.onEvent('workspace:updated', listener);
    transport.onEvent('settings:changed', settingsChanged);
    const deliver = mocks.channelHandlers[0];
    await Promise.resolve();

    window.dispatchEvent(new Event('pagehide'));
    window.dispatchEvent(new Event('beforeunload'));
    deliver?.({
      t: 'event',
      event: 'workspace:updated',
      payload: { workspace: { id: 'late' } },
    });

    expect(listener).not.toHaveBeenCalled();
    deliver?.({ t: 'event', event: 'settings:changed', payload: {} });
    expect(settingsChanged).not.toHaveBeenCalled();
    expect(
      mocks.invoke.mock.calls.filter(
        ([command]) => command === DEV_SHELL_BRIDGE_COMMANDS.streamCancel,
      ),
    ).toEqual([
      [
        DEV_SHELL_BRIDGE_COMMANDS.streamCancel,
        { request: { id: '00000000-0000-4000-8000-000000000006' } },
      ],
    ]);
    await expect(transport.invoke('app:ping', undefined)).rejects.toMatchObject(
      {
        code: 'conflict',
        message: 'Tauri development-shell renderer transport is closed.',
      },
    );
  });

  it('allows a replacement transport after unload without duplicate delivery', async () => {
    vi.spyOn(globalThis.crypto, 'randomUUID')
      .mockReturnValueOnce('00000000-0000-4000-8000-000000000061')
      .mockReturnValueOnce('00000000-0000-4000-8000-000000000062');
    const stale = createTauriRendererTransport();
    const staleListener = vi.fn();
    stale.onEvent('workspace:created', staleListener);
    const staleDeliver = mocks.channelHandlers[0];

    await stale.getRuntimeMode();
    window.dispatchEvent(new Event('pagehide'));
    const replacement = createTauriRendererTransport();
    const replacementListener = vi.fn();
    replacement.onEvent('workspace:created', replacementListener);
    const replacementDeliver = mocks.channelHandlers[1];
    staleDeliver?.({
      t: 'event',
      event: 'workspace:created',
      payload: { workspace: { id: 'stale' } },
    });
    replacementDeliver?.({
      t: 'event',
      event: 'workspace:created',
      payload: { workspace: { id: 'current' } },
    });

    expect(staleListener).not.toHaveBeenCalled();
    expect(replacementListener).toHaveBeenCalledOnce();
    expect(mocks.invoke).toHaveBeenCalledWith(
      DEV_SHELL_BRIDGE_COMMANDS.streamCancel,
      { request: { id: '00000000-0000-4000-8000-000000000061' } },
    );
    expect(
      mocks.invoke.mock.calls.filter(
        ([command]) => command === DEV_SHELL_BRIDGE_COMMANDS.streamStart,
      ),
    ).toHaveLength(2);
  });

  it('keeps the feed live when the same page enters the back-forward cache', () => {
    const transport = createTauriRendererTransport();
    const listener = vi.fn();
    transport.onEvent('workspace:status', listener);

    window.dispatchEvent(
      new PageTransitionEvent('pagehide', { persisted: true }),
    );
    mocks.channelHandlers[0]?.({
      t: 'event',
      event: 'workspace:status',
      payload: { workspaceId: 'workspace-1', status: 'idle' },
    });

    expect(listener).toHaveBeenCalledOnce();
    expect(
      mocks.invoke.mock.calls.filter(
        ([command]) => command === DEV_SHELL_BRIDGE_COMMANDS.streamCancel,
      ),
    ).toHaveLength(0);
  });

  it('fails lifecycle work closed when the event feed cannot register', async () => {
    mocks.invoke.mockRejectedValueOnce('/private/event/failure');
    const transport = createTauriRendererTransport();

    await expect(
      transport.invoke('workspace:archivePreview', { id: 'workspace-1' }),
    ).rejects.toMatchObject({
      code: 'internal',
      message: 'Tauri development-shell call failed.',
    });
  });

  it('does not forward lifecycle work before the private event feed is ready', async () => {
    let releaseEventFeed: (() => void) | undefined;
    mocks.invoke
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            releaseEventFeed = resolve;
          }),
      )
      .mockResolvedValueOnce('updated');
    const transport = createTauriRendererTransport();
    mocks.invoke.mockClear();

    const pending = transport.invoke('workspace:update', {
      id: 'workspace-1',
      name: 'Renamed',
    });
    await Promise.resolve();
    expect(mocks.invoke).not.toHaveBeenCalled();

    releaseEventFeed?.();
    await expect(pending).resolves.toBe('updated');
    expect(mocks.invoke).toHaveBeenCalledWith(
      DEV_SHELL_BRIDGE_COMMANDS.invoke,
      expect.objectContaining({
        request: expect.objectContaining({ channel: 'workspace:update' }),
      }),
    );
  });

  it('keeps unsupported events inert and file paths unavailable', () => {
    const transport = createTauriRendererTransport();
    const callback = vi.fn();
    const unsubscribe = transport.onEvent('diff:changed', callback);
    mocks.channelHandlers[0]?.({
      t: 'event',
      event: 'diff:changed',
      payload: { workspaceId: 'dev-workspace' },
    });

    expect(unsubscribe()).toBeUndefined();
    expect(callback).not.toHaveBeenCalled();
    expect(() =>
      transport.getPathForFile(new File(['drop'], 'drop.txt')),
    ).toThrow(
      expect.objectContaining({
        code: 'conflict',
        message: 'File paths are unavailable in the Tauri development shell.',
      }),
    );
  });
});

describe('Tauri development-shell PTY Channel', () => {
  it.each(['workspace:create', 'workspace:archiveStream'])(
    'forwards reviewed lifecycle stream %s only after event registration',
    async (streamChannel) => {
      const stream = streamRuntime();
      const chunks: unknown[] = [];
      const pending = stream(
        streamChannel,
        { projectId: 'dev-project', workspaceId: 'dev-workspace' },
        (chunk) => chunks.push(chunk),
      );
      await vi.waitFor(() => expect(mocks.channelHandlers).toHaveLength(2));
      const deliver = mocks.channelHandlers.at(-1);

      deliver?.({ t: 'chunk', chunk: { kind: 'progress', phase: 'git' } });
      deliver?.({ t: 'end' });
      await expect(pending).resolves.toBeUndefined();
      expect(chunks).toEqual([{ kind: 'progress', phase: 'git' }]);
      expect(mocks.invoke).toHaveBeenCalledWith(
        DEV_SHELL_BRIDGE_COMMANDS.streamStart,
        expect.objectContaining({
          request: expect.objectContaining({ channel: streamChannel }),
        }),
      );
    },
  );

  it('delivers started/data in order and ignores late frames', async () => {
    mocks.invoke.mockResolvedValue(undefined);
    const chunks: unknown[] = [];
    const pending = streamRuntime()(
      'pty:open',
      { workspaceId: 'workspace-1', cols: 80, rows: 24 },
      (chunk) => chunks.push(chunk),
    );
    await vi.waitFor(() => expect(mocks.channelHandlers).toHaveLength(2));
    const deliver = mocks.channelHandlers.at(-1);
    expect(deliver).toBeTypeOf('function');

    deliver?.({ t: 'chunk', chunk: { kind: 'started', ptyId: 'pty-1' } });
    deliver?.({ t: 'chunk', chunk: { kind: 'data', data: 'ready\r\n' } });
    deliver?.({ t: 'end' });
    deliver?.({ t: 'chunk', chunk: { kind: 'data', data: 'late' } });
    await pending;

    expect(chunks).toEqual([
      { kind: 'started', ptyId: 'pty-1' },
      { kind: 'data', data: 'ready\r\n' },
    ]);
    expect(mocks.invoke).toHaveBeenCalledWith(
      DEV_SHELL_BRIDGE_COMMANDS.streamStart,
      {
        request: {
          id: '00000000-0000-4000-8000-000000000006',
          channel: 'pty:open',
          arg: { workspaceId: 'workspace-1', cols: 80, rows: 24 },
        },
        onEvent: expect.anything(),
      },
    );
  });

  it('rejects every other stream before allocating a Channel', async () => {
    await expect(
      streamRuntime()('run:start', { workspaceId: 'workspace-1' }, vi.fn()),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(mocks.channelHandlers).toHaveLength(1);
  });

  it('does not start or cancel an already-aborted stream', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      streamRuntime()('pty:open', { workspaceId: 'workspace-1' }, vi.fn(), {
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(mocks.channelHandlers).toHaveLength(1);
  });

  it('cancels once, rejects once, and ignores late frames after abort', async () => {
    mocks.invoke.mockResolvedValue(undefined);
    const controller = new AbortController();
    const onChunk = vi.fn();
    let rejections = 0;
    const pending = streamRuntime()(
      'pty:open',
      { workspaceId: 'workspace-1' },
      onChunk,
      { signal: controller.signal },
    ).catch((reason: unknown) => {
      rejections += 1;
      throw reason;
    });
    await vi.waitFor(() => expect(mocks.channelHandlers).toHaveLength(2));
    const deliver = mocks.channelHandlers.at(-1);
    deliver?.({ t: 'chunk', chunk: { kind: 'started', ptyId: 'pty-1' } });

    controller.abort();
    controller.abort();
    deliver?.({ t: 'chunk', chunk: { kind: 'data', data: 'late' } });
    deliver?.({ t: 'end' });

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(onChunk).toHaveBeenCalledOnce();
    expect(rejections).toBe(1);
    expect(
      mocks.invoke.mock.calls.filter(
        ([command]) => command === DEV_SHELL_BRIDGE_COMMANDS.streamCancel,
      ),
    ).toHaveLength(1);
  });

  it('does not cancel when completion wins the abort race', async () => {
    mocks.invoke.mockResolvedValue(undefined);
    const controller = new AbortController();
    const pending = streamRuntime()(
      'pty:open',
      { workspaceId: 'workspace-1' },
      vi.fn(),
      { signal: controller.signal },
    );
    await vi.waitFor(() => expect(mocks.channelHandlers).toHaveLength(2));
    mocks.channelHandlers.at(-1)?.({ t: 'end' });

    controller.abort();
    await pending;

    expect(
      mocks.invoke.mock.calls.filter(
        ([command]) => command === DEV_SHELL_BRIDGE_COMMANDS.streamCancel,
      ),
    ).toHaveLength(0);
  });

  it('cancels and reports one bounded error when a consumer throws', async () => {
    mocks.invoke.mockResolvedValue(undefined);
    const pending = streamRuntime()(
      'pty:open',
      { workspaceId: 'workspace-1' },
      () => {
        throw new Error('/private/terminal/output');
      },
    );
    await vi.waitFor(() => expect(mocks.channelHandlers).toHaveLength(2));

    mocks.channelHandlers.at(-1)?.({
      t: 'chunk',
      chunk: { kind: 'started', ptyId: 'pty-1' },
    });
    mocks.channelHandlers.at(-1)?.({ t: 'end' });

    await expect(pending).rejects.toMatchObject({
      code: 'internal',
      message: 'stream consumer failed',
    });
    expect(
      mocks.invoke.mock.calls.filter(
        ([command]) => command === DEV_SHELL_BRIDGE_COMMANDS.streamCancel,
      ),
    ).toHaveLength(1);
  });

  it('revives a stream error and ignores a later start rejection', async () => {
    const stream = streamRuntime();
    let rejectStart: ((reason: unknown) => void) | undefined;
    mocks.invoke.mockImplementation((command: string) =>
      command === DEV_SHELL_BRIDGE_COMMANDS.streamStart
        ? new Promise<void>((_resolve, reject) => {
            rejectStart = reject;
          })
        : Promise.resolve(),
    );
    let settlements = 0;
    const pending = stream(
      'pty:open',
      { workspaceId: 'workspace-1' },
      vi.fn(),
    ).catch((reason: unknown) => {
      settlements += 1;
      throw reason;
    });
    await vi.waitFor(() => expect(mocks.channelHandlers).toHaveLength(2));
    mocks.channelHandlers.at(-1)?.({
      t: 'error',
      error: {
        __appError: true,
        code: 'invalid_input',
        message: 'PTY rejected',
      },
    });
    rejectStart?.('/private/late/failure');

    await expect(pending).rejects.toMatchObject({
      code: 'invalid_input',
      message: 'PTY rejected',
    });
    expect(settlements).toBe(1);
  });
});

describe('offline Git staging authority', () => {
  const workspaceId = 'dev-workspace';
  const scope = { workspaceId };
  const path = 'partial.txt';
  const file = { workspaceId, path, area: 'staged' } as const;
  const value = { staged: [{ path }], unstaged: [{ path }] };
  const frame = { t: 'event', event: 'diff:changed', payload: scope, list: 19 };
  async function setup() {
    mocks.fixtureGitStaging = true;
    const client = createTauriRendererTransport();
    await client.getRuntimeMode();
    expect(client.disposableFixtureGitStaging).toBe(true);
    expect(client.disposableFixtureDiff).toBeUndefined();
    expect(client.disposableFixtureGitWorkbench).toBeUndefined();
    expect(client.disposableFixtureChat).toBeUndefined();
    const invoke = client.invoke.bind(client) as unknown as RuntimeInvoke;
    const deliver = mocks.channelHandlers.at(-1)!;
    mocks.invoke.mockClear();
    const refresh = async (list = 19) => {
      mocks.invoke.mockResolvedValueOnce({ list, value });
      await expect(invoke('git:workingChanges', scope)).resolves.toStrictEqual(
        value,
      );
    };
    return { client, invoke, deliver, refresh };
  }

  function holdBridge() {
    let resolve!: (value: unknown) => void;
    let reject!: (reason: unknown) => void;
    const pending = new Promise<unknown>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    const started = new Promise<void>((start) => {
      mocks.invoke.mockImplementationOnce(() => {
        start();
        return pending;
      });
    });
    return { started, resolve, reject };
  }
  it('fails closed on missing, malformed and conflicting review grants', async () => {
    for (const [staging, workbench, diff] of [
      [undefined, false, false],
      [null, false, false],
      ['true', false, false],
      [true, true, false],
      [true, false, true],
      [true, false, null],
    ]) {
      mocks.fixtureGitStaging = staging;
      mocks.fixtureGitWorkbench = workbench;
      mocks.fixtureDiff = diff;
      const client = createTauriRendererTransport();
      await expect(client.getRuntimeMode()).rejects.toMatchObject({
        code: 'conflict',
      });
      expect(client.disposableFixtureGitStaging).toBeUndefined();
      await expect(client.invoke('git:stage', scope)).rejects.toMatchObject({
        code: 'conflict',
      });
    }
  });

  it.each([
    'synthetic',
    'imported-read-only',
    'imported-repository-read-only',
    'workbench',
    'diff',
  ] as const)('keeps moves and their event out of %s', async (mode) => {
    mocks.fixtureGitWorkbench = mode === 'workbench';
    mocks.fixtureDiff = mode === 'diff';
    if (
      mode === 'imported-read-only' ||
      mode === 'imported-repository-read-only'
    )
      mockRuntimeMode(mode);
    const client = createTauriRendererTransport();
    await client.getRuntimeMode();
    expect(client.disposableFixtureGitStaging).toBeUndefined();
    const listener = vi.fn();
    client.onEvent('diff:changed', listener);
    mocks.invoke.mockClear();
    for (const channel of ['git:stage', 'git:unstage'] as const) {
      await expect(client.invoke(channel, scope)).rejects.toMatchObject({
        code: 'conflict',
      });
    }
    mocks.channelHandlers[0](frame);
    expect(listener).not.toHaveBeenCalled();
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('binds previews and a snapshot of paths to the displayed list and preserves omitted All', async () => {
    const { invoke, refresh } = await setup();
    await expect(invoke('git:stage', scope)).rejects.toMatchObject({
      code: 'conflict',
    });
    await refresh();
    await invoke('git:fileChange', file);
    expect(mocks.invoke).toHaveBeenLastCalledWith(
      DEV_SHELL_BRIDGE_COMMANDS.invoke,
      {
        request: {
          channel: 'git:fileChange',
          payload: { arg: file, list: 19 },
        },
      },
    );
    const paths = [path, 'notes.txt', path];
    mocks.invoke.mockResolvedValueOnce(null);
    const move = invoke('git:stage', { workspaceId, paths });
    paths.splice(0, 3, 'other');
    await expect(move).resolves.toBeUndefined();
    expect(mocks.invoke).toHaveBeenLastCalledWith(
      DEV_SHELL_BRIDGE_COMMANDS.invoke,
      {
        request: {
          channel: 'git:stage',
          payload: {
            arg: { workspaceId, paths: [path, 'notes.txt', path] },
            list: 19,
          },
        },
      },
    );
    await expect(invoke('git:stage', scope)).rejects.toMatchObject({
      code: 'conflict',
    });
    await refresh(22);
    mocks.invoke.mockResolvedValueOnce(null);
    await expect(invoke('git:unstage', scope)).resolves.toBeUndefined();
    expect(mocks.invoke).toHaveBeenLastCalledWith(
      DEV_SHELL_BRIDGE_COMMANDS.invoke,
      {
        request: { channel: 'git:unstage', payload: { arg: scope, list: 22 } },
      },
    );
  });

  it.each(['git:stage', 'git:unstage'])(
    'matches Electron invalid_input for rejected %s path batches on a displayed list',
    async (channel) => {
      const { invoke, refresh } = await setup();
      const get = vi.fn(() => path);
      const getter = Object.defineProperty([path], '0', { get });
      let list = 19;
      for (const paths of [
        [],
        null,
        undefined,
        'file',
        [null],
        [path, 2],
        ['../outside'],
        [path, 'sub/../file'],
        [''],
        ['file\0'],
        getter,
        Array(65).fill(path),
        ['雪'.repeat(171)],
        new Array(2),
      ]) {
        await refresh(list++);
        mocks.invoke.mockClear();
        await expect(
          invoke(channel, { ...scope, paths }),
        ).rejects.toMatchObject({ code: 'invalid_input' });
        expect(mocks.invoke).not.toHaveBeenCalled();
      }
      expect(get).not.toHaveBeenCalled();
    },
  );
  it('denies malformed envelopes, unrelated commands and streams before dispatch', async () => {
    const { client, invoke, refresh } = await setup();
    await refresh();
    mocks.invoke.mockClear();
    for (const arg of [
      null,
      { workspaceId: 'other' },
      { ...scope, list: 19 },
      { ...scope, paths: [path], extra: true },
    ]) {
      await expect(invoke('git:unstage', arg)).rejects.toMatchObject({
        code: 'conflict',
      });
    }
    for (const route of [
      'git:commit',
      'git:stash',
      'git:pull',
      'git:push',
      'diff:menu',
      'diff:query',
      'workspace:update',
      'settings:getEffective',
      '__harness:fixtureGitStagingEnabled',
    ])
      await expect(invoke(route, scope)).rejects.toMatchObject({
        code: 'conflict',
      });
    const stream = client.subscribeStream.bind(
      client,
    ) as unknown as RuntimeStream;
    await expect(stream('pty:open', scope, vi.fn())).rejects.toMatchObject({
      code: 'conflict',
    });
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it.each(['before', 'after'])(
    'delivers only one exact correlated event %s completion and rejects overlapping commands',
    async (order) => {
      const { client, invoke, refresh, deliver } = await setup();
      const listener = vi.fn();
      const other = vi.fn();
      client.onEvent('diff:changed', listener);
      client.onEvent('workspace:updated', other);
      await refresh();
      deliver(frame);
      const bridge = holdBridge();
      const move = invoke('git:stage', scope);
      await bridge.started;
      for (const channel of [
        'git:stage',
        'git:unstage',
        'git:workingChanges',
        'git:fileChange',
      ]) {
        await expect(
          invoke(channel, channel === 'git:fileChange' ? file : scope),
        ).rejects.toMatchObject({ code: 'conflict' });
      }
      for (const forged of [
        null,
        {},
        { ...frame, list: 18 },
        { ...frame, extra: true },
        { ...frame, payload: { ...scope, extra: true } },
        { ...frame, payload: { workspaceId: 'other' } },
        { ...frame, event: 'workspace:updated' },
        { ...frame, t: 'chunk' },
      ])
        deliver(forged);
      expect(listener).not.toHaveBeenCalled();
      expect(other).not.toHaveBeenCalled();
      if (order === 'before') deliver(frame);
      bridge.resolve(null);
      await expect(move).resolves.toBeUndefined();
      deliver(frame);
      deliver(frame);
      expect(listener).toHaveBeenCalledExactlyOnceWith(scope);
      expect(mocks.invoke).toHaveBeenCalledTimes(2);
    },
  );
  it.each(['success', 'failure'])(
    'discards late preview %s and never reattaches a stale write to an identical list',
    async (outcome) => {
      const { invoke, refresh } = await setup();
      await refresh();
      const bridge = holdBridge();
      const preview = invoke('git:fileChange', file);
      await bridge.started;
      const next = refresh(24);
      const stale = invoke('git:stage', scope);
      await expect(stale).rejects.toMatchObject({ code: 'conflict' });
      await next;
      if (outcome === 'success') bridge.resolve({ path });
      else bridge.reject(new Error('stale'));
      await expect(preview).rejects.toMatchObject({ code: 'conflict' });
      expect(mocks.invoke).toHaveBeenCalledTimes(3);
    },
  );
  it('revokes a list after rejection or a malformed refresh and suppresses later delivery', async () => {
    const { client, invoke, refresh, deliver } = await setup();
    const listener = vi.fn();
    client.onEvent('diff:changed', listener);
    await refresh();
    mocks.invoke.mockRejectedValueOnce(new Error('failure'));
    await expect(invoke('git:stage', scope)).rejects.toBeInstanceOf(AppError);
    deliver(frame);
    expect(listener).not.toHaveBeenCalled();
    for (const result of [
      null,
      { list: 0, value },
      { list: 20, value, extra: 1 },
      { list: 21, value: { staged: [] } },
    ]) {
      mocks.invoke.mockResolvedValueOnce(result);
      await expect(invoke('git:workingChanges', scope)).rejects.toMatchObject({
        code: 'conflict',
      });
      await expect(invoke('git:stage', scope)).rejects.toMatchObject({
        code: 'conflict',
      });
    }
  });
  it('detaches an in-flight move from both the departing and replacement feeds', async () => {
    const { client, invoke, refresh, deliver } = await setup();
    const old = vi.fn();
    client.onEvent('diff:changed', old);
    await refresh();
    const bridge = holdBridge();
    const move = invoke('git:unstage', scope);
    await bridge.started;
    window.dispatchEvent(new Event('pagehide'));
    expect(client.disposableFixtureGitStaging).toBeUndefined();
    const replacement = await setup();
    const fresh = vi.fn();
    replacement.client.onEvent('diff:changed', fresh);
    deliver(frame);
    replacement.deliver(frame);
    bridge.resolve(null);
    await expect(move).rejects.toMatchObject({ code: 'conflict' });
    expect(old).not.toHaveBeenCalled();
    expect(fresh).not.toHaveBeenCalled();
  });
});

describe('ordinary disposable workspace review', () => {
  it('captures the original picker and Settings selectors before waiting for the event feed', async () => {
    mocks.workspaceReview = true;
    let release!: () => void;
    mocks.invoke.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    const client = createTauriRendererTransport();
    mocks.invoke.mockClear();
    const token = 'u'.repeat(32);
    const add = { localPath: token };
    const settings = {
      projectId: '01923456-aaaa-7abc-8bcd-0123456789ab',
      keyPath: 'scripts.run_mode',
      value: 'single',
    };
    const original = { ...settings };
    const invoke = client.invoke.bind(client) as RuntimeInvoke;
    const pending = [
      invoke('project:add', add),
      invoke('settings:setProject', settings),
    ];
    add.localPath = 'v'.repeat(32);
    settings.projectId = 'dev-project';
    settings.value = 'concurrent';
    await client.getRuntimeMode();
    expect(mocks.invoke).not.toHaveBeenCalled();
    release();
    await Promise.all(pending);
    expect(mocks.invoke).toHaveBeenCalledWith(
      DEV_SHELL_BRIDGE_COMMANDS.invoke,
      { request: { channel: 'project:add', payload: { localPath: token } } },
    );
    expect(mocks.invoke).toHaveBeenCalledWith(
      DEV_SHELL_BRIDGE_COMMANDS.invoke,
      { request: { channel: 'settings:setProject', payload: original } },
    );
  });
  it('refuses raw paths, display sentinels, malformed grants and seed removal before dispatch', async () => {
    mocks.workspaceReview = true;
    const client = createTauriRendererTransport();
    await client.getRuntimeMode();
    mocks.invoke.mockClear();
    const invoke = client.invoke.bind(client) as RuntimeInvoke;
    const read = vi.fn(() => 'x'.repeat(32));
    for (const request of [
      { localPath: '/tmp/private-canary' },
      { localPath: 'synthetic://dev-shell/project-registration' },
      { localPath: 'a'.repeat(31) },
      { localPath: 'b'.repeat(33) },
      { localPath: 'c'.repeat(32), extra: true },
      Object.defineProperty({}, 'localPath', { get: read, enumerable: true }),
    ])
      await expect(invoke('project:add', request)).rejects.toBeDefined();
    await expect(
      invoke('project:remove', { projectId: 'dev-project' }),
    ).rejects.toBeDefined();
    await expect(
      invoke('project:pickDirectory', { root: 'elsewhere' }),
    ).rejects.toBeDefined();
    expect(read).not.toHaveBeenCalled();
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
  it('drops a sheet completion from a retired page', async () => {
    mocks.workspaceReview = true;
    const client = createTauriRendererTransport();
    await client.getRuntimeMode();
    let finish!: (value: string) => void;
    mocks.invoke.mockClear().mockReturnValueOnce(
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
    );
    const pending = client.invoke('project:pickDirectory', undefined);
    await vi.waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        DEV_SHELL_BRIDGE_COMMANDS.invoke,
        { request: { channel: 'project:pickDirectory', payload: null } },
      ),
    );
    window.dispatchEvent(new Event('pagehide'));
    finish('x'.repeat(32));
    await expect(pending).rejects.toMatchObject({ code: 'conflict' });
  });
  it('rejects alternate tabs, sessions and fixture-only fields before ordinary dispatch', async () => {
    mocks.workspaceReview = true;
    const client = createTauriRendererTransport();
    await client.getRuntimeMode();
    mocks.invoke.mockClear();
    const stream = client.subscribeStream.bind(client) as RuntimeStream;
    const selector = {
      workspaceId,
      contextId: '01923456-aaaa-7abc-8bcd-0123456789ab',
    };
    const arg = {
      ...selector,
      prompt: 'Test',
      attachments: [],
      sessionId: null,
    };
    const read = vi.fn(() => 'bad');
    for (const request of [
      { ...arg, workspaceId: 'dev-empty' },
      { ...arg, sessionId: 'fixture-only-codex' },
      { ...arg, attachments: ['test'] },
      { ...arg, mode: 'default' },
      { ...arg, prompt: '\ud800' },
      { ...arg, model: 'other' },
      { ...arg, forkSession: true },
      Object.defineProperty({ ...arg }, 'prompt', { get: read }),
    ])
      await expect(
        stream('turn:start', request, vi.fn()),
      ).rejects.toBeDefined();
    for (const route of [
      'turn:interruptContext',
      'turn:forceInterruptContext',
    ]) {
      const invoke = client.invoke.bind(client) as RuntimeInvoke;
      await expect(
        invoke(route, { ...selector, workspaceId: 'dev-empty' }),
      ).rejects.toBeDefined();
      await expect(
        invoke(route, { ...selector, streamId: 'forged' }),
      ).rejects.toBeDefined();
    }
    expect(read).not.toHaveBeenCalled();
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
  it('admits only Development chat reads under ordinary review without switching into fixture mode', async () => {
    mocks.workspaceReview = true;
    const client = createTauriRendererTransport();
    await client.getRuntimeMode();
    mocks.invoke.mockClear();
    expect(client.disposableFixtureChat).toBeUndefined();
    expect(client.disposableFixtureChatStream).toBeUndefined();
    const invoke = client.invoke.bind(client) as unknown as RuntimeInvoke;
    const tab = {
      workspaceId,
      id: '01923456-aaaa-7abc-8bcd-0123456789ab',
      label: 'Untitled',
      position: 0,
      initialSessionId: null,
      createdAt: 1,
    };
    mocks.invoke
      .mockResolvedValueOnce([tab])
      .mockResolvedValueOnce({ turns: [] });
    const request = { workspaceId };
    const tabs = invoke('chat:contexts:list', request);
    request.workspaceId = 'dev-empty';
    await expect(tabs).resolves.toEqual([tab]);
    await expect(
      invoke('chat:history', { workspaceId }),
    ).resolves.toStrictEqual({ turns: [] });
    expect(mocks.invoke.mock.calls.map(([, args]) => args.request)).toEqual([
      { channel: 'chat:contexts:list', payload: { workspaceId } },
      { channel: 'chat:history', payload: { workspaceId } },
    ]);
    mocks.invoke.mockClear();
    for (const route of ['chat:contexts:list', 'chat:history']) {
      for (const invalid of [
        request,
        { workspaceId, extra: null },
        Object.create({ workspaceId }),
      ]) {
        await expect(invoke(route, invalid)).rejects.toBeDefined();
      }
    }
    await expect(
      invoke('chat:contexts:create', { workspaceId }),
    ).rejects.toBeDefined();
    await expect(invoke('chat:clear', { workspaceId })).rejects.toBeDefined();
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
  it('distinguishes an exact no-account reply from arbitrary status errors', async () => {
    mocks.workspaceReview = true;
    const client = createTauriRendererTransport();
    await client.getRuntimeMode();
    mocks.invoke.mockClear();
    const status = () =>
      client.invoke('github:getWorkspacePr', { workspaceId: 'dev-workspace' });
    const disconnected = {
      __appError: true,
      code: 'integration',
      message: 'no GitHub account connected',
    };
    mocks.invoke.mockRejectedValueOnce(disconnected);
    await expect(status()).rejects.toMatchObject({
      code: 'integration',
      message: disconnected.message,
    });
    for (const error of [
      { ...disconnected, extra: 'sensitive' },
      { ...disconnected, message: 'sensitive' },
      'sensitive',
    ]) {
      mocks.invoke.mockRejectedValueOnce(error);
      await expect(status()).rejects.toMatchObject({ code: 'conflict' });
    }
    mocks.invoke.mockResolvedValueOnce(null);
    await expect(status()).rejects.toMatchObject({ code: 'conflict' });
  });
  it('denies forged offline GitHub payloads before sending and keeps authenticated discovery off', async () => {
    mocks.workspaceReview = true;
    const client = createTauriRendererTransport();
    await client.getRuntimeMode();
    expect(client.disposableGithubReads).toBeUndefined();
    const invoke = client.invoke.bind(client) as unknown as RuntimeInvoke;
    mocks.invoke.mockClear();
    const project = { projectId: 'dev-project' };
    for (const [channel, arg] of [
      ['github:getWorkspacePr', { workspaceId: 'other' }],
      ['github:getWorkspacePr', { workspaceId: 'dev-workspace', number: 12 }],
      ['github:listPrs', { ...project, ticket: 1 }],
      ['github:listIssues', { projectId: 'other' }],
      ['github:findOpenPr', { ...project, number: 12 }],
      ['github:listWorkspacePrs', project],
      ['github:getPrWorkspace', { workspaceId: 'dev-workspace' }],
      ['github:accounts', undefined],
    ] as const)
      await expect(invoke(channel, arg)).rejects.toBeDefined();
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
  const workspaceId = 'dev-workspace';
  const file = { workspaceId, path: 'README.md' };
  const entry = { path: file.path, name: file.path, kind: 'file' };
  const readme = { path: file.path, content: 'old\n\nnew\n' };
  const clean = {
    branch: 'feature/tauri-dev-shell',
    upstream: null,
    ahead: 0,
    behind: 0,
    publishRef: null,
    publishAhead: 0,
    publishBehind: 0,
    baseRef: null,
    baseBehind: 0,
    staged: [],
    unstaged: [],
  };
  const changes = {
    ...clean,
    unstaged: [
      {
        path: file.path,
        change: 'modified',
        oldPath: null,
        additions: 2,
        deletions: 0,
      },
    ],
  };
  const patch = {
    path: file.path,
    oldContent: 'old\n',
    newContent: readme.content,
    hunks: [
      {
        oldStart: 1,
        oldLines: 1,
        newStart: 1,
        newLines: 3,
        lines: [' old', '+', '+new', ''],
      },
    ],
  };
  it('discovers independent file and Git reads without replacing the workspace or admitting writes', async () => {
    mocks.workspaceReview = true;
    const client = createTauriRendererTransport();
    await client.getRuntimeMode();
    expect(client).toHaveProperty('disposableWorkspaceReview', true);
    expect(client.disposableFixtureGitWorkbench).toBeUndefined();
    const invoke = client.invoke.bind(client) as unknown as RuntimeInvoke;
    mocks.invoke.mockClear();
    mocks.invoke
      .mockResolvedValueOnce([entry])
      .mockResolvedValueOnce(readme)
      .mockResolvedValueOnce(changes)
      .mockResolvedValueOnce(patch);
    const root = { workspaceId, path: '' };
    const pending = invoke('workspace:listDirectory', root);
    root.path = '../outside';
    await pending;
    await invoke('workspace:readFile', file);
    await invoke('git:workingChanges', { workspaceId });
    await invoke('git:fileChange', { ...file, area: 'unstaged' });
    expect(mocks.invoke.mock.calls.map(([, args]) => args.request)).toEqual([
      {
        channel: 'workspace:listDirectory',
        payload: { workspaceId, path: '' },
      },
      { channel: 'workspace:readFile', payload: file },
      { channel: 'git:workingChanges', payload: { workspaceId } },
      { channel: 'git:fileChange', payload: { ...file, area: 'unstaged' } },
    ]);
    mocks.invoke.mockClear();
    for (const [channel, arg] of [
      ['workspace:listDirectory', { workspaceId, path: '.git' }],
      ['workspace:readFile', { ...file, path: '../README.md' }],
      ['workspace:readFile', { ...file, workspaceId: 'other' }],
      ['git:workingChanges', { workspaceId, feed: 1 }],
      ['git:fileChange', { ...file, area: 'staged' }],
      ['git:stage', { workspaceId }],
      ['git:commit', { workspaceId }],
      ['diff:file', { ...file }],
    ] as const)
      await expect(invoke(channel, arg)).rejects.toBeDefined();
    expect(mocks.invoke).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('pagehide'));
    expect(mocks.invoke).toHaveBeenCalledWith(
      DEV_SHELL_BRIDGE_COMMANDS.streamCancel,
      expect.anything(),
    );
    mocks.invoke.mockClear();
    await expect(invoke('workspace:readFile', file)).rejects.toBeDefined();
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
  it('drops a superseded listing and stale previews without affecting the other domain', async () => {
    mocks.workspaceReview = true;
    const client = createTauriRendererTransport();
    await client.getRuntimeMode();
    const invoke = client.invoke.bind(client);
    const root = { workspaceId, path: '' };
    let resolve!: (value: unknown) => void;
    const old = new Promise((r) => {
      resolve = r;
    });
    mocks.invoke
      .mockClear()
      .mockReturnValueOnce(old)
      .mockResolvedValueOnce([entry])
      .mockResolvedValueOnce(changes);
    const pending = invoke('workspace:listDirectory', root);
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledOnce());
    await invoke('workspace:listDirectory', root);
    await invoke('git:workingChanges', { workspaceId });
    resolve([entry]);
    await expect(pending).rejects.toMatchObject({ code: 'conflict' });
    mocks.invoke.mockRejectedValueOnce('private').mockResolvedValueOnce(patch);
    await expect(invoke('workspace:listDirectory', root)).rejects.toMatchObject(
      { code: 'conflict' },
    );
    await expect(invoke('workspace:readFile', file)).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(
      invoke('git:fileChange', { ...file, area: 'unstaged' }),
    ).resolves.toEqual(patch);
    mocks.invoke.mockResolvedValueOnce(clean);
    await invoke('git:workingChanges', { workspaceId });
    await expect(
      invoke('git:fileChange', { ...file, area: 'unstaged' }),
    ).rejects.toMatchObject({ code: 'conflict' });
  });
  it('snapshots before discovery, rejects malformed reads, and drops same-path responses on feed loss', async () => {
    mocks.workspaceReview = true;
    let discover!: (value: string) => void;
    mocks.runtimeMode = new Promise<string>((resolve) => {
      discover = resolve;
    });
    const client = createTauriRendererTransport();
    const root = { workspaceId, path: '' };
    const pending = client.invoke('workspace:listDirectory', root);
    root.path = '.git';
    discover('synthetic');
    mocks.invoke.mockImplementation(async (command: string) =>
      command === DEV_SHELL_BRIDGE_COMMANDS.invoke ? [entry] : undefined,
    );
    await expect(pending).resolves.toEqual([entry]);
    mocks.invoke.mockResolvedValueOnce({ ...readme, private: true });
    await expect(
      client.invoke('workspace:readFile', file),
    ).rejects.toMatchObject({ code: 'conflict' });
    await client.invoke('workspace:listDirectory', { workspaceId, path: '' });
    let reply!: (value: unknown) => void;
    mocks.invoke.mockClear().mockReturnValueOnce(
      new Promise((r) => {
        reply = r;
      }),
    );
    const stale = client.invoke('workspace:readFile', file);
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledOnce());
    window.dispatchEvent(new Event('pagehide'));
    reply(readme);
    await expect(stale).rejects.toMatchObject({ code: 'conflict' });
    expect(client.disposableWorkspaceReview).toBeUndefined();
  });

  it('rejects ambiguous, malformed and absent grants', async () => {
    const normal = createTauriRendererTransport();
    await expect(
      normal.invoke('workspace:readFile', file),
    ).rejects.toMatchObject({ code: 'conflict' });
    for (const grant of ['true', null, {}, true]) {
      mocks.workspaceReview = grant;
      mocks.fixtureGitWorkbench = grant === true;
      await expect(
        createTauriRendererTransport().getRuntimeMode(),
      ).rejects.toMatchObject({ code: 'conflict' });
    }
  });
});

describe('ordinary disposable analytics', () => {
  const channel = 'observability:dashboard';
  const all = {
    scope: { kind: 'all' },
    startAt: 0,
    endAt: 1,
    comparison: 'previous_period',
  } as const;
  const scoped = {
    scope: { kind: 'workspace', workspaceId: 'dev-workspace' },
    startAt: 1,
    endAt: 1 + 366 * 86_400_000,
    comparison: 'none',
  } as const;

  function overview({
    scope,
    startAt,
    endAt,
  }: LocalAnalyticsDashboardQuery): LocalAnalyticsDashboard {
    return {
      schemaVersion: 2,
      scope,
      range: { startAt, endAt },
      previousRange:
        scope.kind === 'all'
          ? { startAt: Math.max(0, 2 * startAt - endAt), endAt: startAt }
          : null,
      metrics: [
        {
          metricId: 'turns.total',
          value: 1,
          unit: 'count',
          evidence: 'measured',
          coverage: {
            eligible: 1,
            observed: 1,
            status: 'complete',
            percentage: 100,
          },
        },
      ],
      catalog: [
        {
          id: 'turns.total',
          label: 'Turns',
          unit: 'count',
          evidence: 'measured',
          source: 'turns',
          supportedScopes: ['all', 'project', 'workspace'],
          exportable: true,
        },
      ],
      ...(scope.kind === 'all'
        ? {
            periodComparisons: [
              {
                metricId: 'turns.total',
                unit: 'count',
                current: 1,
                previous: 0,
                delta: 1,
              },
            ],
          }
        : {}),
    };
  }

  async function discover() {
    mocks.workspaceReview = true;
    const client = createTauriRendererTransport();
    await client.getRuntimeMode();
    mocks.invoke.mockClear();
    return client;
  }

  it('snapshots both levels before discovery and sends only the public query', async () => {
    mocks.workspaceReview = true;
    let discoverMode!: (value: string) => void;
    mocks.runtimeMode = new Promise<string>((resolve) => {
      discoverMode = resolve;
    });
    const client = createTauriRendererTransport();
    const request = {
      ...scoped,
      scope: { kind: 'workspace' as const, workspaceId: 'dev-workspace' },
    };
    const pending = client.invoke(channel, request);
    request.scope.workspaceId = 'other';
    request.endAt++;
    mocks.invoke.mockImplementation(async (command: string) =>
      command === DEV_SHELL_BRIDGE_COMMANDS.invoke
        ? overview(scoped)
        : undefined,
    );
    discoverMode('synthetic');
    await expect(pending).resolves.toEqual(overview(scoped));
    expect(mocks.invoke).toHaveBeenCalledWith(
      DEV_SHELL_BRIDGE_COMMANDS.invoke,
      { request: { channel, payload: scoped } },
    );
  });

  it('rejects malformed and mixed scopes, private keys, coercions and unsupported actions before dispatch', async () => {
    const client = await discover();
    const invoke = client.invoke.bind(client) as unknown as RuntimeInvoke;
    const getter = vi.fn(() => 0);
    for (const request of [
      null,
      undefined,
      [],
      Object.create(all),
      Object.assign(Object.create({ feed: 1 }), all),
      { ...all, scope: Object.create(all.scope) },
      { ...all, scope: { kind: 'project', projectId: 'dev-project' } },
      { ...all, scope: { kind: 'all', workspaceId: 'dev-workspace' } },
      { ...scoped, scope: { kind: 'workspace', workspaceId: 'other' } },
      { ...scoped, scope: { ...scoped.scope, projectId: 'dev-project' } },
      { ...all, comparison: 'none' },
      { ...scoped, comparison: 'previous_period' },
      { ...all, comparison: undefined },
      { ...scoped, endAt: scoped.endAt + 1 },
      { ...all, startAt: -1 },
      { ...all, endAt: 0 },
      { ...all, startAt: 2 },
      {
        ...all,
        startAt: Number.MAX_SAFE_INTEGER,
        endAt: Number.MAX_SAFE_INTEGER + 1,
      },
      { ...all, endAt: 1.5 },
      { ...all, endAt: '1' },
      { ...all, startAt: false },
      { ...all, startAt: NaN },
      { ...all, endAt: Infinity },
      { ...all, [Symbol()]: 1 },
      Object.defineProperty({ ...all }, 'ticket', { value: 1 }),
      Object.defineProperty({ ...all }, 'startAt', { get: getter }),
      ...['feed', 'nonce', 'ticket', 'anchor', 'path', 'epoch', 'panel'].map(
        (key) => ({ ...all, [key]: 1 }),
      ),
    ])
      await expect(invoke(channel, request)).rejects.toMatchObject({
        code: 'conflict',
      });
    expect(getter).not.toHaveBeenCalled();
    for (const denied of [
      'observability:dashboardPanel',
      'observability:scopedTrace',
      'observability:clearLocalData',
      'usageCoach:list',
      'usageCoach:explain',
      'usageCoach:recordAction',
    ])
      await expect(invoke(denied, all)).rejects.toMatchObject({
        code: 'conflict',
      });
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('does not grant analytics by mode, imported profile or fixture discovery', async () => {
    for (const mode of [
      'synthetic',
      'imported-read-only',
      'imported-repository-read-only',
    ] as const) {
      mockRuntimeMode(mode);
      mocks.workspaceReview = mode !== 'synthetic';
      const invoke = invokeRuntime();
      await expect(invoke(channel, scoped)).rejects.toMatchObject({
        code: 'conflict',
      });
    }
    mocks.workspaceReview = false;
    mockRuntimeMode('synthetic');
    for (const flag of [
      'fixtureGitWorkbench',
      'fixtureGitStaging',
      'fixtureDiff',
      'fixtureChat',
      'fixtureRuns',
      'fixtureKnowledge',
      'agentSignIn',
    ] as const) {
      mocks[flag] = true;
      await expect(invokeRuntime()(channel, all)).rejects.toMatchObject({
        code: 'conflict',
      });
      mocks[flag] = false;
    }
    expect(mocks.invoke).not.toHaveBeenCalledWith(
      DEV_SHELL_BRIDGE_COMMANDS.invoke,
      expect.objectContaining({
        request: expect.objectContaining({ channel }),
      }),
    );
  });

  it('supersedes only an older month and keeps the workspace and Files reads independent', async () => {
    const client = await discover();
    const root = { workspaceId: 'dev-workspace', path: '' };
    const entry = { path: 'README.md', name: 'README.md', kind: 'file' };
    mocks.invoke.mockResolvedValueOnce([entry]);
    await client.invoke('workspace:listDirectory', root);
    mocks.invoke.mockClear();
    const newer = { ...all, startAt: 2, endAt: 3 };
    let releaseWorkspace!: (value: LocalAnalyticsDashboard) => void;
    const workspaceReply = new Promise<LocalAnalyticsDashboard>((resolve) => {
      releaseWorkspace = resolve;
    });
    let release!: (value: unknown) => void;
    const pending = new Promise((resolve) => {
      release = resolve;
    });
    mocks.invoke
      .mockReturnValueOnce(pending)
      .mockReturnValueOnce(workspaceReply)
      .mockResolvedValueOnce(overview(newer));
    const stale = expect(client.invoke(channel, all)).rejects.toMatchObject({
      code: 'conflict',
    });
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledOnce());
    const workspace = client.invoke(channel, scoped);
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(2));
    await expect(client.invoke(channel, newer)).resolves.toEqual(
      overview(newer),
    );
    release(overview(all));
    await stale;
    releaseWorkspace(overview(scoped));
    await expect(workspace).resolves.toEqual(overview(scoped));
    const readme = { path: entry.path, content: 'old\n\nnew\n' };
    mocks.invoke.mockResolvedValueOnce(readme);
    await expect(
      client.invoke('workspace:readFile', { ...root, path: entry.path }),
    ).resolves.toEqual(readme);
  });

  it('sanitizes native failures and drops replies on pagehide without replay', async () => {
    const client = await discover();
    mocks.invoke.mockRejectedValueOnce(new Error('sensitive-diagnostic'));
    await expect(client.invoke(channel, all)).rejects.toMatchObject({
      code: 'conflict',
      message: expect.not.stringContaining('sensitive-diagnostic'),
    });
    expect(mocks.invoke).toHaveBeenCalledOnce();
    let release!: (value: unknown) => void;
    mocks.invoke.mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    const stale = expect(client.invoke(channel, all)).rejects.toMatchObject({
      code: 'conflict',
    });
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(2));
    window.dispatchEvent(new Event('pagehide'));
    release(overview(all));
    await stale;
    mocks.invoke.mockClear();
    await expect(client.invoke(channel, all)).rejects.toMatchObject({
      code: 'conflict',
    });
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
});

describe('ordinary disposable Agents', () => {
  const channel = '__harness:offlineAgents';
  const read = { action: 'read', provider: 'claude_code' } as const;
  const lease = { provider: read.provider, revision: 0, token: 'a'.repeat(32) };
  const initial = {
    ...lease,
    installed: true,
    pending: false,
    cli: false,
    configured: false,
    authenticated: false,
    authMethod: 'none',
    error: false,
  };
  const begin = { ...lease, action: 'begin' } as const;
  const pending = { ...initial, token: 'b'.repeat(32), pending: true };
  const conflict = {
    code: 'conflict',
    message: 'Capability unavailable in the Tauri development shell.',
  };

  async function ordinary() {
    mocks.workspaceReview = true;
    const client = createTauriRendererTransport();
    await client.getRuntimeMode();
    mocks.invoke.mockClear();
    return client;
  }

  it('denies absent, malformed, imported and conflicting grants before sending a read', async () => {
    for (const mode of [
      'synthetic',
      'imported-read-only',
      'imported-repository-read-only',
    ] as const) {
      mockRuntimeMode(mode);
      mocks.workspaceReview = mode !== 'synthetic';
      await expect(
        createTauriRendererTransport().offlineAgents(read),
      ).rejects.toMatchObject(conflict);
    }
    mockRuntimeMode('synthetic');
    mocks.workspaceReview = 1;
    await expect(
      createTauriRendererTransport().offlineAgents(read),
    ).rejects.toMatchObject(conflict);
    mocks.workspaceReview = true;
    for (const flag of [
      'agentSignIn',
      'fixtureDiff',
      'fixtureGitWorkbench',
      'fixtureGitStaging',
      'fixtureRuns',
      'fixtureKnowledge',
      'fixtureChat',
    ] as const) {
      mocks[flag] = true;
      await expect(
        createTauriRendererTransport().offlineAgents(read),
      ).rejects.toMatchObject(conflict);
      mocks[flag] = false;
    }
    mocks.githubProbe.mockReturnValue(true);
    await expect(
      createTauriRendererTransport().offlineAgents(read),
    ).rejects.toMatchObject(conflict);
    expect(mocks.invoke).not.toHaveBeenCalledWith(
      DEV_SHELL_BRIDGE_COMMANDS.invoke,
      expect.objectContaining({
        request: expect.objectContaining({ channel }),
      }),
    );
  });

  it('keeps live routes, the generic invoke path and Tauri 17 disconnect unavailable', async () => {
    const client = await ordinary();
    const invoke = client.invoke.bind(client) as RuntimeInvoke;
    for (const route of [
      channel,
      'harness:list',
      'agent:claudeApiKeyStatus',
      'agent:codexApiKeyStatus',
      'agent:setClaudeApiKey',
      'agent:setCodexApiKey',
      'agent:revealClaudeApiKey',
      'agent:revealCodexApiKey',
      'agent:deleteClaudeApiKey',
      'agent:deleteCodexApiKey',
    ])
      await expect(
        invoke(route, route === channel ? read : undefined),
      ).rejects.toMatchObject({ code: 'conflict' });
    await expect(
      client.disconnectDisposableAgent('claude'),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(
      client.subscribeStream(
        'onboarding:login',
        { provider: 'codex', method: 'cli' },
        vi.fn(),
      ),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('snapshots requests before the first await and refuses extensions without invoking accessors', async () => {
    const client = await ordinary();
    const mutable = { action: 'read', provider: 'claude_code' } as const;
    mocks.invoke.mockResolvedValueOnce(initial);
    const result = client.offlineAgents(mutable);
    Object.assign(mutable, { provider: 'codex', extra: true });
    await expect(result).resolves.toEqual(initial);
    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith(
      DEV_SHELL_BRIDGE_COMMANDS.invoke,
      { request: { channel, payload: read } },
    );
    mocks.invoke.mockClear();
    const getter = vi.fn(() => 'claude_code');
    const call = client.offlineAgents.bind(client) as (
      input: unknown,
    ) => Promise<unknown>;
    for (const value of [
      undefined,
      null,
      [],
      { ...read, provider: 'claude' },
      { ...read, provider: 'cursor' },
      { ...read, projectId: 'dev-project' },
      { ...read, token: lease.token },
      { ...begin, action: 'read' },
      { ...begin, action: 'login' },
      { ...begin, [Symbol()]: true },
      { ...begin, token: 'a'.repeat(1024) },
      { ...begin, revision: -1 },
      { ...begin, revision: 0.5 },
      { ...begin, revision: 1_000_001 },
      { ...begin, token: 'd'.repeat(32) },
      { ...begin, provider: 'codex' },
      { ...begin, action: 'complete' },
      { ...begin, action: 'cancel' },
      Object.defineProperty({ ...begin }, 'provider', {
        get: getter,
        enumerable: true,
      }),
      Object.defineProperty({ ...read }, 'toJSON', { value: getter }),
      Object.assign(Object.create({ extra: true }), read),
    ])
      await expect(call(value)).rejects.toMatchObject(conflict);
    expect(getter).not.toHaveBeenCalled();
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('rejects inconsistent or content-bearing replies and suppresses raw diagnostics', async () => {
    const client = await ordinary();
    for (const fault of [
      { provider: 'codex' },
      { revision: 1_000_001 },
      { revision: 0.1 },
      { pending: true },
      { cli: 1 },
      { token: 'A'.repeat(32) },
      { revision: 0, cli: true, authenticated: true, authMethod: 'cli' },
      { authenticated: true },
      { extra: { value: 'canary' } },
      { error: true, installed: false },
      { installed: false, cli: true, authenticated: true, authMethod: 'cli' },
      {
        error: true,
        configured: true,
        authenticated: true,
        authMethod: 'api_key',
      },
      { cli: true, configured: true, authenticated: true, authMethod: 'cli' },
    ]) {
      mocks.invoke.mockResolvedValueOnce({ ...initial, ...fault });
      await expect(client.offlineAgents(read)).rejects.toMatchObject(conflict);
    }
    mocks.invoke.mockRejectedValueOnce(new Error('private-canary'));
    await expect(client.offlineAgents(read)).rejects.toMatchObject(conflict);
  });

  it('requires a new read after a failed mutation and rejects mismatched revisions and invented CLI sessions', async () => {
    const client = await ordinary();
    const configured = {
      ...initial,
      configured: true,
      authMethod: 'api_key',
      authenticated: true,
      token: pending.token,
      revision: 1,
    };
    for (const fault of [
      { revision: 0 },
      { revision: 2 },
      { token: lease.token },
      { cli: true },
    ]) {
      mocks.invoke
        .mockResolvedValueOnce(initial)
        .mockResolvedValueOnce({ ...configured, ...fault });
      await client.offlineAgents(read);
      await expect(
        client.offlineAgents({ ...lease, action: 'configure' }),
      ).rejects.toMatchObject(conflict);
      mocks.invoke.mockClear();
      await expect(client.offlineAgents(begin)).rejects.toMatchObject(conflict);
      expect(mocks.invoke).not.toHaveBeenCalled();
    }
  });

  it('permits cancellation during completion, refuses duplicates and discards a late success', async () => {
    const client = await ordinary();
    let release!: (value: unknown) => void;
    const delayed = new Promise((resolve) => {
      release = resolve;
    });
    mocks.invoke
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce(pending)
      .mockReturnValueOnce(delayed);
    await client.offlineAgents(read);
    await client.offlineAgents(begin);
    const confirm = {
      ...lease,
      token: pending.token,
      action: 'complete',
    } as const;
    const stale = expect(client.offlineAgents(confirm)).rejects.toMatchObject(
      conflict,
    );
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(3));
    await expect(client.offlineAgents(confirm)).rejects.toMatchObject(conflict);
    const cancelled = { ...initial, token: 'c'.repeat(32) };
    mocks.invoke.mockResolvedValueOnce(cancelled);
    await expect(
      client.offlineAgents({ ...confirm, action: 'cancel' }),
    ).resolves.toEqual(cancelled);
    release({
      ...initial,
      cli: true,
      authenticated: true,
      authMethod: 'cli',
      revision: 1,
      token: 'd'.repeat(32),
    });
    await stale;
    await expect(client.offlineAgents(confirm)).rejects.toMatchObject(conflict);
    expect(mocks.invoke).toHaveBeenCalledTimes(4);
  });

  it('retires an in-flight reply on document teardown', async () => {
    const client = await ordinary();
    let release!: (result: unknown) => void;
    mocks.invoke.mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    const stale = expect(client.offlineAgents(read)).rejects.toMatchObject(
      conflict,
    );
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledOnce());
    window.dispatchEvent(new Event('pagehide'));
    release(initial);
    await stale;
    await expect(client.offlineAgents(read)).rejects.toMatchObject(conflict);
    expect(
      mocks.invoke.mock.calls.filter(
        ([, input]) => input.request.channel === channel,
      ),
    ).toHaveLength(1);
  });
});

describe('ordinary offline Integrations', () => {
  const channel = '__harness:offlineIntegrations';
  const read = { action: 'read' } as const;
  const lease = { revision: 0, token: 'a'.repeat(32) };
  const initial = { version: 1, ...lease, status: 0, pending: false };
  const conflict = {
    code: 'conflict',
    message: 'Capability unavailable in the Tauri development shell.',
  };
  async function ordinary() {
    mocks.workspaceReview = true;
    const client = createTauriRendererTransport();
    await client.getRuntimeMode();
    mocks.invoke.mockClear();
    return client;
  }
  it('provides the ordinary private Integrations read without granting public Jira or generic invoke', async () => {
    const client = await ordinary();
    const invoke = client.invoke.bind(client) as RuntimeInvoke;
    for (const command of [
      channel,
      'jira:cliStatus',
      'jira:logout',
      'jira:listIssues',
      'jira:getIssue',
      'jira:attach',
      'jira:detach',
      'jira:refresh',
      'jira:comment',
      'jira:transition',
      'jira:openIssue',
      'jira:getDetails',
      'jira:listWorkspaceRecommendations',
    ])
      await expect(
        invoke(command, command === channel ? read : undefined),
      ).rejects.toMatchObject({ code: 'conflict' });
    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(client.offlineIntegrations).toBeTypeOf('function');
    mocks.invoke.mockResolvedValueOnce(initial);
    await expect(client.offlineIntegrations(read)).resolves.toStrictEqual(
      initial,
    );
    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith(
      DEV_SHELL_BRIDGE_COMMANDS.invoke,
      { request: { channel, payload: read } },
    );
  });

  it('does not send a private call for absent, malformed, imported or conflicting grants', async () => {
    for (const mode of [
      'synthetic',
      'imported-read-only',
      'imported-repository-read-only',
    ] as const) {
      mockRuntimeMode(mode);
      mocks.workspaceReview = mode !== 'synthetic';
      await expect(
        createTauriRendererTransport().offlineIntegrations(read),
      ).rejects.toMatchObject(conflict);
    }
    mockRuntimeMode('synthetic');
    mocks.workspaceReview = 1;
    await expect(
      createTauriRendererTransport().offlineIntegrations(read),
    ).rejects.toMatchObject(conflict);
    mocks.workspaceReview = true;
    for (const flag of [
      'agentSignIn',
      'fixtureDiff',
      'fixtureGitWorkbench',
      'fixtureGitStaging',
      'fixtureRuns',
      'fixtureKnowledge',
      'fixtureChat',
    ] as const) {
      mocks[flag] = true;
      await expect(
        createTauriRendererTransport().offlineIntegrations(read),
      ).rejects.toMatchObject(conflict);
      mocks[flag] = false;
    }
    mocks.githubProbe.mockReturnValue(true);
    await expect(
      createTauriRendererTransport().offlineIntegrations(read),
    ).rejects.toMatchObject(conflict);
    expect(mocks.invoke).not.toHaveBeenCalledWith(
      DEV_SHELL_BRIDGE_COMMANDS.invoke,
      expect.objectContaining({
        request: expect.objectContaining({ channel }),
      }),
    );
  });

  it('copies both directions, denies stale requests and recovers only the actual possible publication', async () => {
    const client = await ordinary();
    mocks.invoke.mockResolvedValueOnce(initial);
    const first = await client.offlineIntegrations(read);
    first.status = 4;
    await expect(
      client.offlineIntegrations({ ...lease, action: 'logout' }),
    ).rejects.toMatchObject(conflict);
    const request = { ...lease, action: 'sample' as const, sample: 2 as 2 | 3 };
    mocks.invoke.mockRejectedValueOnce(Error('private-canary'));
    const lost = client.offlineIntegrations(request);
    request.sample = 3;
    await expect(lost).rejects.toMatchObject(conflict);
    expect(mocks.invoke).toHaveBeenLastCalledWith(
      DEV_SHELL_BRIDGE_COMMANDS.invoke,
      { request: { channel, payload: { ...request, sample: 2 } } },
    );
    await expect(
      client.offlineIntegrations({ ...lease, action: 'refresh' }),
    ).rejects.toMatchObject(conflict);
    expect(mocks.invoke).toHaveBeenCalledTimes(2);
    const saved = { ...initial, revision: 1, status: 2, token: 'b'.repeat(32) };
    mocks.invoke
      .mockResolvedValueOnce({ ...saved, status: 3, token: 'c'.repeat(32) })
      .mockResolvedValueOnce(saved);
    await expect(client.offlineIntegrations(read)).rejects.toMatchObject(
      conflict,
    );
    await expect(client.offlineIntegrations(read)).resolves.toEqual(saved);
    await expect(client.offlineIntegrations(request)).rejects.toMatchObject(
      conflict,
    );
    expect(mocks.invoke).toHaveBeenCalledTimes(4);
  });

  it.each(['refresh', 'lost reply', 'retirement'])(
    'rejects a spent Integrations lease returned at the same revision after %s',
    async (scenario) => {
      const client = await ordinary();
      const second = { ...initial, token: 'b'.repeat(32) };
      mocks.invoke.mockResolvedValueOnce(initial).mockResolvedValueOnce(second);
      await client.offlineIntegrations(read);
      await client.offlineIntegrations({ ...lease, action: 'refresh' });
      const refresh = {
        action: 'refresh',
        revision: second.revision,
        token: second.token,
      } as const;
      if (scenario === 'lost reply') {
        mocks.invoke.mockRejectedValueOnce(Error('private-canary'));
        await expect(client.offlineIntegrations(refresh)).rejects.toMatchObject(
          conflict,
        );
      } else if (scenario === 'retirement') {
        const lifetime = client.integrationsLifetime;
        mocks.channelHandlers[0]({ retiredIntegrationsLease: second.token });
        expect(lifetime.aborted).toBe(true);
      }
      const recovery = { ...initial, token: 'c'.repeat(32) };
      mocks.invoke
        .mockResolvedValueOnce({ ...initial })
        .mockResolvedValueOnce(recovery);
      await expect(
        client.offlineIntegrations(scenario === 'refresh' ? refresh : read),
      ).rejects.toMatchObject(conflict);
      await expect(
        client.offlineIntegrations({ ...lease, action: 'begin' }),
      ).rejects.toMatchObject(conflict);
      await expect(client.offlineIntegrations(read)).resolves.toEqual(recovery);
      expect(mocks.invoke).toHaveBeenCalledTimes(
        scenario === 'lost reply' ? 5 : 4,
      );
    },
  );

  it('handles retirement before and after acknowledgement without crossing domains or retiring a fresh lease', async () => {
    const client = await ordinary();
    const retire = (token: string) =>
      mocks.channelHandlers[0]({ retiredIntegrationsLease: token });
    let release!: (value: unknown) => void;
    mocks.invoke.mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    const late = expect(client.offlineIntegrations(read)).rejects.toMatchObject(
      conflict,
    );
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledOnce());
    retire(initial.token);
    release(initial);
    await late;
    const fresh = { ...initial, token: 'b'.repeat(32) };
    mocks.invoke.mockResolvedValueOnce(fresh);
    await client.offlineIntegrations(read);
    const lifetime = client.integrationsLifetime;
    retire(initial.token);
    mocks.channelHandlers[0]({ retiredEnvironmentLease: fresh.token });
    expect(lifetime.aborted).toBe(false);
    retire(fresh.token);
    expect(lifetime.aborted).toBe(true);
    expect(client.environmentLifetime.aborted).toBe(false);
    await expect(
      client.offlineIntegrations({
        action: 'begin',
        revision: 0,
        token: fresh.token,
      }),
    ).rejects.toMatchObject(conflict);
    expect(mocks.invoke).toHaveBeenCalledTimes(2);
  });

  it('allows just the matching Cancel to interrupt a held completion and discards its late reply', async () => {
    const client = await ordinary();
    const pending = { ...initial, pending: true, token: 'b'.repeat(32) };
    const complete = {
      ...lease,
      token: pending.token,
      action: 'complete',
    } as const;
    const cancelled = { ...initial, token: 'c'.repeat(32) };
    let release!: (value: unknown) => void;
    mocks.invoke
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce(pending)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          release = resolve;
        }),
      )
      .mockResolvedValueOnce(cancelled);
    await client.offlineIntegrations(read);
    await client.offlineIntegrations({ ...lease, action: 'begin' });
    const late = expect(
      client.offlineIntegrations(complete),
    ).rejects.toMatchObject(conflict);
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(3));
    await expect(client.offlineIntegrations(complete)).rejects.toMatchObject(
      conflict,
    );
    await expect(
      client.offlineIntegrations({ ...lease, action: 'cancel' }),
    ).rejects.toMatchObject(conflict);
    await expect(
      client.offlineIntegrations({ ...complete, action: 'cancel' }),
    ).resolves.toEqual(cancelled);
    release({ ...initial, revision: 1, status: 4, token: 'd'.repeat(32) });
    await late;
    await expect(client.offlineIntegrations(complete)).rejects.toMatchObject(
      conflict,
    );
    expect(mocks.invoke).toHaveBeenCalledTimes(4);
  });

  it('expires a stalled read and a pending sign-in without replay', async () => {
    const client = await ordinary();
    vi.useFakeTimers();
    try {
      mocks.invoke
        .mockReturnValueOnce(new Promise(() => {}))
        .mockResolvedValueOnce(initial)
        .mockResolvedValueOnce({
          ...initial,
          pending: true,
          token: 'b'.repeat(32),
        });
      const expired = expect(
        client.offlineIntegrations(read),
      ).rejects.toMatchObject(conflict);
      await vi.advanceTimersByTimeAsync(4000);
      await expired;
      await client.offlineIntegrations(read);
      await client.offlineIntegrations({ ...lease, action: 'begin' });
      const lifetime = client.integrationsLifetime;
      await vi.advanceTimersByTimeAsync(120000);
      expect(lifetime.aborted).toBe(true);
      await expect(
        client.offlineIntegrations({
          ...lease,
          token: 'b'.repeat(32),
          action: 'complete',
        }),
      ).rejects.toMatchObject(conflict);
      expect(mocks.invoke).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('ordinary offline Environment', () => {
  const channel = '__harness:offlineEnvironment';
  const read = { action: 'read' } as const;
  const lease = { revision: 0, token: 'a'.repeat(32) };
  const initial = { ...lease, version: 1, pending: false, env: [], mcp: [] };
  const conflict = {
    code: 'conflict',
    message: 'Capability unavailable in the Tauri development shell.',
  };
  async function ordinary() {
    mocks.workspaceReview = true;
    const client = createTauriRendererTransport();
    await client.getRuntimeMode();
    mocks.invoke.mockClear();
    return client;
  }

  it('aborts only the retired Environment lease and ignores stale teardown', async () => {
    const client = await ordinary();
    mocks.invoke.mockResolvedValueOnce(initial);
    await client.offlineEnvironment(read);
    const lifetime = client.environmentLifetime;
    const abort = (token: string) =>
      mocks.channelHandlers[0]({ retiredEnvironmentLease: token });
    abort('b'.repeat(32));
    expect(lifetime.aborted).toBe(false);
    abort(lease.token);
    expect(lifetime.aborted).toBe(true);
    await expect(
      client.offlineEnvironment({ ...lease, action: 'prepare', env: [[1, 1]] }),
    ).rejects.toMatchObject(conflict);
    mocks.invoke.mockResolvedValueOnce({ ...initial, token: 'c'.repeat(32) });
    await client.offlineEnvironment(read);
    abort(lease.token);
    expect(client.environmentLifetime.aborted).toBe(false);
  });

  it('rejects a retired lease when cancellation beats the read response', async () => {
    const client = await ordinary();
    let resolve!: (value: typeof initial) => void;
    mocks.invoke.mockReturnValueOnce(
      new Promise<typeof initial>((r) => {
        resolve = r;
      }),
    );
    const readback = expect(
      client.offlineEnvironment(read),
    ).rejects.toMatchObject(conflict);
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledOnce());
    mocks.channelHandlers[0]({ retiredEnvironmentLease: initial.token });
    resolve(initial);
    await readback;
    mocks.invoke.mockResolvedValueOnce({ ...initial, token: 'b'.repeat(32) });
    expect((await client.offlineEnvironment(read)).token).toBe('b'.repeat(32));
  });

  it('blocks duplicate nested keys before the bridge', async () => {
    const client = await ordinary();
    mocks.invoke.mockResolvedValueOnce(initial);
    await client.offlineEnvironment(read);
    await expect(
      client.offlineEnvironment({
        ...lease,
        action: 'prepare',
        mcp: [
          {
            server: 1,
            args: [],
            env: [
              [1, 1],
              [1, 2],
            ],
          },
        ],
      }),
    ).rejects.toMatchObject(conflict);
    expect(mocks.invoke).toHaveBeenCalledOnce();
  });

  it('refuses stale mutations after a replacement read of the same revision', async () => {
    const client = await ordinary();
    mocks.invoke
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce({ ...initial, token: 'b'.repeat(32) });
    await client.offlineEnvironment(read);
    await client.offlineEnvironment(read);
    await expect(
      client.offlineEnvironment({ ...lease, action: 'prepare', env: [[1, 1]] }),
    ).rejects.toMatchObject(conflict);
    expect(mocks.invoke).toHaveBeenCalledTimes(2);
  });
  it('denies absent, malformed, imported and conflicting grants before sending a read', async () => {
    for (const mode of [
      'synthetic',
      'imported-read-only',
      'imported-repository-read-only',
    ] as const) {
      mockRuntimeMode(mode);
      mocks.workspaceReview = mode !== 'synthetic';
      await expect(
        createTauriRendererTransport().offlineEnvironment(read),
      ).rejects.toMatchObject(conflict);
    }
    mockRuntimeMode('synthetic');
    mocks.workspaceReview = 1;
    await expect(
      createTauriRendererTransport().offlineEnvironment(read),
    ).rejects.toMatchObject(conflict);
    mocks.workspaceReview = true;
    for (const flag of [
      'agentSignIn',
      'fixtureDiff',
      'fixtureGitWorkbench',
      'fixtureGitStaging',
      'fixtureRuns',
      'fixtureKnowledge',
      'fixtureChat',
    ] as const) {
      mocks[flag] = true;
      await expect(
        createTauriRendererTransport().offlineEnvironment(read),
      ).rejects.toMatchObject(conflict);
      mocks[flag] = false;
    }
    mocks.githubProbe.mockReturnValue(true);
    await expect(
      createTauriRendererTransport().offlineEnvironment(read),
    ).rejects.toMatchObject(conflict);
    expect(mocks.invoke).not.toHaveBeenCalledWith(
      DEV_SHELL_BRIDGE_COMMANDS.invoke,
      expect.objectContaining({
        request: expect.objectContaining({ channel }),
      }),
    );
  });

  const pending = { ...initial, pending: true, token: 'b'.repeat(32) };
  const commit = { ...lease, token: pending.token, action: 'commit' } as const;
  it('snapshots ordered arguments before dispatch and rejects substituted commits and retries', async () => {
    const client = await ordinary();
    const invoke = client.invoke.bind(client) as RuntimeInvoke;
    await expect(invoke(channel, read)).rejects.toMatchObject({
      code: 'conflict',
    });
    expect(mocks.invoke).not.toHaveBeenCalled();
    mocks.invoke.mockResolvedValueOnce(initial).mockResolvedValueOnce(pending);
    await client.offlineEnvironment(read);
    const args: [number, number] = [0, 3];
    const sent = client.offlineEnvironment({
      ...lease,
      action: 'prepare',
      mcp: [{ server: 2, args, env: [] }],
    });
    args[0] = 2;
    await expect(sent).resolves.toEqual(pending);
    expect(mocks.invoke).toHaveBeenLastCalledWith(
      DEV_SHELL_BRIDGE_COMMANDS.invoke,
      {
        request: {
          channel,
          payload: {
            ...lease,
            action: 'prepare',
            mcp: [{ server: 2, args: [0, 3], env: [] }],
          },
        },
      },
    );
    mocks.invoke.mockResolvedValueOnce({
      ...initial,
      revision: 1,
      token: 'c'.repeat(32),
      mcp: [{ server: 2, args: [2, 3], env: [] }],
    });
    await expect(client.offlineEnvironment(commit)).rejects.toMatchObject(
      conflict,
    );
    await expect(client.offlineEnvironment(commit)).rejects.toMatchObject(
      conflict,
    );
    expect(mocks.invoke).toHaveBeenCalledTimes(3);
  });

  it('discards a late commit after accepted cancellation and never exposes private diagnostics', async () => {
    const client = await ordinary();
    let release!: (reply: unknown) => void;
    mocks.invoke
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce(pending)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          release = resolve;
        }),
      );
    await client.offlineEnvironment(read);
    await client.offlineEnvironment({
      ...lease,
      action: 'prepare',
      env: [[1, 1]],
    });
    const late = expect(
      client.offlineEnvironment(commit),
    ).rejects.toMatchObject(conflict);
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(3));
    await expect(client.offlineEnvironment(commit)).rejects.toMatchObject(
      conflict,
    );
    const cancelled = { ...initial, token: 'c'.repeat(32) };
    mocks.invoke.mockResolvedValueOnce(cancelled);
    await expect(
      client.offlineEnvironment({ ...commit, action: 'cancel' }),
    ).resolves.toEqual(cancelled);
    release({ ...initial, revision: 1, token: 'd'.repeat(32), env: [[1, 1]] });
    await late;
    mocks.invoke.mockRejectedValueOnce(Error('private-canary'));
    await expect(client.offlineEnvironment(read)).rejects.toMatchObject(
      conflict,
    );
    expect(mocks.invoke).toHaveBeenCalledTimes(5);
  });
});

describe('ordinary Resume transport', () => {
  const workspaceId = 'dev-workspace';
  const contextId = '01923456-aaaa-7abc-8bcd-0123456789ab';
  const source = '01923456-aaaa-7abc-8bcd-0123456789ac';
  const prompt =
    'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
  const arg = {
    workspaceId,
    contextId,
    prompt,
    sessionId: null,
    attachments: [],
  };
  async function open() {
    mocks.workspaceReview = true;
    const client = createTauriRendererTransport();
    await client.getRuntimeMode();
    const read = async (ordinaryResumeToken: string) => {
      const turns = [
        {
          workspaceId,
          contextId,
          id: source,
          idx: 0,
          mode: 'default',
          sessionId: null,
          status: 'interrupted',
          startedAt: 1,
          endedAt: 2,
          inputTokens: null,
          outputTokens: null,
          events: [
            {
              turnId: source,
              id: '01923456-aaaa-7abc-8bcd-0123456789ad',
              kind: 'user_message',
              event: { kind: 'user_message', text: 'Sample' },
              ts: 1,
            },
          ],
        },
      ];
      mocks.invoke
        .mockResolvedValueOnce([
          {
            workspaceId,
            id: contextId,
            position: 0,
            label: 'Sample',
            initialSessionId: null,
            createdAt: 1,
          },
        ])
        .mockResolvedValueOnce({ turns, ordinaryResumeToken });
      await client.invoke('chat:contexts:list', { workspaceId });
      const history = await client.invoke('chat:history', { workspaceId });
      expect(history).toStrictEqual({ turns });
      mocks.invoke.mockClear();
      return history;
    };
    return { client, read };
  }

  it('keeps the one-use interruption binding out of public history and frozen start arguments', async () => {
    const { client, read } = await open();
    const ordinaryResumeToken = 'ab'.repeat(16);
    const history = await read(ordinaryResumeToken);
    expect(client.disposableFixtureChatResume).toBeUndefined();
    expect(client.ordinaryResumeFor(structuredClone(history))).toBeUndefined();
    const start = client.ordinaryResumeFor(history)!;
    const mutable = { ...arg };
    const pending = start(mutable, source, vi.fn());
    mutable.prompt = 'mutated';
    await vi.waitFor(() => expect(mocks.channelHandlers).toHaveLength(2));
    expect(mocks.invoke.mock.calls[0][1].request).toStrictEqual({
      id: '00000000-0000-4000-8000-000000000006',
      channel: 'turn:start',
      arg,
      resumeSourceTurnId: source,
      ordinaryResumeToken,
    });
    mocks.channelHandlers[1]({ t: 'end' });
    await pending;
    await expect(start(arg, source, vi.fn())).rejects.toBeDefined();
    expect(mocks.invoke).toHaveBeenCalledOnce();
  });

  it('never upgrades an old click to a newer grant even if the same source is still interrupted', async () => {
    const { client, read } = await open();
    const earlier = client.ordinaryResumeFor(await read('a'.repeat(32)))!;
    const current = client.ordinaryResumeFor(await read('b'.repeat(32)))!;
    await expect(earlier(arg, source, vi.fn())).rejects.toBeDefined();
    expect(mocks.invoke).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('pagehide'));
    mocks.invoke.mockClear();
    await expect(current(arg, source, vi.fn())).rejects.toBeDefined();
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('denies fixture tuples and malformed arguments before dispatch without evaluating getters', async () => {
    const { client, read } = await open();
    const get = vi.fn(() => prompt);
    for (const invalid of [
      { ...arg, workspaceId: 'dev-empty' },
      { ...arg, contextId: source },
      { ...arg, sessionId: 'fixture-only-codex' },
      { ...arg, sessionId: undefined },
      { ...arg, attachments: ['bad'] },
      { ...arg, prompt: 'other' },
      { ...arg, mode: 'default' },
      { ...arg, displayPrompt: 'bad' },
      Object.defineProperty({ ...arg }, 'prompt', { get, enumerable: true }),
    ]) {
      const run = client.ordinaryResumeFor(await read('c'.repeat(32)))!;
      await expect(
        run(invalid as typeof arg, source, vi.fn()),
      ).rejects.toBeDefined();
      expect(mocks.invoke).not.toHaveBeenCalled();
    }
    const run = client.ordinaryResumeFor(await read('d'.repeat(32)))!;
    await expect(run(arg, contextId, vi.fn())).rejects.toBeDefined();
    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
  });
});

describe('bound ordinary tab edits', () => {
  const workspaceId = 'dev-workspace';
  const contextId = '01923456-aaaa-7abc-8bcd-0123456789ab';
  const other = '01923456-aaaa-7abc-8bcd-0123456789ac';
  const ordinaryEditToken = 'ac'.repeat(16);
  const rename = 'chat:contexts:rename';
  const payload = { contextId, label: 'Custom' };
  async function open() {
    mocks.workspaceReview = true;
    const client = createTauriRendererTransport();
    await client.getRuntimeMode();
    const read = async (
      token = ordinaryEditToken,
      ordinaryScopeToken = '01'.repeat(16),
    ) => {
      const tabs = [contextId, other].map((id, position) => ({
        id,
        position,
        workspaceId,
        label: 'Untitled',
        initialSessionId: null,
        createdAt: 1,
      }));
      mocks.invoke.mockResolvedValueOnce(tabs).mockResolvedValueOnce({
        turns: [],
        ordinaryEditToken: token,
        ordinaryScopeToken,
        ordinaryResumeTokens: [],
      });
      await client.invoke('chat:contexts:list', { workspaceId });
      const history = await client.invoke('chat:history', { workspaceId });
      expect(history).toStrictEqual({ turns: [] });
      mocks.invoke.mockClear();
      return history;
    };
    return { client, read };
  }
  it('separates a private edit token from history, rejects stale closures and consumes the read once', async () => {
    const { client, read } = await open();
    const old = client.ordinaryEditFor(await read('b'.repeat(32)))!;
    const history = await read();
    expect(client.ordinaryEditFor(structuredClone(history))).toBeUndefined();
    const edit = client.ordinaryEditFor(history)!;
    await expect(old(rename, payload)).rejects.toBeDefined();
    await expect(client.invoke(rename, payload)).rejects.toBeDefined();
    expect(mocks.invoke).not.toHaveBeenCalled();
    mocks.invoke.mockResolvedValueOnce(null);
    const mutable = { ...payload };
    const pending = edit(rename, mutable);
    mutable.label = 'changed';
    await pending;
    expect(mocks.invoke.mock.calls[0][1].request).toEqual({
      channel: rename,
      payload,
      ordinaryEditToken,
    });
    await expect(edit(rename, payload)).rejects.toBeDefined();
    expect(mocks.invoke).toHaveBeenCalledOnce();
  });
  it('rejects accessors and invalid labels without evaluating input or dispatching', async () => {
    const { client, read } = await open();
    const get = vi.fn(() => 'bad');
    for (const invalid of [
      Object.defineProperty({ contextId }, 'label', { get, enumerable: true }),
      { ...payload, label: ' ' },
      { ...payload, label: '🐙'.repeat(65) },
      { ...payload, sessionId: null },
    ]) {
      const edit = client.ordinaryEditFor(await read())!;
      await expect(
        edit(rename, invalid as typeof payload),
      ).rejects.toBeDefined();
      expect(mocks.invoke).not.toHaveBeenCalled();
    }
    expect(get).not.toHaveBeenCalled();
    const edit = client.ordinaryEditFor(await read())!;
    window.dispatchEvent(new Event('pagehide'));
    mocks.invoke.mockClear();
    await expect(edit(rename, payload)).rejects.toBeDefined();
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('does not carry confirmed active close across scope changes in the same document', async () => {
    const { client, read } = await open();
    const before = await read();
    const after = await read('ba'.repeat(16));
    expect(client.ordinaryEditFor(after, before)).toBeDefined();
    const replacement = await read('cc'.repeat(16), '02'.repeat(16));
    expect(client.ordinaryEditFor(replacement, before)).toBeUndefined();
    expect(
      client.ordinaryEditFor(replacement, structuredClone(after)),
    ).toBeUndefined();
    expect(client.ordinaryEditFor(replacement)).toBeDefined();
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
});

describe('ordinary history clear grants', () => {
  const workspaceId = 'dev-workspace';
  const contextId = '01923456-aaaa-7abc-8bcd-0123456789ab';
  const other = '01923456-aaaa-7abc-8bcd-0123456789ac';
  const source = '01923456-aaaa-7abc-8bcd-0123456789ad';
  const tabs = [contextId, other].map((id, position) => ({
    id,
    position,
    workspaceId,
    label: 'Same',
    initialSessionId: null,
    createdAt: 1,
  }));
  const turns = [
    {
      id: source,
      workspaceId,
      contextId,
      idx: 2,
      status: 'interrupted',
      sessionId: null,
      mode: 'default',
      inputTokens: null,
      outputTokens: null,
      startedAt: 1,
      endedAt: 2,
      events: [
        {
          turnId: source,
          id: '01923456-aaaa-7abc-8bcd-0123456789ae',
          kind: 'user_message',
          ts: 1,
          event: { kind: 'user_message', text: 'test' },
        },
      ],
    },
  ];
  const context = { scope: 'context', contextId } as const;
  const workspace = { scope: 'workspace' } as const;
  const tabKey = { contextId, token: 'a'.repeat(32) };
  const allKey = { contextId: null, token: 'b'.repeat(32) };
  const resumeKey = { contextId, sourceTurnId: source, token: 'c'.repeat(32) };
  const envelope = {
    turns,
    ordinaryClearTokens: [tabKey, allKey],
    ordinaryResumeTokens: [resumeKey],
    ordinaryEditToken: 'd'.repeat(32),
    ordinaryScopeToken: 'e'.repeat(32),
  };
  async function open() {
    mocks.workspaceReview = true;
    const client = createTauriRendererTransport();
    await client.getRuntimeMode();
    async function read(result: unknown = envelope, members = tabs) {
      mocks.invoke.mockResolvedValueOnce(members).mockResolvedValueOnce(result);
      await client.invoke('chat:contexts:list', { workspaceId });
      const history = await client.invoke('chat:history', { workspaceId });
      mocks.invoke.mockClear();
      return history;
    }
    return { client, read };
  }
  it('copies the explicit target, strips private fields and consumes every grant before dispatch', async () => {
    const { client, read } = await open();
    const history = await read();
    expect(history).toStrictEqual({ turns });
    expect(
      client.ordinaryClearFor(structuredClone(history), context),
    ).toBeUndefined();
    expect(
      client.ordinaryClearFor(history, { ...context, contextId: other }),
    ).toBeUndefined();
    const mutable = { ...context, contextId: String(contextId) };
    const commit = client.ordinaryClearFor(history, mutable)!;
    const all = client.ordinaryClearFor(history, workspace)!;
    const edit = client.ordinaryEditFor(history)!;
    const resume = client.ordinaryResumeFor(history, contextId)!;
    mutable.contextId = other;
    await expect(
      client.invoke('chat:clear', { workspaceId }),
    ).rejects.toBeDefined();
    await expect(
      client.invoke('chat:clearContext', { workspaceId, contextId }),
    ).rejects.toBeDefined();
    expect(mocks.invoke).not.toHaveBeenCalled();
    mocks.invoke.mockResolvedValueOnce(null);
    const pending = commit();
    await expect(commit()).rejects.toBeDefined();
    await expect(all()).rejects.toBeDefined();
    await expect(
      edit('chat:contexts:close', { contextId }),
    ).rejects.toBeDefined();
    await expect(
      resume(
        {
          workspaceId,
          contextId,
          sessionId: null,
          attachments: [],
          prompt:
            'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.',
        },
        source,
        vi.fn(),
      ),
    ).rejects.toBeDefined();
    await pending;
    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith(
      DEV_SHELL_BRIDGE_COMMANDS.invoke,
      {
        request: {
          channel: 'chat:clearContext',
          payload: { workspaceId, contextId },
          ordinaryClearToken: tabKey.token,
        },
      },
    );
    expect(client.ordinaryClearFor(history, workspace)).toBeUndefined();
  });
  it('accepts a workspace-only binding for closed history and spends it even on response loss', async () => {
    const { client, read } = await open();
    const history = await read({
      ...envelope,
      turns: [],
      ordinaryResumeTokens: [],
      ordinaryClearTokens: [allKey],
    });
    expect(history).toStrictEqual({ turns: [] });
    expect(client.ordinaryClearFor(history, context)).toBeUndefined();
    const commit = client.ordinaryClearFor(history, workspace)!;
    mocks.invoke.mockRejectedValueOnce(Error('lost'));
    await expect(commit()).rejects.toBeDefined();
    await expect(commit()).rejects.toBeDefined();
    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith(
      DEV_SHELL_BRIDGE_COMMANDS.invoke,
      {
        request: {
          channel: 'chat:clear',
          payload: { workspaceId },
          ordinaryClearToken: allKey.token,
        },
      },
    );
  });
  it('rejects missing, swapped, aliased or malformed grants without evaluating accessors', async () => {
    const { read } = await open();
    const get = vi.fn(() => tabKey.token);
    for (const ordinaryClearTokens of [
      null,
      [],
      [allKey],
      [tabKey],
      [allKey, tabKey],
      [tabKey, tabKey],
      [tabKey, { ...allKey, token: tabKey.token }],
      [{ ...tabKey, contextId: other }, allKey],
      [{ ...tabKey, extra: 1 }, allKey],
      [{ ...tabKey, [Symbol()]: 1 }, allKey],
      [Object.create(tabKey), allKey],
      [
        Object.defineProperty({ contextId }, 'token', {
          get,
          enumerable: true,
        }),
        allKey,
      ],
      [
        Object.defineProperty({ contextId }, 'token', { value: tabKey.token }),
        allKey,
      ],
      Object.defineProperty([tabKey, allKey], '0', { get }),
      ...[
        null,
        '',
        'A'.repeat(32),
        'a'.repeat(31),
        resumeKey.token,
        envelope.ordinaryEditToken,
        envelope.ordinaryScopeToken,
      ].map((token) => [{ contextId, token }, allKey]),
    ])
      await expect(
        read({ ...envelope, ordinaryClearTokens }),
      ).rejects.toBeDefined();
    for (const invalid of [
      { ...envelope, ordinaryDetached: true },
      { ...envelope, ordinaryEditToken: undefined },
      Object.defineProperty({ ...envelope }, 'ordinaryClearTokens', { get }),
      { ...envelope, turns: [{ ...turns[0], status: 'streaming' }] },
      { ...envelope, turns: [{ ...turns[0], contextId: null }] },
    ])
      await expect(read(invalid)).rejects.toBeDefined();
    await expect(read(envelope, [tabs[0], tabs[0]])).rejects.toBeDefined();
    expect(get).not.toHaveBeenCalled();
  });
  it('never infers a broader scope, evaluates getters or accepts extra arguments', async () => {
    const { client, read } = await open();
    const history = await read();
    const get = vi.fn(() => contextId);
    for (const target of [
      null,
      {},
      Object.create(workspace),
      { scope: 'context' },
      { ...context, contextId: null },
      { ...context, contextId: 'task:bad' },
      { ...workspace, contextId: null },
      { ...workspace, [Symbol()]: 1 },
      Object.defineProperty({ scope: 'context' }, 'contextId', {
        get,
        enumerable: true,
      }),
      Object.defineProperty({}, 'scope', { value: 'workspace' }),
    ])
      expect(
        client.ordinaryClearFor(history, target as typeof context),
      ).toBeUndefined();
    const commit = client.ordinaryClearFor(history, context)!;
    await expect(
      Reflect.apply(commit, null, [workspace]),
    ).rejects.toBeDefined();
    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
  });
  it('retires an identical read, blocks races with superseding reads, and revokes on page exit', async () => {
    const { client, read } = await open();
    const old = client.ordinaryClearFor(await read(), context)!;
    const current = client.ordinaryClearFor(await read(), context)!;
    await expect(old()).rejects.toBeDefined();
    const pending = current();
    const fresh = read();
    await expect(pending).rejects.toBeDefined();
    const latest = client.ordinaryClearFor(await fresh, workspace)!;
    mocks.invoke.mockRejectedValueOnce(Error('failure'));
    await expect(
      client.invoke('chat:contexts:list', { workspaceId }),
    ).rejects.toBeDefined();
    await expect(latest()).rejects.toBeDefined();
    const final = client.ordinaryClearFor(await read(), context)!;
    window.dispatchEvent(new Event('pagehide'));
    mocks.invoke.mockClear();
    await expect(final()).rejects.toBeDefined();
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
  it('invalidates a clear on competing edit and rejects non-void acknowledgements', async () => {
    const { client, read } = await open();
    const history = await read();
    const commit = client.ordinaryClearFor(history, context)!;
    mocks.invoke.mockResolvedValueOnce(null);
    await client.ordinaryEditFor(history)!('chat:contexts:close', {
      contextId: other,
    });
    await expect(commit()).rejects.toBeDefined();
    expect(mocks.invoke).toHaveBeenCalledOnce();
    const next = client.ordinaryClearFor(await read(), workspace)!;
    mocks.invoke.mockResolvedValueOnce({ success: true });
    await expect(next()).rejects.toBeDefined();
    await expect(next()).rejects.toBeDefined();
    expect(mocks.invoke).toHaveBeenCalledOnce();
  });
});

describe('ordinary example and pending fork grants', () => {
  const workspaceId = 'dev-workspace';
  const idA = '01923456-aaaa-7abc-8bcd-0123456789ab';
  const idB = '01923456-aaaa-7abc-8bcd-0123456789ac';
  function record(
    id: string,
    label: string,
    position: number,
    workspace = workspaceId,
  ): ChatContextRecord {
    return {
      id,
      label,
      workspaceId: workspace,
      position,
      initialSessionId: null,
      createdAt: 100 + position,
    };
  }
  const parts = ['Development ', 'offline ', 'reply ', 'ready.'];
  const id = (n: number) =>
    '01923456-aaaa-7abc-8bcd-' + String(100 + n).padStart(12, '0');
  const turnId = '01923456-aaaa-7abc-8bcd-0123456789ad';
  const prompt = 'Show an offline fork example.';
  const example = record(idB, 'Offline fork example', 1);
  const source: TurnRecord = {
    id: turnId,
    workspaceId,
    contextId: idB,
    idx: 0,
    status: 'completed',
    mode: 'default',
    sessionId:
      'offline48-51ba594b47da2249723d50b357e3f5d10b28e0f78b13b8d3ad49c2b3a18230d0',
    harness: 'codex',
    model: 'offline-example-v1',
    startedAt: 110,
    endedAt: 120,
    inputTokens: null,
    outputTokens: null,
    events: [
      {
        id: id(0),
        turnId,
        ts: 110,
        kind: 'user_message',
        event: { kind: 'user_message', text: prompt },
      },
      ...parts.map((delta, i) => ({
        id: id(i + 1),
        turnId,
        ts: 111 + i,
        kind: 'text' as const,
        event: { kind: 'text' as const, delta },
      })),
    ],
  };
  const first = record(idA, 'Research', 0);
  const child = {
    ...record(id(9), 'Forked chat', 2),
    initialSessionId: source.sessionId,
    initialHarness: 'codex',
    initialModel: source.model,
    forkSession: true,
  };
  const empty = {
    turns: [],
    ordinaryEditToken: 'a'.repeat(32),
    ordinaryScopeToken: 'b'.repeat(32),
    ordinaryClearTokens: [],
    ordinaryExampleToken: 'c'.repeat(32),
  };
  const seeded = {
    turns: [source],
    ordinaryEditToken: empty.ordinaryEditToken,
    ordinaryScopeToken: empty.ordinaryScopeToken,
    ordinaryClearTokens: [
      { contextId: idB, token: 'd'.repeat(32) },
      { contextId: null, token: 'e'.repeat(32) },
    ],
    ordinaryResumeTokens: [],
    ordinaryForkToken: 'f'.repeat(32),
  };
  async function open() {
    mocks.workspaceReview = true;
    const client = createTauriRendererTransport();
    await client.getRuntimeMode();
    async function read(
      result: unknown = seeded,
      tabs: unknown = [first, example],
    ) {
      mocks.invoke.mockResolvedValueOnce(tabs).mockResolvedValueOnce(result);
      await client.invoke('chat:contexts:list', { workspaceId });
      const history = await client.invoke('chat:history', { workspaceId });
      mocks.invoke.mockClear();
      return history;
    }
    return { client, read };
  }
  it('spends the initial edit and example together without ever forwarding a label, seed or discriminator', async () => {
    const { client, read } = await open();
    const history = await read(empty, [first]);
    expect(history).toStrictEqual({ turns: [] });
    expect(client.ordinaryExampleFor(structuredClone(history))).toBeUndefined();
    const add = client.ordinaryExampleFor(history)!;
    const edit = client.ordinaryEditFor(history)!;
    mocks.invoke.mockResolvedValueOnce(example);
    const result = add();
    await expect(add()).rejects.toBeDefined();
    await expect(
      edit('chat:contexts:create', { workspaceId }),
    ).rejects.toBeDefined();
    await expect(result).resolves.toStrictEqual(example);
    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith(
      DEV_SHELL_BRIDGE_COMMANDS.invoke,
      {
        request: {
          channel: 'chat:contexts:create',
          payload: { workspaceId },
          ordinaryExampleToken: empty.ordinaryExampleToken,
        },
      },
    );
    const next = await read();
    expect(client.ordinaryEditFor(next, history)).toBeDefined();
    expect(client.ordinaryExampleFor(history)).toBeUndefined();
  });
  it('authorizes exactly one fork for the selected source, excluding every competing edit or clear', async () => {
    const { client, read } = await open();
    const history = await read();
    expect(history).toStrictEqual({ turns: [source] });
    expect(client.ordinaryExampleFor(history)).toBeUndefined();
    expect(
      client.ordinaryForkFor(structuredClone(history), idB, turnId),
    ).toBeUndefined();
    for (const [ctx, turn] of [
      [idA, turnId],
      [idB, idA],
      [idB, ''],
      ['task:bad', turnId],
    ])
      expect(client.ordinaryForkFor(history, ctx, turn)).toBeUndefined();
    await expect(
      client.invoke('chat:contexts:fork', { workspaceId, turnId }),
    ).rejects.toBeDefined();
    const fork = client.ordinaryForkFor(history, idB, turnId)!;
    const clear = client.ordinaryClearFor(history, { scope: 'workspace' })!;
    mocks.invoke.mockResolvedValueOnce(child);
    const result = fork();
    await expect(fork()).rejects.toBeDefined();
    await expect(clear()).rejects.toBeDefined();
    await expect(result).resolves.toStrictEqual(child);
    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith(
      DEV_SHELL_BRIDGE_COMMANDS.invoke,
      {
        request: {
          channel: 'chat:contexts:fork',
          payload: { workspaceId, turnId },
          ordinaryForkToken: seeded.ordinaryForkToken,
        },
      },
    );
  });
  it('rejects mixed, aliased, malformed and inherited grants without invoking accessors', async () => {
    const { read } = await open();
    const get = vi.fn(() => seeded.ordinaryForkToken);
    for (const invalid of [
      { ...seeded, ordinaryExampleToken: empty.ordinaryExampleToken },
      { ...seeded, ordinaryExampleWitness: {} },
      { ...seeded, turns: [] },
      { ...seeded, [Symbol()]: true },
      Object.create(seeded),
      Object.defineProperty({ ...seeded }, 'ordinaryForkToken', { get }),
      ...[
        undefined,
        null,
        '',
        'A'.repeat(32),
        'a'.repeat(31),
        seeded.ordinaryScopeToken,
        seeded.ordinaryEditToken,
        seeded.ordinaryClearTokens[0].token,
      ].map((ordinaryForkToken) => ({ ...seeded, ordinaryForkToken })),
    ])
      await expect(read(invalid)).rejects.toBeDefined();
    expect(get).not.toHaveBeenCalled();
  });
  it('rejects caller metadata, supersession, retry after uncertain delivery and disposal', async () => {
    const { client, read } = await open();
    const bind = async () => client.ordinaryForkFor(await read(), idB, turnId)!;
    const forged = await bind();
    await expect(
      Reflect.apply(forged, null, [{ sessionId: source.sessionId }]),
    ).rejects.toBeDefined();
    expect(mocks.invoke).not.toHaveBeenCalled();
    const stale = await bind();
    const current = await bind();
    await expect(stale()).rejects.toBeDefined();
    const pending = current();
    const fresh = read();
    await expect(pending).rejects.toBeDefined();
    const next = client.ordinaryForkFor(await fresh, idB, turnId)!;
    mocks.invoke.mockRejectedValueOnce(Error('delivery lost'));
    await expect(next()).rejects.toBeDefined();
    await expect(next()).rejects.toBeDefined();
    expect(mocks.invoke).toHaveBeenCalledOnce();
    const last = await bind();
    window.dispatchEvent(new Event('pagehide'));
    mocks.invoke.mockClear();
    await expect(last()).rejects.toBeDefined();
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
  it.each([idB, child.id])(
    'blocks a direct synthetic start on draft-only tab %s before native dispatch',
    async (contextId) => {
      const { client, read } = await open();
      await read(seeded, [first, example, child]);
      await expect(
        client.subscribeStream(
          'turn:start',
          {
            workspaceId,
            contextId,
            sessionId: null,
            prompt: 'not executable',
            attachments: [],
          },
          vi.fn(),
        ),
      ).rejects.toBeDefined();
      expect(mocks.invoke).not.toHaveBeenCalled();
    },
  );
  describe('private child start grants', () => {
    const pending = [first, example, child];
    const grant = {
      contextId: child.id,
      intent: 'first',
      expectedLatestTurnId: null,
      token: '1'.repeat(32),
    };
    const arg = {
      workspaceId,
      contextId: child.id,
      prompt: 'Start here',
      sessionId: null,
      attachments: [],
    };
    const initial = { ...seeded, ordinaryChildTokens: [grant] };
    const executed = [
      first,
      example,
      record(child.id, child.label, child.position),
    ];
    const interrupted = {
      ...source,
      id: id(13),
      idx: 1,
      contextId: child.id,
      status: 'interrupted',
      harness: null,
      model: null,
      sessionId: null,
      events: [
        {
          id: id(14),
          turnId: id(13),
          ts: 110,
          kind: 'user_message',
          event: { kind: 'user_message', text: arg.prompt },
        },
      ],
    };
    const send = {
      ...grant,
      intent: 'send',
      expectedLatestTurnId: interrupted.id,
    };
    const resume = { ...send, intent: 'resume', token: '2'.repeat(32) };
    const continuation = {
      ...seeded,
      turns: [source, interrupted],
      ordinaryChildTokens: [send, resume],
      ordinaryClearTokens: [
        seeded.ordinaryClearTokens[0],
        { contextId: child.id, token: '3'.repeat(32) },
        seeded.ordinaryClearTokens[1],
      ],
    };
    describe('mixed stream grants', () => {
      const ordinary = { contextId: idA, token: '4'.repeat(32) };
      const paired = [
        { ...send, paired: true },
        { ...resume, paired: true },
      ];
      const ready = {
        ...continuation,
        ordinaryChildTokens: paired,
        ordinarySendTokens: [ordinary],
      };
      const plain = { ...arg, contextId: idA, prompt: 'Other message' };
      describe('two independent fork first Sends', () => {
        const b = { ...child, id: id(22), position: 3 };
        const c = { ...child, id: id(23), position: 4 };
        const narrow = [child, b].map(({ id }, i) => ({
          ...grant,
          contextId: id,
          token: String(i + 5).repeat(32),
          firstWithFirst: true,
        }));
        const wide = [b, c].map(({ id }, i) => ({
          ...grant,
          contextId: id,
          token: String(i + 5).repeat(32),
          firstWithFirstAndEstablished: true,
        }));
        const available = {
          ...initial,
          ordinarySendTokens: [ordinary],
          ordinaryChildTokens: narrow,
        };
        const full = { ...ready, ordinaryChildTokens: [...paired, ...wide] };
        const tabs = [...pending, b];
        const more = [...executed, b, c];
        function ids() {
          vi.mocked(crypto.randomUUID)
            .mockReturnValueOnce('00000000-0000-4000-8000-000000000007')
            .mockReturnValueOnce('00000000-0000-4000-8000-000000000008');
        }

        it.each([
          [true, true],
          [true, false],
          [false, true],
          [false, false],
        ])(
          'reserves distinct one-use siblings synchronously, reverse %s, also established %s',
          async (reverse, broad) => {
            const { client, read } = await open();
            const history = broad
              ? await read(full, more)
              : await read(available, tabs);
            expect(history).toStrictEqual({
              turns: broad ? [source, interrupted] : [source],
            });
            for (const { contextId } of broad ? wide : narrow) {
              expect(
                client.ordinaryChildFirstWithFirstFor(
                  history,
                  contextId,
                  'first',
                ),
              ).toBe(!broad);
              expect(
                client.ordinaryChildFirstWithFirstAndEstablishedFor(
                  history,
                  contextId,
                  'first',
                ),
              ).toBe(broad);
              expect(
                client.ordinaryChildFirstWithEstablishedFor(
                  history,
                  contextId,
                  'first',
                ),
              ).toBe(false);
              expect(
                client.ordinaryChildOrdinaryOnlyFor(
                  history,
                  contextId,
                  'first',
                ),
              ).toBe(false);
            }
            const grants = broad ? wide : narrow;
            const order = reverse ? [...grants].reverse() : grants;
            const actions = order.map(({ contextId }) => {
              const start = client.ordinaryChildFor(
                history,
                contextId,
                'first',
              )!;
              expect(
                client.ordinaryChildFor(
                  structuredClone(history),
                  contextId,
                  'first',
                ),
              ).toBeUndefined();
              expect(
                client.ordinaryChildFor(history, contextId, 'send'),
              ).toBeUndefined();
              return () => start({ ...arg, contextId }, vi.fn());
            });
            const third = client.ordinarySendFor(history, idA)!;
            const edit = client.ordinaryEditFor(history)!;
            const established = client.ordinaryChildFor(
              history,
              child.id,
              'send',
            );
            ids();
            const one = actions[0]();
            expect(
              client.ordinaryChildFor(history, order[0].contextId, 'first'),
            ).toBeUndefined();
            expect(
              client.ordinaryChildFor(history, order[1].contextId, 'first'),
            ).toBeDefined();
            const done = Promise.allSettled([one, actions[1]()]);
            for (const action of actions)
              await expect(action()).rejects.toBeDefined();
            if (broad)
              await expect(established!(arg, vi.fn())).rejects.toBeDefined();
            await expect(third(plain, vi.fn())).rejects.toBeDefined();
            await expect(
              edit('chat:contexts:close', { contextId: idA }),
            ).rejects.toBeDefined();
            await vi.waitFor(() =>
              expect(mocks.invoke).toHaveBeenCalledTimes(2),
            );
            const requests = mocks.invoke.mock.calls.map(
              ([, data]) => data.request,
            );
            expect(requests).toStrictEqual(
              order.map(({ contextId, token }) => ({
                channel: 'turn:start',
                id: expect.any(String),
                arg: { ...arg, contextId },
                ordinaryChildToken: token,
              })),
            );
            expect(requests[0].id).not.toBe(requests[1].id);
            mocks.channelHandlers[2]({ t: 'end' });
            await expect(actions[1]()).rejects.toBeDefined();
            mocks.channelHandlers[1]({ t: 'end' });
            expect((await done).map((r) => r.status)).toEqual([
              'fulfilled',
              'fulfilled',
            ]);
          },
        );

        it.each([false, true])(
          'rejects forged, mixed, nonliteral and unscoped permissions, combined %s',
          async (broad) => {
            const { read } = await open();
            const members = broad ? more : tabs;
            const envelope = broad ? full : available;
            const [a, peer] = broad ? wide : narrow;
            const field = broad
              ? 'firstWithFirstAndEstablished'
              : 'firstWithFirst';
            const other = broad
              ? 'firstWithFirst'
              : 'firstWithFirstAndEstablished';
            const base = { ...grant, contextId: a.contextId, token: a.token };
            const siblings = broad ? [...paired, peer] : [peer];
            const get = vi.fn(() => true);
            for (const binding of [
              ...[false, null, undefined, 1, 'true'].map((v) => ({
                ...base,
                [field]: v,
              })),
              ...['paired', 'ordinaryOnly', 'firstWithEstablished', other].map(
                (k) => ({ ...a, [k]: true }),
              ),
              { ...a, intent: 'send' },
              { ...a, expectedLatestTurnId: source.id },
              { ...a, token: peer.token },
              { ...a, token: ordinary.token },
              { ...a, contextId: peer.contextId },
              Object.assign(Object.create({ [field]: true }), base),
              Object.defineProperty({ ...base }, field, {
                get,
                enumerable: true,
              }),
              Object.defineProperty({ ...base }, field, {
                value: true,
                enumerable: false,
              }),
            ])
              await expect(
                read(
                  { ...envelope, ordinaryChildTokens: [...siblings, binding] },
                  members,
                ),
              ).rejects.toBeDefined();
            expect(get).not.toHaveBeenCalled();
            await expect(
              read(
                {
                  ...envelope,
                  ordinaryChildTokens: [
                    ...siblings,
                    a,
                    { ...a, token: '8'.repeat(32) },
                  ],
                },
                members,
              ),
            ).rejects.toBeDefined();
            await expect(
              read(
                {
                  ...(broad ? continuation : initial),
                  ordinaryChildTokens: envelope.ordinaryChildTokens,
                },
                members,
              ),
            ).rejects.toBeDefined();
            await expect(
              read(
                {
                  ...ready,
                  ordinaryChildTokens: [
                    { ...send, [field]: true },
                    { ...resume, [field]: true },
                  ],
                },
                executed,
              ),
            ).rejects.toBeDefined();
          },
        );

        it('requires a reciprocal eligible first grant at idle and an independently paired established grant for combined authority', async () => {
          const { read } = await open();
          await expect(
            read({ ...available, ordinaryChildTokens: [narrow[0]] }, pending),
          ).rejects.toBeDefined();
          await expect(
            read(
              {
                ...available,
                ordinaryChildTokens: [
                  narrow[0],
                  { ...grant, contextId: b.id, ordinaryOnly: true },
                ],
              },
              tabs,
            ),
          ).rejects.toBeDefined();
          await expect(
            read({ ...available, ordinaryChildTokens: wide }, [
              first,
              example,
              { ...b, position: 2 },
              { ...c, position: 3 },
            ]),
          ).rejects.toBeDefined();
        });

        it.each([
          [true, true],
          [true, false],
          [false, true],
          [false, false],
        ])(
          'retains the wide grant alongside a separately authorized peer, first starts first %s, established %s',
          async (firstStartsFirst, established) => {
            const { client, read } = await open();
            const history = await read(full, more);
            const claim = client.ordinaryChildFor(history, b.id, 'first')!;
            const peer = established
              ? client.ordinaryChildFor(history, child.id, 'resume')!
              : client.ordinarySendFor(history, idA)!;
            const first = () => claim({ ...arg, contextId: b.id }, vi.fn());
            const second = () =>
              peer(
                established ? { ...arg, prompt: RESUME_PROMPT } : plain,
                vi.fn(),
              );
            ids();
            const done = Promise.allSettled(
              firstStartsFirst ? [first(), second()] : [second(), first()],
            );
            await vi.waitFor(() =>
              expect(mocks.invoke).toHaveBeenCalledTimes(2),
            );
            const requests = mocks.invoke.mock.calls.map(
              ([, data]) => data.request,
            );
            expect(requests[firstStartsFirst ? 0 : 1].ordinaryChildToken).toBe(
              wide[0].token,
            );
            expect(requests[firstStartsFirst ? 1 : 0]).toMatchObject(
              established
                ? {
                    ordinaryChildToken: resume.token,
                    resumeSourceTurnId: interrupted.id,
                  }
                : { ordinarySendToken: ordinary.token },
            );
            mocks.channelHandlers[1]({ t: 'end' });
            mocks.channelHandlers[2]({ t: 'end' });
            expect((await done).map((r) => r.status)).toEqual([
              'fulfilled',
              'fulfilled',
            ]);
          },
        );

        it('revokes each subscription on page exit, rejects forged inputs and never reuses a superseded callback', async () => {
          const { client, read } = await open();
          const prior = await read(available, tabs);
          const stale = client.ordinaryChildFor(prior, child.id, 'first')!;
          const current = await read(available, tabs);
          await expect(stale(arg, vi.fn())).rejects.toBeDefined();
          const start = client.ordinaryChildFor(current, child.id, 'first')!;
          for (const field of [
            { firstWithFirst: true },
            { firstWithFirstAndEstablished: true },
            { contextId: b.id },
            { sessionId: source.sessionId },
          ]) {
            await expect(
              start({ ...arg, ...field }, vi.fn()),
            ).rejects.toBeDefined();
          }
          expect(mocks.invoke).not.toHaveBeenCalled();
          ids();
          const deliver = vi.fn();
          const second = client.ordinaryChildFor(current, b.id, 'first')!;
          const done = Promise.allSettled([
            start(arg, deliver),
            second({ ...arg, contextId: b.id }, deliver),
          ]);
          await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(2));
          const started = mocks.invoke.mock.calls.map(
            ([, data]) => data.request.id,
          );
          window.dispatchEvent(new Event('pagehide'));
          for (const channel of [1, 2])
            mocks.channelHandlers[channel]({
              t: 'chunk',
              chunk: { kind: 'event', event: { kind: 'text', delta: 'late' } },
            });
          expect((await done).map((r) => r.status)).toEqual([
            'rejected',
            'rejected',
          ]);
          expect(deliver).not.toHaveBeenCalled();
          expect(
            mocks.invoke.mock.calls
              .filter(([cmd]) => cmd === DEV_SHELL_BRIDGE_COMMANDS.streamCancel)
              .map(([, data]) => data.request.id),
          ).toEqual([...started, '00000000-0000-4000-8000-000000000006']);
          await expect(start(arg, deliver)).rejects.toBeDefined();
          await expect(
            second({ ...arg, contextId: b.id }, deliver),
          ).rejects.toBeDefined();
        });

        it('retires B’s live-read callback on A’s release until a new confirmed read', async () => {
          const { client, read } = await open();
          const before = await read(available, tabs);
          ids();
          const first = client.ordinaryChildFor(before, child.id, 'first')!(
            arg,
            vi.fn(),
          );
          await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledOnce());
          const members = [...executed, b];
          const live = await read(
            {
              turns: [
                source,
                { ...interrupted, status: 'streaming', endedAt: null },
              ],
              ordinaryScopeToken: seeded.ordinaryScopeToken,
              ordinarySendTokens: [ordinary],
              ordinaryClearTokens: [],
              ordinaryResumeTokens: [],
              ordinaryChildTokens: [{ ...narrow[1], token: '9'.repeat(32) }],
            },
            members,
          );
          const stale = client.ordinaryChildFor(live, b.id, 'first')!;
          expect(stale).toBeTypeOf('function');
          mocks.channelHandlers[1]({ t: 'end' });
          await first;
          const candidate = { ...arg, contextId: b.id };
          expect(client.ordinaryChildFor(live, b.id, 'first')).toBeUndefined();
          await expect(stale(candidate, vi.fn())).rejects.toMatchObject({
            code: 'conflict',
          });
          expect(mocks.invoke).not.toHaveBeenCalled();
          const permit = {
            ...grant,
            contextId: b.id,
            firstWithEstablished: true,
            token: '8'.repeat(32),
          };
          const confirmed = await read(
            { ...ready, ordinaryChildTokens: [...paired, permit] },
            members,
          );
          const next = client.ordinaryChildFor(confirmed, b.id, 'first')!(
            candidate,
            vi.fn(),
          );
          await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledOnce());
          expect(mocks.invoke.mock.calls[0][1].request).toMatchObject({
            arg: candidate,
            ordinaryChildToken: permit.token,
          });
          mocks.channelHandlers[2]({ t: 'end' });
          await next;
        });

        it('rejects a colliding request ID without cancelling or redirecting the first stream', async () => {
          const { client, read } = await open();
          const history = await read(available, tabs);
          const a = client.ordinaryChildFor(history, child.id, 'first')!;
          const second = client.ordinaryChildFor(history, b.id, 'first')!;
          const collision = '00000000-0000-4000-8000-000000000007';
          vi.mocked(crypto.randomUUID)
            .mockReturnValueOnce(collision)
            .mockReturnValueOnce(collision);
          const deliver = vi.fn(),
            rejected = vi.fn();
          const done = Promise.allSettled([
            a(arg, deliver),
            second({ ...arg, contextId: b.id }, rejected),
          ]);
          await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledOnce());
          expect(mocks.invoke.mock.calls[0]).toMatchObject([
            DEV_SHELL_BRIDGE_COMMANDS.streamStart,
            {
              request: {
                id: collision,
                arg,
                ordinaryChildToken: narrow[0].token,
              },
            },
          ]);
          const chunk = {
            kind: 'event',
            event: { kind: 'text', delta: 'Only A' },
          };
          mocks.channelHandlers[1]({ t: 'chunk', chunk });
          mocks.channelHandlers[1]({ t: 'end' });
          expect(await done).toMatchObject([
            { status: 'fulfilled' },
            { status: 'rejected', reason: { code: 'conflict' } },
          ]);
          expect(deliver).toHaveBeenCalledExactlyOnceWith(chunk);
          expect(rejected).not.toHaveBeenCalled();
          expect(mocks.invoke).toHaveBeenCalledOnce();
        });

        it('uses only a fresh sibling action from a live read without reviving incompatible callbacks', async () => {
          const { client, read } = await open();
          const before = await read(available, tabs);
          const stale = client.ordinaryChildFor(before, b.id, 'first')!;
          const fresh = { ...narrow[1], token: '9'.repeat(32) };
          const live = await read(
            {
              turns: [source],
              ordinaryScopeToken: seeded.ordinaryScopeToken,
              ordinarySendTokens: [ordinary],
              ordinaryClearTokens: [],
              ordinaryResumeTokens: [],
              ordinaryChildTokens: [fresh],
            },
            tabs,
          );
          const candidate = { ...arg, contextId: b.id };
          await expect(stale(candidate, vi.fn())).rejects.toBeDefined();
          expect(client.ordinaryEditFor(live)).toBeUndefined();
          expect(
            client.ordinaryChildFor(live, child.id, 'first'),
          ).toBeUndefined();
          const callback = client.ordinaryChildFor(live, b.id, 'first')!;
          const third = client.ordinarySendFor(live, idA)!;
          const job = callback(candidate, vi.fn());
          await expect(third(plain, vi.fn())).rejects.toBeDefined();
          await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledOnce());
          expect(mocks.invoke.mock.calls[0][1].request.ordinaryChildToken).toBe(
            fresh.token,
          );
          mocks.channelHandlers[1]({ t: 'end' });
          await job;
          await expect(callback(candidate, vi.fn())).rejects.toBeDefined();
        });
      });

      describe('first Send beside an established child', () => {
        const branch = { ...child, id: id(22), position: 3 };
        const permit = {
          ...grant,
          contextId: branch.id,
          token: '6'.repeat(32),
          firstWithEstablished: true,
        };
        const tabs = [...executed, branch];
        const permitted = {
          ...ready,
          ordinaryChildTokens: [...paired, permit],
        };
        const branchArg = {
          ...arg,
          contextId: branch.id,
          prompt: 'A new branch',
        };
        it.each([
          [true, true],
          [false, true],
          [true, false],
          [false, false],
        ])(
          'spends two exact actions and retires alternatives, first Send first %s, Resume %s',
          async (firstSend, resuming) => {
            const { client, read } = await open();
            const history = await read(permitted, tabs);
            expect(history).toStrictEqual({ turns: [source, interrupted] });
            const one = client.ordinaryChildFor(history, branch.id, 'first')!;
            const two = client.ordinaryChildFor(
              history,
              child.id,
              resuming ? 'resume' : 'send',
            )!;
            const other = client.ordinaryChildFor(
              history,
              child.id,
              resuming ? 'send' : 'resume',
            )!;
            const next = {
              ...arg,
              prompt: resuming ? RESUME_PROMPT : 'Continue',
            };
            const third = client.ordinarySendFor(history, idA)!;
            const edit = client.ordinaryEditFor(history)!;
            const start = () => one(branchArg, vi.fn());
            const follow = () => two(next, vi.fn());
            vi.mocked(crypto.randomUUID)
              .mockReturnValueOnce('00000000-0000-4000-8000-000000000007')
              .mockReturnValueOnce('00000000-0000-4000-8000-000000000008');
            const done = Promise.allSettled(
              firstSend ? [start(), follow()] : [follow(), start()],
            );
            await expect(start()).rejects.toBeDefined();
            await expect(follow()).rejects.toBeDefined();
            await expect(
              other(
                { ...arg, prompt: resuming ? 'Another' : RESUME_PROMPT },
                vi.fn(),
              ),
            ).rejects.toBeDefined();
            await expect(third(plain, vi.fn())).rejects.toBeDefined();
            await expect(
              edit('chat:contexts:close', { contextId: idA }),
            ).rejects.toBeDefined();
            await vi.waitFor(() =>
              expect(mocks.invoke).toHaveBeenCalledTimes(2),
            );
            const requests = mocks.invoke.mock.calls.map(
              ([, data]) => data.request,
            );
            expect(requests[firstSend ? 0 : 1]).toStrictEqual({
              channel: 'turn:start',
              id: expect.any(String),
              arg: branchArg,
              ordinaryChildToken: permit.token,
            });
            expect(requests[firstSend ? 1 : 0]).toStrictEqual({
              channel: 'turn:start',
              id: expect.any(String),
              arg: next,
              ordinaryChildToken: resuming ? resume.token : send.token,
              ...(resuming ? { resumeSourceTurnId: interrupted.id } : {}),
            });
            expect(requests[0].id).not.toBe(requests[1].id);
            mocks.channelHandlers[2]({ t: 'end' });
            mocks.channelHandlers[1]({ t: 'end' });
            expect((await done).map((r) => r.status)).toEqual([
              'fulfilled',
              'fulfilled',
            ]);
          },
        );
        it('rejects duplicate, ambiguous, nonliteral and inherited first permissions before dispatch', async () => {
          const { read } = await open();
          const get = vi.fn(() => true);
          for (const binding of [
            ...[false, null, undefined, 1, 'true'].map(
              (firstWithEstablished) => ({ ...permit, firstWithEstablished }),
            ),
            { ...permit, ordinaryOnly: true },
            { ...permit, paired: true },
            { ...permit, token: send.token },
            { ...permit, expectedLatestTurnId: interrupted.id },
            Object.defineProperty({ ...permit }, 'firstWithEstablished', {
              get,
              enumerable: true,
            }),
            Object.assign(Object.create({ firstWithEstablished: true }), {
              ...grant,
              contextId: branch.id,
              token: permit.token,
            }),
          ])
            await expect(
              read(
                { ...ready, ordinaryChildTokens: [...paired, binding] },
                tabs,
              ),
            ).rejects.toBeDefined();
          await expect(
            read(
              {
                ...ready,
                ordinaryChildTokens: [
                  ...paired,
                  permit,
                  { ...permit, token: '7'.repeat(32) },
                ],
              },
              tabs,
            ),
          ).rejects.toBeDefined();
          await expect(
            read(
              {
                ...ready,
                ordinaryChildTokens: [{ ...send, firstWithEstablished: true }],
              },
              executed,
            ),
          ).rejects.toBeDefined();
          await expect(
            read(
              { ...continuation, ordinaryChildTokens: [...paired, permit] },
              tabs,
            ),
          ).rejects.toBeDefined();
          expect(get).not.toHaveBeenCalled();
        });
        it('never authorizes a second first action and rejects stale delivery', async () => {
          const { client, read } = await open();
          const extra = { ...branch, id: id(23), position: 4 };
          const config = {
            ...ready,
            ordinaryChildTokens: [
              ...paired,
              permit,
              { ...permit, contextId: extra.id, token: '7'.repeat(32) },
            ],
          };
          const before = await read(config, [...tabs, extra]);
          const stale = client.ordinaryChildFor(before, branch.id, 'first')!;
          const current = await read(config, [...tabs, extra]);
          await expect(stale(branchArg, vi.fn())).rejects.toBeDefined();
          const one = client.ordinaryChildFor(current, branch.id, 'first')!;
          const two = client.ordinaryChildFor(current, extra.id, 'first')!;
          const started = one(branchArg, vi.fn());
          expect(
            client.ordinaryChildFor(current, extra.id, 'first'),
          ).toBeUndefined();
          await expect(
            two({ ...branchArg, contextId: extra.id }, vi.fn()),
          ).rejects.toBeDefined();
          await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledOnce());
          mocks.channelHandlers[1]({ t: 'end' });
          await started;
        });
        it.each([false, true])(
          'also allows an ordinary peer while blocking established as a third job, pending first %s',
          async (firstSend) => {
            const { client, read } = await open();
            const history = await read(permitted, tabs);
            const claim = client.ordinaryChildFor(history, branch.id, 'first')!;
            const sendPlain = client.ordinarySendFor(history, idA)!;
            const extra = client.ordinaryChildFor(history, child.id, 'send')!;
            vi.mocked(crypto.randomUUID)
              .mockReturnValueOnce('00000000-0000-4000-8000-000000000007')
              .mockReturnValueOnce('00000000-0000-4000-8000-000000000008');
            const one = () => claim(branchArg, vi.fn());
            const two = () => sendPlain(plain, vi.fn());
            const done = Promise.allSettled(
              firstSend ? [one(), two()] : [two(), one()],
            );
            await expect(extra(arg, vi.fn())).rejects.toBeDefined();
            await vi.waitFor(() =>
              expect(mocks.invoke).toHaveBeenCalledTimes(2),
            );
            expect(
              mocks.invoke.mock.calls[firstSend ? 0 : 1][1].request
                .ordinaryChildToken,
            ).toBe(permit.token);
            expect(
              mocks.invoke.mock.calls[firstSend ? 1 : 0][1].request
                .ordinarySendToken,
            ).toBe(ordinary.token);
            mocks.channelHandlers[2]({ t: 'end' });
            mocks.channelHandlers[1]({ t: 'end' });
            expect((await done).map((r) => r.status)).toEqual([
              'fulfilled',
              'fulfilled',
            ]);
          },
        );
        it('does not let a renderer supply permissions, session data or a sibling id', async () => {
          const { client, read } = await open();
          const readback = await read(permitted, tabs);
          const claim = client.ordinaryChildFor(readback, branch.id, 'first')!;
          for (const injection of [
            { firstWithEstablished: true },
            { contextId: child.id },
            { sessionId: source.sessionId },
            { model: source.model },
            { harness: 'codex' },
            { sourceTurnId: turnId },
          ]) {
            await expect(
              claim(
                { ...branchArg, ...injection } as typeof branchArg,
                vi.fn(),
              ),
            ).rejects.toBeDefined();
          }
          expect(mocks.invoke).not.toHaveBeenCalled();
        });

        it('accepts a scoped live first grant without reviving the original edit or an old pending callback', async () => {
          const { client, read } = await open();
          const initialRead = await read(permitted, tabs);
          const old = client.ordinaryChildFor(initialRead, branch.id, 'first')!;
          const live = {
            turns: continuation.turns,
            ordinaryScopeToken: seeded.ordinaryScopeToken,
            ordinaryChildTokens: [{ ...permit, token: '7'.repeat(32) }],
            ordinarySendTokens: [ordinary],
            ordinaryResumeTokens: [],
            ordinaryClearTokens: [],
          };
          const fresh = await read(live, tabs);
          await expect(old(branchArg, vi.fn())).rejects.toBeDefined();
          expect(client.ordinaryEditFor(fresh)).toBeUndefined();
          const first = client.ordinaryChildFor(fresh, branch.id, 'first')!;
          const extra = client.ordinarySendFor(fresh, idA)!;
          const job = first(branchArg, vi.fn());
          await expect(extra(plain, vi.fn())).rejects.toBeDefined();
          await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledOnce());
          expect(mocks.invoke.mock.calls[0][1].request.ordinaryChildToken).toBe(
            '7'.repeat(32),
          );
          mocks.channelHandlers[1]({ t: 'end' });
          await job;
        });
      });
      describe('first Send alongside one ordinary owner', () => {
        const permit = { ...grant, ordinaryOnly: true };
        const available = {
          ...initial,
          ordinarySendTokens: [ordinary],
          ordinaryChildTokens: [permit],
        };
        it.each([true, false])(
          'spends exactly two compatible callbacks in the same tick, child first %s',
          async (childFirst) => {
            const { client, read } = await open();
            const history = await read(available, pending);
            expect(history).toStrictEqual({ turns: [source] });
            expect(
              client.ordinaryChildPairedFor(history, child.id, 'first'),
            ).toBe(false);
            const branch = client.ordinaryChildFor(history, child.id, 'first')!;
            const sibling = client.ordinarySendFor(history, idA)!;
            const edit = client.ordinaryEditFor(history)!;
            const claim = () => branch(arg, vi.fn());
            const start = () => sibling(plain, vi.fn());
            vi.mocked(crypto.randomUUID)
              .mockReturnValueOnce('00000000-0000-4000-8000-000000000007')
              .mockReturnValueOnce('00000000-0000-4000-8000-000000000008');
            const settled = Promise.allSettled(
              childFirst ? [claim(), start()] : [start(), claim()],
            );
            await expect(claim()).rejects.toBeDefined();
            await expect(start()).rejects.toBeDefined();
            await expect(
              edit('chat:contexts:close', { contextId: idA }),
            ).rejects.toBeDefined();
            await vi.waitFor(() =>
              expect(mocks.invoke).toHaveBeenCalledTimes(2),
            );
            const requests = mocks.invoke.mock.calls.map(
              ([, data]) => data.request,
            );
            expect(requests[childFirst ? 0 : 1]).toStrictEqual({
              channel: 'turn:start',
              id: expect.any(String),
              arg,
              ordinaryChildToken: permit.token,
            });
            expect(requests[childFirst ? 1 : 0]).toStrictEqual({
              channel: 'turn:start',
              id: expect.any(String),
              arg: plain,
              ordinarySendToken: ordinary.token,
            });
            expect(requests[0].id).not.toBe(requests[1].id);
            mocks.channelHandlers[2]({ t: 'end' });
            mocks.channelHandlers[1]({ t: 'end' });
            expect((await settled).map((r) => r.status)).toEqual([
              'fulfilled',
              'fulfilled',
            ]);
          },
        );
        it('rejects ambiguous, inherited, unscoped and accessor permissions before dispatch', async () => {
          const { read } = await open();
          const get = vi.fn(() => true);
          for (const binding of [
            ...[false, null, undefined, 1, 'true'].map((ordinaryOnly) => ({
              ...grant,
              ordinaryOnly,
            })),
            { ...permit, paired: true },
            { ...permit, token: ordinary.token },
            Object.defineProperty({ ...grant }, 'ordinaryOnly', {
              get,
              enumerable: true,
            }),
            Object.assign(Object.create({ ordinaryOnly: true }), grant),
          ])
            await expect(
              read({ ...available, ordinaryChildTokens: [binding] }, pending),
            ).rejects.toBeDefined();
          await expect(
            read({ ...initial, ordinaryChildTokens: [permit] }, pending),
          ).rejects.toBeDefined();
          await expect(
            read(
              {
                ...ready,
                ordinaryChildTokens: paired.map((g) => ({
                  ...g,
                  ordinaryOnly: true,
                })),
              },
              executed,
            ),
          ).rejects.toBeDefined();
          expect(get).not.toHaveBeenCalled();
        });
        it.each([true, false])(
          'retires competing first and established grants, established competitor %s',
          async (competitorFirst) => {
            const { client, read } = await open();
            const pendingPeer = { ...child, id: id(22), position: 3 };
            const other = {
              ...permit,
              contextId: pendingPeer.id,
              token: '6'.repeat(32),
            };
            const history = await read(
              { ...available, ordinaryChildTokens: [permit, other] },
              [...pending, pendingPeer],
            );
            const branch = client.ordinaryChildFor(history, child.id, 'first')!;
            const stale = client.ordinaryChildFor(
              history,
              pendingPeer.id,
              'first',
            )!;
            const run = branch(arg, vi.fn());
            await expect(
              stale({ ...arg, contextId: pendingPeer.id }, vi.fn()),
            ).rejects.toBeDefined();
            expect(
              client.ordinaryChildFor(history, pendingPeer.id, 'first'),
            ).toBeUndefined();
            await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledOnce());
            mocks.channelHandlers[1]({ t: 'end' });
            await run;
            const next = await read(
              { ...ready, ordinaryChildTokens: [...paired, other] },
              [...executed, pendingPeer],
            );
            const one = client.ordinaryChildFor(next, pendingPeer.id, 'first')!;
            const two = client.ordinaryChildFor(next, child.id, 'send')!;
            const claim = () =>
              one({ ...arg, contextId: pendingPeer.id }, vi.fn());
            const continueChild = () => two(arg, vi.fn());
            const live = competitorFirst ? continueChild() : claim();
            await expect(
              competitorFirst ? claim() : continueChild(),
            ).rejects.toBeDefined();
            await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledOnce());
            mocks.channelHandlers[2]({ t: 'end' });
            await live;
          },
        );
        it('retires the pending first callback on supersession and blocks forged inputs', async () => {
          const { client, read } = await open();
          const old = await read(available, pending);
          const stale = client.ordinaryChildFor(old, child.id, 'first')!;
          const current = await read(
            {
              ...available,
              ordinaryChildTokens: [{ ...permit, token: '6'.repeat(32) }],
            },
            pending,
          );
          await expect(stale(arg, vi.fn())).rejects.toBeDefined();
          const branch = client.ordinaryChildFor(current, child.id, 'first')!;
          await expect(
            branch({ ...arg, contextId: idA }, vi.fn()),
          ).rejects.toBeDefined();
          await expect(
            branch({ ...arg, sessionId: source.sessionId }, vi.fn()),
          ).rejects.toBeDefined();
          await expect(
            branch({ ...arg, ordinaryOnly: true } as typeof arg, vi.fn()),
          ).rejects.toBeDefined();
          expect(mocks.invoke).not.toHaveBeenCalled();
        });
      });

      const peer = record(id(30), child.label, 3);
      const peerTurn = {
        ...interrupted,
        contextId: peer.id,
        idx: 2,
        id: id(31),
        events: interrupted.events.map((event) => ({
          ...event,
          id: id(32),
          turnId: id(31),
        })),
      };
      const peerBindings = paired.map((grant, i) => ({
        ...grant,
        contextId: peer.id,
        expectedLatestTurnId: peerTurn.id,
        token: String(i + 5).repeat(32),
      }));
      const siblings = {
        ...ready,
        turns: [...ready.turns, peerTurn],
        ordinaryChildTokens: [...paired, ...peerBindings],
        ordinaryClearTokens: [
          ...ready.ordinaryClearTokens.slice(0, -1),
          { contextId: peer.id, token: '7'.repeat(32) },
          seeded.ordinaryClearTokens[1],
        ],
      };
      const siblingTabs = [...executed, peer];
      it('retires both pending starts when a fresh ordered read wins before native dispatch', async () => {
        const { client, read } = await open();
        const history = await read(siblings, siblingTabs);
        const one = client.ordinaryChildFor(history, child.id, 'send')!;
        const two = client.ordinaryChildFor(history, peer.id, 'send')!;
        const secondArg = { ...arg, contextId: peer.id };
        const done = Promise.allSettled([
          one(arg, vi.fn()),
          two(secondArg, vi.fn()),
        ]);
        const fresh = await read(siblings, siblingTabs);
        expect((await done).map((result) => result.status)).toEqual([
          'rejected',
          'rejected',
        ]);
        expect(mocks.channelHandlers).toHaveLength(1);
        await expect(two(secondArg, vi.fn())).rejects.toBeDefined();
        expect(client.ordinaryChildFor(fresh, peer.id, 'send')).toBeDefined();
        expect(mocks.invoke).not.toHaveBeenCalled();
      });
      it('rejects sibling tokens sharing a grant or targeting the other visible turn', async () => {
        const { read } = await open();
        for (const changed of [
          { token: resume.token },
          { expectedLatestTurnId: interrupted.id },
          { contextId: child.id },
        ]) {
          await expect(
            read(
              {
                ...siblings,
                ordinaryChildTokens: [
                  ...paired,
                  peerBindings[0],
                  { ...peerBindings[1], ...changed },
                ],
              },
              siblingTabs,
            ),
          ).rejects.toBeDefined();
        }
      });
      it.each([child.id, peer.id])(
        'spends an established child grant while retaining the exact sibling callbacks (first %s)',
        async (firstId) => {
          const { client, read } = await open();
          const history = await read(siblings, siblingTabs);
          const other = firstId === peer.id ? child.id : peer.id;
          const one = client.ordinaryChildFor(history, firstId, 'send')!;
          const stale = client.ordinaryChildFor(history, firstId, 'resume')!;
          const two = client.ordinaryChildFor(history, other, 'resume')!;
          const third = client.ordinarySendFor(history, idA)!;
          vi.mocked(crypto.randomUUID)
            .mockReturnValueOnce('00000000-0000-4000-8000-000000000007')
            .mockReturnValueOnce('00000000-0000-4000-8000-000000000008');
          const firstRun = one({ ...arg, contextId: firstId }, vi.fn());
          expect(
            client.ordinaryChildFor(history, firstId, 'resume'),
          ).toBeUndefined();
          const retained = client.ordinaryChildFor(history, other, 'resume');
          const secondRun = two(
            { ...arg, contextId: other, prompt: RESUME_PROMPT },
            vi.fn(),
          );
          const done = Promise.allSettled([firstRun, secondRun]);
          expect(retained).toBeDefined();
          await expect(
            stale(
              { ...arg, contextId: firstId, prompt: RESUME_PROMPT },
              vi.fn(),
            ),
          ).rejects.toBeDefined();
          await expect(third(plain, vi.fn())).rejects.toBeDefined();
          await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(2));
          const requests = mocks.invoke.mock.calls.map(
            ([, data]) => data.request,
          );
          expect(requests).toStrictEqual([
            {
              channel: 'turn:start',
              id: expect.any(String),
              arg: { ...arg, contextId: firstId },
              ordinaryChildToken:
                firstId === peer.id ? peerBindings[0].token : send.token,
            },
            {
              channel: 'turn:start',
              id: expect.any(String),
              arg: { ...arg, contextId: other, prompt: RESUME_PROMPT },
              ordinaryChildToken:
                other === peer.id ? peerBindings[1].token : resume.token,
              resumeSourceTurnId:
                other === peer.id ? peerTurn.id : interrupted.id,
            },
          ]);
          expect(requests[0].id).not.toBe(requests[1].id);
          mocks.channelHandlers[2]({ t: 'end' });
          mocks.channelHandlers[1]({ t: 'end' });
          expect((await done).map((r) => r.status)).toEqual([
            'fulfilled',
            'fulfilled',
          ]);
        },
      );
      it.each([
        ['send', true],
        ['send', false],
        ['resume', true],
        ['resume', false],
      ] as const)(
        'spends exactly the two appropriate bindings for %s (child first %s)',
        async (intent, childFirst) => {
          const { client, read } = await open();
          const history = await read(ready, executed);
          expect(history).toStrictEqual({ turns: continuation.turns });
          expect(client.ordinarySendFor(history, child.id)).toBeUndefined();
          expect(client.ordinaryResumeFor(history, child.id)).toBeUndefined();
          expect(client.ordinaryChildFor(history, idA, intent)).toBeUndefined();
          const next = client.ordinarySendFor(history, idA)!;
          const branch = client.ordinaryChildFor(history, child.id, intent)!;
          const alternative = client.ordinaryChildFor(
            history,
            child.id,
            'send',
          )!;
          const staleEdit = client.ordinaryEditFor(history)!;
          const childArg = {
            ...arg,
            prompt: intent === 'resume' ? RESUME_PROMPT : 'Continue',
          };
          vi.mocked(crypto.randomUUID)
            .mockReturnValueOnce('00000000-0000-4000-8000-000000000007')
            .mockReturnValueOnce('00000000-0000-4000-8000-000000000008');
          const openOrdinary = () => next(plain, vi.fn());
          const openChild = () => branch(childArg, vi.fn());
          const runs = childFirst
            ? [openChild(), openOrdinary()]
            : [openOrdinary(), openChild()];
          const settled = Promise.allSettled(runs);
          await expect(alternative(arg, vi.fn())).rejects.toBeDefined();
          await expect(openOrdinary()).rejects.toBeDefined();
          await expect(
            staleEdit('chat:contexts:close', { contextId: idA }),
          ).rejects.toBeDefined();
          await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(2));
          const requests = mocks.invoke.mock.calls.map(
            ([, data]) => data.request,
          );
          expect(requests[childFirst ? 0 : 1]).toStrictEqual({
            channel: 'turn:start',
            id: expect.any(String),
            arg: childArg,
            ordinaryChildToken: intent === 'resume' ? resume.token : send.token,
            ...(intent === 'resume'
              ? { resumeSourceTurnId: interrupted.id }
              : {}),
          });
          expect(requests[childFirst ? 1 : 0]).toStrictEqual({
            channel: 'turn:start',
            id: expect.any(String),
            arg: plain,
            ordinarySendToken: ordinary.token,
          });
          expect(requests[0].id).not.toBe(requests[1].id);
          mocks.channelHandlers[2]({ t: 'end' });
          mocks.channelHandlers[1]({ t: 'end' });
          expect((await settled).map((r) => r.status)).toEqual([
            'fulfilled',
            'fulfilled',
          ]);
          await expect(openChild()).rejects.toBeDefined();
          expect(mocks.invoke).toHaveBeenCalledTimes(2);
        },
      );
      it.each([true, false])(
        'keeps an unpaired recovery exclusive (child first %s)',
        async (childFirst) => {
          const { client, read } = await open();
          const history = await read(
            { ...continuation, ordinarySendTokens: [ordinary] },
            executed,
          );
          const branch = client.ordinaryChildFor(history, child.id, 'send')!;
          const next = client.ordinarySendFor(history, idA)!;
          const run = childFirst ? branch(arg, vi.fn()) : next(plain, vi.fn());
          await expect(
            childFirst ? next(plain, vi.fn()) : branch(arg, vi.fn()),
          ).rejects.toBeDefined();
          await vi.waitFor(() => expect(mocks.channelHandlers).toHaveLength(2));
          mocks.channelHandlers[1]({ t: 'end' });
          await run;
          expect(mocks.invoke).toHaveBeenCalledOnce();
        },
      );
      it('rejects first grants marked paired and inconsistent, aliased or nonliteral pairing', async () => {
        const { read } = await open();
        await expect(
          read(
            {
              ...initial,
              ordinaryChildTokens: [{ ...grant, paired: true }],
              ordinarySendTokens: [ordinary],
            },
            pending,
          ),
        ).rejects.toBeDefined();
        const get = vi.fn(() => true);
        for (const ordinaryChildTokens of [
          [send, paired[1]],
          [paired[0], resume],
          [{ ...paired[0], token: ordinary.token }, paired[1]],
          [
            Object.defineProperty({ ...send }, 'paired', {
              enumerable: true,
              get,
            }),
            paired[1],
          ],
          ...[false, null, 1, 'true', undefined].map((value) =>
            paired.map((binding) => ({ ...binding, paired: value })),
          ),
        ])
          await expect(
            read({ ...ready, ordinaryChildTokens }, executed),
          ).rejects.toBeDefined();
        expect(get).not.toHaveBeenCalled();
      });
      it('permits paired child and exact active close after a terminal read without granting general edits or pending starts', async () => {
        const { client, read } = await open();
        const pendingSibling = { ...child, id: id(21), position: 3 };
        const live = {
          turns: continuation.turns,
          ordinaryScopeToken: seeded.ordinaryScopeToken,
          ordinaryChildTokens: paired,
          ordinarySendTokens: [],
          ordinaryResumeTokens: [],
          ordinaryClearTokens: [],
          ordinaryCloseTokens: [
            {
              contextId: child.id,
              turnId: interrupted.id,
              token: '9'.repeat(32),
            },
          ],
        };
        const original = await read(ready, executed);
        const stale = client.ordinaryChildFor(original, child.id, 'send')!;
        const current = await read(live, [...executed, pendingSibling]);
        await expect(stale(arg, vi.fn())).rejects.toBeDefined();
        expect(client.ordinaryEditFor(current)).toBeUndefined();
        expect(
          client.ordinaryChildFor(current, pendingSibling.id, 'first'),
        ).toBeUndefined();
        expect(
          client.ordinaryChildFor(current, child.id, 'resume'),
        ).toBeDefined();
        expect(
          client.ordinaryCloseFor(current, original, child.id, interrupted.id),
        ).toBeDefined();
        expect(
          client.ordinaryCloseFor(current, original, child.id, id(20)),
        ).toBeUndefined();
        expect(mocks.invoke).not.toHaveBeenCalled();
      });
    });
    it('spends first, sibling, fork, clear and edit grants together, revealing only public rows and the exact native envelope', async () => {
      const { client, read } = await open();
      const sibling = { ...child, id: id(10), position: 3 };
      const history = await read(
        {
          ...initial,
          ordinaryChildTokens: [
            grant,
            { ...grant, contextId: sibling.id, token: '4'.repeat(32) },
          ],
        },
        [...pending, sibling],
      );
      expect(history).toStrictEqual({ turns: [source] });
      expect(
        client.ordinaryChildFor(structuredClone(history), child.id, 'first'),
      ).toBeUndefined();
      expect(
        client.ordinaryChildFor(history, example.id, 'first'),
      ).toBeUndefined();
      expect(
        client.ordinaryChildFor(history, child.id, 'send'),
      ).toBeUndefined();
      const start = client.ordinaryChildFor(history, child.id, 'first')!;
      const other = client.ordinaryChildFor(history, sibling.id, 'first')!;
      const edit = client.ordinaryEditFor(history)!;
      const fork = client.ordinaryForkFor(history, idB, turnId)!;
      const clear = client.ordinaryClearFor(history, { scope: 'workspace' })!;
      const mutable = { ...arg };
      const run = start(mutable, vi.fn());
      mutable.prompt = 'mutated';
      await expect(start(arg, vi.fn())).rejects.toBeDefined();
      await expect(
        other({ ...arg, contextId: sibling.id }, vi.fn()),
      ).rejects.toBeDefined();
      await expect(
        edit('chat:contexts:close', { contextId: child.id }),
      ).rejects.toBeDefined();
      await expect(fork()).rejects.toBeDefined();
      await expect(clear()).rejects.toBeDefined();
      await vi.waitFor(() => expect(mocks.channelHandlers).toHaveLength(2));
      expect(mocks.invoke.mock.calls[0][1].request).toStrictEqual({
        id: expect.any(String),
        channel: 'turn:start',
        arg,
        ordinaryChildToken: grant.token,
      });
      mocks.channelHandlers[1]({ t: 'end' });
      await run;
      expect(mocks.invoke).toHaveBeenCalledOnce();
    });
    it.each(['send', 'resume'] as const)(
      'captures %s on the latest child only and forbids ordinary Resume',
      async (intent) => {
        const { client, read } = await open();
        const history = await read(continuation, executed);
        expect(history).toStrictEqual({ turns: continuation.turns });
        expect(client.ordinaryResumeFor(history, child.id)).toBeUndefined();
        expect(
          client.ordinaryChildFor(history, child.id, 'first'),
        ).toBeUndefined();
        const request = {
          ...arg,
          prompt: intent === 'resume' ? RESUME_PROMPT : 'Subsequent',
        };
        const run = client.ordinaryChildFor(history, child.id, intent)!(
          request,
          vi.fn(),
        );
        await vi.waitFor(() => expect(mocks.channelHandlers).toHaveLength(2));
        expect(mocks.invoke.mock.calls[0][1].request).toStrictEqual({
          id: expect.any(String),
          channel: 'turn:start',
          arg: request,
          ...(intent === 'resume'
            ? {
                ordinaryChildToken: resume.token,
                resumeSourceTurnId: interrupted.id,
              }
            : { ordinaryChildToken: send.token }),
        });
        mocks.channelHandlers[1]({ t: 'end' });
        await run;
        expect(mocks.invoke).toHaveBeenCalledOnce();
      },
    );
    it('rejects absent authority, stale reads, released views and unbound generic starts before dispatch', async () => {
      const { client, read } = await open();
      const firstRead = await read(initial, pending);
      const old = client.ordinaryChildFor(firstRead, child.id, 'first')!;
      await read(
        {
          ...initial,
          ordinaryChildTokens: [{ ...grant, token: '5'.repeat(32) }],
        },
        pending,
      );
      await expect(old(arg, vi.fn())).rejects.toBeDefined();
      await expect(
        client.subscribeStream('turn:start', arg, vi.fn()),
      ).rejects.toBeDefined();
      expect(mocks.invoke).not.toHaveBeenCalled();
      await read(continuation, executed);
      await expect(
        client.subscribeStream('turn:start', arg, vi.fn()),
      ).rejects.toBeDefined();
      expect(mocks.invoke).not.toHaveBeenCalled();
      const current = client.ordinaryChildFor(
        await read(initial, pending),
        child.id,
        'first',
      )!;
      window.dispatchEvent(new Event('pagehide'));
      mocks.invoke.mockClear();
      await expect(current(arg, vi.fn())).rejects.toBeDefined();
      expect(mocks.invoke).not.toHaveBeenCalled();
    });
    it('rejects duplicate, inherited, malformed, mixed, aliased and mismatched child grants', async () => {
      const { read } = await open();
      const get = vi.fn(() => grant.token);
      for (const ordinaryChildTokens of [
        null,
        undefined,
        [],
        new Array(1),
        [null],
        [grant, grant],
        [Object.create(grant)],
        [Object.defineProperty({ ...grant }, 'token', { get })],
        ...[
          { contextId: idA },
          { contextId: idB },
          { contextId: id(88) },
          { intent: 'resume' },
          { intent: 'send' },
          { expectedLatestTurnId: turnId },
          { extra: true },
          { token: 'A'.repeat(32) },
          { token: null },
          { token: '1'.repeat(31) },
          { token: seeded.ordinaryEditToken },
          { token: seeded.ordinaryScopeToken },
          { token: seeded.ordinaryClearTokens[0].token },
          { token: seeded.ordinaryForkToken },
        ].map((patch) => [{ ...grant, ...patch }]),
      ])
        await expect(
          read({ ...initial, ordinaryChildTokens }, pending),
        ).rejects.toBeDefined();
      expect(get).not.toHaveBeenCalled();
      for (const patch of [
        {
          ordinaryResumeTokens: [
            {
              contextId: child.id,
              sourceTurnId: interrupted.id,
              token: '7'.repeat(32),
            },
          ],
        },
        { ordinaryChildTokens: [send, { ...resume, token: send.token }] },
        {
          ordinaryChildTokens: [
            send,
            { ...resume, expectedLatestTurnId: turnId },
          ],
        },
        { ordinaryChildTokens: [{ ...send, expectedLatestTurnId: null }] },
        { ordinaryChildTokens: [resume] },
      ])
        await expect(
          read({ ...continuation, ...patch }, executed),
        ).rejects.toBeDefined();
      await expect(
        read(
          {
            turns: [],
            ordinaryEditToken: seeded.ordinaryEditToken,
            ordinaryScopeToken: seeded.ordinaryScopeToken,
            ordinaryClearTokens: [],
            ordinaryChildTokens: [grant],
          },
          pending,
        ),
      ).rejects.toBeDefined();
    });
    it('rejects forged child starts and noncanonical Resume without invoking accessors or forwarding secrets', async () => {
      const { client, read } = await open();
      const get = vi.fn(() => arg.prompt);
      for (const bad of [
        { workspaceId: 'dev-empty' },
        { contextId: idA },
        { sessionId: source.sessionId },
        { initialHarness: 'codex' },
        { model: source.model },
        { forkSession: true },
        { attachments: ['x'] },
        { prompt: ' ' },
        { prompt: '😀'.repeat(257) },
        { ordinaryChildToken: grant.token },
      ]) {
        const bound = client.ordinaryChildFor(
          await read(initial, pending),
          child.id,
          'first',
        )!;
        await expect(
          bound({ ...arg, ...bad } as typeof arg, vi.fn()),
        ).rejects.toBeDefined();
        expect(mocks.invoke).not.toHaveBeenCalled();
      }
      const bound = client.ordinaryChildFor(
        await read(initial, pending),
        child.id,
        'first',
      )!;
      await expect(
        bound(Object.defineProperty({ ...arg }, 'prompt', { get }), vi.fn()),
      ).rejects.toBeDefined();
      expect(get).not.toHaveBeenCalled();
      expect(mocks.invoke).not.toHaveBeenCalled();
      const retry = client.ordinaryChildFor(
        await read(continuation, executed),
        child.id,
        'resume',
      )!;
      await expect(retry(arg, vi.fn())).rejects.toBeDefined();
      expect(mocks.invoke).not.toHaveBeenCalled();
    });
  });
});

describe('ordinary concurrent Send grants', () => {
  const workspaceId = 'dev-workspace';
  const ids = [
    '01923456-aaaa-7abc-8bcd-0123456789ab',
    '01923456-aaaa-7abc-8bcd-0123456789ac',
    '01923456-aaaa-7abc-8bcd-0123456789ad',
  ];
  const tabs = ids.map((id, position) => ({
    workspaceId,
    position,
    id,
    label: 'Same',
    createdAt: 1,
    initialSessionId: null,
  }));
  const keys = ids.map((contextId, i) => ({
    contextId,
    token: String(i + 1).repeat(32),
  }));
  const request = (i: number) => ({
    workspaceId,
    contextId: ids[i],
    sessionId: null,
    prompt: 'prompt ' + i,
    attachments: [],
  });
  const envelope = {
    turns: [],
    ordinaryScopeToken: 'e'.repeat(32),
    ordinaryEditToken: 'd'.repeat(32),
    ordinaryClearTokens: [],
    ordinaryResumeTokens: [],
    ordinarySendTokens: keys,
  };
  async function open() {
    mocks.workspaceReview = true;
    const client = createTauriRendererTransport();
    await client.getRuntimeMode();
    async function read(ordinarySendTokens: unknown = keys) {
      mocks.invoke
        .mockResolvedValueOnce(tabs)
        .mockResolvedValueOnce({ ...envelope, ordinarySendTokens });
      await client.invoke('chat:contexts:list', { workspaceId });
      const history = await client.invoke('chat:history', { workspaceId });
      mocks.invoke.mockClear();
      return history;
    }
    return { client, read };
  }
  it('reserves separate owners from the same read, consumes competing authority and refuses to queue a third', async () => {
    const { client, read } = await open();
    const history = await read();
    vi.mocked(crypto.randomUUID)
      .mockReturnValueOnce('00000000-0000-4000-8000-000000000007')
      .mockReturnValueOnce('00000000-0000-4000-8000-000000000008');
    expect(history).toStrictEqual({ turns: [] });
    expect(
      client.ordinarySendFor(structuredClone(history), ids[0]),
    ).toBeUndefined();
    const [a, b, c] = ids.map((id) => client.ordinarySendFor(history, id)!);
    const edit = client.ordinaryEditFor(history)!;
    const mutable = request(0);
    const first = a(mutable, vi.fn());
    mutable.prompt = 'changed';
    const second = b(request(1), vi.fn());
    await expect(a(request(0), vi.fn())).rejects.toBeDefined();
    await expect(c(request(2), vi.fn())).rejects.toBeDefined();
    await expect(
      edit('chat:contexts:close', { contextId: ids[2] }),
    ).rejects.toBeDefined();
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(2));
    const requests = mocks.invoke.mock.calls.map(([, data]) => data.request);
    expect(requests).toEqual(
      expect.arrayContaining(
        [0, 1].map((i) => ({
          id: expect.any(String),
          channel: 'turn:start',
          arg: request(i),
          ordinarySendToken: keys[i].token,
        })),
      ),
    );
    expect(requests[0].id).not.toBe(requests[1].id);
    expect(mocks.channelHandlers).toHaveLength(3);
    mocks.channelHandlers[2]({ t: 'end' });
    mocks.channelHandlers[1]({ t: 'end' });
    await Promise.all([first, second]);
    await expect(c(request(2), vi.fn())).rejects.toBeDefined();
    expect(mocks.invoke).toHaveBeenCalledTimes(2);
  });
  it('rejects an earlier read, a crossed context and a substituted session before dispatch', async () => {
    const { client, read } = await open();
    const stale = client.ordinarySendFor(await read(), ids[0])!;
    const history = await read(
      keys.map((key, i) => ({ ...key, token: String(i + 4).repeat(32) })),
    );
    await expect(stale(request(0), vi.fn())).rejects.toBeDefined();
    const send = client.ordinarySendFor(history, ids[0])!;
    await expect(send(request(1), vi.fn())).rejects.toBeDefined();
    await expect(
      send({ ...request(0), sessionId: 'forged' }, vi.fn()),
    ).rejects.toBeDefined();
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
  it('rejects duplicate, cross-purpose, nonmember and malformed grants', async () => {
    const { read } = await open();
    for (const bad of [
      [keys[0], { ...keys[0], token: keys[1].token }],
      [keys[0], { ...keys[1], token: keys[0].token }],
      [{ ...keys[0], token: envelope.ordinaryScopeToken }],
      [{ ...keys[0], token: envelope.ordinaryEditToken }],
      [{ ...keys[0], contextId: '01923456-aaaa-7abc-8bcd-0123456789af' }],
      [{ ...keys[0], streamId: ids[1] }],
      [{ ...keys[0], token: 'bad' }],
      null,
    ])
      await expect(read(bad)).rejects.toBeDefined();
  });
});
