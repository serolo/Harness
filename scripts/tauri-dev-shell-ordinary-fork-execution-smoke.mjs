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
const phases = [
  'exercise',
  'missing',
  'echo',
  'failure',
  'close',
  'wrong',
  'lost',
  'ack',
  'cancel-before',
  'cancel-after',
  ...crashes,
  'shutdown',
];
const check = (ok) => {
  if (!ok) throw Error('Offline child proof incomplete');
};
function replace(source, key, value) {
  check(source.split(key).length === 2);
  return source.replace(key, () => value);
}
// Called in the private coordinator after process-tree exit, before its
// ownership-checked cleanup. SQLite opens only private copies.
export async function inspectChild(paths, phase) {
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
          join(
            root,
            'scripts/tauri-dev-shell-ordinary-fork-execution-probe.cjs',
          ),
          join(plan.resourceTarget, 'node_modules/better-sqlite3'),
          join(paths.controlRoot, when, 'app.db'),
          phase,
          when,
          join(paths.controlRoot, 'child.receipts'),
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
    } catch (error) {
      if (
        Number.isInteger(error.status) &&
        error.status >= 10 &&
        error.status <= 99
      )
        console.error('T49 storage stage ' + error.status);
      throw Error('storage-' + when);
    }
  }
}

// This closure is inserted into the private sidecar bundle only. Hash
// actual requests, the winning tuple and execution arguments independently.
// Neither handles nor submitted/recovered text go into control files.
function proofOptions(phase, generation, profileRoot) {
  const fs = process.getBuiltinModule('fs');
  const hash = (value) =>
    process
      .getBuiltinModule('crypto')
      .createHash('sha256')
      .update(JSON.stringify(value))
      .digest('hex');
  const control = profileRoot + '/../control/';
  const record = (name, ...values) =>
    fs.appendFileSync(
      control + 'child.receipts',
      name + (values.length ? ' ' + hash(values) : '') + '\n',
      { mode: 0o600 },
    );
  const marker = (id) =>
    'child49-' +
    process
      .getBuiltinModule('crypto')
      .createHash('sha256')
      .update('harness/offline49/' + id)
      .digest('hex');
  globalThis.childProofClaim = () => record('claim');
  return {
    stream: true,
    ordinary: true,
    holdStop: phase === 'exercise',
    forkFault: ['missing', 'echo', 'failure'].includes(phase)
      ? phase
      : undefined,
    requestChild(child, id, prompt) {
      record(
        'request',
        marker(id),
        child?.intent ?? 'ordinary',
        child?.sourceTurnId ?? null,
        child?.expectedLatestTurnId ?? null,
        prompt,
      );
    },
    observeFork({ forkSession, sessionId, harness, model, prompt, recovered }) {
      record(
        'execute',
        forkSession,
        sessionId,
        harness,
        model,
        prompt,
        recovered,
      );
    },
    async streamBarrier(point, tx, signal) {
      if (point === 'fork-during') {
        const tabs = await tx
          .selectFrom('chat_contexts')
          .selectAll()
          .orderBy('position')
          .limit(9)
          .execute();
        const source = await tx
          .selectFrom('turns')
          .selectAll()
          .orderBy('idx')
          .limit(2)
          .execute();
        const events = await tx
          .selectFrom('events')
          .selectAll()
          .orderBy('ts')
          .orderBy('id')
          .limit(6)
          .execute();
        record(
          'fork',
          tabs.map((t) => {
            const detached = phase === 'close' && t.position === 2;
            return [
              detached ? marker(t.id) : t.id,
              t.workspace_id,
              t.label,
              t.position,
              t.initial_session_id,
              t.initial_harness,
              t.initial_model,
              t.fork_session,
              detached ? null : t.created_at,
            ];
          }),
          source,
          events,
        );
        return;
      }
      if (
        ![
          'child-before-claim',
          'child-during-claim',
          'child-after-claim',
          'before',
          'child-admitted',
          'child-during-capture',
          'child-captured',
          'delta',
          'terminal',
          'started',
        ].includes(point)
      )
        return;
      record(point);
      if (generation !== 1) return;
      if (
        (phase === 'cancel-before' && point === 'child-during-claim') ||
        (phase === 'cancel-after' && point === 'child-after-claim')
      ) {
        fs.writeFileSync(control + 'held', '1', { flag: 'wx', mode: 0o600 });
        await new Promise((resolve, reject) => {
          const timer = setTimeout(
            () => reject(Error('retirement timeout')),
            8000,
          );
          signal.addEventListener(
            'abort',
            () => {
              clearTimeout(timer);
              resolve();
            },
            { once: true },
          );
        });
        record('retired');
      }
      if (
        (phase === 'lost' && point === 'child-after-claim') ||
        (phase === 'ack' && point === 'terminal')
      )
        throw Error('lost acknowledgement');
      if (phase === point) process.exit(89);
    },
  };
}
async function instrument(dir) {
  const files = join(dir, 'spikes/tauri-dev-shell/src-tauri');
  const source = join(files, 'src');
  const tools = join(dir, 'scripts/tauri-workflow');
  const read = (path) => readFile(path, 'utf8');
  const edit = async (path, fn) => writeFile(path, fn(await read(path)));
  // Keep the eight-tab T49 denial under the original first-send grant.
  // Only this private package omits the new reciprocal permission.
  await edit(join(source, 'ordinary_chat.rs'), (s) =>
    replace(s, 'saved.pin_first_pairs(&mut ready, &runs);', ''),
  );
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
     await writeFile(join(prepared.paths.controlRoot,'child.phase'),phase,{flag:'wx',mode:0o600});`,
    );
    s = replace(
      s,
      'await prepared.verify();\n            await assertNoRuntimeResidue(',
      `await prepared.verify();
       if(ran && graceful)await (await import('../tauri-dev-shell-ordinary-fork-execution-smoke.mjs')).inspectChild(prepared.paths,phase);
       await assertNoRuntimeResidue(`,
    );
    return replace(
      s,
      'bytes += data.length;',
      `bytes += data.length;
      for(const m of data.toString().matchAll(/T49-(?:ready|workspace|proof:[a-z0-9-]+:[a-z-]+):[0-9]{1,3}/g))console.log(m[0]);`,
    );
  });
  await edit(join(files, 'resources/dev-shell/main.js'), (s) => {
    s = replace(
      s,
      '{ stream: true, ordinary: true }',
      `(${proofOptions.toString()})(await (await import('node:fs/promises')).readFile(profileRoot+'/../control/child.phase','utf8'),generation,profileRoot)`,
    );
    s = replace(
      s,
      'workspaceId === "dev-empty" && turn.idx === 0',
      'turn.idx === 2',
    );
    s = replace(
      s,
      'this.options.streamBarrier?.(kind + "-during")',
      'this.options.streamBarrier?.(kind + "-during",db)',
    );
    for (const point of ['child-during-claim', 'child-after-claim']) {
      s = replace(
        s,
        `this.options.streamBarrier?.("${point}")`,
        `this.options.streamBarrier?.("${point}",undefined,signal)`,
      );
    }
    // Count the actual repository call independent of the stream barrier.
    s = replace(
      s,
      'async claimForkSeed(contextId, workspaceId) {',
      `async claimForkSeed(contextId, workspaceId) {
      globalThis.childProofClaim();`,
    );
    const admitted =
      'const child = ordinaryChild === void 0 ? void 0 : parseChildStart(ordinaryChild, resumeSourceTurnId);';
    return replace(
      s,
      admitted,
      admitted + ' this.options.requestChild(child,contextId,prompt);',
    );
  });
  const original = await read(join(tools, 'ordinary-fork.js'));
  const execution = await read(join(tools, 'ordinary-fork-execution.js'));
  const anchor = "  if (step === 'empty')";
  const js = replace(
    original,
    anchor,
    `
     ${execution}
     if(!['empty','example','draft','fork'].includes(step)){
        return _execution(step,phase,{el,find,painted,marked,mark,fill,press,turns,input,ready,selected,select,title,tabs,example,pending,complete,stopped,interrupted,partial,prompt,send,row,clear,close,rename,create,fork,childTitle,check});
     }
     ${anchor}`,
  );
  const rust = await read(join(tools, 'ordinary-fork-execution.rs'));
  await edit(join(source, 'broker.rs'), (s) => {
    const start = 'return state\n            .start_chat(';
    return replace(
      s,
      start,
      `
    if let Some(k)=request.ordinary_child_token.as_deref() {
       let denied=||error_value(DevShellError::conflict());
       let root=PathBuf::from(std::env::var_os("HARNESS_TAURI_DEV_SHELL_ROOT").ok_or_else(denied)?);
       let phase=fs::read(root.join("control/child.phase")).map_err(|_| denied())?;
       if request.resume_source.is_none(){
         let mut swapped=request.arg.clone();
         swapped["contextId"]=json!("018f0000-0000-7000-8000-000000000003");
         for (owner,arg,key) in [("secondary",request.arg.clone(),Some(k)),("main",swapped,Some(k)),("main",request.arg.clone(),None)]{
            if state.start_chat(owner,&request.id,arg,(None,None,key),None,on_event.clone()).is_ok(){return Err(denied())}
         }
       }
       if phase==b"wrong" {
          let wrong=if k.starts_with('a'){"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}else{"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"};
          return state.start_chat(window.label(),&request.id,request.arg,(None,None,Some(wrong)),None,on_event).map_err(|_|denied());
       }
    }
    ${start}`,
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
      'Ok(Some(code))=>{ eprintln!("T49-{step}:{code}"); return Ok(code) },',
    );
    s = replace(s, '    Ok(252)', '    eprintln!("T49-{step}:252"); Ok(252)');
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
      let restarts=ordinary_execution(app,state,token)?;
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
        console.log('Checking offline child ' + phase);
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
      'Offline child proof passed. Two siblings, CAS, nine crash windows, cancellation, Resume, reload and shutdown verified.',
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
    console.error('Offline child proof failed at ' + step + ' (' + kind + ')');
    process.exitCode = 1;
  }
}
