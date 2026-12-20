import { rankBasicSearch, type BasicInput } from './basicSearch';

function validUnits(value: number[], max: number): boolean {
  return (
    Array.isArray(value) &&
    value.length <= max &&
    value.every((n) => Number.isInteger(n) && n >= 0 && n <= 65535)
  );
}

// The bridge transports one structured batch as JSON. An empty string rejects
// malformed or out-of-budget data and is distinct from a successful empty list.
export function replay(encoded: string): string {
  if (encoded.length > 5000000) return '';
  try {
    const input: BasicInput = JSON.parse(encoded);
    if (
      !input ||
      Object.keys(input).length !== 3 ||
      !Number.isInteger(input.limit) ||
      input.limit < 1 ||
      input.limit > 100 ||
      !Array.isArray(input.tokens) ||
      input.tokens.length > 256 ||
      !input.tokens.every((t) => validUnits(t, 512) && t.length >= 2) ||
      input.tokens.reduce((size, t) => size + t.length, 0) > 512 ||
      !Array.isArray(input.candidates) ||
      input.candidates.length > 32 ||
      !input.candidates.every(
        (c) =>
          c &&
          Object.keys(c).length === 3 &&
          validUnits(c.body, 8192) &&
          validUnits(c.haystack, 16384) &&
          Number.isInteger(c.tie) &&
          c.tie >= 0 &&
          c.tie < input.candidates.length,
      )
    )
      return '';
    return JSON.stringify(rankBasicSearch(input));
  } catch {
    return '';
  }
}
