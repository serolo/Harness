import type { PrSummary } from '@shared/github';

export interface PullRequestPresentation {
  iconClass: string;
  badgeClass: string;
}

const presentations = {
  open: {
    iconClass: 'text-pr-open',
    badgeClass: 'bg-pr-open-muted text-pr-open',
  },
  merged: {
    iconClass: 'text-pr-merged',
    badgeClass: 'bg-pr-merged-muted text-pr-merged',
  },
  closed: {
    iconClass: 'text-pr-closed',
    badgeClass: 'bg-pr-closed-muted text-pr-closed',
  },
  queued: {
    iconClass: 'text-pr-queued',
    badgeClass: 'bg-pr-queued-muted text-pr-queued',
  },
  draft: {
    iconClass: 'text-pr-draft',
    badgeClass: 'bg-pr-draft-muted text-pr-draft',
  },
  unknown: {
    iconClass: 'text-fg-3',
    badgeClass: 'bg-bg-4 text-fg-2',
  },
} satisfies Record<string, PullRequestPresentation>;

/** Map GitHub lifecycle metadata to the same colors used by PR state icons. */
export function pullRequestPresentation(
  pullRequest: PrSummary,
): PullRequestPresentation {
  const state = pullRequest.state?.trim().toLowerCase();
  if (state === 'merged') return presentations.merged;
  if (state === 'closed') return presentations.closed;
  if (state === 'queued' || pullRequest.mergeQueueState) {
    return presentations.queued;
  }
  if (pullRequest.draft) return presentations.draft;
  if (state === 'open') return presentations.open;
  return presentations.unknown;
}

function humanizeGithubState(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function pullRequestStatus(pullRequest: PrSummary): string {
  const state = pullRequest.state?.toLowerCase();
  if (state === 'merged') return 'Merged';
  if (state === 'closed') return 'Closed';
  if (state === 'queued' || pullRequest.mergeQueueState) return 'Queued';
  if (pullRequest.draft) return 'Draft';
  if (state === 'open') return 'Open';
  return state ? humanizeGithubState(state) : 'Unknown';
}

export function pullRequestWorkSignal(pullRequest: PrSummary): string | null {
  const state = pullRequest.state?.toLowerCase();
  if (state === 'merged' || state === 'closed') return null;
  if (pullRequest.mergeQueueState) {
    return `Queue: ${humanizeGithubState(pullRequest.mergeQueueState)}`;
  }
  if (pullRequest.draft) return null;
  const mergeability: Record<string, string> = {
    clean: 'Mergeable',
    dirty: 'Conflicts',
    blocked: 'Blocked',
    behind: 'Behind base',
    unstable: 'Checks failing',
    has_hooks: 'Waiting on hooks',
    unknown: 'Checking mergeability',
  };
  return mergeability[pullRequest.mergeableState.toLowerCase()] ?? null;
}
