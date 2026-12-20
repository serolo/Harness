// The verification harness replaces the declarations with byte-checked pure
// production sections before Rust Anything records this single entry point.
declare function exact(
  value: unknown,
  ...keys: string[]
): Record<string, unknown>;
type Flags = { available?: boolean; authenticated?: boolean };
type IntegrationsSnapshot = { revision: number; status: number };
declare function jiraConnectionPolicy(
  status: Flags | null,
  busy: boolean,
): unknown;
declare function offlineJiraStatus(status: 0 | 1 | 2 | 3 | 4): Flags;
declare function integrationsInteger(
  value: unknown,
  maximum: number,
): value is number;
declare function validIntegrationsSnapshot(
  value: unknown,
): value is IntegrationsSnapshot;
declare function parseOfflineIntegrations(value: unknown): unknown;
declare function transitionOfflineIntegrations(
  state: IntegrationsSnapshot,
  pending: boolean,
  request: unknown,
): { state: IntegrationsSnapshot; pending: boolean } | undefined;
declare function isDeepStrictEqual(a: unknown, b: unknown): boolean;

function decision(sample: Record<string, unknown>) {
  if (sample.kind === 'policy' || sample.kind === 'offline') {
    const { status, busy } = exact(sample, 'kind', 'status', 'busy');
    if (typeof busy !== 'boolean') throw Error('Busy');
    if (sample.kind === 'offline') {
      if (!integrationsInteger(status, 4)) throw Error('Status');
      const flags = offlineJiraStatus(status as 0 | 1 | 2 | 3 | 4);
      return { flags, policy: jiraConnectionPolicy(flags, busy) };
    }
    if (
      status !== null &&
      (typeof status !== 'object' ||
        Array.isArray(status) ||
        Object.entries(status).some(
          ([key, value]) =>
            !['available', 'authenticated'].includes(key) ||
            typeof value !== 'boolean',
        ))
    )
      throw Error('Flags');
    return jiraConnectionPolicy(status as Flags | null, busy);
  }
  if (sample.kind === 'request') {
    const { request, lease } = exact(sample, 'kind', 'request', 'lease');
    if (!integrationsInteger(lease, 4)) throw Error('Lease');
    return Boolean(parseOfflineIntegrations(wire(request, lease)));
  }
  if (sample.kind !== 'transition' && sample.kind !== 'recovery')
    throw Error('Kind');
  const recovery = sample.kind === 'recovery';
  const { state, pending, request, actual, dispatched } = exact(
    sample,
    'kind',
    'state',
    'pending',
    'request',
    ...(recovery ? ['actual', 'dispatched'] : []),
  );
  if (
    typeof pending !== 'boolean' ||
    (recovery && typeof dispatched !== 'boolean')
  )
    throw Error('Envelope');
  const parsed = parseOfflineIntegrations(wire(request, 1));
  if (!parsed || !validIntegrationsSnapshot(state)) return null;
  const result = transitionOfflineIntegrations(state, pending, parsed);
  if (!result) return null;
  if (!recovery) return result;
  // This is an independent expectation for the broker's lost-reply rule.
  // Predicting a successor cannot authorize a read before dispatch.
  return (
    validIntegrationsSnapshot(actual) &&
    (isDeepStrictEqual(state, actual) ||
      (dispatched && isDeepStrictEqual(result.state, actual)))
  );
}

// Use synthetic lease variants so even the rejection corpus contains no tokens.
function wire(request: unknown, lease: number) {
  if (
    !request ||
    typeof request !== 'object' ||
    Array.isArray(request) ||
    Object.hasOwn(request, 'token')
  )
    throw Error('Request');
  if (
    lease === 0 ||
    (lease === 1 && 'action' in request && request.action === 'read')
  )
    return request;
  return {
    ...request,
    token: ['', '0'.repeat(32), 'x'.repeat(32), 'a'.repeat(31), '0'.repeat(33)][
      lease
    ],
  };
}
export function replay(encoded: string): string {
  if (typeof encoded !== 'string' || Buffer.byteLength(encoded) > 1024)
    return '';
  try {
    const sample = JSON.parse(encoded);
    // Match serde_json's lexical object order. Ordered entries stay arrays.
    return JSON.stringify(decision(sample), (_key, value) => {
      if (!value || typeof value !== 'object' || Array.isArray(value))
        return value;
      return Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((key) => [key, value[key]]),
      );
    });
  } catch {
    return '';
  }
}
