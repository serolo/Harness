import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');

// Rust Anything records one isolated TypeScript file. Pull in the actual
// pure application functions without loading Electron, paths or the database.
export function replaySource() {
  const policy = read(
    '../../../src/main/tauri/devShellProjectRegistrationPolicy.ts',
  );
  const naming = read('../../../src/main/projectDirectoryName.ts');
  const adapter = read('./replay.ts');
  const entry = adapter.indexOf('export function replay(');
  if (
    entry === -1 ||
    !policy.startsWith("import type { Project } from '@shared/models';")
  )
    throw Error('Unexpected registration reference');
  return [
    adapter.slice(0, adapter.indexOf('declare function')),
    policy.slice(policy.indexOf('\n')).replaceAll('export ', ''),
    naming.replaceAll('export ', ''),
    adapter.slice(entry),
  ].join('\n');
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
