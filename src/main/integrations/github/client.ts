// GithubClient — the thin, injectable wrapper around an authed Octokit that the
// GitHub integration (spec §5.5–5.6 / §6) uses for PRs, check-runs, statuses,
// deployments, and review threads. REST goes through `octokit.request(...)`;
// review threads + their resolution go through `octokit.graphql(...)`.
//
// Design constraints (see root CLAUDE.md + .claude/rules/{security,architecture}.md):
//   - Heightened-scrutiny path (network egress). We NEVER log tokens or auth headers;
//     error messages carry only the HTTP status + Octokit's own message, never headers
//     or request bodies (which could contain credentials).
//   - Fully injectable: the authed Octokit is a constructor argument (produced by
//     `IntegrationService.github()` — Task 4), so tests fake `octokit.request` /
//     `octokit.graphql` directly — no live network, no `nock`. `sleep`/`now` are also
//     injectable so rate-limit/backoff paths are deterministic under test.
//   - Conditional caching: cacheable GETs send `if-none-match` with the stored ETag and
//     treat Octokit's 304 (surfaced as an error with `status === 304`) as a cache HIT.
//   - Rate limits: `x-ratelimit-remaining`/`-reset` drive a bounded wait; secondary
//     (abuse) 403/429 responses trigger a bounded exponential backoff + retry.

import { type Octokit } from '@octokit/rest';
import { AppError } from '../../error';
import type {
  IssueListItem,
  MergeMethod,
  PrActivityItem,
  PrActivityPage,
  PrActor,
  PrCheckRun,
  PrListItem,
  PrRequestedReviewer,
  PrReviewerCandidate,
  PrReviewerCandidatePage,
  PrReviewerSelection,
  PrReviewAction,
  PrReviewState,
  PrReviewSummary,
  PrReviewThreadDetail,
  PrSummary,
  PullRequestWorkspaceSnapshot,
  ReviewThread,
} from '@shared/github';
import { logger } from '../../logging';

/** Upper bound on any single rate-limit / backoff sleep, so we never hang for long. */
const MAX_BACKOFF_MS = 60_000;
/** Base unit for the secondary-rate exponential backoff. */
const BASE_BACKOFF_MS = 1_000;
/** How many times to retry a secondary (abuse) rate-limit response before giving up. */
const SECONDARY_RATE_MAX_RETRIES = 3;
/** Network payload bound for timeline, thread, review, and candidate connections. */
const PR_WORKSPACE_PAGE_SIZE = 50;

/**
 * Minimal structural view of an Octokit REST response. We deliberately do NOT couple to
 * Octokit's generated response types here: the client maps a small, explicit set of
 * fields, and a decoupled shape keeps the test fake trivial (it returns plain objects).
 */
interface OctokitResponseLike<T> {
  data: T;
  status: number;
  headers: Record<string, string | undefined>;
}

/** Injectable clock/timer hooks + logger, so rate-limit paths are testable/deterministic. */
export interface GithubClientOptions {
  /** Sleep for `ms` milliseconds. Defaults to a real `setTimeout`. */
  sleep?: (ms: number) => Promise<void>;
  /** Current epoch time in ms. Defaults to `Date.now`. */
  now?: () => number;
  /** Token-safe diagnostic sink for optional-data fallbacks. */
  log?: (message: string) => void;
}

// --- Local REST payload shapes (only the fields we map) ---------------------------------

interface RestPull {
  number: number;
  html_url: string;
  title: string;
  draft?: boolean;
  state?: string;
  merged_at?: string | null;
  mergeable_state?: string;
  user?: { login?: string } | null;
  updated_at?: string;
}

interface RestCheckRun {
  name: string;
  status: string;
  conclusion: string | null;
  details_url: string | null;
}

interface RestCheckRunsResponse {
  check_runs: RestCheckRun[];
}

interface RestCombinedStatus {
  statuses: Array<{
    context: string;
    state: string;
    target_url: string | null;
  }>;
}

interface RestDeployment {
  id: number;
  environment: string;
  sha: string;
}

interface RestDeploymentStatus {
  state: string;
  environment_url: string | null;
}

interface RestIssue {
  number: number;
  title: string;
  html_url: string;
  state?: string;
  updated_at?: string;
  /** Present iff the "issue" is actually a PR — used to exclude PRs from the issue list. */
  pull_request?: unknown;
}

// --- Local GraphQL payload shapes -------------------------------------------------------

interface ReviewThreadsGraphQL {
  repository: {
    pullRequest: {
      reviewThreads: {
        nodes: Array<{
          id: string;
          isResolved: boolean;
          path: string | null;
          line: number | null;
          comments: {
            nodes: Array<{ author: { login: string } | null; body: string }>;
          };
        }>;
      } | null;
    } | null;
  } | null;
}

interface PullRequestQueueGraphQL {
  repository: {
    pullRequest: {
      mergeQueueEntry: { state: string } | null;
    } | null;
  } | null;
}

interface GraphActor {
  login: string;
  avatarUrl?: string | null;
  url?: string | null;
}

interface GraphReviewer {
  __typename: 'User' | 'Team';
  login?: string;
  slug?: string;
  name?: string;
  avatarUrl?: string | null;
  url?: string | null;
}

interface GraphTimelineNode {
  __typename: string;
  id: string;
  body?: string;
  createdAt?: string;
  updatedAt?: string;
  submittedAt?: string | null;
  url?: string;
  state?: string;
  viewerDidAuthor?: boolean;
  author?: GraphActor | null;
  actor?: GraphActor | null;
  requestedReviewer?: GraphReviewer | null;
  commit?: {
    oid: string;
    abbreviatedOid: string;
    messageHeadline: string;
    authoredDate: string;
    author?: { user?: GraphActor | null } | null;
  };
}

interface PrWorkspaceGraphQL {
  viewer: GraphActor;
  repository: {
    viewerPermission?: string | null;
    mergeQueue?: { id: string } | null;
    pullRequest: {
      id: string;
      number: number;
      url: string;
      title: string;
      body: string;
      isDraft: boolean;
      state: string;
      merged: boolean;
      mergeable: string;
      mergeStateStatus?: string | null;
      reviewDecision?: string | null;
      updatedAt: string;
      createdAt: string;
      baseRefName: string;
      headRefName: string;
      author: GraphActor | null;
      assignees?: { nodes: Array<GraphActor | null> } | null;
      labels?: {
        nodes: Array<{ name: string; color: string } | null>;
      } | null;
      milestone?: { title: string; url?: string | null } | null;
      participants?: { nodes: Array<GraphActor | null> } | null;
      mergeQueueEntry: { id: string; state: string } | null;
      timelineItems?: {
        nodes: Array<GraphTimelineNode | null>;
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
      } | null;
      reviewThreads?: {
        nodes: Array<{
          id: string;
          isResolved: boolean;
          path: string | null;
          line: number | null;
          diffSide: string | null;
          viewerCanReply: boolean;
          viewerCanResolve: boolean;
          comments: {
            nodes: Array<{
              id: string;
              body: string;
              createdAt: string;
              updatedAt: string;
              url: string;
              viewerDidAuthor: boolean;
              author: GraphActor | null;
              pullRequestReview?: { id: string } | null;
              diffHunk?: string | null;
            } | null>;
          };
        } | null>;
      } | null;
      reviews?: {
        nodes: Array<{
          id: string;
          body: string;
          state: string;
          submittedAt: string | null;
          url: string;
          author: GraphActor | null;
        } | null>;
      } | null;
      reviewRequests?: {
        nodes: Array<{ requestedReviewer: GraphReviewer | null } | null>;
      } | null;
      commits?: {
        nodes: Array<{
          commit: {
            statusCheckRollup: {
              state: string;
              contexts: {
                nodes: Array<{
                  __typename: string;
                  id?: string;
                  name?: string;
                  context?: string;
                  status?: string;
                  state?: string;
                  conclusion?: string | null;
                  detailsUrl?: string | null;
                  targetUrl?: string | null;
                } | null>;
              };
            } | null;
          };
        } | null>;
      } | null;
    } | null;
  } | null;
}

