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
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createDevShellStagePlan,
  nativeHostTarget,
} from './tauri-dev-shell-stage.mjs';

const shell = fileURLToPath(
  new URL('../spikes/tauri-dev-shell/', import.meta.url),
);
const source = join(shell, 'analytics-rs');
const projection = 'src-tauri/src/analytics_projection.rs';
const crate = 'bridge';
const adapter = 'replay.ts';
const count = 49;
const buildFiles = [
  'Cargo.toml',
  'Cargo.lock',
  'build.rs',
  'index.cjs',
  'src/lib.rs',
  'src/port.rs',
];
const fixtures = ['fixtures.mjs', 'independent.mjs'];
const files = [...buildFiles, ...fixtures, 'reference.mjs', adapter];
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const digest = (file) => hash(readFileSync(file));
const sourceDigest = () =>
  hash(JSON.stringify(files.map((file) => [file, digest(join(source, file))])));
const pins = {
  fingerprint: 'ed787be175c6f173',
  recording: 'edd3f6451cb240944242bacc73d0a8046ea7599ff4c0083420b79f436ec78c1a',
  metadataDigest:
    '7467f119e01859042e5ac6bbdb1a377287404a2d999f1a844ab5459f7a536cce',
  sources: 'e85c474fd8d87f873bf88bfbce2282af6c9a2787d7950f059078be29b9b8d361',
  projection:
    '994527ec59d19efea6a8114372bb3d3ee96ec1ef0e68511ceccadfd93ddc8046',
  adapter: '6f5b280f077864ddad3191f8bf2f8729b53d0177d589d425f672fb560d279a3f',
  inputs: 'c3ef1fbc32cff1848b7246bf7264ef0e8b3e683fb6076ea2567ff7b6be993b1e',
  cli: '3c321bc9fee537892bab135eb84f20675e6c41246af92e9030e8edd1e6ce7e46',
  lock: 'f72b4afc4a4a23a55f93641df26b86035c72bd23db37f4c7d4842a66898f7cd8',
};
let step = 'setup';
function check(ok, stage) {
  if (!ok) {
    step = stage;
    throw new Error(stage);
  }
}

