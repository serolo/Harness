import { link, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sql } from 'kysely';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { offlineEnvironmentProfile } from '../src/test/tauriOfflineEnvironment';
import { DevShellOfflineEnvironment } from '../src/main/tauri/devShellOfflineEnvironment';
import { DevShellSettings } from '../src/main/tauri/devShellSettings';
import { openDbAtPath } from '../src/main/db/openAtPath';
import {
  DevShellPtyRegistry,
  type DevShellNativePty,
} from '../src/main/tauri/devShellPty';
import { openOrdinaryChat } from '../src/main/tauri/devShellOrdinaryChat';
import { inspectEnvironmentSlots } from './tauri-workflow/environment-storage.mjs';
import {
  expectedSlots,
  instrumentWriter,
  phases,
} from './tauri-dev-shell-offline-environment-smoke.mjs';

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
    mcp: reject(),
  };
});
vi.mock('../src/main/harness/claude-code', () => ({
  ClaudeCodeHarness: denied.provider,
}));
vi.mock('../src/main/harness/codex', () => ({
  CodexHarness: denied.provider,
  prepareCodexMcpConfig: denied.mcp,
}));
vi.mock('../src/main/harness/turnPreparation', () => ({
  TurnPreparationService: denied.mcp,
}));
vi.mock('../src/main/integrations/secrets', () => ({
  SecretStore: denied.storage,
}));
vi.mock('electron', () => ({
  safeStorage: { encryptString: denied.storage, decryptString: denied.storage },
  shell: { openExternal: denied.opener, openPath: denied.opener },
}));
vi.mock('node:child_process', () => ({
  spawn: denied.child,
  spawnSync: denied.child,
  fork: denied.child,
  exec: denied.child,
  execSync: denied.child,
  execFile: denied.child,
  execFileSync: denied.child,
}));
vi.mock('execa', () => ({ execa: denied.child }));
vi.mock('node:https', () => ({ request: denied.network, get: denied.network }));
vi.mock('node:http', () => ({ request: denied.network, get: denied.network }));
vi.mock('node:net', () => ({
  connect: denied.network,
  createConnection: denied.network,
}));

describe('private Environment crash driver', () => {
  it('distinguishes empty, partially written, staged, published and reset records at every checkpoint', () => {
    expect(phases).toEqual([
      'lifecycle',
      'keyboard',
      'dirty',
      'cancel',
      'pending',
      'held-reload',
      'held-cancel',
      'reset',
      'first',
      'before',
      'partial',
      'overwrite',
      'staged',
      'after',
      'reset-staged',
      'reset-after',
      'reload',
      'exhausted',
      'shutdown',
    ]);
    const launch = 'ab'.repeat(32);
    const slots = (phase: string) => expectedSlots(phase, launch);
    expect(() => slots('other')).toThrow();
    for (const phase of [
      'dirty',
      'cancel',
      'pending',
      'held-reload',
      'held-cancel',
      'shutdown',
    ])
      expect(slots(phase)).toStrictEqual({ a: '', b: '' });
    expect(slots('first')).toStrictEqual({ a: '?', b: '' });
    const { a, b } = slots('after');
    const reset = slots('reset').b;
    for (const [raw, revision, env] of [
      [a, 1, [[1, 1]]],
      [b, 2, [[1, 2]]],
      [reset, 2, []],
    ] as const) {
      expect(raw[0]).toBe('!');
      expect(JSON.parse(raw.slice(1))).toStrictEqual({
        version: 1,
        launch,
        revision,
        env,
        mcp: [],
        checksum: expect.stringMatching(/^[a-f0-9]{64}$/),
      });
    }
    for (const phase of ['keyboard', 'before', 'exhausted'])
      expect(slots(phase)).toStrictEqual({ a, b: '' });
    expect(slots('partial')).toStrictEqual({ a, b: '?' + b.slice(1, 17) });
    const torn = slots('overwrite');
    expect(torn.b).toBe(b);
    expect(
      torn.a.startsWith(
        '?' +
          reset
            .slice(1, reset.indexOf('"checksum"'))
            .replace('"revision":2', '"revision":3'),
      ),
    ).toBe(true);
    expect(torn.a.slice(-64)).toBe(a.slice(-64));
    expect(torn.a.length).toBe(a.length);
    expect(slots('staged')).toStrictEqual({ a, b: '?' + b.slice(1) });
    expect(slots('reset-staged')).toStrictEqual({ a, b: '?' + reset.slice(1) });
    expect(slots('reset-after')).toStrictEqual({ a, b: reset });
    expect(slots('reload')).toStrictEqual({ a, b });
  });

  it('fails on missing or ambiguous writer hooks and keeps simulated process loss on the intended side of publication', () => {
    const anchors = [
      'writeEnvironment(target.fd, "?");',
      'writeEnvironment(target.fd, "?" + body);',
      'writeEnvironment(target.fd, "!");',
      'this.active = environmentRequest;',
      'if (environmentContents(target) !== "!" + body)',
    ];
    const source = anchors.join('\n');
    const patched = instrumentWriter(source);
    for (const anchor of anchors) {
      expect(() => instrumentWriter(source.replace(anchor, ''))).toThrow();
      expect(() => instrumentWriter(source + anchor)).toThrow();
    }
    const publication = patched.indexOf(anchors[2]);
    for (const phase of [
      'before',
      'first',
      'partial',
      'overwrite',
      'staged',
      'reset-staged',
    ])
      expect(patched.slice(0, publication)).toContain(
        "exit43('" + phase + "')",
      );
    for (const phase of ['after', 'reset-after', 'reload'])
      expect(patched.slice(publication)).toContain("exit43('" + phase + "')");
  });
});

