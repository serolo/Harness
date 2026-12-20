import type * as ChildProcess from 'node:child_process';
import { access, mkdir, mkdtemp, realpath, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const cleanProvider = vi.hoisted(() =>
  vi.fn(async (_profile: string) => undefined),
);

vi.mock('node:child_process', async (load) => {
  const actual = await load<typeof ChildProcess>();
  return {
    ...actual,
    execFile: (
      command: string,
      _args: string[],
      _options: object,
      callback: (error: Error | null, output: { stdout: string }) => void,
    ) => {
      expect(command).toBe('/bin/ps');
      callback(null, { stdout: '/usr/bin/fixture-runner\n' });
    },
  };
});

vi.mock('./tauri-dev-shell-agent-runtime.mjs', () => ({
  cleanupAgentRuntime: cleanProvider,
}));

import { acquireAgentSignInSession } from './tauri-dev-shell-agent-launcher.mjs';

const temporary: string[] = [];
type Lease = Awaited<ReturnType<typeof acquireAgentSignInSession>>;

async function localFixture() {
  const temporaryRoot = await realpath(
    await mkdtemp(join(tmpdir(), 'harness-agent-lease-test-')),
  );
  temporary.push(temporaryRoot);
  return { temporaryRoot, uid: process.getuid!() };
}

async function arm(lease: Lease): Promise<string> {
  const profile = join(lease.root, 'runtime-profile');
  await mkdir(profile, { mode: 0o700 });
  await mkdir(join(profile, 'agent-auth'), { mode: 0o700 });
  await lease.arm();
  return profile;
}

afterEach(async () => {
  cleanProvider.mockReset().mockResolvedValue(undefined);
  await Promise.all(
    temporary
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe.skipIf(process.platform !== 'darwin')(
  'disposable agent launcher recovery',
  () => {
    it('holds an exclusive lease and recovers the armed fixture only after provider cleanup', async () => {
      const login = await localFixture();
      const verifyKeychain = vi.fn(async () => undefined);
      const old = await acquireAgentSignInSession(login, verifyKeychain);
      let profile: string;
      try {
        profile = await arm(old);
        await expect(
          acquireAgentSignInSession(login, verifyKeychain),
        ).rejects.toThrow('(locked)');
      } finally {
        await old.unlock();
      }
      const next = await acquireAgentSignInSession(login, verifyKeychain);
      try {
        expect(cleanProvider).toHaveBeenCalledExactlyOnceWith(profile);
        expect(verifyKeychain).toHaveBeenCalledTimes(2);
        await expect(access(old.root)).rejects.toMatchObject({
          code: 'ENOENT',
        });
        expect(next.root).not.toBe(old.root);
        await next.dispose();
      } finally {
        await next.unlock();
      }
    });

    it('retains the journal if keychain verification fails and refuses a replaced profile', async () => {
      const login = await localFixture();
      const eligible = async () => undefined;
      const old = await acquireAgentSignInSession(login, eligible);
      const profile = await arm(old);
      await old.unlock();
      await expect(
        acquireAgentSignInSession(login, async () => {
          throw new Error('keychain unavailable');
        }),
      ).rejects.toThrow('keychain unavailable');
      await expect(access(old.root)).resolves.toBeUndefined();
      await expect(
        access(join(login.temporaryRoot, '.harness-tauri-agent-sign-in.json')),
      ).resolves.toBeUndefined();
      expect(cleanProvider).not.toHaveBeenCalled();

      await rename(profile, join(old.root, 'replaced-test-profile'));
      await mkdir(profile, { mode: 0o700 });
      await expect(acquireAgentSignInSession(login, eligible)).rejects.toThrow(
        'recovery-profile-changed',
      );
      expect(cleanProvider).not.toHaveBeenCalled();
    });
  },
);
