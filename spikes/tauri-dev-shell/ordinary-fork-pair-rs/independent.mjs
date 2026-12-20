// Inputs, expected decisions and receipts fixed independently of both replays.
import { isDeepStrictEqual } from 'node:util';

export function compareIndependent(ts, rs) {
  const base = {
    first: 'left',
    mode: 'stop',
    lineage: 'interrupted',
    peer: 'child',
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
  const stopped = {
    edges: ['working', 'needs_attention'],
    rows: [
      ['left', 'left-session', 'interrupted', 'a1'],
      ['right', 'right-session', 'completed', 'b2'],
      ['left', 'left-session', 'completed', 'resumed'],
    ],
    stops: ['stop-left'],
  };
  const together = {
    edges: ['working', 'needs_attention'],
    rows: [
      ['right', 'right-session', 'completed', 'a1'],
      ['left', 'left-session', 'completed', 'b2'],
    ],
    stops: [],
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
    stopped,
  ];
  const deny = { 0: null, 1: false, 2: null };
  const conflict = { 1: false, 2: null };
  const retired = { 2: null, 3: false };
  const probes = [
    [{}, {}],
    [
      { first: 'right', mode: 'together', intent: 'send', lineage: 'own' },
      { 8: together },
    ],
    [
      { mode: 'force' },
      { 4: 'forced', 8: { ...stopped, stops: ['force-left'] } },
    ],
    [{ crossed: true }, { 4: 'running' }],
    [{ lineage: 'own' }, { 2: null }],
    [{ lineage: 'older' }, { ...conflict, 0: 'missing', 7: [1, 2] }],
    [{ lineage: 'pending' }, { ...deny, 7: [] }],
    [{ lineage: 'cleared' }, { ...deny, 7: [] }],
    [{ lineage: 'projected' }, deny],
    [{ lineage: 'parent' }, deny],
    [{ lineage: 'duplicate' }, deny],
    [{ lineage: 'exchanged' }, deny],
    [{ peer: 'uncaptured' }, {}],
    [{ peer: 'unverified' }, conflict],
    [{ peer: 'stale' }, { 2: null }],
    [{ peer: 'same' }, conflict],
    [{ peer: 'full' }, conflict],
    [{ peer: 'none' }, { 5: 'needs_attention' }],
    [{ generation: 2 }, retired],
    [{ feed: 2 }, retired],
    [{ revision: 3 }, retired],
    [{ peer: 'uncaptured', padding: 59097 }, {}],
    [{ peer: 'uncaptured', padding: 59098 }, { 6: false }],
    [{ retained: 19, pending: true }, { 6: false }],
  ];
  const bad = [
    null,
    false,
    1,
    [],
    {},
    ...[
      { first: 'ordinary' },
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
      { sessionId: handle },
      { forkSession: true },
      { harness: 'codex' },
      { model: 'synthetic' },
      { establishedFrom: 'left' },
      { admittedId: 'right' },
      { lineage: null },
      { revision: undefined, sourceTurnId: null },
    ].map((patch) => ({ ...base, ...patch })),
  ];
  for (const run of [ts, rs]) {
    for (const [i, [patch, fields]] of probes.entries()) {
      const raw = run(JSON.stringify({ ...base, ...patch }));
      if (
        !raw ||
        !isDeepStrictEqual(
          JSON.parse(raw),
          Object.assign([...expected], fields),
        )
      )
        throw Error('Independent decision ' + i);
    }
    for (const v of bad)
      if (run(JSON.stringify(v)) !== '') throw Error('Malformed decision');
  }
  return { independent: probes.length, malformed: bad.length };
}
