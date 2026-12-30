import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';

import type { Project } from '@shared/models';
import type { AppDatabase } from '../db/openAtPath';
import { ProjectsRepo } from '../db/repos/projects';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { AppError } from '../error';
import { ordinaryRegistrationDigest } from './devShellRegistrationDigest';
import {
  FIXTURE_BRANCH,
  ONBOARDING_DIRECTORY,
  ONBOARDING_NAME,
  ONBOARDING_PATH,
  isRegistrationProjectId,
  registrationDecision,
  registrationEligible,
  registrationProjection,
  removalDecision,
} from './devShellProjectRegistrationPolicy';

export { isRegistrationProjectId } from './devShellProjectRegistrationPolicy';

export const DEV_SHELL_PROJECT_REGISTRATION_ROUTES = [
  'project:add',
  'project:remove',
] as const;

type RegistrationRoute = (typeof DEV_SHELL_PROJECT_REGISTRATION_ROUTES)[number];

const MAX_GIT_METADATA_BYTES = 80;
const MAX_PROJECT_ID_BYTES = 128;
// Darwin <sys/fcntl.h> O_NOFOLLOW_ANY protects intermediate components too.
// Node does not export it, and Darwin rejects combining it with O_NOFOLLOW.
const OPEN_WITHOUT_SYMLINKS =
  process.platform === 'darwin' ? 0x20000000 : constants.O_NOFOLLOW;

interface RegistrationOptions {
  destinationParent: string;
  runtimeProfileRoot: string;
  projects: Pick<ProjectsRepo, 'archive' | 'create' | 'getById' | 'list'>;
  workspaces: Pick<WorkspacesRepo, 'listByProject'>;
  onMembershipChanged?(): void;
  ordinary?: {
    digest: string;
    database: AppDatabase;
    checkOwner(owner: string): void;
  };
}

type Repositories = Pick<RegistrationOptions, 'projects' | 'workspaces'>;

interface PinnedPath {
  path: string;
  identity: BigIntStats;
}

function rejectedFixture(): AppError {
  return new AppError(
    'conflict',
    'Project registration fixture is unavailable.',
  );
}

function invalidRequest(): AppError {
  return new AppError('invalid_input', 'Invalid project registration request.');
}

function sameIdentity(left: BigIntStats, right: BigIntStats): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

function isOwned(entry: BigIntStats): boolean {
  const uid = process.getuid?.();
  return uid !== undefined && entry.uid === BigInt(uid);
}

async function directoryIdentity(
  path: string,
  forbiddenModes: bigint,
): Promise<BigIntStats> {
  const entry = await lstat(path, { bigint: true });
  if (
    !entry.isDirectory() ||
    !isOwned(entry) ||
    (entry.mode & forbiddenModes) !== 0n ||
    (await realpath(path)) !== path
  ) {
    throw rejectedFixture();
  }
  return entry;
}

function isFixtureMetadata(entry: BigIntStats): boolean {
  return (
    entry.isFile() &&
    isOwned(entry) &&
    entry.nlink === 1n &&
    (entry.mode & 0o022n) === 0n &&
    entry.size <= BigInt(MAX_GIT_METADATA_BYTES)
  );
}

async function readPinnedMetadata({
  path,
  identity,
}: PinnedPath): Promise<string> {
  // Bound reads to a verified regular file. Nonblocking open also protects a
  // session from a FIFO substituted between the path check and open.
  const file = await open(
    path,
    constants.O_RDONLY | OPEN_WITHOUT_SYMLINKS | constants.O_NONBLOCK,
  );
  try {
    const before = await file.stat({ bigint: true });
    if (!isFixtureMetadata(before) || !sameIdentity(identity, before)) {
      throw rejectedFixture();
    }
    const bytes = Buffer.alloc(MAX_GIT_METADATA_BYTES + 1);
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
    const after = await file.stat({ bigint: true });
    const entry = await lstat(path, { bigint: true });
    if (
      !isFixtureMetadata(after) ||
      !isFixtureMetadata(entry) ||
      !sameIdentity(identity, entry) ||
      BigInt(bytesRead) !== before.size ||
      before.ctimeNs !== after.ctimeNs ||
      after.ctimeNs !== entry.ctimeNs
    ) {
      throw rejectedFixture();
    }
    return bytes.subarray(0, bytesRead).toString('utf8');
  } finally {
    await file.close();
  }
}

