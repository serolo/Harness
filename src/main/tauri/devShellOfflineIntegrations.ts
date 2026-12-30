// Ordinary User Settings only. Pending sign-in is scoped to a one-use lease.
// No provider, account data, or credential source participates in this flow.
import { randomBytes } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import { types } from 'node:util';
import { AppError } from '../error';
import { exact } from './devShellGitWorkbench';
import {
  CONNECTED,
  DevShellOfflineIntegrationsStore,
  INSPECTION_FAILED,
  integrationsInteger,
  integrationsSuccessor,
  MAX_INTEGRATIONS_REVISION,
  MISSING,
  SIGNED_OUT,
  validIntegrationsSnapshot,
  type IntegrationsSnapshot,
} from './devShellOfflineIntegrationsStore';

export const OFFLINE_INTEGRATIONS_FRAME_BYTES = 1024;
const REQUEST_BYTES = 512;
const REPLY_BYTES = 512;
const REQUEST_MS = 4000;
const PENDING_MS = 120_000;
type Lease = { revision: number; token: string };
type Request =
  | { action: 'read' }
  | (Lease & { action: 'sample'; sample: number })
  | (Lease & {
      action: 'refresh' | 'begin' | 'cancel' | 'complete' | 'logout';
    });
type Reply = IntegrationsSnapshot & Lease & { version: 1; pending: boolean };
type Transition = { state: IntegrationsSnapshot; pending: boolean };

function unavailable(): never {
  throw new AppError('conflict', 'Refresh the offline integration simulation.');
}

function parse(value: unknown): Request | undefined {
  if (!value || typeof value !== 'object' || types.isProxy(value)) return;
  const action = Object.getOwnPropertyDescriptor(value, 'action')?.value;
  if (action === 'read') {
    exact(value, 'action');
    return { action };
  }
  const data = exact(
    value,
    'action',
    'revision',
    'token',
    ...(action === 'sample' ? ['sample'] : []),
  );
  const { revision, token } = data;
  if (
    !integrationsInteger(revision, MAX_INTEGRATIONS_REVISION) ||
    typeof token !== 'string' ||
    token.length !== 32 ||
    !/^[0-9a-f]+$/u.test(token)
  )
    return;
  switch (action) {
    case 'sample':
      if (!integrationsInteger(data.sample, INSPECTION_FAILED)) return;
      return { action, revision, token, sample: data.sample };
    case 'refresh':
    case 'begin':
    case 'cancel':
    case 'complete':
    case 'logout':
      return { action, revision, token };
    default:
      return;
  }
}

export function parseOfflineIntegrations(value: unknown): Request | undefined {
  try {
    const request = parse(value);
    if (request && Buffer.byteLength(JSON.stringify(request)) <= REQUEST_BYTES)
      return request;
  } catch {
    // Never expose descriptor errors or rejected sample data.
  }
  return;
}

// Replay uses the same pure decision on parsed requests. The session checks
// lease ownership and the store independently checks every durable successor.
export function transitionOfflineIntegrations(
  state: IntegrationsSnapshot,
  pending: boolean,
  request: Request,
): Transition | undefined {
  if (!validIntegrationsSnapshot(state) || typeof pending !== 'boolean') return;
  const { revision, status } = state;
  const canBegin = status !== MISSING && revision < MAX_INTEGRATIONS_REVISION;
  if (pending && !canBegin) return;
  if (request.action === 'read') return { state, pending: false };
  if (
    request.revision !== revision ||
    pending !== (request.action === 'cancel' || request.action === 'complete')
  )
    return;
  let nextStatus: number;
  switch (request.action) {
    case 'refresh':
    case 'cancel':
      return { state, pending: false };
    case 'begin':
      return canBegin ? { state, pending: true } : undefined;
    case 'sample':
      if (
        status === CONNECTED ||
        !integrationsInteger(request.sample, INSPECTION_FAILED)
      )
        return;
      nextStatus = request.sample;
      break;
    case 'complete':
      nextStatus = CONNECTED;
      break;
    case 'logout':
      if (status !== CONNECTED) return;
      nextStatus = SIGNED_OUT;
      break;
    default:
      return;
  }
  const next = { revision: revision + 1, status: nextStatus };
  if (!integrationsSuccessor(state, next)) return;
  return { state: next, pending: false };
}

function mainFeed(owner: string) {
  if (typeof owner !== 'string' || !/^main:[1-9][0-9]*$/u.test(owner))
    unavailable();
  const feed = Number(owner.slice('main:'.length));
  if (!Number.isSafeInteger(feed)) unavailable();
  return feed;
}

export class DevShellOfflineIntegrations {
  private readonly store: DevShellOfflineIntegrationsStore;
  private feed = 0;
  private lease?: Lease & { pending: boolean };
  private active?: Request;
  private expiry?: NodeJS.Timeout;
  private expiresAt = Infinity;
  private readonly issued = new Set<string>();

  constructor(
    root: string,
    digest: string,
    private readonly verifyFeed?: (owner: string) => void,
  ) {
    this.store = new DevShellOfflineIntegrationsStore(root, digest);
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
    const integrationsRequest = parseOfflineIntegrations(payload);
    if (!integrationsRequest)
      throw new AppError(
        'invalid_input',
        'Invalid offline integrations request.',
      );
    const feed = mainFeed(owner);
    if (feed < this.feed) unavailable();
    if (integrationsRequest.action === 'read') {
      this.reset();
      this.feed = feed;
    } else if (
      feed !== this.feed ||
      !this.lease ||
      this.lease.token !== integrationsRequest.token ||
      this.lease.revision !== integrationsRequest.revision ||
      this.lease.pending !==
        (integrationsRequest.action === 'cancel' ||
          integrationsRequest.action === 'complete') ||
      (this.active &&
        !(
          integrationsRequest.action === 'cancel' &&
          this.active.action === 'complete'
        ))
    )
      unavailable();

    const deadline = Math.min(performance.now() + REQUEST_MS, this.expiresAt);
    const pending = this.lease?.pending ?? false;
    this.active = integrationsRequest;
    const current = () => {
      this.verifyFeed?.(owner);
      if (
        this.active !== integrationsRequest ||
        this.feed !== feed ||
        performance.now() >= deadline
      )
        unavailable();
    };
    try {
      current();
      // A matching cancellation or a fresh mount can supersede a held
      // completion here. Publication and acknowledgement never yield.
      await setImmediate();
      current();
      const snapshot = this.store.read();
      const result = transitionOfflineIntegrations(
        snapshot,
        pending,
        integrationsRequest,
      );
      if (!result) unavailable();
      const token = randomBytes(16).toString('hex');
      if (this.issued.has(token)) unavailable();
      this.issued.add(token);
      const { revision, status } = result.state;
      const reply: Reply = {
        version: 1,
        revision,
        status,
        pending: result.pending,
        token,
      };
      if (Buffer.byteLength(JSON.stringify(reply)) > REPLY_BYTES) unavailable();
      current();
      if (revision !== snapshot.revision)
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
      if (this.active === integrationsRequest) this.reset();
      unavailable();
    }
  }
}
