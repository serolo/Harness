import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PullRequestWorkspaceSnapshot } from '@shared/github';
import type { Project, Workspace } from '@shared/models';
import { AppError } from '../error';
import {
  createProductionDevShellGithubClient,
  createDevShellGithubCredentialProvider,
  DEV_SHELL_GITHUB_PROJECT_ID,
  DEV_SHELL_GITHUB_WORKSPACE_ID,
  DevShellGithubFixtureError,
  openDevShellGithubSession,
  parseDevShellGithubFixture,
  type DevShellGithubClient,
  type DevShellGithubFixture,
  type SpawnGhProcess,
  type SpawnedGhProcess,
} from './devShellGithub';

const fixture: DevShellGithubFixture = {
  owner: 'octo-owner',
  name: 'read-fixture',
  prNumber: 42,
  branch: 'feature/read-parity',
  resolutionMode: 'number',
  ghExecutable: '/usr/local/bin/gh',
  authConfig: {
    home: '/private/home',
    ghConfigDir: '/private/gh-config',
    xdgConfigHome: '/private/xdg',
  },
};

const project: Project = {
  id: DEV_SHELL_GITHUB_PROJECT_ID,
  name: 'Synthetic',
  originUrl: 'https://github.com/octo-owner/read-fixture.git',
  defaultBranch: 'main',
  repoPath: '/synthetic/non-authoritative',
  createdAt: 1,
};

const workspace: Workspace = {
  id: DEV_SHELL_GITHUB_WORKSPACE_ID,
  projectId: DEV_SHELL_GITHUB_PROJECT_ID,
  name: 'Synthetic',
  branch: 'feature/read-parity',
  baseBranch: 'main',
  worktreePath: '/synthetic/non-authoritative',
  status: 'idle',
  sourceKind: 'pr',
  sourceRef: '42',
  harness: 'codex',
  port: null,
  createdAt: 2,
  archivedAt: null,
  prNumber: 42,
};

const summary = {
  number: 42,
  url: 'https://github.com/octo-owner/read-fixture/pull/42',
  title: 'Read parity',
  draft: false,
  mergeableState: 'clean',
  state: 'open',
  author: 'reader',
  updatedAt: '2026-11-21T00:00:00Z',
};

function richSnapshot(): PullRequestWorkspaceSnapshot {
  return {
    workspaceId: DEV_SHELL_GITHUB_WORKSPACE_ID,
    viewer: { login: 'viewer', viewer: true },
    pullRequest: {
      summary,
      author: { login: 'reader', viewer: false },
      body: 'body',
      baseBranch: 'main',
      headBranch: 'feature/read-parity',
      createdAt: '2026-11-20T00:00:00Z',
    },
    activity: { items: [], hasNextPage: true, nextCursor: 'cursor-1' },
    threads: [
      {
        id: 'thread-1',
        resolved: false,
        viewerCanReply: true,
        viewerCanResolve: true,
        comments: [],
      },
    ],
    reviews: [],
    requestedReviewers: [],
    checks: {
      state: 'success',
      total: 0,
      successful: 0,
      pending: 0,
      failed: 0,
      skipped: 0,
      checks: [],
    },
    capabilities: {
      canComment: true,
      canReview: true,
      canRequestReviewers: true,
      canResolveThreads: true,
      canClose: true,
      canReopen: true,
      canMerge: true,
      canManageMergeQueue: true,
    },
    mergeQueue: { supported: true, eligible: true, state: 'AWAITING_CHECKS' },
    warnings: [],
    fetchedAt: 1,
  };
}

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function restPull() {
  return {
    number: 42,
    html_url: summary.url,
    title: summary.title,
    draft: false,
    state: 'open',
    merged_at: null,
    mergeable_state: 'clean',
    user: { login: 'reader' },
    updated_at: summary.updatedAt,
  };
}

