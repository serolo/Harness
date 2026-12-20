// The only instrumentation is in a throwaway bundle. No normal launch flag,
// command or renderer hook can ask for a fault or obtain paired evidence.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { agentRecord } from './tauri-workflow/agent-storage.mjs';
import { withPrivateWorkflow } from './tauri-dev-shell-offline-github-smoke.mjs';

export const phases = Object.freeze([
  'lifecycle',
  'samples',
  'cancel',
  'switch',
  'close',
  'reload',
  'before',
  'partial',
  'after',
  'exhausted',
  'shutdown',
]);

function check(ok) {
  if (!ok) throw Error('agents-smoke');
}

export function expectedSlots(phase, grant) {
  check(phases.includes(phase));
  const record = (...args) => agentRecord(grant, ...args);
  if (phase === 'lifecycle')
    return { a: record([4], [3, true]), b: record([4], [4]) };
  if (phase === 'samples')
    return { a: record([3]), b: record([2, false, false, true, true]) };
  if (['cancel', 'switch', 'close', 'shutdown'].includes(phase))
    return { a: '', b: '' };
  return {
    a: record([1, true]),
    b:
      phase === 'after'
        ? record([2, true, true])
        : phase === 'partial'
          ? '?'
          : '',
  };
}

function replace(source, anchor, replacement) {
  check(source.split(anchor).length === 2);
  return source.replace(anchor, () => replacement);
}

export function instrumentWriter(source) {
  const gate = 'this.active = request2;';
  const held = `
    const fs42 = process.getBuiltinModule('node:fs');
    const ctl42 = this.store.root+'/control/';
    const phase42 = fs42.readFileSync(ctl42+'agents.phase','utf8');
    const mark42 = name => fs42.writeFileSync(ctl42+name,'1',{flag:'wx',mode:0o600});
    if(action==='complete' && ['cancel','switch','close'].includes(phase42)){
      mark42('agents-held');
      for(let i=0;i<450 && this.active===request2;i++) await new Promise(resolve=>setTimeout(resolve,10));
      if(this.active===request2)throw Error('deadline');
      mark42('agents-retired');
    }`;
  source = replace(source, gate, gate + held);
  const before = 'write(target.fd, "?");';
  source = replace(
    source,
    before,
    `
    const abort42 = point => {
      if(snapshot2.sequence !== 2) return;
      const fs = process.getBuiltinModule('node:fs');
      const control = this.root+'/control/';
      if(fs.readFileSync(control+'agents.phase','utf8')!==point) return;
      fs.writeFileSync(control+'agents-exit','1',{mode:0o600,flag:'wx'});
      process.kill(process.pid,'SIGKILL');
    };
    abort42('before');
    ` + before,
  );
  const mid = 'write(target.fd, "?" + body);';
  const after = 'if (contents(target) !== "!" + body)';
  return replace(
    replace(source, mid, "abort42('partial'); " + mid),
    after,
    "abort42('after'); " + after,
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
      `    await writeFile(join(prepared.paths.controlRoot,'agents.phase'),phase,{flag:'wx',mode:0o600});
` + frame,
    );
    s = replace(
      s,
      'bytes += data.length;',
      `bytes += data.length;
      for(const m of data.toString().matchAll(/T42-[a-z-]+:[0-9]{1,3}/g)) console.log(m[0]);`,
    );
    const inspect = 'await assertNoRuntimeResidue(';
    return replace(
      s,
      inspect,
      `if(ran && graceful) {
      const {expectedSlots} = await import('../tauri-dev-shell-offline-agents-smoke.mjs');
      await inspectAgentSlots(prepared.paths.runtimeProfileRoot, prepared.agentPins, expectedSlots(phase,prepared.env[WORKSPACE_REVIEW_ENV]));
    }
    ` + inspect,
    );
  });
  const js = await read(join(tools, 'agents-recovery.js'));
  const anchor = '  switch (step) {';
  await edit(join(files, 'src/workflow_comparison.js'), (s) =>
    replace(
      s,
      anchor,
      js +
        `
    if (step.startsWith('agents-')) return _agentsRecovery(step,{byId,painted,text,enabled,click,seen,overlay});
` +
        anchor,
    ),
  );
  const rust = await read(join(tools, 'agents-recovery.rs'));
  await edit(join(files, 'src/workflow_comparison.rs'), (s) => {
    const begin = s.indexOf('    let count = if token.fixture');
    const end = s.indexOf('    token.send("result", Some(&records))?;');
    check(begin > 0 && end > begin);
    return (
      s.slice(0, begin) +
      `
    let control = token.root()?.join("control");
    let phase = fs::read_to_string(control.join("agents.phase")).map_err(|_| ())?;
    let restarts = agents_recovery(app,state,&control,&phase)?;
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
        console.log('Checking offline Agents ' + phase);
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
      'Offline Agents packaged lifecycle, isolation, crash recovery, storage and cleanup passed.',
    );
  } catch (error) {
    const reason = [
      'agents-smoke',
      'agent-storage',
      'tauri-comparison-launch',
      'tauri-comparison-pipe',
      'tauri-comparison-shutdown',
    ].includes(error?.message)
      ? error.message
      : 'verification';
    console.error(
      'Offline Agents proof failed at ' + step + ' (' + reason + ')',
    );
    process.exitCode = 1;
  }
}
