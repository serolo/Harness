import { execFile as execFileCallback, spawn } from 'node:child_process';
import { constants } from 'node:fs';
import {
  lstat,
  mkdtemp,
  open,
  realpath,
  rename,
  rm,
  unlink,
} from 'node:fs/promises';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';

const execFile = promisify(execFileCallback);
const SESSION_PREFIX = 'harness-tauri-dev-shell-';
const SESSION_DIRECTORY = /^harness-tauri-dev-shell-[A-Za-z0-9]{6}$/u;
const LOCK_NAME = '.harness-tauri-agent-sign-in.lock';
const JOURNAL_NAME = '.harness-tauri-agent-sign-in.json';
const MAX_JOURNAL_BYTES = 1024;
const IDENTITY = /^\d{1,20}:\d{1,20}$/u;
const DARWIN_NOFOLLOW_ANY = 0x20000000;
const FILE_FLAGS = constants.O_NONBLOCK | DARWIN_NOFOLLOW_ANY;

export class AgentLauncherError extends Error {
  constructor(category) {
    super(`Disposable agent sign-in session unavailable (${category}).`);
  }
}

function identity(stat) {
  return `${stat.dev}:${stat.ino}`;
}

async function privateDirectory(path, uid) {
  const stat = await lstat(path, { bigint: true });
  if (
    !stat.isDirectory() ||
    stat.uid !== BigInt(uid) ||
    (stat.mode & 0o077n) !== 0n ||
    (await realpath(path)) !== path
  ) {
    throw new AgentLauncherError('directory-changed');
  }
  return identity(stat);
}

async function checkFile(path, handle, uid, maxSize) {
  const stat = await handle.stat({ bigint: true });
  const location = await lstat(path, { bigint: true });
  if (
    !stat.isFile() ||
    !location.isFile() ||
    stat.uid !== BigInt(uid) ||
    stat.nlink !== 1n ||
    (stat.mode & 0o077n) !== 0n ||
    stat.size > BigInt(maxSize) ||
    identity(location) !== identity(stat)
  ) {
    throw new AgentLauncherError('authority-changed');
  }
}

async function lockSession(temporaryRoot, uid) {
  const path = join(temporaryRoot, LOCK_NAME);
  const lock = await open(
    path,
    constants.O_RDWR | constants.O_CREAT | FILE_FLAGS,
    0o600,
  );
  try {
    await checkFile(path, lock, uid, 0);
    // Darwin shares the lock across duplicate descriptors. Passing the same open
    // descriptor to the packaged app keeps the lease held if this launcher dies first.
    await new Promise((resolve, reject) => {
      const child = spawn('/usr/bin/lockf', ['-s', '-t', '0', '3'], {
        stdio: ['ignore', 'ignore', 'ignore', lock.fd],
        env: {},
      });
      child.once('error', () =>
        reject(new AgentLauncherError('lock-unavailable')),
      );
      child.once('exit', (code) => {
        if (code === 0) resolve();
        else reject(new AgentLauncherError('locked'));
      });
    });
    await checkFile(path, lock, uid, 0);
    return lock;
  } catch (error) {
    await lock.close();
    throw error;
  }
}

function validRecord(record) {
  if (
    !record ||
    typeof record !== 'object' ||
    record.version !== 1 ||
    typeof record.directory !== 'string' ||
    !SESSION_DIRECTORY.test(record.directory) ||
    typeof record.rootIdentity !== 'string' ||
    !IDENTITY.test(record.rootIdentity)
  ) {
    return false;
  }
  return (
    (Object.keys(record).length === 3 &&
      record.profileIdentity === undefined &&
      record.authenticationIdentity === undefined) ||
    (Object.keys(record).length === 5 &&
      typeof record.profileIdentity === 'string' &&
      IDENTITY.test(record.profileIdentity) &&
      typeof record.authenticationIdentity === 'string' &&
      IDENTITY.test(record.authenticationIdentity))
  );
}

async function readRecord(path, uid) {
  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | FILE_FLAGS);
  } catch (error) {
    if (error?.code === 'ENOENT') return undefined;
    throw error;
  }
  try {
    await checkFile(path, handle, uid, MAX_JOURNAL_BYTES);
    const buffer = Buffer.alloc(MAX_JOURNAL_BYTES + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead > MAX_JOURNAL_BYTES)
      throw new AgentLauncherError('recovery-invalid');
    const record = JSON.parse(buffer.toString('utf8', 0, bytesRead));
    if (!validRecord(record)) throw new AgentLauncherError('recovery-invalid');
    await checkFile(path, handle, uid, MAX_JOURNAL_BYTES);
    return record;
  } catch {
    throw new AgentLauncherError('recovery-invalid');
  } finally {
    await handle.close();
  }
}

