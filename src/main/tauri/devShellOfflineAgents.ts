// Private ordinary-launch simulation. The live adapters, their environment and
// the application-wide detection cache play no part in this session.
import { randomBytes } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import type { DetectResult } from '@shared/harness';
import { AppError } from '../error';
import {
  resolveClaudeAuthDetails,
  resolveCodexAuthMethod,
} from '../harness/agentAuthMethods';
import { exact } from './devShellGitWorkbench';
import {
  DevShellOfflineAgentStore,
  MAX_AGENT_REVISION,
  type OfflineAgentState,
  type OfflineProvider,
} from './devShellOfflineAgentStore';

export const OFFLINE_AGENTS_FRAME_BYTES = 1024;
const REQUEST_BYTES = 256;
const REPLY_BYTES = 512;
const REQUEST_MS = 4000;
const ATTEMPT_MS = 120_000;
const actions = [
  'read',
  'begin',
  'complete',
  'cancel',
  'configure',
  'remove',
  'disconnect',
  'installed',
  'missing',
  'error',
] as const;
type Action = (typeof actions)[number];
type Detection = Required<Pick<DetectResult, 'authenticated' | 'authMethod'>>;
type Lease = {
  provider: OfflineProvider;
  revision: number;
  token: string;
  pending: boolean;
};
type Reply = Lease & OfflineAgentState & Detection;
type Request =
  | { action: 'read'; provider: OfflineProvider }
  | ({ action: Exclude<Action, 'read'> } & Omit<Lease, 'pending'>);

function unavailable(): never {
  throw new AppError('conflict', 'Refresh the offline agent simulation.');
}

function parse(payload: unknown): Request {
  try {
    const read =
      Object.getOwnPropertyDescriptor(payload, 'action')?.value === 'read';
    const { action, provider, revision, token } = exact(
      payload,
      'action',
      'provider',
      ...(read ? [] : ['revision', 'token']),
    );
    const name = actions.find((candidate) => candidate === action);
    if (provider === 'claude_code' || provider === 'codex') {
      if (read && name === 'read') return { action: name, provider };
      if (
        name &&
        name !== 'read' &&
        !read &&
        typeof revision === 'number' &&
        Number.isSafeInteger(revision) &&
        revision >= 0 &&
        revision <= MAX_AGENT_REVISION &&
        typeof token === 'string' &&
        /^[a-f0-9]{32}$/u.test(token) &&
        Buffer.byteLength(JSON.stringify(payload)) <= REQUEST_BYTES
      )
        return { action: name, provider, revision, token };
    }
  } catch {
    // Keep low-level record validation errors private.
  }
  throw new AppError('invalid_input', 'Invalid offline agent request.');
}

export function detectOfflineAgent(
  provider: OfflineProvider,
  state: OfflineAgentState,
): Detection {
  if (!state.installed || state.error)
    return { authenticated: false, authMethod: 'none' };
  if (provider === 'claude_code')
    return resolveClaudeAuthDetails(
      JSON.stringify({ loggedIn: state.cli }),
      state.configured,
    );
  if (provider !== 'codex') unavailable();
  const authMethod = resolveCodexAuthMethod('', state.configured, state.cli);
  return { authenticated: authMethod !== 'none', authMethod };
}

