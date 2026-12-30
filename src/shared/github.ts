// FROZEN CONTRACT (src/shared/** is append-only for later phases — README §5.2).
// Phase 5 GitHub DTOs — the cross-boundary shapes for the GitHub integration:
// device-flow connect, account listing, PRs, issues, and review threads (spec §5.6
// / §6). Import-safe from both main and renderer: types only, no `electron`, no
// Node-only (`fs`/`path`/…), no DOM-only imports.
//
// These mirror the naming of the Phase-0 `src/main/integrations` stub
// (`Integration` / `PullRequest` / `CheckRun`) but stay self-contained — the
// renderer cannot import from `src/main/*`, so the boundary shapes live here.

/** A connected GitHub account, as surfaced to the renderer (`github:accounts`). */
export interface GithubAccount {
  /** The `integrations` row id (used to `github:disconnect`). */
  id: string;
  /** The GitHub login handle. */
  login: string;
  kind: 'github';
}

/** Local GitHub CLI authentication state. Never carries a token. */
export interface GithubCliAuthStatus {
  /** Whether the `gh` executable was found. */
  available: boolean;
  /** Whether `gh auth status` reports an authenticated github.com account. */
  authenticated: boolean;
  /** Best-effort account login parsed from gh output. */
  login?: string;
  /** Human-readable status/error text, token-free. */
  message?: string;
}

/** Merge strategy for `pr:merge` (spec §5.6). */
export type MergeMethod = 'merge' | 'squash' | 'rebase';

/**
 * A pull request summary for the PR/Checks panels (spec §5.5–5.6). Aligns with the
 * main-side `PullRequest` stub, plus an optional GitHub `state` (open/closed/merged).
 */
export interface PrSummary {
  number: number;
  url: string;
  title: string;
  draft: boolean;
  /** GitHub mergeable state (clean/dirty/blocked/unknown/…). */
  mergeableState: string;
  /** GitHub PR state (open/closed/merged), when known. */
  state?: string;
  /** Active GitHub merge-queue entry state, when the PR is currently queued. */
  mergeQueueState?: string;
  /** GitHub login that opened the pull request, when available. */
  author?: string;
  /** ISO-8601 last-updated timestamp from GitHub. */
  updatedAt?: string;
}

/** A row in the project's PR list (`github:listPrs`). */
export interface PrListItem {
  number: number;
  title: string;
  url: string;
  author?: string;
  /** ISO-8601 last-updated timestamp. */
  updatedAt?: string;
}

/** A row in the project's issue list (`github:listIssues`). */
export interface IssueListItem {
  number: number;
  title: string;
  url: string;
  /** GitHub issue state (open/closed), when known. */
  state?: string;
  /** ISO-8601 last-updated timestamp. */
  updatedAt?: string;
}

/** A GitHub review thread with its comments (spec §5.5 review-thread signal). */
export interface ReviewThread {
  id: string;
  /** File the thread is anchored to, if line-anchored. */
  path?: string;
  /** Line the thread is anchored to, if line-anchored. */
  line?: number;
  resolved: boolean;
  comments: { author: string; body: string }[];
}

/**
 * Frames streamed over the `github:connect` device-flow stream, discriminated by
 * `kind`. The leading `device_code` frame carries the user code + verification URI
 * to display; `pending`/`slow_down` frames report poll progress; the stream ends
 * with either `connected` (carrying the linked account) or `error`.
 */
export type ConnectStatus =
  | {
      kind: 'device_code';
      userCode: string;
      verificationUri: string;
      /** Seconds until the device code expires. */
      expiresIn: number;
      /** Seconds to wait between polls. */
      interval: number;
    }
  | { kind: 'pending' }
  | { kind: 'slow_down' }
  | { kind: 'connected'; account: GithubAccount }
  | { kind: 'error'; message: string };

// --- GitHub pull-request workspace (APPEND-ONLY) ----------------------------------------

/** A GitHub identity safe to render in the PR workspace. Never carries account secrets. */
export interface PrActor {
  login: string;
  avatarUrl?: string;
  url?: string;
  /** True when this actor is the authenticated GitHub viewer. */
  viewer: boolean;
}

/** Review states normalized from GitHub REST/GraphQL spellings. */
export type PrReviewState =
  'approved' | 'changes_requested' | 'commented' | 'pending' | 'dismissed';

/** Explicit review submission actions accepted from the renderer. */
export type PrReviewAction = 'comment' | 'approve' | 'request_changes';

/** A submitted or pending pull-request review. */
export interface PrReviewSummary {
  id: string;
  author: PrActor | null;
  state: PrReviewState;
  body: string;
  submittedAt?: string;
  url?: string;
}

/** The minimal identity accepted when requesting or removing a reviewer. */
export type PrReviewerSelection =
  { kind: 'user'; login: string } | { kind: 'team'; slug: string };

/** One user or team currently requested to review the pull request. */
export type PrRequestedReviewer =
  | {
      kind: 'user';
      login: string;
      avatarUrl?: string;
      url?: string;
    }
  | {
      kind: 'team';
      slug: string;
      name: string;
      avatarUrl?: string;
      url?: string;
    };

/** A bounded repository collaborator/team search result for reviewer assignment. */
export type PrReviewerCandidate =
  | {
      kind: 'user';
      login: string;
      displayName?: string;
      avatarUrl?: string;
      url?: string;
    }
  | {
      kind: 'team';
      slug: string;
      name: string;
      avatarUrl?: string;
      url?: string;
    };

