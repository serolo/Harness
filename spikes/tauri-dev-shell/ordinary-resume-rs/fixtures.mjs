const user = (text) => ({ event: { kind: 'user_message', text } });
const text = (delta) => ({ event: { kind: 'text', delta } });
const tool = { event: { kind: 'tool_result', output: 'not transcript text' } };
const id = (n) => '01923456-aaaa-7abc-8bcd-' + String(n).padStart(12, '0');
const contextId = id(1);
const first = {
  id: id(2),
  contextId,
  workspaceId: 'dev-workspace',
  sessionId: null,
  mode: 'default',
  harness: null,
  model: null,
  status: 'interrupted',
  events: [user('task'), text('part'), text('ial')],
};
const prior = {
  ...first,
  id: id(3),
  status: 'completed',
  events: [user('old'), text('earlier')],
};
function trace(...finish) {
  return [
    'reserve',
    'begin',
    'started',
    'text',
    ...finish,
    'finish',
    'turn_end',
  ].map((op) => [
    'new',
    op === 'stale' ? 'old' : 'new',
    op === 'stale' ? 'stop' : op,
    op === 'started' ? 'turn' : op === 'text' ? 'Development ' : '',
  ]);
}
function sample(turn = {}, settings = {}) {
  return {
    contextId,
    source: first.id,
    session: null,
    pendingFork: false,
    turns: [{ ...first, ...turn }],
    trace: trace('stop'),
    ...settings,
  };
}
const history = (...turns) => sample({}, { turns });
const events = (...events) => sample({ events });
const overhead = JSON.stringify([{ role: 'user', content: '' }]).length;
export function samples() {
  return structuredClone([
    sample(),
    history(),
    sample({}, { session: undefined }),
    sample({}, { session: 'fixture-only-codex' }),
    sample({}, { source: id(5) }),
    sample({}, { pendingFork: true }),
    sample({ contextId: 'task:owner' }, { contextId: 'task:owner' }),
    sample({ id: 'bad' }, { source: 'bad' }),
    sample({ workspaceId: 'dev-empty' }),
    sample({ sessionId: undefined }),
    sample(
      {
        sessionId: 'fixture-only-codex',
        harness: 'codex',
        model: 'fixture-model',
        mode: 'plan',
      },
      { session: 'fixture-only-codex' },
    ),
    sample({ harness: 'codex' }),
    sample({ mode: 'plan' }),
    sample({ model: 'fixture-model' }),
    ...['streaming', 'completed', 'error'].map((status) =>
      history(prior, first, { ...first, id: id(4), status }),
    ),
    history({ ...prior, status: 'streaming' }, first),
    history({ ...prior, sessionId: 'fixture-only-codex' }, first),
    history({ ...prior, contextId: id(6) }, first),
    history(prior, first),
    history({ ...prior, status: 'interrupted' }, first),
    history(first, { ...first, id: id(4) }),
    events(),
    events(text('no request')),
    events(user(' \n\ufeff')),
    events(user('\u0085')),
    events(user('"\n\\\b\f\r\t\u0000'), text('é'), text('🦀')),
    events(user('request'), user('again'), text('one'), tool, text('two')),
    ...[23999, 24000, 24001].map((n) => events(user('a'.repeat(n - overhead)))),
    events(user('preserve'), text('🦀'.repeat(13000) + 'last')),
    events(user('report'), text('"\\\n'.repeat(5100))),
    history(
      { ...prior, events: [user('old'), text('x'.repeat(24001))] },
      first,
    ),
    ...[
      [],
      ['force'],
      ['stop', 'force'],
      ['stale'],
      ['expire'],
      ['stop', 'expire'],
      ['finish', 'stop'],
    ].map((ops) => sample({}, { trace: trace(...ops) })),
  ]);
}