// Revisions describe durable provider changes only. A pending confirmation is
// scoped to the one-use lease and can never be reconstructed from disk.
export function transitionOfflineAgent(
  state: OfflineAgentState,
  pending: boolean,
  action: string,
  revision: number,
): { state: OfflineAgentState; pending: boolean } | undefined {
  if (action === 'read') return { state, pending: false };
  if (
    revision !== state.revision ||
    pending !== (action === 'complete' || action === 'cancel')
  )
    return;
  if (action === 'cancel') return { state, pending: false };
  const ready = state.installed && !state.error;
  const canConnect = ready && !state.cli && !state.configured;
  if (action === 'begin')
    return canConnect ? { state, pending: true } : undefined;
  if (revision >= MAX_AGENT_REVISION) return;
  const next = { ...state, revision: revision + 1 };
  switch (action) {
    case 'complete':
      if (!canConnect) return;
      next.cli = true;
      break;
    case 'configure':
    case 'remove':
      if (!ready || state.configured === (action === 'configure')) return;
      next.configured = action === 'configure';
      break;
    case 'disconnect':
      if (!ready || !state.cli) return;
      next.cli = false;
      break;
    case 'installed':
    case 'missing':
    case 'error':
      next.installed = action !== 'missing';
      next.error = action === 'error';
      if (
        !state.cli &&
        !state.configured &&
        state.installed === next.installed &&
        state.error === next.error
      )
        return;
      next.cli = next.configured = false;
      break;
    default:
      return;
  }
  return { state: next, pending: false };
}

function mainFeed(owner: string) {
  if (typeof owner !== 'string') unavailable();
  const feed = Number(owner.split(':')[1]);
  if (!/^main:[1-9][0-9]*$/u.test(owner) || !Number.isSafeInteger(feed))
    unavailable();
  return feed;
}

export class DevShellOfflineAgents {
  private readonly store: DevShellOfflineAgentStore;
  private feed = 0;
  private lease?: Lease;
  private expiry?: NodeJS.Timeout;
  private expiresAt = Infinity;
  private active?: Request;

  constructor(
    root: string,
    digest: string,
    private readonly verifyFeed?: (owner: string) => void,
  ) {
    this.store = new DevShellOfflineAgentStore(root, digest);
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
  }

  async request(
    owner: string,
    payload: unknown,
    deliver?: (result: Reply) => void,
  ): Promise<Reply> {
    const request = parse(payload);
    const { provider, action } = request;
    const feed = mainFeed(owner);
    if (feed < this.feed) unavailable();
    if (action === 'read') {
      this.reset();
      this.feed = feed;
    } else if (
      feed !== this.feed ||
      !this.lease ||
      this.lease.provider !== provider ||
      this.lease.token !== request.token ||
      this.lease.revision !== request.revision ||
      (this.active &&
        !(action === 'cancel' && this.active.action === 'complete'))
    ) {
      unavailable();
    }
    const deadline = Math.min(performance.now() + REQUEST_MS, this.expiresAt);
    const pending = this.lease?.pending ?? false;
    this.active = request;
    const current = () => {
      if (
        this.active !== request ||
        this.feed !== feed ||
        performance.now() > deadline
      )
        unavailable();
      this.verifyFeed?.(owner);
    };
    try {
      current();
      // A cancel, replacement read or feed retirement can supersede completion
      // immediately, outside the store. Publication and delivery never yield.
      await setImmediate();
      current();
      const snapshot = this.store.read();
      const state = snapshot[provider];
      const result = transitionOfflineAgent(
        state,
        pending,
        action,
        action === 'read' ? state.revision : request.revision,
      );
      if (!result) unavailable();
      const lease = {
        provider,
        revision: result.state.revision,
        pending: result.pending,
        token: randomBytes(16).toString('hex'),
      };
      const reply = {
        ...lease,
        ...result.state,
        ...detectOfflineAgent(provider, result.state),
      };
      if (Buffer.byteLength(JSON.stringify(reply)) > REPLY_BYTES) unavailable();
      current();
      if (result.state.revision !== state.revision)
        this.store.commit(snapshot, provider, result.state, current);
      current();
      deliver?.(reply);
      this.reset();
      this.lease = lease;
      if (lease.pending) {
        this.expiresAt = performance.now() + ATTEMPT_MS;
        this.expiry = setTimeout(() => this.reset(), ATTEMPT_MS).unref();
      }
      return reply;
    } catch {
      if (this.active === request) this.reset();
      unavailable();
    }
  }
}
