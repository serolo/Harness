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
const crashes = ['create', 'archive', 'restore'].flatMap((action) => [
  action + '-before',
  action + '-after',
]);
const phases = [
  'lifecycle',
  'hidden',
  'missing',
  'cancel',
  'duplicate',
  'dirty',
  'stale',
  'detached',
  'registration',
  'race',
  'restore-race',
  'busy',
  'reload',
  ...crashes,
];
const check = (ok) => {
  if (!ok) throw Error('Project folder proof incomplete');
};
function replace(source, key, value) {
  check(source.split(key).length === 2);
  return source.replace(key, () => value);
}

// Called in the private coordinator after process-tree exit, before its
// ownership-checked cleanup. SQLite opens only private copies.
export async function inspectFolder(paths, phase) {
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
      const probes = [['project-folder', phase]];
      // Use the separate conversation observer to check every durable event,
      // not just the workspace status or the WebView's successful rendering.
      if (phase === 'busy') probes.push(['ordinary-chat', 'reload']);
      for (const [kind, scenario] of probes) {
        execFileSync(
          plan.externalBinaryTarget,
          [
            join(root, 'scripts/tauri-dev-shell-' + kind + '-probe.cjs'),
            join(plan.resourceTarget, 'node_modules/better-sqlite3'),
            join(paths.controlRoot, when, 'app.db'),
            scenario,
            when,
          ],
          {
            timeout: 5000,
            stdio: 'ignore',
            env: { PATH: '/usr/bin:/bin', TMPDIR: tmpdir() },
          },
        );
      }
    } catch {
      throw Error('storage-' + when);
    }
  }
}

