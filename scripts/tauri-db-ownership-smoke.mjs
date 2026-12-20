#!/usr/bin/env node
import { execFile as execFileCallback, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import {
  exactKeys,
  frames,
  leaseDenials,
  parseJsonFrame,
  requirePrivateDirectory,
  sendFrame,
  validateFixtureLayout,
} from '../spikes/tauri-promotion/ownership/protocol.mjs';
import { bundleOwnershipEntry } from './tauri-ownership-bundle.mjs';
import { rehearsalEnvironment } from './tauri-real-update-smoke.mjs';

export { validateFixtureLayout };

const repo = fileURLToPath(new URL('../', import.meta.url));
const spike = join(repo, 'spikes/tauri-promotion');
const electronBundle = 'Electron.app';
const tauriBundle = 'Harness Tauri Promotion Proof.app';
const electronBinary = join(electronBundle, 'Contents/MacOS/Electron');
const tauriBinary = join(
  tauriBundle,
  'Contents/MacOS/harness-tauri-promotion-spike',
);
const version = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/u;
const databaseFiles = ['app.db', 'app.db-wal', 'app.db-shm'];
const journalName = '.ownership-journal.json';
const exitStatuses = new Set([
  ...leaseDenials,
  'waiting',
  'initialized',
  'acquired',
  'committed',
  'dirty',
  'recovered',
  'verified',
  'closed',
  'worker-crashed',
  'abandoned',
  'invalid_protocol',
  'worker_failed',
  'application_failed',
]);

class ProofError extends Error {}

export function assertNoArguments(argv) {
  if (argv.length !== 0) throw new ProofError('arguments');
}

export function parseActorFrame(line) {
  try {
    const frame = parseJsonFrame(line);
    if (exactKeys(frame, ['status']) && exitStatuses.has(frame.status))
      return frame;
    if (
      exactKeys(frame, [
        'status',
        'abi',
        'runtimeVersion',
        'sqlite',
        'architecture',
      ]) &&
      frame.status === 'open' &&
      Number.isInteger(frame.abi) &&
      frame.abi > 0 &&
      frame.abi <= 1000 &&
      typeof frame.runtimeVersion === 'string' &&
      version.test(frame.runtimeVersion) &&
      typeof frame.sqlite === 'string' &&
      version.test(frame.sqlite) &&
      ['arm64', 'x64'].includes(frame.architecture)
    )
      return frame;
  } catch {
    // Return only the closed failure category.
  }
  throw new ProofError('actor-frame');
}

const execFile = promisify(execFileCallback);
async function command(category, program, args, options = {}) {
  try {
    const { stdout } = await execFile(program, args, {
      cwd: repo,
      env: rehearsalEnvironment(),
      timeout: 300_000,
      maxBuffer: 8 * 1024 * 1024,
      ...options,
    });
    return stdout.trim();
  } catch (error) {
    if (options.reportFile && typeof error?.stderr === 'string') {
      await writeFile(options.reportFile, error.stderr, { mode: 0o600 });
    }
    throw new ProofError(category);
  }
}

async function nativeHost() {
  if (process.platform !== 'darwin')
    throw new ProofError('native-macos-required');
  const hardware = await command('native-macos-required', '/usr/sbin/sysctl', [
    '-in',
    'hw.optional.arm64',
  ]);
  const expected =
    hardware === '1'
      ? 'arm64'
      : hardware === '' || hardware === '0'
        ? 'x64'
        : null;
  if (process.arch !== expected) throw new ProofError('native-macos-required');
  const path = await command('native-macos-required', '/usr/bin/getconf', [
    'DARWIN_USER_TEMP_DIR',
  ]);
  return {
    temporary: await realpath(path),
    target:
      expected === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin',
  };
}

async function stage(root, target) {
  const expected = process.arch === 'arm64' ? 'arm64' : 'x86_64';
  const sourceElectron = join(
    repo,
    'node_modules/electron/dist',
    electronBundle,
  );
  await command('copy-electron', '/usr/bin/ditto', [
    sourceElectron,
    join(root, electronBundle),
  ]);
  const entry = join(root, 'electron-entry');
  await mkdir(join(entry, 'node_modules'), { recursive: true, mode: 0o700 });
  for (const dependency of ['better-sqlite3', 'bindings', 'file-uri-to-path']) {
    await cp(
      join(repo, 'node_modules', dependency),
      join(entry, 'node_modules', dependency),
      {
        recursive: true,
      },
    );
  }
  await writeFile(
    join(entry, 'package.json'),
    '{"name":"harness-ownership-proof","main":"main.mjs"}',
    {
      mode: 0o600,
      flag: 'wx',
    },
  );
  await bundleOwnershipEntry('electron-main.ts', join(entry, 'main.mjs')).catch(
    () => {
      throw new ProofError('bundle-electron');
    },
  );
  const targetDirectory = join(spike, 'src-tauri/target/ownership-rehearsal');
  const env = { ...rehearsalEnvironment(), CARGO_TARGET_DIR: targetDirectory };
  const source = await command('source', '/usr/bin/git', ['rev-parse', 'HEAD']);
  await command(
    'stage-sidecar',
    process.execPath,
    [join(repo, 'scripts/tauri-promotion-stage.mjs'), '--target', target],
    {
      env: {
        ...env,
        HARNESS_TAURI_PROMOTION_SOURCE_COMMIT: source,
        HARNESS_TAURI_PROMOTION_BUILD_CLASS: 'local-proof',
      },
      reportFile: join(root, 'stage.stderr'),
    },
  );
  const icons = join(root, 'icon.png');
  await command('stage-icon', '/usr/bin/sips', [
    '-z',
    '512',
    '512',
    join(repo, 'build/icon.png'),
    '--out',
    icons,
  ]);
  await command(
    'bundle-tauri-frontend',
    process.execPath,
    [
      join(repo, 'node_modules/vite/bin/vite.js'),
      'build',
      '--config',
      'spikes/tauri-promotion/vite.config.ts',
    ],
    { env },
  );
  const config = JSON.stringify({
    app: { windows: [] },
    bundle: {
      icon: [
        icons,
        join(repo, 'spikes/tauri-read-model/src-tauri/icons/icon.icns'),
      ],
    },
  });
  await command(
    'bundle-tauri',
    process.execPath,
    [
      join(repo, 'node_modules/@tauri-apps/cli/tauri.js'),
      'build',
      '--config',
      'src-tauri/tauri.conf.json',
      '--config',
      config,
      '--bundles',
      'app',
      '--target',
      target,
      '--no-sign',
    ],
    { cwd: spike, env, reportFile: join(root, 'build.stderr') },
  );
  await command('copy-tauri', '/usr/bin/ditto', [
    join(targetDirectory, target, 'release/bundle/macos', tauriBundle),
    join(root, tauriBundle),
  ]);
  for (const path of [
    electronBinary,
    tauriBinary,
    join(tauriBundle, 'Contents/MacOS/harness-promotion-node'),
    'electron-entry/node_modules/better-sqlite3/build/Release/better_sqlite3.node',
    join(
      tauriBundle,
      'Contents/Resources/promotion/node_modules/better-sqlite3/build/Release/better_sqlite3.node',
    ),
  ]) {
    await command('native-artifact', '/usr/bin/lipo', [
      join(root, path),
      '-verify_arch',
      expected,
    ]);
  }
}

async function bounded(promise, code, time = 28_000) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new ProofError(code)), time);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

