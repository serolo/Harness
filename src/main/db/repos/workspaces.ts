// Workspaces repository — typed CRUD over the `workspaces` table, returning the
// shared `Workspace` DTO (src/shared/models.ts). IDs are UUIDv7; timestamps are
// epoch-millis. Nullable DDL columns (worktreePath, sourceKind, sourceRef, port,
// archivedAt) round-trip as `x | null`. The row↔DTO mapping is explicit
// (`rowToWorkspace`) so schema drift surfaces here.

import { AppError } from '@shared/errors';
import { v7 as uuidv7 } from 'uuid';
import type {
  Workspace,
  WorkspaceLocation,
  WorkspaceSourceKind,
  WorkspaceStatus,
} from '@shared/models';
import type { HarnessId } from '@shared/harness';
import type { WorkspaceJiraIssue } from '@shared/jira';
import type { AppDatabase } from '../index';
import type { WorkspacesTable } from '../schema';

/**
 * Fields a caller supplies to create a workspace. `id`, `createdAt` are generated;
 * `archivedAt` starts null. Nullable inputs default to null when omitted.
 */
export interface CreateWorkspaceInput {
  projectId: string;
  name: string;
  branch: string;
  baseBranch: string;
  harness: HarnessId;
  status: WorkspaceStatus;
  worktreePath?: string | null;
  sourceKind?: WorkspaceSourceKind | null;
  sourceRef?: string | null;
  port?: number | null;
  prNumber?: number | null;
  location?: WorkspaceLocation;
  isUnread?: boolean;
  isPinned?: boolean;
  jiraIssue?: WorkspaceJiraIssue | null;
}

/**
 * Partial mutable fields for `update`. `id`, `projectId`, `createdAt` are immutable;
 * status has its own focused `setStatus` but is also updatable here.
 */
export interface UpdateWorkspaceInput {
  name?: string;
  branch?: string;
  baseBranch?: string;
  worktreePath?: string | null;
  status?: WorkspaceStatus;
  sourceKind?: WorkspaceSourceKind | null;
  sourceRef?: string | null;
  harness?: HarnessId;
  port?: number | null;
  archivedAt?: number | null;
  prNumber?: number | null;
  location?: WorkspaceLocation;
  isUnread?: boolean;
  isPinned?: boolean;
  jiraIssue?: WorkspaceJiraIssue | null;
}

/** Map a DB row to the shared `Workspace` DTO (snake_case → camelCase). */
function rowToWorkspace(row: WorkspacesTable): Workspace {
  const jiraIssue =
    row.jira_site !== null &&
    row.jira_issue_key !== null &&
    row.jira_issue_title !== null &&
    row.jira_issue_status !== null &&
    row.jira_attached_at !== null &&
    row.jira_refreshed_at !== null
      ? {
          site: row.jira_site,
          key: row.jira_issue_key,
          title: row.jira_issue_title,
          status: row.jira_issue_status,
          url: `${row.jira_site}/browse/${row.jira_issue_key}`,
          attachedAt: row.jira_attached_at,
          refreshedAt: row.jira_refreshed_at,
        }
      : null;
  return {
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    branch: row.branch,
    baseBranch: row.base_branch,
    worktreePath: row.worktree_path,
    status: row.status,
    sourceKind: row.source_kind,
    sourceRef: row.source_ref,
    harness: row.harness,
    port: row.port,
    createdAt: row.created_at,
    archivedAt: row.archived_at,
    prNumber: row.pr_number,
    location: row.location,
    isUnread: row.is_unread === 1,
    isPinned: row.is_pinned === 1,
    jiraIssue,
  };
}

/**
 * Repository for the `workspaces` table. Constructed with the shared `AppDatabase`
 * handle and held on `AppContext`.
 */
export class WorkspacesRepo {
  constructor(private readonly db: AppDatabase) {}

  /** Insert a new workspace and return the created DTO. */
  async create(input: CreateWorkspaceInput): Promise<Workspace> {
    const row: WorkspacesTable = {
      id: uuidv7(),
      project_id: input.projectId,
      name: input.name,
      branch: input.branch,
      base_branch: input.baseBranch,
      worktree_path: input.worktreePath ?? null,
      status: input.status,
      source_kind: input.sourceKind ?? null,
      source_ref: input.sourceRef ?? null,
      harness: input.harness,
      port: input.port ?? null,
      pr_number: input.prNumber ?? null, // migration 0007 — set when a PR is opened (or seeded from a PR source)
      location: input.location ?? 'worktree',
      is_unread: input.isUnread ? 1 : 0,
      is_pinned: input.isPinned ? 1 : 0,
      jira_site: input.jiraIssue?.site ?? null,
      jira_issue_key: input.jiraIssue?.key ?? null,
      jira_issue_title: input.jiraIssue?.title ?? null,
      jira_issue_status: input.jiraIssue?.status ?? null,
      jira_attached_at: input.jiraIssue?.attachedAt ?? null,
      jira_refreshed_at: input.jiraIssue?.refreshedAt ?? null,
      created_at: Date.now(),
      archived_at: null,
    };

    await this.db.insertInto('workspaces').values(row).execute();
    return rowToWorkspace(row);
  }

