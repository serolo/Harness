import { Buffer } from 'node:buffer';
import { spawn as nodeSpawn } from 'node:child_process';
import { isAbsolute } from 'node:path';

import { Octokit } from '@octokit/rest';
import type {
  PrActivityPage,
  PrSummary,
  PullRequestWorkspaceSnapshot,
} from '@shared/github';
import type { CommandRes } from '@shared/ipc';
import type { Project, Workspace } from '@shared/models';
import { AppError } from '../error';
import { GithubClient } from '../integrations/github/client';

export const DEV_SHELL_GITHUB_PROJECT_ID = 'dev-project';
export const DEV_SHELL_GITHUB_WORKSPACE_ID = 'dev-workspace';
export const DEV_SHELL_GITHUB_ROUTES = [
  'github:getWorkspacePr',
  'github:getPrWorkspace',
  'github:getPrActivityPage',
  'github:listPrs',
  'github:listIssues',
  'github:listWorkspacePrs',
  'github:findOpenPr',
] as const;

export type DevShellGithubRoute = (typeof DEV_SHELL_GITHUB_ROUTES)[number];

const MAX_ID_BYTES = 128;
const MAX_CURSOR_BYTES = 1_024;
const MAX_OWNER_BYTES = 39;
const MAX_REPOSITORY_BYTES = 100;
const MAX_BRANCH_BYTES = 255;
const MAX_PATH_BYTES = 4 * 1_024;
const MAX_PR_NUMBER = 2_147_483_647;
const MAX_TOKEN_BYTES = 4 * 1_024;
const GH_TOKEN_TIMEOUT_MS = 10_000;
const GITHUB_REQUEST_TIMEOUT_MS = 10_000;
const GITHUB_ROUTE_DEADLINE_MS = 20_000;
const MAX_RETRY_SLEEP_MS = 1_000;

export interface DevShellGithubAuthConfig {
  home?: string;
  ghConfigDir?: string;
  xdgConfigHome?: string;
}

export interface DevShellGithubFixture {
  owner: string;
  name: string;
  prNumber: number;
  branch: string;
  resolutionMode: 'number' | 'branch';
  ghExecutable: string;
  authConfig: DevShellGithubAuthConfig;
}

export class DevShellGithubFixtureError extends Error {
  constructor(readonly category: string) {
    super(`development GitHub fixture rejected (${category})`);
    this.name = 'DevShellGithubFixtureError';
  }
}

export interface DevShellGithubClient {
  getLatestPr(branch: string): Promise<PrSummary | null>;
  getPrByNumber(number: number): Promise<PrSummary>;
  enrichPrWithQueueState(pullRequest: PrSummary): Promise<PrSummary>;
  listPrs(): ReturnType<GithubClient['listPrs']>;
  listIssues(): ReturnType<GithubClient['listIssues']>;
  listUnapprovedReviewPrs(): ReturnType<
    GithubClient['listUnapprovedReviewPrs']
  >;
  findOpenPr(number: number): ReturnType<GithubClient['findOpenPr']>;
  getPrWorkspace(
    workspaceId: string,
    prNumber: number,
    baseBranch: string,
  ): Promise<PullRequestWorkspaceSnapshot>;
  getPrActivityPage(
    prNumber: number,
    cursor: string,
    viewerLogin: string,
  ): Promise<PrActivityPage>;
}

export type DevShellGithubRoutes = {
  [Route in DevShellGithubRoute]: (
    request: unknown,
  ) => Promise<CommandRes<Route>>;
};

export interface DevShellGithubCredentialProvider {
  token(): Promise<string>;
  close(): void;
}

export interface DevShellGithubClientFactoryOptions {
  fetch?: typeof globalThis.fetch;
  sleep?: (milliseconds: number, signal: AbortSignal) => Promise<void>;
}

export interface SpawnedGhProcess {
  stdout: NodeJS.ReadableStream | null;
  once(event: 'error', listener: (error: Error) => void): this;
  once(
    event: 'close',
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): this;
  kill(signal?: NodeJS.Signals): boolean;
}

export type SpawnGhProcess = (
  executable: string,
  args: readonly string[],
  options: {
    env: NodeJS.ProcessEnv;
    shell: false;
    stdio: ['ignore', 'pipe', 'ignore'];
    windowsHide: true;
  },
) => SpawnedGhProcess;

