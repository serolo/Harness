#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { buildSync } from 'esbuild';
import { createIntegrationsParityScratch as createScratch } from './tauri-dev-shell-offline-integrations-parity.mjs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  createDevShellStagePlan,
  nativeHostTarget,
} from './tauri-dev-shell-stage.mjs';

const shell = fileURLToPath(
  new URL('../spikes/tauri-dev-shell/', import.meta.url),
);
const root = join(shell, '../..');
const source = join(shell, 'ordinary-fork-rs');
const crate = 'bridge';
const adapter = 'spikes/tauri-dev-shell/ordinary-fork-rs/replay.ts';
const count = 48;
const buildFiles = [
  'Cargo.toml',
  'Cargo.lock',
  'build.rs',
  'index.cjs',
  'src/lib.rs',
  'src/port.rs',
];
const fixtures = ['fixtures.mjs', 'independent.mjs'];
const runtimeFiles = [
  adapter,
  'src/main/tauri/devShellOrdinaryTabs.ts',
  'src/main/tauri/devShellOrdinaryFork.ts',
  'src/main/tauri/devShellOrdinaryClear.ts',
];
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const digest = (file) => hash(readFileSync(file));
function extract(file, pattern) {
  const matches = readFileSync(join(root, file), 'utf8').match(pattern);
  check(matches?.length === 1, 'extract');
  return matches[0];
}
// Only copy the actual pure helpers. The original modules also import
// SQLite and IPC code which must never enter the verification process.
function reference() {
  const store = 'src/main/tauri/devShellChatStreamStore.ts';
  const policy = 'src/main/tauri/devShellChatEditPolicy.ts';
  return new Map([
    ...runtimeFiles.map((file) => [file, readFileSync(join(root, file))]),
    [
      store,
      [
        extract(store, /^export function validPrompt[\s\S]*?^\}/gmu),
        extract(store, /^export function reply[\s\S]*?^\}/gmu),
      ].join('\n'),
    ],
    [
      policy,
      [
        extract(policy, /^export const MAX_CONTEXTS[\s\S]*?^ {2}\/\^.*;$/gmu),
        extract(policy, /^export function validLabel[\s\S]*?^\}/gmu),
      ].join('\n'),
    ],
  ]);
}
function modules() {
  const native = (file, pattern) =>
    extract('spikes/tauri-dev-shell/src-tauri/src/' + file + '.rs', pattern);
  return new Map([
    ...buildFiles.map((file) => [file, readFileSync(join(source, file))]),
    [
      'src/native.rs',
      [
        'mod chat {',
        native('chat', /^pub\(crate\) const PRIMARY:.*;$/gmu),
        native('chat', /^pub\(crate\) fn uuid[\s\S]*?^\}/gmu),
        '}',
        'mod chat_edit { use super::*; mod actions {',
        native('chat_actions', /^pub const SESSION:.*;$/gmu),
        native('chat_actions', /^pub const MODEL:.*;$/gmu),
        '}',
        native('chat_edit', /^fn trimmed[\s\S]*?^\}/gmu),
        'pub(super) ' + native('chat_edit', /^fn label[\s\S]*?^\}/gmu),
        native('chat_edit', /^pub\(crate\) fn valid_tab[\s\S]*?^\}/gmu),
        '}',
        native('ordinary_chat', /^fn valid_membership[\s\S]*?^\}/gmu),
        native('ordinary_chat', /^fn ordinary_example_eligible[\s\S]*?^\}/gmu),
        native('ordinary_chat', /^fn ordinary_fork_eligible[\s\S]*?^\}/gmu),
        native('ordinary_chat', /^fn ordinary_fork_blocks_start[\s\S]*?^\}/gmu),
        native('ordinary_chat', /^pub const SCRIPT:.*;$/gmu),
        native('ordinary_chat', /^const EXAMPLE_PROMPT:.*;$/gmu),
        native('ordinary_chat', /^const EXAMPLE_MODEL:.*;$/gmu),
        native('ordinary_chat', /^fn marker[\s\S]*?^\}/gmu),
      ].join('\n'),
    ],
  ]);
}
const sourceDigest = () =>
  hash(
    JSON.stringify([
      // Bind the tested decisions to their transaction and admission sites.
      extract(
        'src/main/tauri/devShellChatStreamStore.ts',
        /^export async function appendOrdinaryFork[\s\S]*?^\}/gmu,
      ),
      extract(
        'src/main/tauri/devShellChatStream.ts',
        /^ +requireStream\(!provider && ordinaryCanStart\(ws, contextId\)\);$/gmu,
      ),
      ...Array.from(modules(), ([file, content]) => [file, hash(content)]),
      ...Array.from(reference(), ([file, content]) => [file, hash(content)]),
      ...fixtures.map((file) => [file, digest(join(source, file))]),
      ...[
        'package-lock.json',
        'scripts/tauri-dev-shell-offline-integrations-parity.mjs',
      ].map((file) => [file, digest(join(root, file))]),
    ]),
  );
