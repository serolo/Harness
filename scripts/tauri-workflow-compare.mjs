#!/usr/bin/env node
import { execFile as execute } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants as fs } from 'node:fs';
import {
  lstat,
  mkdir,
  open,
  readFile,
  realpath,
  readdir,
  rmdir,
} from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { contractRoutes, renderInventory } from './tauri-route-inventory.mjs';
import { createDevShellStagePlan } from './tauri-dev-shell-stage.mjs';
import { scenarios } from './tauri-workflow/scenarios.mjs';

const execFile = promisify(execute);
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const shell = join(root, 'spikes/tauri-dev-shell');
const hash = (value) => createHash('sha256').update(value).digest('hex');
const catalogDigest = hash(JSON.stringify(scenarios));

export function parseArgs(argv) {
  if (Array.isArray(argv)) {
    if (argv.length === 0) return 'normal';
    if (
      argv.length === 1 &&
      (argv[0] === '--candidate' || argv[0] === '--with-rust')
    )
      return argv[0].slice(2);
  }
  throw Error('arguments');
}

// Only a driver that completed its isolated startup may resolve open(). The
// second driver waits for its turn while both session owners remain live.
export async function runPair(
  fixture,
  signal,
  { openElectron, openTauri, onObservation },
) {
  if (!['clean', 'changed'].includes(fixture)) throw Error('fixture');
  const pair = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
  const sessions = [];
  const check = () => {
    pair.throwIfAborted();
    if (
      sessions.some(
        (s) => !Number.isSafeInteger(s.pid) || s.pid <= 0 || s.alive() !== true,
      ) ||
      new Set(sessions.map((s) => s.pid)).size !== sessions.length
    )
      throw Error('peer');
  };
  let result;
  let stage = 'electron-open';
  try {
    check();
    const electron = await openElectron(fixture, pair);
    sessions.push(electron);
    check();
    stage = 'tauri-open';
    const tauri = await openTauri(fixture, pair);
    sessions.push(tauri);
    check();
    stage = 'electron-run';
    const left = await electron.run();
    check();
    onObservation?.('electron', left);
    stage = 'tauri-run';
    const right = await tauri.run();
    check();
    onObservation?.('tauri', right);
    result = { electron: left, tauri: right };
  } catch (error) {
    // Report only the fixed stage after both teardowns have been attempted.
    if (error?.message === 'cleanup') stage = 'cleanup';
  }
  let failed = false;
  for (const session of sessions.reverse()) {
    try {
      await session.close();
    } catch {
      failed = true;
    }
  }
  if (failed) throw Error('cleanup');
  if (!result) throw Error(stage);
  pair.throwIfAborted();
  return result;
}

