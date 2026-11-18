import { AppError } from '@shared/errors';
import type {
  JiraIssueDetails,
  JiraIssueSummary,
  WorkspaceJiraIssue,
} from '@shared/jira';
import type { Workspace } from '@shared/models';
import type { JiraCustomFieldRule } from '@shared/settings';
import type { WorkspacesRepo } from '../../db/repos/workspaces';
import {
  commentOnJiraIssue,
  getJiraIssue,
  getJiraIssueDetails,
  jiraCliLogout,
  jiraCliStatus,
  listJiraIssues,
  transitionJiraIssue,
} from './cli';

export interface JiraCliServiceDeps {
  workspaces: WorkspacesRepo;
  now?: () => number;
}

/** Workspace-aware Jira operations backed exclusively by the official ACLI. */
export class JiraCliService {
  private readonly now: () => number;

  constructor(private readonly deps: JiraCliServiceDeps) {
    this.now = deps.now ?? Date.now;
  }

  status = jiraCliStatus;
  logout = jiraCliLogout;
  listIssues = listJiraIssues;
  getIssue = getJiraIssue;

  async attach(workspaceId: string, issueKeyOrUrl: string): Promise<Workspace> {
    await this.workspace(workspaceId);
    const issue = await this.getIssue(issueKeyOrUrl);
    const now = this.now();
    const updated = await this.deps.workspaces.update(workspaceId, {
      jiraIssue: { ...issue, attachedAt: now, refreshedAt: now },
    });
    if (!updated) throw new AppError('not_found', 'workspace not found');
    return updated;
  }

  async detach(workspaceId: string): Promise<Workspace> {
    await this.workspace(workspaceId);
    const updated = await this.deps.workspaces.update(workspaceId, {
      jiraIssue: null,
    });
    if (!updated) throw new AppError('not_found', 'workspace not found');
    return updated;
  }

  async refresh(workspaceId: string): Promise<Workspace> {
    const workspace = await this.workspace(workspaceId);
    const associated = this.association(workspace);
    const status = await this.status();
    if (!status.authenticated || status.site !== associated.site) {
      throw new AppError(
        'integration',
        'Switch Atlassian CLI back to the Jira site attached to this workspace',
      );
    }
    const issue = await this.getIssue(associated.key);
    const updated = await this.deps.workspaces.update(workspaceId, {
      jiraIssue: {
        ...issue,
        attachedAt: associated.attachedAt,
        refreshedAt: this.now(),
      },
    });
    if (!updated) throw new AppError('not_found', 'workspace not found');
    return updated;
  }

  /** Load rich Jira data without adding issue content to workspace persistence. */
  async details(
    workspaceId: string,
    customFields: readonly JiraCustomFieldRule[],
  ): Promise<JiraIssueDetails> {
    const workspace = await this.workspace(workspaceId);
    const associated = this.association(workspace);
    // The CLI boundary re-checks this persisted site immediately before issuing
    // both read commands, closing the site-switch window between service checks.
    return getJiraIssueDetails(associated.key, customFields, associated.site);
  }

  async comment(workspaceId: string, body: string): Promise<Workspace> {
    const workspace = await this.workspace(workspaceId);
    const associated = await this.assertActiveSite(workspace);
    await commentOnJiraIssue(associated.key, body);
    return this.refresh(workspaceId);
  }

  async transition(
    workspaceId: string,
    targetStatus: string,
  ): Promise<Workspace> {
    const workspace = await this.workspace(workspaceId);
    const associated = await this.assertActiveSite(workspace);
    await transitionJiraIssue(associated.key, targetStatus);
    return this.refresh(workspaceId);
  }

  async issueForTurn(workspace: Workspace): Promise<WorkspaceJiraIssue | null> {
    const associated = workspace.jiraIssue ?? null;
    if (!associated) return null;
    if (this.now() - associated.refreshedAt <= 60_000) return associated;
    try {
      return (await this.refresh(workspace.id)).jiraIssue ?? associated;
    } catch {
      return associated;
    }
  }

  /** Build the trusted persisted association used by create-from-Jira. */
  associationForCreate(issue: JiraIssueSummary): WorkspaceJiraIssue {
    const now = this.now();
    return { ...issue, attachedAt: now, refreshedAt: now };
  }

  private async workspace(workspaceId: string): Promise<Workspace> {
    const workspace = await this.deps.workspaces.getById(workspaceId);
    if (!workspace) throw new AppError('not_found', 'workspace not found');
    return workspace;
  }

  private association(workspace: Workspace): WorkspaceJiraIssue {
    if (!workspace.jiraIssue) {
      throw new AppError(
        'conflict',
        'workspace has no Jira work item attached',
      );
    }
    return workspace.jiraIssue;
  }

  private async assertActiveSite(
    workspace: Workspace,
  ): Promise<WorkspaceJiraIssue> {
    const associated = this.association(workspace);
    const status = await this.status();
    if (!status.authenticated || status.site !== associated.site) {
      throw new AppError(
        'integration',
        'Switch Atlassian CLI back to the Jira site attached to this workspace',
      );
    }
    return associated;
  }
}