interface PrActivityGraphQL {
  repository: {
    pullRequest: {
      timelineItems: {
        nodes: Array<GraphTimelineNode | null>;
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
      };
    } | null;
  } | null;
}

interface RestCollaborator {
  login: string;
  name?: string | null;
  avatar_url?: string | null;
  html_url?: string | null;
}

interface RestTeam {
  slug: string;
  name: string;
  avatar_url?: string | null;
  html_url?: string | null;
}

const PULL_REQUEST_QUEUE_QUERY = `
  query ($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) {
        mergeQueueEntry { state }
      }
    }
  }
`;

const REVIEW_THREADS_QUERY = `
  query ($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) {
        reviewThreads(first: 100) {
          nodes {
            id
            isResolved
            path
            line
            comments(first: 100) {
              nodes {
                author { login }
                body
              }
            }
          }
        }
      }
    }
  }
`;

const RESOLVE_THREAD_MUTATION = `
  mutation ($threadId: ID!) {
    resolveReviewThread(input: { threadId: $threadId }) {
      thread { id }
    }
  }
`;

const UNRESOLVE_THREAD_MUTATION = `
  mutation ($threadId: ID!) {
    unresolveReviewThread(input: { threadId: $threadId }) { thread { id } }
  }
`;

const REPLY_THREAD_MUTATION = `
  mutation ($threadId: ID!, $body: String!) {
    addPullRequestReviewThreadReply(
      input: { pullRequestReviewThreadId: $threadId, body: $body }
    ) { comment { id } }
  }
`;

const PR_NODE_QUERY = `
  query ($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) { id mergeQueueEntry { id } }
    }
  }
`;

const ENQUEUE_PR_MUTATION = `
  mutation ($pullRequestId: ID!) {
    enqueuePullRequest(input: { pullRequestId: $pullRequestId }) {
      mergeQueueEntry { id }
    }
  }
`;

const DEQUEUE_PR_MUTATION = `
  mutation ($entryId: ID!) {
    dequeuePullRequest(input: { id: $entryId }) { clientMutationId }
  }
`;

const ACTOR_FIELDS = `login avatarUrl url`;
const TIMELINE_FIELDS = `
  nodes {
    __typename
    ... on Node { id }
    ... on IssueComment {
      body createdAt updatedAt url viewerDidAuthor author { ${ACTOR_FIELDS} }
    }
    ... on PullRequestReview {
      body state submittedAt url author { ${ACTOR_FIELDS} }
    }
    ... on PullRequestCommit {
      commit {
        oid abbreviatedOid messageHeadline authoredDate
        author { user { ${ACTOR_FIELDS} } }
      }
    }
    ... on ClosedEvent { createdAt actor { ${ACTOR_FIELDS} } }
    ... on ReopenedEvent { createdAt actor { ${ACTOR_FIELDS} } }
    ... on MergedEvent { createdAt actor { ${ACTOR_FIELDS} } }
    ... on ReadyForReviewEvent { createdAt actor { ${ACTOR_FIELDS} } }
    ... on ConvertToDraftEvent { createdAt actor { ${ACTOR_FIELDS} } }
    ... on ReviewRequestedEvent {
      createdAt actor { ${ACTOR_FIELDS} }
      requestedReviewer {
        __typename
        ... on User { login avatarUrl url }
        ... on Team { slug name avatarUrl url }
      }
    }
    ... on ReviewRequestRemovedEvent {
      createdAt actor { ${ACTOR_FIELDS} }
      requestedReviewer {
        __typename
        ... on User { login avatarUrl url }
        ... on Team { slug name avatarUrl url }
      }
    }
    ... on AddedToMergeQueueEvent { createdAt actor { ${ACTOR_FIELDS} } }
    ... on RemovedFromMergeQueueEvent { createdAt actor { ${ACTOR_FIELDS} } }
  }
  pageInfo { hasNextPage endCursor }
`;

const PR_WORKSPACE_QUERY = `
  query ($owner: String!, $name: String!, $number: Int!, $base: String!) {
    viewer { ${ACTOR_FIELDS} }
    repository(owner: $owner, name: $name) {
      viewerPermission
      mergeQueue(branch: $base) { id }
      pullRequest(number: $number) {
        id number url title body isDraft state merged mergeable mergeStateStatus reviewDecision updatedAt createdAt
        baseRefName headRefName author { ${ACTOR_FIELDS} }
        assignees(first: 20) { nodes { ${ACTOR_FIELDS} } }
        labels(first: 20) { nodes { name color } }
        milestone { title url }
        participants(first: 20) { nodes { ${ACTOR_FIELDS} } }
        mergeQueueEntry { id state }
        timelineItems(first: ${PR_WORKSPACE_PAGE_SIZE}, itemTypes: [
          ISSUE_COMMENT PULL_REQUEST_REVIEW PULL_REQUEST_COMMIT CLOSED_EVENT
          REOPENED_EVENT MERGED_EVENT READY_FOR_REVIEW_EVENT CONVERT_TO_DRAFT_EVENT
          REVIEW_REQUESTED_EVENT REVIEW_REQUEST_REMOVED_EVENT
          ADDED_TO_MERGE_QUEUE_EVENT REMOVED_FROM_MERGE_QUEUE_EVENT
        ]) { ${TIMELINE_FIELDS} }
        reviewThreads(first: ${PR_WORKSPACE_PAGE_SIZE}) {
          nodes {
            id isResolved path line diffSide viewerCanReply viewerCanResolve
            comments(first: ${PR_WORKSPACE_PAGE_SIZE}) {
              nodes {
                id body createdAt updatedAt url viewerDidAuthor diffHunk
                author { ${ACTOR_FIELDS} }
                pullRequestReview { id }
              }
            }
          }
        }
        reviews(first: ${PR_WORKSPACE_PAGE_SIZE}) {
          nodes { id body state submittedAt url author { ${ACTOR_FIELDS} } }
        }
        reviewRequests(first: ${PR_WORKSPACE_PAGE_SIZE}) {
          nodes {
            requestedReviewer {
              __typename
              ... on User { login avatarUrl url }
              ... on Team { slug name avatarUrl url }
            }
          }
        }
        commits(last: 1) {
          nodes {
            commit {
              statusCheckRollup {
                state
                contexts(first: 100) {
                  nodes {
                    __typename
                    ... on CheckRun { id name status conclusion detailsUrl }
                    ... on StatusContext { id context state targetUrl }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
`;

const PR_ACTIVITY_QUERY = `
  query ($owner: String!, $name: String!, $number: Int!, $cursor: String!) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) {
        timelineItems(first: ${PR_WORKSPACE_PAGE_SIZE}, after: $cursor, itemTypes: [
          ISSUE_COMMENT PULL_REQUEST_REVIEW PULL_REQUEST_COMMIT CLOSED_EVENT
          REOPENED_EVENT MERGED_EVENT READY_FOR_REVIEW_EVENT CONVERT_TO_DRAFT_EVENT
          REVIEW_REQUESTED_EVENT REVIEW_REQUEST_REMOVED_EVENT
          ADDED_TO_MERGE_QUEUE_EVENT REMOVED_FROM_MERGE_QUEUE_EVENT
        ]) { ${TIMELINE_FIELDS} }
      }
    }
  }
`;

