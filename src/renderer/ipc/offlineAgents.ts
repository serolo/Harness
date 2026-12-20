import type { DetectResult } from '@shared/harness';
import type { RendererTransport } from './transport';

/** Private Settings extension. The common transport stays independent of simulation. */
export interface OfflineAgentTransport extends RendererTransport {
  /** Presentation hint only. Native admission and the sidecar own the simulation. */
  readonly disposableWorkspaceReview?: true;
  offlineAgents?(request: OfflineAgentRequest): Promise<OfflineAgentState>;
}

export type OfflineAgentProvider = 'claude_code' | 'codex';
const MAX_AGENT_REVISION = 1_000_000;
const MAX_AGENT_REQUEST_BYTES = 256;
const MAX_AGENT_REPLY_BYTES = 512;
const OFFLINE_AGENT_ACTIONS = [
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
type OfflineAgentLease = {
  provider: OfflineAgentProvider;
  revision: number;
  token: string;
};
export type OfflineAgentRequest =
  | { action: 'read'; provider: OfflineAgentProvider }
  | (OfflineAgentLease & { action: (typeof OFFLINE_AGENT_ACTIONS)[number] });
export type OfflineAgentState = OfflineAgentLease &
  Required<Pick<DetectResult, 'installed' | 'authenticated' | 'authMethod'>> & {
    cli: boolean;
    configured: boolean;
    pending: boolean;
    error: boolean;
  };

// Snapshot plain data properties only. Accessors and custom serialization
// must never get a chance to change an approved frame before dispatch.
function agentFields(
  value: unknown,
  fields: string[],
): Record<string, unknown> | undefined {
  if (
    !value ||
    typeof value !== 'object' ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Reflect.ownKeys(value).length !== fields.length
  )
    return;
  const result: Record<string, unknown> = {};
  for (const key of fields) {
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (!field?.enumerable || !('value' in field)) return;
    result[key] = field.value;
  }
  return result;
}

function agentLease({
  provider,
  revision,
  token,
}: Record<string, unknown>): OfflineAgentLease | undefined {
  if (
    (provider === 'claude_code' || provider === 'codex') &&
    typeof revision === 'number' &&
    Number.isSafeInteger(revision) &&
    revision >= 0 &&
    revision <= MAX_AGENT_REVISION &&
    typeof token === 'string' &&
    /^[a-f0-9]{32}$/u.test(token)
  ) {
    return { provider, revision, token };
  }
  return;
}

export function offlineAgentRequest(
  value: unknown,
): OfflineAgentRequest | undefined {
  const read = agentFields(value, ['action', 'provider']);
  if (
    read?.action === 'read' &&
    (read.provider === 'claude_code' || read.provider === 'codex')
  ) {
    return { action: 'read', provider: read.provider };
  }
  const fields = agentFields(value, [
    'action',
    'provider',
    'revision',
    'token',
  ]);
  if (!fields) return;
  const action = OFFLINE_AGENT_ACTIONS.find((item) => item === fields.action);
  const lease = agentLease(fields);
  if (!lease || !action) return;
  // The reconstructed frame contains only bounded ASCII primitives.
  const request = { action, ...lease };
  return JSON.stringify(request).length <= MAX_AGENT_REQUEST_BYTES
    ? request
    : undefined;
}

/** Validate the private reply both at the bridge and before presenting it. */
export function offlineAgentReply(
  request: OfflineAgentRequest,
  value: unknown,
): OfflineAgentState | undefined {
  const fields = agentFields(value, [
    'provider',
    'revision',
    'token',
    'installed',
    'cli',
    'configured',
    'authenticated',
    'authMethod',
    'pending',
    'error',
  ]);
  if (!fields) return;
  const lease = agentLease(fields);
  const { installed, cli, configured, authenticated, pending, error } = fields;
  const authMethod: OfflineAgentState['authMethod'] = configured
    ? 'api_key'
    : cli
      ? 'cli'
      : 'none';
  if (
    !lease ||
    lease.provider !== request.provider ||
    typeof installed !== 'boolean' ||
    typeof cli !== 'boolean' ||
    typeof configured !== 'boolean' ||
    typeof error !== 'boolean' ||
    authenticated !== (configured || cli) ||
    fields.authMethod !== authMethod ||
    pending !== (request.action === 'begin') ||
    (lease.revision === 0 && (!installed || error || authenticated)) ||
    (!installed && error) ||
    ((!installed || error) && (authenticated || pending)) ||
    (pending && authenticated)
  )
    return;
  if (request.action !== 'read') {
    const { action, token, revision } = request;
    const committed = action !== 'begin' && action !== 'cancel';
    if (
      lease.token === token ||
      lease.revision !== revision + Number(committed) ||
      (action !== 'missing' && !installed) ||
      error !== (action === 'error') ||
      (action === 'complete' && (!cli || configured)) ||
      (action === 'configure' && !configured) ||
      (action === 'remove' && configured) ||
      (action === 'disconnect' && cli) ||
      (action === 'missing' && installed) ||
      ((action === 'cancel' || action === 'installed') && authenticated)
    )
      return;
  }
  const reply = {
    ...lease,
    installed,
    cli,
    configured,
    authenticated,
    authMethod,
    pending,
    error,
  };
  return JSON.stringify(reply).length <= MAX_AGENT_REPLY_BYTES
    ? reply
    : undefined;
}
