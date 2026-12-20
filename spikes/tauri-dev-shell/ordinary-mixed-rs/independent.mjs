// Handwritten outputs, deliberately independent of fixtures and both ports.
import { isDeepStrictEqual } from 'node:util';
export function compareIndependent(ts, rs) {
  const base = {
    first: 'ordinary',
    mode: 'stop',
    lineage: 'interrupted',
    peer: 'ordinary',
    intent: 'resume',
    generation: 1,
    feed: 1,
    revision: 2,
    crossed: false,
    retained: 0,
    padding: 0,
    pending: false,
  };
  const handle =
    'child49-009ae96b812b4f7d64168de74b782d2367129a41f1a55fe26d777342d9049e0a';
  const trace = {
    edges: ['working', 'needs_attention'],
    rows: [
      ['ordinary', null, 'interrupted', 'a1'],
      ['child', 'child-session', 'completed', 'b2'],
      ['ordinary', null, 'completed', 'resumed'],
    ],
    stops: ['stop-ordinary'],
  };
  const expected = [
    'established',
    true,
    handle,
    true,
    'stopping',
    'working',
    true,
    [1],
    trace,
  ];
  const deny = { 0: null, 1: false, 2: null };
  const probes = [
    [{}, {}],
    [{ lineage: 'older' }, { ...deny, 0: 'missing', 7: [1, 2] }],
    [{ lineage: 'pending' }, { ...deny, 7: [] }],
    [{ lineage: 'projected' }, deny],
    [{ lineage: 'parent' }, deny],
    [{ lineage: 'duplicate' }, deny],
    [{ lineage: 'cleared' }, { ...deny, 7: [] }],
    [{ lineage: 'own' }, { 2: null }],
    [{ peer: 'child' }, { 1: false, 2: null }],
    [{ peer: 'settling' }, { 1: false, 2: null, 5: 'needs_attention' }],
    [{ peer: 'none' }, { 5: 'needs_attention' }],
    [{ generation: 2 }, { 2: null, 3: false }],
    [
      { feed: 2, crossed: true },
      { 2: null, 3: false, 4: 'running' },
    ],
    [{ revision: 3 }, { 2: null, 3: false }],
    [{ padding: 60965 }, { 6: false }],
    [{ retained: 19, pending: true }, { 6: false }],
  ];
  const bad = [
    null,
    false,
    1,
    [],
    {},
    ...[
      { first: 'external' },
      { mode: 'retry' },
      { lineage: 'other' },
      { peer: 'unknown' },
      { intent: 'first' },
      { generation: -1 },
      { generation: 0.5 },
      { feed: 101 },
      { feed: null },
      { revision: true },
      { crossed: 1 },
      { retained: 33 },
      { retained: -1 },
      { padding: 65537 },
      { padding: 1.5 },
      { pending: 'a' },
      { intent: undefined },
      { extra: 1 },
      { mode: 'force'.repeat(1024) },
    ].map((patch) => ({ ...base, ...patch })),
  ];
  for (const run of [ts, rs]) {
    for (const [i, [patch, fields]] of probes.entries()) {
      const actual = JSON.parse(run(JSON.stringify({ ...base, ...patch })));
      if (!isDeepStrictEqual(actual, Object.assign([...expected], fields)))
        throw Error('Independent decision ' + i);
    }
    for (const v of bad)
      if (run(JSON.stringify(v)) !== '') throw Error('Malformed decision');
  }
  return { independent: probes.length, malformed: bad.length };
}
