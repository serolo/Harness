import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import type { CommandChannel, CommandReq } from '@shared/ipc';
import { offlineIntegrationsProfile } from '../../test/tauriOfflineIntegrations';
import * as files from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeTestDirectory } from '../test-utils';
import { PassThrough } from 'node:stream';
import { ProjectsRepo } from '../db/repos/projects';
import { WorkspacesRepo } from '../db/repos/workspaces';
import type { StagingPin } from './devShellGitStagingIndex';
import type * as workspaceReview from './devShellWorkspaceReview';
import type * as database from '../db/openAtPath';

import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { AgentRuntimeError } from '../../../scripts/tauri-dev-shell-agent-runtime.mjs';
import type { OfflineKnowledgeSettings } from './devShellKnowledge';
import type { DevShellChatStream } from './devShellChatStream';

const mocks = vi.hoisted(() => ({
  openAnalytics: vi.fn(),
  closeAnalytics: vi.fn(),
  destroy: vi.fn(() => Promise.resolve()),
  release: vi.fn(() => Promise.resolve()),
  githubClose: vi.fn(() => Promise.resolve()),
  githubRoute: vi.fn<() => Promise<unknown>>(() =>
    Promise.resolve([{ number: 42 }]),
  ),
  ptyOpen: vi.fn(),
  ordinaryRetire: vi.fn(),
  bindOrdinaryCommits: vi.fn<DevShellChatStream['bindOrdinaryCommits']>(),
  ordinaryStart: vi.fn(async () => undefined),
  ordinaryClear: vi.fn(async () => undefined),
  ordinaryExample: vi.fn(async () => ({ label: 'Offline fork example' })),
  ordinaryFork: vi.fn(async () => ({ label: 'Forked chat' })),
  ptyClose: vi.fn(() => true),
  ptyRequestClose: vi.fn(async (_owner: string, _request: unknown) => true),
  ptyCloseAll: vi.fn(() => Promise.resolve()),
  workspaceClose: vi.fn(() => Promise.resolve()),
  retireWorkspaceFeed: vi.fn(),
  observeWorkspaceFeed: vi.fn(),
  importedClose: vi.fn(() => Promise.resolve()),
  openRejections: vi.fn(),
  chatRoute: vi.fn(async (route: string) =>
    route === 'chat:history'
      ? { turns: [] }
      : route === 'chat:clear' ||
          route === 'chat:clearContext' ||
          route === 'chat:contexts:close' ||
          route === 'chat:contexts:rename'
        ? undefined
        : [],
  ),
  settingsOpen: vi.fn(() =>
    Promise.resolve({
      invoke: vi.fn(),
      withKnowledgeSettings: vi.fn(),
      close: vi.fn(() => Promise.resolve()),
      getBranchPrefix: vi.fn(() => Promise.resolve('agent')),
      getDefaultHarness: vi.fn(() => Promise.resolve('claude_code')),
    }),
  ),
  authorizesRepositoryProject: vi.fn<(id: string) => Promise<boolean>>(),
  agentList: vi.fn(() => Promise.resolve([])),
  agentConnect:
    vi.fn<(_provider: string, _signal: AbortSignal) => Promise<boolean>>(),
  agentDisconnect: vi.fn(() => Promise.resolve()),
  fixtureStart: vi.fn(() => Promise.resolve()),
}));

vi.mock('node:fs/promises', async (importOriginal) => ({
  ...(await importOriginal<typeof files>()),
  lstat: vi.fn(() =>
    Promise.resolve({
      isDirectory: () => true,
      isFile: () => true,
      isSymbolicLink: () => false,
    }),
  ),
  readFile: vi.fn(() =>
    Promise.resolve(JSON.stringify({ version: 1, generation: 3 })),
  ),
  realpath: vi.fn((path: string) => Promise.resolve(path)),
  unlink: vi.fn(() => {
    mocks.release();
    return Promise.resolve();
  }),
  writeFile: vi.fn(() => Promise.resolve()),
}));

vi.mock('./devShellWorkspace', () => {
  return {
    DEV_SHELL_PROJECT_ID: 'dev-project',
    DEV_SHELL_INITIAL_WORKSPACE_ID: 'dev-workspace',
    DEV_SHELL_WORKSPACE_COMMAND_ROUTES: [],
    DEV_SHELL_WORKSPACE_STREAM_ROUTES: ['workspace:create'],
    projectDevShellProject: (value: unknown) => value,
    projectDevShellWorkspace: (value: unknown) => value,
    DevShellWorkspaceSession: {
      open: vi.fn(() =>
        Promise.resolve({
          invoke: vi.fn(),
          runStream: vi.fn(async () => undefined),
          withFixtureWorkspace: vi.fn(),
          close: mocks.workspaceClose,
          retireWorkspaceFeed: mocks.retireWorkspaceFeed,
          observeWorkspaceFeed: mocks.observeWorkspaceFeed,
        }),
      ),
    },
  };
});

// These wire tests use a stub connection. Exercise the real ordinary chat
// store independently in devShellOrdinaryChat.test.ts.
vi.mock('./devShellOrdinaryChat', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  openOrdinaryChat: vi.fn(async () => ({
    bindOrdinaryCommits: mocks.bindOrdinaryCommits,
    read: vi.fn(),
    retire: mocks.ordinaryRetire,
    start: mocks.ordinaryStart,
    clear: mocks.ordinaryClear,
    example: mocks.ordinaryExample,
    fork: mocks.ordinaryFork,
    interrupt: vi.fn(),
  })),
}));

vi.mock('./devShellChat', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  DevShellChat: {
    open: async (
      _db: unknown,
      _guard: unknown,
      _emit: unknown,
      opts?: { edit?: boolean; actions?: string },
    ) => ({
      invoke: mocks.chatRoute,
      editable: opts?.edit === true,
      actions: opts?.actions,
    }),
  },
}));

vi.mock('./devShellFixtureRuns', () => ({
  DevShellFixtureRuns: class {
    start = mocks.fixtureStart;
    close = vi.fn(() => Promise.resolve());
  },
}));

vi.mock('./devShellKnowledgeRejections', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  openKnowledgeRejections: mocks.openRejections,
}));

vi.mock('./devShellSettings', async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  return { ...original, DevShellSettings: { open: mocks.settingsOpen } };
});

// These protocol tests use a stub database and no checkout. The real
// registration grant is covered by devShellOrdinaryRegistration.test.ts.
vi.mock('./devShellProjectRegistration', async (load) => ({
  ...(await load<Record<string, unknown>>()),
  DevShellProjectRegistration: {
    open: vi.fn(async () => ({ owns: () => false })),
  },
}));

vi.mock(
  '../../../scripts/tauri-dev-shell-agent-runtime.mjs',
  async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return {
      ...actual,
      openAgentRuntime: () =>
        Promise.resolve({
          list: mocks.agentList,
          connect: mocks.agentConnect,
          disconnect: mocks.agentDisconnect,
        }),
    };
  },
);

vi.mock('./devShellWorkspaceReview', async (importOriginal) => ({
  ...(await importOriginal<typeof workspaceReview>()),
  DevShellWorkspaceReview: class {
    withVerifiedWorkspace<T>(use: () => Promise<T>) {
      return use();
    }
    close() {}
  },
}));

vi.mock('../db/openAtPath', async (importOriginal) => {
  const db = await importOriginal<typeof database>();
  return {
    openDbAtPath: vi.fn((path: string) => {
      if (path !== ':memory:') return { destroy: mocks.destroy };
      mocks.openAnalytics();
      const analytics = db.openDbAtPath(path);
      const destroy = analytics.destroy.bind(analytics);
      vi.spyOn(analytics, 'destroy').mockImplementation(async () => {
        await destroy();
        mocks.closeAnalytics();
      });
      return analytics;
    }),
    openCurrentSchemaReadOnly: vi.fn(() => ({ destroy: mocks.destroy })),
  };
});

vi.mock('../db/repos/projects', () => ({
  ProjectsRepo: class ProjectsRepo {
    getById(): Promise<null> {
      return Promise.resolve(null);
    }
    list(): Promise<[]> {
      return Promise.resolve([]);
    }
  },
}));

vi.mock('../db/repos/workspaces', () => ({
  WorkspacesRepo: class WorkspacesRepo {
    getById(): Promise<null> {
      return Promise.resolve(null);
    }
    listByProject(): Promise<[]> {
      return Promise.resolve([]);
    }
  },
}));

vi.mock('../ipc/readModelRoutes', () => ({
  READ_MODEL_ROUTE_CHANNELS: [
    'app:ping',
    'project:list',
    'workspace:list',
    'workspace:get',
  ],
  createReadModelRoutes: vi.fn(() => ({
    'app:ping': vi.fn(() => Promise.resolve('ok')),
    'project:list': vi.fn(() => Promise.resolve([])),
    'workspace:list': vi.fn(() => Promise.resolve([])),
    'workspace:get': vi.fn(() => Promise.resolve(null)),
  })),
}));

vi.mock('./importedProfileRead', () => ({
  IMPORTED_READ_ROUTES: [
    'app:ping',
    'project:list',
    'workspace:list',
    'workspace:get',
  ],
  openImportedProfileReadSession: vi.fn(() =>
    Promise.resolve({
      routes: {
        'app:ping': vi.fn(() => Promise.resolve('ok')),
        'project:list': vi.fn(() => Promise.resolve([])),
        'workspace:list': vi.fn(() => Promise.resolve([])),
        'workspace:get': vi.fn(() => Promise.resolve(null)),
      },
      invoke: vi.fn(),
      authorizesRepositoryProject: mocks.authorizesRepositoryProject,
      close: mocks.importedClose,
    }),
  ),
}));

vi.mock('./devShellPty', () => ({
  DevShellPtyRegistry: class FakeRegistry {
    open(
      _owner: string,
      _request: unknown,
      sink: { started(id: string): void },
    ): string {
      mocks.ptyOpen(_owner, _request);
      sink.started('pty-fixture');
      return 'pty-fixture';
    }
    closeAllAndWait(): Promise<void> {
      return mocks.ptyCloseAll();
    }
    close(): boolean {
      return mocks.ptyClose();
    }
    requestClose(owner: string, request: unknown): Promise<boolean> {
      return mocks.ptyRequestClose(owner, request);
    }
  },
}));

vi.mock('./devShellGithub', async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  return {
    ...original,
    openDevShellGithubSession: vi.fn(() =>
      Promise.resolve({
        routes: {
          'github:getWorkspacePr': vi.fn(),
          'github:getPrWorkspace': vi.fn(),
          'github:getPrActivityPage': vi.fn(),
          'github:listPrs': mocks.githubRoute,
          'github:listWorkspacePrs': vi.fn(async () => [{ number: 43 }]),
          'github:findOpenPr': vi.fn(async () => ({ number: 44 })),
          'github:listIssues': vi.fn(),
        },
        close: mocks.githubClose,
      }),
    ),
  };
});

import {
  decodeDevShellBootstrap,
  DEV_SHELL_MAX_BUFFER_BYTES,
  DEV_SHELL_MAX_LIVE_REQUESTS,
  DEV_SHELL_MAX_RESPONSE_FRAME_BYTES,
  DevShellFrameDecoder,
  DevShellProtocolError,
  encodeDevShellFrame,
  runDevShellSidecar,
  type DevShellBootstrap,
  type DevShellFrame,
  type SyntheticDevShellBootstrap,
} from './devShellSidecar';

const key = Buffer.alloc(32, 7);

function bootstrap(
  overrides: Partial<SyntheticDevShellBootstrap> = {},
): SyntheticDevShellBootstrap {
  return {
    version: 1,
    profileMode: 'synthetic',
    generation: 3,
    keyBase64: key.toString('base64'),
    sourceProfileRoot: '/private/synthetic/profile',
    destinationParent: '/private/synthetic/destination',
    runtimeProfileRoot: '/private/synthetic/runtime-profile',
    repositoryRoot: '/private/synthetic/repository',
    managedWorktreeRoot: '/private/synthetic/managed-worktrees',
    lifecycleJournalRoot: '/private/synthetic/control/lifecycle-journal',
    projectId: 'dev-project',
    initialWorkspaceId: 'dev-workspace',
    gitExecutable: '/usr/bin/git',
    workspaceRoots: [
      {
        id: 'dev-workspace',
        path: '/private/synthetic/managed-worktrees/development',
      },
    ],
    githubFixture: null,
    ...overrides,
  };
}

function importedBootstrap(): DevShellBootstrap {
  return {
    version: 1,
    profileMode: 'imported-read-only',
    generation: 3,
    keyBase64: key.toString('base64'),
    runtimeProfileRoot: '/private/imported/generations/current',
    ownershipRoot: '/private/imported',
    ownerToken: Buffer.alloc(16, 7).toString('base64'),
  };
}

function frame(
  sequence: number,
  requestId: string,
  kind: DevShellFrame['kind'] = 'request',
  payload: unknown = {
    route: 'app:ping',
    request: null,
    owner: 'window-1',
  },
): DevShellFrame {
  return {
    version: 1,
    generation: 3,
    sequence,
    requestId,
    kind,
    payload,
  };
}

function rejectionGrant() {
  return {
    fixtureKnowledgeRejection: true,
    knowledgeRejectionPins: {
      root: { dev: '1', ino: '2' },
      slots: [
        { dev: '1', ino: '3' },
        { dev: '1', ino: '4' },
      ],
    },
  };
}

function encodedBootstrap(value: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(value));
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32BE(body.length);
  return Buffer.concat([prefix, body]);
}

beforeEach(() => {
  mocks.openRejections.mockReset();
  mocks.openAnalytics.mockClear();
  mocks.closeAnalytics.mockClear();
  mocks.destroy.mockClear();
  mocks.release.mockClear();
  mocks.githubClose.mockReset();
  mocks.githubClose.mockResolvedValue(undefined);
  mocks.githubRoute.mockReset();
  mocks.githubRoute.mockResolvedValue([{ number: 42 }]);
  mocks.ptyOpen.mockClear();
  mocks.ordinaryRetire.mockClear();
  mocks.bindOrdinaryCommits.mockClear();
  mocks.ordinaryStart.mockClear();
  mocks.ordinaryClear.mockClear();
  mocks.ordinaryExample.mockClear();
  mocks.ordinaryFork.mockClear();
  mocks.ptyClose.mockClear();
  mocks.ptyRequestClose.mockClear();
  mocks.ptyCloseAll.mockReset();
  mocks.ptyCloseAll.mockResolvedValue(undefined);
  mocks.workspaceClose.mockClear();
  mocks.retireWorkspaceFeed.mockClear();
  mocks.observeWorkspaceFeed.mockClear();
  mocks.importedClose.mockClear();
  mocks.settingsOpen.mockClear();
  mocks.authorizesRepositoryProject.mockReset();
  mocks.agentList.mockClear();
  mocks.agentConnect.mockReset().mockResolvedValue(true);
  mocks.agentDisconnect.mockClear();
});

const ordinaryPins = {
  workspaceReview: 'a'.repeat(64),
  ordinaryRegistration: 'b'.repeat(64),
};