/** A single comment within a line/file review thread. */
export interface PrThreadComment {
  id: string;
  author: PrActor | null;
  body: string;
  createdAt: string;
  updatedAt?: string;
  url?: string;
  viewerDidAuthor: boolean;
  /** Review submission that created this inline thread, when GitHub provides it. */
  reviewId?: string;
  /** Bounded unified-diff context GitHub returns for this inline comment. */
  diffHunk?: string;
}

/** A review thread with stable comment identities and viewer capabilities. */
export interface PrReviewThreadDetail {
  id: string;
  path?: string;
  line?: number;
  side?: 'left' | 'right';
  resolved: boolean;
  viewerCanReply: boolean;
  viewerCanResolve: boolean;
  comments: PrThreadComment[];
}

/** A top-level PR conversation comment. */
export interface PrCommentActivity {
  kind: 'comment';
  id: string;
  author: PrActor | null;
  body: string;
  createdAt: string;
  updatedAt?: string;
  url?: string;
  viewerDidAuthor: boolean;
}

/** A review submission in the PR activity stream. */
export interface PrReviewActivity {
  kind: 'review';
  id: string;
  author: PrActor | null;
  body: string;
  state: PrReviewState;
  createdAt: string;
  url?: string;
}

/** A commit observed in the PR activity stream. */
export interface PrCommitActivity {
  kind: 'commit';
  id: string;
  oid: string;
  abbreviatedOid: string;
  messageHeadline: string;
  authoredAt: string;
  author: PrActor | null;
}

/** State transitions and reviewer-request changes rendered in the PR activity stream. */
export interface PrEventActivity {
  kind: 'event';
  id: string;
  event:
    | 'closed'
    | 'reopened'
    | 'merged'
    | 'ready_for_review'
    | 'converted_to_draft'
    | 'review_requested'
    | 'review_request_removed'
    | 'added_to_merge_queue'
    | 'removed_from_merge_queue';
  actor: PrActor | null;
  createdAt: string;
  reviewer?: PrReviewerSelection;
}

/** Closed union of activity rows supported by the Harness PR timeline. */
export type PrActivityItem =
  PrCommentActivity | PrReviewActivity | PrCommitActivity | PrEventActivity;

/** One cursor-bounded page of PR activity. */
export interface PrActivityPage {
  items: PrActivityItem[];
  hasNextPage: boolean;
  nextCursor: string | null;
}

/** One GitHub check/status row displayed in the PR readiness summary. */
export interface PrCheckRun {
  id: string;
  name: string;
  status: 'queued' | 'in_progress' | 'completed';
  conclusion: string | null;
  detailsUrl?: string;
  required: boolean;
}

/** Aggregate check counts and their bounded detail rows. */
export interface PrChecksSummary {
  state: 'success' | 'pending' | 'failure' | 'neutral';
  total: number;
  successful: number;
  pending: number;
  failed: number;
  skipped: number;
  checks: PrCheckRun[];
}

/** Repository- and viewer-specific actions currently allowed for the pull request. */
export interface PrWorkspaceCapabilities {
  canComment: boolean;
  canReview: boolean;
  canRequestReviewers: boolean;
  canResolveThreads: boolean;
  canClose: boolean;
  canReopen: boolean;
  canMerge: boolean;
  canManageMergeQueue: boolean;
}

/** Merge-queue availability and current state for this pull request. */
export interface PrMergeQueueStatus {
  supported: boolean;
  eligible: boolean;
  state?: string;
}

/** Rich PR header data not present in the frozen {@link PrSummary}. */
export interface PrWorkspaceHeader {
  summary: PrSummary;
  author: PrActor | null;
  body: string;
  baseBranch: string;
  headBranch: string;
  createdAt: string;
}

/** A recoverable section failure that does not invalidate the rest of the snapshot. */
export interface PrWorkspaceWarning {
  section: 'activity' | 'checks' | 'reviews' | 'reviewers' | 'merge_queue';
  code: 'permission' | 'rate_limit' | 'unavailable';
  message: string;
}

/** Authoritative, live GitHub state for the right-panel pull-request workspace. */
export interface PullRequestWorkspaceSnapshot {
  workspaceId: string;
  viewer: PrActor;
  pullRequest: PrWorkspaceHeader;
  activity: PrActivityPage;
  threads: PrReviewThreadDetail[];
  reviews: PrReviewSummary[];
  requestedReviewers: PrRequestedReviewer[];
  checks: PrChecksSummary;
  capabilities: PrWorkspaceCapabilities;
  mergeQueue: PrMergeQueueStatus;
  warnings: PrWorkspaceWarning[];
  /** Epoch milliseconds when main assembled this snapshot. */
  fetchedAt: number;
  /** Optional GitHub sidebar metadata; absent when the API cannot provide it. */
  sidebar?: PrWorkspaceSidebar;
}

/** GitHub issue metadata displayed in the PR workspace sidebar. */
export interface PrWorkspaceSidebar {
  assignees: PrActor[];
  labels: Array<{ name: string; color: string }>;
  milestone?: { title: string; url?: string };
  participants: PrActor[];
}

/** One cursor-bounded reviewer search page. */
export interface PrReviewerCandidatePage {
  items: PrReviewerCandidate[];
  hasNextPage: boolean;
  nextCursor: string | null;
}

/** Result returned after a PR mutation and its authoritative refresh. */
export interface PrMutationResult {
  snapshot: PullRequestWorkspaceSnapshot;
  message?: string;
}
