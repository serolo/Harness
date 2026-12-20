// Independent observer of a quiescent copy. Never load application code or
// let the storage validator under test define the expected workspace state.
const assert = require('node:assert/strict');
const { lstatSync, realpathSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { basename, dirname, join, resolve, sep } = require('node:path');

const maxFileBytes = 32 * 1024 * 1024;
const crashPhase = /^(create|archive|restore)-(before|after)$/;
function expected(phase, when) {
  assert.ok(when === 'barrier' || when === 'exit');
  if (!crashPhase.test(phase)) {
    assert.equal(when, 'exit');
    assert.ok(
      [
        'lifecycle',
        'dirty',
        'stale',
        'detached',
        'registration',
        'race',
        'restore-race',
        'busy',
        'reload',
        'hidden',
        'missing',
        'duplicate',
        'cancel',
      ].includes(phase),
    );
  }
  return ['create-before', 'hidden', 'cancel', 'reload', 'busy'].includes(phase)
    ? null
    : ['archive-after', 'restore-before'].includes(phase)
      ? 'archived'
      : 'idle';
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

function checkRows(db, status, root) {
  assert.equal(db.pragma('quick_check', { simple: true }), 'ok');
  const projects = db
    .prepare('select id,repo_path from projects limit 2')
    .all();
  assert.equal(projects.length, 1);
  assert.equal(projects[0].id, 'dev-project');
  assert.equal(projects[0].repo_path, join(root, 'repository'));
  const rows = db
    .prepare('select * from workspaces order by created_at limit 3')
    .all();
  assert.equal(rows.length, status === null ? 1 : 2);
  assert.equal(rows[0].id, 'dev-workspace');
  assert.equal(rows[0].location, 'worktree');
  assert.equal(rows[0].branch, 'feature/tauri-dev-shell');
  assert.equal(rows[0].status, 'idle');
  assert.equal(
    rows[0].worktree_path,
    join(root, 'managed-worktrees', 'development'),
  );
  if (status === null) return rows;
  const row = rows[1];
  assert.match(
    row.id,
    /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  assert.equal(row.project_id, 'dev-project');
  assert.equal(row.location, 'project');
  assert.equal(row.name, 'Project sample');
  assert.equal(row.branch, 'main');
  assert.equal(row.base_branch, 'main');
  assert.equal(row.worktree_path, projects[0].repo_path);
  assert.notEqual(row.worktree_path, rows[0].worktree_path);
  assert.equal(row.status, status);
  assert.equal(row.source_kind, 'branch');
  assert.equal(row.source_ref, null);
  assert.equal(row.pr_number, null);
  if (status === 'archived') assert.ok(row.archived_at >= row.created_at);
  else assert.equal(row.archived_at, null);
  return rows;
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
