const user = (text) => ({ event: { kind: 'user_message', text } });
const text = (delta) => ({ event: { kind: 'text', delta } });
const tool = { event: { kind: 'tool_result', output: 'discard' } };
const source = {
  id: 'T',
  contextId: 'A',
  status: 'interrupted',
  events: [user('task'), text('part'), text('ial')],
};
const delivery = {
  ...source,
  sessionId: 'fixture-only-codex',
  mode: 'plan',
  model: 'fixture-model',
  harness: 'codex',
};
const prior = {
  ...delivery,
  id: 'P',
  status: 'completed',
  events: [user('old'), text('reply')],
};
const batch = (turns, changes = {}) => ({
  contextId: 'A',
  source: 'T',
  session: null,
  pendingFork: false,
  turns,
  ...changes,
});
const sample = (props = {}, changes = {}) =>
  batch([{ ...source, ...props }], changes);
const conversation = (...events) => sample({ events });
const overhead = JSON.stringify([{ role: 'user', content: '' }]).length;
export const examples = [
  batch([]),
  sample(),
  sample(delivery, { session: delivery.sessionId }),
  sample(delivery),
  sample({}, { session: 'fixture-only-codex' }),
  sample({}, { session: undefined }),
  sample({}, { pendingFork: true }),
  sample({}, { source: 'stale' }),
  sample({ contextId: null }),
  sample({ contextId: 'task:1' }, { contextId: 'task:1' }),
  sample({ id: '' }),
  sample({ events: [] }),
  sample({ sessionId: 'other' }),
  sample({ mode: 'plan' }),
  sample({ mode: 'default' }),
  sample({ model: 'fixture-model' }),
  sample({ harness: 'codex' }),
  sample({ ...delivery, mode: 'default' }, { session: delivery.sessionId }),
  ...['streaming', 'completed', 'error'].map((status) =>
    batch([source, { ...source, id: 'new', status }]),
  ),
  batch([{ ...prior, status: 'streaming' }, source]),
  batch([prior, source]),
  batch([
    prior,
    source,
    { ...source, id: 'other', contextId: 'B', status: 'streaming' },
  ]),
  batch([
    prior,
    {
      ...source,
      events: [user('again'), user('request'), text('Hi'), tool, text('reply')],
    },
  ]),
  conversation(text('assistant only')),
  conversation(user(' \n\ufeff')),
  conversation(user('\u0085')),
  conversation(user('"\n\\\b\f\r\t\u0000'), text('one'), text('two')),
  conversation(user('é'), text('\ud83e'), text('\udd80')),
  conversation(user('\ud800'), text('\udfff')),
  conversation(user('query'), tool, text('a'), tool, text('b')),
  ...[23999, 24000, 24001].map((n) =>
    conversation(user('a'.repeat(n - overhead))),
  ),
  conversation(user('preserve'), text('🦀'.repeat(13000) + 'last')),
  conversation(user('report'), text('"\\\n'.repeat(5100))),
  batch([
    { ...prior, events: [user('oversized'), text('z'.repeat(24001))] },
    source,
  ]),
  batch([
    { ...prior, events: [user('s'), text('r')] },
    { ...prior, id: 'Q', events: [user('x'.repeat(24000)), text('answer')] },
    source,
  ]),
];
