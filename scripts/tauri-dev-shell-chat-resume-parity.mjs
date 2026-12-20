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
const source = 'spikes/tauri-dev-shell/chat-resume-rs';
const projection = 'src/main/tauri/devShellChatResume.ts';
const reducer = 'src/renderer/features/chat/chatHistoryProjection.ts';
const shared = 'src/shared/sessionRecovery.ts';
const crate = 'bridge';
const digest = (file) =>
  createHash('sha256').update(readFileSync(file)).digest('hex');
const check = (ok, stage) => {
  if (!ok) {
    step = stage;
    throw new Error(stage);
  }
};
const scratch = mkdtempSync(join(tmpdir(), 'tauri-resume-'));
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
  const encoder = source + '/encode.ts';
  for (const file of [
    shared,
    projection,
    reducer,
    adapter,
    encoder,
    source + '/fixtures.mjs',
  ])
    copy(file);
  writeFileSync(
    join(scratch, 'package.json'),
    '{"name":"fixture","private":true,"type":"module"}',
  );
  ra('bridge', '.', adapter, '--kind', 'napi', '--out', crate);
  step = 'prepare';
  buildSync({
    stdin: {
      contents:
        "export {encodeSample} from './" +
        encoder +
        "'; export {replay} from './" +
        adapter +
        "';",
      resolveDir: scratch,
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    logLevel: 'silent',
    outfile: join(scratch, 'oracle.mjs'),
  });
  const imports = `import {encodeSample as encode,replay} from './oracle.mjs';
      import {examples} from './${source}/fixtures.mjs';`;
  const inputs = run(
    node,
    '--input-type=module',
    '-e',
    imports +
      `
    for (const sample of examples) {
      const encoded=encode(sample);
      if(!replay(encoded)) throw Error();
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
      [adapter, shared, projection, reducer].every(
        (file) => metadata.file_sha256[file] === digest(join(root, file)),
      ),
    'fingerprint',
  );
  const metadataDigest = digest(join(here, 'recorded-from.json'));
  const inputsDigest = digest(cases);
  check(
    metadata.fingerprint === '8f24877ad94b69ea' &&
      metadataDigest ===
        'a66a2245e3fc7ca383e4129689bc0858e3aac9cab03f17625a4f9ba606ea9094' &&
      digest(join(root, encoder)) ===
        'd37029f8f75ff63e9ba7f758812e0b49f237241da7ecc1884781074976ba5cff' &&
      digest(join(root, source, 'fixtures.mjs')) ===
        '7d10028dee5a38d3f51c06be63e2b707872a67456199bc088e811ee5bdce3adf' &&
      digest(cases) ===
        'a64043c36d058803eee97cf52845cfb2c2e6e0bece7c3101d4f8f9628e3b1981' &&
      recording ===
        '2e34f3c64bf70602d24021070d0ff82c805356137d4cdfefb087cfeb1e296fb6',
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
  const gate = JSON.parse(ra('gate', crate, '--held-out-seed', '29', '--json'));
  check(
    gate.passed &&
      gate.behavior.matched === count &&
      gate.behavior.total === count &&
      diff.passed === count &&
      diff.total === count &&
      !diff.failed &&
      !diff.missing.length &&
      !diff.recording.problems.length &&
      gate.held_out.seed === 29 &&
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
  const heldOutDigest = digest(join(root, source, 'heldOut.mjs'));
  const sidecarDigest = digest(join(root, source, 'sidecar.mjs'));
  check(
    heldOutDigest ===
      'fdc7a50e02cb6dfcfb419d3b512a512899bd094d37fb9cbc8527ee16083dec0f' &&
      sidecarDigest ===
        '6971b9d5ebf97a069aaab2175bf228fd8375ab79b2edfa0d5ff2350978ef3287',
    'independent-fixtures',
  );
  copy(source + '/heldOut.mjs');
  // Bind the verified Node ABI exactly. Never search scratch ancestors.
  const sqlite = join(plan.resourceTarget, 'node_modules/better-sqlite3');
  buildSync({
    entryPoints: [join(root, source, 'sidecar.mjs')],
    alias: { '@shared': join(root, 'src/shared'), 'better-sqlite3': sqlite },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: [sqlite],
    logLevel: 'silent',
    outfile: join(scratch, 'sidecar.cjs'),
  });
  const counts = JSON.parse(
    execFileSync(
      node,
      [
        '--input-type=module',
        '-e',
        imports +
          `
    import {heldOut} from './${source}/heldOut.mjs';
    import addon from './bridge/index.cjs';
    import session from './sidecar.cjs';
    const samples=await session.sessionSamples();
    const seen=new Set(examples.map(encode));
    for(const sample of [...heldOut,...samples]){
      const encoded=encode(sample),expected=replay(encoded);
      const actual=addon.replay(encoded);
      if(seen.has(encoded)||!expected||actual!==expected)throw Error();
      if(samples.includes(sample))session.verifySessionProjection(sample,actual);
      seen.add(encoded);
    }
    console.log(JSON.stringify({independent:heldOut.length,session:samples.length}));`,
      ],
      options,
    ),
  );
  check(counts.independent >= 32 && counts.session === 4, 'independent');
  // Mutations target two independent decisions and always start from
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
        [adapter, shared, projection, reducer].every(
          (file) =>
            metadata.file_sha256[file] === digest(join(scratch, file)) &&
            metadata.file_sha256[file] === digest(join(root, file)),
        ),
      'drift',
    );
    return drift.failed;
  };
  const staleSource = negativeControl('data["source"] != choice[0]', 'false');
  const overBudget = negativeControl(
    'const LIMIT: usize = 24_000;',
    'const LIMIT: usize = 24_001;',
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
      files: metadata.file_sha256,
      cli: digest(tool),
      metadataDigest,
      heldOutDigest,
      sidecarDigest,
      lock: digest(join(here, 'Cargo.lock')),
      matched: count,
      heldOut: gate.held_out,
      ...counts,
      differences: 0,
      negativeDetected: { staleSource, overBudget },
    }),
  );
} catch {
  console.error(
    'Offline chat Resume parity failed at ' +
      step +
      '. Check the pinned prerequisites and default dev-shell staging.',
  );
  process.exitCode = 1;
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
