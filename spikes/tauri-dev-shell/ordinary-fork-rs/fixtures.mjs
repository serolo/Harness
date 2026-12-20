import { createHash } from 'node:crypto';

const id = (x) => '01923456-aaaa-7abc-8bcd-' + String(x).padStart(12, '0');
const workspaceId = 'dev-workspace';
const tab = (n) => ({
  id: id(n),
  workspaceId,
  createdAt: n,
  position: n * 2 - 2,
  label: 'Untitled',
  initialSessionId: null,
  initialHarness: null,
  initialModel: null,
  forkSession: false,
});
const question = 'Show an offline fork example.';
const turn = (idx, contextId, stamp = null) => ({
  id: id(30 + idx),
  contextId,
  workspaceId,
  idx,
  stamp,
  mode: 'default',
  status: 'interrupted',
  sessionId: null,
  model: null,
  harness: null,
  startedAt: 1,
  endedAt: 1,
  events: [{ ts: 1, event: { kind: 'user_message', text: question } }],
});
function example(idx, contextId, stamp = null) {
  const row = turn(idx, contextId, stamp);
  return {
    ...row,
    status: 'completed',
    sessionId:
      'offline48-' +
      createHash('sha256')
        .update('harness/offline48/' + row.id)
        .digest('hex'),
    model: 'offline-example-v1',
    harness: 'codex',
    events: [
      ...row.events,
      ...['Development ', 'offline ', 'reply ', 'ready.'].map((delta) => ({
        ts: 1,
        event: { kind: 'text', delta },
      })),
    ],
  };
}
function childOf(source, n) {
  return {
    ...tab(n),
    label: 'Forked chat',
    forkSession: true,
    initialSessionId: source.sessionId,
    initialHarness: source.harness,
    initialModel: source.model,
  };
}

export function samples() {
  const parent = { ...tab(1), label: 'Offline fork example' };
  const other = tab(2);
  const source = example(0, parent.id);
  const child = { ...childOf(source, 3), position: 3 };
  const sibling = turn(1, other.id);
  const base = {
    tabs: [parent, other],
    turns: [source, sibling],
    turnId: source.id,
    child,
    status: 'idle',
    capacity: true,
  };
  const cases = [
    {},
    { capacity: false },
    { status: 'working' },
    { status: 'needs_attention' },
    { turnId: sibling.id },
    { turnId: id(55) },
    { tabs: [{ ...parent, label: 'Renamed' }, other] },
    { tabs: [parent, { ...other, label: parent.label }] },
    { turns: [source] },
    { turns: [source, { ...sibling, stamp: 1 }] },
    { turns: [source, { ...sibling, status: 'streaming', endedAt: null }] },
    { turns: [source, { ...sibling, status: 'error' }] },
    { turns: [source, turn(1, null)] },
    { turns: [source, turn(1, null, 5), turn(2, other.id)] },
    { turns: [{ ...source, stamp: 2 }, sibling] },
    { turns: [{ ...source, stamp: 2 }, turn(1, parent.id)] },
    { turns: [{ ...source, contextId: null }, sibling], tabs: [other] },
    {
      turns: [{ ...source, stamp: 2, contextId: null }, sibling],
      tabs: [other],
    },
    { turns: [turn(0, parent.id)] },
    { turns: [{ ...source, sessionId: null, harness: null, model: null }] },
    { turns: [turn(0, null)], tabs: [other] },
    { turns: [] },
    { turns: [], capacity: false },
    ...[
      { id: parent.id },
      { id: other.id },
      { position: 4 },
      { label: 'Untitled' },
      { initialModel: null },
      { initialHarness: 'claude_code' },
      { initialSessionId: null },
      { forkSession: false },
    ].map((patch) => ({ child: { ...child, ...patch } })),
  ];
  for (const n of [3, 6, 7, 8]) {
    const tabs = [
      parent,
      other,
      ...Array.from({ length: n - 2 }, (_, i) => tab(i + 3)),
    ];
    const next = { ...child, id: id(n + 1), position: 2 * n - 1 };
    const pending = [
      parent,
      other,
      ...tabs.slice(2).map((_, i) => childOf(source, i + 3)),
    ];
    cases.push(
      { tabs, child: next },
      { tabs, child: next, turns: [] },
      { tabs: pending, child: next },
      {
        tabs: pending.map((t) =>
          t.forkSession ? { ...t, label: 'Renamed' } : t,
        ),
        child: next,
        turns: [{ ...source, stamp: 2 }],
      },
    );
  }
  const later = example(1, parent.id);
  cases.push({
    turns: [turn(0, null), later, turn(2, other.id)],
    turnId: later.id,
    child: { ...childOf(later, 3), position: 3 },
  });
  return cases.map((c) => structuredClone({ ...base, ...c }));
}
