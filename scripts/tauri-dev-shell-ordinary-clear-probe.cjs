// Check the quiescent private SQLite copy with an independent enumeration.
// The writer never sees this oracle. Do not print arguments or failures.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { lstatSync, realpathSync, readFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { basename, dirname, join, resolve, sep } = require('node:path');

const workspace = 'dev-workspace';
const fragments = ['Development ', 'offline ', 'reply ', 'ready.'];
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const maxFileBytes = 16 * 1024 * 1024;

function expected(phase, when) {
  assert.ok(when === 'barrier' || when === 'exit');
  const first = ['Alpha', 'interrupted', 1, 0];
  const second = ['Bravo', 'interrupted', 1, 1];
  const a = ['Alpha', 0];
  const follow =
    'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
  const rows = (tabs, turns, groups, status = 'idle') => ({
    tabs,
    turns,
    groups,
    status,
  });
  if (/^(context|workspace)-(before|during|after|ack|dialog)$/u.test(phase)) {
    const hidden = phase.endsWith('-after') || phase.endsWith('-ack');
    return rows(
      [a, ['Bravo', 1]],
      [first, second],
      hidden ? [phase.startsWith('context') ? [0] : [0, 1]] : [],
    );
  }
  assert.equal(when, 'exit');
  switch (phase) {
    case 'exercise':
      return rows(
        [
          ['Fresh', 0],
          ['Custom', 1],
        ],
        [
          first,
          second,
          [follow, 'completed', 4, 1],
          ['Closed', 'interrupted', 1, null],
          ['Fresh', 'interrupted', 1, 0],
          [follow, 'completed', 4, 0],
          ['Echo', 'completed', 4, 1],
        ],
        [[0], [1, 2, 3, 4, 5]],
      );
    case 'detached':
      return rows(
        [['Untitled', 0]],
        [['Alpha', 'interrupted', 1, null]],
        [[0]],
      );
    case 'reload':
      return rows([a], [first], [[0]]);
    case 'bounds':
      return rows(
        Array.from({ length: 7 }, (_, i) => ['Untitled', i + 1]),
        [['Alpha', 'interrupted', 1, null]],
        [[0]],
      );
    case 'shutdown':
      return rows(
        [a],
        [first, ['Quit', 'interrupted', 1, 0]],
        [[0]],
        'needs_attention',
      );
    default:
      assert.fail();
  }
}
function checkCopy(file) {
  const parent = dirname(file);
  assert.equal(basename(file), 'app.db');
  assert.equal(realpathSync(file), file);
  assert.ok(parent.startsWith(realpathSync(tmpdir()) + sep));
  assert.ok(!['profile-source', 'runtime-profile'].includes(basename(parent)));
  const dir = lstatSync(parent);
  assert.ok(
    dir.isDirectory() && dir.uid === process.getuid() && !(dir.mode & 0o077),
  );
  // Even a read-only SQLite connection may create a temporary SHM file.
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const stat = lstatSync(file + suffix, { throwIfNoEntry: false });
    if (!stat && suffix) continue;
    assert.ok(
      stat.isFile() &&
        stat.nlink === 1 &&
        stat.uid === dir.uid &&
        stat.size <= maxFileBytes,
    );
  }
}

function checkRows(db, { status, turns, tabs: expectedTabs, groups }) {
  assert.equal(db.pragma('quick_check', { simple: true }), 'ok');
  assert.deepEqual(
    db.prepare('select id,archived_at from projects order by id limit 3').all(),
    [{ id: 'dev-project', archived_at: null }],
  );
  assert.deepEqual(
    db
      .prepare(
        'select id,project_id,archived_at,status from workspaces order by id limit 3',
      )
      .all(),
    [{ id: workspace, project_id: 'dev-project', archived_at: null, status }],
  );
  assert.equal(
    db
      .prepare(
        'select 1 from scheduled_tasks union all select 1 from worker_invocations limit 1',
      )
      .get(),
    undefined,
  );
  const ids = new Set();
  const claim = (id) => {
    assert.match(id, uuid);
    assert.ok(!ids.has(id));
    ids.add(id);
  };
  const tabs = db
    .prepare('select * from chat_contexts order by position limit 9')
    .all();
  assert.equal(tabs.length, expectedTabs.length);
  for (const [i, tab] of tabs.entries()) {
    claim(tab.id);
    assert.ok(Number.isSafeInteger(tab.created_at) && tab.created_at > 0);
    assert.deepEqual(tab, {
      id: tab.id,
      workspace_id: workspace,
      label: expectedTabs[i][0],
      position: expectedTabs[i][1],
      initial_session_id: null,
      initial_harness: null,
      initial_model: null,
      fork_session: 0,
      created_at: tab.created_at,
    });
  }
  // Read one row beyond each exact count to catch extra turns, duplicate
  // messages and orphaned events that a join or per-turn query could hide.
  const saved = db
    .prepare('select * from turns order by idx limit ?')
    .all(turns.length + 1);
  assert.equal(saved.length, turns.length);
  const count = turns.reduce((total, row) => total + 1 + row[2], 0);
  const events = db
    .prepare('select * from events order by ts,id limit ?')
    .all(count + 1);

  assert.equal(events.length, count);
  let offset = 0;
  for (const [idx, [text, state, length, position]] of turns.entries()) {
    const turn = saved[idx];
    claim(turn.id);
    assert.deepEqual(turn, {
      id: turn.id,
      workspace_id: workspace,
      context_id:
        position === null
          ? null
          : tabs.find((tab) => tab.position === position).id,
      idx,
      status: state,
      started_at: turn.started_at,
      ended_at: turn.ended_at,
      mode: 'default',
      session_id: null,
      harness: null,
      model: null,
      reverted_at: turn.reverted_at,
      input_tokens: null,
      output_tokens: null,
      cached_input_tokens: null,
      cache_write_input_tokens: null,
      cost_micros: null,
      pricing_key: null,
    });
    assert.ok(Number.isSafeInteger(turn.started_at) && turn.started_at >= 0);
    if (state === 'streaming') assert.equal(turn.ended_at, null);
    else assert.ok(Number.isSafeInteger(turn.ended_at));
    assert.equal(events[offset].ts, turn.started_at);
    const payloads = [
      { kind: 'user_message', text },
      ...fragments.slice(0, length).map((delta) => ({ kind: 'text', delta })),
    ];
    for (const payload of payloads) {
      const event = events[offset++];
      claim(event.id);
      assert.ok(Number.isSafeInteger(event.ts) && event.ts >= turn.started_at);
      if (turn.ended_at !== null) assert.ok(event.ts <= turn.ended_at);
      assert.deepEqual(event, {
        id: event.id,
        turn_id: turn.id,
        kind: payload.kind,
        payload_json: JSON.stringify(payload),
        ts: event.ts,
      });
    }
  }
  const references = db.prepare('select * from checkpoints limit 33').all();
  assert.deepEqual(references, []);
  checkStamps(saved, groups);
  return { tabs, saved, events, references };
}

