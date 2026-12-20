import assert from 'node:assert/strict';

// Independent table of expected outcomes, separate from all recorded inputs.
export function compareIndependent(ts, rs) {
  const id = (n) => '01954321-1234-7abc-8123-' + String(n).padStart(12, '0');
  const workspaceId = 'dev-workspace';
  const tabs = [1, 2].map((n) => ({
    id: id(n),
    position: n * 3,
    label: 'Untitled',
    workspaceId,
    createdAt: n,
    initialSessionId: null,
    initialHarness: null,
    initialModel: null,
    forkSession: false,
  }));
  const turn = (idx, contextId, stamp = null) => ({
    idx,
    id: id(30 + idx),
    contextId,
    workspaceId,
    status: 'interrupted',
    mode: 'default',
    stamp,
    sessionId: null,
    model: null,
    harness: null,
    events: [{ event: { kind: 'user_message', text: 'question' } }],
  });
  const turns = [
    turn(0, id(2)),
    turn(1, null),
    turn(2, id(2), 9),
    turn(3, id(1)),
  ];
  const base = {
    tabs,
    turns,
    scope: 'context',
    contextId: id(2),
    stamp: 12,
    status: 'idle',
  };
  const [b, d, h, a] = [30, 31, 32, 33].map(id);
  const retained = [b, d, h, a];
  const unchanged = [
    false,
    [],
    retained,
    [null, null, 9, null],
    [b, a],
    true,
    [a, b],
    [false, false],
    4,
  ];
  let independent = 0;
  for (const stamp of [1, 9, 12, 9007199254740991]) {
    const cases = [
      [
        {},
        [
          true,
          [b],
          retained,
          [stamp, null, 9, null],
          [a],
          true,
          [a, null],
          [false, true],
          4,
        ],
      ],
      [
        { contextId: id(1) },
        [
          true,
          [a],
          retained,
          [null, null, 9, stamp],
          [b],
          true,
          [null, b],
          [true, false],
          4,
        ],
      ],
      [
        { scope: 'workspace', contextId: null },
        [
          true,
          [b, d, a],
          retained,
          [stamp, stamp, 9, stamp],
          [],
          false,
          [null, null],
          [true, true],
          4,
        ],
      ],
      [{ contextId: id(6) }, unchanged],
      [{ status: 'working' }, unchanged],
      [{ status: 'needs_attention' }, unchanged],
    ];
    for (const [patch, expected] of cases) {
      const input = JSON.stringify({ ...base, ...patch, stamp }).replace(
        '"position":3,',
        '"position":3.0,',
      );
      for (const fn of [ts, rs])
        assert.deepEqual(JSON.parse(fn(input)), expected);
      independent++;
    }
  }
  const malformed = [
    ...[1, false, null, 'scalar', []].flatMap((row) => [
      { tabs: [row] },
      { turns: [row] },
    ]),
    { tabs: [tabs[0], tabs[0]] },
    { tabs: [{ ...tabs[0], id: 'task:1' }] },
    { tabs: [{ ...tabs[0], workspaceId: 'dev-empty' }] },
    { turns: [turn(0, id(19))] },
    { tabs: [{ ...tabs[0], initialSessionId: 'saved' }] },
    { turns: [{ ...turns[0], sessionId: 'saved' }] },
    { turns: [{ ...turns[0], stamp: -1 }] },
    { stamp: 0 },
    { stamp: 1.5 },
    { contextId: null },
    { scope: 'workspace' },
    { turns: [turn(0, null, 1), turn(2, id(1))] },
    { turns: [{ ...turns[0], stamp: 2, status: 'streaming' }] },
    { turns: [{ ...turns[0], contextId: null, status: 'streaming' }] },
  ];
  for (const patch of malformed)
    for (const fn of [ts, rs])
      assert.equal(fn(JSON.stringify({ ...base, ...patch })), '');
  return { independent, malformed: malformed.length };
}
