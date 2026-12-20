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
const source = join(shell, 'offline-agents-rs');
const validators = ['src-tauri/src/offline_agents.rs', 'src-tauri/src/diff.rs'];
const runtimeFiles = [
  'src/main/tauri/devShellOfflineAgents.ts',
  'src/main/tauri/devShellOfflineAgentStore.ts',
  'src/main/harness/agentAuthMethods.ts',
  'src/renderer/features/settings/agentConnectionPolicy.ts',
  ...validators.map((file) => 'spikes/tauri-dev-shell/' + file),
];
const crate = 'bridge';
const adapter = 'replay.ts';
const count = 217;
const buildFiles = [
  'Cargo.toml',
  'Cargo.lock',
  'build.rs',
  'index.cjs',
  'src/lib.rs',
  'src/port.rs',
  'src/validator.rs',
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
  archive: '293dcc6c2408da21562d135b0412525e381bb6fe150d688edb58fe850d0f3e13',
  node: '53dc65febda99ecaafe692de5ec60efdc2f7bd4fb14d1ba8cd30dc2af103953f',
  cli: '3c321bc9fee537892bab135eb84f20675e6c41246af92e9030e8edd1e6ce7e46',
  sources: '15af6a361f8f1e599897e460fcb80f64ace758a50f25b56c6854c698c1a04642',
  lock: '3ed2761b67a99cfd8612f812562f23f0203ed44c42138b31f896f7fca0100208',
  adapter: 'e11b2e26dcd4ec6f98835bfae024eee7522d17dbad249e3484e307bc71bcdcc8',
  inputs: 'b0830aaebb4ef403168c24bd6140ec50109c02dbea6fc024578f25334048914e',
  fingerprint: '165e49f45faf74ee',
  recording: '3ff3417fc774310bb162c93eb85e0b975fd3a957793c17b79ed71c691ae3ed2a',
  metadataDigest:
    '9fb9d00150af6c74ff18acfe27a9c5c43a7d94950662e3dcf4f8c4cbb76528a2',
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
  check(
    plan.targetConfig.sha256 === pins.archive &&
      digest(plan.archivePath) === pins.archive,
    'node-archive',
  );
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
  check(
    digest(node) === pins.node && run(node, '-p', 'process.arch') === 'arm64',
    'node',
  );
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
  const { replaySource, replayModule, validatorSource } =
    await import('../spikes/tauri-dev-shell/offline-agents-rs/reference.mjs');
  check(
    hash(validatorSource()) === digest(join(source, 'src/validator.rs')),
    'native-validator',
  );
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
    import {samples} from './fixtures.mjs';
    for(const sample of samples()) {
      const encoded=JSON.stringify(sample);
      if (!replay(encoded)) throw Error("Rejected fixture");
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

  // Build only in the isolated recording directory.
  step = 'prepare';
  rmSync(join(here, 'src'), { recursive: true });
  mkdirSync(join(here, 'src'));
  for (const file of buildFiles)
    copyFileSync(join(source, file), join(here, file));
  const port = join(here, 'src/port.rs');
  const original = readFileSync(port, 'utf8');
  function verifyFiles(expectedPort = original) {
    check(
      sourceDigest() === pins.sources &&
        digest(join(here, 'Cargo.lock')) === pins.lock &&
        buildFiles.every(
          (file) =>
            digest(join(here, file)) ===
            (file === 'src/port.rs'
              ? hash(expectedPort)
              : digest(join(source, file))),
        ) &&
        digest(node) === pins.node &&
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
          [
            'gate',
            crate,
            '--held-out-seed',
            '42',
            '--held-out-cases',
            '100',
            '--json',
          ],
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
        held.seed === 42 &&
        held.requested === 100 &&
        held.fresh === 196 &&
        held.perturbed === 100 &&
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
    check(counts.independent === 17 && counts.rejected === 24, 'independent');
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
    claude: negativeControl(
      'method.contains("console")',
      'method.contains("unknown")',
      1,
    ),
    codex: negativeControl(
      'if !succeeded {',
      'if !succeeded && configured {',
      6,
    ),
    eligibility: negativeControl('"cursor" => false', '"cursor" => true', 18),
    selection: negativeControl(
      'previous == current && !changed',
      'previous == current && (!changed || changed)',
      6,
    ),
    stale: negativeControl(
      'expected == before.revision',
      'expected <= before.revision',
      4,
    ),
    precedence: negativeControl(
      '(true, _) => "api_key"',
      '(true, false) => "api_key"',
      22,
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
  const scratch = mkdtempSync(join(tmpdir(), 'tauri-offline-agents-parity-'));
  let receipt;
  try {
    receipt = await verify(scratch);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  console.log(JSON.stringify(receipt));
} catch {
  console.error(
    'Offline agent connection parity failed at ' +
      step +
      '. Check pinned inputs and ordinary dev-shell staging.',
  );
  process.exitCode = 1;
}
