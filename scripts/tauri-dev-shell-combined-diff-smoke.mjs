// Native proof only. Instrument a fresh private copy, including the launcher.
// There is no case selector in the application, its renderer or its environment.
import { execFileSync } from 'node:child_process';
import { constants } from 'node:fs';
import {
  copyFile,
  lstat,
  mkdir,
  open,
  readFile,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { withPrivateWorkflow } from './tauri-dev-shell-offline-github-smoke.mjs';
import {
  createDevShellStagePlan,
  nativeHostTarget,
} from './tauri-dev-shell-stage.mjs';

const isolated = [
  'staged',
  'unstaged',
  'partial',
  'overlap',
  'canceled',
  'disjoint',
  'deleted',
  'renamed',
  'renamed-edit',
  'added',
  'untracked',
  'empty',
  'binary',
  'invalid',
];
export const combinedPhases = Object.freeze([
  'clean',
  'changed',
  ...isolated,
  'list-crash',
  'preview-crash',
  'refresh-crash',
  'idle-crash',
  'reload',
  'checkout',
  'ab',
  'ba',
]);
const check = (ok, kind = 'receipt') => {
  if (!ok) throw Error('combined-proof-' + kind);
};
function replace(source, key, value) {
  check(source.split(key).length === 2, 'anchor');
  return source.replace(key, () => value);
}
const read = (path) => readFile(path, 'utf8');
const edit = async (path, fn) => writeFile(path, fn(await read(path)));
const peer = (phase) => phase === 'ab' || phase === 'ba';
export function recipeFor(phase) {
  check(combinedPhases.includes(phase), 'case');
  if (phase === 'list-crash') return 'partial';
  return isolated.includes(phase) ? phase : null;
}

// Snapshots are captured after bootstrap, after the last review and at exit.
// The staged Node binary opens copies only. Include schema, sequences and every
// table, while allowing WAL checkpoints to change the physical representation.
function compareCopies() {
  const Database = process
    .getBuiltinModule('module')
    .createRequire(process.cwd() + '/proof.cjs')(process.argv[1]);
  const digest = (path) => {
    const db = new Database(path, { readonly: true, fileMustExist: true });
    try {
      const hash = process.getBuiltinModule('crypto').createHash('sha256');
      if (db.pragma('quick_check', { simple: true }) !== 'ok') throw Error();
      db.defaultSafeIntegers();
      const rows = (sql) => {
        for (const row of db.prepare(sql).raw().iterate())
          hash.update(
            JSON.stringify(row, (_, v) =>
              typeof v === 'bigint' ? { integer: String(v) } : v,
            ) + '\n',
          );
      };
      rows('SELECT * FROM sqlite_schema ORDER BY type,name');
      const tables = db
        .prepare(
          "SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name",
        )
        .pluck()
        .all();
      if (!tables.includes('workspaces') || !tables.includes('turns'))
        throw Error();
      for (const table of tables) {
        if (!/^[a-zA-Z0-9_]+$/u.test(table)) throw Error();
        hash.update(table);
        rows('SELECT * FROM "' + table + '"');
      }
      return hash.digest('hex');
    } finally {
      db.close();
    }
  };
  if (new Set(process.argv.slice(2).map(digest)).size !== 1) throw Error();
}

// Each letter is one actual Node dispatch. Upper case denotes generation two.
// Binary paths have no approved witness, so no file call may reach the child.
function expectedDispatches(phase) {
  switch (phase) {
    case 'clean':
    case 'canceled':
    case 'binary':
    case 'invalid':
      return 'l';
    case 'disjoint':
      return 'lff';
    case 'checkout':
      return 'l';
    case 'list-crash':
      return 'lLF';
    case 'preview-crash':
    case 'idle-crash':
      return 'lfLF';
    case 'refresh-crash':
      return 'lflLF';
    case 'changed':
    case 'reload':
      return 'lfflf';
    case 'ab':
    case 'ba':
      return 'lflf';
    default:
      return 'lf';
  }
}
export async function inspectCombined(paths, phase) {
  check(combinedPhases.includes(phase));
  const log = join(paths.controlRoot, 'combined.receipts');
  const st = await lstat(log);
  check(
    st.isFile() &&
      st.uid === process.getuid() &&
      st.nlink === 1 &&
      st.size < 1024,
  );
  const records = (await read(log)).trimEnd().split('\n');
  const expected = expectedDispatches(phase);
  check(records.length === expected.length);
  let previous = 0,
    listing = 0,
    owner;
  for (const [i, line] of records.entries()) {
    const fields = JSON.parse(line);
    check(Array.isArray(fields) && fields.length === 4);
    const [code, feed, seq, list] = fields;
    check(
      code === expected[i] &&
        Number.isSafeInteger(seq) &&
        seq > previous &&
        Number.isSafeInteger(feed) &&
        feed > 0,
    );
    if (code.toLowerCase() === 'l') {
      check(list === null);
      if (i === 0 && peer(phase)) check(seq === 1);
      if (i > 0 && !phase.endsWith('-crash'))
        check(phase === 'reload' ? owner !== feed : owner === feed);
      listing = seq;
      owner = feed;
    } else check(owner === feed && listing === list);
    previous = seq;
  }
  if (peer(phase)) return;
  const plan = createDevShellStagePlan({ target: nativeHostTarget() });
  const copy = join(paths.controlRoot, 'combined-exit');
  await mkdir(copy, { mode: 0o700 });
  for (const name of ['app.db', 'app.db-wal']) {
    const path = join(paths.runtimeProfileRoot, name);
    const info = await lstat(path).catch((error) => {
      if (name === 'app.db-wal' && error.code === 'ENOENT') return null;
      throw error;
    });
    if (!info) continue;
    check(
      info.isFile() &&
        info.nlink === 1 &&
        info.uid === process.getuid() &&
        info.size < 32 * 1024 * 1024,
      'snapshot',
    );
    await copyFile(path, join(copy, name), constants.COPYFILE_EXCL);
  }
  try {
    execFileSync(
      plan.externalBinaryTarget,
      [
        '-e',
        '(' + compareCopies.toString() + ')()',
        join(plan.resourceTarget, 'node_modules/better-sqlite3'),
        ...['combined-before', 'combined-after', 'combined-exit'].map((name) =>
          join(paths.controlRoot, name, 'app.db'),
        ),
      ],
      {
        timeout: 10000,
        stdio: 'ignore',
        env: { PATH: '/usr/bin:/bin', TMPDIR: tmpdir() },
      },
    );
  } catch {
    throw Error('combined-proof-snapshot');
  }
}

// The checkout case changes only the linked directory's permissions through
// an existing descriptor. Bind the coordinator's descriptor before launch,
// restore after process exit and account for the one unavoidable ctime change.
export async function observeCheckout(prepared) {
  const dir = await open(
    prepared.paths.worktreeRoot,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
  );
  const before = await dir.stat();
  const verify = prepared.verify;
  prepared.verify = async () => {
    try {
      const now = await dir.stat();
      check(
        now.uid === process.getuid() &&
          now.ino === before.ino &&
          now.dev === before.dev &&
          (before.mode & 0o200) !== 0 &&
          (now.mode & 0o7777) === 0o500,
        'checkout',
      );
      await dir.chmod(before.mode & 0o777);
      await verify();
    } finally {
      await dir.close();
    }
  };
}

// Executed in the private seed worker, inside the existing offline sandbox.
// Use one initial commit. Never reset a ref or leave a second branch history.
async function writeLayer(root, from, to) {
  const { writeFile, unlink } = await import('node:fs/promises');
  for (const path of Object.keys(from))
    if (!Object.hasOwn(to, path)) await unlink(join(root, path));
  for (const [path, bytes] of Object.entries(to))
    await writeFile(join(root, path), bytes, { mode: 0o600 });
}
async function instrumentLauncher(scripts) {
  await edit(join(scripts, 'tauri-dev-shell.mjs'), (s) => {
    s = replace(
      s,
      'export async function createSyntheticFixture({',
      'export async function createSyntheticFixture({ combinedRecipe,',
    );
    s = replace(
      s,
      'async function createGitFixture(repositoryRoot, worktreeRoot, branch, options) {',
      writeLayer.toString() +
        '\nasync function createGitFixture(repositoryRoot, worktreeRoot, branch, options, shape) {',
    );
    const add = "await git(['-C', repositoryRoot, 'add', 'README.md']);";
    s = replace(
      s,
      add,
      `if(shape){
     await writeLayer(repositoryRoot,{},shape.head);
     await git(['-C',repositoryRoot,'add','.']);
   } else ${add}`,
    );
    const anchor =
      '    worktreeRoot,\n  ]);\n}\n\nfunction registrationGitEnvironment';
    s = replace(
      s,
      anchor,
      `    worktreeRoot,
   ]);
   if(shape){
     await writeLayer(worktreeRoot,shape.head,shape.index);
     await git(['-C',worktreeRoot,'add','-A']);
     await writeLayer(worktreeRoot,shape.index,shape.tree);
   }
 }
 function registrationGitEnvironment`,
    );
    const options = "            killSignal: 'SIGKILL',\n          },\n    );";
    return replace(
      s,
      options,
      `            killSignal: 'SIGKILL',
          },
          combinedRecipe ? (await import('./tauri-dev-shell-combined-diff.mjs')).isolatedShape(combinedRecipe) : undefined,
    );`,
    );
  });
  await edit(join(scripts, 'tauri-dev-shell-workspace-review.mjs'), (s) => {
    s = replace(
      s,
      'function workspaceReviewSeal(sessionRoot)',
      'function workspaceReviewSeal(sessionRoot, fault)',
    );
    return replace(
      s,
      'return digest(JSON.stringify(capture(sessionRoot).manifest));',
      `const manifest=capture(sessionRoot).manifest;
   if(fault)manifest.find(([name])=>name===tree)[1][4]=0;
   return digest(JSON.stringify(manifest));`,
    );
  });
  await edit(join(scripts, 'tauri-workflow/tauri.mjs'), (s) => {
    const start = 'const paths = devShellFixturePaths(sessionRoot);';
    s = replace(
      s,
      start,
      `console.log('T56-launch:prepare');
    const {recipeFor}=await import('../tauri-dev-shell-combined-diff-smoke.mjs');
    const recipe=recipeFor(phase);
    const {prepareCombinedReview,combinedReviewSeal}=await import('../tauri-dev-shell-workspace-review.mjs');
    const shape=recipe?(await import('../tauri-dev-shell-combined-diff.mjs')).isolatedShape(recipe):null;
    if(!recipe && phase!=='clean')fixture='changed';
    ${start}`,
    );
    s = replace(
      s,
      "'-e', seed]",
      `'-e', seed.replace('ordinaryReview:true','ordinaryReview:true,combinedRecipe:'+JSON.stringify(recipe))]`,
    );
    s = replace(
      s,
      'workspaceReviewSeal(sessionRoot),',
      "recipe?combinedReviewSeal(sessionRoot,recipe):workspaceReviewSeal(sessionRoot,phase==='checkout'),",
    );
    s = replace(
      s,
      'const grant = await prepareWorkspaceReview(sessionRoot);',
      'const grant = recipe?await prepareCombinedReview(sessionRoot,recipe):await prepareWorkspaceReview(sessionRoot);',
    );
    s = replace(
      s,
      "(await git('status', '--porcelain')) ===",
      "shapeStatus && (shape ? (await git('status','--porcelain','-z'))===shape.status : (await git('status', '--porcelain')) ===",
    );
    s = replace(
      s,
      "? ' M README.md\\n' : '') &&",
      "? ' M README.md\\n' : '')) &&",
    );
    // The primary and linked indexes deliberately differ in the rich cases.
    // Check every path and blob on both sides instead of assuming equality.
    const expected =
      "const expected = '# Disposable Tauri development workspace\\n';";
    s = replace(
      s,
      expected,
      `${expected}
    const shapeStatus=!shape||await (async()=>{
      for (const [base,layer] of [[['-C',repositoryRoot],shape.head],[[],shape.index]]){
        if(await git(...base,'ls-files','-z')!==Object.keys(layer).sort().join('\\0')+'\\0')return false;
        for(const [name,value] of Object.entries(layer)){
          if(await git(...base,'show',':'+name)!==value)return false;
        }
      }
      return true;
    })();`,
    );
    s = replace(
      s,
      "(await git('ls-files', '--stage')) ===",
      "(shape?shapeStatus:(await git('ls-files', '--stage')) ===",
    );
    s = replace(
      s,
      "(await git('-C', repositoryRoot, 'ls-files', '--stage')),",
      "(await git('-C', repositoryRoot, 'ls-files', '--stage'))),",
    );
    const control =
      "await writeFile(join(prepared.paths.controlRoot,'fork-first-pair.phase'),phase,{flag:'wx',mode:0o600});";
    s = replace(
      s,
      control,
      control +
        `
      if(phase==='checkout')await (await import('../tauri-dev-shell-combined-diff-smoke.mjs')).observeCheckout(prepared);`,
    );
    const inspect =
      "if(ran && graceful)await (await import('../tauri-dev-shell-ordinary-fork-first-pair-smoke.mjs')).inspectForkFirst(prepared.paths,phase);";
    s = replace(
      s,
      inspect,
      `if(ran && graceful){
      console.log('T56-launch:receipts');
      await (await import('../tauri-dev-shell-combined-diff-smoke.mjs')).inspectCombined(prepared.paths,phase);
      if(phase==='ab'||phase==='ba')await (await import('../tauri-dev-shell-ordinary-fork-first-pair-smoke.mjs')).inspectForkFirst(prepared.paths,phase);
    }`,
    );
    // These fixed milestones carry no arguments, paths or child output.
    for (const [anchor, name] of [
      ["const readme = join(worktreeRoot, 'README.md');", 'seed'],
      ['const agentPins = offlineAgentPins(sessionRoot);', 'snapshot'],
      [
        'const git = (...args) => observeWorkspaceGit(sessionRoot, args);',
        'grant',
      ],
      [control, 'verified'],
      ['await pipe.ask(frame);', 'handshake'],
      ['await assertNoSessionProcesses(sessionRoot);', 'shutdown'],
    ])
      s = replace(s, anchor, `console.log('T56-launch:${name}');\n${anchor}`);
    return replace(
      s,
      'bytes += data.length;',
      `bytes += data.length;
    for(const m of data.toString().matchAll(/T55-combined:[a-z-]+:[a-z-]+:[0-9]{1,3}(?::[0-9]{1,3})?/g))console.log(m[0].replace('T55-', 'T56-'));`,
    );
  });
}

// This hook observes actual frames after routing and before execution. Never
// fabricate response data or ask the renderer to issue privileged commands.
function combinedObserver(profile, generation) {
  const fs = process.getBuiltinModule('fs');
  const control = profile + '/../control/';
  const phase = fs.readFileSync(control + 'fork-first-pair.phase', 'utf8');
  let lists = 0,
    files = 0;
  return async ({ route, request }) => {
    const list = route === 'diff:query';
    const nth = list ? ++lists : ++files;
    const code = list ? 'l' : 'f';
    fs.appendFileSync(
      control + 'combined.receipts',
      JSON.stringify([
        generation === 1 ? code : code.toUpperCase(),
        request.feed,
        request.ticket,
        request.list ?? null,
      ]) + '\n',
      { mode: 0o600 },
    );
    if (generation !== 1) return;
    if (
      (phase === 'list-crash' && list) ||
      (phase === 'preview-crash' && !list) ||
      (phase === 'refresh-crash' && list && nth === 2)
    )
      process.exit(89);
    const held =
      (list && nth === 2 && (phase === 'ab' || phase === 'ba')) ||
      (!list && nth === 2 && (phase === 'changed' || phase === 'reload'));
    if (!held) return;
    fs.writeFileSync(control + 'combined-held', '', {
      flag: 'wx',
      mode: 0o600,
    });
    const deadline = Date.now() + 10000;
    while (!fs.existsSync(control + 'combined-release')) {
      if (Date.now() > deadline) process.exit(90);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
}

export async function instrument(dir) {
  const scripts = join(dir, 'scripts');
  const tools = join(scripts, 'tauri-workflow');
  const files = join(dir, 'spikes/tauri-dev-shell/src-tauri');
  const source = join(files, 'src');
  // Keep T55's existing workflow, both job barriers, immutable claim trace,
  // SQLite verifier and authenticated admission. Extend only the scratch copy.
  const first = join(
    scripts,
    'tauri-dev-shell-ordinary-fork-first-pair-smoke.mjs',
  );
  await edit(first, (s) => {
    // Importing the T55 CLI eagerly would cache its original coordinator
    // before instrument() adds phase admission and post-exit inspections.
    const workflow =
      "import { withPrivateWorkflow } from './tauri-dev-shell-offline-github-smoke.mjs';";
    s = replace(s, workflow, '');
    const main = 'await withPrivateWorkflow(instrument,';
    s = replace(
      s,
      main,
      "const {withPrivateWorkflow}=await import('./tauri-dev-shell-offline-github-smoke.mjs');\n" +
        main,
    );
    return replace(
      s,
      'async function instrument(dir) {',
      'export async function instrument(dir) {',
    );
  });
  await (await import(pathToFileURL(first).href)).instrument(dir);
  await instrumentLauncher(scripts);
  const coordinator = await import(
    pathToFileURL(join(tools, 'tauri.mjs')).href
  );
  check(coordinator.openTauri.length === 3, 'coordinator');
  await edit(join(files, 'resources/dev-shell/main.js'), (s) => {
    const init = 'workspaceReview = new DevShellWorkspaceReview(';
    s = replace(
      s,
      init,
      `globalThis.observeCombined=(${combinedObserver.toString()})(bootstrap.runtimeProfileRoot,bootstrap.generation);
   ${init}`,
    );
    const request = 'if (combinedRoutes.has(envelope.route)) {';
    return replace(
      s,
      request,
      request + ' await globalThis.observeCombined(envelope);',
    );
  });
  const js = await read(join(tools, 'combined-diff.js'));
  const rust = await read(join(tools, 'combined-diff.rs'));
  const entry = "  if (step.startsWith('folder-')) {";
  await edit(join(source, 'workflow_comparison.js'), (s) => {
    s = replace(
      s,
      'function _workflowComparison(step) {',
      'function _workflowComparison(step, diagnose = false) {',
    );
    // Retain only the first failure category in this document. Hidden polls
    // cannot conceal a failure observed between two visible actions.
    const hidden = 'if (document.hidden) return 250;';
    s = replace(
      s,
      hidden,
      `const failure = Symbol.for('combined-proof-error');
    if(!Object.hasOwn(document,failure)){
      let code=0;
      Object.defineProperty(document,failure,{get:()=>code});
      for(const [type,category] of [['error',240],['unhandledrejection',241],['securitypolicyviolation',242]])
        window.addEventListener(type,()=>{code ||= category;});
    }
    if(document[failure])return document[failure];
    ${hidden}`,
    );
    return replace(
      s,
      entry,
      js +
        '\n  if(step.startsWith("combined:"))return _combinedDiff(step,{seen,selected,byId,click,pressed,enabled,button,query,text,rendered},diagnose);\n' +
        entry,
    );
  });
  await edit(join(source, 'workflow_comparison.rs'), (s) => {
    // As in T55, remember the last visible predicate without another eval or
    // deadline extension. Only the numeric enum is logged at timeout.
    s = replace(
      s,
      'format!("({driver})({step:?})")',
      'format!("({driver})({step:?},true)")',
    );
    const pending = 'Ok(Some(100..=117)) if completion => {}';
    s = replace(
      s,
      pending,
      pending +
        `
       Ok(Some(code @ 120..=144)) if step.starts_with("combined:") => {
         focused=false;
         observed.predicate=code;
       }`,
    );
    const timeout = 'eprintln!("T55-{step}:252");';
    s = replace(
      s,
      timeout,
      `if step.starts_with("combined:"){
       eprintln!("T55-{step}:252:{}",observed.predicate);
    }else{${timeout}}`,
    );
    const reload = '|| step.starts_with("proof:reloaded:")';
    s = replace(
      s,
      reload,
      reload + ' || step.starts_with("combined:reloaded:")',
    );
    const pair = 'first_snapshot(&root, "live")?;';
    s = replace(
      s,
      pair,
      pair +
        `
    if matches!(phase.as_str(),"ab"|"ba"){
      combined_review(app,state,token,&phase)?;
      if count()!=3||state.chat_idle(){return Err(());}
      verify(owner,&order,&phase,true,false)?;
    }`,
    );
    return (
      replace(
        s,
        'let restarts=ordinary_fork_first(app,state,token)?;',
        `
      let phase=fs::read_to_string(token.root()?.join("control/fork-first-pair.phase")).map_err(|_|())?;
      let restarts=if matches!(phase.as_str(),"ab"|"ba"){
         ordinary_fork_first(app,state,token)?
      }else{
         combined_review(app,state,token,&phase)?
      };`,
      ) +
      '\n' +
      rust
    );
  });
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  let step = 'build';
  try {
    check(
      combinedPhases.length === 24 && new Set(combinedPhases).size === 24,
      'coverage',
    );
    await withPrivateWorkflow(instrument, async (_dir, openTauri, signal) => {
      const completed = [];
      for (const phase of combinedPhases) {
        step = phase;
        console.log('Checking combined review ' + phase);
        const session = await openTauri(
          'clean',
          AbortSignal.any([signal, AbortSignal.timeout(120000)]),
          phase,
        );
        try {
          const rows = await session.run();
          check(
            rows.length === 17 && rows.every((r) => r.outcome === 'unverified'),
            'envelope',
          );
        } finally {
          await session.close();
        }
        completed.push(phase);
        console.log('Verified combined review ' + phase);
      }
      check(completed.join('/') === combinedPhases.join('/'), 'coverage');
    });
    console.log(
      'Combined review proof passed. All 24 phases and private cleanup verified.',
    );
  } catch (error) {
    const kind =
      /^(combined-proof-[a-z]+|tauri-comparison-[a-z]+|storage-[a-z]+)$/u.test(
        error?.message,
      )
        ? error.message
        : error?.category === 'runtime-residue'
          ? 'runtime-residue'
          : error?.message === 'cleanup'
            ? 'cleanup'
            : 'private-proof';
    console.error(
      'Combined review proof failed at ' + step + ' (' + kind + ').',
    );
    process.exitCode = 1;
  }
}
