// Crash controls and the keyboard driver live in a throwaway copy only.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  integrationsRecord,
  completedIntegrations,
} from './tauri-workflow/integrations-storage.mjs';
import { withPrivateWorkflow } from './tauri-dev-shell-offline-github-smoke.mjs';

export const phases = Object.freeze([
  'lifecycle',
  'keyboard',
  'samples',
  'section',
  'held-section',
  'acknowledged',
  'cancel',
  'pending',
  'held-reload',
  'held-cancel',
  'logout',
  'first',
  'before',
  'partial',
  'overwrite',
  'staged',
  'after',
  'logout-staged',
  'logout-after',
  'reload',
  'exhausted',
  'shutdown',
]);

function check(ok) {
  if (!ok) throw Error('integrations-smoke');
}

export function expectedSlots(phase, grant) {
  check(phases.includes(phase));
  if (phase === 'lifecycle') return completedIntegrations(grant);
  if (phase === 'samples')
    return {
      a: integrationsRecord(grant, 3, 0),
      b: integrationsRecord(grant, 2, 3),
    };
  if (
    phase.startsWith('held-') ||
    ['section', 'cancel', 'pending', 'shutdown'].includes(phase)
  )
    return { a: '', b: '' };
  if (phase === 'first') return { a: '?', b: '' };
  const a = integrationsRecord(grant, 1, 4);
  const b = integrationsRecord(grant, 2, 4);
  if (phase === 'partial') return { a, b: '?' + b.slice(1, 17) };
  if (phase === 'staged') return { a, b: '?' + b.slice(1) };
  if (phase === 'overwrite' || phase.startsWith('logout')) {
    // The third publication replaces the first connected state in place.
    const logout = integrationsRecord(grant, 3, 0);
    const cut = logout.indexOf('"checksum"');
    check(cut > 1 && cut < a.length);
    if (phase === 'overwrite')
      return { a: '?' + logout.slice(1, cut) + a.slice(cut), b };
    return { a: phase === 'logout-staged' ? '?' + logout.slice(1) : logout, b };
  }
  return {
    a,
    b: ['keyboard', 'acknowledged', 'exhausted', 'before'].includes(phase)
      ? ''
      : b,
  };
}

function replace(source, anchor, replacement) {
  check(source.split(anchor).length === 2);
  return source.replace(anchor, () => replacement);
}

