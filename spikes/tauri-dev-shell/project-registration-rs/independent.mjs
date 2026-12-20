import assert from 'node:assert/strict';

// Hand-authored outcomes, never recorded or passed to Rust Anything.
export function compareIndependent(replay, port) {
  const id = 'fedcba98-ffff-7111-baaa-ffffffffffff';
  const row = {
    name: 'Onboarding Repository',
    repoPath: 'fixture',
    defaultBranch: 'main',
    originUrl: '',
    createdAt: 200,
    id,
    archived: false,
  };
  const input = {
    name: 'Café!',
    existing: ['cafe', 'CAFE-3'],
    rows: [row],
    statuses: ['archived'],
    target: id,
  };
  const expected = {
    decision: 'reuse',
    directory: 'cafe-2',
    eligible: true,
    order: [id],
    projects: [
      {
        name: 'Onboarding Repository',
        repoPath: 'synthetic://dev-shell/project-registration',
        defaultBranch: 'main',
        originUrl: '',
        createdAt: 200,
        id,
      },
    ],
    removable: true,
  };
  const reject = {
    decision: 'reject',
    eligible: false,
    order: [],
    projects: [],
    removable: false,
  };
  const cases = [
    [{}, {}],
    [{ rows: [{ ...row, archived: true }] }, { ...reject, decision: 'create' }],
    [{ rows: [row, { ...row, id: id.replace('baaa', '9aaa') }] }, reject],
    [{ rows: [{ ...row, originUrl: 'unexpected' }] }, reject],
    [{ target: 'old' }, { eligible: false, removable: false }],
    [{ statuses: ['running', 'archived'] }, { removable: false }],
    [{ name: 'ﬂöw    ²' }, { directory: 'flow-2' }],
    [{ name: '🎨', existing: ['ＰＲＯＪＥＣＴ'] }, { directory: 'project-2' }],
  ];
  for (const [patch, result] of cases) {
    const wire = JSON.stringify({ ...input, ...patch });
    for (const implementation of [replay, port])
      assert.deepEqual(JSON.parse(implementation(wire)), {
        ...expected,
        ...result,
      });
  }
  // Seed 40 discovered integer-valued JSON decimals in fresh inputs.
  for (const numeric of ['200.0', '2e2']) {
    const wire = JSON.stringify(input).replace(
      '"createdAt":200',
      '"createdAt":' + numeric,
    );
    for (const implementation of [replay, port])
      assert.deepEqual(JSON.parse(implementation(wire)), expected);
  }
  const malformed = [
    '',
    '[]',
    '{}',
    'true',
    'null',
    '{',
    ' '.repeat(4097),
    ...[
      { extra: true },
      { rows: [null] },
      { rows: [{ ...row, extra: 1 }] },
      { rows: [{ ...row, createdAt: 1.5 }] },
      { rows: [{ ...row, archived: 0 }] },
      { target: 3 },
      { name: '\ud800' },
      { statuses: [false] },
      { existing: Array(65).fill('x') },
      { rows: Array(17).fill(row) },
    ].map((patch) => JSON.stringify({ ...input, ...patch })),
  ];
  for (const wire of malformed)
    for (const implementation of [replay, port])
      assert.equal(implementation(wire), '');
  return { independent: cases.length + 2, rejected: malformed.length };
}
