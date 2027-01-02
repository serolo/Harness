// WorkspaceManager — workspace lifecycle (create/archive/restore), city-name +
// port allocation, and the SINGLE owner of workspace status transitions
// (README §6.4: any subsystem transitions status ONLY via `setStatus()`, which
// also emits the `workspace:status` event). Metadata/base updates and archive/restore
// emit their own typed events; restore ends by routing through `setStatus`.
//
// Collaborators are INJECTED via the constructor `deps` (wired in
// `src/main/index.ts`, Task 6) so this module stays testable and keeps native
// modules (better-sqlite3 via the repos, node-pty via processes) out of its type
// graph — the concrete classes are imported type-only.
//
// Correctness invariants (phase doc §3.3/§3.4, README §6.4):
//   - better-sqlite3 is SYNCHRONOUS; never `await`-race a DB read against the git
//     work. Do the async git step first, then the DB write, deterministically.
//   - Broadcast events are emitted ONLY AFTER the corresponding DB write commits.
//   - Exactly one code path (`setStatus`) emits `workspace:status`.

import { dirname, join, resolve } from 'node:path';
import {
  existsSync,
  readdirSync,
  realpathSync,
  statSync,
  type Dir,
} from 'node:fs';
import { opendir, rm } from 'node:fs/promises';

import { AppError } from '@shared/errors';
import type { CreateWorkspaceReq, Project, Workspace } from '@shared/models';
import type { EffectiveSettings } from '@shared/settings';
import type { WorkspaceJiraIssue } from '@shared/jira';
import type {
  EventChannel,
  EventPayload,
  WorkspaceArchiveEvent,
  WorkspaceArchivePreview,
} from '@shared/ipc';

import { legacyWorktreePath, worktreesDir } from '../paths';
import { acquireSetupClaim, withSetupClaim } from './setupClaim';
import { buildEnv } from '../process/env';
import { withLoginPath } from '../process/withLoginPath';
import { prepareFolderReuse, saveDependencySnapshot } from './folderReuse';
import type { GitService, GitStatus } from '../git';
import { assertNoGitFilters, gitExeca, withRestrictedGit } from '../git';
import type { ProjectsRepo, StoredProject } from '../db/repos/projects';
import type { WorkspacesRepo } from '../db/repos/workspaces';
import type { SettingsService } from '../settings';

/**
 * Public request shape for creating a workspace. Aliased to the shared
 * {@link CreateWorkspaceReq} DTO so the renderer (which builds it from the
 * New-Workspace dialog) and main (`WorkspaceManager.create`) share one type.
 */
export type CreateWorkspaceOptions = CreateWorkspaceReq;

function sameFilesystemPath(left: string, right: string): boolean {
  try {
    const leftStats = statSync(left);
    const rightStats = statSync(right);
    if (
      (leftStats.dev !== 0 || leftStats.ino !== 0) &&
      leftStats.dev === rightStats.dev &&
      leftStats.ino === rightStats.ino
    ) {
      return true;
    }
  } catch {
    // Fall through to canonical/lexical comparison for missing stale paths.
  }
  let leftPath: string;
  let rightPath: string;
  try {
    leftPath = realpathSync(left);
    rightPath = realpathSync(right);
  } catch {
    // A stale Git registration can point at a missing path. Preserve a useful
    // lexical comparison without requiring either side to exist.
    leftPath = resolve(left);
    rightPath = resolve(right);
  }
  return process.platform === 'win32'
    ? leftPath.toLowerCase() === rightPath.toLowerCase()
    : leftPath === rightPath;
}

