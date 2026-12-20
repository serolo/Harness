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
const crate = 'spikes/tauri-dev-shell/knowledge-search-rs';
const source = 'src/main/knowledge/basicSearch';
const digest = (file) =>
  createHash('sha256').update(readFileSync(file)).digest('hex');
const check = (ok, stage) => {
  if (!ok) throw new Error(stage);
};
const scratch = mkdtempSync(join(tmpdir(), 'tauri-knowledge-'));
const approval = process.argv.length === 3 && process.argv[2] === '--approval';
let step = 'setup';
try {
  const target = nativeHostTarget();
  check(
    target === 'aarch64-apple-darwin' &&
      (approval || process.argv.length === 2),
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
  copy(source + '.ts');
  copy(source + 'Replay.ts');
  writeFileSync(
    join(scratch, 'package.json'),
    '{"name":"fixture","private":true,"type":"module"}',
  );
  ra('bridge', '.', source + 'Replay.ts', '--kind', 'napi', '--out', crate);
  step = 'prepare';
  if (approval) {
    // Run independent fixture reconstruction under the pinned scratch Node.
    // The original Tauri 19 comparison and the staged app use no test code.
    copy('src/main/tauri/devShellKnowledgePages.json');
    copy('src/main/tauri/devShellKnowledgeActivity.json');
    writeFileSync(
      join(scratch, crate, 'fixtures.mjs'),
      `
      import { readFileSync } from 'node:fs';
      const load = name => JSON.parse(readFileSync('src/main/tauri/devShellKnowledge' + name + '.json','utf8'));
      const seed = load('Pages');
      const proposal = load('Activity').proposals[0];
      const [edit] = proposal.operations;
      if (proposal.id !== 'sample-queue' || proposal.operations.length !== 1 ||
          edit.op !== 'update' || edit.path !== 'guides/queue.md' ||
          seed.length !== 3 || seed[1][1] !== edit.path ||
          seed[1][3] !== 'Queue jobs use a local cache.' ||
          edit.content !== 'Queue jobs refresh expired entries on the next request.') throw Error();
      const versions = [false,true].map(applied => seed.map(([id,path,title,original]) => {
        const body = applied && path === edit.path ? edit.content : original;
        return {id,path,title,type:'Note',status:'canonical',tags:[],body,content:body,frontmatter:{}};
      }));
      const pairs = cases => cases.flatMap(([query,limit=12]) =>
        versions.map(pages => ({pages,query,limit})));
      export const examples = pairs([
        ['local'],['refresh'],['queue cache'],['queue cache',1],['retry'],
        ['cache'],['QUEUE Queue'],['the and'],['unmatched'],['entries',2],
        ['refresh expired request'],['guide',100]
      ]);
      export const heldOut = pairs([
        ['expired'],['next'],['request'],['jobs'],['use cache'],['local refresh'],
        ['cache cache queue'],['queue cache',2],['guides'],['failed'],['retry queue'],
        ['entries expire'],['jobs queue',1],['refresh refresh'],['minute'],['policy',3]
      ]);
    `,
    );
  } else {
    copy(crate + '/fixtures.mjs');
  }
  buildSync({
    stdin: {
      contents:
        "export {prepareBasicSearch} from './" +
        source +
        "';export {replay} from './" +
        source +
        "Replay';",
      resolveDir: scratch,
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: join(scratch, 'oracle.mjs'),
  });
  const imports = `import { prepareBasicSearch,replay } from './oracle.mjs';
    import {examples,heldOut} from './${crate}/fixtures.mjs';
    const encode=({query,pages,limit})=>JSON.stringify(prepareBasicSearch(query,pages,limit));`;
  const inputs = run(
    node,
    '--input-type=module',
    '-e',
    imports +
      `
    for (const sample of examples) {
      const encoded=encode(sample);
      if (!replay(encoded)) throw Error();
      console.log(JSON.stringify({fn:'replay',args:[encoded]}));
    }`,
  );
  const count = inputs.split('\n').length;
  check(approval ? count === 24 : count === 19, 'case-count');
  const cases = join(scratch, 'inputs.jsonl');
  writeFileSync(cases, inputs + '\n');
  ra('record', crate, '--count', '0', '--inputs', 'inputs.jsonl');
  const here = join(scratch, crate);
  const recording = digest(join(here, 'cases.jsonl'));
  const meta = JSON.parse(readFileSync(join(here, 'recorded-from.json')));
  check(
    meta.cases === count &&
      !meta.dropped &&
      ['.ts', 'Replay.ts'].every(
        (s) => meta.file_sha256[source + s] === digest(join(root, source + s)),
      ),
    'fingerprint',
  );
  // Keep the recording and bridge metadata. Only the audited crate reaches Cargo.
  for (const file of ['src', 'Cargo.toml', 'index.cjs', 'build.rs'])
    rmSync(join(here, file), { recursive: true });
  for (const file of [
    'Cargo.toml',
    'Cargo.lock',
    'index.cjs',
    'build.rs',
    'src/lib.rs',
    'src/port.rs',
  ])
    copy(crate + '/' + file);
  ra('build', crate);
  const diff = JSON.parse(ra('diff', crate, '--json'));
  const gate = JSON.parse(ra('gate', crate, '--held-out-seed', '19', '--json'));
  check(
    gate.passed &&
      gate.behavior.matched === count &&
      gate.behavior.total === count &&
      diff.passed === count &&
      diff.total === count &&
      !diff.failed &&
      !diff.missing.length &&
      !diff.recording.problems.length &&
      gate.held_out.seed === 19 &&
      gate.held_out.fresh > 0 &&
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
        digest(join(root, crate, 'Cargo.lock')),
    'comparison',
  );
  step = 'valid-held-out';
  const valid = Number(
    run(
      node,
      '--input-type=module',
      '-e',
      imports +
        `
    import addon from './${crate}/index.cjs';
    const seen=new Set(examples.map(encode));
    for (const sample of heldOut) {
      const input=encode(sample),expected=replay(input);
      if(seen.has(input)||!expected||addon.replay(input)!==expected) throw Error();
      seen.add(input);
    }
    console.log(heldOut.length);`,
    ),
  );
  check(valid === 32, 'valid');
  if (!approval)
    check(
      meta.fingerprint === 'dc5befbf54f1f992' &&
        digest(cases) ===
          '10700671d499fdc23a11f70e5aed13c217cf3b5562da3929852d9cebb24073a2' &&
        recording ===
          'a408a3081beb256404b9713693b1279e65e8d8e823ca43cb73688197662c0d99',
      'baseline',
    );
  const port = join(here, 'src/port.rs');
  writeFileSync(
    port,
    readFileSync(port, 'utf8').replace('score += 1;', 'score += 2;'),
  );
  ra('build', crate);
  step = 'negative-control';
  const negative = spawnSync(tool, ['diff', crate, '--json'], options);
  const drift = JSON.parse(negative.stdout);
  check(
    negative.status !== 0 &&
      drift.failed > 0 &&
      drift.total === count &&
      digest(join(here, 'cases.jsonl')) === recording,
    'drift',
  );
  console.log(
    JSON.stringify({
      version,
      ...runtime,
      rust: run('rustc', '-V'),
      fingerprint: meta.fingerprint,
      inputs: digest(cases),
      recording,
      lock: digest(join(here, 'Cargo.lock')),
      matched: count,
      heldOut: gate.held_out,
      valid,
      differences: 0,
      negativeDetected: drift.failed,
    }),
  );
} catch {
  console.error(
    'Offline Knowledge parity failed at ' +
      step +
      '. Check the pinned prerequisites in the dev-shell README.',
  );
  process.exitCode = 1;
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
