// Decisions shared by the sealed session and the offline replay adapter.
// The adapter supplies observations only. No Git invocation or mutable state.
import type { GitWorkingState } from '@shared/git';
import { validPath } from './devShellDiffGit';
import { exact, invalid } from './devShellGitWorkbench';

export type StagingOperation = 'git:stage' | 'git:unstage';
export type IndexEntry = { mode: '100644' | '100755'; id: string };
export type IndexMap = Map<string, IndexEntry>;
export type Catalog = { head: IndexMap; worktree: IndexMap };
type Rows = Pick<GitWorkingState, 'staged' | 'unstaged'>;
const MAX_PATHS = 64;

export function stagingPaths(arg: unknown): string[] | undefined {
  const selected =
    arg !== null && typeof arg === 'object' && Object.hasOwn(arg, 'paths');
  const request = exact(arg, 'workspaceId', ...(selected ? ['paths'] : []));
  if (request.workspaceId !== 'dev-workspace') invalid();
  if (!selected) return undefined;
  const paths = request.paths;
  if (
    !Array.isArray(paths) ||
    Object.getPrototypeOf(paths) !== Array.prototype ||
    paths.length === 0 ||
    paths.length > MAX_PATHS ||
    Reflect.ownKeys(paths).length !== paths.length + 1
  )
    invalid();
  const unique = new Set<string>();
  for (let i = 0; i < paths.length; i++) {
    const field = Object.getOwnPropertyDescriptor(paths, i);
    if (!field?.enumerable || !validPath(field.value)) invalid();
    unique.add(field.value);
  }
  return [...unique];
}

export function nextIndex(
  operation: StagingOperation,
  paths: string[] | undefined,
  rows: Rows,
  catalog: Catalog,
  current: IndexMap,
): IndexMap {
  if (operation !== 'git:stage' && operation !== 'git:unstage') invalid();
  const stage = operation === 'git:stage';
  const source = stage ? catalog.worktree : catalog.head;
  // Only All includes the source of a rename. An explicit selection is a
  // list of destinations even when every visible checkbox is checked.
  if (paths === undefined) return new Map(source);
  const area = stage ? rows.unstaged : rows.staged;
  const destinations = new Set(area.map((row) => row.path));
  if (
    !paths.length ||
    paths.length > MAX_PATHS ||
    !paths.every((path) => validPath(path) && destinations.has(path))
  )
    invalid();
  const next = new Map(current);
  for (const path of paths) {
    const value = source.get(path);
    if (value) next.set(path, value);
    else next.delete(path);
  }
  return next;
}

export function sameEntry(left?: IndexEntry, right?: IndexEntry) {
  return left?.id === right?.id && left?.mode === right?.mode;
}

export function changedPaths(from: IndexMap, to: IndexMap) {
  return [...new Set([...from.keys(), ...to.keys()])].filter(
    (path) => !sameEntry(from.get(path), to.get(path)),
  );
}

// A truncated diff can be well formed and still grant the wrong All action.
// Account for each side of a rename independently of Git's similarity score.
export function completeRows(rows: Rows, catalog: Catalog, index: IndexMap) {
  const complete = (
    area: Rows['staged'],
    before: IndexMap,
    after: IndexMap,
  ) => {
    const missing = new Set(changedPaths(before, after));
    for (const { path, oldPath, change } of area) {
      if (!missing.delete(path)) return false;
      if (change === 'renamed' && (!oldPath || !missing.delete(oldPath)))
        return false;
      if (
        (change === 'deleted') !== !after.has(path) ||
        (change === 'added' || change === 'renamed') !== !before.has(path)
      )
        return false;
    }
    return missing.size === 0;
  };
  return (
    complete(rows.staged, catalog.head, index) &&
    complete(rows.unstaged, index, catalog.worktree)
  );
}
