import type { IssueListItem, PrListItem } from '@shared/github';

export function matchesFilter(value: string, filter: string): boolean {
  return value.toLowerCase().includes(filter.trim().toLowerCase());
}

export function exactPrNumber(filter: string): number | null {
  const digits = /^#?(\d+)$/.exec(filter.trim());
  const number = digits ? Number(digits[1]) : 0;
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

// A numeric PR search resolves a single identity, never a prefix. An
// authenticated lookup beyond this list remains the dialog's responsibility.
export function filterPrs(
  rows: readonly PrListItem[],
  filter: string,
): PrListItem[] {
  const number = exactPrNumber(filter);
  if (number !== null) {
    const match = rows.find((pr) => pr.number === number);
    return match ? [match] : [];
  }
  return rows.filter((pr) =>
    matchesFilter(`${pr.title} ${pr.number} ${pr.author ?? ''}`, filter),
  );
}

export function filterIssues(
  rows: readonly IssueListItem[],
  filter: string,
): IssueListItem[] {
  return rows.filter((issue) =>
    matchesFilter(`${issue.title} ${issue.number}`, filter),
  );
}
