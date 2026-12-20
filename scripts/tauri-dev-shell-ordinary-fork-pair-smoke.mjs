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
  'provisional',
  'overtake',
  'admit1-during',
  'admit2-during',
  'finish1-during',
  'finish2-during',
  'admit1-before',
  'admit1-after',
  'admit2-before',
  'admit2-after',
  'capture1-during',
  'capture1-after',
  'capture2-during',
  'capture2-after',
  'finish1-before',
  'finish1-after',
  'finish2-before',
  'finish2-after',
];
const phases = [
  'ab',
  'ba',
  'reverse',
  'replace',
  'reordered',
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
  if (!ok) throw Error('Offline fork-pair conversation proof incomplete');
};
function replace(source, key, value) {
  check(source.split(key).length === 2);
  return source.replace(key, () => value);
}

// Called in the private coordinator after process-tree exit, before its
// ownership-checked cleanup. SQLite opens only private copies.
export async function inspectForkPair(paths, phase) {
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
  if (!/^(admit|capture|provisional|overtake)/u.test(phase))
    stages.push('live');
  if (crashes.includes(phase)) stages.push('barrier');
  if (phase === 'stream') stages.push('resumed');
  if (crashes.includes(phase))
    stages.splice(stages.indexOf('barrier') + 1, 0, 'reconciled');
  if (phase === 'reordered') stages.splice(1, 0, 'provisional');
  for (const when of [...stages, 'exit']) {
    const prior = when === 'exit' ? stages.at(-1) : undefined;
    try {
      execFileSync(
        plan.externalBinaryTarget,
        [
          join(root, 'scripts/tauri-dev-shell-ordinary-fork-pair-probe.cjs'),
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
      control + 'pair.receipts',
      name + ' ' + hash(...args) + '\n',
      { mode: 0o600 },
    );
  const roles = new Map();
  // Claim identities come from the actual repository path. The second
  // generation reads the two checked contexts from the private verifier.
  globalThis.pairProofClaim = (id) => {
    record('claim', id);
    roles.set(id, roles.size === 0 ? 'a' : 'b');
  };
  const role = (job) => {
    if (roles.has(job.contextId)) return roles.get(job.contextId);
    if (generation === 2) {
      for (const actor of ['a', 'b'])
        if (
          fs.readFileSync(control + 'pair-context-' + actor, 'utf8') ===
          hash(job.contextId)
        )
          return actor;
    }
    if (phase === 'replace' && !job.childOwner) return 'c';
    throw Error('owner');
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
      const n = actor === 'a' ? 1 : 2;
      if (point === 'admit-before') record('dispatch', ticket);
      if (generation === 1) {
        const crash =
          point.replace('-', n + '-') === phase ||
          (phase === 'provisional' &&
            point === 'admit-after' &&
            actor === 'b') ||
          (phase === 'overtake' && point === 'admit-after' && actor === 'b');
        // In-transaction faults never wait on pipe I/O. Preceding visible
        // commits are flushed outside SQLite, before the transaction starts.
        if (
          point === 'admit-after' ||
          point === 'last-delta' ||
          point === 'finish-after' ||
          point === 'capture-after'
        )
          await flush();
        if (
          point === 'admit-after' &&
          ((['provisional', 'reordered'].includes(phase) && actor === 'a') ||
            (phase === 'reordered' && actor === 'b') ||
            (phase === 'overtake' && actor === 'b'))
        )
          await hold('capture', job);
        if (crash) {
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
     await writeFile(join(prepared.paths.controlRoot,'fork-pair.phase'),phase,{flag:'wx',mode:0o600});`,
    );
    s = replace(
      s,
      'await prepared.verify();\n            await assertNoRuntimeResidue(',
      `await prepared.verify();
       if(ran && graceful)await (await import('../tauri-dev-shell-ordinary-fork-pair-smoke.mjs')).inspectForkPair(prepared.paths,phase);
       await assertNoRuntimeResidue(`,
    );
    return replace(
      s,
      'bytes += data.length;',
      `bytes += data.length;
      for(const m of data.toString().matchAll(/T52-(?:ready|workspace|proof:[a-z0-9-]+:[a-z0-9-]+):[0-9]{1,3}/g))console.log(m[0]);`,
    );
  });
  await edit(join(files, 'resources/dev-shell/main.js'), (s) => {
    s = replace(
      s,
      '{ stream: true, ordinary: true }',
      `(${proofOptions.toString()})(await (await import('node:fs/promises')).readFile(profileRoot+'/../control/fork-pair.phase','utf8'),generation,profileRoot)`,
    );

    s = replace(
      s,
      'workspaceId === "dev-empty" && turn.idx === 0',
      'this.options.forceTarget(job)',
    );
    const claim = 'async claimForkSeed(contextId, workspaceId) {';
    s = replace(s, claim, claim + ' globalThis.pairProofClaim(contextId);');
    s = replace(
      s,
      'this.options.observeFork?.({ ...input });',
      'this.options.observeFork?.({ ...input },job);',
    );
    const gate = (name) =>
      'await this.options.streamBarrier?.("' + name + '",job);';
    for (const [anchor, step] of [
      ['const started = await this.transaction(', 'admit-before'],
      [
        'const status = await this.finish(job, turn.id, message);',
        'finish-before',
      ],
      ['if (decide() !== decided) throw STOP_BEFORE_COMMIT;', 'finish-during'],
    ])
      s = replace(s, anchor, gate(step) + anchor);
    for (const [from, to] of [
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
    const dispatch = 'self.stream_count.fetch_add(1, Ordering::AcqRel);';
    s = replace(
      s,
      dispatch,
      'crate::workflow_comparison::pair_event((feed,generation),id,c,"",0);' +
        dispatch,
    );
    s = replace(
      s,
      'if ordered {',
      `if ordered {
        let started=frame.payload["kind"]=="started";
        crate::workflow_comparison::pair_event((j.feed,process.sender.generation),&frame.request_id,&j.context,
          if started {frame.payload["turnId"].as_str().unwrap_or("")}else{""}, if j.terminal{4}else if started{2}else{3});`,
    );
    const commit = '// An authenticated project event is correlated with one';
    s = replace(
      s,
      '                        continue;\n                    }\n                    ' +
        commit,
      `                        crate::workflow_comparison::pair_event(scope,&frame.request_id,
            frame.payload["contextId"].as_str().unwrap_or(""),frame.payload["turnId"].as_str().unwrap_or(""),
            if frame.payload["ordinaryCommit"]=="admit"{7}else{8});
            continue;
          }
          ` + commit,
    );
    return replace(
      s,
      'if current {',
      `crate::workflow_comparison::pair_event(scope,&frame.request_id,"","",if !current {255} else {match payload["status"].as_str(){Some("working")=>1,Some("needs_attention")=>5,Some("idle")=>6,_=>255}});
    if current {`,
    );
  });
  const js = await read(join(tools, 'ordinary-fork-pair.js'));
  const rust = await read(join(tools, 'ordinary-fork-pair.rs'));
  const web = join(source, 'workflow_comparison.js');
  const native = join(source, 'workflow_comparison.rs');
  await edit(web, (s) =>
    replace(
      s,
      '  if (document.hidden) return 250;',
      `
    if (document.hidden) return 250;
    ${js}
    if(step.startsWith("proof:")){const [,action,phase]=step.split(":");return _ordinaryForkPair(action,phase);}`,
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
      'Ok(Some(code))=>{ eprintln!("T52-{step}:{code}"); return Ok(code) },',
    );
    s = replace(s, '    Ok(252)', '    eprintln!("T52-{step}:252"); Ok(252)');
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
      let restarts=ordinary_fork_pair(app,state,token)?;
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
        console.log('Checking offline fork-pair ' + phase);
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
      'Offline fork-pair conversation proof passed. Two live replies, terminal orders, explicit Resume, Stop, Force, active close, reload, nineteen crashes and shutdown verified.',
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
      'Offline fork-pair conversation proof failed at ' +
        step +
        ' (' +
        kind +
        ')',
    );
    process.exitCode = 1;
  }
}
