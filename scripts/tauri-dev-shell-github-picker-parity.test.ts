import type { Octokit } from '@octokit/rest';
import { describe, expect, it, vi } from 'vitest';
import { GithubClient } from '../src/main/integrations/github/client';
import { loadReplay } from '../spikes/tauri-dev-shell/github-picker-rs/reference.mjs';

const replay = await loadReplay();
const base = {
  number: 42,
  title: 'Improve keyboard search',
  html_url: 'https://example.invalid/pull/42',
};
const pulls = [
  {
    ...base,
    user: { login: 'Snow' },
    updated_at: '2026-01-01T00:00:00Z',
    body: 'unprojected',
  },
  {
    number: 420,
    title: 'Handle missing users',
    html_url: 'https://example.invalid/pull/420',
    user: null,
  },
];
const issues = [
  {
    number: 14,
    title: 'Fix #42',
    html_url: 'https://example.invalid/issues/14',
    state: 'open',
  },
  { ...base, pull_request: {} },
  {
    number: 142,
    title: 'Keyboard shortcuts',
    html_url: 'https://example.invalid/issues/142',
    updated_at: '2026-02-01T00:00:00Z',
  },
];

async function project(prs: boolean) {
  const route = prs
    ? 'GET /repos/{owner}/{repo}/pulls'
    : 'GET /repos/{owner}/{repo}/issues';
  const request = vi.fn(async (method: string) => {
    if (method !== route) throw new Error('Unexpected request');
    return { data: prs ? pulls : issues, headers: {}, status: 200 };
  });
  const client = new GithubClient(
    { request } as unknown as Octokit,
    { owner: 'synthetic', name: 'sample' },
    {
      now: () => 0,
      sleep: async () => {
        throw new Error('Unexpected retry');
      },
    },
  );
  const result = prs ? await client.listPrs() : await client.listIssues();
  expect(request).toHaveBeenCalledExactlyOnceWith(
    route,
    expect.objectContaining({ state: 'open', per_page: 100 }),
  );
  // Compare the actual wire DTOs. Missing optional keys disappear in JSON.
  return JSON.parse(JSON.stringify(result)) as { number: number }[];
}

describe('offline GitHub picker replay', () => {
  it('matches client projections and selects PRs by exact number or text', async () => {
    const expected = await project(true);
    expect(expected.map((row) => row.number)).toEqual([42, 420]);
    for (const [filter, selected] of [
      [' ', expected],
      ['  SnOW ', [expected[0]]],
      ['#0042', [expected[0]]],
      ['42', [expected[0]]],
      ['4', []],
      ['#420', [expected[1]]],
      ['MISSING', [expected[1]]],
      ['undefined', []],
      ['unprojected', []],
      ['#9007199254740992', []],
    ] as const) {
      const encoded = JSON.stringify({ prs: true, rows: pulls, filter });
      expect(JSON.parse(replay(encoded))).toStrictEqual([expected, selected]);
    }
  });

  it('excludes PRs from issues before substring filtering and preserves order', async () => {
    const expected = await project(false);
    expect(expected.map((row) => row.number)).toEqual([14, 142]);
    for (const [filter, selected] of [
      ['42', expected],
      ['#42', [expected[0]]],
      [' KeYbOaRd ', [expected[1]]],
      ['no result', []],
    ] as const) {
      const encoded = JSON.stringify({ prs: false, rows: issues, filter });
      expect(JSON.parse(replay(encoded))).toStrictEqual([expected, selected]);
    }
  });

  it('distinguishes empty results from invalid or oversized input', () => {
    const sample = { prs: true, rows: [], filter: '' };
    const empty = JSON.stringify(sample);
    expect(replay(empty)).toBe('[[],[]]');
    const max = empty.padEnd(4096, ' ');
    expect(replay(max)).toBe('[[],[]]');
    expect(replay(max + ' ')).toBe('');
    const multibyte = JSON.stringify({ ...sample, filter: 'é'.repeat(2050) });
    expect(multibyte.length).toBeLessThan(4096);
    expect(replay(multibyte)).toBe('');
    const rows = Array.from({ length: 100 }, (_, i) => ({
      number: i + 1,
      title: '',
      html_url: '',
    }));
    const bounded = JSON.stringify({ ...sample, rows });
    expect(JSON.parse(replay(bounded))[0]).toHaveLength(100);
    const extra = JSON.stringify({
      ...sample,
      rows: [...rows, { ...rows[0], number: 101 }],
    });
    expect(extra.length).toBeLessThan(4096);
    expect(replay(extra)).toBe('');
  });

  it('rejects malformed input instead of silently losing bad rows or fields', () => {
    const sample = { prs: true, rows: [base], filter: '' };
    for (const raw of ['', '{', 'null', '[]', '{}'])
      expect(replay(raw)).toBe('');
    for (const input of [
      { ...sample, prs: 1 },
      { ...sample, filter: null },
      { ...sample, rows: {} },
      { ...sample, account: 'unexpected' },
      { ...sample, prs: false, rows: [{ ...base, state: false }] },
      ...[
        null,
        [],
        {},
        { ...base, user: { login: 1 } },
        { ...base, title: null },
        { ...base, updated_at: false },
        { ...base, html_url: [] },
        ...[-1, 0, 0.5, 2147483648, '42'].map((number) => ({
          ...base,
          number,
        })),
      ].map((row) => ({ ...sample, rows: [base, row] })),
    ])
      expect(replay(JSON.stringify(input))).toBe('');
  });
});
