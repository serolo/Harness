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

const handle = (id) =>
  'child49-' +
  createHash('sha256')
    .update('harness/offline49/' + id)
    .digest('hex');
const resume =
  'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
export function samples() {
  const parent = tab(1),
    other = tab(2);
  const source = example(0, parent.id);
  const child = childOf(source, 3),
    sibling = childOf(source, 4);
  const tabs = [parent, other, child, sibling];
  const spare = turn(1, other.id);
  const base = {
    tabs,
    turns: [source, spare],
    status: 'idle',
    ownerId: parent.id,
    contextId: child.id,
    intent: 'first',
    sourceTurnId: source.id,
    expectedLatestTurnId: null,
    winner: child,
    prompt: 'Branch',
    reported: handle(child.id),
    authorized: true,
  };
  const renamed = { ...child, label: 'Review' };
  const initial = [
    {},
    { authorized: false },
    { winner: null },
    { winner: sibling },
    { winner: renamed },
    { ownerId: other.id },
    { contextId: parent.id },
    { contextId: other.id },
    { contextId: id(9) },
    { expectedLatestTurnId: spare.id },
    { sourceTurnId: spare.id },
    { sourceTurnId: null },
    { status: 'working' },
    { status: 'needs_attention' },
    { reported: null },
    { reported: source.sessionId },
    { reported: handle(sibling.id) },
    { reported: 'child49-other' },
    { turns: [{ ...source, stamp: 5 }, spare] },
    { turns: [{ ...source, contextId: null }, spare], tabs: tabs.slice(1) },
    {
      turns: [source, { ...spare, status: 'streaming', endedAt: null }],
      status: 'working',
    },
    { tabs: [parent, other, renamed, sibling], winner: renamed },
    { tabs: [...tabs, tab(5), tab(6), tab(7), tab(8)] },
    { contextId: sibling.id, winner: sibling, reported: handle(sibling.id) },
    { tabs: [parent, other, tab(3), sibling] },
  ];
  const local = (idx, owner = child.id) => ({
    ...turn(idx, owner),
    model: source.model,
    harness: source.harness,
    sessionId: handle(owner),
    events: [
      { ts: 1, event: { kind: 'user_message', text: 'Question ' + idx } },
      { ts: 1, event: { kind: 'text', delta: 'Development ' } },
    ],
  });
  const latest = local(2),
    missing = { ...latest, sessionId: null };
  const continuation = {
    ...base,
    tabs: [parent, other, tab(3), tab(4)],
    turns: [source, spare, latest],
    winner: null,
    sourceTurnId: null,
    intent: 'send',
    expectedLatestTurnId: latest.id,
  };
  const follow = { intent: 'resume', prompt: resume };
  const unicode = Array.from({ length: 26 }, (_, i) => ({
    ...local(i + 2),
    sessionId: null,
    events: [
      {
        ts: 1,
        event: {
          kind: 'user_message',
          text: '界🌱' + String(i) + 'a'.repeat(1014),
        },
      },
    ],
  }));
  const next = [
    {},
    { authorized: false },
    follow,
    { ...follow, prompt: 'Wrong' },
    { expectedLatestTurnId: null },
    { expectedLatestTurnId: spare.id },
    { sourceTurnId: source.id },
    { status: 'working' },
    { turns: [source, spare, missing] },
    { turns: [source, spare, missing], ...follow },
    { turns: [{ ...source, stamp: 10 }, spare, latest] },
    {
      tabs: continuation.tabs.slice(1),
      turns: [{ ...source, contextId: null }, spare, missing],
    },
    { turns: [source, { ...spare, stamp: 8 }, missing] },
    { turns: [source, spare, { ...latest, stamp: 8 }] },
    {
      turns: [source, spare, { ...latest, stamp: 8 }, turn(3, child.id)],
      expectedLatestTurnId: id(33),
    },
    { turns: [source, spare, latest, local(3, sibling.id)] },
    {
      turns: [
        source,
        spare,
        latest,
        local(3, sibling.id),
        { ...local(4), sessionId: null },
      ],
      expectedLatestTurnId: id(34),
    },
    {
      turns: [source, spare, latest, local(3, sibling.id)],
      contextId: sibling.id,
      expectedLatestTurnId: id(33),
      reported: handle(sibling.id),
    },
    {
      turns: [source, spare, ...unicode],
      expectedLatestTurnId: unicode.at(-1).id,
    },
    { reported: handle(sibling.id) },
    { reported: null },
    { reported: source.sessionId },
    { turns: [source, spare, { ...latest, status: 'error' }], ...follow },
    {
      turns: [source, spare, { ...latest, status: 'streaming', endedAt: null }],
    },
  ];
  return [
    ...initial.map((x) => ({ ...base, ...x })),
    ...next.map((x) => ({ ...continuation, ...x })),
  ].map((x) => structuredClone(x));
}
