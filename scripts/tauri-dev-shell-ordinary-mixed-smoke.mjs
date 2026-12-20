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
  'admit1-before',
  'admit1-after',
  'admit2-before',
  'admit2-after',
  'capture-during',
  'capture-after',
  'finish1-before',
  'finish1-after',
  'finish2-before',
  'finish2-after',
];
const phases = [
  'ab',
  'ba',
  'reverse',
  'pending',
  'siblings',
  'source',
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
  if (!ok) throw Error('Offline mixed conversation proof incomplete');
};
function replace(source, key, value) {
  check(source.split(key).length === 2);
  return source.replace(key, () => value);
}

// Called in the private coordinator after process-tree exit, before its
// ownership-checked cleanup. SQLite opens only private copies.
export async function inspectMixed(paths, phase) {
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
  if (!/^(admit|capture)/u.test(phase)) stages.push('live');
  if (crashes.includes(phase)) stages.push('barrier');
  if (phase === 'stream') stages.push('resumed');
  if (phase === 'capture-during') stages.push('reconciled');
  for (const when of [...stages, 'exit']) {
    const prior = when === 'exit' ? stages.at(-1) : undefined;
    try {
      execFileSync(
        plan.externalBinaryTarget,
        [
          join(root, 'scripts/tauri-dev-shell-ordinary-mixed-probe.cjs'),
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
  const hash = (value) =>
    process
      .getBuiltinModule('crypto')
      .createHash('sha256')
      .update(JSON.stringify(value))
      .digest('hex');
  const control = profileRoot + '/../control/';
  const record = (name, ...values) =>
    fs.appendFileSync(
      control + 'mixed.receipts',
      name + (values.length ? ' ' + hash(values) : '') + '\n',
      { mode: 0o600 },
    );
  globalThis.mixedProofClaim = () => record('claim');
  // Forced exit can discard queued pipe writes. A zero-byte write orders
  // its callback after all preceding authenticated frames without emitting
  // a frame itself. Never wait inside an uncommitted fault window.
  const flushFrames = () =>
    new Promise((resolve) => {
      process.stdout.write('', (error) => {
        if (error) process.exit(90);
        resolve();
      });
    });
  let admission = 0,
    terminal = 0;
  return {
    stream: true,
    ordinary: true,
    holdStop: phase.startsWith('force-'),
    forceChild: phase === 'force-b',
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
    observeResume({ prompt, recovered, sessionId }) {
      const history = JSON.stringify([
        { role: 'user', content: 'Alpha' },
        { role: 'assistant', content: 'Development ' },
      ]);
      if (
        !['stop-a', 'stream'].includes(phase) ||
        sessionId !== null ||
        !recovered ||
        !prompt.includes('\n' + history + '\n') ||
        prompt.includes('Bravo') ||
        prompt.includes('Branch')
      )
        throw Error('resume');
      record('ordinary-resume');
    },
    async streamBarrier(point, job) {
      if (!fs.existsSync(control + 'armed')) return;
      if (generation === 1) {
        if (point === 'last-delta' && phase.startsWith('finish'))
          await flushFrames();
        if (point === 'before') admission++;
        if (point === 'ending') terminal++;
        if (
          (point === 'before' && phase === 'admit' + admission + '-before') ||
          (['started', 'child-admitted'].includes(point) &&
            phase === 'admit' + admission + '-after') ||
          (point === 'child-during-capture' && phase === 'capture-during') ||
          (point === 'child-captured' && phase === 'capture-after') ||
          (point === 'ending' && phase === 'finish' + terminal + '-before') ||
          (point === 'terminal' && phase === 'finish' + terminal + '-after')
        ) {
          if (point === 'started' || point === 'terminal') await flushFrames();
          record('fault', phase, point);
          process.exit(89);
        }
      }
      if (point !== 'published') return;
      const role = job.childOwner ? 'b' : 'a';
      record('partial', generation, job.contextId, role);
      const limit = Date.now() + 16000;
      while (
        job.phase === 'running' &&
        !fs.existsSync(control + 'release-' + role) &&
        !fs.existsSync(control + 'release-both')
      ) {
        if (Date.now() >= limit) throw Error('timeout');
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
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
     await writeFile(join(prepared.paths.controlRoot,'mixed.phase'),phase,{flag:'wx',mode:0o600});`,
    );
    s = replace(
      s,
      'await prepared.verify();\n            await assertNoRuntimeResidue(',
      `await prepared.verify();
       if(ran && graceful)await (await import('../tauri-dev-shell-ordinary-mixed-smoke.mjs')).inspectMixed(prepared.paths,phase);
       await assertNoRuntimeResidue(`,
    );
    return replace(
      s,
      'bytes += data.length;',
      `bytes += data.length;
      for(const m of data.toString().matchAll(/T51-(?:ready|workspace|proof:[a-z0-9-]+:[a-z0-9-]+):[0-9]{1,3}/g))console.log(m[0]);`,
    );
  });
  await edit(join(files, 'resources/dev-shell/main.js'), (s) => {
    s = replace(
      s,
      '{ stream: true, ordinary: true }',
      `(${proofOptions.toString()})(await (await import('node:fs/promises')).readFile(profileRoot+'/../control/mixed.phase','utf8'),generation,profileRoot)`,
    );
    s = replace(
      s,
      'workspaceId === "dev-empty" && turn.idx === 0',
      'Boolean(job.childOwner) === this.options.forceChild',
    );
    const claim = 'async claimForkSeed(contextId, workspaceId) {';
    s = replace(s, claim, claim + ' globalThis.mixedProofClaim();');
    const delta = 'chunk({ kind: "event", event: { kind: "text", delta } });';
    s = replace(
      s,
      delta,
      delta +
        '\n        if(index===0)await this.options.streamBarrier?.("published",job);' +
        '\n        if(index===fragments.length-1)await this.options.streamBarrier?.("last-delta");',
    );
    const ending = 'if (decide() !== decided) throw STOP_BEFORE_COMMIT;';
    return replace(
      s,
      ending,
      'await this.options.streamBarrier?.("ending");' + ending,
    );
  });
  await edit(join(source, 'supervisor.rs'), (s) => {
    const dispatch = 'self.stream_count.fetch_add(1, Ordering::AcqRel);';
    s = replace(
      s,
      dispatch,
      'crate::workflow_comparison::mixed_dispatch(id, c);' + dispatch,
    );
    s = replace(
      s,
      'if ordered {',
      `if ordered {
       crate::workflow_comparison::mixed_frame(&frame.request_id, &j.context, if j.terminal{4}else if frame.payload["kind"]=="started"{2}else{3});`,
    );
    return replace(
      s,
      'if current {',
      `crate::workflow_comparison::mixed_event(&frame.request_id, if !current {0} else {match payload["status"].as_str(){Some("working")=>1,Some("needs_attention")=>5,Some("idle")=>6,_=>0}});
       if current {`,
    );
  });
  const js = await read(join(tools, 'ordinary-mixed.js'));
  const rust = await read(join(tools, 'ordinary-mixed.rs'));
  const web = join(source, 'workflow_comparison.js');
  const native = join(source, 'workflow_comparison.rs');
  await edit(web, (s) =>
    replace(
      s,
      '  if (document.hidden) return 250;',
      `
    if (document.hidden) return 250;
    ${js}
    if(step.startsWith("proof:")){const [,action,phase]=step.split(":");return _ordinaryMixed(action,phase);}`,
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
      'Ok(Some(code))=>{ eprintln!("T51-{step}:{code}"); return Ok(code) },',
    );
    s = replace(s, '    Ok(252)', '    eprintln!("T51-{step}:252"); Ok(252)');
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
      let restarts=ordinary_mixed(app,state,token)?;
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
        console.log('Checking offline mixed ' + phase);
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
      'Offline mixed conversation proof passed. Two live replies, terminal orders, explicit Resume, Stop, Force, active close, reload, eleven crashes and shutdown verified.',
    );
  } catch (error) {
    const kind = [
      'storage-seed',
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
      : 'verification';
    console.error(
      'Offline mixed conversation proof failed at ' + step + ' (' + kind + ')',
    );
    process.exitCode = 1;
  }
}
