#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  copyFileSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  createDevShellStagePlan,
  nativeHostTarget,
} from './tauri-dev-shell-stage.mjs';

const shell = fileURLToPath(
  new URL('../spikes/tauri-dev-shell/', import.meta.url),
);
const source = join(shell, 'offline-integrations-rs');
const validators = [
  'src-tauri/src/offline_integrations.rs',
  'src-tauri/src/diff.rs',
];
const runtimeFiles = [
  'src/main/tauri/devShellOfflineIntegrations.ts',
  'src/main/tauri/devShellOfflineIntegrationsStore.ts',
  'src/main/tauri/devShellGitWorkbench.ts',
  'package-lock.json',
  'src/renderer/features/settings/jiraConnectionPolicy.ts',
  ...validators.map((file) => 'spikes/tauri-dev-shell/' + file),
];
const crate = 'bridge';
const adapter = 'replay.ts';
const count = 1551;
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
  sources: '8749c5f4dcb658dd72a22b8a46126c6fb54fe9fc4b78f7aa6edd9dcdde83105c',
  lock: 'f72b4afc4a4a23a55f93641df26b86035c72bd23db37f4c7d4842a66898f7cd8',
  adapter: '90a25c327e1622f7780a81d5e512140302d938327ae780be1fef35ed6bcb51ec',
  inputs: '793c7a3ae875edc91e53e2ad7b352c7bfdaa5cfba6b48d9021c90fed5de74ca8',
  oracle: '900212b093a97e506094ba80df5f0809c4b37bdd49e6b3a161043dec24eb9c80',
  fingerprint: '268ecf70d7398cba',
  recording: '23e4d7dc4d8d6438f6b9d13541d711fd2ee6acb326df71e920277975dd24a805',
  metadataDigest:
    'cc1399e0b65c91ed0e0c077142d18fba999c8fe34397a61be5ce1706a078191e',
};
let step = 'setup';
function check(ok, stage) {
  if (!ok) {
    step = stage;
    throw new Error(stage);
  }
}

// Darwin's O_NOFOLLOW_ANY rejects symlinks in all components of the path.
const noFollow =
  process.platform === 'darwin' ? 0x20000000 : constants.O_NOFOLLOW;

export function createIntegrationsParityScratch() {
  const path = mkdtempSync(
    join(realpathSync(tmpdir()), 'tauri-offline-integrations-parity-'),
  );
  const original = lstatSync(path, { bigint: true });
  check(
    original.isDirectory() &&
      original.uid === BigInt(process.getuid()) &&
      (original.mode & 0o7777n) === 0o700n &&
      realpathSync(path) === path,
    'scratch-ownership',
  );

  // Holding the descriptor prevents inode reuse if the original is unlinked
  // while a tool is running. Never retry deletion after releasing it.
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_DIRECTORY | noFollow,
  );
  let closed = false;
  function assertOwned() {
    check(!closed && realpathSync(path) === path, 'scratch-ownership');
    for (const current of [
      fstatSync(fd, { bigint: true }),
      lstatSync(path, { bigint: true }),
    ]) {
      check(
        current.dev === original.dev &&
          current.ino === original.ino &&
          current.uid === original.uid &&
          current.mode === original.mode,
        'scratch-ownership',
      );
    }
  }
  function cleanup() {
    check(!closed, 'scratch-closed');
    try {
      assertOwned();
      rmSync(path, { recursive: true });
    } finally {
      closed = true;
      closeSync(fd);
    }
  }
  try {
    assertOwned();
    return Object.freeze({ path, assertOwned, cleanup });
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}