function worktreeDestinationIsOccupied(path: string): boolean {
  if (!existsSync(path)) return false;
  try {
    return !statSync(path).isDirectory() || readdirSync(path).length > 0;
  } catch (error) {
    // The destination can disappear between the existence check and inspection.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

async function countDirectoryFiles(root: string): Promise<number> {
  const pending = [root];
  let count = 0;
  while (pending.length > 0) {
    const directory = pending.pop()!;
    let entries: Dir;
    try {
      entries = await opendir(directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    for await (const entry of entries) {
      if (entry.isDirectory()) {
        pending.push(join(directory, entry.name));
      } else {
        count += 1;
      }
    }
  }
  return count;
}

export function isAppManagedWorktreePath(
  project: { id: string; directoryName: string },
  worktreePath: string,
): boolean {
  const parent = dirname(worktreePath);
  const currentRoot = worktreesDir(project.directoryName);
  const legacyRoot = dirname(
    legacyWorktreePath(project.id, '__managed-worktree__'),
  );
  return (
    sameFilesystemPath(parent, currentRoot) ||
    sameFilesystemPath(parent, legacyRoot)
  );
}

function assertAppManagedWorktreePath(
  project: { id: string; directoryName: string },
  worktreePath: string,
): void {
  if (isAppManagedWorktreePath(project, worktreePath)) return;
  throw new AppError(
    'conflict',
    'refusing to remove an unregistered checkout outside the managed worktree directory',
    { worktreePath },
  );
}

function branchSlug(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 63);
}

function isValidBranchName(branch: string): boolean {
  return (
    branch.length <= 128 &&
    /^(?!.*(?:\.\.|\/\/|@\{|\\))[A-Za-z0-9](?:[A-Za-z0-9._/-]*[A-Za-z0-9_-])?$/.test(
      branch,
    ) &&
    branch
      .split('/')
      .every(
        (part) =>
          part !== '' && !part.startsWith('.') && !part.endsWith('.lock'),
      )
  );
}

function branchNameForWorkspaceName(
  currentBranch: string,
  name: string,
): string {
  const slug = branchSlug(name);
  if (slug === '') {
    throw new AppError(
      'invalid_input',
      'workspace name must contain letters or numbers to rename the branch',
    );
  }
  const slash = currentBranch.lastIndexOf('/');
  if (slash <= 0) return slug;
  return `${currentBranch.slice(0, slash)}/${slug}`;
}

/**
 * Collaborators injected into {@link WorkspaceManager}. Wired once in
 * `src/main/index.ts` (Task 6) with the db-backed repos, the stateless
 * {@link GitService}, the pure name/port allocators, the read-only
 * {@link SettingsService}, the setup-command runner, a process-stop hook
 * (Phase 3), and a broadcast `emit` closure.
 */
export interface WorkspaceManagerDeps {
  /** Db-backed repositories for the two tables this manager touches. */
  repos: { projects: ProjectsRepo; workspaces: WorkspacesRepo };
  /** Stateless wrapper over the system `git` binary. */
  git: GitService;
  /** Pure city-name allocator (`naming.allocate`). */
  naming: { allocate(existingNames: string[]): string };
  /** Pure free-TCP-port allocator (`ports.allocate`). */
  ports: {
    allocate(opts?: {
      range?: [number, number];
      taken?: number[];
    }): Promise<number>;
  };
  /** Read-only merged settings accessor. */
  settings: SettingsService;
  /** Resolve user + repository layers for lifecycle operations. */
  settingsForProject?: (project: Project) => Promise<EffectiveSettings>;
  /** Runs the setup command in the worktree, streaming combined output. */
  runSetup: (
    command: string,
    opts: { cwd: string; env?: Record<string, string> },
    onLog?: (chunk: string) => void,
  ) => Promise<{ exitCode: number | null }>;
  /**
   * Stops any long-running processes attached to a workspace before its
   * worktree is force-removed. A no-op hook in Phase 1.
   * INTEGRATION(phase-3): fold into the ProcessRegistry teardown.
   */
  stopWorkspaceProcesses: (id: string) => Promise<void> | void;
  /** Broadcast an IPC event to every live renderer (post-commit only). */
  emit: <K extends EventChannel>(event: K, payload: EventPayload<K>) => void;
}

/**
 * Owns workspace lifecycle + the status machine (spec §5.1, README §6.4).
 * Constructed in `src/main/index.ts` (Task 6) with all collaborators injected
 * via {@link WorkspaceManagerDeps}.
 */
export class WorkspaceManager {
  constructor(private readonly deps: WorkspaceManagerDeps) {}

  runExistingSetup(
    workspace: Workspace,
    command: string,
    settingsEnv: Record<string, string>,
  ) {
    const cwd = workspace.worktreePath;
    if (!cwd) throw new AppError('conflict', 'Missing checkout.');
    const env = buildEnv({
      worktreePath: cwd,
      name: workspace.name,
      port: workspace.port ?? undefined,
      settingsEnv,
    });
    return this.deps.runSetup(command, {
      cwd,
      env: { ...env, HARNESS_REUSED_FOLDERS: '[]' },
    });
  }

  private async isRegisteredWorktree(
    repoPath: string,
    worktreePath: string,
  ): Promise<boolean> {
    const registered = await this.deps.git.worktreeList(repoPath);
    return registered.some((entry) =>
      sameFilesystemPath(entry.path, worktreePath),
    );
  }

  /**
   * Create a workspace (spec §5.1, reconciled): resolve the project → best-effort
   * fetch → allocate a unique city name → derive branch + base ref → add the git
   * worktree → allocate a free port → persist the row (`status: idle`) → emit
   * `workspace:created` → run the setup script (a non-zero exit downgrades the
   * status to `needs_attention`).
   *
   * Ordering guarantees: the git worktree exists before the DB row is written,
   * and `workspace:created` is emitted AFTER the row commits but BEFORE setup
   * runs (so the renderer can render the new row while its setup log streams).
   *
   * @param req         - Creation request; omitted fields are allocated.
   * @param onSetupLog  - Optional sink for combined setup stdout/stderr chunks.
   * @param onCreated   - Optional sink called after persistence and before setup.
   * @returns the created (and possibly status-updated) workspace DTO.
   */
  async create(
    req: CreateWorkspaceReq,
    onSetupLog?: (chunk: string) => void,
    onCreated?: (workspace: Workspace) => void,
    /** Main-only reservation hook; runs after commit but before any visible event. */
    onPersistedBeforeEmit?: (workspace: Workspace) => void,
    /** Main-only Jira snapshot resolved through ACLI before Git work begins. */
    trustedJiraIssue?: WorkspaceJiraIssue,
    onGitRepair?: () => void,
    // Main-only authorization. Never read these privileges from a renderer DTO.
    control?: {
      check: () => void;
      skipSetup: boolean;
      expectedSha?: string;
      beforeCheckout?: (repoPath: string, ref: string) => Promise<string>;
      approvedSettings?: EffectiveSettings;
    },
  ): Promise<Workspace> {
    const run = () =>
      this.createCheckout(
        req,
        onSetupLog,
        onCreated,
        onPersistedBeforeEmit,
        trustedJiraIssue,
        onGitRepair,
        control,
      );
    return control?.skipSetup ? withRestrictedGit(run) : run();
  }

  private async createCheckout(
    ...args: Parameters<WorkspaceManager['create']>
  ): Promise<Workspace> {
    const [
      req,
      onSetupLog,
      onCreated,
      onPersistedBeforeEmit,
      trustedJiraIssue,
      onGitRepair,
      control,
    ] = args;
    const project = await this.deps.repos.projects.getById(req.projectId);
    if (project === null) {
      throw new AppError('not_found', `project not found: ${req.projectId}`);
    }

    control?.check();
    if (control?.skipSetup) await assertNoGitFilters(project.repoPath);
    const isPr = req.sourceKind === 'pr';
    // PR worktrees fetch their head explicitly. Branch workspaces refresh
    // their base refs best-effort so offline creation can still proceed.
    if (project.originUrl !== '' && !isPr) {
      try {
        await this.deps.git.fetch(project.repoPath);
      } catch {
        /* local/offline repo — continue */
      }
    }

    const all = await this.deps.repos.workspaces.listByProject(req.projectId);
    // Archive preserves the row/history but releases its display name. Physical branch
    // and worktree ownership checks below still consider every row.
    const live = all.filter((w) => w.status !== 'archived');
    const location = req.location ?? 'worktree';
    if (location !== 'worktree' && location !== 'project') {
      throw new AppError(
        'invalid_input',
        `unknown workspace location: ${location}`,
      );
    }
    if (
      location === 'project' &&
      live.some((workspace) => workspace.location === 'project')
    ) {
      throw new AppError(
        'conflict',
        'the project checkout is already used by another workspace',
      );
    }
    if (location === 'project' && req.sourceKind === 'pr') {
      throw new AppError(
        'invalid_input',
        'pull requests require an isolated worktree',
      );
    }

    const requestedName = req.name?.trim();
    if (
      requestedName !== undefined &&
      (requestedName.length === 0 || /[\p{Cc}\p{Cf}]/u.test(requestedName))
    ) {
      throw new AppError('invalid_input', 'workspace name is required');
    }
    if (
      requestedName !== undefined &&
      live.some((w) => w.name === requestedName)
    ) {
      throw new AppError(
        'conflict',
        `workspace name is already in use: ${requestedName}`,
      );
    }

    const existingNames = live.map((w) => w.name);
    const name =
      requestedName ??
      (location === 'project' && !existingNames.includes('current')
        ? 'current'
        : this.deps.naming.allocate(existingNames));
    const derivedSafeName = branchSlug(name);
    if (derivedSafeName === '') {
      throw new AppError(
        'invalid_input',
        'workspace name must contain letters or numbers',
      );
    }
    const requestedWorktreeName = req.worktreeName?.trim();
    if (
      requestedWorktreeName !== undefined &&
      !/^[a-z0-9](?:[a-z0-9-]{0,62})$/.test(requestedWorktreeName)
    ) {
      throw new AppError(
        'invalid_input',
        'worktree name must be 1-63 lowercase letters, numbers, or hyphens',
      );
    }
    // Run the approved setup snapshot even if settings change during checkout.
    const settings =
      control?.approvedSettings ??
      (this.deps.settingsForProject
        ? await this.deps.settingsForProject(project)
        : this.deps.settings.get());
    const baseRef = req.baseBranch ?? project.defaultBranch;
    const requestedBranch = req.branch?.trim();
    if (
      location === 'worktree' &&
      requestedBranch !== undefined &&
      !isValidBranchName(requestedBranch)
    ) {
      throw new AppError(
        'invalid_input',
        'branch name is not a valid Git branch name',
      );
    }
    let branch = requestedBranch ?? derivedSafeName;
    if (control && location === 'worktree') {
      // Never attach an existing branch implicitly or fetch a PR over it.
      if (await this.deps.git.branchExists(project.repoPath, branch))
        throw new AppError('conflict', 'Branch already exists.');
      control.check();
    }
    let worktreePath = join(
      worktreesDir(project.directoryName),
      requestedWorktreeName ?? derivedSafeName,
    );

    // A `pr` source seeds the worktree from the PR head instead of the base ref.
    // `req.sourceRef` is the PR number as a string; a non-numeric / non-positive
    // value is invalid input (never a NaN persisted to `prNumber`).
    let prNumber: number | null = null;
    let reuseManagedWorktree = false;
    let createdManagedWorktree = false;

    if (location === 'worktree') {
      const registered = await this.deps.git.worktreeList(project.repoPath);
      const atTargetPath = registered.find((entry) =>
        sameFilesystemPath(entry.path, worktreePath),
      );
      if (control && atTargetPath)
        throw new AppError('conflict', 'Checkout already exists.');
      if (atTargetPath) {
        const pathOwner = all.find(
          (workspace) =>
            workspace.worktreePath !== null &&
            sameFilesystemPath(workspace.worktreePath, atTargetPath.path),
        );
        if (pathOwner) {
          throw new AppError(
            'conflict',
            `worktree path is already owned by ${pathOwner.status === 'archived' ? 'archived ' : ''}workspace "${pathOwner.name}". Restore it or choose a different worktree name.`,
            { workspaceId: pathOwner.id, worktreePath: atTargetPath.path },
          );
        }
        if (atTargetPath.branch !== branch) {
          throw new AppError(
            'conflict',
            `worktree path is already registered for branch "${atTargetPath.branch ?? 'detached HEAD'}"`,
            { worktreePath, branch: atTargetPath.branch },
          );
        }
        // A prior create can finish `git worktree add` and then fail before inserting
        // a DB row. Reuse only that unowned orphan; archived rows retain ownership.
        reuseManagedWorktree = true;
      } else {
        if (worktreeDestinationIsOccupied(worktreePath)) {
          throw new AppError(
            'conflict',
            `worktree folder already exists and is not empty: ${worktreePath}. Choose a different worktree name or move the existing folder.`,
            { worktreePath },
          );
        }
        const branchWorktree = registered.find(
          (entry) => entry.branch === branch,
        );
        if (branchWorktree) {
          const worktreeName = requestedWorktreeName ?? derivedSafeName;
          const legacyPath = legacyWorktreePath(project.id, worktreeName);
          const ownedByWorkspace = all.some(
            (workspace) =>
              workspace.worktreePath !== null &&
              sameFilesystemPath(workspace.worktreePath, branchWorktree.path),
          );
          if (
            !ownedByWorkspace &&
            sameFilesystemPath(branchWorktree.path, legacyPath)
          ) {
            // Older builds stored managed worktrees directly below userData. An
            // interrupted create can leave that exact Git registration without a
            // DB row; preserve its lexical path while adopting it once.
            worktreePath = legacyPath;
            reuseManagedWorktree = true;
          } else {
            throw new AppError(
              'conflict',
              `branch "${branch}" is already checked out in another worktree`,
              { branch, worktreePath: branchWorktree.path },
            );
          }
        }
      }
    }

    if (location === 'project') {
      branch = await this.deps.git.currentBranch(project.repoPath);
      if (branch === 'HEAD') {
        throw new AppError(
          'conflict',
          'the project checkout is detached; check out a branch before using it',
        );
      }
      worktreePath = project.repoPath;
    }

    const destination = acquireSetupClaim(null, worktreePath);
    try {
      let workspace: Workspace;
      let port: number;
      try {
        await this.assertCheckoutAvailable(worktreePath);
        if (isPr) {
          const parsed = Number.parseInt(req.sourceRef ?? '', 10);
          if (!Number.isInteger(parsed) || parsed <= 0) {
            throw new AppError(
              'invalid_input',
              `create-from-PR requires a positive PR number in sourceRef, got: ${req.sourceRef ?? '(none)'}`,
            );
          }
          prNumber = parsed;

          // SAME-REPO-FIRST (v1): fetch the origin `pull/<n>/head` ref into the
          // app-derived local `branch` (already `<prefix>/<name>` — confined, never raw
          // user input), then create the worktree by checking THAT branch out (no `-b`,
          // no base ref). A PR opened from a fork lives in the fork's repo and is out of
          // scope for v1 — we assume origin exposes `pull/<n>/head`.
          if (!reuseManagedWorktree) {
            control?.check();
            // Fetch into FETCH_HEAD for external requests. Only create the branch
            // after verifying the reviewed SHA so a moved head cannot block retries.
            await this.deps.git.fetchPullRequestHead(
              project.repoPath,
              prNumber,
              control ? null : branch,
            );
            const ref = control ? 'FETCH_HEAD' : `refs/heads/${branch}`;
            if (control) {
              const head = await gitExeca([
                '-C',
                project.repoPath,
                'rev-parse',
                '--verify',
                ref,
              ]);
              if (
                !control.expectedSha ||
                head.stdout.trim() !== control.expectedSha
              )
                throw new AppError('conflict', 'Pull request head changed.');
            }
            await this.deps.git.ensureCheckoutObjects(
              project.repoPath,
              control?.expectedSha ?? ref,
              onGitRepair,
            );
            control?.check();
            // PR execution stays pinned to the SHA confirmed by Desktop.
            if (control?.beforeCheckout && control.expectedSha) {
              await control.beforeCheckout(
                project.repoPath,
                control.expectedSha,
              );
              control.check();
            }
            await this.deps.git.addWorktree(
              project.repoPath,
              worktreePath,
              branch,
              control?.expectedSha ?? baseRef,
              Boolean(control),
            );
            createdManagedWorktree = true;
          }
        } else if (location === 'worktree' && !reuseManagedWorktree) {
          // Pick `-b` (create) vs plain checkout so we never clobber an existing branch.
          const createBranch = !(await this.deps.git.branchExists(
            project.repoPath,
            branch,
          ));
          if (control && !createBranch)
            throw new AppError('conflict', 'Branch already exists.');
          control?.check();
          await this.deps.git.ensureCheckoutObjects(
            project.repoPath,
            createBranch ? baseRef : `refs/heads/${branch}`,
            onGitRepair,
          );
          control?.check();
          const checkoutRef = control?.beforeCheckout
            ? await control.beforeCheckout(project.repoPath, baseRef)
            : baseRef;
          control?.check();
          await this.deps.git.addWorktree(
            project.repoPath,
            worktreePath,
            branch,
            checkoutRef,
            createBranch,
          );
          createdManagedWorktree = true;
        }

        // RECONCILED: port allocated pre-setup so PORT is in the setup env (phase doc §3.3 vs §3.4)
        const taken = live
          .map((w) => w.port)
          .filter((p): p is number => p != null);
        destination.refresh();
        port = await this.deps.ports.allocate({ taken });
        control?.check();
        if (
          control?.expectedSha &&
          (await this.deps.git.headInfo(worktreePath)).sha !==
            control.expectedSha
        )
          throw new AppError('conflict', 'Pull request checkout changed.');
        await this.assertCheckoutAvailable(worktreePath);
        control?.check();
        workspace = await this.deps.repos.workspaces.create({
          projectId: req.projectId,
          name,
          branch,
          baseBranch: baseRef,
          harness: req.harness ?? settings.agent.defaultHarness,
          status: 'idle',
          worktreePath,
          // INTEGRATION(phase-5): pendingPrompt composer prefill
          sourceKind: req.sourceKind ?? 'none',
          sourceRef: req.sourceRef ?? null,
          // Persist the PR number for a `pr` source (null for every other kind) so the
          // workspace links back to its pull request (migration 0007 `pr_number`).
          prNumber,
          port,
          location,
          jiraIssue: trustedJiraIssue,
        });
      } catch (error) {
        if (createdManagedWorktree) {
          try {
            await this.deps.git.removeWorktree(
              project.repoPath,
              worktreePath,
              true,
            );
          } catch {
            // Preserve the persistence error. A surviving exact-path worktree is safe
            // to adopt on the next create attempt via the recovery path above.
          }
        }
        throw error;
      }

      return await withSetupClaim(workspace.id, null, async () => {
        // Establish internal reservations before another entry point can observe the row.
        onPersistedBeforeEmit?.(workspace);
        // Emit AFTER the row commits/reservation, BEFORE setup runs (renderer renders the row now).
        this.deps.emit('workspace:created', { workspace });
        // The scoped create stream also needs the persisted row at this point so its
        // dialog can select the workspace and close without waiting for setup.
        onCreated?.(workspace);

        if (control?.skipSetup) return workspace;
        control?.check();
        const setupCmd = settings.scripts.setup;
        // Use a single PATH for dependency inspection, setup and snapshot validation.
        const needsProbe =
          location === 'worktree' &&
          settings.workspace?.reuseFolders.some(
            (folder) => folder.path === 'node_modules',
          );
        const settingsEnv =
          setupCmd || needsProbe
            ? await withLoginPath(settings.env)
            : settings.env;
        const reuseContext = {
          repoPath: project.repoPath,
          worktreePath,
          directoryName: project.directoryName,
          settings: { ...settings, env: settingsEnv },
          onLog: onSetupLog,
        };
        const reuse =
          location === 'worktree'
            ? await prepareFolderReuse(reuseContext)
            : { reused: [], dependencyKey: undefined };

        // Run the optional setup script with the allocated port in the env. A
        // non-zero exit flags the workspace for attention but does not throw.
        if (setupCmd !== undefined) {
          // Route setup env through the single `buildEnv` helper (shared with PTY + run
          // scripts) so PORT/APP_PORT/WORKSPACE_* are derived in exactly one place (§3.4).
          const env = buildEnv({
            port,
            worktreePath,
            name: workspace.name,
            settingsEnv,
          });
          control?.check();
          const { exitCode } = await this.deps.runSetup(
            setupCmd,
            {
              cwd: worktreePath,
              env: {
                ...env,
                HARNESS_REUSED_FOLDERS: JSON.stringify(reuse.reused),
              },
            },
            onSetupLog,
          );
          if (exitCode !== 0) {
            await this.setStatus(workspace.id, 'needs_attention');
          } else {
            await saveDependencySnapshot(reuseContext, reuse.dependencyKey);
          }
        }

        // Re-fetch so the returned DTO reflects any status downgrade above.
        return (
          (await this.deps.repos.workspaces.getById(workspace.id)) ?? workspace
        );
      });
    } finally {
      destination.release();
    }
  }

  // Check across projects as two registrations can resolve to the same directory.
  async assertCheckoutAvailable(path: string, owner?: string) {
    const rows = await this.deps.repos.workspaces.liveCheckouts();
    if (
      rows.some(
        (row) =>
          row.id !== owner &&
          row.worktree_path &&
          sameFilesystemPath(path, row.worktree_path),
      )
    )
      throw new AppError(
        'conflict',
        'Checkout already belongs to another live workspace.',
      );
  }

  /** Fetch a single workspace DTO by id, or `null` if it does not exist. */
  async get(id: string): Promise<Workspace | null> {
    return this.deps.repos.workspaces.getById(id);
  }

  /**
   * Change the review base and the live Git upstream as one user-visible operation.
   * The target must come from Git's branch allowlist; HEAD and worktree files never move.
   */
  async setBaseBranch(id: string, targetRef: string): Promise<Workspace> {
    const current = await this.deps.repos.workspaces.getById(id);
    if (current === null) {
      throw new AppError('not_found', `workspace not found: ${id}`);
    }
    if (current.worktreePath === null) {
      throw new AppError('conflict', 'workspace checkout is unavailable');
    }

    const branches = await this.deps.git.listBranches(current.worktreePath);
    if (!branches.includes(targetRef)) {
      throw new AppError('invalid_input', 'unknown target branch', {
        targetRef,
      });
    }

    const checkedOutBranch = await this.deps.git.currentBranch(
      current.worktreePath,
    );
    if (checkedOutBranch === 'HEAD') {
      throw new AppError(
        'conflict',
        'cannot change the base branch from detached HEAD',
      );
    }
    if (targetRef === checkedOutBranch) {
      throw new AppError(
        'invalid_input',
        'the target branch cannot be the checked-out branch',
      );
    }

    const previousUpstream = await this.deps.git.upstreamBranch(
      current.worktreePath,
    );
    await this.deps.git.setUpstreamBranch(current.worktreePath, targetRef);

    let updated: Workspace | null;
    try {
      updated = await this.deps.repos.workspaces.update(id, {
        baseBranch: targetRef,
      });
    } catch (error) {
      await this.restoreUpstream(current.worktreePath, previousUpstream);
      throw error;
    }
    if (updated === null) {
      await this.restoreUpstream(current.worktreePath, previousUpstream);
      throw new AppError('not_found', `workspace not found: ${id}`);
    }

    this.deps.emit('workspace:updated', { workspace: updated });
    return updated;
  }

  /** Best-effort compensation when persistence fails after Git config changed. */
  private async restoreUpstream(
    worktreePath: string,
    previousUpstream: string | null,
  ): Promise<void> {
    try {
      if (previousUpstream === null) {
        await this.deps.git.unsetUpstreamBranch(worktreePath);
      } else {
        await this.deps.git.setUpstreamBranch(worktreePath, previousUpstream);
      }
    } catch {
      // Preserve the persistence failure. The next successful selection repairs both.
    }
  }

  /** Update user-controlled metadata exposed by the workspace context menu. */
  async update(
    id: string,
    patch: {
      name?: string;
      renameBranch?: boolean;
      status?: Workspace['status'];
      isUnread?: boolean;
      isPinned?: boolean;
    },
  ): Promise<Workspace> {
    const current = await this.deps.repos.workspaces.getById(id);
    if (current === null) {
      throw new AppError('not_found', `workspace not found: ${id}`);
    }

    let name: string | undefined;
    if (patch.name !== undefined) {
      name = patch.name.trim();
      if (name.length === 0 || /[\p{Cc}\p{Cf}]/u.test(name)) {
        throw new AppError('invalid_input', 'workspace name is required');
      }
      const siblings = await this.deps.repos.workspaces.listByProject(
        current.projectId,
      );
      if (
        current.status !== 'archived' &&
        siblings.some(
          (workspace) =>
            workspace.id !== id &&
            workspace.status !== 'archived' &&
            workspace.name === name,
        )
      ) {
        throw new AppError(
          'conflict',
          `workspace name is already in use: ${name}`,
        );
      }
    }
    if (
      patch.renameBranch !== undefined &&
      typeof patch.renameBranch !== 'boolean'
    ) {
      throw new AppError('invalid_input', 'renameBranch must be a boolean');
    }

    if (
      patch.status !== undefined &&
      !['idle', 'working', 'needs_attention', 'running'].includes(patch.status)
    ) {
      throw new AppError(
        'invalid_input',
        'archived is not a user-settable workspace status',
      );
    }
    if (patch.isUnread !== undefined && typeof patch.isUnread !== 'boolean') {
      throw new AppError('invalid_input', 'isUnread must be a boolean');
    }
    if (patch.isPinned !== undefined && typeof patch.isPinned !== 'boolean') {
      throw new AppError('invalid_input', 'isPinned must be a boolean');
    }

    let branch: string | undefined;
    if (patch.renameBranch === true && name !== undefined) {
      branch = branchNameForWorkspaceName(current.branch, name);
      if (branch !== current.branch) {
        const project = await this.deps.repos.projects.getById(
          current.projectId,
        );
        if (project === null) {
          throw new AppError(
            'not_found',
            `project not found: ${current.projectId}`,
          );
        }
        if (await this.deps.git.branchExists(project.repoPath, branch)) {
          throw new AppError('conflict', `branch is already in use: ${branch}`);
        }
        await this.deps.git.renameBranch(
          project.repoPath,
          current.branch,
          branch,
        );
      }
    }

    await this.deps.repos.workspaces.update(id, {
      ...(name !== undefined ? { name } : {}),
      ...(branch !== undefined ? { branch } : {}),
      ...(patch.isUnread !== undefined ? { isUnread: patch.isUnread } : {}),
      ...(patch.isPinned !== undefined ? { isPinned: patch.isPinned } : {}),
    });
    if (patch.status !== undefined && patch.status !== current.status) {
      await this.setStatus(id, patch.status);
    }

    const updated = await this.deps.repos.workspaces.getById(id);
    if (updated === null) {
      throw new AppError('not_found', `workspace not found: ${id}`);
    }
    return updated;
  }

  /** Inspect dirty state and configured deletion behavior before archive confirmation. */
  async archivePreview(id: string): Promise<WorkspaceArchivePreview> {
    const ws = await this.deps.repos.workspaces.getById(id);
    if (ws === null) {
      throw new AppError('not_found', `workspace not found: ${id}`);
    }

    const project = await this.deps.repos.projects.getById(ws.projectId);
    const settings =
      project !== null && this.deps.settingsForProject
        ? await this.deps.settingsForProject(project)
        : this.deps.settings.get();
    const willDeleteWorktree =
      settings.git.deleteWorktreeOnArchive &&
      (ws.location ?? 'worktree') === 'worktree' &&
      ws.worktreePath !== null;
    if (ws.worktreePath === null || !existsSync(ws.worktreePath)) {
      return {
        hasUncommittedChanges: false,
        changedFileCount: 0,
        willDeleteWorktree,
      };
    }

    if (
      project !== null &&
      (ws.location ?? 'worktree') === 'worktree' &&
      !(await this.isRegisteredWorktree(project.repoPath, ws.worktreePath))
    ) {
      if (willDeleteWorktree) {
        assertAppManagedWorktreePath(project, ws.worktreePath);
      }
      const changedFileCount = await countDirectoryFiles(ws.worktreePath);
      return {
        hasUncommittedChanges: changedFileCount > 0,
        changedFileCount,
        willDeleteWorktree,
      };
    }

    let status: GitStatus;
    try {
      status = await this.deps.git.status(ws.worktreePath);
    } catch (error) {
      if (project === null || (ws.location ?? 'worktree') !== 'worktree') {
        throw error;
      }
      // A registered linked worktree can lose only its small `.git` pointer file
      // while its checkout remains. Git reconstructs that pointer safely, but some
      // versions still exit non-zero after doing so; the following status call is
      // the authoritative repair check.
      await this.deps.git
        .repairWorktrees(project.repoPath, [ws.worktreePath])
        .catch(() => {});
      status = await this.deps.git.status(ws.worktreePath);
    }
    return {
      hasUncommittedChanges: !status.clean,
      changedFileCount: status.files.length,
      willDeleteWorktree,
    };
  }

  /** List workspaces for a project (archived filtered out unless requested). */
  async list(
    projectId: string,
    includeArchived?: boolean,
  ): Promise<Workspace[]> {
    const all = await this.deps.repos.workspaces.listByProject(projectId);
    return includeArchived ? all : all.filter((w) => w.status !== 'archived');
  }

  /**
   * Archive a workspace (spec §5.1): run the optional archive script
   * (best-effort) → stop its process tree → optionally remove the managed git
   * worktree according to settings → set status `archived` (KEEPING the DB row) →
   * emit `workspace:archived` with the retained/null checkout path.
   *
   * Emits its OWN terminal event rather than routing through `setStatus`
   * (documented exception to README §6.4) so the renderer treats archival as a
   * distinct lifecycle transition. The force-remove happens ONLY after the stop
   * hook so no process is holding the worktree open (phase doc §8).
   */
  async archive(
    id: string,
    onProgress?: (event: WorkspaceArchiveEvent) => void,
    control?: {
      check: () => void;
      archiveScript?: string;
      deleteWorktree: boolean;
      beforeDelete: () => Promise<void>;
    },
  ): Promise<void> {
    const ws = await this.get(id);
    if (!ws) throw new AppError('not_found', 'Workspace not found.');
    return withSetupClaim(id, ws.worktreePath, () =>
      this.archiveClaimed(ws, onProgress, control),
    );
  }

  private async archiveClaimed(
    ws: Workspace,
    onProgress: Parameters<WorkspaceManager['archive']>[1],
    control: Parameters<WorkspaceManager['archive']>[2],
  ) {
    const id = ws.id;
    const project = await this.deps.repos.projects.getById(ws.projectId);
    const settings =
      project !== null && this.deps.settingsForProject
        ? await this.deps.settingsForProject(project)
        : this.deps.settings.get();
    const worktreeExists =
      ws.worktreePath !== null && existsSync(ws.worktreePath);
    if (control) {
      control.check();
      if (
        settings.scripts.archive !== control.archiveScript ||
        (settings.git.deleteWorktreeOnArchive &&
          ws.worktreePath !== null &&
          (ws.location ?? 'worktree') === 'worktree') !== control.deleteWorktree
      )
        throw new AppError('conflict', 'Archive settings changed.');
    }
    if (settings.scripts.archive !== undefined && worktreeExists) {
      onProgress?.({
        kind: 'phase',
        phase: 'script',
        message: 'Running archive script…',
      });
      try {
        await this.deps.runSetup(
          settings.scripts.archive,
          {
            cwd: ws.worktreePath!,
            env: settings.env,
          },
          (chunk) => onProgress?.({ kind: 'log', chunk }),
        );
      } catch {
        /* teardown best-effort */
      }
    }

    // INTEGRATION(phase-3): stop long-running processes BEFORE the force-remove.
    onProgress?.({
      kind: 'phase',
      phase: 'stopping',
      message: 'Stopping workspace processes…',
    });
    control?.check();
    await this.deps.stopWorkspaceProcesses(id);
    control?.check();

    const deleteWorktree =
      settings.git.deleteWorktreeOnArchive &&
      ws.worktreePath !== null &&
      (ws.location ?? 'worktree') === 'worktree';

    if (deleteWorktree && ws.worktreePath !== null && worktreeExists) {
      onProgress?.({
        kind: 'phase',
        phase: 'worktree',
        message: 'Removing managed worktree…',
      });
      if (project === null) {
        throw new AppError('not_found', `project not found: ${ws.projectId}`);
      }
      if (await this.isRegisteredWorktree(project.repoPath, ws.worktreePath)) {
        // Repair a missing linked-worktree `.git` pointer before asking Git to
        // perform its normal validated removal. Git may report a repair warning
        // with a non-zero exit after recreating the pointer; removal verifies it.
        await this.deps.git
          .repairWorktrees(project.repoPath, [ws.worktreePath])
          .catch(() => {});
        await control?.beforeDelete();
        await this.deps.git.removeWorktree(
          project.repoPath,
          ws.worktreePath,
          true,
        );
      } else {
        // Git may already have removed the worktree while ignored/generated files
        // kept its directory alive. Only clean those leftovers from an exact,
        // app-owned worktree child; never recurse through an arbitrary DB path.
        assertAppManagedWorktreePath(project, ws.worktreePath);
        await control?.beforeDelete();
        await rm(ws.worktreePath, { recursive: true, force: true });
      }
    }

    const archivedWorktreePath = deleteWorktree ? null : ws.worktreePath;
    // Keep the row and optionally retain its checkout for a fast, non-destructive restore.
    await this.deps.repos.workspaces.update(id, {
      worktreePath: archivedWorktreePath,
      status: 'archived',
      archivedAt: Date.now(),
    });

    // Emit AFTER the DB write commits.
    this.deps.emit('workspace:archived', {
      workspaceId: id,
      worktreePath: archivedWorktreePath,
    });
    onProgress?.({
      kind: 'phase',
      phase: 'complete',
      message: 'Workspace archived',
    });
  }

  /**
   * Restore an archived workspace (spec §5.1): reuse a preserved checkout or
   * re-add a deleted worktree from its existing branch, then set status to `idle`.
   *
   * If the branch no longer exists, degrade gracefully with a typed `AppError`
   * — checkpoint-based branch recreation is a Phase-4 capability.
   *
   * @returns the restored workspace DTO.
   */
  async restore(id: string): Promise<Workspace> {
    const ws = await this.deps.repos.workspaces.getById(id);
    if (ws === null) {
      throw new AppError('not_found', `workspace not found: ${id}`);
    }

    const project = await this.deps.repos.projects.getById(ws.projectId);
    if (project === null) {
      throw new AppError('not_found', `project not found: ${ws.projectId}`);
    }

    const target =
      ws.worktreePath ??
      (ws.location === 'project'
        ? project.repoPath
        : join(worktreesDir(project.directoryName), ws.name));
    return withSetupClaim(id, target, async () => {
      await this.assertCheckoutAvailable(target, id);
      return this.restoreClaimed(ws, project);
    });
  }

  private async restoreClaimed(ws: Workspace, project: StoredProject) {
    const id = ws.id;
    // Restoring makes the archived row live again. Reject a reused display name before
    // clearing archive metadata or touching a retained/recreated worktree.
    const liveSiblings = (
      await this.deps.repos.workspaces.listByProject(ws.projectId)
    ).filter(
      (workspace) => workspace.id !== id && workspace.status !== 'archived',
    );
    if (liveSiblings.some((workspace) => workspace.name === ws.name)) {
      throw new AppError(
        'conflict',
        `workspace name is already in use: ${ws.name}`,
      );
    }

    // When archive deletion is disabled, the checkout remains registered with Git.
    // Restoring only needs to reactivate the persisted workspace row.
    if (ws.worktreePath !== null) {
      await this.deps.repos.workspaces.update(id, { archivedAt: null });
      await this.setStatus(id, 'idle');
      return (await this.deps.repos.workspaces.getById(id)) ?? ws;
    }

    if ((ws.location ?? 'worktree') === 'project') {
      if (liveSiblings.some((workspace) => workspace.location === 'project')) {
        throw new AppError(
          'conflict',
          'the project checkout is already used by another workspace',
        );
      }
      const branch = await this.deps.git.currentBranch(project.repoPath);
      if (branch === 'HEAD') {
        throw new AppError(
          'conflict',
          'the project checkout is detached; check out a branch before restoring it',
        );
      }
      await this.deps.repos.workspaces.update(id, {
        branch,
        worktreePath: project.repoPath,
        archivedAt: null,
      });
      await this.setStatus(id, 'idle');
      return (await this.deps.repos.workspaces.getById(id)) ?? ws;
    }

    const worktreePath = join(worktreesDir(project.directoryName), ws.name);
    const exists = await this.deps.git.branchExists(
      project.repoPath,
      ws.branch,
    );
    if (exists) {
      // Checkout the existing branch — no `-b`, no clobber.
      await this.deps.git.addWorktree(
        project.repoPath,
        worktreePath,
        ws.branch,
        ws.baseBranch,
        false,
      );
    } else {
      // INTEGRATION(phase-4): recreate the branch from the last checkpoint ref
      throw new AppError(
        'git',
        `cannot restore workspace: branch "${ws.branch}" no longer exists and checkpoint-based recreation is unavailable until Phase 4`,
        { workspaceId: id },
      );
    }

    // Re-attach the worktree path + clear the archive stamp before flipping status.
    await this.deps.repos.workspaces.update(id, {
      worktreePath,
      archivedAt: null,
    });

    // Route the terminal state change through the sole status emitter.
    const settings = this.deps.settingsForProject
      ? await this.deps.settingsForProject(project)
      : this.deps.settings.get();
    let restoredStatus: Workspace['status'] = 'idle';
    if ((settings.workspace?.reuseFolders.length ?? 0) > 0) {
      const settingsEnv = await withLoginPath(settings.env);
      const context = {
        repoPath: project.repoPath,
        worktreePath,
        directoryName: project.directoryName,
        settings: { ...settings, env: settingsEnv },
      };
      const reuse = await prepareFolderReuse(context);
      if (settings.scripts.setup) {
        try {
          const { exitCode } = await this.deps.runSetup(
            settings.scripts.setup,
            {
              cwd: worktreePath,
              env: {
                ...buildEnv({
                  worktreePath,
                  name: ws.name,
                  port: ws.port ?? undefined,
                  settingsEnv,
                }),
                HARNESS_REUSED_FOLDERS: JSON.stringify(reuse.reused),
              },
            },
          );
          if (exitCode !== 0) restoredStatus = 'needs_attention';
          else await saveDependencySnapshot(context, reuse.dependencyKey);
        } catch {
          restoredStatus = 'needs_attention';
        }
      }
    }
    await this.setStatus(id, restoredStatus);

    return (await this.deps.repos.workspaces.getById(id)) ?? ws;
  }

  /**
   * The ONLY path that transitions a workspace's base status and emits
   * `workspace:status` (README §6.4). Persists the new status, THEN emits the
   * broadcast event (post-commit). Driven by Phase 2 (turn lifecycle), Phase 3
   * (run overlay), and Phase 5 (failing checks), plus `restore` here.
   */
  async setStatus(id: string, status: Workspace['status']): Promise<void> {
    await this.deps.repos.workspaces.setStatus(id, status);
    // Emit AFTER the write commits.
    this.deps.emit('workspace:status', { workspaceId: id, status });
  }
}
