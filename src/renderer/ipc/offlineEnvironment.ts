import type { RendererTransport } from './transport';

// Private to the disposable shell. There is no general-purpose Settings key,
// command string or user-chosen property name in either direction.
export interface OfflineEnvironmentTransport extends RendererTransport {
  readonly disposableWorkspaceReview?: true;
  readonly environmentLifetime?: AbortSignal;
  offlineEnvironment?(
    request: OfflineEnvironmentRequest,
  ): Promise<OfflineEnvironmentState>;
}

export type EnvironmentPairs = [number, number][];
export type EnvironmentServer = {
  server: number;
  args: number[];
  env: EnvironmentPairs;
};
export type EnvironmentSnapshot = {
  env: EnvironmentPairs;
  mcp: EnvironmentServer[];
};
type Lease = { revision: number; token: string };
export type EnvironmentProposal =
  { env: EnvironmentPairs } | { mcp: EnvironmentServer[] } | { reset: true };
export type OfflineEnvironmentRequest =
  | { action: 'read' }
  | (Lease & { action: 'prepare' } & EnvironmentProposal)
  | (Lease & { action: 'commit' | 'cancel' });
export type OfflineEnvironmentState = Lease &
  EnvironmentSnapshot & {
    version: 1;
    pending: boolean;
  };

export const ENVIRONMENT_LIMITS = {
  keys: 4,
  values: 3,
  servers: 2,
  args: 4,
  argumentChoices: 3,
  revision: 1_000_000,
} as const;
const MAX_BYTES = 512;

// Copy only permitted own enumerable data. Never call input iterators, property
// getters or serialization hooks, even on the nested arrays.
function fields(
  value: unknown,
  names: string[],
): Record<string, unknown> | undefined {
  if (
    !value ||
    typeof value !== 'object' ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Reflect.ownKeys(value).length !== names.length
  )
    return;
  const result: Record<string, unknown> = {};
  for (const key of names) {
    const property = Object.getOwnPropertyDescriptor(value, key);
    if (!property?.enumerable || !('value' in property)) return;
    result[key] = property.value;
  }
  return result;
}

function array(value: unknown, limit: number): unknown[] | undefined {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype)
    return;
  const length = Object.getOwnPropertyDescriptor(value, 'length')?.value;
  if (!integer(length, limit) || Reflect.ownKeys(value).length !== length + 1)
    return;
  const result: unknown[] = [];
  for (let i = 0; i < length; i++) {
    const property = Object.getOwnPropertyDescriptor(value, i);
    if (!property?.enumerable || !('value' in property)) return;
    result.push(property.value);
  }
  return result;
}

function integer(value: unknown, max: number, min = 0): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    !Object.is(value, -0) &&
    value >= min &&
    value <= max
  );
}

function pairs(value: unknown): EnvironmentPairs | undefined {
  const rows = array(value, ENVIRONMENT_LIMITS.keys);
  if (!rows) return;
  const result: EnvironmentPairs = [];
  const seen = new Set<number>();
  for (const row of rows) {
    const pair = array(row, 2);
    if (
      !pair ||
      !integer(pair[0], ENVIRONMENT_LIMITS.keys, 1) ||
      !integer(pair[1], ENVIRONMENT_LIMITS.values, 1) ||
      seen.has(pair[0])
    )
      return;
    seen.add(pair[0]);
    result.push([pair[0], pair[1]]);
  }
  return result;
}

function servers(value: unknown): EnvironmentServer[] | undefined {
  const rows = array(value, ENVIRONMENT_LIMITS.servers);
  if (!rows) return;
  const result: EnvironmentServer[] = [];
  for (const row of rows) {
    const server = fields(row, ['server', 'args', 'env']);
    if (!server || !integer(server.server, ENVIRONMENT_LIMITS.servers, 1))
      return;
    const args = array(server.args, ENVIRONMENT_LIMITS.args);
    const env = pairs(server.env);
    if (
      !args?.every((arg): arg is number =>
        integer(arg, ENVIRONMENT_LIMITS.argumentChoices),
      ) ||
      !env
    )
      return;
    result.push({ server: server.server, args, env });
  }
  return result;
}

function lease(value: Record<string, unknown>): Lease | undefined {
  const { revision, token } = value;
  if (
    integer(revision, ENVIRONMENT_LIMITS.revision) &&
    typeof token === 'string' &&
    token.length === 32 &&
    /^[a-f0-9]+$/u.test(token)
  )
    return { revision, token };
  return;
}

function parseRequest(value: unknown): OfflineEnvironmentRequest | undefined {
  if (fields(value, ['action'])?.action === 'read') return { action: 'read' };
  const names = ['action', 'revision', 'token'];
  const follow = fields(value, names);
  if (follow && (follow.action === 'commit' || follow.action === 'cancel')) {
    const owner = lease(follow);
    if (owner && owner.revision < ENVIRONMENT_LIMITS.revision)
      return { action: follow.action, ...owner };
    return;
  }
  for (const key of ['env', 'mcp', 'reset']) {
    const proposal = fields(value, [...names, key]);
    if (proposal?.action !== 'prepare') continue;
    const owner = lease(proposal);
    if (!owner || owner.revision >= ENVIRONMENT_LIMITS.revision) return;
    if (key === 'reset' && proposal.reset === true)
      return { action: 'prepare', ...owner, reset: true };
    if (key === 'env') {
      const env = pairs(proposal.env);
      if (env) return { action: 'prepare', ...owner, env };
    }
    if (key === 'mcp') {
      const mcp = servers(proposal.mcp);
      if (mcp) return { action: 'prepare', ...owner, mcp };
    }
  }
  return;
}

// All reconstructed frames contain bounded ASCII only.
export function offlineEnvironmentRequest(
  value: unknown,
): OfflineEnvironmentRequest | undefined {
  try {
    const request = parseRequest(value);
    if (request && JSON.stringify(request).length <= MAX_BYTES) return request;
  } catch {
    // A throwing descriptor trap is invalid input.
  }
  return;
}

export function offlineEnvironmentReply(
  request: OfflineEnvironmentRequest,
  value: unknown,
): OfflineEnvironmentState | undefined {
  try {
    const data = fields(value, [
      'version',
      'revision',
      'token',
      'pending',
      'env',
      'mcp',
    ]);
    const pending = request.action === 'prepare';
    if (!data || data.version !== 1 || data.pending !== pending) return;
    const owner = lease(data);
    const env = pairs(data.env);
    const mcp = servers(data.mcp);
    if (
      !owner ||
      !env ||
      !mcp ||
      (!owner.revision && (env.length || mcp.length)) ||
      (request.action !== 'read' &&
        (request.token === owner.token ||
          request.revision + Number(request.action === 'commit') !==
            owner.revision))
    )
      return;
    const state = { version: 1 as const, ...owner, pending, env, mcp };
    if (JSON.stringify(state).length <= MAX_BYTES) return state;
  } catch {
    // Neither malformed data nor transport diagnostics belong in the editor.
  }
  return;
}

export function sameEnvironment(
  a: EnvironmentSnapshot,
  b: EnvironmentSnapshot,
): boolean {
  return (
    JSON.stringify(a.env) === JSON.stringify(b.env) &&
    JSON.stringify(a.mcp) === JSON.stringify(b.mcp)
  );
}

export function proposedEnvironment(
  current: EnvironmentSnapshot,
  proposal: EnvironmentProposal,
): EnvironmentSnapshot {
  if ('reset' in proposal) return { env: [], mcp: [] };
  return 'env' in proposal
    ? { env: proposal.env, mcp: current.mcp }
    : { env: current.env, mcp: proposal.mcp };
}
