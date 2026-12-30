// The workbench and the offline replay adapter use the same pure decisions.
// Git I/O, ownership and path checks belong to the sealed session.
import type { GitWorkingArea, GitWorkingFile } from '@shared/git';
import {
  addedFileHunks,
  diffEntries,
  parseUnifiedHunks,
} from './devShellDiffProjection';

type Counts = { ahead: number; behind: number };

function malformed(): never {
  throw new Error('Malformed workbench observation');
}

export function statusHeader(line: string) {
  const header = /^## ([^\r\n[]+?)(?: \[([^\]]+)\])?$/u.exec(line);
  if (!header) malformed();
  const [, name, counts = ''] = header;
  if (
    counts &&
    !/^(?:gone|ahead \d+(?:, behind \d+)?|behind \d+)$/u.test(counts)
  )
    malformed();
  const ahead = Number(/ahead (\d+)/u.exec(counts)?.[1] ?? 0);
  const behind = Number(/behind (\d+)/u.exec(counts)?.[1] ?? 0);
  if (!Number.isSafeInteger(ahead) || !Number.isSafeInteger(behind))
    malformed();
  const branch = name.startsWith('HEAD (no branch)')
    ? null
    : name.replace(/^No commits yet on /u, '').split('...')[0];
  if (branch === '') malformed();
  return { branch, ahead, behind };
}

export function workingFiles(
  unstagedNames: string,
  unstagedStats: string,
  stagedNames: string,
  stagedStats: string,
  others: string,
) {
  const unstaged = diffEntries(unstagedNames, unstagedStats);
  const staged = diffEntries(stagedNames, stagedStats);
  const known = new Set(unstaged.map((row) => row.path));
  // A tracked path in the index can also have separate pending edits.
  // Never merge the two areas or count the lines of untracked additions.
  if (others) {
    if (!others.endsWith('\0')) malformed();
    for (const path of others.slice(0, -1).split('\0')) {
      if (!path) malformed();
      if (known.has(path)) continue;
      known.add(path);
      unstaged.push({
        path,
        oldPath: null,
        change: 'added',
        additions: 0,
        deletions: 0,
      });
    }
  }
  return { unstaged, staged };
}

export function comparisonRefs(
  branch: string | null,
  base: string,
  branches: readonly string[],
) {
  function origin(name: string) {
    const candidate = name.startsWith('origin/') ? name : 'origin/' + name;
    return branches.includes(candidate) ? candidate : null;
  }
  const publishRef = branch === null ? null : origin(branch);
  const baseRef = origin(base);
  return {
    publishRef,
    baseRef,
    publishComparisonRef:
      publishRef ?? baseRef ?? (branches.includes(base) ? base : null),
  };
}

export function comparisonCounts(
  refs: ReturnType<typeof comparisonRefs>,
  publish: Counts | null,
  base: Counts | null,
) {
  // A fallback base can supply a prospective first-push count but is never
  // a same-name pull target.
  return {
    publishRef: publish ? refs.publishRef : null,
    publishAhead: publish?.ahead ?? 0,
    publishBehind: refs.publishRef === null ? 0 : (publish?.behind ?? 0),
    baseRef: base ? refs.baseRef : null,
    baseBehind: base?.behind ?? 0,
  };
}

export function fileSources(area: GitWorkingArea, entry: GitWorkingFile) {
  const cached = area === 'staged';
  return {
    oldSource: cached ? 'HEAD' : 'index',
    newSource: cached ? 'index' : 'worktree',
    oldPath: entry.oldPath ?? entry.path,
    path: entry.path,
    cached,
  } as const;
}

export function workingHunks(
  entry: GitWorkingFile,
  oldContent: string,
  newContent: string,
  patch: string,
) {
  return entry.change === 'added' && oldContent === '' && patch === ''
    ? addedFileHunks(newContent)
    : parseUnifiedHunks(patch);
}