describe('development-shell authenticated protocol', () => {
  it.each(['main:1', 'main:2'])(
    'accepts a late workspace cancel only from the original registration (%s)',
    async (owner) => {
      const input = new PassThrough();
      const output = new PassThrough();
      const replies: string[] = [];
      output.on('data', (data: Buffer) => {
        replies.push(
          (JSON.parse(data.subarray(36).toString()) as DevShellFrame).kind,
        );
      });
      const running = runDevShellSidecar(input, output);
      input.write(encodedBootstrap(bootstrap(ordinaryPins)));
      input.write(
        encodeDevShellFrame(
          frame(1, 'folder', 'stream_start', {
            owner: 'main:1',
            route: 'workspace:create',
            request: {
              projectId: 'dev-project',
              sourceKind: 'branch',
              location: 'project',
            },
          }),
          key,
        ),
      );
      await vi.waitFor(() => expect(replies).toEqual(['ready', 'stream_end']));
      input.write(
        encodeDevShellFrame(
          frame(2, 'workspace-retire', 'workspace_retire', { owner: 'main:1' }),
          key,
        ),
      );
      input.write(
        encodeDevShellFrame(
          frame(3, 'folder', 'stream_cancel', { owner }),
          key,
        ),
      );
      input.end(encodeDevShellFrame(frame(4, 'shutdown', 'shutdown', {}), key));
      if (owner === 'main:1') {
        await running;
        expect(replies).toEqual(['ready', 'stream_end', 'shutdown_ack']);
      } else await expect(running).rejects.toThrow('stream-owner');
    },
  );

  it('retires workspace commands immediately and observes replacement reads only in ordinary sessions', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const ready = new Promise<void>((resolve) =>
      output.once('data', () => resolve()),
    );
    const running = runDevShellSidecar(input, output);
    input.write(encodedBootstrap(bootstrap(ordinaryPins)));
    const retire = encodeDevShellFrame(
      frame(1, 'workspace-retire', 'workspace_retire', { owner: 'main:1' }),
      key,
    );
    await ready;
    input.write(retire);
    input.write(
      encodeDevShellFrame(
        frame(2, 'list', 'request', {
          owner: 'main:2',
          route: 'workspace:list',
          request: { projectId: 'dev-project' },
        }),
        key,
      ),
    );
    input.write(
      encodeDevShellFrame(
        frame(3, 'detail', 'request', {
          owner: 'main:2',
          route: 'workspace:get',
          request: { id: 'dev-workspace' },
        }),
        key,
      ),
    );
    input.end(encodeDevShellFrame(frame(4, 'shutdown', 'shutdown', {}), key));
    await running;
    expect(mocks.ordinaryRetire).toHaveBeenCalledWith('main:1');
    expect(mocks.retireWorkspaceFeed.mock.calls).toEqual([['main:1'], []]);
    expect(mocks.observeWorkspaceFeed.mock.calls).toEqual([
      ['main:2'],
      ['main:2'],
    ]);
    expect(mocks.retireWorkspaceFeed.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.observeWorkspaceFeed.mock.invocationCallOrder[0],
    );
    const isolated = new PassThrough();
    const denied = runDevShellSidecar(isolated, new PassThrough());
    isolated.end(Buffer.concat([encodedBootstrap(bootstrap()), retire]));
    await expect(denied).rejects.toThrow(DevShellProtocolError);
    expect(mocks.retireWorkspaceFeed).toHaveBeenCalledTimes(2);
  });

  it('serves only the three private offline GitHub reads for the initial checkout', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const responses: DevShellFrame[] = [];
    output.on('data', (bytes: Buffer) => {
      const reply = JSON.parse(
        bytes.subarray(36).toString('utf8'),
      ) as DevShellFrame;
      expect(
        bytes.equals(
          encodeDevShellFrame(reply, key, DEV_SHELL_MAX_RESPONSE_FRAME_BYTES),
        ),
      ).toBe(true);
      responses.push(reply);
    });
    const running = runDevShellSidecar(input, output);
    void running.catch(() => undefined);
    input.write(encodedBootstrap(bootstrap(ordinaryPins)));
    let sequence = 0;
    const send = async (route: string, request: unknown, owner = 'main') => {
      const id = 'offline-' + ++sequence;
      input.write(
        encodeDevShellFrame(
          frame(sequence, id, 'request', { route, request, owner }),
          key,
        ),
      );
      await vi.waitFor(() => expect(responses).toHaveLength(sequence + 1));
      return responses.find((r) => r.requestId === id);
    };
    const project = { projectId: 'dev-project' };
    const workspace = { workspaceId: 'dev-workspace' };
    const wrap = (arg: unknown, ticket = 1) => ({ feed: 1, ticket, arg });
    try {
      await vi.waitFor(() => expect(responses[0]?.kind).toBe('ready'));
      for (const [route, arg] of [
        ['github:getWorkspacePr', workspace],
        ['github:listPrs', project],
        ['github:listIssues', project],
      ] as const) {
        expect(await send(route, arg)).toMatchObject({ kind: 'error' });
        expect(await send(route, wrap(arg), 'other')).toMatchObject({
          kind: 'error',
        });
      }
      expect(
        await send('github:getWorkspacePr', wrap(workspace)),
      ).toMatchObject({ kind: 'response', payload: { disconnected: true } });
      expect(await send('github:listPrs', wrap(project))).toMatchObject({
        kind: 'response',
        payload: [
          { number: 12, title: 'Improve offline search', author: 'maple' },
          { number: 123, title: 'Update keyboard shortcuts' },
        ],
      });
      expect(await send('github:listIssues', wrap(project))).toMatchObject({
        kind: 'response',
        payload: [
          { number: 21, title: 'Restore filter focus' },
          { number: 214, title: 'Document search tips' },
        ],
      });
      expect(await send('github:listPrs', wrap(project))).toMatchObject({
        kind: 'error',
      });
      expect(
        await send('github:listIssues', wrap({ projectId: 'other' }, 2)),
      ).toMatchObject({ kind: 'error' });
      expect(mocks.githubRoute).not.toHaveBeenCalled();
    } finally {
      input.end(
        encodeDevShellFrame(frame(++sequence, 'shutdown', 'shutdown', {}), key),
      );
      await running;
    }
    expect(responses.at(-1)?.kind).toBe('shutdown_ack');
  });
  it('requires the diff digest alone and never re-enables smoke faults on restart', () => {
    const decode = (arg: unknown) =>
      decodeDevShellBootstrap(Buffer.from(JSON.stringify(arg)));
    const fixtureDiff = 'a'.repeat(64);
    const grant = { ...bootstrap(), fixtureDiff };
    expect(decode(grant)).toStrictEqual(grant);
    const proof = { ...grant, generation: 1, diffSmoke: true };
    expect(decode(proof)).toStrictEqual(proof);
    for (const bad of [
      { ...importedBootstrap(), fixtureDiff },
      { ...grant, fixtureDiff: true },
      { ...grant, fixtureDiff: fixtureDiff.slice(1) },
      { ...grant, fixtureDiff: 'g'.repeat(64) },
      { ...grant, fixtureChat: true },
      { ...grant, projectRegistration: true },
      { ...grant, fixtureRuns: true },
      { ...grant, fixtureKnowledge: true },
      { ...grant, agentSignIn: true },
      { ...grant, githubFixture: {} },
      { ...proof, generation: 2 },
      { ...proof, diffSmoke: 'restart' },
      { ...bootstrap(), generation: 1, diffSmoke: true },
    ])
      expect(() => decode(bad)).toThrow(DevShellProtocolError);
  });

  it('admits the pinned ordinary workspace review only on its own synthetic bootstrap', () => {
    const decode = (arg: unknown) =>
      decodeDevShellBootstrap(Buffer.from(JSON.stringify(arg)));
    const { workspaceReview, ordinaryRegistration } = ordinaryPins;
    const grant = { ...bootstrap(), ...ordinaryPins };
    expect(decode(grant)).toStrictEqual(grant);
    for (const bad of [
      { ...importedBootstrap(), workspaceReview },
      { ...importedBootstrap(), ...ordinaryPins },
      { ...bootstrap(), workspaceReview },
      { ...bootstrap(), ordinaryRegistration },
      { ...bootstrap(), ordinaryRegistration, projectRegistration: true },
      ...[
        true,
        null,
        '',
        'g'.repeat(64),
        ordinaryRegistration.slice(1),
        ordinaryRegistration + 'a',
      ].map((value) => ({ ...grant, ordinaryRegistration: value })),
      ...[true, null, '', 'g'.repeat(64), workspaceReview.slice(1)].map(
        (value) => ({ ...grant, workspaceReview: value }),
      ),
      ...['fixtureGitStaging', 'fixtureGitWorkbench', 'fixtureDiff'].map(
        (k) => ({ ...grant, [k]: workspaceReview }),
      ),
      ...[
        'fixtureChat',
        'fixtureKnowledge',
        'agentSignIn',
        'fixtureRuns',
        'projectRegistration',
      ].map((k) => ({ ...grant, [k]: true })),
      { ...grant, githubFixture: {} },
      { ...grant, offlineIntegrations: true },
    ])
      expect(() => decode(bad)).toThrow(DevShellProtocolError);
  });
  it.each([
    ['ordinary', bootstrap(ordinaryPins), true],
    ['smoke', bootstrap(), false],
    ['chat fixture', bootstrap({ fixtureChat: true }), false],
    ['run fixture', bootstrap({ fixtureRuns: true }), false],
    ['imported', importedBootstrap(), false],
    [
      'verified repository',
      {
        ...importedBootstrap(),
        profileMode: 'imported-repository-read-only',
        generation: 1,
        approvedRepositoryPath: '/private/approved-checkout',
      },
      false,
    ],
  ] as const)(
    'limits authenticated dashboard reads to the main ordinary grant (%s)',
    async (_mode, profile, granted) => {
      const input = new PassThrough();
      const output = new PassThrough();
      const responses: DevShellFrame[] = [];
      // The inbound decoder has the smaller request limit. Authenticate the
      // complete response, including the dashboard catalog, with its own cap.
      output.on('data', (bytes: Buffer) => {
        const reply = JSON.parse(
          bytes.subarray(36).toString('utf8'),
        ) as DevShellFrame;
        expect(reply.generation).toBe(profile.generation);
        expect(reply.sequence).toBe(responses.length + 1);
        expect(
          bytes.equals(
            encodeDevShellFrame(reply, key, DEV_SHELL_MAX_RESPONSE_FRAME_BYTES),
          ),
        ).toBe(true);
        responses.push(reply);
      });
      const running = runDevShellSidecar(input, output);
      void running.catch(() => undefined);
      input.write(encodedBootstrap(profile));
      let seq = 0;
      const send = (
        route: string,
        request: unknown,
        owner = 'main',
        kind: DevShellFrame['kind'] = 'request',
      ) => {
        const id = 'analytics-' + ++seq;
        input.write(
          encodeDevShellFrame(
            {
              ...frame(seq, id, kind, { route, request, owner }),
              generation: profile.generation,
            },
            key,
          ),
        );
        return id;
      };
      const epoch = Date.UTC(2026, 1, 14);
      const arg = {
        scope: { kind: 'all' },
        startAt: epoch,
        endAt: epoch + 1,
        comparison: 'previous_period',
      };
      const request = { feed: 1, ticket: 1, epoch, arg };
      const channel = 'observability:dashboard';
      try {
        await vi.waitFor(() => expect(responses[0]?.kind).toBe('ready'));
        expect(mocks.openAnalytics).not.toHaveBeenCalled();
        const rejected = [
          send(channel, request, 'other'),
          send(channel, request, 'main', 'stream_start'),
          send(channel, arg),
          send(channel, { ...request, arg: { ...arg, epoch } }),
          ...[
            'observability:dashboardPanel',
            'observability:summary',
            'observability:trace',
            'observability:workspaceSummary',
            'observability:workspaceTrace',
            'observability:scopedTrace',
            'observability:clearLocalData',
            'usageCoach:list',
            'usageCoach:explain',
          ].map((route) => send(route, request)),
        ];
        await vi.waitFor(() => expect(responses).toHaveLength(seq + 1));
        for (const id of rejected)
          expect(responses.find((r) => r.requestId === id)).toMatchObject({
            kind: 'error',
            payload: { __appError: true },
          });
        expect(mocks.openAnalytics).not.toHaveBeenCalled();
        const id = send(channel, request);
        await vi.waitFor(() => expect(responses).toHaveLength(seq + 1));
        const result = responses.find((r) => r.requestId === id);
        if (granted) {
          expect(result?.kind).toBe('response');
          expect(result?.payload).toMatchObject({
            schemaVersion: 2,
            scope: arg.scope,
            metrics: expect.arrayContaining([
              expect.objectContaining({ metricId: 'turns.total', value: 4 }),
              expect.objectContaining({ metricId: 'tokens.input', value: 600 }),
            ]),
          });
          expect(mocks.openAnalytics).toHaveBeenCalledOnce();
        } else {
          expect(result).toMatchObject({
            kind: 'error',
            payload: { __appError: true },
          });
          expect(mocks.openAnalytics).not.toHaveBeenCalled();
        }
      } finally {
        input.end(
          encodeDevShellFrame(
            {
              ...frame(++seq, 'shutdown', 'shutdown', {}),
              generation: profile.generation,
            },
            key,
          ),
        );
        await running;
      }
      expect(responses.at(-1)?.kind).toBe('shutdown_ack');
      expect(mocks.closeAnalytics).toHaveBeenCalledTimes(granted ? 1 : 0);
    },
  );

  it('requires the Git workbench digest alone and never re-enables smoke faults on restart', () => {
    const decode = (arg: unknown) =>
      decodeDevShellBootstrap(Buffer.from(JSON.stringify(arg)));
    const fixtureGitWorkbench = 'a'.repeat(64);
    const grant = { ...bootstrap(), fixtureGitWorkbench };
    expect(decode(grant)).toStrictEqual(grant);
    const proof = { ...grant, generation: 1, gitWorkbenchSmoke: true };
    expect(decode(proof)).toStrictEqual(proof);
    for (const bad of [
      { ...importedBootstrap(), fixtureGitWorkbench },
      { ...grant, fixtureGitWorkbench: true },
      { ...grant, fixtureGitWorkbench: fixtureGitWorkbench.slice(1) },
      { ...grant, fixtureGitWorkbench: 'g'.repeat(64) },
      { ...grant, fixtureDiff: fixtureGitWorkbench },
      { ...grant, diffSmoke: true, generation: 1 },
      { ...grant, fixtureChat: true },
      { ...grant, projectRegistration: true },
      { ...grant, fixtureRuns: true },
      { ...grant, fixtureKnowledge: true },
      { ...grant, agentSignIn: true },
      { ...grant, githubFixture: {} },
      { ...proof, generation: 2 },
      { ...proof, gitWorkbenchSmoke: 'restart' },
      { ...bootstrap(), generation: 1, gitWorkbenchSmoke: true },
    ])
      expect(() => decode(bad)).toThrow(DevShellProtocolError);
  });

  it('refuses an extra file in a fork runtime before SQLite ownership and admits the same clean profile', async () => {
    const { mkdtemp, realpath, writeFile, mkdir, unlink, lstat } =
      await vi.importActual<typeof files>('node:fs/promises');
    const temporary = await mkdtemp(join(tmpdir(), 'fork-profile-test-'));
    try {
      const root = await realpath(temporary);
      const control = join(root, 'control');
      const runtime = join(root, 'runtime-profile');
      await mkdir(control, { mode: 0o700 });
      await mkdir(runtime, { mode: 0o700 });
      for (const grant of [
        'fixture-chat',
        'fixture-chat-stream',
        'fixture-chat-fork-stream',
      ])
        await writeFile(join(control, '.' + grant), grant + '-v1\n', {
          mode: 0o600,
        });
      await writeFile(join(runtime, 'app.db'), '', { mode: 0o600 });
      const sentinel = join(runtime, 'settings.toml');
      await writeFile(sentinel, '', { mode: 0o600 });
      const boot = bootstrap({
        fixtureChat: true,
        chatStream: true,
        chatForkStream: true,
        runtimeProfileRoot: runtime,
        destinationParent: control,
        sourceProfileRoot: join(root, 'profile-source'),
        repositoryRoot: join(root, 'repository'),
        managedWorktreeRoot: join(root, 'managed-worktrees'),
        lifecycleJournalRoot: join(control, 'lifecycle-journal'),
        workspaceRoots: [],
      });
      const launch = () => {
        const input = new PassThrough();
        input.end(encodedBootstrap(boot));
        return runDevShellSidecar(input, new PassThrough());
      };
      vi.mocked(files.lstat).mockImplementation(lstat);
      vi.mocked(files.writeFile).mockImplementation(writeFile);
      await expect(launch()).rejects.toMatchObject({
        category: 'fixture-chat-fork-profile',
      });
      expect(mocks.settingsOpen).not.toHaveBeenCalled();
      await unlink(sentinel);
      await launch();
      expect(mocks.settingsOpen).toHaveBeenCalledOnce();
    } finally {
      vi.mocked(files.lstat).mockReset();
      vi.mocked(files.writeFile).mockReset();
      removeTestDirectory(temporary);
    }
  });
  it('accepts the standalone synthetic fork stream and confines faults to the first proof generation', () => {
    const decode = (value: unknown) =>
      decodeDevShellBootstrap(Buffer.from(JSON.stringify(value)));
    const flags = {
      fixtureChat: true,
      chatStream: true,
      chatForkStream: true,
    } as const;
    const grant = { ...bootstrap(), ...flags };
    expect(decode(grant)).toEqual(grant);
    for (const phase of [
      'fork-before',
      'fork-after',
      'claim-before',
      'claim-after',
      'admitted',
      'captured',
      'delta',
      'terminal',
      'both',
      'workflow',
      'missing',
      'echo',
      'failure',
    ]) {
      const proof = {
        ...grant,
        generation: 1,
        chatForkProof: true,
        chatStreamSmoke: phase,
      };
      expect(decode(proof)).toEqual(proof);
      expect(() => decode({ ...proof, generation: 2 })).toThrow(
        DevShellProtocolError,
      );
      expect(() =>
        decode({ ...grant, generation: 1, chatStreamSmoke: phase }),
      ).toThrow(DevShellProtocolError);
    }
    for (const bad of [
      { ...importedBootstrap(), ...flags },
      { ...bootstrap(), chatForkStream: true },
      { ...bootstrap(), fixtureChat: true, chatForkStream: true },
      { ...bootstrap(), chatStream: true, chatForkStream: true },
      { ...bootstrap(), chatForkProof: true },
      { ...grant, chatResume: true },
      { ...grant, fixtureChatEdit: true },
      { ...grant, fixtureChatActions: true },
      {
        ...grant,
        generation: 1,
        chatForkProof: true,
        chatStreamSmoke: 'started',
      },
      ...[false, 1, 'true', null].map((chatForkStream) => ({
        ...grant,
        chatForkStream,
      })),
    ])
      expect(() => decode(bad)).toThrow(DevShellProtocolError);
  });
  it('admits Resume only for the authenticated synthetic viewer with streaming and no restart barriers', () => {
    const decode = (value: unknown) =>
      decodeDevShellBootstrap(Buffer.from(JSON.stringify(value)));
    const flags = {
      fixtureChat: true,
      chatStream: true,
      chatResume: true,
    } as const;
    const grant = bootstrap(flags);
    expect(decode(grant)).toEqual(grant);
    for (const chatStreamSmoke of [
      'before',
      'started',
      'delta',
      'terminal',
      'workflow',
    ]) {
      const proof = { ...grant, generation: 1, chatStreamSmoke };
      expect(decode(proof)).toEqual(proof);
      expect(() => decode({ ...proof, generation: 2 })).toThrow(
        DevShellProtocolError,
      );
    }
    for (const invalid of [
      { ...bootstrap(), chatResume: true },
      { ...bootstrap(), fixtureChat: true, chatResume: true },
      { ...bootstrap(), chatStream: true, chatResume: true },
      { ...importedBootstrap(), ...flags },
      {
        ...importedBootstrap(),
        profileMode: 'imported-repository-read-only',
        ...flags,
      },
      { ...grant, fixtureChatEdit: true },
      { ...grant, fixtureChatActions: true },
      { ...grant, fixtureChatEdit: true, fixtureChatActions: true },
      { ...grant, generation: 1, chatStreamSmoke: 'delivery-before' },
      { ...grant, generation: 1, chatEditSmoke: 'before' },
      ...[false, 1, 'true', null].map((chatResume) => ({
        ...grant,
        chatResume,
      })),
    ])
      expect(() => decode(invalid)).toThrow(DevShellProtocolError);
  });

  it('authenticates streaming separately from every other chat grant and restricts fault phases to generation one', () => {
    const decode = (value: unknown) =>
      decodeDevShellBootstrap(Buffer.from(JSON.stringify(value)));
    const grant = { ...bootstrap(), fixtureChat: true, chatStream: true };
    expect(decode(grant)).toEqual(grant);
    for (const chatStreamSmoke of [
      'before',
      'started',
      'delta',
      'terminal',
      'workflow',
    ]) {
      const payload = { ...grant, chatStreamSmoke, generation: 1 };
      expect(decode(payload)).toEqual(payload);
      for (const extra of [
        { generation: 2 },
        { chatStreamSmoke: 'other' },
        { chatEditSmoke: 'before' },
        { chatActionsSmoke: 'fork-after' },
      ])
        expect(() => decode({ ...payload, ...extra })).toThrow(
          DevShellProtocolError,
        );
    }
    for (const invalid of [
      { ...bootstrap(), chatStream: true },
      { ...bootstrap(), fixtureChat: true, chatStreamSmoke: 'before' },
      { ...importedBootstrap(), fixtureChat: true, chatStream: true },
      ...[
        'fixtureChatEdit',
        'fixtureChatActions',
        'agentSignIn',
        'fixtureRuns',
        'fixtureKnowledge',
        'projectRegistration',
      ].map((key) => ({ ...grant, [key]: true })),
      ...['true', 1, false].map((chatStream) => ({ ...grant, chatStream })),
    ])
      expect(() => decode(invalid)).toThrow(DevShellProtocolError);
  });

  it('accepts only complete authenticated chat actions and first-generation crash controls', () => {
    const decode = (value: unknown) =>
      decodeDevShellBootstrap(Buffer.from(JSON.stringify(value)));
    const grant = {
      ...bootstrap(),
      fixtureChat: true,
      fixtureChatEdit: true,
      fixtureChatActions: true,
    };
    expect(decode(grant)).toEqual(grant);
    for (const action of ['fork', 'context', 'workspace'])
      for (const window of ['before', 'after']) {
        const smoke = {
          ...grant,
          generation: 1,
          chatActionsSmoke: action + '-' + window,
        };
        expect(decode(smoke)).toEqual(smoke);
        for (const invalid of [
          { ...smoke, generation: 2 },
          { ...smoke, chatEditSmoke: 'before' },
          { ...smoke, chatActionsSmoke: 'unknown' },
          { ...smoke, fixtureChatActions: false },
        ]) {
          expect(() => decode(invalid)).toThrow(DevShellProtocolError);
        }
      }
    for (const invalid of [
      { ...bootstrap(), fixtureChatActions: true },
      { ...bootstrap(), fixtureChat: true, fixtureChatActions: true },
      { ...importedBootstrap(), fixtureChatActions: true },
      { ...grant, fixtureChatActions: 1 },
      { ...grant, fixtureChatEdit: false },
      { ...grant, fixtureKnowledge: true },
      { ...grant, agentSignIn: true },
    ]) {
      expect(() => decode(invalid)).toThrow(DevShellProtocolError);
    }
  });
  it('requires the chat grant and exact true flag for the edit submode', () => {
    const decode = (value: unknown) =>
      decodeDevShellBootstrap(Buffer.from(JSON.stringify(value)));
    const grant = { ...bootstrap(), fixtureChat: true, fixtureChatEdit: true };
    expect(decode(grant)).toEqual(grant);
    for (const chatEditSmoke of ['before', 'after']) {
      const smoke = { ...grant, generation: 1, chatEditSmoke };
      expect(decode(smoke)).toEqual(smoke);
      expect(() => decode({ ...smoke, generation: 2 })).toThrow(
        DevShellProtocolError,
      );
      expect(() =>
        decode({
          ...bootstrap(),
          fixtureChat: true,
          generation: 1,
          chatEditSmoke,
        }),
      ).toThrow(DevShellProtocolError);
    }
    expect(() =>
      decode({ ...grant, generation: 1, chatEditSmoke: 'unknown' }),
    ).toThrow(DevShellProtocolError);

    for (const invalid of [
      { ...bootstrap(), fixtureChatEdit: true },
      { ...importedBootstrap(), fixtureChat: true, fixtureChatEdit: true },
      { ...grant, fixtureChatEdit: 1 },
      { ...grant, fixtureChatEdit: 'true' },
      { ...grant, fixtureChatEdit: false },
      { ...grant, fixtureChat: false },
      { ...grant, agentSignIn: true },
      { ...grant, fixtureRuns: true },
      { ...grant, fixtureKnowledge: true },
      { ...grant, projectRegistration: true },
    ])
      expect(() => decode(invalid)).toThrow(DevShellProtocolError);
  });

  it('accepts chat only under its own authenticated synthetic grant', () => {
    const decode = (value: unknown) =>
      decodeDevShellBootstrap(Buffer.from(JSON.stringify(value)));
    const grant = { ...bootstrap(), fixtureChat: true };
    expect(decode(grant)).toEqual(grant);
    for (const extra of [
      { fixtureChat: false },
      { fixtureChat: 1 },
      { agentSignIn: true },
      { fixtureKnowledge: true },
      { fixtureRuns: true },
      { projectRegistration: true },
      {
        githubFixture: {
          owner: 'octo-owner',
          name: 'read-fixture',
          prNumber: 42,
          branch: 'feature/read-parity',
          resolutionMode: 'number',
          ghExecutable: '/usr/local/bin/gh',
          authConfig: { home: '/private/home' },
        },
      },
      { chatPath: '/outside' },
    ]) {
      expect(() => decode({ ...grant, ...extra })).toThrow(
        DevShellProtocolError,
      );
    }
    expect(() => decode({ ...importedBootstrap(), fixtureChat: true })).toThrow(
      DevShellProtocolError,
    );
  });

  it.each([true, false, 'edit', 'actions'] as const)(
    'enforces chat authorization before dispatch over authenticated frames (grant %s)',
    async (granted) => {
      const actions = granted === 'actions';
      const editable = granted === 'edit' || actions;
      const tab = '00000000-0000-7000-8000-000000000001';
      const rename = { contextId: tab, label: 'Changed' };
      const close = { contextId: tab };
      const input = new PassThrough();
      const output = new PassThrough();
      const decoder = new DevShellFrameDecoder(key, 3);
      const responses: DevShellFrame[] = [];
      output.on('data', (chunk: Buffer) =>
        responses.push(...decoder.push(chunk)),
      );
      mocks.chatRoute.mockClear();
      const running = runDevShellSidecar(input, output);
      void running.catch(() => undefined);
      input.write(
        encodedBootstrap(
          granted
            ? {
                ...bootstrap(),
                fixtureChat: true,
                ...(editable ? { fixtureChatEdit: true } : {}),
                ...(actions ? { fixtureChatActions: true } : {}),
              }
            : bootstrap(),
        ),
      );
      const selected = { workspaceId: 'dev-workspace' };
      type Check = [string, unknown, boolean, string?, DevShellFrame['kind']?];
      const checks: Check[] = [
        ['chat:contexts:list', selected, Boolean(granted)],
        ['chat:history', selected, Boolean(granted)],
        ['chat:contexts:create', selected, editable],
        ['chat:contexts:rename', rename, editable],
        ['chat:contexts:close', close, editable],
        ['chat:clear', selected, actions],
        ['chat:clearContext', { ...selected, contextId: tab }, actions],
        ['chat:contexts:fork', { ...selected, turnId: tab }, actions],
        ['chat:clear', selected, false, 'foreign'],
        [
          'chat:clearContext',
          { ...selected, contextId: tab },
          false,
          'foreign',
        ],
        ['chat:contexts:fork', { ...selected, turnId: tab }, false, 'foreign'],
        ['chat:contexts:create', selected, false, 'foreign'],
        ['chat:contexts:rename', rename, false, 'foreign'],
        ['chat:contexts:close', close, false, 'foreign'],
      ];
      if (granted)
        checks.push(
          ['settings:getEffective', null, true],
          ['settings:getEffective', selected, false],
          ['workspace:update', selected, false],
          ['workspace:get', { id: 'foreign' }, false],
          ['chat:history', selected, false, 'foreign'],

          ['pty:open', selected, false, 'main', 'stream_start'],
          ['turn:start', selected, false, 'main', 'stream_start'],
          ['onboarding:login', {}, false, 'main', 'stream_start'],
          ['github:listPrs', { projectId: 'dev-project' }, false],
        );
      try {
        await vi.waitFor(() => expect(responses[0]?.kind).toBe('ready'));
        for (const [
          i,
          [route, request, , owner = 'main', kind = 'request'],
        ] of checks.entries()) {
          input.write(
            encodeDevShellFrame(
              frame(i + 1, 'request-' + i, kind, { route, request, owner }),
              key,
            ),
          );
        }
        await vi.waitFor(() =>
          expect(responses).toHaveLength(checks.length + 1),
        );
        for (const [i, [route, , allowed]] of checks.entries()) {
          expect(
            responses.find((r) => r.requestId === 'request-' + i)?.kind,
            route,
          ).toBe(allowed ? 'response' : 'error');
        }
        if (editable)
          for (const index of actions ? [3, 4, 5, 6] : [3, 4]) {
            expect(
              responses.find((r) => r.requestId === 'request-' + index)
                ?.payload,
            ).toBeNull();
          }
        expect(mocks.chatRoute.mock.calls).toEqual(
          granted
            ? [
                ['chat:contexts:list', selected, 'main'],
                ['chat:history', selected, 'main'],
                ...(editable
                  ? [
                      ['chat:contexts:create', selected, 'main'],
                      ['chat:contexts:rename', rename, 'main'],
                      ['chat:contexts:close', close, 'main'],
                      ...(actions
                        ? [
                            ['chat:clear', selected, 'main'],
                            [
                              'chat:clearContext',
                              { ...selected, contextId: tab },
                              'main',
                            ],
                            [
                              'chat:contexts:fork',
                              { ...selected, turnId: tab },
                              'main',
                            ],
                          ]
                        : []),
                    ]
                  : []),
              ]
            : [],
        );
        expect(mocks.agentConnect).not.toHaveBeenCalled();
        expect(mocks.githubRoute).not.toHaveBeenCalled();
      } finally {
        input.write(
          encodeDevShellFrame(
            frame(checks.length + 1, 'shutdown', 'shutdown', {}),
            key,
          ),
        );
        await running;
      }
    },
  );

  it('accepts agent auth only as a standalone synthetic bootstrap', () => {
    const decode = (value: unknown) =>
      decodeDevShellBootstrap(Buffer.from(JSON.stringify(value)));
    expect(decode(bootstrap({ agentSignIn: true }))).toHaveProperty(
      'agentSignIn',
      true,
    );
    for (const invalid of [
      { ...bootstrap(), agentSignIn: false },
      { ...bootstrap({ agentSignIn: true }), projectRegistration: true },
      { ...importedBootstrap(), agentSignIn: true },
      {
        ...bootstrap({ agentSignIn: true }),
        agentExecutable: '/private/unapproved',
      },
    ]) {
      expect(() => decode(invalid)).toThrow(DevShellProtocolError);
    }
  });

  it('fences the auth mode to the main owner and emits one status-only provider outcome', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const decoder = new DevShellFrameDecoder(key, 3);
    const responses: DevShellFrame[] = [];
    output.on('data', (chunk: Buffer) =>
      responses.push(...decoder.push(chunk)),
    );
    const running = runDevShellSidecar(input, output);
    void running.catch(() => undefined);
    input.write(encodedBootstrap(bootstrap({ agentSignIn: true })));

    const requests = [
      {
        id: 'status',
        kind: 'request',
        route: 'harness:list',
        request: null,
        owner: 'main',
      },
      {
        id: 'foreign',
        kind: 'request',
        route: 'harness:list',
        request: null,
        owner: 'foreign',
      },
      {
        id: 'integrations-simulation',
        kind: 'request',
        route: '__harness:offlineIntegrations',
        request: { action: 'read' },
        owner: 'main:1',
      },
      {
        id: 'env-simulation',
        kind: 'request',
        route: '__harness:offlineEnvironment',
        request: { action: 'read' },
        owner: 'main:1',
      },
      {
        id: 'simulation',
        kind: 'request',
        route: '__harness:offlineAgents',
        request: { action: 'read', provider: 'codex' },
        owner: 'main:1',
      },
      {
        id: 'pty-write',
        kind: 'request',
        route: 'pty:write',
        request: { ptyId: 'existing', data: 'secret-canary' },
        owner: 'main',
      },
      {
        id: 'pty-open',
        kind: 'stream_start',
        route: 'pty:open',
        request: { workspaceId: 'dev-workspace' },
        owner: 'main',
      },
      {
        id: 'wrong-method',
        kind: 'stream_start',
        route: 'onboarding:login',
        request: { provider: 'codex', method: 'api_key' },
        owner: 'main',
      },
      {
        id: 'provider-login',
        kind: 'stream_start',
        route: 'onboarding:login',
        request: { provider: 'codex', method: 'cli' },
        owner: 'main',
      },
      {
        id: 'disconnect',
        kind: 'request',
        route: '__harness:disconnectDisposableAgent',
        request: { provider: 'codex' },
        owner: 'main',
      },
    ] as const;
    try {
      await vi.waitFor(() =>
        expect(responses.some(({ kind }) => kind === 'ready')).toBe(true),
      );
      for (const [index, { id, kind, ...request }] of requests.entries()) {
        input.write(
          encodeDevShellFrame(frame(index + 1, id, kind, request), key),
        );
      }
      await vi.waitFor(() =>
        expect(responses).toHaveLength(requests.length + 2),
      );
      for (const requestId of [
        'foreign',
        'integrations-simulation',
        'env-simulation',
        'simulation',
        'pty-write',
        'pty-open',
        'wrong-method',
      ]) {
        expect(
          responses.find((entry) => entry.requestId === requestId),
        ).toMatchObject({ kind: 'error' });
      }
      expect(mocks.agentList).toHaveBeenCalledOnce();
      expect(mocks.agentConnect).toHaveBeenCalledExactlyOnceWith(
        'codex',
        expect.any(AbortSignal),
      );
      expect(mocks.agentDisconnect).toHaveBeenCalledExactlyOnceWith('codex');
      expect(
        responses.filter(({ requestId }) => requestId === 'provider-login'),
      ).toMatchObject([
        {
          kind: 'stream_chunk',
          payload: { kind: 'finished', provider: 'codex', authenticated: true },
        },
        { kind: 'stream_end', payload: {} },
      ]);
      expect(JSON.stringify(responses)).not.toContain('secret-canary');
      input.write(
        encodeDevShellFrame(
          frame(requests.length + 1, 'provider-login', 'stream_cancel', {
            owner: 'main',
          }),
          key,
        ),
      );
      await vi.waitFor(() =>
        expect(
          responses.find(
            ({ requestId, kind }) =>
              requestId === 'provider-login' && kind === 'response',
          ),
        ).toMatchObject({
          payload: { cancelled: false },
        }),
      );
    } finally {
      input.end();
      await running;
    }
    expect(mocks.ptyCloseAll).not.toHaveBeenCalled();
    expect(mocks.workspaceClose).not.toHaveBeenCalled();
  });

  it('acknowledges cancellation only after the provider runtime finishes cleanup', async () => {
    let finishCleanup: () => void = () => undefined;
    const cleanup = new Promise<void>((resolve) => {
      finishCleanup = resolve;
    });
    const aborted = vi.fn();
    mocks.agentConnect.mockImplementation(async (_provider, signal) => {
      await new Promise<void>((resolve) => {
        signal.addEventListener(
          'abort',
          () => {
            aborted();
            resolve();
          },
          { once: true },
        );
      });
      await cleanup;
      throw new AgentRuntimeError('cancelled');
    });
    const input = new PassThrough();
    const output = new PassThrough();
    const decoder = new DevShellFrameDecoder(key, 3);
    const responses: DevShellFrame[] = [];
    output.on('data', (chunk: Buffer) =>
      responses.push(...decoder.push(chunk)),
    );
    const running = runDevShellSidecar(input, output);
    void running.catch(() => undefined);
    input.write(encodedBootstrap(bootstrap({ agentSignIn: true })));
    const stream = 'agent-cancel';
    try {
      await vi.waitFor(() =>
        expect(responses.some(({ kind }) => kind === 'ready')).toBe(true),
      );
      input.write(
        encodeDevShellFrame(
          frame(1, stream, 'stream_start', {
            route: 'onboarding:login',
            owner: 'main',
            request: { provider: 'claude', method: 'cli' },
          }),
          key,
        ),
      );
      await vi.waitFor(() => expect(mocks.agentConnect).toHaveBeenCalledOnce());
      input.write(
        encodeDevShellFrame(
          frame(2, stream, 'stream_cancel', { owner: 'main' }),
          key,
        ),
      );
      await vi.waitFor(() => expect(aborted).toHaveBeenCalledOnce());
      expect(
        responses.filter(({ requestId }) => requestId === stream),
      ).toHaveLength(0);
      finishCleanup();
      await vi.waitFor(() =>
        expect(
          responses.filter(({ requestId }) => requestId === stream),
        ).toMatchObject([{ kind: 'response', payload: { cancelled: true } }]),
      );
    } finally {
      finishCleanup();
      input.end();
      await running;
    }
  });

  it('round-trips fragmented frames and rejects authentication, generation, and sequence failures', () => {
    const encoded = encodeDevShellFrame(frame(1, 'request-1'), key);
    const decoder = new DevShellFrameDecoder(key, 3);

    expect(decoder.push(encoded.subarray(0, 11))).toEqual([]);
    expect(decoder.push(encoded.subarray(11))).toEqual([frame(1, 'request-1')]);
    expect(() => decoder.finish()).not.toThrow();

    const tampered = Buffer.from(encoded);
    tampered[8] ^= 1;
    expect(() => new DevShellFrameDecoder(key, 3).push(tampered)).toThrow(
      expect.objectContaining({ category: 'authentication' }),
    );
    expect(() => new DevShellFrameDecoder(key, 4).push(encoded)).toThrow(
      expect.objectContaining({ category: 'generation' }),
    );
    expect(() => new DevShellFrameDecoder(key, 3, 2).push(encoded)).toThrow(
      expect.objectContaining({ category: 'sequence' }),
    );
  });

  it('rejects truncated and oversized buffers without exposing frame content', () => {
    const decoder = new DevShellFrameDecoder(key, 3);
    decoder.push(Buffer.from([0, 0, 0]));
    expect(() => decoder.finish()).toThrow(
      expect.objectContaining({ category: 'truncated-frame' }),
    );
    expect(() =>
      new DevShellFrameDecoder(key, 3).push(
        Buffer.alloc(DEV_SHELL_MAX_BUFFER_BYTES + 1),
      ),
    ).toThrow(expect.objectContaining({ category: 'buffer-size' }));
  });

  it('keeps requests at 64 KiB while bounding authenticated responses at 1 MiB', () => {
    const largeResponse = frame(1, 'large-response', 'response', {
      value: 'x'.repeat(70 * 1024),
    });
    expect(() => encodeDevShellFrame(largeResponse, key)).toThrow(
      expect.objectContaining({ category: 'frame-size' }),
    );
    expect(
      encodeDevShellFrame(
        largeResponse,
        key,
        DEV_SHELL_MAX_RESPONSE_FRAME_BYTES,
      ).length,
    ).toBeGreaterThan(64 * 1024);
    expect(() =>
      encodeDevShellFrame(
        frame(1, 'oversized-response', 'response', {
          value: 'x'.repeat(DEV_SHELL_MAX_RESPONSE_FRAME_BYTES),
        }),
        key,
        DEV_SHELL_MAX_RESPONSE_FRAME_BYTES,
      ),
    ).toThrow(expect.objectContaining({ category: 'frame-size' }));
  });

  it('accepts an archived bootstrap or the exact initial private worktree', () => {
    expect(
      decodeDevShellBootstrap(Buffer.from(JSON.stringify(bootstrap()))),
    ).toEqual(bootstrap());
    expect(
      decodeDevShellBootstrap(
        Buffer.from(JSON.stringify(bootstrap({ workspaceRoots: [] }))),
      ),
    ).toEqual(bootstrap({ workspaceRoots: [] }));
    for (const invalid of [
      { ...bootstrap(), profileDiscovery: true },
      bootstrap({
        workspaceRoots: [
          { id: 'workspace-1', path: '/private/one' },
          { id: 'workspace-2', path: '/private/two' },
        ],
      }),
      bootstrap({
        workspaceRoots: [
          {
            id: 'other-workspace',
            path: '/private/synthetic/managed-worktrees/development',
          },
        ],
      }),
      bootstrap({
        workspaceRoots: [
          { id: 'dev-workspace', path: '/private/synthetic/other' },
        ],
      }),
      bootstrap({ sourceProfileRoot: 'bad\0path' }),
      bootstrap({ githubFixture: { token: 'must-not-cross-rust' } as never }),
    ]) {
      expect(() =>
        decodeDevShellBootstrap(Buffer.from(JSON.stringify(invalid))),
      ).toThrow(DevShellProtocolError);
    }
  });

  it('admits Knowledge only through a standalone synthetic bootstrap without addon path selection', () => {
    const decode = (value: unknown) =>
      decodeDevShellBootstrap(Buffer.from(JSON.stringify(value)));
    const optedIn = { ...bootstrap(), fixtureKnowledge: true };
    expect(decode(optedIn)).toEqual(optedIn);
    for (const denied of [
      { ...optedIn, fixtureKnowledge: false },
      { ...optedIn, fixtureKnowledge: 'true' },
      { ...optedIn, knowledgeAddon: '/private/external.node' },
      { ...optedIn, projectRegistration: true },
      { ...optedIn, fixtureRuns: true },
      { ...optedIn, agentSignIn: true },
      {
        ...optedIn,
        githubFixture: {
          owner: 'octo-owner',
          name: 'read-fixture',
          prNumber: 42,
          branch: 'feature/read-parity',
          resolutionMode: 'number',
          ghExecutable: '/usr/local/bin/gh',
          authConfig: { home: '/private/home' },
        },
      },
      { ...importedBootstrap(), fixtureKnowledge: true },
      {
        ...importedBootstrap(),
        profileMode: 'imported-repository-read-only',
        generation: 1,
        approvedRepositoryPath: '/private/checkout',
        fixtureKnowledge: true,
      },
    ])
      expect(() => decode(denied)).toThrow(DevShellProtocolError);
  });

  it('requires the synthetic Knowledge grant, rejection grant and exactly two descriptor identities together', () => {
    const decode = (value: unknown) =>
      decodeDevShellBootstrap(Buffer.from(JSON.stringify(value)));
    const readOnly = { ...bootstrap(), fixtureKnowledge: true };
    const valid = { ...readOnly, ...rejectionGrant() };
    expect(decode(valid)).toEqual(valid);
    const pins = valid.knowledgeRejectionPins;
    for (const invalid of [
      { ...importedBootstrap(), fixtureKnowledge: true, ...rejectionGrant() },
      { ...bootstrap(), ...rejectionGrant() },
      { ...readOnly, fixtureKnowledgeRejection: true },
      { ...readOnly, knowledgeRejectionPins: pins },
      { ...valid, fixtureKnowledgeRejection: 'true' },
      { ...valid, fixtureKnowledgeRejection: false },
      { ...valid, fixtureRuns: true },
      { ...valid, projectRegistration: true },
      { ...valid, agentSignIn: true },
      ...[
        null,
        { ...pins, filename: 'forged' },
        { ...pins, root: { dev: 1, ino: '2' } },
        { ...pins, root: { dev: '-1', ino: '2' } },
        { ...pins, root: { ...pins.root, path: '/outside' } },
        { ...pins, slots: pins.slots.slice(1) },
        { ...pins, slots: [...pins.slots, pins.root] },
        { ...pins, slots: [pins.slots[0], { dev: 'invalid', ino: '2' }] },
      ].map((knowledgeRejectionPins) => ({ ...valid, knowledgeRejectionPins })),
    ])
      expect(() => decode(invalid)).toThrow(DevShellProtocolError);
  });

  it('admits approval only with the entire authenticated grant chain', () => {
    const decode = (value: unknown) =>
      decodeDevShellBootstrap(Buffer.from(JSON.stringify(value)));
    const approval = { fixtureKnowledgeApproval: true };
    const valid = {
      ...bootstrap(),
      fixtureKnowledge: true,
      ...rejectionGrant(),
      ...approval,
    };
    expect(decode(valid)).toStrictEqual(valid);
    for (const denied of [
      { ...bootstrap(), ...approval },
      { ...bootstrap(), ...rejectionGrant(), ...approval },
      { ...bootstrap(), fixtureKnowledge: true, ...approval },
      { ...valid, fixtureKnowledgeApproval: false },
      { ...valid, fixtureKnowledgeApproval: 1 },
      { ...valid, knowledgeRejectionPins: undefined },
      { ...valid, fixtureKnowledgeRejection: undefined },
      { ...valid, fixtureRuns: true },
      { ...valid, agentSignIn: true },
      { ...valid, projectRegistration: true },
      {
        ...importedBootstrap(),
        fixtureKnowledge: true,
        ...rejectionGrant(),
        ...approval,
      },
    ])
      expect(() => decode(denied)).toThrow(DevShellProtocolError);
  });

  async function checkKnowledgeWire(granted: boolean | 'approval') {
    const approval = granted === 'approval';
    const input = new PassThrough();
    const output = new PassThrough();
    const decoder = new DevShellFrameDecoder(key, 3);
    const responses: DevShellFrame[] = [];
    output.on('data', (chunk: Buffer) =>
      responses.push(...decoder.push(chunk)),
    );
    const project = { projectId: 'dev-project' };
    const current: OfflineKnowledgeSettings = {
      enabled: true,
      search: { enabled: true, provider: 'basic', max_results: 7 },
    };
    const withKnowledgeSettings = vi.fn(
      async (read: (value: OfflineKnowledgeSettings) => unknown) =>
        read(current),
    );
    mocks.settingsOpen.mockResolvedValueOnce({
      invoke: vi.fn(),
      withKnowledgeSettings,
      close: vi.fn(async () => undefined),
      getBranchPrefix: vi.fn(async () => 'agent'),
      getDefaultHarness: vi.fn(async () => 'claude_code'),
    });
    const close = vi.fn();
    const reject = vi.fn(
      (items: { id: string }[], id: string, reason: string) => ({
        ...items.find((item) => item.id === id),
        status: 'rejected',
        reviewedAt: Date.now(),
        rejectionReason: reason,
      }),
    );
    const revision = { status: 'accepted', reviewedAt: 1750000000000 };
    const acceptedCommit = 'c23a000000000000000000000000000000000001';
    const accept = vi.fn((items: object[]) => ({
      ...items[0],
      ...revision,
      acceptedCommit,
    }));
    mocks.openRejections.mockReturnValueOnce({
      list: (items: object[]) =>
        accept.mock.calls.length
          ? [{ ...items[0], ...revision, acceptedCommit }, items[1]]
          : items,
      ...(approval ? { accept } : {}),
      reject,
      close,
    });
    const running = runDevShellSidecar(input, output);
    void running.catch(() => undefined);
    input.write(
      encodedBootstrap({
        ...bootstrap(),
        fixtureKnowledge: true,
        ...(granted ? rejectionGrant() : {}),
        ...(approval ? { fixtureKnowledgeApproval: true } : {}),
      }),
    );
    let sequence = 0;
    async function request(
      route: string,
      owner = 'main',
      payload: unknown = project,
    ) {
      const requestId = 'fixture-knowledge-' + ++sequence;
      input.write(
        encodeDevShellFrame(
          frame(sequence, requestId, 'request', {
            route,
            owner,
            request: payload,
          }),
          key,
        ),
      );
      await vi.waitFor(() =>
        expect(responses.some((entry) => entry.requestId === requestId)).toBe(
          true,
        ),
      );
      return responses.find((entry) => entry.requestId === requestId);
    }
    try {
      await vi.waitFor(() => expect(responses[0]?.kind).toBe('ready'));
      expect(mocks.settingsOpen).toHaveBeenCalledWith(
        expect.objectContaining({ fixtureKnowledge: true, generation: 3 }),
      );
      expect(await request('knowledge:config')).toMatchObject({
        kind: 'response',
        payload: { search: { provider: 'basic', maxResults: 7 } },
      });
      expect(withKnowledgeSettings).toHaveBeenCalledTimes(1);
      expect(await request('knowledge:config', 'aux')).toMatchObject({
        kind: 'error',
        payload: { __appError: true },
      });
      expect(await request('knowledge:initialize')).toMatchObject({
        kind: 'error',
        payload: { __appError: true },
      });
      expect(withKnowledgeSettings).toHaveBeenCalledTimes(1);
      current.search.provider = 'none';
      const search = { ...project, query: 'queue', limit: 100 };
      expect(
        (await request('knowledge:search', 'main', search))?.payload,
      ).toEqual({ disabled: true, results: [] });
      current.enabled = false;
      expect(await request('knowledge:listPages')).toMatchObject({
        kind: 'error',
        payload: { __appError: true, code: 'conflict' },
      });
      expect(
        (await request('knowledge:search', 'main', search))?.payload,
      ).toEqual({ disabled: true, results: [] });
      current.enabled = true;
      current.search.provider = 'basic';
      // The test process has no digest for a staged addon.
      expect(await request('knowledge:search', 'main', search)).toMatchObject({
        kind: 'error',
        payload: { __appError: true, code: 'conflict' },
      });
      expect(withKnowledgeSettings).toHaveBeenCalledTimes(5);
      withKnowledgeSettings.mockRejectedValueOnce(
        new Error('private-settings-diagnostic'),
      );
      const denied = await request('knowledge:listPages');
      expect(denied).toMatchObject({
        kind: 'error',
        payload: { __appError: true },
      });
      expect(JSON.stringify(denied)).not.toContain(
        'private-settings-diagnostic',
      );
      for (const route of ['knowledge:history', 'knowledge:listProposals']) {
        expect(await request(route, 'aux')).toMatchObject({
          kind: 'error',
          payload: { __appError: true },
        });
        expect(
          await request(route, 'main', { ...project, limit: 1 }),
        ).toMatchObject({
          kind: 'error',
          payload: { __appError: true, code: 'invalid_input' },
        });
        current.enabled = true;
        current.search.enabled = true;
        const response = await request(route);
        expect(response?.kind).toBe('response');
        if (approval)
          expect(response?.payload).toMatchObject({
            revision: { status: 'pending_review' },
            value: expect.any(Array),
          });
        else expect(response?.payload).toHaveLength(2);
        current.enabled = false;
        expect(await request(route)).toMatchObject({
          kind: 'error',
          payload: { __appError: true, code: 'conflict' },
        });
        current.enabled = true;
        current.search.enabled = false;
        expect((await request(route))?.payload).toStrictEqual(
          response?.payload,
        );
      }
      const approve = 'knowledge:acceptProposal';
      const queue = { ...project, proposalId: 'sample-queue' };
      if (approval) {
        expect(mocks.openRejections).toHaveBeenCalledWith(
          expect.any(String),
          rejectionGrant().knowledgeRejectionPins,
          true,
        );
        for (const [owner, requestBody] of [
          ['aux', queue],
          ['main', { ...queue, reason: 'not accepted' }],
          ['main', { ...queue, proposalId: 'sample-retry' }],
        ] as const)
          expect(await request(approve, owner, requestBody)).toMatchObject({
            kind: 'error',
            payload: { __appError: true },
          });
        current.enabled = false;
        expect(await request(approve, 'main', queue)).toMatchObject({
          kind: 'error',
          payload: { code: 'conflict' },
        });
        expect(accept).not.toHaveBeenCalled();
        expect(
          responses.filter((entry) => entry.kind === 'event'),
        ).toHaveLength(0);
        current.enabled = true;
        const reply = await request(approve, 'main', queue);
        expect(reply).toMatchObject({
          kind: 'response',
          payload: {
            revision,
            value: { id: queue.proposalId, ...revision, acceptedCommit },
          },
        });
        expect(accept).toHaveBeenCalledOnce();
        expect(reject).not.toHaveBeenCalled();
        expect(
          responses
            .filter((entry) => entry.kind === 'event')
            .map((entry) => entry.payload),
        ).toStrictEqual([{ event: 'knowledge:changed', payload: project }]);
        expect((await request('knowledge:history'))?.payload).toMatchObject({
          revision,
          value: [
            { commit: acceptedCommit, timestamp: revision.reviewedAt },
            expect.any(Object),
            expect.any(Object),
          ],
        });
        return;
      }
      expect(await request(approve, 'main', queue)).toMatchObject({
        kind: 'error',
        payload: { __appError: true },
      });
      const route = 'knowledge:rejectProposal';
      const decision = {
        ...project,
        proposalId: 'sample-queue',
        reason: '  Test reason  ',
      };
      expect(await request(route, 'aux', decision)).toMatchObject({
        kind: 'error',
      });
      current.enabled = false;
      expect(await request(route, 'main', decision)).toMatchObject({
        kind: 'error',
      });
      expect(reject).not.toHaveBeenCalled();
      expect(responses.some(({ kind }) => kind === 'event')).toBe(false);
      current.enabled = true;
      const result = await request(route, 'main', decision);
      const events = responses.filter((entry) => entry.kind === 'event');
      if (granted) {
        expect(mocks.openRejections).toHaveBeenCalledOnce();
        expect(result).toMatchObject({
          kind: 'response',
          payload: {
            id: decision.proposalId,
            status: 'rejected',
            rejectionReason: 'Test reason',
          },
        });
        expect(events.map((event) => event.payload)).toStrictEqual([
          { event: 'knowledge:changed', payload: project },
        ]);
        expect(events[0].requestId).toBe('events');
        expect(reject).toHaveBeenCalledOnce();
      } else {
        expect(mocks.openRejections).not.toHaveBeenCalled();
        expect(result).toMatchObject({
          kind: 'error',
          payload: { __appError: true },
        });
        expect(events).toHaveLength(0);
      }
    } finally {
      input.end();
      await running;
      expect(close).toHaveBeenCalledTimes(granted ? 1 : 0);
    }
  }

  it.each([false, true, 'approval'] as const)(
    'rechecks active Settings authority over the authenticated Knowledge wire (rejection grant %s)',
    checkKnowledgeWire,
  );

  it('allows fixture runs only in an exact synthetic bootstrap with no other grant', () => {
    const decode = (value: unknown) =>
      decodeDevShellBootstrap(Buffer.from(JSON.stringify(value)));
    expect(decode(bootstrap({ fixtureRuns: true }))).toMatchObject({
      fixtureRuns: true,
    });
    for (const denied of [
      { ...bootstrap(), fixtureRuns: false },
      { ...bootstrap(), fixtureRuns: true, projectRegistration: true },
      { ...bootstrap(), fixtureRuns: true, agentSignIn: true },
      { ...importedBootstrap(), fixtureRuns: true },
    ])
      expect(() => decode(denied)).toThrow();
  });

  it('ignores cancellation that races with a completed fixture run in the same generation', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const decoder = new DevShellFrameDecoder(key, 3);
    const responses: DevShellFrame[] = [];
    output.on('data', (chunk: Buffer) =>
      responses.push(...decoder.push(chunk)),
    );
    const running = runDevShellSidecar(input, output);
    void running.catch(() => undefined);
    input.write(encodedBootstrap(bootstrap({ fixtureRuns: true })));
    try {
      await vi.waitFor(() => expect(responses[0]?.kind).toBe('ready'));
      input.write(
        encodeDevShellFrame(
          frame(1, 'fixture-run', 'stream_start', {
            route: 'run:start',
            owner: 'main',
            request: { workspaceId: 'dev-workspace', scriptName: 'fixture-a' },
          }),
          key,
        ),
      );
      await vi.waitFor(() =>
        expect(responses[1]).toMatchObject({
          requestId: 'fixture-run',
          kind: 'stream_end',
        }),
      );
      input.write(
        encodeDevShellFrame(
          frame(2, 'fixture-run', 'stream_cancel', { owner: 'main' }),
          key,
        ),
      );
      input.write(
        encodeDevShellFrame(
          frame(3, 'after-cancellation', 'request', {
            route: 'app:ping',
            owner: 'main',
            request: null,
          }),
          key,
        ),
      );
      await vi.waitFor(() =>
        expect(responses[2]).toMatchObject({
          requestId: 'after-cancellation',
          kind: 'response',
        }),
      );
    } finally {
      input.end();
      await running;
    }
  });

  it('accepts only the explicit synthetic registration bootstrap flag', () => {
    const decode = (value: unknown) =>
      decodeDevShellBootstrap(Buffer.from(JSON.stringify(value)));
    const optedIn = { ...bootstrap(), projectRegistration: true };
    expect(decode(optedIn)).toEqual(optedIn);

    for (const invalid of [
      { ...optedIn, projectRegistration: false },
      { ...optedIn, projectRegistration: 'true' },
      { ...optedIn, onboardingRepositoryRoot: '/private/untrusted' },
      {
        ...optedIn,
        githubFixture: {
          owner: 'octo-owner',
          name: 'read-fixture',
          prNumber: 42,
          branch: 'feature/read-parity',
          resolutionMode: 'number',
          ghExecutable: '/usr/local/bin/gh',
          authConfig: { home: '/private/home' },
        },
      },
      { ...importedBootstrap(), projectRegistration: true },
      {
        ...importedBootstrap(),
        profileMode: 'imported-repository-read-only',
        generation: 1,
        approvedRepositoryPath: '/private/approved-checkout',
        projectRegistration: true,
      },
    ]) {
      expect(() => decode(invalid)).toThrow(DevShellProtocolError);
    }
  });

  it.each([
    bootstrap(),
    importedBootstrap(),
    {
      ...importedBootstrap(),
      profileMode: 'imported-repository-read-only',
      generation: 1,
      approvedRepositoryPath: '/private/approved-checkout',
    },
  ])(
    'denies synthetic project registration and Knowledge in $profileMode without opt-in',
    async (profile) => {
      const input = new PassThrough();
      const output = new PassThrough();
      const decoder = new DevShellFrameDecoder(key, profile.generation);
      const responses: DevShellFrame[] = [];
      output.on('data', (chunk: Buffer) =>
        responses.push(...decoder.push(chunk)),
      );
      const running = runDevShellSidecar(input, output);
      void running.catch(() => undefined);
      input.write(encodedBootstrap(profile));

      try {
        await vi.waitFor(() =>
          expect(responses.some(({ kind }) => kind === 'ready')).toBe(true),
        );
        const requests = {
          '__harness:offlineIntegrations': { action: 'read' },
          '__harness:offlineEnvironment': { action: 'read' },
          '__harness:offlineAgents': { action: 'read', provider: 'codex' },
          'project:pickDirectory': null,
          'project:add': {
            localPath: 'synthetic://dev-shell/project-registration',
          },
          'project:remove': { projectId: 'dev-project' },
          'knowledge:config': { projectId: 'dev-project' },
          'knowledge:listPages': { projectId: 'dev-project' },
          'knowledge:history': { projectId: 'dev-project' },
          'knowledge:listProposals': { projectId: 'dev-project' },
          'knowledge:rejectProposal': {
            projectId: 'dev-project',
            proposalId: 'sample-queue',
          },
          'knowledge:getPage': {
            projectId: 'dev-project',
            path: 'guides/cache.md',
          },
          'knowledge:search': { projectId: 'dev-project', query: 'queue' },
        };
        for (const [index, [route, request]] of Object.entries(
          requests,
        ).entries()) {
          const denied = frame(index + 1, route, 'request', {
            route,
            request,
            owner: 'main',
          });
          input.write(
            encodeDevShellFrame(
              { ...denied, generation: profile.generation },
              key,
            ),
          );
        }
        await vi.waitFor(() => {
          for (const route of Object.keys(requests)) {
            expect(
              responses.find(({ requestId }) => requestId === route),
            ).toMatchObject({
              kind: 'error',
              payload: { __appError: true },
            });
          }
        });
      } finally {
        input.end();
        await running;
      }
    },
  );

  it('decodes only the exact imported-read-only bootstrap variant', () => {
    expect(
      decodeDevShellBootstrap(Buffer.from(JSON.stringify(importedBootstrap()))),
    ).toEqual(importedBootstrap());
    for (const invalid of [
      { ...importedBootstrap(), repositoryRoot: '/private/repository' },
      { ...importedBootstrap(), projectId: 'dev-project' },
      { ...importedBootstrap(), profileMode: 'imported-write' },
      { ...importedBootstrap(), runtimeProfileRoot: 'bad\u0000path' },
    ]) {
      expect(() =>
        decodeDevShellBootstrap(Buffer.from(JSON.stringify(invalid))),
      ).toThrow(DevShellProtocolError);
    }
  });

  it('accepts the independent checkout grant only in the initial exact opt-in bootstrap', () => {
    const base = {
      ...importedBootstrap(),
      profileMode: 'imported-repository-read-only',
      generation: 1,
    };
    const optedIn = {
      ...base,
      approvedRepositoryPath: '/private/Approved Checkout',
    };
    expect(
      decodeDevShellBootstrap(Buffer.from(JSON.stringify(optedIn))),
    ).toEqual(optedIn);

    for (const invalid of [
      base,
      { ...optedIn, generation: 2 },
      { ...optedIn, profileMode: 'imported-read-only' },
      { ...optedIn, projectId: 'pre-selected-project' },
      { ...optedIn, repositoryRoot: '/private/other-checkout' },
      { ...optedIn, approvedRepositoryPath: 'relative' },
      { ...optedIn, approvedRepositoryPath: '/private/./other-checkout' },
      { ...optedIn, approvedRepositoryPath: '/private/other\ncheckout' },
      { ...optedIn, approvedRepositoryPath: '/private/other\ud800checkout' },
      { ...optedIn, approvedRepositoryPath: `/private/${'é'.repeat(2048)}` },
    ]) {
      expect(() =>
        decodeDevShellBootstrap(Buffer.from(JSON.stringify(invalid))),
      ).toThrow(DevShellProtocolError);
    }
  });

  it('returns a boolean on the owner-bound internal request and rejects other checkout authority', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const decoder = new DevShellFrameDecoder(key, 1);
    const responses: DevShellFrame[] = [];
    output.on('data', (chunk: Buffer) =>
      responses.push(...decoder.push(chunk)),
    );
    const running = runDevShellSidecar(input, output);
    void running.catch(() => undefined); // Bootstrap failures are awaited in cleanup.
    const privateRoute = '__harness:authorizedRepositoryProject';
    const approvedPath = '/private/Approved Checkout';
    const approvedProjectId = 'project-dynamic-α';
    const owner = 'main';
    const send = (
      sequence: number,
      id: string,
      route: string,
      request: unknown,
      sender = owner,
    ) => {
      input.write(
        encodeDevShellFrame(
          {
            ...frame(sequence, id, 'request', {
              route,
              request,
              owner: sender,
            }),
            generation: 1,
          },
          key,
        ),
      );
    };
    mocks.authorizesRepositoryProject.mockImplementation(
      async (projectId) => projectId === approvedProjectId,
    );

    input.write(
      encodedBootstrap({
        ...importedBootstrap(),
        profileMode: 'imported-repository-read-only',
        generation: 1,
        approvedRepositoryPath: approvedPath,
      }),
    );

    try {
      await vi.waitFor(() =>
        expect(responses.some(({ kind }) => kind === 'ready')).toBe(true),
      );
      send(1, 'matching-project', privateRoute, {
        projectId: approvedProjectId,
      });
      send(2, 'mismatching-project', privateRoute, {
        projectId: 'other-project',
      });
      send(
        3,
        'wrong-owner',
        privateRoute,
        { projectId: approvedProjectId },
        'other-window',
      );
      send(4, 'extra-path', privateRoute, {
        projectId: approvedProjectId,
        approvedRepositoryPath: approvedPath,
      });
      send(5, 'missing-project-id', privateRoute, {});
      send(6, 'invalid-selector', privateRoute, { projectId: 'é'.repeat(65) });
      send(7, 'public-branch', 'project:getCurrentBranch', {
        projectId: approvedProjectId,
      });
      send(8, 'github-read', 'github:listPrs', {
        projectId: approvedProjectId,
      });
      send(9, 'workspace-write', 'workspace:update', {
        id: 'workspace-one',
        name: 'Other name',
      });
      input.write(
        encodeDevShellFrame(
          {
            ...frame(10, 'pty-stream', 'stream_start', {
              route: 'pty:open',
              request: { workspaceId: 'workspace-one' },
              owner,
            }),
            generation: 1,
          },
          key,
        ),
      );
      await vi.waitFor(() =>
        expect(
          responses.filter(
            ({ kind }) => kind === 'response' || kind === 'error',
          ),
        ).toHaveLength(10),
      );
      expect(
        responses.find(({ requestId }) => requestId === 'matching-project'),
      ).toMatchObject({
        kind: 'response',
        payload: true,
      });
      expect(
        responses.find(({ requestId }) => requestId === 'mismatching-project'),
      ).toMatchObject({
        kind: 'response',
        payload: false,
      });
      for (const id of [
        'wrong-owner',
        'extra-path',
        'missing-project-id',
        'invalid-selector',
        'public-branch',
      ]) {
        expect(
          responses.find(({ requestId }) => requestId === id),
        ).toMatchObject({
          kind: 'error',
          payload: { __appError: true },
        });
      }
      expect(mocks.authorizesRepositoryProject.mock.calls).toEqual([
        [approvedProjectId],
        ['other-project'],
      ]);
      for (const id of ['github-read', 'workspace-write', 'pty-stream']) {
        expect(
          responses.find(({ requestId }) => requestId === id),
        ).toMatchObject({
          kind: 'error',
          payload: { __appError: true, code: 'conflict' },
        });
      }
      expect(mocks.githubRoute).not.toHaveBeenCalled();
      expect(JSON.stringify(responses)).not.toContain(approvedPath);
    } finally {
      input.end();
      await running;
    }
  });

  it('allows only four reads and denies every stream in imported mode', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const responseDecoder = new DevShellFrameDecoder(key, 3);
    const responses: DevShellFrame[] = [];
    output.on('data', (chunk: Buffer) => {
      responses.push(...responseDecoder.push(chunk));
    });
    const running = runDevShellSidecar(input, output);
    input.write(encodedBootstrap(importedBootstrap()));
    await vi.waitFor(() =>
      expect(responses.some(({ kind }) => kind === 'ready')).toBe(true),
    );

    input.write(
      encodeDevShellFrame(
        frame(1, 'imported-read', 'request', {
          route: 'project:list',
          request: null,
          owner: 'window-1',
        }),
        key,
      ),
    );
    input.write(
      encodeDevShellFrame(
        frame(2, 'imported-command-denied', 'request', {
          route: 'workspace:update',
          request: { id: 'dynamic-workspace', name: 'private-name' },
          owner: 'window-1',
        }),
        key,
      ),
    );
    input.write(
      encodeDevShellFrame(
        frame(3, 'imported-stream-denied', 'stream_start', {
          route: 'pty:open',
          request: { workspaceId: 'dynamic-workspace' },
          owner: 'window-1',
        }),
        key,
      ),
    );
    input.write(
      encodeDevShellFrame(
        frame(4, 'checkout-grant-denied', 'request', {
          route: '__harness:authorizedRepositoryProject',
          request: { projectId: 'dynamic-project' },
          owner: 'main',
        }),
        key,
      ),
    );
    await vi.waitFor(() =>
      expect(
        responses.filter(
          ({ requestId }) =>
            requestId === 'imported-read' ||
            requestId === 'imported-command-denied' ||
            requestId === 'imported-stream-denied' ||
            requestId === 'checkout-grant-denied',
        ),
      ).toHaveLength(4),
    );
    expect(
      responses.find(({ requestId }) => requestId === 'imported-read'),
    ).toMatchObject({ kind: 'response', payload: [] });
    for (const requestId of [
      'imported-command-denied',
      'imported-stream-denied',
      'checkout-grant-denied',
    ]) {
      expect(
        responses.find((frame) => frame.requestId === requestId),
      ).toMatchObject({
        kind: 'error',
        payload: { __appError: true, code: 'conflict' },
      });
    }

    input.write(encodeDevShellFrame(frame(5, 'shutdown', 'shutdown', {}), key));
    await running;
    expect(mocks.importedClose).toHaveBeenCalledOnce();
    expect(mocks.ptyCloseAll).not.toHaveBeenCalled();
    expect(mocks.githubRoute).not.toHaveBeenCalled();
    expect(mocks.workspaceClose).not.toHaveBeenCalled();
    expect(mocks.authorizesRepositoryProject).not.toHaveBeenCalled();
  });

  it.each([
    importedBootstrap(),
    {
      ...importedBootstrap(),
      profileMode: 'imported-repository-read-only',
      generation: 1,
      approvedRepositoryPath: '/private/approved-checkout',
    },
  ])(
    'denies all Settings routes at the authenticated wire in $profileMode',
    async (profile) => {
      const input = new PassThrough();
      const output = new PassThrough();
      const decoder = new DevShellFrameDecoder(key, profile.generation);
      const responses: DevShellFrame[] = [];
      output.on('data', (chunk: Buffer) =>
        responses.push(...decoder.push(chunk)),
      );
      const running = runDevShellSidecar(input, output);
      void running.catch(() => undefined);
      input.write(encodedBootstrap(profile));

      try {
        await vi.waitFor(() =>
          expect(responses.some(({ kind }) => kind === 'ready')).toBe(true),
        );
        const project = { projectId: 'dev-project' };
        const requests = {
          'settings:getEffective': null,
          'settings:getProvenance': null,
          'settings:getIssues': null,
          'settings:set': {
            layer: 'user',
            keyPath: 'appearance.theme',
            value: 'light',
          },
          'settings:getProject': project,
          'settings:setProject': {
            ...project,
            keyPath: 'scripts.run_mode',
            value: 'concurrent',
          },
          'settings:setProjectLayer': {
            ...project,
            layer: 'project-local',
            keyPath: 'delegation.bulkReader.minLines',
            value: 600,
          },
        };
        for (const [index, [route, request]] of Object.entries(
          requests,
        ).entries()) {
          input.write(
            encodeDevShellFrame(
              {
                ...frame(index + 1, route, 'request', {
                  route,
                  request,
                  owner: 'main',
                }),
                generation: profile.generation,
              },
              key,
            ),
          );
        }
        await vi.waitFor(() => {
          for (const route of Object.keys(requests)) {
            expect(
              responses.find(({ requestId }) => requestId === route),
            ).toMatchObject({
              kind: 'error',
              payload: { __appError: true, code: 'conflict' },
            });
          }
        });
        expect(mocks.settingsOpen).not.toHaveBeenCalled();
        expect(responses.some(({ kind }) => kind === 'event')).toBe(false);
      } finally {
        input.end();
        await running;
      }
    },
  );

  it.each(['success', 'timeout', 'imported'])(
    'routes confirmed closes to the synthetic PTY owner and reports their outcome (%s)',
    async (mode) => {
      const imported = mode === 'imported';
      if (mode === 'timeout')
        mocks.ptyRequestClose.mockRejectedValueOnce(
          new Error('terminal-close-canary'),
        );
      const input = new PassThrough();
      const output = new PassThrough();
      const decoder = new DevShellFrameDecoder(key, 3);
      const responses: DevShellFrame[] = [];
      output.on('data', (chunk: Buffer) =>
        responses.push(...decoder.push(chunk)),
      );
      const running = runDevShellSidecar(input, output);
      input.write(
        encodedBootstrap(imported ? importedBootstrap() : bootstrap()),
      );
      const owner = 'window-1';
      const request = { ptyId: '01234567-1234-4567-8123-012345678901' };
      try {
        await vi.waitFor(() =>
          expect(responses.some(({ kind }) => kind === 'ready')).toBe(true),
        );
        input.write(
          encodeDevShellFrame(
            frame(1, 'close', 'request', {
              owner,
              request,
              route: 'pty:requestClose',
            }),
            key,
          ),
        );
        await vi.waitFor(() =>
          expect(
            responses.find(({ requestId }) => requestId === 'close'),
          ).toMatchObject(
            imported
              ? { kind: 'error', payload: { code: 'conflict' } }
              : mode === 'timeout'
                ? { kind: 'error', payload: { code: 'internal' } }
                : { kind: 'response', payload: true },
          ),
        );
        expect(JSON.stringify(responses)).not.toContain(
          'terminal-close-canary',
        );
        expect(mocks.ptyRequestClose.mock.calls).toEqual(
          imported ? [] : [[owner, request]],
        );
        expect(mocks.ptyClose).not.toHaveBeenCalled();
      } finally {
        input.end();
        await running;
      }
    },
  );

  it('keeps GitHub offline by default and dispatches only configured read routes', async () => {
    const githubFixture = {
      owner: 'octo-owner',
      name: 'read-fixture',
      prNumber: 42,
      branch: 'feature/read-parity',
      resolutionMode: 'number' as const,
      ghExecutable: '/usr/local/bin/gh',
      authConfig: { home: '/private/home' },
    };

    for (const [configured, requestId] of [
      [false, 'offline-github'],
      [true, 'configured-github'],
    ] as const) {
      const input = new PassThrough();
      const output = new PassThrough();
      const responseDecoder = new DevShellFrameDecoder(key, 3);
      const responses: DevShellFrame[] = [];
      output.on('data', (chunk: Buffer) => {
        responses.push(...responseDecoder.push(chunk));
      });
      const running = runDevShellSidecar(input, output);
      input.write(
        encodedBootstrap(
          bootstrap({ githubFixture: configured ? githubFixture : null }),
        ),
      );
      await vi.waitFor(() =>
        expect(responses.some(({ kind }) => kind === 'ready')).toBe(true),
      );
      input.write(
        encodeDevShellFrame(
          frame(1, requestId, 'request', {
            route: 'github:listPrs',
            request: { projectId: 'dev-project' },
            owner: 'window-1',
          }),
          key,
        ),
      );
      await vi.waitFor(() =>
        expect(
          responses.some(
            ({ requestId: id, kind }) =>
              id === requestId && kind === (configured ? 'response' : 'error'),
          ),
        ).toBe(true),
      );
      const response = responses.find(({ requestId: id }) => id === requestId);
      if (configured) {
        expect(response?.payload).toEqual([{ number: 42 }]);
      } else {
        expect(response?.payload).toMatchObject({
          __appError: true,
          code: 'conflict',
        });
      }
      const projectId = 'dev-project';
      for (const [sequence, route, request, result] of [
        [2, 'github:listWorkspacePrs', { projectId }, [{ number: 43 }]],
        [3, 'github:findOpenPr', { projectId, number: 44 }, { number: 44 }],
      ] as const) {
        input.write(
          encodeDevShellFrame(
            frame(sequence, 'github-' + sequence, 'request', {
              route,
              request,
              owner: 'window-1',
            }),
            key,
          ),
        );
        await vi.waitFor(() =>
          expect(
            responses.find(({ requestId: id }) => id === 'github-' + sequence),
          ).toMatchObject(
            configured
              ? { kind: 'response', payload: result }
              : { kind: 'error', payload: { code: 'conflict' } },
          ),
        );
      }
      input.write(
        encodeDevShellFrame(frame(4, 'shutdown', 'shutdown', {}), key),
      );
      await running;
    }
    expect(mocks.githubRoute).toHaveBeenCalledOnce();
    expect(mocks.githubClose).toHaveBeenCalledOnce();
  });

  it('fails an oversized dispatched GitHub response closed and remains shutdown-safe', async () => {
    mocks.githubRoute.mockResolvedValueOnce({
      value: 'x'.repeat(DEV_SHELL_MAX_RESPONSE_FRAME_BYTES),
    });
    const input = new PassThrough();
    const output = new PassThrough();
    const responseDecoder = new DevShellFrameDecoder(key, 3);
    const responses: DevShellFrame[] = [];
    output.on('data', (chunk: Buffer) => {
      responses.push(...responseDecoder.push(chunk));
    });
    const running = runDevShellSidecar(input, output);
    input.write(
      encodedBootstrap(
        bootstrap({
          githubFixture: {
            owner: 'octo-owner',
            name: 'read-fixture',
            prNumber: 42,
            branch: 'feature/read-parity',
            resolutionMode: 'number',
            ghExecutable: '/usr/local/bin/gh',
            authConfig: { home: '/private/home' },
          },
        }),
      ),
    );
    await vi.waitFor(() =>
      expect(responses.some(({ kind }) => kind === 'ready')).toBe(true),
    );
    input.write(
      encodeDevShellFrame(
        frame(1, 'oversized-github', 'request', {
          route: 'github:listPrs',
          request: { projectId: 'dev-project' },
          owner: 'window-1',
        }),
        key,
      ),
    );
    await vi.waitFor(() =>
      expect(
        responses.some(
          ({ requestId, kind }) =>
            requestId === 'oversized-github' && kind === 'error',
        ),
      ).toBe(true),
    );
    expect(
      responses.find(({ requestId }) => requestId === 'oversized-github')
        ?.payload,
    ).toMatchObject({
      __appError: true,
      code: 'internal',
      message: 'development shell request failed',
      details: { category: 'frame-size' },
    });
    input.write(encodeDevShellFrame(frame(2, 'shutdown', 'shutdown', {}), key));
    await running;
    expect(mocks.githubClose).toHaveBeenCalledOnce();
  });

  it('waits for active GitHub command completion before shutdown acknowledgement', async () => {
    let resolveRoute: ((value: Array<{ number: number }>) => void) | undefined;
    mocks.githubRoute.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRoute = resolve;
      }),
    );
    mocks.githubClose.mockImplementationOnce(() => {
      resolveRoute?.([{ number: 42 }]);
      return Promise.resolve();
    });
    const input = new PassThrough();
    const output = new PassThrough();
    const responseDecoder = new DevShellFrameDecoder(key, 3);
    const responses: DevShellFrame[] = [];
    output.on('data', (chunk: Buffer) => {
      responses.push(...responseDecoder.push(chunk));
    });
    const running = runDevShellSidecar(input, output);
    input.write(
      encodedBootstrap(
        bootstrap({
          githubFixture: {
            owner: 'octo-owner',
            name: 'read-fixture',
            prNumber: 42,
            branch: 'feature/read-parity',
            resolutionMode: 'number',
            ghExecutable: '/usr/local/bin/gh',
            authConfig: { home: '/private/home' },
          },
        }),
      ),
    );
    await vi.waitFor(() =>
      expect(responses.some(({ kind }) => kind === 'ready')).toBe(true),
    );
    input.write(
      encodeDevShellFrame(
        frame(1, 'active-github', 'request', {
          route: 'github:listPrs',
          request: { projectId: 'dev-project' },
          owner: 'window-1',
        }),
        key,
      ),
    );
    await vi.waitFor(() => expect(mocks.githubRoute).toHaveBeenCalledOnce());
    input.write(encodeDevShellFrame(frame(2, 'shutdown', 'shutdown', {}), key));
    await running;

    const commandIndex = responses.findIndex(
      ({ requestId, kind }) =>
        requestId === 'active-github' && kind === 'response',
    );
    const shutdownIndex = responses.findIndex(
      ({ requestId, kind }) =>
        requestId === 'shutdown' && kind === 'shutdown_ack',
    );
    expect(commandIndex).toBeGreaterThan(-1);
    expect(shutdownIndex).toBeGreaterThan(commandIndex);
  });

  it('routes stream cancellation through PTY close and waits for exit before shutdown acknowledgement', async () => {
    let resolvePtyExit: (() => void) | undefined;
    mocks.ptyCloseAll.mockReturnValueOnce(
      new Promise((resolve) => {
        resolvePtyExit = resolve;
      }),
    );
    const input = new PassThrough();
    const output = new PassThrough();
    const responseDecoder = new DevShellFrameDecoder(key, 3);
    const responses: DevShellFrame[] = [];
    output.on('data', (chunk: Buffer) => {
      responses.push(...responseDecoder.push(chunk));
    });
    const running = runDevShellSidecar(input, output);
    input.write(encodedBootstrap(bootstrap()));
    await vi.waitFor(() =>
      expect(responses.some(({ kind }) => kind === 'ready')).toBe(true),
    );

    input.write(
      encodeDevShellFrame(
        frame(1, 'pty-stream', 'stream_start', {
          route: 'pty:open',
          request: { workspaceId: 'dev-workspace' },
          owner: 'window-1',
        }),
        key,
      ),
    );
    await vi.waitFor(() =>
      expect(
        responses.some(
          ({ requestId, kind }) =>
            requestId === 'pty-stream' && kind === 'stream_chunk',
        ),
      ).toBe(true),
    );
    input.write(
      encodeDevShellFrame(
        frame(2, 'pty-stream', 'stream_cancel', { owner: 'window-1' }),
        key,
      ),
    );
    await vi.waitFor(() => expect(mocks.ptyClose).toHaveBeenCalledOnce());

    input.write(encodeDevShellFrame(frame(3, 'shutdown', 'shutdown', {}), key));
    await vi.waitFor(() => expect(mocks.ptyCloseAll).toHaveBeenCalledOnce());
    expect(
      responses.some(
        ({ requestId, kind }) =>
          requestId === 'shutdown' && kind === 'shutdown_ack',
      ),
    ).toBe(false);

    resolvePtyExit?.();
    await running;
    expect(
      responses.some(
        ({ requestId, kind }) =>
          requestId === 'shutdown' && kind === 'shutdown_ack',
      ),
    ).toBe(true);
  });

  it.each(['request', 'stream_start'] as const)(
    'preserves the original in-flight slot when a duplicate %s is rejected',
    async (kind) => {
      const input = new PassThrough();
      const output = new PassThrough();
      const decoder = new DevShellFrameDecoder(key, 3);
      const responses: DevShellFrame[] = [];
      output.on('data', (chunk: Buffer) => {
        responses.push(...decoder.push(chunk));
      });
      const running = runDevShellSidecar(input, output);
      // One batch keeps all asynchronous ping handlers in flight until the
      // decoder has dispatched the overflow request.
      const batch = Array.from(
        { length: DEV_SHELL_MAX_LIVE_REQUESTS },
        (_, index) => frame(index + 1, `ping-${index}`),
      );
      batch.push(frame(batch.length + 1, 'ping-0', kind));
      batch.push(frame(batch.length + 1, 'overflow'));
      batch.push(frame(batch.length + 1, 'shutdown', 'shutdown', {}));
      input.write(encodedBootstrap(bootstrap()));
      await vi.waitFor(() =>
        expect(responses.some((item) => item.kind === 'ready')).toBe(true),
      );
      input.write(
        Buffer.concat(batch.map((item) => encodeDevShellFrame(item, key))),
      );
      await running;
      expect(responses).toContainEqual(
        expect.objectContaining({
          requestId: 'ping-0',
          kind: 'error',
          payload: expect.objectContaining({
            details: { category: 'duplicate-id' },
          }),
        }),
      );
      expect(responses).toContainEqual(
        expect.objectContaining({
          requestId: 'ping-0',
          kind: 'response',
          payload: 'ok',
        }),
      );
      expect(
        responses.find((item) => item.requestId === 'overflow'),
      ).toMatchObject({
        kind: 'error',
        payload: { details: { category: 'request-capacity' } },
      });
      expect(responses.filter((item) => item.kind === 'response')).toHaveLength(
        DEV_SHELL_MAX_LIVE_REQUESTS,
      );
    },
  );

  it('rejects duplicate request IDs and unknown routes with content-free errors', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const responseDecoder = new DevShellFrameDecoder(key, 3);
    const responses: DevShellFrame[] = [];
    output.on('data', (chunk: Buffer) => {
      responses.push(...responseDecoder.push(chunk));
    });
    const running = runDevShellSidecar(input, output);

    input.write(encodedBootstrap(bootstrap()));
    await vi.waitFor(() =>
      expect(responses.some(({ kind }) => kind === 'ready')).toBe(true),
    );

    input.write(encodeDevShellFrame(frame(1, 'same-id'), key));
    await vi.waitFor(() =>
      expect(
        responses.some(
          ({ requestId, kind }) =>
            requestId === 'same-id' && kind === 'response',
        ),
      ).toBe(true),
    );
    input.write(encodeDevShellFrame(frame(2, 'same-id'), key));
    await vi.waitFor(() =>
      expect(
        responses.some(
          ({ requestId, kind }) => requestId === 'same-id' && kind === 'error',
        ),
      ).toBe(true),
    );
    input.write(
      encodeDevShellFrame(
        frame(3, 'unknown', 'request', {
          route: 'db:query',
          request: { sql: 'select secret' },
          owner: 'window-1',
        }),
        key,
      ),
    );
    await vi.waitFor(() =>
      expect(
        responses.some(
          ({ requestId, kind }) => requestId === 'unknown' && kind === 'error',
        ),
      ).toBe(true),
    );

    const duplicate = responses.find(
      ({ requestId, kind }) => requestId === 'same-id' && kind === 'error',
    );
    const unknown = responses.find(
      ({ requestId, kind }) => requestId === 'unknown' && kind === 'error',
    );
    expect(duplicate?.payload).toMatchObject({
      __appError: true,
      code: 'internal',
      message: 'development shell request failed',
      details: { category: 'duplicate-id' },
    });
    expect(JSON.stringify(unknown?.payload)).not.toContain('select secret');

    input.write(encodeDevShellFrame(frame(4, 'shutdown', 'shutdown', {}), key));
    await running;
    expect(mocks.destroy).toHaveBeenCalledOnce();
    expect(mocks.release).toHaveBeenCalledOnce();
  });
});