function workspaceGraphql() {
  return {
    viewer: { login: 'viewer' },
    repository: {
      viewerPermission: 'WRITE',
      mergeQueue: { id: 'queue-1' },
      pullRequest: {
        id: 'pr-node-42',
        number: 42,
        url: summary.url,
        title: summary.title,
        body: 'body',
        isDraft: false,
        state: 'OPEN',
        merged: false,
        mergeable: 'MERGEABLE',
        mergeStateStatus: 'CLEAN',
        reviewDecision: 'APPROVED',
        updatedAt: summary.updatedAt,
        createdAt: '2026-11-20T00:00:00Z',
        baseRefName: 'main',
        headRefName: fixture.branch,
        author: { login: 'reader' },
        assignees: { nodes: [] },
        labels: { nodes: [] },
        milestone: null,
        participants: { nodes: [] },
        mergeQueueEntry: null,
        timelineItems: {
          nodes: [],
          pageInfo: { hasNextPage: true, endCursor: 'cursor-1' },
        },
        reviewThreads: { nodes: [] },
        reviews: { nodes: [] },
        reviewRequests: { nodes: [] },
        commits: { nodes: [] },
      },
    },
  };
}

function activityGraphql() {
  return {
    repository: {
      pullRequest: {
        timelineItems: {
          nodes: [
            {
              __typename: 'IssueComment',
              id: 'comment-1',
              body: 'bounded comment',
              createdAt: '2026-11-21T00:00:00Z',
              updatedAt: '2026-11-21T00:01:00Z',
              url: `${summary.url}#issuecomment-1`,
              viewerDidAuthor: false,
              author: { login: 'reader' },
            },
          ],
          pageInfo: { hasNextPage: false, endCursor: null },
        },
      },
    },
  };
}

function productionFetch(): ReturnType<typeof vi.fn<typeof fetch>> {
  return vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url,
    );
    if (url.pathname === '/user') return jsonResponse({ login: 'viewer' });
    if (url.pathname === '/graphql') {
      const request = JSON.parse(String(init?.body)) as {
        variables?: Record<string, unknown>;
      };
      if (request.variables?.search !== undefined) {
        expect(request.variables.search).toContain(
          'repo:octo-owner/read-fixture ',
        );
        const nodes = [42, 43, 44].map((number) => ({
          number,
          title: 'Review',
          url: 'https://github.com/octo-owner/read-fixture/pull/' + number,
          state: 'OPEN',
          author: { login: 'reader' },
          updatedAt: summary.updatedAt,
          reviews: { nodes: number === 43 ? [{ state: 'APPROVED' }] : [] },
        }));
        return jsonResponse({ data: { search: { nodes } } });
      }
      if (request.variables?.cursor !== undefined) {
        return jsonResponse({ data: activityGraphql() });
      }
      if (request.variables?.base !== undefined) {
        return jsonResponse({ data: workspaceGraphql() });
      }
      return jsonResponse({
        data: {
          repository: { pullRequest: { mergeQueueEntry: null } },
        },
      });
    }
    if (url.pathname.endsWith('/pulls/42')) return jsonResponse(restPull());
    if (url.pathname.endsWith('/pulls')) return jsonResponse([restPull()]);
    if (url.pathname.endsWith('/issues')) {
      return jsonResponse([
        {
          number: 7,
          title: 'Issue',
          html_url: 'https://github.com/octo-owner/read-fixture/issues/7',
          state: 'open',
          updated_at: summary.updatedAt,
        },
        { ...restPull(), pull_request: {} },
      ]);
    }
    return jsonResponse({ message: 'not found' }, 404);
  });
}

function client(): DevShellGithubClient {
  return {
    getLatestPr: vi.fn(() => Promise.resolve(summary)),
    getPrByNumber: vi.fn(() => Promise.resolve(summary)),
    enrichPrWithQueueState: vi.fn((value) => Promise.resolve(value)),
    listUnapprovedReviewPrs: vi.fn(async () => []),
    findOpenPr: vi.fn(async () => null),
    listPrs: vi.fn(() =>
      Promise.resolve([
        {
          number: 42,
          title: 'Read parity',
          url: summary.url,
          author: 'reader',
          updatedAt: summary.updatedAt,
        },
      ]),
    ),
    listIssues: vi.fn(() =>
      Promise.resolve([
        {
          number: 7,
          title: 'Issue',
          url: 'https://github.com/octo-owner/read-fixture/issues/7',
          state: 'open',
          updatedAt: summary.updatedAt,
        },
      ]),
    ),
    getPrWorkspace: vi.fn(() => Promise.resolve(richSnapshot())),
    getPrActivityPage: vi.fn(() =>
      Promise.resolve({ items: [], hasNextPage: false, nextCursor: null }),
    ),
  };
}

