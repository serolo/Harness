import type { WikiPage } from '@shared/knowledge';
const BASIC_SEARCH_STOP_WORDS = new Set([
  'about',
  'and',
  'are',
  'been',
  'being',
  'but',
  'did',
  'do',
  'does',
  'for',
  'from',
  'how',
  'into',
  'its',
  'our',
  'that',
  'the',
  'their',
  'these',
  'this',
  'those',
  'was',
  'were',
  'what',
  'when',
  'where',
  'which',
  'who',
  'why',
  'with',
  'your',
]);

export function basicWords(query: string): string[] {
  return query
    .toLowerCase()
    .split(/\W+/)
    .filter((word) => word.length > 1 && !BASIC_SEARCH_STOP_WORDS.has(word));
}

function basicHaystack(page: WikiPage): string {
  return [
    page.title,
    page.path,
    page.description ?? '',
    page.tags.join(' '),
    page.appliesWhen?.join(' ') ?? '',
    page.globs?.join(' ') ?? '',
    page.source?.join(' ') ?? '',
    page.body,
  ]
    .join('\n')
    .toLowerCase();
}

function matchBasic(haystack: string, words: string[], body: () => string) {
  const score = words.reduce(
    (total, word) => total + (haystack.includes(word) ? 1 : 0),
    0,
  );
  if (score === 0) return undefined;
  const first = Math.max(
    0,
    Math.min(
      ...words.map((word) => haystack.indexOf(word)).filter((i) => i >= 0),
    ) - 80,
  );

  return { score, snippet: body().slice(first, first + 240) };
}
function compact(page: WikiPage) {
  return page.body.replace(/\s+/g, ' ');
}

export function basicPageMatch(page: WikiPage, words: string[]) {
  return matchBasic(basicHaystack(page), words, () => compact(page));
}

// A private ABI. JavaScript indexes UTF-16 units and may cut a surrogate in half.
export interface BasicInput {
  tokens: number[][];
  candidates: { haystack: number[]; body: number[]; tie: number }[];
  limit: number;
}
function units(text: string) {
  return Array.from({ length: text.length }, (_, i) => text.charCodeAt(i));
}
function fromUnits(value: number[]) {
  return String.fromCharCode(...value);
}

export function prepareBasicSearch(
  query: string,
  pages: WikiPage[],
  limit: number,
): BasicInput {
  const order = pages
    .map((page, index) => ({ path: page.path, index }))
    .sort((a, b) => a.path.localeCompare(b.path));
  const ranks: number[] = [];
  order.forEach(({ index }, rank) => {
    ranks[index] = rank;
  });
  return {
    tokens: basicWords(query).map(units),
    candidates: pages.map((page, i) => ({
      haystack: units(basicHaystack(page)),
      body: units(compact(page)),
      tie: ranks[i]!,
    })),
    limit,
  };
}

export function rankBasicSearch({ tokens, candidates, limit }: BasicInput) {
  const words = tokens.map(fromUnits);
  return candidates
    .flatMap(({ haystack, body }, index) => {
      const match = matchBasic(fromUnits(haystack), words, () =>
        fromUnits(body),
      );
      return match
        ? [{ index, score: match.score, snippet: units(match.snippet) }]
        : [];
    })
    .sort(
      (a, b) =>
        b.score - a.score ||
        candidates[a.index]!.tie - candidates[b.index]!.tie,
    )
    .slice(0, limit);
}
