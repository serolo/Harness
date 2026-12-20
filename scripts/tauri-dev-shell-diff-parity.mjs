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
const source = 'spikes/tauri-dev-shell/diff-rs';
const projection = 'src/main/tauri/devShellDiffProjection.ts';
const crate = 'bridge';
const digest = (file) =>
  createHash('sha256').update(readFileSync(file)).digest('hex');
const check = (ok, stage) => {
  if (!ok) {
    step = stage;
    throw new Error(stage);
  }
};
const scratch = mkdtempSync(join(tmpdir(), 'tauri-diff-parity-'));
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

  const pinned = [
    'src/main/git/index.ts',
    'src/main/diff/index.ts',
    'scripts/tauri-dev-shell-diff-fixture.mjs',
    ...['fixtures.mjs', 'heldOut.mjs', 'reference.mjs', 'transcript.mjs'].map(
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
  const independentSource = source + '/independent.mjs';
  const independentDigest = digest(join(root, independentSource));
  check(
    referenceDigest ===
      'af335c6c02bf30ed2b42688d920f2d100fc1c3c098d5a0a445e9c46ebd7eba51' &&
      independentDigest ===
        '7c9b33ffbbed918bb1c30c7d43ee97ea926072cd5a1aeb7883758d681d49a14f',
    'reference-sources',
  );
  for (const file of [
    projection,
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
  // Keep the actual Electron services in a separate reference process. Only
  // execa is mocked. The production Git and diff source files stay unchanged.
  buildSync({
    entryPoints: [join(root, source, 'reference.mjs')],
    alias: {
      '@shared': join(root, 'src/shared'),
      execa: join(root, source, 'transcript.mjs'),
    },
    external: ['node-pty', 'esbuild'],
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
      [adapter, projection].every(
        (file) => metadata.file_sha256[file] === digest(join(root, file)),
      ),
    'fingerprint',
  );
  const metadataDigest = digest(join(here, 'recorded-from.json'));
  const inputsDigest = digest(cases);

  check(
    metadata.fingerprint === 'abbc0ce3ca1bb3d0' &&
      metadataDigest ===
        'c2e1ca6ec0f8791e62663f0f7ca78f1ef1e04cb8a2f434fbd2251f44a3c426ec' &&
      inputsDigest ===
        '25beacf488779f0a6eabb12443fbdff0624012174ce40918908314bda4fd3b1a' &&
      recording ===
        'a16237e6cd6e80fc813c1ff1ba9d10ea369de4292df238cf36008a48dc681018',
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
  const gate = JSON.parse(ra('gate', crate, '--held-out-seed', '31', '--json'));
  check(
    gate.passed &&
      gate.behavior.matched === count &&
      gate.behavior.total === count &&
      diff.passed === count &&
      diff.total === count &&
      !diff.failed &&
      !diff.missing.length &&
      !diff.recording.problems.length &&
      gate.held_out.seed === 31 &&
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
    counts.additional === 36 && counts.independent === 3 && counts.git === 9,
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
        [adapter, projection].every(
          (file) =>
            metadata.file_sha256[file] === digest(join(scratch, file)) &&
            metadata.file_sha256[file] === digest(join(root, file)),
        ),
      'drift',
    );
    return drift.failed;
  };

  const wrongBase = negativeControl('merge.to_owned()', 'String::from("HEAD")');
  const renameSource = negativeControl(
    'by_path.remove(path)?',
    'by_path.remove(old.unwrap_or(path))?',
  );
  const omittedCount = negativeControl(
    'Some((number(s)?, 1))',
    'Some((number(s)?, 0))',
  );
  check(
    sourcesDigest() === referenceDigest &&
      digest(join(root, independentSource)) === independentDigest,
    'reference-drift',
  );
  writeFileSync(port, original);
  ra('build', crate);
  const restored = JSON.parse(ra('diff', crate, '--json'));
  check(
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
      negativeDetected: { wrongBase, renameSource, omittedCount },
    }),
  );
} catch {
  console.error(
    'Offline diff parity failed at ' +
      step +
      '. Check the pinned prerequisites and default dev-shell staging.',
  );
  process.exitCode = 1;
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
