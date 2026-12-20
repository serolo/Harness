// Independent observer of a quiescent copy. Never load application code or
// let the storage validator under test define the expected workspace state.
const assert = require('node:assert/strict');
const { lstatSync, realpathSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { basename, dirname, join, resolve, sep } = require('node:path');

const maxFileBytes = 32 * 1024 * 1024;

const crashPhase = /^(add|remove|readd)-(before|after)$/;
function expected(phase, when) {
  assert.ok(when === 'exit' || (when === 'barrier' && crashPhase.test(phase)));
  const states = {
    'add-before': [],
    'add-after': [false],
    'remove-before': [false],
    'remove-after': [true],
    'readd-before': [true],
    'readd-after': [true, false],
    duplicate: [false, false],
    'settings-race': [true, false],
    'shutdown-picker': [],
    'shutdown-mutation': [],
    exhausted: [false],
    concurrent: [false],
    reload: [],
    history: [true],
    live: [false],
    grants: [],
    settings: [true, false],
  };
  assert.ok(Object.hasOwn(states, phase));
  return { phase, archived: states[phase] };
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

function checkRows(db, { phase, archived }, root) {
  assert.equal(db.pragma('quick_check', { simple: true }), 'ok');
  const rows = db
    .prepare('select * from projects order by created_at, id limit 4')
    .all();
  assert.equal(rows.length, archived.length + 1);
  const [seed, ...registered] = rows;
  assert.equal(seed.id, 'dev-project');
  assert.equal(seed.repo_path, join(root, 'repository'));
  assert.equal(seed.archived_at, null);
  assert.equal(new Set(rows.map((r) => r.directory_name)).size, rows.length);
  registered.forEach((project, i) => {
    assert.match(
      project.id,
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    assert.match(
      project.directory_name,
      /^onboarding-repository-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    assert.equal(
      project.repo_path,
      join(root, 'control', 'onboarding-repository'),
    );
    assert.equal(project.name, 'Onboarding Repository');
    assert.equal(project.default_branch, 'main');
    assert.equal(project.origin_url, '');
    assert.ok(
      Number.isSafeInteger(project.created_at) && project.created_at > 0,
    );
    if (archived[i])
      assert.ok(
        Number.isSafeInteger(project.archived_at) &&
          project.archived_at >= project.created_at,
      );
    else assert.equal(project.archived_at, null);
    if (i && phase !== 'duplicate')
      assert.ok(project.created_at >= registered[i - 1].archived_at);
  });
  if (phase === 'settings-race')
    assert.equal(
      db
        .prepare(
          "select 1 from project_settings where project_id != 'dev-project' limit 1",
        )
        .get(),
      undefined,
    );
  const workspaces = db
    .prepare('select * from workspaces order by created_at limit 3')
    .all();
  const extra = phase === 'live' || phase === 'history';
  assert.equal(workspaces.length, extra ? 2 : 1);
  assert.equal(workspaces[0].id, 'dev-workspace');
  assert.equal(workspaces[0].project_id, seed.id);
  assert.equal(workspaces[0].status, 'idle');
  assert.equal(
    workspaces[0].worktree_path,
    join(root, 'managed-worktrees', 'development'),
  );
  const turns = db
    .prepare('select id,workspace_id,idx,status from turns limit 2')
    .all();
  assert.equal(turns.length, extra ? 1 : 0);
  if (extra) {
    const child = workspaces[1];
    assert.equal(child.project_id, registered[0].id);
    assert.equal(child.name, 'Registration proof');
    assert.equal(child.status, phase === 'live' ? 'idle' : 'archived');
    assert.equal(child.archived_at, phase === 'live' ? null : child.created_at);
    assert.equal(turns[0].workspace_id, child.id);
    assert.equal(turns[0].idx, 1);
    assert.equal(turns[0].status, 'completed');
  }
  return { rows, workspaces, turns };
}
function verify() {
  assert.equal(process.argv.length, 6);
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
  assert.equal(basename(dirname(file)), when);
  assert.equal(basename(dirname(dirname(file))), 'control');
  const root = resolve(dirname(file), '../..');
  function read(path) {
    checkCopy(path);
    const db = new Database(path, {
      readonly: true,
      fileMustExist: true,
      timeout: 1000,
    });
    try {
      return checkRows(db, reference, root);
    } finally {
      db.close();
    }
  }
  const rows = read(file);
  if (when === 'exit' && crashPhase.test(phase))
    assert.deepEqual(rows, read(join(root, 'control/barrier/app.db')));
}

try {
  verify();
} catch {
  // Keep the child pipe content-free, including assertion failures.
  process.exitCode = 1;
}
