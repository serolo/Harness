// The launcher is the sole Git observer. Project the authenticated raw
// observations using T31 and compare against the independently captured DTOs.
// No path from a request is ever joined to a filesystem root.
import { isDeepStrictEqual } from 'node:util';
import type { DiffSet, FileDiff } from '@shared/review';
import {
  MAX_PATCH,
  MAX_SIDE,
  preview,
  unavailable,
  validPath,
} from './devShellDiffGit';
import {
  addedFileHunks,
  countLines,
  diffEntries,
  parseUnifiedHunks,
  pendingFiles,
} from './devShellDiffProjection';
import { exact, invalid, positive } from './devShellGitWorkbench';

export const combinedRoutes = new Set(['diff:query', 'diff:fileQuery']);
export interface CombinedCapture {
  kind: 'ordinary' | 'isolated';
  recipe: string;
  expected: { list: DiffSet; previews: FileDiff[] };
  observations: {
    names: string;
    stats: string;
    status: string;
    heads: Record<string, string>;
    patches: Record<string, string>;
  };
}

type Contents = Map<string, Buffer>;

const readme = 'README.md';
const base = '# Disposable Tauri development workspace\n';
const alpha = 'alpha.txt';
const bravo = 'bravo.txt';
const renamed = 'renamed.txt';
const added = 'new.txt';
const binary = 'binary.bin';

// Exact accepted checkout shapes. Deletion and cancellation can leave no
// visible differences but must never confer a README-only legacy grant.
const shapes = new Map<string, [string[], string[], string]>([
  ['clean', [[], [], '']],
  ['changed', [[], [], ' M README.md\0']],
  ['staged', [[alpha], [alpha], 'M  alpha.txt\0']],
  ['unstaged', [[alpha], [alpha], ' M alpha.txt\0']],
  ['partial', [[alpha], [alpha], 'MM alpha.txt\0']],
  ['overlap', [[alpha], [alpha], 'MM alpha.txt\0']],
  ['canceled', [[alpha], [alpha], 'MM alpha.txt\0']],
  [
    'disjoint',
    [[alpha, bravo], [alpha, bravo], 'M  alpha.txt\0 M bravo.txt\0'],
  ],
  ['deleted', [[alpha], [], 'D  alpha.txt\0']],
  ['renamed', [[alpha], [renamed], 'R  renamed.txt\0alpha.txt\0']],
  ['renamed-edit', [[alpha], [renamed], 'RM renamed.txt\0alpha.txt\0']],
  ['added', [[], [added], 'A  new.txt\0']],
  ['untracked', [[], [added], '?? new.txt\0']],
  ['empty', [[], [added], '?? new.txt\0']],
  ['binary', [[], [binary], '?? binary.bin\0']],
  ['invalid', [[], [binary], '?? binary.bin\0']],
]);

export function checkCombinedShape(
  capture: CombinedCapture | undefined,
  primary: Contents,
  working: Contents,
) {
  const recipe = capture?.recipe ?? 'clean';
  const shape = shapes.get(recipe);
  if (!shape) unavailable();
  const [original, current, status] = shape;
  if (
    !isDeepStrictEqual([...primary.keys()], [readme, ...original]) ||
    !isDeepStrictEqual([...working.keys()], [readme, ...current])
  )
    unavailable();
  if (capture === undefined) return;
  exact(capture, 'kind', 'recipe', 'expected', 'observations');
  exact(capture.observations, 'heads', 'names', 'stats', 'status', 'patches');
  exact(capture.expected, 'list', 'previews');
  const ordinary = recipe === 'clean' || recipe === 'changed';
  const observed = capture.observations;
  if (
    capture.recipe !== recipe ||
    capture.kind !== (ordinary ? 'ordinary' : 'isolated') ||
    observed.status !== status ||
    !primary.get(readme)?.equals(Buffer.from(base)) ||
    !working
      .get(readme)
      ?.equals(
        Buffer.from(
          recipe === 'changed' ? base + '\nTracked comparison edit.\n' : base,
        ),
      )
  )
    unavailable();
  exact(observed.heads, ...primary.keys());
  for (const [path, bytes] of primary) {
    if (bytes.length > MAX_SIDE || observed.heads[path] !== preview(bytes))
      unavailable();
  }
  for (const value of [observed.names, observed.stats]) {
    if (typeof value !== 'string' || Buffer.byteLength(value) > MAX_SIDE)
      unavailable();
  }
}