describe.runIf(process.platform === 'darwin' && process.arch === 'arm64')(
  'Environment smoke isolation',
  () => {
    it('keeps both effective scopes, provenance, child options and offline chat isolated while samples are committed', async () => {
      const { root, profile, pins, digest, a, b } =
        await offlineEnvironmentProfile();
      const workspaceId = 'dev-workspace';
      const cwd = join(root, 'development');
      const slots = ['user-a', 'user-b', 'local-a', 'local-b'].map((name) =>
        join(profile, '.tauri-settings-' + name),
      );
      for (const path of slots)
        await writeFile(path, '', { mode: 0o600, flag: 'wx' });
      const database = openDbAtPath(join(profile, 'app.db'));
      onTestFinished(() => database.destroy());
      await sql`INSERT INTO projects (id,name,origin_url,default_branch,repo_path,created_at,directory_name)
      VALUES ('dev-project','Tauri Development','https://invalid.example/dev-shell.git','main',${join(root, 'repository')},100,'tauri-development')`.execute(
        database,
      );
      await sql`INSERT INTO workspaces (id,project_id,name,branch,base_branch,worktree_path,status,source_kind,source_ref,harness,created_at,is_pinned)
      VALUES ('dev-workspace','dev-project','Development','feature/tauri-dev-shell','main',${cwd},'idle','branch','feature/tauri-dev-shell','codex',200,1)`.execute(
        database,
      );
      const emitChanged = vi.fn();
      const settings = await DevShellSettings.open({
        runtimeProfileRoot: profile,
        database,
        emitChanged,
      });
      onTestFinished(() => settings.close());
      const scopes = () =>
        Promise.all([
          settings.invoke('settings:getEffective', null, 'main'),
          settings.invoke(
            'settings:getProject',
            { projectId: 'dev-project' },
            'main',
          ),
          settings.invoke('settings:getProvenance', null, 'main'),
        ]);
      const session = new DevShellOfflineEnvironment(root, digest);
      onTestFinished(() => session.close());
      vi.stubEnv('SAMPLE', 'host-canary');
      vi.stubGlobal('fetch', denied.network);
      vi.stubGlobal('open', denied.opener);
      onTestFinished(() => {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
      });
      for (const guard of Object.values(denied)) {
        expect(guard).not.toHaveBeenCalled();
        expect(() => guard()).toThrow('Unexpected external effect');
        guard.mockClear();
      }

      // Abort at the PTY adapter, after capturing the actual shell launch options.
      const spawn = vi.fn<DevShellNativePty['spawn']>(() => {
        throw Error('observed');
      });
      const ptys = new DevShellPtyRegistry(new Map([[workspaceId, cwd]]), {
        spawn,
      });
      const terminal = () => {
        expect(() =>
          ptys.open(
            'main',
            { workspaceId },
            { started: vi.fn(), data: vi.fn(), end: vi.fn(), error: vi.fn() },
          ),
        ).toThrow('observed');
        return structuredClone(spawn.mock.calls.at(-1));
      };
      const before = await scopes();
      expect(before[0]).toMatchObject({ env: {}, mcp: [] });
      expect(before[1]).toMatchObject({ settings: { env: {}, mcp: [] } });
      const envelope = terminal();
      expect(envelope?.[2].env).toStrictEqual({
        PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
        LANG: 'en_US.UTF-8',
        LC_ALL: 'en_US.UTF-8',
        TERM: 'xterm-256color',
      });
      const send = (request: unknown) => session.request('main:1', request);
      let state = await send({ action: 'read' });
      expect(state).toMatchObject({ revision: 0, env: [], mcp: [] });
      async function change(patch: object, action = 'commit') {
        const proposal = await send({
          action: 'prepare',
          revision: state.revision,
          token: state.token,
          ...patch,
        });
        state = await send({
          action,
          revision: proposal.revision,
          token: proposal.token,
        });
      }
      await change({ env: [[1, 1]] }, 'cancel');
      await inspectEnvironmentSlots(
        profile,
        pins,
        expectedSlots('cancel', digest),
      );
      await change({ env: [[1, 1]] });
      await change({ env: [[1, 2]] });
      await change({
        mcp: [
          {
            server: 1,
            args: [1, 2],
            env: [
              [1, 1],
              [2, 1],
            ],
          },
        ],
      });
      expect(await scopes()).toStrictEqual(before);
      expect(terminal()).toStrictEqual(envelope);
      expect(spawn).toHaveBeenCalledTimes(2);
      expect(process.env.SAMPLE).toBe('host-canary');

      const chat = await openOrdinaryChat(
        database,
        {
          withFixtureWorkspace<T>(
            id: string,
            run: (path: string, verify: () => Promise<void>) => Promise<T>,
          ) {
            expect(id).toBe(workspaceId);
            return run(cwd, async () => {});
          },
        },
        vi.fn(),
        1,
      );
      const tabs = await chat.read(workspaceId, true);
      if (!Array.isArray(tabs)) throw Error('Missing chat');
      await chat.read(workspaceId, false);
      const frames = vi.fn();
      vi.useFakeTimers();
      try {
        const done = chat.start(
          'main',
          '00000000-0000-4000-8000-000000000001',
          {
            workspaceId,
            contextId: tabs[0].id,
            prompt: 'offline sample',
            sessionId: null,
            attachments: [],
          },
          new AbortController().signal,
          frames,
        );
        await vi.advanceTimersByTimeAsync(10000);
        await done;
      } finally {
        vi.useRealTimers();
      }
      expect(frames.mock.calls.map(([frame]) => frame)).toStrictEqual([
        {
          kind: 'started',
          mode: 'default',
          sessionId: '',
          turnId: expect.any(String),
        },
        ...['Development ', 'offline ', 'reply ', 'ready.'].map((delta) => ({
          kind: 'event',
          event: { kind: 'text', delta },
        })),
        { kind: 'event', event: { kind: 'turn_end' } },
      ]);
      await change({ mcp: [{ server: 2, args: [3, 2], env: [[1, 1]] }] });
      await change({ env: [] });
      await change({ mcp: [] });
      const expected = expectedSlots('lifecycle', digest);
      const inspect = () => inspectEnvironmentSlots(profile, pins, expected);
      await inspect();
      expect(await scopes()).toStrictEqual(before);
      expect(emitChanged).not.toHaveBeenCalled();
      for (const slot of [
        ...slots,
        join(profile, '.tauri-agents-a'),
        join(profile, '.tauri-agents-b'),
      ])
        expect(await readFile(slot, 'utf8')).toBe('');
      for (const guard of Object.values(denied))
        expect(guard).not.toHaveBeenCalled();
      session.close();

      // A final empty state alone cannot establish the required lifecycle.
      await expect(
        inspectEnvironmentSlots(
          profile,
          pins,
          expectedSlots('lifecycle', 'b'.repeat(64)),
        ),
      ).rejects.toThrow();
      await writeFile(a, expected.b);
      await expect(inspect()).rejects.toThrow();
      await writeFile(a, expected.a);
      await link(b, b + '-link');
      await expect(inspect()).rejects.toThrow();
      await rename(b, b + '-original');
      await writeFile(b, expected.b, { mode: 0o600, flag: 'wx' });
      await expect(inspect()).rejects.toThrow();
    });
  },
);
