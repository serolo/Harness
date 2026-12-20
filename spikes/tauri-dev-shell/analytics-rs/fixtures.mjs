// The Electron test verifies this recording directly against the current
// and previous 90-day dashboard windows of the disposable database.
export const dashboard = {
  eligible: 4,
  observed: 3,
  current: [
    ['turns.total', 4, 'count'],
    ['tokens.input', 600, 'tokens'],
    ['tokens.output', 120, 'tokens'],
    ['cost.estimated', 375000, 'usd_micros'],
  ],
  previous: [
    ['turns.total', 1, 'count'],
    ['tokens.input', 50, 'tokens'],
    ['tokens.output', 0, 'tokens'],
    ['cost.estimated', 25000, 'usd_micros'],
  ],
};

const samples = [
  [0, 0],
  [1, 1],
  [7, 0],
  [3, 1],
  [3, 2],
  [32, 1],
  [32, 31],
  [64, 1],
  [128, 3],
  [8, 12],
  [4, -1],
  [10001, 10000],
];
const periods = [
  {
    current: [['tokens.input', null, 'tokens']],
    previous: [['tokens.input', 0, 'tokens']],
  },
  {
    current: [['turns.total', 1, 'count']],
    previous: [['turns.total', 0, 'count']],
  },
  {
    current: [['tokens.output', 0, 'tokens']],
    previous: [['tokens.output', 10, 'tokens']],
  },
  {
    current: [
      ['tokens.input', 7, 'tokens'],
      ['cost.estimated', 12345, 'usd_micros'],
      ['tokens.output', 34, 'tokens'],
    ],
    previous: [
      ['cost.estimated', null, 'usd_micros'],
      ['tokens.input', 6, 'tokens'],
    ],
  },
];
export const examples = [
  dashboard,
  ...samples.flatMap(([eligible, observed]) =>
    periods.map((period) => ({ eligible, observed, ...period })),
  ),
];
