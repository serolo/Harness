// Independent validation inputs. Never import this module into the corpus used
// for recording. No recorded answers, production IDs or provider sessions.
const fragments = [
  ['\ud83d', '\ude80', ' rocket'],
  ['e', '\u0301', ' / 雲'],
  ['\n', '👩‍', '💻'],
  ['a\r', '\nb', 'c'],
  ['\u0000', '\t', 'β'],
  ['\\', '"', '✧'],
];

function heldOutTurn(caseNo, idx) {
  const variation = (caseNo + idx) % 6;
  const id = 'check-' + caseNo + '-' + idx;
  const [first, second, last] = fragments[variation];
  const events = [
    { kind: 'text', delta: first },
    { kind: 'text', delta: second },
    { kind: 'user_message', text: 'Separate ' + caseNo },
    { kind: 'text', delta: last },
    { kind: 'text', delta: second },
  ];
  const time = 1000 + idx * 10;
  return {
    id,
    idx,
    workspaceId: 'dev-workspace',
    contextId: ['first', 'second', null, 'first', 'second'][idx % 5],
    status: variation % 2 === 0 ? 'completed' : 'interrupted',
    startedAt: time,
    endedAt: variation === 1 ? null : time + 1,
    mode: variation === 2 ? 'plan' : null,
    sessionId: null,
    inputTokens: [null, 0, 5, null, 0, 10][variation],
    outputTokens: [null, 0, null, 0, 14, 2][variation],
    cachedInputTokens: variation % 2 === 0 ? 0 : null,
    costMicros: variation === 4 ? 0 : null,
    ...(variation === 5
      ? { model: 'example', harness: 'codex', pricingKey: 'fixture-v1' }
      : {}),
    events: events.slice(0, [5, 4, 2, 3, 0, 1][variation]).map((event, n) => ({
      id: id + '-event-' + n,
      turnId: id,
      kind: event.kind,
      event,
      ts: time + 1,
    })),
  };
}

export const heldOut = Array.from({ length: 36 }, (_, caseNo) => ({
  contextId: ['stale', 'first', 'second', 'first'][caseNo % 4],
  history: {
    turns: Array.from(
      { length: caseNo === 0 ? 0 : caseNo === 35 ? 32 : 1 + (caseNo % 7) },
      (_, idx) => heldOutTurn(caseNo, idx),
    ),
  },
}));