async function syncDirectory(path) {
  const handle = await open(
    path,
    constants.O_RDONLY | constants.O_DIRECTORY | FILE_FLAGS,
  );
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function deleteTemporaryRecord(path, uid) {
  const handle = await open(path, constants.O_RDONLY | FILE_FLAGS).catch(
    (error) => {
      if (error?.code === 'ENOENT') return undefined;
      throw error;
    },
  );
  if (handle === undefined) return;
  try {
    await checkFile(path, handle, uid, MAX_JOURNAL_BYTES);
    await unlink(path);
  } finally {
    await handle.close();
  }
}

async function publishRecord(temporaryRoot, record) {
  const path = join(temporaryRoot, JOURNAL_NAME);
  const temporary = `${path}.tmp`;
  const handle = await open(
    temporary,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | FILE_FLAGS,
    0o600,
  );
  try {
    await handle.writeFile(`${JSON.stringify(record)}\n`, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(temporary, path);
  await syncDirectory(temporaryRoot);
}

async function assertNoPriorAgentProcesses(uid) {
  // Read image names only. Never collect argv or environment from a provider.
  const { stdout } = await execFile(
    '/bin/ps',
    ['-xww', '-U', String(uid), '-o', 'comm='],
    {
      encoding: 'utf8',
      env: { PATH: '/usr/bin:/bin' },
      timeout: 2_000,
      maxBuffer: 1024 * 1024,
    },
  ).catch(() => {
    throw new AgentLauncherError('process-scan-unavailable');
  });
  if (
    stdout.length === 0 ||
    stdout.split('\n').some((line) => {
      const name = basename(line.trim());
      return (
        name === 'harness-tauri-dev-shell' ||
        /^harness-dev-shell-node(?:-[A-Za-z0-9-]+)?$/u.test(name) ||
        name === 'codex' ||
        name === 'claude'
      );
    })
  ) {
    throw new AgentLauncherError('prior-session-running');
  }
}

async function clearRecord(temporaryRoot, uid, verifyKeychain, expected) {
  const journal = join(temporaryRoot, JOURNAL_NAME);
  const record = await readRecord(journal, uid);
  if (
    expected !== undefined &&
    (record?.directory !== expected.directory ||
      record?.rootIdentity !== expected.rootIdentity)
  ) {
    throw new AgentLauncherError('recovery-record-changed');
  }
  if (record === undefined) return;
  const root = join(temporaryRoot, record.directory);
  const rootIdentity = await privateDirectory(root, uid).catch((error) => {
    if (error?.code === 'ENOENT' && expected === undefined) return undefined;
    throw error;
  });
  if (rootIdentity !== undefined) {
    if (rootIdentity !== record.rootIdentity) {
      throw new AgentLauncherError('recovery-root-changed');
    }
    if (record.profileIdentity !== undefined) {
      await assertNoPriorAgentProcesses(uid);
      const profile = join(root, 'runtime-profile');
      if (
        (await privateDirectory(profile, uid)) !== record.profileIdentity ||
        (await privateDirectory(join(profile, 'agent-auth'), uid)) !==
          record.authenticationIdentity
      ) {
        throw new AgentLauncherError('recovery-profile-changed');
      }
      const { cleanupAgentRuntime } =
        await import('./tauri-dev-shell-agent-runtime.mjs');
      await verifyKeychain();
      await cleanupAgentRuntime(profile);
      await verifyKeychain();
      // Publish that no provider still needs cleanup before deleting its directories.
      // If interruption occurs after publication, recovery can remove the remaining files.
      await publishRecord(temporaryRoot, {
        version: record.version,
        directory: record.directory,
        rootIdentity: record.rootIdentity,
      });
    }
    if ((await privateDirectory(root, uid)) !== record.rootIdentity) {
      throw new AgentLauncherError('recovery-root-changed');
    }
    await rm(root, { recursive: true, force: false });
    await syncDirectory(temporaryRoot);
  } else if (record.profileIdentity !== undefined) {
    // An armed journal without its fixture could hide an unclean Keychain item.
    throw new AgentLauncherError('recovery-root-missing');
  }
  await unlink(journal);
  await syncDirectory(temporaryRoot);
}

export async function acquireAgentSignInSession(
  { temporaryRoot, uid },
  verifyKeychain,
) {
  await privateDirectory(temporaryRoot, uid);
  const lock = await lockSession(temporaryRoot, uid);
  const unlock = () => lock.close();
  try {
    // Refuse an older shell or CLI still running on the disposable UID even if
    // no recovery record exists. An old general terminal shares this UID.
    await assertNoPriorAgentProcesses(uid);
    await deleteTemporaryRecord(
      join(temporaryRoot, `${JOURNAL_NAME}.tmp`),
      uid,
    );
    await clearRecord(temporaryRoot, uid, verifyKeychain);
    const root = await mkdtemp(join(temporaryRoot, SESSION_PREFIX));
    const record = {
      version: 1,
      directory: basename(root),
      rootIdentity: await privateDirectory(root, uid),
    };
    await publishRecord(temporaryRoot, record);
    return {
      root,
      lockFd: lock.fd,
      async arm() {
        const profile = join(root, 'runtime-profile');
        if ((await privateDirectory(root, uid)) !== record.rootIdentity) {
          throw new AgentLauncherError('recovery-root-changed');
        }
        await publishRecord(temporaryRoot, {
          ...record,
          profileIdentity: await privateDirectory(profile, uid),
          authenticationIdentity: await privateDirectory(
            join(profile, 'agent-auth'),
            uid,
          ),
        });
      },
      async dispose() {
        await deleteTemporaryRecord(
          join(temporaryRoot, `${JOURNAL_NAME}.tmp`),
          uid,
        );
        await clearRecord(temporaryRoot, uid, verifyKeychain, record);
      },
      unlock,
    };
  } catch (error) {
    await unlock();
    throw error;
  }
}