async function verify({ path: scratch, assertOwned }) {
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
  // Even a failing child may have outlived an ownership change.
  function guarded(operation) {
    assertOwned();
    try {
      return operation();
    } finally {
      assertOwned();
    }
  }
  const run = (file, ...args) =>
    guarded(() => execFileSync(file, args, options).trim());
  const capture = (...args) => guarded(() => spawnSync(tool, args, options));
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
  check(digest(plan.externalBinaryTarget) === pins.node, 'staged-node');
  copyFileSync(plan.externalBinaryTarget, node);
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

  check(
    run('rustc', '--version') === 'rustc 1.100.0 (0ef1bc386 2026-11-09)' &&
      run('cargo', '--version') === 'cargo 1.100.0 (3acc79c0c 2026-11-05)',
    'rust-toolchain',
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
    await import('../spikes/tauri-dev-shell/offline-integrations-rs/reference.mjs');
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
  writeFileSync(join(scratch, 'oracle.mjs'), guarded(replayModule));
  check(digest(join(scratch, 'oracle.mjs')) === pins.oracle, 'oracle');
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
  const generated = join(here, 'src');
  assertOwned();
  check(realpathSync(generated) === generated, 'generated-source');
  rmSync(generated, { recursive: true });
  mkdirSync(generated);
  for (const file of buildFiles)
    copyFileSync(join(source, file), join(here, file));
  function verifyFiles(changedFile, changedHash) {
    check(
      sourceDigest() === pins.sources &&
        digest(join(here, 'Cargo.lock')) === pins.lock &&
        buildFiles.every(
          (file) =>
            digest(join(here, file)) ===
            (file === changedFile ? changedHash : digest(join(source, file))),
        ) &&
        digest(node) === pins.node &&
        fixtures.every(
          (file) => digest(join(scratch, file)) === digest(join(source, file)),
        ) &&
        digest(join(scratch, adapter)) === pins.adapter &&
        digest(join(scratch, 'oracle.mjs')) === pins.oracle &&
        digest(join(here, 'cases.jsonl')) === recording &&
        digest(join(here, 'recorded-from.json')) === metadataDigest &&
        digest(plan.externalBinaryTarget) === pins.node &&
        digest(cases) === pins.inputs &&
        digest(tool) === pins.cli,
      'drift',
    );
  }
  const gateResult = () =>
    capture(
      'gate',
      crate,
      '--held-out-seed',
      '44',
      '--held-out-cases',
      '100',
      '--json',
    );
  function compare() {
    verifyFiles();
    run(
      'cargo',
      'metadata',
      '--manifest-path',
      join(here, 'Cargo.toml'),
      '--offline',
      '--locked',
      '--format-version',
      '1',
    );
    ra('build', crate);
    const diff = JSON.parse(ra('diff', crate, '--json'));
    step = 'gate';
    let gate;
    try {
      gate = readStagingGate(gateResult());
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
        held.seed === 44 &&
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
    check(
      counts.independent === 31 &&
        counts.lexical === 8 &&
        counts.rejected === 26 &&
        counts.views === 8,
      'independent',
    );
    verifyFiles();
    return {
      fresh: held.fresh,
      perturbed: held.perturbed,
      seed: held.seed,
      ...counts,
    };
  }

  const initial = compare();
  function negativeControl(needle, replacement, file = 'src/validator.rs') {
    const port = join(here, file);
    const original = readFileSync(join(source, file), 'utf8');
    check(original.split(needle).length === 2, 'mutation-point');
    const changed = original.replace(needle, replacement);
    writeFileSync(port, changed);
    verifyFiles(file, hash(changed));
    ra('build', crate);
    step = 'negative-control';
    const result = capture('diff', crate, '--json');
    const drift = JSON.parse(result.stdout);
    check(
      result.status !== null &&
        result.status !== 0 &&
        drift.failed > 0 &&
        drift.total === count &&
        drift.passed === count - drift.failed &&
        drift.missing.length === 0 &&
        drift.recording.problems.length === 0 &&
        drift.comparison.known_diffs === 0 &&
        drift.comparison.dropped === 0,
      'targeted-drift',
    );
    const rejected = gateResult();
    const gate = JSON.parse(rejected.stdout);
    check(
      rejected.status !== null &&
        rejected.status !== 0 &&
        gate.passed === false &&
        gate.behavior.total === count &&
        gate.behavior.matched === drift.passed,
      'negative-gate',
    );
    verifyFiles(file, hash(changed));
    writeFileSync(port, original);
    return drift.failed;
  }
  // The recorded corpus uses canonical JS numbers. Removing only the
  // verification adapter must reproduce the three seed-44 decimal failures
  // on the same held-out cases, with the full original recording still green.
  function decimalControl() {
    const file = 'src/port.rs';
    const port = join(here, file);
    const original = readFileSync(join(source, file), 'utf8');
    const changed = original.replace(
      'js_numbers(&mut input);',
      'if encoded.is_empty() { js_numbers(&mut input); }',
    );
    check(changed !== original, 'decimal-mutation');
    writeFileSync(port, changed);
    verifyFiles(file, hash(changed));
    ra('build', crate);
    step = 'decimal-control';
    const result = gateResult();
    const gate = JSON.parse(result.stdout);
    const held = gate.held_out;
    check(
      result.status !== null &&
        result.status !== 0 &&
        gate.passed === false &&
        gate.behavior.total === count &&
        gate.behavior.matched === count &&
        held.seed === initial.seed &&
        held.fresh === initial.fresh &&
        held.perturbed === initial.perturbed &&
        held.failed === 3 &&
        held.ill_typed === 0 &&
        held.accepted === 0,
      'decimal-drift',
    );
    verifyFiles(file, hash(changed));
    writeFileSync(port, original);
    return held.failed;
  }
  const negativeDetected = {
    decimals: decimalControl(),
    authentication: negativeControl(
      'flags["authenticated"] == true',
      'flags["available"] == true',
      'src/port.rs',
    ),
    busy: negativeControl('"disabled":busy', '"disabled":!busy', 'src/port.rs'),
    installed: negativeControl('id!=1', 'id!=2', 'src/port.rs'),
    lease: negativeControl('s.len() == 32', 's.len() >= 32'),
    sibling: negativeControl(
      '_ => diff::exact(value, &["action", "revision", "token"]),',
      '_ => true,',
    ),
    stale: negativeControl(
      'request["revision"] != self.revision',
      'request["revision"] == self.revision',
    ),
    overflow: negativeControl(
      'self.revision == MAX_REVISION',
      'self.revision > MAX_REVISION',
    ),
    begin: negativeControl(
      'Begin if self.status != MISSING',
      'Begin if self.status == MISSING',
    ),
    sample: negativeControl('id < CONNECTED', 'id <= CONNECTED'),
    cancellation: negativeControl('Refresh | Cancel =>', 'Refresh =>'),
    renewal: negativeControl('Complete => CONNECTED', 'Complete => SIGNED_OUT'),
    logout: negativeControl(
      'Logout if self.status == CONNECTED',
      'Logout if self.status != CONNECTED',
    ),
    dispatch: negativeControl(
      'sent.then_some(next)',
      '(!sent).then_some(next)',
      'src/port.rs',
    ),
    recovery: negativeControl(
      'self == actual || uncertain == Some(actual)',
      'self == actual && uncertain == Some(actual)',
    ),
  };
  const expectedDrift = {
    decimals: 3,
    authentication: 14,
    busy: 30,
    installed: 4,
    lease: 9,
    sibling: 8,
    stale: 504,
    overflow: 17,
    begin: 71,
    sample: 2,
    cancellation: 57,
    renewal: 17,
    logout: 71,
    dispatch: 34,
    recovery: 69,
  };
  check(
    JSON.stringify(negativeDetected) === JSON.stringify(expectedDrift),
    'negative-counts',
  );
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

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  try {
    const scratch = createIntegrationsParityScratch();
    let receipt;
    try {
      receipt = await verify(scratch);
    } finally {
      const previous = step;
      step = 'scratch-cleanup';
      scratch.cleanup();
      step = previous;
    }
    console.log(JSON.stringify(receipt));
  } catch {
    console.error(
      'Offline Integrations parity failed at ' +
        step +
        '. Check pinned inputs and ordinary dev-shell staging.',
    );
    process.exitCode = 1;
  }
}
