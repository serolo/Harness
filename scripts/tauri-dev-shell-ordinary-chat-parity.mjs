#!/usr/bin/env node
// Re-record both reviewed TypeScript oracles. The ordinary callback and
// database traces are held back until the Rust ports pass the pinned gates.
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
import { buildSync } from 'esbuild';
import {
  createDevShellStagePlan,
  nativeHostTarget,
} from './tauri-dev-shell-stage.mjs';
import {
  heldOutCounts,
  readStagingGate,
} from './tauri-dev-shell-git-staging-gate.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const shell = 'spikes/tauri-dev-shell';
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const digest = (file) => sha(readFileSync(file));
const cli = '3c321bc9fee537892bab135eb84f20675e6c41246af92e9030e8edd1e6ce7e46';
const probes = {
  'ordinarySession.mjs':
    '43133e2b40e9e5056ea8dea586001d4af938c65345a790e000d1d00799760751',
  'ordinaryTraces.mjs':
    'c878bd582eb308ef02d484217f2db342590f990d5cdcd2fafb7ac8d97949e3ee',
};
const builds = [
  'Cargo.toml',
  'Cargo.lock',
  'build.rs',
  'index.cjs',
  'src/lib.rs',
  'src/port.rs',
];
const stream = {
  name: 'stream',
  runtime: [
    'src/main/tauri/devShellChatStreamState.ts',
    'src/renderer/features/chat/fixtureChatStreamReducer.ts',
  ],
  fingerprint: '19140c474d178293',
  inputs: '9ec868943593b3afc4de6789c57ee8b20991ebbfc47dedfc8a78cfba9f51b19e',
  recording: '1e90a1d8cf6839007b2e8378f17ec0f3b931062413047ef203d0590299abb0dd',
  metadata: '3d7e8edd74a6776c4772737f09bf996816ae38549d5bababce1d08818a011baf',
  sources: '43c3a7da74cc57eee3af4f434523525f4f4733a5ceb1d3bef37956d087481b37',
  mutations: [
    [
      'reordered',
      'self.text.push_str(data);',
      'self.text.insert_str(0,data);',
      12,
    ],
    [
      'staleStop',
      'if owner == target {',
      'if owner == target || op == "stop" {',
      6,
    ],
  ],
};
const history = {
  name: 'history',
  runtime: ['src/renderer/features/chat/chatHistoryProjection.ts'],
  fingerprint: 'f3dfeedb6d998d51',
  inputs: 'c88aa066a09a682e72e8ca1a6bcf0dea343fc363ba2f314ef00ab86996d99ee9',
  recording: '47ea15010910d129e8944d9a99c3c6a4d2537ee7af200dcdff9fb0597ed936f3',
  metadata: 'ba3831caa555fdd0fa43c10923765ed498f24854134707fc3e249cbbf30fc5a4',
  sources: '8e3038452ac41227632effc04b95c0e7693127196a6b0c413dd5766ddaa1a2ea',
  mutations: [['foreign', 'row["contextId"] == batch.context_id', 'true', 20]],
};
let stage = 'setup';
function check(ok, tag) {
  if (!ok) {
    stage = tag;
    throw new Error(tag);
  }
}
function runPort(scratch, options, node, tool, pin) {
  const cwd = join(scratch, pin.name);
  mkdirSync(cwd);
  const job = { ...options, cwd };
  const ra = (cmd, ...args) => {
    stage = pin.name + '-' + cmd;
    return execFileSync(tool, [cmd, ...args], job).trim();
  };
  const source = shell + '/chat-' + pin.name + '-rs';
  const adapter = source + '/replay.ts';
  const files = [
    ...pin.runtime,
    adapter,
    source + '/encode.ts',
    source + '/fixtures.mjs',
  ];
  const sources = () =>
    sha(
      JSON.stringify(
        [...files, ...builds.map((f) => source + '/' + f)].map((f) => [
          f,
          digest(join(root, f)),
        ]),
      ),
    );
  check(sources() === pin.sources, 'source-drift');
  for (const file of files) {
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    copyFileSync(join(root, file), join(cwd, file));
  }
  writeFileSync(
    join(cwd, 'package.json'),
    '{"name":"fixture","private":true,"type":"module"}',
  );
  const crate = 'bridge';
  const here = join(cwd, crate);
  ra('bridge', '.', adapter, '--kind', 'napi', '--out', crate);
  stage = 'inputs';
  buildSync({
    stdin: {
      resolveDir: cwd,
      contents: `import {encodeSample} from './${source}/encode.ts';
      import {examples} from './${source}/fixtures.mjs';
      import {replay} from './${adapter}';
      for(const example of examples){
        const encoded=encodeSample(example);
        if(!replay(encoded))throw Error();
        console.log(JSON.stringify({fn:'replay',args:[encoded]}));
      }`,
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    logLevel: 'silent',
    outfile: join(cwd, 'inputs.mjs'),
  });
  const inputs = execFileSync(node, ['inputs.mjs'], job);
  const count = inputs.trim().split('\n').length;
  check(count > 0 && sha(inputs) === pin.inputs, 'corpus');
  const cases = join(cwd, 'inputs.jsonl');
  writeFileSync(cases, inputs);
  ra('record', crate, '--count', '0', '--inputs', 'inputs.jsonl');
  const metadata = join(here, 'recorded-from.json');
  const metadataDigest = digest(metadata);
  const recorded = JSON.parse(readFileSync(metadata));
  check(
    metadataDigest === pin.metadata &&
      recorded.cases === count &&
      !recorded.dropped &&
      recorded.fingerprint === pin.fingerprint &&
      [adapter, ...pin.runtime].every(
        (f) => recorded.file_sha256[f] === digest(join(root, f)),
      ),
    'recording',
  );
  rmSync(join(here, 'src'), { recursive: true });
  mkdirSync(join(here, 'src'));
  for (const f of builds) copyFileSync(join(root, source, f), join(here, f));
  const port = join(here, 'src/port.rs');
  const original = readFileSync(port, 'utf8');
  function intact() {
    check(
      digest(metadata) === metadataDigest &&
        digest(cases) === pin.inputs &&
        digest(join(here, 'cases.jsonl')) === pin.recording &&
        sources() === pin.sources &&
        digest(tool) === cli &&
        files.every((f) => digest(join(root, f)) === digest(join(cwd, f))) &&
        builds.every(
          (f) => digest(join(root, source, f)) === digest(join(here, f)),
        ),
      'drift',
    );
  }
  function compare() {
    intact();
    ra('build', crate);
    const diff = JSON.parse(ra('diff', crate, '--json'));
    stage = pin.name + '-held-out';
    const gate = readStagingGate(
      spawnSync(tool, ['gate', crate, '--held-out-seed', '38', '--json'], job),
    );
    const held = heldOutCounts(gate.held_out);
    check(
      gate.behavior.matched === count &&
        gate.behavior.total === count &&
        diff.passed === count &&
        diff.total === count &&
        diff.failed === 0 &&
        !diff.missing.length &&
        !diff.recording.problems.length &&
        held.seed === 38 &&
        held.fresh > 0 &&
        held.perturbed > 0 &&
        !held.accepted &&
        !held.failed &&
        !held.ill_typed &&
        [gate, diff].every(
          (r) =>
            r.comparison.known_diffs === 0 &&
            r.comparison.dropped === 0 &&
            r.progress.known_failing === 0,
        ),
      'comparison',
    );
    intact();
    return held;
  }
  const held = compare();
  const negativeDetected = {};
  for (const [name, needle, replacement, expected] of pin.mutations) {
    check(original.split(needle).length === 2, 'mutation-point');
    writeFileSync(port, original.replace(needle, replacement));
    ra('build', crate);
    stage = 'negative-control';
    const result = spawnSync(tool, ['diff', crate, '--json'], job);
    const drift = JSON.parse(result.stdout);
    check(
      result.status !== null &&
        result.status !== 0 &&
        drift.total === count &&
        drift.failed === expected &&
        drift.passed + drift.failed === count &&
        !drift.missing.length &&
        !drift.recording.problems.length,
      'undetected-mutation',
    );
    negativeDetected[name] = drift.failed;
    writeFileSync(port, original);
    intact();
  }
  check(JSON.stringify(compare()) === JSON.stringify(held), 'restore');
  return {
    fingerprint: pin.fingerprint,
    inputs: pin.inputs,
    recording: pin.recording,
    sources: pin.sources,
    metadataDigest,
    matched: count,
    held,
    negativeDetected,
  };
}

function verify(scratch) {
  const probesIntact = () =>
    Object.entries(probes).every(
      ([file, hash]) =>
        digest(join(root, shell, 'chat-stream-rs', file)) === hash,
    );
  check(probesIntact(), 'probes');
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
  check(
    digest(tool) === cli &&
      run(tool, '--version') === 'rust-anything 6.1.0' &&
      run(node, '--version') === 'v22.12.0',
    'tools',
  );
  const lifecycle = runPort(scratch, options, node, tool, stream);
  const transcript = runPort(scratch, options, node, tool, history);

  // Compile the exact private broker function in isolation. Neither production
  // runtime needs a new public entry point or a binding for title generation.
  stage = 'title';
  const source = readFileSync(
    join(root, shell, 'src-tauri/src/ordinary_chat.rs'),
    'utf8',
  );
  const [title] =
    source.match(/fn first_title\(prompt: &str\) -> String \{[\s\S]*?\n\}/g) ??
    [];
  const [oracle] =
    readFileSync(
      join(root, 'src/main/tauri/devShellChatStreamStore.ts'),
      'utf8',
    ).match(/export function ordinaryChatTitle\([\s\S]*?\n\}/g) ?? [];
  check(
    title &&
      source.split('fn first_title(').length === 2 &&
      sha(title) ===
        'a5c8e59f2b41217d78403e282b1d9bee2e4cc4de9edc7a55852df5b08f310fba' &&
      oracle &&
      sha(oracle) ===
        '306d8af2a57de60e0503a8eef3d755e400b082ce42ed73508feb8eba94414c09',
    'title-extraction',
  );
  writeFileSync(
    join(scratch, 'title.rs'),
    title +
      '\nfn main(){print!("{}",first_title(&std::env::args().nth(1).unwrap()));}',
  );
  run('rustc', '--edition=2021', 'title.rs', '-o', 'title');
  stage = 'sqlite';
  const sqlite = join(plan.resourceTarget, 'node_modules/better-sqlite3');
  buildSync({
    entryPoints: [join(root, shell, 'chat-stream-rs/ordinarySession.mjs')],
    alias: { '@shared': join(root, 'src/shared'), 'better-sqlite3': sqlite },
    external: [sqlite],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    logLevel: 'silent',
    outfile: join(scratch, 'session.cjs'),
  });
  const counts = JSON.parse(
    run(
      node,
      '--input-type=module',
      '-e',
      `
    import {execFileSync} from 'node:child_process';
    import session from './session.cjs';
    import stream from './stream/bridge/index.cjs';
    import history from './history/bridge/index.cjs';
    const title=text=>execFileSync('./title',[text],{encoding:'utf8',timeout:5000});
    console.log(JSON.stringify(await session.verifyOrdinary(stream,history,title)));
  `,
    ),
  );
  check(
    probesIntact() &&
      counts.independent === 24 &&
      counts.session === 3 &&
      counts.titles === 7 &&
      counts.rejected === 10,
    'coverage',
  );
  return {
    cli,
    probes,
    nodeArchive: plan.targetConfig.sha256,
    lifecycle,
    transcript,
    title: sha(title),
    ...counts,
    differences: 0,
  };
}

try {
  const scratch = mkdtempSync(join(tmpdir(), 'ordinary-chat-parity-'));
  let result;
  try {
    result = verify(scratch);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  console.log(JSON.stringify(result));
} catch {
  console.error(
    'Offline ordinary chat parity failed at ' +
      stage +
      '. Check pinned tools and staging.',
  );
  process.exitCode = 1;
}
