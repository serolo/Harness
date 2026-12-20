// Independent observer of a quiescent copy. Never load application code or
// let the storage validator under test define the expected transcript.
const assert = require('node:assert/strict');
const { lstatSync, realpathSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { basename, dirname, join, resolve, sep } = require('node:path');

const workspace = 'dev-workspace';
const fragments = ['Development ', 'offline ', 'reply ', 'ready.'];
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const maxFileBytes = 16 * 1024 * 1024;

function expected(phase, when) {
  assert.ok(when === 'barrier' || when === 'exit');

  const first = ['Recovery sample', 'interrupted', 1];
  const resume =
    'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
  const full = [resume, 'completed', 4];
  const stopped = [resume, 'interrupted', 1];
  if (when === 'barrier') {
    if (phase === 'send')
      return {
        status: 'working',
        turns: [['Recovery sample', 'streaming', 1]],
      };
    if (phase === 'before') return { status: 'idle', turns: [first] };
    if (phase === 'terminal')
      return { status: 'needs_attention', turns: [first, full] };
    assert.ok(['started', 'delta'].includes(phase));
    return {
      status: 'working',
      turns: [first, [resume, 'streaming', phase === 'delta' ? 1 : 0]],
    };
  }
  switch (phase) {
    case 'started':
    case 'delta':
      return {
        status: 'idle',
        turns: [
          first,
          [resume, 'interrupted', phase === 'delta' ? 1 : 0],
          full,
        ],
      };
    case 'before':
    case 'terminal':
    case 'send':
    case 'reload':
    case 'visible':
    case 'missing':
      return { status: 'idle', turns: [first, full] };
    case 'exercise':
      return {
        status: 'idle',
        turns: [
          first,
          stopped,
          stopped,
          full,
          ['Edited draft', 'completed', 4],
        ],
      };
    case 'switch':
      return { status: 'idle', turns: [first, stopped], switched: true };
    case 'shutdown':
      return { status: 'needs_attention', turns: [first, stopped] };
    case 'wrong':
      return { status: 'idle', turns: [first] };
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

function checkRows(db, { status, turns, switched }, omitLast = false) {
  assert.equal(db.pragma('quick_check', { simple: true }), 'ok');
  assert.deepEqual(
    db.prepare('select id,archived_at from projects order by id limit 3').all(),
    [
      { id: 'dev-project', archived_at: null },
      ...(switched ? [{ id: 'switch-project', archived_at: null }] : []),
    ],
  );
  assert.deepEqual(
    db
      .prepare(
        'select id,project_id,archived_at,status from workspaces order by id limit 3',
      )
      .all(),
    [
      { id: workspace, project_id: 'dev-project', archived_at: null, status },
      ...(switched
        ? [
            {
              id: 'switch-workspace',
              project_id: 'switch-project',
              archived_at: null,
              status: 'idle',
            },
          ]
        : []),
    ],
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
  const tabs = db.prepare('select * from chat_contexts limit 2').all();
  assert.equal(tabs.length, 1);
  const tab = tabs[0];
  claim(tab.id);
  assert.ok(Number.isSafeInteger(tab.created_at) && tab.created_at >= 0);
  assert.deepEqual(tab, {
    id: tab.id,
    workspace_id: workspace,
    label: turns[0]?.[0] ?? 'Untitled',
    initial_session_id: null,
    initial_harness: null,
    initial_model: null,
    fork_session: 0,
    position: 0,
    created_at: tab.created_at,
  });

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
  if (omitLast) events.pop();
  assert.equal(events.length, count);
  let offset = 0;
  for (const [idx, [text, state, length]] of turns.entries()) {
    const turn = saved[idx];
    claim(turn.id);
    assert.deepEqual(turn, {
      id: turn.id,
      workspace_id: workspace,
      context_id: tab.id,
      idx,
      status: state,
      started_at: turn.started_at,
      ended_at: turn.ended_at,
      mode: 'default',
      session_id: null,
      harness: null,
      model: null,
      reverted_at: null,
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
  return { tab, saved, events };
}

function verify() {
  assert.ok([6, 7].includes(process.argv.length));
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

  const inspect = (path, ref, damage = false) => {
    checkCopy(path);
    const db = new Database(path, {
      readonly: true,
      fileMustExist: true,
      timeout: 1000,
    });
    try {
      return checkRows(db, ref, damage);
    } finally {
      db.close();
    }
  };
  const observed = inspect(file, reference);
  // Drop one event from the private observed rows after a valid read.
  // Require rejection at the event-count boundary, never a generic failure.
  if (phase === 'missing')
    assert.throws(
      () => inspect(file, reference, true),
      (e) => e.code === 'ERR_ASSERTION' && e.actual === 6 && e.expected === 7,
    );
  const barrier = process.argv[6];
  if (barrier !== undefined) {
    assert.equal(when, 'exit');
    assert.equal(barrier, join(dirname(dirname(file)), 'barrier', 'app.db'));
    const prior = inspect(barrier, expected(phase, 'barrier'));
    assert.deepEqual(observed.tab, prior.tab);
    assert.deepEqual(
      observed.events.slice(0, prior.events.length),
      prior.events,
    );
    for (const row of prior.saved) {
      const next = observed.saved[row.idx];
      assert.deepEqual(
        next,
        row.status === 'streaming'
          ? { ...row, status: 'interrupted', ended_at: next.ended_at }
          : row,
      );
    }
  }
}

try {
  verify();
} catch {
  // Keep the child pipe content-free, including assertion failures.
  process.exitCode = 1;
}
