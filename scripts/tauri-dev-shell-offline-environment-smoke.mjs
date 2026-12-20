// Crash controls and the keyboard driver live in a throwaway copy only.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  environmentRecord,
  completedEnvironment,
} from './tauri-workflow/environment-storage.mjs';
import { withPrivateWorkflow } from './tauri-dev-shell-offline-github-smoke.mjs';

export const phases = Object.freeze([
  'lifecycle',
  'keyboard',
  'dirty',
  'cancel',
  'pending',
  'held-reload',
  'held-cancel',
  'reset',
  'first',
  'before',
  'partial',
  'overwrite',
  'staged',
  'after',
  'reset-staged',
  'reset-after',
  'reload',
  'exhausted',
  'shutdown',
]);

function check(ok) {
  if (!ok) throw Error('environment-smoke');
}

export function expectedSlots(phase, grant) {
  check(phases.includes(phase));
  if (phase === 'lifecycle') return completedEnvironment(grant);
  const a = environmentRecord(grant, 1, [[1, 1]]);
  const b = environmentRecord(
    grant,
    2,
    phase.startsWith('reset') ? [] : [[1, 2]],
  );
  if (
    phase.startsWith('held-') ||
    ['dirty', 'cancel', 'pending', 'shutdown'].includes(phase)
  )
    return { a: '', b: '' };
  if (phase === 'first') return { a: '?', b: '' };
  if (phase === 'partial') return { a, b: '?' + b.slice(1, 17) };
  if (phase === 'overwrite') {
    // The positional write stops before truncation. Revision 1's suffix
    // must still follow the unpublished revision 3 reset in the same inode.
    const reset = environmentRecord(grant, 3);
    const cut = reset.indexOf('"checksum"');
    check(cut > 1 && cut < a.length);
    return { a: '?' + reset.slice(1, cut) + a.slice(cut), b };
  }
  if (phase.endsWith('staged')) return { a, b: '?' + b.slice(1) };
  return { a, b: ['keyboard', 'exhausted', 'before'].includes(phase) ? '' : b };
}

function replace(source, anchor, replacement) {
  check(source.split(anchor).length === 2);
  return source.replace(anchor, () => replacement);
}

