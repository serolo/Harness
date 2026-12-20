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
import { homedir } from 'node:os';
import { isDeepStrictEqual } from 'node:util';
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
const source = join(shell, 'ordinary-fork-pair-rs');
const crate = 'bridge';
const adapter = 'spikes/tauri-dev-shell/ordinary-fork-pair-rs/replay.ts';
const count = 52;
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
  'src/shared/sessionRecovery.ts',
  'src/main/tauri/devShellChatResume.ts',
  'src/main/tauri/devShellOrdinaryFork.ts',
  'src/main/tauri/devShellOrdinaryForkExecution.ts',
  'src/main/tauri/devShellOrdinaryMixed.ts',
  'src/main/tauri/devShellOrdinaryForkPair.ts',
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
const pair = 'spikes/tauri-dev-shell/src-tauri/src/ordinary_fork_pair.rs';
const pairPredicate = () =>
  extract(pair, /^pub\(super\) fn fork_pair_slot[\s\S]*?^\}/gmu);
function modules() {
  const native = 'spikes/tauri-dev-shell/src-tauri/src/ordinary_concurrency.rs';
  const mixed = 'spikes/tauri-dev-shell/src-tauri/src/ordinary_mixed.rs';
  const chat = 'spikes/tauri-dev-shell/src-tauri/src/ordinary_chat.rs';
  return new Map([
    ...buildFiles.map((file) => [file, readFileSync(join(source, file))]),
    [
      'src/native.rs',
      [
        extract(native, /^pub\(super\) fn ordinary_slot[\s\S]*?^\}/gmu),
        extract(mixed, /^pub\(super\) fn mixed_eligible[\s\S]*?^\}/gmu),
        extract(mixed, /^pub\(super\) fn mixed_slot[\s\S]*?^\}/gmu),
        pairPredicate(),
        extract(chat, /^fn owner_tag[\s\S]*?^\}/gmu),
        'impl ChildTurn {',
        extract(chat, /^ {4}fn visible_in\(&self, context:[\s\S]*?^ {4}\}/gmu),
        '}',
        extract(pair, /^impl Snapshot \{[\s\S]*?^\}/gmu),
        extract(chat, /^fn child_marker[\s\S]*?^\}/gmu),
        extract(chat, /^fn child_session_valid[\s\S]*?^\}/gmu),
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
  sources: '2f471077cd4a88baee21239989616a0b176a7b9ff72f9863b81a0bf49e69f41c',
  lock: '61e53b5a322bd7d1233cb9c34ab4b6af4e1f30c8f2b4e9541284b855f3d6b822',
  adapter: '52722fcc9daf4d68c42262daf5c7abfe8569aa4e370c10ece19b98395055d357',
  inputs: 'a490ea6b0fc78cc52f02cfd946750c325356eeda9ab5ad22c42f5b2bd2ece1e9',
  oracle: 'bc66ff1e5b1623504026c9d738d81b0ab965d5794e5390399e6b6e06e0cbc7ae',
  fingerprint: 'c5cee9cb46feb746',
  recording: 'f8d26252de38e81239f8435522ecca3f80601f68a45e34143f44d5095ad84e92',
  metadataDigest:
    '028ba910f1e20f8ea02e63aa18e26f9ec62ba61751d2733fc3927ddabc832454',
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
      '52',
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
        held.seed === 52 &&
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
    check(counts.independent === 24 && counts.malformed === 32, 'independent');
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
    projected: negativeControl(
      0,
      'let lineage = s.lineage();',
      'let lineage = if s.lineage == "projected" {Some("established")} else {s.lineage()};',
    ),
    denial: negativeControl(
      1,
      'let room = s.room(lineage == Some("established"));',
      'let room = false;',
    ),
    unknownPeer: negativeControl(1, 'self.peer != "unverified",', 'true,'),
    predecessor: negativeControl(2, 's.can_continue() && eligible', 'eligible'),
    beforeCapture: negativeControl(
      2,
      's.can_continue() && eligible',
      's.peer!="uncaptured" && s.can_continue() && eligible',
    ),
    resume: negativeControl(
      2,
      's.can_continue() && eligible',
      's.can_continue()',
    ),
    session: negativeControl(
      2,
      'then(|| child_marker(CHILD))',
      'then(|| child_marker(SIBLING))',
    ),
    stale: negativeControl(3, 's.revision == 2', 's.revision > 0'),
    interruption: negativeControl(4, 'if s.crossed', 'if false'),
    status: negativeControl(
      5,
      'ordinary_terminal_status(s.peer != "none")',
      'ordinary_terminal_status(false)',
    ),
    capacity: negativeControl(
      6,
      '"sessionId":child_marker(CHILD)',
      '"sessionId":null',
    ),
    secondHandle: negativeControl(
      6,
      '"sessionId":child_marker(SIBLING)',
      '"sessionId":null',
    ),
    isolation: negativeControl(
      7,
      '"spent" | "cleared" | "detached" | "pending" => vec![]',
      '"spent" | "detached" | "pending" => vec![]',
    ),
    crossed: negativeControl(8, 'if roles[target] == roles[from]', 'if true'),
  };
  check(
    JSON.stringify(Object.values(negativeDetected)) ===
      '[1,34,1,1,3,1,28,1,2,50,2,1,1,52]',
    'negative-counts',
  );
  const restored = compare();
  check(JSON.stringify(initial) === JSON.stringify(restored), 'restore');
  step = 'interleaved-traces';
  const interleaved = JSON.parse(
    evaluate(`
    import {isDeepStrictEqual} from 'node:util';
    import {samples,schedules} from './fixtures.mjs';
    import addon from './bridge/index.cjs';
    const all=schedules();
    if(all.length!==10||new Set(all.map(v=>v.first+v.mode)).size!==10)throw Error('Coverage');
    for(const [i,{first,mode,expected}] of all.entries()){
      const sample=samples()[i];
      if(sample.mode!==mode||sample.first!==first)throw Error('Schedule');
      for(const fn of [replay,addon.replay]){
        const actual=JSON.parse(fn(JSON.stringify(sample)))[8];
        if(!isDeepStrictEqual(actual,expected))throw Error('Trace');
      }
    }
    // One-byte limits for one and two provisional child handles.
    const boundary=samples().filter(v=>v.padding||v.retained);
    for(const fn of [replay,addon.replay]){
      const admitted=boundary.map(v=>JSON.parse(fn(JSON.stringify(v)))[6]);
      if(boundary.length!==8 || !isDeepStrictEqual(admitted,[false,false,true,false,true,true,false,false]))
        throw Error('Capacity boundary');
    }
    console.log(JSON.stringify({matched:all.length,boundary:boundary.length}));
  `),
  );
  verifyFiles();
  // The original RA corpus compares final rows and status transitions.
  // Separately reject drift invisible in joined text or admission-order rows.
  // The real Electron supervisor test consumes these very same schedules.
  function compareDelivery() {
    step = 'delivery-traces';
    verifyFiles();
    const fixture = join(scratch, 'traces.mjs');
    const input = join(scratch, 'frames.json');
    const ts = join(scratch, adapter, '../traces.ts');
    const bundle = join(scratch, 'delivery.mjs');
    const binary = join(here, 'src/bin/traces.rs');
    const slots = join(here, 'src/slots.rs');
    const program = readFileSync(join(source, 'traces.rs'), 'utf8');
    mkdirSync(join(here, 'src/bin'));
    const predicates = [
      extract(
        'spikes/tauri-dev-shell/src-tauri/src/ordinary_concurrency.rs',
        /^pub\(super\) fn ordinary_slot[\s\S]*?^\}/gmu,
      ),
      extract(
        'spikes/tauri-dev-shell/src-tauri/src/ordinary_mixed.rs',
        /^pub\(super\) fn mixed_slot[\s\S]*?^\}/gmu,
      ),
      pairPredicate(),
    ].join('\n');
    const nativeRead = [
      extract(
        'spikes/tauri-dev-shell/src-tauri/src/ordinary_chat.rs',
        /^fn child_marker[\s\S]*?^\}/gmu,
      ),
      extract(
        'spikes/tauri-dev-shell/src-tauri/src/ordinary_chat.rs',
        /^fn child_session_valid[\s\S]*?^\}/gmu,
      ),
      'impl Ledger {',
      extract(
        'spikes/tauri-dev-shell/src-tauri/src/ordinary_mixed.rs',
        /^ {4}pub\(super\) fn reserve_run[\s\S]*?^ {4}\}/gmu,
      ),
      '}',
    ].join('\n');
    const rotate = [
      'export function rotate(read, context) {',
      extract(
        'spikes/tauri-dev-shell/src/transport.ts',
        /^ {8}read\.sends\.delete\(context\);[\s\S]*?^ {12}: undefined;$/gmu,
      ),
      '}',
    ].join('\n');
    const rustRace = join(here, 'src/race.rs');
    const spending = join(here, 'src/spending.rs');
    const rotation = join(scratch, 'rotation.mjs');
    const race = join(ts, '../race.ts');
    copyFileSync(join(source, 'race.rs'), rustRace);
    copyFileSync(join(source, 'race.ts'), race);
    writeFileSync(spending, nativeRead, { flag: 'wx' });
    writeFileSync(rotation, rotate, { flag: 'wx' });
    writeFileSync(slots, predicates, { flag: 'wx' });
    const deliverySource =
      readFileSync(join(source, 'traces.ts'), 'utf8') +
      "\nexport { race } from './race';";
    writeFileSync(ts, deliverySource, { flag: 'wx' });
    copyFileSync(join(source, 'traces.mjs'), fixture);
    buildSync({
      absWorkingDir: scratch,
      entryPoints: [ts],
      bundle: true,
      platform: 'node',
      format: 'esm',
      logLevel: 'silent',
      outfile: bundle,
    });
    const bundleDigest = digest(bundle);
    const corpus = evaluate(
      "import { traces } from './traces.mjs'; console.log(JSON.stringify(traces()));",
    );
    check(
      hash(corpus) ===
        '3be9a1ba8d361eb41caffc7dc46f168bf254ba44a0d2ecc271f9d7480f1389a6',
      'delivery-corpus',
    );
    const traces = JSON.parse(corpus);
    const frames = JSON.stringify(traces.map((t) => t.frames));
    const expected = traces.map((t) => t.expected);
    const count = traces.reduce((sum, t) => sum + t.frames.length, 0);
    check(
      count === 94 &&
        traces.length === 10 &&
        new Set(expected.map((t) => JSON.stringify(t))).size === 10,
      'delivery-counts',
    );
    writeFileSync(input, frames, { flag: 'wx' });
    let expectedRace = digest(join(source, 'race.rs'));
    const checked = () => {
      verifyFiles();
      check(
        digest(ts) === hash(deliverySource) &&
          digest(rotation) === hash(rotate) &&
          digest(spending) === hash(nativeRead) &&
          digest(race) === digest(join(source, 'race.ts')) &&
          digest(rustRace) === expectedRace &&
          digest(fixture) === digest(join(source, 'traces.mjs')) &&
          digest(slots) === hash(predicates) &&
          digest(input) === hash(frames) &&
          digest(bundle) === bundleDigest,
        'delivery-drift',
      );
    };
    checked();
    const projected = JSON.parse(
      evaluate(`
      import {rotate} from './rotation.mjs';
      import {project,race} from './delivery.mjs';
      import {readFileSync} from 'node:fs';
      console.log(JSON.stringify(JSON.parse(readFileSync('frames.json')).map(frames=>({...project(frames),race:race(frames[0].owner,rotate)}))));
    `),
    );
    checked();
    for (const [i, { first }] of traces.entries()) {
      const second = first === 'left' ? 'right' : 'left';
      const capture = (id) => [
        id,
        'child49-' + hash('harness/offline49/' + id),
        true,
      ];
      expected[i].race = {
        spending: [[[second, ['send', 'resume']]], null],
        captures: [
          [capture(first), capture(second)],
          [capture(second), capture(first)],
        ],
        replacements: Array(4).fill([true, false, false]),
      };
    }
    check(isDeepStrictEqual(projected, expected), 'delivery-oracle');
    function execute(code) {
      checked();
      writeFileSync(binary, code);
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
        digest(binary) === hash(code) && result.length === traces.length,
        'delivery-binary',
      );
      return result;
    }
    check(isDeepStrictEqual(execute(program), projected), 'delivery-parity');
    function mutate(needle, replacement, field) {
      check(program.split(needle).length === 2, 'delivery-mutation');
      const bad = execute(program.replace(needle, replacement));
      for (const [i, item] of bad.entries()) {
        const original = expected[i];
        check(
          !isDeepStrictEqual(item[field], original[field]) &&
            isDeepStrictEqual({ ...item, [field]: original[field] }, original),
          'delivery-negative',
        );
      }
      return bad;
    }
    const reversed = mutate(
      'settlements.push(settled);',
      'settled.reverse(); settlements.insert(0, settled);',
      'settlements',
    );
    const swapped = mutate(
      'log.push(json!(["text", delta]));',
      'log.insert(0,json!(["text",delta]));',
      'events',
    );
    const merged = mutate(
      'log.push(json!(["text", delta]));',
      'if let Some(previous) = log.last_mut() { previous[1] = json!(format!("{}{}", previous[1].as_str()?,delta)); } else { log.push(json!(["text", delta])); }',
      'events',
    );
    const joined = (trace) =>
      trace.events.map(([owner, events]) => [
        owner,
        events.map((e) => e[1]).join(''),
      ]);
    check(
      merged.every((item, i) =>
        isDeepStrictEqual(joined(item), joined(expected[i])),
      ),
      'delivery-text',
    );
    // Damage each isolated witness in the supplemental model. The separately
    // extracted live helper inputs remain byte-checked throughout.
    const witness = readFileSync(rustRace, 'utf8');
    function corrupt(needle, replacement, decision) {
      check(witness.split(needle).length === 2, 'race-mutation');
      const changed = witness.replace(needle, replacement);
      expectedRace = hash(changed);
      writeFileSync(rustRace, changed);
      const bad = execute(program);
      for (const [i, item] of bad.entries()) {
        const original = expected[i];
        check(
          !isDeepStrictEqual(item.race[decision], original.race[decision]) &&
            isDeepStrictEqual(
              {
                ...item,
                race: { ...item.race, [decision]: original.race[decision] },
              },
              original,
            ),
          'race-negative',
        );
      }
      writeFileSync(rustRace, witness);
      expectedRace = hash(witness);
      return bad.length;
    }
    const grants = corrupt(
      'keys.push(grant.action);',
      'keys.push("stale");',
      'spending',
    );
    const captures = corrupt(
      'child_marker(owner)',
      'child_marker(peer)',
      'captures',
    );
    const replacements = corrupt(
      'fits(false, false)',
      'fits(true, false)',
      'replacements',
    );
    check(isDeepStrictEqual(execute(program), projected), 'delivery-restore');
    return {
      matched: expected.length,
      frames: count,
      reversed: reversed.length,
      merged: merged.length,
      swapped: swapped.length,
      races: expected.length,
      grants,
      captures,
      replacements,
    };
  }
  const delivery = compareDelivery();
  return {
    version,
    delivery,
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
      'Ordinary fork pair parity failed at ' +
        step +
        '. Check pinned inputs and ordinary dev-shell staging.',
    );
    process.exitCode = 1;
  }
}