const pins = {
  archive: '293dcc6c2408da21562d135b0412525e381bb6fe150d688edb58fe850d0f3e13',
  node: '53dc65febda99ecaafe692de5ec60efdc2f7bd4fb14d1ba8cd30dc2af103953f',
  cli: '3c321bc9fee537892bab135eb84f20675e6c41246af92e9030e8edd1e6ce7e46',
  sources: '75c4b34e36d663a8c0a29d349bd5c507ef03bdb0cdba1f667ff1da5ed1857d7a',
  lock: '61e53b5a322bd7d1233cb9c34ab4b6af4e1f30c8f2b4e9541284b855f3d6b822',
  adapter: 'bdac28bda95a38744a57f2ce4aa32aa3fd292cd509028e26bcfb77849aef7f68',
  inputs: '99431a9fca1f34fb343c3699645de05293efc25556a60bfe3c515f7cb3c3ec04',
  oracle: '91ee7b93e40604b8536f55023b223517d53a1b37500c746efc47252a4cc1fa0b',
  fingerprint: '59f936fe956a111d',
  recording: 'db52ec0fdd32d9e03fa934c9fbf95cd03e32e18354f0deff540bc4fed23e601b',
  metadataDigest:
    'c1c1e02a746fa4d1f8f01a8e30315655aa3d1a59a4e78774f0782574bac654e5',
};
let step = 'setup';
function check(ok, stage) {
  if (!ok) {
    step = stage;
    throw new Error(stage);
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
  const oracle = reference();
  for (const [file, content] of oracle) {
    const destination = join(scratch, file);
    mkdirSync(join(destination, '..'), { recursive: true });
    writeFileSync(destination, content);
  }
  writeFileSync(
    join(scratch, 'package.json'),
    '{"name":"fixture","private":true,"type":"module"}',
  );
  ra('bridge', '.', adapter, '--kind', 'napi', '--out', crate);
  step = 'inputs';
  buildSync({
    absWorkingDir: scratch,
    entryPoints: [adapter],
    bundle: true,
    platform: 'node',
    format: 'esm',
    logLevel: 'silent',
    outfile: join(scratch, 'oracle.mjs'),
  });
  check(digest(join(scratch, adapter)) === pins.adapter, 'adapter');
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
  check(digest(cases) === pins.inputs, 'input-digest');
  check(
    inputs.split('\n').length === count &&
      new Set(inputs.split('\n')).size === count,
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
      metadataDigest === pins.metadataDigest &&
      recording === pins.recording &&
      Array.from(oracle).every(
        ([file, content]) => metadata.file_sha256[file] === hash(content),
      ),
    'recording',
  );

  // Build only in the isolated recording directory.
  step = 'prepare';
  const generated = join(here, 'src');
  assertOwned();
  check(realpathSync(generated) === generated, 'generated-source');
  rmSync(generated, { recursive: true });
  mkdirSync(generated);
  const files = modules();
  for (const [file, content] of files) writeFileSync(join(here, file), content);
  function verifyFiles(changedFile, changedHash) {
    check(
      sourceDigest() === pins.sources &&
        digest(join(here, 'Cargo.lock')) === pins.lock &&
        Array.from(
          files,
          ([file, content]) =>
            digest(join(here, file)) ===
            (file === changedFile ? changedHash : hash(content)),
        ).every(Boolean) &&
        Array.from(oracle).every(
          ([file, content]) => digest(join(scratch, file)) === hash(content),
        ) &&
        digest(node) === pins.node &&
        fixtures.every(
          (file) => digest(join(scratch, file)) === digest(join(source, file)),
        ) &&
        digest(cases) === pins.inputs &&
        digest(join(scratch, 'oracle.mjs')) === pins.oracle &&
        digest(join(here, 'cases.jsonl')) === recording &&
        digest(join(here, 'recorded-from.json')) === metadataDigest &&
        digest(plan.externalBinaryTarget) === pins.node &&
        digest(tool) === pins.cli,
      'drift',
    );
  }
  const gateResult = () =>
    capture(
      'gate',
      crate,
      '--held-out-seed',
      '48',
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
        held.seed === 48 &&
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
      console.log(JSON.stringify(compareIndependent(replay,addon.replay)));`),
    );
    check(counts.independent === 20 && counts.malformed === 24, 'independent');
    verifyFiles();
    return {
      fresh: held.fresh,
      perturbed: held.perturbed,
      seed: held.seed,
      ...counts,
    };
  }

  const initial = compare();
  function negativeControl(field, needle, replacement) {
    const file = 'src/port.rs';
    const port = join(here, file);
    const original = files.get(file).toString();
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
    // Confirm each altered case disagrees on the intended decision, so a
    // broken adapter or an unrelated drift cannot satisfy this control.
    const witnessed = evaluate(`
      import { samples } from './fixtures.mjs';
      import addon from './bridge/index.cjs';
      let different=0;
      for (const sample of samples()){
        const wire=JSON.stringify(sample);
        const actual=JSON.parse(addon.replay(wire));
        const expected=JSON.parse(replay(wire));
        if (JSON.stringify(actual[${field}])!==JSON.stringify(expected[${field}])) different++;
      }
      console.log(different);`);
    check(Number(witnessed) === drift.failed, 'negative-field');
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

  const negativeDetected = {
    cleared: negativeControl(
      1,
      'let cleared = !s["stamp"].is_null();',
      'let cleared = false;',
    ),
    parentSubstitution: negativeControl(
      3,
      '&& !tabs.iter().any(|tab| tab["id"] == child["id"])',
      '&& (child["id"] == source["contextId"] || !tabs.iter().any(|tab| tab["id"] == child["id"]))',
    ),
    copiedHistory: negativeControl(
      6,
      'histories.push(selected);',
      'histories.push(if fork { visible_ids.clone() } else { selected });',
    ),
    consumed: negativeControl(8, 'if fork {', 'if fork && !append {'),
    ninth: negativeControl(
      3,
      'ordinary_fork_eligible(tabs.len(), cleared,',
      'ordinary_fork_eligible(tabs.len().min(7), cleared,',
    ),
    childStart: negativeControl(
      7,
      'ordinary_fork_blocks_start(fork, active)',
      'ordinary_fork_blocks_start(false, active)',
    ),
  };
  check(
    negativeDetected.cleared === 5 &&
      negativeDetected.parentSubstitution === 1 &&
      negativeDetected.copiedHistory === 17 &&
      negativeDetected.consumed === 16 &&
      negativeDetected.ninth === 2 &&
      negativeDetected.childStart === 21,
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
    const scratch = createScratch();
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
      'Ordinary Fork parity failed at ' +
        step +
        '. Check pinned inputs and ordinary dev-shell staging.',
    );
    process.exitCode = 1;
  }
}
