import { createHash, randomUUID } from 'node:crypto';
import { lstat, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';

import { sealedRead, utf8 } from './devShellDiffGit';
import { execa } from 'execa';
import type { HarnessId } from '@shared/harness';
import type {
  CommandRes,
  EventPayload,
  WorkspaceArchiveEvent,
  WorkspaceArchivePreview,
  WorkspaceCreateEvent,
} from '@shared/ipc';
import type { CreateWorkspaceReq, Project, Workspace } from '@shared/models';
import type { AppDatabase } from '../db/openAtPath';
import { ProjectsRepo } from '../db/repos/projects';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { AppError } from '../error';
import { allocate as allocateWorkspaceName } from '../workspace/naming';
import { allocate as allocatePort } from '../workspace/ports';
import {
  DevShellProjectFolder,
  type ProjectFolderGrant,
} from './devShellProjectFolder';
import type { DevShellPtyRegistry } from './devShellPty';
import {
  DevShellRetainedWorktrees,
  pinWorktreeDirectory,
  readSyntheticWorktreeLink,
  sameWorktreeIdentity,
  type WorktreeIdentity,
} from './devShellRetainedWorktrees';

export const DEV_SHELL_PROJECT_ID = 'dev-project';
export const DEV_SHELL_INITIAL_WORKSPACE_ID = 'dev-workspace';
// SEED_SCRIPT in scripts/tauri-dev-shell.mjs fixes these immutable timestamps.
// Never learn them from a possibly replaced registration after restart.
const SEED_PROJECT_CREATED_AT = 100;
const SEED_WORKSPACE_CREATED_AT = 200;
export const DEV_SHELL_PROJECT_PATH_SENTINEL =
  'synthetic://dev-shell/project/dev-project';
export const DEV_SHELL_WORKSPACE_PATH_PREFIX =
  'synthetic://dev-shell/workspace/';

export const DEV_SHELL_WORKSPACE_COMMAND_ROUTES = [
  'project:listBranches',
  'project:getCurrentBranch',
  'workspace:suggestNames',
  'workspace:archivePreview',
  'workspace:archive',
  'workspace:restore',
  'workspace:update',
] as const;

export const DEV_SHELL_WORKSPACE_STREAM_ROUTES = [
  'workspace:create',
  'workspace:archiveStream',
] as const;

export const DEV_SHELL_WORKSPACE_EVENTS = [
  'workspace:status',
  'workspace:created',
  'workspace:updated',
  'workspace:archived',
] as const;

export type DevShellWorkspaceCommandRoute =
  (typeof DEV_SHELL_WORKSPACE_COMMAND_ROUTES)[number];
export type DevShellWorkspaceStreamRoute =
  (typeof DEV_SHELL_WORKSPACE_STREAM_ROUTES)[number];
export type DevShellWorkspaceEvent =
  (typeof DEV_SHELL_WORKSPACE_EVENTS)[number];

export interface DevShellWorkspaceAuthority {
  projectId: typeof DEV_SHELL_PROJECT_ID;
  initialWorkspaceId: typeof DEV_SHELL_INITIAL_WORKSPACE_ID;
  runtimeProfileRoot: string;
  repositoryRoot: string;
  managedWorktreeRoot: string;
  lifecycleJournalRoot: string;
  gitExecutable: '/usr/bin/git';
}

export interface DevShellWorkspaceStreamSink {
  chunk(value: WorkspaceCreateEvent | WorkspaceArchiveEvent): void;
  isCancelled(): boolean;
}

export interface DevShellWorkspaceDependencies {
  authority: DevShellWorkspaceAuthority;
  projectFolder?: ProjectFolderGrant;
  projects: Pick<ProjectsRepo, 'getById'>;
  workspaces: Pick<
    WorkspacesRepo,
    'create' | 'getById' | 'listByProject' | 'update'
  >;
  ptys: DevShellPtyRegistry;
  emit<E extends DevShellWorkspaceEvent>(
    event: E,
    payload: EventPayload<E>,
    projectOwner?: string,
  ): void;
  getBranchPrefix?(): Promise<string>;
  getDefaultHarness?(): Promise<HarnessId>;
  getArchivePolicy?(): Promise<ArchivePolicy>;
  chatBusy?(): boolean;
  drainFixtureRuns?(workspaceId: string): Promise<void>;
  now?: () => number;
}

interface ArchivePolicy {
  willDeleteWorktree: boolean;
  revision: number;
}

interface PreviewLease {
  owner: string;
  fingerprint: string;
  identity: WorktreeIdentity;
  policy: ArchivePolicy;
  expiresAt: number;
}

interface ManagedCheckout {
  path: string;
  relativeName: string;
  identity: WorktreeIdentity;
}

type JournalEntry =
  | {
      version: 1;
      operation: 'create';
      workspaceId: string;
      relativeName: string;
      branch: string;
      createBranch: boolean;
      stage: 'intent' | 'git-added' | 'committed';
    }
  | {
      version: 1;
      operation: 'restore';
      workspaceId: string;
      relativeName: string;
      branch: string;
      stage: 'intent' | 'git-added' | 'committed';
    }
  | {
      version: 1;
      operation: 'archive';
      workspaceId: string;
      relativeName: string;
      branch: string;
      stage: 'intent' | 'git-removed' | 'committed';
    }
  | {
      version: 1;
      operation: 'update';
      workspaceId: string;
      relativeName: string;
      branch: string;
      previousBranch: string;
      stage: 'intent' | 'git-renamed' | 'committed';
    };

type PathRegistry = Record<string, string>;

const PREVIEW_LEASE_MILLISECONDS = 30_000;
const MAX_ID_BYTES = 128;
const MAX_NAME_BYTES = 128;
const MAX_BRANCH_BYTES = 256;
const GIT_TIMEOUT_MILLISECONDS = 30_000;
const JOURNAL_FILENAME = 'operation.json';
const PATH_REGISTRY_FILENAME = 'workspace-paths.json';
const FIXED_ENVIRONMENT = {
  PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
  LANG: 'en_US.UTF-8',
  LC_ALL: 'en_US.UTF-8',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
} as const;

function invalid(message = 'invalid synthetic workspace request'): AppError {
  return new AppError('invalid_input', message);
}

function exactObject(
  value: unknown,
  allowedKeys: readonly string[],
): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw invalid();
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw invalid();
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some((key) => !allowedKeys.includes(key))) {
    throw invalid();
  }
  return record;
}

function boundedString(
  value: unknown,
  maximumBytes: number,
  message = 'invalid synthetic workspace request',
): string {
  if (
    typeof value !== 'string' ||
    value.trim() !== value ||
    Buffer.byteLength(value) === 0 ||
    Buffer.byteLength(value) > maximumBytes ||
    [...value].some((character) => {
      const codePoint = character.codePointAt(0) ?? 0;
      return codePoint <= 31 || codePoint === 127;
    })
  ) {
    throw invalid(message);
  }
  return value;
}

function id(value: unknown): string {
  return boundedString(value, MAX_ID_BYTES);
}

function assertProjectId(value: unknown): void {
  if (id(value) !== DEV_SHELL_PROJECT_ID) {
    throw new AppError('not_found', 'synthetic project not found');
  }
}

function relativeWorktreeName(value: unknown): string {
  const name = boundedString(value, 63);
  if (!/^[a-z0-9](?:[a-z0-9-]{0,62})$/u.test(name)) throw invalid();
  return name;
}

