// Disposable debug build only. The ordinary launch accepts no test mode.
// The driver uses fixed steps, a private root and an authenticated peer.
import { execFileSync } from 'node:child_process';
import { copyFile, lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { withPrivateWorkflow } from './tauri-dev-shell-offline-github-smoke.mjs';
import {
  createDevShellStagePlan,
  nativeHostTarget,
} from './tauri-dev-shell-stage.mjs';

import { instrumentChatSwitch } from './tauri-workflow/chat-switch.mjs';
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const crashes = ['before', 'started', 'delta', 'terminal'];
const phases = [
  'reload',
  'started',
  'switch',
  'terminal',
  'workflow',
  'checkout',
  'visible',
  'missing',
  'before',
  'delta',
];
const check = (ok) => {
  if (!ok) throw Error('Offline chat proof incomplete');
};
function replace(source, key, value) {
  check(source.split(key).length === 2);
  return source.replace(key, () => value);
}

// Called in the private coordinator after process-tree exit, before its
// ownership-checked cleanup. SQLite opens only private copies.
export async function inspectChat(paths, phase) {
  check(phases.includes(phase));
  const plan = createDevShellStagePlan({ target: nativeHostTarget() });
  const copy = join(paths.controlRoot, 'exit');
  await mkdir(copy, { mode: 0o700 });
  for (const file of ['app.db', 'app.db-wal']) {
    const from = join(paths.runtimeProfileRoot, file);
    const st = await lstat(from).catch((error) => {
      if (file === 'app.db-wal' && error.code === 'ENOENT') return null;
      throw error;
    });
    if (!st) continue;
    check(
      st.isFile() &&
        st.uid === process.getuid() &&
        st.nlink === 1 &&
        st.size < 32 * 1024 * 1024,
    );
    await copyFile(from, join(copy, file), constants.COPYFILE_EXCL);
  }
  for (const when of crashes.includes(phase) ? ['barrier', 'exit'] : ['exit']) {
    try {
      execFileSync(
        plan.externalBinaryTarget,
        [
          join(root, 'scripts/tauri-dev-shell-ordinary-chat-probe.cjs'),
          join(plan.resourceTarget, 'node_modules/better-sqlite3'),
          join(paths.controlRoot, when, 'app.db'),
          phase,
          when,
        ],
        {
          timeout: 5000,
          stdio: 'ignore',
          env: { PATH: '/usr/bin:/bin', TMPDIR: tmpdir() },
        },
      );
    } catch {
      throw Error('storage-' + when);
    }
  }
}

async function instrument(dir) {
  const files = join(dir, 'spikes/tauri-dev-shell/src-tauri');
  const source = join(files, 'src');
  const tools = join(dir, 'scripts/tauri-workflow');
  const read = (path) => readFile(path, 'utf8');
  const edit = async (path, fn) => writeFile(path, fn(await read(path)));
  // The fault changes only the mode of the pinned worktree directory.
  // Restore it before checking the original seal. Only this directory's
  // change time is volatile across the deliberate permission change.
  await edit(join(dir, 'scripts/tauri-dev-shell-workspace-review.mjs'), (s) =>
    replace(
      replace(
        s,
        'function workspaceReviewSeal(sessionRoot)',
        'function workspaceReviewSeal(sessionRoot, fault=false)',
      ),
      'return digest(JSON.stringify(capture(sessionRoot).manifest));',
      `const manifest=capture(sessionRoot).manifest;
       const target=manifest.find(([path])=>path===tree);
       if(fault)target[1][4]=0;
       return digest(JSON.stringify(manifest));`,
    ),
  );
  await edit(join(tools, 'tauri.mjs'), (s) => {
    s = replace(
      s,
      'openTauri(fixture, signal)',
      'openTauri(fixture, signal, phase)',
    );
    s = replace(
      s,
      'prepared = await prepare(sessionRoot, fixture);\n    await verifyOwner();\n    await prepared.verify();',
      `prepared = await prepare(sessionRoot, fixture, phase);
      await verifyOwner();
      await prepared.verify();
      await writeFile(join(prepared.paths.controlRoot,'chat.phase'),phase,{flag:'wx',mode:0o600});
      if(phase==='checkout'){
        const path=prepared.paths.worktreeRoot;
        const dir=await (await import('node:fs/promises')).open(path,'r');
        const original=await dir.stat();
        const verify=prepared.verify;
        prepared.verify=async()=>{
          try {
            const current=await dir.stat();
            check((current.mode&511)===320 && (original.mode&128)===128);
            await dir.chmod(original.mode&511);
            await verify();
          } finally {await dir.close()}
        };
      }`,
    );
    s = replace(
      s,
      'await prepared.verify();\n            await assertNoRuntimeResidue(',
      `await prepared.verify();
     if(ran && graceful)await (await import('../tauri-dev-shell-ordinary-chat-smoke.mjs')).inspectChat(prepared.paths,phase);
     await assertNoRuntimeResidue(`,
    );
    s = replace(
      s,
      'function prepare(sessionRoot, fixture)',
      'function prepare(sessionRoot, fixture, phase)',
    );
    s = replace(
      s,
      'workspaceReviewSeal(sessionRoot),',
      "workspaceReviewSeal(sessionRoot,phase==='checkout'),",
    );
    return replace(
      s,
      'bytes += data.length;',
      `bytes += data.length;
        for (const m of data.toString().matchAll(/T38-(?:ready|workspace|chat(?:-submit|-restored)?|proof:[a-z-]+:[a-z]+):[0-9]{1,3}/g))console.log(m[0]);`,
    );
  });
  // Inject at existing transaction barriers in the scratch bundle. This
  // copy is checked against the staged payload before these substitutions.
  await edit(join(files, 'resources/dev-shell/main.js'), (s) => {
    s = replace(
      s,
      '{ stream: true, ordinary: true }',
      `{ stream:true, ordinary:true, holdStop:true,
    streamBarrier: async point=>{
      if(generation!==1)return;
      const phase=await (await import('node:fs/promises')).readFile(profileRoot+'/../control/chat.phase','utf8');
      if(phase===point)process.exit(89);
      if(phase==='checkout' && point==='delta'){
        const fs=await import('node:fs/promises');
        const opts=(await import('node:fs')).constants;
        const dir=await fs.open(profileRoot+'/../managed-worktrees/development',opts.O_DIRECTORY|opts.O_NOFOLLOW);
        try{await dir.chmod(0o500)}finally{await dir.close()}
      }
    }}`,
    );
    return replace(
      s,
      'workspaceId === "dev-empty" && turn.idx === 0',
      'turn.idx === 2',
    );
  });
  const js = await read(join(tools, 'chat-recovery.js'));
  await edit(join(source, 'workflow_comparison.js'), (s) => {
    s = replace(
      s,
      '  if (document.hidden) return 250;',
      `  if (document.hidden) return 250;
    ${js}
    if(step.startsWith('proof:')){const [,action,mode]=step.split(':');return _chatRecovery(action,mode);}`,
    );
    return replace(
      s,
      'const replyText =',
      `if (step==='chat-submit' && performance.getEntriesByName('proof-visible').length && turn?.dataset.status==='completed') {
     const line=query('p',byId('chat-text',turn));if(line)line.textContent='Incorrect reply';
    }
    const replyText =`,
    );
  });
  const rust = await read(join(tools, 'chat-recovery.rs'));
  await edit(join(source, 'workflow_comparison.rs'), (s) => {
    s = replace(
      s,
      '|| step == "chat-restored"',
      '|| step == "chat-restored" || step.starts_with("proof:after-exercise")',
    );
    s = replace(
      s,
      'let committed = state.ordinary_chat_proof(app, feed).map_err(|_| ())?;',
      `let mut committed = state.ordinary_chat_proof(app, feed).map_err(|_| ())?;
      if fs::read_to_string(PathBuf::from(std::env::var_os(ROOT).ok_or(())?).join("control/chat.phase")).map_err(|_|())?=="missing"{
          if !drained() || !saved_chat(&committed.0, &committed.1, &tabs[0]["id"]) {return Ok("broken");}
          committed.1=json!({"turns":[]});
          fs::write(PathBuf::from(std::env::var_os(ROOT).ok_or(())?).join("control/missing-readback"),b"1").map_err(|_|())?;
        }`,
    );
    // This is an isolated exercise, not a comparison. Never issue a successful
    // chat workflow receipt from fault-injected code.
    // Track the last observed phase without exposing any WebView data or
    // resetting the normal step deadline.
    s = replace(
      s,
      'let mut focused = false;',
      'let mut focused = false; let mut progress = 0;',
    );
    s = replace(
      s,
      'Ok(Some(code)) => return Ok(code),',
      `Ok(Some(code @ 201..=207)) if step.starts_with("proof:recover:") => {
          if progress!=code {eprintln!("T38-{step}:{code}");progress=code;}
        }
        Ok(Some(code)) => {eprintln!("T38-{step}:{code}"); return Ok(code)},`,
    );
    s = replace(s, '    Ok(252)', '    eprintln!("T38-{step}:252");Ok(252)');
    const a = s.indexOf('    let count = if token.fixture');
    const b = s.indexOf('    let expected = usize::from(saved);');
    check(a > 0 && b > a);
    return (
      s.slice(0, a) +
      `
      let restarts=recovery(app,state,token)?;
      let records: Vec<_> = STEPS.iter().map(|step| json!({"id":format!("clean.{step}"),"outcome":"unverified"})).collect();
      let saved=false;
  ` +
      s
        .slice(b)
        .replaceAll(
          'state.snapshot()["restartCount"] != 0',
          'state.snapshot()["restartCount"] != restarts',
        ) +
      '\n' +
      replace(
        rust,
        'probe(app, step)?',
        'probe(app, &format!("proof:{step}:{phase}"))?',
      ).replace(
        'require("workspace")?;',
        'if probe(app,"workspace")?!=1{return Err(());}',
      )
    );
  });
  await instrumentChatSwitch(dir);
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  let step = 'build';
  try {
    await withPrivateWorkflow(instrument, async (_dir, openTauri, signal) => {
      for (const phase of phases) {
        step = phase;
        console.log('Checking offline chat ' + phase);
        const session = await openTauri(
          'clean',
          AbortSignal.any([signal, AbortSignal.timeout(120000)]),
          phase,
        );
        try {
          const rows = await session.run();
          check(
            rows.length === 17 && rows.every((r) => r.outcome === 'unverified'),
          );
        } finally {
          await session.close();
        }
      }
    });
    console.log(
      'Offline chat proof passed. Two corruptions detected, four crash windows, forced stop, reload, checkout revocation and shutdown verified.',
    );
  } catch (error) {
    const kind = [
      'storage-exit',
      'storage-barrier',
      'tauri-comparison-shutdown',
      'tauri-comparison-launch',
      'tauri-comparison-pipe',
    ].includes(error?.message)
      ? error.message
      : 'verification';
    console.error('Offline chat proof failed at ' + step + ' (' + kind + ')');
    process.exitCode = 1;
  }
}