export function instrumentWriter(source) {
  const active = 'this.active = integrationsRequest;';
  // Yield after admission, while the confirmed request still owns its lease.
  // A timeout cannot satisfy the retirement check or release the write.
  source = replace(
    source,
    active,
    active +
      `
    if (integrationsRequest.action === 'complete') {
      const fs44 = process.getBuiltinModule('node:fs');
      const control44 = this.store.root + '/control/';
      const phase44 = fs44.readFileSync(control44 + 'integrations.phase', 'utf8');
      if (phase44.startsWith('held-')) {
        const mark44 = name => fs44.writeFileSync(control44 + name, '1', {flag:'wx', mode:0o600});
        const feed44 = this.feed;
        const limit44 = performance.now() + 3000;
        mark44('integrations-held');
        while (this.active === integrationsRequest && performance.now() < limit44)
          await new Promise(resolve => setTimeout(resolve, 10));
        if (this.active === integrationsRequest || performance.now() >= limit44 ||
            (this.feed !== feed44) !== (phase44 === 'held-reload'))
          throw Error('integrations-smoke');
        mark44('integrations-retired');
      }
    }`,
  );
  const first = 'writeIntegrations(target.fd, "?");';
  const stage = 'writeIntegrations(target.fd, "?" + body);';
  const staged = 'writeIntegrations(target.fd, "!");';
  const after = 'if (integrationsContents(target) !== "!" + body)';
  source = replace(
    source,
    first,
    `
    const fs44 = process.getBuiltinModule('node:fs');
    const control44 = this.root+'/control/';
    const phase44=fs44.readFileSync(control44+'integrations.phase','utf8');
    if(phase44.startsWith('held-'))
      fs44.writeFileSync(control44+'integrations-write','1',{mode:0o600,flag:'wx'});
    const exit44=point=>{
      if(phase44!==point) return;
      fs44.writeFileSync(control44+'integrations-exit','1',{mode:0o600,flag:'wx'});
      process.kill(process.pid,'SIGKILL');
    };
    const rev44=JSON.parse(body).revision;
    if(rev44===2)exit44('before');
    ${first}
    if(rev44===1) exit44('first');
    if(rev44===2 && phase44==='partial'){
      writeIntegrations(target.fd,'?'+body.slice(0,16));
      exit44('partial');
    }`,
  );
  source = replace(
    source,
    stage,
    `if(rev44===3 && phase44==='overwrite'){
      const cut44=body.indexOf('"checksum"');
      if(cut44<1)throw Error('integrations-smoke');
      writeIntegrations(target.fd,'?'+body.slice(0,cut44));
      exit44('overwrite');
    }
    ${stage}`,
  );
  source = replace(
    source,
    staged,
    `if(rev44===2)exit44('staged');
    if(rev44===3)exit44('logout-staged');
  ${staged}`,
  );
  return replace(
    source,
    after,
    `if(rev44===2){exit44('after');exit44('reload');}
    if(rev44===3)exit44('logout-after');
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
      `    await writeFile(join(prepared.paths.controlRoot,'integrations.phase'),phase,{flag:'wx',mode:0o600});
` + frame,
    );
    s = replace(
      s,
      'bytes += data.length;',
      `bytes += data.length;
      for(const m of data.toString().matchAll(/T44-[a-z-]+:[0-9]{1,3}/g)) console.log(m[0]);`,
    );
    const inspect = 'await assertNoRuntimeResidue(';
    return replace(
      s,
      inspect,
      `if(ran && graceful) {
      const {expectedSlots} = await import('../tauri-dev-shell-offline-integrations-smoke.mjs');
      if(phase.startsWith('held-'))
        check(!(await readdir(prepared.paths.controlRoot)).includes('integrations-write'),'storage');
      await inspectIntegrationsSlots(prepared.paths.runtimeProfileRoot, prepared.integrationsPins, expectedSlots(phase,prepared.env[WORKSPACE_REVIEW_ENV]));
    }
    ` + inspect,
    );
  });
  const js = await read(join(tools, 'integrations-recovery.js'));
  const anchor = '  switch (step) {';
  await edit(join(files, 'src/workflow_comparison.js'), (s) =>
    replace(
      s,
      anchor,
      js +
        `
    if (step.startsWith('jira-')) return _integrationsRecovery(step,{byId,text,enabled,overlay});
` +
        anchor,
    ),
  );
  const rust = await read(join(tools, 'integrations-recovery.rs'));
  await edit(join(files, 'src/workflow_comparison.rs'), (s) => {
    const begin = s.indexOf('    let count = if token.fixture');
    const end = s.indexOf('    token.send("result", Some(&records))?;');
    check(begin > 0 && end > begin);
    return (
      s.slice(0, begin) +
      `
    let control = token.root()?.join("control");
    let phase = fs::read_to_string(control.join("integrations.phase")).map_err(|_| ())?;
    let restarts = integrations_recovery(app,state,&control,&phase)?;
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
        console.log('Checking offline Integrations ' + phase);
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
      'Offline Integrations packaged lifecycle, isolation, crash recovery, storage and cleanup passed.',
    );
  } catch (error) {
    const reason = [
      'integrations-smoke',
      'agent-storage',
      'tauri-comparison-launch',
      'tauri-comparison-pipe',
      'tauri-comparison-shutdown',
    ].includes(error?.message)
      ? error.message
      : 'verification';
    console.error(
      'Offline Integrations proof failed at ' + step + ' (' + reason + ')',
    );
    process.exitCode = 1;
  }
}
