// Verification-only entry point. The harness injects the actual policy and
// validators at the declarations below before generating the N-API bridge.
type McpServerConfig = {
  name: string;
  command: string;
  args?: string[];
  env?: Record<string, string>;
};

declare function exact(
  value: unknown,
  ...keys: string[]
): Record<string, unknown>;
type Pairs = [number, number][];
type Server = { server: number; args: number[]; env: Pairs };
type EnvPair = [string, string];
declare function envRecord(pairs: EnvPair[]): Record<string, string>;
declare function normalizeSamples(pairs: Pairs): Pairs;
declare function duplicateMcpEnvKeys(server: Server): Set<number>;
declare function hasDuplicateMcpEnvKeys(servers: Server[]): boolean;
declare function mcpDraft(
  server: McpServerConfig,
): Required<Omit<McpServerConfig, 'env'>> & { env: EnvPair[] };
declare function mcpConfig(
  server: ReturnType<typeof mcpDraft>,
): McpServerConfig;
declare function nextReveal(
  current: number | null,
  target?: number,
): number | null;
declare function environmentInteger(
  value: unknown,
  maximum: number,
  minimum?: number,
): number;
declare function environmentServers(value: unknown): Server[];
declare function snapshot(value: unknown): unknown;
declare function parseOfflineEnvironment(value: unknown): unknown;
declare function transitionOfflineEnvironment(
  state: unknown,
  pending: unknown,
  request: unknown,
): unknown;

const names = ['', 'A', 'B', 'C', 'D'];
const values = ['', 'one', 'two', 'three'];
const args = ['', 'one two', 'two', 'three'];

// The wire validator disallows blank and duplicate keys, so validate draft
// selectors individually and let the editor decide how collisions resolve.
function rows(input: unknown): Pairs {
  if (!Array.isArray(input) || input.length > 4) throw Error('Rows');
  return input.map((row) => {
    if (!Array.isArray(row) || row.length !== 2) throw Error('Pair');
    return [environmentInteger(row[0], 4), environmentInteger(row[1], 3, 1)];
  });
}

function live(pairs: Pairs): EnvPair[] {
  return pairs.map(([key, value]) => [names[key], values[value]]);
}

function draft(sample: Record<string, unknown>) {
  const { env, mcp } = exact(sample, 'kind', 'env', 'mcp');
  const pairs = rows(env);
  if (!Array.isArray(mcp) || mcp.length > 2) throw Error('Servers');
  const servers = mcp.map((item) => {
    const server = exact(item, 'server', 'env', 'args');
    const [validated] = environmentServers([{ ...server, env: [] }]);
    return { ...validated, env: rows(server.env) };
  });
  const blocked = hasDuplicateMcpEnvKeys(servers);
  return {
    env: normalizeSamples(pairs),
    live: Object.entries(envRecord(live(pairs))),
    duplicates: servers.map((server) =>
      Array.from(duplicateMcpEnvKeys(server)),
    ),
    mcp: blocked
      ? null
      : servers.map((server) => ({
          ...server,
          env: normalizeSamples(server.env),
        })),
    configs: blocked
      ? null
      : servers.map((server) => {
          const config = mcpDraft({
            name: 'S' + server.server,
            command: 'inert',
          });
          config.env = live(server.env);
          config.args = server.args.map((arg) => args[arg]);
          return mcpConfig(config);
        }),
  };
}

function transition(sample: Record<string, unknown>) {
  const fields = exact(sample, 'kind', 'state', 'pending', 'request');
  const state = snapshot(fields.state);
  const pending =
    fields.pending === null ? undefined : snapshot(fields.pending);
  const request = fields.request;
  if (
    !request ||
    typeof request !== 'object' ||
    Array.isArray(request) ||
    Object.hasOwn(request, 'token')
  )
    throw Error('Request');
  // The correlation field is synthetic and never enters a recording.
  const parsed = parseOfflineEnvironment(
    'action' in request && request.action === 'read'
      ? request
      : { ...request, token: '0'.repeat(32) },
  );
  return parsed
    ? (transitionOfflineEnvironment(state, pending, parsed) ?? null)
    : null;
}

function decision(sample: Record<string, unknown>) {
  if (sample.kind === 'draft') return draft(sample);
  if (sample.kind === 'transition') return transition(sample);
  if (sample.kind !== 'reveal') throw Error('Kind');
  const { current, target } = exact(sample, 'kind', 'current', 'target');
  return nextReveal(
    current === null ? null : environmentInteger(current, 12, 1),
    target === null ? undefined : environmentInteger(target, 12, 1),
  );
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
