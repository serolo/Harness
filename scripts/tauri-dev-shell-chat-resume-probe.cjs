// Read only the checkpoint copy and launcher-owned runtime after process exit.
function verify() {
  const Database = require(process.argv[2]);
  const assert = require('node:assert/strict');
  const delivery = process.argv[5].startsWith('delivery-');
  const phase = process.argv[5].replace(/^delivery-/u, ''),
    workflow = phase === 'workflow';
  const read = (path) => {
    const db = new Database(path, { readonly: true, fileMustExist: true });
    try {
      return {
        tabs: db
          .prepare('select * from chat_contexts order by workspace_id,position')
          .all(),
        turns: db
          .prepare('select * from turns order by workspace_id,idx')
          .all(),
        events: db.prepare('select * from events order by ts,id').all(),
        spaces: db.prepare('select * from workspaces order by id').all(),
      };
    } finally {
      db.close();
    }
  };
  const before = read(process.argv[3]),
    after = read(process.argv[4]);
  const primary = 'dev-workspace';
  assert.equal(before.turns.length, 3);
  assert.equal(before.events.length, 7);
  const followUp =
    'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
  const metadata = {
    session_id: 'fixture-only-codex',
    model: 'fixture-model',
    harness: 'codex',
    mode: 'plan',
  };
  assert.equal(before.turns[1].status, 'interrupted');
  for (const [key, value] of Object.entries(metadata))
    assert.equal(before.turns[1][key], value);
  before.turns[2].status = 'interrupted';
  before.turns[2].ended_at = before.turns[2].started_at + 1;
  before.spaces.find((w) => w.id === primary).status = 'idle';
  const expected = workflow
    ? [
        ['Untitled', 'force'],
        ['Untitled', 'reload'],
        ['Untitled', 'shutdown'],
        ['Research', 'one'],
        ['Delivery', 'two'],
        ['Research', 'three'],
      ]
    : phase === 'before'
      ? []
      : [[delivery ? 'Delivery' : 'Research', 'crash']];
  if (workflow) {
    before.spaces.find((w) => w.id === 'dev-empty').status = 'needs_attention';
    const tab = after.tabs[0];
    assert.equal(tab.label, 'Untitled');
    assert.equal(tab.workspace_id, 'dev-empty');
    assert.equal(tab.position, 0);
    assert.equal(tab.fork_session, 0);
    assert.equal(tab.initial_session_id, null);
    before.tabs.unshift(tab);
  }
  assert.deepEqual(after.tabs, before.tabs);
  assert.deepEqual(after.spaces, before.spaces);
  assert.deepEqual(
    after.turns.filter((t) => t.workspace_id === primary && t.idx < 3),
    before.turns,
  );
  assert.deepEqual(after.events.slice(0, 7), before.events);
  const added = after.turns.filter(
    (t) => t.workspace_id !== primary || t.idx >= 3,
  );
  assert.equal(added.length, expected.length);
  let count = 7;
  for (const [i, t] of added.entries()) {
    const [label, name] = expected[i];
    const tab = before.tabs.find((x) => x.label === label);
    const completed =
      phase === 'terminal' || name === 'two' || name === 'three';
    assert.equal(t.status, completed ? 'completed' : 'interrupted');
    assert.equal(t.context_id, tab.id);
    assert.equal(t.workspace_id, tab.workspace_id);
    assert.equal(t.idx, workflow ? i : 3);
    for (const [key, value] of Object.entries(metadata))
      assert.equal(
        t[key],
        label === 'Delivery' ? value : key === 'mode' ? 'default' : null,
      );
    for (const key of [
      'input_tokens',
      'output_tokens',
      'cached_input_tokens',
      'cache_write_input_tokens',
      'cost_micros',
      'pricing_key',
      'reverted_at',
    ])
      assert.equal(t[key], null);
    const events = after.events.filter((e) => e.turn_id === t.id);
    count += events.length;
    assert.equal(events.length, completed ? 5 : phase === 'started' ? 1 : 2);
    const payloads = [
      {
        kind: 'user_message',
        text: name === 'force' ? 'Sample force' : followUp,
      },
      ...[label + ' ', 'offline ', 'reply ', 'ready.'].map((delta) => ({
        kind: 'text',
        delta,
      })),
    ];
    for (const [j, e] of events.entries()) {
      assert.deepEqual(JSON.parse(e.payload_json), payloads[j]);
      assert.equal(e.kind, payloads[j].kind);
      assert.ok(t.started_at <= e.ts && e.ts <= t.ended_at);
    }
  }
  assert.equal(count, after.events.length);
}
try {
  verify();
} catch {
  process.exitCode = 1;
}
