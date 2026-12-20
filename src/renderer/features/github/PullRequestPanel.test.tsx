import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import type { PullRequestWorkspaceSnapshot, PrSummary } from '@shared/github';
import { createQueryClient } from '@renderer/app/providers';
import { PullRequestPanel } from './PullRequestPanel';

const PR: PrSummary = {
  number: 42,
  url: 'https://github.com/acme/repo/pull/42',
  title: 'Ship PR workspace',
  draft: false,
  mergeableState: 'clean',
  state: 'open',
  author: 'alice',
  updatedAt: '2026-11-14T17:00:00Z',
};

const SNAPSHOT: PullRequestWorkspaceSnapshot = {
  workspaceId: 'ws-1',
  viewer: {
    login: 'me',
    viewer: true,
    avatarUrl: 'https://avatars.githubusercontent.com/u/1',
  },
  pullRequest: {
    summary: PR,
    author: { login: 'alice', viewer: false },
    body: 'Body',
    baseBranch: 'main',
    headBranch: 'feature/pr-tab',
    createdAt: '2026-11-14T16:00:00Z',
  },
  activity: {
    items: [
      {
        kind: 'comment',
        id: 'mine',
        author: {
          login: 'me',
          viewer: true,
          avatarUrl: 'https://avatars.githubusercontent.com/u/1',
        },
        body: 'my comment',
        createdAt: '2026-11-14T16:01:00Z',
        viewerDidAuthor: true,
      },
      {
        kind: 'comment',
        id: 'other',
        author: { login: 'bob', viewer: false },
        body: 'other comment',
        createdAt: '2026-11-14T16:02:00Z',
        viewerDidAuthor: false,
      },
      {
        kind: 'review',
        id: 'bot-review',
        author: { login: 'whereto-wizard-bot', viewer: false },
        body: 'Automated review passed.',
        state: 'approved',
        createdAt: '2026-11-14T16:04:00Z',
      },
      {
        kind: 'event',
        id: 'prior-team',
        event: 'review_request_removed',
        actor: { login: 'alice', viewer: false },
        createdAt: '2026-11-14T16:02:30Z',
        reviewer: { kind: 'team', slug: 'platform' },
      },
      {
        kind: 'commit',
        id: 'commit-1',
        oid: '1234567890abcdef',
        abbreviatedOid: '1234567',
        messageHeadline: 'Build the pull request workspace',
        authoredAt: '2026-11-14T15:00:00Z',
        author: { login: 'alice', viewer: false },
      },
    ],
    hasNextPage: false,
    nextCursor: null,
  },
  threads: [
    {
      id: 'thread-1',
      path: 'src/a.ts',
      line: 9,
      resolved: false,
      viewerCanReply: true,
      viewerCanResolve: true,
      comments: [
        {
          id: 'thread-comment',
          author: { login: 'bob', viewer: false },
          body: 'please change this',
          createdAt: '2026-11-14T16:03:00Z',
          viewerDidAuthor: false,
          ...({
            reviewId: 'bot-review',
            diffHunk:
              '@@ -8,2 +8,2 @@ function update()\n-oldValue();\n+return updatedValue;',
          } as { reviewId: string; diffHunk: string }),
        },
      ],
    },
    {
      id: 'standalone-thread',
      path: 'src/standalone.ts',
      line: 11,
      resolved: true,
      viewerCanReply: false,
      viewerCanResolve: false,
      comments: [
        {
          id: 'standalone-thread-comment',
          author: { login: 'carol', viewer: false },
          body: 'Standalone thread',
          createdAt: '2026-11-14T15:30:00Z',
          viewerDidAuthor: false,
        },
      ],
    },
  ],
  reviews: [
    {
      id: 'review-1',
      author: { login: 'carol', viewer: false },
      state: 'approved',
      body: 'LGTM',
      submittedAt: '2026-11-14T16:04:00Z',
    },
  ],
  requestedReviewers: [{ kind: 'user', login: 'dana' }],
  sidebar: {
    assignees: [{ login: 'alice', viewer: false }],
    labels: [
      { name: 'backend', color: '1f6feb' },
      { name: 'documentation', color: 'fef2c0' },
    ],
    milestone: {
      title: 'November release',
      url: 'https://github.com/acme/repo/milestone/1',
    },
    participants: [
      { login: 'alice', viewer: false },
      { login: 'bob', viewer: false },
    ],
  },
  checks: {
    state: 'success',
    total: 1,
    successful: 1,
    pending: 0,
    failed: 0,
    skipped: 0,
    checks: [
      {
        id: 'check-1',
        name: 'tests',
        status: 'completed',
        conclusion: 'success',
        detailsUrl: 'https://github.com/acme/repo/actions/runs/1',
        required: true,
      },
    ],
  },
  capabilities: {
    canComment: true,
    canReview: true,
    canRequestReviewers: true,
    canResolveThreads: true,
    canClose: true,
    canReopen: false,
    canMerge: true,
    canManageMergeQueue: false,
  },
  mergeQueue: { supported: false, eligible: false },
  warnings: [],
  fetchedAt: 1,
};

