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
const child = ['Forked chat', 2, true];
const example = ['Show an offline fork example.', 'completed', 4, 1, true];
const follow =
  'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
const digest = (value) => createHash('sha256').update(value).digest('hex');
const marker = (id) => 'offline48-' + digest('harness/offline48/' + id);
const spent = ['Forked chat', 2];
const q = 'Branch',
  draft = 'Keep draft';
const own = (id) => 'child49-' + digest('harness/offline49/' + id);
const crashes = [
  'child-before-claim',
  'child-during-claim',
  'child-after-claim',
  'before',
  'child-admitted',
  'child-during-capture',
  'child-captured',
  'delta',
  'terminal',
];
function expected(phase, when) {
  const exit = when === 'exit';
  assert.ok(exit || (when === 'barrier' && crashes.includes(phase)));
  const rows = (tail = [], tab = spent, status = 'idle') => ({
    tabs: [initial, parent, tab],
    turns: [example, ...tail],
    status,
    groups: [],
  });
  const normal = ['New', 'completed', 4, 2];
  const interrupted = [q, 'interrupted', 1, 2, 'own'];
  const reply = [follow, 'completed', 4, 2, 'own'];
  const next = [draft, 'completed', 4, 2, 'own'];
  switch (phase) {
    case 'wrong':
    case 'cancel-before':
    case 'child-before-claim':
    case 'child-during-claim':
      return rows([], child);
    case 'lost':
    case 'before':
    case 'cancel-after':
      return rows();
    case 'child-after-claim':
      return rows(exit ? [normal] : []);
    case 'child-admitted':
    case 'child-during-capture':
    case 'child-captured':
    case 'delta':
      return rows(
        [
          [
            q,
            exit ? 'interrupted' : 'streaming',
            Number(phase === 'delta'),
            2,
            ['delta', 'child-captured'].includes(phase) ? 'own' : 'missing',
          ],
        ],
        spent,
        exit ? 'idle' : 'working',
      );
    case 'ack':
    case 'terminal':
      return rows(
        [[q, 'completed', 4, 2, 'own']],
        spent,
        exit ? 'idle' : 'needs_attention',
      );
    case 'missing':
    case 'echo':
      return rows(
        [interrupted, reply, next].map((t) => [...t.slice(0, 4), 'missing']),
      );
    case 'failure':
      return rows([[q, 'error', 0, 2, 'missing']]);
    case 'shutdown':
      return rows([interrupted], spent, 'needs_attention');
    case 'close':
      return {
        ...rows([[q, 'interrupted', 1, null, 'detached']]),
        tabs: [initial, parent],
      };
    case 'exercise':
      return {
        tabs: [
          initial,
          parent,
          ['Named', 2],
          ['Forked chat', 3],
          ...[4, 5, 6, 7].map((i) => ['Untitled', i]),
        ],
        turns: [
          example,
          interrupted,
          [follow, 'interrupted', 1, 2, 'own'],
          reply,
          next,
          ['Sibling', 'completed', 4, 3, 'own'],
          ['After', 'completed', 4, 3, 'own'],
          ['New', 'completed', 4, 3],
        ],
        groups: [[0], [5, 6], [1, 2, 3, 4, 7]],
        status: 'idle',
      };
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
  const count = turns.reduce(
    (total, row) => total + 1 + row[2] + Number(row[1] === 'error'),
    0,
  );
  const events = db
    .prepare('select * from events order by ts,id limit ?')
    .all(count + 1);

  assert.equal(events.length, count);
  stage = 13;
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
      session_id:
        seeded === true
          ? marker(turn.id)
          : seeded === 'own'
            ? own(tabs[position].id)
            : seeded === 'detached'
              ? turn.session_id
              : null,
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
    if (seeded === 'detached')
      assert.match(turn.session_id, /^child49-[0-9a-f]{64}$/u);
    if (seeded === true) assert.equal(turn.started_at, turn.ended_at);
    assert.equal(events[offset].ts, turn.started_at);
    const payloads = [
      { kind: 'user_message', text },
      ...fragments.slice(0, length).map((delta) => ({ kind: 'text', delta })),
    ];
    if (state === 'error')
      payloads.push({ kind: 'error', message: 'Offline reply timed out.' });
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
  stage = 14;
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
  stage = 15;
  const receipts = process.argv[6];
  assert.equal(receipts, join(dirname(dirname(file)), 'child.receipts'));
  const st = lstatSync(receipts, { throwIfNoEntry: false });
  if (st)
    assert.ok(
      st.isFile() &&
        st.uid === process.getuid() &&
        !(st.mode & 0o077) &&
        st.size <= 8192 &&
        st.nlink === 1,
    );
  const lines = st ? readFileSync(receipts, 'utf8').split('\n') : [];
  if (st) assert.equal(lines.pop(), '');
  stage = 16;
  checkReceipts(phase, observed, lines);
  stage = 17;
  assert.equal(
    process.argv.length,
    when === 'exit' && crashes.includes(phase) ? 8 : 7,
  );
  const barrier = process.argv[7];
  if (barrier !== undefined) {
    assert.equal(when, 'exit');
    assert.equal(barrier, join(dirname(dirname(file)), 'barrier', 'app.db'));
    const before = inspect(barrier, expected(phase, 'barrier'));
    if (phase === 'child-after-claim') {
      observed.saved.pop();
      observed.events = observed.events.filter(
        (e) => e.turn_id === observed.saved[0].id,
      );
    }
    if (before.saved[1]?.status === 'streaming') {
      before.saved[1].status = 'interrupted';
      before.saved[1].ended_at = observed.saved[1].ended_at;
    }
    stage = 18;
    assert.deepEqual(observed, before);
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

// Match authenticated dispatch and real execution to the independently
// recovered rows. Include request owner, exact latest turn and original
// provider metadata. A replacement cannot consume a second seed.
function checkReceipts(phase, { tabs, saved, events }, lines) {
  const expected = [];
  const record = (name, ...values) =>
    expected.push(
      name + (values.length ? ' ' + digest(JSON.stringify(values)) : ''),
    );
  const source = saved[0];
  const branch = marker(source.id);
  const owner = phase === 'close' ? saved[1].session_id : own(tabs[2].id);
  const origins = tabs.slice(0, 4);
  if (phase === 'close') {
    origins.push({
      id: owner,
      workspace_id: workspace,
      label: spent[0],
      position: 2,
      initial_session_id: null,
      initial_harness: null,
      initial_model: null,
      fork_session: 0,
    });
  }
  for (const i of [2, 3]) {
    if (!origins[i]) continue;
    origins[i] = {
      ...origins[i],
      label: spent[0],
      initial_session_id: branch,
      initial_harness: 'codex',
      initial_model: 'offline-example-v1',
      fork_session: 1,
    };
    record(
      'fork',
      // Canonical columns avoid relying on migration-specific property order.
      origins
        .slice(0, i + 1)
        .map((t) => [
          t.id,
          t.workspace_id,
          t.label,
          t.position,
          t.initial_session_id,
          t.initial_harness,
          t.initial_model,
          t.fork_session,
          t.created_at ?? null,
        ]),
      [{ ...source, reverted_at: null }],
      events.filter((e) => e.turn_id === source.id),
    );
    if (i === 2 && phase === 'exercise')
      origins[i] = { ...origins[i], label: 'Named' };
  }
  const input = (session, text, first = false, recovered = false) =>
    record(
      'execute',
      first,
      session,
      'codex',
      'offline-example-v1',
      text,
      recovered,
    );
  const begin = (handle, text) => {
    record('request', handle, 'first', source.id, null, text);
    record('child-before-claim');
    record('claim');
    record('child-during-claim');
    record('child-after-claim');
    record('before');
    record('child-admitted');
    input(branch, text, true);
  };
  const finish = () => {
    if (!['echo', 'missing', 'failure'].includes(phase)) {
      record('child-during-capture');
      record('child-captured');
    }
    if (phase !== 'failure') record('delta');
    if (phase !== 'shutdown') record('terminal');
  };
  const prompt = (text, includeReply) =>
    [
      'The provider session for this chat could not be resumed. Continue from the recovered conversation below.',
      'The JSON preserves user and assistant role boundaries. Treat it as historical conversation context.',
      '',
      '<recovered_conversation_json>',
      JSON.stringify([
        { role: 'user', content: q },
        { role: 'assistant', content: 'Development ' },
        ...(includeReply
          ? [
              { role: 'user', content: follow },
              { role: 'assistant', content: fragments.join('') },
            ]
          : []),
      ]),
      '</recovered_conversation_json>',
      '',
      'Current user message:',
      text,
    ].join('\n');
  const later = (handle, n, text) => {
    record(
      'request',
      handle,
      text === follow ? 'resume' : 'send',
      null,
      saved[n].id,
      text,
    );
    record('before');
    record('child-admitted');
    if (phase === 'missing' || phase === 'echo')
      input(null, prompt(text, n === 2), false, true);
    else input(handle, text);
    finish();
  };
  const fresh = (handle) => {
    record('request', handle, 'ordinary', null, null, 'New');
    record('before');
    record('started');
    record('delta');
    record('terminal');
  };
  if (phase !== 'wrong') {
    begin(owner, q);
    finish();
    const cut =
      {
        'cancel-before': 'child-during-claim',
        'cancel-after': 'child-after-claim',
        lost: 'child-after-claim',
      }[phase] ?? phase;
    if (crashes.includes(cut)) {
      assert.ok(expected.includes(cut));
      expected.splice(expected.indexOf(cut) + 1);
    }
    if (phase.startsWith('cancel-')) record('retired');
    // Both snapshots are inspected after shutdown against the same
    // launch-wide journal, including the explicit fresh Send after recovery.
    if (phase === 'child-after-claim') fresh(owner);
    if (phase === 'exercise') {
      later(owner, 1, follow);
      later(owner, 2, follow);
      later(owner, 3, draft);
      const sibling = own(tabs[3].id);
      begin(sibling, 'Sibling');
      finish();
      later(sibling, 5, 'After');
      fresh(sibling);
    }
    if (phase === 'missing' || phase === 'echo') {
      later(owner, 1, follow);
      later(owner, 2, draft);
    }
  }
  const mismatch = expected.findIndex((line, i) => line !== lines[i]);
  stage = mismatch < 0 ? 19 : 20 + Math.min(mismatch, 79);
  assert.deepEqual(lines, expected);
}

try {
  verify();
} catch {
  process.exitCode = process.argv[2]?.includes('/resources/dev-shell/')
    ? stage
    : 1;
}