function field(request: unknown, key: string): string {
  if (
    typeof request !== 'object' ||
    request === null ||
    Array.isArray(request) ||
    Object.keys(request).length !== 1 ||
    !Object.hasOwn(request, key)
  ) {
    throw invalidRequest();
  }
  const value = (request as Record<string, unknown>)[key];
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    Buffer.byteLength(value) > MAX_PROJECT_ID_BYTES ||
    value.trim() !== value ||
    /[\p{Cc}\p{Cs}]/u.test(value)
  ) {
    throw invalidRequest();
  }
  return value;
}

export class DevShellProjectRegistration {
  private pending: Promise<void> = Promise.resolve();

  private constructor(
    private readonly options: RegistrationOptions,
    private readonly repository: string,
    private readonly directories: ReadonlyArray<
      PinnedPath & { forbiddenModes: bigint }
    >,
    private readonly head: PinnedPath,
    private readonly branchRef: PinnedPath,
    private readonly commit: string,
  ) {}

  static async open(
    options: RegistrationOptions,
  ): Promise<DevShellProjectRegistration> {
    const { destinationParent, runtimeProfileRoot } = options;
    const root = dirname(runtimeProfileRoot);
    if (
      !isAbsolute(root) ||
      resolve(root) !== root ||
      runtimeProfileRoot !== join(root, 'runtime-profile') ||
      destinationParent !== join(root, 'control')
    ) {
      throw rejectedFixture();
    }

    try {
      const repository = join(destinationParent, ONBOARDING_DIRECTORY);
      const git = join(repository, '.git');
      const refs = join(git, 'refs');
      const heads = join(refs, 'heads');
      const directories = await Promise.all(
        [root, destinationParent, repository, git, refs, heads].map(
          async (path, index) => {
            const forbiddenModes = index < 3 ? 0o077n : 0o022n;
            return {
              path,
              identity: await directoryIdentity(path, forbiddenModes),
              forbiddenModes,
            };
          },
        ),
      );
      const pin = async (path: string): Promise<PinnedPath> => {
        const identity = await lstat(path, { bigint: true });
        if (!isFixtureMetadata(identity)) throw rejectedFixture();
        return { path, identity };
      };
      const head = await pin(join(git, 'HEAD'));
      const branchRef = await pin(join(heads, FIXTURE_BRANCH));
      const commit = await readPinnedMetadata(branchRef);
      if (!/^(?!0+\n)(?:[0-9a-f]{40}|[0-9a-f]{64})\n$/u.test(commit)) {
        throw rejectedFixture();
      }
      const registration = new DevShellProjectRegistration(
        options,
        repository,
        directories,
        head,
        branchRef,
        commit,
      );
      await registration.assertFixture();
      return registration;
    } catch {
      throw rejectedFixture();
    }
  }

  owns(project: Project): boolean {
    // ProjectsRepo creates UUIDv7 IDs. The built-in dev-project can never gain
    // registration authority through a changed path in its row.
    if (this.options.ordinary)
      return registrationEligible(project, this.repository);
    return (
      isRegistrationProjectId(project.id) &&
      project.repoPath === this.repository
    );
  }

  project(project: Project): Project {
    return registrationProjection(project);
  }

  checkOwner(owner: string) {
    if (this.options.ordinary) this.options.ordinary.checkOwner(owner);
    else if (owner !== 'main') throw invalidRequest();
  }

  // Hold the membership queue through the read. Mapping an unvalidated
  // registration through the seed DTO would give it the wrong identity.
  list(
    owner: string,
    projectSeed: (project: Project) => Project,
  ): Promise<Project[]> {
    this.checkOwner(owner);
    return this.serialize(async () => {
      const rows = await this.options.projects.list();
      this.validateRows(rows);
      await this.verify(owner);
      return rows.map((row) => {
        if (this.owns(row)) return this.project(row);
        const { id, name, originUrl, defaultBranch, repoPath, createdAt } = row;
        return projectSeed({
          id,
          name,
          originUrl,
          defaultBranch,
          repoPath,
          createdAt,
        });
      });
    });
  }

  invoke(
    route: RegistrationRoute,
    request: unknown,
    owner: string,
  ): Promise<Project | void> {
    return route === 'project:add'
      ? this.add(request, owner)
      : this.remove(request, owner);
  }

