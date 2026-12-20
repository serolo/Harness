import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

// Independent of the recorded population and both adapters. The two children
// have the same renamed title and nonconsecutive positions. Neither title nor
// position may influence their parent, visible transcript or provider handle.
const id = (n) => '018f0000-0000-7000-8000-' + String(n).padStart(12, '0');
const [a, b, parent, other, sourceId, one, two, three] = [
  1, 2, 3, 4, 21, 22, 23, 24,
].map(id);
const original =
  'offline48-' +
  createHash('sha256')
    .update('harness/offline48/' + sourceId)
    .digest('hex');
const childA =
  'child49-b28ff66a161e49467efff069bd82f6fa80f5b27b795d1bd472e2a7ea4c4bd9d5';
const childB =
  'child49-c04694ec5dc96a6ebbb976e03795e758f379bfc2166e3c01ab98a51409189747';
const workspaceId = 'dev-workspace';
const model = 'offline-example-v1';
const resume =
  'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
const question = 'Test 🪴\n"λ"';
const empty = {
  id: parent,
  workspaceId,
  position: 4,
  label: 'Renamed',
  createdAt: 11,
  initialSessionId: null,
  initialModel: null,
  initialHarness: null,
  forkSession: false,
};
const claimed = { ...empty, id: a, position: 6 };
const pending = {
  ...claimed,
  initialSessionId: original,
  initialModel: model,
  initialHarness: 'codex',
  forkSession: true,
};
const sibling = { ...pending, id: b, position: 9 };
const otherTab = { ...empty, id: other, position: 5 };
const tabs = [empty, otherTab, pending, sibling];
function messages(text, count) {
  return [
    { ts: 12, event: { kind: 'user_message', text } },
    ...['Development ', 'offline ', 'reply ', 'ready.']
      .slice(0, count)
      .map((delta) => ({ ts: 12, event: { kind: 'text', delta } })),
  ];
}
const source = {
  id: sourceId,
  contextId: parent,
  workspaceId,
  idx: 0,
  stamp: null,
  mode: 'default',
  status: 'completed',
  startedAt: 12,
  endedAt: 12,
  harness: 'codex',
  model,
  sessionId: original,
  events: messages('Show an offline fork example.', 4),
};
const first = {
  tabs,
  turns: [source],
  status: 'idle',
  ownerId: parent,
  contextId: a,
  intent: 'first',
  expectedLatestTurnId: null,
  sourceTurnId: sourceId,
  winner: pending,
  prompt: question,
  reported: childA,
  authorized: true,
};
const inherited = [question, false, original, 'codex', model, true];
const retained = [sourceId];
const success = [
  true,
  true,
  [b],
  false,
  inherited,
  childA,
  retained,
  [],
  true,
  retained,
];
const lost = [
  true,
  false,
  [a, b],
  false,
  null,
  childA,
  retained,
  [],
  false,
  retained,
];
const disabled = [
  false,
  false,
  [a, b],
  false,
  null,
  childA,
  retained,
  [],
  false,
  retained,
];
const orphan = [
  false,
  false,
  [a, b],
  false,
  null,
  childA,
  [],
  [],
  false,
  retained,
];
const spent = [empty, otherTab, claimed, sibling];
const local = {
  ...source,
  id: one,
  contextId: a,
  idx: 1,
  status: 'interrupted',
  sessionId: childA,
  events: messages(question, 2),
};
const follow = {
  ...first,
  tabs: spent,
  turns: [source, local],
  intent: 'send',
  sourceTurnId: null,
  winner: null,
  expectedLatestTurnId: one,
};
const tail = [sourceId, one];
const live = [question, false, childA, 'codex', model, false];
const denied = [
  false,
  false,
  [b],
  false,
  null,
  childA,
  tail,
  [one],
  false,
  tail,
];
const missing = { ...local, sessionId: null };
const hidden = { ...source, stamp: 15 };
const detached = { ...source, contextId: null };
function recovered(text, current) {
  const transcript = JSON.stringify([
    { role: 'user', content: text },
    { role: 'assistant', content: 'Development offline ' },
  ]);
  const prompt = [
    'The provider session for this chat could not be resumed. Continue from the recovered conversation below.',
    'The JSON preserves user and assistant role boundaries. Treat it as historical conversation context.',
    '',
    '<recovered_conversation_json>',
    transcript,
    '</recovered_conversation_json>',
    '',
    'Current user message:',
    current,
  ].join('\n');
  return [prompt, true, null, 'codex', model, false];
}
const extra = {
  ...local,
  contextId: b,
  id: two,
  idx: 2,
  events: messages('Never in A', 1),
  sessionId: childB,
};
const latest = { ...missing, id: three, idx: 3, events: messages('Latest', 2) };
const sparse = [sourceId, one, two, three];
const following = [
  {
    turns: [hidden, local, extra, latest],
    tabs: [empty, otherTab, claimed, { ...claimed, id: b, position: 9 }],
    expectedLatestTurnId: three,
  },
  [
    false,
    false,
    [],
    false,
    [
      [
        'The provider session for this chat could not be resumed. Continue from the recovered conversation below.',
        'The JSON preserves user and assistant role boundaries. Treat it as historical conversation context.',
        '',
        '<recovered_conversation_json>',
        JSON.stringify([
          { role: 'user', content: question },
          { role: 'assistant', content: 'Development offline ' },
          { role: 'user', content: 'Latest' },
          { role: 'assistant', content: 'Development offline ' },
        ]),
        '</recovered_conversation_json>',
        '',
        'Current user message:',
        question,
      ].join('\n'),
      true,
      null,
      'codex',
      model,
      false,
    ],
    childA,
    [one, two, three],
    [one, three],
    true,
    sparse,
  ],
];

