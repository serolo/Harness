#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { verifyProvenance } from './tauri-dev-shell-ordinary-fork-first-established-provenance.mjs';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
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
const source = join(shell, 'ordinary-concurrency-rs');
const crate = 'bridge';
const adapter = 'spikes/tauri-dev-shell/ordinary-concurrency-rs/replay.ts';
const count = 50;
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
  'src/main/tauri/devShellChatStreamState.ts',
  'src/main/tauri/devShellOrdinaryTabs.ts',
  'src/main/tauri/devShellOrdinaryClear.ts',
  'src/renderer/features/chat/fixtureChatStreamReducer.ts',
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
  const quota = 'src/main/tauri/devShellChatForkStore.ts';
  const concurrency = 'src/main/tauri/devShellOrdinaryConcurrency.ts';
  const policy = 'src/main/tauri/devShellChatEditPolicy.ts';
  return new Map([
    ...runtimeFiles.map((file) => [file, readFileSync(join(root, file))]),
    [quota, extract(quota, /^export function canAdmit\([\s\S]*?^\}/gmu)],
    [
      store,
      [
        "import {canAdmit} from './devShellChatForkStore';",
        // Keep validation semantics without importing the sidecar's error stack.
        "export function requireStream(ok:boolean){ if(!ok) throw Error('rejected'); }",
        extract(store, /^export function validPrompt[\s\S]*?^\}/gmu),
        extract(store, /^function ordinaryQuotaTurns[\s\S]*?^\}/gmu),
        extract(store, /^export function canAdmitOrdinary[\s\S]*?^\}/gmu),
      ].join('\n'),
    ],
    [concurrency, readFileSync(join(root, concurrency))],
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
  const native = 'spikes/tauri-dev-shell/src-tauri/src/ordinary_concurrency.rs';
  return new Map([
    ...buildFiles.map((file) => [file, readFileSync(join(source, file))]),
    [
      'src/native.rs',
      [
        extract(native, /^pub\(super\) fn ordinary_slot[\s\S]*?^\}/gmu),
        extract(native, /^fn ordinary_terminal_status[\s\S]*?^\}/gmu),
      ].join('\n'),
    ],
  ]);
}
function sourceDigest() {
  verifyProvenance();
  return hash(
    JSON.stringify([
      ...Array.from(modules(), ([file, content]) => [file, hash(content)]),
      ...Array.from(reference(), ([file, content]) => [file, hash(content)]),
      ...fixtures.map((file) => [file, digest(join(source, file))]),
    ]),
  );
}
const pins = {
  archive: '293dcc6c2408da21562d135b0412525e381bb6fe150d688edb58fe850d0f3e13',
  node: '53dc65febda99ecaafe692de5ec60efdc2f7bd4fb14d1ba8cd30dc2af103953f',
  cli: '3c321bc9fee537892bab135eb84f20675e6c41246af92e9030e8edd1e6ce7e46',
  sources: '346366a3ef64067226429932e11c7cfa2ad8058a71f8943ade7d7ca6138d928d',
  lock: '61e53b5a322bd7d1233cb9c34ab4b6af4e1f30c8f2b4e9541284b855f3d6b822',
  adapter: 'b3c236f57ac119b4ca437d25e8c0bb6f2dc80d031437fa890846b1bc2fb64a31',
  inputs: 'ace3ba0ed2a3f43d5fb63476bf919d7d61b392912dfd7cb69f494d66f0ed96ea',
  oracle: 'f1181ee2061bffc2ac8513e8fa083fd2c0d34c56592149801f3d5ec1f7f3c750',
  fingerprint: '59908f48b9e709b1',
  recording: 'd5c299ffc8c29a82d8f366f011d26419cb334c66b3407e66feed884f60a2a441',
  metadataDigest:
    '82beb75f7c7c9373dc1e96a2d559958cb90f85bc78ffe00e63db870f09dce5c6',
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
      '50',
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
    verifyFiles();
    const diff = JSON.parse(ra('diff', crate, '--json'));
    verifyFiles();
    step = 'gate';
    let gate;
    try {
      gate = readStagingGate(gateResult());
    } catch (error) {
      if (error instanceof StagingGateError) console.error(error.message);
      throw error;
    }
    verifyFiles();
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
        held.seed === 50 &&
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
    check(counts.independent === 16 && counts.malformed === 24, 'independent');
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
    verifyFiles(file, hash(changed));
    const result = capture('diff', crate, '--json');
    verifyFiles(file, hash(changed));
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
    verifyFiles(file, hash(changed));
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
    admission: negativeControl(0, 'slot,', 'true,'),
    ownership: negativeControl(1, 'bound,', 'true,'),
    ordering: negativeControl(
      2,
      'started && deltas < 4',
      'started && deltas < 5',
    ),
    interruption: negativeControl(3, 'if self.crossed', 'if false'),
    status: negativeControl(
      4,
      'ordinary_terminal_status(streaming)',
      'ordinary_terminal_status(false)',
    ),
    capacity: negativeControl(5, '1 + self.pending.len()', '1'),
    isolation: negativeControl(
      6,
      "who.trim_end_matches('*') == s.target",
      "!who.ends_with('-')",
    ),
  };
  check(
    JSON.stringify(Object.values(negativeDetected)) === '[8,4,1,2,39,3,40]',
    'negative-counts',
  );
  const restored = compare();
  check(JSON.stringify(initial) === JSON.stringify(restored), 'restore');
  // Preserve the original Rust Anything corpus and recording exactly.
  // Exercise both stream owners together in a separate binary after the
  // restored gate. Electron's independent supervisor test consumes the same
  // pinned fixture and checks the underlying status-writer calls.
  function compareTraces() {
    step = 'interleaved-traces';
    verifyFiles();
    const traces = JSON.parse(
      readFileSync(join(source, 'traces.json'), 'utf8'),
    );
    const frames = JSON.stringify(traces.map((t) => t.frames));
    const wire = join(scratch, 'frames.json');
    const adapterFile = join(scratch, adapter, '../traces.ts');
    const nativeFile = join(here, 'src/bin/traces.rs');
    const program = readFileSync(join(source, 'traces.rs'), 'utf8');
    mkdirSync(join(here, 'src/bin'));
    writeFileSync(wire, frames, { flag: 'wx' });
    copyFileSync(join(source, 'traces.ts'), adapterFile);
    const bundle = join(scratch, 'traces.mjs');
    buildSync({
      absWorkingDir: scratch,
      entryPoints: [adapterFile],
      bundle: true,
      platform: 'node',
      format: 'esm',
      logLevel: 'silent',
      outfile: bundle,
    });
    const bundleDigest = digest(bundle);
    const checked = () => {
      verifyFiles();
      check(
        digest(adapterFile) === digest(join(source, 'traces.ts')) &&
          digest(wire) === hash(frames) &&
          digest(bundle) === bundleDigest,
        'trace-drift',
      );
    };
    checked();
    const projected = JSON.parse(
      run(
        node,
        '--input-type=module',
        '-e',
        `
      import {project} from './traces.mjs';
      import {readFileSync} from 'node:fs';
      console.log(JSON.stringify(JSON.parse(readFileSync('frames.json')).map(project)));
    `,
      ),
    );
    check(
      traces.length === 4 &&
        projected.length === traces.length &&
        new Set(traces.map((t) => t.finish.join(''))).size === 2,
      'trace-count',
    );
    for (const [index, { expected, finish, frames }] of traces.entries()) {
      const { snapshots, ...actual } = projected[index];
      const { supervisorWrites, ...observable } = expected;
      // Electron requests working for both admissions and again on the first
      // completion. Tauri emits changes only. Compare status transitions.
      const transitions = supervisorWrites.filter(
        (s, i) => s !== supervisorWrites[i - 1],
      );
      check(
        isDeepStrictEqual(actual, { finish, ...observable }) &&
          isDeepStrictEqual(transitions, actual.statuses) &&
          snapshots.length === frames.length &&
          snapshots.some(([a, b, status]) => a && b && status === 'working'),
        'trace-oracle',
      );
    }
    const execute = (code) => {
      checked();
      writeFileSync(nativeFile, code);
      const result = JSON.parse(
        run(
          'cargo',
          'run',
          '--release',
          '--quiet',
          '--offline',
          '--locked',
          '--manifest-path',
          join(here, 'Cargo.toml'),
          '--bin',
          'traces',
        ),
      );
      checked();
      check(
        digest(nativeFile) === hash(code) && result.length === traces.length,
        'trace-binary',
      );
      return result;
    };
    check(isDeepStrictEqual(projected, execute(program)), 'trace-parity');
    // Dropping the owner check on a text event contaminates two transcripts.
    const guard = 'if frame.target == frame.owner {';
    check(program.split(guard).length === 2, 'trace-mutation');
    const bad = execute(
      program.replace(
        guard,
        'if frame.target == frame.owner || (frame.kind == "text" && !jobs[index].finished) {',
      ),
    );
    const failures = traces.flatMap(({ name }, i) =>
      isDeepStrictEqual(bad[i].transcripts, projected[i].transcripts)
        ? []
        : [name],
    );
    check(
      isDeepStrictEqual(failures, ['crossed-control', 'retired-owner']),
      'trace-negative',
    );
    check(isDeepStrictEqual(projected, execute(program)), 'trace-restore');
    return {
      matched: traces.length,
      frames: projected.reduce((n, v) => n + v.snapshots.length, 0),
      negativeDetected: failures.length,
    };
  }
  const interleaved = compareTraces();
  return {
    version,
    interleaved,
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
      'Ordinary concurrency parity failed at ' +
        step +
        '. Check pinned inputs and ordinary dev-shell staging.',
    );
    process.exitCode = 1;
  }
}
