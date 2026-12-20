import {
  defaultTarget,
  comparison,
  diffEntries,
  pendingFiles,
  parseUnifiedHunks,
  countLines,
  addedFileHunks,
} from '../../../src/main/tauri/devShellDiffProjection';
import type { DiffScope, DiffFileEntry, DiffHunk } from '@shared/review';

// Tuples standardize the wire ordering without normalizing any Git data.
function file(f: DiffFileEntry) {
  return [f.path, f.oldPath, f.change, f.additions, f.deletions];
}
function hunk(h: DiffHunk) {
  return [h.oldStart, h.oldLines, h.newStart, h.newLines, h.lines];
}
interface Sample {
  branches: string[];
  upstream: string | null;
  base: string;
  scope: DiffScope;
  merge: string;
  names: string;
  stats: string;
  pending: string[];
  patch: string;
  text: string;
}

// No filesystem, native bridge or service setup belongs in this binding.
export function replay(encoded: string): string {
  if (
    typeof encoded !== 'string' ||
    new TextEncoder().encode(encoded).length > 524288
  )
    return '';
  try {
    const x: Sample = JSON.parse(encoded);
    if (
      !Array.isArray(x.branches) ||
      !Array.isArray(x.pending) ||
      !['commit', 'all', 'uncommitted'].includes(x.scope.kind) ||
      (x.scope.kind === 'commit' && typeof x.scope.sha !== 'string') ||
      (x.upstream !== null && typeof x.upstream !== 'string') ||
      ![
        x.merge,
        x.base,
        x.names,
        x.stats,
        x.patch,
        x.text,
        ...x.branches,
        ...x.pending,
      ].every((v) => typeof v === 'string')
    )
      return '';
    const refs = comparison(x.scope, x.merge);
    const files = diffEntries(x.names, x.stats);
    return JSON.stringify([
      defaultTarget(x.branches, x.upstream, x.base),
      refs.baseRef,
      refs.headRef,
      files.map(file),
      pendingFiles(files, x.pending).map(file),
      parseUnifiedHunks(x.patch).map(hunk),
      countLines(x.text),
      addedFileHunks(x.text).map(hunk),
    ]);
  } catch {
    return '';
  }
}
