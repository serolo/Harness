// The ordinary grant authorizes exactly two overviews. The registration DB
// never supplies analytics facts, even if it happens to contain those tables.
import { sql } from 'kysely';
import type {
  LocalAnalyticsDashboard,
  LocalAnalyticsDashboardQuery,
} from '@shared/observability';
import { openDbAtPath, type AppDatabase } from '../db/openAtPath';
import { ObservabilityAnalyticsRepo } from '../db/repos/observabilityAnalytics';
import { AppError } from '../error';
import {
  ANALYTICS_WORKSPACE,
  seedDevShellAnalytics,
} from './devShellAnalyticsSeed';
import { exact, positive, REQUEST_TIMEOUT } from './devShellGitWorkbench';
import type { DevShellWorkspaceReview } from './devShellWorkspaceReview';

const MAX_RANGE_MS = 366 * 86_400_000;
// Version 2 returns 107 rows per section, about 52 KB with comparisons.
// Leave 2 KiB for authentication, framing and the escaped request ID.
const METRIC_COUNT = 107;
export const ANALYTICS_FRAME_BYTES = 56 * 1024;
const MAX_DASHBOARD_BYTES = ANALYTICS_FRAME_BYTES - 2 * 1024;

function unavailable(): never {
  throw new AppError('conflict', 'Disposable analytics are unavailable.');
}

// Choose the exact scope shape from the comparison so a getter on an
// unvalidated scope is never invoked. Only copy validated primitives.
function parseRequest(payload: unknown) {
  try {
    const envelope = exact(payload, 'feed', 'ticket', 'epoch', 'arg');
    const feed = positive(envelope.feed);
    const ticket = positive(envelope.ticket);
    const epoch = positive(envelope.epoch);
    const { scope, startAt, endAt, comparison } = exact(
      envelope.arg,
      'scope',
      'startAt',
      'endAt',
      'comparison',
    );
    if (
      typeof startAt !== 'number' ||
      !Number.isSafeInteger(startAt) ||
      typeof endAt !== 'number' ||
      !Number.isSafeInteger(endAt) ||
      startAt < 0 ||
      endAt <= startAt ||
      endAt - startAt > MAX_RANGE_MS
    )
      throw new RangeError();
    if (
      comparison === 'previous_period' &&
      exact(scope, 'kind').kind === 'all'
    ) {
      const query = {
        scope: { kind: 'all' },
        startAt,
        endAt,
        comparison,
      } satisfies LocalAnalyticsDashboardQuery;
      return { feed, ticket, epoch, query };
    }
    if (comparison === 'none') {
      const { kind, workspaceId } = exact(scope, 'kind', 'workspaceId');
      if (kind === 'workspace' && workspaceId === ANALYTICS_WORKSPACE) {
        const query = {
          scope: { kind, workspaceId },
          startAt,
          endAt,
          comparison,
        } satisfies LocalAnalyticsDashboardQuery;
        return { feed, ticket, epoch, query };
      }
    }
  } catch {
    // The shared exact-record helpers use workbench-specific diagnostics.
  }
  throw new AppError('invalid_input', 'Invalid disposable analytics request.');
}

async function openAnalytics(epoch: number): Promise<AppDatabase> {
  const db = openDbAtPath(':memory:');
  try {
    await seedDevShellAnalytics(db, epoch);
    await sql`PRAGMA query_only = ON`.execute(db);
    const state = await sql<{ query_only: number }>`PRAGMA query_only`.execute(
      db,
    );
    if (state.rows[0]?.query_only !== 1) unavailable();
    return db;
  } catch {
    await db.destroy();
    unavailable();
  }
}

export class DevShellAnalytics {
  private epoch?: number;
  private feed = 0;
  private readonly latest = { all: 0, workspace: 0 };
  private database?: Promise<AppDatabase>;
  private readonly pending = new Set<Promise<LocalAnalyticsDashboard>>();
  private closing?: Promise<void>;

  constructor(
    private readonly review: Pick<
      DevShellWorkspaceReview,
      'withVerifiedWorkspace'
    >,
  ) {}

  async request(
    payload: unknown,
    deliver?: (dashboard: LocalAnalyticsDashboard) => void,
  ): Promise<LocalAnalyticsDashboard> {
    const { feed, ticket, epoch, query } = parseRequest(payload);
    const domain = query.scope.kind;
    // Reserve before waiting for registration. A later request for the same
    // scope supersedes this one even if it fails its own checkout check.
    this.epoch ??= epoch;
    if (
      this.closing ||
      epoch !== this.epoch ||
      feed < this.feed ||
      ticket <= this.latest[domain]
    )
      unavailable();
    this.feed = feed;
    this.latest[domain] = ticket;
    const deadline = performance.now() + REQUEST_TIMEOUT;
    const current = () => {
      if (
        this.closing ||
        feed !== this.feed ||
        ticket !== this.latest[domain] ||
        performance.now() > deadline
      )
        unavailable();
    };

    const read = this.read(query, epoch, current);
    this.pending.add(read);
    try {
      const dashboard = await read;
      current();
      // No asynchronous gap between the final check and the authenticated write.
      deliver?.(dashboard);
      return dashboard;
    } catch {
      unavailable();
    } finally {
      this.pending.delete(read);
    }
  }

  private async read(
    query: LocalAnalyticsDashboardQuery,
    epoch: number,
    current: () => void,
  ): Promise<LocalAnalyticsDashboard> {
    return this.review.withVerifiedWorkspace(async () => {
      current();
      const opening = (this.database ??= openAnalytics(epoch));
      const db = await opening.catch(() => {
        // Setup closed its failed handle. Only a new request may try again.
        if (this.database === opening) this.database = undefined;
        return unavailable();
      });
      current();
      // Omit the health provider, matching Electron's disconnected fallback.
      const dashboard = await new ObservabilityAnalyticsRepo(db).dashboard(
        query,
      );
      current();
      if (
        dashboard.metrics.length !== METRIC_COUNT ||
        dashboard.catalog.length !== METRIC_COUNT ||
        (query.scope.kind === 'all'
          ? dashboard.periodComparisons?.length !== METRIC_COUNT
          : dashboard.periodComparisons !== undefined) ||
        Buffer.byteLength(JSON.stringify(dashboard)) > MAX_DASHBOARD_BYTES
      )
        unavailable();
      return dashboard;
    });
  }

  close(): Promise<void> {
    this.closing ??= (async () => {
      await Promise.allSettled(this.pending);
      // Failed setup already destroyed its handle before rejecting.
      const db = await this.database?.catch(() => undefined);
      await db?.destroy();
    })();
    return this.closing;
  }
}