export interface DevShellGithubDependencies {
  projects: { getById(id: string): Promise<Project | null> };
  workspaces: {
    getById(id: string): Promise<Workspace | null>;
    listByProject(projectId: string): Promise<Workspace[]>;
  };
  credentialProvider?: DevShellGithubCredentialProvider;
  clientFactory?: (
    token: string,
    repository: { owner: string; name: string },
    signal: AbortSignal,
  ) => DevShellGithubClient;
  routeDeadlineMs?: number;
}

export interface DevShellGithubSession {
  routes: DevShellGithubRoutes;
  close(): Promise<void>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function exactRecord(
  value: unknown,
  keys: readonly string[],
  category: string,
): Record<string, unknown> {
  if (!isRecord(value)) throw new DevShellGithubFixtureError(category);
  const actual = Object.keys(value);
  if (
    actual.length !== keys.length ||
    actual.some((key) => !keys.includes(key))
  ) {
    throw new DevShellGithubFixtureError(`${category}-fields`);
  }
  return value;
}

function hasControl(value: string): boolean {
  return [...value].some((character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return codePoint <= 31 || codePoint === 127;
  });
}

function boundedString(
  value: unknown,
  maximum: number,
  category: string,
): string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    Buffer.byteLength(value) > maximum ||
    value.trim() !== value ||
    hasControl(value)
  ) {
    throw new DevShellGithubFixtureError(category);
  }
  return value;
}

function absolutePath(value: unknown, category: string): string {
  const path = boundedString(value, MAX_PATH_BYTES, category);
  if (!isAbsolute(path)) throw new DevShellGithubFixtureError(category);
  return path;
}

/** Validate the exact non-secret GitHub bootstrap object received from Rust. */
export function parseDevShellGithubFixture(
  value: unknown,
): DevShellGithubFixture | null {
  if (value === null) return null;
  const fixture = exactRecord(
    value,
    [
      'owner',
      'name',
      'prNumber',
      'branch',
      'resolutionMode',
      'ghExecutable',
      'authConfig',
    ],
    'github-fixture',
  );
  const owner = boundedString(fixture.owner, MAX_OWNER_BYTES, 'github-owner');
  const name = boundedString(
    fixture.name,
    MAX_REPOSITORY_BYTES,
    'github-repository',
  );
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/u.test(owner)) {
    throw new DevShellGithubFixtureError('github-owner');
  }
  if (!/^[A-Za-z0-9._-]+$/u.test(name) || name.endsWith('.git')) {
    throw new DevShellGithubFixtureError('github-repository');
  }
  if (
    !Number.isSafeInteger(fixture.prNumber) ||
    (fixture.prNumber as number) < 1 ||
    (fixture.prNumber as number) > MAX_PR_NUMBER
  ) {
    throw new DevShellGithubFixtureError('github-pr-number');
  }
  const branch = boundedString(
    fixture.branch,
    MAX_BRANCH_BYTES,
    'github-branch',
  );
  if (branch.startsWith('-') || branch.includes('..')) {
    throw new DevShellGithubFixtureError('github-branch');
  }
  if (
    fixture.resolutionMode !== 'number' &&
    fixture.resolutionMode !== 'branch'
  ) {
    throw new DevShellGithubFixtureError('github-resolution-mode');
  }
  const auth = fixture.authConfig;
  if (!isRecord(auth)) {
    throw new DevShellGithubFixtureError('github-auth-config');
  }
  const allowedAuthKeys = ['home', 'ghConfigDir', 'xdgConfigHome'] as const;
  if (
    Object.keys(auth).some(
      (key) => !allowedAuthKeys.some((allowed) => allowed === key),
    )
  ) {
    throw new DevShellGithubFixtureError('github-auth-config-fields');
  }
  const authConfig: DevShellGithubAuthConfig = {};
  if (Object.hasOwn(auth, 'home')) {
    authConfig.home = absolutePath(auth.home, 'github-auth-home');
  }
  if (Object.hasOwn(auth, 'ghConfigDir')) {
    authConfig.ghConfigDir = absolutePath(
      auth.ghConfigDir,
      'github-auth-config-dir',
    );
  }
  if (Object.hasOwn(auth, 'xdgConfigHome')) {
    authConfig.xdgConfigHome = absolutePath(
      auth.xdgConfigHome,
      'github-auth-xdg-dir',
    );
  }
  return {
    owner,
    name,
    prNumber: fixture.prNumber as number,
    branch,
    resolutionMode: fixture.resolutionMode,
    ghExecutable: absolutePath(fixture.ghExecutable, 'github-gh-executable'),
    authConfig,
  };
}

