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

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const crashes = [
  'stream',
  'overtake',
  'double-claim',
  ...['a', 'b'].flatMap((owner) => [
    owner + '-lost',
    ...['claim', 'admit', 'capture', 'finish'].flatMap((point) =>
      ['before', 'during', 'after'].map((edge) =>
        [owner, point, edge].join('-'),
      ),
    ),
  ]),
];
const phases = [
  'crossed',
  'revoke',
  'ab',
  'ba',
  'reverse',
  'replace',
  'reordered',
  'delayed',
  'together',
  'stop-a',
  'stop-b',
  'force-a',
  'force-b',
  'close-a',
  'close-b',
  'late',
  'reload',
  ...crashes,
  'shutdown',
];
const check = (ok) => {
  if (!ok) throw Error('Offline fork-first-pair conversation proof incomplete');
};
function replace(source, key, value) {
  check(source.split(key).length === 2);
  return source.replace(key, () => value);
}

// Called in the private coordinator after process-tree exit, before its
// ownership-checked cleanup. SQLite opens only private copies.
export async function inspectForkFirst(paths, phase) {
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
  const stages = ['seed'];
  if (
    !/^(?:[ab]-)?(claim|admit|capture|overtake|lost|double-claim)/u.test(phase)
  )
    stages.push('live');
  if (crashes.includes(phase)) stages.push('barrier');
  if (phase === 'stream') stages.push('resumed');
  if (crashes.includes(phase))
    stages.splice(stages.indexOf('barrier') + 1, 0, 'reconciled');
  if (['delayed', 'reordered', 'crossed'].includes(phase))
    stages.splice(1, 0, 'provisional');
  for (const when of [...stages, 'exit']) {
    const prior = when === 'exit' ? stages.at(-1) : undefined;
    try {
      execFileSync(
        plan.externalBinaryTarget,
        [
          join(
            root,
            'scripts/tauri-dev-shell-ordinary-fork-first-pair-probe.cjs',
          ),
          join(plan.resourceTarget, 'node_modules/better-sqlite3'),
          join(paths.controlRoot, when, 'app.db'),
          phase,
          when,
          ...(prior ? [join(paths.controlRoot, prior, 'app.db')] : []),
        ],
        {
          timeout: 5000,
          stdio: 'ignore',
          env: { PATH: '/usr/bin:/bin', TMPDIR: tmpdir() },
        },
      );
    } catch (error) {
      if (
        Number.isInteger(error?.status) &&
        error.status >= 10 &&
        error.status <= 99
      )
        console.log('Storage checkpoint ' + error.status);
      throw Error('storage-' + when);
    }
  }
}

// Only the throwaway sidecar can delay these jobs. Pause after publishing
// the first committed fragment, outside the checkout lock. A stop, force,
// retirement or shutdown must still wake its own job without a release file.

