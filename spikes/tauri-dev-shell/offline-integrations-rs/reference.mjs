import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');
function section(source, start, end) {
  const first = source.indexOf(start);
  const last = end ? source.indexOf(end, first) : source.length;
  if (first < 0 || last <= first)
    throw Error('Unexpected Integrations reference');
  return source.slice(first, last);
}

// Keep the production pure functions intact. Replace only throwing helpers,
// excluding all broker, React, storage, and application module dependencies.
export function replaySource() {
  const policy = read(
    '../../../src/renderer/features/settings/jiraConnectionPolicy.ts',
  );
  const workbench = read('../../../src/main/tauri/devShellGitWorkbench.ts');
  const store = read(
    '../../../src/main/tauri/devShellOfflineIntegrationsStore.ts',
  );
  const handler = read(
    '../../../src/main/tauri/devShellOfflineIntegrations.ts',
  );
  const pure = [
    "import { isDeepStrictEqual, types } from 'node:util';",
    "function unavailable(): never { throw Error('Rejected sample'); }",
    'const invalid = unavailable;',
    section(policy, 'type Flags ='),
    section(workbench, 'export function exact(', 'export function positive('),
    section(
      store,
      'export const MAX_INTEGRATIONS_REVISION',
      'function unavailable(',
    ),
    section(
      store,
      'export function integrationsInteger(',
      'function encodeIntegrations(',
    ),
    section(handler, 'const REQUEST_BYTES', 'function unavailable('),
    section(handler, 'function parse(', 'function mainFeed('),
  ]
    .join('\n')
    .replaceAll('export ', '');
  return read('./replay.ts').replace(
    /declare function exact[\s\S]+?(?=function decision\()/u,
    () => pure,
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

export function validatorSource() {
  const native = read('../src-tauri/src/offline_integrations.rs');
  const diff = read('../src-tauri/src/diff.rs');
  return (
    [
      '// Verbatim pure extracts from diff.rs and offline_integrations.rs. See reference.mjs.\n',
      'mod diff { use serde_json::Value;\n',
      section(diff, 'pub(crate) fn exact(', 'pub(crate) fn path('),
      '}\n',
      section(
        native,
        'const MAX_REQUEST_BYTES:',
        '#[derive(Clone, Copy, PartialEq, Eq)]\npub struct Ticket',
      ),
    ]
      .join('')
      .trimEnd() + '\n'
  );
}
