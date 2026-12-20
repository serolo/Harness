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
  const admit = /^admit([12])-(before|during|after)$/u.exec(phase);
  const final = /^finish([12])-(before|during|after)$/u.exec(phase);
  const capture = /^capture([12])-(during|after)$/u.exec(phase);
  const target = /^(stop|force|close)-([ab])$/u.exec(phase);
  const normal = [
    'ab',
    'ba',
    'reverse',
    'reordered',
    'together',
    'late',
    'replace',
  ].includes(phase);
  assert.ok(
    admit ||
      final ||
      capture ||
      target ||
      normal ||
      ['shutdown', 'reload', 'stream', 'provisional', 'overtake'].includes(
        phase,
      ),
  );
  const checkpoints = ['seed'];
  if (phase === 'reordered') checkpoints.push('provisional');
  if (!admit && !capture && !['provisional', 'overtake'].includes(phase))
    checkpoints.push('live');
  if (
    admit ||
    final ||
    capture ||
    ['provisional', 'overtake', 'stream'].includes(phase)
  )
    checkpoints.push('barrier', 'reconciled');
  if (phase === 'stream') checkpoints.push('resumed');
  assert.ok(when === 'exit' || checkpoints.includes(when));
  const tabs = [initial, parent, spent, ['Forked chat', 3]];
  const turns = [
    example,
    ['Branch', 'completed', 4, 2, 'own'],
    ['Sibling', 'completed', 4, 3, 'own'],
  ];
  const view = (status) => ({ tabs, turns, status, checkpoints });
  if (when === 'seed') return view('idle');
  const a = ['Alpha', 'streaming', 1, 2, 'own'],
    b = ['Bravo', 'streaming', 1, 3, 'own'];
  turns.push(...(phase === 'ba' ? [b, a] : [a, b]));
  if (when === 'live') return view('working');
  const complete = (t) => {
    t[1] = 'completed';
    t[2] = 4;
  };
  const before = when === 'barrier';
  let status = before ? 'working' : 'idle';
  const provisional = (t) => {
    t[2] = 0;
    t[4] = 'missing';
  };
  if (when === 'provisional' || phase === 'provisional') {
    provisional(a);
    provisional(b);
    if (when === 'provisional') return view('working');
  } else if (phase === 'overtake') {
    complete(a);
    provisional(b);
  } else if (admit || capture) {
    const [, slot, point] = admit || capture;
    const n = Number(slot);
    const committed = capture || point === 'after';
    turns.length = 3 + n - Number(!committed);
    if (turns.length === 3) status = 'idle';
    if (committed) {
      turns.at(-1)[2] = 0;
      if (!capture || point !== 'after') turns.at(-1)[4] = 'missing';
    }
  } else if (final) {
    if (final[1] === '2') complete(a);
    const t = final[1] === '1' ? a : b;
    t[2] = 4;
    if (final[2] === 'after') {
      complete(t);
      if (t === b && before) status = 'needs_attention';
    }
  } else if (normal) {
    complete(a);
    complete(b);
    if (phase === 'replace') {
      tabs[0] = ['Again', 0];
      turns.push(['Again', 'completed', 4, 0]);
    }
  } else if (target) {
    const pos = target[2] === 'a' ? 2 : 3;
    complete(pos === 2 ? b : a);
    if (target[1] === 'stop') turns.push([follow, 'completed', 4, pos, 'own']);
  } else if (phase === 'shutdown') status = 'needs_attention';
  if (phase === 'late' || target?.[1] === 'close') {
    const position = phase === 'close-a' ? 2 : 3;
    tabs.splice(position, 1);
    for (const t of turns)
      if (t[3] === position) {
        t[3] = null;
        t[4] = 'detached';
      }
  }
  if (!before) {
    for (const t of turns) if (t[1] === 'streaming') t[1] = 'interrupted';
    if (phase === 'capture2-during' && when === 'exit') {
      turns.push(
        ['Again', 'completed', 4, 2, 'own'],
        [follow, 'completed', 4, 3, 'own'],
      );
    }
    if (phase === 'stream' && when !== 'reconciled') {
      const t =
        when === 'resumed'
          ? [follow, 'streaming', 1]
          : [follow, 'completed', 4];
      turns.push([...t, 2, 'own'], [...t, 3, 'own']);
      if (when === 'resumed') status = 'working';
    }
  }
  return view(status);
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
  const closed =
    phase === 'close-a' ? 2 : ['close-b', 'late'].includes(phase) ? 3 : null;
  const tabs = prior.tabs
    .filter((t) => t.position !== closed)
    .map((t) =>
      t.position === 0 && phase === 'replace' ? { ...t, label: 'Again' } : t,
    );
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
      if (phase === 'reordered' && retained.session_id === null)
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
  const a = seed.tabs[2].id,
    b = seed.tabs[3].id;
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
  record('claim', a);
  execute(a, 'Branch', true);
  record('claim', b);
  execute(b, 'Sibling', true);
  // Native request fingerprints must correspond one-to-one to the
  // authenticated turn IDs in the independent SQLite copy.
  const seen = new Set();
  const generation = (n, count) => {
    const dispatch = evidence(control, 'pair.' + n);
    assert.equal(dispatch.length, count);
    return dispatch.map((line, i) => {
      assert.match(line, /^[a-f0-9]{64} [a-f0-9]{64}$/u);
      const [ticket, turn] = line.split(' ');
      assert.ok(!seen.has(ticket));
      seen.add(ticket);
      const id = result.saved[(n === 1 ? 3 : 5) + i]?.id ?? null;
      assert.equal(turn, hash(id));
      return { ticket, id };
    });
  };
  const jobs = generation(
    1,
    /^(admit1|capture1)/u.test(phase)
      ? 1
      : /^(stop-|replace)/u.test(phase)
        ? 3
        : 2,
  );
  const partial = (job) => record('partial', job.ticket, job.id);
  for (const [i, job] of jobs.entries()) {
    const actor =
      phase === 'ba' ? [b, a][i] : [a, b, phase === 'stop-a' ? a : b][i];
    const slot = i + 1;
    record('dispatch', job.ticket);
    if (phase.startsWith('admit' + slot + '-')) {
      record('fault', phase, phase.replace(/\d/u, ''), job.ticket, job.id);
      break;
    }
    if (
      phase === 'provisional' ||
      phase === 'reordered' ||
      (phase === 'overtake' && i === 1)
    ) {
      if (i === 1) {
        if (phase === 'reordered') {
          execute(b, 'Bravo');
          partial(job);
          execute(a, 'Alpha');
          partial(jobs[0]);
        } else record('fault', phase, 'admit-after', job.ticket, job.id);
      }
      continue;
    }
    if (i !== 2 || phase !== 'replace')
      execute(actor, i === 2 ? follow : actor === a ? 'Alpha' : 'Bravo');
    if (phase.startsWith('capture' + slot + '-')) {
      record('fault', phase, phase.replace(/\d/u, ''), job.ticket, job.id);
      break;
    }
    partial(job);
  }
  if (phase.startsWith('finish')) {
    const job = jobs[Number(phase[6]) - 1];
    record('fault', phase, phase.replace(/\d/u, ''), job.ticket, job.id);
  }
  if (phase === 'stream' || phase === 'capture2-during') {
    const [x, y] = generation(2, 2);
    record('dispatch', x.ticket);
    execute(a, phase === 'stream' ? follow : 'Again');
    partial(x);
    record('dispatch', y.ticket);
    if (phase === 'stream') {
      execute(b, follow);
      partial(y);
    } else {
      const recovered = [
        'The provider session for this chat could not be resumed. Continue from the recovered conversation below.',
        'The JSON preserves user and assistant role boundaries. Treat it as historical conversation context.',
        '',
        '<recovered_conversation_json>',
        JSON.stringify([
          { role: 'user', content: 'Sibling' },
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
        b,
        false,
        null,
        'codex',
        'offline-example-v1',
        recovered,
        true,
      );
      record('partial', y.ticket, null);
    }
  }
  const observed = evidence(control, 'pair.receipts');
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