class Actor {
  constructor(child) {
    this.child = child;
    this.inbox = frames(child.stdout);
    child.stdin.on('error', () => {});
    this.completion = new Promise((resolve) => {
      child.once('error', () => resolve({ code: -1, signal: null }));
      child.once('close', (code, signal) => resolve({ code, signal }));
    });
  }

  async send(request) {
    await bounded(sendFrame(this.child.stdin, request), 'write-timeout');
  }

  async receive(expected) {
    const result = await bounded(this.inbox.next(), 'actor-timeout');
    if (result.done) throw new ProofError('actor-eof');
    const frame = parseActorFrame(result.value);
    if (expected && frame.status !== expected)
      throw new ProofError(`${expected}-got-${frame.status}`);
    return frame;
  }

  async exchange(op, expected, mode) {
    await this.send(mode ? { op, mode } : { op });
    return this.receive(expected);
  }

  async finish(code = 0) {
    this.child.stdin.end();
    const result = await bounded(this.completion, 'actor-exit');
    if (result.code !== code || !(await this.inbox.next()).done)
      throw new ProofError('actor-exit');
  }

  async crash() {
    if (
      this.child.exitCode !== null ||
      this.child.signalCode !== null ||
      !this.child.kill('SIGKILL')
    )
      throw new ProofError('crash-delivery');
    if ((await bounded(this.completion, 'crash-exit')).signal !== 'SIGKILL')
      throw new ProofError('crash-exit');
  }
}

