import { spawn } from 'node:child_process';
import { constants, lstatSync, realpathSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app } from 'electron';
import { isOpenMode, openProofDatabase, type ProofDatabase } from './database';
import {
  exactKeys,
  fixtureIdentities,
  frames,
  leaseDenials,
  nativeTemporaryRoot,
  parseJsonFrame,
  sendFrame,
  validateFixtureLayout,
  validGeneration,
} from './protocol.mjs';

const root = process.cwd();
const helper = join(
  root,
  'Harness Tauri Promotion Proof.app/Contents/MacOS/harness-tauri-promotion-spike',
);

function configureElectron() {
  const home = process.env.HOME;
  const actor = home && dirname(home);
  if (
    process.platform !== 'darwin' ||
    !/^harness-tauri-ownership-[a-zA-Z0-9]{6}$/u.test(basename(root)) ||
    fileURLToPath(import.meta.url) !== join(root, 'electron-entry/main.mjs') ||
    realpathSync(process.execPath) !==
      join(root, 'Electron.app/Contents/MacOS/Electron') ||
    !home ||
    !actor ||
    basename(home) !== 'home' ||
    !/^actor-[1-9][0-9]*$/u.test(basename(actor)) ||
    dirname(actor) !== join(root, 'actors') ||
    process.env.TMPDIR !== join(actor, 'tmp')
  )
    throw new Error('invalid-fixture');
  const temporaryRoot = nativeTemporaryRoot();
  if (dirname(root) !== temporaryRoot || realpathSync(root) !== root)
    throw new Error('invalid-fixture');
  for (const name of [
    'home',
    'tmp',
    'user',
    'session',
    'logs',
    'crash',
  ] as const) {
    const path = join(actor, name);
    const stat = lstatSync(path);
    if (
      !stat.isDirectory() ||
      stat.uid !== process.getuid?.() ||
      (stat.mode & 0o7777) !== 0o700 ||
      realpathSync(path) !== path
    )
      throw new Error('invalid-fixture');
  }
  app.setName('Harness Electron Ownership Proof');
  app.setPath('home', home);
  app.setPath('appData', home);
  app.setPath('userData', join(actor, 'user'));
  app.setPath('sessionData', join(actor, 'session'));
  app.setPath('temp', join(actor, 'tmp'));
  app.setPath('logs', join(actor, 'logs'));
  app.setPath('crashDumps', join(actor, 'crash'));
  return temporaryRoot;
}

async function runHelper(fd: number, request: Record<string, string | null>) {
  const child = spawn(helper, ['--harness-ownership-helper'], {
    cwd: root,
    env: {
      HOME: process.env.HOME,
      TMPDIR: process.env.TMPDIR,
      PATH: '/usr/bin:/bin',
    },
    stdio: ['pipe', 'pipe', 'ignore', fd],
  });
  const done = new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  // Keep the spawned process tied to this exact handshake.
  const timeout = setTimeout(() => child.kill('SIGKILL'), 5000);
  try {
    if (!child.stdin || !child.stdout) throw new Error('helper-pipes');
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(request) + '\n');
    let status: string | undefined;
    for await (const line of frames(child.stdout)) {
      const frame = parseJsonFrame(line);
      if (
        status ||
        !exactKeys(frame, ['status']) ||
        !['acquired', 'closed', ...leaseDenials].includes(frame.status)
      )
        throw new Error('invalid-helper-reply');
      status = frame.status;
    }
    if ((await done) !== 0 || !status) throw new Error('helper-failed');
    return status;
  } catch (error) {
    if (child.exitCode === null && child.signalCode === null)
      child.kill('SIGKILL');
    await done.catch(() => {});
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function run() {
  process.umask(0o077);
  const temporaryRoot = configureElectron();
  const channel = frames(process.stdin);
  const first = await channel.next();
  if (first.done) throw new Error('missing-bootstrap');
  const boot = parseJsonFrame(first.value);
  if (
    !exactKeys(boot, [
      'root',
      'fixture',
      'generation',
      'recover',
      'holdOrphan',
    ]) ||
    boot.root !== root ||
    !validGeneration(boot.generation) ||
    !(boot.recover === null || validGeneration(boot.recover)) ||
    boot.holdOrphan !== false
  )
    throw new Error('invalid-bootstrap');
  const profile = await validateFixtureLayout(
    root,
    boot.fixture,
    temporaryRoot,
  );
  const reply = (
    status: string,
    details: Record<string, string | number> = {},
  ) => sendFrame(process.stdout, { status, ...details });
  await app.whenReady();
  await reply('waiting');
  const start = await channel.next();
  if (start.done) throw new Error('missing-start');
  const startRequest = parseJsonFrame(start.value);
  if (!exactKeys(startRequest, ['op']) || startRequest.op !== 'start')
    throw new Error('invalid-start');
  const file = await open(
    join(profile, '.ownership-lock'),
    constants.O_RDWR | constants.O_NOFOLLOW,
  );
  let fileOpen = true;
  let database: ProofDatabase | undefined;
  let recoveryVerified = boot.recover === null;
  const stamp = {
    root,
    fixture: boot.fixture,
    generation: boot.generation,
    recover: boot.recover,
  };
  try {
    const identity = await fixtureIdentities(profile, file);
    const status = await runHelper(file.fd, { ...stamp, op: 'acquire' });
    if (status !== 'acquired') {
      if (!leaseDenials.has(status)) throw new Error('invalid-acquire');
      await file.close();
      fileOpen = false;
      await reply(status);
      return;
    }
    await reply('acquired');
    for await (const line of channel) {
      const request = parseJsonFrame(line);
      if (!exactKeys(request, request?.op === 'open' ? ['op', 'mode'] : ['op']))
        throw new Error('invalid-operation');
      if (request.op === 'close') {
        if (!recoveryVerified) throw new Error('recovery-unverified');
        database?.close();
        database = undefined;
        if (
          (await runHelper(file.fd, {
            ...stamp,
            recover: null,
            op: 'clean',
          })) !== 'closed'
        )
          throw new Error('clean-failed');
        await file.close();
        fileOpen = false;
        await reply('closed');
        return;
      }
      if (request.op === 'open') {
        if (
          database ||
          !isOpenMode(request.mode) ||
          (request.mode === 'recover') !== (boot.recover !== null)
        )
          throw new Error('invalid-open');
        await validateFixtureLayout(root, boot.fixture, temporaryRoot);
        if ((await fixtureIdentities(profile, file)) !== identity)
          throw new Error('replaced-fixture');
        database = await openProofDatabase(profile, request.mode);
        await reply('open', {
          abi: Number(process.versions.modules),
          architecture: process.arch,
          runtimeVersion: process.versions.electron,
          sqlite: database.sqlite,
        });
      } else {
        if (!database) throw new Error('not-open');
        const response = database.perform(request.op);
        if (response === 'recovered') recoveryVerified = true;
        await reply(response);
      }
    }
    throw new Error('unexpected-eof');
  } finally {
    try {
      database?.close();
    } finally {
      if (fileOpen) await file.close();
    }
  }
}

void run().then(
  () => app.exit(0),
  () => app.exit(70),
);
