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

const initial = ['Untitled', 0];
const parent = ['Offline fork example', 1];
const child = ['Forked chat', 2, true];
const example = ['Show an offline fork example.', 'completed', 4, 1, true];
const follow =
  'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
const digest = (value) => createHash('sha256').update(value).digest('hex');
const marker = (id) => 'offline48-' + digest('harness/offline48/' + id);
function expected(phase, when) {
  assert.ok(when === 'barrier' || when === 'exit');
  const rows = (tabs, turns, groups = [], status = 'idle') => ({
    tabs,
    turns,
    groups,
    status,
  });
  if (/^(example|fork)-(before|during|after|ack)$/u.test(phase)) {
    const committed = phase.endsWith('-after') || phase.endsWith('-ack');
    const n = Number(phase.startsWith('fork-')) + Number(committed);
    return rows([initial, parent, child].slice(0, n + 1), n ? [example] : []);
  }
  assert.equal(when, 'exit');
  switch (phase) {
    case 'exercise':
      return rows(
        [['Alpha', 0], parent, child, ['Forked chat', 3, true]],
        [
          ['Alpha', 'completed', 4, 0],
          example,
          ['Fresh', 'interrupted', 1, 1],
          [follow, 'completed', 4, 1],
        ],
        [[0], [1]],
      );
    case 'replacement':
      return rows([initial], [[...example.slice(0, 3), null, true]]);
    case 'detached':
      return rows(
        [initial, child],
        [[...example.slice(0, 3), null, true]],
        [[0]],
      );
    case 'bounds':
      return rows(
        [
          ...Array.from({ length: 6 }, (_, i) => ['Untitled', i]),
          [parent[0], 6],
          [child[0], 7, true],
        ],
        [[...example.slice(0, 3), 6, true]],
      );
    case 'shutdown':
      return rows(
        [['Quit', 0], parent, child],
        [example, ['Quit', 'interrupted', 1, 0]],
        [],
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
  const saved = db
    .prepare('select * from turns order by idx limit ?')
    .all(turns.length + 1);
  assert.equal(saved.length, turns.length);

  const exampleId = saved[turns.findIndex((row) => row[4])]?.id;
  const tabs = db
    .prepare('select * from chat_contexts order by position limit 9')
    .all();
  assert.equal(tabs.length, expectedTabs.length);
  for (const [i, tab] of tabs.entries()) {
    claim(tab.id);
    const pending = expectedTabs[i][2] === true;
    assert.ok(Number.isSafeInteger(tab.created_at) && tab.created_at > 0);
    assert.deepEqual(tab, {
      id: tab.id,
      workspace_id: workspace,
      label: expectedTabs[i][0],
      position: expectedTabs[i][1],
      initial_session_id: pending ? marker(exampleId) : null,
      initial_harness: pending ? 'codex' : null,
      initial_model: pending ? 'offline-example-v1' : null,
      fork_session: Number(pending),
      created_at: tab.created_at,
    });
  }
  // Read one row beyond each exact count to catch extra turns, duplicate
  // messages and orphaned events that a join or per-turn query could hide.
  const count = turns.reduce((total, row) => total + 1 + row[2], 0);
  const events = db
    .prepare('select * from events order by ts,id limit ?')
    .all(count + 1);

  assert.equal(events.length, count);
  let offset = 0;
  for (const [
    idx,
    [text, state, length, position, seeded],
  ] of turns.entries()) {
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
      session_id: seeded ? marker(turn.id) : null,
      harness: seeded ? 'codex' : null,
      model: seeded ? 'offline-example-v1' : null,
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
    if (seeded) assert.equal(turn.started_at, turn.ended_at);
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
  assert.equal(receipts, join(dirname(dirname(file)), 'fork.receipts'));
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

// Rebuild transaction receipts independently from retained rows. The two
// lifecycle cases that intentionally detach the source exclude only its
// mutable context edge. Fault cases also compare every original tab.
function checkReceipts(phase, { tabs, saved, events, references }, lines) {
  const expected = [];
  const crash = phase.includes('-');
  const capture = (name, n, k) => {
    const prefix = saved.slice(0, n).map((row) => ({
      ...row,
      ...(['detached', 'replacement'].includes(phase)
        ? { context_id: undefined }
        : {}),
      reverted_at: null,
    }));
    const prior = events.filter((e) => prefix.some((t) => t.id === e.turn_id));
    expected.push(
      name +
        ' ' +
        digest(
          JSON.stringify([
            crash ? tabs.slice(0, k) : [],
            prefix,
            prior,
            references,
          ]),
        ),
    );
  };
  const exercise = phase === 'exercise';
  const actions = [
    'example',
    ...Array(phase.startsWith('example-') ? 0 : exercise ? 3 : 1).fill('fork'),
  ];
  for (const action of actions) {
    const example = action === 'example';
    capture(
      action + '-before',
      Number(exercise) + Number(!example),
      example ? 1 : 2,
    );
    if (phase === action + '-before') break;
    if (phase === action + '-during') {
      const receipt = lines[expected.length];
      assert.match(
        receipt,
        new RegExp('^' + action + '-during [0-9a-f]{64}$', 'u'),
      );
      assert.notEqual(receipt.split(' ')[1], expected.at(-1).split(' ')[1]);
      expected.push(receipt);
      break;
    }
    capture(action + '-during', Number(exercise) + 1, example ? 2 : 3);
    expected.push(action + '-after');
  }
  assert.deepEqual(lines, expected);
}

try {
  verify();
} catch {
  process.exitCode = 1;
}