const MIXED_CHECKS_SNAPSHOT: PullRequestWorkspaceSnapshot = {
  ...SNAPSHOT,
  checks: {
    state: 'failure',
    total: 7,
    successful: 1,
    pending: 3,
    failed: 2,
    skipped: 1,
    checks: [
      {
        id: 'check-running-lint',
        name: 'Lint (backend)',
        status: 'in_progress',
        conclusion: null,
        detailsUrl: 'https://github.com/acme/repo/actions/runs/2',
        required: true,
      },
      {
        id: 'check-running-tests',
        name: 'Tests',
        status: 'in_progress',
        conclusion: null,
        required: false,
      },
      {
        id: 'check-queued-deploy',
        name: 'Deploy preview',
        status: 'queued',
        conclusion: null,
        detailsUrl: 'https://github.com/acme/repo/actions/runs/3',
        required: false,
      },
      {
        id: 'check-successful',
        name: 'Typecheck',
        status: 'completed',
        conclusion: 'success',
        required: false,
      },
      {
        id: 'check-skipped',
        name: 'Optional deploy',
        status: 'completed',
        conclusion: 'skipped',
        required: false,
      },
      {
        id: 'check-cancelled',
        name: 'Superseded build',
        status: 'completed',
        conclusion: 'cancelled',
        required: false,
      },
      {
        id: 'check-failed',
        name: 'Security scan',
        status: 'completed',
        conclusion: 'failure',
        required: false,
      },
    ],
  },
};

function installApi(snapshot: PullRequestWorkspaceSnapshot = SNAPSHOT) {
  const listeners: Record<string, Array<(payload: unknown) => void>> = {};
  const invoke = vi.fn((channel: string, request?: { cursor?: string }) => {
    if (channel === 'github:getPrWorkspace') return Promise.resolve(snapshot);
    if (channel === 'github:addPrComment')
      return Promise.resolve({ snapshot: SNAPSHOT });
    if (channel === 'github:replyPrThread')
      return Promise.resolve({ snapshot: SNAPSHOT });
    if (channel === 'github:setPrThreadResolved')
      return Promise.resolve({ snapshot: SNAPSHOT });
    if (channel === 'github:submitPrReview')
      return Promise.resolve({ snapshot });
    if (channel === 'github:searchPrReviewers' && request?.cursor)
      return Promise.resolve({
        items: [
          {
            kind: 'team',
            slug: 'platform',
            name: 'Platform',
          },
        ],
        hasNextPage: false,
        nextCursor: null,
      });
    if (channel === 'github:searchPrReviewers')
      return Promise.resolve({
        items: [
          {
            kind: 'user',
            login: 'erin',
            displayName: 'Erin Example',
          },
        ],
        hasNextPage: true,
        nextCursor: '2',
      });
    if (channel === 'github:requestPrReviewers')
      return Promise.resolve({ snapshot });
    if (channel === 'github:removePrReviewer')
      return Promise.resolve({ snapshot });
    if (channel === 'github:rerequestPrReview')
      return Promise.resolve({ snapshot });
    if (channel === 'github:setPrState') return Promise.resolve({ snapshot });
    if (channel === 'github:setPrMergeQueue')
      return Promise.resolve({ snapshot });
    if (channel === 'pr:merge') return Promise.resolve(undefined);
    return Promise.resolve(undefined);
  });
  (window as unknown as { api: unknown }).api = {
    invoke,
    on: vi.fn((channel: string, callback: (payload: unknown) => void) => {
      (listeners[channel] ??= []).push(callback);
      return () => {};
    }),
    stream: vi.fn(),
  };
  return { invoke, listeners };
}

function renderPanel() {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <PullRequestPanel workspaceId="ws-1" pullRequest={PR} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  delete (window as unknown as { api?: unknown }).api;
});

