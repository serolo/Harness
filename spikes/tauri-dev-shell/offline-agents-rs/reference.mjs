import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');
function section(source, start, end) {
  const first = source.indexOf(start);
  const last = end ? source.indexOf(end, first) : source.length;
  if (first < 0 || last <= first) throw Error('Unexpected Agents reference');
  return source.slice(first, last);
}

// Assemble the single TypeScript entry Rust Anything records. Exclude all
// application imports, provider discovery, leases, persistence and React.
export function replaySource() {
  const resolver = read('../../../src/main/harness/agentAuthMethods.ts');
  const policy = read(
    '../../../src/renderer/features/settings/agentConnectionPolicy.ts',
  );
  const agents = read('../../../src/main/tauri/devShellOfflineAgents.ts');
  const store = read('../../../src/main/tauri/devShellOfflineAgentStore.ts');
  return read('./replay.ts')
    .replace(
      'function revision',
      `function unavailable(): never {
  throw Error('Unsupported provider');
}
function revision`,
    )
    .replace(
      /declare const MAX_AGENT_REVISION:[\s\S]+?(?=export function replay\()/u,
      () =>
        [
          section(
            store,
            'export const MAX_AGENT_REVISION',
            'export type OfflineProvider',
          ),
          section(agents, 'const actions =', 'type Action ='),
          section(resolver, 'export function resolveClaudeAuthDetails'),
          section(policy, 'export function agentConnectionPolicy'),
          section(
            agents,
            'export function detectOfflineAgent',
            'function mainFeed(',
          ),
        ]
          .join('\n')
          .replaceAll('export ', ''),
    );
}

export function replayModule() {
  return transformSync(replaySource(), {
    format: 'esm',
    loader: 'ts',
    logLevel: 'silent',
  }).code;
}

export async function loadReplay() {
  const module = await import(
    /* @vite-ignore */ 'data:text/javascript;base64,' +
      Buffer.from(replayModule()).toString('base64')
  );
  return module.replay;
}

// Keep the gate's Cargo build self-contained. Compare the checked-in extract
// byte for byte before recording. No filesystem or broker code is linked.
export function validatorSource() {
  const native = read('../src-tauri/src/offline_agents.rs');
  const diff = read('../src-tauri/src/diff.rs');
  return (
    [
      '// Verified verbatim extracts from diff.rs and offline_agents.rs. See reference.mjs.\n',
      'mod diff { use serde_json::Value;\n',
      section(diff, 'pub(crate) fn exact(', 'pub(crate) fn path('),
      '}\n',
      section(native, 'const MAX_REPLY_BYTES:', '#[cfg('),
      section(native, 'const MAX_REVISION:', 'const PENDING_TIMEOUT:'),
      section(
        native,
        '#[derive(Clone, Copy, Deserialize',
        '#[derive(Clone, Copy, PartialEq, Eq)]\npub struct Ticket',
      ),
    ]
      .join('')
      .trimEnd() + '\n'
  );
}
