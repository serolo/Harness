// Handwritten traces with expected outcomes independent of either adapter.
export function compareIndependent(ts, rs) {
  const example = {
    target: 'C',
    owners: ['A'],
    generation: 1,
    feed: 1,
    revision: 2,
    frames: 'SxdE',
    phase: 'running',
    action: 'finish',
    crossed: false,
    prompt: 'probe',
    pending: [],
    turns: [
      ['B-', 1, 0],
      ['C', 2, 0],
      ['A*', 4, 0],
      ['-', 2, 0],
      ['C*', 1, 0],
    ],
  };
  const expected = [
    true,
    true,
    [true, 1, 'turn_end'],
    'completed',
    'working',
    true,
    [1, 4],
  ];
  const scenarios = [
    [{}, {}],
    [{ owners: ['C'] }, { 0: false }],
    [
      { owners: ['A', 'B'], frames: 'SXd' },
      { 0: false, 2: null },
    ],
    [
      { owners: ['fork'], revision: 1 },
      { 0: false, 1: false },
    ],
    [
      { owners: ['settling'], generation: 2 },
      { 0: false, 1: false },
    ],
    [
      { feed: 4, frames: 'SxxxxxddddX' },
      { 1: false, 2: [true, 4, 'error'] },
    ],
    [{ frames: 'SS' }, { 2: null }],
    [{ frames: 'Sddddd' }, { 2: null }],
    [{ phase: 'forced' }, { 3: 'interrupted' }],
    [{ action: 'force', crossed: true }, { 3: 'running' }],
    [{ phase: 'stopping', action: 'force' }, { 3: 'forced' }],
    [
      {
        turns: [
          ['-', 2, 0],
          ['C-', 2, 0],
          ['C', 1, 0],
        ],
      },
      { 4: 'needs_attention', 6: [2] },
    ],
    [
      {
        turns: [
          ['A*', 2, 0],
          ['C-', 1, 0],
        ],
      },
      { 6: [] },
    ],
    [
      { turns: Array(31).fill(['-', 1, 0]), pending: ['sibling'] },
      { 4: 'needs_attention', 5: false, 6: [] },
    ],
    [{ turns: [['C-', 1, 63000]] }, { 4: 'needs_attention', 5: false, 6: [] }],
    [
      { turns: Array(21).fill(['B-', 6, 0]) },
      { 4: 'needs_attention', 5: false, 6: [] },
    ],
  ];
  const invalid = [
    null,
    [],
    {},
    1,
    ...[
      { owners: ['X'] },
      { owners: ['A', 'B', 'C'] },
      { generation: -1 },
      { feed: 1.5 },
      { revision: 101 },
      { target: 'D' },
      { frames: 'S?' },
      { frames: 'x'.repeat(17) },
      { phase: 'other' },
      { action: 'retry' },
      { crossed: 'false' },
      { turns: [['C', 7, 0]] },
      { turns: [['-', 0, 0]] },
      { turns: [['C', 2, 65537]] },
      { turns: [['X', 1, 0]] },
      { pending: ['a', 'b'] },
      { prompt: 'x'.repeat(1025) },
      { prompt: '\t' },
      { prompt: '' },
      { extra: true },
    ].map((extra) => ({ ...example, ...extra })),
  ];
  for (const fn of [ts, rs]) {
    for (const [i, [extra, fields]] of scenarios.entries()) {
      const actual = fn(JSON.stringify({ ...example, ...extra }));
      if (actual !== JSON.stringify(Object.assign([...expected], fields)))
        throw Error('Independent decision ' + i);
    }
    for (const entry of invalid)
      if (fn(JSON.stringify(entry)) !== '')
        throw Error('Accepted malformed sample');
  }
  return { independent: scenarios.length, malformed: invalid.length };
}
