import type { RendererTransport } from './transport';

// This extension is private to ordinary disposable User Settings. Neither a
// provider identifier nor a user-supplied string can enter the protocol.
export interface OfflineIntegrationsTransport extends RendererTransport {
  readonly disposableWorkspaceReview?: true;
  readonly integrationsLifetime?: AbortSignal;
  offlineIntegrations?(
    request: OfflineIntegrationsRequest,
  ): Promise<OfflineIntegrationsState>;
}

export const MAX_INTEGRATIONS_REVISION = 1_000_000;
const PAYLOAD_BYTES = 512;
type Lease = { revision: number; token: string };
export type IntegrationSample = 0 | 1 | 2 | 3;
export type OfflineIntegrationsRequest =
  | { action: 'read' }
  | (Lease & { action: 'sample'; sample: IntegrationSample })
  | (Lease & {
      action: 'refresh' | 'begin' | 'cancel' | 'complete' | 'logout';
    });
export type OfflineIntegrationsState = Lease & {
  version: 1;
  status: IntegrationSample | 4;
  pending: boolean;
};

// Rebuild from own data descriptors only. Do not invoke getters or serialize
// input, even when rejecting extra, non-enumerable or symbol properties.
function fields(value: unknown, names: string[]) {
  if (
    !value ||
    typeof value !== 'object' ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Reflect.ownKeys(value).length !== names.length
  )
    return;
  const data: Record<string, unknown> = {};
  for (const name of names) {
    const field = Object.getOwnPropertyDescriptor(value, name);
    if (!field?.enumerable || !('value' in field)) return;
    data[name] = field.value;
  }
  return data;
}

function integer(value: unknown, max: number): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    !Object.is(value, -0) &&
    value >= 0 &&
    value <= max
  );
}

function lease({
  revision,
  token,
}: Record<string, unknown>): Lease | undefined {
  if (
    integer(revision, MAX_INTEGRATIONS_REVISION) &&
    typeof token === 'string' &&
    /^[0-9a-f]{32}$/u.test(token)
  )
    return { revision, token };
  return;
}

function parse(value: unknown): OfflineIntegrationsRequest | undefined {
  if (fields(value, ['action'])?.action === 'read') return { action: 'read' };
  const keys = ['action', 'revision', 'token'];
  const data = fields(value, keys) ?? fields(value, [...keys, 'sample']);
  if (!data) return;
  const owner = lease(data);
  if (!owner) return;
  const { action, sample } = data;
  if (action === 'sample') {
    if (integer(sample, 3))
      return { action, ...owner, sample: sample as IntegrationSample };
    return;
  }
  if (
    !Object.hasOwn(data, 'sample') &&
    (action === 'refresh' ||
      action === 'begin' ||
      action === 'cancel' ||
      action === 'complete' ||
      action === 'logout')
  )
    return { action, ...owner };
  return;
}

export function offlineIntegrationsRequest(
  value: unknown,
): OfflineIntegrationsRequest | undefined {
  try {
    const request = parse(value);
    // Only bounded ASCII primitives survive the projection.
    if (request && JSON.stringify(request).length <= PAYLOAD_BYTES)
      return request;
  } catch {
    // A throwing descriptor trap is invalid input.
  }
  return;
}

export function acceptsIntegrationAction(
  state: OfflineIntegrationsState | undefined,
  request: OfflineIntegrationsRequest,
): boolean {
  const { action } = request;
  if (action === 'read') return true;
  if (
    !state ||
    request.token !== state.token ||
    request.revision !== state.revision ||
    state.pending !== (action === 'cancel' || action === 'complete')
  )
    return false;
  if (action === 'refresh') return true;
  if (state.revision === MAX_INTEGRATIONS_REVISION) return false;
  if (action === 'sample')
    return state.status !== 4 && request.sample !== state.status;
  if (action === 'logout') return state.status === 4;
  return state.status !== 1;
}

export function integrationPublication(request: OfflineIntegrationsRequest) {
  switch (request.action) {
    case 'sample':
      return request.sample;
    case 'complete':
      return 4;
    case 'logout':
      return 0;
    default:
      return undefined;
  }
}

export function offlineIntegrationsReply(
  request: OfflineIntegrationsRequest,
  value: unknown,
  before?: OfflineIntegrationsState,
): OfflineIntegrationsState | undefined {
  try {
    const data = fields(value, [
      'version',
      'revision',
      'status',
      'pending',
      'token',
    ]);
    const pending = request.action === 'begin';
    if (!data || data.version !== 1 || data.pending !== pending) return;
    const owner = lease(data);
    const { status } = data;
    if (
      !owner ||
      !integer(status, 4) ||
      (!owner.revision && status !== 0) ||
      (pending &&
        (status === 1 || owner.revision === MAX_INTEGRATIONS_REVISION)) ||
      (before &&
        (before.token === owner.token ||
          !acceptsIntegrationAction(before, request)))
    )
      return;
    if (request.action === 'read') {
      if (
        before &&
        (owner.revision < before.revision ||
          (owner.revision === before.revision && status !== before.status))
      )
        return;
    } else {
      const publication = integrationPublication(request);
      const expected = publication ?? before?.status;
      if (
        owner.token === request.token ||
        owner.revision !==
          request.revision + Number(publication !== undefined) ||
        (expected !== undefined && status !== expected)
      )
        return;
    }
    const state: OfflineIntegrationsState = {
      version: 1,
      revision: owner.revision,
      status: status as OfflineIntegrationsState['status'],
      pending,
      token: owner.token,
    };
    if (JSON.stringify(state).length <= PAYLOAD_BYTES) return state;
  } catch {
    // No response payload or diagnostic may reach the UI.
  }
  return;
}