function validBranch(value: unknown): string {
  const branch = boundedString(value, MAX_BRANCH_BYTES);
  if (
    !/^(?!.*(?:\.\.|\/\/|@\{|\\))[A-Za-z0-9](?:[A-Za-z0-9._/-]*[A-Za-z0-9_-])?$/u.test(
      branch,
    ) ||
    branch
      .split('/')
      .some(
        (part) => part === '' || part.startsWith('.') || part.endsWith('.lock'),
      )
  ) {
    throw invalid('branch name is not valid');
  }
  return branch;
}

function branchSlug(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .replace(/-{2,}/gu, '-')
    .slice(0, 63);
}

function renamedBranch(current: string, name: string): string {
  const slug = branchSlug(name);
  if (slug === '')
    throw invalid('workspace name must contain letters or numbers');
  const slash = current.lastIndexOf('/');
  return slash <= 0 ? slug : `${current.slice(0, slash)}/${slug}`;
}

function within(root: string, candidate: string): boolean {
  const suffix = relative(root, candidate);
  return suffix !== '' && !suffix.startsWith('..') && !isAbsolute(suffix);
}

async function canonicalDirectory(path: string): Promise<string> {
  if (!isAbsolute(path) || resolve(path) !== path) throw invalid();
  const stat = await lstat(path);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw invalid();
  return realpath(path);
}

async function atomicJsonWrite(path: string, value: unknown): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
    flag: 'wx',
  });
  await rename(temporary, path);
}

