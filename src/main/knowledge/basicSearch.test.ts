import { describe, expect, it } from 'vitest';
import type { WikiPage } from '@shared/knowledge';
import { prepareBasicSearch, rankBasicSearch } from './basicSearch';
import { replay } from './basicSearchReplay';

function page(
  path: string,
  body: string,
  metadata: Partial<WikiPage> = {},
): WikiPage {
  return {
    id: path.slice(0, -3),
    title: 'Note',
    path,
    type: 'Note',
    tags: [],
    status: 'canonical',
    body,
    content: body,
    frontmatter: {},
    ...metadata,
  };
}

function search(query: string, pages: WikiPage[], limit = 12) {
  const batch = prepareBasicSearch(query, pages, limit);
  const ranked = rankBasicSearch(batch);
  expect(replay(JSON.stringify(batch))).toBe(JSON.stringify(ranked));
  return ranked.map(({ snippet, ...result }) => ({
    ...result,
    snippet: String.fromCharCode(...snippet),
  }));
}

describe('Basic search reference for offline replay', () => {
  it('keeps the exact metadata order, ASCII words and uncompacted lowercase search text', () => {
    const body = 'A\n\tCAFÉ\u00a0🐦';
    const batch = prepareBasicSearch(
      'X the CAFÉ cafe\u0301 _01 HOW',
      [
        page('Path.md', body, {
          title: 'Title',
          description: 'Overview',
          tags: ['First', 'Second'],
          appliesWhen: ['Initial', 'Load'],
          globs: ['*.ts'],
          source: ['Source'],
          links: ['Omitted'],
        }),
      ],
      12,
    );
    expect(batch.tokens.map((token) => String.fromCharCode(...token))).toEqual([
      'caf',
      'cafe',
      '_01',
    ]);
    expect(String.fromCharCode(...batch.candidates[0].haystack)).toBe(
      'title\npath.md\noverview\nfirst second\ninitial load\n*.ts\nsource\na\n\tcafé\u00a0🐦',
    );
    expect(String.fromCharCode(...batch.candidates[0].body)).toBe('A CAFÉ 🐦');
  });

  it('counts duplicate query words, ignores repetition in pages and applies the limit after ranking', () => {
    const pages = [
      page('z.md', 'Queue queue'),
      page('a.md', 'Queued once'),
      page('m.md', 'Retry', { description: 'Queues' }),
      page('b.md', 'Retry Retry Retry Retry'),
    ];
    expect(search('Retry QUEUE queue', pages, 3)).toEqual([
      { index: 2, score: 3, snippet: 'Retry' },
      { index: 1, score: 2, snippet: 'Queued once' },
      { index: 0, score: 2, snippet: 'Queue queue' },
    ]);
    expect(search('and THE i', pages)).toEqual([]);
    expect(search('missing', pages)).toEqual([]);
  });

  it('accepts all 256 duplicate words when lowercasing a 512-unit query creates separators', () => {
    // Each dotted capital I lowercases to i followed by a combining dot.
    expect(search('mİ'.repeat(256), [page('a.md', 'minute')])).toEqual([
      { index: 0, score: 256, snippet: 'minute' },
    ]);
  });

  it('preserves the input order of paths equal under localeCompare', () => {
    const pages = [page('é.md', 'go first'), page('e\u0301.md', 'go second')];
    expect(search('go', pages, 1)).toEqual([
      { index: 0, score: 1, snippet: 'go first' },
    ]);
    expect(search('go', pages.reverse(), 1)).toEqual([
      { index: 0, score: 1, snippet: 'go second' },
    ]);
  });

  it('applies the earliest full-text offset to the compacted body even when it runs past the end', () => {
    const body =
      ' '.repeat(100) +
      'early ' +
      'a'.repeat(28) +
      'b' +
      'c'.repeat(300) +
      ' late';
    // Note + x.md + 7 newlines + 100 spaces - 80 = 35. The compacted prefix is 7 units.
    expect(search('late early', [page('x.md', body)])).toEqual([
      { index: 0, score: 2, snippet: 'b' + 'c'.repeat(239) },
    ]);
    expect(search('late', [page('x.md', body)])).toEqual([
      { index: 0, score: 1, snippet: '' },
    ]);
  });

  it('keeps lone surrogate units at either cut until the public transport projection', () => {
    // 68 title units + 4 path units + 7 newlines + 2 emoji units - 80 = 1.
    expect(
      search('hit', [page('x.md', '😀hit', { title: 'x'.repeat(68) })])[0]
        .snippet,
    ).toBe('\ude00hit');
    expect(
      search('hit', [page('x.md', 'a'.repeat(239) + '😀', { title: 'Hit' })])[0]
        .snippet,
    ).toBe('a'.repeat(239) + '\ud83d');
  });

  it('distinguishes invalid private requests from successful empty results', () => {
    const valid = prepareBasicSearch('absent', [page('x.md', 'yes')], 100);
    expect(replay(JSON.stringify(valid))).toBe('[]');
    for (const encoded of [
      '{',
      'null',
      '[]',
      'undefined',
      ' '.repeat(5_000_001),
    ]) {
      expect(replay(encoded)).toBe('');
    }
    for (const override of [
      { limit: 0 },
      { limit: 101 },
      { limit: 1.5 },
      { limit: '1' },
      { extra: true },
      { tokens: [[1]] },
      { tokens: [[1, -1]] },
      { tokens: [[1, 65536]] },
      { tokens: [[1, 2.1]] },
      { tokens: Array(257).fill([97, 98]) },
      { tokens: [Array(256).fill(97), Array(257).fill(98)] },
      { candidates: Array(33).fill(valid.candidates[0]) },
    ]) {
      expect(replay(JSON.stringify({ ...valid, ...override }))).toBe('');
    }
    for (const override of [
      { tie: -1 },
      { tie: 1 },
      { body: Array(8193).fill(0) },
      { haystack: Array(16385).fill(0) },
      { extra: true },
    ]) {
      expect(
        replay(
          JSON.stringify({
            ...valid,
            candidates: [{ ...valid.candidates[0], ...override }],
          }),
        ),
      ).toBe('');
    }
  });
});
