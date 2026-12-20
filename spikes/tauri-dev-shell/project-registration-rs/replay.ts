// Only synthetic fields enter this adapter. The exact policy and allocator
// replace these signatures during recording.
type Project = {
  id: string;
  name: string;
  repoPath: string;
  originUrl: string;
  defaultBranch: string;
  createdAt: number;
};
type Row = Project & { archived: boolean };

function text(value: unknown): value is string {
  return typeof value === 'string' && !/\p{Cs}/u.test(value);
}
function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 64 && value.every(text);
}
function validRow(row: Row) {
  return (
    row &&
    typeof row === 'object' &&
    Object.keys(row).length === 7 &&
    text(row.id) &&
    text(row.name) &&
    text(row.repoPath) &&
    text(row.originUrl) &&
    text(row.defaultBranch) &&
    Number.isSafeInteger(row.createdAt) &&
    typeof row.archived === 'boolean'
  );
}

declare function registrationDecision(
  active: Project[],
  repository: string,
): string;
declare function registrationEligible(
  row: Project,
  repository: string,
): boolean;
declare function registrationProjection(row: Project): Project;
declare function removalDecision(statuses: string[]): boolean;
declare function allocateProjectDirectoryName(
  name: string,
  existing: string[],
): string;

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
  if (
    !sample ||
    typeof sample !== 'object' ||
    Array.isArray(sample) ||
    Object.keys(sample).length !== 5
  )
    return '';
  const { name, existing, rows, statuses, target } = sample;
  if (
    !text(name) ||
    !text(target) ||
    !strings(existing) ||
    !strings(statuses) ||
    !Array.isArray(rows) ||
    rows.length > 16 ||
    !rows.every(validRow)
  )
    return '';

  // ProjectsRepo.list() supplies only visible rows, with creation time
  // then UUID descending. Never hand archived rows to the membership check.
  const active = (rows as Row[])
    .filter((row) => !row.archived)
    .sort(
      (a, b) =>
        b.createdAt - a.createdAt || (a.id === b.id ? 0 : a.id > b.id ? -1 : 1),
    );
  const decision = registrationDecision(active, 'fixture');
  const visible = decision === 'reject' ? [] : active;
  const projects = visible
    .filter((row) => registrationEligible(row, 'fixture'))
    .map(registrationProjection);
  const eligible = projects.some((row) => row.id === target);
  const result = {
    decision,
    directory: allocateProjectDirectoryName(name, existing),
    eligible,
    order: visible.map((row) => row.id),
    projects,
    removable: eligible && removalDecision(statuses),
  };
  return JSON.stringify(
    result,
    [...Object.keys(result), ...Object.keys(projects[0] ?? {})].sort(),
  );
}
