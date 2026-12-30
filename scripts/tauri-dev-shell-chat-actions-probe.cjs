// Launcher-only child running under the staged Node ABI after both generations
// exit. No row, label, session, or path is returned to the parent.
function verify() {
  const Database = require(process.argv[2]);
  const { isDeepStrictEqual: equal } = require('node:util');
  const read = (file) => {
    const db = new Database(file, { readonly: true, fileMustExist: true });
    try {
      return {
        tabs: db
          .prepare('SELECT * FROM chat_contexts ORDER BY workspace_id,position')
          .all(),
        turns: db.prepare('SELECT * FROM turns ORDER BY idx').all(),
        events: db.prepare('SELECT * FROM events ORDER BY id').all(),
        workspaces: db.prepare('SELECT * FROM workspaces ORDER BY id').all(),
      };
    } finally {
      db.close();
    }
  };
  const before = read(process.argv[3]);
  const actual = read(process.argv[4]);
  const phase = process.argv[5];
  const detached = phase.startsWith('workspace-');
  const fork = phase !== 'fork-before';
  const primary = 'dev-workspace';
  if (
    before.turns.length !== 3 ||
    before.tabs.length !== 2 ||
    before.events.length !== 7
  )
    return false;
  before.workspaces.find((w) => w.id === primary).status = 'idle';
  const delivery = before.turns[1];
  const research = before.turns[2];
  research.status = 'interrupted';
  research.ended_at = research.started_at + 1;
  if (detached) {
    delivery.context_id = null;
    before.tabs.pop();
  }
  const stamp = actual.turns[1].reverted_at;
  if (phase === 'context-after' || phase === 'workspace-after') {
    if (!Number.isSafeInteger(stamp) || stamp < delivery.ended_at) return false;
    for (const t of before.turns)
      if (detached || t === delivery) t.reverted_at = stamp;
  }
  const added = (tab, workspace_id, position, label, seeded) => {
    if (!tab || !Number.isSafeInteger(tab.created_at) || tab.created_at <= 0)
      throw new Error();
    return {
      id: tab.id,
      workspace_id,
      position,
      label,
      created_at: tab.created_at,
      fork_session: seeded ? 1 : 0,
      initial_session_id: seeded ? delivery.session_id : null,
      initial_harness: seeded ? delivery.harness : null,
      initial_model: seeded ? delivery.model : null,
    };
  };
  before.tabs.unshift(added(actual.tabs[0], 'dev-empty', 0, 'Untitled', false));
  if (fork)
    before.tabs.push(
      added(actual.tabs.at(-1), primary, 2, 'Forked chat', true),
    );
  return equal(before, actual);
}
try {
  if (!verify()) process.exitCode = 1;
} catch {
  process.exitCode = 1;
}
