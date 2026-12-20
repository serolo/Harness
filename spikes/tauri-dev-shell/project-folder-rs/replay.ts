// The verifier inlines the pinned policy, allocator and archive-preview
// predicate from the application. No filesystem or SQLite access at replay.
declare function projectFolderDecision(input: unknown): object;
declare function deletes(location: string, preference: boolean): boolean;

export function replay(encoded: string): string {
  if (
    typeof encoded !== 'string' ||
    new TextEncoder().encode(encoded).length > 4096
  )
    return '';
  let sample;
  try {
    sample = JSON.parse(encoded);
  } catch {
    return '';
  }
  if (!sample || typeof sample !== 'object' || Array.isArray(sample)) return '';
  const {
    action,
    location,
    branch,
    name,
    liveNames,
    occupied,
    deleteOnArchive,
  } = sample;
  if (
    Object.keys(sample).length !== (name === undefined ? 6 : 7) ||
    !['create', 'archive', 'restore'].includes(action) ||
    (location !== 'project' &&
      !(location === 'worktree' && action === 'archive')) ||
    (branch !== null && typeof branch !== 'string') ||
    (name !== undefined && typeof name !== 'string') ||
    typeof occupied !== 'boolean' ||
    typeof deleteOnArchive !== 'boolean' ||
    !Array.isArray(liveNames) ||
    liveNames.length > 128 ||
    !liveNames.every((n: unknown) => typeof n === 'string') ||
    /[\p{Cs}]/u.test([branch, name, ...liveNames].join(':'))
  )
    return '';
  const result =
    location === 'worktree'
      ? { location, willDeleteWorktree: deletes(location, deleteOnArchive) }
      : projectFolderDecision(sample);
  return JSON.stringify(result, Object.keys(result).sort());
}