async function verify(scratch) {
  const target = nativeHostTarget();
  check(
    target === 'aarch64-apple-darwin' && process.argv.length === 2,
    'platform',
  );
  const plan = createDevShellStagePlan({ target });
  const bin = join(scratch, 'bin');
  mkdirSync(bin);
  const node = join(bin, 'node');
  const tool = join(bin, 'rust-anything');
  const options = {
    cwd: scratch,
    env: {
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
    },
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
  step = 'prerequisites';
  check(digest(plan.archivePath) === plan.targetConfig.sha256, 'node-archive');
  run(
    '/usr/bin/tar',
    '-xzf',
    plan.archivePath,
    '-C',
    scratch,
    '--strip-components',
    '1',
    plan.targetConfig.archiveRoot + '/bin/node',
  );
  copyFileSync(join(plan.cacheRoot, 'rust-anything-6.1.0'), tool);
  check(digest(tool) === pins.cli, 'cli-digest');
  const version = ra('--version');
  const runtime = run(node, '--version');
  check(
    version === 'rust-anything 6.1.0' && runtime === 'v22.12.0',
    'versions',
  );

  step = 'reference';
  check(
    digest(
      new URL('./tauri-dev-shell-git-staging-gate.mjs', import.meta.url),
    ) === 'c1f1ba258a36d179cf4b2c1afc0fe1de0811859b5833a7869ff9ea5bf61b77bd',
    'gate-reader',
  );
  const { readStagingGate, StagingGateError } =
    await import('./tauri-dev-shell-git-staging-gate.mjs');
  check(
    sourceDigest() === pins.sources &&
      digest(join(shell, projection)) === pins.projection,
    'reference-digests',
  );
  const { replaySource, replayModule } =
    await import('../spikes/tauri-dev-shell/analytics-rs/reference.mjs');
  writeFileSync(join(scratch, adapter), replaySource());
  check(digest(join(scratch, adapter)) === pins.adapter, 'adapter');
  writeFileSync(
    join(scratch, 'package.json'),
    '{"name":"fixture","private":true,"type":"module"}',
  );
  ra('bridge', '.', adapter, '--kind', 'napi', '--out', crate);
  step = 'inputs';
  writeFileSync(join(scratch, 'oracle.mjs'), replayModule());
  for (const file of fixtures)
    copyFileSync(join(source, file), join(scratch, file));
  const evaluate = (script) =>
    run(
      node,
      '--input-type=module',
      '-e',
      "import { replay } from './oracle.mjs';\n" + script,
    );
  const inputs = evaluate(`
    import {examples} from './fixtures.mjs';
    for(const sample of examples) {
      const encoded=JSON.stringify(sample);
      if(!replay(encoded)) throw new Error();
      console.log(JSON.stringify({fn:'replay',args:[encoded]}));
    }`);
  const cases = join(scratch, 'inputs.jsonl');
  writeFileSync(cases, inputs + '\n');
  check(
    inputs.split('\n').length === count &&
      new Set(inputs.split('\n')).size === count &&
      digest(cases) === pins.inputs,
    'inputs',
  );
  ra('record', crate, '--count', '0', '--inputs', 'inputs.jsonl');
  const here = join(scratch, crate);
  const metadata = JSON.parse(readFileSync(join(here, 'recorded-from.json')));
  const recording = digest(join(here, 'cases.jsonl'));
  const metadataDigest = digest(join(here, 'recorded-from.json'));
  check(
    metadata.cases === count &&
      !metadata.dropped &&
      metadata.fingerprint === pins.fingerprint &&
      recording === pins.recording &&
      metadataDigest === pins.metadataDigest &&
      metadata.file_sha256[adapter] === pins.adapter,
    'fingerprint',
  );

  // Retain only the CLI recording and its metadata. Compile the reviewed
  // N-API bridge and the same standalone kernel that the broker imports.
  step = 'prepare';
  rmSync(join(here, 'src'), { recursive: true });
  mkdirSync(join(here, 'src'));
  for (const file of buildFiles)
    copyFileSync(join(source, file), join(here, file));
  // Like the Git staging proof, keep the gate's build self-contained.
  // Rewrite only the module location and preserve every byte of the kernel.
  const port = join(here, 'src/port.rs');
  const pathAttribute =
    '#[path = "../../src-tauri/src/analytics_projection.rs"]\n';
  const template = readFileSync(port, 'utf8');
  check(template.split(pathAttribute).length === 2, 'module-path');
  const localPort = template.replace(pathAttribute, '');
  writeFileSync(port, localPort);
  const kernel = join(here, 'src/port/projection.rs');
  mkdirSync(dirname(kernel), { recursive: true });
  copyFileSync(join(shell, projection), kernel);
  const original = readFileSync(kernel, 'utf8');
  function verifyFiles(expectedKernel) {
    check(
      sourceDigest() === pins.sources &&
        digest(join(shell, projection)) === pins.projection &&
        digest(kernel) === hash(expectedKernel) &&
        digest(join(here, 'Cargo.lock')) === pins.lock &&
        buildFiles.every(
          (file) =>
            digest(join(here, file)) ===
            (file === 'src/port.rs'
              ? hash(localPort)
              : digest(join(source, file))),
        ) &&
        fixtures.every(
          (file) => digest(join(scratch, file)) === digest(join(source, file)),
        ) &&
        digest(join(scratch, adapter)) === pins.adapter &&
        digest(join(scratch, 'oracle.mjs')) === hash(replayModule()) &&
        digest(join(here, 'cases.jsonl')) === recording &&
        digest(join(here, 'recorded-from.json')) === metadataDigest &&
        digest(cases) === pins.inputs &&
        digest(tool) === pins.cli,
      'drift',
    );
  }
  check(hash(original) === pins.projection, 'projection');
  function compare() {
    verifyFiles(original);
    ra('build', crate);
    const diff = JSON.parse(ra('diff', crate, '--json'));
    step = 'gate';
    let gate;
    try {
      gate = readStagingGate(
        spawnSync(
          tool,
          ['gate', crate, '--held-out-seed', '36', '--json'],
          options,
        ),
      );
    } catch (error) {
      if (error instanceof StagingGateError) console.error(error.message);
      throw error;
    }
    const held = gate.held_out;
    check(
      gate.passed &&
        gate.behavior.matched === count &&
        gate.behavior.total === count &&
        diff.passed === count &&
        diff.total === count &&
        diff.failed === 0 &&
        diff.missing.length === 0 &&
        diff.recording.problems.length === 0 &&
        held.seed === 36 &&
        held.fresh === 100 &&
        held.perturbed === 50 &&
        held.failed === 0 &&
        held.accepted === 0 &&
        held.ill_typed === 0 &&
        [gate, diff].every(
          (r) =>
            r.comparison.known_diffs === 0 &&
            r.comparison.dropped === 0 &&
            r.progress.known_failing === 0,
        ),
      'comparison',
    );
    step = 'independent';
    const counts = JSON.parse(
      evaluate(`
      import { compareIndependent } from './independent.mjs';
      import addon from './bridge/index.cjs';
      console.log(JSON.stringify(compareIndependent(replay,addon.replay)));`),
    );
    check(counts.independent === 4 && counts.rejected === 16, 'independent');
    verifyFiles(original);
    return {
      fresh: held.fresh,
      perturbed: held.perturbed,
      seed: held.seed,
      ...counts,
    };
  }

  const initial = compare();
  function negativeControl(needle, replacement, expected) {
    check(original.split(needle).length === 2, 'mutation-point');
    const changed = original.replace(needle, replacement);
    writeFileSync(kernel, changed);
    ra('build', crate);
    step = 'negative-control';
    const result = spawnSync(tool, ['diff', crate, '--json'], options);
    const drift = JSON.parse(result.stdout);
    check(
      result.status !== null &&
        result.status !== 0 &&
        drift.failed === expected &&
        drift.total === count &&
        drift.passed === count - expected &&
        drift.missing.length === 0 &&
        drift.recording.problems.length === 0,
      'targeted-drift',
    );
    verifyFiles(changed);
    return drift.failed;
  }
  // Three coverage samples round up in each of four period layouts. Two
  // layouts have missing values, three have nonzero deltas, as does the DTO.
  const negativeDetected = {
    rounding: negativeControl('.round()', '.floor()', 12),
    missing: negativeControl(
      'current? - previous?',
      'current.unwrap_or(0.0) - previous.unwrap_or(0.0)',
      24,
    ),
    inverted: negativeControl(
      'current? - previous?',
      'previous? - current?',
      37,
    ),
  };
  writeFileSync(kernel, original);
  const restored = compare();
  check(JSON.stringify(initial) === JSON.stringify(restored), 'restore');
  return {
    version,
    runtime,
    ...pins,
    matched: count,
    ...restored,
    differences: 0,
    negativeDetected,
  };
}

try {
  const scratch = mkdtempSync(join(tmpdir(), 'tauri-analytics-parity-'));
  let receipt;
  try {
    receipt = await verify(scratch);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  console.log(JSON.stringify(receipt));
} catch {
  console.error(
    'Offline analytics parity failed at ' +
      step +
      '. Check pinned inputs and ordinary dev-shell staging.',
  );
  process.exitCode = 1;
}
