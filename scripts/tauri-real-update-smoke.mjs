#!/usr/bin/env node

import { execFile as execFileCallback, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFile = promisify(execFileCallback);
const REPOSITORY = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SPIKE = join(REPOSITORY, 'spikes', 'tauri-promotion');
const CLI = join(REPOSITORY, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');
const PREFIX = 'harness-tauri-real-update-';
const BUNDLE = 'Harness Tauri Promotion Proof.app';
const V1 = '0.1.0';
const V2 = '0.2.0';
const FLAG = '--harness-tauri-update-rehearsal';
const MAX_ARTIFACT_BYTES = 256 * 1024 * 1024;

class RehearsalError extends Error {
  constructor(stage) {
    super(`Tauri updater rehearsal failed (${stage})`);
  }
}

function executable(root) {
  return join(
    root,
    BUNDLE,
    'Contents',
    'MacOS',
    'harness-tauri-promotion-spike',
  );
}

function archiveUrl(port) {
  return `http://127.0.0.1:${port}/update.app.tar.gz`;
}

export function proofManifest(port, signature, architecture) {
  if (
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !['arm64', 'x64'].includes(architecture)
  ) {
    throw new RehearsalError('manifest');
  }
  return {
    version: V2,
    url: archiveUrl(port),
    signature,
    architecture,
    channel: 'promotion-proof',
  };
}

export function allowedRoute({ method, url, host, peer }, port) {
  if (method !== 'GET' || peer !== '127.0.0.1' || host !== `127.0.0.1:${port}`)
    return null;
  if (url === '/manifest.json') return 'manifest';
  if (url === '/update.app.tar.gz') return 'archive';
  return null;
}

export function rehearsalEnvironment(parentEnvironment = process.env) {
  const env = { ...parentEnvironment };
  for (const key of Object.keys(env)) {
    if (
      /^(?:APPLE_|(?:MAC_)?CSC_|GH_|GITHUB_|TAURI_SIGNING_|HARNESS_TAURI_PROMOTION_)/u.test(
        key,
      )
    )
      delete env[key];
  }
  return env;
}

async function command(stage, program, args, options = {}) {
  try {
    return (
      await execFile(program, args, {
        cwd: REPOSITORY,
        timeout: 300_000,
        maxBuffer: 8 * 1024 * 1024,
        env: rehearsalEnvironment(),
        ...options,
      })
    ).stdout;
  } catch {
    throw new RehearsalError(stage);
  }
}

async function signFixture(root, archive, key, version, env) {
  if (!archive.startsWith(`${root}/`)) throw new RehearsalError('archive-path');
  await command(
    'archive-signing',
    process.execPath,
    [
      CLI,
      'signer',
      'sign',
      '-f',
      key,
      '-p',
      '',
      '--app-version',
      version,
      archive,
    ],
    { env },
  );
  const path = `${archive}.sig`;
  const signature = (await readFile(path, 'utf8')).trim();
  await rm(path);
  if (!/^[A-Za-z0-9+/=]{40,4096}$/u.test(signature))
    throw new RehearsalError('archive-signature');
  return signature;
}

async function buildPackages(root, target) {
  const env = {
    ...rehearsalEnvironment(),
    CARGO_TARGET_DIR: join(root, 'target'),
  };
  const key = join(root, 'updater.key');
  const wrongKey = join(root, 'wrong.key');
  for (const path of [key, wrongKey]) {
    await command(
      'signing-fixture',
      process.execPath,
      [CLI, 'signer', 'generate', '--ci', '-p', '', '-w', path],
      { env },
    );
    await chmod(path, 0o600);
  }
  const pubkey = (await readFile(`${key}.pub`, 'utf8')).trim();
  if (!/^[A-Za-z0-9+/=]{40,4096}$/u.test(pubkey))
    throw new RehearsalError('public-key');
  const source = (
    await command('source', '/usr/bin/git', ['rev-parse', 'HEAD'])
  ).trim();
  await command(
    'sidecar-stage',
    process.execPath,
    [
      join(REPOSITORY, 'scripts', 'tauri-promotion-stage.mjs'),
      '--target',
      target,
    ],
    {
      env: {
        ...env,
        HARNESS_TAURI_PROMOTION_SOURCE_COMMIT: source,
        HARNESS_TAURI_PROMOTION_BUILD_CLASS: 'local-proof',
      },
    },
  );
  const icons = join(root, 'icon.png');
  await command(
    'icon-stage',
    '/usr/bin/sips',
    ['-z', '512', '512', join(REPOSITORY, 'build', 'icon.png'), '--out', icons],
    { env },
  );
  await command(
    'frontend-build',
    process.execPath,
    [
      join(REPOSITORY, 'node_modules', 'vite', 'bin', 'vite.js'),
      'build',
      '--config',
      'spikes/tauri-promotion/vite.config.ts',
    ],
    { env },
  );
  const bundleParent = join(
    root,
    'target',
    target,
    'release',
    'bundle',
    'macos',
  );
  const built = join(bundleParent, BUNDLE);
  const retained = join(root, 'retained');
  await mkdir(retained, { mode: 0o700 });
  for (const version of [V1, V2]) {
    const config = JSON.stringify({
      version,
      bundle: {
        icon: [
          icons,
          join(
            REPOSITORY,
            'spikes',
            'tauri-read-model',
            'src-tauri',
            'icons',
            'icon.icns',
          ),
        ],
      },
      plugins: {
        updater: {
          pubkey,
          endpoints: [],
          dangerousInsecureTransportProtocol: true,
          requireSignedVersion: true,
          allowDowngrades: false,
        },
      },
    });
    await command(
      'package-build',
      process.execPath,
      [
        CLI,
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
      { env, cwd: SPIKE },
    );
    await command(
      'package-sign',
      '/usr/bin/codesign',
      ['--force', '--deep', '--sign', '-', '--timestamp=none', built],
      { env },
    );
    await verifyBundle(built);
    if (version === V1)
      await command('retain-known-good', '/usr/bin/ditto', [
        built,
        join(retained, BUNDLE),
      ]);
  }
  const archive = join(root, 'update.app.tar.gz');
  await command(
    'package-archive',
    '/usr/bin/tar',
    ['-czf', archive, '-C', bundleParent, BUNDLE],
    { env: { ...env, COPYFILE_DISABLE: '1' } },
  );
  if ((await stat(archive)).size > MAX_ARTIFACT_BYTES)
    throw new RehearsalError('archive-size');
  const signature = await signFixture(root, archive, key, V2, env);
  const wrongSignature = await signFixture(root, archive, wrongKey, V2, env);
  const wrongVersionSignature = await signFixture(
    root,
    archive,
    key,
    '0.3.0',
    env,
  );
  const malformedArchive = join(root, 'malformed', 'update.app.tar.gz');
  const malformedBytes = Buffer.from(
    'signed fixture with an invalid archive format\n',
  );
  await mkdir(dirname(malformedArchive), { mode: 0o700 });
  await writeFile(malformedArchive, malformedBytes, {
    flag: 'wx',
    mode: 0o600,
  });
  const malformedSignature = await signFixture(
    root,
    malformedArchive,
    key,
    V2,
    env,
  );
  await Promise.all([key, wrongKey].map((path) => rm(path)));
  return {
    retained,
    bytes: await readFile(archive),
    signature,
    wrongSignature,
    wrongVersionSignature,
    malformedBytes,
    malformedSignature,
    updatedDigest: await digestFile(executable(bundleParent)),
  };
}

async function digestFile(path) {
  const hash = createHash('sha256');
  for await (const part of createReadStream(path)) hash.update(part);
  return hash.digest('hex');
}

async function verifyBundle(path) {
  await command('package-verification', '/usr/bin/codesign', [
    '--verify',
    '--deep',
    '--strict',
    path,
  ]);
}

async function runApp(root, input, version, outcome) {
  const output = await ownedChild(root, JSON.stringify(input));
  let result;
  try {
    result = JSON.parse(output);
  } catch {
    throw new RehearsalError('packaged-response');
  }
  if (
    !result ||
    Object.keys(result).length !== 3 ||
    result.schemaVersion !== 1 ||
    result.version !== version ||
    result.outcome !== outcome
  ) {
    const safe =
      typeof result?.outcome === 'string' &&
      /^(?:booted|fixture-rejected|renderer-unavailable|check-rejected|download-rejected|install-rejected|installed|metadata-rejected|no-update)$/u.test(
        result.outcome,
      );
    throw new RehearsalError(
      safe ? `unexpected-${result.outcome}` : 'packaged-response',
    );
  }
}

async function ownedChild(root, request) {
  const nativeTemp = await darwinTemp();
  const resolved = await realpath(root);
  const owner = await stat(root);
  if (
    resolved !== root ||
    dirname(root) !== nativeTemp ||
    !/^harness-tauri-real-update-[A-Za-z0-9]{6}$/u.test(
      root.slice(nativeTemp.length + 1),
    ) ||
    owner.uid !== process.getuid?.() ||
    (owner.mode & 0o077) !== 0
  ) {
    throw new RehearsalError('child-root');
  }
  const app = await realpath(executable(root));
  if (app !== executable(root) || Buffer.byteLength(request) > 256)
    throw new RehearsalError('child-application');
  const child = spawn(app, [FLAG], {
    cwd: root,
    stdio: ['pipe', 'pipe', 'ignore'],
    env: { TMPDIR: join(root, 'plugin-tmp'), PATH: '/usr/bin:/bin' },
  });
  const chunks = [];
  let bytes = 0;
  const completion = new Promise((resolveChild, rejectChild) => {
    child.once('error', rejectChild);
    child.once('close', resolveChild);
  });
  child.stdout.on('data', (chunk) => {
    bytes += chunk.length;
    if (bytes > 4096) child.kill('SIGKILL');
    else chunks.push(chunk);
  });
  child.stdin.on('error', () => {});
  const timer = setTimeout(() => child.kill('SIGKILL'), 28000);
  try {
    child.stdin.end(`${request}\n`);
    const code = await completion;
    if (code !== 0 || bytes > 4096) throw new RehearsalError('bundle-exit');
    return Buffer.concat(chunks).toString('utf8');
  } finally {
    clearTimeout(timer);
  }
}

async function startFeed(fixture, architecture) {
  let mode = 'good';
  let archiveRequests = 0;
  let interrupted = false;
  const changed = Buffer.from(fixture.bytes);
  changed[changed.length - 1] ^= 1;
  const server = createServer((request, response) => {
    const port = server.address().port;
    const route = allowedRoute(
      {
        method: request.method,
        url: request.url,
        host: request.headers.host,
        peer: request.socket.remoteAddress,
      },
      port,
    );
    if (route === 'manifest') {
      const body = proofManifest(port, fixture.signature, architecture);
      if (mode === 'wrong-key') body.signature = fixture.wrongSignature;
      if (mode === 'wrong-version-signature')
        body.signature = fixture.wrongVersionSignature;
      if (mode === 'malformed-signed')
        body.signature = fixture.malformedSignature;
      if (mode === 'wrong-arch')
        body.architecture = architecture === 'arm64' ? 'x64' : 'arm64';
      if (mode === 'wrong-channel') body.channel = 'stable';
      if (mode === 'wrong-url') body.url = `http://127.0.0.1:${port}/elsewhere`;
      if (mode === 'downgrade') body.version = '0.0.9';
      response.setHeader('Content-Type', 'application/json');
      response.end(
        JSON.stringify(
          mode === 'electron-metadata'
            ? { version: V2, files: [{ url: body.url, sha512: 'fixture' }] }
            : body,
        ),
      );
    } else if (route === 'archive') {
      archiveRequests++;
      const changedArchives = {
        tamper: changed,
        truncated: fixture.bytes.subarray(0, -1),
        'malformed-signed': fixture.malformedBytes,
      };
      const bytes = changedArchives[mode] ?? fixture.bytes;
      response.setHeader('Content-Type', 'application/octet-stream');
      response.setHeader('Content-Length', bytes.length);
      if (mode === 'interrupted') {
        response.write(bytes.subarray(0, 65536), () => {
          interrupted = true;
          response.destroy();
        });
      } else response.end(bytes);
    } else {
      response.writeHead(404).end();
    }
  });
  const stop = () =>
    new Promise((resolveClose, rejectClose) =>
      server.close((error) => (error ? rejectClose(error) : resolveClose())),
    );
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', resolveListen);
  });
  return {
    port: server.address().port,
    get archiveRequests() {
      return archiveRequests;
    },
    get interrupted() {
      return interrupted;
    },
    select(value) {
      mode = value;
    },
    stop,
  };
}

async function darwinTemp() {
  if (process.platform !== 'darwin' || !['arm64', 'x64'].includes(process.arch))
    throw new RehearsalError('native-macos-required');
  return realpath(
    (
      await command('temporary-root', '/usr/bin/getconf', [
        'DARWIN_USER_TEMP_DIR',
      ])
    ).trim(),
  );
}

async function assertNativeArchitecture() {
  const arm64 = (
    await command('native-macos-required', '/usr/sbin/sysctl', [
      '-in',
      'hw.optional.arm64',
    ])
  ).trim();
  if (
    (arm64 !== '' && arm64 !== '0' && arm64 !== '1') ||
    process.arch !== (arm64 === '1' ? 'arm64' : 'x64')
  )
    throw new RehearsalError('native-macos-required');
}

async function rehearse() {
  const nativeTemp = await darwinTemp();
  await assertNativeArchitecture();
  const root = await realpath(await mkdtemp(join(nativeTemp, PREFIX)));
  let feed;
  try {
    await mkdir(join(root, 'plugin-tmp'), { mode: 0o700 });
    const profile = join(root, 'synthetic-profile');
    await mkdir(profile, { mode: 0o700 });
    const sample = Buffer.from('synthetic update state\n');
    await writeFile(join(profile, 'state'), sample, {
      flag: 'wx',
      mode: 0o600,
    });
    const target =
      process.arch === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin';
    const fixture = await buildPackages(root, target);
    await command('stage-install-copy', '/usr/bin/ditto', [
      join(fixture.retained, BUNDLE),
      join(root, BUNDLE),
    ]);
    const original = await digestFile(executable(root));
    if (original === fixture.updatedDigest)
      throw new RehearsalError('distinct-bundles');
    const verifyProfile = async () => {
      if (
        (await readdir(profile)).join(',') !== 'state' ||
        !(await readFile(join(profile, 'state'))).equals(sample)
      )
        throw new RehearsalError('profile-changed');
      if ((await readdir(join(root, 'plugin-tmp'))).length !== 0)
        throw new RehearsalError('plugin-residue');
    };
    const verifyKnownGood = async () => {
      if ((await digestFile(executable(root))) !== original)
        throw new RehearsalError('known-good-changed');
      await verifyBundle(join(root, BUNDLE));
      await runApp(root, { operation: 'boot' }, V1, 'booted');
      await verifyProfile();
    };
    await verifyKnownGood();
    feed = await startFeed(fixture, process.arch);
    const attempt = { operation: 'update', port: feed.port };
    const failureCases = [
      ['wrong-arch', 'metadata-rejected', 0],
      ['wrong-channel', 'metadata-rejected', 0],
      ['wrong-url', 'metadata-rejected', 0],
      ['downgrade', 'no-update', 0],
      ['electron-metadata', 'check-rejected', 0],
      ['wrong-key', 'download-rejected', 1],
      ['wrong-version-signature', 'download-rejected', 1],
      ['tamper', 'download-rejected', 1],
      ['truncated', 'download-rejected', 1],
      ['interrupted', 'download-rejected', 1],
      ['malformed-signed', 'install-rejected', 1],
    ];
    for (const [mode, outcome, downloads] of failureCases) {
      feed.select(mode);
      const before = feed.archiveRequests;
      await runApp(root, attempt, V1, outcome);
      if (feed.archiveRequests - before !== downloads)
        throw new RehearsalError('download-boundary');
      await verifyKnownGood();
    }
    if (!feed.interrupted) throw new RehearsalError('interruption');
    await feed.stop();
    feed = undefined;
    await runApp(root, attempt, V1, 'check-rejected');
    await verifyKnownGood();
    feed = await startFeed(fixture, process.arch);
    await runApp(
      root,
      { operation: 'update', port: feed.port },
      V1,
      'installed',
    );
    if (
      feed.archiveRequests !== 1 ||
      (await digestFile(executable(root))) !== fixture.updatedDigest
    )
      throw new RehearsalError('installed-artifact');
    await verifyBundle(join(root, BUNDLE));
    await runApp(root, { operation: 'boot' }, V2, 'booted');
    await verifyProfile();
    await rename(join(root, BUNDLE), join(root, 'installed-v2.app'));
    await command('recover-known-good', '/usr/bin/ditto', [
      join(fixture.retained, BUNDLE),
      join(root, BUNDLE),
    ]);
    await verifyKnownGood();
    return {
      schemaVersion: 1,
      status: 'passed',
      architecture: process.arch,
      realUpdaterInstallProven: true,
      failedUpdatesRejected: failureCases.length + 1,
      profileUnchanged: true,
      interruptionObserved: true,
      updatedVersionRelaunched: true,
      knownGoodRecovered: true,
    };
  } finally {
    try {
      await feed?.stop();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
}

async function main(argv) {
  if (argv.length !== 0) throw new RehearsalError('arguments');
  process.stdout.write(`${JSON.stringify(await rehearse())}\n`);
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(
      `${error instanceof RehearsalError ? error.message : 'Tauri updater rehearsal failed (unexpected)'}\n`,
    );
    process.exitCode = 1;
  });
}
