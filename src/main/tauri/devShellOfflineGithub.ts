// The ordinary launcher authorizes samples only. Never consult the authenticated
// session or resolve a repository, even if the user has a configured account.
import type { IssueListItem, PrListItem } from '@shared/github';
import { AppError } from '../error';
import { exact, positive } from './devShellGitWorkbench';
import type { DevShellWorkspaceReview } from './devShellWorkspaceReview';

export const OFFLINE_GITHUB_FRAME_BYTES = 4096;
const DEADLINE_MS = 4000; // Leave room for delivery inside the local Rust timeout.
const UPDATED = '2026-01-01T00:00:00Z';
const samples = [
  { kind: 'issue', number: 21, title: 'Restore filter focus' },
  {
    kind: 'pull',
    number: 12,
    title: 'Improve offline search',
    author: 'maple',
  },
  { kind: 'pull', number: 123, title: 'Update keyboard shortcuts' },
  { kind: 'issue', number: 214, title: 'Document search tips' },
] as const;

type Read = 'github:getWorkspacePr' | 'github:listPrs' | 'github:listIssues';
type Reply = { disconnected: true } | PrListItem[] | IssueListItem[];

function parse(route: string, payload: unknown) {
  try {
    const envelope = exact(payload, 'feed', 'ticket', 'arg');
    const feed = positive(envelope.feed);
    const ticket = positive(envelope.ticket);
    if (
      (route === 'github:getWorkspacePr' &&
        exact(envelope.arg, 'workspaceId').workspaceId === 'dev-workspace') ||
      ((route === 'github:listPrs' || route === 'github:listIssues') &&
        exact(envelope.arg, 'projectId').projectId === 'dev-project')
    )
      return { feed, ticket, route } as const;
  } catch {
    // Keep the exact-record helpers' workbench diagnostics private.
  }
  throw new AppError('invalid_input', 'Invalid offline GitHub request.');
}

function sampleReply(route: Read): Reply {
  if (route === 'github:getWorkspacePr') return { disconnected: true };
  // Each call projects a fresh list. Pulls must never appear as issues.
  if (route === 'github:listPrs')
    return samples
      .filter((row) => row.kind === 'pull')
      .map((row) => ({
        number: row.number,
        title: row.title,
        url: `https://example.invalid/pull/${row.number}`,
        ...('author' in row ? { author: row.author } : {}),
        updatedAt: UPDATED,
      }));
  return samples
    .filter((row) => row.kind === 'issue')
    .map((row) => ({
      number: row.number,
      title: row.title,
      url: `https://example.invalid/issues/${row.number}`,
      state: 'open',
      updatedAt: UPDATED,
    }));
}

function unavailable(): never {
  throw new AppError('conflict', 'Offline GitHub preview is unavailable.');
}

export class DevShellOfflineGithub {
  private feed = 0;
  private readonly latest = new Map<Read, number>();
  private readonly pending = new Set<Promise<Reply>>();
  private closed = false;

  constructor(
    private readonly review: Pick<
      DevShellWorkspaceReview,
      'withVerifiedWorkspace'
    >,
  ) {}

  async request(
    channel: string,
    payload: unknown,
    deliver?: (value: Reply) => void,
  ): Promise<Reply> {
    const { feed, ticket, route } = parse(channel, payload);
    if (
      this.closed ||
      feed < this.feed ||
      ticket <= (this.latest.get(route) ?? 0)
    )
      unavailable();
    this.feed = feed;
    this.latest.set(route, ticket);
    const deadline = performance.now() + DEADLINE_MS;
    const current = () => {
      if (
        this.closed ||
        this.feed !== feed ||
        this.latest.get(route) !== ticket ||
        performance.now() > deadline
      )
        unavailable();
    };
    // The checkout helper verifies the registration and seal on both sides of
    // the read. Never await between the final ticket check and the wire write.
    const read = this.review.withVerifiedWorkspace(async () => {
      current();
      return sampleReply(route);
    });
    this.pending.add(read);
    try {
      const result = await read;
      current();
      deliver?.(result);
      return result;
    } catch {
      unavailable();
    } finally {
      this.pending.delete(read);
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    await Promise.allSettled(this.pending);
  }
}
