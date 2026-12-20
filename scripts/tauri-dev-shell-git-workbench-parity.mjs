#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import {
  createDevShellStagePlan,
  nativeHostTarget,
} from './tauri-dev-shell-stage.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = 'spikes/tauri-dev-shell/git-workbench-rs';
const projection = 'src/main/tauri/devShellGitWorkbenchProjection.ts';
const crate = 'bridge';
const digest = (file) =>
  createHash('sha256').update(readFileSync(file)).digest('hex');
const check = (ok, stage) => {
  if (!ok) {
    step = stage;
    throw new Error(stage);
  }
};
const scratch = mkdtempSync(join(tmpdir(), 'tauri-git-workbench-parity-'));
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
  const parser = 'src/main/tauri/devShellDiffProjection.ts';
  const adapter = source + '/replay.ts';

  const pinned = [
    parser,
    'src/main/ipc/register.ts',
    'src/main/git/index.ts',
    'src/main/diff/index.ts',
    'scripts/tauri-dev-shell-diff-fixture.mjs',
    ...[
      'electron.mjs',
      'fixtures.mjs',
      'heldOut.mjs',
      'reference.mjs',
      'transcript.mjs',
    ].map((file) => source + '/' + file),
  ];
  const sourcesDigest = () =>
    createHash('sha256')
      .update(
        JSON.stringify(pinned.map((file) => [file, digest(join(root, file))])),
      )
      .digest('hex');
  const referenceDigest = sourcesDigest();
  const independentSource = source + '/independent.mjs';
  const independentDigest = digest(join(root, independentSource));
  check(
    referenceDigest ===
      '845ae79a774f83c6b322779f98c48f355cd97914f23c39f68302370caa3ea8a5' &&
      independentDigest ===
        'c92eef209631936ad3b98cb1817b251d163f5686b80837261237516354e75766',
    'reference-sources',
  );
  for (const file of [
    projection,
    parser,
    adapter,
    source + '/fixtures.mjs',
    source + '/heldOut.mjs',
    independentSource,
  ])
    copy(file);
  writeFileSync(
    join(scratch, 'package.json'),
    '{"name":"fixture","private":true,"type":"module"}',
  );
  ra('bridge', '.', adapter, '--kind', 'napi', '--out', crate);
  step = 'prepare';
  buildSync({
    entryPoints: [join(scratch, adapter)],
    bundle: true,
    platform: 'node',
    format: 'esm',
    logLevel: 'silent',
    outfile: join(scratch, 'oracle.mjs'),
  });
  // Keep the actual Electron services in a separate reference process. Capture
  // handlers with a test-only Electron substitute and replay Git observations.
  buildSync({
    entryPoints: [join(root, source, 'reference.mjs')],
    alias: {
      '@shared': join(root, 'src/shared'),
      execa: join(root, source, 'transcript.mjs'),
      electron: join(root, source, 'electron.mjs'),
    },
    external: ['node-pty', 'esbuild', 'better-sqlite3'],
    banner: {
      js: "import {createRequire} from 'node:module'; const require=createRequire(import.meta.url);",
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    logLevel: 'silent',
    outfile: join(scratch, 'reference.mjs'),
  });
  const imports = `import {replay} from './oracle.mjs';
    import {examples} from './${source}/fixtures.mjs';
    import {verifyElectron,gitSamples} from './reference.mjs';`;
  step = 'electron-reference';
  const inputs = run(
    node,
    '--input-type=module',
    '-e',
    imports +
      `
    for(const sample of examples){
      const encoded=JSON.stringify(sample);
      const result=replay(encoded);
      if(!result) throw Error();
      await verifyElectron(sample,result);
      console.log(JSON.stringify({fn:'replay',args:[encoded]}));
    }`,
  );
  const count = inputs.split('\n').length;
  check(
    count >= 32 && new Set(inputs.split('\n')).size === count,
    'recording size',
  );
  const cases = join(scratch, 'inputs.jsonl');
  writeFileSync(cases, inputs + '\n');
  ra('record', crate, '--count', '0', '--inputs', 'inputs.jsonl');
  const here = join(scratch, crate);
  const recording = digest(join(here, 'cases.jsonl'));
  const metadata = JSON.parse(readFileSync(join(here, 'recorded-from.json')));

  check(
    metadata.cases === count &&
      !metadata.dropped &&
      [adapter, projection, parser].every(
        (file) => metadata.file_sha256[file] === digest(join(root, file)),
      ),
    'fingerprint',
  );
  const metadataDigest = digest(join(here, 'recorded-from.json'));
  const inputsDigest = digest(cases);

  check(
    metadata.fingerprint === 'bde5227f4993a77f' &&
      metadataDigest ===
        'c61e6b893c7d815373c3eafa99ad5e51ec08c450a36ef7c758111393b4463257' &&
      inputsDigest ===
        'cecc6e07ded3b1e8f930f907c07141162a158b76c5081c6bda239609834ea81f' &&
      recording ===
        'ef802d2134e4d6ec5a9e4197b7079f512bfe43bb5946767a0ad8e5ec6f4f6a1d',
    'baseline',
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
  ra('build', crate);
  const diff = JSON.parse(ra('diff', crate, '--json'));
  const gate = JSON.parse(ra('gate', crate, '--held-out-seed', '32', '--json'));
  check(
    gate.passed &&
      gate.behavior.matched === count &&
      gate.behavior.total === count &&
      diff.passed === count &&
      diff.total === count &&
      !diff.failed &&
      !diff.missing.length &&
      !diff.recording.problems.length &&
      gate.held_out.seed === 32 &&
      gate.held_out.fresh > 0 &&
      gate.held_out.perturbed > 0 &&
      !gate.held_out.failed &&
      !gate.held_out.accepted &&
      !gate.held_out.ill_typed &&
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

  step = 'valid-held-out';
  const counts = JSON.parse(
    run(
      node,
      '--input-type=module',
      '-e',
      imports +
        `
    import {heldOut} from './${source}/heldOut.mjs';
    import {independent} from './${independentSource}';
    import addon from './bridge/index.cjs';
    const samples=await gitSamples();
    const seen=new Set(examples.map(x=>JSON.stringify(x)));
    for(const sample of [...heldOut,...independent,...samples]){
      const encoded=JSON.stringify(sample);
      const expected=replay(encoded);
      if(!expected || seen.has(encoded)) throw Error();
      await verifyElectron(sample,expected);
      if(addon.replay(encoded)!==expected) throw Error();
      seen.add(encoded);
    }
    console.log(JSON.stringify({additional:heldOut.length,independent:independent.length,git:samples.length}));`,
    ),
  );
  check(
    counts.additional === 36 && counts.independent === 4 && counts.git === 8,
    'independent',
  );
  // Mutations target three independent decisions and always start from
  // the same reviewed source and frozen TypeScript recording.
  const port = join(here, 'src/port.rs');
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
        [adapter, projection, parser].every(
          (file) =>
            metadata.file_sha256[file] === digest(join(scratch, file)) &&
            metadata.file_sha256[file] === digest(join(root, file)),
        ),
      'drift',
    );
    return drift.failed;
  };

  const wrongSource = negativeControl('("HEAD", "index")', '("index", "HEAD")');
  const mergedRows = negativeControl(
    'let mut unstaged = files(x["unstagedNames"].as_str()?, x["unstagedStats"].as_str()?)?;',
    'let mut unstaged = files(x["unstagedNames"].as_str()?, x["unstagedStats"].as_str()?)?; unstaged.retain(|u| !staged.iter().any(|s| s[0] == u[0]));',
  );
  const untrackedStats = negativeControl(
    '[path, null, "added", 0, 0]',
    '[path, null, "added", 1, 0]',
  );
  // Three of the eight rows per graph select Staged, two contain the
  // same path in both areas, and every observation lists untracked data.
  check(
    wrongSource === 18 && mergedRows === 12 && untrackedStats === 48,
    'targeted-drift',
  );
  check(
    sourcesDigest() === referenceDigest &&
      digest(join(root, independentSource)) === independentDigest,
    'reference-drift',
  );
  writeFileSync(port, original);
  ra('build', crate);
  const restored = JSON.parse(ra('diff', crate, '--json'));
  const finalGate = JSON.parse(
    ra('gate', crate, '--held-out-seed', '32', '--json'),
  );
  check(
    finalGate.passed &&
      finalGate.behavior.matched === count &&
      JSON.stringify(finalGate.held_out) === JSON.stringify(gate.held_out) &&
      restored.passed === count &&
      !restored.failed &&
      !restored.missing.length &&
      !restored.recording.problems.length &&
      digest(join(here, 'cases.jsonl')) === recording &&
      digest(join(here, 'recorded-from.json')) === metadataDigest,
    'restore',
  );
  console.log(
    JSON.stringify({
      version,
      ...runtime,
      rust: run('rustc', '-V'),
      fingerprint: metadata.fingerprint,
      inputs: digest(cases),
      recording,
      cli: digest(tool),
      metadataDigest,
      referenceDigest,
      independentDigest,
      lock: digest(join(here, 'Cargo.lock')),
      matched: count,
      heldOut: gate.held_out,
      ...counts,
      differences: 0,
      negativeDetected: { wrongSource, mergedRows, untrackedStats },
    }),
  );
} catch {
  console.error(
    'Offline Git workbench parity failed at ' +
      step +
      '. Check the pinned prerequisites and default dev-shell staging.',
  );
  process.exitCode = 1;
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