function sessionDependencies(github: DevShellGithubClient) {
  return {
    projects: { getById: vi.fn(() => Promise.resolve(project)) },
    workspaces: {
      getById: vi.fn(() => Promise.resolve(workspace)),
      listByProject: vi.fn(async () => [workspace]),
    },
    credentialProvider: {
      token: vi.fn(() => Promise.resolve('private-test-credential')),
      close: vi.fn(),
    },
    clientFactory: vi.fn(() => github),
  };
}

function fakeSpawn(
  output: string,
  options: { code?: number; signal?: NodeJS.Signals | null } = {},
): { spawn: SpawnGhProcess; kill: ReturnType<typeof vi.fn> } {
  const kill = vi.fn(() => true);
  const spawn = vi.fn(
    (_executable: string, _args: readonly string[], _spawnOptions: unknown) => {
      const process = new EventEmitter() as EventEmitter & SpawnedGhProcess;
      const stdout = new PassThrough();
      process.stdout = stdout;
      process.kill = kill;
      queueMicrotask(() => {
        stdout.end(output);
        process.emit(
          'close',
          options.code ?? 0,
          options.signal === undefined ? null : options.signal,
        );
      });
      return process;
    },
  ) as unknown as SpawnGhProcess;
  return { spawn, kill };
}

beforeEach(() => vi.restoreAllMocks());

describe('Tauri GitHub fixture boundary', () => {
  it('accepts the exact non-secret fixture and rejects hostile variants', () => {
    expect(parseDevShellGithubFixture(fixture)).toEqual(fixture);
    expect(parseDevShellGithubFixture(null)).toBeNull();

    for (const invalid of [
      { ...fixture, token: 'must-not-cross-rust' },
      { ...fixture, owner: '../owner' },
      { ...fixture, name: 'repo.git' },
      { ...fixture, prNumber: 0 },
      { ...fixture, branch: 'bad\nbranch' },
      { ...fixture, resolutionMode: 'latest' },
      { ...fixture, ghExecutable: 'gh' },
      { ...fixture, authConfig: { ...fixture.authConfig, token: 'secret' } },
    ]) {
      expect(() => parseDevShellGithubFixture(invalid)).toThrow(
        DevShellGithubFixtureError,
      );
    }
  });

  it('cross-checks the copied synthetic database before credential acquisition', async () => {
    const credentialProvider = {
      token: vi.fn(() => Promise.resolve('never-called')),
      close: vi.fn(),
    };
    await expect(
      openDevShellGithubSession(fixture, {
        projects: {
          getById: vi.fn(() =>
            Promise.resolve({
              ...project,
              originUrl: 'https://example.invalid',
            }),
          ),
        },
        workspaces: {
          getById: vi.fn(() => Promise.resolve(workspace)),
          listByProject: vi.fn(async () => [workspace]),
        },
        credentialProvider,
        clientFactory: vi.fn(() => client()),
      }),
    ).rejects.toMatchObject({
      code: 'conflict',
      message: 'GitHub fixture validation failed',
    });
    expect(credentialProvider.token).not.toHaveBeenCalled();
  });
});

