import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { offlineAgentProfile } from '../../test/tauriOfflineAgents';
import { DevShellOfflineAgents } from './devShellOfflineAgents';

const owner = 'main:1';
const claude = 'claude_code';
const read = (provider = claude) => ({ action: 'read', provider });
const action = (
  action: string,
  {
    provider,
    revision,
    token,
  }: { provider: string; revision: number; token: string },
) => ({ action, provider, revision, token });
const initial = {
  installed: true,
  cli: false,
  configured: false,
  authenticated: false,
  authMethod: 'none',
  pending: false,
  error: false,
};
async function launch() {
  const profile = await offlineAgentProfile();
  const open = () => {
    const session = new DevShellOfflineAgents(profile.root, profile.digest);
    onTestFinished(() => session.close());
    return session;
  };
  const session = open();
  return {
    ...profile,
    session,
    open,
    send: (payload: unknown, source = owner) =>
      session.request(source, payload),
  };
}

describe.runIf(process.platform === 'darwin' && process.arch === 'arm64')(
  'ordinary simulated agents',
  () => {
    it.each([claude, 'codex'])(
      'preserves a %s CLI under a sample key and separates the two removals',
      async (provider) => {
        const { send, profile, open, session } = await launch();
        const other = provider === claude ? 'codex' : claude;
        const sentinels = ['app.db', '.tauri-settings-user-a'].map((name) =>
          join(profile, name),
        );
        for (const path of sentinels) await writeFile(path, 'unchanged');
        const start = await send(read(provider));
        expect(start).toEqual({
          ...initial,
          provider,
          revision: 0,
          token: expect.stringMatching(/^[a-f0-9]{32}$/),
        });
        const pending = await send(action('begin', start));
        expect(pending).toMatchObject({
          ...initial,
          pending: true,
          revision: 0,
        });
        expect(pending.token).not.toBe(start.token);
        const cli = await send(action('complete', pending));
        expect(cli).toMatchObject({
          revision: 1,
          pending: false,
          authenticated: true,
          cli: true,
          authMethod: 'cli',
        });
        const key = await send(action('configure', cli));
        expect(key).toMatchObject({
          revision: 2,
          configured: true,
          cli: true,
          authenticated: true,
          authMethod: 'api_key',
        });
        expect(await send(read(other))).toMatchObject({
          ...initial,
          revision: 0,
          provider: other,
        });
        session.close();
        const restarted = open();
        const fresh = await restarted.request(owner, read(provider));
        expect(fresh).toEqual({
          ...key,
          token: expect.not.stringMatching(key.token),
        });
        const restored = await restarted.request(
          owner,
          action('remove', fresh),
        );
        expect(restored).toMatchObject({
          revision: 3,
          cli: true,
          configured: false,
          authMethod: 'cli',
        });
        const ended = await restarted.request(
          owner,
          action('disconnect', restored),
        );
        expect(ended).toMatchObject({ ...initial, revision: 4 });
        for (const path of sentinels)
          expect(await readFile(path, 'utf8')).toBe('unchanged');
      },
    );
    it('never commits after cancellation, feed replacement or restart', async () => {
      const { send, session, open, a, b } = await launch();
      const pending = await send(action('begin', await send(read())));
      const cancelled = await send(action('cancel', pending));
      expect(cancelled).toMatchObject({ ...initial, revision: 0 });
      await expect(send(action('complete', pending))).rejects.toMatchObject({
        code: 'conflict',
      });
      const next = await send(action('begin', await send(read())));
      session.retire(owner);
      await expect(
        send(action('complete', next), 'main:2'),
      ).rejects.toMatchObject({ code: 'conflict' });
      session.close();
      const fresh = open();
      await expect(
        fresh.request(owner, action('complete', next)),
      ).rejects.toMatchObject({ code: 'conflict' });
      expect(await fresh.request(owner, read())).toMatchObject({
        ...initial,
        revision: 0,
      });
      for (const slot of [a, b]) expect(await readFile(slot, 'utf8')).toBe('');
    });
    it('rejects a duplicate commit, cancellation after commit and stale revisions', async () => {
      const { send } = await launch();
      const pending = await send(action('begin', await send(read())));
      const commit = action('complete', pending);
      const results = await Promise.allSettled([send(commit), send(commit)]);
      expect(results.map((r) => r.status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      await expect(send(action('cancel', pending))).rejects.toMatchObject({
        code: 'conflict',
      });
      const fresh = await send(read());
      expect(fresh).toMatchObject({ cli: true, revision: 1 });
      await expect(
        send({ ...action('disconnect', fresh), revision: 0 }),
      ).rejects.toMatchObject({ code: 'conflict' });
      expect(await send(read())).toMatchObject({ cli: true, revision: 1 });
    });
    it('isolates concurrent launches and refuses foreign leases', async () => {
      const [first, second] = await Promise.all([launch(), launch()]);
      const [left, right] = await Promise.all([
        first.send(read()),
        second.send(read()),
      ]);
      expect(left.token).not.toBe(right.token);
      await expect(
        second.send(action('configure', left)),
      ).rejects.toMatchObject({ code: 'conflict' });
      const saved = await first.send(action('configure', left));
      expect(saved).toMatchObject({
        configured: true,
        cli: false,
        authMethod: 'api_key',
        revision: 1,
      });
      expect(await first.send(action('remove', saved))).toMatchObject({
        ...initial,
        revision: 2,
      });
      expect(await second.send(read())).toMatchObject({
        ...initial,
        revision: 0,
      });
    });
    it('distinguishes missing installation from recoverable error and resets only through a sample', async () => {
      const { send } = await launch();
      const missing = await send(action('missing', await send(read())));
      expect(missing).toMatchObject({
        ...initial,
        installed: false,
        revision: 1,
      });
      await expect(send(action('begin', missing))).rejects.toMatchObject({
        code: 'conflict',
      });
      const failed = await send(action('error', await send(read())));
      expect(failed).toMatchObject({
        error: true,
        authenticated: false,
        authMethod: 'none',
        revision: 2,
      });
      const restored = await send(action('installed', await send(read())));
      expect(restored).toMatchObject({ ...initial, revision: 3 });
    });
    it('rejects unknown fields, aliases, invalid tokens, forged completions and provider substitution', async () => {
      const { send } = await launch();
      const state = await send(read());
      const begin = action('begin', state);
      for (const request of [
        null,
        {},
        read('cursor'),
        read('claude'),
        { ...read(), token: state.token },
        { ...read(), owner },
        { ...begin, action: 'sign-in' },
        { ...begin, extra: { value: 'invalid-sentinel' } },
        { ...begin, revision: -1 },
        { ...begin, revision: 1.5 },
        { ...begin, revision: 1000001 },
        { ...begin, token: '0'.repeat(33) },
        { ...begin, token: 'A'.repeat(32) },
      ]) {
        await expect(send(request)).rejects.toMatchObject({
          code: expect.stringMatching(/^(invalid_input|conflict)$/),
          message: expect.not.stringContaining('invalid-sentinel'),
        });
      }
      await expect(
        send(action('complete', await send(read()))),
      ).rejects.toMatchObject({ code: 'conflict' });
      const pending = await send(action('begin', await send(read())));
      await expect(
        send({ ...action('complete', pending), provider: 'codex' }),
      ).rejects.toMatchObject({ code: 'conflict' });
      expect(await send(read())).toMatchObject({ ...initial, revision: 0 });
      expect(await send(read('codex'))).toMatchObject({
        ...initial,
        revision: 0,
      });
    });
  },
);
