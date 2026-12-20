// No provider, session or local workspace data. Deliberately interleave
// independent manual turns and an orphan to catch index-based selection.
const text = (delta) => ({ kind: 'text', delta });
const user = (text) => ({ kind: 'user_message', text });
function turn(idx, contextId, events, metadata = {}) {
  return {
    id: 'synthetic-' + idx,
    workspaceId: 'workspace',
    idx,
    status: 'completed',
    contextId,
    startedAt: 100 + idx,
    endedAt: 200 + idx,
    mode: null,
    sessionId: null,
    inputTokens: null,
    outputTokens: null,
    ...metadata,
    events: events.map((event, index) => ({
      id: 'event-' + idx + '-' + index,
      turnId: 'synthetic-' + idx,
      kind: event.kind,
      event,
      ts: 101 + idx,
    })),
  };
}
const sequences = [
  [],
  [turn(0, 'a', [])],
  [turn(0, null, [text('orphan')])],
  [turn(0, 'a', [user('Design'), text('The '), text('queue')])],
  [
    turn(0, 'b', [
      text('雪'),
      text('🙂'),
      user('again'),
      text('e'),
      text('\u0301'),
    ]),
  ],
  [
    turn(0, 'a', [user('Check'), text('partial')], {
      status: 'interrupted',
      endedAt: null,
    }),
  ],
  [
    turn(0, 'b', [text('a'), text(''), text('b')], {
      inputTokens: 0,
      outputTokens: 0,
      cachedInputTokens: 0,
      costMicros: 0,
    }),
  ],
  [
    turn(0, 'a', [text('\ud83d'), text('\ude03')], {
      mode: 'plan',
      model: 'synthetic',
      harness: 'codex',
      pricingKey: 'fixture',
      outputTokens: 5,
    }),
  ],
  [
    turn(0, 'a', [text('one')]),
    turn(1, 'b', [text('two')]),
    turn(2, null, [text('hidden')]),
    turn(3, 'a', [text('three')], { inputTokens: 9 }),
  ],
  [
    turn(0, 'b', [text('before'), user('break'), text('after')], {
      cachedInputTokens: 4,
    }),
    turn(1, 'b', [text('next turn')]),
  ],
];
export const examples = sequences.flatMap((turns) =>
  ['a', 'b', 'missing'].map((contextId) => ({ history: { turns }, contextId })),
);
