// One authenticated synthetic checkout. A list grants one feed access to
// exact area/destination pairs until the next refresh or mutation attempt.
import type { GitWorkingState } from '@shared/git';
import type { FileDiff } from '@shared/review';
import { AppError } from '../error';
import { DiffGit, tooLarge, unavailable, validPath } from './devShellDiffGit';
import {
  MAX_RESPONSE,
  REQUEST_TIMEOUT,
  exact,
  invalid,
  positive,
  readPreview,
} from './devShellGitWorkbench';
import {
  StagingIndex,
  checkedListing,
  parseStagingPin,
  readCatalog,
  type StagingPin,
} from './devShellGitStagingIndex';
import {
  nextIndex,
  stagingPaths,
  type Catalog,
  type IndexMap,
  type StagingOperation,
} from './devShellGitStagingProjection';

const WORKSPACE = 'dev-workspace';
const MAX_LIVE = 8;
export const STAGING_PHASES = [
  'workflow',
  'before',
  'prepared',
  'after',
] as const;
export type StagingSmoke = (typeof STAGING_PHASES)[number];

export type StagingReceipt = {
  event: 'diff:changed';
  workspaceId: typeof WORKSPACE;
  operation: StagingOperation;
  arg: unknown;
  ticket: number;
  feed: number;
  list: number;
  previous: StagingPin;
  index: StagingPin;
};

type StagingScratch = Pick<
  StagingReceipt,
  'ticket' | 'feed' | 'list' | 'index'
>;

type Listing = {
  ticket: number;
  state: GitWorkingState;
  catalog: Catalog;
  current: IndexMap;
};

function bounded<T>(value: T) {
  if (Buffer.byteLength(JSON.stringify(value)) > MAX_RESPONSE) tooLarge();
  return value;
}

export class DevShellGitStaging {
  private readonly index: StagingIndex;
  private readonly readers = new Map<AbortController, Promise<void>>();
  private writer?: AbortController;
  private listing?: Listing;
  private closed = false;
  private ticket = 0;
  private feed = 0;
  private barrier: boolean;

  constructor(
    repository: string,
    private readonly tree: string,
    profile: string,
    digest: string,
    active: unknown,
    smoke?: StagingSmoke,
    inactive?: unknown,
  ) {
    if (smoke !== undefined && !STAGING_PHASES.includes(smoke)) invalid();
    this.barrier = smoke === 'before';
    try {
      this.index = new StagingIndex(
        repository,
        tree,
        profile,
        digest,
        active,
        inactive,
      );
    } catch {
      unavailable();
    }
  }

  private check() {
    if (this.closed) unavailable();
    try {
      this.index.verify();
    } catch {
      // No retry may learn a replacement seal, even after byte restoration.
      this.close();
      unavailable();
    }
  }

  verify() {
    if (this.writer) unavailable();
    this.check();
  }

  revoke() {
    this.listing = undefined;
    for (const owner of this.readers.keys()) owner.abort();
  }

  close() {
    this.closed = true;
    this.revoke();
    this.writer?.abort();
  }

  async invoke(
    channel: string,
    payload: unknown,
    onScratch?: (scratch: StagingScratch) => void,
  ): Promise<GitWorkingState | FileDiff | StagingReceipt> {
    if (this.closed || this.writer) unavailable();
    const refresh = channel === 'git:workingChanges';
    const move = channel === 'git:stage' || channel === 'git:unstage';
    if (!refresh && !move && channel !== 'git:fileChange') invalid();
    const listing = this.listing;
    if (refresh || move) this.revoke();
    const envelope = exact(payload, 'ticket', 'feed', 'arg', 'index', 'list');
    const ticket = positive(envelope.ticket);
    const feed = positive(envelope.feed);
    if (feed < this.feed || ticket <= this.ticket) unavailable();
    this.ticket = ticket;
    const changedFeed = this.feed !== feed;
    this.feed = feed;
    if (changedFeed || this.readers.size >= MAX_LIVE) {
      this.revoke();
      if (!refresh || this.readers.size >= MAX_LIVE) unavailable();
    }
    for (const reader of this.readers.keys()) reader.abort();
    const previous = parseStagingPin(envelope.index);
    const { arg, list } = envelope;
    this.index.accept(previous, refresh);
    const owner = new AbortController();
    let drained: (() => void) | undefined;
    if (move) this.writer = owner;
    else
      this.readers.set(
        owner,
        new Promise((resolve) => {
          drained = resolve;
        }),
      );
    const timer = setTimeout(() => owner.abort(), REQUEST_TIMEOUT);
    const verify = () => {
      if (owner.signal.aborted || this.ticket !== ticket) unavailable();
      this.check();
    };
    try {
      verify();
      const git = new DiffGit(this.tree, verify, owner.signal, previous.slot);
      if (refresh) {
        if (list !== 0 || exact(arg, 'workspaceId').workspaceId !== WORKSPACE)
          invalid();
        const seed = new DiffGit(this.tree, verify, owner.signal, 'seed');
        const { catalog, current } = await readCatalog(this.tree, git, seed);
        const state = bounded(await checkedListing(git, catalog, current));
        verify();
        // The returned DTO never owns the session's authorization records.
        this.listing = {
          ticket,
          state: structuredClone(state),
          catalog,
          current,
        };
        return state;
      }
      if (!listing || list !== listing.ticket) unavailable();
      if (move) {
        const { state, catalog, current } = listing;
        const paths = stagingPaths(arg);
        const selection = structuredClone(arg);
        const expected = nextIndex(channel, paths, state, catalog, current);
        // Cancellation is synchronous, process exit is not. Never reuse a
        // slot until every superseded Git child has closed its last pipe.
        await Promise.all(this.readers.values());
        verify();
        const hold = this.barrier;
        this.barrier = false;
        const index = await this.index.prepare(
          owner.signal,
          verify,
          catalog,
          current,
          expected,
          hold,
          (pin) => onScratch?.({ ticket, feed, list, index: pin }),
        );
        verify();
        return {
          event: 'diff:changed',
          workspaceId: WORKSPACE,
          operation: channel,
          arg: selection,
          ticket,
          feed,
          list,
          previous,
          index,
        };
      }
      const { area, path, workspaceId } = exact(
        arg,
        'workspaceId',
        'area',
        'path',
      );
      if (
        workspaceId !== WORKSPACE ||
        (area !== 'staged' && area !== 'unstaged') ||
        !validPath(path)
      )
        invalid();
      const entry = listing.state[area].find((row) => row.path === path);
      if (!entry) invalid();
      const file = await readPreview(git, this.tree, area, entry);
      verify();
      return bounded(file);
    } catch (error) {
      verify();
      if (error instanceof AppError) throw error;
      throw new AppError('git', 'Unable to verify the disposable Git index.');
    } finally {
      clearTimeout(timer);
      if (this.writer === owner) this.writer = undefined;
      this.readers.delete(owner);
      drained?.();
    }
  }
}