describe('authenticated Git staging sidecar', () => {
  const fixtureGitStaging = 'a'.repeat(64);
  const stagingIndex: StagingPin = {
    slot: 'a',
    revision: 0,
    sha256: 'b'.repeat(64),
    dev: '12',
    ino: '34',
    ctimeNs: '56',
    size: 512,
  };
  const next = { ...stagingIndex, slot: 'b', revision: 1, ino: '35' };
  const decode = (value: unknown) =>
    decodeDevShellBootstrap(Buffer.from(JSON.stringify(value)));
  it('requires exactly one staging grant and ties smoke phases and slot history to bootstrap generation', () => {
    const grant = bootstrap({ generation: 1, fixtureGitStaging, stagingIndex });
    expect(decode(grant)).toStrictEqual(grant);
    for (const stagingSmoke of ['workflow', 'before', 'prepared', 'after']) {
      const proof = { ...grant, stagingSmoke };
      expect(decode(proof)).toStrictEqual(proof);
      expect(() => decode({ ...proof, generation: 2 })).toThrow(
        DevShellProtocolError,
      );
    }
    for (const [active, inactive] of [
      [stagingIndex, next],
      [next, stagingIndex],
    ]) {
      const restart = {
        ...grant,
        generation: 2,
        stagingIndex: active,
        stagingInactive: inactive,
      };
      expect(decode(restart)).toStrictEqual(restart);
    }
    for (const bad of [
      { ...importedBootstrap(), fixtureGitStaging, stagingIndex },
      { ...bootstrap(), stagingIndex },
      { ...bootstrap(), fixtureGitStaging },
      { ...bootstrap(), stagingSmoke: 'before' },
      { ...grant, stagingSmoke: true },
      { ...grant, stagingSmoke: 'restart' },
      { ...grant, stagingInactive: next },
      { ...grant, stagingIndex: next },
      { ...grant, generation: 2, stagingInactive: stagingIndex },
      { ...grant, generation: 2, stagingInactive: { ...next, revision: 3 } },
      { ...grant, stagingIndex: { ...stagingIndex, slot: 'b' } },
      { ...grant, stagingIndex: { ...stagingIndex, path: 'foreign' } },
      { ...grant, stagingIndex: { ...stagingIndex, sha256: 'x'.repeat(64) } },
      { ...grant, fixtureGitStaging: fixtureGitStaging.slice(1) },
      { ...grant, fixtureDiff: fixtureGitStaging },
      { ...grant, fixtureGitWorkbench: fixtureGitStaging },
      { ...grant, gitWorkbenchSmoke: true },
      { ...grant, diffSmoke: true },
      { ...grant, fixtureChat: true },
      { ...grant, fixtureRuns: true },
      { ...grant, projectRegistration: true },
      { ...grant, fixtureKnowledge: true },
      { ...grant, agentSignIn: true },
      { ...grant, githubFixture: {} },
    ])
      expect(() => decode(bad)).toThrow(DevShellProtocolError);
  });

  it.runIf(process.platform === 'darwin')(
    'binds real Git preparation to the main owner, list, feed and exact request across authenticated frames',
    async () => {
      const fs = await vi.importActual<typeof files>('node:fs/promises');
      const temporary = await fs.mkdtemp(join(tmpdir(), 'staging-wire-'));
      const input = new PassThrough(),
        output = new PassThrough();
      const decoder = new DevShellFrameDecoder(key, 3);
      const responses: DevShellFrame[] = [];
      output.on('data', (chunk: Buffer) =>
        responses.push(...decoder.push(chunk)),
      );
      const projects = vi.spyOn(ProjectsRepo.prototype, 'list');
      const workspaces = vi.spyOn(WorkspacesRepo.prototype, 'listByProject');
      let running: Promise<void> | undefined;
      try {
        vi.mocked(files.lstat).mockImplementation(fs.lstat);
        vi.mocked(files.writeFile).mockImplementation(fs.writeFile);
        vi.mocked(files.unlink).mockImplementation(fs.unlink);
        const root = await fs.realpath(temporary);
        const controlRoot = join(root, 'control'),
          repositoryRoot = join(root, 'repository'),
          runtimeProfileRoot = join(root, 'runtime-profile'),
          managedWorktreeRoot = join(root, 'managed-worktrees');
        const worktreeRoot = join(managedWorktreeRoot, 'development');
        for (const path of [
          controlRoot,
          repositoryRoot,
          runtimeProfileRoot,
          managedWorktreeRoot,
        ])
          await fs.mkdir(path, { mode: 0o700 });
        await fs.writeFile(join(runtimeProfileRoot, 'app.db'), '', {
          mode: 0o600,
        });
        const { seedDiffFixture } = await vi.importActual<{
          seedDiffFixture(
            repo: string,
            tree: string,
            branch: string,
          ): Promise<void>;
        }>('../../../scripts/tauri-dev-shell-diff-fixture.mjs');
        const { sealGitStagingFixture } = await vi.importActual<{
          sealGitStagingFixture(paths: Record<string, string>): Promise<{
            digest: string;
            initial: StagingPin;
            unchanged: () => Promise<boolean>;
          }>;
        }>('../../../scripts/tauri-dev-shell-git-staging-fixture.mjs');
        const branch = 'feature/tauri-dev-shell',
          workspaceId = 'dev-workspace';
        await seedDiffFixture(repositoryRoot, worktreeRoot, branch);
        const seal = await sealGitStagingFixture({
          repositoryRoot,
          runtimeProfileRoot,
          worktreeRoot,
          controlRoot,
        });
        // Leave the suite's SQLite doubles in place. Git, the alternate index,
        // request authentication and the sidecar dispatcher are real.
        projects.mockResolvedValue([
          { id: 'dev-project', repoPath: repositoryRoot },
        ] as Awaited<ReturnType<ProjectsRepo['list']>>);
        workspaces.mockResolvedValue([
          {
            id: workspaceId,
            worktreePath: worktreeRoot,
            baseBranch: 'main',
            branch,
          },
        ] as Awaited<ReturnType<WorkspacesRepo['listByProject']>>);
        const boot = bootstrap({
          fixtureGitStaging: seal.digest,
          stagingIndex: seal.initial,
          repositoryRoot,
          runtimeProfileRoot,
          managedWorktreeRoot,
          sourceProfileRoot: join(root, 'profile-source'),
          destinationParent: controlRoot,
          lifecycleJournalRoot: join(controlRoot, 'lifecycle-journal'),
          workspaceRoots: [{ id: workspaceId, path: worktreeRoot }],
        });
        let seq = 0;
        const encode = (
          id: string,
          route: string,
          request: unknown,
          owner = 'main',
          kind: DevShellFrame['kind'] = 'request',
        ) =>
          encodeDevShellFrame(
            frame(++seq, id, kind, { route, request, owner }),
            key,
          );
        const response = async (id: string, kind: DevShellFrame['kind']) => {
          await vi.waitFor(
            () =>
              expect(responses).toContainEqual(
                expect.objectContaining({ requestId: id, kind }),
              ),
            { timeout: 10000 },
          );
          return responses.find(
            (item) => item.requestId === id && item.kind === kind,
          )!.payload;
        };
        running = runDevShellSidecar(input, output);
        input.write(encodedBootstrap(boot));
        await Promise.race([running, response('ready', 'ready')]);
        const scope = { workspaceId };
        let feed = 1;
        const list = (ticket: number, index = seal.initial) => ({
          ticket,
          feed,
          index,
          list: 0,
          arg: scope,
        });
        const arg = {
          workspaceId,
          paths: ['partial.txt', 'notes.txt', 'partial.txt'],
        };
        const stage = { ...list(2), list: 1, arg };
        input.write(encode('list', 'git:workingChanges', list(1)));
        expect(await response('list', 'response')).toMatchObject({
          branch,
          unstaged: expect.arrayContaining([
            expect.objectContaining({ path: 'partial.txt' }),
          ]),
        });
        input.write(
          Buffer.concat([
            encode('foreign', 'git:stage', stage, 'other'),
            encode('stream', 'pty:open', scope, 'main', 'stream_start'),
            encode('write', 'git:stage', stage),
            encode('write', 'git:stage', stage),
            encode('race', 'git:unstage', { ...stage, ticket: 3 }),
          ]),
        );
        expect(await response('foreign', 'error')).toMatchObject({
          details: { category: 'fixture-diff-owner' },
        });
        expect(await response('stream', 'error')).toMatchObject({
          code: 'conflict',
        });
        expect(await response('write', 'error')).toMatchObject({
          details: { category: 'duplicate-id' },
        });
        expect(await response('race', 'error')).toMatchObject({
          code: 'conflict',
        });
        const receipt = (await response('write', 'response')) as {
          index: StagingPin;
        };
        const progress = responses.filter(
          ({ kind }) => kind === 'staging_scratch',
        );
        expect(progress).toHaveLength(3);
        const final = responses.find(
          ({ requestId, kind }) => requestId === 'write' && kind === 'response',
        )!;
        for (const item of progress) {
          expect(item.requestId).toBe('write');
          expect(item.sequence).toBeLessThan(final.sequence);
          expect(item.payload).toStrictEqual({
            ticket: 2,
            feed: 1,
            list: 1,
            index: {
              slot: 'b',
              revision: 1,
              dev: seal.initial.dev,
              ino: expect.stringMatching(/^\d+$/u),
              ctimeNs: expect.stringMatching(/^\d+$/u),
              size: expect.any(Number),
              sha256: expect.stringMatching(/^[0-9a-f]{64}$/u),
            },
          });
        }
        expect(progress[0].payload).toMatchObject({
          index: { sha256: seal.initial.sha256, size: seal.initial.size },
        });
        expect(progress[1].payload).not.toMatchObject({
          index: { sha256: seal.initial.sha256 },
        });
        expect(progress[2].payload).toMatchObject({ index: receipt.index });
        expect(receipt).toStrictEqual({
          operation: 'git:stage',
          event: 'diff:changed',
          workspaceId,
          arg,
          feed: 1,
          ticket: 2,
          list: 1,
          previous: seal.initial,
          index: expect.objectContaining({ slot: 'b', revision: 1 }),
        });
        input.write(
          encode('updated', 'git:workingChanges', list(4, receipt.index)),
        );
        expect(await response('updated', 'response')).toMatchObject({
          branch,
          unstaged: expect.not.arrayContaining([
            expect.objectContaining({ path: 'partial.txt' }),
          ]),
        });
        input.write(
          encode('stale', 'git:unstage', {
            ...list(5, receipt.index),
            list: 1,
            arg,
          }),
        );
        expect(await response('stale', 'error')).toMatchObject({
          code: 'conflict',
        });
        input.write(
          encode('relist', 'git:workingChanges', list(6, receipt.index)),
        );
        await response('relist', 'response');
        // A replacement feed may request its own list but cannot inherit
        // an old owner's preview or candidate preparation rights.
        feed = 2;
        input.write(
          encode('replaced', 'git:unstage', {
            ...list(7, receipt.index),
            list: 6,
            arg,
          }),
        );
        expect(await response('replaced', 'error')).toMatchObject({
          code: 'conflict',
        });
        input.write(
          encode(
            'replacement-list',
            'git:workingChanges',
            list(8, receipt.index),
          ),
        );
        await response('replacement-list', 'response');
        const ping = Array.from({ length: 8 }, (_, i) =>
          encode('ping-' + i, 'app:ping', null),
        );
        input.write(
          Buffer.concat([
            ...ping,
            encode('pressure', 'git:unstage', {
              ...list(9, receipt.index),
              list: 8,
              arg,
            }),
          ]),
        );
        expect(await response('pressure', 'error')).toMatchObject({
          details: { category: 'request-capacity' },
        });
        input.write(
          encode('revoked', 'git:unstage', {
            ...list(10, receipt.index),
            list: 8,
            arg,
          }),
        );
        expect(await response('revoked', 'error')).toMatchObject({
          code: 'conflict',
        });
        input.write(
          Buffer.concat([
            encode('drain', 'git:workingChanges', list(11, receipt.index)),
            encodeDevShellFrame(frame(++seq, 'stop', 'shutdown', {}), key),
          ]),
        );
        await running;
        expect(responses.at(-1)).toMatchObject({
          kind: 'shutdown_ack',
          requestId: 'stop',
        });
        expect(responses.find((r) => r.requestId === 'drain')).toMatchObject({
          kind: 'error',
        });
        expect(
          responses.filter(({ kind }) => kind === 'staging_scratch'),
        ).toHaveLength(3);
        expect(responses.some((r) => r.kind === 'event')).toBe(false);
        expect(mocks.settingsOpen).not.toHaveBeenCalled();
        expect(mocks.destroy).toHaveBeenCalledOnce();
        expect(await seal.unchanged()).toBe(true);
      } finally {
        input.end();
        await running?.catch(() => undefined);
        projects.mockRestore();
        workspaces.mockRestore();
        vi.mocked(files.lstat).mockReset();
        vi.mocked(files.writeFile).mockReset();
        vi.mocked(files.unlink).mockReset();
        removeTestDirectory(temporary);
      }
    },
    30000,
  );
});