/**
 * Parse a git origin URL into `{ owner, name }`. Handles HTTPS
 * (`https://github.com/OWNER/REPO(.git)`) plus SSH forms
 * (`git@github.com:OWNER/REPO(.git)` and ssh-config host aliases such as
 * `git@github-work:OWNER/REPO(.git)`), stripping a trailing `.git` and tolerating
 * a trailing slash.
 *
 * @throws {AppError} code `integration` on an unparseable / non-github.com URL.
 */
export function parseOwnerName(originUrl: string): {
  owner: string;
  name: string;
} {
  // Trim surrounding whitespace and any trailing slashes before matching.
  const trimmed = originUrl.trim().replace(/\/+$/, '');
  // Non-greedy repo capture + optional `.git` suffix, anchored so the whole string is
  // consumed.
  const https = /^https?:\/\/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?$/i.exec(
    trimmed,
  );
  const ssh = /^git@[^:]+:([^/]+)\/([^/]+?)(?:\.git)?$/i.exec(trimmed);
  const match = https ?? ssh;
  if (!match || !match[1] || !match[2]) {
    throw new AppError(
      'integration',
      `Unrecognized GitHub origin URL: ${originUrl}`,
    );
  }
  return { owner: match[1], name: match[2] };
}

/**
 * A per-repo GitHub API façade. Construct with an already-authed Octokit (kept as a
 * constructor arg so auth stays in `IntegrationService`) and the target repo. All read
 * paths are ETag-cached; all paths respect the primary + secondary rate limits.
 */
export class GithubClient {
  private readonly octokit: Octokit;
  private readonly owner: string;
  private readonly repo: string;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly log: (message: string) => void;

  /** Per-endpoint conditional-request cache: key → `{ etag, body }`. */
  private readonly etagCache = new Map<
    string,
    { etag: string; body: unknown }
  >();

  /** Last-seen primary rate-limit budget (from `x-ratelimit-remaining`). */
  private rateRemaining: number | null = null;
  /** Epoch-seconds the primary budget resets (from `x-ratelimit-reset`). */
  private rateReset: number | null = null;

  constructor(
    octokit: Octokit,
    repo: { owner: string; name: string },
    options: GithubClientOptions = {},
  ) {
    this.octokit = octokit;
    this.owner = repo.owner;
    this.repo = repo.name;
    this.now = options.now ?? (() => Date.now());
    this.log = options.log ?? ((message) => logger.debug(message));
    this.sleep =
      options.sleep ??
      ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  }

  // --- Pull requests --------------------------------------------------------------------

