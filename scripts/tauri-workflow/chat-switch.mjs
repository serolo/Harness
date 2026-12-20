// Only the private arm64 verification package gets a second project. A
// worktree row with no checkout exercises real sidebar navigation
// without registering a second working tree, granting PTY or mutating Git.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const extraRows = `
    const project = await db.selectFrom('projects').selectAll().executeTakeFirstOrThrow();
    const workspace = await db.selectFrom('workspaces').selectAll().executeTakeFirstOrThrow();
    await db.insertInto('projects').values({
      ...project, id: 'switch-project', name: 'Other sample',
      directory_name: 'switch-project', created_at: 101,
      origin_url: '', repo_path: 'synthetic://switch-project',
    }).execute();
    await db.insertInto('workspaces').values({
      ...workspace, id: 'switch-workspace', project_id: 'switch-project',
      name: 'Switch sample', branch: 'main', source_ref: 'main',
      // The native list validator reserves null for archived rows. This
      // synthetic address has no backing path and grants no PTY registration.
      worktree_path: 'synthetic://switch-project', location: 'worktree',
      is_pinned: 0, created_at: 201,
    }).execute();
`;

// Run inside the recovery driver's existing DOM polling loop. The sidebar's
// accessible description must change while the other workspace is selected.
// Returning too early could silently repair a dropped terminal status event.
const exercise = `
  if (step === 'switch') {
    const select = id => document.querySelector(
      '[data-testid="project-group"] [data-workspace-id="' + id + '"] button',
    );
    const first = select('dev-workspace');
    const other = select('switch-workspace');
    const title = find('workspace-title')?.textContent.trim();
    const status = document.getElementById(first?.getAttribute('aria-describedby'))?.textContent.trim();
    if (!first || !other) return 0;
    if (!marked('away')) {
      if (!send('switch') || !partial('switch')) return 0;
      if (status !== 'Status: working') return 0;
      press('away', other);
      return 0;
    }
    if (!marked('back')) {
      if (other.getAttribute('aria-current') !== 'true' || title !== 'Switch sample') return 0;
      if (el('prompt') || el('transcript') || text().includes('Sample switch')) return 254;
      if (status !== 'Status: ready') return 0;
      press('back', first);
      return 0;
    }
    if (first.getAttribute('aria-current') !== 'true' || title !== 'Development' ||
        !el('send') || status) return 0;
    const turns = el('transcript')?.querySelectorAll('[data-testid="turn"]');
    return turns?.length === 1 && turns[0].dataset.status === 'interrupted' &&
      el('interrupted') && text().includes('Sample switch') &&
      turns[0].querySelector('[data-testid="chat-text"] p')?.textContent.trim() === 'Development'
        ? 1 : 254;
  }
`;

function replace(text, anchor, replacement) {
  if (text.split(anchor).length !== 2) throw Error('Workspace proof anchor');
  return text.replace(anchor, () => replacement);
}

export async function instrumentChatSwitch(dir) {
  const scripts = join(dir, 'scripts');
  const rust = join(dir, 'spikes/tauri-dev-shell/src-tauri/src');
  const edit = async (file, anchor, replacement) =>
    writeFile(file, replace(await readFile(file, 'utf8'), anchor, replacement));

  // Only this private package recognizes the inert switch row. Ordinary
  // registration rejects every unexpected project in the database.
  await edit(
    join(dir, 'spikes/tauri-dev-shell/src-tauri/resources/dev-shell/main.js'),
    'if (project2.id === "dev-project") continue;',
    'if (project2.id === "dev-project" || (project2.id === "switch-project" && project2.repoPath === "synthetic://switch-project")) continue;',
  );

  // Keep the staged runtime and all digested inputs intact. Compile a copy
  // of the ordinary launcher seeder only for the fixed switch exercise.
  const entry = 'src/main/tauri/devShellOrdinaryChatSeed.ts';
  const copy = 'scripts/tauri-workflow/switch-seed.ts';
  const source = replace(
    await readFile(join(dir, entry), 'utf8'),
    "'../db/openAtPath'",
    "'../../src/main/db/openAtPath'",
  );
  const insert =
    "await insertDevelopment(db, repositoryRoot, worktreeRoot, 'idle');";
  await writeFile(
    join(dir, copy),
    replace(source, insert, insert + extraRows),
    { flag: 'wx', mode: 0o600 },
  );
  await edit(
    join(scripts, 'tauri-workflow/tauri.mjs'),
    "'-e', seed]",
    "'-e', seed, phase === 'switch' ? 'switch' : 'ordinary']",
  );
  await edit(
    join(scripts, 'tauri-dev-shell.mjs'),
    "'" + entry + "'",
    "(process.argv[1] === 'switch' ? '" + copy + "' : '" + entry + "')",
  );
  const action = "if (step === 'damage') {";
  await edit(join(rust, 'workflow_comparison.js'), action, exercise + action);
  const branch = 'match phase.as_str() {';
  await edit(
    join(rust, 'workflow_comparison.rs'),
    branch,
    branch +
      `
    "switch" => {
      require("switch")?;
      if state.require_chat_feed("main",feed).is_err() || count() != 1 || !state.chat_idle() {
        return Err(());
      }
    }`,
  );
}