async function readJson(path: string): Promise<unknown | undefined> {
  try {
    return JSON.parse(utf8(sealedRead(path, 128 * 1024))) as unknown;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new AppError('conflict', 'synthetic lifecycle state is invalid');
  }
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

function projectWorkspace(workspace: Workspace): Workspace {
  return {
    ...workspace,
    worktreePath:
      workspace.worktreePath === null
        ? null
        : `${DEV_SHELL_WORKSPACE_PATH_PREFIX}${workspace.id}`,
  };
}

export function projectDevShellWorkspace(workspace: Workspace): Workspace {
  return projectWorkspace(workspace);
}

export function projectDevShellProject(project: Project): Project {
  return { ...project, repoPath: DEV_SHELL_PROJECT_PATH_SENTINEL };
}

class SyntheticGit {
  constructor(
    private readonly repositoryRoot: string,
    private readonly managedWorktreeRoot: string,
    private readonly executable: '/usr/bin/git',
    private readonly roots: ReadonlyMap<string, WorktreeIdentity>,
  ) {}

  async assertPinned(root: string): Promise<void> {
    const original = this.roots.get(root);
    if (
      !original ||
      !sameWorktreeIdentity(original, await pinWorktreeDirectory(root))
    ) {
      throw new AppError('conflict', 'synthetic authority changed');
    }
  }

  async assertRootsPinned(): Promise<void> {
    await Promise.all(
      [...this.roots.keys()].map((root) => this.assertPinned(root)),
    );
  }

  private async run(
    cwd: string,
    args: readonly string[],
    signal?: AbortSignal,
    allowFailure = false,
    beforeLaunch?: () => Promise<void>,
  ): Promise<string> {
    await this.assertRootsPinned();
    if (beforeLaunch) await beforeLaunch();
    const result = await execa(this.executable, ['-C', cwd, ...args], {
      env: FIXED_ENVIRONMENT,
      extendEnv: false,
      cancelSignal: signal,
      forceKillAfterDelay: 1_000,
      timeout: GIT_TIMEOUT_MILLISECONDS,
      maxBuffer: 256 * 1024,
      reject: false,
      stdin: 'ignore',
    });
    if (result.exitCode !== 0 && !allowFailure) {
      if (signal?.aborted)
        throw new AppError('conflict', 'operation cancelled');
      throw new AppError('git', 'synthetic Git operation failed');
    }
    return result.stdout;
  }

  async branches(signal?: AbortSignal): Promise<string[]> {
    const output = await this.run(
      this.repositoryRoot,
      ['for-each-ref', '--format=%(refname:short)', 'refs/heads'],
      signal,
    );
    return output
      .split('\n')
      .map((branch) => branch.trim())
      .filter(Boolean)
      .sort((left, right) => left.localeCompare(right));
  }

  async currentBranch(signal?: AbortSignal): Promise<string> {
    return (
      await this.run(
        this.repositoryRoot,
        ['symbolic-ref', '--quiet', '--short', 'HEAD'],
        signal,
      )
    ).trim();
  }

  async branchExists(branch: string, signal?: AbortSignal): Promise<boolean> {
    const output = await this.run(
      this.repositoryRoot,
      ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`],
      signal,
      true,
    );
    return output === ''
      ? (await this.branches(signal)).includes(branch)
      : true;
  }

  async addWorktree(
    path: string,
    branch: string,
    baseBranch: string,
    createBranch: boolean,
    signal?: AbortSignal,
  ): Promise<void> {
    const args = createBranch
      ? ['worktree', 'add', '--no-track', '-b', branch, path, baseBranch]
      : ['worktree', 'add', path, branch];
    await this.run(this.repositoryRoot, args, signal);
  }

  async removeWorktree(
    path: string,
    signal?: AbortSignal,
    beforeLaunch?: () => Promise<void>,
  ): Promise<void> {
    await this.run(
      this.repositoryRoot,
      ['worktree', 'remove', '--force', path],
      signal,
      false,
      beforeLaunch,
    );
  }

  async deleteBranch(branch: string): Promise<void> {
    await this.run(this.repositoryRoot, ['branch', '-D', branch]);
  }

  async renameBranch(
    worktreePath: string,
    current: string,
    next: string,
  ): Promise<void> {
    await this.run(worktreePath, ['branch', '-m', current, next]);
  }

  async statusFingerprint(path: string): Promise<{
    fingerprint: string;
    changedFileCount: number;
  }> {
    const [status, head, branch, trackedDiff, untrackedOutput] =
      await Promise.all([
        this.run(path, [
          'status',
          '--porcelain=v1',
          '-z',
          '--untracked-files=all',
        ]),
        this.run(path, ['rev-parse', '--verify', 'HEAD']),
        this.run(path, ['symbolic-ref', '--quiet', 'HEAD']),
        this.run(path, ['diff', '--no-ext-diff', '--binary', 'HEAD', '--']),
        this.run(path, ['ls-files', '--others', '--exclude-standard', '-z']),
      ]);
    const untrackedPaths = untrackedOutput.split('\0').filter(Boolean);
    const untracked = [];
    for (const untrackedPath of untrackedPaths) {
      untracked.push({
        path: untrackedPath,
        object: (
          await this.run(path, [
            'hash-object',
            '--no-filters',
            '--',
            untrackedPath,
          ])
        ).trim(),
      });
    }
    const entries = status === '' ? [] : status.split('\0').filter(Boolean);
    const identity = JSON.stringify({
      branch: branch.trim(),
      head: head.trim(),
      status,
      trackedDiff,
      untracked,
    });
    return {
      fingerprint: createHash('sha256').update(identity).digest('hex'),
      changedFileCount: entries.length,
    };
  }

  async registeredWorktrees(): Promise<Map<string, string | null>> {
    const output = await this.run(this.repositoryRoot, [
      'worktree',
      'list',
      '--porcelain',
      '-z',
    ]);
    const result = new Map<string, string | null>();
    let path: string | undefined;
    for (const field of output.split('\0')) {
      if (field.startsWith('worktree ')) {
        path = field.slice('worktree '.length);
        result.set(path, null);
      } else if (path && field.startsWith('branch refs/heads/')) {
        result.set(path, field.slice('branch refs/heads/'.length));
      }
    }
    return result;
  }

  assertManagedPath(path: string): void {
    if (!within(this.managedWorktreeRoot, path)) {
      throw new AppError(
        'conflict',
        'workspace path is outside synthetic authority',
      );
    }
  }
}

export class DevShellWorkspaceSession {
  private readonly authority: DevShellWorkspaceAuthority;
  private readonly git: SyntheticGit;
  private readonly folder?: DevShellProjectFolder;
  private readonly previews = new Map<string, PreviewLease>();
  private readonly journalPath: string;
  private readonly registryPath: string;
  private pathRegistry: PathRegistry = Object.create(null) as PathRegistry;
  private mutationTail: Promise<void> = Promise.resolve();
  private closed = false;

  private constructor(
    private readonly dependencies: DevShellWorkspaceDependencies,
    private readonly retainedWorktrees: DevShellRetainedWorktrees,
    roots: ReadonlyMap<string, WorktreeIdentity>,
  ) {
    this.authority = dependencies.authority;
    if (dependencies.projectFolder)
      this.folder = new DevShellProjectFolder(
        dependencies.projectFolder,
        dependencies,
        () => this.assertOpen(),
      );
    this.git = new SyntheticGit(
      this.authority.repositoryRoot,
      this.authority.managedWorktreeRoot,
      this.authority.gitExecutable,
      roots,
    );
    this.journalPath = join(
      this.authority.lifecycleJournalRoot,
      JOURNAL_FILENAME,
    );
    this.registryPath = join(
      this.authority.lifecycleJournalRoot,
      PATH_REGISTRY_FILENAME,
    );
  }

  static async open(
    dependencies: DevShellWorkspaceDependencies,
  ): Promise<DevShellWorkspaceSession> {
    const authority = dependencies.authority;
    const canonical = await Promise.all([
      canonicalDirectory(authority.runtimeProfileRoot),
      canonicalDirectory(authority.repositoryRoot),
      canonicalDirectory(authority.managedWorktreeRoot),
      canonicalDirectory(authority.lifecycleJournalRoot),
    ]);
    if (
      canonical[0] !== authority.runtimeProfileRoot ||
      canonical[1] !== authority.repositoryRoot ||
      canonical[2] !== authority.managedWorktreeRoot ||
      canonical[3] !== authority.lifecycleJournalRoot ||
      authority.projectId !== DEV_SHELL_PROJECT_ID ||
      authority.initialWorkspaceId !== DEV_SHELL_INITIAL_WORKSPACE_ID ||
      authority.gitExecutable !== '/usr/bin/git'
    ) {
      throw invalid('invalid synthetic authority');
    }
    const [retained, roots] = await Promise.all([
      DevShellRetainedWorktrees.open(authority.runtimeProfileRoot),
      Promise.all(
        [
          authority.repositoryRoot,
          join(authority.repositoryRoot, '.git'),
          authority.managedWorktreeRoot,
          authority.lifecycleJournalRoot,
        ].map(
          async (path) => [path, await pinWorktreeDirectory(path)] as const,
        ),
      ),
    ]);
    const session = new DevShellWorkspaceSession(
      dependencies,
      retained,
      new Map(roots),
    );
    await session.loadPathRegistry();
    await session.validateProjectFolders();
    await session.reconcileJournal();
    if (session.folder) await session.folder.validateRows();
    await session.rebuildWorkspaceRegistry();
    return session;
  }

  observeWorkspaceFeed(owner: string) {
    this.requireFolder().checkOwner(owner);
  }

  retireWorkspaceFeed(owner?: string) {
    this.requireFolder().retireOwner(owner);
  }

  async invoke(
    route: DevShellWorkspaceCommandRoute,
    rawRequest: unknown,
    owner: string,
  ): Promise<unknown> {
    this.assertOpen();
    id(owner);
    // Advance the feed before queueing. This also retires a stale owner
    // currently inside an awaited preview or pre-commit transaction.
    if (
      route === 'workspace:archivePreview' ||
      route === 'workspace:archive' ||
      route === 'workspace:restore'
    )
      this.folder?.checkOwner(owner);
    switch (route) {
      case 'project:listBranches':
        return this.listBranches(rawRequest);
      case 'project:getCurrentBranch':
        return this.getCurrentBranch(rawRequest);
      case 'workspace:suggestNames':
        return this.suggestNames(rawRequest);
      case 'workspace:archivePreview':
        return this.serial(() => this.archivePreview(rawRequest, owner));
      case 'workspace:archive':
        return this.serial(() => this.archive(rawRequest, owner));
      case 'workspace:restore':
        return this.serial(() => this.restore(rawRequest, owner));
      case 'workspace:update':
        return this.serial(() => this.update(rawRequest));
    }
  }

  async runStream(
    route: DevShellWorkspaceStreamRoute,
    rawRequest: unknown,
    owner: string,
    signal: AbortSignal,
    sink: DevShellWorkspaceStreamSink,
  ): Promise<void> {
    this.assertOpen();
    id(owner);
    this.folder?.checkOwner(owner);
    await this.serial(async () => {
      if (route === 'workspace:create') {
        await this.create(rawRequest, owner, signal, sink);
      } else {
        await this.archive(rawRequest, owner, signal, sink);
      }
    });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.mutationTail;
    this.previews.clear();
    await this.git.assertPinned(this.authority.lifecycleJournalRoot);
    await rm(this.registryPath, { force: true });
  }

  // Review verifies the pinned linked checkout from the launcher manifest.
  // Do not run worktree list on metadata that a terminal could have changed.
  withReviewWorkspace<T>(
    workspaceId: string,
    use: (
      cwd: string,
      verify: (tx?: AppDatabase) => Promise<void>,
    ) => Promise<T>,
    purpose: 'review' | 'combined' | 'analytics' | 'chat',
  ): Promise<T> {
    return this.serial(async () => {
      this.assertOpen();
      if (workspaceId !== DEV_SHELL_INITIAL_WORKSPACE_ID)
        throw invalid('invalid review workspace');
      const path = join(this.authority.managedWorktreeRoot, 'development');
      const original = await pinWorktreeDirectory(path);
      const verify = async (tx?: AppDatabase) => {
        this.assertOpen();
        // A chat write already owns the sole connection. Re-entering the
        // outer repos here would block its transaction indefinitely.
        const project = tx
          ? await new ProjectsRepo(tx).getById(DEV_SHELL_PROJECT_ID)
          : await this.requireProject();
        const workspace = tx
          ? await new WorkspacesRepo(tx).getById(workspaceId)
          : await this.requireWorkspace(workspaceId);
        if (
          !project ||
          !workspace ||
          workspace.projectId !== DEV_SHELL_PROJECT_ID ||
          project.id !== DEV_SHELL_PROJECT_ID ||
          project.repoPath !== this.authority.repositoryRoot ||
          project.defaultBranch !== 'main' ||
          project.originUrl !== 'https://invalid.example/dev-shell.git' ||
          // Only the legacy Files and area reads predate the seed time pins.
          (purpose !== 'review' &&
            (project.createdAt !== SEED_PROJECT_CREATED_AT ||
              workspace.createdAt !== SEED_WORKSPACE_CREATED_AT)) ||
          workspace.location !== 'worktree' ||
          workspace.sourceKind !== 'branch' ||
          workspace.sourceRef !== workspace.branch ||
          workspace.id !== workspaceId ||
          workspace.status === 'archived' ||
          workspace.archivedAt !== null ||
          workspace.branch !== 'feature/tauri-dev-shell' ||
          workspace.baseBranch !== 'main' ||
          workspace.worktreePath !== path ||
          this.pathRegistry[workspaceId] !== 'development' ||
          !sameWorktreeIdentity(original, await pinWorktreeDirectory(path))
        ) {
          throw new AppError('conflict', 'Synthetic review workspace changed.');
        }
      };
      await verify();
      return use(path, verify);
    });
  }

  withFixtureWorkspace<T>(
    workspaceId: string,
    use: (cwd: string, verify: () => Promise<void>) => Promise<T>,
  ): Promise<T> {
    return this.serial(async () => {
      this.assertOpen();
      const workspace = await this.requireWorkspace(id(workspaceId));
      const checkout = await this.requireActiveCheckout(workspace);
      if (this.pathRegistry[workspace.id] !== checkout.relativeName)
        throw new AppError(
          'conflict',
          'synthetic worktree registration changed',
        );
      return use(checkout.path, async () => {
        if (
          !sameWorktreeIdentity(
            checkout.identity,
            await pinWorktreeDirectory(checkout.path),
          )
        )
          throw new AppError('conflict', 'synthetic worktree changed');
      });
    });
  }

  private assertOpen(): void {
    if (this.closed)
      throw new AppError('conflict', 'workspace session is closed');
  }

  private serial<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.mutationTail.then(operation, operation);
    this.mutationTail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async listBranches(
    raw: unknown,
  ): Promise<CommandRes<'project:listBranches'>> {
    const request = exactObject(raw, ['projectId']);
    assertProjectId(request.projectId);
    const project = await this.requireProject();
    this.folder?.verifyAuthority();
    return {
      defaultBranch: project.defaultBranch,
      branches: await this.git.branches(),
    };
  }

  private async getCurrentBranch(
    raw: unknown,
  ): Promise<CommandRes<'project:getCurrentBranch'>> {
    const request = exactObject(raw, ['projectId']);
    assertProjectId(request.projectId);
    await this.requireProject();
    if (this.folder) {
      await this.folder.validateRows();
      return { branch: this.folder.checkout().branch };
    }
    return { branch: await this.git.currentBranch() };
  }

  private async suggestNames(
    raw: unknown,
  ): Promise<CommandRes<'workspace:suggestNames'>> {
    const request = exactObject(raw, ['projectId']);
    assertProjectId(request.projectId);
    const project = await this.requireProject();
    const workspaces =
      await this.dependencies.workspaces.listByProject(DEV_SHELL_PROJECT_ID);
    const prefix = await this.dependencies.getBranchPrefix?.();
    const knownBranches = [
      project.defaultBranch,
      ...workspaces.map((workspace) => workspace.branch),
    ];
    // Git cannot create a branch below an existing exact ref, such as main/name.
    const branchNamespace =
      prefix === undefined || knownBranches.includes(prefix)
        ? ''
        : `${prefix}/`;
    const name = allocateWorkspaceName([
      ...workspaces
        .filter((workspace) => workspace.status !== 'archived')
        .map((workspace) => workspace.name),
      ...knownBranches
        .filter((branch) => branch.startsWith(branchNamespace))
        .map(
          (branch) => branch.slice(branchNamespace.length).split('/')[0] ?? '',
        ),
    ]);
    return {
      workspaceName: name,
      worktreeName: name,
      branchName: validBranch(`${branchNamespace}${name}`),
    };
  }

  private async archivePreview(
    raw: unknown,
    owner: string,
  ): Promise<WorkspaceArchivePreview> {
    const request = exactObject(raw, ['id']);
    const workspace = await this.requireWorkspace(id(request.id));
    if (workspace.location === 'project')
      return this.requireFolder().preview(workspace, owner);
    const checkout = await this.requireActiveCheckout(workspace);
    const state = await this.git.statusFingerprint(checkout.path);
    const policy = await this.archivePolicy();
    this.previews.set(workspace.id, {
      owner,
      fingerprint: state.fingerprint,
      identity: checkout.identity,
      policy: { ...policy },
      expiresAt:
        (this.dependencies.now?.() ?? Date.now()) + PREVIEW_LEASE_MILLISECONDS,
    });
    return {
      hasUncommittedChanges: state.changedFileCount > 0,
      changedFileCount: state.changedFileCount,
      willDeleteWorktree: policy.willDeleteWorktree,
    };
  }

  // The same immutable checkout grant covers Git metadata for all worktrees.
  // Reject conflicting mutations inside the queue. Waiting here for the next
  // chat frame would deadlock the queue that publishes that frame.
  private assertChatIdle(): void {
    if (this.dependencies.chatBusy?.())
      throw new AppError(
        'conflict',
        'Stop the offline reply before changing the workspace.',
      );
  }

  private requireFolder() {
    if (!this.folder)
      throw invalid('only branch-based synthetic worktrees are supported');
    return this.folder;
  }

  private async create(
    raw: unknown,
    owner: string,
    signal: AbortSignal,
    sink: DevShellWorkspaceStreamSink,
  ): Promise<void> {
    this.assertChatIdle();
    if (
      raw &&
      typeof raw === 'object' &&
      Object.getOwnPropertyDescriptor(raw, 'location')?.value === 'project'
    ) {
      const folder = this.requireFolder();
      const keys = ['projectId', 'location', 'sourceKind', 'name'];
      const input = exactObject(raw, keys);
      if (
        Reflect.ownKeys(input).some((key) => {
          const descriptor = Object.getOwnPropertyDescriptor(input, key);
          return (
            typeof key !== 'string' ||
            !keys.includes(key) ||
            !descriptor?.enumerable ||
            !('value' in descriptor)
          );
        }) ||
        !Object.hasOwn(input, 'projectId') ||
        input.projectId !== DEV_SHELL_PROJECT_ID ||
        !Object.hasOwn(input, 'sourceKind') ||
        input.sourceKind !== 'branch' ||
        (Object.hasOwn(input, 'name') &&
          (typeof input.name !== 'string' ||
            Buffer.byteLength(input.name) > MAX_NAME_BYTES))
      )
        throw invalid();
      const saved = await folder.execute(
        {
          action: 'create',
          name: typeof input.name === 'string' ? input.name : undefined,
        },
        owner,
        signal,
      );
      const workspace = projectWorkspace(saved);
      this.dependencies.emit('workspace:created', { workspace }, owner);
      this.emitChunk(sink, { kind: 'created', workspace });
      return;
    }
    const request = this.parseCreate(raw);
    const project = await this.requireProject();
    const harness =
      request.harness ??
      (await this.dependencies.getDefaultHarness?.()) ??
      'codex';
    const all =
      await this.dependencies.workspaces.listByProject(DEV_SHELL_PROJECT_ID);
    const live = all.filter((workspace) => workspace.status !== 'archived');
    if (live.some((workspace) => workspace.name === request.name)) {
      throw new AppError('conflict', 'workspace name is already in use');
    }
    if (!(await this.git.branchExists(request.baseBranch, signal))) {
      throw invalid('base branch is unavailable');
    }
    const createBranch = request.branch !== request.baseBranch;
    const branchExists = await this.git.branchExists(request.branch, signal);
    if (createBranch && branchExists) {
      throw new AppError('conflict', 'workspace branch is already in use');
    }
    if (!createBranch && !branchExists) {
      throw new AppError('conflict', 'workspace branch is unavailable');
    }
    const path = join(this.authority.managedWorktreeRoot, request.worktreeName);
    await this.assertUnoccupiedCheckout(path, request.branch, all);
    this.emitChunk(sink, {
      kind: 'phase',
      phase: 'fetching',
      message: 'Using cached local refs',
    });
    this.throwIfCancelled(signal);
    this.emitChunk(sink, {
      kind: 'phase',
      phase: 'worktree',
      message: 'Creating synthetic worktree',
    });
    await this.writeJournal({
      version: 1,
      operation: 'create',
      workspaceId: 'pending',
      relativeName: request.worktreeName,
      branch: request.branch,
      createBranch,
      stage: 'intent',
    });
    let databaseCommitted = false;
    try {
      await this.git.addWorktree(
        path,
        request.branch,
        request.baseBranch,
        createBranch,
        signal,
      );
      await this.writeJournal({
        version: 1,
        operation: 'create',
        workspaceId: 'pending',
        relativeName: request.worktreeName,
        branch: request.branch,
        createBranch,
        stage: 'git-added',
      });
      this.throwIfCancelled(signal);
      this.emitChunk(sink, {
        kind: 'phase',
        phase: 'port',
        message: 'Allocating local port',
      });
      const port = await allocatePort({
        taken: live
          .map((workspace) => workspace.port)
          .filter((value): value is number => value !== null),
      });
      this.throwIfCancelled(signal);
      const workspace = await this.dependencies.workspaces.create({
        projectId: project.id,
        name: request.name,
        branch: request.branch,
        baseBranch: request.baseBranch,
        worktreePath: path,
        status: 'idle',
        sourceKind: 'branch',
        sourceRef: request.sourceRef,
        harness,
        port,
        location: 'worktree',
      });
      databaseCommitted = true;
      this.pathRegistry[workspace.id] = request.worktreeName;
      await this.savePathRegistry();
      await this.writeJournal({
        version: 1,
        operation: 'create',
        workspaceId: workspace.id,
        relativeName: request.worktreeName,
        branch: request.branch,
        createBranch,
        stage: 'committed',
      });
      this.dependencies.ptys.registerWorkspace(workspace.id, path);
      const projected = projectWorkspace(workspace);
      this.dependencies.emit('workspace:created', { workspace: projected });
      this.emitChunk(sink, { kind: 'created', workspace: projected });
      await this.clearJournal();
    } catch (error) {
      if (!databaseCommitted) {
        try {
          await this.reconcileJournal();
        } catch {
          throw new AppError(
            'conflict',
            'workspace create compensation failed',
          );
        }
      }
      throw error;
    }
  }

  private async archive(
    raw: unknown,
    owner: string,
    signal?: AbortSignal,
    sink?: DevShellWorkspaceStreamSink,
  ): Promise<void> {
    this.assertChatIdle();
    const request = exactObject(raw, ['id']);
    const workspace = await this.requireWorkspace(id(request.id));
    if (workspace.status === 'archived') {
      throw new AppError('conflict', 'workspace is already archived');
    }
    if (workspace.location === 'project') {
      const saved = await this.requireFolder().execute(
        { action: 'archive', row: workspace },
        owner,
        signal,
      );
      this.emitArchived(
        saved.id,
        projectWorkspace(saved).worktreePath,
        sink,
        owner,
      );
      return;
    }
    const lease = this.previews.get(workspace.id);
    if (!lease || lease.owner !== owner) {
      throw new AppError('conflict', 'archive preview is stale or missing');
    }
    this.previews.delete(workspace.id);
    const checkout = await this.requireArchiveCheckout(workspace, lease);
    this.throwIfCancelled(signal);
    this.emitChunk(sink, {
      kind: 'phase',
      phase: 'stopping',
      message: 'Stopping workspace terminals',
    });
    // Fence open authority immediately, then prove every existing PTY has exited before the final
    // Git-state check. A concurrent pty:open cannot reacquire the soon-to-be-removed cwd.
    await this.dependencies.drainFixtureRuns?.(workspace.id);
    await this.dependencies.ptys.unregisterWorkspaceAndWait(workspace.id);
    if (lease.policy.willDeleteWorktree) {
      await this.archiveDeleted(workspace, checkout, lease, signal, sink);
    } else {
      await this.archiveRetained(workspace, checkout, lease, signal, sink);
    }
  }

  private archivePolicy(): Promise<ArchivePolicy> {
    return (
      this.dependencies.getArchivePolicy?.() ??
      Promise.resolve({ willDeleteWorktree: true, revision: 0 })
    );
  }

  private async requireArchiveCheckout(
    workspace: Workspace,
    lease: PreviewLease,
  ): Promise<ManagedCheckout> {
    const checkout = await this.requireActiveCheckout(workspace);
    if (!sameWorktreeIdentity(checkout.identity, lease.identity)) {
      throw new AppError('conflict', 'archive preview is stale or missing');
    }
    const state = await this.git.statusFingerprint(checkout.path);
    const stillPinned = sameWorktreeIdentity(
      lease.identity,
      await pinWorktreeDirectory(checkout.path),
    );
    const policy = await this.archivePolicy();
    if (
      !stillPinned ||
      lease.expiresAt < (this.dependencies.now?.() ?? Date.now()) ||
      lease.fingerprint !== state.fingerprint ||
      lease.policy.revision !== policy.revision ||
      lease.policy.willDeleteWorktree !== policy.willDeleteWorktree
    ) {
      throw new AppError('conflict', 'archive preview is stale or missing');
    }
    return checkout;
  }

  private async archiveRetained(
    workspace: Workspace,
    checkout: ManagedCheckout,
    lease: PreviewLease,
    signal?: AbortSignal,
    sink?: DevShellWorkspaceStreamSink,
  ): Promise<void> {
    try {
      this.throwIfCancelled(signal);
      const workspaces =
        await this.dependencies.workspaces.listByProject(DEV_SHELL_PROJECT_ID);
      const retainedIds = new Set(
        workspaces
          .filter(
            (row) =>
              row.location !== 'project' &&
              row.status === 'archived' &&
              row.worktreePath !== null,
          )
          .map((row) => row.id),
      );
      await this.retainedWorktrees.keep(
        workspace.id,
        {
          relativeName: checkout.relativeName,
          branch: workspace.branch,
          identity: lease.identity,
        },
        retainedIds,
      );
      // Writing the private record does not archive the row. Once that record is durable,
      // revalidate the lease before the only lifecycle commit in the retain path.
      await this.requireArchiveCheckout(workspace, lease);
      this.throwIfCancelled(signal);
      const archived = await this.dependencies.workspaces.update(workspace.id, {
        status: 'archived',
        worktreePath: checkout.path,
        archivedAt: this.dependencies.now?.() ?? Date.now(),
      });
      if (!archived)
        throw new AppError('conflict', 'workspace archive did not commit');
    } catch (error) {
      try {
        const current = await this.requireWorkspace(workspace.id);
        if (current.status !== 'archived') {
          const active = await this.requireActiveCheckout(current);
          if (
            active.path !== checkout.path ||
            !sameWorktreeIdentity(active.identity, checkout.identity)
          ) {
            throw new AppError(
              'conflict',
              'workspace checkout identity changed',
            );
          }
          this.dependencies.ptys.registerWorkspace(current.id, active.path);
        }
      } catch {
        throw new AppError('conflict', 'workspace archive compensation failed');
      }
      throw error;
    }
    this.emitArchived(
      workspace.id,
      `${DEV_SHELL_WORKSPACE_PATH_PREFIX}${workspace.id}`,
      sink,
    );
  }

  private async archiveDeleted(
    workspace: Workspace,
    checkout: ManagedCheckout,
    lease: PreviewLease,
    signal?: AbortSignal,
    sink?: DevShellWorkspaceStreamSink,
  ): Promise<void> {
    const { path, relativeName } = checkout;
    try {
      this.throwIfCancelled(signal);
      await this.writeJournal({
        version: 1,
        operation: 'archive',
        workspaceId: workspace.id,
        relativeName,
        branch: workspace.branch,
        stage: 'intent',
      });
      await this.git.removeWorktree(path, signal, async () => {
        await this.requireArchiveCheckout(workspace, lease);
        this.throwIfCancelled(signal);
        this.emitChunk(sink, {
          kind: 'phase',
          phase: 'worktree',
          message: 'Removing synthetic worktree',
        });
      });
      await this.writeJournal({
        version: 1,
        operation: 'archive',
        workspaceId: workspace.id,
        relativeName,
        branch: workspace.branch,
        stage: 'git-removed',
      });
    } catch (error) {
      try {
        await this.reconcileJournal();
        const reconciled = await this.requireWorkspace(workspace.id);
        if (reconciled.status !== 'archived') {
          const active = await this.requireActiveCheckout(reconciled);
          if (
            active.path !== path ||
            !sameWorktreeIdentity(active.identity, checkout.identity)
          ) {
            throw new AppError(
              'conflict',
              'workspace checkout identity changed',
            );
          }
          this.dependencies.ptys.registerWorkspace(reconciled.id, active.path);
        }
      } catch {
        throw new AppError('conflict', 'workspace archive compensation failed');
      }
      throw error;
    }
    // The worktree removal is the destructive commit point; cancellation after it
    // must finish the DB transition rather than expose a live row with no checkout.
    let archived: Workspace | null;
    try {
      archived = await this.dependencies.workspaces.update(workspace.id, {
        status: 'archived',
        worktreePath: null,
        archivedAt: this.dependencies.now?.() ?? Date.now(),
      });
      if (!archived) {
        throw new AppError('conflict', 'workspace archive did not commit');
      }
    } catch (error) {
      // Git removal is destructive, but a failed DB commit must never leave a live
      // row pointing at a missing checkout. Recreate the exact owned worktree from
      // its still-existing branch before surfacing the persistence failure. If this
      // compensation fails, retain the git-removed journal so startup reconciliation
      // deterministically completes the archive before accepting another request.
      try {
        await this.git.addWorktree(
          path,
          workspace.branch,
          workspace.baseBranch,
          false,
        );
        this.dependencies.ptys.registerWorkspace(workspace.id, path);
        await this.clearJournal();
      } catch {
        throw new AppError('conflict', 'workspace archive compensation failed');
      }
      throw error;
    }
    await this.writeJournal({
      version: 1,
      operation: 'archive',
      workspaceId: workspace.id,
      relativeName,
      branch: workspace.branch,
      stage: 'committed',
    });
    this.emitArchived(workspace.id, null, sink);
    await this.clearJournal();
  }

  private emitArchived(
    workspaceId: string,
    worktreePath: string | null,
    sink?: DevShellWorkspaceStreamSink,
    owner?: string,
  ): void {
    if (owner)
      this.dependencies.emit(
        'workspace:archived',
        { workspaceId, worktreePath },
        owner,
      );
    else
      this.dependencies.emit('workspace:archived', {
        workspaceId,
        worktreePath,
      });
    this.emitChunk(sink, {
      kind: 'phase',
      phase: 'complete',
      message: 'Workspace archived',
    });
  }

  private async restore(raw: unknown, owner: string): Promise<Workspace> {
    this.assertChatIdle();
    const request = exactObject(raw, ['id']);
    const workspace = await this.requireWorkspace(id(request.id));
    if (workspace.status !== 'archived') {
      throw new AppError('conflict', 'workspace is not archived');
    }
    if (workspace.location === 'project') {
      const saved = await this.requireFolder().execute(
        { action: 'restore', row: workspace },
        owner,
      );
      this.dependencies.emit(
        'workspace:status',
        { workspaceId: saved.id, status: 'idle' },
        owner,
      );
      return projectWorkspace(saved);
    }
    const workspaces =
      await this.dependencies.workspaces.listByProject(DEV_SHELL_PROJECT_ID);
    if (
      workspaces.some(
        (candidate) =>
          candidate.status !== 'archived' && candidate.name === workspace.name,
      )
    ) {
      throw new AppError('conflict', 'workspace name is already in use');
    }
    const retainedPath = workspace.worktreePath;
    if (retainedPath !== null) {
      if (
        workspaces.some(
          (row) => row.id !== workspace.id && row.worktreePath === retainedPath,
        )
      ) {
        throw new AppError(
          'conflict',
          'workspace checkout path is already occupied',
        );
      }
      return this.restoreRetained(workspace, retainedPath);
    }
    if (!(await this.git.branchExists(workspace.branch))) {
      throw new AppError('conflict', 'workspace branch is unavailable');
    }
    const relativeName = relativeWorktreeName(
      this.pathRegistry[workspace.id] ?? branchSlug(workspace.name),
    );
    const path = join(this.authority.managedWorktreeRoot, relativeName);
    await this.assertUnoccupiedCheckout(path, workspace.branch, workspaces);
    await this.writeJournal({
      version: 1,
      operation: 'restore',
      workspaceId: workspace.id,
      relativeName,
      branch: workspace.branch,
      stage: 'intent',
    });
    let databaseCommitted = false;
    try {
      await this.git.addWorktree(
        path,
        workspace.branch,
        workspace.baseBranch,
        false,
      );
      await this.writeJournal({
        version: 1,
        operation: 'restore',
        workspaceId: workspace.id,
        relativeName,
        branch: workspace.branch,
        stage: 'git-added',
      });
      const restored = await this.dependencies.workspaces.update(workspace.id, {
        status: 'idle',
        worktreePath: path,
        archivedAt: null,
      });
      if (!restored)
        throw new AppError('conflict', 'workspace restore did not commit');
      databaseCommitted = true;
      await this.writeJournal({
        version: 1,
        operation: 'restore',
        workspaceId: workspace.id,
        relativeName,
        branch: workspace.branch,
        stage: 'committed',
      });
      this.dependencies.ptys.registerWorkspace(workspace.id, path);
      this.dependencies.emit('workspace:status', {
        workspaceId: workspace.id,
        status: 'idle',
      });
      await this.clearJournal();
      return projectWorkspace(restored);
    } catch (error) {
      if (!databaseCommitted) {
        try {
          await this.reconcileJournal();
        } catch {
          throw new AppError(
            'conflict',
            'workspace restore compensation failed',
          );
        }
      }
      throw error;
    }
  }

  private async restoreRetained(
    workspace: Workspace,
    path: string,
  ): Promise<Workspace> {
    const retained = this.retainedWorktrees.get(workspace.id);
    if (
      !retained ||
      retained.branch !== workspace.branch ||
      path !== join(this.authority.managedWorktreeRoot, retained.relativeName)
    ) {
      throw new AppError(
        'conflict',
        'retained workspace checkout is unavailable',
      );
    }
    const checkout = await this.requireManagedCheckout(path, workspace.branch);
    if (!sameWorktreeIdentity(checkout.identity, retained.identity)) {
      throw new AppError(
        'conflict',
        'retained workspace checkout identity changed',
      );
    }
    const restored = await this.dependencies.workspaces.update(workspace.id, {
      status: 'idle',
      archivedAt: null,
    });
    if (!restored)
      throw new AppError('conflict', 'workspace restore did not commit');
    this.dependencies.ptys.registerWorkspace(restored.id, path);
    this.dependencies.emit('workspace:status', {
      workspaceId: restored.id,
      status: 'idle',
    });
    return projectWorkspace(restored);
  }

  private async update(raw: unknown): Promise<Workspace> {
    const request = exactObject(raw, [
      'id',
      'name',
      'renameBranch',
      'status',
      'isUnread',
      'isPinned',
    ]);
    if (
      request.name !== undefined ||
      request.renameBranch === true ||
      request.status !== undefined
    )
      this.assertChatIdle();
    const workspace = await this.requireWorkspace(id(request.id));
    if (workspace.location === 'project')
      throw invalid('Project-folder workspace edits are unavailable.');
    const name =
      request.name === undefined
        ? undefined
        : boundedString(
            request.name,
            MAX_NAME_BYTES,
            'workspace name is invalid',
          );
    if (
      request.renameBranch !== undefined &&
      typeof request.renameBranch !== 'boolean'
    ) {
      throw invalid();
    }
    if (request.status !== undefined && workspace.status === 'archived') {
      throw new AppError(
        'conflict',
        'restore is required to reactivate an archived workspace',
      );
    }
    if (
      request.status !== undefined &&
      !['idle', 'working', 'needs_attention', 'running'].includes(
        request.status as string,
      )
    ) {
      throw invalid();
    }
    for (const key of ['isUnread', 'isPinned'] as const) {
      if (request[key] !== undefined && typeof request[key] !== 'boolean') {
        throw invalid();
      }
    }
    if (name !== undefined) {
      const peers = await this.dependencies.workspaces.listByProject(
        workspace.projectId,
      );
      if (
        peers.some(
          (candidate) =>
            candidate.id !== workspace.id &&
            candidate.status !== 'archived' &&
            candidate.name === name,
        )
      ) {
        throw new AppError('conflict', 'workspace name is already in use');
      }
    }
    let nextBranch: string | undefined;
    let verifiedRenamePath: string | undefined;
    let branchRenamed = false;
    let databaseCommitted = false;
    const relativeName =
      this.pathRegistry[workspace.id] ?? branchSlug(workspace.name);
    if (request.renameBranch === true && name !== undefined) {
      if (workspace.status === 'archived' || workspace.worktreePath === null) {
        throw new AppError(
          'conflict',
          'archived workspace branch cannot be renamed',
        );
      }
      nextBranch = validBranch(renamedBranch(workspace.branch, name));
      if (nextBranch !== workspace.branch) {
        if (await this.git.branchExists(nextBranch)) {
          throw new AppError('conflict', 'workspace branch is already in use');
        }
        const path = await this.requireActivePath(workspace);
        verifiedRenamePath = path;
        await this.writeJournal({
          version: 1,
          operation: 'update',
          workspaceId: workspace.id,
          relativeName,
          branch: nextBranch,
          previousBranch: workspace.branch,
          stage: 'intent',
        });
        await this.git.renameBranch(path, workspace.branch, nextBranch);
        branchRenamed = true;
        await this.writeJournal({
          version: 1,
          operation: 'update',
          workspaceId: workspace.id,
          relativeName,
          branch: nextBranch,
          previousBranch: workspace.branch,
          stage: 'git-renamed',
        });
      }
    }
    try {
      const updated = await this.dependencies.workspaces.update(workspace.id, {
        ...(name === undefined ? {} : { name }),
        ...(nextBranch === undefined ? {} : { branch: nextBranch }),
        ...(request.status === undefined
          ? {}
          : { status: request.status as Workspace['status'] }),
        ...(request.isUnread === undefined
          ? {}
          : { isUnread: request.isUnread as boolean }),
        ...(request.isPinned === undefined
          ? {}
          : { isPinned: request.isPinned as boolean }),
      });
      if (!updated)
        throw new AppError('conflict', 'workspace update did not commit');
      databaseCommitted = true;
      if (branchRenamed && nextBranch) {
        await this.writeJournal({
          version: 1,
          operation: 'update',
          workspaceId: workspace.id,
          relativeName,
          branch: nextBranch,
          previousBranch: workspace.branch,
          stage: 'committed',
        });
      }
      const projected = projectWorkspace(updated);
      if (request.status !== undefined && request.status !== workspace.status) {
        this.dependencies.emit('workspace:status', {
          workspaceId: workspace.id,
          status: request.status as Workspace['status'],
        });
      }
      this.dependencies.emit('workspace:updated', { workspace: projected });
      await this.clearJournal();
      return projected;
    } catch (error) {
      if (
        branchRenamed &&
        !databaseCommitted &&
        nextBranch &&
        verifiedRenamePath
      ) {
        await this.git
          .renameBranch(verifiedRenamePath, nextBranch, workspace.branch)
          .catch(() => {
            throw new AppError('conflict', 'workspace branch rollback failed');
          });
      }
      if (!databaseCommitted) await this.clearJournal().catch(() => undefined);
      throw error;
    }
  }

  private parseCreate(
    raw: unknown,
  ): Required<
    Pick<
      CreateWorkspaceReq,
      | 'projectId'
      | 'name'
      | 'worktreeName'
      | 'branch'
      | 'baseBranch'
      | 'sourceKind'
      | 'sourceRef'
      | 'location'
    >
  > &
    Pick<CreateWorkspaceReq, 'harness'> {
    const request = exactObject(raw, [
      'projectId',
      'name',
      'worktreeName',
      'branch',
      'baseBranch',
      'harness',
      'sourceKind',
      'location',
    ]);
    assertProjectId(request.projectId);
    if (request.location !== 'worktree' || request.sourceKind !== 'branch') {
      throw invalid('only branch-based synthetic worktrees are supported');
    }
    const name = boundedString(request.name, MAX_NAME_BYTES);
    const worktreeName = relativeWorktreeName(request.worktreeName);
    const branch = validBranch(request.branch);
    const baseBranch = validBranch(request.baseBranch);
    const harness = request.harness;
    if (
      harness !== undefined &&
      harness !== 'claude_code' &&
      harness !== 'codex' &&
      harness !== 'cursor'
    ) {
      throw invalid();
    }
    return {
      projectId: DEV_SHELL_PROJECT_ID,
      name,
      worktreeName,
      branch,
      baseBranch,
      harness,
      sourceKind: 'branch',
      sourceRef: baseBranch,
      location: 'worktree',
    };
  }

  private emitChunk(
    sink: DevShellWorkspaceStreamSink | undefined,
    chunk: WorkspaceCreateEvent | WorkspaceArchiveEvent,
  ): void {
    if (sink && !sink.isCancelled()) sink.chunk(chunk);
  }

  private throwIfCancelled(signal?: AbortSignal): void {
    if (signal?.aborted) throw new AppError('conflict', 'operation cancelled');
  }

  private async requireProject() {
    const project =
      await this.dependencies.projects.getById(DEV_SHELL_PROJECT_ID);
    if (!project)
      throw new AppError('not_found', 'synthetic project not found');
    return project;
  }

  private async requireWorkspace(workspaceId: string): Promise<Workspace> {
    const workspace = await this.dependencies.workspaces.getById(workspaceId);
    if (!workspace || workspace.projectId !== DEV_SHELL_PROJECT_ID) {
      throw new AppError('not_found', 'synthetic workspace not found');
    }
    return workspace;
  }

  private async requireActivePath(workspace: Workspace): Promise<string> {
    return (await this.requireActiveCheckout(workspace)).path;
  }

  private requireActiveCheckout(
    workspace: Workspace,
  ): Promise<ManagedCheckout> {
    if (
      workspace.location === 'project' ||
      !workspace.worktreePath ||
      workspace.status === 'archived'
    ) {
      throw new AppError('conflict', 'workspace has no active worktree');
    }
    return this.requireManagedCheckout(
      workspace.worktreePath,
      workspace.branch,
    );
  }

  private async requireManagedCheckout(
    path: string,
    branch: string,
  ): Promise<ManagedCheckout> {
    const relativeName = relativeWorktreeName(basename(path));
    if (path !== join(this.authority.managedWorktreeRoot, relativeName)) {
      throw new AppError(
        'conflict',
        'workspace path is outside synthetic authority',
      );
    }
    const identity = await pinWorktreeDirectory(path);
    await readSyntheticWorktreeLink(path, this.authority.repositoryRoot);
    const registered = await this.git.registeredWorktrees();
    if (
      registered.get(path) !== branch ||
      !sameWorktreeIdentity(identity, await pinWorktreeDirectory(path))
    ) {
      throw new AppError(
        'conflict',
        'workspace is not registered by synthetic Git',
      );
    }
    return { path, relativeName, identity };
  }

  private async assertUnoccupiedCheckout(
    path: string,
    branch: string,
    workspaces: readonly Workspace[],
  ): Promise<void> {
    this.git.assertManagedPath(path);
    const registered = await this.git.registeredWorktrees();
    if (
      registered.has(path) ||
      (await pathExists(path)) ||
      workspaces.some((row) => row.worktreePath === path)
    ) {
      throw new AppError(
        'conflict',
        'workspace checkout path is already occupied',
      );
    }
    if (
      [...registered.values()].includes(branch) ||
      workspaces.some(
        (row) => row.worktreePath !== null && row.branch === branch,
      )
    ) {
      throw new AppError('conflict', 'workspace branch is already checked out');
    }
  }

  private async validateProjectFolders() {
    const rows = this.folder
      ? await this.folder.validateRows(undefined, true)
      : await this.dependencies.workspaces.listByProject(DEV_SHELL_PROJECT_ID);
    const projectRows = rows.filter((row) => row.location === 'project');
    if (projectRows.length) this.requireFolder().checkout();
    for (const row of projectRows) {
      if (
        !this.folder ||
        this.pathRegistry[row.id] !== undefined ||
        this.retainedWorktrees.get(row.id)
      )
        throw invalid('invalid project checkout registration');
    }
  }

  private async rebuildWorkspaceRegistry(): Promise<void> {
    await this.requireProject();
    const workspaces =
      await this.dependencies.workspaces.listByProject(DEV_SHELL_PROJECT_ID);
    for (const workspace of workspaces) {
      if (workspace.status === 'archived' || workspace.location === 'project')
        continue;
      const path = await this.requireActivePath(workspace);
      this.dependencies.ptys.registerWorkspace(workspace.id, path);
      const relativeName = relative(this.authority.managedWorktreeRoot, path);
      this.pathRegistry[workspace.id] = relativeWorktreeName(relativeName);
    }
    await this.savePathRegistry();
  }

  private async loadPathRegistry(): Promise<void> {
    await this.git.assertRootsPinned();
    const raw = await readJson(this.registryPath);
    if (raw === undefined) return;
    const record = exactObject(raw, Object.keys(raw as object));
    const registry: PathRegistry = Object.create(null) as PathRegistry;
    for (const [workspaceId, name] of Object.entries(record)) {
      registry[id(workspaceId)] = relativeWorktreeName(name);
    }
    this.pathRegistry = registry;
  }

  private async savePathRegistry(): Promise<void> {
    await this.git.assertRootsPinned();
    return atomicJsonWrite(this.registryPath, this.pathRegistry);
  }

  private async writeJournal(entry: JournalEntry): Promise<void> {
    await this.git.assertRootsPinned();
    return atomicJsonWrite(this.journalPath, entry);
  }

  private async clearJournal(): Promise<void> {
    await this.git.assertRootsPinned();
    return rm(this.journalPath, { force: true });
  }

  private async removeJournalPathResidue(path: string): Promise<void> {
    this.git.assertManagedPath(path);
    if (await pathExists(path)) {
      // The target is derived from a validated single path component beneath the
      // launcher-owned root. rm removes a hostile symlink itself without following it.
      await this.git.assertRootsPinned();
      await rm(path, { recursive: true, force: true });
    }
  }

  private async assertLiveJournalWorkspace(
    workspace: Workspace,
    expectedPath: string,
    expectedBranch: string,
    registeredBranch: string | null | undefined,
  ): Promise<void> {
    if (
      workspace.status === 'archived' ||
      workspace.branch !== expectedBranch ||
      workspace.worktreePath === null ||
      registeredBranch !== expectedBranch
    ) {
      throw new AppError('conflict', 'synthetic lifecycle recovery failed');
    }
    const canonical = await realpath(workspace.worktreePath).catch(
      () => undefined,
    );
    if (canonical !== expectedPath) {
      throw new AppError('conflict', 'synthetic lifecycle recovery failed');
    }
  }

  private async reconcileJournal(): Promise<void> {
    await this.git.assertRootsPinned();
    const raw = await readJson(this.journalPath);
    if (raw === undefined) return;
    const entry = raw as Partial<JournalEntry>;
    if (entry.version !== 1 || typeof entry.operation !== 'string') {
      throw new AppError('conflict', 'synthetic lifecycle journal is invalid');
    }
    const workspaceId = id(entry.workspaceId);
    const relativeName = relativeWorktreeName(entry.relativeName);
    const branch = validBranch(entry.branch);
    // Reserve case aliases of protected refs on the default macOS filesystem as well.
    const journalBranches = new Set([branch.toLowerCase()]);
    if (entry.operation === 'update')
      journalBranches.add(validBranch(entry.previousBranch).toLowerCase());
    const path = join(this.authority.managedWorktreeRoot, relativeName);
    const workspaces =
      await this.dependencies.workspaces.listByProject(DEV_SHELL_PROJECT_ID);
    // A stale destructive journal cannot claim an already-retained checkout or its branch,
    // even if the directory went missing or the journal uses the special pending create ID.
    if (
      workspaces.some(
        (row) =>
          (row.location === 'project' || row.status === 'archived') &&
          row.worktreePath !== null &&
          (row.id === workspaceId ||
            row.worktreePath === path ||
            journalBranches.has(row.branch.toLowerCase())),
      )
    ) {
      throw new AppError(
        'conflict',
        'synthetic lifecycle journal targets a retained checkout',
      );
    }
    const registered = await this.git.registeredWorktrees();
    const registeredBranch = registered.get(path);
    let workspace =
      workspaceId === 'pending'
        ? null
        : await this.dependencies.workspaces.getById(workspaceId);
    if (workspace && workspace.projectId !== DEV_SHELL_PROJECT_ID) {
      throw new AppError(
        'conflict',
        'synthetic lifecycle journal targets a different project',
      );
    }
    if (workspaceId === 'pending' && entry.operation === 'create') {
      workspace =
        workspaces.find(
          (candidate) =>
            candidate.branch === branch && candidate.status !== 'archived',
        ) ?? null;
      if (workspace) this.pathRegistry[workspace.id] = relativeName;
    }
    if (entry.operation === 'create') {
      if (
        !['intent', 'git-added', 'committed'].includes(entry.stage ?? '') ||
        typeof entry.createBranch !== 'boolean'
      ) {
        throw new AppError(
          'conflict',
          'synthetic lifecycle journal is invalid',
        );
      }
      if (workspace && workspace.status !== 'archived') {
        await this.assertLiveJournalWorkspace(
          workspace,
          path,
          branch,
          registeredBranch,
        );
        this.pathRegistry[workspace.id] = relativeName;
      } else {
        if (registeredBranch !== undefined) {
          if (registeredBranch !== branch) {
            throw new AppError('conflict', 'synthetic create recovery failed');
          }
          await this.git.removeWorktree(path);
        }
        await this.removeJournalPathResidue(path);
        if (entry.createBranch && (await this.git.branchExists(branch))) {
          await this.git.deleteBranch(branch);
        }
      }
    } else if (entry.operation === 'restore') {
      if (!['intent', 'git-added', 'committed'].includes(entry.stage ?? '')) {
        throw new AppError(
          'conflict',
          'synthetic lifecycle journal is invalid',
        );
      }
      if (!workspace) {
        throw new AppError('conflict', 'synthetic restore recovery failed');
      }
      if (workspace.status === 'archived') {
        if (registeredBranch !== undefined) {
          if (registeredBranch !== branch) {
            throw new AppError('conflict', 'synthetic restore recovery failed');
          }
          await this.git.removeWorktree(path);
        }
        await this.removeJournalPathResidue(path);
      } else {
        await this.assertLiveJournalWorkspace(
          workspace,
          path,
          branch,
          registeredBranch,
        );
        this.pathRegistry[workspace.id] = relativeName;
      }
    } else if (entry.operation === 'archive') {
      if (!['intent', 'git-removed', 'committed'].includes(entry.stage ?? '')) {
        throw new AppError(
          'conflict',
          'synthetic lifecycle journal is invalid',
        );
      }
      if (!workspace) {
        throw new AppError('conflict', 'synthetic archive recovery failed');
      }
      if (workspace.status === 'archived') {
        if (workspace.worktreePath !== null || registeredBranch !== undefined) {
          throw new AppError('conflict', 'synthetic archive recovery failed');
        }
        await this.removeJournalPathResidue(path);
        delete this.pathRegistry[workspace.id];
      } else if (registeredBranch === undefined) {
        if (workspace.worktreePath !== path || workspace.branch !== branch) {
          throw new AppError('conflict', 'synthetic archive recovery failed');
        }
        await this.removeJournalPathResidue(path);
        const archived = await this.dependencies.workspaces.update(
          workspaceId,
          {
            status: 'archived',
            worktreePath: null,
            archivedAt: this.dependencies.now?.() ?? Date.now(),
          },
        );
        if (!archived) {
          throw new AppError('conflict', 'synthetic archive recovery failed');
        }
        this.dependencies.ptys.unregisterWorkspace(workspace.id);
        delete this.pathRegistry[workspace.id];
      } else if (registeredBranch !== workspace.branch) {
        throw new AppError('conflict', 'synthetic archive recovery failed');
      } else {
        await this.assertLiveJournalWorkspace(
          workspace,
          path,
          branch,
          registeredBranch,
        );
      }
    } else if (entry.operation === 'update') {
      if (!['intent', 'git-renamed', 'committed'].includes(entry.stage ?? '')) {
        throw new AppError(
          'conflict',
          'synthetic lifecycle journal is invalid',
        );
      }
      if (!workspace || workspace.status === 'archived') {
        throw new AppError('conflict', 'synthetic rename recovery failed');
      }
      const previous = validBranch(entry.previousBranch);
      if (workspace.branch === branch) {
        await this.assertLiveJournalWorkspace(
          workspace,
          path,
          branch,
          registeredBranch,
        );
      } else if (workspace.branch === previous) {
        if (registeredBranch === branch) {
          const canonical = await realpath(workspace.worktreePath ?? '').catch(
            () => undefined,
          );
          if (canonical !== path) {
            throw new AppError('conflict', 'synthetic rename recovery failed');
          }
          await this.git.renameBranch(path, branch, previous);
        } else if (registeredBranch !== previous) {
          throw new AppError('conflict', 'synthetic rename recovery failed');
        } else {
          await this.assertLiveJournalWorkspace(
            workspace,
            path,
            previous,
            registeredBranch,
          );
        }
      } else {
        throw new AppError('conflict', 'synthetic rename recovery failed');
      }
    } else {
      throw new AppError('conflict', 'synthetic lifecycle journal is invalid');
    }
    await this.clearJournal();
  }
}