  /**
   * The PR whose head is `owner:branch`, mapped to a {@link PrSummary}, or `null` when
   * the branch has no open PR. ETag-cached per branch; creation workflows use this to
   * avoid treating an older closed PR as the current open one.
   */
  async getPr(
    branch: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<PrSummary | null> {
    const data = await this.cachedGet<RestPull[]>(
      `getPr:${branch}`,
      'GET /repos/{owner}/{repo}/pulls',
      { head: `${this.owner}:${branch}`, state: 'open', per_page: 1 },
      options.signal,
    );
    const first = data[0];
    return first ? this.toPrSummary(first) : null;
  }

  /** The most recently updated PR for a branch, including closed and merged PRs. */
  async getLatestPr(branch: string): Promise<PrSummary | null> {
    const data = await this.cachedGet<RestPull[]>(
      `getLatestPr:${branch}`,
      'GET /repos/{owner}/{repo}/pulls',
      {
        head: `${this.owner}:${branch}`,
        state: 'all',
        sort: 'updated',
        direction: 'desc',
        per_page: 1,
      },
    );
    const first = data[0];
    return first ? this.toPrSummary(first) : null;
  }

  /** Fetch a PR by its number (full detail, so `mergeableState` is authoritative). */
  async getPrByNumber(number: number): Promise<PrSummary> {
    const pr = await this.plainRequest<RestPull>(
      'GET /repos/{owner}/{repo}/pulls/{pull_number}',
      { pull_number: number },
    );
    return this.toPrSummary(pr);
  }

  /** Look up an open PR outside the initial page of the picker. */
  async findOpenPr(number: number): Promise<PrListItem | null> {
    try {
      const { data: pr } = await this.send<RestPull>(
        'GET /repos/{owner}/{repo}/pulls/{pull_number}',
        { pull_number: number },
      );
      if (pr.state !== 'open' || pr.merged_at) return null;
      return {
        number: pr.number,
        title: pr.title,
        url: pr.html_url,
        author: pr.user?.login,
        updatedAt: pr.updated_at,
      };
    } catch (error) {
      if (this.statusOf(error) === 404) return null;
      throw this.wrap(error);
    }
  }

  /** Return the PR's active merge-queue state, or `null` when it is not queued. */
  async getPrQueueState(number: number): Promise<string | null> {
    const result = await this.runGraphql<PullRequestQueueGraphQL>(
      PULL_REQUEST_QUEUE_QUERY,
      { owner: this.owner, name: this.repo, number },
    );
    return result.repository?.pullRequest?.mergeQueueEntry?.state ?? null;
  }

  /**
   * Best-effort merge-queue enrichment for sidebar summaries. The REST lifecycle state
   * remains useful when GraphQL is unavailable or the server does not support queues.
   */
  async enrichPrWithQueueState(pullRequest: PrSummary): Promise<PrSummary> {
    try {
      const mergeQueueState = await this.getPrQueueState(pullRequest.number);
      return mergeQueueState === null
        ? pullRequest
        : { ...pullRequest, mergeQueueState };
    } catch (error) {
      const detail =
        error instanceof AppError
          ? `${error.code}: ${error.message}`
          : 'unknown error';
      this.log(
        `[github] merge-queue state unavailable for PR #${pullRequest.number}; using REST state (${detail})`,
      );
      return pullRequest;
    }
  }

  /** Open a new pull request and return its summary. */
  async createPr(opts: {
    head: string;
    base: string;
    title: string;
    body: string;
    draft?: boolean;
    signal?: AbortSignal;
  }): Promise<PrSummary> {
    const pr = await this.plainRequest<RestPull>(
      'POST /repos/{owner}/{repo}/pulls',
      {
        head: opts.head,
        base: opts.base,
        title: opts.title,
        body: opts.body,
        draft: opts.draft ?? false,
      },
      opts.signal,
    );
    return this.toPrSummary(pr);
  }

  /** Merge a PR with the given strategy (`merge` | `squash` | `rebase`). */
  async mergePr(number: number, method: MergeMethod): Promise<void> {
    await this.plainRequest<unknown>(
      'PUT /repos/{owner}/{repo}/pulls/{pull_number}/merge',
      { pull_number: number, merge_method: method },
    );
  }

  /** Open PRs for the repo, as list rows. ETag-cached. */
  async listPrs(): Promise<PrListItem[]> {
    const data = await this.cachedGet<RestPull[]>(
      'listPrs',
      'GET /repos/{owner}/{repo}/pulls',
      { state: 'open', per_page: 100 },
    );
    return data.map((pr) => ({
      number: pr.number,
      title: pr.title,
      url: pr.html_url,
      author: pr.user?.login ?? undefined,
      updatedAt: pr.updated_at,
    }));
  }

  async listUnapprovedReviewPrs(): Promise<PrListItem[]> {
    const { login } = await this.plainRequest<{ login: string }>(
      'GET /user',
      {},
    );
    if (!/^[a-z\d-]+$/i.test(login)) return [];
    // review-involves retains review requests after the viewer submits feedback.
    // Review comments do not supersede the viewer's latest approval or change request.
    const result = await this.runGraphql<{
      search: {
        nodes: Array<{
          number?: number;
          title: string;
          url: string;
          author: { login: string } | null;
          updatedAt: string;
          state: string;
          reviews: { nodes: Array<{ state: string } | null> };
        } | null>;
      };
    }>(
      `query WorkspaceReviewRecommendations($search: String!, $author: String!) {
        search(query: $search, type: ISSUE, first: 100) {
          nodes {
            ... on PullRequest {
              number title url author { login } updatedAt state
              reviews(author: $author, states: [APPROVED, CHANGES_REQUESTED], last: 1) {
                nodes { state }
              }
            }
          }
        }
      }`,
      {
        search: `repo:${this.owner}/${this.repo} is:pr is:open review-involves:${login}`,
        author: login,
      },
    );
    return result.search.nodes.flatMap((pr) =>
      pr?.number !== undefined &&
      pr.state === 'OPEN' &&
      pr.reviews.nodes[0]?.state !== 'APPROVED'
        ? [
            {
              number: pr.number,
              title: pr.title,
              url: pr.url,
              author: pr.author?.login,
              updatedAt: pr.updatedAt,
            },
          ]
        : [],
    );
  }

  /** Open issues for the repo, excluding PRs (GitHub returns PRs from `/issues`). Cached. */
  async listIssues(): Promise<IssueListItem[]> {
    const data = await this.cachedGet<RestIssue[]>(
      'listIssues',
      'GET /repos/{owner}/{repo}/issues',
      { state: 'open', per_page: 100 },
    );
    return data
      .filter((issue) => issue.pull_request === undefined)
      .map((issue) => ({
        number: issue.number,
        title: issue.title,
        url: issue.html_url,
        state: issue.state,
        updatedAt: issue.updated_at,
      }));
  }

  /** Rich, bounded PR state for the right-panel workspace. */
  async getPrWorkspace(
    workspaceId: string,
    prNumber: number,
    baseBranch: string,
  ): Promise<PullRequestWorkspaceSnapshot> {
    const { data: result, warnings } = await this.runWorkspaceGraphql(
      PR_WORKSPACE_QUERY,
      {
        owner: this.owner,
        name: this.repo,
        number: prNumber,
        base: baseBranch,
      },
    );
    const repository = result.repository;
    const pr = repository?.pullRequest;
    if (!repository || !pr) {
      throw new AppError('not_found', 'pull request not found', { prNumber });
    }

    const viewer = toActor(result.viewer, result.viewer.login);
    if (!viewer) {
      throw new AppError(
        'integration',
        'GitHub viewer response is unavailable',
      );
    }
    const permission = repository.viewerPermission?.toUpperCase() ?? 'READ';
    const canWrite = ['ADMIN', 'MAINTAIN', 'WRITE'].includes(permission);
    const isAuthor = pr.author?.login === viewer.login;
    const state = pr.merged ? 'merged' : pr.state.toLowerCase();
    const timeline =
      pr.timelineItems ??
      ({
        nodes: [],
        pageInfo: { hasNextPage: false, endCursor: null },
      } as const);
    const threadNodes = pr.reviewThreads?.nodes ?? [];
    const reviewNodes = pr.reviews?.nodes ?? [];
    const requestNodes = pr.reviewRequests?.nodes ?? [];
    const checks = mapChecks(
      pr.commits?.nodes[0]?.commit.statusCheckRollup ?? null,
    );
    const sectionWarnings = [...warnings];
    if (!pr.timelineItems) sectionWarnings.push(sectionUnavailable('activity'));
    if (!pr.reviewThreads || !pr.reviews)
      sectionWarnings.push(sectionUnavailable('reviews'));
    if (!pr.reviewRequests)
      sectionWarnings.push(sectionUnavailable('reviewers'));
    if (!pr.commits) sectionWarnings.push(sectionUnavailable('checks'));
    if (repository.mergeQueue === undefined)
      sectionWarnings.push(sectionUnavailable('merge_queue'));
    const reviewDecision = pr.reviewDecision?.toUpperCase();
    const mergeStateStatus = pr.mergeStateStatus?.toUpperCase();

    return {
      workspaceId,
      viewer,
      pullRequest: {
        summary: {
          number: pr.number,
          url: pr.url,
          title: pr.title,
          draft: pr.isDraft,
          mergeableState: pr.mergeable.toLowerCase(),
          state,
          mergeQueueState: pr.mergeQueueEntry?.state,
          author: pr.author?.login,
          updatedAt: pr.updatedAt,
        },
        author: toActor(pr.author, viewer.login),
        body: pr.body,
        baseBranch: pr.baseRefName,
        headBranch: pr.headRefName,
        createdAt: pr.createdAt,
      },
      activity: mapActivityPage(timeline, viewer.login),
      threads: mapThreads(threadNodes, viewer.login),
      reviews: mapReviews(reviewNodes, viewer.login),
      requestedReviewers: requestNodes.flatMap((request) => {
        const reviewer = request?.requestedReviewer;
        const mapped = reviewer ? toRequestedReviewer(reviewer) : null;
        return mapped ? [mapped] : [];
      }),
      checks,
      capabilities: {
        canComment: true,
        canReview: state === 'open' && !isAuthor,
        canRequestReviewers: state === 'open' && (canWrite || isAuthor),
        canResolveThreads: threadNodes.some(
          (thread) => thread?.viewerCanResolve,
        ),
        canClose: state === 'open' && (canWrite || isAuthor),
        canReopen: state === 'closed' && (canWrite || isAuthor),
        canMerge:
          state === 'open' &&
          canWrite &&
          reviewDecision !== 'CHANGES_REQUESTED',
        canManageMergeQueue:
          state === 'open' && canWrite && repository.mergeQueue != null,
      },
      mergeQueue: {
        supported: repository.mergeQueue != null,
        // GitHub remains the final authority in enqueuePullRequest. This local value is
        // intentionally conservative so the renderer does not advertise queueing when
        // the current snapshot already proves the PR cannot enter the queue.
        eligible:
          repository.mergeQueue != null &&
          state === 'open' &&
          !pr.isDraft &&
          pr.mergeable.toUpperCase() === 'MERGEABLE' &&
          !['BLOCKED', 'BEHIND', 'DIRTY', 'DRAFT', 'UNKNOWN'].includes(
            mergeStateStatus ?? 'UNKNOWN',
          ) &&
          reviewDecision !== 'CHANGES_REQUESTED',
        state: pr.mergeQueueEntry?.state,
      },
      warnings: sectionWarnings,
      fetchedAt: Date.now(),
      sidebar: {
        assignees: (pr.assignees?.nodes ?? []).flatMap((actor) => {
          const mapped = toActor(actor, viewer.login);
          return mapped ? [mapped] : [];
        }),
        labels: (pr.labels?.nodes ?? []).flatMap((label) =>
          label ? [{ name: label.name, color: label.color }] : [],
        ),
        milestone: pr.milestone
          ? {
              title: pr.milestone.title,
              url: pr.milestone.url ?? undefined,
            }
          : undefined,
        participants: (pr.participants?.nodes ?? []).flatMap((actor) => {
          const mapped = toActor(actor, viewer.login);
          return mapped ? [mapped] : [];
        }),
      },
    };
  }

  /** Next bounded page of the current PR's activity. */
  async getPrActivityPage(
    prNumber: number,
    cursor: string,
    viewerLogin: string,
  ): Promise<PrActivityPage> {
    const result = await this.runGraphql<PrActivityGraphQL>(PR_ACTIVITY_QUERY, {
      owner: this.owner,
      name: this.repo,
      number: prNumber,
      cursor,
    });
    const timeline = result.repository?.pullRequest?.timelineItems;
    if (!timeline) {
      throw new AppError('not_found', 'pull request activity not found', {
        prNumber,
      });
    }
    return mapActivityPage(timeline, viewerLogin);
  }

  /** Add a top-level PR conversation comment. Never automatically retried. */
  async addPrComment(prNumber: number, body: string): Promise<void> {
    await this.mutationRequest(
      'POST /repos/{owner}/{repo}/issues/{issue_number}/comments',
      {
        issue_number: prNumber,
        body,
      },
    );
  }

  /** Submit a PR review. Never automatically retried because it sends notifications. */
  async submitPrReview(
    prNumber: number,
    action: PrReviewAction,
    body?: string,
  ): Promise<void> {
    const event =
      action === 'approve'
        ? 'APPROVE'
        : action === 'request_changes'
          ? 'REQUEST_CHANGES'
          : 'COMMENT';
    await this.mutationRequest(
      'POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews',
      {
        pull_number: prNumber,
        event,
        ...(body === undefined ? {} : { body }),
      },
    );
  }

  /** Request or re-request bounded reviewers. Never automatically retried. */
  async requestReviewers(
    prNumber: number,
    reviewers: PrReviewerSelection[],
  ): Promise<void> {
    const { users, teams } = splitReviewers(reviewers);
    await this.mutationRequest(
      'POST /repos/{owner}/{repo}/pulls/{pull_number}/requested_reviewers',
      { pull_number: prNumber, reviewers: users, team_reviewers: teams },
    );
  }

  /** Remove requested reviewers. Never automatically retried. */
  async removeReviewers(
    prNumber: number,
    reviewers: PrReviewerSelection[],
  ): Promise<void> {
    const { users, teams } = splitReviewers(reviewers);
    await this.mutationRequest(
      'DELETE /repos/{owner}/{repo}/pulls/{pull_number}/requested_reviewers',
      { pull_number: prNumber, reviewers: users, team_reviewers: teams },
    );
  }

  /** Close or reopen a PR. Never automatically retried. */
  async setPrState(prNumber: number, state: 'open' | 'closed'): Promise<void> {
    await this.mutationRequest(
      'PATCH /repos/{owner}/{repo}/pulls/{pull_number}',
      {
        pull_number: prNumber,
        state,
      },
    );
  }

  /** Search a single bounded page of repository collaborators and teams. */
  async searchReviewers(
    query: string,
    cursor?: string,
  ): Promise<PrReviewerCandidatePage> {
    const page = cursor === undefined ? 1 : Number.parseInt(cursor, 10);
    const [users, teams] = await Promise.all([
      this.cachedGet<RestCollaborator[]>(
        `reviewer-users:${page}`,
        'GET /repos/{owner}/{repo}/collaborators',
        { affiliation: 'all', per_page: 100, page },
      ),
      this.cachedGet<RestTeam[]>(
        `reviewer-teams:${page}`,
        'GET /repos/{owner}/{repo}/teams',
        { per_page: 100, page },
      ),
    ]);
    const needle = query.toLowerCase();
    const items: PrReviewerCandidate[] = [
      ...users.map((user): PrReviewerCandidate => ({
        kind: 'user',
        login: user.login,
        displayName: user.name ?? undefined,
        avatarUrl: user.avatar_url ?? undefined,
        url: user.html_url ?? undefined,
      })),
      ...teams.map((team): PrReviewerCandidate => ({
        kind: 'team',
        slug: team.slug,
        name: team.name,
        avatarUrl: team.avatar_url ?? undefined,
        url: team.html_url ?? undefined,
      })),
    ].filter((candidate) =>
      candidate.kind === 'user'
        ? `${candidate.login} ${candidate.displayName ?? ''}`
            .toLowerCase()
            .includes(needle)
        : `${candidate.slug} ${candidate.name}`.toLowerCase().includes(needle),
    );
    const hasNextPage = users.length === 100 || teams.length === 100;
    return {
      items: items.slice(0, PR_WORKSPACE_PAGE_SIZE),
      hasNextPage,
      nextCursor: hasNextPage ? String(page + 1) : null,
    };
  }

  // --- Checks / statuses / deployments --------------------------------------------------

  /** CI check-runs for a commit SHA. ETag-cached per SHA. */
  async listCheckRuns(sha: string): Promise<
    {
      name: string;
      status: string;
      conclusion: string | null;
      detailsUrl: string | null;
    }[]
  > {
    const data = await this.cachedGet<RestCheckRunsResponse>(
      `check-runs:${sha}`,
      'GET /repos/{owner}/{repo}/commits/{ref}/check-runs',
      { ref: sha, per_page: 100 },
    );
    return (data.check_runs ?? []).map((run) => ({
      name: run.name,
      status: run.status,
      conclusion: run.conclusion ?? null,
      detailsUrl: run.details_url ?? null,
    }));
  }

  /** Combined commit statuses for a SHA. ETag-cached per SHA. */
  async listStatuses(
    sha: string,
  ): Promise<{ context: string; state: string; targetUrl: string | null }[]> {
    const data = await this.cachedGet<RestCombinedStatus>(
      `statuses:${sha}`,
      'GET /repos/{owner}/{repo}/commits/{ref}/status',
      { ref: sha, per_page: 100 },
    );
    return (data.statuses ?? []).map((status) => ({
      context: status.context,
      state: status.state,
      targetUrl: status.target_url ?? null,
    }));
  }

  /** Deployments for the repo, optionally filtered to a SHA. ETag-cached. */
  async listDeployments(
    sha?: string,
  ): Promise<{ id: number; environment: string; sha: string }[]> {
    const params: Record<string, unknown> = { per_page: 100 };
    if (sha) params.sha = sha;
    const data = await this.cachedGet<RestDeployment[]>(
      `deployments:${sha ?? ''}`,
      'GET /repos/{owner}/{repo}/deployments',
      params,
    );
    return data.map((deployment) => ({
      id: deployment.id,
      environment: deployment.environment,
      sha: deployment.sha,
    }));
  }

  /** Statuses for one deployment. ETag-cached per deployment id. */
  async listDeploymentStatuses(
    deploymentId: number,
  ): Promise<{ state: string; environmentUrl: string | null }[]> {
    const data = await this.cachedGet<RestDeploymentStatus[]>(
      `deployment-statuses:${deploymentId}`,
      'GET /repos/{owner}/{repo}/deployments/{deployment_id}/statuses',
      { deployment_id: deploymentId, per_page: 100 },
    );
    return data.map((status) => ({
      state: status.state,
      environmentUrl: status.environment_url ?? null,
    }));
  }

  // --- Review threads (GraphQL) ---------------------------------------------------------

  /** All review threads for a PR (id, resolved, anchor, comments) in ONE GraphQL call. */
  async reviewThreads(prNumber: number): Promise<ReviewThread[]> {
    const result = await this.runGraphql<ReviewThreadsGraphQL>(
      REVIEW_THREADS_QUERY,
      { owner: this.owner, name: this.repo, number: prNumber },
    );
    const nodes = result.repository?.pullRequest?.reviewThreads?.nodes ?? [];
    return nodes.map((node) => ({
      id: node.id,
      path: node.path ?? undefined,
      line: node.line ?? undefined,
      resolved: node.isResolved,
      comments: (node.comments?.nodes ?? []).map((comment) => ({
        author: comment.author?.login ?? '',
        body: comment.body,
      })),
    }));
  }

  /** Mark a review thread resolved. */
  async resolveThread(threadId: string): Promise<void> {
    await this.runGraphql<unknown>(RESOLVE_THREAD_MUTATION, { threadId });
  }

  /** Mark a review thread unresolved. */
  async unresolveThread(threadId: string): Promise<void> {
    await this.runGraphql<unknown>(UNRESOLVE_THREAD_MUTATION, { threadId });
  }

  /** Reply to an existing review thread. */
  async replyToThread(threadId: string, body: string): Promise<void> {
    await this.runGraphql<unknown>(REPLY_THREAD_MUTATION, { threadId, body });
  }

  /** Enqueue or dequeue a PR using its authoritative node identities. */
  async setMergeQueue(
    prNumber: number,
    action: 'enqueue' | 'dequeue',
  ): Promise<void> {
    const identity = await this.runGraphql<{
      repository: {
        pullRequest: {
          id: string;
          mergeQueueEntry: { id: string } | null;
        } | null;
      } | null;
    }>(PR_NODE_QUERY, {
      owner: this.owner,
      name: this.repo,
      number: prNumber,
    });
    const pr = identity.repository?.pullRequest;
    if (!pr) {
      throw new AppError('not_found', 'pull request not found', { prNumber });
    }
    if (action === 'enqueue') {
      await this.runGraphql<unknown>(ENQUEUE_PR_MUTATION, {
        pullRequestId: pr.id,
      });
      return;
    }
    if (!pr.mergeQueueEntry) {
      throw new AppError('conflict', 'pull request is not in the merge queue');
    }
    await this.runGraphql<unknown>(DEQUEUE_PR_MUTATION, {
      // GitHub's DequeuePullRequestInput names this field `id`, but the value is
      // the pull request node ID (not the MergeQueueEntry node ID).
      entryId: pr.id,
    });
  }

  // --- Internals ------------------------------------------------------------------------

  /** Map a REST pull object to the cross-boundary {@link PrSummary} DTO. */
  private toPrSummary(pr: RestPull): PrSummary {
    return {
      number: pr.number,
      url: pr.html_url,
      title: pr.title,
      draft: pr.draft ?? false,
      mergeableState: pr.mergeable_state ?? 'unknown',
      state: pr.merged_at ? 'merged' : pr.state,
      author: pr.user?.login,
      updatedAt: pr.updated_at,
    };
  }

  /**
   * Cacheable GET with conditional (ETag) support. Sends `if-none-match` when a prior
   * ETag is known; on a 304 (surfaced by Octokit as an error with `status === 304`)
   * returns the cached body; on a 200 refreshes the stored `{ etag, body }`.
   */
  private async cachedGet<T>(
    cacheKey: string,
    route: string,
    params: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<T> {
    const cached = this.etagCache.get(cacheKey);
    const headers: Record<string, string> = {};
    if (cached) headers['if-none-match'] = cached.etag;
    try {
      const res = await this.send<T>(route, { ...params, headers }, signal);
      const etag = res.headers.etag;
      if (typeof etag === 'string' && etag.length > 0) {
        this.etagCache.set(cacheKey, { etag, body: res.data });
      }
      return res.data;
    } catch (err) {
      // 304 Not Modified with a matching ETag → serve the cached body as a HIT.
      if (this.statusOf(err) === 304 && cached) {
        this.updateRateFromError(err);
        return cached.body as T;
      }
      throw this.wrap(err);
    }
  }

  /** Non-cached REST call that returns `data` and normalizes errors to {@link AppError}. */
  private async plainRequest<T>(
    route: string,
    params: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<T> {
    try {
      const res = await this.send<T>(route, params, signal);
      return res.data;
    } catch (err) {
      throw this.wrap(err);
    }
  }

  /**
   * Non-idempotent REST mutation. Deliberately bypasses `send()` so secondary-rate
   * responses cannot duplicate comments, reviews, or notifications through a retry.
   */
  private async mutationRequest(
    route: string,
    params: Record<string, unknown>,
  ): Promise<void> {
    try {
      // Respect a known exhausted primary budget, but issue the mutation exactly once.
      // Retrying a comment/review/reviewer request could duplicate notifications even
      // when the first response was lost after GitHub committed the operation.
      await this.awaitPrimaryRateBudget();
      const response = (await this.octokit.request(route, {
        ...params,
        owner: this.owner,
        repo: this.repo,
      })) as unknown as OctokitResponseLike<unknown>;
      this.updateRateFromHeaders(response.headers);
    } catch (err) {
      this.updateRateFromError(err);
      throw this.wrap(err);
    }
  }

  /**
   * Low-level REST send: waits for the primary rate-limit budget, issues the request,
   * updates the budget from response/error headers, and retries a secondary (abuse)
   * rate-limit 403/429 with bounded exponential backoff. Errors are rethrown RAW so
   * callers can special-case a 304 before wrapping.
   */
  private async send<T>(
    route: string,
    params: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<OctokitResponseLike<T>> {
    let attempt = 0;
    for (;;) {
      signal?.throwIfAborted();
      await this.awaitPrimaryRateBudget(signal);
      signal?.throwIfAborted();
      try {
        // Octokit types `request` loosely for a dynamic route string; we intentionally
        // map a small explicit field set, so narrow to our structural response view.
        const res = (await this.octokit.request(route, {
          ...params,
          // Every REST route in this per-repository client uses these placeholders.
          // Keeping them here makes it impossible for an endpoint method to forget
          // them and accidentally request `/repos///…`.
          owner: this.owner,
          repo: this.repo,
          ...(signal ? { request: { signal } } : {}),
        })) as unknown as OctokitResponseLike<T>;
        this.updateRateFromHeaders(res.headers);
        return res;
      } catch (err) {
        this.updateRateFromError(err);
        const status = this.statusOf(err);
        const isSecondary = status === 403 || status === 429;
        if (
          isSecondary &&
          this.hasRetrySignal(err) &&
          attempt < SECONDARY_RATE_MAX_RETRIES
        ) {
          await this.sleepWithSignal(
            this.secondaryBackoffMs(err, attempt),
            signal,
          );
          attempt += 1;
          continue;
        }
        throw err;
      }
    }
  }

  /** GraphQL call with normalized error handling. */
  private async runGraphql<T>(
    query: string,
    variables: Record<string, unknown>,
  ): Promise<T> {
    try {
      return await this.octokit.graphql<T>(query, variables);
    } catch (err) {
      throw this.wrap(err);
    }
  }

  /**
   * GitHub can return useful GraphQL data together with section-level errors. Preserve
   * that data for the workspace panel and expose only a generic, token-safe warning;
   * complete failures still use the normal typed error path.
   */
  private async runWorkspaceGraphql(
    query: string,
    variables: Record<string, unknown>,
  ): Promise<{
    data: PrWorkspaceGraphQL;
    warnings: PullRequestWorkspaceSnapshot['warnings'];
  }> {
    try {
      return {
        data: await this.octokit.graphql<PrWorkspaceGraphQL>(query, variables),
        warnings: [],
      };
    } catch (err) {
      const partial = (err as { response?: { data?: unknown } } | null)
        ?.response?.data;
      if (partial && typeof partial === 'object') {
        return {
          data: partial as PrWorkspaceGraphQL,
          warnings: [
            {
              section: 'reviews',
              code: this.statusOf(err) === 403 ? 'permission' : 'unavailable',
              message:
                'Some GitHub pull request details are temporarily unavailable.',
            },
          ],
        };
      }
      throw this.wrap(err);
    }
  }

  /**
   * If the primary budget is exhausted, wait until it resets (bounded by
   * {@link MAX_BACKOFF_MS}) so we don't spend the wait exceeding rate limits.
   */
  private async awaitPrimaryRateBudget(signal?: AbortSignal): Promise<void> {
    if (
      this.rateRemaining !== null &&
      this.rateRemaining <= 0 &&
      this.rateReset !== null
    ) {
      const waitMs = this.rateReset * 1_000 - this.now();
      const bounded = Math.min(Math.max(waitMs, 0), MAX_BACKOFF_MS);
      if (bounded > 0) await this.sleepWithSignal(bounded, signal);
      // Assume the window has rolled over; a stale value would just trigger a 403 the
      // retry path handles, rather than an unbounded wait.
      this.rateRemaining = null;
    }
  }

  private sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
    if (!signal) return this.sleep(ms);
    signal.throwIfAborted();
    return new Promise<void>((resolve, reject) => {
      const abort = (): void => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      void this.sleep(ms).then(
        () => {
          signal.removeEventListener('abort', abort);
          resolve();
        },
        (error) => {
          signal.removeEventListener('abort', abort);
          reject(error);
        },
      );
    });
  }

  /** Record `x-ratelimit-remaining` / `-reset` from a successful response. */
  private updateRateFromHeaders(
    headers: Record<string, string | undefined>,
  ): void {
    const remaining = headers['x-ratelimit-remaining'];
    const reset = headers['x-ratelimit-reset'];
    if (remaining !== undefined) {
      const parsed = Number.parseInt(remaining, 10);
      if (!Number.isNaN(parsed)) this.rateRemaining = parsed;
    }
    if (reset !== undefined) {
      const parsed = Number.parseInt(reset, 10);
      if (!Number.isNaN(parsed)) this.rateReset = parsed;
    }
  }

  /** Record rate-limit budget carried on an error response (403/429/304 all carry it). */
  private updateRateFromError(err: unknown): void {
    const headers = this.headersOf(err);
    if (headers) this.updateRateFromHeaders(headers);
  }

  /**
   * Milliseconds to back off before retrying a secondary-rate response: honor
   * `retry-after` (seconds) when present, else exponential from {@link BASE_BACKOFF_MS},
   * always bounded by {@link MAX_BACKOFF_MS}.
   */
  private secondaryBackoffMs(err: unknown, attempt: number): number {
    const headers = this.headersOf(err);
    const retryAfter = headers?.['retry-after'];
    if (retryAfter !== undefined) {
      const seconds = Number.parseInt(retryAfter, 10);
      if (!Number.isNaN(seconds)) {
        return Math.min(seconds * 1_000, MAX_BACKOFF_MS);
      }
    }
    return Math.min(BASE_BACKOFF_MS * 2 ** attempt, MAX_BACKOFF_MS);
  }

  /** Whether an error looks like a rate-limit signal worth retrying. */
  private hasRetrySignal(err: unknown): boolean {
    const headers = this.headersOf(err);
    if (!headers) return false;
    return (
      headers['retry-after'] !== undefined ||
      headers['x-ratelimit-remaining'] === '0'
    );
  }

  /** Extract an HTTP status from an Octokit error, or `null`. */
  private statusOf(err: unknown): number | null {
    const status = (err as { status?: unknown } | null)?.status;
    return typeof status === 'number' ? status : null;
  }

  /** Extract response headers from an Octokit error, or `null`. */
  private headersOf(err: unknown): Record<string, string | undefined> | null {
    const headers = (err as { response?: { headers?: unknown } } | null)
      ?.response?.headers;
    return headers && typeof headers === 'object'
      ? (headers as Record<string, string | undefined>)
      : null;
  }

  /**
   * Normalize a thrown value into a typed {@link AppError}. Third-party error messages
   * may echo request URLs, bodies, or credentials, so only an allowlisted status class
   * crosses the IPC boundary (heightened-scrutiny: no secrets in logs/errors).
   */
  private wrap(err: unknown): AppError {
    if (err instanceof AppError) return err;
    if (err instanceof Error && err.name === 'AbortError') {
      return new AppError('integration', 'operation was aborted');
    }
    // Octokit synthesizes status 500 for fetch failures without an HTTP response.
    if (!(err as { response?: unknown } | null)?.response) {
      let cause: unknown = err;
      for (let depth = 0; depth < 4 && cause instanceof Object; depth++) {
        const failure = cause as { code?: unknown; cause?: unknown };
        if (failure.code === 'ENOTFOUND' || failure.code === 'EAI_AGAIN') {
          return new AppError(
            'integration',
            'DNS lookup failed. Check your network, VPN or proxy and retry.',
          );
        }
        cause = failure.cause;
      }
    }
    const status = this.statusOf(err);
    const message =
      status !== null
        ? `GitHub API request failed (${status})`
        : 'GitHub API request failed';
    return new AppError('integration', message);
  }
}

function toActor(
  actor: GraphActor | null | undefined,
  viewerLogin: string,
): PrActor | null {
  if (!actor?.login) return null;
  return {
    login: actor.login,
    avatarUrl: actor.avatarUrl ?? undefined,
    url: actor.url ?? undefined,
    viewer: actor.login === viewerLogin,
  };
}

function sectionUnavailable(
  section: PullRequestWorkspaceSnapshot['warnings'][number]['section'],
): PullRequestWorkspaceSnapshot['warnings'][number] {
  return {
    section,
    code: 'unavailable',
    message: `Some GitHub ${section} details are temporarily unavailable.`,
  };
}

function normalizeReviewState(state: string): PrReviewState {
  switch (state.toUpperCase()) {
    case 'APPROVED':
      return 'approved';
    case 'CHANGES_REQUESTED':
      return 'changes_requested';
    case 'PENDING':
      return 'pending';
    case 'DISMISSED':
      return 'dismissed';
    default:
      return 'commented';
  }
}

function toReviewerSelection(
  reviewer: GraphReviewer | null | undefined,
): PrReviewerSelection | undefined {
  if (reviewer?.__typename === 'User' && reviewer.login) {
    return { kind: 'user', login: reviewer.login };
  }
  if (reviewer?.__typename === 'Team' && reviewer.slug) {
    return { kind: 'team', slug: reviewer.slug };
  }
  return undefined;
}

function toRequestedReviewer(
  reviewer: GraphReviewer,
): PrRequestedReviewer | null {
  if (reviewer.__typename === 'User' && reviewer.login) {
    return {
      kind: 'user',
      login: reviewer.login,
      avatarUrl: reviewer.avatarUrl ?? undefined,
      url: reviewer.url ?? undefined,
    };
  }
  if (reviewer.__typename === 'Team' && reviewer.slug && reviewer.name) {
    return {
      kind: 'team',
      slug: reviewer.slug,
      name: reviewer.name,
      avatarUrl: reviewer.avatarUrl ?? undefined,
      url: reviewer.url ?? undefined,
    };
  }
  return null;
}

function mapActivityPage(
  timeline: PrWorkspaceGraphQL['repository'] extends infer _Unused
    ? {
        nodes: Array<GraphTimelineNode | null>;
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
      }
    : never,
  viewerLogin: string,
): PrActivityPage {
  const seenNodeIds = new Set<string>();
  const items = timeline.nodes.flatMap((node): PrActivityItem[] => {
    if (!node) return [];
    // Timeline connections can surface the same node more than once while GitHub is
    // concurrently updating a PR. Stable-ID de-duplication keeps a page deterministic
    // and prevents duplicate comments/events in the renderer.
    if (seenNodeIds.has(node.id)) return [];
    seenNodeIds.add(node.id);
    const author = toActor(node.author, viewerLogin);
    switch (node.__typename) {
      case 'IssueComment':
        if (!node.createdAt) return [];
        return [
          {
            kind: 'comment',
            id: node.id,
            author,
            body: node.body ?? '',
            createdAt: node.createdAt,
            updatedAt: node.updatedAt,
            url: node.url,
            viewerDidAuthor: node.viewerDidAuthor ?? author?.viewer ?? false,
          },
        ];
      case 'PullRequestReview':
        if (!node.submittedAt) return [];
        return [
          {
            kind: 'review',
            id: node.id,
            author,
            body: node.body ?? '',
            state: normalizeReviewState(node.state ?? ''),
            createdAt: node.submittedAt,
            url: node.url,
          },
        ];
      case 'PullRequestCommit': {
        const commit = node.commit;
        if (!commit) return [];
        return [
          {
            kind: 'commit',
            id: node.id,
            oid: commit.oid,
            abbreviatedOid: commit.abbreviatedOid,
            messageHeadline: commit.messageHeadline,
            authoredAt: commit.authoredDate,
            author: toActor(commit.author?.user, viewerLogin),
          },
        ];
      }
      default: {
        const event = timelineEventName(node.__typename);
        if (!event || !node.createdAt) return [];
        return [
          {
            kind: 'event',
            id: node.id,
            event,
            actor: toActor(node.actor, viewerLogin),
            createdAt: node.createdAt,
            reviewer: toReviewerSelection(node.requestedReviewer),
          },
        ];
      }
    }
  });
  return {
    items,
    hasNextPage: timeline.pageInfo.hasNextPage,
    nextCursor: timeline.pageInfo.endCursor,
  };
}

function timelineEventName(
  type: string,
): Extract<PrActivityItem, { kind: 'event' }>['event'] | null {
  const events: Record<
    string,
    Extract<PrActivityItem, { kind: 'event' }>['event']
  > = {
    ClosedEvent: 'closed',
    ReopenedEvent: 'reopened',
    MergedEvent: 'merged',
    ReadyForReviewEvent: 'ready_for_review',
    ConvertToDraftEvent: 'converted_to_draft',
    ReviewRequestedEvent: 'review_requested',
    ReviewRequestRemovedEvent: 'review_request_removed',
    AddedToMergeQueueEvent: 'added_to_merge_queue',
    RemovedFromMergeQueueEvent: 'removed_from_merge_queue',
  };
  return events[type] ?? null;
}

function mapThreads(
  nodes: NonNullable<
    NonNullable<
      NonNullable<PrWorkspaceGraphQL['repository']>['pullRequest']
    >['reviewThreads']
  >['nodes'],
  viewerLogin: string,
): PrReviewThreadDetail[] {
  return nodes.flatMap((thread): PrReviewThreadDetail[] => {
    if (!thread) return [];
    return [
      {
        id: thread.id,
        path: thread.path ?? undefined,
        line: thread.line ?? undefined,
        side:
          thread.diffSide === 'LEFT'
            ? 'left'
            : thread.diffSide === 'RIGHT'
              ? 'right'
              : undefined,
        resolved: thread.isResolved,
        viewerCanReply: thread.viewerCanReply,
        viewerCanResolve: thread.viewerCanResolve,
        comments: thread.comments.nodes.flatMap((comment) =>
          comment
            ? [
                {
                  id: comment.id,
                  author: toActor(comment.author, viewerLogin),
                  body: comment.body,
                  createdAt: comment.createdAt,
                  updatedAt: comment.updatedAt,
                  url: comment.url,
                  viewerDidAuthor: comment.viewerDidAuthor,
                  reviewId: comment.pullRequestReview?.id,
                  diffHunk: comment.diffHunk ?? undefined,
                },
              ]
            : [],
        ),
      },
    ];
  });
}

function mapReviews(
  nodes: NonNullable<
    NonNullable<
      NonNullable<PrWorkspaceGraphQL['repository']>['pullRequest']
    >['reviews']
  >['nodes'],
  viewerLogin: string,
): PrReviewSummary[] {
  // GitHub returns historical submissions. Only the latest effective review per author
  // contributes to readiness; otherwise an old CHANGES_REQUESTED continues to block
  // after that reviewer approved a later revision.
  const latestByAuthor = new Map<string, PrReviewSummary>();
  const anonymous: PrReviewSummary[] = [];
  for (const review of nodes) {
    if (!review) continue;
    const mapped: PrReviewSummary = {
      id: review.id,
      author: toActor(review.author, viewerLogin),
      state: normalizeReviewState(review.state),
      body: review.body,
      submittedAt: review.submittedAt ?? undefined,
      url: review.url,
    };
    const login = mapped.author?.login;
    if (!login) {
      anonymous.push(mapped);
      continue;
    }
    const previous = latestByAuthor.get(login);
    const previousTime = previous?.submittedAt
      ? Date.parse(previous.submittedAt)
      : Number.NEGATIVE_INFINITY;
    const currentTime = mapped.submittedAt
      ? Date.parse(mapped.submittedAt)
      : Number.NEGATIVE_INFINITY;
    if (!previous || currentTime >= previousTime) {
      latestByAuthor.set(login, mapped);
    }
  }
  return [...latestByAuthor.values(), ...anonymous];
}

function mapChecks(
  rollup: NonNullable<
    NonNullable<
      NonNullable<PrWorkspaceGraphQL['repository']>['pullRequest']
    >['commits']
  >['nodes'][number] extends infer CommitNode
    ? CommitNode extends { commit: { statusCheckRollup: infer Rollup } }
      ? Rollup
      : never
    : never,
): PullRequestWorkspaceSnapshot['checks'] {
  const contexts = rollup?.contexts.nodes ?? [];
  const checks = contexts.flatMap((context, index): PrCheckRun[] => {
    if (!context) return [];
    const rawStatus = (
      context.status ??
      (context.state === 'PENDING' ? 'IN_PROGRESS' : 'COMPLETED')
    ).toLowerCase();
    const status =
      rawStatus === 'completed'
        ? 'completed'
        : ['queued', 'waiting', 'requested', 'pending'].includes(rawStatus)
          ? 'queued'
          : 'in_progress';
    return [
      {
        id: context.id ?? `${context.__typename}:${index}`,
        name: context.name ?? context.context ?? 'GitHub status',
        status,
        conclusion:
          (context.conclusion ?? context.state ?? null)?.toLowerCase() ?? null,
        detailsUrl: context.detailsUrl ?? context.targetUrl ?? undefined,
        required: false,
      },
    ];
  });
  const successful = checks.filter(
    (check) => check.conclusion === 'success',
  ).length;
  const pending = checks.filter((check) => check.status !== 'completed').length;
  const skipped = checks.filter((check) =>
    ['skipped', 'neutral', 'stale'].includes(check.conclusion ?? ''),
  ).length;
  const failed = Math.max(0, checks.length - successful - pending - skipped);
  const rawState = rollup?.state?.toUpperCase();
  return {
    state:
      rawState === 'SUCCESS'
        ? 'success'
        : rawState === 'PENDING' || pending > 0
          ? 'pending'
          : rawState === 'FAILURE' || failed > 0
            ? 'failure'
            : 'neutral',
    total: checks.length,
    successful,
    pending,
    failed,
    skipped,
    checks,
  };
}

function splitReviewers(reviewers: PrReviewerSelection[]): {
  users: string[];
  teams: string[];
} {
  return {
    users: reviewers.flatMap((reviewer) =>
      reviewer.kind === 'user' ? [reviewer.login] : [],
    ),
    teams: reviewers.flatMap((reviewer) =>
      reviewer.kind === 'team' ? [reviewer.slug] : [],
    ),
  };
}
