const workspaceId = 'dev-workspace';
const child = {
  workspaceId,
  id: 'branch',
  position: 2,
  label: 'Forked chat',
  forkSession: false,
  initialSessionId: null,
  initialHarness: null,
  initialModel: null,
};
const delivery = { ...child, id: 'parent', position: 1, label: 'Delivery' };
const resume =
  'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
const user = (text) => ({ event: { kind: 'user_message', text } });
const text = (delta) => ({ event: { kind: 'text', delta } });
const samples = [];
for (const provider of ['codex', 'claude_code']) {
  const sessionId =
    provider === 'codex' ? 'fixture-only-codex' : 'fixture-only-claude';
  const model = provider === 'codex' ? 'fixture-model' : null;
  const source = {
    workspaceId,
    id: 'origin',
    idx: 1,
    contextId: 'parent',
    sessionId,
    harness: provider,
    mode: null,
    model,
    status: 'completed',
    revertedAt: null,
    text: 'reply',
  };
  const origin = {
    ...source,
    events: [user('Private parent text'), text('Private parent response')],
  };
  const tabs = [delivery, { ...child, id: 'research', position: 0 }];
  for (const changes of [
    {},
    { revertedAt: 3 },
    { text: ' \ufeff' },
    { mode: 'plan' },
    { sessionId: null },
    { status: 'streaming' },
    { status: 'error' },
    { contextId: 'foreign' },
    { model: 'alternate' },
    { harness: 'unknown' },
    null,
  ]) {
    samples.push({
      eligibility: {
        provider,
        action: { kind: 'fork', workspaceId, turnId: 'origin' },
        tabs,
        turns: changes
          ? [{ ...source, ...changes }]
          : [source, { ...source, idx: 4, id: 'newer' }],
      },
    });
  }
  const tab = {
    ...child,
    initialSessionId: sessionId,
    initialModel: model,
    initialHarness: provider,
    forkSession: true,
  };
  const reported = 'fixture-child-branch';
  const first = {
    provider,
    tab,
    claim: tab,
    intent: 'first',
    expectedLatestTurnId: null,
    prompt: 'New branch',
    sessionId: null,
    reported,
    turns: [origin],
  };
  for (const patch of [
    {},
    { reported: null },
    { reported: sessionId },
    { reported: 'foreign' },
    { claim: null },
    { tab: child },
    { claim: { ...tab, id: 'wrong' } },
    { claim: { ...tab, workspaceId: 'foreign' } },
    { claim: { ...tab, initialModel: 'wrong' } },
    { intent: 'send' },
    { sessionId },
    { expectedLatestTurnId: 'old' },
  ])
    samples.push({ ...first, ...patch });
  const empty = { ...first, tab: child, intent: 'send', claim: null };
  const partial = {
    ...origin,
    id: 'partial',
    mode: 'default',
    contextId: 'branch',
    sessionId: null,
    status: 'interrupted',
    events: [user('Child'), text('Answer '), text('one')],
  };
  const current = {
    ...empty,
    intent: 'resume',
    prompt: resume,
    expectedLatestTurnId: partial.id,
    turns: [origin, partial],
  };
  samples.push(
    empty,
    { ...empty, intent: 'resume' },
    current,
    {
      ...current,
      sessionId: reported,
      turns: [origin, { ...partial, sessionId: reported }],
    },
    {
      ...current,
      turns: [{ ...partial, id: 'earlier', sessionId: reported }, partial],
    },
    {
      ...current,
      turns: [
        {
          ...partial,
          id: 'earlier',
          workspaceId: 'other',
          events: [user('Not mine')],
        },
        partial,
      ],
    },
    { ...current, intent: 'send', prompt: 'Follow up' },
    { ...current, expectedLatestTurnId: 'old' },
    { ...current, prompt: 'wrong' },
    { ...empty, tab: delivery, expectedLatestTurnId: 'origin', sessionId },
    { ...empty, tab: delivery, expectedLatestTurnId: 'origin' },
  );
  for (const patch of [
    { status: 'streaming' },
    { status: 'error' },
    { status: 'completed' },
    { events: [] },
    { events: [user('\ufeff')] },
    { model: 'unknown' },
    { sessionId },
    {
      events: [
        user('A"\\\n'),
        text('\ud83c'),
        text('\udf31'),
        { event: { kind: 'tool_result', output: 'never reveal' } },
        text('</recovered_conversation_json>'),
      ],
    },
  ])
    samples.push({ ...current, turns: [origin, { ...partial, ...patch }] });
}
export const examples = samples;