  /** Fetch a workspace by id, or `null` if none exists. */
  async getById(id: string): Promise<Workspace | null> {
    const row = await this.db
      .selectFrom('workspaces')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    return row ? rowToWorkspace(row) : null;
  }

  /** List all workspaces for a project, newest first. */
  async listByProject(projectId: string): Promise<Workspace[]> {
    const rows = await this.db
      .selectFrom('workspaces')
      .selectAll()
      .where('project_id', '=', projectId)
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .execute();
    return rows.map(rowToWorkspace);
  }

  /**
   * Transition a workspace's status (spec §5.1 status machine). Returns the updated
   * DTO, or `null` if no row matched. Status transitions are otherwise owned by
   * `WorkspaceManager.setStatus()` (README §6.4); this is the persistence primitive.
   */
  async setStatus(
    id: string,
    status: WorkspaceStatus,
  ): Promise<Workspace | null> {
    await this.db
      .updateTable('workspaces')
      .set({ status })
      .where('id', '=', id)
      .execute();
    return this.getById(id);
  }

  /**
   * Apply a partial update to a workspace. Only the provided fields are written
   * (camelCase → snake_case). Returns the updated DTO, or `null` if no row matched.
   */
  async update(
    id: string,
    patch: UpdateWorkspaceInput,
    expected?: Workspace,
  ): Promise<Workspace | null> {
    // Build the column set explicitly so we only touch provided fields and keep the
    // camelCase→snake_case mapping in one place.
    const set: Partial<WorkspacesTable> = {};
    if (patch.name !== undefined) set.name = patch.name;
    if (patch.branch !== undefined) set.branch = patch.branch;
    if (patch.baseBranch !== undefined) set.base_branch = patch.baseBranch;
    if (patch.worktreePath !== undefined)
      set.worktree_path = patch.worktreePath;
    if (patch.status !== undefined) set.status = patch.status;
    if (patch.sourceKind !== undefined) set.source_kind = patch.sourceKind;
    if (patch.sourceRef !== undefined) set.source_ref = patch.sourceRef;
    if (patch.harness !== undefined) set.harness = patch.harness;
    if (patch.port !== undefined) set.port = patch.port;
    if (patch.archivedAt !== undefined) set.archived_at = patch.archivedAt;
    if (patch.prNumber !== undefined) set.pr_number = patch.prNumber;
    if (patch.location !== undefined) set.location = patch.location;
    if (patch.isUnread !== undefined) set.is_unread = patch.isUnread ? 1 : 0;
    if (patch.isPinned !== undefined) set.is_pinned = patch.isPinned ? 1 : 0;
    if (patch.jiraIssue !== undefined) {
      set.jira_site = patch.jiraIssue?.site ?? null;
      set.jira_issue_key = patch.jiraIssue?.key ?? null;
      set.jira_issue_title = patch.jiraIssue?.title ?? null;
      set.jira_issue_status = patch.jiraIssue?.status ?? null;
      set.jira_attached_at = patch.jiraIssue?.attachedAt ?? null;
      set.jira_refreshed_at = patch.jiraIssue?.refreshedAt ?? null;
    }

    // Nothing to change → return the current row unmodified.
    if (Object.keys(set).length === 0) {
      return this.getById(id);
    }

    let query = this.db.updateTable('workspaces').set(set).where('id', '=', id);
    if (expected) {
      if (!expected.location || !expected.worktreePath)
        throw new AppError('conflict', 'Checkout unavailable.');
      query = query
        .where('project_id', '=', expected.projectId)
        .where('worktree_path', '=', expected.worktreePath)
        .where('location', '=', expected.location)
        .where('branch', '=', expected.branch)
        .where('name', '=', expected.name)
        .where('status', '=', 'idle')
        .where('archived_at', 'is', null);
    }
    const result = await query.executeTakeFirst();
    if (expected && result.numUpdatedRows !== 1n)
      throw new AppError('conflict', 'Archive target changed.');
    return this.getById(id);
  }
}
