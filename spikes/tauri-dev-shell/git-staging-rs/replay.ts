import type { GitWorkingFile, GitWorkingState } from '@shared/git';
import { initialSelection } from '../../../src/renderer/features/diff/fixtureGitSelection';
import { validPath } from '../../../src/main/tauri/devShellDiffGit';
import {
  workingFiles,
  fileSources,
} from '../../../src/main/tauri/devShellGitWorkbenchProjection';
import {
  completeRows,
  stagingPaths,
  nextIndex,
  type IndexMap,
  type StagingOperation,
} from '../../../src/main/tauri/devShellGitStagingProjection';

type Entry = [string, '100644' | '100755', string];
type Raw = [string, string, string, string, string];
interface Observation {
  operation: StagingOperation;
  arg: unknown;
  area: 'staged' | 'unstaged';
  path: string;
  current: Entry[];
  head: Entry[];
  worktree: Entry[];
  blobs: [string, string][];
  before: Raw;
  after: Raw;
}

const MAX_PATHS = 64;
const MAX_PREVIEW_BYTES = 65536;
const MAX_OBSERVATION_BYTES = 524288;

function entries(raw: Entry[]): IndexMap | undefined {
  if (!Array.isArray(raw) || raw.length > MAX_PATHS) return undefined;
  const map: IndexMap = new Map();
  for (const entry of raw) {
    if (!Array.isArray(entry) || entry.length !== 3) return undefined;
    const [path, mode, id] = entry;
    if (
      !validPath(path) ||
      map.has(path) ||
      !['100644', '100755'].includes(mode) ||
      typeof id !== 'string' ||
      !/^[a-f0-9]{40}$/u.test(id)
    )
      return undefined;
    map.set(path, { mode, id });
  }
  return map;
}

function changes(raw: Raw): GitWorkingState | undefined {
  if (
    !Array.isArray(raw) ||
    raw.length !== 5 ||
    !raw.every((s) => typeof s === 'string')
  )
    return undefined;
  const rows = workingFiles(...raw);
  if (rows.staged.length + rows.unstaged.length > MAX_PATHS) return undefined;
  // Selection reads only the two ordered lists, never branch metadata.
  return { ...rows, branch: null, upstream: null, ahead: 0, behind: 0 };
}

function rows(list: GitWorkingState) {
  const row = (file: GitWorkingFile) => [
    file.path,
    file.oldPath,
    file.change,
    file.additions,
    file.deletions,
  ];
  return [list.unstaged.map(row), list.staged.map(row)];
}

export function replay(encoded: string): string {
  if (
    typeof encoded !== 'string' ||
    Buffer.byteLength(encoded) > MAX_OBSERVATION_BYTES
  )
    return '';
  try {
    const x: Observation = JSON.parse(encoded);
    if (!x || typeof x !== 'object' || Array.isArray(x)) return '';
    const head = entries(x.head);
    const worktree = entries(x.worktree);
    const current = entries(x.current);
    if (!head || !worktree || !current) return '';
    const catalog = { head, worktree };
    const before = changes(x.before),
      after = changes(x.after);
    if (
      !before ||
      !after ||
      !completeRows(before, catalog, current) ||
      !['staged', 'unstaged'].includes(x.area) ||
      !before[x.area].some((f) => f.path === x.path)
    )
      return '';
    let code = null,
      paths,
      next = current;
    const events = [];
    try {
      paths = stagingPaths(x.arg);
      next = nextIndex(x.operation, paths, before, catalog, current);
      events.push(['diff:changed', { workspaceId: 'dev-workspace' }]);
    } catch (error) {
      if (!(
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'invalid_input'
      ))
        return '';
      code = error.code;
      paths = null;
    }
    if (!completeRows(after, catalog, next)) return '';
    const selected = initialSelection(after, { area: x.area, path: x.path });
    let preview = null;
    if (selected) {
      if (!Array.isArray(x.blobs) || !x.blobs.every(Array.isArray)) return '';
      const blobs = new Map(x.blobs);
      const content = (map: IndexMap, path: string): string | undefined => {
        const entry = map.get(path);
        // An absent side of a change is empty. A missing required blob invalidates the observation.
        if (!entry) return '';
        const text = blobs.get(entry.id);
        if (
          typeof text !== 'string' ||
          Buffer.byteLength(text) > MAX_PREVIEW_BYTES ||
          text.includes('\0')
        )
          return undefined;
        return text;
      };
      const { area, path } = selected;
      const file = after[area].find((f) => f.path === path);
      if (!file) return '';
      const sources = fileSources(area, file);
      const oldContent = content(
        sources.oldSource === 'HEAD' ? catalog.head : next,
        sources.oldPath,
      );
      const newContent = content(
        sources.newSource === 'worktree' ? catalog.worktree : next,
        path,
      );
      if (oldContent === undefined || newContent === undefined) return '';
      preview = [area, path, oldContent, newContent];
    }
    const index = [...next]
      .sort(([a], [b]) => Buffer.compare(Buffer.from(a), Buffer.from(b)))
      .map(([path, { mode, id }]) => [path, mode, id]);
    return JSON.stringify([
      code,
      paths,
      index,
      rows(before),
      rows(after),
      preview,
      events,
    ]);
  } catch {
    return '';
  }
}