function verify() {
  assert.ok([7, 8].includes(process.argv.length));
  const [modulePath, file, phase, when] = process.argv.slice(2);
  const reference = expected(phase, when);
  checkCopy(file);
  const roots = [
    resolve(__dirname, '../node_modules/better-sqlite3'),
    resolve(
      __dirname,
      '../spikes/tauri-dev-shell/src-tauri/resources/dev-shell/node_modules/better-sqlite3',
    ),
  ];
  assert.ok(
    roots.some(
      (root) =>
        modulePath === root || modulePath === join(root, 'lib/index.js'),
    ),
  );
  const Database = require(modulePath);

  const inspect = (path, ref) => {
    checkCopy(path);
    const db = new Database(path, {
      readonly: true,
      fileMustExist: true,
      timeout: 1000,
    });
    try {
      return checkRows(db, ref);
    } finally {
      db.close();
    }
  };
  const observed = inspect(file, reference);
  const receipts = process.argv[6];
  assert.equal(receipts, join(dirname(dirname(file)), 'clear.receipts'));
  const st = lstatSync(receipts, { throwIfNoEntry: false });
  if (st)
    assert.ok(
      st.isFile() &&
        st.uid === process.getuid() &&
        !(st.mode & 0o077) &&
        st.size <= 2048 &&
        st.nlink === 1,
    );
  const lines = st ? readFileSync(receipts, 'utf8').split('\n') : [];
  if (st) assert.equal(lines.pop(), '');
  checkReceipts(phase, observed, lines);
  const barrier = process.argv[7];
  if (barrier !== undefined) {
    assert.equal(when, 'exit');
    assert.equal(barrier, join(dirname(dirname(file)), 'barrier', 'app.db'));
    assert.deepEqual(observed, inspect(barrier, expected(phase, 'barrier')));
  }
}

function checkStamps(saved, groups) {
  for (const row of saved) {
    const group = groups.find((items) => items.includes(row.idx));
    if (!group) assert.equal(row.reverted_at, null);
    else {
      assert.ok(Number.isSafeInteger(row.reverted_at) && row.reverted_at > 0);
      assert.equal(row.reverted_at, saved[group[0]].reverted_at);
    }
  }
}

// Rebuild each pre-update and in-transaction view from the independently
// verified final rows. Even valid-looking replacement IDs or stamps break it.
// For a rolled-back transaction only the pre-update view should survive.
function checkReceipts(phase, { saved, events, references }, lines) {
  const expected = [];
  const capture = (name, n, marked) => {
    const prefix = saved.slice(0, n).map((row) => ({
      ...row,
      ...(phase === 'bounds' ? { context_id: undefined } : {}),
      reverted_at: marked.includes(row.idx) ? row.reverted_at : null,
    }));
    const prior = events.filter((event) =>
      prefix.some((row) => row.id === event.turn_id),
    );
    const digest = createHash('sha256')
      .update(JSON.stringify([prefix, prior, references]))
      .digest('hex');
    expected.push(name + ' ' + digest);
  };
  if (!phase.endsWith('-dialog')) {
    const first = phase === 'exercise' || phase.includes('-') ? 2 : 1;
    capture('before', first, []);
    if (!phase.endsWith('-before')) {
      if (phase.endsWith('-during')) {
        assert.match(lines[1], /^during [0-9a-f]{64}$/u);
        assert.notEqual(lines[1].slice(7), lines[0].slice(7));
        expected.push(lines[1]);
      } else {
        capture('during', first, phase.startsWith('workspace-') ? [0, 1] : [0]);
        expected.push('after');
      }
    }
    if (phase === 'exercise') {
      capture('before', 6, [0]);
      capture('during', 6, [0, 1, 2, 3, 4, 5]);
      expected.push('after');
    }
  }
  assert.deepEqual(lines, expected);
}

try {
  verify();
} catch {
  process.exitCode = 1;
}
