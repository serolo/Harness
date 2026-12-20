// A temporary macOS comparison bundle is the only place that accepts these
// fixed faults. No renderer or launcher option can enable them.
import { execFileSync } from 'node:child_process';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { withPrivateWorkflow } from './tauri-dev-shell-offline-github-smoke.mjs';
import {
  createDevShellStagePlan,
  nativeHostTarget,
} from './tauri-dev-shell-stage.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const crashes = ['add', 'remove', 'readd'].flatMap((action) => [
  action + '-before',
  action + '-after',
]);
const phases = [
  'duplicate',
  'settings-race',
  'shutdown-mutation',
  'shutdown-picker',
  'exhausted',
  'grants',
  'concurrent',
  'reload',
  'live',
  'history',
  'settings',
  ...crashes,
];
function check(ok) {
  if (!ok) throw Error('Registration proof incomplete');
}
function replace(source, key, value) {
  check(source.split(key).length === 2);
  return source.replace(key, () => value);
}

// The launcher calls this after the application and its writer have exited.
// Open only private copies in SQLite, even for read-only queries.
export async function inspectRegistration(paths, phase) {
  check(phases.includes(phase));
  const plan = createDevShellStagePlan({ target: nativeHostTarget() });
  const copy = join(paths.controlRoot, 'exit');
  await mkdir(copy, { mode: 0o700 });
  for (const name of ['app.db', 'app.db-wal']) {
    const path = join(paths.runtimeProfileRoot, name);
    const file = await open(
      path,
      constants.O_RDONLY | constants.O_NONBLOCK | 0x20000000,
    ).catch((error) => {
      if (name === 'app.db-wal' && error.code === 'ENOENT') return null;
      throw error;
    });
    if (!file) continue;
    try {
      const before = await file.stat();
      check(
        before.isFile() &&
          before.uid === process.getuid() &&
          before.nlink === 1 &&
          before.size <= 32 * 1024 * 1024,
      );
      const data = Buffer.alloc(before.size + 1);
      const { bytesRead } = await file.read(data, 0, data.length, 0);
      const after = await lstat(path);
      check(
        bytesRead === before.size &&
          before.ino === after.ino &&
          before.dev === after.dev &&
          before.ctimeMs === after.ctimeMs,
      );
      await writeFile(join(copy, name), data.subarray(0, bytesRead), {
        flag: 'wx',
        mode: 0o600,
      });
    } finally {
      await file.close();
    }
  }
  for (const when of crashes.includes(phase) ? ['barrier', 'exit'] : ['exit']) {
    try {
      execFileSync(
        plan.externalBinaryTarget,
        [
          join(root, 'scripts/tauri-dev-shell-ordinary-registration-probe.cjs'),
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

function instrumentWriter(s) {
  const grant = 'const grant = this.options.ordinary;';
  s = replace(
    s,
    grant,
    grant +
      `
      const fs40 = await import('node:fs/promises');
      const marker40 = name => fs40.writeFile(this.options.destinationParent+'/'+name,'1',{flag:'wx',mode:0o600});
      const phase40 = await fs40.readFile(this.options.destinationParent+'/registration.phase','utf8');
      const crash40 = async () => {await marker40('writer-exit'); process.exit(89);};
      let operation40;
  `,
  );
  const before = 'await this.verify(owner);\n        return pending;';
  s = replace(
    s,
    before,
    `
        const members40 = await tx.selectFrom('projects').select(['id']).execute();
        operation40 = pending.value ? (members40.length===2 ? 'add' : 'readd') : 'remove';
        if(operation40==='add' && ['live','history'].includes(phase40)){
          const children = new WorkspacesRepo(tx);
          const row = await children.create({projectId:pending.value.id, name:'Registration proof',
            branch:'main',baseBranch:'main',harness:'codex',status:'idle'});
          await new TurnsRepo(tx).create({workspaceId:row.id,idx:1,status:'completed'});
          if(phase40==='history') await children.update(row.id,{status:'archived',archivedAt:row.createdAt});
        }
        if(phase40==='duplicate'){
          await new ProjectsRepo(tx).create({name:ONBOARDING_NAME,originUrl:'',
            defaultBranch:FIXTURE_BRANCH,repoPath:this.repository,
            directoryName:ONBOARDING_DIRECTORY+'-'+randomUUID()});
        }
        if(phase40==='settings-race' && operation40==='remove'){
          for(let i=0;i<250 && !this.writeQueued40;i++)
            await new Promise(resolve=>setTimeout(resolve,10));
          if(!this.writeQueued40)throw Error('missing contender');
        }
        if(phase40==='reload'||phase40==='shutdown-mutation'){
          await marker40('transaction-open');
          let retired=false;
          for(let i=0;i<500;i++){
            await new Promise(resolve=>setTimeout(resolve,20));
            try {this.checkOwner(owner);} catch {retired=true;break;}
          }
          if(!retired)throw Error('still active');
          await marker40('retired');
        }
        await this.verify(owner);
        if(phase40===operation40+'-before') await crash40();
        return pending;`,
  );
  const after = 'if (result.changed) this.options.onMembershipChanged?.();';
  s = replace(
    s,
    after,
    `if(phase40===operation40+'-after') await crash40();
      ${after}`,
  );
  const active =
    'if (!removalDecision(children.map((workspace) => workspace.status))) {';
  s = replace(
    s,
    active,
    active +
      `
        if(children.length===1 && children[0].status==='idle') await (await import('node:fs/promises'))
          .writeFile(this.options.destinationParent+'/live-blocked','1',{flag:'wx',mode:0o600});`,
  );
  // Hold removal until a real Settings write reaches the membership queue.
  // The stale write must lose after archive, without creating a Settings row.
  const queued = 'withActiveProject(projectId, operation, owner = "main") {';
  s = replace(
    s,
    queued,
    queued + '\n    if (this.removing40) this.writeQueued40=true;',
  );
  // Both independent requests enter the ordinary serial queue in the same
  // tick. The second must observe the committed row and produce no event.
  const invoke = 'result = await session.registration.invoke(';
  return replace(
    s,
    invoke,
    `
        if(envelope.route==='project:remove' &&
          (await (await import('node:fs/promises')).readFile(session.registration.options.destinationParent+'/registration.phase','utf8'))==='settings-race'){
          session.registration.removing40=true;
          const [remove,write]=await Promise.allSettled([
            session.registration.invoke(envelope.route,envelope.request,envelope.owner),
            session.settings.invoke('settings:setProject',{projectId:envelope.request.projectId,
              keyPath:'scripts.run_mode',value:'concurrent'},envelope.owner)
          ]);
          if(remove.status!=='fulfilled'||write.status!=='rejected'||write.reason?.code!=='not_found')throw Error('race');
          await (await import('node:fs/promises')).writeFile(session.registration.options.destinationParent+'/stale-denied','1',{flag:'wx',mode:0o600});
          result=remove.value;
        }else if(envelope.route==='project:add' && !session.registration.contended40 &&
          (await (await import('node:fs/promises')).readFile(session.registration.options.destinationParent+'/registration.phase','utf8'))==='concurrent'){
          session.registration.contended40=true;
          const send40=()=>session.registration.invoke(envelope.route,envelope.request,envelope.owner);
          const [a,b]=await Promise.all([send40(),send40()]);
          if(!a.id||a.id!==b.id)throw Error('duplicate');
          await (await import('node:fs/promises')).writeFile(session.registration.options.destinationParent+'/same-project','1',{flag:'wx',mode:0o600});
          result=a;
        }else ${invoke}`,
  );
}

async function instrument(dir) {
  const files = join(dir, 'spikes/tauri-dev-shell/src-tauri');
  const source = join(files, 'src');
  const tools = join(dir, 'scripts/tauri-workflow');
  const read = (path) => readFile(path, 'utf8');
  const edit = async (path, transform) =>
    writeFile(path, transform(await read(path)));
  await edit(join(tools, 'tauri.mjs'), (s) => {
    s = replace(
      s,
      'openTauri(fixture, signal)',
      'openTauri(fixture, signal, phase)',
    );
    const frame = '    const frame = JSON.stringify({';
    s = replace(
      s,
      frame,
      `    await writeFile(join(prepared.paths.controlRoot,'registration.phase'),phase,{flag:'wx',mode:0o600});
${frame}`,
    );
    s = replace(
      s,
      'bytes += data.length;',
      `bytes += data.length;
        for(const m of data.toString().matchAll(/T40-[a-z-]+:[0-9]{1,3}/g))console.log(m[0]);`,
    );
    return replace(
      s,
      'await prepared.verify();\n            await assertNoRuntimeResidue(',
      `await prepared.verify();
            if(ran && graceful) await (await import('../tauri-dev-shell-ordinary-registration-smoke.mjs')).inspectRegistration(prepared.paths,phase);
            await assertNoRuntimeResidue(`,
    );
  });
  await edit(join(files, 'resources/dev-shell/main.js'), instrumentWriter);
  const js = await read(join(tools, 'registration-recovery.js'));
  await edit(join(source, 'workflow_comparison.js'), (s) => {
    const anchor = "  const dialog = byId('new-workspace-dialog');";
    return replace(
      s,
      anchor,
      `${js}
    if(step.startsWith('proof-')) return _registrationRecovery(step,{byId,query,text,visible,button,seen,mark,enabled,click});
${anchor}`,
    );
  });
  // A stale grant must be refused by the ordinary expiry check. Only the
  // private copy can move the issued timestamp back, never forward.
  await edit(
    join(source, 'project_registration.rs'),
    (s) =>
      s +
      `
impl ProjectRegistration {
    pub(crate) fn expire_for_proof(&mut self) -> Result<(),()> {
        self.grant.as_mut().ok_or(())?.issued = Instant::now().checked_sub(GRANT_LIFETIME).ok_or(())?;
        Ok(())
    }
}
`,
  );
  await edit(join(source, 'supervisor.rs'), (s) => {
    // Observe the actual callback result, including failure when shutdown
    // revokes the entire registration before finish_pick can run.
    const finish =
      'let result = self\n            .project_registration\n            .lock()';
    s = replace(s, finish, 'let completion = (|| { ' + finish);
    const callback = '.finish_pick(selection, feed, generation)?;';
    s = replace(
      s,
      callback,
      callback +
        `
            Ok::<_,String>(result)
        })();
        #[cfg(feature = "workflow-comparison")]
        crate::workflow_comparison::observe_pick_completion(completion.is_err());
        let result = completion?;`,
    );
    const anchor = 'state.restart_count += 1;';
    return replace(
      s,
      anchor,
      `crate::workflow_comparison::registration_snapshot().map_err(|_|"snapshot failed".to_owned())?;
                ${anchor}`,
    );
  });
  const rust = await read(join(tools, 'registration-recovery.rs'));
  await edit(join(source, 'workflow_comparison.rs'), (s) => {
    const pick = '2 => Ok(Some(path.to_owned())),';
    s = replace(s, pick, pick + '\n        HOLD_PICK => pending_pick(path),');
    const begin = s.indexOf('    let count = if token.fixture');
    const end = s.indexOf('    token.send("result", Some(&records))?;');
    check(begin > 0 && end > begin);
    // Preserve normal shutdown and the external owner's offline guarantees.
    // Private sessions never qualify as paired observations.
    return (
      s.slice(0, begin) +
      `
    let control = token.root()?.join("control");
    let phase = fs::read_to_string(control.join("registration.phase")).map_err(|_| ())?;
    let restarts = registration_recovery(app,state,&control,&phase)?;
    let exhausted = phase == "exhausted";
    if state.snapshot()["restartCount"] != restarts || state.snapshot()["running"] != !exhausted
        || state.snapshot()["circuitOpen"] != exhausted {
        return Err(());
    }
    let records:Vec<_>=STEPS.iter().map(|step| json!({"id":format!("clean.{step}"),"outcome":"unverified"})).collect();
` +
      s
        .slice(end)
        .replace(
          'state.shutdown();',
          'state.shutdown();\n    registration_shutdown(state,&control,&phase)?;',
        )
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
        console.log('Checking registration ' + phase);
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
      'Registration recovery passed. Selection, identity, concurrency, history, Settings, six crash windows, restart exhaustion, shutdown, independent storage checks and cleanup verified.',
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
    console.error('Registration proof failed at ' + step + ' (' + kind + ')');
    process.exitCode = 1;
  }
}
