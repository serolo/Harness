// reference.mjs inserts the actual picker and client projections here.
// Keep synchronous execution for the Rust Anything string bridge.
type Row = Record<string, unknown>;
declare function project(prs: boolean, rows: Row[]): Row[];
declare function filterPrs(rows: Row[], filter: string): Row[];
declare function filterIssues(rows: Row[], filter: string): Row[];

function validRow(row: Row, prs: boolean): boolean {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
  const number = row.number;
  if (
    typeof number !== 'number' ||
    !Number.isSafeInteger(number) ||
    number <= 0 ||
    number > 2147483647 ||
    typeof row.title !== 'string' ||
    typeof row.html_url !== 'string' ||
    (row.updated_at !== undefined && typeof row.updated_at !== 'string')
  )
    return false;
  if (!prs) return row.state === undefined || typeof row.state === 'string';
  if (row.user == null) return true;
  if (typeof row.user !== 'object' || Array.isArray(row.user)) return false;
  const login = (row.user as Row).login;
  return login == null || typeof login === 'string';
}

// Sort DTO fields on serialization to compare Rust's JSON object order.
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
  if (!sample || typeof sample !== 'object' || Object.keys(sample).length !== 3)
    return '';
  const { prs, rows, filter } = sample;
  if (
    typeof prs !== 'boolean' ||
    typeof filter !== 'string' ||
    !Array.isArray(rows) ||
    rows.length > 100 ||
    !rows.every((row: Row) => validRow(row, prs))
  )
    return '';
  const projected = project(prs, rows);
  const selected = prs
    ? filterPrs(projected, filter)
    : filterIssues(projected, filter);
  return JSON.stringify(
    [projected, selected],
    ['author', 'number', 'state', 'title', 'updatedAt', 'url'],
  );
}