describe('PullRequestPanel', () => {
  it('renders the GitHub-style workspace and filters activity by viewer and unresolved state', async () => {
    installApi();
    renderPanel();

    const title = await screen.findByRole('heading', {
      name: 'Ship PR workspace #42',
    });
    expect(title).toHaveClass('text-lg');
    expect(screen.getByTestId('pr-header')).toHaveClass('bg-transparent');
    expect(screen.getByTestId('pr-navigation')).toHaveClass('bg-transparent');
    expect(screen.getByText(/opened on Nov 14/)).toBeInTheDocument();
    expect(screen.getByText('main')).toBeInTheDocument();
    expect(screen.getByText('feature/pr-tab')).toBeInTheDocument();
    const sidebar = screen.getByTestId('pr-review-sidebar');
    expect(within(sidebar).getByText('Activity')).toBeInTheDocument();
    expect(within(sidebar).getByText('Assignees')).toBeInTheDocument();
    expect(within(sidebar).getByTestId('pr-label-backend')).toHaveStyle({
      backgroundColor: '#1f6feb',
      color: '#ffffff',
    });
    expect(within(sidebar).getByTestId('pr-label-documentation')).toHaveStyle({
      backgroundColor: '#fef2c0',
      color: '#ffffff',
    });
    expect(within(sidebar).getByText('November release')).toBeInTheDocument();
    expect(within(sidebar).getByText('Projects')).toBeInTheDocument();
    expect(within(sidebar).getByText('Development')).toBeInTheDocument();
    expect(within(sidebar).getByText('Deployments')).toBeInTheDocument();
    expect(within(sidebar).getByText('Participants')).toBeInTheDocument();
    expect(screen.getByText('my comment')).toBeInTheDocument();
    expect(screen.getByText('other comment')).toBeInTheDocument();
    const review = screen.getByTestId('pr-activity-review');
    expect(review).toHaveTextContent('whereto-wizard-bot');
    expect(review).toHaveTextContent('Bot');
    expect(review).toHaveTextContent('approved');
    expect(review).toHaveTextContent('Automated review passed.');
    expect(within(review).getByLabelText('Approved')).toBeInTheDocument();
    const inlineThread = within(review).getByTestId('pr-thread-thread-1');
    expect(within(inlineThread).getByText('src/a.ts')).toBeInTheDocument();
    expect(within(inlineThread).getByText('Line 9')).toBeInTheDocument();
    expect(
      within(inlineThread).getByTestId('pr-thread-diff-thread-1'),
    ).toHaveTextContent('+return updatedValue;');
    expect(
      within(inlineThread).getByLabelText('Reactions'),
    ).toBeInTheDocument();
    expect(
      within(inlineThread).getByPlaceholderText('Write a reply'),
    ).toBeInTheDocument();
    fireEvent.click(
      within(inlineThread).getByRole('button', {
        name: 'Collapse src/a.ts:9',
      }),
    );
    expect(within(inlineThread).queryByText('please change this')).toBeNull();
    fireEvent.click(
      within(inlineThread).getByRole('button', {
        name: 'Expand src/a.ts:9',
      }),
    );
    expect(within(inlineThread).getByText('please change this')).toBeVisible();
    expect(
      within(review).queryByTestId('pr-thread-standalone-thread'),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('pr-thread-standalone-thread')).toHaveTextContent(
      'src/standalone.ts:11',
    );
    expect(screen.getByTestId('pr-activity-list')).not.toHaveClass(
      'before:absolute',
    );
    const comments = within(
      screen.getByTestId('pr-activity-timeline'),
    ).getAllByTestId('pr-activity-comment');
    expect(comments[0]).toHaveTextContent('other comment');
    expect(comments[1]).toHaveTextContent('my comment');

    fireEvent.click(screen.getByRole('tab', { name: /mine/i }));
    expect(screen.getByText('my comment')).toBeInTheDocument();
    expect(screen.queryByText('other comment')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /unresolved/i }));
    expect(screen.queryByText('my comment')).not.toBeInTheDocument();
    const unresolvedReview = screen.getByTestId('pr-activity-review');
    expect(
      within(unresolvedReview).getByTestId('pr-thread-thread-1'),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId('pr-thread-standalone-thread'),
    ).not.toBeInTheDocument();
  });

  it('submits comments and thread actions through workspace-scoped IPC', async () => {
    const { invoke } = installApi();
    renderPanel();
    await screen.findByText('Ship PR workspace');

    fireEvent.change(screen.getByTestId('pr-comment-input'), {
      target: { value: 'Ready to ship' },
    });
    fireEvent.click(screen.getByTestId('pr-comment-submit'));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('github:addPrComment', {
        workspaceId: 'ws-1',
        body: 'Ready to ship',
      }),
    );

    const thread = screen.getByTestId('pr-thread-thread-1');
    const reply = within(thread).getByLabelText('Reply to src/a.ts:9');
    fireEvent.change(reply, {
      target: { value: 'Fixed' },
    });
    fireEvent.keyDown(reply, { key: 'Enter' });
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('github:replyPrThread', {
        workspaceId: 'ws-1',
        threadId: 'thread-1',
        body: 'Fixed',
      }),
    );

    fireEvent.click(within(thread).getByRole('button', { name: 'Resolve' }));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('github:setPrThreadResolved', {
        workspaceId: 'ws-1',
        threadId: 'thread-1',
        resolved: true,
      }),
    );
  });

  it('submits reviews and manages reviewers through workspace-scoped IPC', async () => {
    const { invoke } = installApi();
    renderPanel();
    await screen.findByText('Ship PR workspace');

    fireEvent.change(screen.getByLabelText('Comment action'), {
      target: { value: 'request_changes' },
    });
    fireEvent.change(screen.getByTestId('pr-comment-input'), {
      target: { value: 'Please add coverage' },
    });
    fireEvent.click(screen.getByTestId('pr-comment-submit'));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('github:submitPrReview', {
        workspaceId: 'ws-1',
        action: 'request_changes',
        body: 'Please add coverage',
      }),
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Request another review from carol' }),
    );
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('github:rerequestPrReview', {
        workspaceId: 'ws-1',
        reviewer: { kind: 'user', login: 'carol' },
      }),
    );
    expect(
      screen.queryByRole('button', {
        name: 'Request another review from dana',
      }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Request another review from platform',
      }),
    );
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('github:rerequestPrReview', {
        workspaceId: 'ws-1',
        reviewer: { kind: 'team', slug: 'platform' },
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remove dana' }));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('github:removePrReviewer', {
        workspaceId: 'ws-1',
        reviewer: { kind: 'user', login: 'dana' },
      }),
    );

    fireEvent.change(screen.getByLabelText('Find reviewer'), {
      target: { value: 'erin' },
    });
    fireEvent.keyDown(screen.getByLabelText('Find reviewer'), {
      key: 'Enter',
    });
    expect(await screen.findByText('Erin Example · @erin')).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith('github:searchPrReviewers', {
      workspaceId: 'ws-1',
      query: 'erin',
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Load more reviewers' }),
    );
    expect(await screen.findByText('Platform · platform')).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith('github:searchPrReviewers', {
      workspaceId: 'ws-1',
      query: 'erin',
      cursor: '2',
    });
    fireEvent.click(screen.getByText('Erin Example · @erin'));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('github:requestPrReviewers', {
        workspaceId: 'ws-1',
        reviewers: [{ kind: 'user', login: 'erin' }],
      }),
    );
  });

  it('opens check details through validated IPC and falls back when an avatar cannot load', async () => {
    const { invoke } = installApi();
    const { container } = renderPanel();
    await screen.findByText('Ship PR workspace');

    const avatar = container.querySelector(
      'img[src="https://avatars.githubusercontent.com/u/1"]',
    );
    expect(avatar).not.toBeNull();
    fireEvent.error(avatar!);
    expect(screen.getAllByText('me')).toHaveLength(2);

    fireEvent.click(screen.getByRole('tab', { name: /checks 1/i }));
    fireEvent.click(screen.getByRole('button', { name: /tests required/i }));
    expect(invoke).toHaveBeenCalledWith('external:openUrl', {
      url: 'https://github.com/acme/repo/actions/runs/1',
    });
  });

  it('uses GitHub-style overview, commits, checks, and files navigation', async () => {
    const { invoke } = installApi();
    renderPanel();

    expect(
      await screen.findByTestId('pr-readiness-overview'),
    ).toHaveTextContent('This pull request is ready to merge');
    expect(screen.getByTestId('pr-body')).toHaveTextContent('Body');

    fireEvent.click(screen.getByRole('tab', { name: /commits 1/i }));
    expect(screen.getByTestId('pr-commits-view')).toHaveTextContent(
      'Build the pull request workspace',
    );
    expect(screen.getByTestId('pr-commits-view')).toHaveTextContent('1234567');

    fireEvent.click(screen.getByRole('tab', { name: /checks 1/i }));
    const checksView = screen.getByTestId('pr-checks-view');
    expect(within(checksView).getByText('1 successful.')).toHaveAttribute(
      'aria-live',
      'polite',
    );
    expect(checksView).not.toHaveTextContent('0 failing');
    expect(checksView).not.toHaveTextContent('0 in progress');
    expect(checksView).not.toHaveTextContent('0 queued');
    expect(checksView).not.toHaveTextContent('0 skipped');

    fireEvent.click(screen.getByRole('tab', { name: /files changed/i }));
    expect(invoke).toHaveBeenCalledWith('github:openPrUrl', {
      url: 'https://github.com/acme/repo/pull/42/files',
    });
  });

  it('separates running and queued checks instead of flattening both into pending', async () => {
    const { invoke } = installApi(MIXED_CHECKS_SNAPSHOT);
    renderPanel();

    await screen.findByTestId('pr-readiness-overview');
    fireEvent.click(screen.getByRole('tab', { name: /checks 7/i }));

    const checksView = screen.getByTestId('pr-checks-view');
    expect(
      within(checksView).getByText(
        '2 failing, 2 in progress, 1 queued, 1 skipped, 1 successful.',
      ),
    ).toHaveAttribute('aria-live', 'polite');
    expect(checksView).toHaveTextContent('1 successful');
    expect(checksView).toHaveTextContent('2 in progress');
    expect(checksView).toHaveTextContent('1 queued');
    expect(checksView).toHaveTextContent('1 skipped');
    expect(checksView).toHaveTextContent('2 failing');

    expect(
      within(checksView)
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual([
      '2 failing checks',
      '2 in progress checks',
      '1 queued check',
      '1 skipped check',
      '1 successful check',
    ]);

    const failingHeading = within(checksView).getByRole('heading', {
      name: '2 failing checks',
    });
    expect(
      within(failingHeading.parentElement!).getByText('Superseded build'),
    ).toBeVisible();

    const inProgressHeading = within(checksView).getByRole('heading', {
      name: '2 in progress checks',
    });
    const inProgressGroup = inProgressHeading.parentElement!;
    expect(within(inProgressGroup).getByText('Lint (backend)')).toBeVisible();
    expect(within(inProgressGroup).getByText('Tests')).toBeVisible();
    expect(
      within(inProgressGroup).queryByText('Deploy preview'),
    ).not.toBeInTheDocument();

    const queuedHeading = within(checksView).getByRole('heading', {
      name: '1 queued check',
    });
    const queuedGroup = queuedHeading.parentElement!;
    expect(within(queuedGroup).getByText('Deploy preview')).toBeVisible();
    expect(within(queuedGroup).queryByText('Tests')).not.toBeInTheDocument();

    fireEvent.click(
      within(inProgressGroup).getByRole('button', {
        name: /lint \(backend\) required/i,
      }),
    );
    expect(invoke).toHaveBeenCalledWith('external:openUrl', {
      url: 'https://github.com/acme/repo/actions/runs/2',
    });
  });

  it('distinguishes active and queued counts in the readiness overview', async () => {
    const activeSnapshot: PullRequestWorkspaceSnapshot = {
      ...MIXED_CHECKS_SNAPSHOT,
      checks: {
        ...MIXED_CHECKS_SNAPSHOT.checks,
        state: 'pending',
        total: 4,
        successful: 1,
        pending: 3,
        failed: 0,
        skipped: 0,
        checks: MIXED_CHECKS_SNAPSHOT.checks.checks.slice(0, 4),
      },
    };
    installApi(activeSnapshot);
    renderPanel();

    const readiness = await screen.findByTestId('pr-readiness-overview');
    expect(readiness).toHaveTextContent("Some checks haven't completed yet");
    expect(readiness).toHaveTextContent('2 in progress');
    expect(readiness).toHaveTextContent('1 queued');
    expect(readiness).toHaveTextContent('1 successful');
    expect(readiness).not.toHaveTextContent('pending');
    expect(readiness).not.toHaveTextContent('0 skipped');
  });

  it('reports a behind branch separately when no checks are active', async () => {
    const behindSnapshot: PullRequestWorkspaceSnapshot = {
      ...SNAPSHOT,
      pullRequest: {
        ...SNAPSHOT.pullRequest,
        summary: {
          ...SNAPSHOT.pullRequest.summary,
          mergeableState: 'behind',
        },
      },
    };
    installApi(behindSnapshot);
    renderPanel();

    const readiness = await screen.findByTestId('pr-readiness-overview');
    expect(readiness).toHaveTextContent(
      'This branch is behind the base branch',
    );
    expect(readiness).toHaveTextContent(
      'Update the branch before this pull request can merge.',
    );
    expect(readiness).not.toHaveTextContent('in progress');
    expect(readiness).not.toHaveTextContent('queued');
  });

  it('keeps failed mutation input and presents the IPC error without an unhandled rejection', async () => {
    const invoke = vi.fn((channel: string) => {
      if (channel === 'github:getPrWorkspace') return Promise.resolve(SNAPSHOT);
      if (channel === 'github:addPrComment') {
        return Promise.reject(new Error('Comment was rejected'));
      }
      return Promise.resolve(undefined);
    });
    (window as unknown as { api: unknown }).api = {
      invoke,
      on: vi.fn(() => () => {}),
      stream: vi.fn(),
    };
    renderPanel();
    await screen.findByText('Ship PR workspace');

    fireEvent.change(screen.getByTestId('pr-comment-input'), {
      target: { value: 'Do not erase this' },
    });
    fireEvent.click(screen.getByTestId('pr-comment-submit'));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Comment was rejected',
    );
    expect(screen.getByTestId('pr-comment-input')).toHaveValue(
      'Do not erase this',
    );
  });

  it('enqueues an eligible pull request through the merge queue action', async () => {
    const queuedSnapshot: PullRequestWorkspaceSnapshot = {
      ...SNAPSHOT,
      capabilities: { ...SNAPSHOT.capabilities, canManageMergeQueue: true },
      mergeQueue: { supported: true, eligible: true },
    };
    const { invoke } = installApi(queuedSnapshot);
    renderPanel();

    fireEvent.click(
      await screen.findByRole('button', { name: 'Merge when ready' }),
    );
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('github:setPrMergeQueue', {
        workspaceId: 'ws-1',
        action: 'enqueue',
      }),
    );
  });

  it('hides or disables actions denied by GitHub capabilities', async () => {
    installApi({
      ...SNAPSHOT,
      threads: SNAPSHOT.threads.map((thread) => ({
        ...thread,
        viewerCanReply: false,
        viewerCanResolve: false,
      })),
      capabilities: {
        canComment: false,
        canReview: false,
        canRequestReviewers: false,
        canResolveThreads: false,
        canClose: false,
        canReopen: false,
        canMerge: false,
        canManageMergeQueue: false,
      },
    });
    renderPanel();

    await screen.findByText('Ship PR workspace');
    expect(screen.queryByTestId('pr-comment-composer')).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText(/Reply to src\/a\.ts/),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Resolve thread' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Find reviewer')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove dana' })).toBeDisabled();
    expect(
      screen.getByText(
        'You do not have permission to manage reviewers for this pull request.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Close pull request' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Merge$/ })).toBeDisabled();
    expect(
      screen.getByText(
        'You do not have permission to merge this pull request.',
      ),
    ).toBeInTheDocument();
  });

  it('requires confirmation before close and direct merge mutations', async () => {
    const { invoke } = installApi();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderPanel();
    await screen.findByText('Ship PR workspace');

    fireEvent.click(screen.getByRole('button', { name: 'Close pull request' }));
    fireEvent.click(screen.getByRole('button', { name: /^Merge$/ }));

    expect(confirm).toHaveBeenCalledTimes(2);
    expect(invoke).not.toHaveBeenCalledWith(
      'github:setPrState',
      expect.anything(),
    );
    expect(invoke).not.toHaveBeenCalledWith('pr:merge', expect.anything());
  });

  it('performs confirmed close and direct merge with the selected strategy', async () => {
    const { invoke } = installApi();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderPanel();
    await screen.findByText('Ship PR workspace');

    fireEvent.click(screen.getByRole('button', { name: 'Close pull request' }));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('github:setPrState', {
        workspaceId: 'ws-1',
        state: 'closed',
      }),
    );

    fireEvent.change(screen.getByLabelText('Merge strategy'), {
      target: { value: 'rebase' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Merge$/ }));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('pr:merge', {
        workspaceId: 'ws-1',
        method: 'rebase',
      }),
    );
  });

  it('shows an actionable error state when the workspace snapshot cannot load', async () => {
    const invoke = vi.fn().mockRejectedValue(new Error('GitHub unavailable'));
    (window as unknown as { api: unknown }).api = {
      invoke,
      on: vi.fn(() => () => {}),
      stream: vi.fn(),
    };
    renderPanel();

    expect(await screen.findByTestId('pr-workspace-error')).toHaveTextContent(
      'GitHub unavailable',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
  });
});
