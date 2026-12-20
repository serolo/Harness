import { link, readFile, rename, writeFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import { offlineAgentProfile } from '../src/test/tauriOfflineAgents';
import { DevShellOfflineAgents } from '../src/main/tauri/devShellOfflineAgents';
import { inspectAgentSlots } from './tauri-workflow/agent-storage.mjs';
import {
  expectedSlots,
  instrumentWriter,
  phases,
} from './tauri-dev-shell-offline-agents-smoke.mjs';

const denied = vi.hoisted(() => {
  const reject = () =>
    vi.fn(() => {
      throw Error('Unexpected external effect');
    });
  return {
    provider: reject(),
    storage: reject(),
    opener: reject(),
    network: reject(),
    child: reject(),
  };
});
vi.mock('../src/main/harness/claude-code', () => ({
  ClaudeCodeHarness: denied.provider,
}));
vi.mock('../src/main/harness/codex', () => ({ CodexHarness: denied.provider }));
vi.mock('../src/main/integrations/secrets', () => ({
  SecretStore: denied.storage,
}));
vi.mock('electron', () => ({
  safeStorage: { decryptString: denied.storage, encryptString: denied.storage },
  shell: { openExternal: denied.opener },
}));
vi.mock('node:child_process', () => ({
  spawn: denied.child,
  spawnSync: denied.child,
  exec: denied.child,
  execSync: denied.child,
  execFile: denied.child,
  execFileSync: denied.child,
  fork: denied.child,
}));
vi.mock('execa', () => ({ execa: denied.child }));
vi.mock('node:https', () => ({ request: denied.network, get: denied.network }));
vi.mock('node:http', () => ({ request: denied.network, get: denied.network }));
vi.mock('node:net', () => ({
  connect: denied.network,
  createConnection: denied.network,
}));

describe('private Agents recovery proof', () => {
  it('pins every phase to an independent expected publication point', () => {
    expect(phases).toEqual([
      'lifecycle',
      'samples',
      'cancel',
      'switch',
      'close',
      'reload',
      'before',
      'partial',
      'after',
      'exhausted',
      'shutdown',
    ]);
    const grant = 'ba'.repeat(32);
    const slots = (phase: string) => expectedSlots(phase, grant);
    expect(() => slots('other')).toThrow();
    for (const phase of ['cancel', 'switch', 'close', 'shutdown'])
      expect(slots(phase)).toEqual({ a: '', b: '' });
    const first = slots('before').a;
    expect(JSON.parse(first.slice(1))).toMatchObject({
      launch: grant,
      sequence: 1,
      claude_code: { cli: true, configured: false },
      codex: { revision: 0 },
    });
    for (const phase of ['before', 'reload', 'exhausted'])
      expect(slots(phase)).toEqual({ a: first, b: '' });
    expect(slots('partial')).toEqual({ a: first, b: '?' });
    expect(slots('after').a).toBe(first);
    expect(JSON.parse(slots('after').b.slice(1))).toMatchObject({
      sequence: 2,
      claude_code: { cli: true, configured: true },
    });
    expect(JSON.parse(slots('samples').a.slice(1))).toMatchObject({
      sequence: 3,
      claude_code: { error: false, installed: true },
    });
    expect(JSON.parse(slots('samples').b.slice(1))).toMatchObject({
      sequence: 2,
      claude_code: { error: true },
    });
  });

  it('rejects missing and ambiguous writer anchors instead of silently skipping a crash point', () => {
    const anchors = [
      'this.active = request2;',
      'write(target.fd, "?");',
      'write(target.fd, "?" + body);',
      'if (contents(target) !== "!" + body)',
    ];
    const source = anchors.join('\n');
    const instrumented = instrumentWriter(source);
    for (const point of ['before', 'partial', 'after'])
      expect(instrumented).toContain("abort42('" + point + "')");
    for (const anchor of anchors) {
      expect(() => instrumentWriter(source.replace(anchor, ''))).toThrow();
      expect(() => instrumentWriter(source + anchor)).toThrow();
    }
  });
});

describe.runIf(process.platform === 'darwin' && process.arch === 'arm64')(
  'offline Agents isolation',
  () => {
    it('matches both pinned slots after the complete simulated lifecycle without any external effect', async () => {
      const { root, digest, marker, profile, a, b } =
        await offlineAgentProfile();
      const pins = JSON.parse(await readFile(marker, 'utf8')).offlineAgents;
      const session = new DevShellOfflineAgents(root, digest);
      vi.stubGlobal('fetch', denied.network);
      vi.stubGlobal('open', denied.opener);
      try {
        for (const guard of Object.values(denied)) {
          expect(guard).not.toHaveBeenCalled();
          expect(() => guard()).toThrow('Unexpected external effect');
          guard.mockClear();
        }
        const exercise = async (provider: string, actions: string[]) => {
          let state = await session.request('main:1', {
            action: 'read',
            provider,
          });
          for (const action of actions) {
            const { revision, token } = state;
            state = await session.request('main:1', {
              action,
              provider,
              revision,
              token,
            });
          }
          return state;
        };
        await exercise('claude_code', ['begin', 'cancel']);
        const empty = expectedSlots('cancel', digest);
        await inspectAgentSlots(profile, pins, empty);
        for (const provider of ['claude_code', 'codex'])
          await exercise(provider, ['begin', 'complete', 'configure']);
        for (const provider of ['claude_code', 'codex'])
          expect(
            await exercise(provider, ['remove', 'disconnect']),
          ).toMatchObject({
            revision: 4,
            authenticated: false,
            cli: false,
            configured: false,
          });
        const expected = expectedSlots('lifecycle', digest);
        await inspectAgentSlots(profile, pins, expected);
        for (const guard of Object.values(denied))
          expect(guard).not.toHaveBeenCalled();
        const verify = () => inspectAgentSlots(profile, pins, expected);
        await expect(
          inspectAgentSlots(
            profile,
            pins,
            expectedSlots('lifecycle', 'b'.repeat(64)),
          ),
        ).rejects.toThrow();
        await writeFile(a, expected.b);
        await expect(verify()).rejects.toThrow();
        await writeFile(a, expected.a);
        await link(b, b + '-link');
        await expect(verify()).rejects.toThrow();
        await rename(b, b + '-old');
        await writeFile(b, expected.b, { mode: 0o600 });
        await expect(verify()).rejects.toThrow();
      } finally {
        session.close();
        vi.unstubAllGlobals();
      }
    });
  },
);
