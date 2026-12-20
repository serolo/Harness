#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
  existsSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import {
  heldOutCounts,
  readStagingGate,
  StagingGateError,
} from './tauri-dev-shell-git-staging-gate.mjs';
import {
  createDevShellStagePlan,
  nativeHostTarget,
} from './tauri-dev-shell-stage.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = 'spikes/tauri-dev-shell/git-staging-rs';
const projection = 'src/main/tauri/devShellGitStagingProjection.ts';
const crate = 'bridge';
const digest = (file) =>
  createHash('sha256').update(readFileSync(file)).digest('hex');
const check = (ok, stage) => {
  if (!ok) {
    step = stage;
    throw new Error(stage);
  }
};
const scratch = mkdtempSync(join(tmpdir(), 'tauri-git-staging-parity-'));
let step = 'setup';
try {
  const target = nativeHostTarget();
  check(
    target === 'aarch64-apple-darwin' && process.argv.length === 2,
    'platform',
  );
  const plan = createDevShellStagePlan({ target });
  const tool = join(plan.cacheRoot, 'rust-anything-6.1.0');
  const bin = join(scratch, 'bin');
  mkdirSync(bin);
  const node = join(bin, 'node');
  // Extract only the pinned runtime from the launcher's verified distribution.
  check(digest(plan.archivePath) === plan.targetConfig.sha256, 'node-archive');
  execFileSync('/usr/bin/tar', [
    '-xzf',
    plan.archivePath,
    '-C',
    scratch,
    '--strip-components',
    '1',
    plan.targetConfig.archiveRoot + '/bin/node',
  ]);
  check(
    existsSync(tool) &&
      digest(tool) ===
        '3c321bc9fee537892bab135eb84f20675e6c41246af92e9030e8edd1e6ce7e46',
    'cli-digest',
  );
  const env = {
    PATH: [
      bin,
      join(homedir(), '.cargo/bin'),
      '/usr/bin',
      '/bin',
      '/usr/sbin',
      '/sbin',
    ].join(':'),
    HOME: scratch,
    CARGO_HOME: process.env.CARGO_HOME ?? join(homedir(), '.cargo'),
    RUSTUP_HOME: process.env.RUSTUP_HOME ?? join(homedir(), '.rustup'),
    CARGO_NET_OFFLINE: 'true',
    TZ: 'UTC',
    LANG: 'en_US.UTF-8',
  };
  const options = {
    cwd: scratch,
    env,
    encoding: 'utf8',
    timeout: 180000,
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 4 * 1024 * 1024,
  };
  const run = (file, ...args) => execFileSync(file, args, options).trim();
  const ra = (cmd, ...args) => {
    step = cmd;
    return run(tool, cmd, ...args);
  };
  const version = ra('--version');
  check(version === 'rust-anything 6.1.0', 'cli-version');
  const runtime = JSON.parse(
    run(
      node,
      '-p',
      'JSON.stringify({node:process.version,icu:process.versions.icu,locale:new Intl.Collator().resolvedOptions().locale})',
    ),
  );
  check(runtime.node === 'v22.12.0', 'node-version');
  const copy = (file) => {
    const dest = join(scratch, file);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(join(root, file), dest);
  };
  const adapter = source + '/replay.ts';
  const selection = 'src/renderer/features/diff/fixtureGitSelection.ts';
  const decisions = [
    adapter,
    projection,
    selection,
    'src/main/tauri/devShellGitWorkbenchProjection.ts',
    'src/main/tauri/devShellDiffProjection.ts',
    'src/main/tauri/devShellGitWorkbench.ts',
    'src/main/tauri/devShellDiffGit.ts',
    'src/main/error.ts',
    'src/shared/errors.ts',
  ];
  const pinned = [
    ...decisions,
    'src/main/ipc/register.ts',
    'src/main/git/index.ts',
    'src/main/diff/index.ts',
    'src/renderer/features/diff/useGitWorkbench.ts',
    'src/renderer/ipc/index.ts',
    'src/renderer/ipc/transport.ts',
    'scripts/tauri-dev-shell-diff-fixture.mjs',
    'package-lock.json',
    ...['electron.mjs', 'fixtures.mjs', 'heldOut.mjs', 'reference.mjs'].map(
      (file) => source + '/' + file,
    ),
  ];
  const sourcesDigest = () =>
    createHash('sha256')
      .update(
        JSON.stringify(pinned.map((file) => [file, digest(join(root, file))])),
      )
      .digest('hex');
  const referenceDigest = sourcesDigest();
  for (const file of [
    ...decisions,
    source + '/fixtures.mjs',
    source + '/heldOut.mjs',
  ])
    copy(file);
  writeFileSync(
    join(scratch, 'package.json'),
    '{"name":"fixture","private":true,"type":"module"}',
  );
  writeFileSync(
    join(scratch, 'tsconfig.json'),
    '{"compilerOptions":{"paths":{"@shared/*":["./src/shared/*"]}}}',
  );
  ra('bridge', '.', adapter, '--kind', 'napi', '--out', crate);
  step = 'prepare';
  const bundle = {
    bundle: true,
    platform: 'node',
    format: 'esm',
    logLevel: 'silent',
  };
  buildSync({
    ...bundle,
    absWorkingDir: realpathSync(scratch),
    entryPoints: [adapter],
    outfile: 'oracle.mjs',
  });
  // Use real Git, Electron handlers and the live hook. Only the Electron
  // window and DOM are synthetic. No backend credentials or profile are used.
  buildSync({
    ...bundle,
    entryPoints: [join(root, source, 'reference.mjs')],
    alias: {
      '@shared': join(root, 'src/shared'),
      '@renderer': join(root, 'src/renderer'),
      electron: join(root, source, 'electron.mjs'),
    },
    external: ['node-pty', 'esbuild', 'better-sqlite3'],
    banner: {
      js: "import {createRequire} from 'node:module'; const require=createRequire(import.meta.url);",
    },
    outfile: join(scratch, 'reference.mjs'),
  });
  const imports = `
    import {createRequire} from 'node:module';
    import {writeFileSync,readFileSync} from 'node:fs';
    import {deepStrictEqual,ok,strictEqual} from 'node:assert';
    import {replay} from './oracle.mjs';
    import {examples} from './${source}/fixtures.mjs';
    const {JSDOM}=createRequire(${JSON.stringify(join(root, 'package.json'))})('jsdom');
    const dom=new JSDOM();
    globalThis.window=dom.window;
    globalThis.document=dom.window.document;
    const {observations}=await import('./reference.mjs');
    const seen=new Set();
    async function compare(sequences,addon){
      const cases=[];
      for await (const {input,expected} of observations(sequences)) {
        const encoded=JSON.stringify(input);
        ok(!seen.has(encoded));
        seen.add(encoded);
        const actual=replay(encoded);
        ok(actual);
        deepStrictEqual(JSON.parse(actual),expected);
        if(addon) strictEqual(addon.replay(encoded),actual);
        cases.push(JSON.stringify({fn:'replay',args:[encoded]}));
      }
      return cases;
    }
  `;
  const capture = (body) =>
    execFileSync(
      node,
      ['--input-type=module', '-e', imports + body + '\nprocess.exit(0);'],
      {
        ...options,
        env: {
          PATH: '/usr/bin:/bin',
          HOME: scratch,
          TMPDIR: scratch,
          LANG: env.LANG,
          TZ: env.TZ,
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_ATTR_NOSYSTEM: '1',
          GIT_OPTIONAL_LOCKS: '0',
          GIT_ALLOW_PROTOCOL: '',
          GIT_TERMINAL_PROMPT: '0',
          GIT_NO_LAZY_FETCH: '1',
        },
      },
    );
  step = 'electron-reference';
  capture(`
    const cases=await compare(examples);
    writeFileSync('inputs.jsonl',cases.join('\\n')+'\\n',{flag:'wx'});
    dom.window.close();
  `);
  const cases = join(scratch, 'inputs.jsonl');
  const count = readFileSync(cases, 'utf8').trim().split('\n').length;
  check(count >= 32, 'recording size');
  ra(
    'record',
    crate,
    '--count',
    '0',
    '--inputs',
    'inputs.jsonl',
    '--module',
    'oracle.mjs',
  );
  const here = join(scratch, crate);
  const recording = digest(join(here, 'cases.jsonl'));
  const metadata = JSON.parse(readFileSync(join(here, 'recorded-from.json')));
  const metadataDigest = digest(join(here, 'recorded-from.json'));
  const inputsDigest = digest(cases);

  const stable = () =>
    digest(join(here, 'cases.jsonl')) === recording &&
    digest(join(here, 'recorded-from.json')) === metadataDigest &&
    digest(cases) === inputsDigest &&
    decisions.every(
      (file) =>
        metadata.file_sha256[file] === digest(join(root, file)) &&
        metadata.file_sha256[file] === digest(join(scratch, file)),
    ) &&
    metadata.file_sha256['oracle.mjs'] === digest(join(scratch, 'oracle.mjs'));
  check(
    stable() &&
      metadata.cases === count &&
      !metadata.dropped &&
      metadata.runtime.version === runtime.node &&
      metadata.fingerprint === 'fb4ef27b347c2da2' &&
      metadataDigest ===
        '7538bf984048e0b7757396d33012df4a13a81551aaaaddf11f21987090193f99' &&
      inputsDigest ===
        '53e66ba11e19f2df2b5d8c14b92357ac6ebb85073e4d2ace62471ba117cf49b9' &&
      recording ===
        'ac4af476fbca7ddfdb756b68589a2fd97879823de1c8f1ca2c012a090fcb271f',
    'baseline',
  );
  const independentSource = source + '/independent.mjs';
  const independentDigest = digest(join(root, independentSource));
  check(
    referenceDigest ===
      '73ec26a0f4c08e59cd4aa3630733b9073ab2425ec156b72b072668aa2223b116' &&
      independentDigest ===
        'ad860b2ec426abfc5645c1b42872ea4966fff8eb9eaba5bedb7f3ec078e3a62a',
    'reference-sources',
  );
  copy(independentSource);
  // Pin both earlier runners, including their own checked fingerprints.
  // Their full proofs run separately under the serialized validation gate.
  check(
    digest(join(root, 'scripts/tauri-dev-shell-diff-parity.mjs')) ===
      '050aa45c733111e5366c951eacc7e7eb651eeda3efd798cd9bd464a588fdc8e5' &&
      digest(join(root, 'scripts/tauri-dev-shell-git-workbench-parity.mjs')) ===
        'f42ce77f879f041a21e36e50e08d8c83724e12bb8b9f436510757d76c9b92e64',
    'earlier-runners',
  );
  const parser = 'git-workbench-rs/src/port.rs';
  const parserBytes = readFileSync(
    join(root, 'spikes/tauri-dev-shell', parser),
  );
  check(
    createHash('sha256').update(parserBytes).digest('hex') ===
      '343afdadc231bec358bfea8fb3e089172b556065a8058cace0a057250dc805e6',
    'parser',
  );
  // Retain the CLI's recording and metadata but build only audited files.
  rmSync(join(here, 'src'), { recursive: true });
  mkdirSync(join(here, 'src'));
  for (const file of [
    'Cargo.toml',
    'Cargo.lock',
    'index.cjs',
    'build.rs',
    'src/lib.rs',
    'src/port.rs',
  ])
    copyFileSync(join(root, source, file), join(here, file));
  check(
    digest(join(here, 'Cargo.lock')) ===
      'f72b4afc4a4a23a55f93641df26b86035c72bd23db37f4c7d4842a66898f7cd8',
    'pinned-lock',
  );

  // Rust Anything requires a self-contained crate. Inline only the pinned
  // parser at the exact include site so every comparison builds the same code.
  const port = join(here, 'src/port.rs');
  const include = 'include!("../../git-workbench-rs/src/port.rs");';
  const template = readFileSync(port, 'utf8');
  check(template.split(include).length === 2, 'parser-site');
  writeFileSync(
    port,
    template.replace(include, () => parserBytes.toString('utf8')),
  );
  run('rustfmt', '--edition', '2024', port);
  // Held-out inputs load the original .ts dependencies. Node 22.12's
  // default strip-only loader cannot execute their parameter properties.
  const transform = '--node-arg=--experimental-transform-types';
  const compare = () => {
    ra('build', crate);
    const diff = JSON.parse(ra('diff', crate, '--json'));
    step = 'gate';
    const gate = readStagingGate(
      spawnSync(
        tool,
        ['gate', crate, '--held-out-seed', '33', transform, '--json'],
        options,
      ),
    );
    check(
      stable() &&
        gate.passed &&
        gate.behavior.matched === count &&
        gate.behavior.total === count &&
        diff.passed === count &&
        diff.total === count &&
        diff.failed === 0 &&
        !diff.missing.length &&
        !diff.recording.problems.length &&
        gate.held_out.seed === 33 &&
        gate.held_out.fresh > 0 &&
        gate.held_out.perturbed > 0 &&
        gate.held_out.failed === 0 &&
        gate.held_out.accepted === 0 &&
        gate.held_out.ill_typed === 0 &&
        [gate, diff].every(
          (r) =>
            r.comparison.known_diffs === 0 &&
            r.comparison.dropped === 0 &&
            r.progress.known_failing === 0,
        ) &&
        digest(join(here, 'Cargo.lock')) ===
          digest(join(root, source, 'Cargo.lock')),
      'comparison',
    );

    return gate.held_out;
  };
  const heldOut = compare();
  step = 'valid-held-out';
  capture(`
    import {heldOut} from './${source}/heldOut.mjs';
    import {independent} from './${independentSource}';
    import addon from './bridge/index.cjs';
    // A refused observation has no replay value. A rejected operation still
    // carries the original typed error, unchanged index and zero events.
    let invalidInputs=0;
    for(const record of readFileSync('inputs.jsonl','utf8').trim().split('\\n')) {
      const encoded=JSON.parse(record).args[0];
      seen.add(encoded);
      const result=JSON.parse(replay(encoded));
      if(result[0]==='invalid_input'){
        invalidInputs++;
        deepStrictEqual(result[6],[]);
        strictEqual(addon.replay(encoded),replay(encoded));
      }
    }
    const first=JSON.parse(seen.values().next().value);
    const malformed=[{head:null},{current:[null]},{worktree:Array(65).fill(first.worktree[0])},
      {before:[]},{after:[null,'','','','']},{blobs:[]},{blobs:[null,...first.blobs]}];
    for(const patch of malformed){
      const encoded=JSON.stringify({...first,...patch});
      strictEqual(replay(encoded),'');
      strictEqual(addon.replay(encoded),'');
    }
    const extra=await compare(heldOut,addon);
    const independentCases=await compare(independent.map(sample=>[sample]),addon);
    writeFileSync('counts.json',JSON.stringify({additional:extra.length,independent:independentCases.length,invalidInputs,malformedRefused:malformed.length}),{flag:'wx'});
    dom.window.close();
  `);
  const counts = JSON.parse(readFileSync(join(scratch, 'counts.json')));
  check(
    counts.invalidInputs === 10 && counts.malformedRefused === 7,
    'error-coverage',
  );
  check(counts.additional === 8 && counts.independent === 6, 'independent');
  // Mutations target three independent decisions and always start from
  // the same reviewed source and frozen TypeScript recording.
  const original = readFileSync(port, 'utf8');
  const negativeControl = (needle, replacement) => {
    check(original.split(needle).length === 2, 'mutation-point');
    writeFileSync(port, original.replace(needle, replacement));
    ra('build', crate);
    step = 'negative-control';
    const negative = spawnSync(tool, ['diff', crate, '--json'], options);
    const drift = JSON.parse(negative.stdout);
    check(
      negative.status !== null &&
        negative.status !== 0 &&
        drift.failed > 0 &&
        drift.total === count &&
        !drift.missing.length &&
        !drift.recording.problems.length &&
        digest(join(here, 'cases.jsonl')) === recording &&
        digest(join(here, 'recorded-from.json')) === metadataDigest &&
        digest(cases) === inputsDigest &&
        stable() &&
        decisions.every(
          (file) =>
            metadata.file_sha256[file] === digest(join(scratch, file)) &&
            metadata.file_sha256[file] === digest(join(root, file)),
        ),
      'drift',
    );
    return drift.failed;
  };

  const emptyAll = negativeControl(
    'let paths = paths.as_array()?;',
    'let paths = paths.as_array()?; if paths.is_empty() {return Some((Value::Null,source.clone()));}',
  );
  const partialSource = negativeControl(
    'if let Some(entry) = source.get(destination)',
    'let source=if destination=="partial.txt" && area==0 {head}else{source}; if let Some(entry) = source.get(destination)',
  );
  const renameExpansion = negativeControl(
    'let destination = row[0].as_str()?;',
    'let destination = row[0].as_str()?; if let Some(old)=row[1].as_str() {next.insert(old.to_owned(),source.get(old)?.clone());}',
  );
  check(
    emptyAll === 2 && partialSource > 0 && renameExpansion > 0,
    'targeted-drift',
  );
  writeFileSync(port, original);
  const restored = compare();
  check(
    JSON.stringify(restored) === JSON.stringify(heldOut) &&
      sourcesDigest() === referenceDigest &&
      digest(join(root, independentSource)) === independentDigest,
    'restore',
  );
  console.log(
    JSON.stringify({
      version,
      ...runtime,
      rust: run('rustc', '-V'),
      git: run('/usr/bin/git', '--version'),
      fingerprint: metadata.fingerprint,
      inputs: inputsDigest,
      recording,
      cli: digest(tool),
      metadataDigest,
      referenceDigest,
      independentDigest,
      lock: digest(join(here, 'Cargo.lock')),
      port: digest(join(root, source, 'src/port.rs')),
      expanded: digest(port),
      matched: count,
      heldOut: heldOutCounts(heldOut),
      ...counts,
      gitCases: count + counts.independent + counts.additional,
      differences: 0,
      negativeDetected: { emptyAll, partialSource, renameExpansion },
    }),
  );
} catch (failure) {
  if (failure instanceof StagingGateError) console.error(failure.message);
  if (typeof failure.status === 'number')
    console.error(
      JSON.stringify({
        status: failure.status,
        outputBytes: Buffer.byteLength(failure.stdout ?? ''),
        errorBytes: Buffer.byteLength(failure.stderr ?? ''),
      }),
    );
  console.error(
    'Offline Git staging parity failed at ' +
      step +
      '. Check the pinned prerequisites and default dev-shell staging.',
  );
  process.exitCode = 1;
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
