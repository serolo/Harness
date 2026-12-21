#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { verifyProvenance } from './tauri-dev-shell-ordinary-fork-first-pair-provenance.mjs';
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
import { buildSync, transformSync } from 'esbuild';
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
const source = join(shell, 'ordinary-fork-first-pair-rs');
const crate = 'bridge';
const adapter = 'spikes/tauri-dev-shell/ordinary-fork-first-pair-rs/replay.ts';
const count = 55;
const buildFiles = [
  'Cargo.toml',
  'Cargo.lock',
  'build.rs',
  'index.cjs',
  'src/lib.rs',
  'src/port.rs',
  'src/tests.rs',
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
  'src/main/tauri/devShellOrdinaryForkFirst.ts',
  'src/main/tauri/devShellOrdinaryForkFirstEstablished.ts',
  'src/main/tauri/devShellOrdinaryForkFirstPair.ts',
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
  const childParser = 'src/main/tauri/devShellOrdinaryForkExecutionStore.ts';
  const quota = 'src/main/tauri/devShellChatForkStore.ts';
  const concurrency = 'src/main/tauri/devShellOrdinaryConcurrency.ts';
  const policy = 'src/main/tauri/devShellChatEditPolicy.ts';
  return new Map([
    ...runtimeFiles.map((file) => [file, readFileSync(join(root, file))]),
    [
      childParser,
      [
        "import { UUID } from './devShellChatEditPolicy';",
        "import { requireStream } from './devShellChatStreamStore';",
        extract(childParser, /^export function parseChildStart[\s\S]*?^\}/gmu),
      ].join('\n'),
    ],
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
const first = 'spikes/tauri-dev-shell/src-tauri/src/ordinary_fork_first.rs';
const firstPredicate = () =>
  extract(first, /^pub\(super\) fn first_compatible[\s\S]*?^\}/gmu);
const established =
  'spikes/tauri-dev-shell/src-tauri/src/ordinary_fork_first_established.rs';
const newPair = () =>
  extract(established, /^pub\(super\) fn first_established_pair[\s\S]*?^\}/gmu);
const siblings =
  'spikes/tauri-dev-shell/src-tauri/src/ordinary_fork_first_pair.rs';
const firstPair = () =>
  extract(siblings, /^pub\(super\) fn first_pair_slot[\s\S]*?^\}/gmu);
