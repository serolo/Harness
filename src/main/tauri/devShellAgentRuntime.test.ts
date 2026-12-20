import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  agentProviderOptions,
  createAgentSession,
  hasUnmanagedAgentProfile,
  isAgentPreferenceAbsent,
  parseAgentStatus,
  type AgentProvider,
} from '../../../scripts/tauri-dev-shell-agent-runtime.mjs';

type ProviderRuntime = Parameters<typeof createAgentSession>[0];
type CommandResult = Awaited<ReturnType<ProviderRuntime['run']>>;

const roots: string[] = [];
const result = (code: number, stdout = '', stderr = ''): CommandResult => ({
  code,
  stdout,
  stderr,
});
const status = (
  provider: AgentProvider,
  connected: boolean,
  root: string,
): CommandResult =>
  provider === 'claude'
    ? result(
        connected ? 0 : 1,
        JSON.stringify({
          loggedIn: connected,
          authMethod: connected ? 'claude.ai' : 'none',
          configDirectory: join(root, 'claude'),
          privateValue: 'secret-canary',
        }),
      )
    : result(
        connected ? 0 : 1,
        '',
        connected ? 'Logged in using ChatGPT' : 'Not logged in',
      );

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'harness-agent-connection-test-'));
  roots.push(root);
  await chmod(root, 0o700);
  const codex = join(root, 'codex');
  await mkdir(codex, { mode: 0o700 });
  const connected = { claude: false, codex: false };
  const attempts = new Set<AgentProvider>();
  const login = vi.fn(
    async (provider: AgentProvider, _signal?: AbortSignal) => {
      if (provider === 'codex') {
        await writeFile(join(codex, 'auth.json'), 'secret-canary', {
          mode: 0o600,
        });
      }
      connected[provider] = true;
      return result(0, 'secret-canary');
    },
  );
  const run = vi.fn<ProviderRuntime['run']>(
    async (provider, operation, signal) => {
      switch (operation) {
        case 'version':
          return result(
            0,
            provider === 'claude'
              ? '2.1.318 (Claude Code)\n'
              : 'codex-cli 0.150.0\n',
          );
        case 'status':
          return status(provider, connected[provider], root);
        case 'login':
          return login(provider, signal);
        case 'logout':
          connected[provider] = false;
          if (provider === 'codex')
            await rm(join(codex, 'auth.json'), { force: true });
          return result(0, 'secret-canary');
      }
    },
  );
  const runtime: ProviderRuntime = {
    root,
    uid: process.getuid!(),
    binaries: { claude: '/fixture/claude', codex: '/fixture/codex' },
    run,
    attempted: async (provider) => attempts.has(provider),
    markAttempt: async (provider) => {
      attempts.add(provider);
    },
  };
  return { root, connected, attempts, login, run, runtime };
}

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe('disposable agent provider session', () => {
  it('uses the attested macOS home for Claude and isolates each provider config', () => {
    const root = '/private/fixture';
    expect(agentProviderOptions(root, 'claude')).toEqual({
      cwd: join(root, 'work'),
      env: {
        HOME: '/Users/harness-credential-proof',
        TMPDIR: join(root, 'temp'),
        PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
        LANG: 'C',
        CLAUDE_CONFIG_DIR: join(root, 'claude'),
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      },
    });
    expect(agentProviderOptions(root, 'codex').env).toMatchObject({
      HOME: join(root, 'codex-home'),
      CODEX_HOME: join(root, 'codex'),
    });
  });

  it('refuses managed and ambiguous host policy before granting CLI authority', () => {
    const empty = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
      '<plist version="1.0">',
      '<dict/>',
      '</plist>',
    ].join('\n');
    const unmanaged = result(0, 'Enrolled via DEP: No\nMDM enrollment: No');
    expect(hasUnmanagedAgentProfile(unmanaged, result(0, empty))).toBe(true);
    expect(
      hasUnmanagedAgentProfile(
        result(0, 'Enrolled via DEP: Yes\nMDM enrollment: No'),
        result(0, empty),
      ),
    ).toBe(false);
    expect(
      hasUnmanagedAgentProfile(
        unmanaged,
        result(0, empty.replace('<dict/>', '<dict><key>managed</key></dict>')),
      ),
    ).toBe(false);
    expect(hasUnmanagedAgentProfile(unmanaged, result(1))).toBe(false);
    const domain = 'com.openai.codex';
    const policy = 'requirements_toml_base64';
    expect(
      isAgentPreferenceAbsent(
        result(
          1,
          '',
          `The domain/default pair of (${domain}, ${policy}) does not exist`,
        ),
        domain,
        policy,
      ),
    ).toBe(true);
    expect(
      isAgentPreferenceAbsent(result(0, 'Type is string'), domain, policy),
    ).toBe(false);
    expect(
      isAgentPreferenceAbsent(
        result(1, '', 'Unable to read preferences'),
        domain,
        policy,
      ),
    ).toBe(false);
  });

  it('derives status from the private profile after reload without replaying login', async () => {
    const { runtime, login, attempts } = await fixture();
    const session = createAgentSession(runtime);
    expect(
      (await session.list()).map((entry) => entry.detect.authenticated),
    ).toEqual([false, false]);
    const signal = new AbortController().signal;
    await expect(session.connect('claude', signal)).resolves.toBe(true);
    await expect(session.connect('codex', signal)).resolves.toBe(true);
    expect([...attempts]).toEqual(['claude', 'codex']);

    const replacement = createAgentSession(runtime);
    const restored = await replacement.list();
    expect(restored.map((entry) => entry.detect.authenticated)).toEqual([
      true,
      true,
    ]);
    expect(JSON.stringify(restored)).not.toContain('secret-canary');
    expect(login).toHaveBeenCalledTimes(2);
    await replacement.disconnect('claude');
    expect(
      (await replacement.list()).map((entry) => entry.detect.authenticated),
    ).toEqual([false, true]);
  });

  it('serializes a pending attempt and removes credentials written before cancellation', async () => {
    const { runtime, connected, attempts, login, run } = await fixture();
    login.mockImplementation(
      (provider, signal) =>
        new Promise((_resolve, reject) => {
          connected[provider] = true;
          signal?.addEventListener(
            'abort',
            () => reject(new Error('secret-canary')),
            { once: true },
          );
        }),
    );
    const session = createAgentSession(runtime);
    const controller = new AbortController();
    const pending = session.connect('claude', controller.signal);
    const rejected = expect(pending).rejects.toThrow(
      'Disposable agent sign-in unavailable',
    );
    await vi.waitFor(() => expect(login).toHaveBeenCalledTimes(1));
    expect(attempts.has('claude')).toBe(true);
    await expect(
      session.connect('codex', new AbortController().signal),
    ).rejects.toMatchObject({ category: 'busy' });
    controller.abort();
    await rejected;
    expect(connected).toEqual({ claude: false, codex: false });
    expect(run).toHaveBeenCalledWith('claude', 'logout');
    expect(login).toHaveBeenCalledTimes(1);
  });

  it('does not trust provider exit alone or a status from an unrelated credential store', async () => {
    const { runtime, root, login } = await fixture();
    login.mockResolvedValue(result(0, 'secret-canary'));
    await expect(
      createAgentSession(runtime).connect(
        'claude',
        new AbortController().signal,
      ),
    ).resolves.toBe(false);
    expect(() =>
      parseAgentStatus(
        'claude',
        status('claude', true, '/different'),
        join(root, 'claude'),
      ),
    ).toThrow('Disposable agent sign-in unavailable');
    expect(() =>
      parseAgentStatus(
        'codex',
        result(0, 'secret-canary', 'Logged in using ChatGPT'),
        join(root, 'codex'),
      ),
    ).toThrow('Disposable agent sign-in unavailable');
  });
});
