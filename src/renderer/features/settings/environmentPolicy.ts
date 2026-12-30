// The live editor uses strings. The simulator shares its ordering and duplicate
// rules on numeric selectors, without ever projecting a runnable command.
import type { McpServerConfig } from '@shared/harness';

export type EnvPair = [string, string];
export type SamplePair = [number, number];
export interface McpServerDraft {
  name: string;
  command: string;
  args: string[];
  env: EnvPair[];
}

type Selector = string | number;

function nonblank<K extends Selector>(key: K): boolean {
  return key !== '' && key !== 0;
}

// Map keeps the first position of each key but the last assigned value.
// Numeric object keys would sort by key and silently reorder the sample rows.
function orderedPairs<K extends Selector>(pairs: [K, K][]): Map<K, K> {
  const ordered = new Map<K, K>();
  for (const [key, value] of pairs) if (nonblank(key)) ordered.set(key, value);
  return ordered;
}

export function envRecord(pairs: EnvPair[]): Record<string, string> {
  const record: Record<string, string> = {};
  for (const [key, value] of orderedPairs(pairs)) record[key] = value;
  return record;
}

export function normalizeSamples(pairs: SamplePair[]): SamplePair[] {
  return Array.from(orderedPairs(pairs));
}

export function mcpDraft(server: McpServerConfig): McpServerDraft {
  return {
    name: server.name,
    command: server.command,
    args: server.args ?? [],
    env: Object.entries(server.env ?? {}),
  };
}

export function mcpConfig(server: McpServerDraft): McpServerConfig {
  const env = envRecord(server.env);
  return {
    name: server.name,
    command: server.command,
    ...(server.args.length === 0 ? {} : { args: server.args }),
    ...(Object.keys(env).length === 0 ? {} : { env }),
  };
}

export function duplicateMcpEnvKeys<K extends Selector>(server: {
  env: [K, K][];
}): Set<K> {
  const seen = new Set<K>();
  const duplicates = new Set<K>();
  for (const [key] of server.env) {
    if (!nonblank(key)) continue;
    if (seen.has(key)) duplicates.add(key);
    else seen.add(key);
  }
  return duplicates;
}

export function hasDuplicateMcpEnvKeys<K extends Selector>(
  servers: { env: [K, K][] }[],
): boolean {
  return servers.some((server) => duplicateMcpEnvKeys(server).size > 0);
}

// Only an explicit toggle can reveal one row. Every draft or lease transition
// omits the target, including a refresh that returns identical contents.
export function nextReveal(
  current: number | null,
  target?: number,
): number | null {
  return target === undefined || target === current ? null : target;
}