export function instrumentWriter(source) {
  const active = 'this.active = environmentRequest;';
  // Yield after admission, while the confirmed request still owns its lease.
  // A timeout cannot satisfy the retirement check or release the write.
  source = replace(
    source,
    active,
    active +
      `
    if (environmentRequest.action === 'commit') {
      const fs43 = process.getBuiltinModule('node:fs');
      const control43 = this.store.root + '/control/';
      const phase43 = fs43.readFileSync(control43 + 'environment.phase', 'utf8');
      if (phase43 === 'held-reload' || phase43 === 'held-cancel') {
        const mark43 = name => fs43.writeFileSync(control43 + name, '1', {flag:'wx', mode:0o600});
        const feed43 = this.feed;
        const limit43 = performance.now() + 3000;
        mark43('environment-held');
        while (this.active === environmentRequest && performance.now() < limit43)
          await new Promise(resolve => setTimeout(resolve, 10));
        if (this.active === environmentRequest || performance.now() >= limit43 ||
            (this.feed !== feed43) !== (phase43 === 'held-reload'))
          throw Error('environment-smoke');
        mark43('environment-retired');
      }
    }`,
  );
  const first = 'writeEnvironment(target.fd, "?");';
  const stage = 'writeEnvironment(target.fd, "?" + body);';
  const staged = 'writeEnvironment(target.fd, "!");';
  const after = 'if (environmentContents(target) !== "!" + body)';
  source = replace(
    source,
    first,
    `
    const fs43 = process.getBuiltinModule('node:fs');
    const control43 = this.root+'/control/';
    const phase43=fs43.readFileSync(control43+'environment.phase','utf8');
    if(phase43.startsWith('held-'))
      fs43.writeFileSync(control43+'environment-write','1',{mode:0o600,flag:'wx'});
    const exit43=point=>{
      if(phase43!==point) return;
      fs43.writeFileSync(control43+'environment-exit','1',{mode:0o600,flag:'wx'});
      process.kill(process.pid,'SIGKILL');
    };
    const rev43=JSON.parse(body).revision;
    if(rev43===2)exit43('before');
    ${first}
    if(rev43===1) exit43('first');
    if(rev43===2 && phase43==='partial'){
      writeEnvironment(target.fd,'?'+body.slice(0,16));
      exit43('partial');
    }`,
  );
  source = replace(
    source,
    stage,
    `if(rev43===3 && phase43==='overwrite'){
      const cut43=body.indexOf('"checksum"');
      if(cut43<1)throw Error('environment-smoke');
      writeEnvironment(target.fd,'?'+body.slice(0,cut43));
      exit43('overwrite');
    }
    ${stage}`,
  );
  source = replace(
    source,
    staged,
    `if(rev43===2){exit43('staged'); exit43('reset-staged');}
  ${staged}`,
  );
  return replace(
    source,
    after,
    `if(rev43===2){exit43('after');exit43('reset-after');exit43('reload');}
  ${after}`,
  );
}
async function instrument(dir) {
  const files = join(dir, 'spikes/tauri-dev-shell/src-tauri');
  const tools = join(dir, 'scripts/tauri-workflow');
  const read = (path) => readFile(path, 'utf8');
  const edit = async (path, fn) => writeFile(path, fn(await read(path)));
  // Only the scratch package needs AppKit event constructors. Target the
  // private window directly, without global event injection or permissions.
  await edit(join(files, 'Cargo.toml'), (s) =>
    replace(
      s,
      '"NSSound", "NSWindow"',
      '"NSSound", "NSWindow", "NSEvent", "NSGraphicsContext"',
    ),
  );
  await edit(join(files, 'resources/dev-shell/main.js'), instrumentWriter);
  await edit(join(tools, 'tauri.mjs'), (source) => {
    let s = replace(
      source,
      'openTauri(fixture, signal)',
      'openTauri(fixture, signal, phase)',
    );
    const frame = '    const frame = JSON.stringify({';
    s = replace(
      s,
      frame,
      `    await writeFile(join(prepared.paths.controlRoot,'environment.phase'),phase,{flag:'wx',mode:0o600});
` + frame,
    );
    s = replace(
      s,
      'bytes += data.length;',
      `bytes += data.length;
      for(const m of data.toString().matchAll(/T43-[a-z-]+:[0-9]{1,3}/g)) console.log(m[0]);`,
    );
    const inspect = 'await assertNoRuntimeResidue(';
    return replace(
      s,
      inspect,
      `if(ran && graceful) {
      const {expectedSlots} = await import('../tauri-dev-shell-offline-environment-smoke.mjs');
      if(phase.startsWith('held-'))
        check(!(await readdir(prepared.paths.controlRoot)).includes('environment-write'),'storage');
      await inspectEnvironmentSlots(prepared.paths.runtimeProfileRoot, prepared.environmentPins, expectedSlots(phase,prepared.env[WORKSPACE_REVIEW_ENV]));
    }
    ` + inspect,
    );
  });
  const js = await read(join(tools, 'environment-recovery.js'));
  const anchor = '  switch (step) {';
  await edit(join(files, 'src/workflow_comparison.js'), (s) =>
    replace(
      s,
      anchor,
      js +
        `
    if (step.startsWith('sample-')) return _environmentRecovery(step,{byId,painted,text,enabled,click,seen,overlay});
` +
        anchor,
    ),
  );
  const rust = await read(join(tools, 'environment-recovery.rs'));
  await edit(join(files, 'src/workflow_comparison.rs'), (s) => {
    const begin = s.indexOf('    let count = if token.fixture');
    const end = s.indexOf('    token.send("result", Some(&records))?;');
    check(begin > 0 && end > begin);
    return (
      s.slice(0, begin) +
      `
    let control = token.root()?.join("control");
    let phase = fs::read_to_string(control.join("environment.phase")).map_err(|_| ())?;
    let restarts = environment_recovery(app,state,&control,&phase)?;
    let exhausted = phase == "exhausted";
    if state.snapshot()["restartCount"] != restarts || state.snapshot()["running"] != !exhausted
        || state.snapshot()["circuitOpen"] != exhausted || state.settings_smoke_counts() != (0,0) {
        return Err(());
    }
    let records:Vec<_>=STEPS.iter().map(|step| json!({"id":format!("clean.{step}"),"outcome":"unverified"})).collect();
` +
      s
        .slice(end)
        .replace(
          '!state.shutdown_ack.load(Ordering::Acquire)',
          'state.shutdown_ack.load(Ordering::Acquire) == exhausted',
        )
        .replaceAll(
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
        console.log('Checking offline Environment ' + phase);
        const session = await openTauri(
          'clean',
          AbortSignal.any([signal, AbortSignal.timeout(120000)]),
          phase,
        );
        try {
          const rows = await session.run();
          check(
            rows.length === 17 &&
              rows.every((row) => row.outcome === 'unverified'),
          );
        } finally {
          await session.close();
        }
      }
    });
    console.log(
      'Offline Environment packaged lifecycle, isolation, crash recovery, storage and cleanup passed.',
    );
  } catch (error) {
    const reason = [
      'environment-smoke',
      'agent-storage',
      'tauri-comparison-launch',
      'tauri-comparison-pipe',
      'tauri-comparison-shutdown',
    ].includes(error?.message)
      ? error.message
      : 'verification';
    console.error(
      'Offline Environment proof failed at ' + step + ' (' + reason + ')',
    );
    process.exitCode = 1;
  }
}
