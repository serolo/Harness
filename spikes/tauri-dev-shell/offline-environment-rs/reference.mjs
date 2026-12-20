import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildSync, transformSync } from 'esbuild';

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');
function section(source, start, end) {
  const first = source.indexOf(start);
  const last = end ? source.indexOf(end, first) : source.length;
  if (first < 0 || last <= first)
    throw Error('Unexpected Environment reference');
  return source.slice(first, last);
}

// Keep the production pure functions intact. Replace only throwing helpers,
// excluding all broker, React, storage, and application module dependencies.
export function replaySource() {
  const policy = read(
    '../../../src/renderer/features/settings/environmentPolicy.ts',
  );
  const workbench = read('../../../src/main/tauri/devShellGitWorkbench.ts');
  const store = read(
    '../../../src/main/tauri/devShellOfflineEnvironmentStore.ts',
  );
  const handler = read('../../../src/main/tauri/devShellOfflineEnvironment.ts');
  const pure = [
    "import { isDeepStrictEqual, types } from 'node:util';",
    "function unavailable(): never { throw Error('Rejected sample'); }",
    'const invalid = unavailable;',
    section(policy, 'export type EnvPair'),
    section(workbench, 'export function exact(', 'export function positive('),
    section(
      store,
      'export const MAX_ENVIRONMENT_REVISION',
      'function unavailable(',
    ),
    section(
      store,
      'export function environmentInteger(',
      'function encodeEnvironment(',
    ),
    section(handler, 'const REQUEST_BYTES', 'function unavailable('),
    section(handler, 'function parse(', 'function mainFeed('),
  ]
    .join('\n')
    .replaceAll('export ', '');
  return read('./replay.ts').replace(
    /declare function exact[\s\S]+?(?=const names =)/u,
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

// The real merged schema is a separate check. Never include zod in the bridge.
export function schemaModule() {
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  return buildSync({
    absWorkingDir: root,
    entryPoints: ['src/main/settings/schema.ts'],
    alias: { '@shared': './src/shared' },
    platform: 'node',
    format: 'esm',
    bundle: true,
    write: false,
    logLevel: 'silent',
  }).outputFiles[0].text;
}

export function validatorSource() {
  const native = read('../src-tauri/src/offline_environment.rs');
  const diff = read('../src-tauri/src/diff.rs');
  return (
    [
      '// Verbatim pure extracts from diff.rs and offline_environment.rs. See reference.mjs.\n',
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
