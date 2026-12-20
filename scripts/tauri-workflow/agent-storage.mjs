// Independent reader for the comparison and its throwaway recovery build.
// Match exact bytes in both launch-pinned slots, including the previous commit.
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { join } from 'node:path';

function check(ok) {
  if (!ok) throw new Error('agent-storage');
}

export function agentRecord(launch, claude, codex = [0]) {
  const state = ([
    revision,
    cli = false,
    configured = false,
    installed = true,
    error = false,
  ]) => ({ revision, installed, cli, configured, error });
  const record = {
    version: 1,
    launch,
    sequence: claude[0] + codex[0],
    claude_code: state(claude),
    codex: state(codex),
  };
  const checksum = createHash('sha256')
    .update(JSON.stringify(record))
    .digest('hex');
  return '!' + JSON.stringify({ ...record, checksum });
}

export async function inspectAgentSlots(profile, pins, expected) {
  return inspectPrivateSlots(profile, pins, expected, '.tauri-agents-');
}

// Only the three fixed private settings stores participate in this proof.
export async function inspectPrivateSlots(profile, pins, expected, prefix) {
  check(
    prefix === '.tauri-agents-' ||
      prefix === '.tauri-environment-' ||
      prefix === '.tauri-integrations-',
  );
  const verify = (stat, [dev, ino], directory = false) => {
    check(
      stat.dev === dev &&
        stat.ino === ino &&
        stat.uid === process.getuid() &&
        (stat.mode & 0o7777) === (directory ? 0o700 : 0o600) &&
        (directory
          ? stat.isDirectory()
          : stat.isFile() && stat.nlink === 1 && stat.size <= 1024),
    );
    return stat.ctimeMs;
  };
  check((await realpath(profile)) === profile && pins.version === 1);
  verify(await lstat(profile), pins.profile, true);
  const stamps = {};
  for (const name of ['a', 'b']) {
    const path = join(profile, prefix + name);
    const pin = pins[name];
    const stamp = verify(await lstat(path), pin);
    // O_NOFOLLOW_ANY on Darwin rejects links in intermediate components.
    const fd = await open(
      path,
      constants.O_RDONLY | constants.O_NONBLOCK | 0x20000000,
    );
    try {
      check(verify(await fd.stat(), pin) === stamp);
      const bytes = Buffer.alloc(1025);
      const { bytesRead } = await fd.read(bytes, 0, bytes.length, 0);
      check(
        bytes.subarray(0, bytesRead).equals(Buffer.from(expected[name])) &&
          verify(await fd.stat(), pin) === stamp,
      );
      stamps[name] = stamp;
    } finally {
      await fd.close();
    }
  }
  for (const name of ['a', 'b'])
    check(
      verify(await lstat(join(profile, prefix + name)), pins[name]) ===
        stamps[name],
    );
  verify(await lstat(profile), pins.profile, true);
}
