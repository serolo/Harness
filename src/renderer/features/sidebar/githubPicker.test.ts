import { describe, expect, it } from 'vitest';
import { filterIssues, filterPrs } from './githubPicker';

const url = 'https://example.invalid/';
const rows = [
  { number: 12, title: 'Search offline', author: 'Maple', url },
  { number: 123, title: 'Keyboard help', url },
  { number: 99, title: 'Document #12', url },
];
describe('GitHub picker local search', () => {
  it.each([
    [' ', [12, 123, 99]],
    [' mAPle ', [12]],
    ['#12', [12]],
    ['0012', [12]],
    [' #0012 ', [12]],
    ['1', []],
    ['#13', []],
    ['#0', []],
    ['#9007199254740992', []],
    ['UNDEFINED', []],
    ['KEYBOARD h', [123]],
    ['.*', []],
  ] as const)('matches PRs for %j in source order', (query, expected) => {
    expect(filterPrs(rows, query).map((row) => row.number)).toEqual(expected);
  });
  it('keeps issue substring searches independent of exact PR rules and authors', () => {
    expect(filterIssues(rows, '12')).toEqual(rows);
    expect(filterIssues(rows, '#12')).toEqual([rows[2]]);
    expect(filterIssues(rows, ' mapLE ')).toEqual([]);
    expect(filterIssues(rows, ' OffLINE ')).toEqual([rows[0]]);
    expect(filterIssues([], '')).toEqual([]);
    expect(filterPrs([], '#12')).toEqual([]);
  });
});
