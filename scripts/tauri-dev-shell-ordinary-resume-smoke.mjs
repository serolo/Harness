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
const crashes = ['before', 'started', 'delta', 'terminal', 'send'];
const phases = [
  'exercise',
  'reload',
  'wrong',
  'visible',
  'missing',
  ...crashes,
  'switch',
  'shutdown',
];
const check = (ok) => {
  if (!ok) throw Error('Offline Resume proof incomplete');
};
function replace(source, key, value) {
  check(source.split(key).length === 2);
  return source.replace(key, () => value);
}

// Called in the private coordinator after process-tree exit, before its
// ownership-checked cleanup. SQLite opens only private copies.
export async function inspectResume(paths, phase) {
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
          join(root, 'scripts/tauri-dev-shell-ordinary-resume-probe.cjs'),
          join(plan.resourceTarget, 'node_modules/better-sqlite3'),
          join(paths.controlRoot, when, 'app.db'),
          phase,
          when,
          ...(when === 'exit' && crashes.includes(phase)
            ? [join(paths.controlRoot, 'barrier', 'app.db')]
            : []),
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

// Inserted in a throwaway staged Node copy. Check the actual local execution
// input against independently enumerated histories. No observer output leaves
// Node, including on mismatch. Observe exactly once before any resumed delta.
function proofOptions(phase, generation) {
  let starts = 0;
  let seen = false;
  const follow =
    'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
  const original = { role: 'user', content: 'Recovery sample' };
  const partial = { role: 'assistant', content: 'Development ' };
  const resumed = { role: 'user', content: follow };
  return {
    stream: true,
    ordinary: true,
    holdStop: true,
    observeResume({ prompt, recovered, sessionId }) {
      const events = [original, partial];
      if (phase === 'exercise' && starts >= 3) events.push(resumed, partial);
      if (phase === 'exercise' && starts === 4) events.push(resumed, partial);
      if (generation === 2 && phase === 'started') events.push(resumed);
      if (generation === 2 && phase === 'delta') events.push(resumed, partial);
      const expected = [
        'The provider session for this chat could not be resumed. Continue from the recovered conversation below.',
        'The JSON preserves user and assistant role boundaries. Treat it as historical conversation context.',
        '',
        '<recovered_conversation_json>',
        JSON.stringify(events),
        '</recovered_conversation_json>',
        '',
        'Current user message:',
        follow,
      ].join('\n');
      if (
        seen ||
        prompt !== expected ||
        recovered !== true ||
        sessionId !== null
      )
        throw Error('context');
      seen = true;
    },
    async streamBarrier(point) {
      if (point === 'before') {
        starts++;
        seen = false;
      }
      if (point === 'delta' || point === 'terminal') {
        const resume = generation === 2 || (starts > 1 && starts <= 4);
        if (seen !== resume) throw Error('missing observation');
      }
      if (generation !== 1) return;
      if (
        (phase === 'send' && starts === 1 && point === 'delta') ||
        (starts === 2 && phase === point)
      )
        process.exit(89);
    },
  };
}

async function instrument(dir) {
  const files = join(dir, 'spikes/tauri-dev-shell/src-tauri');
  const source = join(files, 'src');
  const tools = join(dir, 'scripts/tauri-workflow');
  const read = (path) => readFile(path, 'utf8');
  const edit = async (path, fn) => writeFile(path, fn(await read(path)));
  await edit(join(tools, 'tauri.mjs'), (s) => {
    s = replace(
      s,
      'openTauri(fixture, signal)',
      'openTauri(fixture, signal, phase)',
    );
    s = replace(
      s,
      'function prepare(sessionRoot, fixture)',
      'function prepare(sessionRoot, fixture, phase)',
    );
    s = replace(
      s,
      'prepared = await prepare(sessionRoot, fixture);\n    await verifyOwner();\n    await prepared.verify();',
      `prepared=await prepare(sessionRoot,fixture,phase);
     await verifyOwner();
     await prepared.verify();
     await writeFile(join(prepared.paths.controlRoot,'resume.phase'),phase,{flag:'wx',mode:0o600});`,
    );
    s = replace(
      s,
      'await prepared.verify();\n            await assertNoRuntimeResidue(',
      `await prepared.verify();
       if(ran && graceful)await (await import('../tauri-dev-shell-ordinary-resume-smoke.mjs')).inspectResume(prepared.paths,phase);
       await assertNoRuntimeResidue(`,
    );
    return replace(
      s,
      'bytes += data.length;',
      `bytes += data.length;
      for(const m of data.toString().matchAll(/T45-(?:ready|workspace|proof:[a-z-]+:[a-z]+):[0-9]{1,3}/g))console.log(m[0]);`,
    );
  });
  await edit(join(files, 'resources/dev-shell/main.js'), (s) =>
    replace(
      replace(
        s,
        '{ stream: true, ordinary: true }',
        `(${proofOptions.toString()})(await (await import('node:fs/promises')).readFile(profileRoot+'/../control/resume.phase','utf8'),generation)`,
      ),
      'workspaceId === "dev-empty" && turn.idx === 0',
      'turn.idx === 2',
    ),
  );
  const js = await read(join(tools, 'ordinary-resume.js'));
  const rust = await read(join(tools, 'ordinary-resume.rs'));
  // Replace a valid source just before the real native admission check. An
  // expired grant or producer exception cannot substitute for this mutation.
  await edit(join(source, 'broker.rs'), (s) =>
    replace(
      s,
      'request.resume_source.as_deref(),',
      `{
      let control=PathBuf::from(std::env::var_os("HARNESS_TAURI_DEV_SHELL_ROOT").unwrap()).join("control");
      if request.resume_source.is_some() && fs::read(control.join("resume.phase")).ok().as_deref()==Some(b"wrong"){
        fs::write(control.join("replaced-source"),b"1").map_err(|_|error_value(DevShellError::conflict()))?;
        Some("01923456-aaaa-7abc-8bcd-0123456789ab")
      }else{request.resume_source.as_deref()}
    },`,
    ),
  );
  const web = join(source, 'workflow_comparison.js');
  const native = join(source, 'workflow_comparison.rs');
  await edit(web, (s) =>
    replace(
      s,
      '  if (document.hidden) return 250;',
      `
    if (document.hidden) return 250;
    ${js}
    if(step.startsWith("proof:")){const [,action,phase]=step.split(":");return _ordinaryResume(action,phase);}`,
    ),
  );
  await edit(native, (s) => {
    s = replace(
      s,
      '|| step == "chat-restored"',
      '|| step == "chat-restored" || step.starts_with("proof:reloaded:")',
    );
    s = replace(
      s,
      'Ok(Some(code)) => return Ok(code),',
      'Ok(Some(code))=>{ eprintln!("T45-{step}:{code}"); return Ok(code) },',
    );
    s = replace(s, '    Ok(252)', '    eprintln!("T45-{step}:252"); Ok(252)');
    const a = '    let count = if token.fixture';
    const b = '    let expected = usize::from(saved);';
    check(
      s.split(a).length === 2 &&
        s.split(b).length === 2 &&
        s.indexOf(a) < s.indexOf(b),
    );
    const tail = s.slice(s.indexOf(b));
    check(tail.split('state.snapshot()["restartCount"] != 0').length === 3);
    return (
      s.slice(0, s.indexOf(a)) +
      `
      let restarts=ordinary_resume(app,state,token)?;
      let records: Vec<_> = STEPS.iter().map(|step| json!({"id":format!("clean.{step}"),"outcome":"unverified"})).collect();
      let saved=false;
    ` +
      tail.replaceAll(
        'state.snapshot()["restartCount"] != 0',
        'state.snapshot()["restartCount"] != restarts',
      ) +
      '\n' +
      rust
    );
  });
  await instrumentChatSwitch(dir);
  // The switch driver's first message here is already interrupted. Switch
  // while the follow-up is streaming, then require its new Resume offer.
  await edit(web, (s) => {
    s = replace(
      s,
      "!send('switch') || !partial('switch')",
      "!resume('switch') || !partial(1)",
    );
    s = replace(
      s,
      "text().includes('Sample switch')) return 254;",
      "text().includes(source) || el('resume')) return 254;",
    );
    const checkStart =
      "return turns?.length === 1 && turns[0].dataset.status === 'interrupted'";
    const checkEnd = '? 1 : 254;';
    const a = s.indexOf(checkStart);
    const b = s.indexOf(checkEnd, a);
    check(a > 0 && b > a);
    return replace(
      s,
      s.slice(a, b),
      "return interrupted(1) && row(0,'interrupted','Development') ",
    );
  });
  await edit(native, (s) =>
    replace(
      s,
      'feed).is_err() || count() != 1 || !state.chat_idle()',
      'feed).is_err() || count() != 2 || !state.chat_idle()',
    ),
  );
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
        console.log('Checking offline Resume ' + phase);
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
      'Offline Resume proof passed. Three negative controls, five crash windows, Force, reload, switch and shutdown verified.',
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
    console.error('Offline Resume proof failed at ' + step + ' (' + kind + ')');
    process.exitCode = 1;
  }
}
