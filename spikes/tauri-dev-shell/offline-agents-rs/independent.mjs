import assert from 'node:assert/strict';

// Expected outcomes authored separately from the recording and the Rust port.
export function compareIndependent(replay, port) {
  const none = { authenticated: false, authMethod: 'none' };
  const cli = { authenticated: true, authMethod: 'cli' };
  const api = { authenticated: true, authMethod: 'api_key' };
  const resolve = {
    kind: 'resolve',
    provider: 'codex',
    succeeded: true,
    configured: false,
    stdout: 'Unknown format',
  };
  const policy = {
    kind: 'policy',
    provider: 'cursor',
    selected: 'api_key',
    previous: 'cli',
    providerChanged: false,
    installed: true,
    ...cli,
  };
  const state = {
    installed: true,
    configured: false,
    cli: false,
    error: false,
    revision: 999999,
  };
  const next = { ...state, revision: 1000000 };
  const step = {
    kind: 'transition',
    provider: 'claude_code',
    state,
    action: 'begin',
    pending: false,
    revision: state.revision,
  };
  const cases = [
    [resolve, cli],
    [{ ...resolve, succeeded: false, stdout: 'using API KEY' }, none],
    [{ ...resolve, provider: 'claude_code', stdout: '[false]' }, none],
    [
      {
        ...resolve,
        provider: 'claude_code',
        stdout: '[false]',
        configured: true,
      },
      api,
    ],
    [
      policy,
      {
        installed: true,
        authMethod: 'cli',
        selectedMethodConnected: false,
        supportsApiKey: false,
        canLogin: false,
        isManagedApiKey: false,
        isManagedCli: false,
        synchronized: 'api_key',
      },
    ],
    [
      { ...policy, provider: 'codex', providerChanged: true },
      {
        installed: true,
        authMethod: 'cli',
        selectedMethodConnected: false,
        supportsApiKey: true,
        canLogin: true,
        isManagedApiKey: true,
        isManagedCli: false,
        synchronized: 'cli',
      },
    ],
    [step, { state, pending: true, ...none }],
    [
      { ...step, action: 'complete', pending: true },
      { state: { ...next, cli: true }, pending: false, ...cli },
    ],
    [
      { ...step, action: 'cancel', pending: true },
      { state, pending: false, ...none },
    ],
    [
      { ...step, action: 'complete', pending: true, revision: next.revision },
      null,
    ],
    [
      { ...step, action: 'configure', state: next, revision: next.revision },
      null,
    ],
    [
      {
        ...step,
        action: 'remove',
        state: { ...state, configured: true, cli: true },
      },
      { state: { ...next, cli: true }, pending: false, ...cli },
    ],
    [
      { ...step, action: 'remove', state: { ...state, configured: true } },
      { state: next, pending: false, ...none },
    ],
    [
      { ...step, action: 'configure', state: { ...state, configured: true } },
      null,
    ],
    [
      { ...step, action: 'read', pending: true },
      { state, pending: false, ...none },
    ],
    [{ ...step, state: { ...state, error: true } }, null],
    [{ ...step, state: { ...state, installed: false } }, null],
  ];
  for (const [input, expected] of cases)
    for (const implementation of [replay, port])
      assert.deepEqual(
        JSON.parse(implementation(JSON.stringify(input))),
        expected,
      );
  const malformed = [
    '{',
    'null',
    '[]',
    '{}',
    ' '.repeat(1025) + JSON.stringify(step),
    JSON.stringify({ ...resolve, stdout: '\ud800' }),
    JSON.stringify({ ...policy, selected: 'none' }),
    JSON.stringify({ ...resolve, provider: 'cursor' }),
    ...[
      { provider: 'cursor' },
      { provider: { codex: null } },
      { action: 'login' },
      { action: { read: null } },
      { action: 'configure', value: 'invalid' },
      { pending: 1 },
      { revision: -1 },
      { revision: 0.5 },
      { revision: 1000001 },
      { state: null },
      { state: { ...state, extra: true } },
      { state: { ...state, cli: 'yes' } },
      { state: { ...state, configured: true, revision: 0 } },
      { state: { ...state, installed: false, cli: true } },
      { state: { ...state, configured: true, error: true } },
      { state: { ...state, configured: true }, pending: true },
    ].map((patch) => JSON.stringify({ ...step, ...patch })),
  ];
  for (const wire of malformed)
    for (const implementation of [replay, port])
      assert.equal(implementation(wire), '');
  return { independent: cases.length, rejected: malformed.length };
}