function modules() {
  const native = 'spikes/tauri-dev-shell/src-tauri/src/ordinary_concurrency.rs';
  const chat = 'spikes/tauri-dev-shell/src-tauri/src/ordinary_chat.rs';
  // Cargo can test the standalone crate without the scratch build. Check its
  // literal include byte for byte and always replay the live extraction.
  const helpers =
    [
      extract(native, /^pub\(super\) fn ordinary_slot[\s\S]*?^\}/gmu),
      firstPair(),
      extract(chat, /^fn child_marker[\s\S]*?^\}/gmu),
      extract(native, /^fn ordinary_terminal_status[\s\S]*?^\}/gmu),
    ].join('\n\n') + '\n';
  check(
    readFileSync(join(source, 'src/native.rs')).equals(Buffer.from(helpers)),
    'native-helpers',
  );
  return new Map([
    ...buildFiles.map((file) => [file, readFileSync(join(source, file))]),
    ['src/native.rs', helpers],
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
  sources: '901182dc6bf579be7182810ece5cefcabec977d5b8b517adb85867a93ca9eeb8',
  lock: '61e53b5a322bd7d1233cb9c34ab4b6af4e1f30c8f2b4e9541284b855f3d6b822',
  adapter: '86be0e3c272afa49fb2e9395a42780468999b474d6b526e16d171cd67ea518d6',
  inputs: 'fa3269beaadc175f0213aa86e01eecab3de1d40c89c0e2a7004a5f6e3e43f09b',
  oracle: 'b9a5c0be2dcfa1d9ba173ec33920facd623a68868d0627bb6cedf375b33c6151',
  fingerprint: 'b081ae78dde3a1e5',
  recording: '2468a788b892718f5e03a64b3d9888c2d6717c983f874c2acddebe09951c42f7',
  metadataDigest:
    '062af221906d96d73bd45e6903afbb595f53e0930332fd07f0176037454967de',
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
      '55',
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
        held.seed === 55 &&
        held.requested === 100 &&
        // Rust Anything 6.1.0 reports 200 fresh cases for this exact seed.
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
    check(counts.independent === 46 && counts.malformed === 46, 'independent');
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

  // Mutate a separate bundle of the TypeScript caller. Neither the recorded
  // oracle nor the workspace files can be modified by these fault controls.
  function corruptReference(needle, replacement, expected) {
    const source = readFileSync(join(scratch, adapter), 'utf8');
    check(source.split(needle).length === 2, 'reference-mutation');
    const dir = join(scratch, adapter, '..');
    const path = join(scratch, 'negative.mjs');
    buildSync({
      absWorkingDir: scratch,
      stdin: {
        contents: source.replace(needle, replacement),
        loader: 'ts',
        resolveDir: dir,
      },
      bundle: true,
      platform: 'node',
      format: 'esm',
      outfile: path,
      logLevel: 'silent',
    });
    const before = digest(path);
    const count = Number(
      evaluate(`
      import {samples} from './fixtures.mjs';
      import {isDeepStrictEqual} from 'node:util';
      import {replay as broken} from './negative.mjs';
      let changed=0;
      for(const v of samples()){
        const wire=JSON.stringify(v);
        const a=JSON.parse(replay(wire)), b=JSON.parse(broken(wire));
        if(!isDeepStrictEqual(a,b)){
          if(isDeepStrictEqual(a[2],b[2]))throw Error('Wrong mutation');
          changed++;
        }
      }
      console.log(changed);`),
    );
    check(count === expected && digest(path) === before, 'reference-drift');
    rmSync(path);
    verifyFiles();
    return count;
  }
  const negativeDetected = {
    reversedClaim: corruptReference(
      'const retry = !!claim();',
      'Object.assign(tab,winner);const retry=!!claim();Object.assign(tab,spentChild(tab));',
      25,
    ),
    unprovedOverlap: corruptReference(
      'if (!evidence(child) || evidence(sibling))',
      'if (!evidence(sibling)) return [true, room, null]; if (!evidence(child))',
      23,
    ),
    deniesBoth: negativeControl(1, 'let room = s.room();', 'let room = false;'),
    unproved: negativeControl(
      0,
      'let eligible = s.eligible();',
      'let eligible = true;',
    ),
    stolenSlot: negativeControl(1, 'let room = s.room();', 'let room = true;'),
    claimBeforeCapacity: negativeControl(2, '&& s.capacity()', '&& true'),
    claimAfterAbort: negativeControl(
      2,
      '"noWinner" | "beforeClaim" | "exchanged"',
      '"noWinner" | "exchanged"',
    ),
    exchanged: negativeControl(
      2,
      '"noWinner" | "beforeClaim" | "exchanged"',
      '"noWinner" | "beforeClaim"',
    ),
    unilateral: negativeControl(1, '"legacy" | "unilateral"),', '"legacy"),'),
    substituted: negativeControl(1, 'self.grant != "substituted"', 'true'),
    wrongOwner: negativeControl(1, 'self.lineage != "wrongOwner" && ', ''),
    generation: negativeControl(3, 's.generation == 1 && ', ''),
    feed: negativeControl(3, 's.feed == 1 && ', ''),
    revision: negativeControl(3, 's.revision == 2 && ', ''),
    claimCount: negativeControl(2, 'json!([1, "codex"', 'json!([2, "codex"'),
    claimOnly: negativeControl(
      7,
      'let inserted = won && s.lineage != "afterClaim";',
      'let inserted = won;',
    ),
    stale: negativeControl(0, 'self.peer != "stale"', 'true'),
    repeatClaim: negativeControl(2, 'own, state, false', 'own, state, true'),
    alias: negativeControl(
      2,
      'captured.then(|| child_marker(child))',
      'captured.then(|| child_marker("sibling"))',
    ),
    revocation: negativeControl(3, '&& s.lineage != "revoked"', ''),
    interruption: negativeControl(4, 'if s.crossed {', 'if false {'),
    attention: negativeControl(
      5,
      'ordinary_terminal_status(!idle)',
      'ordinary_terminal_status(false)',
    ),
    claimOnlyAttention: negativeControl(
      5,
      'if idle && !inserted {',
      'if false {',
    ),
    retained: negativeControl(6, 'bytes <= 65536', 'bytes <= 99999'),
    isolation: negativeControl(7, 'vec![if idle { 1 } else { 2 }]', 'vec![0]'),
    wrongTurn: negativeControl(7, 'if idle { 1 } else { 2 }', '2'),
    switched: negativeControl(
      9,
      '(won && !idle && s.peer != "uncaptured").then(|| child_marker(peer))',
      '(won && !idle && s.peer != "uncaptured").then(|| child_marker(child))',
    ),
    crossed: negativeControl(8, 'if roles[target] == roles[from]', 'if true'),
  };
  check(
    JSON.stringify(Object.values(negativeDetected)) ===
      '[25,23,46,15,9,5,1,2,1,1,1,1,1,1,25,2,1,25,21,1,2,51,1,2,23,3,18,55]',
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
    // One-byte limits for one and two provisional handles.
    const boundary=samples().filter(v=>v.padding||v.retained);
    for(const fn of [replay,addon.replay]){
      const admitted=boundary.map(v=>JSON.parse(fn(JSON.stringify(v)))[6]);
      if(boundary.length!==8 || !isDeepStrictEqual(admitted,[false,false,true,false,true,false,true,false]))
        throw Error('Capacity boundary');
    }
    console.log(JSON.stringify({matched:all.length,boundary:boundary.length}));
  `),
  );
  verifyFiles();
  // The original RA corpus compares final rows and status transitions.
  // Separately reject drift invisible in joined text or admission-order rows.
  // The separate Electron reference covers both admission orders and scoped stops.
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
      firstPredicate(),
      pairPredicate(),
      newPair(),
      firstPair(),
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
      firstPair(),
      extract(
        siblings,
        /^#\[derive\(Clone\)\]\npub\(super\) struct FirstRead[\s\S]*?^impl FirstRead \{[\s\S]*?^\}/gmu,
      ),
      'impl Snapshot {',
      extract(siblings, /^ {4}pub\(super\) fn first_peer[\s\S]*?^ {4}\}/gmu),
      '}',
      'impl Ledger {',
      extract(
        siblings,
        /^ {4}pub\(super\) fn reserve_with_first_pair[\s\S]*?^ {4}\}/gmu,
      ),
      extract(
        'spikes/tauri-dev-shell/src-tauri/src/ordinary_mixed.rs',
        /^ {4}pub\(super\) fn reserve_run[\s\S]*?^ {4}\}/gmu,
      ),
      extract(
        first,
        /^ {4}pub\(super\) fn reserve_with_first[\s\S]*?^ {4}\}/gmu,
      ),
      extract(
        established,
        /^ {4}pub\(super\) fn reserve_with_established[\s\S]*?^ {4}\}/gmu,
      ),
      '}',
    ].join('\n');
    const transport = 'spikes/tauri-dev-shell/src/transport.ts';
    const rotate = [
      transformSync(
        extract(transport, /^function retainFirstPeers\([\s\S]*?^\}/gmu),
        { loader: 'ts' },
      ).code,
      'export function rotate(read, context, child, ordinaryChildToken) {',
      extract(
        'spikes/tauri-dev-shell/src/transport.ts',
        /^ {8}read\.sends\.delete\(context\);[\s\S]*?^ {12}: undefined;[\s\S]*?^ {8}\}[\s\S]*?^ {8}\}$/gmu,
      ),
      extract(
        transport,
        /^ {8}if \(this\.ordinaryRead\)\n {10}retainFirstPeers\([\s\S]*?^ {10}\);/gmu,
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
      expected[i].race = {
        legacy: [],
        spending: [[[first === 'left' ? 'right' : 'left', ['first']]], null],
        captures: ['child49-' + hash('harness/offline49/' + first), null, true],
        replacements: [
          true,
          true,
          true,
          true,
          true,
          true,
          true,
          true,
          true,
          false,
        ],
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
    const lost = mutate(
      'log.push(json!(["text", delta]));',
      'if *owner != Role::Left {log.push(json!(["text",delta]));}',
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
    const legacy = corrupt(
      'first_read: None,\n        first_pair_source: None,',
      'first_read: None, first_pair_source: Some("wrong".into()),',
      'legacy',
    );
    const grants = corrupt('json!(keys)', 'json!([keys,"stale"])', 'spending');
    const captures = corrupt(
      'child_marker(first)',
      'child_marker(second)',
      'captures',
    );

    // Every eligible combination is allowed. Missing reciprocal authority
    // must still reject a first/first replacement even with a free slot.
    const replacements = corrupt(
      '(compatible && fits) || extra || pair',
      '(compatible && fits) || extra',
      'replacements',
    );
    const overbooked = corrupt(
      'first_pair_slot(true, true, false, true)',
      'first_pair_slot(true, true, true, true)',
      'replacements',
    );
    check(isDeepStrictEqual(execute(program), projected), 'delivery-restore');
    return {
      matched: expected.length,
      frames: count,
      reversed: reversed.length,
      lost: lost.length,
      merged: merged.length,
      swapped: swapped.length,
      races: expected.length,
      legacy,
      grants,
      captures,
      replacements,
      overbooked,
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
      'Ordinary fork first pair parity failed at ' +
        step +
        '. Check pinned inputs and ordinary dev-shell staging.',
    );
    process.exitCode = 1;
  }
}