async function privateDirectory(path) {
  try {
    await mkdir(path, { mode: 0o700 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const identity = await lstat(path);
  if (
    !identity.isDirectory() ||
    identity.uid !== process.getuid() ||
    identity.mode & 0o077 ||
    (await realpath(path)) !== path
  )
    throw Error('directory');
  return async () => {
    const now = await lstat(path);
    if (
      now.dev !== identity.dev ||
      now.ino !== identity.ino ||
      (await realpath(path)) !== path
    )
      throw Error('identity');
  };
}

async function lease() {
  const parent = join(shell, '.smoke');
  const ensureParent = await privateDirectory(parent);
  const directory = join(parent, 'workflows');
  const ensureDirectory = await privateDirectory(directory);
  const lock = join(directory, '.active');
  await mkdir(lock, { mode: 0o700 });
  const ensureLock = await privateDirectory(lock);
  const assertOwned = async () => {
    await ensureParent();
    await ensureDirectory();
    await ensureLock();
  };
  return {
    directory,
    assertOwned,
    release: async () => {
      await assertOwned();
      await rmdir(lock);
    },
  };
}

async function fixedFile(path, limit) {
  if ((await realpath(path)) !== path) throw Error('input');
  const handle = await open(path, fs.O_RDONLY | fs.O_NOFOLLOW | fs.O_NONBLOCK);
  try {
    const st = await handle.stat();
    if (!st.isFile() || st.nlink !== 1 || st.size > limit) throw Error('input');
    const bytes = await handle.readFile();
    if (bytes.length !== st.size) throw Error('input');
    return bytes;
  } finally {
    await handle.close();
  }
}

function buildEnvironment() {
  const home = homedir();
  return {
    HOME: home,
    PATH: [
      dirname(process.execPath),
      join(home, '.cargo/bin'),
      '/usr/bin',
      '/bin',
      '/usr/sbin',
      '/sbin',
    ].join(':'),
    LANG: 'en_US.UTF-8',
    CARGO_NET_OFFLINE: 'true',
    npm_config_offline: 'true',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
  };
}
async function command(file, args, signal, timeout = 30_000) {
  const { stdout } = await execFile(file, args, {
    cwd: root,
    env: buildEnvironment(),
    signal,
    timeout,
    maxBuffer: 4 * 1024 * 1024,
  });
  return stdout;
}

// A commit alone does not describe this worktree. Exclude the separately
// hashed expectations and every report, Cargo product and dependency cache.
async function provenance(signal) {
  const git = (args) => command('/usr/bin/git', args, signal);
  const head = (await git(['rev-parse', 'HEAD'])).trim();
  const names = (
    await git([
      'ls-files',
      '-co',
      '--exclude-standard',
      '-z',
      '--',
      'src',
      'scripts',
      'spikes/tauri-dev-shell',
      'build',
      'package.json',
      'package-lock.json',
      'electron.vite.config.ts',
      'tailwind.config.js',
      'postcss.config.js',
      'tsconfig*.json',
    ])
  )
    .split('\0')
    .filter(Boolean);
  const digest = createHash('sha256');
  for (const name of [...new Set(names)].sort()) {
    if (name === 'scripts/tauri-workflow/baseline.json' || name.endsWith('.md'))
      continue;
    if (/(^|\/)\.env(\.|$)/.test(name)) throw Error('source');
    digest
      .update(name)
      .update('\0')
      .update(hash(await fixedFile(join(root, name), 64 * 1024 * 1024)));
  }
  return { head, sourceDigest: digest.digest('hex') };
}

async function inventory() {
  const actual = renderInventory();
  if (
    ![
      'Commands | 214 | 64 | 150',
      'Events | 24 | 7 | 17',
      'StreamChannels | 11 | 6 | 5',
    ].every((count) => actual.includes('| ' + count + ' |')) ||
    actual !==
      (await readFile(join(root, 'reports/tauri-route-inventory.md'), 'utf8'))
  )
    throw Error('inventory');
  const routes = contractRoutes(
    await readFile(join(root, 'src/shared/ipc.ts'), 'utf8'),
  );
  for (const { routes: dependencies } of scenarios) {
    for (const entry of dependencies) {
      const [kind, name] = entry.split('/');
      if (!routes[kind]?.has(name) || !actual.includes('`' + name + '`'))
        throw Error('inventory');
    }
  }
  return hash(actual);
}

// Refuse linked build destinations before invoking any tool that replaces
// generated files. Check each existing ancestor even for a cold build.
export async function checkBuildPaths(plan) {
  const root = plan.repositoryRoot;
  const shell = plan.spikeRoot;
  for (const path of [
    ...['main', 'renderer', 'preload'].map((name) => join(root, 'out', name)),
    join(shell, 'dist'),
    plan.externalBinaryTarget,
    plan.resourceTarget,
    plan.finalStage,
  ]) {
    for (let cursor = path; cursor !== root; cursor = dirname(cursor)) {
      if (!cursor.startsWith(root + '/')) throw Error('destination');
      const entry = await lstat(cursor).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
        return null;
      });
      if (
        entry &&
        (entry.uid !== process.getuid() ||
          (cursor === plan.externalBinaryTarget
            ? !entry.isFile() || entry.nlink !== 1
            : !entry.isDirectory()))
      )
        throw Error('destination');
    }
  }
  for (const dir of [root, shell, join(root, 'src/renderer')])
    if (
      (await readdir(dir)).some((name) =>
        /^\.env(?:\.(?:production|local|production\.local))?$/.test(name),
      )
    )
      throw Error('environment');
}

async function checkHost(signal) {
  if (
    process.platform !== 'darwin' ||
    process.arch !== 'arm64' ||
    (
      await command(
        '/usr/sbin/sysctl',
        ['-n', 'sysctl.proc_translated'],
        signal,
      )
    ).trim() !== '0'
  )
    throw Error('host');
  const processes = await command('/bin/ps', ['-axo', 'comm='], signal);
  if (
    processes
      .split('\n')
      .some((name) =>
        /\/(harness-tauri-dev-shell|harness-dev-shell-node)$/.test(name),
      )
  )
    throw Error('occupied');
  // Other repository launchers predate this lease. Inspect only process
  // names/arguments in memory and never publish a process listing.
  const active = await command('/bin/ps', ['-axo', 'args='], signal);
  if (
    active
      .split('\n')
      .some((line) =>
        /^(?:\S*\/)?(?:node|nodejs) (?:\S*\/)?scripts\/tauri-dev-shell(?:-[a-z-]+)?\.mjs(?: |$)/.test(
          line,
        ),
      )
  )
    throw Error('occupied');
  const plan = createDevShellStagePlan({ target: 'aarch64-apple-darwin' });
  await checkBuildPaths(plan);
  if (
    hash(await fixedFile(plan.archivePath, 96 * 1024 * 1024)) !==
    plan.targetConfig.sha256
  )
    throw Error('archive');
}

// Only the private coordinator owns both peer pairs. The native receipt alone
// cannot authorize a comparison against a fabricated peer or a different run.
// Use the identity of the immutable, complete batches as a single-use key.
const paired = new WeakMap();
export function consumePairedEvidence(electron, tauri, baseline) {
  const run = paired.get(tauri);
  return (
    paired.delete(tauri) &&
    run.electron === electron &&
    run.baseline === baseline &&
    run.grants
  );
}

async function runComparison(mode, lock, signal) {
  const { compare, reviewed, publicationIdentity } =
    await import('./tauri-workflow/observations.mjs');
  const { publishReport } = await import('./tauri-workflow/report.mjs');
  const { openElectron } = await import('./tauri-workflow/electron.mjs');
  const {
    openTauri,
    buildTauri,
    consumeChatEvidence,
    consumeLocationEvidence,
    consumeRegistrationEvidence,
    consumeAgentsEvidence,
    consumeEnvironmentEvidence,
    consumeIntegrationsEvidence,
  } = await import('./tauri-workflow/tauri.mjs');
  const { runRustEvidence } =
    await import('./tauri-workflow/rust-evidence.mjs');
  const meta = await provenance(signal);
  const inventoryDigest = hash(
    await fixedFile(join(root, 'reports/tauri-route-inventory.md'), 256 * 1024),
  );
  const failures = new Set();
  // Keep earlier observations when a later peer fails. Only missing whole
  // batches get explicit unverified rows. Never repair malformed evidence.
  const batches = { electron: new Map(), tauri: new Map() };
  const observed = (side) =>
    ['clean', 'changed'].flatMap((fixture) =>
      batches[side].has(fixture)
        ? batches[side].get(fixture)
        : scenarios
            .filter((s) => s.fixture === fixture)
            .map(({ id }) => ({ id, outcome: 'unverified' })),
    );
  let baseline = null,
    baselineDigest = null;
  let rust = { status: mode === 'with-rust' ? 'failed' : 'not-requested' };
  let dispose,
    staging = false,
    step = 'preflight',
    verified = false;
  const baselineFile = join(root, 'scripts/tauri-workflow/baseline.json');
  const stage = (abort) =>
    command(
      process.execPath,
      ['scripts/tauri-dev-shell-stage.mjs'],
      abort,
      240_000,
    );
  try {
    step = 'inventory';
    if ((await inventory()) !== inventoryDigest) throw Error('inventory');
    step = 'preflight';
    await checkHost(signal);
    if (mode !== 'candidate') {
      step = 'baseline';
      const bytes = await fixedFile(baselineFile, 32 * 1024);
      baseline = JSON.parse(bytes);
      // Every allowed string is a whitespace-free enum or digest. Requiring
      // the canonical tokens also rules out duplicate JSON keys.
      if (bytes.toString().replace(/\s/g, '') !== JSON.stringify(baseline))
        throw Error('baseline');
      // Strict preflight before any app launch. A literal null may never opt in to candidate mode.
      if (!Array.isArray(baseline?.rows)) throw Error('baseline');
      reviewed(baseline);
      baselineDigest = hash(bytes);
    }
    step = 'build';
    staging = true;
    console.log('Preparing the offline desktop builds');
    await stage(signal);
    if (mode === 'with-rust') {
      step = 'rust';
      console.log('Checking Git logic with Rust Anything');
      rust = await runRustEvidence(signal);
      step = 'build';
    }
    await checkHost(signal);
    await command(
      process.execPath,
      ['node_modules/electron-vite/bin/electron-vite.js', 'build'],
      signal,
      240_000,
    );
    await checkHost(signal);
    dispose = await buildTauri(signal);
    for (const fixture of ['clean', 'changed']) {
      step = fixture;
      await lock.assertOwned();
      console.log('Comparing the ' + fixture + ' workspace');
      await runPair(fixture, signal, {
        openElectron,
        openTauri,
        onObservation: (side, records) => {
          const ids = scenarios
            .filter((s) => s.fixture === fixture)
            .map((s) => s.id);
          if (
            !Array.isArray(records) ||
            records.length !== ids.length ||
            ids.some((id, i) => records[i]?.id !== id)
          )
            throw Error('evidence');
          for (const row of records) Object.freeze(row);
          batches[side].set(fixture, Object.freeze(records));
        },
      });
    }
    verified = true;
  } catch (error) {
    failures.add(step);
    if (error.message === 'cleanup') failures.add('cleanup');
    // Only expose fixed, non-content-bearing stage labels.
    if (
      [
        'electron-open',
        'tauri-open',
        'electron-run',
        'tauri-run',
        'cleanup',
      ].includes(error.message)
    )
      console.error('Check failed during ' + error.message);
  } finally {
    if (dispose)
      try {
        await dispose();
      } catch {
        failures.add('cleanup');
      }
    if (staging)
      try {
        await checkHost();
        await stage(undefined);
      } catch {
        failures.add('cleanup');
      }
  }
  if (signal.aborted) failures.add('interrupted');
  try {
    const after = await provenance();
    if (
      after.head !== meta.head ||
      after.sourceDigest !== meta.sourceDigest ||
      (baselineDigest &&
        hash(await fixedFile(baselineFile, 32 * 1024)) !== baselineDigest)
    )
      failures.add('source-drift');
  } catch {
    failures.add('source-drift');
  }
  try {
    if ((await inventory()) !== inventoryDigest) failures.add('inventory');
  } catch {
    failures.add('inventory');
  }
  let result = { exitCode: 2, rows: [] };
  if (batches.electron.size) {
    try {
      const electron = Object.freeze(observed('electron'));
      const tauri = Object.freeze(observed('tauri'));
      if (verified && !failures.size && !signal.aborted) {
        const clean = batches.tauri.get('clean');
        const grants = Object.freeze({
          chat: consumeChatEvidence(clean),
          location: consumeLocationEvidence(clean),
          registration: consumeRegistrationEvidence(clean),
          agents: consumeAgentsEvidence(clean),
          environment: consumeEnvironmentEvidence(clean),
          integrations: consumeIntegrationsEvidence(clean),
        });
        if (Object.values(grants).some(Boolean))
          paired.set(tauri, {
            electron,
            baseline,
            grants: Object.freeze({
              ...grants,
              publication: publicationIdentity({
                mode,
                ...meta,
                catalogDigest,
                baselineDigest,
                inventoryDigest,
                architecture: 'arm64',
                node: process.version,
              }),
            }),
          });
      }
      result = compare(electron, tauri, baseline);
    } catch {
      failures.add('evidence');
    }
  }
  const report = {
    schemaVersion: 1,
    mode,
    ...meta,
    catalogDigest,
    baselineDigest,
    expectations: baselineDigest ? baseline.rows : null,
    inventoryDigest,
    architecture: 'arm64',
    node: process.version,
    overlap: verified,
    offline: verified,
    cleanup: verified && !failures.has('cleanup'),
    rust,
    rows: result.rows,
    exitCode: failures.size ? 2 : result.exitCode,
    failures: [...failures],
  };
  await lock.assertOwned();
  // Cancellation during source verification or writing must never leave a
  // successful report. An interrupted run can publish only an exit-2 receipt.
  let label;
  if (!signal.aborted) {
    try {
      label = await publishReport(lock.directory, report, signal);
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  }
  if (!label) {
    failures.add('interrupted');
    report.failures = [...failures];
    report.exitCode = 2;
    report.rows = []; // Never replay a protected success on interrupted publication.
    await lock.assertOwned();
    label = await publishReport(lock.directory, report);
  }
  const counts = new Map();
  for (const row of report.rows)
    counts.set(row.delta, (counts.get(row.delta) ?? 0) + 1);
  console.log(
    mode === 'candidate'
      ? 'Ungated candidate'
      : report.exitCode === 0
        ? 'No reviewed changes'
        : 'Review required',
    ...[...counts].map(([name, count]) => name + '=' + count),
    ...failures,
  );
  console.log(
    'spikes/tauri-dev-shell/.smoke/workflows/' + label + '/report.md',
  );
  return report.exitCode;
}

async function main() {
  const mode = parseArgs(process.argv.slice(2));
  // Playwright reads its diagnostics settings at module evaluation. Reject
  // debug hooks before importing either native driver or opening the lease.
  if (
    process.execArgv.length ||
    Object.keys(process.env).some((name) =>
      /^(?:DEBUG(?:_|$)|PWDEBUG|PW_|PLAYWRIGHT_|NODE_DEBUG|NODE_OPTIONS|ELECTRON_|RUST_LOG)/i.test(
        name,
      ),
    )
  )
    throw Error('environment');
  if (
    process.platform !== 'darwin' ||
    process.arch !== 'arm64' ||
    process.cwd() !== root
  )
    throw Error('host');
  const controller = new AbortController();
  const stop = () => controller.abort();
  const lock = await lease();
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  process.on('SIGHUP', stop);
  try {
    process.exitCode = await runComparison(mode, lock, controller.signal);
  } finally {
    await lock.release();
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    process.off('SIGHUP', stop);
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch(() => {
    console.error(
      'Comparison incomplete. Check arguments, native host, source and exclusive output ownership.',
    );
    process.exitCode = 2;
  });
}
