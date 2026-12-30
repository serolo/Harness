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

/** Formatting marks retained from a bounded Atlassian Document Format document. */
export type JiraRichTextMark =
  | { type: 'strong' | 'em' | 'strike' | 'underline' | 'code' }
  | { type: 'link'; href: string };

/**
 * Safe, normalized rich-text nodes returned by main.
 *
 * This is deliberately smaller than raw ADF: unknown attributes, embedded media,
 * account identifiers, and arbitrary extension payloads never cross IPC.
 */
export type JiraRichTextNode =
  | {
      type:
        | 'doc'
        | 'paragraph'
        | 'blockquote'
        | 'bulletList'
        | 'listItem'
        | 'table'
        | 'tableRow'
        | 'tableCell'
        | 'tableHeader';
      content: JiraRichTextNode[];
    }
  | {
      type: 'orderedList';
      content: JiraRichTextNode[];
      order?: number;
    }
  | {
      type: 'heading';
      level: 1 | 2 | 3 | 4 | 5 | 6;
      content: JiraRichTextNode[];
    }
  | { type: 'text'; text: string; marks?: JiraRichTextMark[] }
  | { type: 'hardBreak' | 'rule' }
  | { type: 'codeBlock'; text: string }
  | { type: 'status'; text: string }
  | { type: 'inlineCard'; text: string; href?: string }
  | { type: 'unsupported'; text?: string };

/** Root document for a bounded, normalized Jira rich-text value. */
export interface JiraRichTextDocument {
  type: 'doc';
  content: JiraRichTextNode[];
}

/** Display-only identity; account IDs, emails, self URLs, and avatars are omitted. */
export interface JiraPerson {
  displayName: string;
}

/** Safe reference to a related Jira work item. */
export interface JiraIssueReference {
  key: string;
  title?: string;
}

/** Normalized values supported by repository-configured Jira fields. */
export type JiraFieldValue =
  | { type: 'text'; text: string }
  | { type: 'richText'; document: JiraRichTextDocument }
  | { type: 'person'; person: JiraPerson }
  | { type: 'people'; people: JiraPerson[] }
  | { type: 'tags'; values: string[] }
  | { type: 'number'; value: number }
  | { type: 'date'; value: string }
  | { type: 'url'; label: string; href: string }
  | { type: 'option'; label: string }
  | { type: 'unavailable'; label: string };

/** One non-empty custom field, already labelled and placed by repository settings. */
export interface JiraDetailField {
  fieldId: string;
  label: string;
  section: 'key-details' | 'details';
  value: JiraFieldValue;
}

/** A bounded Jira comment with display-only author metadata. */
export interface JiraComment {
  id: string;
  author: JiraPerson;
  body: JiraRichTextDocument;
  createdAt: string;
  updatedAt: string;
  edited: boolean;
  visibility?: string;
}

/** Latest bounded comment page returned by ACLI. */
export interface JiraCommentPage {
  comments: JiraComment[];
  total: number;
  truncated: boolean;
}

/**
 * Ephemeral issue detail used by the workspace Jira tab.
 * Rich content is fetched on demand and is never part of the persisted workspace cache.
 */
export interface JiraIssueDetails extends JiraIssueSummary {
  issueType: string;
  priority?: string;
  assignee?: JiraPerson;
  reporter?: JiraPerson;
  labels: string[];
  parent?: JiraIssueReference;
  createdAt: string;
  updatedAt: string;
  description?: JiraRichTextDocument;
  environment?: JiraRichTextDocument;
  customFields: JiraDetailField[];
  comments: JiraCommentPage;
}