function credentialError(): AppError {
  return new AppError('integration', 'GitHub authentication is unavailable');
}

function ghEnvironment(config: DevShellGithubAuthConfig): NodeJS.ProcessEnv {
  return {
    ...(config.home === undefined ? {} : { HOME: config.home }),
    ...(config.ghConfigDir === undefined
      ? {}
      : { GH_CONFIG_DIR: config.ghConfigDir }),
    ...(config.xdgConfigHome === undefined
      ? {}
      : { XDG_CONFIG_HOME: config.xdgConfigHome }),
  };
}

interface GhTokenAcquisition {
  promise: Promise<string>;
  cancel(): void;
}

function acquireGhToken(
  fixture: DevShellGithubFixture,
  spawnProcess: SpawnGhProcess,
  timeoutMs: number,
): GhTokenAcquisition {
  let cancel = (): void => undefined;
  const promise = new Promise<string>((resolve, reject) => {
    let child: SpawnedGhProcess;
    try {
      child = spawnProcess(
        fixture.ghExecutable,
        ['auth', 'token', '--hostname', 'github.com'],
        {
          env: ghEnvironment(fixture.authConfig),
          shell: false,
          stdio: ['ignore', 'pipe', 'ignore'],
          windowsHide: true,
        },
      );
    } catch {
      reject(credentialError());
      return;
    }

    const stdout = child.stdout;
    if (stdout === null) {
      reject(credentialError());
      return;
    }

    const chunks: Buffer[] = [];
    let byteLength = 0;
    let settled = false;
    let invalidOutput = false;
    const clearChunks = (): void => {
      for (const chunk of chunks) chunk.fill(0);
      chunks.length = 0;
    };
    const fail = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearChunks();
      reject(credentialError());
    };
    const terminate = (): void => {
      if (settled) return;
      invalidOutput = true;
      try {
        child.kill('SIGKILL');
      } catch {
        // Process ownership remains with Node; the close/error handlers still fail closed.
      }
      fail();
    };
    cancel = terminate;
    const timer = setTimeout(terminate, timeoutMs);
    timer.unref?.();

    stdout.on('data', (value: Buffer | string) => {
      if (settled || invalidOutput) return;
      const chunk = Buffer.isBuffer(value)
        ? Buffer.from(value)
        : Buffer.from(value);
      byteLength += chunk.length;
      if (byteLength > MAX_TOKEN_BYTES) {
        chunk.fill(0);
        invalidOutput = true;
        try {
          child.kill('SIGKILL');
        } catch {
          // The content-free close path below owns the failure.
        }
        return;
      }
      chunks.push(chunk);
    });
    child.once('error', () => fail());
    child.once('close', (code, signal) => {
      if (settled) return;
      clearTimeout(timer);
      if (invalidOutput || code !== 0 || signal !== null) {
        fail();
        return;
      }
      const output = Buffer.concat(chunks);
      clearChunks();
      const token = output.toString('utf8').trim();
      output.fill(0);
      if (
        token.length === 0 ||
        Buffer.byteLength(token) > MAX_TOKEN_BYTES ||
        token.includes('\0') ||
        token.includes('\n') ||
        token.includes('\r')
      ) {
        fail();
        return;
      }
      settled = true;
      resolve(token);
    });
  });
  return { promise, cancel: () => cancel() };
}

/** Create the generation-scoped credential provider used only inside the Node sidecar. */
export function createDevShellGithubCredentialProvider(
  fixture: DevShellGithubFixture,
  options: {
    spawnProcess?: SpawnGhProcess;
    timeoutMs?: number;
  } = {},
): DevShellGithubCredentialProvider {
  const spawnProcess =
    options.spawnProcess ?? (nodeSpawn as unknown as SpawnGhProcess);
  let acquisition: GhTokenAcquisition | undefined;
  let closed = false;
  return {
    token() {
      if (closed) return Promise.reject(credentialError());
      acquisition ??= acquireGhToken(
        fixture,
        spawnProcess,
        options.timeoutMs ?? GH_TOKEN_TIMEOUT_MS,
      );
      return acquisition.promise;
    },
    close() {
      if (closed) return;
      closed = true;
      acquisition?.cancel();
      acquisition = undefined;
    },
  };
}