function proofOptions(phase, generation, profileRoot) {
  const fs = process.getBuiltinModule('fs');
  const hash = (...args) =>
    process
      .getBuiltinModule('crypto')
      .createHash('sha256')
      .update(JSON.stringify(args))
      .digest('hex');
  const control = profileRoot + '/../control/';
  const record = (name, ...args) =>
    fs.appendFileSync(
      control + 'first.receipts',
      name + ' ' + hash(...args) + '\n',
      { mode: 0o600 },
    );
  // This is the actual repository call. A visit that rolls back still
  // leaves a trace, so the verifier can distinguish a retry from recovery.
  globalThis.firstProofClaim = (id) => record('claim', id);
  // The common source cannot identify the child. Use the two tab hashes
  // saved before dispatch, including for the pre-claim fault windows.
  const role = (job) => {
    if (!fs.existsSync(control + 'armed')) return null;
    return ['a', 'b'].find(
      (name) =>
        fs.readFileSync(control + 'first-context-' + name, 'utf8') ===
        hash(job.contextId),
    );
  };
  globalThis.firstProofReceipt = (id, receipt) => {
    if (
      generation !== 1 ||
      receipt.ordinaryCommit !== 'claim' ||
      !phase.endsWith('-lost')
    )
      return;
    if (phase !== role(receipt) + '-lost') return;
    // The commit callback is after SQLite COMMIT but before the bridge write.
    record(
      'fault',
      phase,
      'lost',
      hash(generation, receipt.contextId, id),
      null,
    );
    process.exit(89);
  };
  const fingerprint = (job) => hash(generation, job.contextId, job.streamId);
  const flush = () =>
    new Promise((resolve) =>
      process.stdout.write('', (err) => (err ? process.exit(90) : resolve())),
    );
  const hold = async (prefix, job) => {
    const file = control + prefix + '-' + fingerprint(job);
    const deadline = Date.now() + 16000;
    while (!fs.existsSync(file) && !fs.existsSync(control + 'release-both')) {
      if (prefix === 'release' && job.phase !== 'running') return;
      if (Date.now() >= deadline) throw Error('barrier');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  return {
    stream: true,
    ordinary: true,
    holdStop: phase.startsWith('force-'),
    forceTarget: (job) => phase === 'force-' + role(job),
    observeFork(
      { forkSession, sessionId, harness, model, prompt, recovered },
      job,
    ) {
      record(
        'execute',
        job.contextId,
        forkSession,
        sessionId,
        harness,
        model,
        prompt,
        recovered,
      );
    },
    async streamBarrier(point, job) {
      if (!job || !fs.existsSync(control + 'armed')) return;
      const actor = role(job);
      const ticket = fingerprint(job);
      if (point === 'dispatch') record('dispatch', ticket);
      if (generation === 1 && actor) {
        const fault = phase.startsWith(actor + '-') ? phase.slice(2) : null;
        if (point.endsWith('-after') || point === 'last-delta') await flush();
        if (
          point === 'admit-after' &&
          phase === (actor === 'a' ? 'delayed' : 'reordered')
        )
          await hold('capture', job);
        const overtaken =
          actor === 'b' && phase === 'overtake' && point === 'claim-after';
        const both = phase === 'double-claim' && point === 'claim-after';
        if (
          overtaken ||
          (actor === 'a' &&
            (both || (phase === 'crossed' && point === 'claim-after')))
        )
          await hold('insert', job);
        if (overtaken || (both && actor === 'b') || point === fault) {
          record('fault', phase, point, ticket, job.admittedId ?? null);
          process.exit(89);
        }
      }
      if (point !== 'published') return;
      record('partial', ticket, job.admittedId ?? null);
      await hold('release', job);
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
     await writeFile(join(prepared.paths.controlRoot,'fork-first-pair.phase'),phase,{flag:'wx',mode:0o600});`,
    );
    s = replace(
      s,
      'await prepared.verify();\n            await assertNoRuntimeResidue(',
      `await prepared.verify();
       if(ran && graceful)await (await import('../tauri-dev-shell-ordinary-fork-first-pair-smoke.mjs')).inspectForkFirst(prepared.paths,phase);
       await assertNoRuntimeResidue(`,
    );
    return replace(
      s,
      'bytes += data.length;',
      `bytes += data.length;
      for(const m of data.toString().matchAll(/T55-(?:(?:ready|workspace|proof:[a-z0-9-]+:[a-z0-9-]+):[0-9]{1,3}|timeout:[0-5](?::[0-9]{1,3}){4})(?![0-9:])/g))console.log(m[0]);`,
    );
  });
  await edit(join(files, 'resources/dev-shell/main.js'), (s) => {
    s = replace(
      s,
      '{ stream: true, ordinary: true }',
      `(${proofOptions.toString()})(await (await import('node:fs/promises')).readFile(profileRoot+'/../control/fork-first-pair.phase','utf8'),generation,profileRoot)`,
    );

    s = replace(
      s,
      'workspaceId === "dev-empty" && turn.idx === 0',
      'this.options.forceTarget(job)',
    );
    const receipt = 'sink(id2, receipt);';
    s = replace(
      s,
      receipt,
      'globalThis.firstProofReceipt(id2, receipt); ' + receipt,
    );
    const claim = 'async claimForkSeed(contextId, workspaceId) {';
    s = replace(s, claim, claim + ' globalThis.firstProofClaim(contextId);');
    s = replace(
      s,
      'this.options.observeFork?.({ ...input });',
      'this.options.observeFork?.({ ...input },job);',
    );
    const gate = (name) =>
      'await this.options.streamBarrier?.("' + name + '",job);';
    for (const [anchor, step] of [
      ['let winner;', 'dispatch'],
      ['const started = await this.transaction(', 'admit-before'],
      ['this.options.observeFork?.({ ...input },job);', 'capture-before'],
      [
        'const status = await this.finish(job, turn.id, message);',
        'finish-before',
      ],
      ['if (decide() !== decided) throw STOP_BEFORE_COMMIT;', 'finish-during'],
    ])
      s = replace(s, anchor, gate(step) + anchor);
    for (const [from, to] of [
      ['child-before-claim', 'claim-before'],
      ['child-during-claim', 'claim-during'],
      ['child-after-claim', 'claim-after'],
      ['before', 'admit-during'],
      ['child-admitted', 'admit-after'],
      ['child-during-capture', 'capture-during'],
      ['child-captured', 'capture-after'],
      ['terminal', 'finish-after'],
    ])
      s = replace(
        s,
        'await this.options.streamBarrier?.("' + from + '");',
        gate(to),
      );
    const delta = 'chunk({ kind: "event", event: { kind: "text", delta } });';
    return replace(
      s,
      delta,
      delta +
        ' if(index===0)' +
        gate('published') +
        ' if(index===fragments.length-1)' +
        gate('last-delta'),
    );
  });
  await edit(join(source, 'supervisor.rs'), (s) => {
    // Replay a spent native key at the actual grant boundary. The second
    // attempt must fail before ID reservation. No second job is dispatched.
    const before = '} else if !reviews.chat.consume_if(';
    s = replace(
      s,
      before,
      `
         if envelope["ordinaryChild"]["intent"]=="first" {
           let mut called=false;
           let replay=reviews.chat.consume_child_if((feed,generation),c,source,key,arg["prompt"].as_str().ok_or("prompt")?,||{called=true;false});
           if called || replay.is_some(){return Err("duplicate accepted".into());}
           self.first_duplicate_checked();
         }
         ` + before,
    );
    const idle = 'pub(crate) fn chat_idle(&self) -> bool {';
    s = replace(
      s,
      idle,
      `
      fn first_duplicate_checked(&self){
        crate::workflow_comparison::DUPLICATES.fetch_add(1,Ordering::AcqRel);
      }
      // Simulate a single failed checkout verification with the launch
      // marker intact, then require irreversible suppression for BOTH jobs.
      pub(crate) fn first_revoke(&self,scope:diff::Scope,a:&str,b:&str)->bool{
        self.workspace_reviews.lock().is_ok_and(|mut ledger|{
          ledger.chat_delivery_allowed(scope,a,true)
          &&ledger.chat_delivery_allowed(scope,b,true)
          &&!ledger.chat_delivery_allowed(scope,a,false)
          &&!ledger.chat_delivery_allowed(scope,a,true)
          &&!ledger.chat_delivery_allowed(scope,b,true)
          &&ledger.chat_draining(scope)
        })
      }
      #[cfg(feature = "workflow-comparison")]
      ` + idle,
    );
    const blocked =
      'drop(reviews);\n                                    let _ = target.channel.send(chat_failure());';
    s = replace(
      s,
      blocked,
      `crate::workflow_comparison::first_event((j.feed,process.sender.generation),&frame.request_id,&j.context,"",11);
                                    ` + blocked,
    );
    const dispatch = 'self.stream_count.fetch_add(1, Ordering::AcqRel);';
    s = replace(
      s,
      dispatch,
      'crate::workflow_comparison::first_event((feed,generation),id,c,"",0);' +
        dispatch,
    );
    s = replace(
      s,
      'if ordered {',
      `if ordered {
        let started=frame.payload["kind"]=="started";
        crate::workflow_comparison::first_event((j.feed,process.sender.generation),&frame.request_id,&j.context,
          if started {frame.payload["turnId"].as_str().unwrap_or("")}else{""}, if j.terminal{4}else if started{2}else{3});`,
    );
    const commit = '// An authenticated project event is correlated with one';
    s = replace(
      s,
      '                        continue;\n                    }\n                    ' +
        commit,
      `                        crate::workflow_comparison::first_event(scope,&frame.request_id,
            frame.payload["contextId"].as_str().unwrap_or(""),frame.payload["turnId"].as_str().or_else(|| frame.payload["sourceTurnId"].as_str()).unwrap_or(""),
            match frame.payload["ordinaryCommit"].as_str(){Some("admit")=>7,Some("settle")=>8,Some("claim")=>9,Some("capture")=>10,_=>255});
            continue;
          }
          ` + commit,
    );
    return replace(
      s,
      'if current {',
      `crate::workflow_comparison::first_event(scope,&frame.request_id,"","",if !current {if payload["status"]=="needs_attention"{12}else{255}} else {match payload["status"].as_str(){Some("working")=>1,Some("needs_attention")=>5,Some("idle")=>6,_=>255}});
    if current {`,
    );
  });
  const js = await read(join(tools, 'ordinary-fork-first-pair.js'));
  const rust = await read(join(tools, 'ordinary-fork-first-pair.rs'));
  const web = join(source, 'workflow_comparison.js');
  const native = join(source, 'workflow_comparison.rs');
  await edit(web, (s) =>
    replace(
      s,
      '  if (document.hidden) return 250;',
      `
    if (document.hidden) return 250;
    ${js}
    if(step.startsWith("proof:")){
      const [,action,phase]=step.split(":");
      const result=_ordinaryForkFirst(action,phase);
      if(result===0 && ["seed","completed-a","completed-b"].includes(action))
        return _ordinaryForkFirst(action,phase,true);
      return result;
    }`,
    ),
  );
  await edit(native, (s) => {
    // This package owns one window. Raise it only after authenticated
    // handoff, before asking WebKit to paint the first workspace.
    const show =
      '    window\n        .show()\n        .and_then(|_| window.set_focus())';
    const handoff = 'token.accept("start", &line(Duration::from_secs(100))?)?;';
    check(s.includes(handoff) && s.indexOf(handoff) < s.indexOf(show));
    s = replace(
      s,
      show,
      '    window.set_always_on_top(true).map_err(|_| ())?;\n' + show,
    );
    const raise = 'window.set_always_on_top(true).map_err(|_| ())?;';
    const hidden = 'if step != "ready" {\n                        ' + raise;
    s = replace(
      s,
      hidden,
      hidden +
        `
                        if window.is_minimized().map_err(|_| ())? {
                            window.unminimize().map_err(|_| ())?;
                        }`,
    );
    s = replace(
      s,
      'let mut focused = false;',
      `let mut focused = false;
       let mut observed = FirstPoll::default();
       let completion = step.starts_with("proof:seed:")
          || step.starts_with("proof:completed-a:")
          || step.starts_with("proof:completed-b:");`,
    );
    s = replace(
      s,
      'match recv.recv_timeout(Duration::from_millis(350)) {',
      `let result = recv.recv_timeout(Duration::from_millis(350));
       observed.observe(&result);
       // Only a visible pending observation rearms focus recovery.
       // Hidden, missing or timed-out callbacks share the same episode.
       if matches!(result, Ok(Some(0 | 100..=117))) {
           focused = false;
       }
       match result {
         Ok(Some(100..=117)) if completion => {}`,
    );
    s = replace(
      s,
      '|| step == "chat-restored"',
      '|| step == "chat-restored" || step.starts_with("proof:reloaded:")',
    );
    s = replace(
      s,
      'Ok(Some(code)) => return Ok(code),',
      'Ok(Some(code))=>{ eprintln!("T55-{step}:{code}"); return Ok(code) },',
    );
    s = replace(
      s,
      '    Ok(252)',
      '    if step.starts_with("proof:") { observed.timeout(); } eprintln!("T55-{step}:252"); Ok(252)',
    );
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
      let restarts=ordinary_fork_first(app,state,token)?;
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
      check(
        phases.length === 47 &&
          crashes.length === 29 &&
          new Set(phases).size === 47,
      );
      for (const phase of phases) {
        step = phase;
        console.log('Checking offline fork-first-pair ' + phase);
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
      'Offline fork-first-pair conversation proof passed. All 47 phases including 29 crash recoveries, independent claims, active close, revocation and shutdown verified.',
    );
  } catch (error) {
    const kind = [
      'storage-seed',
      'storage-provisional',
      'storage-reconciled',
      'storage-resumed',
      'storage-exit',
      'storage-live',
      'storage-barrier',
      'tauri-comparison-shutdown',
      'tauri-comparison-launch',
      'tauri-comparison-pipe',
    ].includes(error?.message)
      ? error.message
      : error?.category === 'runtime-residue'
        ? 'runtime-residue'
        : 'verification';
    console.error(
      'Offline fork-first-pair conversation proof failed at ' +
        step +
        ' (' +
        kind +
        ')',
    );
    process.exitCode = 1;
  }
}