  withActiveProject<T>(
    projectId: string,
    operation: (verifyFixture: () => Promise<void>) => Promise<T>,
    owner = 'main',
  ): Promise<T | null> {
    this.checkOwner(owner);
    return this.serialize(async () => {
      const rows = await this.options.projects.list();
      this.validateRows(rows);
      const active = rows.filter((project) => this.owns(project));
      if (active.length !== 1 || active[0]?.id !== projectId) return null;
      await this.verify(owner);
      const result = await operation(() => this.verify(owner));
      this.checkOwner(owner);
      return result;
    });
  }

  async add(request: unknown, owner: string): Promise<Project> {
    if (field(request, 'localPath') !== ONBOARDING_PATH) {
      throw invalidRequest();
    }
    return this.mutate(owner, async ({ projects }) => {
      const rows = await projects.list();
      this.validateRows(rows);
      const existing = rows.find((project) => this.owns(project));
      await this.verify(owner);
      // A fresh grant after a lost reply can reuse the one already committed row.
      const project =
        existing ??
        (await projects.create({
          name: ONBOARDING_NAME,
          originUrl: '',
          defaultBranch: FIXTURE_BRANCH,
          repoPath: this.repository,
          // Archived project rows retain their unique directory names. A new
          // registration gets its own name without moving the fixed fixture.
          directoryName: `${ONBOARDING_DIRECTORY}-${randomUUID()}`,
        }));
      return { value: this.project(project), changed: existing === undefined };
    });
  }

  async remove(request: unknown, owner: string): Promise<void> {
    const projectId = field(request, 'projectId');
    return this.mutate(owner, async ({ projects, workspaces }) => {
      const rows = await projects.list();
      this.validateRows(rows);
      const project = rows.find((row) => row.id === projectId);
      if (!project || !this.owns(project)) {
        throw new AppError('not_found', 'Project registration not found.');
      }
      const children = await workspaces.listByProject(projectId);
      if (!removalDecision(children.map((workspace) => workspace.status))) {
        throw new AppError(
          'conflict',
          'Archive active workspaces before removing this project.',
        );
      }
      await this.verify(owner);
      if (!(await projects.archive(projectId))) {
        throw new AppError('not_found', 'Project registration not found.');
      }
      return { value: undefined, changed: true };
    });
  }

  private validateRows(rows: readonly Project[]) {
    if (
      this.options.ordinary &&
      registrationDecision(rows, this.repository) === 'reject'
    )
      throw rejectedFixture();
  }

  private async verify(owner: string) {
    this.checkOwner(owner);
    await this.assertFixture();
    this.checkOwner(owner);
  }

  private mutate<T>(
    owner: string,
    operation: (repos: Repositories) => Promise<{ value: T; changed: boolean }>,
  ): Promise<T> {
    this.checkOwner(owner);
    return this.serialize(async () => {
      this.checkOwner(owner);
      const grant = this.options.ordinary;
      const result = grant
        ? await grant.database.transaction().execute(async (tx) => {
            const pending = await operation({
              projects: new ProjectsRepo(tx),
              workspaces: new WorkspacesRepo(tx),
            });
            // Roll back if ownership changed while queued or awaiting SQLite.
            await this.verify(owner);
            return pending;
          })
        : await operation(this.options);
      if (result.changed) this.options.onMembershipChanged?.();
      this.checkOwner(owner);
      return result.value;
    });
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.pending.then(operation);
    this.pending = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async assertDirectories(): Promise<void> {
    for (const { path, identity, forbiddenModes } of this.directories) {
      if (
        !sameIdentity(identity, await directoryIdentity(path, forbiddenModes))
      ) {
        throw rejectedFixture();
      }
    }
  }

  private async assertFixture(): Promise<void> {
    try {
      await this.assertDirectories();
      if (
        this.options.ordinary &&
        (await ordinaryRegistrationDigest(this.repository)) !==
          this.options.ordinary.digest
      )
        throw rejectedFixture();
      if (
        (await readPinnedMetadata(this.head)) !==
          `ref: refs/heads/${FIXTURE_BRANCH}\n` ||
        (await readPinnedMetadata(this.branchRef)) !== this.commit
      ) {
        throw rejectedFixture();
      }
      await this.assertDirectories();
    } catch {
      throw rejectedFixture();
    }
  }
}