describe('Tauri GitHub exact read routes', () => {
  it('omits fixture and linked PRs but retains foreign-project matches for review', async () => {
    const github = client();
    const deps = sessionDependencies(github);
    const projectId = DEV_SHELL_GITHUB_PROJECT_ID;
    const reviews = [42, 43, 44, 45, 46].map((number) => ({
      number,
      title: 'Review',
      url: 'https://github.com/octo-owner/read-fixture/pull/' + number,
    }));
    vi.mocked(github.listUnapprovedReviewPrs).mockResolvedValue(reviews);
    deps.workspaces.listByProject.mockResolvedValue([
      { ...workspace, id: 'linked', prNumber: 43, sourceRef: '44' },
      {
        ...workspace,
        id: 'foreign',
        projectId: 'other',
        prNumber: 45,
        sourceRef: '46',
      },
    ]);
    const session = await openDevShellGithubSession(fixture, deps);
    await expect(
      session.routes['github:listWorkspacePrs']({ projectId }),
    ).resolves.toEqual(reviews.slice(3));
    expect(deps.workspaces.listByProject).toHaveBeenCalledWith(projectId);
    expect(github.listPrs).not.toHaveBeenCalled();
    await session.close();
  });

  it('only returns the exact open PR within bounds and handles missing results', async () => {
    const github = client();
    const session = await openDevShellGithubSession(
      fixture,
      sessionDependencies(github),
    );
    const find = session.routes['github:findOpenPr'];
    const projectId = DEV_SHELL_GITHUB_PROJECT_ID;
    const number = 2_147_483_647;
    const pr = {
      number,
      title: 'Last PR',
      url: 'https://github.com/octo-owner/read-fixture/pull/' + number,
    };
    vi.mocked(github.findOpenPr)
      .mockResolvedValueOnce(pr)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(pr);
    await expect(find({ projectId, number })).resolves.toEqual(pr);
    expect(github.findOpenPr).toHaveBeenCalledWith(number);
    await expect(find({ projectId, number: 1 })).resolves.toBeNull();
    await expect(find({ projectId, number: 2 })).rejects.toMatchObject({
      code: 'not_found',
    });
    await session.close();
  });

  it('serves all five reads from one lazy client and projects rich state read-only', async () => {
    const github = client();
    const dependencies = sessionDependencies(github);
    const session = await openDevShellGithubSession(fixture, dependencies);

    await expect(
      session.routes['github:getWorkspacePr']({
        workspaceId: DEV_SHELL_GITHUB_WORKSPACE_ID,
      }),
    ).resolves.toEqual(summary);
    await expect(
      session.routes['github:listPrs']({
        projectId: DEV_SHELL_GITHUB_PROJECT_ID,
      }),
    ).resolves.toHaveLength(1);
    await expect(
      session.routes['github:listIssues']({
        projectId: DEV_SHELL_GITHUB_PROJECT_ID,
      }),
    ).resolves.toHaveLength(1);

    const snapshot = await session.routes['github:getPrWorkspace']({
      workspaceId: DEV_SHELL_GITHUB_WORKSPACE_ID,
    });
    expect(Object.values(snapshot.capabilities)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(snapshot.mergeQueue.eligible).toBe(false);
    expect(snapshot.threads[0]).toMatchObject({
      viewerCanReply: false,
      viewerCanResolve: false,
    });

    await expect(
      session.routes['github:getPrActivityPage']({
        workspaceId: DEV_SHELL_GITHUB_WORKSPACE_ID,
        cursor: 'cursor-1',
      }),
    ).resolves.toEqual({ items: [], hasNextPage: false, nextCursor: null });
    expect(github.getPrActivityPage).toHaveBeenCalledWith(
      42,
      'cursor-1',
      'viewer',
    );
    expect(dependencies.credentialProvider.token).toHaveBeenCalledOnce();
    expect(dependencies.clientFactory).toHaveBeenCalledTimes(5);

    await session.close();
    await session.close();
    expect(dependencies.credentialProvider.close).toHaveBeenCalledOnce();
  });

  it('rejects extra fields, foreign identities, and hostile cursors before GitHub', async () => {
    const github = client();
    const dependencies = sessionDependencies(github);
    const routes = (await openDevShellGithubSession(fixture, dependencies))
      .routes;

    for (const call of [
      () => routes['github:listWorkspacePrs']({ projectId: 'other' }),
      () =>
        routes['github:listWorkspacePrs']({
          projectId: project.id,
          token: 'unexpected',
        }),
      () => routes['github:findOpenPr']({ projectId: 'other', number: 42 }),
      () =>
        routes['github:findOpenPr']({
          projectId: project.id,
          number: 42,
          owner: 'other',
        }),
      ...[0, -1, 2.5, NaN, 2_147_483_648, '42', null, undefined].map(
        (number) => () =>
          routes['github:findOpenPr']({ projectId: project.id, number }),
      ),
      () =>
        routes['github:listPrs']({
          projectId: DEV_SHELL_GITHUB_PROJECT_ID,
          route: 'GET /user',
        }),
      () => routes['github:listIssues']({ projectId: 'foreign-project' }),
      () =>
        routes['github:getWorkspacePr']({ workspaceId: 'foreign-workspace' }),
      () =>
        routes['github:getPrActivityPage']({
          workspaceId: DEV_SHELL_GITHUB_WORKSPACE_ID,
          cursor: 'bad\ncursor',
        }),
    ]) {
      await expect(call()).rejects.toMatchObject({
        code: 'invalid_input',
        message: 'invalid GitHub read request',
        details: undefined,
      });
    }
    expect(dependencies.credentialProvider.token).not.toHaveBeenCalled();
  });

  it('collapses third-party errors without repository or credential content', async () => {
    const sentinel = 'private-test-credential';
    const github = client();
    vi.mocked(github.listPrs).mockRejectedValue(
      new Error(`${sentinel} octo-owner/read-fixture`),
    );
    const session = await openDevShellGithubSession(
      fixture,
      sessionDependencies(github),
    );

    const error = await session.routes['github:listPrs']({
      projectId: DEV_SHELL_GITHUB_PROJECT_ID,
    }).catch((reason: unknown) => reason);
    expect(error).toEqual(
      expect.objectContaining({
        code: 'integration',
        message: 'GitHub read failed',
      }),
    );
    expect(JSON.stringify(error)).not.toContain(sentinel);
    expect(JSON.stringify(error)).not.toContain('octo-owner');
  });

  it('uses the explicit branch resolution mode without widening request authority', async () => {
    const github = client();
    const branchFixture: DevShellGithubFixture = {
      ...fixture,
      resolutionMode: 'branch',
    };
    const dependencies = {
      ...sessionDependencies(github),
      workspaces: {
        listByProject: vi.fn(async () => [workspace]),
        getById: vi.fn(() => Promise.resolve({ ...workspace, prNumber: null })),
      },
    };
    const session = await openDevShellGithubSession(
      branchFixture,
      dependencies,
    );

    await expect(
      session.routes['github:getWorkspacePr']({
        workspaceId: DEV_SHELL_GITHUB_WORKSPACE_ID,
      }),
    ).resolves.toEqual(summary);
    expect(github.getLatestPr).toHaveBeenCalledWith(fixture.branch);
    expect(github.getPrByNumber).not.toHaveBeenCalled();
    await expect(
      session.routes['github:getWorkspacePr']({
        workspaceId: DEV_SHELL_GITHUB_WORKSPACE_ID,
        branch: 'attacker-controlled',
      }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    await session.close();
  });
});

describe('production Tauri GithubClient factory', () => {
  it('maps all seven routes through mocked REST/GraphQL including non-empty pagination', async () => {
    const fetchImplementation = productionFetch();
    const session = await openDevShellGithubSession(fixture, {
      projects: { getById: vi.fn(() => Promise.resolve(project)) },
      workspaces: {
        getById: vi.fn(() => Promise.resolve(workspace)),
        listByProject: vi.fn(async () => [workspace]),
      },
      credentialProvider: {
        token: vi.fn(() => Promise.resolve('private-test-credential')),
        close: vi.fn(),
      },
      clientFactory: (token, repository, signal) =>
        createProductionDevShellGithubClient(token, repository, signal, {
          fetch: fetchImplementation,
        }),
    });

    await expect(
      session.routes['github:getWorkspacePr']({
        workspaceId: DEV_SHELL_GITHUB_WORKSPACE_ID,
      }),
    ).resolves.toMatchObject({ number: 42, state: 'open' });
    await expect(
      session.routes['github:listPrs']({
        projectId: DEV_SHELL_GITHUB_PROJECT_ID,
      }),
    ).resolves.toEqual([
      expect.objectContaining({ number: 42, title: 'Read parity' }),
    ]);
    await expect(
      session.routes['github:listIssues']({
        projectId: DEV_SHELL_GITHUB_PROJECT_ID,
      }),
    ).resolves.toEqual([expect.objectContaining({ number: 7 })]);
    const projectId = DEV_SHELL_GITHUB_PROJECT_ID;
    await expect(
      session.routes['github:listWorkspacePrs']({ projectId }),
    ).resolves.toEqual([expect.objectContaining({ number: 44 })]);
    await expect(
      session.routes['github:findOpenPr']({ projectId, number: 42 }),
    ).resolves.toMatchObject({ number: 42, title: 'Read parity' });
    await expect(
      session.routes['github:findOpenPr']({ projectId, number: 999 }),
    ).resolves.toBeNull();
    const snapshot = await session.routes['github:getPrWorkspace']({
      workspaceId: DEV_SHELL_GITHUB_WORKSPACE_ID,
    });
    expect(snapshot.pullRequest.summary.number).toBe(42);
    expect(Object.values(snapshot.capabilities)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
    const activity = await session.routes['github:getPrActivityPage']({
      workspaceId: DEV_SHELL_GITHUB_WORKSPACE_ID,
      cursor: 'cursor-1',
    });
    expect(activity).toMatchObject({
      hasNextPage: false,
      nextCursor: null,
      items: [{ kind: 'comment', id: 'comment-1', body: 'bounded comment' }],
    });
    await session.close();
  });

  it('reaches branch fallback only for the validated branch fixture mode', async () => {
    const fetchImplementation = productionFetch();
    const session = await openDevShellGithubSession(
      { ...fixture, resolutionMode: 'branch' },
      {
        projects: { getById: vi.fn(() => Promise.resolve(project)) },
        workspaces: {
          listByProject: vi.fn(async () => [workspace]),
          getById: vi.fn(() =>
            Promise.resolve({ ...workspace, prNumber: null }),
          ),
        },
        credentialProvider: {
          token: vi.fn(() => Promise.resolve('private-test-credential')),
          close: vi.fn(),
        },
        clientFactory: (token, repository, signal) =>
          createProductionDevShellGithubClient(token, repository, signal, {
            fetch: fetchImplementation,
          }),
      },
    );

    await expect(
      session.routes['github:getWorkspacePr']({
        workspaceId: DEV_SHELL_GITHUB_WORKSPACE_ID,
      }),
    ).resolves.toMatchObject({ number: 42 });
    const branchRequest = vi
      .mocked(fetchImplementation)
      .mock.calls.map(
        ([input]) =>
          new URL(
            typeof input === 'string'
              ? input
              : input instanceof URL
                ? input.href
                : input.url,
          ),
      )
      .find(
        (url) =>
          url.pathname.endsWith('/pulls') && url.searchParams.has('head'),
      );
    expect(branchRequest?.searchParams.get('head')).toBe(
      `${fixture.owner}:${fixture.branch}`,
    );
    await session.close();
  });

  it.each([401, 403, 404])(
    'collapses a mocked %i API failure to one content-free route error',
    async (status) => {
      const sentinel = 'sensitive-third-party-body';
      const fetchImplementation = vi.fn<typeof fetch>(() =>
        Promise.resolve(jsonResponse({ message: sentinel }, status)),
      );
      const session = await openDevShellGithubSession(fixture, {
        projects: { getById: vi.fn(() => Promise.resolve(project)) },
        workspaces: {
          getById: vi.fn(() => Promise.resolve(workspace)),
          listByProject: vi.fn(async () => [workspace]),
        },
        credentialProvider: {
          token: vi.fn(() => Promise.resolve('private-test-credential')),
          close: vi.fn(),
        },
        clientFactory: (token, repository, signal) =>
          createProductionDevShellGithubClient(token, repository, signal, {
            fetch: fetchImplementation,
          }),
      });

      const error = await session.routes['github:listPrs']({
        projectId: DEV_SHELL_GITHUB_PROJECT_ID,
      }).catch((reason: unknown) => reason);
      expect(error).toMatchObject({
        code: 'integration',
        message: 'GitHub read failed',
        details: undefined,
      });
      expect(JSON.stringify(error)).not.toContain(sentinel);
      await session.close();
    },
  );

  it('retries a signaled rate limit through the injected bounded sleep', async () => {
    const fetchImplementation = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({ message: 'secondary rate limit' }, 403, {
          'retry-after': '0',
        }),
      )
      .mockResolvedValueOnce(jsonResponse([restPull()]));
    const sleep = vi.fn(() => Promise.resolve());
    const client = createProductionDevShellGithubClient(
      'private-test-credential',
      { owner: fixture.owner, name: fixture.name },
      new AbortController().signal,
      { fetch: fetchImplementation, sleep },
    );

    await expect(client.listPrs()).resolves.toHaveLength(1);
    expect(fetchImplementation).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(0, expect.any(AbortSignal));
  });

  it('preserves usable partial GraphQL data with only generic warnings', async () => {
    const partial = workspaceGraphql();
    const partialData = {
      ...partial,
      repository: {
        ...partial.repository,
        pullRequest: {
          ...partial.repository.pullRequest,
          timelineItems: null,
          reviewThreads: null,
          reviews: null,
          reviewRequests: null,
          commits: null,
        },
      },
    };
    const fetchImplementation = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        jsonResponse({
          data: partialData,
          errors: [
            { message: 'sensitive GraphQL detail', path: ['repository'] },
          ],
        }),
      ),
    );
    const client = createProductionDevShellGithubClient(
      'private-test-credential',
      { owner: fixture.owner, name: fixture.name },
      new AbortController().signal,
      { fetch: fetchImplementation },
    );

    const snapshot = await client.getPrWorkspace(
      DEV_SHELL_GITHUB_WORKSPACE_ID,
      42,
      'main',
    );
    expect(snapshot.pullRequest.summary.number).toBe(42);
    expect(snapshot.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ section: 'reviews' }),
        expect.objectContaining({ section: 'activity' }),
      ]),
    );
    expect(JSON.stringify(snapshot.warnings)).not.toContain('sensitive');
  });

  it('aborts the production fetch when the route deadline expires', async () => {
    vi.useFakeTimers();
    try {
      let networkSignal: AbortSignal | undefined;
      let observedAbort = false;
      const fetchImplementation = vi.fn<typeof fetch>((_input, init) => {
        networkSignal = init?.signal ?? undefined;
        return new Promise((_resolve, reject) => {
          networkSignal?.addEventListener(
            'abort',
            () => {
              observedAbort = true;
              reject(new DOMException('aborted', 'AbortError'));
            },
            { once: true },
          );
        });
      });
      const session = await openDevShellGithubSession(fixture, {
        projects: { getById: vi.fn(() => Promise.resolve(project)) },
        workspaces: {
          getById: vi.fn(() => Promise.resolve(workspace)),
          listByProject: vi.fn(async () => [workspace]),
        },
        credentialProvider: {
          token: vi.fn(() => Promise.resolve('private-test-credential')),
          close: vi.fn(),
        },
        clientFactory: (token, repository, signal) =>
          createProductionDevShellGithubClient(token, repository, signal, {
            fetch: fetchImplementation,
          }),
        routeDeadlineMs: 25,
      });
      const pending = session.routes['github:listPrs']({
        projectId: DEV_SHELL_GITHUB_PROJECT_ID,
      });
      const rejection = pending.catch((error: unknown) => error);

      await vi.advanceTimersByTimeAsync(0);
      expect(networkSignal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(25);
      expect(observedAbort).toBe(true);
      expect(networkSignal?.aborted).toBe(true);
      await expect(rejection).resolves.toMatchObject({
        code: 'integration',
        message: 'GitHub read failed',
      });
      await session.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it('aborts fetch on close and waits for the active network operation to settle', async () => {
    let networkSignal: AbortSignal | undefined;
    let rejectNetwork: ((error: Error) => void) | undefined;
    const fetchImplementation = vi.fn<typeof fetch>((_input, init) => {
      networkSignal = init?.signal ?? undefined;
      return new Promise((_resolve, reject) => {
        rejectNetwork = reject;
      });
    });
    const session = await openDevShellGithubSession(fixture, {
      projects: { getById: vi.fn(() => Promise.resolve(project)) },
      workspaces: {
        getById: vi.fn(() => Promise.resolve(workspace)),
        listByProject: vi.fn(async () => [workspace]),
      },
      credentialProvider: {
        token: vi.fn(() => Promise.resolve('private-test-credential')),
        close: vi.fn(),
      },
      clientFactory: (token, repository, signal) =>
        createProductionDevShellGithubClient(token, repository, signal, {
          fetch: fetchImplementation,
        }),
    });
    const pending = session.routes['github:listPrs']({
      projectId: DEV_SHELL_GITHUB_PROJECT_ID,
    });
    const rejection = pending.catch((error: unknown) => error);
    await vi.waitFor(() => expect(fetchImplementation).toHaveBeenCalledOnce());

    let closeSettled = false;
    const closing = session.close().then(() => {
      closeSettled = true;
    });
    expect(networkSignal?.aborted).toBe(true);
    await Promise.resolve();
    expect(closeSettled).toBe(false);
    rejectNetwork?.(new DOMException('aborted', 'AbortError'));
    await closing;
    await expect(rejection).resolves.toMatchObject({
      code: 'integration',
      message: 'GitHub read failed',
    });
    expect(closeSettled).toBe(true);
  });
});

describe('sidecar-only gh credential provider', () => {
  it('uses one fixed argument-array invocation and caches only within one generation', async () => {
    const fake = fakeSpawn('ephemeral-credential\n');
    const provider = createDevShellGithubCredentialProvider(fixture, {
      spawnProcess: fake.spawn,
    });

    await expect(provider.token()).resolves.toBe('ephemeral-credential');
    await expect(provider.token()).resolves.toBe('ephemeral-credential');
    expect(fake.spawn).toHaveBeenCalledOnce();
    expect(fake.spawn).toHaveBeenCalledWith(
      '/usr/local/bin/gh',
      ['auth', 'token', '--hostname', 'github.com'],
      {
        env: {
          HOME: '/private/home',
          GH_CONFIG_DIR: '/private/gh-config',
          XDG_CONFIG_HOME: '/private/xdg',
        },
        shell: false,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      },
    );
    provider.close();
    await expect(provider.token()).rejects.toMatchObject({
      code: 'integration',
      message: 'GitHub authentication is unavailable',
    });

    const restarted = fakeSpawn('replacement-credential\n');
    const nextGeneration = createDevShellGithubCredentialProvider(fixture, {
      spawnProcess: restarted.spawn,
    });
    await expect(nextGeneration.token()).resolves.toBe(
      'replacement-credential',
    );
    expect(restarted.spawn).toHaveBeenCalledOnce();
  });

  it('rejects malformed and failed output with a content-free error', async () => {
    const sentinel = 'credential-must-not-leak';
    for (const fake of [
      fakeSpawn(`${sentinel}\nsecond-line\n`),
      fakeSpawn(sentinel, { code: 1 }),
      fakeSpawn(`${sentinel}${'x'.repeat(5_000)}`),
    ]) {
      const provider = createDevShellGithubCredentialProvider(fixture, {
        spawnProcess: fake.spawn,
      });
      const error = await provider.token().catch((reason: unknown) => reason);
      expect(error).toBeInstanceOf(AppError);
      expect(error).toMatchObject({
        code: 'integration',
        message: 'GitHub authentication is unavailable',
        details: undefined,
      });
      expect(JSON.stringify(error)).not.toContain(sentinel);
    }
  });

  it('bounds a silent gh process and kills it without exposing process details', async () => {
    vi.useFakeTimers();
    try {
      const kill = vi.fn((_signal?: NodeJS.Signals) => true);
      const spawnProcess = vi.fn(() => {
        const process = new EventEmitter() as EventEmitter & SpawnedGhProcess;
        process.stdout = new PassThrough();
        process.kill = kill;
        return process;
      }) as unknown as SpawnGhProcess;
      const provider = createDevShellGithubCredentialProvider(fixture, {
        spawnProcess,
        timeoutMs: 25,
      });
      const pending = provider.token();
      const rejected = expect(pending).rejects.toMatchObject({
        code: 'integration',
        message: 'GitHub authentication is unavailable',
        details: undefined,
      });
      await vi.advanceTimersByTimeAsync(25);
      await rejected;
      expect(kill).toHaveBeenCalledWith('SIGKILL');
    } finally {
      vi.useRealTimers();
    }
  });

  it('kills an in-flight gh process when the generation closes', async () => {
    vi.useFakeTimers();
    try {
      const kill = vi.fn((_signal?: NodeJS.Signals) => true);
      const spawnProcess = vi.fn(() => {
        const process = new EventEmitter() as EventEmitter & SpawnedGhProcess;
        process.stdout = new PassThrough();
        process.kill = kill;
        return process;
      }) as unknown as SpawnGhProcess;
      const provider = createDevShellGithubCredentialProvider(fixture, {
        spawnProcess,
        timeoutMs: 25,
      });
      const pending = provider.token();
      const rejection = pending.catch((error: unknown) => error);

      provider.close();
      const killedAtClose = kill.mock.calls.some(
        ([signal]) => signal === 'SIGKILL',
      );
      await vi.advanceTimersByTimeAsync(25);
      await expect(rejection).resolves.toMatchObject({
        code: 'integration',
        message: 'GitHub authentication is unavailable',
      });

      expect(killedAtClose).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
