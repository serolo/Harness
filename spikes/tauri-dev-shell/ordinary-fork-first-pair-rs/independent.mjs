// Held-out decisions. No shared fixture builder, policy code, replay outputs
// or session generator. Each side must match even when both adapters agree.
import { isDeepStrictEqual } from 'node:util';

const left =
  'child49-009ae96b812b4f7d64168de74b782d2367129a41f1a55fe26d777342d9049e0a';
const right =
  'child49-2520a7e656e382319ad49d6491a7e454916b45267635cf265e30178c014e8610';
const input = {
  first: 'left',
  mode: 'stop',
  lineage: 'pending',
  peer: 'captured',
  grant: 'combined',
  generation: 1,
  feed: 1,
  revision: 2,
  crossed: false,
  retained: 0,
  padding: 0,
  pending: false,
};
const stop = {
  edges: ['working', 'needs_attention'],
  rows: [
    ['left', 'left-session', 'interrupted', 'a1'],
    ['right', 'right-session', 'completed', 'b2'],
    ['left', 'left-session', 'completed', 'resumed'],
  ],
  stops: ['stop-left'],
};
const reverse = {
  edges: ['working', 'needs_attention'],
  rows: [
    ['right', 'right-session', 'interrupted', 'a1'],
    ['left', 'left-session', 'completed', 'b2'],
    ['right', 'right-session', 'completed', 'resumed'],
  ],
  stops: ['stop-right'],
};
const receipt = (handle, state) => [
  1,
  'codex',
  'offline-example-v1',
  handle,
  state,
  false,
];
const expected = [
  true,
  true,
  receipt(right, 'established'),
  true,
  'stopping',
  'working',
  true,
  [2],
  stop,
  left,
];
const reversed = { 2: receipt(left, 'established'), 8: reverse, 9: right };
const no = { 2: null, 7: [], 9: null };
const invalid = { ...no, 0: false };
const disallowed = { ...invalid, 1: false };
const unbound = { ...no, 3: false };
const overflow = { ...no, 6: false };
const onlyTerminal = { 5: 'needs_attention', 7: [1], 9: null };
const claimOnly = { 2: receipt(null, 'spent'), 7: [] };
const missing = { 2: receipt(null, 'missing') };

// Array positions encode the observable result, independent of internal
// control flow. An exchanged winner loses its claim despite valid inputs.
const checks = [
  [{}, {}],
  [{ first: 'right' }, reversed],
  [{ mode: 'force' }, { 4: 'forced', 8: { ...stop, stops: ['force-left'] } }],
  [{ crossed: true }, { 4: 'running' }],
  [{ peer: 'reserved' }, onlyTerminal],
  [{ peer: 'claimed' }, onlyTerminal],
  [{ peer: 'uncaptured' }, { 9: null }],
  [
    { first: 'right', peer: 'reserved' },
    { ...reversed, ...onlyTerminal },
  ],
  [
    { peer: 'claimed', lineage: 'afterClaim' },
    { ...claimOnly, 5: 'idle', 9: null },
  ],
  [
    { first: 'right', peer: 'claimed', lineage: 'beforeCapture' },
    { ...reversed, ...onlyTerminal, ...missing },
  ],
  [
    { peer: 'uncaptured', lineage: 'alias' },
    { ...missing, 9: null },
  ],
  [{ lineage: 'afterClaim' }, claimOnly],
  [{ lineage: 'beforeCapture' }, missing],
  [{ lineage: 'alias' }, missing],
  ...['noWinner', 'exchanged', 'beforeClaim'].map((lineage) => [
    { lineage },
    no,
  ]),
  ...[
    'sourceCleared',
    'sourceClosed',
    'spent',
    'duplicate',
    'foreign',
    'wrongModel',
    'tamper',
  ].map((lineage) => [{ lineage }, invalid]),
  [{ lineage: 'wrongOwner' }, disallowed],
  [{ lineage: 'revoked' }, unbound],
  [{ generation: 2 }, unbound],
  [{ feed: 0 }, unbound],
  [{ revision: 3 }, unbound],
  [{ peer: 'full' }, { ...no, 1: false }],
  [{ peer: 'settling' }, { ...no, 1: false }],
  [{ peer: 'stale' }, invalid],
  ...['same', 'foreign', 'unverified'].map((peer) => [{ peer }, disallowed]),
  ...['legacy', 'unilateral', 'substituted'].map((grant) => [
    { grant },
    disallowed,
  ]),
  [{ peer: 'uncaptured', pending: true, padding: 56531 }, { 9: null }],
  [{ peer: 'uncaptured', pending: true, padding: 56532 }, overflow],
  [{ retained: 19 }, {}],
  [{ retained: 20 }, overflow],
  [{ retained: 18, pending: true }, {}],
  [{ retained: 19, pending: true }, overflow],
];

// The narrow grant authorizes another first action without upgrading to
// established authority. Exercise this pairing without a Resume trace.
const together = {
  edges: ['working', 'needs_attention'],
  rows: [
    ['left', 'left-session', 'completed', 'a1'],
    ['right', 'right-session', 'completed', 'b2'],
  ],
  stops: [],
};
checks.push(
  [{ mode: 'together', grant: 'narrow' }, { 8: together }],
  [
    {
      mode: 'together',
      grant: 'narrow',
      peer: 'claimed',
      lineage: 'exchanged',
    },
    { ...no, 5: 'idle', 8: together },
  ],
);

const malformed = [
  null,
  false,
  1,
  [],
  {},
  ...[
    { first: 'child' },
    { mode: 'retry' },
    { lineage: 'replay' },
    { peer: 'unrelated' },
    { grant: 'paired' },
    { grant: null },
    { grant: true },
    { grant: undefined },
    { generation: -1 },
    { generation: 0.25 },
    { generation: 101 },
    { feed: null },
    { feed: '1' },
    { revision: true },
    { revision: 101 },
    { crossed: 0 },
    { padding: 65537 },
    { padding: 0.5 },
    { retained: -1 },
    { retained: 33 },
    { pending: 'false' },
    { mode: 'x'.repeat(2048) },
    { intent: 'first' },
    { contextId: 'left' },
    { token: 'unbound' },
    { sourceTurnId: null },
    { initialSessionId: right },
    { forkSession: true },
    { sessionId: left },
    { harness: 'codex' },
    { model: 'synthetic' },
    { ordinaryOnly: true },
    { paired: true },
    { firstWithEstablished: true },
    { firstWithFirst: true },
    { firstWithFirstAndEstablished: true },
    { claimed: true },
    { firstRead: {} },
    { firstSource: 'substituted' },
    { admittedId: 'forged' },
    { revision: undefined, firstWithFirst: false },
  ].map((patch) => ({ ...input, ...patch })),
];

export function compareIndependent(ts, rs) {
  for (const run of [ts, rs]) {
    for (const [i, [patch, fields]] of checks.entries()) {
      const result = run(JSON.stringify({ ...input, ...patch }));
      const required = Object.assign([...expected], fields);
      if (!result || !isDeepStrictEqual(JSON.parse(result), required))
        throw Error('Independent decision ' + i);
    }
    for (const [i, value] of malformed.entries()) {
      if (run(JSON.stringify(value)) !== '')
        throw Error('Malformed decision ' + i);
    }
  }
  return { independent: checks.length, malformed: malformed.length };
}
