const uuid = (n) => '01923456-aaaa-7abc-8bcd-' + String(n).padStart(12, '0');
const id = uuid(1),
  second = uuid(2),
  third = uuid(3);
const workspaceId = 'dev-workspace';
const tab = (n) => ({
  workspaceId,
  id: uuid(n),
  position: 2 * n - 2,
  createdAt: n,
  label: n === 1 ? 'Untitled' : 'Custom',
  initialSessionId: null,
  initialHarness: null,
  initialModel: null,
  forkSession: false,
});
const turn = (idx, contextId, status = 'interrupted') => ({
  id: uuid(20 + idx),
  idx,
  contextId,
  workspaceId,
  mode: 'default',
  sessionId: null,
  harness: null,
  model: null,
  status,
  events: [{ event: { kind: 'user_message', text: 'sample ' + idx } }],
});
const tabs = [tab(1), tab(2), tab(3)];
const turns = [
  turn(0, id),
  turn(1, second, 'completed'),
  turn(2, null, 'completed'),
];
const first = {
  tabs,
  turns,
  activeId: second,
  closedId: second,
  createdId: uuid(10),
  draft: '  Name  ',
  prompt: 'Synthetic first message',
  source: uuid(20),
  session: null,
};

export function samples() {
  const mix = [...turns, turn(4, id), turn(8, third)];
  const scenarios = [
    {},
    { activeId: id },
    { activeId: third, closedId: third },
    { activeId: null },
    { activeId: uuid(11) },
    { closedId: uuid(12) },
    { tabs: [tab(1)], turns: [], closedId: id },
    { tabs: [tab(1)], turns: [turns[0]], closedId: id },
    { tabs: Array.from({ length: 8 }, (_, i) => tab(i + 1)) },
    { turns: [] },
    { turns: [], activeId: id },
    { turns: [turns[0], turns[2]] },
    { activeId: id, session: 'foreign' },
    { activeId: id, session: undefined },
    { activeId: id, turns: mix, source: uuid(24) },
    { activeId: id, turns: mix },
    { activeId: third, turns: mix, source: uuid(28) },
    { activeId: id, turns: [...mix, turn(10, id, 'completed')] },
    { activeId: id, turns: [...turns, turn(3, second)] },
    ...[
      { workspaceId: 'other' },
      { mode: 'plan' },
      { sessionId: 'foreign' },
      { model: 'foreign' },
      { harness: 'codex' },
      { status: 'streaming' },
    ].map((p) => ({ activeId: id, turns: [{ ...turns[0], ...p }] })),
    ...[
      '',
      '   ',
      '\ufeff命名\u00a0',
      '🪄'.repeat(64),
      'a'.repeat(256),
      'Untitled',
    ].map((draft) => ({ draft })),
    ...[
      'a'.repeat(40),
      'x'.repeat(38) + '🪄 title',
      'a'.repeat(39) + 'xy',
      '  one\ntwo  ',
      'a'.repeat(24) + ' title long enough to truncate',
      '🪄'.repeat(21),
    ].map((prompt) => ({ prompt, turns: [], activeId: id })),
  ];
  return scenarios.map((p) => structuredClone({ ...first, ...p }));
}