function abortableSleep(
  milliseconds: number,
  signal: AbortSignal,
): Promise<void> {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const abort = (): void => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      reject(new AppError('integration', 'GitHub read failed'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, milliseconds);
    timer.unref?.();
    signal.addEventListener('abort', abort, { once: true });
  });
}

function operationFetch(
  fetchImplementation: typeof globalThis.fetch,
  operationSignal: AbortSignal,
): typeof globalThis.fetch {
  return async (input, init) => {
    const requestSignal = init?.signal;
    const controller = new AbortController();
    const signals = [operationSignal, requestSignal].filter(
      (signal): signal is AbortSignal =>
        signal !== null && signal !== undefined,
    );
    const abort = (): void => controller.abort();
    for (const signal of signals) {
      if (signal.aborted) {
        controller.abort();
        break;
      }
      signal.addEventListener('abort', abort, { once: true });
    }
    try {
      return await fetchImplementation(input, {
        ...init,
        signal: controller.signal,
      });
    } finally {
      for (const signal of signals) {
        signal.removeEventListener('abort', abort);
      }
    }
  };
}

/** Build the production Octokit/GithubClient pair without exposing its credential. */
export function createProductionDevShellGithubClient(
  token: string,
  repository: { owner: string; name: string },
  signal: AbortSignal,
  options: DevShellGithubClientFactoryOptions = {},
): DevShellGithubClient {
  const fetchImplementation = options.fetch ?? globalThis.fetch;
  const octokit = new Octokit({
    auth: token,
    request: {
      timeout: GITHUB_REQUEST_TIMEOUT_MS,
      fetch: operationFetch(fetchImplementation, signal),
    },
    log: {
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    },
  });
  return new GithubClient(octokit, repository, {
    log: () => undefined,
    sleep: (milliseconds) => {
      if (milliseconds > MAX_RETRY_SLEEP_MS) {
        return Promise.reject(
          new AppError('integration', 'GitHub read deadline exceeded'),
        );
      }
      return (options.sleep ?? abortableSleep)(milliseconds, signal);
    },
  });
}

function invalidRequest(): never {
  throw new AppError('invalid_input', 'invalid GitHub read request');
}

function assertExactRequest(
  value: unknown,
  keys: readonly string[],
): asserts value is Record<string, unknown> {
  if (!isRecord(value)) invalidRequest();
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) invalidRequest();
  const actual = Object.keys(value);
  if (
    actual.length !== keys.length ||
    actual.some((key) => !keys.includes(key))
  ) {
    invalidRequest();
  }
}

function assertRequestId(value: unknown, expected: string): void {
  if (
    typeof value !== 'string' ||
    value !== expected ||
    Buffer.byteLength(value) > MAX_ID_BYTES ||
    hasControl(value)
  ) {
    invalidRequest();
  }
}

function assertCursor(value: unknown): asserts value is string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    Buffer.byteLength(value) > MAX_CURSOR_BYTES ||
    value.trim() !== value ||
    hasControl(value)
  ) {
    invalidRequest();
  }
}

function readonlySnapshot(
  snapshot: PullRequestWorkspaceSnapshot,
): PullRequestWorkspaceSnapshot {
  return {
    ...snapshot,
    threads: snapshot.threads.map((thread) => ({
      ...thread,
      viewerCanReply: false,
      viewerCanResolve: false,
    })),
    capabilities: {
      canComment: false,
      canReview: false,
      canRequestReviewers: false,
      canResolveThreads: false,
      canClose: false,
      canReopen: false,
      canMerge: false,
      canManageMergeQueue: false,
    },
    mergeQueue: { ...snapshot.mergeQueue, eligible: false },
  };
}

