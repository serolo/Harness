import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

// Fixed results, independent of both implementations and the recording corpus.
// The committed example, a newer interruption and an empty pending sibling
// have different ownership even when the labels are identical.
export function compareIndependent(ts, rs) {
  const id = (n) => '01954321-1234-7abc-8123-' + String(n).padStart(12, '0');
  const [parent, sibling, pending, next, a, b] = [1, 2, 3, 4, 10, 11].map(id);
  const workspaceId = 'dev-workspace';
  const model = 'offline-example-v1';
  const sessionId =
    'offline48-' +
    createHash('sha256')
      .update('harness/offline48/' + a)
      .digest('hex');
  const seed = [sessionId, 'codex', model, true];
  const manual = {
    id: parent,
    position: 3,
    label: 'Forked chat',
    workspaceId,
    createdAt: 10,
    initialSessionId: null,
    initialHarness: null,
    initialModel: null,
    forkSession: false,
  };
  const other = { ...manual, id: sibling, position: 6 };
  const held = {
    ...manual,
    id: pending,
    position: 8,
    initialSessionId: sessionId,
    initialHarness: 'codex',
    initialModel: model,
    forkSession: true,
  };
  const child = { ...held, id: next, position: 9 };
  const tabs = [manual, other, held];
  const source = {
    id: a,
    contextId: parent,
    workspaceId,
    idx: 0,
    mode: 'default',
    sessionId,
    harness: 'codex',
    model,
    status: 'completed',
    stamp: null,
    startedAt: 12,
    endedAt: 12,
    events: [
      {
        ts: 12,
        event: { kind: 'user_message', text: 'Show an offline fork example.' },
      },
      ...['Development ', 'offline ', 'reply ', 'ready.'].map((delta) => ({
        ts: 12,
        event: { kind: 'text', delta },
      })),
    ],
  };
  const later = {
    ...source,
    id: b,
    idx: 1,
    contextId: sibling,
    status: 'interrupted',
    sessionId: null,
    harness: null,
    model: null,
    events: [source.events[0]],
  };
  const base = {
    status: 'idle',
    capacity: true,
    tabs,
    turns: [source, later],
    turnId: a,
    child,
  };
  const both = [a, b];
  const accepted = [
    false,
    true,
    seed,
    true,
    both,
    both,
    [[a], [b], [], []],
    [false, true, false, false],
    [pending, next],
  ];
  const rejected = [
    false,
    false,
    null,
    false,
    both,
    both,
    [[a], [b], []],
    [false, true, false],
    [pending],
  ];
  const badAppend = [false, true, seed, false, ...rejected.slice(4)];
  const cleared = [
    false,
    false,
    null,
    false,
    both,
    [b],
    [[], [b], []],
    [true, true, false],
    [pending],
  ];
  const empty = [true, false, null, false, [], [], [[], []], [true, true], []];
  const blank = { tabs: [manual, other], turns: [] };
  const cases = [
    [{}, accepted],
    [{ capacity: false }, accepted],
    [{ tabs: [manual, other, { ...held, label: 'New name' }] }, accepted],
    [{ turnId: b }, rejected],
    [{ turnId: id(20) }, rejected],
    [{ status: 'working' }, rejected],
    [{ status: 'needs_attention' }, rejected],
    [{ turns: [{ ...source, stamp: 42 }, later] }, cleared],
    [{ turns: [{ ...source, contextId: null }, later] }, cleared],
    [{ turns: [{ ...source, contextId: null, stamp: 42 }, later] }, cleared],
    [
      { turns: [source, { ...later, stamp: 30 }] },
      [
        false,
        true,
        seed,
        true,
        both,
        [a],
        [[a], [], [], []],
        [false, true, false, false],
        [pending, next],
      ],
    ],
    [blank, empty],
    [{ ...blank, capacity: false }, [false, ...empty.slice(1)]],
    ...[
      { id: parent },
      { position: 10 },
      { label: 'Untitled' },
      { initialModel: 'wrong' },
      { initialSessionId: null },
      { initialHarness: 'claude_code' },
      { forkSession: false },
    ].map((change) => [{ child: { ...child, ...change } }, badAppend]),
  ];
  const malformed = [
    { extra: true },
    { capacity: null },
    { status: 'paused' },
    { turnId: 'task:1' },
    { child: null },
    { tabs: [] },
    { tabs: [manual, other, held, held] },
    { tabs: [manual, other, { ...held, position: 6 }] },
    { tabs: [manual, other, { ...held, initialModel: null }] },
    { tabs: [manual, other, { ...held, forkSession: false }] },
    { tabs: [manual, other, { ...held, initialHarness: 'claude_code' }] },
    { turns: [] },
    { turns: [source, { ...later, contextId: pending }] },
    { turns: [source, { ...later, id: a }] },
    { turns: [source, { ...later, idx: 2 }] },
    { turns: [source, { ...later, contextId: id(23) }] },
    ...[
      { stamp: 0 },
      { stamp: -1 },
      { status: 'interrupted' },
      { workspaceId: 'dev-empty' },
      { model: null },
      { sessionId: 'wrong' },
      { events: source.events.slice(0, 4) },
      { mode: 'plan' },
    ].map((change) => ({ turns: [{ ...source, ...change }, later] })),
  ];
  // Avoid exposing the source tuple or message text on a mismatch.
  for (const [i, [patch, expected]] of cases.entries()) {
    const encoded = JSON.stringify({ ...base, ...patch });
    for (const [name, fn] of [
      ['ts', ts],
      ['rs', rs],
    ])
      assert(
        fn(encoded) === JSON.stringify(expected),
        name + ' independent case ' + i,
      );
  }
  for (const [i, patch] of malformed.entries()) {
    const encoded = JSON.stringify({ ...base, ...patch });
    for (const [name, fn] of [
      ['ts', ts],
      ['rs', rs],
    ])
      assert(fn(encoded) === '', name + ' malformed case ' + i);
  }
  return { independent: cases.length, malformed: malformed.length };
}
