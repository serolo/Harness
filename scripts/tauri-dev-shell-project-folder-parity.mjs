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
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createDevShellStagePlan,
  nativeHostTarget,
} from './tauri-dev-shell-stage.mjs';

const shell = fileURLToPath(
  new URL('../spikes/tauri-dev-shell/', import.meta.url),
);
const source = join(shell, 'project-folder-rs');
const runtimeFiles = [
  'src/main/tauri/devShellProjectFolderPolicy.ts',
  'src/main/workspace/index.ts',
  'src/main/workspace/status.ts',
  'src/main/workspace/naming.ts',
  'src/shared/errors.ts',
];
const crate = 'bridge';
const adapter = 'replay.ts';
const count = 28;
const buildFiles = [
  'Cargo.toml',
  'Cargo.lock',
  'build.rs',
  'index.cjs',
  'src/lib.rs',
  'src/port.rs',
  'src/tables.rs',
];
const fixtures = ['fixtures.mjs', 'independent.mjs'];
const files = [...buildFiles, ...fixtures, 'reference.mjs', adapter];
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const digest = (file) => hash(readFileSync(file));
const sourceDigest = () =>
  hash(
    JSON.stringify([
      ...files.map((file) => [file, digest(join(source, file))]),
      ...runtimeFiles.map((file) => [file, digest(join(shell, '../..', file))]),
    ]),
  );
const pins = {
  fingerprint: '130d54dc9cbe9723',
  recording: '3b91b43745c3ae438f0682209b1625b4c202cffe3e2f6507413d2079c1106346',
  metadataDigest:
    '9fccdb06e15ef3bc7bcf63b2182d8549f7ad633495b4e3946d5f97adccbdd455',
  sources: 'efcea965b1e08c656f74b8466b7fbcbbbbf234ce2c08b6c98fa52724c1bee8d0',
  tables: 'da66a4fc34402886e0ffe70f99a17f3481d3eaebce731e80107752330cc9c23c',
  adapter: '97ec246c8cd44aa899492f9768d6d89fa2404bd4274758d4315ba64ec7e89ddd',
  inputs: 'b6f57cbfcfb975d8b8bc152f68dea319e28e51e66a2dddf63d15406bc6cfef3d',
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
  check(sourceDigest() === pins.sources, 'reference-digests');
  const { replaySource, replayModule, managerModule, rustTables } =
    await import('../spikes/tauri-dev-shell/project-folder-rs/reference.mjs');
  writeFileSync(join(scratch, adapter), replaySource());
  check(digest(join(scratch, adapter)) === pins.adapter, 'adapter');
  writeFileSync(
    join(scratch, 'package.json'),
    '{"name":"fixture","private":true,"type":"module"}',
  );
  ra('bridge', '.', adapter, '--kind', 'napi', '--out', crate);
  step = 'inputs';
  writeFileSync(join(scratch, 'oracle.mjs'), replayModule());
  writeFileSync(join(scratch, 'manager.mjs'), managerModule());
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
    import {samples} from './fixtures.mjs';
    import {verifyManager} from './independent.mjs';
    import * as manager from './manager.mjs';
    for(const sample of samples(manager.CITY_NAMES)) {
      const encoded=JSON.stringify(sample);
      await verifyManager(manager,sample,JSON.parse(replay(encoded)));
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

  // Build in the isolated recording directory only. The tables include
  // ordered names and Unicode character classes from the pinned Node.
  step = 'prepare';
  rmSync(join(here, 'src'), { recursive: true });
  mkdirSync(join(here, 'src'));
  for (const file of buildFiles)
    copyFileSync(join(source, file), join(here, file));
  const port = join(here, 'src/port.rs');
  const original = readFileSync(port, 'utf8');
  const tables = join(here, 'src/tables.rs');
  check(
    readFileSync(tables, 'utf8') ===
      evaluate(
        `import {CITY_NAMES} from './manager.mjs'; console.log((${rustTables.toString()})(CITY_NAMES));`,
      ),
    'tables',
  );
  function verifyFiles(expectedPort = original) {
    check(
      sourceDigest() === pins.sources &&
        digest(tables) === pins.tables &&
        digest(join(here, 'Cargo.lock')) === pins.lock &&
        buildFiles.every(
          (file) =>
            digest(join(here, file)) ===
            (file === 'src/port.rs'
              ? hash(expectedPort)
              : digest(join(source, file))),
        ) &&
        fixtures.every(
          (file) => digest(join(scratch, file)) === digest(join(source, file)),
        ) &&
        digest(join(scratch, adapter)) === pins.adapter &&
        digest(join(scratch, 'oracle.mjs')) === hash(replayModule()) &&
        digest(join(scratch, 'manager.mjs')) === hash(managerModule()) &&
        digest(join(here, 'cases.jsonl')) === recording &&
        digest(join(here, 'recorded-from.json')) === metadataDigest &&
        digest(cases) === pins.inputs &&
        digest(tool) === pins.cli,
      'drift',
    );
  }
  function compare() {
    verifyFiles();
    ra('build', crate);
    const diff = JSON.parse(ra('diff', crate, '--json'));
    step = 'gate';
    let gate;
    try {
      gate = readStagingGate(
        spawnSync(
          tool,
          ['gate', crate, '--held-out-seed', '39', '--json'],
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
        held.seed === 39 &&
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
    check(counts.independent === 8 && counts.rejected === 14, 'independent');
    verifyFiles();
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
    writeFileSync(port, changed);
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
    writeFileSync(port, original);
    return drift.failed;
  }
  const negativeDetected = {
    eligibility: negativeControl(
      'if sample["occupied"] == true {',
      'if false {',
      2,
    ),
    naming: negativeControl(
      'None => "current".to_owned()',
      'None => "wrong".to_owned()',
      2,
    ),
    branch: negativeControl('"branch":branch', '"branch":"main"', 2),
    retention: negativeControl(
      '"willDeleteWorktree":false',
      '"willDeleteWorktree":true',
      14,
    ),
  };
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
  const scratch = mkdtempSync(join(tmpdir(), 'tauri-project-folder-parity-'));
  let receipt;
  try {
    receipt = await verify(scratch);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  console.log(JSON.stringify(receipt));
} catch {
  console.error(
    'Offline project folder parity failed at ' +
      step +
      '. Check pinned inputs and ordinary dev-shell staging.',
  );
  process.exitCode = 1;
}
