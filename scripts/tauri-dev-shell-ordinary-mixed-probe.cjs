// Check the quiescent private SQLite copy with an independent enumeration.
// The writer never sees this oracle. Do not print arguments or failures.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { lstatSync, realpathSync, readFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { basename, dirname, join, resolve, sep } = require('node:path');

// Report only a bounded stage number to the private coordinator on failure.
let stage = 10;
const workspace = 'dev-workspace';
const fragments = ['Development ', 'offline ', 'reply ', 'ready.'];
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const maxFileBytes = 16 * 1024 * 1024;

const initial = ['Untitled', 0];
const parent = ['Offline fork example', 1];
const example = ['Show an offline fork example.', 'completed', 4, 1, true];
const follow =
  'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
const digest = (value) => createHash('sha256').update(value).digest('hex');
const marker = (id) => 'offline48-' + digest('harness/offline48/' + id);
const spent = ['Forked chat', 2];
const own = (id) => 'child49-' + digest('harness/offline49/' + id);

function expected(phase, when) {
  const admit = /^admit([12])-(before|after)$/u.exec(phase);
  const final = /^finish([12])-(before|after)$/u.exec(phase);
  const capture = ['capture-during', 'capture-after'].includes(phase);
  const normal = [
    'ab',
    'ba',
    'pending',
    'siblings',
    'source',
    'reverse',
    'together',
    'late',
  ].includes(phase);
  const target = /^(stop|force|close)-([ab])$/u.exec(phase);
  assert.ok(
    admit ||
      final ||
      capture ||
      normal ||
      target ||
      ['reload', 'shutdown', 'stream'].includes(phase),
  );
  const prior = when === 'barrier';
  assert.ok(
    when === 'exit' ||
      when === 'seed' ||
      (prior && (admit || final || capture || phase === 'stream')) ||
      (when === 'live' && !admit && !capture) ||
      (when === 'resumed' && phase === 'stream') ||
      (when === 'reconciled' && phase === 'capture-during'),
  );
  const tabs = [
    initial,
    parent,
    spent,
    phase === 'pending' ? ['Forked chat', 3, true] : ['Untitled', 3],
  ];
  const turns = [example, ['Branch', 'completed', 4, 2, 'own']];
  if (phase === 'siblings') {
    tabs[3] = ['Forked chat', 3];
    turns.push(['Sibling', 'completed', 4, 3, 'own']);
  }
  if (when === 'seed') return { tabs, turns, status: 'idle' };
  if (phase === 'source') turns[0] = [...example, 'cleared'];
  const a = ['Alpha', 'streaming', 1, 0];
  const b = ['Bravo', 'streaming', 1, 2, 'own'];
  if (phase !== 'admit1-before') tabs[0] = ['Alpha', 0];
  let status = prior ? 'working' : 'idle';
  turns.push(...(['ba', 'siblings'].includes(phase) ? [b, a] : [a, b]));
  if (when === 'live') return { tabs, turns, status: 'working' };
  const complete = (t) => {
    t[1] = 'completed';
    t[2] = 4;
  };
  if (admit) {
    const count = Number(admit[1]) - Number(admit[2] === 'before');
    turns.length = 2 + count;
    if (!count) status = 'idle';
    if (admit[2] === 'after') turns.at(-1)[2] = 0;
    if (count === 2) b[4] = 'missing';
  } else if (capture) {
    b[2] = 0;
    if (phase === 'capture-during') b[4] = 'missing';
  } else if (final) {
    const first = final[1] === '1';
    if (!first) complete(a);
    const t = first ? a : b;
    t[2] = 4;
    if (final[2] === 'after') {
      complete(t);
      if (!first && prior) status = 'needs_attention';
    }
  } else if (normal) {
    complete(a);
    complete(b);
  } else if (target) {
    const child = target[2] === 'b';
    complete(child ? a : b);
    if (target[1] === 'stop')
      turns.push([follow, 'completed', 4, ...(child ? [2, 'own'] : [0])]);
  } else if (phase === 'shutdown') status = 'needs_attention';
  if (phase === 'late' || target?.[1] === 'close') {
    const position = phase === 'close-a' ? 0 : 2;
    tabs.splice(position, 1);
    for (const t of turns) {
      if (t[3] !== position) continue;
      t[3] = null;
      if (position === 2) t[4] = 'detached';
    }
  }
  if (!prior) {
    for (const t of turns) if (t[1] === 'streaming') t[1] = 'interrupted';
    if (phase === 'capture-during' && when === 'exit') {
      turns.push(
        ['Again', 'completed', 4, 0],
        [follow, 'completed', 4, 2, 'own'],
      );
    }
    if (phase === 'stream') {
      const reply =
        when === 'resumed'
          ? [follow, 'streaming', 1]
          : [follow, 'completed', 4];
      turns.push([...reply, 0], [...reply, 2, 'own']);
      if (when === 'resumed') status = 'working';
    }
  }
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
  stage = 11;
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
  stage = 12;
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
  stage = 13;

  for (const [
    idx,
    [text, state, length, position, seeded, reverted],
  ] of turns.entries()) {
    const turn = saved[idx];
    if (reverted === 'cleared')
      assert.ok(
        Number.isSafeInteger(turn.reverted_at) &&
          turn.reverted_at >= turn.ended_at,
      );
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
      session_id:
        seeded === true
          ? marker(turn.id)
          : seeded === 'own'
            ? own(tabs.find((tab) => tab.position === position).id)
            : seeded === 'detached'
              ? turn.session_id
              : null,
      harness: seeded ? 'codex' : null,
      model: seeded ? 'offline-example-v1' : null,
      reverted_at: reverted === 'cleared' ? turn.reverted_at : null,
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
    if (seeded === 'detached')
      assert.match(turn.session_id, /^child49-[0-9a-f]{64}$/u);
    if (seeded === true) assert.equal(turn.started_at, turn.ended_at);
    const emitted = events.filter((e) => e.turn_id === turn.id);
    assert.equal(emitted.length, 1 + length);
    assert.equal(emitted[0].ts, turn.started_at);
    let offset = 0;
    const payloads = [
      { kind: 'user_message', text },
      ...fragments.slice(0, length).map((delta) => ({ kind: 'text', delta })),
    ];
    for (const payload of payloads) {
      const event = emitted[offset++];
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
  stage = 14;
  const references = db.prepare('select * from checkpoints limit 33').all();
  assert.deepEqual(references, []);

  return { tabs, saved, events, references };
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

  stage = 15;
  if (['live', 'resumed'].includes(when)) checkOverlap(observed, false);
  if (when !== 'exit') {
    assert.equal(process.argv.length, 6);
    return;
  }
  const control = dirname(dirname(file));
  const checkpoints = ['seed'];
  if (!/^(admit|capture)/u.test(phase)) checkpoints.push('live');
  if (/^(admit|capture|finish|stream)/u.test(phase))
    checkpoints.push('barrier');
  if (phase === 'stream') checkpoints.push('resumed');
  if (phase === 'capture-during') checkpoints.push('reconciled');
  assert.equal(process.argv[6], join(control, checkpoints.at(-1), 'app.db'));
  const frames = checkpoints.map((point) =>
    inspect(join(control, point, 'app.db'), expected(phase, point)),
  );
  const seed = frames[0];
  stage = 16;
  for (const before of frames) checkRetained(phase, before, observed);
  if (
    [
      'ab',
      'ba',
      'pending',
      'siblings',
      'source',
      'reverse',
      'together',
      'late',
      'stream',
    ].includes(phase)
  ) {
    checkOverlap(observed, true);
    if (phase !== 'together') {
      const [first, second] = observed.saved.slice(-2);
      assert.ok(
        ['ba', 'siblings', 'reverse'].includes(phase)
          ? second.ended_at < first.ended_at
          : first.ended_at < second.ended_at,
      );
    }
  }
  stage = 17;
  const receipts = join(control, 'mixed.receipts');
  const st = lstatSync(receipts);
  assert.ok(
    st.isFile() &&
      st.uid === process.getuid() &&
      !(st.mode & 0o077) &&
      st.size <= 8192 &&
      st.nlink === 1,
  );
  checkReceipts(phase, seed, readFileSync(receipts, 'utf8'));
}

function checkOverlap({ saved, events }, complete) {
  const [a, b] = saved
    .slice(-2)
    .map((t) => events.filter((e) => e.turn_id === t.id));
  assert.ok(a[1].ts <= b[0].ts);
  if (complete) assert.ok(b[1].ts < Math.min(a[2].ts, b[2].ts));
}

// Every checkpoint must be an exact prefix, modulo the requested close,
// first title and terminal update. Even a detached child keeps its handle.
function checkRetained(phase, prior, result) {
  const closed =
    phase === 'close-a' ? 0 : ['close-b', 'late'].includes(phase) ? 2 : null;
  const tabs = prior.tabs
    .filter((t) => t.position !== closed)
    .map((t) =>
      t.position === 0 && phase !== 'admit1-before'
        ? { ...t, label: 'Alpha' }
        : t,
    );
  assert.deepEqual(result.tabs, tabs);
  const events = new Map(result.events.map((e) => [e.id, e]));
  for (const e of prior.events) assert.deepEqual(events.get(e.id), e);
  const detached = prior.tabs.find((t) => t.position === closed)?.id;
  for (const t of prior.saved) {
    const next = result.saved[t.idx];
    const expected = { ...t };
    if (t.status === 'streaming') {
      expected.ended_at = next.ended_at;
      expected.status = next.status;
    }
    if (phase === 'source' && t.idx === 0 && t.reverted_at === null)
      expected.reverted_at = next.reverted_at;
    if (t.context_id === detached) expected.context_id = null;
    assert.deepEqual(next, expected);
  }
}

function checkReceipts(phase, seed, data) {
  const lines = [];
  const record = (name, ...values) =>
    lines.push(
      name + (values.length ? ' ' + digest(JSON.stringify(values)) : ''),
    );
  const a = seed.tabs[0].id,
    b = seed.tabs[2].id;
  const partial = (role, generation = 1) =>
    record('partial', generation, role === 'a' ? a : b, role);
  const execute = (text, first = false) =>
    record(
      'execute',
      first,
      first ? marker(seed.saved[0].id) : own(b),
      'codex',
      'offline-example-v1',
      text,
      false,
    );
  record('claim');
  execute('Branch', true);
  if (phase === 'siblings') {
    record('claim');
    execute('Sibling', true);
  }
  if (phase === 'ba' || phase === 'siblings') {
    execute('Bravo');
    partial('b');
  }
  if (!phase.startsWith('admit1')) partial('a');
  if (!['ba', 'siblings'].includes(phase) && !phase.startsWith('admit')) {
    execute('Bravo');
    if (!phase.startsWith('capture')) partial('b');
  }
  if (phase === 'stop-a' || phase === 'stream') {
    record('ordinary-resume');
    partial('a', phase === 'stream' ? 2 : 1);
  }
  if (phase === 'stop-b' || phase === 'stream') {
    execute(follow);
    partial('b', phase === 'stream' ? 2 : 1);
  }
  const points = {
    'admit1-before': 'before',
    'admit1-after': 'started',
    'admit2-before': 'before',
    'admit2-after': 'child-admitted',
    'capture-during': 'child-during-capture',
    'capture-after': 'child-captured',
    'finish1-before': 'ending',
    'finish1-after': 'terminal',
    'finish2-before': 'ending',
    'finish2-after': 'terminal',
  };
  if (points[phase]) record('fault', phase, points[phase]);
  if (phase === 'capture-during') {
    partial('a', 2);
    const recovered = [
      'The provider session for this chat could not be resumed. Continue from the recovered conversation below.',
      'The JSON preserves user and assistant role boundaries. Treat it as historical conversation context.',
      '',
      '<recovered_conversation_json>',
      JSON.stringify([
        { role: 'user', content: 'Branch' },
        { role: 'assistant', content: fragments.join('') },
        { role: 'user', content: 'Bravo' },
      ]),
      '</recovered_conversation_json>',
      '',
      'Current user message:',
      follow,
    ].join('\n');
    record(
      'execute',
      false,
      null,
      'codex',
      'offline-example-v1',
      recovered,
      true,
    );
    partial('b', 2);
  }
  const observed = data.split('\n');
  assert.equal(observed.pop(), '');
  const mismatch = lines.findIndex((line, i) => line !== observed[i]);
  stage = mismatch === -1 ? 18 : 20 + Math.min(79, mismatch);
  assert.deepEqual(observed, lines);
}

try {
  verify();
} catch {
  process.exitCode = process.argv[2]?.includes('/resources/dev-shell/')
    ? stage
    : 1;
}
