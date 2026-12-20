// Inputs, expected decisions and receipts fixed independently of both replays.
import { isDeepStrictEqual } from 'node:util';

export function compareIndependent(ts, rs) {
  const base = {
    first: 'left',
    mode: 'stop',
    lineage: 'pending',
    peer: 'child',
    intent: 'send',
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

  const established =
    'child49-2520a7e656e382319ad49d6491a7e454916b45267635cf265e30178c014e8610';
  const stopped = {
    edges: ['working', 'needs_attention'],
    rows: [
      ['left', 'left-session', 'interrupted', 'a1'],
      ['right', 'right-session', 'completed', 'b2'],
      ['left', 'left-session', 'completed', 'resumed'],
    ],
    stops: ['stop-left'],
  };
  const tuple = (session, state) => [
    1,
    'codex',
    'offline-example-v1',
    session,
    state,
    false,
  ];
  const expected = [
    true,
    true,
    tuple(handle, 'established'),
    true,
    'stopping',
    'working',
    true,
    [3],
    stopped,
    established,
  ];

  const no = { 2: null, 7: [], 9: null };
  const denied = { ...no, 0: false };
  const occupied = { ...no, 1: false };
  const peerDenied = { ...denied, 1: false };
  const probes = [
    [{}, {}],
    [
      { first: 'right' },
      {
        7: [2],
        8: {
          edges: ['working', 'needs_attention'],
          rows: [
            ['right', 'right-session', 'interrupted', 'a1'],
            ['left', 'left-session', 'completed', 'b2'],
            ['right', 'right-session', 'completed', 'resumed'],
          ],
          stops: ['stop-right'],
        },
      },
    ],
    [
      { mode: 'force' },
      { 4: 'forced', 8: { ...stopped, stops: ['force-left'] } },
    ],
    [{ crossed: true }, { 4: 'running' }],
    [{ intent: 'resume', lineage: 'interrupted' }, {}],
    [{ intent: 'resume' }, denied],
    ...[
      'sourceClosed',
      'sourceCleared',
      'spent',
      'duplicate',
      'foreign',
      'wrongOwner',
      'wrongModel',
      'tamper',
      'missing',
      'exchanged',
    ].map((lineage) => [{ lineage }, denied]),
    [{ lineage: 'beforeClaim' }, no],
    [{ lineage: 'noWinner' }, no],
    [{ lineage: 'afterClaim' }, { 2: tuple(null, 'spent'), 7: [] }],
    [{ lineage: 'beforeCapture' }, { 2: tuple(null, 'missing') }],
    [{ lineage: 'alias' }, { 2: tuple(null, 'missing') }],
    [{ lineage: 'revoked' }, { ...no, 3: false }],
    [{ peer: 'first' }, peerDenied],
    [{ peer: 'unverified' }, peerDenied],
    [{ peer: 'full' }, occupied],
    [{ peer: 'reserved' }, { 5: 'needs_attention', 7: [2] }],
    [{ generation: 2 }, { ...no, 3: false }],
    [{ revision: 0 }, { ...no, 3: false }],
    [{ feed: 2 }, { ...no, 3: false }],
    [{ peer: 'uncaptured' }, {}],
    [{ padding: 59097, peer: 'uncaptured' }, {}],
    [
      { padding: 59098, peer: 'uncaptured' },
      { ...no, 6: false },
    ],
  ];
  const bad = [
    null,
    false,
    1,
    [],
    {},
    ...[
      { first: 'unknown' },
      { mode: 'retry' },
      { lineage: 'other' },
      { peer: 'unknown' },
      { intent: 'wrong' },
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
      { firstWithEstablished: true },
      { ordinaryOnly: false },
      { paired: true },
      { firstSource: 'forged' },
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
