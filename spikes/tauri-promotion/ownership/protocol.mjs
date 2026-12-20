import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { lstat, readdir, realpath } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

const MAX_FRAME = 1024;
const FIXTURE = /^case-(?:0|[1-9][0-9]?)$/u;
const ROOT = /^harness-tauri-ownership-[a-zA-Z0-9]{6}$/u;
const GENERATION = /^[a-f0-9]{32}$/u;
const PROFILE_FILES = new Set([
  'app.db',
  'app.db-wal',
  'app.db-shm',
  '.ownership-lock',
  '.ownership-journal.json',
  '.ownership-journal.pending',
]);

export const leaseDenials = new Set([
  'busy',
  'recovery_required',
  'recovery_blocked',
  'invalid_generation',
  'invalid_state',
  'invalid_fixture',
  'ownership_io',
]);

export function exactKeys(value, keys) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

export function parseJsonFrame(line) {
  if (typeof line !== 'string' || Buffer.byteLength(line) > MAX_FRAME)
    throw new Error('invalid-frame');
  return JSON.parse(line);
}

export async function* frames(input) {
  let pending = Buffer.alloc(0);
  for await (const data of input) {
    const chunk = Buffer.from(data);
    let offset = 0;
    while (offset < chunk.length) {
      const end = chunk.indexOf(10, offset);
      const part = chunk.subarray(offset, end === -1 ? undefined : end);
      if (pending.length + part.length > MAX_FRAME)
        throw new Error('invalid-frame');
      pending = Buffer.concat([pending, part]);
      if (end === -1) break;
      const line = pending.toString('utf8');
      pending = Buffer.alloc(0);
      offset = end + 1;
      yield line;
    }
  }
  if (pending.length) throw new Error('incomplete-frame');
}

export async function sendFrame(output, value) {
  const line = JSON.stringify(value);
  if (Buffer.byteLength(line) > MAX_FRAME) throw new Error('invalid-frame');
  await new Promise((resolve, reject) => {
    output.write(line + '\n', (error) => (error ? reject(error) : resolve()));
  });
}

export async function requirePrivateDirectory(path) {
  const info = await lstat(path);
  if (
    !info.isDirectory() ||
    info.uid !== process.getuid?.() ||
    (info.mode & 0o7777) !== 0o700 ||
    (await realpath(path)) !== path
  )
    throw new Error('invalid-fixture');
}

export async function validateFixtureLayout(root, fixture, temporaryRoot) {
  if (
    typeof root !== 'string' ||
    typeof fixture !== 'string' ||
    !FIXTURE.test(fixture) ||
    !ROOT.test(basename(root)) ||
    dirname(root) !== temporaryRoot
  )
    throw new Error('invalid-fixture');
  const caseRoot = join(root, fixture);
  const profile = join(caseRoot, 'profile');
  for (const path of [root, caseRoot, profile])
    await requirePrivateDirectory(path);
  for (const name of await readdir(profile)) {
    if (!PROFILE_FILES.has(name)) throw new Error('invalid-fixture');
    const path = join(profile, name);
    const file = await lstat(path);
    if (
      !file.isFile() ||
      file.nlink !== 1 ||
      file.uid !== process.getuid?.() ||
      (file.mode & 0o7777) !== 0o600 ||
      (await realpath(path)) !== path
    )
      throw new Error('invalid-fixture');
  }
  return profile;
}

export function validGeneration(value) {
  return typeof value === 'string' && GENERATION.test(value);
}

export function nativeTemporaryRoot() {
  if (process.platform !== 'darwin') throw new Error('native-macos-required');
  return realpathSync(
    execFileSync('/usr/bin/getconf', ['DARWIN_USER_TEMP_DIR'], {
      encoding: 'utf8',
      env: { PATH: '/usr/bin:/bin' },
      timeout: 2000,
    }).trim(),
  );
}

export async function fixtureIdentities(profile, descriptor) {
  const lock = await descriptor.stat({ bigint: true });
  const identity = (info) => (info ? `${info.dev}:${info.ino}` : null);
  const fixed = [
    dirname(dirname(profile)),
    dirname(profile),
    profile,
    join(profile, '.ownership-lock'),
  ];
  const required = await Promise.all(
    fixed.map((path) => lstat(path, { bigint: true })),
  );
  if (identity(lock) !== identity(required[3]))
    throw new Error('replaced-lock');
  const files = await Promise.all(
    ['app.db', 'app.db-wal', 'app.db-shm'].map((name) =>
      lstat(join(profile, name), { bigint: true }).catch((error) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      }),
    ),
  );
  return JSON.stringify([...required, ...files].map(identity));
}
