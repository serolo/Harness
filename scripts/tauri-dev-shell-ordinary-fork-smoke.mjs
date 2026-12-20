// The private copy uses the real unflagged renderer, its ordinary checkout
// and the authenticated peer. No test input is accepted by ordinary startup.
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

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const windows = ['before', 'during', 'after', 'ack'];
const crashes = ['example', 'fork'].flatMap((scope) =>
  windows.map((point) => scope + '-' + point),
);
const phases = [
  'exercise',
  'replacement',
  'detached',
  'bounds',
  ...crashes,
  'shutdown',
];
const check = (ok) => {
  if (!ok) throw Error('Offline fork proof incomplete');
};
function replace(source, key, value) {
  check(source.split(key).length === 2);
  return source.replace(key, () => value);
}
// Called in the private coordinator after process-tree exit, before its
// ownership-checked cleanup. SQLite opens only private copies.
export async function inspectFork(paths, phase) {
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
          join(root, 'scripts/tauri-dev-shell-ordinary-fork-probe.cjs'),
          join(plan.resourceTarget, 'node_modules/better-sqlite3'),
          join(paths.controlRoot, when, 'app.db'),
          phase,
          when,
          join(paths.controlRoot, 'fork.receipts'),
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

// Inserted only in the throwaway writer. Commit witnesses contain hashes of
// real rows from the writer's own transaction and one character per barrier.
// Inspect the copied database separately at process death and shutdown.
function proofOptions(phase, generation, profileRoot) {
  let starts = 0,
    seen = false;
  const follow =
    'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
  return {
    stream: true,
    ordinary: true,
    observeResume({ prompt, recovered, sessionId }) {
      const message = 'Fresh';
      const expected = [
        'The provider session for this chat could not be resumed. Continue from the recovered conversation below.',
        'The JSON preserves user and assistant role boundaries. Treat it as historical conversation context.',
        '',
        '<recovered_conversation_json>',
        JSON.stringify([
          { role: 'user', content: message },
          { role: 'assistant', content: 'Development ' },
        ]),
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
    async streamBarrier(point, tx) {
      if (point === 'before') {
        starts++;
        seen = false;
      }
      if (point === 'delta' || point === 'terminal') {
        const resume = phase === 'exercise' && starts === 3;
        if (seen !== resume) throw Error('missing observation');
      }
      if (point.startsWith('claim-')) throw Error('seed claim');
      if (!/^(example|fork)-(before|during|after)$/u.test(point)) return;
      const event = point;
      const fs = await import('node:fs/promises');
      let receipt = event;
      if (tx) {
        const { createHash } = await import('node:crypto');
        const tabs = await tx
          .selectFrom('chat_contexts')
          .selectAll()
          .orderBy('position')
          .limit(9)
          .execute();
        const rows = await tx
          .selectFrom('turns')
          .selectAll()
          .orderBy('idx')
          .limit(33)
          .execute();
        const events = await tx
          .selectFrom('events')
          .selectAll()
          .orderBy('ts')
          .orderBy('id')
          .limit(129)
          .execute();
        const references = await tx
          .selectFrom('checkpoints')
          .selectAll()
          .limit(33)
          .execute();
        receipt +=
          ' ' +
          createHash('sha256')
            .update(
              JSON.stringify([
                phase.includes('-') ? tabs : [],
                ['detached', 'replacement'].includes(phase)
                  ? rows.map((row) => ({ ...row, context_id: undefined }))
                  : rows,
                events,
                references,
              ]),
            )
            .digest('hex');
      }
      await fs.appendFile(
        profileRoot + '/../control/fork.receipts',
        receipt + '\n',
        { mode: 0o600 },
      );
      if (generation === 1 && phase === event) process.exit(89);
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
     await writeFile(join(prepared.paths.controlRoot,'fork.phase'),phase,{flag:'wx',mode:0o600});`,
    );
    s = replace(
      s,
      'await prepared.verify();\n            await assertNoRuntimeResidue(',
      `await prepared.verify();
       if(ran && graceful)await (await import('../tauri-dev-shell-ordinary-fork-smoke.mjs')).inspectFork(prepared.paths,phase);
       await assertNoRuntimeResidue(`,
    );
    return replace(
      s,
      'bytes += data.length;',
      `bytes += data.length;
      for(const m of data.toString().matchAll(/T48-(?:ready|workspace|proof:[a-z0-9-]+:[a-z-]+):[0-9]{1,3}/g))console.log(m[0]);`,
    );
  });
  await edit(join(files, 'resources/dev-shell/main.js'), (s) =>
    replace(
      replace(
        s,
        '{ stream: true, ordinary: true }',
        `(${proofOptions.toString()})(await (await import('node:fs/promises')).readFile(profileRoot+'/../control/fork.phase','utf8'),generation,profileRoot)`,
      ),
      'this.options.streamBarrier?.(kind + "-before")',
      'this.options.streamBarrier?.(kind + "-before",db)',
    ),
  );
  await edit(join(files, 'resources/dev-shell/main.js'), (s) =>
    replace(
      s,
      'this.options.streamBarrier?.(kind + "-during")',
      'this.options.streamBarrier?.(kind + "-during",db)',
    ),
  );
  const js = await read(join(tools, 'ordinary-fork.js'));
  const rust = await read(join(tools, 'ordinary-fork.rs'));
  await edit(join(source, 'broker.rs'), (s) => {
    const key =
      'let (ticket, permit) = state\n                .ordinary_chat_ticket(';
    s = replace(
      s,
      'let app = window.app_handle().clone();\n            let result = tauri::async_runtime::spawn_blocking(move || {\n                let _permit = permit;\n                app.state::<ManagedDevShell>()\n                    .ordinary_chat_request(',
      `if let Some(key)=request.ordinary_fork_token.as_deref().or(request.ordinary_example_token.as_deref()) {
        crate::workflow_comparison::remember_fork(&request.channel,&request.payload,key);
    }
    let app = window.app_handle().clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        app.state::<ManagedDevShell>()
            .ordinary_chat_request(`,
    );
    return replace(
      s,
      key,
      `if request.channel==chat::TABS {
        crate::workflow_comparison::fork_before_list(&state).map_err(|_|denied())?;
    }
    ${key}`,
    );
  });
  const web = join(source, 'workflow_comparison.js');
  const native = join(source, 'workflow_comparison.rs');
  await edit(web, (s) =>
    replace(
      s,
      '  if (document.hidden) return 250;',
      `
    if (document.hidden) return 250;
    ${js}
    if(step.startsWith("proof:")){const [,action,phase]=step.split(":");return _ordinaryFork(action,phase);}`,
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
      'Ok(Some(code))=>{ eprintln!("T48-{step}:{code}"); return Ok(code) },',
    );
    s = replace(s, '    Ok(252)', '    eprintln!("T48-{step}:252"); Ok(252)');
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
      let restarts=ordinary_fork(app,state,token)?;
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
        console.log('Checking offline fork ' + phase);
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
      'Offline fork proof passed. Both actions, eight crash windows, retained seeds, Resume, reload and shutdown verified.',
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
    console.error('Offline fork proof failed at ' + step + ' (' + kind + ')');
    process.exitCode = 1;
  }
}
