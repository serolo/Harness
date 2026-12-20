// Ordinary User Settings only. A lease owns an inert, unpublished proposal.
// Neither the samples nor their labels enter the effective Settings tree.
import { randomBytes } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import { types } from 'node:util';
import { AppError } from '../error';
import { exact } from './devShellGitWorkbench';
import {
  DevShellOfflineEnvironmentStore,
  environmentInteger,
  environmentPairs,
  environmentServers,
  environmentSuccessor,
  MAX_ENVIRONMENT_REVISION,
  type EnvironmentSnapshot,
} from './devShellOfflineEnvironmentStore';

export const OFFLINE_ENVIRONMENT_FRAME_BYTES = 1024;
const REQUEST_BYTES = 512;
const REPLY_BYTES = 512;
const REQUEST_MS = 4000;
const PENDING_MS = 120_000;
type Lease = { revision: number; token: string };
type Proposal =
  | Pick<EnvironmentSnapshot, 'env'>
  | Pick<EnvironmentSnapshot, 'mcp'>
  | { reset: true };
type Request =
  | { action: 'read' }
  | (Lease & { action: 'prepare' } & Proposal)
  | (Lease & { action: 'commit' | 'cancel' });
type Reply = EnvironmentSnapshot & Lease & { version: 1; pending: boolean };
type Transition = { state: EnvironmentSnapshot; pending?: EnvironmentSnapshot };

function unavailable(): never {
  throw new AppError(
    'conflict',
    'Refresh the offline configuration simulation.',
  );
}

function parse(value: unknown): Request | undefined {
  if (!value || typeof value !== 'object' || types.isProxy(value)) return;
  const action = Object.getOwnPropertyDescriptor(value, 'action')?.value;
  if (action === 'read') {
    exact(value, 'action');
    return { action };
  }
  const field =
    action === 'prepare'
      ? ['env', 'mcp', 'reset'].find((name) => Object.hasOwn(value, name))
      : undefined;
  const data = exact(
    value,
    'action',
    'token',
    'revision',
    ...(field ? [field] : []),
  );
  const revision = environmentInteger(
    data.revision,
    MAX_ENVIRONMENT_REVISION - 1,
  );
  const { token } = data;
  if (
    typeof token !== 'string' ||
    token.length !== 32 ||
    !/^[0-9a-f]+$/u.test(token)
  )
    return;
  if (action === 'commit' || action === 'cancel')
    return { action, revision, token };
  if (action !== 'prepare') return;
  if (field === 'env')
    return { action, revision, token, env: environmentPairs(data.env) };
  if (field === 'mcp')
    return { action, revision, token, mcp: environmentServers(data.mcp) };
  if (field === 'reset' && data.reset === true)
    return { action, revision, token, reset: true };
  return;
}

export function parseOfflineEnvironment(value: unknown): Request | undefined {
  try {
    const request = parse(value);
    if (request && Buffer.byteLength(JSON.stringify(request)) <= REQUEST_BYTES)
      return request;
  } catch {
    // Keep descriptor and catalog validation failures private.
  }
  return;
}

// Accept only a previously validated request. The lease is checked separately
// so the policy can also be replayed without a running sidecar or filesystem.
export function transitionOfflineEnvironment(
  state: EnvironmentSnapshot,
  pending: EnvironmentSnapshot | undefined,
  request: Request,
): Transition | undefined {
  if (request.action === 'read') return { state };
  if (request.revision !== state.revision) return;
  if (request.action !== 'prepare') {
    if (!pending || !environmentSuccessor(state, pending)) return;
    return { state: request.action === 'commit' ? pending : state };
  }
  if (pending) return;
  const next = {
    revision: state.revision + 1,
    env: 'reset' in request ? [] : 'env' in request ? request.env : state.env,
    mcp: 'reset' in request ? [] : 'mcp' in request ? request.mcp : state.mcp,
  };
  if (!environmentSuccessor(state, next)) return;
  return { state, pending: next };
}