function projectList(capture: CombinedCapture, working: Contents): DiffSet {
  const { names, stats, status, patches } = capture.observations;
  const pending = status
    .split('\0')
    .filter((record) => record[2] === ' ')
    .map((record) => record.slice(3));
  const files = pendingFiles(diffEntries(names, stats), pending);
  exact(patches, ...files.map((file) => file.path));
  for (const { path, oldPath, change } of files) {
    if (
      !validPath(path) ||
      (oldPath !== null && !validPath(oldPath)) ||
      (change !== 'added' &&
        !Object.hasOwn(capture.observations.heads, oldPath ?? path)) ||
      (change !== 'deleted' && !working.has(path))
    )
      unavailable();
  }
  if (status.startsWith('?? ')) {
    const path = status.slice(3, -1);
    const bytes = working.get(path);
    if (!bytes || files.length) unavailable();
    // The reference counts replacement characters for invalid UTF-8 in
    // metadata only. Decoding a preview always requires valid, non-NUL text.
    files.push({
      path,
      oldPath: null,
      change: 'added',
      additions: countLines(bytes.toString('utf8')),
      deletions: 0,
    });
  }
  const list = { baseRef: 'HEAD', headRef: 'HEAD', files };
  if (files.length > 64 || !isDeepStrictEqual(list, capture.expected.list))
    unavailable();
  return list;
}

export function projectCombined(
  capture: CombinedCapture | undefined,
  working: Contents,
  path: string | undefined,
): DiffSet | FileDiff {
  if (!capture) unavailable();
  const list = projectList(capture, working);
  if (path === undefined) return list;
  const entry = list.files.find((row) => row.path === path);
  if (!entry || path === binary) unavailable();
  const { heads, patches, status } = capture.observations;
  const oldContent =
    entry.change === 'added' ? '' : heads[entry.oldPath ?? path];
  const bytes = working.get(path);
  const newContent =
    entry.change === 'deleted' ? '' : bytes ? preview(bytes) : unavailable();
  const untracked = status.startsWith('?? ');
  const patch = untracked ? '' : patches[path];
  if (
    typeof patch !== 'string' ||
    Buffer.byteLength(patch) > MAX_PATCH ||
    Buffer.byteLength(oldContent) > MAX_SIDE ||
    Buffer.byteLength(newContent) > MAX_SIDE
  )
    unavailable();
  const hunks = untracked
    ? addedFileHunks(newContent)
    : parseUnifiedHunks(patch);
  const result = { path, oldContent, newContent, hunks };
  if (
    hunks.length > 256 ||
    !isDeepStrictEqual(
      result,
      capture.expected.previews.find((file) => file.path === path),
    )
  )
    unavailable();
  return result;
}

// A list and its latest preview occupy one domain, separate from both
// existing area-review and Files tickets. The private list number must
// identify the actual accepted query, even after an identical re-selection.
export class CombinedSelection {
  private latest = 0;
  private listing?: { id: number; paths: Set<string> };
  private epoch = 0;
  retire() {
    this.listing = undefined;
    this.epoch++;
  }
  reserve(ticket: number, refresh: boolean, arg: unknown, list: unknown) {
    if (ticket <= this.latest) unavailable();
    this.latest = ticket;
    if (refresh) this.retire();
    const epoch = this.epoch;
    const request = exact(
      arg,
      'workspaceId',
      'targetRef',
      'scope',
      ...(refresh ? [] : ['path']),
    );
    if (
      request.workspaceId !== 'dev-workspace' ||
      request.targetRef !== 'main' ||
      exact(request.scope, 'kind').kind !== 'uncommitted'
    )
      invalid();
    let path: string | undefined;
    if (!refresh) {
      if (
        positive(list) !== this.listing?.id ||
        !validPath(request.path) ||
        !this.listing.paths.has(request.path)
      )
        unavailable();
      path = request.path;
    }
    return {
      path,
      current: () => this.latest === ticket && this.epoch === epoch,
      accept: (result: DiffSet | FileDiff) => {
        if (refresh && 'files' in result)
          this.listing = {
            id: ticket,
            paths: new Set(result.files.map((row) => row.path)),
          };
      },
    };
  }
}
