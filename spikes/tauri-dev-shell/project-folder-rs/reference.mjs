import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');
const naming = read('../../../src/main/workspace/naming.ts');
const policy = read('../../../src/main/tauri/devShellProjectFolderPolicy.ts');
const manager = read('../../../src/main/workspace/index.ts');
const compile = (source) =>
  transformSync(source, { loader: 'ts', format: 'esm', logLevel: 'silent' })
    .code;
function substitute(text, search, body) {
  if (text.split(search).length !== 2)
    throw Error('Unexpected reference shape');
  return text.replace(search, () => body);
}

// Rust Anything records a synchronous bridge. Keep the literal Electron
// preview expression and verify against the async entry points independently.
export function replaySource() {
  const start = manager.indexOf('const willDeleteWorktree =');
  const end = manager.indexOf(';', start);
  if (start < 0 || end < start) throw Error('Missing preview');
  const replay = read('./replay.ts');
  const decisions = substitute(
    policy,
    "import { allocate } from '../workspace/naming';",
    naming,
  ).replaceAll('export ', '');
  return (
    replay.slice(0, replay.indexOf('declare function')) +
    decisions +
    '\nfunction deletes(location:string, preference:boolean) {\nconst ws={location,worktreePath:"checkout"};\nconst settings={git:{deleteWorktreeOnArchive:preference}};\n' +
    manager.slice(start, end + 1) +
    '\nreturn willDeleteWorktree;\n}\n' +
    replay.slice(replay.indexOf('export function replay'))
  );
}
export const replayModule = () => compile(replaySource());
export async function loadReplay() {
  const module = await import(
    /* @vite-ignore */ 'data:text/javascript;base64,' +
      Buffer.from(replayModule()).toString('base64')
  );
  return module.replay;
}

// Inline the real status, errors and allocator modules. All calls exercise
// the original manager with injected collaborators. No project exists on disk.
export function managerModule() {
  let module = compile(manager);
  for (const [specifier, implementation] of [
    ['node:fs', 'const existsSync=()=>false;'],
    ['../paths', 'const worktreesDir=()=>"isolated";'],
    ['../process/env', ''],
    ['./folderReuse', ''],
    ['./status', compile(read('../../../src/main/workspace/status.ts'))],
    ['@shared/errors', compile(read('../../../src/shared/errors.ts'))],
  ]) {
    const line = module
      .match(/^import [^;]*;/gm)
      .find((l) => l.endsWith('from "' + specifier + '";'));
    if (!line) throw Error('Unexpected manager import');
    module = substitute(module, line, implementation);
  }
  module = module.replace(/^import .* from "node:fs\/promises";$/m, '');
  if (/^import (?!.* from "node:path";)/m.test(module))
    throw Error('Unexpected manager dependency');
  return module + '\n' + compile(naming);
}

// Generate data rather than adding a Unicode crate to the offline build.
// A slug exists iff some code point decomposes to an ASCII letter or digit.
export function rustTables(cities) {
  const ranges = (matches) => {
    const out = [];
    for (let i = 0; i <= 0x10ffff; i++) {
      if (!matches(String.fromCodePoint(i))) continue;
      const last = out.at(-1);
      if (last && last[1] === i - 1) last[1] = i;
      else out.push([i, i]);
    }
    return out.map(([a, b]) => (a === b ? a : a + '..=' + b)).join('|');
  };
  return [
    'const CITIES:&[&str]=&' + JSON.stringify(cities) + ';',
    'fn forbidden(c:char)->bool{matches!(c as u32,' +
      ranges((c) => /[\p{Cc}\p{Cf}]/u.test(c)) +
      ')}',
    'fn slug_candidate(c:char)->bool{matches!(c as u32,' +
      ranges((c) => /[a-z0-9]/u.test(c.normalize('NFKD').toLowerCase())) +
      ')}',
  ].join('\n');
}
