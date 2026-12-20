import assert from 'node:assert/strict';
import { samples } from './fixtures.mjs';

// The flags matrix is exhaustive. Check its semantics against literal
// expectations as well, without crediting those rows as fresh vectors.
export function compareIndependent(replay, port) {
  const policy = {
    connected: true,
    signIn: null,
    logout: true,
    disabled: false,
  };
  const views = [
    [
      { kind: 'policy', status: null, busy: true },
      { connected: false, signIn: null, logout: false, disabled: true },
    ],
    [{ kind: 'policy', status: { authenticated: true }, busy: false }, policy],
    [
      {
        kind: 'policy',
        status: { available: false, authenticated: true },
        busy: false,
      },
      policy,
    ],
    ...[0, 1, 2, 3, 4].map((status) => [
      { kind: 'offline', status, busy: false },
      {
        flags: { available: status !== 1, authenticated: status === 4 },
        policy: {
          connected: status === 4,
          signIn: ['Sign in', null, 'Sign in', 'Sign in', 'Sign in again'][
            status
          ],
          logout: status === 4,
          disabled: false,
        },
      },
    ]),
  ];
  const step = (status, action, pending = false, extra = {}) => ({
    kind: 'transition',
    state: { revision: 44, status },
    pending,
    request: { action, revision: 44, ...extra },
  });
  const state = (revision, status, pending = false) => ({
    state: { revision, status },
    pending,
  });
  const renew = step(4, 'complete', true);
  const cancel = step(4, 'cancel', true);
  const recovery = (sample, dispatched, revision, status) => ({
    ...sample,
    kind: 'recovery',
    dispatched,
    actual: { revision, status },
  });
  const begin = { action: 'begin', revision: 44 };
  const request = (lease, patch = {}) => ({
    kind: 'request',
    lease,
    request: { ...begin, ...patch },
  });
  const heldOut = [
    [step(0, 'begin'), state(44, 0, true)],
    [step(1, 'begin'), null],
    [step(2, 'begin'), state(44, 2, true)],
    [step(3, 'complete', true), state(45, 4)],
    [step(4, 'begin'), state(44, 4, true)],
    [cancel, state(44, 4)],
    [renew, state(45, 4)],
    [step(4, 'logout'), state(45, 0)],
    [step(4, 'logout', true), null],
    [step(4, 'sample', false, { sample: 0 }), null],
    [step(1, 'sample', false, { sample: 2 }), state(45, 2)],
    [step(1, 'sample', false, { sample: 1 }), null],
    [step(0, 'refresh'), state(44, 0)],
    [step(1, 'cancel', true), null],
    [step(0, 'begin', false, { revision: 45 }), null],
    [step(0, 'begin', false, { env: [] }), null],
    [step(0, 'begin', false, { agent: 1 }), null],
    [request(0), false],
    [request(1), true],
    [request(2), false],
    [request(3), false],
    [request(4), false],
    [request(1, { action: 'sample', sample: 4 }), false],
    [request(1, { mcp: [] }), false],
    [recovery(renew, true, 44, 4), true],
    [recovery(renew, true, 45, 4), true],
    [recovery(renew, false, 45, 4), false],
    [recovery(renew, true, 45, 0), false],
    [recovery(renew, true, 46, 4), false],
    [recovery(cancel, true, 45, 4), false],
    [recovery(cancel, true, 44, 4), true],
  ];
  // Exercise alternate numeric encodings separately. JSON.stringify would
  // erase exactly the boundary these cases need to check.
  const decimal = JSON.stringify(request(1));
  const lost = JSON.stringify(recovery(renew, true, 45, 4));
  const lexical = [
    [decimal.replace('"lease":1', '"lease":1.0'), 'true'],
    [decimal.replace('44', '4.4e1'), 'true'],
    [decimal.replace('44', '-0'), 'false'],
    [decimal.replace('44', '4.40'), 'false'],
    [lost.replaceAll('44', '44.0'), 'true'],
    [lost.replace('45', '4.5e1'), 'true'],
    [lost.replace('45', '45.50'), 'false'],
    [lost.replace('45', '-0.0'), 'false'],
  ];
  for (const [encoded, expected] of lexical) {
    assert.notEqual(encoded, JSON.stringify(JSON.parse(encoded)));
    for (const run of [replay, port]) assert.equal(run(encoded), expected);
  }
  const malformed = [
    '{',
    'null',
    '[]',
    '{}',
    ' '.repeat(1025) + JSON.stringify(renew),
    ...[
      { ...renew, extra: true },
      { ...renew, request: null },
      { ...renew, request: [] },
      { ...renew, pending: null },
      step(4, 'begin', false, { token: 'invalid' }),
      request(5),
      request(false),
      { ...request(1), agent: 1 },
      { ...recovery(renew, true, 45, 4), dispatched: 1 },
      ...[
        false,
        0,
        [],
        { user: 1 },
        { available: null },
        { authenticated: 'yes' },
      ].map((status) => ({ kind: 'policy', status, busy: false })),
      ...[-1, 5, 1.5, '1', false, null].map((status) => ({
        kind: 'offline',
        status,
        busy: true,
      })),
    ].map((sample) => JSON.stringify(sample)),
  ];
  const recorded = new Set(samples().map((sample) => JSON.stringify(sample)));
  for (const [input, expected] of [...views, ...heldOut]) {
    const encoded = JSON.stringify(input);
    assert.equal(
      recorded.has(encoded),
      input.kind === 'policy' || input.kind === 'offline',
    );
    for (const run of [replay, port])
      assert.deepEqual(JSON.parse(run(encoded)), expected);
  }
  for (const encoded of malformed)
    for (const run of [replay, port]) assert.equal(run(encoded), '');
  return {
    lexical: lexical.length,
    views: views.length,
    independent: heldOut.length,
    rejected: malformed.length,
  };
}
