import type { GitWorkingArea, GitWorkingFile } from '@shared/git';
import {
  statusHeader,
  workingFiles,
  comparisonRefs,
  comparisonCounts,
  fileSources,
  workingHunks,
} from '../../../src/main/tauri/devShellGitWorkbenchProjection';

interface Observation {
  header: string;
  upstream: string | null;
  base: string;
  branches: string[];
  counts: Record<string, { ahead: number; behind: number }>;
  unstagedNames: string;
  unstagedStats: string;
  stagedNames: string;
  stagedStats: string;
  others: string;
  area: GitWorkingArea;
  path: string;
  oldContent: string;
  newContent: string;
  patch: string;
}
function row(f: GitWorkingFile) {
  return [f.path, f.oldPath, f.change, f.additions, f.deletions];
}

// Tuples preserve order, nulls and the source for each side without encoding
// file authority, stateful IPC or application dependencies in the native bridge.
export function replay(encoded: string): string {
  if (
    typeof encoded !== 'string' ||
    new TextEncoder().encode(encoded).length > 524288
  )
    return '';
  try {
    const x: Observation = JSON.parse(encoded);
    if (
      !Array.isArray(x.branches) ||
      !['staged', 'unstaged'].includes(x.area) ||
      !x.counts ||
      typeof x.counts !== 'object' ||
      Array.isArray(x.counts) ||
      !Object.values(x.counts).every((pair) =>
        [pair.ahead, pair.behind].every(
          (n) => Number.isSafeInteger(n) && n >= 0,
        ),
      ) ||
      (x.upstream !== null && typeof x.upstream !== 'string') ||
      ![
        x.header,
        x.base,
        x.unstagedNames,
        x.unstagedStats,
        x.stagedNames,
        x.stagedStats,
        x.others,
        x.path,
        x.oldContent,
        x.newContent,
        x.patch,
        ...x.branches,
      ].every((v) => typeof v === 'string')
    )
      return '';
    const { branch, ahead, behind } = statusHeader(x.header);
    const refs = comparisonRefs(branch, x.base, x.branches);
    const count = (ref: string | null) =>
      ref !== null && Object.hasOwn(x.counts, ref) ? x.counts[ref] : null;
    const c = comparisonCounts(
      refs,
      count(refs.publishComparisonRef),
      count(refs.baseRef),
    );
    const changes = workingFiles(
      x.unstagedNames,
      x.unstagedStats,
      x.stagedNames,
      x.stagedStats,
      x.others,
    );
    const entry = changes[x.area].find((f) => f.path === x.path);
    if (!entry) return '';
    const s = fileSources(x.area, entry);
    const hunks = workingHunks(entry, x.oldContent, x.newContent, x.patch);
    return JSON.stringify([
      branch,
      x.upstream,
      ahead,
      behind,
      c.publishRef,
      c.publishAhead,
      c.publishBehind,
      c.baseRef,
      c.baseBehind,
      changes.unstaged.map(row),
      changes.staged.map(row),
      [s.oldSource, s.newSource, s.oldPath, s.path, s.cached],
      hunks.map((h) => [
        h.oldStart,
        h.oldLines,
        h.newStart,
        h.newLines,
        h.lines,
      ]),
    ]);
  } catch {
    return '';
  }
}
