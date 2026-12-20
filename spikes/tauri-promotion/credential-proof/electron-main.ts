import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { lstat, mkdir, readdir, realpath } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app } from 'electron';
import {
  openCurrentSchemaReadOnly,
  openDbAtPath,
} from '../../../src/main/db/openAtPath';
import {
  SecretStore,
  type SafeStorageLike,
} from '../../../src/main/integrations/secrets';
import {
  exactKeys,
  frames,
  nativeTemporaryRoot,
  requirePrivateDirectory,
  sendFrame,
} from '../ownership/protocol.mjs';

const integrationId = 'credential-rollback-fixture';
const privateHex = /^[a-f0-9]{64}$/u;
const tokenRef = /^[a-f0-9-]{36}$/u;
const root = process.cwd();

function prepareElectron() {
  const temporaryRoot: string = nativeTemporaryRoot();
  const home = process.env.HOME;
  const actor = home && dirname(home);
  if (
    dirname(root) !== temporaryRoot ||
    !/^harness-tauri-credential-[A-Za-z0-9]{6}$/u.test(basename(root)) ||
    fileURLToPath(import.meta.url) !== join(root, 'electron-entry/main.mjs') ||
    realpathSync(process.execPath) !==
      join(root, 'Electron.app/Contents/MacOS/Electron') ||
    !actor ||
    !home ||
    basename(home) !== 'home' ||
    !/^actor-[1-9][0-9]{0,3}$/u.test(basename(actor)) ||
    dirname(actor) !== join(root, 'actors') ||
    process.env.TMPDIR !== join(actor, 'tmp') ||
    !app.commandLine.hasSwitch('use-mock-keychain')
  ) {
    throw new Error('invalid-fixture');
  }
  for (const path of [
    root,
    dirname(actor),
    actor,
    ...['home', 'tmp', 'user', 'session', 'logs', 'crash'].map((name) =>
      join(actor, name),
    ),
  ]) {
    const info = lstatSync(path);
    if (
      !info.isDirectory() ||
      info.uid !== process.getuid?.() ||
      (info.mode & 0o7777) !== 0o700 ||
      realpathSync(path) !== path
    ) {
      throw new Error('invalid-fixture');
    }
  }
  app.setName('Harness Electron Credential Proof');
  app.setPath('home', home);
  app.setPath('appData', home);
  app.setPath('userData', join(actor, 'user'));
  app.setPath('sessionData', join(actor, 'session'));
  app.setPath('temp', join(actor, 'tmp'));
  app.setPath('logs', join(actor, 'logs'));
  app.setPath('crashDumps', join(actor, 'crash'));
}

// Disposable format used only through SecretStore's injection boundary.
function fixtureStorage(key: Buffer): SafeStorageLike {
  return {
    isEncryptionAvailable: () => true,
    encryptString(value) {
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, nonce);
      const data = Buffer.concat([
        cipher.update(value, 'utf8'),
        cipher.final(),
      ]);
      return Buffer.concat([nonce, cipher.getAuthTag(), data]);
    },
    decryptString(blob) {
      if (blob.length !== 12 + 16 + 64) throw new Error('invalid-fixture');
      const decipher = createDecipheriv(
        'aes-256-gcm',
        key,
        blob.subarray(0, 12),
      );
      decipher.setAuthTag(blob.subarray(12, 28));
      const chunks = [decipher.update(blob.subarray(28)), decipher.final()];
      try {
        return chunks.map((part) => part.toString('ascii')).join('');
      } finally {
        for (const part of chunks) part.fill(0);
      }
    },
  };
}

async function requirePrivateFile(path: string) {
  const file = await lstat(path);
  if (
    !file.isFile() ||
    file.uid !== process.getuid?.() ||
    file.nlink !== 1 ||
    (file.mode & 0o7777) !== 0o600 ||
    (await realpath(path)) !== path
  )
    throw new Error('invalid-fixture');
}

async function seed(
  path: string,
  secrets: string,
  store: SecretStore,
  value: string,
) {
  await mkdir(secrets, { mode: 0o700 });
  const db = openDbAtPath(path);
  try {
    const ref = await store.put(value);
    await db
      .insertInto('integrations')
      .values({
        id: integrationId,
        kind: 'github',
        token_ref: ref,
        account_label: null,
        created_at: 0,
      })
      .execute();
  } finally {
    await db.destroy();
  }
}

async function verify(
  path: string,
  secrets: string,
  store: SecretStore,
  expected: string,
) {
  await requirePrivateDirectory(secrets);
  await requirePrivateFile(path);
  for (const suffix of ['-wal', '-shm']) {
    await requirePrivateFile(path + suffix).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      },
    );
  }
  const db = openCurrentSchemaReadOnly(path);
  try {
    const row = await db
      .selectFrom('integrations')
      .select('token_ref')
      .where('id', '=', integrationId)
      .executeTakeFirst();
    if (!row || !tokenRef.test(row.token_ref))
      throw new Error('invalid-fixture');
    await requirePrivateFile(join(secrets, row.token_ref));
    const value = Buffer.from(await store.get(row.token_ref), 'ascii');
    const comparison = Buffer.from(expected, 'ascii');
    try {
      return (
        value.length === comparison.length && timingSafeEqual(value, comparison)
      );
    } finally {
      value.fill(0);
      comparison.fill(0);
    }
  } finally {
    await db.destroy();
  }
}

async function run() {
  process.umask(0o077);
  prepareElectron();
  const inbox = frames(process.stdin);
  const first = await inbox.next();
  if (first.done || !(await inbox.next()).done)
    throw new Error('invalid-fixture');
  const request: unknown = JSON.parse(first.value);
  if (!exactKeys(request, ['op', 'fixture', 'key', 'legacy']))
    throw new Error('invalid-fixture');
  const {
    op,
    fixture,
    key: encodedKey,
    legacy,
  } = request as Record<string, unknown>;
  if (
    (op !== 'seed' && op !== 'verify') ||
    typeof fixture !== 'string' ||
    !/^case-(?:0|[1-9][0-9]?)$/u.test(fixture) ||
    typeof encodedKey !== 'string' ||
    !privateHex.test(encodedKey) ||
    typeof legacy !== 'string' ||
    !privateHex.test(legacy)
  )
    throw new Error('invalid-fixture');
  const testCase = join(root, fixture);
  const profile = join(testCase, 'legacy');
  await requirePrivateDirectory(testCase);
  await requirePrivateDirectory(profile);
  await app.whenReady();
  const path = join(profile, 'app.db');
  const secrets = join(profile, 'secrets');
  const key = Buffer.from(encodedKey, 'hex');
  const store = new SecretStore(fixtureStorage(key), secrets);
  try {
    if (op === 'seed') {
      if ((await readdir(profile)).length !== 0)
        throw new Error('invalid-fixture');
      await seed(path, secrets, store, legacy);
      await sendFrame(process.stdout, { status: 'legacy_seeded' });
    } else {
      if (!(await verify(path, secrets, store, legacy)))
        throw new Error('invalid-credential');
      await sendFrame(process.stdout, { status: 'legacy_verified' });
    }
  } finally {
    key.fill(0);
  }
}

void run().then(
  () => app.exit(0),
  () => app.exit(70),
);
