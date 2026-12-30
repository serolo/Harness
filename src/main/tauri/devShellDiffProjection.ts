// Keep the deterministic portion independent of the filesystem, the Git
// process and the renderer. The offline verification bridge calls these exact
// functions with the same observations as GitService and DiffService.
import type { DiffFileEntry, DiffHunk, DiffScope } from '@shared/review';

export function defaultTarget(
  branches: string[],
  upstream: string | null,
  base: string,
): string {
  if (upstream !== null && branches.includes(upstream)) return upstream;
  if (base.startsWith('origin/') && branches.includes(base)) return base;
  if (branches.includes('origin/' + base)) return 'origin/' + base;
  return branches.includes(base) ? base : (branches[0] ?? base);
}

export function comparison(scope: DiffScope, mergeBase: string) {
  if (scope.kind === 'commit')
    return { baseRef: scope.sha + '^', headRef: scope.sha };
  return {
    baseRef: scope.kind === 'all' ? mergeBase : 'HEAD',
    headRef: 'HEAD',
  };
}

export function pendingFiles(files: DiffFileEntry[], paths: string[]) {
  const pending = new Set(paths);
  return files.filter((file) => pending.has(file.path));
}

function malformed(): never {
  throw new Error('Malformed synthetic Git output');
}

function tokens(text: string): string[] {
  if (!text) return [];
  if (!text.endsWith('\0')) malformed();
  return text.slice(0, -1).split('\0');
}

function stat(value: string) {
  if (value === '-') return 0;
  if (!/^[0-9]+$/u.test(value) || !Number.isSafeInteger(Number(value)))
    malformed();
  return Number(value);
}

// Status and stats have distinct NUL-delimited rename forms. Match by the
// destination, and reject duplicate, truncated or mismatched records.
export function diffEntries(names: string, stats: string): DiffFileEntry[] {
  const numbers = new Map<
    string,
    { additions: number; deletions: number; source: string | null }
  >();
  const fields = tokens(stats);
  for (let i = 0; i < fields.length; i++) {
    const parts = fields[i].split('\t');
    if (parts.length !== 3 || (parts[0] === '-') !== (parts[1] === '-'))
      malformed();
    const source = parts[2] ? null : fields[++i];
    const destination = parts[2] || fields[++i];
    if (!destination || source === '' || numbers.has(destination)) malformed();
    numbers.set(destination, {
      source,
      additions: stat(parts[0]),
      deletions: stat(parts[1]),
    });
  }
  const changes: Record<string, DiffFileEntry['change']> = {
    A: 'added',
    D: 'deleted',
    R: 'renamed',
    C: 'added',
    M: 'modified',
    T: 'modified',
  };
  const items = tokens(names);
  const files: DiffFileEntry[] = [];
  for (let i = 0; i < items.length; i++) {
    const kind = items[i];
    if (!/^(?:[ADMT]|[RC](?:100|0?[0-9]{1,2})?)$/u.test(kind)) malformed();
    const code = kind[0];
    const oldPath = code === 'R' || code === 'C' ? items[++i] : null;
    const path = items[++i];
    const value = numbers.get(path);
    if (!path || !value || value.source !== oldPath) malformed();
    numbers.delete(path);
    files.push({
      path,
      oldPath,
      change: changes[code],
      additions: value.additions,
      deletions: value.deletions,
    });
  }
  if (numbers.size) malformed();
  return files;
}

export function countLines(text: string) {
  if (!text || text.includes('\0')) return 0;
  return text.split('\n').length - Number(text.endsWith('\n'));
}

export function addedFileHunks(text: string): DiffHunk[] {
  const lines =
    text === ''
      ? []
      : text
          .split('\n')
          .slice(0, text.endsWith('\n') ? -1 : undefined)
          .map((line) => '+' + line);
  return [
    {
      oldStart: 0,
      oldLines: 0,
      newStart: lines.length ? 1 : 0,
      newLines: lines.length,
      lines,
    },
  ];
}

// Mirror parseUnifiedHunks without importing the Electron Git service or its
// process/PTY dependencies. An omitted count is 1, an explicit zero is 0.
export function parseUnifiedHunks(patch: string): DiffHunk[] {
  const hunks: DiffHunk[] = [];
  let current: DiffHunk | undefined;
  for (const line of patch.split('\n')) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/u.exec(line);
    if (header) {
      current = {
        oldStart: stat(header[1]),
        oldLines: stat(header[2] ?? '1'),
        newStart: stat(header[3]),
        newLines: stat(header[4] ?? '1'),
        lines: [],
      };
      hunks.push(current);
    } else if (/^(?:diff --git|index |--- |\+\+\+ )/u.test(line)) {
      current = undefined;
    } else if (line.startsWith('@@ ')) {
      malformed();
    } else {
      current?.lines.push(line);
    }
  }
  return hunks;
}
