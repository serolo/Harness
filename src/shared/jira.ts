// Jira Cloud DTOs crossing the typed IPC boundary. Authentication stays in the
// official Atlassian CLI (`acli`); these shapes never contain credentials.

/** Token-free status for the locally installed Atlassian CLI. */
export interface JiraCliStatus {
  available: boolean;
  authenticated: boolean;
  site?: string;
  email?: string;
  version?: string;
  message?: string;
}

/** Bounded work-item metadata returned by Jira search/view operations. */
export interface JiraIssueSummary {
  key: string;
  title: string;
  status: string;
  site: string;
  url: string;
}

/** The persisted primary Jira association cached on one workspace. */
export interface WorkspaceJiraIssue extends JiraIssueSummary {
  attachedAt: number;
  refreshedAt: number;
}