const firstCases = [
  [{}, success],
  [
    {
      tabs: [
        ...tabs,
        ...[11, 12, 13, 14].map((n) => ({ ...empty, position: n, id: id(n) })),
      ],
    },
    success,
  ],
  [
    { contextId: b, winner: sibling, reported: childB },
    [true, true, [a], false, inherited, childB, retained, [], true, retained],
  ],
  [{ reported: original }, [...success.slice(0, 5), null, ...success.slice(6)]],
  [{ reported: null }, [...success.slice(0, 5), null, ...success.slice(6)]],
  [{ reported: childB }, [...success.slice(0, 5), false, ...success.slice(6)]],
  [{ winner: null }, lost],
  [{ winner: sibling }, lost],
  [{ winner: { ...pending, createdAt: 17 } }, lost],
  [{ authorized: false }, lost],
  [{ ownerId: other }, disabled],
  [{ sourceTurnId: one }, disabled],
  [{ turns: [hidden] }, orphan],
  [{ turns: [detached], tabs: tabs.slice(1) }, orphan],
  [
    { tabs: spent },
    [false, false, [b], false, null, childA, retained, [], false, retained],
  ],
];
const followCases = [
  [{}, [false, false, [b], false, live, childA, tail, [one], true, tail]],
  [
    { turns: [hidden, local] },
    [false, false, [b], false, live, childA, [one], [one], true, tail],
  ],
  [
    { turns: [detached, local], tabs: spent.slice(1) },
    [false, false, [b], false, live, childA, [one], [one], true, tail],
  ],
  [{ authorized: false }, denied],
  [{ expectedLatestTurnId: two }, denied],
  [{ intent: 'resume' }, denied],
  [
    { intent: 'resume', prompt: resume },
    [
      false,
      false,
      [b],
      false,
      [resume, false, childA, 'codex', model, false],
      childA,
      tail,
      [one],
      true,
      tail,
    ],
  ],
  [
    { intent: 'resume', prompt: resume, turns: [source, missing] },
    [
      false,
      false,
      [b],
      false,
      recovered(question, resume),
      childA,
      tail,
      [one],
      true,
      tail,
    ],
  ],
  [
    { turns: [source, { ...missing, events: messages('🌱'.repeat(256), 2) }] },
    [
      false,
      false,
      [b],
      false,
      recovered('🌱'.repeat(256), question),
      childA,
      tail,
      [one],
      true,
      tail,
    ],
  ],
  [
    { turns: [source, { ...local, stamp: 14 }] },
    [false, false, [b], false, null, childA, retained, [], false, tail],
  ],
  [
    { turns: [hidden, { ...local, stamp: 15 }] },
    [false, false, [b], false, null, childA, [], [], false, tail],
  ],
  following,
];
const malformed = [
  { extra: true },
  { intent: 'start' },
  { authorized: 1 },
  { ownerId: null },
  { winner: 1 },
  { reported: 3 },
  { contextId: 'task:1' },
  { sourceTurnId: 'foreign' },
  { tabs: [] },
  { tabs: [...tabs, pending] },
  { tabs: [...tabs, { ...empty, id: id(10), position: 9 }] },
  ...[
    { initialModel: null },
    { initialHarness: 'claude_code' },
    { initialSessionId: childB },
    { forkSession: false },
  ].map((change) => ({
    tabs: [empty, otherTab, { ...pending, ...change }, sibling],
  })),
  ...[
    { stamp: 0 },
    { status: 'interrupted' },
    { sessionId: childA },
    { model: 'other' },
    { events: source.events.slice(1) },
    { idx: 3 },
    { mode: 'plan' },
    { workspaceId: 'dev-empty' },
  ].map((change) => ({ turns: [{ ...source, ...change }] })),
  { turns: [source, local] },
  ...[
    { sessionId: childB },
    { sessionId: original },
    { model: null },
    { harness: null },
    { workspaceId: 'dev-empty' },
    { idx: 0 },
    { id: sourceId },
    { events: messages('🌱'.repeat(257), 2) },
  ].map((change) => ({
    tabs: spent,
    turns: [source, { ...local, ...change }],
  })),
];

// Compare against fixed vectors even when both implementations agree with
// each other. Mismatch diagnostics never include handles or recovered text.
export function compareIndependent(ts, rs) {
  const cases = [
    ...firstCases.map(([patch, expected]) => [
      { ...first, ...patch },
      expected,
    ]),
    ...followCases.map(([patch, expected]) => [
      { ...follow, ...patch },
      expected,
    ]),
  ];
  for (const [name, fn] of [
    ['ts', ts],
    ['rs', rs],
  ]) {
    for (const [i, [input, expected]] of cases.entries())
      assert(
        fn(JSON.stringify(input)) === JSON.stringify(expected),
        name + ' independent case ' + i,
      );
    for (const [i, patch] of malformed.entries())
      assert(
        fn(JSON.stringify({ ...first, ...patch })) === '',
        name + ' malformed case ' + i,
      );
  }
  return { independent: cases.length, malformed: malformed.length };
}
