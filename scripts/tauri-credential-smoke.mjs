#!/usr/bin/env node
import { execFile as execFileCallback, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { bundleLegacyCredentialEntry } from './tauri-ownership-bundle.mjs';
import { rehearsalEnvironment } from './tauri-real-update-smoke.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const spike = join(repo, 'spikes/tauri-promotion');
const bundle = 'Harness Tauri Promotion Proof.app';
const tauri = join(bundle, 'Contents/MacOS/harness-tauri-promotion-spike');
const electron = 'Electron.app/Contents/MacOS/Electron';
const credentialFlag = '--harness-credential-proof';
const login = 'harness-credential-proof';
const attestation = '/private/var/db/harness-tauri-credential-proof';
const accountHome = '/Users/harness-credential-proof';
const knownStatus = new Set([
  'initialized',
  'reauthentication_required',
  'connected',
  'verified',
  'absent',
  'cancelled',
  'rejected',
  'denied',
  'default_clean',
  'decoy_seeded',
  'decoy_deleted',
  'legacy_seeded',
  'legacy_verified',
  'finished',
  'write_intent',
  'item_written',
  'connected_published',
  'rollback_intent',
  'item_deleted',
  'ineligible',
  'invalid_fixture',
  'invalid_state',
  'invalid_credential',
  'unavailable',
  'conflict',
  'busy',
  'io',
  'interrupted',
]);

class ProofError extends Error {}

export function parseCredentialArgs(argv) {
  if (argv.length === 0) return 'matrix';
  if (argv.length === 1 && argv[0] === '--provider-preflight')
    return 'provider-preflight';
  throw new ProofError('arguments');
}

export function parseCredentialFrame(line) {
  const match =
    typeof line === 'string' && line.length <= 1024
      ? /^\{"status":"([a-z_]+)"\}$/u.exec(line)
      : null;
  if (!match || !knownStatus.has(match[1])) throw new ProofError('actor-frame');
  return { status: match[1] };
}

const execFile = promisify(execFileCallback);
async function command(category, binary, args, options = {}) {
  try {
    const { stdout } = await execFile(binary, args, {
      cwd: repo,
      env: rehearsalEnvironment(),
      timeout: 300_000,
      maxBuffer: 8 * 1024 * 1024,
      ...options,
    });
    return stdout.trim();
  } catch {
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
  return {
    temporary: await realpath(
      await command('native-macos-required', '/usr/bin/getconf', [
        'DARWIN_USER_TEMP_DIR',
      ]),
    ),
    target:
      process.arch === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin',
  };
}

export async function requireProvisionedLogin() {
  if (process.platform !== 'darwin') throw new ProofError('ineligible');
  const uid = process.getuid?.();
  try {
    if (
      uid === undefined ||
      uid < 501 ||
      process.geteuid?.() !== uid ||
      userInfo().username !== login ||
      userInfo().homedir !== accountHome ||
      (await lstat('/dev/console')).uid !== uid
    )
      throw new ProofError('ineligible');
    const groups = await command('ineligible', '/usr/bin/id', ['-G'], {
      timeout: 2000,
    });
    if (
      !/^\d+(?:\s+\d+)*$/u.test(groups) ||
      groups.split(/\s+/u).includes('80')
    )
      throw new ProofError('ineligible');
    const marker = await lstat(attestation);
    if (
      !marker.isFile() ||
      marker.uid !== 0 ||
      marker.nlink !== 1 ||
      (marker.mode & 0o022) !== 0 ||
      marker.size > 64 ||
      (await realpath(attestation)) !== attestation ||
      (await readFile(attestation, 'utf8')) !==
        `harness-credential-proof-v1:${uid}\n`
    )
      throw new ProofError('ineligible');
  } catch {
    throw new ProofError('ineligible');
  }
}

async function stageElectron(root) {
  await command('copy-electron', '/usr/bin/ditto', [
    join(repo, 'node_modules/electron/dist/Electron.app'),
    join(root, 'Electron.app'),
  ]);
  const entry = join(root, 'electron-entry');
  await mkdir(join(entry, 'node_modules'), { recursive: true, mode: 0o700 });
  for (const dependency of ['better-sqlite3', 'bindings', 'file-uri-to-path']) {
    await cp(
      join(repo, 'node_modules', dependency),
      join(entry, 'node_modules', dependency),
      { recursive: true },
    );
  }
  await writeFile(
    join(entry, 'package.json'),
    '{"name":"harness-credential-proof","main":"main.mjs"}',
    { flag: 'wx', mode: 0o600 },
  );
  await bundleLegacyCredentialEntry(join(entry, 'main.mjs')).catch(() => {
    throw new ProofError('bundle-electron');
  });
}

async function stageTauri(root, target) {
  const cargo = join(spike, 'src-tauri/target/credential-rehearsal');
  const env = { ...rehearsalEnvironment(), CARGO_TARGET_DIR: cargo };
  const commit = await command('source', '/usr/bin/git', ['rev-parse', 'HEAD']);
  await command(
    'stage-sidecar',
    process.execPath,
    [join(repo, 'scripts/tauri-promotion-stage.mjs'), '--target', target],
    {
      env: {
        ...env,
        HARNESS_TAURI_PROMOTION_SOURCE_COMMIT: commit,
        HARNESS_TAURI_PROMOTION_BUILD_CLASS: 'local-proof',
      },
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
    'bundle-frontend',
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
    { env, cwd: spike },
  );
  const copy = join(root, bundle);
  await command('copy-tauri', '/usr/bin/ditto', [
    join(cargo, target, 'release/bundle/macos', bundle),
    copy,
  ]);
  await command('sign-tauri', '/usr/bin/codesign', [
    '--force',
    '--deep',
    '--sign',
    '-',
    '--timestamp=none',
    copy,
  ]);
  await command('verify-tauri', '/usr/bin/codesign', [
    '--verify',
    '--deep',
    '--strict',
    copy,
  ]);
  await command('architecture', '/usr/bin/lipo', [
    join(root, tauri),
    '-verify_arch',
    process.arch === 'arm64' ? 'arm64' : 'x86_64',
  ]);
  return digest(await readFile(join(root, tauri)));
}

function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function checkLeak(buffer, needles) {
  for (const needle of needles) {
    if (
      buffer.includes(needle) ||
      buffer.includes(needle.toString('hex')) ||
      buffer.includes(needle.toString('base64')) ||
      buffer.includes(Buffer.from(needle.toString('hex'), 'utf16le'))
    )
      throw new ProofError('private-value-leak');
  }
}

async function scanFixture(path, needles) {
  let seen = 0;
  let bytes = 0;
  async function visit(dir) {
    for (const leaf of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, leaf.name);
      if (++seen > 4000) throw new ProofError('scan-bound');
      if (leaf.isDirectory()) {
        await visit(full);
      } else if (leaf.isFile()) {
        const info = await lstat(full);
        bytes += info.size;
        if (info.size > 16 * 1024 * 1024 || bytes > 128 * 1024 * 1024)
          throw new ProofError('scan-bound');
        checkLeak(await readFile(full), needles);
      } else {
        throw new ProofError('scan-fixture');
      }
    }
  }
  await visit(path);
}

async function prepareActor(root, sequence) {
  const folder = join(root, 'actors', `actor-${sequence}`);
  for (const name of ['home', 'tmp', 'user', 'session', 'logs', 'crash'])
    await mkdir(join(folder, name), { recursive: true, mode: 0o700 });
  return folder;
}

async function actor(
  root,
  sequence,
  runtime,
  request,
  expected,
  needles,
  crash = false,
) {
  const folder = await prepareActor(root, sequence);
  const executable = join(root, runtime === 'electron' ? electron : tauri);
  if ((await realpath(executable)) !== executable)
    throw new ProofError('actor-fixture');
  const args =
    runtime === 'electron'
      ? [
          join(root, 'electron-entry'),
          `--user-data-dir=${join(folder, 'user')}`,
          '--use-mock-keychain',
          '--disable-breakpad',
          '--disable-background-networking',
        ]
      : [credentialFlag];

  const child = spawn(executable, args, {
    cwd: root,
    env: {
      // The Tauri actor uses the attested account's actual login keychain.
      ...(runtime === 'electron' ? { HOME: join(folder, 'home') } : {}),
      TMPDIR: join(folder, 'tmp'),
      PATH: '/usr/bin:/bin',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stdin.on('error', () => {});
  let stdout = Buffer.alloc(0);
  let stderr = Buffer.alloc(0);
  let failure;
  let killed = false;
  const signalOwned = () =>
    child.pid !== undefined &&
    child.exitCode === null &&
    child.signalCode === null &&
    child.kill('SIGKILL');
  const stop = (category) => {
    failure ??= new ProofError(category);
    signalOwned();
  };
  let resolveResult;
  const result = new Promise((resolve) => {
    resolveResult = resolve;
    child.once('error', () => resolve({ code: -1, signal: null }));
    child.once('close', (code, signal) => resolve({ code, signal }));
  });
  child.stdout.on('data', (chunk) => {
    if (stdout.length + chunk.length > 1024) return stop('actor-output');
    stdout = Buffer.concat([stdout, chunk]);
    if (crash && !killed && stdout.includes(10)) {
      try {
        const reply = parseCredentialFrame(
          stdout.toString('utf8').split('\n')[0],
        );
        if (reply.status !== expected) return stop(`actor-got-${reply.status}`);
        killed = signalOwned();
        if (!killed) stop('actor-exit');
      } catch {
        stop('actor-frame');
      }
    }
  });
  child.stderr.on('data', (chunk) => {
    if (stderr.length + chunk.length > 8192) return stop('actor-output');
    stderr = Buffer.concat([stderr, chunk]);
  });
  let exitDeadline;
  const timeout = setTimeout(() => {
    stop('actor-timeout');
    child.stdin.destroy();
    child.stdout.destroy();
    child.stderr.destroy();
    exitDeadline = setTimeout(
      () => resolveResult({ code: -1, signal: null }),
      2000,
    );
  }, 25_000);
  try {
    child.stdin.end(JSON.stringify(request) + '\n');
    const { code, signal } = await result;
    checkLeak(stdout, needles);
    checkLeak(stderr, needles);
    if (failure) throw failure;
    if ((crash && (!killed || signal !== 'SIGKILL')) || (!crash && code !== 0))
      throw new ProofError('actor-exit');
    const reply = parseCredentialFrame(
      stdout.toString('utf8').replace(/\n$/u, ''),
    );
    if (reply.status !== expected)
      throw new ProofError(`actor-got-${reply.status}`);
    await scanFixture(folder, needles);
  } finally {
    clearTimeout(timeout);
    clearTimeout(exitDeadline);
    stdout.fill(0);
    stderr.fill(0);
  }
}

async function legacySnapshot(root, fixture) {
  const dir = join(root, fixture, 'legacy');
  const names = await readdir(join(dir, 'secrets'));
  if (names.length !== 1 || !/^[a-f0-9-]{36}$/u.test(names[0]))
    throw new ProofError('legacy-reference');
  return [
    names[0],
    digest(await readFile(join(dir, 'app.db'))),
    digest(await readFile(join(dir, 'secrets', names[0]))),
  ].join(',');
}

class Rehearsal {
  nextActor = 0;
  nextFixture = 0;
  needles = [];

  constructor(root) {
    this.root = root;
  }

  secret() {
    const bytes = randomBytes(32);
    this.needles.push(bytes);
    return bytes;
  }

  async fixture() {
    const fixture = `case-${this.nextFixture++}`;
    const base = join(this.root, fixture);
    for (const name of ['profile', 'primary', 'decoy', 'legacy'])
      await mkdir(join(base, name), { recursive: true, mode: 0o700 });
    return {
      fixture,
      generation: randomBytes(16).toString('hex'),
      password: this.secret(),
      legacy: this.secret(),
      legacyKey: this.secret(),
      lastAttempt: 0,
    };
  }

  operation(
    test,
    action,
    expected,
    { crash = false, password = test.password } = {},
  ) {
    return actor(
      this.root,
      ++this.nextActor,
      'tauri',
      {
        root: this.root,
        fixture: test.fixture,
        generation: test.generation,
        password: password.toString('hex'),
        action,
      },
      expected,
      this.needles,
      crash,
    );
  }

  legacy(test, op) {
    return actor(
      this.root,
      ++this.nextActor,
      'electron',
      {
        fixture: test.fixture,
        op,
        key: test.legacyKey.toString('hex'),
        legacy: test.legacy.toString('hex'),
      },
      op === 'seed' ? 'legacy_seeded' : 'legacy_verified',
      this.needles,
    );
  }

  intent() {
    return {
      item: {
        account: randomBytes(16).toString('hex'),
        owner: randomBytes(16).toString('hex'),
      },
      replacement: this.secret(),
      decoy: this.secret(),
      challenge: this.secret(),
    };
  }

  async connect(test, intent, expected = 'connected', barrier = null, options) {
    intent.attempt ??= test.lastAttempt + 1;
    await this.operation(
      test,
      {
        op: 'connect',
        item: intent.item,
        attempt: intent.attempt,
        barrier,
        replacement: intent.replacement.toString('hex'),
        challenge: intent.challenge.toString('hex'),
        confirmation: (options?.rejected ?? intent.challenge).toString('hex'),
      },
      expected,
      options,
    );
    if (expected === 'connected' || options?.crash || options?.consumed)
      test.lastAttempt = intent.attempt;
  }

  async seedDecoy(test, intent) {
    await this.operation(
      test,
      {
        op: 'decoy_seed',
        item: intent.item,
        replacement: intent.decoy.toString('hex'),
      },
      'decoy_seeded',
    );
  }

  async verifyAndDeleteDecoy(test, intent) {
    await this.operation(
      test,
      {
        op: 'decoy_verify',
        item: intent.item,
        expected: intent.decoy.toString('hex'),
      },
      'verified',
    );
    await this.operation(
      test,
      { op: 'decoy_delete', item: intent.item },
      'decoy_deleted',
    );
    await this.operation(
      test,
      { op: 'audit', item: intent.item },
      'default_clean',
    );
  }

  async unchanged(test, snapshot) {
    if ((await legacySnapshot(this.root, test.fixture)) !== snapshot)
      throw new ProofError('legacy-changed');
    await scanFixture(join(this.root, test.fixture), this.needles);
  }

  wipe() {
    for (const value of this.needles) value.fill(0);
  }
}

async function providerPreflight(proof) {
  const test = await proof.fixture();
  const intent = proof.intent();
  await proof.operation(test, { op: 'initialize' }, 'initialized');
  await proof.seedDecoy(test, intent);
  await proof.connect(test, intent);
  await proof.operation(
    test,
    { op: 'verify', expected: intent.replacement.toString('hex') },
    'verified',
  );
  await proof.operation(
    test,
    { op: 'rollback', barrier: null },
    'reauthentication_required',
  );
  await proof.operation(test, { op: 'absent', item: intent.item }, 'absent');
  await proof.verifyAndDeleteDecoy(test, intent);
  await proof.operation(test, { op: 'finish' }, 'finished');
  await scanFixture(join(proof.root, test.fixture), proof.needles);
}

async function reauthenticateAndRollback(proof) {
  const test = await proof.fixture();
  const intent = proof.intent();
  await proof.legacy(test, 'seed');
  const snapshot = await legacySnapshot(proof.root, test.fixture);
  await proof.operation(test, { op: 'missing_store' }, 'denied');
  await proof.operation(test, { op: 'initialize' }, 'initialized');
  await proof.operation(test, { op: 'status' }, 'reauthentication_required');
  await proof.operation(test, { op: 'cancel' }, 'cancelled');
  await proof.connect(test, intent, 'rejected', null, {
    rejected: proof.secret(),
  });
  await proof.operation(test, { op: 'absent', item: intent.item }, 'absent');
  await proof.unchanged(test, snapshot);
  await proof.seedDecoy(test, intent);
  await proof.connect(test, intent);
  await proof.connect(test, intent, 'invalid_state');
  await proof.operation(test, { op: 'lock' }, 'denied');
  await proof.operation(test, { op: 'status' }, 'unavailable', {
    password: proof.secret(),
  });
  await proof.operation(test, { op: 'status' }, 'connected');
  await proof.operation(
    test,
    { op: 'verify', expected: intent.replacement.toString('hex') },
    'verified',
  );
  await proof.unchanged(test, snapshot);
  await proof.operation(
    test,
    { op: 'rollback', barrier: null },
    'reauthentication_required',
  );
  await proof.operation(test, { op: 'absent', item: intent.item }, 'absent');
  await proof.operation(test, { op: 'status' }, 'reauthentication_required');
  await proof.connect(test, intent, 'invalid_credential');
  await proof.legacy(test, 'verify');
  await proof.verifyAndDeleteDecoy(test, intent);
  const denied = proof.intent();
  await proof.connect(test, denied, 'unavailable', null, {
    password: proof.secret(),
    consumed: true,
  });
  await proof.connect(test, denied, 'invalid_credential');
  await proof.operation(test, { op: 'absent', item: denied.item }, 'absent');
  // A committed reference whose item disappears must not advertise a connection.
  const missing = proof.intent();
  await proof.connect(test, missing);
  await proof.operation(
    test,
    { op: 'missing_item', item: missing.item },
    'absent',
  );
  await proof.operation(test, { op: 'status' }, 'unavailable');
  await proof.operation(
    test,
    { op: 'rollback', barrier: null },
    'reauthentication_required',
  );
  await proof.operation(
    test,
    { op: 'audit', item: missing.item },
    'default_clean',
  );
  await proof.operation(test, { op: 'finish' }, 'finished');
  await proof.unchanged(test, snapshot);
}

const crashBarriers = [
  'write_intent',
  'item_written',
  'connected_published',
  'rollback_intent',
  'item_deleted',
];
async function crashCase(proof, barrier) {
  const test = await proof.fixture();
  await proof.legacy(test, 'seed');
  const snapshot = await legacySnapshot(proof.root, test.fixture);
  await proof.operation(test, { op: 'initialize' }, 'initialized');
  const intent = proof.intent();
  await proof.seedDecoy(test, intent);
  if (barrier === 'rollback_intent' || barrier === 'item_deleted') {
    await proof.connect(test, intent);
    await proof.operation(test, { op: 'rollback', barrier }, barrier, {
      crash: true,
    });
  } else {
    await proof.connect(test, intent, barrier, barrier, { crash: true });
  }
  await proof.operation(
    test,
    { op: 'audit', item: intent.item },
    'default_clean',
  );
  if (barrier === 'connected_published') {
    await proof.operation(test, { op: 'status' }, 'connected');
    await proof.operation(
      test,
      { op: 'verify', expected: intent.replacement.toString('hex') },
      'verified',
    );
    await proof.operation(
      test,
      { op: 'rollback', barrier: null },
      'reauthentication_required',
    );
  } else {
    await proof.operation(test, { op: 'status' }, 'reauthentication_required');
    await proof.operation(test, { op: 'absent', item: intent.item }, 'absent');
    await proof.connect(test, intent, 'invalid_credential');
    const retry = proof.intent();
    await proof.connect(test, retry);
    await proof.operation(
      test,
      { op: 'rollback', barrier: null },
      'reauthentication_required',
    );
    await proof.operation(test, { op: 'absent', item: retry.item }, 'absent');
  }
  await proof.operation(test, { op: 'absent', item: intent.item }, 'absent');
  await proof.legacy(test, 'verify');
  await proof.verifyAndDeleteDecoy(test, intent);
  await proof.operation(test, { op: 'finish' }, 'finished');
  await proof.unchanged(test, snapshot);
}

async function withFixture(work, { retainOnFailure = false } = {}) {
  const host = await nativeHost();
  const root = await realpath(
    await mkdtemp(join(host.temporary, 'harness-tauri-credential-')),
  );
  const proof = new Rehearsal(root);
  let completed = false;
  try {
    const outcome = await work(proof, host.target);
    completed = true;
    return outcome;
  } finally {
    proof.wipe();
    if (completed || !retainOnFailure) {
      const processes = await command('cleanup-processes', '/bin/ps', [
        '-axo',
        'command',
      ]);
      if (processes.includes(root + '/')) await waitForOwnedExit(root);
      await rm(root, { recursive: true, force: true });
      await lstat(root).then(
        () => {
          throw new ProofError('cleanup-residue');
        },
        (error) => {
          if (error.code !== 'ENOENT') throw error;
        },
      );
    }
  }
}

async function waitForOwnedExit(root) {
  const { setTimeout: delay } = await import('node:timers/promises');
  for (let retry = 0; retry < 12; retry++) {
    await delay(100);
    if (
      !(
        await command('cleanup-processes', '/bin/ps', ['-axo', 'command'])
      ).includes(root + '/')
    )
      return;
  }
  throw new ProofError('cleanup-processes');
}

export function runLegacyFixtureProof() {
  return withFixture(async (proof) => {
    await stageElectron(proof.root);
    const test = await proof.fixture();
    await proof.legacy(test, 'seed');
    const snapshot = await legacySnapshot(proof.root, test.fixture);
    await proof.legacy(test, 'verify');
    await proof.unchanged(test, snapshot);
    return {
      legacyVerified: true,
      legacyUnchanged: true,
      fixtureRemoved: true,
    };
  });
}

// This checks the signed app's denial on an ordinary developer login without
// invoking the real provider. The fixture protocol is intentionally incomplete.
export async function runIneligiblePackageProof() {
  try {
    await requireProvisionedLogin();
  } catch (error) {
    if (!(error instanceof ProofError) || error.message !== 'ineligible')
      throw error;
    return withFixture(async (proof, target) => {
      await stageTauri(proof.root, target);
      await actor(proof.root, ++proof.nextActor, 'tauri', {}, 'ineligible', []);
      return {
        packagedLoginGuard: true,
        architecture: process.arch,
        fixtureRemoved: true,
      };
    });
  }
  throw new ProofError('eligible-login');
}

async function runNative(mode) {
  await requireProvisionedLogin();
  return withFixture(
    async (proof, target) => {
      const identity = await stageTauri(proof.root, target);
      await providerPreflight(proof);
      if (mode === 'matrix') {
        await stageElectron(proof.root);
        await reauthenticateAndRollback(proof);
        for (const barrier of crashBarriers) await crashCase(proof, barrier);
      }
      if (digest(await readFile(join(proof.root, tauri))) !== identity)
        throw new ProofError('package-changed');
      return {
        schemaVersion: 1,
        status: 'passed',
        architecture: process.arch,
        mode,
        providerPreflight: true,
        processCrashCases: mode === 'matrix' ? crashBarriers.length : 0,
        electronRollback: mode === 'matrix',
        fixtureRemoved: true,
      };
    },
    { retainOnFailure: true },
  );
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  try {
    const result = await runNative(parseCredentialArgs(process.argv.slice(2)));
    process.stdout.write(JSON.stringify(result) + '\n');
  } catch (error) {
    const category = error instanceof ProofError ? error.message : 'internal';
    process.stderr.write(`Tauri credential rehearsal failed (${category})\n`);
    process.exitCode = 1;
  }
}
