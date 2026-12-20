// Only fixed, inert rows. The issue feed deliberately includes a pull.
const updated_at = '2026-01-01T00:00:00Z';
const row = (kind, number, title) => ({
  number,
  title,
  html_url: 'https://example.invalid/' + kind + '/' + number,
  updated_at,
});
export const pulls = [
  { ...row('pull', 12, 'Improve offline search'), user: { login: 'maple' } },
  { ...row('pull', 123, 'Update keyboard shortcuts'), user: null },
  {
    number: 9,
    title: 'Trim: punctuation!',
    html_url: 'https://example.invalid/pull/9',
  },
];
export const issues = [
  { ...row('issues', 21, 'Restore filter focus'), state: 'open' },
  { ...row('pull', 12, 'Improve offline search'), pull_request: {} },
  { ...row('issues', 214, 'Document search tips'), state: 'open' },
];
const searches = [
  '',
  '  ',
  '  MAPLE  ',
  'map',
  'SEARCH',
  'shortCUT',
  '12',
  '#12',
  '  #00012 ',
  '1',
  '123',
  '9',
  '  #9  ',
  '0000',
  '#0',
  '-12',
  '#-12',
  '#129',
  '21',
  'filter',
  '9007199254740992',
  'Trim:',
  '????',
  'e 1',
  'tips 2',
  'undefined',
];
export const examples = [true, false].flatMap((prs) => [
  ...searches.map((filter) => ({ prs, rows: prs ? pulls : issues, filter })),
  { prs, rows: [], filter: '' },
]);