describe('authenticated offline Integrations wire', () => {
  const route = '__harness:offlineIntegrations';
  const owner = 'main:1';
  const read = { action: 'read' };

  it('counts prefix and tag, rejects oversized and noncanonical frames, and enforces generation', () => {
    const max = Number.MAX_SAFE_INTEGER;
    const lease = { revision: 1_000_000, token: '1'.repeat(32) };
    const request = {
      ...frame(max, 'a'.repeat(128), 'request', {
        route,
        owner: 'main:' + max,
        request: { action: 'sample', ...lease, sample: 3 },
      }),
      generation: max,
    };
    const reply = {
      ...request,
      kind: 'response' as const,
      payload: { version: 1, ...lease, status: 4, pending: false },
    };
    expect(encodeDevShellFrame(request, key)).toHaveLength(454);
    expect(encodeDevShellFrame(reply, key)).toHaveLength(381);
    const encode = (body: string) => {
      const tag = createHmac('sha256', key).update(body).digest();
      const length = Buffer.alloc(4);
      length.writeUInt32BE(tag.length + Buffer.byteLength(body));
      return Buffer.concat([length, tag, Buffer.from(body)]);
    };
    const decode = (body: string) =>
      new DevShellFrameDecoder(key, max, max).push(encode(body));
    const compact = JSON.stringify(request);
    const atLimit = compact.replace(
      '"sample":3',
      '"sample":"' + 'a'.repeat(569) + '"',
    );
    expect(encode(atLimit)).toHaveLength(1024);
    // The frame fits exactly. Its nonnumeric selector fails separately at dispatch.
    expect(decode(atLimit)).toHaveLength(1);
    for (const bad of [
      atLimit.replace('"sample":"', '"sample":"a'),
      compact + ' ',
      compact.replace('"sample":3', '"sample":0,"sample":3'),
      compact.replace('"sample":3', '"sample":3.0'),
    ])
      expect(() => decode(bad)).toThrow('offline-integrations-frame');
    expect(() =>
      new DevShellFrameDecoder(key, 3, max).push(encode(compact)),
    ).toThrow('generation');
  });

  it.runIf(process.platform === 'darwin' && process.arch === 'arm64')(
    'dispatches on the original feed only, denies every public Jira command while connected, and retires pending work',
    async () => {
      // Restore actual private file ownership for this test. The unrelated
      // project, chat and Settings services stay instrumented.
      const actual = await vi.importActual<typeof files>('node:fs/promises');
      function restoreIO<T extends (...args: never[]) => unknown>(
        method: T,
        original: T,
      ) {
        const mock = vi.mocked(method);
        const stub = mock.getMockImplementation()!;
        onTestFinished(() => {
          mock.mockImplementation(stub);
        });
        mock.mockImplementation(original);
      }
      restoreIO(files.lstat, actual.lstat);
      restoreIO(files.realpath, actual.realpath);
      restoreIO(files.readFile, actual.readFile);
      restoreIO(files.writeFile, actual.writeFile);
      restoreIO(files.unlink, actual.unlink);
      const { root, profile, digest, b } = await offlineIntegrationsProfile();
      const input = new PassThrough();
      const output = new PassThrough();
      const decoder = new DevShellFrameDecoder(key, 3);
      const running = runDevShellSidecar(input, output);
      void running.catch(() => undefined);
      let sequence = 0;
      const receive = async () => {
        const [chunk] = await once(output, 'data');
        expect(chunk.length).toBeLessThanOrEqual(1024);
        const messages = decoder.push(chunk);
        expect(messages).toHaveLength(1);
        return messages[0];
      };
      const send = async (
        name: string,
        request: unknown,
        source = owner,
        kind: DevShellFrame['kind'] = 'request',
        retire = false,
        extension: object = {},
      ) => {
        const id = 'integration-' + ++sequence;
        const encoded = encodeDevShellFrame(
          frame(sequence, id, kind, {
            owner: source,
            route: name,
            request,
            ...extension,
          }),
          key,
        );
        const reply = receive();
        input.write(
          retire
            ? Buffer.concat([
                encoded,
                encodeDevShellFrame(
                  frame(++sequence, 'workspace-retire', 'workspace_retire', {
                    owner: source,
                  }),
                  key,
                ),
              ])
            : encoded,
        );
        const result = await reply;
        expect(result.requestId).toBe(id);
        return result;
      };
      const transition = async (
        request: object,
        revision: number,
        status: number,
        pending: boolean,
        feed = owner,
      ) => {
        const response = await send(route, request, feed);
        expect(response.kind).toBe('response');
        expect(response.payload).toStrictEqual({
          version: 1,
          revision,
          status,
          pending,
          token: expect.stringMatching(/^[0-9a-f]{32}$/),
        });
        return {
          revision,
          token: (response.payload as { token: string }).token,
        };
      };
      const ready = receive();
      input.write(
        encodedBootstrap(
          bootstrap({
            ...ordinaryPins,
            workspaceReview: digest,
            repositoryRoot: join(root, 'repository'),
            runtimeProfileRoot: profile,
          }),
        ),
      );
      try {
        expect((await ready).kind).toBe('ready');
        for (const wrong of ['main', 'secondary:1', 'main:0'])
          expect(await send(route, read, wrong)).toMatchObject({
            kind: 'error',
            payload: { __appError: true, code: 'conflict' },
          });
        expect(
          await send(route, { ...read, site: 'private-canary' }),
        ).toMatchObject({
          kind: 'error',
          payload: {
            __appError: true,
            code: 'invalid_input',
            message: 'Invalid offline integrations request.',
          },
        });
        const initial = await transition(read, 0, 0, false);
        const pending = await transition(
          { action: 'begin', ...initial },
          0,
          0,
          true,
        );
        const connected = await transition(
          { action: 'complete', ...pending },
          1,
          4,
          false,
        );
        const state = await transition(
          { action: 'refresh', ...connected },
          1,
          4,
          false,
        );
        const workspace = { workspaceId: 'dev-workspace' };
        const project = { projectId: 'dev-project' };
        // These authenticated ordinary frames must retain their exact owner and
        // target through dispatch. The real owner tests verify read admission.
        const selected = {
          ...workspace,
          contextId: '01923456-aaaa-7abc-8bcd-0123456789ac',
        };
        for (const ordinaryExample of [false, null, 1, 'true']) {
          expect(
            await send('chat:contexts:create', {
              ...workspace,
              ordinaryExample,
            }),
          ).toMatchObject({ kind: 'error' });
        }
        expect(
          await send('chat:contexts:create', {
            ...workspace,
            ordinaryExample: true,
            label: 'forged',
          }),
        ).toMatchObject({ kind: 'error' });
        expect(
          await send('chat:contexts:create', {
            ...workspace,
            ordinaryExample: true,
          }),
        ).toMatchObject({
          kind: 'response',
          payload: { label: 'Offline fork example' },
        });
        expect(mocks.ordinaryExample).toHaveBeenCalledExactlyOnceWith(
          workspace,
          owner,
        );
        const forkTarget = { ...workspace, turnId: selected.contextId };
        expect(await send('chat:contexts:fork', forkTarget)).toMatchObject({
          kind: 'response',
          payload: { label: 'Forked chat' },
        });
        expect(mocks.ordinaryFork).toHaveBeenCalledExactlyOnceWith(
          forkTarget,
          owner,
        );
        expect(mocks.ordinaryClear).not.toHaveBeenCalled();
        for (const [route, request] of [
          ['chat:clearContext', selected],
          ['chat:clear', workspace],
        ] as const) {
          expect(await send(route, request)).toMatchObject({
            kind: 'response',
            payload: null,
          });
        }
        expect(mocks.ordinaryClear.mock.calls).toEqual([
          ['chat:clearContext', selected, owner],
          ['chat:clear', workspace, owner],
        ]);
        const jira = {
          'jira:cliStatus': null,
          'jira:logout': null,
          'jira:listIssues': project,
          'jira:getIssue': { issueKeyOrUrl: 'TEST-1' },
          'jira:attach': { ...workspace, issueKeyOrUrl: 'TEST-1' },
          'jira:detach': workspace,
          'jira:refresh': workspace,
          'jira:comment': { ...workspace, body: 'private-canary' },
          'jira:transition': { ...workspace, targetStatus: 'sample' },
          'jira:openIssue': workspace,
          'jira:getDetails': workspace,
          'jira:listWorkspaceRecommendations': project,
        } satisfies {
          [
            K in Extract<CommandChannel, `jira:${string}`>
          ]: CommandReq<K> extends void ? null : CommandReq<K>;
        };
        expect(Object.keys(jira)).toHaveLength(12);
        for (const [channel, request] of Object.entries(jira)) {
          const denied = await send(channel, request, 'main');
          expect(denied.kind).toBe('error');
          expect(denied.payload).toStrictEqual({
            __appError: true,
            code: 'internal',
            message: 'development shell request failed',
            details: { category: 'unknown-route' },
          });
        }
        for (const channel of ['github:accounts', 'github:login'])
          expect(await send(channel, null, 'main')).toMatchObject({
            kind: 'error',
          });
        expect(
          await send(
            'onboarding:login',
            { provider: 'jira', method: 'cli' },
            'main',
            'stream_start',
          ),
        ).toMatchObject({ kind: 'error' });
        expect(await send(route, read, owner, 'stream_start')).toMatchObject({
          kind: 'error',
        });
        expect(mocks.agentConnect).not.toHaveBeenCalled();
        expect(mocks.githubRoute).not.toHaveBeenCalled();
        expect(mocks.ordinaryStart).not.toHaveBeenCalled();
        expect(mocks.ptyOpen).not.toHaveBeenCalled();
        const settings = await mocks.settingsOpen.mock.results[0].value;
        expect(settings.invoke).not.toHaveBeenCalled();
        const chat = {
          ...workspace,
          contextId: 'sample',
          prompt: 'inert',
          sessionId: null,
          attachments: [],
        };
        expect(
          await send('turn:start', chat, 'main', 'stream_start'),
        ).toMatchObject({ kind: 'stream_end' });
        expect(mocks.ordinaryStart).toHaveBeenCalledExactlyOnceWith(
          'main',
          expect.any(String),
          chat,
          expect.any(AbortSignal),
          expect.any(Function),
          undefined,
          undefined,
        );
        const childRequest = { ...chat, ...selected };
        // Private commit evidence is an authenticated event scoped to the
        // originating request. It never uses the workspace broadcast shape.
        expect(mocks.bindOrdinaryCommits).toHaveBeenCalledOnce();
        const [commit] = mocks.bindOrdinaryCommits.mock.calls[0];
        const owners = ['aa', 'bb'].map((suffix) => ({
          contextId: '01923456-aaaa-7abc-8bcd-0123456789' + suffix,
          turnId: '01923456-bbbb-7abc-8bcd-0123456789' + suffix,
        }));
        for (const [index, ordinaryCommit] of [
          [0, 'admit'],
          [1, 'admit'],
          [1, 'settle'],
          [0, 'settle'],
        ] as const) {
          const payload = { ...owners[index], ordinaryCommit };
          const requestId = 'commit-' + index;
          const reply = receive();
          commit(requestId, payload);
          const receipt = await reply;
          expect(receipt).toMatchObject({
            kind: 'event',
            requestId,
            generation: 3,
          });
          expect(receipt.payload).toStrictEqual(payload);
        }
        const ordinaryChild = {
          contextId: selected.contextId,
          intent: 'first',
          sourceTurnId: '01923456-aaaa-7abc-8bcd-0123456789ad',
          expectedLatestTurnId: null,
          feed: 1,
          generation: 1,
          revision: 2,
        };
        // A claim has no child turn yet. Do not invent one, forward a seed,
        // or broadcast private evidence on the workspace status feed.
        const privatePhases = [
          {
            ordinaryCommit: 'claim',
            contextId: owners[1].contextId,
            sourceTurnId: ordinaryChild.sourceTurnId,
          },
          { ordinaryCommit: 'admit', ...owners[1] },
          { ordinaryCommit: 'capture', ...owners[1] },
          { ordinaryCommit: 'settle', ...owners[1] },
        ] as const;
        for (const phase of privatePhases) {
          const reply = receive();
          commit('first-claim', phase);
          const event = await reply;
          expect(event).toMatchObject({
            kind: 'event',
            requestId: 'first-claim',
            generation: 3,
          });
          expect(event.payload).toStrictEqual(phase);
        }
        for (const extra of [
          ...privatePhases,
          { ordinaryChild: { ...ordinaryChild, ordinaryOnly: true } },
          { ordinaryChild: { ...ordinaryChild, ordinaryCommit: 'claim' } },
          { ...owners[0], ordinaryCommit: 'admit' },
          { ordinaryCommit: 'settle', ordinaryChild },
          { ordinaryChild: { ...ordinaryChild, ordinaryCommit: 'admit' } },
          { ordinaryChildToken: '1'.repeat(32) },
          { ordinaryChild, forkStream: {} },
          { ordinaryChild, ordinaryChildToken: '1'.repeat(32) },
        ]) {
          expect(
            await send(
              'turn:start',
              childRequest,
              'main',
              'stream_start',
              false,
              extra,
            ),
          ).toMatchObject({ kind: 'error' });
        }
        expect(
          await send('turn:start', childRequest, owner, 'stream_start', false, {
            ordinaryChild,
          }),
        ).toMatchObject({ kind: 'error' });
        expect(
          await send('pty:open', workspace, 'main', 'stream_start', false, {
            ordinaryChild,
          }),
        ).toMatchObject({ kind: 'error' });
        expect(mocks.ordinaryStart).toHaveBeenCalledOnce();
        expect(mocks.ptyOpen).not.toHaveBeenCalled();
        expect(
          await send(
            'turn:start',
            childRequest,
            'main',
            'stream_start',
            false,
            { ordinaryChild },
          ),
        ).toMatchObject({ kind: 'stream_end' });
        expect(mocks.ordinaryStart).toHaveBeenLastCalledWith(
          'main',
          expect.any(String),
          childRequest,
          expect.any(AbortSignal),
          expect.any(Function),
          undefined,
          undefined,
          ordinaryChild,
        );
        expect(
          await send('pty:open', workspace, 'main', 'stream_start'),
        ).toMatchObject({ kind: 'stream_chunk' });
        expect(mocks.ptyOpen).toHaveBeenCalledExactlyOnceWith(
          'main',
          workspace,
        );
        const retry = await transition(
          { action: 'begin', ...state },
          1,
          4,
          true,
        );
        const finish = { action: 'complete', ...retry };
        expect(await send(route, finish, owner, 'request', true)).toMatchObject(
          { kind: 'error', payload: { code: 'conflict' } },
        );
        expect(await send(route, read)).toMatchObject({ kind: 'error' });
        expect(await send(route, finish, 'main:2')).toMatchObject({
          kind: 'error',
        });
        const fresh = await transition(read, 1, 4, false, 'main:2');
        await transition({ action: 'begin', ...fresh }, 1, 4, true, 'main:2');
      } finally {
        const end = receive();
        input.end(
          encodeDevShellFrame(
            frame(++sequence, 'shutdown', 'shutdown', {}),
            key,
          ),
        );
        await running;
        expect((await end).kind).toBe('shutdown_ack');
        decoder.finish();
      }
      expect(await actual.readFile(b, 'utf8')).toBe('');
      expect(await actual.readdir(profile)).not.toContain(
        '.tauri-dev-shell-owner',
      );
    },
  );
});
