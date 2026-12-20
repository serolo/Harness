// Verification-only adapter. reference.mjs replaces these declarations with
// the pinned repository functions in memory before compiling or recording.
interface Measure {
  metricId: string;
  value: number | null;
  unit: string;
}
declare function coverage(
  eligible: number,
  observed: number,
): {
  eligible: number;
  observed: number;
  percentage: number;
  status: string;
};
declare function periodComparisons(
  current: Measure[],
  previous: Measure[],
): {
  metricId: string;
  current: number | null;
  previous: number | null;
  delta: number | null;
  unit: string;
}[];

function measures(rows: unknown): Measure[] | null {
  if (!Array.isArray(rows) || rows.length > 4) return null;
  const units = new Map([
    ['turns.total', 'count'],
    ['tokens.input', 'tokens'],
    ['tokens.output', 'tokens'],
    ['cost.estimated', 'usd_micros'],
  ]);
  const result: Measure[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 3) return null;
    const [metricId, value, unit] = row;
    if (
      typeof unit !== 'string' ||
      units.get(metricId) !== unit ||
      (value !== null && (!Number.isSafeInteger(value) || value < 0))
    )
      return null;
    units.delete(metricId);
    result.push({ metricId, value, unit });
  }
  return result;
}

// Keep malformed wire inputs separate from any legitimate null result.
export function replay(encoded: string): string {
  if (
    typeof encoded !== 'string' ||
    new TextEncoder().encode(encoded).length > 4096
  )
    return '';
  let input;
  try {
    input = JSON.parse(encoded);
  } catch {
    return '';
  }
  if (
    !input ||
    typeof input !== 'object' ||
    Object.keys(input).length !== 4 ||
    !Number.isSafeInteger(input.eligible) ||
    input.eligible < 0 ||
    !Number.isSafeInteger(input.observed)
  )
    return '';
  const current = measures(input.current);
  const previous = measures(input.previous);
  if (!current?.length || !previous) return '';
  const sample = coverage(input.eligible, input.observed);
  return JSON.stringify([
    [sample.eligible, sample.observed, sample.percentage, sample.status],
    periodComparisons(current, previous).map((row) => [
      row.metricId,
      row.current,
      row.previous,
      row.delta,
      row.unit,
    ]),
  ]);
}