function safeGithubError(error: unknown): AppError {
  if (error instanceof AppError && error.code === 'invalid_input') {
    return new AppError('invalid_input', 'invalid GitHub read request');
  }
  if (error instanceof AppError && error.code === 'not_found') {
    return new AppError('not_found', 'GitHub resource is unavailable');
  }
  if (error instanceof AppError && error.code === 'conflict') {
    return new AppError('conflict', 'GitHub reads are unavailable');
  }
  return new AppError('integration', 'GitHub read failed');
}

function expectedOrigin(fixture: DevShellGithubFixture): string {
  return `https://github.com/${fixture.owner}/${fixture.name}.git`;
}

/**
 * Open the GitHub read session against the copied synthetic profile.
 * Credential acquisition remains lazy so offline startup never invokes `gh`.
 */
export async function openDevShellGithubSession(
  fixture: DevShellGithubFixture,
  dependencies: DevShellGithubDependencies,
): Promise<DevShellGithubSession> {
  const [project, workspace] = await Promise.all([
    dependencies.projects.getById(DEV_SHELL_GITHUB_PROJECT_ID),
    dependencies.workspaces.getById(DEV_SHELL_GITHUB_WORKSPACE_ID),
  ]);
  if (
    project === null ||
    workspace === null ||
    project.id !== DEV_SHELL_GITHUB_PROJECT_ID ||
    project.originUrl !== expectedOrigin(fixture) ||
    workspace.id !== DEV_SHELL_GITHUB_WORKSPACE_ID ||
    workspace.projectId !== DEV_SHELL_GITHUB_PROJECT_ID ||
    (fixture.resolutionMode === 'number'
      ? workspace.prNumber !== fixture.prNumber
      : workspace.prNumber !== null) ||
    workspace.branch !== fixture.branch
  ) {
    throw new AppError('conflict', 'GitHub fixture validation failed');
  }

  const credentialProvider =
    dependencies.credentialProvider ??
    createDevShellGithubCredentialProvider(fixture);
  const clientFactory =
    dependencies.clientFactory ?? createProductionDevShellGithubClient;
  const deadline = dependencies.routeDeadlineMs ?? GITHUB_ROUTE_DEADLINE_MS;
  const activeOperations = new Map<AbortController, Promise<void>>();
  let tokenPromise: Promise<string> | undefined;
  let closePromise: Promise<void> | undefined;
  let closed = false;
  const client = async (signal: AbortSignal): Promise<DevShellGithubClient> => {
    if (closed) {
      throw new AppError('conflict', 'GitHub reads are unavailable');
    }
    tokenPromise ??= credentialProvider.token();
    const token = await tokenPromise;
    signal.throwIfAborted();
    return clientFactory(
      token,
      { owner: fixture.owner, name: fixture.name },
      signal,
    );
  };
  const execute = async <T>(
    operation: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> => {
    const controller = new AbortController();
    let rejectAbort: ((error: AppError) => void) | undefined;
    const aborted = new Promise<never>((_resolve, reject) => {
      rejectAbort = reject;
    });
    const onAbort = (): void =>
      rejectAbort?.(new AppError('integration', 'GitHub read failed'));
    controller.signal.addEventListener('abort', onAbort, { once: true });
    const operationPromise = Promise.resolve().then(() =>
      operation(controller.signal),
    );
    const settled = operationPromise.then(
      () => undefined,
      () => undefined,
    );
    activeOperations.set(controller, settled);
    void settled.then(() => activeOperations.delete(controller));
    const timer = setTimeout(() => controller.abort(), deadline);
    timer.unref?.();
    try {
      return await Promise.race([operationPromise, aborted]);
    } catch (error) {
      throw safeGithubError(error);
    } finally {
      clearTimeout(timer);
      controller.signal.removeEventListener('abort', onAbort);
    }
  };

  const resolvePullRequest = async (
    github: DevShellGithubClient,
  ): Promise<PrSummary> => {
    const pullRequest =
      fixture.resolutionMode === 'number'
        ? await github.getPrByNumber(fixture.prNumber)
        : await github.getLatestPr(fixture.branch);
    if (pullRequest === null || pullRequest.number !== fixture.prNumber) {
      throw new AppError('not_found', 'GitHub resource is unavailable');
    }
    return pullRequest;
  };
  const workspaceClient = async (
    signal: AbortSignal,
  ): Promise<{
    client: DevShellGithubClient;
    workspace: Workspace;
    pullRequest: PrSummary;
  }> => {
    const github = await client(signal);
    return {
      client: github,
      workspace,
      pullRequest: await resolvePullRequest(github),
    };
  };

  const routes: DevShellGithubRoutes = {
    'github:getWorkspacePr': async (request) => {
      assertExactRequest(request, ['workspaceId']);
      assertRequestId(request.workspaceId, DEV_SHELL_GITHUB_WORKSPACE_ID);
      return execute(async (signal) => {
        const github = await client(signal);
        const pullRequest = await resolvePullRequest(github);
        return github.enrichPrWithQueueState(pullRequest);
      });
    },
    'github:getPrWorkspace': async (request) => {
      assertExactRequest(request, ['workspaceId']);
      assertRequestId(request.workspaceId, DEV_SHELL_GITHUB_WORKSPACE_ID);
      return execute(async (signal) => {
        const context = await workspaceClient(signal);
        return readonlySnapshot(
          await context.client.getPrWorkspace(
            context.workspace.id,
            context.pullRequest.number,
            context.workspace.baseBranch,
          ),
        );
      });
    },
    'github:getPrActivityPage': async (request) => {
      assertExactRequest(request, ['workspaceId', 'cursor']);
      assertRequestId(request.workspaceId, DEV_SHELL_GITHUB_WORKSPACE_ID);
      assertCursor(request.cursor);
      const cursor = request.cursor;
      return execute(async (signal) => {
        const context = await workspaceClient(signal);
        const snapshot = await context.client.getPrWorkspace(
          context.workspace.id,
          context.pullRequest.number,
          context.workspace.baseBranch,
        );
        return context.client.getPrActivityPage(
          context.pullRequest.number,
          cursor,
          snapshot.viewer.login,
        );
      });
    },
    'github:listPrs': async (request) => {
      assertExactRequest(request, ['projectId']);
      assertRequestId(request.projectId, DEV_SHELL_GITHUB_PROJECT_ID);
      return execute(async (signal) => (await client(signal)).listPrs());
    },
    'github:listIssues': async (request) => {
      assertExactRequest(request, ['projectId']);
      assertRequestId(request.projectId, DEV_SHELL_GITHUB_PROJECT_ID);
      return execute(async (signal) => (await client(signal)).listIssues());
    },
    'github:listWorkspacePrs': async (request) => {
      assertExactRequest(request, ['projectId']);
      assertRequestId(request.projectId, DEV_SHELL_GITHUB_PROJECT_ID);
      return execute(async (signal) => {
        const reviews = await (await client(signal)).listUnapprovedReviewPrs();
        if (reviews.length === 0) return [];
        const links = await dependencies.workspaces.listByProject(
          DEV_SHELL_GITHUB_PROJECT_ID,
        );
        // A branch-resolved fixture also owns its PR, even with a null prNumber.
        const linked = new Set([fixture.prNumber]);
        for (const link of links) {
          if (link.projectId !== DEV_SHELL_GITHUB_PROJECT_ID) continue;
          if (link.prNumber !== null) linked.add(link.prNumber);
          if (link.sourceKind === 'pr' && link.sourceRef !== null)
            linked.add(Number(link.sourceRef));
        }
        return reviews.filter(({ number }) => !linked.has(number));
      });
    },
    'github:findOpenPr': async (request) => {
      assertExactRequest(request, ['projectId', 'number']);
      assertRequestId(request.projectId, DEV_SHELL_GITHUB_PROJECT_ID);
      const number = request.number;
      if (
        typeof number !== 'number' ||
        !Number.isSafeInteger(number) ||
        number < 1 ||
        number > MAX_PR_NUMBER
      )
        invalidRequest();
      return execute(async (signal) => {
        const result = await (await client(signal)).findOpenPr(number);
        if (result !== null && result.number !== number)
          throw new AppError('not_found', 'GitHub resource is unavailable');
        return result;
      });
    },
  };

  return {
    routes,
    close() {
      closePromise ??= (async () => {
        closed = true;
        credentialProvider.close();
        tokenPromise = undefined;
        for (const controller of activeOperations.keys()) controller.abort();
        await Promise.all([...activeOperations.values()]);
      })();
      return closePromise;
    },
  };
}
