import { examples } from './fixtures.mjs';

// Include hand-computed results independent of the TypeScript recording.
// Cover samples that round to an endpoint without changing coverage status.
const independent = [
  [
    {
      eligible: 100000,
      observed: 99999,
      current: [['tokens.input', 0, 'tokens']],
      previous: [['tokens.output', 3, 'tokens']],
    },
    [
      [100000, 99999, 100, 'partial'],
      [['tokens.input', 0, null, null, 'tokens']],
    ],
  ],
  [
    {
      eligible: 100000,
      observed: 1,
      current: [['turns.total', 0, 'count']],
      previous: [],
    },
    [[100000, 1, 0, 'partial'], [['turns.total', 0, null, null, 'count']]],
  ],
  [
    {
      eligible: 0,
      observed: 9,
      current: [
        ['tokens.output', null, 'tokens'],
        ['cost.estimated', 0, 'usd_micros'],
      ],
      previous: [
        ['cost.estimated', 50, 'usd_micros'],
        ['tokens.output', 0, 'tokens'],
      ],
    },
    [
      [0, 0, 0, 'unavailable'],
      [
        ['tokens.output', null, 0, null, 'tokens'],
        ['cost.estimated', 0, 50, -50, 'usd_micros'],
      ],
    ],
  ],
  [
    {
      eligible: 9,
      observed: 7,
      current: [
        ['tokens.input', 9007199254740991, 'tokens'],
        ['tokens.output', 3, 'tokens'],
      ],
      previous: [
        ['tokens.output', null, 'tokens'],
        ['tokens.input', 0, 'tokens'],
      ],
    },
    [
      [9, 7, 77.78, 'partial'],
      [
        ['tokens.input', 9007199254740991, 0, 9007199254740991, 'tokens'],
        ['tokens.output', 3, null, null, 'tokens'],
      ],
    ],
  ],
];

const base = {
  eligible: 3,
  observed: 2,
  current: [['turns.total', 1, 'count']],
  previous: [],
};
const malformed = [
  '{',
  'null',
  '[]',
  ' '.repeat(4096) + JSON.stringify(base),
  ...[
    { eligible: -1 },
    { observed: 0.5 },
    { observed: '2' },
    { unexpected: true },
    { current: [] },
    { current: [['turns.total', 1, 'tokens']] },
    { current: [['other', 1, 'count']] },
    { current: [['turns.total', -1, 'count']] },
    { previous: null },
    { previous: [...base.current, ...base.current] },
    { previous: [['turns.total', 0, 'tokens']] },
    { previous: [['tokens.output', 9007199254740992, 'tokens']] },
  ].map((change) => JSON.stringify({ ...base, ...change })),
];

export function compareIndependent(replay, rust) {
  const seen = new Set(examples.map((x) => JSON.stringify(x)));
  for (const [sample, expected] of independent) {
    const input = JSON.stringify(sample);
    if (
      seen.has(input) ||
      replay(input) !== JSON.stringify(expected) ||
      rust(input) !== JSON.stringify(expected)
    )
      throw new Error('Independent analytics case failed');
    seen.add(input);
  }
  for (const input of malformed) {
    if (seen.has(input) || replay(input) !== '' || rust(input) !== '')
      throw new Error('Malformed analytics case accepted');
    seen.add(input);
  }
  return { independent: independent.length, rejected: malformed.length };
}
