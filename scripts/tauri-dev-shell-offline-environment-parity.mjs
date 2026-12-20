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
const source = join(shell, 'offline-environment-rs');
const validators = [
  'src-tauri/src/offline_environment.rs',
  'src-tauri/src/diff.rs',
];
const runtimeFiles = [
  'src/main/tauri/devShellOfflineEnvironment.ts',
  'src/main/tauri/devShellOfflineEnvironmentStore.ts',
  'src/main/tauri/devShellGitWorkbench.ts',
  'src/main/settings/schema.ts',
  'src/shared/settings.ts',
  'package-lock.json',
  'src/renderer/features/settings/environmentPolicy.ts',
  ...validators.map((file) => 'spikes/tauri-dev-shell/' + file),
];
const crate = 'bridge';
const adapter = 'replay.ts';
const count = 295;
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
  sources: 'b23678f44ecf81903b46d9c04b147e3e1058908288c92bc04c0a347e37ab4e55',
  lock: 'f72b4afc4a4a23a55f93641df26b86035c72bd23db37f4c7d4842a66898f7cd8',
  adapter: '76dd59404cc16c0fbff191a93aa5fb62aeeaff5534992aca1a4b07276d3549e3',
  inputs: 'bd1b77235bcc621e68e16e792a8bcedbee0671143bcb6b77b46bf5c72324fd06',
  schemaBundle:
    '3dd3d2741551cbaaebe279cc211096f67484f58ae91014b52b15d445ca557801',
  fingerprint: 'b1f2f955e6185dec',
  recording: '9de690b5aeb278f80a318e713f1c439292395061d24d7b748385420437116a1d',
  metadataDigest:
    'a2bf558a5665fe410026b450e97c0147d9dfa0f3e012108812f07043da0ebafb',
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

export function createEnvironmentParityScratch() {
  const path = mkdtempSync(
    join(realpathSync(tmpdir()), 'tauri-offline-environment-parity-'),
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
  const { replaySource, replayModule, validatorSource, schemaModule } =
    await import('../spikes/tauri-dev-shell/offline-environment-rs/reference.mjs');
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
  const schema = join(scratch, 'schema.mjs');
  writeFileSync(schema, schemaModule());
  check(digest(schema) === pins.schemaBundle, 'schema');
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
        digest(join(scratch, 'oracle.mjs')) === hash(replayModule()) &&
        digest(join(here, 'cases.jsonl')) === recording &&
        digest(join(here, 'recorded-from.json')) === metadataDigest &&
        digest(schema) === pins.schemaBundle &&
        digest(cases) === pins.inputs &&
        digest(tool) === pins.cli,
      'drift',
    );
  }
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
      gate = readStagingGate(
        spawnSync(
          tool,
          [
            'gate',
            crate,
            '--held-out-seed',
            '43',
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
        held.seed === 43 &&
        held.requested === 100 &&
        held.fresh === 200 &&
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
      import { EffectiveSettingsSchema } from './schema.mjs';
      console.log(JSON.stringify(compareIndependent(replay,addon.replay,EffectiveSettingsSchema)));`),
    );
    check(
      counts.independent === 25 &&
        counts.rejected === 24 &&
        counts.schema === 3,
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
  function negativeControl(
    needle,
    replacement,
    expected,
    file = 'src/port.rs',
  ) {
    const port = join(here, file);
    const original = readFileSync(join(source, file), 'utf8');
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
    verifyFiles(file, hash(changed));
    writeFileSync(port, original);
    return drift.failed;
  }
  const negativeDetected = {
    blank: negativeControl('if key == 0 {', 'if key == 0 || key == 4 {', 62),
    order: negativeControl('row[1] = value;', 'row[1] = 3;', 19),
    duplicates: negativeControl('!keys.is_empty()', 'keys.len() > 2', 36),
    omission: negativeControl(
      'if !nested.ordered.is_empty() {',
      'if nested.ordered.len() <= MAX_ROWS {',
      36,
    ),
    arguments: negativeControl(
      'ARGUMENTS[arg.as_u64()? as usize]',
      'ARGUMENTS[3 - arg.as_u64()? as usize]',
      72,
    ),
    reveal: negativeControl(
      'if current == target {',
      'if target.is_null() {',
      4,
    ),
    selectors: negativeControl(
      'Some(0..=3)',
      'Some(0..=4)',
      1,
      'src/validator.rs',
    ),
    sibling: negativeControl(
      'let mut next = self.clone();',
      'let mut next = Self { revision:self.revision, ..Self::default() };',
      7,
      'src/validator.rs',
    ),
    revision: negativeControl(
      'after.revision != before.revision + 1',
      'after.revision != before.revision + 2',
      16,
    ),
    reset: negativeControl(
      'if value["reset"] == true',
      'if value["reset"] == false',
      3,
      'src/validator.rs',
    ),
    cancel: negativeControl(
      'if action == Action::Commit {',
      'if action == Action::Cancel {',
      16,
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

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  try {
    const scratch = createEnvironmentParityScratch();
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
      'Offline Environment parity failed at ' +
        step +
        '. Check pinned inputs and ordinary dev-shell staging.',
    );
    process.exitCode = 1;
  }
}
