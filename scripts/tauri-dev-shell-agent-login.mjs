import { execFile as execFileCallback } from 'node:child_process';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { userInfo } from 'node:os';
import { promisify } from 'node:util';

const execFile = promisify(execFileCallback);
const LOGIN = 'harness-credential-proof';
const HOME = `/Users/${LOGIN}`;
const ATTESTATION = '/private/var/db/harness-tauri-credential-proof';
const ADMIN_GID = 80;
const DARWIN_NOFOLLOW_ANY = 0x20000000;

export function isAgentSignInLogin() {
  return process.platform === 'darwin' && userInfo().username === LOGIN;
}

/** The same disposable-account authority as Tauri 12, without its fixture build graph. */
export async function requireAgentSignInLogin() {
  try {
    const uid = process.getuid?.();
    if (
      process.platform !== 'darwin' ||
      uid === undefined ||
      uid < 501 ||
      uid !== process.geteuid?.() ||
      process.getgroups?.().includes(ADMIN_GID) !== false ||
      !isAgentSignInLogin() ||
      userInfo().homedir !== HOME ||
      (await lstat('/dev/console')).uid !== uid
    ) {
      throw new Error();
    }

    const expected = Buffer.from(`harness-credential-proof-v1:${uid}\n`);
    const marker = await open(
      ATTESTATION,
      constants.O_RDONLY | constants.O_NONBLOCK | DARWIN_NOFOLLOW_ANY,
    );
    try {
      const stat = await marker.stat();
      if (
        !stat.isFile() ||
        stat.uid !== 0 ||
        stat.nlink !== 1 ||
        (stat.mode & 0o022) !== 0 ||
        stat.size !== expected.length
      ) {
        throw new Error();
      }
      const actual = Buffer.alloc(expected.length + 1);
      const { bytesRead } = await marker.read(actual, 0, actual.length, 0);
      if (
        bytesRead !== expected.length ||
        !actual.subarray(0, bytesRead).equals(expected)
      ) {
        throw new Error();
      }
    } finally {
      await marker.close();
    }

    // Use the OS-owned lookup so an inherited TMPDIR cannot select a credential root.
    const { stdout } = await execFile(
      '/usr/bin/getconf',
      ['DARWIN_USER_TEMP_DIR'],
      { env: { PATH: '/usr/bin:/bin' }, timeout: 2_000, maxBuffer: 1024 },
    );
    const temporaryRoot = await realpath(stdout.trim());
    const temporary = await lstat(temporaryRoot);
    if (
      !/^\/private\/var\/folders\/[a-z0-9_]{2}\/[a-z0-9_]+\/T$/u.test(
        temporaryRoot,
      ) ||
      !temporary.isDirectory() ||
      temporary.uid !== uid ||
      (temporary.mode & 0o077) !== 0
    ) {
      throw new Error();
    }
    return { uid, temporaryRoot };
  } catch {
    throw new Error(
      'Disposable agent sign-in requires the attested macOS test login.',
    );
  }
}
