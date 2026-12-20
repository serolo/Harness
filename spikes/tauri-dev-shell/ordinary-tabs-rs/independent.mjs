import assert from 'node:assert/strict';

// These expectations do not consult the recording generator or either port.
export function compareIndependent(ts, rs) {
  const id = (n) => '01954321-1234-7abc-8123-' + String(n).padStart(12, '0');
  const workspaceId = 'dev-workspace';
  const tabs = [1, 2, 3].map((n) => ({
    id: id(n),
    position: n * 3,
    label: 'Duplicate',
    workspaceId,
    createdAt: n,
    initialSessionId: null,
    initialHarness: null,
    initialModel: null,
    forkSession: false,
  }));
  const turn = (n, contextId) => ({
    idx: n,
    id: id(30 + n),
    contextId,
    workspaceId,
    status: 'interrupted',
    mode: 'default',
    sessionId: null,
    model: null,
    harness: null,
    events: [{ event: { kind: 'user_message', text: 'question' } }],
  });
  const base = {
    tabs,
    turns: [turn(0, id(2)), turn(2, null), turn(5, id(1))],
    closedId: id(2),
    activeId: id(2),
    createdId: id(4),
    prompt: 'First message',
    draft: '  ',
    source: id(30),
    session: null,
  };
  let independent = 0;
  for (let i = 0; i < 24; i++) {
    const active = (i % 3) + 1;
    const offered = [id(35), id(30), null][active - 1];
    const input = {
      ...base,
      activeId: id(active),
      prompt: 'sample ' + i,
      draft: ' ' + i + ' ',
      source: i % 2 ? id(35) : id(30),
    };
    const expected = [
      id(active),
      active === 1 ? id(1) : id(3),
      [id(1), id(3)],
      String(i),
      true,
      true,
      'Duplicate',
      [0, 5],
      [[5], [0], []][active - 1],
      offered,
      input.source === offered ? offered : null,
    ];
    const wire = JSON.stringify(input).replace(
      '"position":3,',
      '"position":3.0,',
    );
    for (const fn of [ts, rs]) assert.deepEqual(JSON.parse(fn(wire)), expected);
    independent++;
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
    { draft: 'x'.repeat(257) },
  ];
  for (const override of malformed)
    for (const fn of [ts, rs])
      assert.equal(fn(JSON.stringify({ ...base, ...override })), '');
  return { independent, malformed: malformed.length };
}
