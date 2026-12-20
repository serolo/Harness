const uuid = (n) => '01923456-aaaa-7abc-8bcd-' + String(n).padStart(12, '0');
const workspaceId = 'dev-workspace';
const tab = (n, label = n === 1 ? 'Untitled' : 'Custom') => ({
  id: uuid(n),
  position: 2 * n - 2,
  createdAt: n,
  label,
  workspaceId,
  initialSessionId: null,
  initialHarness: null,
  initialModel: null,
  forkSession: false,
});
const a = uuid(1);
const b = uuid(2);
const turn = (idx, contextId, status = 'interrupted', stamp = null) => ({
  id: uuid(20 + idx),
  idx,
  contextId,
  workspaceId,
  mode: 'default',
  sessionId: null,
  harness: null,
  model: null,
  status,
  stamp,
  events: [{ event: { kind: 'user_message', text: 'sample ' + idx } }],
});

export function samples() {
  const turns = [
    turn(0, a),
    turn(1, b),
    turn(2, null, 'completed'),
    turn(3, a, 'completed', 7),
  ];
  const base = { tabs: [tab(1), tab(2)], turns, status: 'idle', stamp: 47 };
  const scopes = [
    { scope: 'context', contextId: a },
    { scope: 'context', contextId: b },
    { scope: 'workspace', contextId: null },
  ];
  const cases = [
    {},
    { turns: [] },
    { turns: [turn(0, null)] },
    { turns: [turn(0, a, 'completed')] },
    { turns: [turn(0, b, 'error')] },
    { turns: turns.map((t) => ({ ...t, stamp: 47 })) },
    { turns: [...turns, turn(4, a, 'streaming')], status: 'working' },
    { turns: [...turns, turn(4, b, 'streaming')] },
    { status: 'needs_attention' },
    { status: 'working' },
    { tabs: [tab(1, 'Same'), tab(2, 'Same')], stamp: 7 },
    {
      turns: [
        turn(0, b, 'completed', 1),
        turn(1, null, 'interrupted', 2),
        turn(2, b),
        turn(3, a, 'completed'),
      ],
    },
    {
      tabs: Array.from({ length: 8 }, (_, i) => tab(i + 1)),
      turns: Array.from({ length: 32 }, (_, i) =>
        turn(
          i,
          i % 5 === 0 ? null : uuid((i % 8) + 1),
          i % 3 === 0 ? 'interrupted' : 'completed',
          i % 7 === 0 ? 3 : null,
        ),
      ),
    },
  ];
  return [
    ...cases.flatMap((c) =>
      scopes.map((scope) => structuredClone({ ...base, ...scope, ...c })),
    ),
    { ...base, scope: 'context', contextId: uuid(9) },
  ];
}