class Rehearsal {
  constructor(root, temporary) {
    this.root = root;
    this.temporary = temporary;
    this.fixtures = [];
    this.actors = [];
    this.nextActor = 0;
    this.versions = {};
  }

  async launch(runtime, args = []) {
    const actorFolder = join(this.root, 'actors', `actor-${++this.nextActor}`);
    for (const name of ['home', 'tmp', 'user', 'session', 'logs', 'crash']) {
      await mkdir(join(actorFolder, name), { mode: 0o700, recursive: true });
    }
    const launchArgs =
      runtime === 'electron'
        ? [
            join(this.root, 'electron-entry'),
            `--user-data-dir=${join(actorFolder, 'user')}`,
            '--use-mock-keychain',
            '--disable-breakpad',
            '--disable-background-networking',
          ]
        : args;
    const executable = join(
      this.root,
      runtime === 'electron' ? electronBinary : tauriBinary,
    );
    if ((await realpath(executable)) !== executable)
      throw new ProofError('unsafe-executable');
    const child = spawn(executable, launchArgs, {
      cwd: this.root,
      env: {
        HOME: join(actorFolder, 'home'),
        TMPDIR: join(actorFolder, 'tmp'),
        PATH: '/usr/bin:/bin',
      },
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const actor = new Actor(child);
    this.actors.push(actor);
    return actor;
  }

  async fixture() {
    const fixture = `case-${this.fixtures.length}`;
    await mkdir(join(this.root, fixture, 'profile'), {
      mode: 0o700,
      recursive: true,
    });
    this.fixtures.push(fixture);
    await this.profile(fixture);
    const init = await this.launch('tauri', ['--harness-ownership-initialize']);
    await init.send({ root: this.root, fixture });
    await init.receive('initialized');
    await init.finish();
    const seed = await this.acquire('electron', fixture);
    await this.open(seed, 'electron', 'seed');
    await this.close(seed);
    return fixture;
  }

  profile(fixture) {
    return validateFixtureLayout(this.root, fixture, this.temporary);
  }

  async prepare(runtime, fixture, recover = null, holdOrphan = false) {
    const actor = await this.launch(runtime, ['--harness-ownership-tauri']);
    actor.generation = randomBytes(16).toString('hex');
    await actor.send({
      root: this.root,
      fixture,
      generation: actor.generation,
      recover,
      holdOrphan,
    });
    await actor.receive('waiting');
    return actor;
  }

  async acquire(runtime, fixture, recover = null, holdOrphan = false) {
    const actor = await this.prepare(runtime, fixture, recover, holdOrphan);
    await actor.exchange('start', 'acquired');
    return actor;
  }

  async denied(runtime, fixture, status, recover = null) {
    const profile = await this.profile(fixture);
    const before = await snapshot(profile);
    const actor = await this.prepare(runtime, fixture, recover);
    await actor.exchange('start', status);
    await actor.finish();
    if (before !== (await snapshot(profile)))
      throw new ProofError('contender-mutated-files');
  }

  async open(actor, runtime, mode = 'current') {
    const { status: _, ...metadata } = await actor.exchange(
      'open',
      'open',
      mode,
    );
    if (
      metadata.architecture !== process.arch ||
      (runtime === 'tauri' &&
        (metadata.abi !== 127 || metadata.runtimeVersion !== '22.12.0')) ||
      (runtime === 'electron' && metadata.abi === 127) ||
      (this.versions[runtime] &&
        JSON.stringify(this.versions[runtime]) !== JSON.stringify(metadata))
    )
      throw new ProofError('actor-abi');
    this.versions[runtime] = metadata;
  }

  async close(actor) {
    await actor.exchange('close', 'closed');
    await actor.finish();
  }
}

async function optionalRead(path) {
  try {
    return await readFile(path);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function snapshot(
  profile,
  files = [...databaseFiles, '.ownership-lock', journalName],
) {
  return JSON.stringify(
    await Promise.all(
      files.map(async (name) => {
        const bytes = await optionalRead(join(profile, name));
        return bytes && createHash('sha256').update(bytes).digest('hex');
      }),
    ),
  );
}

async function databaseUsers(profile, name = 'app.db') {
  const path = join(profile, name);
  const info = await lstat(path).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!info) return [];
  if (!info.isFile()) throw new ProofError('lsof-fixture');
  try {
    const { stdout } = await execFile(
      '/usr/sbin/lsof',
      ['-nP', '-t', '--', path],
      {
        timeout: 5000,
        maxBuffer: 4096,
        env: { PATH: '/usr/bin:/bin:/usr/sbin' },
      },
    );
    const entries = stdout.trim().split(/\s+/u);
    if (!entries.every((pid) => /^[1-9][0-9]*$/u.test(pid)))
      throw new ProofError('lsof-result');
    return entries.map(Number);
  } catch (error) {
    if (error.code === 1 && !error.stdout?.trim() && !error.stderr?.trim())
      return [];
    throw new ProofError('lsof-result');
  }
}

async function cleanTransfer(proof) {
  const fixture = await proof.fixture();
  const electron = await proof.acquire('electron', fixture);
  await proof.open(electron, 'electron');
  await electron.exchange('commit', 'committed');
  await proof.denied('tauri', fixture, 'busy');
  await proof.close(electron);
  const tauri = await proof.acquire('tauri', fixture);
  await proof.open(tauri, 'tauri');
  await tauri.exchange('verify-clean', 'verified');
  await tauri.exchange('commit', 'committed');
  await proof.denied('electron', fixture, 'busy');
  await proof.close(tauri);
  const handback = await proof.acquire('electron', fixture);
  await proof.open(handback, 'electron');
  await handback.exchange('verify-handback', 'verified');
  await proof.close(handback);
}

async function race(proof) {
  const fixture = await proof.fixture();
  const profile = await proof.profile(fixture);
  const before = await snapshot(profile, databaseFiles);
  const [electron, tauri] = await Promise.all([
    proof.prepare('electron', fixture),
    proof.prepare('tauri', fixture),
  ]);
  const [left, right] = await Promise.all([
    electron.exchange('start'),
    tauri.exchange('start'),
  ]);
  const win =
    left.status === 'acquired' && right.status === 'busy'
      ? 'electron'
      : right.status === 'acquired' && left.status === 'busy'
        ? 'tauri'
        : null;
  if (!win) throw new ProofError('race-outcome');
  const [winner, loser] =
    win === 'electron' ? [electron, tauri] : [tauri, electron];
  await loser.finish();
  if (
    before !== (await snapshot(profile, databaseFiles)) ||
    (await readJournal(profile)).state.generation !== winner.generation
  )
    throw new ProofError('race-pre-open-mutation');
  await proof.open(winner, win);
  await proof.close(winner);
}

async function readJournal(profile) {
  const path = join(profile, journalName);
  if ((await lstat(path)).size > 4096) throw new ProofError('journal');
  return JSON.parse(await readFile(path, 'utf8'));
}

async function recover(proof, fixture, runtime, previous) {
  await proof.denied(runtime, fixture, 'recovery_required');
  await proof.denied(
    runtime,
    fixture,
    'invalid_generation',
    randomBytes(16).toString('hex'),
  );
  const deadline = Date.now() + 5000;
  let actor;
  for (;;) {
    actor = await proof.prepare(runtime, fixture, previous);
    const reply = await actor.exchange('start');
    if (reply.status === 'acquired') break;
    await actor.finish();
    if (
      !['busy', 'recovery_blocked'].includes(reply.status) ||
      Date.now() >= deadline
    )
      throw new ProofError('recovery-got-' + reply.status);
    await delay(40);
  }
  if (
    (await readJournal(await proof.profile(fixture))).recovery
      ?.previousGeneration !== previous
  )
    throw new ProofError('recovery-audit');
  await proof.open(actor, runtime, 'recover');
  await actor.exchange('verify-crash', 'recovered');
  await proof.close(actor);
  const other = runtime === 'electron' ? 'tauri' : 'electron';
  const handback = await proof.acquire(other, fixture);
  await proof.open(handback, other);
  await handback.exchange('verify-handback', 'verified');
  await proof.close(handback);
}

async function dirtyCrash(proof, type) {
  const fixture = await proof.fixture();
  const runtime = type === 'electron' ? 'electron' : 'tauri';
  const successor = runtime === 'electron' ? 'tauri' : 'electron';
  const orphan = type === 'orphan';
  const actor = await proof.acquire(runtime, fixture, null, orphan);
  await proof.open(actor, runtime);
  const profile = await proof.profile(fixture);
  const first = await snapshot(profile, ['app.db']);
  await actor.exchange('commit', 'committed');
  await actor.exchange('dirty', 'dirty');
  const wal = await optionalRead(join(profile, 'app.db-wal'));
  if (
    !wal ||
    wal.length <= 32 ||
    first !== (await snapshot(profile, ['app.db']))
  )
    throw new ProofError('wal-barrier');
  const owner = (await readJournal(profile)).state;
  const writer = runtime === 'electron' ? owner.owner.pid : owner.worker?.pid;
  if (!(await databaseUsers(profile)).includes(writer))
    throw new ProofError('live-writer');
  if (type === 'worker') {
    await actor.exchange('crash-worker', 'worker-crashed');
    await proof.denied('electron', fixture, 'busy');
    await actor.exchange('abandon', 'abandoned');
    await actor.finish();
  } else {
    await proof.denied(successor, fixture, 'busy');
    await actor.crash();
  }
  if (orphan) {
    await proof.denied(
      'electron',
      fixture,
      'recovery_blocked',
      actor.generation,
    );
    if (!(await databaseUsers(profile)).includes(writer))
      throw new ProofError('orphan-handle');
    await writeFile(join(proof.root, fixture, 'release-orphan'), '', {
      mode: 0o600,
      flag: 'wx',
    });
    await waitForNoHandles(profile);
  } else {
    const retained = await optionalRead(join(profile, 'app.db-wal'));
    if (
      !retained ||
      retained.length <= 32 ||
      (await databaseUsers(profile)).length
    )
      throw new ProofError('crash-left-unexpected-state');
  }
  await recover(proof, fixture, successor, actor.generation);
}

async function preGrantCrash(proof) {
  const fixture = await proof.fixture();
  const setup = await proof.acquire('electron', fixture);
  await proof.open(setup, 'electron');
  await setup.exchange('commit', 'committed');
  await proof.close(setup);
  const profile = await proof.profile(fixture);
  const before = await snapshot(profile, databaseFiles);
  const owner = await proof.acquire('tauri', fixture);
  const { state } = await readJournal(profile);
  if (!state.worker || (await databaseUsers(profile)).length)
    throw new ProofError('startup-grant-already-open');
  await owner.crash();
  if (before !== (await snapshot(profile, databaseFiles)))
    throw new ProofError('startup-grant-mutated-db');
  await recover(proof, fixture, 'electron', owner.generation);
}

async function rejectReplacedLock(proof) {
  const fixture = await proof.fixture();
  const profile = await proof.profile(fixture);
  const lock = join(profile, '.ownership-lock');
  const original = join(proof.root, fixture, 'held-lock');
  const before = await snapshot(profile, databaseFiles);
  const holder = await proof.acquire('electron', fixture);
  await rename(lock, original);
  try {
    await writeFile(lock, '', { mode: 0o600, flag: 'wx' });
    await holder.send({ op: 'open', mode: 'current' });
    await holder.finish(70);
    if (before !== (await snapshot(profile, databaseFiles)))
      throw new ProofError('replaced-lock-mutated-db');
  } finally {
    await rename(original, lock);
  }
}

async function waitForNoHandles(profile) {
  const deadline = Date.now() + 8000;
  do {
    if (!(await databaseUsers(profile)).length) return;
    await delay(40);
  } while (Date.now() < deadline);
  throw new ProofError('database-handle-residue');
}

async function removeFixtureRoot(root) {
  await rm(root, { recursive: true, force: true });
  const exists = await lstat(root).then(
    () => true,
    (error) => {
      if (error.code === 'ENOENT') return false;
      throw error;
    },
  );
  if (exists) throw new ProofError('root-residue');
}

async function rehearse() {
  const { temporary, target } = await nativeHost();
  const root = await realpath(
    await mkdtemp(join(temporary, 'harness-tauri-ownership-')),
  );
  await requirePrivateDirectory(root);
  const proof = new Rehearsal(root, temporary);
  let verified = false;
  try {
    await stage(root, target);
    await cleanTransfer(proof);
    for (let trial = 0; trial < 5; trial++) await race(proof);
    for (const cause of ['electron', 'worker', 'orphan'])
      await dirtyCrash(proof, cause);
    await preGrantCrash(proof);
    await rejectReplacedLock(proof);
    const bad = await proof.fixture();
    const profile = await proof.profile(bad);
    await writeFile(join(profile, journalName), '{"version":1,');
    await proof.denied('electron', bad, 'invalid_state');
    await proof.denied('tauri', bad, 'invalid_state');
    for (const fixture of proof.fixtures) {
      const profile = await proof.profile(fixture);
      await waitForNoHandles(profile);
      for (const name of databaseFiles.slice(1)) {
        if ((await databaseUsers(profile, name)).length)
          throw new ProofError('sqlite-side-handle-residue');
      }
    }
    const result = {
      schemaVersion: 1,
      status: 'passed',
      architecture: process.arch,
      runtimes: proof.versions,
      cleanTransfers: 2,
      contentionTrials: 5,
      crashRecoveries: 3,
      preGrantCrashRecovered: true,
      orphanRecoveryBlocked: true,
      malformedJournalDenied: true,
      replacedLockDenied: true,
      databaseHandlesGone: true,
      fixtureRemoved: true,
    };
    verified = true;
    return result;
  } finally {
    // Only direct child handles authorize a signal. A surviving worker drains
    // via its authenticated EOF or bounded orphan barrier.
    for (const { child } of proof.actors) {
      if (child.exitCode === null && child.signalCode === null)
        child.kill('SIGKILL');
    }
    for (const actor of proof.actors)
      await bounded(actor.completion, 'cleanup-exit', 8000);
    if (verified || proof.fixtures.length === 0) await removeFixtureRoot(root);
  }
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  try {
    assertNoArguments(process.argv.slice(2));
    process.stdout.write(JSON.stringify(await rehearse()) + '\n');
  } catch (error) {
    const category = error instanceof ProofError ? error.message : 'internal';
    process.stderr.write(
      `Tauri database ownership rehearsal failed (${category})\n`,
    );
    process.exitCode = 1;
  }
}
