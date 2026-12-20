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
  const crash = /^(admit|finish)(1|2)-(before|after)$/u.exec(phase);
  const complete = ['ab', 'ba', 'together'];
  const controls = ['stop', 'force', 'close', 'reload', 'shutdown'];
  assert.ok(
    crash ||
      phase === 'stream' ||
      complete.includes(phase) ||
      controls.includes(phase),
  );
  const prior = when === 'barrier',
    live = when === 'live';
  assert.ok(
    when === 'exit' ||
      (prior && (crash || phase === 'stream')) ||
      (live && crash?.[1] !== 'admit'),
  );
  const tabs = [
    ['Alpha', 0],
    ['Bravo', 1],
    ['Untitled', 2],
  ];
  const turns = [
    ['Alpha', 'streaming', 1, 0],
    ['Bravo', 'streaming', 1, 1],
  ];
  if (live) return { tabs, turns, status: 'working' };
  const finish = (i) => {
    turns[i][1] = 'completed';
    turns[i][2] = 4;
  };
  let status = prior ? 'working' : 'idle';
  if (crash?.[1] === 'admit') {
    const n = Number(crash[2]) - 1;
    const count = n + Number(crash[3] === 'after');
    turns.length = count;
    if (count === 0) status = 'idle';
    if (count > n) turns[n][2] = 0;
    for (let i = count; i < 2; i++) tabs[i][0] = 'Untitled';
  } else if (crash?.[1] === 'finish') {
    const n = Number(crash[2]) - 1;
    if (n === 1) finish(0);
    turns[n][2] = 4;
    if (crash[3] === 'after') {
      finish(n);
      if (n === 1 && prior) status = 'needs_attention';
    }
  } else if (complete.includes(phase)) {
    finish(0);
    finish(1);
  } else if (phase === 'stop') {
    finish(1);
    turns.push([
      'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.',
      'completed',
      4,
      0,
    ]);
  } else if (phase === 'force') finish(0);
  else if (phase === 'close') {
    turns[0][3] = null;
    tabs.shift();
    finish(1);
  } else if (phase === 'shutdown') status = 'needs_attention';
  if (!prior)
    for (const t of turns) if (t[1] === 'streaming') t[1] = 'interrupted';
  return { tabs, turns, status };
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

function checkRows(db, { status, turns, tabs: expectedTabs }) {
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
    const own = events.filter((e) => e.turn_id === turn.id);
    assert.equal(own.length, length + 1);
    assert.equal(own[0].ts, turn.started_at);
    let offset = 0;
    const payloads = [
      { kind: 'user_message', text },
      ...fragments.slice(0, length).map((delta) => ({ kind: 'text', delta })),
    ];
    for (const payload of payloads) {
      const event = own[offset++];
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
  return { tabs, saved, events };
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
  if (when === 'exit' && ['ab', 'ba', 'together'].includes(phase)) {
    // Both first fragments must have committed before either job advanced.
    // Complete but sequential transcripts cannot satisfy this check.
    const [a, b] = observed.saved.map((turn) =>
      observed.events.filter((event) => event.turn_id === turn.id),
    );
    assert.ok(a[1].ts <= b[0].ts && b[1].ts < Math.min(a[2].ts, b[2].ts));
  }
  if (when === 'exit' && ['ab', 'ba'].includes(phase)) {
    const [a, b] = observed.saved;
    assert.ok(
      phase === 'ab' ? a.ended_at < b.ended_at : b.ended_at < a.ended_at,
    );
  }
  const checkpoint = process.argv[6];
  if (checkpoint !== undefined) {
    assert.equal(when, 'exit');
    const stage = basename(dirname(checkpoint));
    assert.ok(['live', 'barrier'].includes(stage));
    assert.equal(checkpoint, join(dirname(dirname(file)), stage, 'app.db'));
    const prior = inspect(checkpoint, expected(phase, stage));
    assert.deepEqual(
      observed.tabs,
      phase === 'close' ? prior.tabs.slice(1) : prior.tabs,
    );
    const byId = new Map(observed.events.map((e) => [e.id, e]));
    for (const event of prior.events)
      assert.deepEqual(byId.get(event.id), event);
    for (const row of prior.saved) {
      const next = observed.saved[row.idx];
      assert.deepEqual(
        next,
        row.status === 'streaming'
          ? {
              ...row,
              status: stage === 'live' ? next.status : 'interrupted',
              ended_at: next.ended_at,
              context_id:
                phase === 'close' && row.idx === 0 ? null : row.context_id,
            }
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
