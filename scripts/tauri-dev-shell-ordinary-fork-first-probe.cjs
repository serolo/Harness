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
  const early =
    /^(claim|admit|capture)-(before|during|after)$/u.test(phase) ||
    phase === 'overtake';
  const final = /^finish-(before|during|after)$/u.test(phase);
  const target = /^(stop|force|close)-([ab])$/u.exec(phase);
  const normal = [
    'ab',
    'ba',
    'reverse',
    'reordered',
    'together',
    'replace',
    'late',
  ].includes(phase);
  assert.ok(
    early ||
      final ||
      target ||
      normal ||
      ['shutdown', 'reload', 'stream'].includes(phase),
  );
  const checkpoints = ['seed'];
  if (phase === 'reordered') checkpoints.push('provisional');
  if (!early) checkpoints.push('live');
  if (early || final || phase === 'stream')
    checkpoints.push('barrier', 'reconciled');
  if (phase === 'stream') checkpoints.push('resumed');
  assert.ok(when === 'exit' || checkpoints.includes(when));
  const tabs = [initial, parent, ['Forked chat', 2, true], ['Untitled', 3]];
  const turns = [example];
  const view = (status) => ({ tabs, turns, status, checkpoints });
  if (when === 'seed') return view('idle');
  tabs[0] = ['Alpha', 0];
  const pending = ['claim-before', 'claim-during'].includes(phase);
  if (!pending) tabs[2] = spent;
  const inserted =
    !pending &&
    !['claim-after', 'admit-before', 'admit-during', 'overtake'].includes(
      phase,
    );
  const a = ['Alpha', 'streaming', 1, 0];
  const b = ['Bravo', 'streaming', 1, 2, 'own'];
  if (!inserted) turns.push(a);
  else turns.push(...(['ba', 'reordered'].includes(phase) ? [b, a] : [a, b]));
  if (when === 'live') return view('working');
  if (when === 'provisional') {
    b[2] = 0;
    b[4] = 'missing';
    return view('working');
  }
  const complete = (t) => {
    t[1] = 'completed';
    t[2] = 4;
  };
  if (phase === 'overtake') complete(a);
  if (early && inserted) {
    b[2] = 0;
    if (phase !== 'capture-after') b[4] = 'missing';
  }
  if (final) {
    b[2] = 4;
    if (phase === 'finish-after') complete(b);
  }
  if (when === 'barrier')
    return view(phase === 'overtake' ? 'needs_attention' : 'working');
  if (normal) {
    complete(a);
    complete(b);
    if (phase === 'replace') {
      tabs[3] = ['Again', 3];
      turns.push(['Again', 'completed', 4, 3]);
    }
  } else if (target) {
    const child = target[2] === 'b';
    const pos = child ? 2 : 0;
    complete(child ? a : b);
    if (target[1] === 'stop')
      turns.push([follow, 'completed', 4, pos, child ? 'own' : undefined]);
    if (target[1] === 'close') {
      tabs.splice(pos, 1);
      const detached = child ? b : a;
      detached[3] = null;
      if (child) detached[4] = 'detached';
    }
  }
  for (const turn of turns)
    if (turn[1] === 'streaming') turn[1] = 'interrupted';
  if (phase === 'stream' && when !== 'reconciled') {
    const t =
      when === 'resumed' ? [follow, 'streaming', 1] : [follow, 'completed', 4];
    turns.push([...t, 0], [...t, 2, 'own']);
    if (when === 'resumed') return view('working');
  }
  return view(phase === 'shutdown' ? 'needs_attention' : 'idle');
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
  if (['live', 'resumed'].includes(when)) checkOverlap(observed, false, phase);
  if (when !== 'exit') {
    assert.equal(process.argv.length, 6);
    return;
  }
  const control = dirname(dirname(file));

  const { checkpoints } = reference;
  assert.equal(process.argv[6], join(control, checkpoints.at(-1), 'app.db'));
  const frames = checkpoints.map((point) =>
    inspect(join(control, point, 'app.db'), expected(phase, point)),
  );
  const seed = frames[0];
  stage = 16;
  for (const before of frames) checkRetained(phase, before, observed);
  if (
    ['ab', 'ba', 'reverse', 'reordered', 'together', 'late', 'stream'].includes(
      phase,
    )
  ) {
    checkOverlap(observed, true, phase);
    if (phase !== 'together') {
      const [first, second] = observed.saved.slice(-2);
      assert.ok(
        ['ba', 'reverse'].includes(phase)
          ? second.ended_at < first.ended_at
          : first.ended_at < second.ended_at,
      );
    }
  }
  if (phase === 'replace') {
    const [first, survivor, replacement] = observed.saved.slice(-3);
    assert.ok(
      first.ended_at <= replacement.started_at &&
        replacement.ended_at < survivor.ended_at,
    );
  }
  stage = 17;
  checkReceipts(phase, seed, observed, control);
}
function evidence(control, name) {
  const file = join(control, name);
  const st = lstatSync(file);
  assert.ok(
    st.isFile() &&
      st.uid === process.getuid() &&
      !(st.mode & 0o077) &&
      st.size <= 8192 &&
      st.nlink === 1,
  );
  const lines = readFileSync(file, 'utf8').split('\n');
  assert.equal(lines.pop(), '');
  return lines;
}
function checkOverlap({ saved, events }, complete, phase) {
  const [a, b] = saved
    .slice(-2)
    .map((t) => events.filter((e) => e.turn_id === t.id));
  if (phase === 'reordered') assert.ok(b[1].ts <= a[1].ts);
  else assert.ok(a[1].ts <= b[0].ts);
  if (complete)
    assert.ok(Math.max(a[1].ts, b[1].ts) < Math.min(a[2].ts, b[2].ts));
}
function checkRetained(phase, prior, result) {
  const closed = phase === 'close-a' ? 0 : phase === 'close-b' ? 2 : null;
  const tabs = prior.tabs
    .filter((t) => t.position !== closed)
    .map((t) => {
      if (t.position === 0) return { ...t, label: 'Alpha' };
      if (t.position === 3 && phase === 'replace')
        return { ...t, label: 'Again' };
      if (
        t.position === 2 &&
        t.fork_session === 1 &&
        !['claim-before', 'claim-during'].includes(phase)
      )
        return {
          ...t,
          initial_session_id: null,
          initial_model: null,
          initial_harness: null,
          fork_session: 0,
        };
      return t;
    });
  assert.deepEqual(result.tabs, tabs);
  const events = new Map(result.events.map((e) => [e.id, e]));
  for (const e of prior.events) assert.deepEqual(events.get(e.id), e);
  const detached = prior.tabs.find((t) => t.position === closed)?.id;
  for (const t of prior.saved) {
    const next = result.saved[t.idx];
    const retained = { ...t };
    if (t.status === 'streaming') {
      retained.ended_at = next.ended_at;
      retained.status = next.status;
      if (
        phase === 'reordered' &&
        retained.harness &&
        retained.session_id === null
      )
        retained.session_id = own(t.context_id);
    }
    if (t.context_id === detached) retained.context_id = null;
    assert.deepEqual(next, retained);
  }
}
function checkReceipts(phase, seed, result, control) {
  const lines = [];
  const hash = (...args) => digest(JSON.stringify(args));
  const record = (name, ...args) => lines.push(name + ' ' + hash(...args));
  const b = seed.tabs[2].id;
  const execute = (id, text, first = false) =>
    record(
      'execute',
      id,
      first,
      first ? marker(seed.saved[0].id) : own(id),
      'codex',
      'offline-example-v1',
      text,
      false,
    );
  // Before the winning claim this child has no session or reply of its own.
  assert.equal(seed.tabs[2].fork_session, 1);
  // Native request fingerprints must correspond one-to-one to the
  // authenticated turn IDs in the independent SQLite copy.
  const seen = new Set();
  const generation = (n, count) => {
    const dispatch = evidence(control, 'first.' + n);
    assert.equal(dispatch.length, count);
    return dispatch.map((line, i) => {
      assert.match(line, /^[a-f0-9]{64} [a-f0-9]{64}$/u);
      const [ticket, turn] = line.split(' ');
      assert.ok(!seen.has(ticket));
      seen.add(ticket);
      const id = result.saved[(n === 1 ? 1 : 3) + i]?.id ?? null;
      assert.equal(turn, hash(id));
      return { ticket, id };
    });
  };
  const extra = phase.startsWith('stop-') || phase === 'replace';
  const jobs = generation(1, extra ? 3 : 2);
  const partial = (job) => record('partial', job.ticket, job.id);
  const dispatch = (job) => record('dispatch', job.ticket);
  const reversed = phase === 'ba' || phase === 'reordered';
  const ordinary = jobs[Number(reversed)],
    child = jobs[Number(!reversed)];
  const runOrdinary = () => {
    dispatch(ordinary);
    partial(ordinary);
  };
  if (!reversed) runOrdinary();
  dispatch(child);
  if (phase !== 'claim-before') record('claim', b);
  if (phase === 'reordered') runOrdinary();
  if (child.id && !['admit-after', 'capture-before'].includes(phase)) {
    execute(b, 'Bravo', true);
    if (!phase.startsWith('capture-')) partial(child);
  }
  if (phase === 'ba') runOrdinary();
  if (phase === 'overtake' || /^(claim|admit|capture|finish)-/u.test(phase))
    record(
      'fault',
      phase,
      phase === 'overtake' ? 'claim-after' : phase,
      child.ticket,
      child.id,
    );
  if (extra) {
    dispatch(jobs[2]);
    if (phase === 'stop-b') execute(b, follow);
    partial(jobs[2]);
  }
  if (phase === 'stream') {
    const [again, resume] = generation(2, 2);
    dispatch(again);
    partial(again);
    dispatch(resume);
    execute(b, follow);
    partial(resume);
  }
  const observed = evidence(control, 'first.receipts');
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