async function instrument(dir) {
  const files = join(dir, 'spikes/tauri-dev-shell/src-tauri');
  const source = join(files, 'src');
  const tools = join(dir, 'scripts/tauri-workflow');
  const read = (path) => readFile(path, 'utf8');
  const edit = async (path, fn) => writeFile(path, fn(await read(path)));

  // Only the independent observer accepts exactly one prescribed edit.
  // Keep the original runtime seal, and require the original file identity
  // and every unrelated byte at the barrier and after process-tree exit.
  await edit(join(dir, 'scripts/tauri-dev-shell-workspace-review.mjs'), (s) => {
    // The dirty primary is outside T56's ordinary recipes. Select the legacy
    // T35 grant only after both captures and all Git checks, before the
    // launcher's original exclusive marker creation and single digest.
    const marker = '    const marker = await open(';
    s = replace(
      s,
      marker,
      '    const markerData = folderMarker(sessionRoot, shape, manifest, readme, data);\n' +
        marker,
    );
    s = replace(s, '          ...data,', '          ...markerData,');
    return (
      replace(
        s,
        '  let readme;',
        `
      if (faults.has(root)) {
        const [name, contents] = faults.get(root);
        check(required.has(name));
        required.set(name,contents);
      }
      let readme;`,
      ) +
      `
    import { isDeepStrictEqual } from 'node:util';
    const faults = new Map();
    const pendingDirty = new Map();
    function folderMarker(root, shape, manifest, readme, data) {
      if (!faults.has(root)) return data;
      const pin = pendingDirty.get(root);
      pendingDirty.delete(root);
      check(!shape && pin === digest(JSON.stringify(manifest)) && readme === expected);
      const { combined, ...legacy } = data;
      check(legacy.index === expected && legacy.patch === '' &&
        legacy.status === '## ' + branch + '\\n');
      check(isDeepStrictEqual(combined, {
        kind: 'ordinary',
        recipe: 'clean',
        expected: { list: { baseRef: 'HEAD', headRef: 'HEAD', files: [] }, previews: [] },
        observations: { status: '', names: '', stats: '', heads: { 'README.md': expected }, patches: {} },
      }));
      return legacy;
    }
    export async function dirtyPrimary(root, phase='dirty') {
      check(!faults.has(root));
      const before = capture(root).manifest;
      const detached = phase==='detached';
      const registration = phase==='registration';
      const name = detached ? 'repository/.git/HEAD' : registration
        ? linked+'/gitdir' : 'repository/README.md';
      let head;
      if(detached) {
        const ref = 'repository/.git/refs/heads/main';
        const record = before.find(([relative])=>relative===ref);
        const reader = await open(join(root,ref), constants.O_RDONLY | noFollowAny | constants.O_NONBLOCK);
        try {
          const st = await reader.stat();
          check(st.isFile() && st.nlink===1 && st.size===41 && st.dev===record[1][0] && st.ino===record[1][1]);
          const bytes=Buffer.alloc(42);
          check((await reader.read(bytes,0,42,0)).bytesRead===41);
          head=bytes.subarray(0,41).toString('utf8');
          check(/^[a-f0-9]{40}\\n$/.test(head) && digest(head)===record[2]);
        } finally { await reader.close(); }
      }
      const contents = detached ? head : registration
        ? join(root,tree,'wrong')+'\\n' : expected+'\\nTracked primary edit.\\n';
      const original = before.find(([relative]) => relative === name);
      const file = await open(join(root,name), constants.O_WRONLY | noFollowAny);
      try {
        const st = await file.stat();
        check(st.isFile() && st.nlink===1 && st.uid===process.getuid()
          && JSON.stringify([st.dev,st.ino,st.mode,st.size,st.ctimeMs])===JSON.stringify(original[1]));
        await file.truncate(0);
        await file.writeFile(contents);
      } finally { await file.close(); }
      faults.set(root,[name,contents]);
      const after = capture(root).manifest;
      const changed = after.find(([relative]) => relative === name);
      check(changed[1][3]===Buffer.byteLength(contents) && changed[2]===digest(contents));
      const normalized = rows => JSON.stringify(rows.map(row => row[0]===name ? [name,row[1].slice(0,3)] : row));
      check(normalized(before)===normalized(after));
      const seal = digest(JSON.stringify(after));
      // Only this prelaunch edit has an admission. Preview-time changes
      // authorize exit inspection alone, never another grant.
      if (phase === 'dirty') pendingDirty.set(root, seal);
      return [digest(JSON.stringify(before)),seal];
    }
    `
    );
  });
  await edit(join(tools, 'tauri.mjs'), (s) => {
    s = replace(
      s,
      'async function prepare(sessionRoot, fixture)',
      'async function prepare(sessionRoot, fixture, phase)',
    );
    s = replace(
      s,
      'await prepare(sessionRoot, fixture);',
      'await prepare(sessionRoot, fixture, phase);',
    );
    s = replace(
      s,
      '  const control = await identity(paths.controlRoot, true);',
      `  if (phase==='dirty') await (await import('../tauri-dev-shell-workspace-review.mjs')).dirtyPrimary(sessionRoot);
      const control = await identity(paths.controlRoot, true);`,
    );
    // The external test writer never refreshes the runtime grant. Its expected
    // exit proof differs only by the same bounded edit already checked above.
    const prepared =
      '  const original = await snapshot();\n  const grant = await prepareWorkspaceReview(sessionRoot);';
    s = replace(
      s,
      prepared,
      prepared +
        `
      let exitSeal = original;
      const changePreview = async (signal) => {
        const ready = join(paths.controlRoot,'preview-pending');
        for(let n=0;n<750;n++){
          signal.throwIfAborted();
          if((await readdir(paths.controlRoot)).includes('preview-pending'))break;
          await pause(20);
        }
        await identity(ready);
        check((await lstat(ready)).size===0 && (await snapshot())===original,'preview');
        const [before,after] = await (await import('../tauri-dev-shell-workspace-review.mjs')).dirtyPrimary(sessionRoot,phase);
        const [initial,source] = JSON.parse(original);
        check(initial===before && before!==after,'preview-edit');
        exitSeal=JSON.stringify([after,source]);
        check((await snapshot())===exitSeal,'preview-seal');
        await writeFile(join(paths.controlRoot,'preview-edited'),'',{flag:'wx',mode:0o600});
      };`,
    );
    s = replace(
      s,
      '    verify: async () =>\n      check(\n        (await identity(paths.controlRoot, true)) === control &&\n          (await snapshot()) === original &&',
      `    changePreview,
      verify: async () =>
        check(
          (await identity(paths.controlRoot, true)) === control &&
            (await snapshot()) === exitSeal &&`,
    );
    s = replace(
      s,
      "const records = await pipe.ask('start ' + challenge);",
      `const [observations,edit] = await Promise.allSettled([
        pipe.ask('start ' + challenge),
        ['stale','detached','registration'].includes(phase) ? prepared.changePreview(signal) : Promise.resolve(),
      ]);
      if(edit.status==='rejected')throw edit.reason;
      if(observations.status==='rejected')throw observations.reason;
      const records = observations.value;`,
    );
    s = replace(
      s,
      'openTauri(fixture, signal)',
      'openTauri(fixture, signal, phase)',
    );
    s = replace(
      s,
      '    const frame = JSON.stringify({',
      '    await writeFile(join(prepared.paths.controlRoot,"folder.phase"),phase,{flag:"wx",mode:0o600});\n    const frame = JSON.stringify({',
    );
    s = replace(
      s,
      'bytes += data.length;',
      `bytes += data.length;
      for(const m of data.toString().matchAll(/T39-[a-z-]+:[0-9]{1,3}/g))console.log(m[0]);`,
    );
    return replace(
      s,
      'await prepared.verify();\n            await assertNoRuntimeResidue(',
      `await prepared.verify();
      if(ran && graceful)await (await import('../tauri-dev-shell-project-folder-smoke.mjs')).inspectFolder(prepared.paths,phase);
      await assertNoRuntimeResidue(`,
    );
  });
  await edit(join(files, 'resources/dev-shell/main.js'), (s) => {
    // Both requests enter the actual lifecycle queue synchronously, before
    // the first transaction can begin. Only the renderer's request may win.
    const stream = 'async runStream(route, rawRequest, owner, signal, sink) {';
    s = replace(
      s,
      stream,
      `
      async proveContention(phase, owner, start) {
        const io = await import('node:fs/promises');
        const control = this.authority.repositoryRoot+'/../control/';
        if((await io.readFile(control+'folder.phase','utf8'))!==phase)return start();
        const winner = start();
        let chunks=0;
        const rival = this.runStream('workspace:create',
          {projectId:'dev-project',location:'project',sourceKind:'branch',name:'Another sample'},
          owner,new AbortController().signal,{chunk(){chunks++},isCancelled(){return false}});
        const [first,second] = await Promise.allSettled([winner,rival]);
        requireState(first.status==='fulfilled' && !chunks && second.status==='rejected'
          && second.reason instanceof AppError && second.reason.code==='conflict'
          && second.reason.message==='The project folder or workspace name is already in use.');
        await io.writeFile(control+'rival-denied','1',{flag:'wx',mode:0o600});
        return first.value;
      }
      ${stream}`,
    );
    const restore =
      'return this.serial(() => this.restore(rawRequest, owner));';
    s = replace(
      s,
      restore,
      `return this.proveContention('restore-race', owner, () => this.serial(() => this.restore(rawRequest, owner)));`,
    );
    const originalQueue =
      /await this\.serial\(async \(\) => \{\s+if \(route === "workspace:create"\) \{[\s\S]{1,300}?\n {4}\}\);/.exec(
        s,
      );
    check(originalQueue);
    s = replace(
      s,
      originalQueue[0],
      `
      const start = () => ${originalQueue[0].slice('await '.length)}
      if (route==='workspace:create' && rawRequest?.location==='project' && rawRequest?.name==='Project sample')
        return this.proveContention('race',owner,start);
      return start();`,
    );
    // Keep the real reply active across the renderer's competing create.
    // Release only after a conflict from the original chat mutation guard.
    const fragment =
      'await pause(job, index === 0 ? FIRST_DELTA_MS : PACE_MS);';
    s = replace(
      s,
      fragment,
      `
      if(this.options.ordinary && index===2){
        const io = await import('node:fs/promises');
        const control = this.workspace.root+'/control/';
        if(await io.readFile(control+'folder.phase','utf8')==='busy'){
          for(let n=0;n<350;n++){
            if((await io.readdir(control)).includes('busy-denied'))break;
            await new Promise(resolve=>setTimeout(resolve,20));
          }
          requireStream((await io.readdir(control)).includes('busy-denied'));
        }
      }
      ${fragment}`,
    );
    const idle =
      'async create(raw, owner, signal, sink) {\n    this.assertChatIdle();';
    s = replace(
      s,
      idle,
      `async create(raw,owner,signal,sink) {
      try{this.assertChatIdle();}
      catch(error){
        if(this.dependencies.chatBusy?.() && raw?.location==='project' && raw?.name==='Another sample'
          && error instanceof AppError && error.code==='conflict' && error.message==='Stop the offline reply before changing the workspace.'){
          const io = await import('node:fs/promises');
          const control = this.authority.repositoryRoot+'/../control/';
          if(await io.readFile(control+'folder.phase','utf8')==='busy')
            await io.writeFile(control+'busy-denied','1',{flag:'wx',mode:0o600});
        }
        throw error;
      }`,
    );
    // Hold only a valid, confirmed archive between preview and revalidation.
    // The ordinary verifier must specifically reject the changed fingerprint.
    const preview =
      'const lease = this.lease;\n    this.lease = void 0;\n    const before = this.checkout();';
    s = replace(
      s,
      preview,
      `const lease = this.lease;
      this.lease = void 0;
      const staleFs = await import('node:fs/promises');
      const staleDir = this.repository+'/../control/';
      const damage = action==='archive' && await staleFs.readFile(staleDir+'folder.phase','utf8');
      const stale = ['stale','detached','registration'].includes(damage);
      if(stale){
        requireState(lease?.owner===owner && lease.fingerprint===this.checkout().fingerprint);
        await staleFs.writeFile(staleDir+'preview-pending','',{flag:'wx',mode:0o600});
        for(let n=0;n<250;n++){
          if((await staleFs.readdir(staleDir)).includes('preview-edited'))break;
          await new Promise(resolve=>setTimeout(resolve,20));
        }
        requireState((await staleFs.readdir(staleDir)).includes('preview-edited'));
      }
      let before;
      try { before = this.checkout(); }
      catch(error) {
        if((damage==='detached'||damage==='registration') && error.code==='conflict'
          && lease.expiresAt>this.now() && isDeepStrictEqual(lease.row,operation.row))
          await staleFs.writeFile(staleDir+'stale-refused','1',{flag:'wx',mode:0o600});
        throw error;
      }`,
    );
    const validation =
      'await verifyLease();\n    const result = await this.grant.database.transaction().execute(async (tx) => {';
    s = replace(
      s,
      validation,
      `
      try { await verifyLease(); }
      catch (error) {
        if(damage==='stale' && error.code==='conflict' && lease.expiresAt>this.now() && lease.fingerprint!==before.fingerprint
            && isDeepStrictEqual(lease.row,operation.row))
          await staleFs.writeFile(staleDir+'stale-refused','1',{flag:'wx',mode:0o600});
        throw error;
      }
      const result = await this.grant.database.transaction().execute(async (tx) => {`,
    );
    const conflict = 'if (!decision.ok)';
    s = replace(
      s,
      conflict,
      `
      const proofFs = await import('node:fs/promises');
      const proofDir = this.repository+'/../control/';
      const proofPhase = await proofFs.readFile(proofDir+'folder.phase','utf8');
      const markProof = name => proofFs.writeFile(proofDir+name,'1',{flag:'wx',mode:0o600});
      if (proofPhase==='duplicate' && action==='create' && operation.name==='Another sample'
        && !decision.ok && decision.code==='conflict' && live.some(row=>row.location==='project')
        && !live.some(row=>row.name===operation.name)) await markProof('folder-conflict');
      ${conflict}`,
    );
    // Pause after SQLite has inserted the uncommitted row. The real signal
    // must be aborted by the dialog and the ordinary check must roll it back.
    const boundary =
      /await verifyLease\(\);\s+check\d*\(\);\s+requireState\(this.checkout\(\).fingerprint === before.fingerprint\);/.exec(
        s,
      );
    check(boundary);
    s = replace(
      s,
      boundary[0],
      `
      if (['cancel','reload'].includes(proofPhase) && action==='create') {
        if (!signal || signal.aborted) throw Error('unexpected signal');
        await markProof('transaction-open');
        for(let n=0; !signal.aborted && n<600; n++) await new Promise(resolve => setTimeout(resolve,20));
        if(!signal.aborted) throw Error('cancel timeout');
        await markProof('signal-aborted');
      }
      ${boundary[0]}`,
    );
    const exit = (when) =>
      `if ((await (await import('node:fs/promises')).readFile(this.repository+'/../control/folder.phase','utf8'))===action+'-${when}')process.exit(89);`;
    const pre =
      'requireState(this.checkout().fingerprint === before.fingerprint);';
    const post =
      'requireState(\n      isDeepStrictEqual(await this.deps.workspaces.getById(result.id), result)';
    return replace(
      replace(s, pre, pre + '\n' + exit('before')),
      post,
      exit('after') + '\n' + post,
    );
  });
  const js = await read(join(tools, 'project-folder-recovery.js'));
  await edit(join(source, 'workflow_comparison.js'), (s) => {
    const folder = "  if (step.startsWith('folder-')) {";
    s = replace(
      s,
      "case 'folder-selected':",
      `
      case 'folder-rested':
        return seen('archive-confirmed') && active && chosen() && !byId('workspace-archive-dialog') && !toggle ? 1 : 0;
      case 'folder-selected':`,
    );
    s = replace(
      s,
      folder,
      `  if (['folder-dirty','folder-hide-project','folder-hide-worktree','folder-hide-both','folder-duplicate','folder-cancel','folder-close','folder-chat'].includes(step))
        return _folderNegative(step,{seen,mark,byId,click,text,button,enabled,dialog,project,projectForm});
      ${folder}`,
    );
    const confirm =
      "click('archive-confirmed', byId('workspace-archive-confirm', panel));";
    s = replace(
      s,
      confirm,
      `
      if(text(panel).includes('1 uncommitted file will remain in the preserved checkout.'))mark('dirty-warning');
      ${confirm}`,
    );
    return replace(
      s,
      "  if (step === 'ready') {",
      js +
        `
    if(step==='preview-reply'){
      if(seen('chat-partial'))return 1;
      step='chat-submit';
    }
    if(step.startsWith('crash-')){
       const result=_folderRecovery(step,seen);
       if(typeof result==='number')return result;
       step=result;
    }
    if (step === 'ready') {`,
    );
  });
  const rust = await read(join(tools, 'project-folder-recovery.rs'));
  await edit(join(source, 'workflow_comparison.rs'), (s) => {
    const rows = 'let rows = list.as_array().ok_or(())?;';
    s = replace(s, rows, 'let list = observed_rows(list)?; ' + rows);
    s = replace(
      s,
      'Ok(Some(code)) => return Ok(code),',
      'Ok(Some(code)) => {eprintln!("T39-{}:{code}",step.split(\':\').next().unwrap());return Ok(code)},',
    );
    s = replace(
      s,
      '    Ok(252)',
      '    eprintln!("T39-{}:252",step.split(\':\').next().unwrap());Ok(252)',
    );
    const a = s.indexOf('    let count = if token.fixture');
    const b = s.indexOf('    let expected = usize::from(saved);');
    check(a > 0 && b > a);
    return (
      s.slice(0, a) +
      `
      let restarts=recovery(app,state,token)?;
      let records:Vec<_>=STEPS.iter().map(|step|json!({"id":format!("clean.{step}"),"outcome":"unverified"})).collect();
      let saved=false;
    ` +
      s
        .slice(b)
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
        console.log('Checking project folder ' + phase);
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
      'Project folder proof passed. Lifecycle, hidden controls, missing row, cancellation, duplicate, dirty checkout, stale preview, detached HEAD, invalid registration, concurrent create and restore, chat contention, stale reload, six crash windows, recovery, independent storage and cleanup verified.',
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
    console.error('Project folder proof failed at ' + step + ' (' + kind + ')');
    process.exitCode = 1;
  }
}
