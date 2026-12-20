import { timingSafeEqual } from 'node:crypto';
import { constants } from 'node:fs';
import { open, lstat, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { isOpenMode, openProofDatabase, type ProofDatabase } from './database';
import {
  exactKeys,
  frames,
  nativeTemporaryRoot,
  parseJsonFrame,
  sendFrame,
  validateFixtureLayout,
  validGeneration,
} from './protocol.mjs';

async function registered(profile: string, owner: number, generation: string) {
  const file = await open(
    join(profile, '.ownership-journal.json'),
    constants.O_RDONLY | constants.O_NOFOLLOW,
  );
  try {
    const info = await file.stat();
    if (
      !info.isFile() ||
      info.uid !== process.getuid?.() ||
      info.nlink !== 1 ||
      (info.mode & 0o7777) !== 0o600 ||
      info.size > 4096
    )
      throw new Error('invalid-journal');
    const bytes = Buffer.alloc(4097);
    const read = await file.read(bytes, 0, bytes.length, 0);
    if (read.bytesRead !== info.size) throw new Error('invalid-journal');
    const { state } = JSON.parse(bytes.subarray(0, read.bytesRead).toString());
    if (
      state?.kind !== 'owned' ||
      state.runtime !== 'tauri' ||
      state.generation !== generation ||
      state.owner?.pid !== owner ||
      state.worker?.pid !== process.pid ||
      process.ppid !== owner
    )
      throw new Error('unregistered-worker');
  } finally {
    await file.close();
  }
}

// Keep the test-only handle alive briefly after host death. Bound the barrier
// even if its runner disappeared with the host.
async function waitForOrphanRelease(profile: string) {
  const deadline = Date.now() + 15_000;
  const release = join(dirname(profile), 'release-orphan');
  while (Date.now() < deadline) {
    const info = await lstat(release).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (info) {
      if (
        !info.isFile() ||
        info.nlink !== 1 ||
        info.uid !== process.getuid?.() ||
        (info.mode & 0o7777) !== 0o600 ||
        info.size !== 0
      )
        throw new Error('invalid-release');
      return;
    }
    await setTimeout(25);
  }
}

export async function runOwnershipWorker() {
  process.umask(0o077);
  const owner = process.ppid;
  const inbox = frames(process.stdin);
  const first = await inbox.next();
  if (first.done) throw new Error('missing-bootstrap');
  const boot = parseJsonFrame(first.value);
  if (
    !exactKeys(boot, [
      'token',
      'root',
      'fixture',
      'generation',
      'holdOrphan',
    ]) ||
    typeof boot.token !== 'string' ||
    !/^[a-zA-Z0-9]{64}$/u.test(boot.token) ||
    boot.root !== process.cwd() ||
    !validGeneration(boot.generation) ||
    typeof boot.holdOrphan !== 'boolean' ||
    owner <= 1
  )
    throw new Error('invalid-bootstrap');
  const token = Buffer.from(boot.token);
  const temporaryRoot = nativeTemporaryRoot();
  const bundle = join(boot.root, 'Harness Tauri Promotion Proof.app/Contents');
  const worker = join(bundle, 'MacOS/harness-promotion-node');
  const module = join(bundle, 'Resources/promotion/ownership-worker.mjs');
  if (
    (await realpath(process.execPath)) !== worker ||
    fileURLToPath(import.meta.url) !== module ||
    (await realpath(module)) !== module
  )
    throw new Error('invalid-worker');
  const profile = await validateFixtureLayout(
    boot.root,
    boot.fixture,
    temporaryRoot,
  );
  const reply = (status: string, data: Record<string, string | number> = {}) =>
    sendFrame(process.stdout, { status, token: boot.token, ...data });
  await reply('ready');

  let db: ProofDatabase | undefined;
  try {
    for await (const line of inbox) {
      const request = parseJsonFrame(line);
      const keys =
        request?.op === 'open' ? ['token', 'op', 'mode'] : ['token', 'op'];
      if (
        !exactKeys(request, keys) ||
        typeof request.token !== 'string' ||
        Buffer.byteLength(request.token) !== token.length ||
        !timingSafeEqual(Buffer.from(request.token), token)
      )
        throw new Error('invalid-request');
      if (request.op === 'close') {
        db?.close();
        db = undefined;
        await reply('closed');
        return;
      }
      if (request.op === 'open') {
        if (db || !isOpenMode(request.mode)) throw new Error('invalid-open');
        await validateFixtureLayout(boot.root, boot.fixture, temporaryRoot);
        await registered(profile, owner, boot.generation);
        db = await openProofDatabase(profile, request.mode);
        await reply('open', {
          abi: Number(process.versions.modules),
          architecture: process.arch,
          runtimeVersion: process.versions.node,
          sqlite: db.sqlite,
        });
      } else {
        if (!db) throw new Error('not-open');
        await reply(db.perform(request.op));
      }
    }
    if (boot.holdOrphan && db) await waitForOrphanRelease(profile);
  } finally {
    db?.close();
  }
}
