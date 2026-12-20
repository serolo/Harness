import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const hash = (text) => createHash('sha256').update(text).digest('hex');

// Only splice the three pure function bodies. Keep even the import graph
// of the Electron repository out of the verification bridge.
function section(source, first, next) {
  const start = source.indexOf(first);
  const end = source.indexOf(next);
  if (
    start < 0 ||
    end <= start ||
    source.lastIndexOf(first) !== start ||
    source.lastIndexOf(next) !== end
  )
    throw new Error('Unexpected analytics reference shape');
  return source.slice(start, end);
}

export function replaySource() {
  const source = read('../../../src/main/db/repos/observabilityAnalytics.ts');
  const adapter = read('replay.ts');
  if (
    hash(source) !==
      'ccbea3a2042d51e5038973ab8c63b803660d6156c5fe6621bc83d241067204c2' ||
    hash(adapter) !==
      'ebbc268fc7af64d22b3847a3aba0b14877a6a27adb540f0ece916cca35afc470'
  )
    throw new Error('Unexpected analytics reference or adapter digest');
  const implementation = [
    section(source, 'function percentage(', 'function coverage('),
    section(source, 'function coverage(', 'function unavailableCoverage('),
    section(source, 'function periodComparisons(', 'function panelOwnsMetric('),
  ].join('');
  const declarations = section(
    adapter,
    'declare function coverage(',
    'function measures(',
  );
  return adapter.replace(declarations, () => implementation);
}

export function replayModule() {
  return transformSync(replaySource(), {
    loader: 'ts',
    format: 'esm',
    logLevel: 'silent',
  }).code;
}

export async function loadReplay() {
  const encoded = Buffer.from(replayModule()).toString('base64');
  const module = await import(
    /* @vite-ignore */ 'data:text/javascript;base64,' + encoded
  );
  return module.replay;
}