function mainFeed(owner: string) {
  if (typeof owner !== 'string' || !/^main:[1-9][0-9]*$/u.test(owner))
    unavailable();
  const feed = Number(owner.slice('main:'.length));
  if (!Number.isSafeInteger(feed)) unavailable();
  return feed;
}

export class DevShellOfflineEnvironment {
  private readonly store: DevShellOfflineEnvironmentStore;
  private feed = 0;
  private lease?: Lease & { pending?: EnvironmentSnapshot };
  private active?: Request;
  private expiry?: NodeJS.Timeout;
  private expiresAt = Infinity;
  private readonly issued = new Set<string>();

  constructor(
    root: string,
    digest: string,
    private readonly verifyFeed?: (owner: string) => void,
  ) {
    this.store = new DevShellOfflineEnvironmentStore(root, digest);
  }

  private reset() {
    clearTimeout(this.expiry);
    this.expiresAt = Infinity;
    this.lease = undefined;
    this.active = undefined;
  }

  retire(owner?: string) {
    const last = owner === undefined ? Infinity : mainFeed(owner);
    if (last < this.feed) return;
    this.feed = last + 1;
    this.reset();
  }

  close() {
    this.retire();
    this.issued.clear();
  }

  async request(
    owner: string,
    payload: unknown,
    deliver?: (result: Reply) => void,
  ): Promise<Reply> {
    const environmentRequest = parseOfflineEnvironment(payload);
    if (!environmentRequest)
      throw new AppError(
        'invalid_input',
        'Invalid offline configuration request.',
      );
    const feed = mainFeed(owner);
    if (feed < this.feed) unavailable();
    if (environmentRequest.action === 'read') {
      this.reset();
      this.feed = feed;
    } else if (
      feed !== this.feed ||
      !this.lease ||
      this.lease.token !== environmentRequest.token ||
      this.lease.revision !== environmentRequest.revision ||
      Boolean(this.lease.pending) !==
        (environmentRequest.action !== 'prepare') ||
      (this.active &&
        !(
          environmentRequest.action === 'cancel' &&
          this.active.action === 'commit'
        ))
    )
      unavailable();

    const deadline = Math.min(performance.now() + REQUEST_MS, this.expiresAt);
    const pending = this.lease?.pending;
    this.active = environmentRequest;
    const current = () => {
      this.verifyFeed?.(owner);
      if (
        this.active !== environmentRequest ||
        this.feed !== feed ||
        performance.now() >= deadline
      )
        unavailable();
    };
    try {
      current();
      // Capture the target before yielding. Cancel, Refresh and document
      // retirement supersede a held commit. Publication never yields.
      await setImmediate();
      current();
      const snapshot = this.store.read();
      const result = transitionOfflineEnvironment(
        snapshot,
        pending,
        environmentRequest,
      );
      if (!result) unavailable();
      const token = randomBytes(16).toString('hex');
      if (this.issued.has(token)) unavailable();
      this.issued.add(token);
      const { revision, env, mcp } = result.state;
      // The unchanged sibling can also belong to a prepared successor.
      const reply: Reply = structuredClone({
        version: 1,
        revision,
        token,
        pending: !!result.pending,
        env,
        mcp,
      });
      if (Buffer.byteLength(JSON.stringify(reply)) > REPLY_BYTES) unavailable();
      current();
      if (environmentRequest.action === 'commit')
        this.store.commit(snapshot, result.state, current);
      current();
      deliver?.(reply);
      current();
      this.reset();
      this.lease = { revision, token, pending: result.pending };
      if (result.pending) {
        this.expiresAt = performance.now() + PENDING_MS;
        this.expiry = setTimeout(() => this.reset(), PENDING_MS).unref();
      }
      return reply;
    } catch {
      if (this.active === environmentRequest) this.reset();
      unavailable();
    }
  }
}
