// Independent observer of private, quiescent copies. Never open the live database.
function verify() {
  const Database = require(process.argv[2]);
  const assert = require('node:assert/strict');
  const phase = process.argv[5];
  const recovered = process.argv[6] === 'recovered';
  const read = (path) => {
    const db = new Database(path, { readonly: true, fileMustExist: true });
    try {
      assert.equal(db.pragma('quick_check', { simple: true }), 'ok');
      return {
        tabs: db.prepare('select * from chat_contexts order by position').all(),
        turns: db.prepare('select * from turns order by idx').all(),
        events: db.prepare('select * from events order by ts,id').all(),
        spaces: db.prepare('select * from workspaces order by id').all(),
      };
    } finally {
      db.close();
    }
  };
  const before = read(process.argv[3]);
  const after = read(process.argv[4]);
  const primary = 'dev-workspace';
  const followUp =
    'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
  const source = 'fixture-only-codex';
  const workflow = phase === 'workflow';
  const pending = recovered && ['fork-after', 'claim-before'].includes(phase);
  const absent = recovered && phase === 'fork-before';
  assert.equal(before.turns.length, 3);
  assert.equal(before.events.length, 7);
  assert.equal(before.tabs.length, 2);
  assert.equal(before.turns[1].status, 'completed');
  assert.equal(before.turns[1].session_id, source);
  assert.equal(before.turns[1].harness, 'codex');
  assert.equal(before.turns[1].model, 'fixture-model');
  assert.equal(before.turns[1].mode, null);
  before.turns[2].status = 'interrupted';
  before.turns[2].ended_at = before.turns[2].started_at + 1;
  assert.deepEqual(after.turns.slice(0, 3), before.turns);
  assert.deepEqual(after.events.slice(0, 7), before.events);
  assert.deepEqual(after.tabs.slice(0, 2), before.tabs);
  assert.equal(after.tabs.length, absent ? 2 : 3);
  const child = after.tabs[2];
  if (!absent) {
    assert.equal(child.workspace_id, primary);
    assert.equal(child.label, 'Forked chat');
    assert.equal(child.position, 2);
    assert.equal(child.fork_session, Number(pending));
    assert.equal(child.initial_session_id, pending ? source : null);
    assert.equal(child.initial_harness, pending ? 'codex' : null);
    assert.equal(child.initial_model, pending ? 'fixture-model' : null);
  }
  const expected = [];
  const add = (text, status = 'completed', session = true, fragmentCount) =>
    expected.push({ text, status, session, fragmentCount });
  if (workflow) {
    add('Parent pending', 'interrupted');
    add('Child first', 'interrupted');
    add(followUp);
    add('Child next');
    add('Child reload', 'interrupted');
    add('Child shutdown', 'interrupted');
    add('Parent shutdown', 'interrupted');
  } else if (phase.startsWith('fork-') || phase.startsWith('claim-')) {
    if (!recovered)
      add(
        phase.startsWith('fork-') ? 'Child first' : 'Child retry',
        'completed',
        phase !== 'claim-after',
      );
  } else if (['missing', 'echo', 'failure'].includes(phase)) {
    add('Child first', phase === 'failure' ? 'error' : 'completed', false);
    add('Child next');
  } else {
    if (phase === 'terminal') add('Child first');
    else
      add(
        'Child first',
        'interrupted',
        phase !== 'admitted',
        phase === 'both' ? undefined : phase === 'delta' ? 1 : 0,
      );
    if (phase === 'both') add('Parent parallel', 'interrupted');
    if (!recovered) add(phase === 'terminal' ? 'Child next' : followUp);
  }
  const workspace = before.spaces.find((w) => w.id === primary);
  workspace.status =
    workflow || (recovered && expected.length) ? 'needs_attention' : 'idle';
  assert.deepEqual(after.spaces, before.spaces);
  assert.equal(after.turns.length, 3 + expected.length);
  let count = 7;
  for (const [i, row] of expected.entries()) {
    const parent = row.text.startsWith('Parent ');
    const tab = parent ? before.tabs[1] : child;
    const t = after.turns[i + 3];
    assert.equal(t.idx, i + 3);
    assert.equal(t.context_id, tab.id);
    assert.equal(t.workspace_id, primary);
    assert.equal(t.status, row.status);
    assert.equal(t.mode, 'default');
    assert.equal(
      t.session_id,
      parent ? source : row.session ? 'fixture-child-' + tab.id : null,
    );
    assert.equal(t.harness, phase === 'claim-after' ? null : 'codex');
    assert.equal(t.model, phase === 'claim-after' ? null : 'fixture-model');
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
    const payloads = [
      { kind: 'user_message', text: row.text },
      ...(row.status === 'error'
        ? [{ kind: 'error', message: 'Offline reply failed.' }]
        : [tab.label + ' ', 'offline ', 'reply ', 'ready.'].map((delta) => ({
            kind: 'text',
            delta,
          }))),
    ];
    assert.ok(events.length >= 1 && events.length <= payloads.length);
    if (row.status !== 'interrupted')
      assert.equal(events.length, payloads.length);
    if (row.fragmentCount !== undefined)
      assert.equal(events.length, row.fragmentCount + 1);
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
