import assert from 'node:assert/strict';
import { samples } from './fixtures.mjs';

// Independently expected, deliberately outside the recorded corpus. Schema
// acceptance here documents Electron behavior only and grants no Tauri access.
export function compareIndependent(replay, port, schema) {
  const draft = {
    kind: 'draft',
    env: [
      [2, 3],
      [1, 1],
      [0, 2],
      [2, 2],
    ],
    mcp: [],
  };
  const normalized = {
    env: [
      [2, 2],
      [1, 1],
    ],
    live: [
      ['B', 'two'],
      ['A', 'one'],
    ],
  };
  const server = { server: 2, args: [], env: [] };
  const nested = { server: 2, args: [0, 1, 1, 2], env: [[2, 1]] };
  const empty = { name: 'S2', command: 'inert' };
  const full = {
    ...empty,
    args: ['', 'one two', 'one two', 'two'],
    env: { B: 'one' },
  };
  const duplicate = {
    ...server,
    env: [
      [2, 2],
      [0, 1],
      [2, 3],
    ],
  };
  const state = { revision: 17, env: [[1, 2]], mcp: [nested] };
  const reset = { revision: 18, env: [], mcp: [] };
  const pending = { ...state, revision: 18, env: [] };
  const step = (request, proposal = null) => ({
    kind: 'transition',
    state,
    pending: proposal,
    request: { revision: 17, ...request },
  });
  const prepare = { action: 'prepare' };
  const commit = { action: 'commit' };
  const reveal = (current, target) => ({ kind: 'reveal', current, target });
  const cases = [
    [
      { ...draft, mcp: [server, nested] },
      {
        ...normalized,
        duplicates: [[], []],
        configs: [empty, full],
        mcp: [server, nested],
      },
    ],
    [
      { ...draft, mcp: [nested, nested] },
      {
        ...normalized,
        duplicates: [[], []],
        configs: [full, full],
        mcp: [nested, nested],
      },
    ],
    [
      { ...draft, mcp: [nested, duplicate] },
      { ...normalized, duplicates: [[], [2]], configs: null, mcp: null },
    ],
    [reveal(null, 2), 2],
    [reveal(2, 7), 7],
    [reveal(7, 7), null],
    [reveal(7, null), null],
    [reveal(2, null), null],
    [step({ ...prepare, env: [] }), { state, pending }],
    [
      step({ ...prepare, mcp: [server] }),
      { state, pending: { ...state, revision: 18, mcp: [server] } },
    ],
    [step({ ...prepare, reset: true }), { state, pending: reset }],
    [step({ ...prepare, env: state.env }), null],
    [
      step({
        ...prepare,
        env: [
          [2, 1],
          [2, 3],
        ],
      }),
      null,
    ],
    [step({ ...prepare, mcp: [duplicate] }), null],
    [step({ ...prepare, mcp: [{ ...server, args: [1, 1, 2, 3, 1] }] }), null],
    [step({ ...prepare, env: [] }, pending), null],
    [step(commit, pending), { state: pending }],
    [step(commit, reset), { state: reset }],
    [step(commit), null],
    [step({ ...commit, revision: 16 }, pending), null],
    [step(commit, { ...pending, revision: 19 }), null],
    [step(commit, { ...pending, mcp: [server] }), null],
    [step({ action: 'cancel' }, pending), { state }],
    [
      { kind: 'transition', state, pending, request: { action: 'read' } },
      { state },
    ],
    [step({ ...prepare, mcp: [full] }), null],
  ];
  const recorded = new Set(samples().map((input) => JSON.stringify(input)));
  for (const [input, expected] of cases) {
    const encoded = JSON.stringify(input);
    assert(!recorded.has(encoded));
    for (const implementation of [replay, port])
      assert.deepEqual(JSON.parse(implementation(encoded)), expected);
  }
  const malformed = [
    '{',
    'null',
    '[]',
    '{}',
    ' '.repeat(1025) + JSON.stringify(draft),
    ...[
      { ...draft, extra: true },
      { ...draft, env: [[]] },
      { ...draft, env: [[1, 4]] },
      { ...draft, env: [['A', 1]] },
      { ...draft, mcp: [{ ...server, args: [0, 0, 0, 0, 0] }] },
      { ...draft, mcp: [full] },
      reveal(-1, 1),
      reveal(1, 13),
      reveal(false, null),
      reveal('1', 1),
      { ...step(commit), request: null },
      { ...step(commit), pending: false },
      step({ ...commit, token: 'invalid' }),
      ...[
        { revision: 0 },
        { revision: 1000001 },
        { revision: 1.5 },
        { extra: 1 },
        { env: [...state.env, ...state.env] },
        { mcp: [duplicate] },
      ].map((patch) => ({ ...step(commit), state: { ...state, ...patch } })),
    ].map((sample) => JSON.stringify(sample)),
  ];
  for (const encoded of malformed)
    for (const implementation of [replay, port])
      assert.equal(implementation(encoded), '');
  const reference = {
    env: Object.fromEntries(normalized.live),
    mcp: [empty, full, full],
  };
  const result = schema.parse(reference);
  assert.deepEqual(result.env, reference.env);
  assert.deepEqual(result.mcp, reference.mcp);
  assert(!schema.safeParse({ mcp: [server] }).success);
  assert(!schema.safeParse({ env: state.env }).success);
  return { independent: cases.length, rejected: malformed.length, schema: 3 };
}
