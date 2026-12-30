import { isDeepStrictEqual } from 'node:util';
import type { Workspace } from '@shared/models';
import type { AppDatabase } from '../db/openAtPath';
import { ProjectsRepo } from '../db/repos/projects';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { AppError } from '../error';
import {
  projectChanges,
  projectCheckout,
  verifyProjectAuthority,
} from './devShellProjectFolderCheckout';
import {
  attachedBranch,
  projectFolderDecision,
} from './devShellProjectFolderPolicy';
import type { DevShellWorkspaceDependencies } from './devShellWorkspace';

export interface ProjectFolderGrant {
  digest: string;
  database: AppDatabase;
}

type Operation =
  | { action: 'create'; name?: string }
  | { action: 'restore' | 'archive'; row: Workspace };
interface Lease {
  owner: string;
  row: Workspace;
  fingerprint: string;
  revision: number;
  deleteOnArchive: boolean;
  expiresAt: number;
}

const LEASE_MS = 30_000;
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

function requireState(ok: unknown): asserts ok {
  if (!ok)
    throw new AppError(
      'conflict',
      'The project folder is unavailable. Refresh and try again.',
    );
}

// A metadata-only workspace cannot launch processes. Follow the regular
// port range and collision policy without binding a listener in offline mode.
function metadataPort(rows: Workspace[]) {
  const taken = new Set(rows.map((row) => row.port));
  for (let port = 3000; port <= 3999; port++) if (!taken.has(port)) return port;
  throw new AppError('conflict', 'No workspace port is available.');
}

export class DevShellProjectFolder {
  private lease?: Lease;
  private readonly repository: string;
  private feed = 0;
  constructor(
    private readonly grant: ProjectFolderGrant,
    private readonly deps: DevShellWorkspaceDependencies,
    private readonly assertOpen: () => void,
  ) {
    this.repository = deps.authority.repositoryRoot;
  }

  // Called before a managed journal can repair, move or remove anything.
  // Archived project rows intentionally share the same retained path.
  async validateRows(
    database: AppDatabase = this.grant.database,
    beforeJournalRecovery = false,
  ) {
    const project = await new ProjectsRepo(database).getById('dev-project');
    requireState(
      project?.repoPath === this.repository &&
        project.createdAt === 100 &&
        project.defaultBranch === 'main' &&
        project.originUrl === 'https://invalid.example/dev-shell.git',
    );
    const rows = await new WorkspacesRepo(database).listByProject(project.id);
    requireState(
      rows.some(
        (row) =>
          row.id === 'dev-workspace' &&
          row.location === 'worktree' &&
          row.createdAt === 200,
      ),
    );
    let active = 0;
    for (const row of rows) {
      if (row.location !== 'project') {
        requireState(
          row.location === 'worktree' && row.worktreePath !== this.repository,
        );
        continue;
      }
      requireState(
        UUID.test(row.id) &&
          row.worktreePath === this.repository &&
          row.baseBranch === project.defaultBranch &&
          attachedBranch(row.branch) &&
          row.sourceKind === 'branch' &&
          row.sourceRef === null &&
          row.prNumber === null &&
          row.jiraIssue === null &&
          !row.isUnread &&
          !row.isPinned &&
          row.name === row.name.trim() &&
          projectFolderDecision({
            action: 'restore',
            name: row.name,
            branch: row.branch,
            occupied: false,
            liveNames: [],
            deleteOnArchive: false,
          }).ok &&
          ['claude_code', 'codex', 'cursor'].includes(row.harness) &&
          row.port !== null &&
          Number.isInteger(row.port) &&
          row.port >= 3000 &&
          row.port <= 3999,
      );
      if (row.status === 'archived')
        requireState(
          row.archivedAt !== null && Number.isSafeInteger(row.archivedAt),
        );
      else
        requireState(
          row.status === 'idle' &&
            row.archivedAt === null &&
            ++active === 1 &&
            !rows.some(
              (other) =>
                other.id !== row.id &&
                other.status !== 'archived' &&
                other.name === row.name,
            ),
        );
    }
    // Managed worktree transactions can leave a transient registration at
    // writer death. Check the physical links immediately, then enforce exact
    // database correspondence after reconciliation and on every operation.
    verifyProjectAuthority(
      this.repository,
      this.grant.digest,
      beforeJournalRecovery ? undefined : rows,
    );
    return rows;
  }

  verifyAuthority() {
    verifyProjectAuthority(this.repository, this.grant.digest);
  }

  checkout() {
    return projectCheckout(this.repository, this.grant.digest);
  }

  private registration(owner: string) {
    const feed = Number(owner.split(':')[1]);
    requireState(
      /^main:[1-9][0-9]*$/u.test(owner) && Number.isSafeInteger(feed),
    );
    return feed;
  }

