import {
  chmod,
  link,
  mkdir,
  mkdtemp,
  open,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import BetterSqlite3 from 'better-sqlite3';

import { openProofDatabase } from '../spikes/tauri-promotion/ownership/database';
import {
  fixtureIdentities,
  frames,
} from '../spikes/tauri-promotion/ownership/protocol.mjs';
import {
  assertNoArguments,
  parseActorFrame,
  validateFixtureLayout,
} from './tauri-db-ownership-smoke.mjs';

describe('Tauri database ownership runner arguments', () => {
  it('accepts only the argument-free fixture rehearsal', () => {
    expect(() => assertNoArguments([])).not.toThrow();

    for (const flag of [
      '--profile',
      '--database',
      '--app',
      '--pid',
      '--recover',
    ]) {
      const privateValue = '/private/electron-profile';
      expect(() => assertNoArguments([flag, privateValue])).toThrow();
      expect(() => assertNoArguments([flag, privateValue])).not.toThrow(
        privateValue,
      );
    }
  });
});

describe('Tauri database ownership actor frames', () => {
  const open = {
    status: 'open',
    abi: 127,
    runtimeVersion: '22.12.0',
    sqlite: '3.52.0',
    architecture: 'arm64',
  };

  it('accepts closed outcomes and an open frame with native version metadata', () => {
    for (const status of [
      'waiting',
      'initialized',
      'acquired',
      'busy',
      'recovery_required',
      'recovery_blocked',
      'invalid_generation',
      'invalid_state',
      'invalid_fixture',
      'ownership_io',
      'committed',
      'dirty',
      'recovered',
      'verified',
      'closed',
      'worker-crashed',
      'abandoned',
    ]) {
      expect(parseActorFrame(JSON.stringify({ status }))).toEqual({ status });
    }
    expect(parseActorFrame(JSON.stringify(open))).toEqual(open);
    expect(
      parseActorFrame(JSON.stringify({ ...open, architecture: 'x64' })),
    ).toMatchObject({ architecture: 'x64' });
  });

  it('rejects unbounded, invalid, and privacy-sensitive output', () => {
    const privateValue = '/private/electron-profile';
    for (const line of [
      '',
      'null',
      '[]',
      '{}',
      '{"status":"other"}',
      '{"status":"open"}',
      '{"status":"acquired","pid":123}',
      `{"status":"invalid_fixture","path":"${privateValue}"}`,
      JSON.stringify({ ...open, abi: '127' }),
      JSON.stringify({ ...open, abi: 127.5 }),
      JSON.stringify({ ...open, runtimeVersion: privateValue }),
      JSON.stringify({ ...open, sqlite: privateValue }),
      JSON.stringify({ ...open, architecture: 'translated' }),
      `${' '.repeat(128 * 1024)}{"status":"waiting"}`,
    ]) {
      expect(() => parseActorFrame(line)).toThrow();
      expect(() => parseActorFrame(line)).not.toThrow(privateValue);
    }
  });

  it('accepts split frames but rejects an oversized aggregate or incomplete stream', async () => {
    async function collect(chunks: string[]) {
      const output: string[] = [];
      for await (const line of frames(Readable.from(chunks))) output.push(line);
      return output;
    }

    await expect(collect(['wait', 'ing\nclosed\n'])).resolves.toEqual([
      'waiting',
      'closed',
    ]);
    await expect(
      collect(['x'.repeat(768), 'x'.repeat(768), '\n']),
    ).rejects.toThrow('invalid-frame');
    await expect(collect(['incomplete'])).rejects.toThrow('incomplete-frame');
  });
});

describe('Tauri database ownership fixture confinement', () => {
  const fixture = 'case-0';
  let temporaryRoot: string;
  let root: string;
  let profile: string;

  beforeEach(async () => {
    temporaryRoot = await realpath(
      await mkdtemp(join(tmpdir(), 'harness-tauri-ownership-vitest-')),
    );
    root = await mkdtemp(join(temporaryRoot, 'harness-tauri-ownership-'));
    const fixtureRoot = join(root, fixture);
    profile = join(fixtureRoot, 'profile');
    await mkdir(fixtureRoot, { mode: 0o700 });
    await mkdir(profile, { mode: 0o700 });
  });

  afterEach(async () => {
    await rm(temporaryRoot, { recursive: true, force: true });
  });

  it('resolves the same fixed profile before and after valid side files exist', async () => {
    await expect(
      validateFixtureLayout(root, fixture, temporaryRoot),
    ).resolves.toBe(profile);
    for (const name of [
      'app.db',
      'app.db-wal',
      'app.db-shm',
      '.ownership-lock',
      '.ownership-journal.json',
    ]) {
      await writeFile(join(profile, name), 'synthetic', { mode: 0o600 });
    }
    await expect(
      validateFixtureLayout(root, fixture, temporaryRoot),
    ).resolves.toBe(profile);
  });

  it('rejects escaped case names and non-runner roots', async () => {
    for (const invalid of [
      '../case-0',
      'case-0/profile',
      '/case-0',
      'case-0\0',
    ]) {
      await expect(
        validateFixtureLayout(root, invalid, temporaryRoot),
      ).rejects.toThrow();
    }
    await expect(
      validateFixtureLayout(root, fixture, join(temporaryRoot, 'another-root')),
    ).rejects.toThrow();
    await expect(
      validateFixtureLayout(temporaryRoot, fixture, temporaryRoot),
    ).rejects.toThrow();
  });

  it('rejects symlinked ancestors and nonprivate storage', async () => {
    const outsideProfile = join(temporaryRoot, 'outside-profile');
    await rename(profile, outsideProfile);
    await symlink(outsideProfile, profile);
    await expect(
      validateFixtureLayout(root, fixture, temporaryRoot),
    ).rejects.toThrow();
    await rm(profile);
    await rename(outsideProfile, profile);
    await chmod(profile, 0o755);
    await expect(
      validateFixtureLayout(root, fixture, temporaryRoot),
    ).rejects.toThrow();
  });

  it.each([
    'app.db',
    'app.db-wal',
    'app.db-shm',
    '.ownership-lock',
    '.ownership-journal.json',
  ])('rejects linked %s without changing its target', async (name) => {
    const outside = join(temporaryRoot, 'sentinel');
    const leaf = join(profile, name);
    await writeFile(outside, 'outside-profile sentinel', { mode: 0o600 });
    await symlink(outside, leaf);
    await expect(
      validateFixtureLayout(root, fixture, temporaryRoot),
    ).rejects.toThrow();
    await rm(leaf);
    await link(outside, leaf);
    await expect(
      validateFixtureLayout(root, fixture, temporaryRoot),
    ).rejects.toThrow();
    expect(await readFile(outside, 'utf8')).toBe('outside-profile sentinel');
  });

  it('rejects an unexpected object anywhere in the database namespace', async () => {
    await writeFile(join(profile, 'app.db-other'), 'unexpected', {
      mode: 0o600,
    });
    await expect(
      validateFixtureLayout(root, fixture, temporaryRoot),
    ).rejects.toThrow();
  });

  it('rejects an otherwise valid lock replacement while the original descriptor remains open', async () => {
    const lock = join(profile, '.ownership-lock');
    await writeFile(lock, '', { mode: 0o600 });
    const retained = await open(lock, 'r+');
    try {
      const identity = await fixtureIdentities(profile, retained);
      await expect(fixtureIdentities(profile, retained)).resolves.toBe(
        identity,
      );

      await rename(lock, join(temporaryRoot, 'old-lock'));
      await writeFile(lock, '', { mode: 0o600 });
      await expect(
        validateFixtureLayout(root, fixture, temporaryRoot),
      ).resolves.toBe(profile);
      await expect(fixtureIdentities(profile, retained)).rejects.toThrow(
        'replaced-lock',
      );
    } finally {
      await retained.close();
    }
  });

  it('detects a replaced private profile directory even when its lock keeps the same inode', async () => {
    const lock = join(profile, '.ownership-lock');
    await writeFile(lock, '', { mode: 0o600 });
    const retained = await open(lock, 'r+');
    try {
      const identity = await fixtureIdentities(profile, retained);
      const previousProfile = join(temporaryRoot, 'previous-profile');
      await rename(profile, previousProfile);
      await mkdir(profile, { mode: 0o700 });
      await rename(join(previousProfile, '.ownership-lock'), lock);

      await expect(
        validateFixtureLayout(root, fixture, temporaryRoot),
      ).resolves.toBe(profile);
      await expect(fixtureIdentities(profile, retained)).resolves.not.toBe(
        identity,
      );
    } finally {
      await retained.close();
    }
  });
});

describe('Tauri database ownership SQLite fixture workload', () => {
  let profile: string;

  beforeEach(async () => {
    profile = await mkdtemp(join(tmpdir(), 'harness-ownership-db-test-'));
  });

  afterEach(async () => {
    await rm(profile, { recursive: true, force: true });
  });

  it('commits to WAL, distinguishes uncommitted changes, and verifies a handback', async () => {
    const previous = await openProofDatabase(profile, 'seed');
    try {
      expect(previous.perform('commit')).toBe('committed');
      expect((await stat(join(profile, 'app.db-wal'))).size).toBeGreaterThan(
        32,
      );
      expect(previous.perform('dirty')).toBe('dirty');
    } finally {
      previous.close();
    }

    const successor = await openProofDatabase(profile, 'recover');
    try {
      expect(() => successor.perform('commit')).toThrow('recovery-unverified');
      expect(successor.perform('verify-crash')).toBe('recovered');
    } finally {
      successor.close();
    }

    const handback = await openProofDatabase(profile, 'current');
    try {
      expect(handback.perform('verify-handback')).toBe('verified');
    } finally {
      handback.close();
    }
  });

  it('does not create a missing database or repair a schema during recovery', async () => {
    const path = join(profile, 'app.db');
    await expect(openProofDatabase(profile, 'current')).rejects.toThrow();
    await expect(openProofDatabase(profile, 'recover')).rejects.toThrow();
    await expect(stat(path)).rejects.toMatchObject({ code: 'ENOENT' });

    const seeded = await openProofDatabase(profile, 'seed');
    seeded.close();
    const wrongSchema = new BetterSqlite3(path);
    try {
      wrongSchema.pragma('user_version = 0');
    } finally {
      wrongSchema.close();
    }
    await expect(openProofDatabase(profile, 'recover')).rejects.toThrow(
      'fixture-schema',
    );
    const inspected = new BetterSqlite3(path, { readonly: true });
    try {
      expect(inspected.pragma('user_version', { simple: true })).toBe(0);
    } finally {
      inspected.close();
    }
  });

  it('rejects a missing required workspace column at the current schema version', async () => {
    const seeded = await openProofDatabase(profile, 'seed');
    seeded.close();
    const path = join(profile, 'app.db');
    const altered = new BetterSqlite3(path);
    let version: unknown;
    try {
      version = altered.pragma('user_version', { simple: true });
      altered.exec(
        'ALTER TABLE workspaces RENAME COLUMN is_pinned TO legacy_pin',
      );
    } finally {
      altered.close();
    }

    await expect(openProofDatabase(profile, 'recover')).rejects.toThrow(
      'fixture-schema',
    );
    const inspected = new BetterSqlite3(path, { readonly: true });
    try {
      expect(inspected.pragma('user_version', { simple: true })).toBe(version);
      expect(
        inspected.prepare('SELECT legacy_pin FROM workspaces').all(),
      ).toEqual([]);
    } finally {
      inspected.close();
    }
  });
});