  // Runs synchronously on the authenticated reader, outside the mutation
  // queue. A delayed retirement must never invalidate a newer document.
  retireOwner(owner?: string) {
    const last = owner === undefined ? Infinity : this.registration(owner);
    if (last < this.feed) return;
    this.feed = last + 1;
    this.lease = undefined;
  }

  checkOwner(owner: string) {
    this.assertOpen();
    const feed = this.registration(owner);
    requireState(feed >= this.feed);
    if (this.feed !== feed) {
      this.lease = undefined;
      this.feed = feed;
    }
  }

  private now() {
    return this.deps.now?.() ?? Date.now();
  }

  async preview(row: Workspace, owner: string) {
    this.checkOwner(owner);
    this.lease = undefined;
    const rows = await this.validateRows();
    requireState(
      row.status === 'idle' &&
        rows.some((other) => isDeepStrictEqual(other, row)),
    );
    const { fingerprint, changedFileCount } = await projectChanges(
      this.repository,
      this.grant.digest,
    );
    const policy = await this.deps.getArchivePolicy?.();
    this.checkOwner(owner);
    requireState(this.checkout().fingerprint === fingerprint);
    this.lease = {
      owner,
      row,
      fingerprint,
      revision: policy?.revision ?? 0,
      deleteOnArchive: policy?.willDeleteWorktree ?? true,
      expiresAt: this.now() + LEASE_MS,
    };
    return {
      hasUncommittedChanges: changedFileCount > 0,
      changedFileCount,
      willDeleteWorktree: false,
    };
  }

  async execute(operation: Operation, owner: string, signal?: AbortSignal) {
    const { action } = operation;
    const check = () => {
      this.checkOwner(owner);
      requireState(!signal?.aborted && !this.deps.chatBusy?.());
    };
    check();
    const lease = this.lease;
    this.lease = undefined;
    const before = this.checkout();
    const harness =
      action === 'create' ? await this.deps.getDefaultHarness?.() : undefined;
    const verifyLease = async () => {
      if (action !== 'archive') return;
      const policy = await this.deps.getArchivePolicy?.();
      requireState(
        lease?.owner === owner &&
          lease.expiresAt > this.now() &&
          isDeepStrictEqual(lease.row, operation.row) &&
          lease.fingerprint === before.fingerprint &&
          lease.revision === (policy?.revision ?? 0) &&
          lease.deleteOnArchive === (policy?.willDeleteWorktree ?? true),
      );
    };
    await verifyLease();
    // The session mutation queue excludes worktree operations and chat.
    // Use only transaction-bound repos here, never the outer connection.
    const result = await this.grant.database
      .transaction()
      .execute(async (tx) => {
        const rows = await this.validateRows(tx);
        const target =
          operation.action === 'create' ? undefined : operation.row;
        if (target)
          requireState(
            rows.some((row) => isDeepStrictEqual(row, target)) &&
              target.status === (action === 'archive' ? 'idle' : 'archived'),
          );
        const live = rows.filter(
          (row) => row.status !== 'archived' && row.id !== target?.id,
        );
        const decision = projectFolderDecision({
          action,
          name:
            operation.action === 'create' ? operation.name : operation.row.name,
          branch: before.branch,
          liveNames: live.map((row) => row.name),
          occupied: live.some((row) => row.location === 'project'),
          deleteOnArchive: lease?.deleteOnArchive ?? false,
        });
        if (!decision.ok)
          throw new AppError(
            decision.code,
            decision.code === 'conflict'
              ? 'The project folder or workspace name is already in use.'
              : 'Invalid workspace name.',
          );
        check();
        const repo = new WorkspacesRepo(tx);
        const saved = target
          ? await repo.update(
              target.id,
              action === 'archive'
                ? { status: 'archived', archivedAt: this.now() }
                : {
                    status: 'idle',
                    archivedAt: null,
                    branch: decision.branch,
                    port: live.some((row) => row.port === target.port)
                      ? metadataPort(live)
                      : target.port,
                  },
            )
          : await repo.create({
              projectId: 'dev-project',
              location: decision.location,
              worktreePath: this.repository,
              branch: decision.branch,
              baseBranch: 'main',
              name: decision.name,
              harness: harness ?? 'codex',
              status: 'idle',
              sourceKind: 'branch',
              sourceRef: null,
              port: metadataPort(live),
            });
        requireState(
          saved &&
            (await this.validateRows(tx)).some((row) =>
              isDeepStrictEqual(row, saved),
            ),
        );
        await verifyLease();
        check();
        requireState(this.checkout().fingerprint === before.fingerprint);
        // Project folder commit boundary.
        return saved;
      });
    // Project folder publication boundary.
    requireState(
      isDeepStrictEqual(await this.deps.workspaces.getById(result.id), result),
    );
    check();
    return result;
  }
}
