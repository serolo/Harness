import { spawn, type SpawnOptions } from 'node:child_process';
import { EventEmitter } from 'node:events';
import * as files from 'node:fs/promises';
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { LATEST_SCHEMA_VERSION } from '../src/main/db/migrations';
import {
  offlineAgentPins,
  offlineEnvironmentPins,
  offlineIntegrationsPins,
} from './tauri-dev-shell-workspace-review.mjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  acknowledgeProcessObservationBarriers,
  assertNoLiveLedgerProcesses,
  assertObservedProcessCoverage,
  assertOwnedProcessTreeExited,
  assertNoRuntimeResidue,
  assertNoSessionProcesses,
  assertOwnedSessionRoot,
  cleanupDevShellProcesses,
  createDevShellEnvironment,
  createModeFixture,
  createOwnedProcessTracker,
  DevShellLaunchError,
  devShellFixturePaths,
  diffLaunchEnvironment,
  encodeGithubFixtureEnvironment,
  fixtureWorkspacePrNumber,
  installResumeSignalHandlers,
  ORDINARY_REGISTRATION_ENV,
  ordinaryRegistrationSeal,
  parseDevShellArgs,
  prepareDevShellLaunch,
  prepareGithubFixture,
  resolveImportedDevProfile,
  resolveGithubCliExecutable,
  runDevShell,
  scrubGithubEnvironment,
  observeOwnedProcessTree,
  observeResumeProcesses,
  terminateProcessGroup,
  validateGithubCoordinates,
  waitForOwnedProcessTreeExit,
} from './tauri-dev-shell.mjs';
import {
  nativeHostTarget,
  stageDevShellRuntime,
} from './tauri-dev-shell-stage.mjs';

// Run the real bundled chat seeder with the disposable test Electron ABI.
// Only the explicit test binary gets ELECTRON_RUN_AS_NODE.
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<{ spawn: typeof spawn }>();
  return {
    ...actual,
    spawn: (file: string, args: string[], options: SpawnOptions) =>
      file === 'fixture-electron-node'
        ? actual.spawn(process.execPath, args, {
            ...options,
            env: { ...options.env, ELECTRON_RUN_AS_NODE: '1' },
          })
        : actual.spawn(file, args, options),
  };
});

vi.mock('./tauri-dev-shell-stage.mjs', async (importOriginal) => {
  const stage = await importOriginal<{
    nativeHostTarget: typeof nativeHostTarget;
  }>();
  return {
    ...stage,
    nativeHostTarget: vi.fn(stage.nativeHostTarget),
    stageDevShellRuntime: vi.fn(),
  };
});

// Keep a configurable module boundary for the fail-before-packaging check.
vi.mock('node:fs/promises', async (importOriginal) => ({
  ...(await importOriginal<typeof files>()),
}));

const temporaryRoots: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(
    temporaryRoots
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true })),
  );
});

function missingProcessError(): NodeJS.ErrnoException {
  return Object.assign(new Error('missing'), { code: 'ESRCH' });
}

describe('Tauri development-shell launcher boundary', () => {
  const interruptedScan = (signal: string) =>
    new DevShellLaunchError('cleanup', 'process-scan-failed', {
      cause: { signal },
    });

  it('keeps normal Resume process observations single-shot', async () => {
    const tracker = createOwnedProcessTracker(100);
    const observe = vi.fn().mockResolvedValue(2);
    await observeResumeProcesses(tracker, observe);
    expect(observe.mock.calls).toEqual([[tracker]]);
  });

  it.each(['SIGINT', 'SIGHUP', 'SIGTERM'])(
    'retries the interrupted Resume process scan once on %s with the same tracker',
    async (signal) => {
      const tracker = createOwnedProcessTracker(100);
      const observe = vi
        .fn()
        .mockRejectedValueOnce(interruptedScan(signal))
        .mockResolvedValueOnce(2);
      await observeResumeProcesses(tracker, observe);
      expect(observe).toHaveBeenCalledTimes(2);
      for (const [owner] of observe.mock.calls) expect(owner).toBe(tracker);
    },
  );

  it('propagates a second interrupted Resume scan without attempting a third', async () => {
    const second = interruptedScan('SIGHUP');
    const observe = vi
      .fn()
      .mockRejectedValueOnce(interruptedScan('SIGINT'))
      .mockRejectedValueOnce(second);
    await expect(
      observeResumeProcesses(createOwnedProcessTracker(100), observe),
    ).rejects.toBe(second);
    expect(observe).toHaveBeenCalledTimes(2);
  });

  it('never retries other Resume process errors or trusts lookalike exceptions', async () => {
    const options = { cause: { signal: 'SIGINT' } };
    for (const failure of [
      interruptedScan('SIGKILL'),
      new DevShellLaunchError('cleanup', 'process-scan-failed'),
      new DevShellLaunchError('cleanup', 'process-tracker-invalid', options),
      new DevShellLaunchError('launch', 'process-scan-failed', options),
      { stage: 'cleanup', category: 'process-scan-failed', ...options },
    ]) {
      const observe = vi.fn().mockRejectedValue(failure);
      await expect(
        observeResumeProcesses(createOwnedProcessTracker(100), observe),
      ).rejects.toBe(failure);
      expect(observe).toHaveBeenCalledTimes(1);
    }
  });

  it.each(['SIGINT', 'SIGHUP', 'SIGTERM'])(
    'drains Resume once after %s and retains signal handlers through cleanup',
    (first) => {
      const signals = new EventEmitter();
      const shutdown = vi.fn();
      const unrelated = vi.fn();
      signals.on('SIGINT', unrelated);
      const dispose = installResumeSignalHandlers(shutdown, signals);
      signals.emit(first);
      expect(shutdown.mock.calls).toEqual([[first]]);
      for (const signal of ['SIGINT', 'SIGHUP', 'SIGTERM']) {
        expect(signals.listenerCount(signal)).toBe(signal === 'SIGINT' ? 2 : 1);
        signals.emit(signal);
        signals.emit(signal);
      }
      expect(shutdown).toHaveBeenCalledTimes(1);
      dispose();
      expect(signals.listeners('SIGINT')).toEqual([unrelated]);
      expect(signals.listenerCount('SIGHUP')).toBe(0);
      expect(signals.listenerCount('SIGTERM')).toBe(0);
    },
  );

  it.each([
    '--fixture-chat',
    '--fixture-chat-edit',
    '--fixture-chat-actions',
    '--fixture-chat-stream',
    '--fixture-chat-resume',
    '--fixture-chat-fork-stream',
    '--fixture-diff',
  ])(
    'removes the private %s session if fixture setup fails before spawn',
    async (flag) => {
      vi.mocked(nativeHostTarget).mockReturnValue('aarch64-apple-darwin');
      const admission = await prepareDevShellLaunch([flag]);
      vi.spyOn(files, 'chmod').mockImplementationOnce(async (path) => {
        temporaryRoots.push(assertOwnedSessionRoot(String(path)));
        throw new Error('fixture setup failed');
      });
      try {
        await expect(runDevShell(admission)).rejects.toThrow(
          'fixture setup failed',
        );
        expect(stageDevShellRuntime).toHaveBeenCalled();
        expect(temporaryRoots).toHaveLength(1);
        await expect(files.lstat(temporaryRoots[0]!)).rejects.toMatchObject({
          code: 'ENOENT',
        });
      } finally {
        vi.mocked(nativeHostTarget).mockReset();
      }
    },
  );

  it('forwards only host essentials to offline review and strips injected provider, Git, Vite and CLI overrides', () => {
    const host = {
      PATH: '/usr/bin:/bin',
      HOME: '/tmp/fake-home',
      TMPDIR: '/tmp',
      CARGO_HOME: '/tmp/cargo',
      RUSTUP_HOME: '/tmp/rustup',
      LANG: 'en_CA.UTF-8',
      LC_ALL: 'C',
      USER: 'fixture',
      LOGNAME: 'fixture',
    };
    const source = {
      ...host,
      CARGO_NET_OFFLINE: 'false',
      ...Object.fromEntries(
        [
          'OPENAI_API_KEY',
          'ANTHROPIC_API_KEY',
          'GH_TOKEN',
          'SSH_AUTH_SOCK',
          'GIT_CONFIG_GLOBAL',
          'GIT_DIR',
          'GIT_WORK_TREE',
          'GIT_ASKPASS',
          'VITE_REVIEW_TARGET',
          'VITE_PROVIDER_KEY',
          'VITE_API_URL',
          'NODE_OPTIONS',
          'DYLD_INSERT_LIBRARIES',
          'RUSTC_WRAPPER',
          'TAURI_CONFIG',
          'HARNESS_TAURI_DEV_SHELL_DIFF_SMOKE',
          'HARNESS_TAURI_DEV_SHELL_GIT_WORKBENCH_SMOKE',
          'HARNESS_TAURI_DEV_SHELL_FIXTURE_GIT_WORKBENCH',
          'HARNESS_TAURI_DEV_SHELL_FIXTURE_DIFF',
          'UNKNOWN',
        ].map((key) => [key, 'discard-canary']),
      ),
    };
    expect(diffLaunchEnvironment(source)).toStrictEqual({
      ...host,
      CARGO_NET_OFFLINE: 'true',
    });
    expect(
      diffLaunchEnvironment(Object.assign(Object.create(host), { PATH: 123 })),
    ).toStrictEqual({ CARGO_NET_OFFLINE: 'true' });
    expect(source.CARGO_NET_OFFLINE).toBe('false');
  });

  it('admits only a standalone arm64 diff session, never an inherited grant', async () => {
    vi.mocked(nativeHostTarget).mockReturnValue('aarch64-apple-darwin');
    try {
      vi.mocked(stageDevShellRuntime).mockClear();
      const flag = '--fixture-diff';
      const args = await prepareDevShellLaunch([flag]);
      expect(args).toStrictEqual({
        fixtureDiff: true,
        smoke: false,
        target: nativeHostTarget(),
      });
      const key = 'HARNESS_TAURI_DEV_SHELL_FIXTURE_DIFF';
      expect(
        createDevShellEnvironment({
          sessionRoot: '/private/fixture',
          environment: { [key]: '1' },
          smoke: false,
        }),
      ).not.toHaveProperty(key);
      for (const extra of [
        flag,
        '--fixture-chat',
        '--fixture-chat-fork-stream',
        '--fixture-knowledge',
        '--profile',
        '--project-registration',
        '--agent-sign-in',
        '--smoke',
        '--repo',
        '/private/foreign',
      ]) {
        expect(() => parseDevShellArgs([flag, extra])).toThrow();
        expect(() => parseDevShellArgs([extra, flag])).toThrow();
      }
      for (const extra of [
        { fixtureDiff: 1 },
        { fixtureChat: true },
        { fixtureKnowledge: true },
        { projectRegistration: true },
        { profileMode: 'imported-read-only' },
        { agentSignIn: true },
        { repositoryRoot: '/private/foreign' },
      ]) {
        await expect(runDevShell({ ...args, ...extra })).rejects.toThrow();
      }
      expect(stageDevShellRuntime).not.toHaveBeenCalled();
      vi.mocked(nativeHostTarget).mockReturnValue('x86_64-apple-darwin');
      expect(() => parseDevShellArgs([flag])).toThrow();
    } finally {
      vi.mocked(nativeHostTarget).mockReset();
      vi.clearAllMocks();
    }
  });

  it('admits only a standalone arm64 Git workbench, never an inherited grant', async () => {
    vi.mocked(nativeHostTarget).mockReturnValue('aarch64-apple-darwin');
    try {
      vi.mocked(stageDevShellRuntime).mockClear();
      const flag = '--fixture-git-workbench';
      const args = await prepareDevShellLaunch([flag]);
      expect(args).toStrictEqual({
        fixtureGitWorkbench: true,
        smoke: false,
        target: nativeHostTarget(),
      });
      const key = 'HARNESS_TAURI_DEV_SHELL_FIXTURE_GIT_WORKBENCH';
      expect(
        createDevShellEnvironment({
          sessionRoot: '/private/fixture',
          environment: { [key]: '1' },
          smoke: false,
        }),
      ).not.toHaveProperty(key);
      for (const extra of [
        flag,
        '--fixture-diff',
        '--fixture-chat',
        '--fixture-chat-fork-stream',
        '--fixture-knowledge',
        '--profile',
        '--project-registration',
        '--agent-sign-in',
        '--smoke',
        '--repo',
        '/private/foreign',
      ]) {
        expect(() => parseDevShellArgs([flag, extra])).toThrow();
        expect(() => parseDevShellArgs([extra, flag])).toThrow();
      }
      for (const extra of [
        { fixtureGitWorkbench: 1 },
        { fixtureDiff: true },
        { fixtureChat: true },
        { fixtureKnowledge: true },
        { projectRegistration: true },
        { profileMode: 'imported-read-only' },
        { agentSignIn: true },
        { repositoryRoot: '/private/foreign' },
      ]) {
        await expect(runDevShell({ ...args, ...extra })).rejects.toThrow();
      }
      const smoke = 'HARNESS_TAURI_DEV_SHELL_GIT_WORKBENCH_SMOKE';
      expect(
        createDevShellEnvironment({
          sessionRoot: '/private/fixture',
          environment: { [smoke]: 'workflow' },
          smoke: false,
        }),
      ).not.toHaveProperty(smoke);
      await expect(
        runDevShell(args, { gitWorkbenchSmoke: 'workflow' }),
      ).rejects.toThrow();
      await expect(
        runDevShell({ ...args, smoke: true }, { gitWorkbenchSmoke: 'invalid' }),
      ).rejects.toThrow();
      await expect(
        runDevShell({ ...args, smoke: true }, { diffSmoke: 'workflow' }),
      ).rejects.toThrow();
      for (const env of [key, smoke, 'HARNESS_TAURI_DEV_SHELL_FIXTURE_DIFF']) {
        vi.stubEnv(env, 'forged');
        try {
          await expect(runDevShell(args)).rejects.toThrow();
        } finally {
          vi.unstubAllEnvs();
        }
      }
      expect(stageDevShellRuntime).not.toHaveBeenCalled();
      vi.mocked(nativeHostTarget).mockReturnValue('x86_64-apple-darwin');
      expect(() => parseDevShellArgs([flag])).toThrow();
    } finally {
      vi.mocked(nativeHostTarget).mockReset();
      vi.clearAllMocks();
    }
  });

  it('admits only standalone arm64 Git staging and rejects forged launch authority before packaging', async () => {
    vi.mocked(nativeHostTarget).mockReturnValue('aarch64-apple-darwin');
    try {
      vi.mocked(stageDevShellRuntime).mockClear();
      const flag = '--fixture-git-staging';
      const args = await prepareDevShellLaunch([flag]);
      expect(args).toStrictEqual({
        fixtureGitStaging: true,
        smoke: false,
        target: nativeHostTarget(),
      });
      for (const extra of [
        flag,
        '--fixture-diff',
        '--fixture-git-workbench',
        '--fixture-chat',
        '--fixture-runs',
        '--fixture-knowledge',
        '--profile',
        '--project-registration',
        '--agent-sign-in',
        '--smoke',
        '--repo',
        '/private/foreign',
      ]) {
        expect(() => parseDevShellArgs([flag, extra])).toThrow();
        expect(() => parseDevShellArgs([extra, flag])).toThrow();
      }
      for (const extra of [
        { fixtureGitStaging: 1 },
        { fixtureDiff: true },
        { fixtureGitWorkbench: true },
        { fixtureChat: true },
        { projectRegistration: true },
        { profileMode: 'imported-read-only' },
        { repositoryRoot: '/private/foreign' },
        { worktreeRoot: '/private/foreign' },
        { controlRoot: '/private/foreign' },
      ]) {
        await expect(runDevShell({ ...args, ...extra })).rejects.toThrow();
      }
      for (const gitStagingSmoke of [
        'workflow',
        'before',
        'prepared',
        'after',
        'replace-before',
        'replace-after',
      ]) {
        await expect(runDevShell(args, { gitStagingSmoke })).rejects.toThrow();
      }
      for (const forged of [
        { gitStagingSmoke: 'invalid' },
        { gitWorkbenchSmoke: 'workflow' },
        { diffSmoke: 'workflow' },
      ]) {
        await expect(
          runDevShell({ ...args, smoke: true }, forged),
        ).rejects.toThrow();
      }
      for (const suffix of [
        'FIXTURE_GIT_STAGING',
        'GIT_STAGING_SMOKE',
        'GIT_STAGING_IDENTITY',
        'FIXTURE_GIT_WORKBENCH',
        'FIXTURE_DIFF',
      ]) {
        const env = 'HARNESS_TAURI_DEV_SHELL_' + suffix;
        expect(
          createDevShellEnvironment({
            sessionRoot: '/private/fixture',
            environment: { [env]: 'forged' },
            smoke: false,
          }),
        ).not.toHaveProperty(env);
        vi.stubEnv(env, 'forged');
        try {
          await expect(runDevShell(args)).rejects.toThrow();
        } finally {
          vi.unstubAllEnvs();
        }
      }
      expect(stageDevShellRuntime).not.toHaveBeenCalled();
      vi.mocked(nativeHostTarget).mockReturnValue('x86_64-apple-darwin');
      expect(() => parseDevShellArgs([flag])).toThrow();
    } finally {
      vi.mocked(nativeHostTarget).mockReset();
      vi.clearAllMocks();
    }
  });

  it('requires the standalone chat Fork Stream flag and denies combined fixtures', async () => {
    vi.mocked(nativeHostTarget).mockReturnValue('aarch64-apple-darwin');
    try {
      const flag = '--fixture-chat-fork-stream';
      const args = await prepareDevShellLaunch([flag]);
      expect(args).toStrictEqual({
        fixtureChat: true,
        fixtureChatStream: true,
        fixtureChatForkStream: true,
        smoke: false,
        target: nativeHostTarget(),
      });
      const key = 'HARNESS_TAURI_DEV_SHELL_FIXTURE_CHAT_FORK_STREAM';
      const env = {
        sessionRoot: '/private/fixture',
        environment: { [key]: '1' },
        smoke: false,
      };
      expect(
        createDevShellEnvironment({
          ...env,
          fixtureChat: true,
          fixtureChatStream: true,
        }),
      ).not.toHaveProperty(key);
      expect(createDevShellEnvironment({ ...env, ...args })).toHaveProperty(
        key,
        '1',
      );
      for (const invalid of [
        { fixtureChatForkStream: true },
        { ...args, fixtureChatStream: false },
        { ...args, fixtureChatForkStream: 1 },
        { ...args, fixtureChatEdit: true },
        { ...args, fixtureChatActions: true },
        { ...args, smoke: true },
        { ...args, fixtureChatResume: true },
        Object.create(args),
      ]) {
        await expect(runDevShell(invalid)).rejects.toThrow();
      }
      expect(stageDevShellRuntime).not.toHaveBeenCalled();

      for (const extra of [
        flag,
        '--fixture-chat-resume',
        '--fixture-chat-stream',
        '--fixture-chat-actions',
        '--fixture-chat-edit',
        '--fixture-chat',
        '--profile',
        '--smoke',
        '--agent-sign-in',
      ]) {
        expect(() => parseDevShellArgs([flag, extra])).toThrow();
        expect(() => parseDevShellArgs([extra, flag])).toThrow();
      }
    } finally {
      vi.mocked(nativeHostTarget).mockReset();
    }
  });

  it('requires the standalone chat Resume flag and denies combined fixtures', async () => {
    vi.mocked(nativeHostTarget).mockReturnValue('aarch64-apple-darwin');
    try {
      const flag = '--fixture-chat-resume';
      const args = await prepareDevShellLaunch([flag]);
      expect(args).toStrictEqual({
        fixtureChat: true,
        fixtureChatStream: true,
        fixtureChatResume: true,
        smoke: false,
        target: nativeHostTarget(),
      });
      const key = 'HARNESS_TAURI_DEV_SHELL_FIXTURE_CHAT_RESUME';
      const env = {
        sessionRoot: '/private/fixture',
        environment: { [key]: '1' },
        smoke: false,
      };
      expect(
        createDevShellEnvironment({
          ...env,
          fixtureChat: true,
          fixtureChatStream: true,
        }),
      ).not.toHaveProperty(key);
      expect(createDevShellEnvironment({ ...env, ...args })).toHaveProperty(
        key,
        '1',
      );
      for (const invalid of [
        { fixtureChatResume: true },
        { ...args, fixtureChatStream: false },
        { ...args, fixtureChatResume: 1 },
        { ...args, fixtureChatEdit: true },
        { ...args, fixtureChatActions: true },
        { ...args, smoke: true },
        Object.create(args),
      ]) {
        await expect(runDevShell(invalid)).rejects.toThrow();
      }
      expect(stageDevShellRuntime).not.toHaveBeenCalled();

      for (const extra of [
        flag,
        '--fixture-chat-stream',
        '--fixture-chat-actions',
        '--fixture-chat-edit',
        '--fixture-chat',
        '--profile',
        '--smoke',
        '--agent-sign-in',
      ]) {
        expect(() => parseDevShellArgs([flag, extra])).toThrow();
        expect(() => parseDevShellArgs([extra, flag])).toThrow();
      }
    } finally {
      vi.mocked(nativeHostTarget).mockReset();
    }
  });

  it('admits streaming as a viewer sibling without edit, actions or public crash authority', async () => {
    vi.mocked(nativeHostTarget).mockReturnValue('aarch64-apple-darwin');
    try {
      const flag = '--fixture-chat-stream';
      const args = await prepareDevShellLaunch([flag]);
      expect(args).toStrictEqual({
        fixtureChat: true,
        fixtureChatStream: true,
        smoke: false,
        target: nativeHostTarget(),
      });
      for (const extra of [
        flag,
        '--fixture-chat',
        '--fixture-chat-actions',
        '--fixture-chat-edit',
        '--smoke',
        '--profile',
        '--agent-sign-in',
        '--fixture-runs',
        '--fixture-knowledge',
      ]) {
        expect(() => parseDevShellArgs([flag, extra])).toThrow();
        expect(() => parseDevShellArgs([extra, flag])).toThrow();
      }
      const key = 'HARNESS_TAURI_DEV_SHELL_FIXTURE_CHAT_STREAM';
      const proof = 'HARNESS_TAURI_DEV_SHELL_CHAT_STREAM_SMOKE';
      const env = {
        sessionRoot: '/private/fixture',
        environment: { [key]: '1', [proof]: 'before' },
        smoke: false,
      };
      expect(
        createDevShellEnvironment({ ...env, fixtureChat: true }),
      ).not.toHaveProperty(key);
      expect(createDevShellEnvironment({ ...env, ...args })).toHaveProperty(
        key,
        '1',
      );
      expect(createDevShellEnvironment({ ...env, ...args })).not.toHaveProperty(
        proof,
      );
      for (const invalid of [
        { fixtureChatStream: true },
        { ...args, fixtureChatEdit: true },
        { ...args, fixtureChatActions: true },
        { ...args, fixtureChatStream: 1 },
        { ...args, fixtureChatStream: false },
        { ...args, smoke: true },
        Object.create(args),
      ]) {
        await expect(runDevShell(invalid)).rejects.toThrow();
      }
      await expect(
        runDevShell(args, { chatStreamSmoke: 'before' }),
      ).rejects.toThrow();
      expect(stageDevShellRuntime).not.toHaveBeenCalled();
    } finally {
      vi.mocked(nativeHostTarget).mockReset();
    }
  });

  it('admits the exact public edit handoff, scrubs inherited grants and blocks mixed authority before staging', async () => {
    vi.mocked(nativeHostTarget).mockReturnValue('aarch64-apple-darwin');
    try {
      const flag = '--fixture-chat-edit';
      const args = await prepareDevShellLaunch([flag]);
      expect(args).toStrictEqual({
        fixtureChat: true,
        fixtureChatEdit: true,
        smoke: false,
        target: nativeHostTarget(),
      });
      for (const extra of [
        flag,
        '--fixture-chat',
        '--smoke',
        '--fixture-runs',
        '--github-repo',
        '--profile',
        '--agent-sign-in',
        '--fixture-knowledge',
        '--project-registration',
      ]) {
        expect(() => parseDevShellArgs([flag, extra])).toThrow();
        expect(() => parseDevShellArgs([extra, flag])).toThrow();
      }
      const edit = 'HARNESS_TAURI_DEV_SHELL_FIXTURE_CHAT_EDIT';
      const proof = 'HARNESS_TAURI_DEV_SHELL_CHAT_EDIT_SMOKE';
      const env = {
        sessionRoot: '/private/fixture',
        environment: { [edit]: '1', [proof]: 'before' },
        smoke: false,
      };
      for (const options of [{}, { fixtureChat: true }]) {
        const result = createDevShellEnvironment({ ...env, ...options });
        expect(result).not.toHaveProperty(edit);
        expect(result).not.toHaveProperty(proof);
      }
      expect(createDevShellEnvironment({ ...env, ...args })).toHaveProperty(
        edit,
        '1',
      );
      for (const options of [
        { fixtureChatEdit: true },
        { ...args, fixtureChatEdit: false },
        { ...args, profileMode: 'synthetic' },
        Object.create(args),
        Object.defineProperty({ ...args }, 'fixtureRuns', { value: true }),
      ])
        await expect(runDevShell(options)).rejects.toThrow(
          /invalid-fixture-chat/,
        );
      await expect(
        runDevShell({ ...args, smoke: true }, { chatSmoke: true }),
      ).rejects.toThrow(/invalid-fixture-chat/);
      await expect(
        runDevShell(
          { fixtureChat: true, smoke: true },
          { chatEditSmoke: 'before' },
        ),
      ).rejects.toThrow(/invalid-fixture-chat/);
    } finally {
      vi.mocked(nativeHostTarget).mockReset();
    }
  });

  it('admits only a complete actions handoff and never inherits private action controls', async () => {
    vi.mocked(nativeHostTarget).mockReturnValue('aarch64-apple-darwin');
    try {
      const flag = '--fixture-chat-actions';
      const args = await prepareDevShellLaunch([flag]);
      expect(args).toStrictEqual({
        fixtureChat: true,
        fixtureChatEdit: true,
        fixtureChatActions: true,
        smoke: false,
        target: nativeHostTarget(),
      });
      for (const extra of [
        flag,
        '--fixture-chat',
        '--fixture-chat-edit',
        '--smoke',
        '--profile',
        '--agent-sign-in',
        '--fixture-knowledge',
        '--fixture-runs',
        '--project-registration',
        '--github-repo',
      ]) {
        expect(() => parseDevShellArgs([flag, extra])).toThrow();
        expect(() => parseDevShellArgs([extra, flag])).toThrow();
      }
      const grant = 'HARNESS_TAURI_DEV_SHELL_FIXTURE_CHAT_ACTIONS';
      const proof = 'HARNESS_TAURI_DEV_SHELL_CHAT_ACTIONS_SMOKE';
      const env = {
        environment: { [grant]: '1', [proof]: 'fork-before' },
        sessionRoot: '/private/fixture',
        smoke: false,
      };
      for (const options of [
        {},
        { fixtureChat: true },
        { fixtureChat: true, fixtureChatEdit: true },
      ]) {
        const result = createDevShellEnvironment({ ...env, ...options });
        expect(result).not.toHaveProperty(grant);
        expect(result).not.toHaveProperty(proof);
      }
      expect(createDevShellEnvironment({ ...env, ...args })).toHaveProperty(
        grant,
        '1',
      );
      for (const invalid of [
        { fixtureChatActions: true },
        { fixtureChat: true, fixtureChatActions: true },
        { ...args, fixtureChatActions: 'true' },
        Object.create(args),
        Object.defineProperty({ ...args }, 'fixtureChatActions', {
          get() {
            throw new Error('getter executed');
          },
        }),
        { ...args, agentSignIn: true },
        { ...args, profileMode: 'imported-read-only' },
      ])
        await expect(runDevShell(invalid)).rejects.toThrow(
          /invalid-fixture-chat/,
        );
      for (const deps of [
        { chatSmoke: true },
        { chatEditSmoke: 'before' },
        { chatActionsSmoke: 'bad' },
        { chatActionsSmoke: 'fork-after', chatEditSmoke: 'after' },
      ])
        await expect(
          runDevShell({ ...args, smoke: true }, deps),
        ).rejects.toThrow(/invalid-fixture-chat/);
      await expect(
        runDevShell(args, { chatActionsSmoke: 'fork-after' }),
      ).rejects.toThrow(/invalid-fixture-chat/);
    } finally {
      vi.mocked(nativeHostTarget).mockReset();
    }
  });

  it('requires an exclusive chat fixture and scrubs inherited chat flags', async () => {
    const arg = '--fixture-chat';
    if (nativeHostTarget() === 'aarch64-apple-darwin') {
      expect(await prepareDevShellLaunch([arg])).toStrictEqual({
        fixtureChat: true,
        smoke: false,
        target: nativeHostTarget(),
      });
    } else expect(() => parseDevShellArgs([arg])).toThrow();
    for (const other of [
      arg,
      '--fixture-knowledge',
      '--fixture-runs',
      '--agent-sign-in',
      '--project-registration',
      '--smoke',
      '--profile',
      '--github-repo',
    ]) {
      expect(() => parseDevShellArgs([arg, other])).toThrow();
      expect(() => parseDevShellArgs([other, arg])).toThrow();
    }
    const grant = 'HARNESS_TAURI_DEV_SHELL_FIXTURE_CHAT';
    const marker = 'HARNESS_TAURI_DEV_SHELL_CHAT_SMOKE';
    const options = {
      environment: { [grant]: '1', [marker]: '1' },
      sessionRoot: '/private/fixture',
      smoke: false,
    };
    expect(createDevShellEnvironment(options)).not.toHaveProperty(grant);
    const chat = createDevShellEnvironment({ ...options, fixtureChat: true });
    expect(chat).toHaveProperty(grant, '1');
    expect(chat).not.toHaveProperty(marker);
    for (const unsafe of [
      Object.assign(Object.create({ profileMode: 'imported-read-only' }), {
        fixtureChat: true,
      }),
      Object.defineProperty({ fixtureChat: true }, 'fixtureRuns', {
        value: true,
      }),
      {
        fixtureChat: true,
        get profileMode() {
          throw new Error('getter executed');
        },
      },
    ])
      await expect(runDevShell(unsafe)).rejects.toThrow(/invalid-fixture-chat/);
    for (const extra of [
      { agentSignIn: true },
      { projectRegistration: true },
      { profileMode: 'imported-read-only' },
      { fixtureKnowledge: true },
      { smoke: true },
      { fixtureRuns: true },
      { githubFixture: {} },
    ]) {
      await expect(
        runDevShell({ fixtureChat: true, ...extra }),
      ).rejects.toThrow(/invalid-fixture-chat/);
    }
  });

  it.each(['tauri-read-model-smoke', 'tauri-dev-shell'])(
    'pins %s synthetic SQL to the current reviewed schema',
    async (script) => {
      const source = await readFile(
        join(process.cwd(), 'scripts', script + '.mjs'),
        'utf8',
      );
      expect(source.match(/PRAGMA user_version = [0-9]+;/g)).toEqual([
        'PRAGMA user_version = ' + LATEST_SCHEMA_VERSION + ';',
      ]);
    },
  );

  it('admits only a standalone Knowledge fixture and scrubs inherited grants and smoke triggers', () => {
    const flag = '--fixture-knowledge';
    expect(parseDevShellArgs([flag])).toEqual({
      fixtureKnowledge: true,
      smoke: false,
      target: nativeHostTarget(),
    });
    for (const options of [
      [flag],
      ['--fixture-runs'],
      ['--agent-sign-in'],
      ['--project-registration'],
      ['--profile', 'imported-read-only'],
      [
        '--profile',
        'imported-read-only',
        '--inspect-repository',
        '/private/checkout',
      ],
      ['--github-repo', 'owner/example', '--github-pr', '1'],
      ['--knowledge-addon', '/private/external.node'],
    ]) {
      for (const args of [
        [flag, ...options],
        [...options, flag],
      ]) {
        expect(() => parseDevShellArgs(args)).toThrow(/arguments/);
      }
    }
    const grant = 'HARNESS_TAURI_DEV_SHELL_FIXTURE_KNOWLEDGE';
    const smoke = 'HARNESS_TAURI_DEV_SHELL_KNOWLEDGE_SMOKE';
    const options = {
      environment: { [grant]: '1', [smoke]: '1' },
      sessionRoot: '/private/fixture',
      smoke: false,
    };
    const ordinary = createDevShellEnvironment(options);
    expect(ordinary).not.toHaveProperty(grant);
    expect(ordinary).not.toHaveProperty(smoke);
    const fixture = createDevShellEnvironment({
      ...options,
      fixtureKnowledge: true,
    });
    expect(fixture).toHaveProperty(grant, '1');
    expect(fixture).not.toHaveProperty(smoke);
  });

  it('requires an exclusive rejection opt-in and never inherits a write grant', () => {
    const flag = '--fixture-knowledge-rejection';
    const modes = { fixtureKnowledge: true, fixtureKnowledgeRejection: true };
    expect(parseDevShellArgs([flag])).toEqual({
      ...modes,
      smoke: false,
      target: nativeHostTarget(),
    });
    for (const extra of [
      [flag],
      ['--fixture-knowledge'],
      ['--fixture-runs'],
      ['--project-registration'],
      ['--smoke'],
      ['--agent-sign-in'],
      ['--profile', 'imported-read-only'],
      ['--github-repo', 'owner/example', '--github-pr', '1'],
      [
        '--profile',
        'imported-read-only',
        '--inspect-repository',
        '/private/checkout',
      ],
    ]) {
      expect(() => parseDevShellArgs([flag, ...extra])).toThrow(/arguments/);
      expect(() => parseDevShellArgs([...extra, flag])).toThrow(/arguments/);
    }
    const knowledge = 'HARNESS_TAURI_DEV_SHELL_FIXTURE_KNOWLEDGE';
    const grant = knowledge + '_REJECTION';
    const smoke = 'HARNESS_TAURI_DEV_SHELL_KNOWLEDGE_SMOKE';
    const options = {
      environment: { [grant]: '1', [knowledge]: '1', [smoke]: 'rejection' },
      sessionRoot: '/private/fixture',
      smoke: false,
    };
    for (const opts of [{}, { fixtureKnowledge: true }]) {
      const env = createDevShellEnvironment({ ...options, ...opts });
      expect(env).not.toHaveProperty(grant);
      expect(env).not.toHaveProperty(smoke);
    }
    const optedIn = createDevShellEnvironment({ ...options, ...modes });
    expect(optedIn).toMatchObject({ [grant]: '1', [knowledge]: '1' });
    expect(optedIn).not.toHaveProperty(smoke);
  });

  it('authorizes approval only with an exclusive launch and scrubs inherited grants', () => {
    const flag = '--fixture-knowledge-approval';
    const grants = {
      fixtureKnowledge: true,
      fixtureKnowledgeRejection: true,
      fixtureKnowledgeApproval: true,
    };
    expect(parseDevShellArgs([flag])).toStrictEqual({
      ...grants,
      smoke: false,
      target: nativeHostTarget(),
    });
    for (const extra of [
      [flag],
      ['--fixture-knowledge'],
      ['--fixture-knowledge-rejection'],
      ['--smoke'],
      ['--project-registration'],
      ['--profile', 'imported-read-only'],
      ['--agent-sign-in'],
      ['--fixture-runs'],
      ['--github-repo', 'owner/example', '--github-pr', '1'],
    ]) {
      expect(() => parseDevShellArgs([...extra, flag])).toThrow(/arguments/);
      expect(() => parseDevShellArgs([flag, ...extra])).toThrow(/arguments/);
    }
    const prefix = 'HARNESS_TAURI_DEV_SHELL_FIXTURE_KNOWLEDGE';
    const approval = prefix + '_APPROVAL';
    const smoke = 'HARNESS_TAURI_DEV_SHELL_KNOWLEDGE_SMOKE';
    const options = {
      environment: { [approval]: '1', [smoke]: 'approval-event' },
      sessionRoot: '/private/fixture',
      smoke: false,
    };
    for (const previous of [
      {},
      { fixtureKnowledge: true },
      { fixtureKnowledge: true, fixtureKnowledgeRejection: true },
    ]) {
      const env = createDevShellEnvironment({ ...options, ...previous });
      expect(env).not.toHaveProperty(approval);
      expect(env).not.toHaveProperty(smoke);
    }
    const admitted = createDevShellEnvironment({ ...options, ...grants });
    expect(admitted).toMatchObject({
      [approval]: '1',
      [prefix]: '1',
      [prefix + '_REJECTION']: '1',
    });
    expect(admitted).not.toHaveProperty(smoke);
  });

  it('blocks mismatched smoke proofs before resolving a packaged executable', async () => {
    // If admission regresses, fail at the executable check before staging.
    const inspect = vi
      .spyOn(files, 'lstat')
      .mockRejectedValue(new Error('unexpected app lookup'));
    for (const [
      knowledgeSmoke,
      fixtureKnowledgeRejection,
      fixtureKnowledgeApproval = false,
    ] of [
      ['rejection', false],
      ['1', true],
      ['missing', true],
      ['rejection', true, true],
      ['1', true, true],
      ['missing', true, true],
      ['approval', true],
      ['approval-event', true],
      ['approval', false, true],
      ['approval-event', false, true],
    ] as const) {
      await expect(
        runDevShell(
          {
            smoke: true,
            fixtureKnowledge: true,
            fixtureKnowledgeRejection,
            fixtureKnowledgeApproval,
          },
          { knowledgeSmoke },
        ),
      ).rejects.toMatchObject({
        stage: 'arguments',
        category: 'invalid-fixture-knowledge',
      });
    }
    expect(inspect).not.toHaveBeenCalled();
  });

  it('requires explicit fixture runs and rejects credentials, imports, and registration combinations', () => {
    expect(parseDevShellArgs(['--fixture-runs'])).toEqual({
      fixtureRuns: true,
      smoke: false,
      target: nativeHostTarget(),
    });
    for (const options of [
      ['--fixture-runs'],
      ['--agent-sign-in'],
      ['--project-registration'],
      ['--profile', 'imported-read-only'],
      ['--github-repo', 'owner/example', '--github-pr', '1'],
    ]) {
      expect(() => parseDevShellArgs(['--fixture-runs', ...options])).toThrow(
        /arguments/,
      );
    }
    const key = 'HARNESS_TAURI_DEV_SHELL_FIXTURE_RUNS';
    const options = {
      environment: { [key]: '1' },
      sessionRoot: '/private/fixture',
      smoke: false,
    };
    expect(createDevShellEnvironment(options)[key]).toBeUndefined();
    expect(
      createDevShellEnvironment({ ...options, fixtureRuns: true })[key],
    ).toBe('1');
  });

  it('admits the agent connection mode only as an explicit isolated launch', () => {
    expect(parseDevShellArgs(['--agent-sign-in'])).toEqual({
      agentSignIn: true,
      smoke: false,
      target: nativeHostTarget(),
    });
    for (const options of [
      ['--agent-sign-in'],
      ['--smoke'],
      ['--project-registration'],
      ['--profile', 'imported-read-only'],
      ['--inspect-repository', '/private/unknown'],
      ['--github-repo', 'owner/example', '--github-pr', '1'],
    ]) {
      expect(() => parseDevShellArgs(['--agent-sign-in', ...options])).toThrow(
        /dev-shell launch failed at arguments/,
      );
    }
    const flag = 'HARNESS_TAURI_DEV_SHELL_AGENT_SIGN_IN';
    expect(
      createDevShellEnvironment({
        environment: { [flag]: '1' },
        sessionRoot: '/fixture',
        smoke: false,
        resultPath: '/fixture/result',
        ledgerPath: '/fixture/ledger',
      }),
    ).not.toHaveProperty(flag);
  });

  it('enables project registration only for an explicit offline synthetic launch', () => {
    expect(parseDevShellArgs(['--project-registration'])).toEqual({
      projectRegistration: true,
      smoke: false,
      target: nativeHostTarget(),
    });
    for (const args of [
      ['--project-registration', '--project-registration'],
      ['--project-registration', '--profile', 'imported-read-only'],
      [
        '--project-registration',
        '--github-repo',
        'owner/repo',
        '--github-pr',
        '1',
      ],
    ]) {
      expect(() => parseDevShellArgs(args)).toThrow(
        /dev-shell launch failed at arguments/,
      );
    }
  });

  it('scrubs inherited project registration and smoke opt-ins', () => {
    const registration = 'HARNESS_TAURI_DEV_SHELL_PROJECT_REGISTRATION';
    const registrationSmoke =
      'HARNESS_TAURI_DEV_SHELL_PROJECT_REGISTRATION_SMOKE';
    const options = {
      environment: {
        [registration]: '1',
        [registrationSmoke]: '1',
        [ORDINARY_REGISTRATION_ENV]: 'a'.repeat(64),
      },
      sessionRoot: '/fixture',
      smoke: false,
      resultPath: '/fixture/result',
      ledgerPath: '/fixture/ledger',
    };
    const normal = createDevShellEnvironment(options);
    expect(normal).not.toHaveProperty(registration);
    expect(normal).not.toHaveProperty(registrationSmoke);
    const optedIn = createDevShellEnvironment({
      ...options,
      projectRegistration: true,
    });
    expect(optedIn).toHaveProperty(registration, '1');
    expect(optedIn).not.toHaveProperty(registrationSmoke);
    const smoke = createDevShellEnvironment({
      ...options,
      projectRegistration: true,
      smoke: true,
    });
    expect(smoke).toHaveProperty(registrationSmoke, '1');
    for (const env of [normal, optedIn, smoke])
      expect(env).not.toHaveProperty(ORDINARY_REGISTRATION_ENV);
  });

  describe.skipIf(process.platform === 'win32')(
    'ordinary registration seal',
    () => {
      async function checkout() {
        const temp = await mkdtemp(join(tmpdir(), 'tauri-registration-seal-'));
        temporaryRoots.push(temp);
        const root = await realpath(temp);
        const repo = join(root, 'onboarding-repository');
        await mkdir(repo, { mode: 0o700 });
        return { repo, original: join(root, 'original') };
      }

      it('counts the root in the 128-entry bound', async () => {
        const { repo } = await checkout();
        for (let i = 0; i < 127; i++)
          await writeFile(join(repo, String(i)), '', { mode: 0o600 });
        expect(await ordinaryRegistrationSeal(repo)).toMatch(/^[a-f0-9]{64}$/);
        await writeFile(join(repo, 'overflow'), '', { mode: 0o600 });
        await expect(ordinaryRegistrationSeal(repo)).rejects.toMatchObject({
          category: 'registration-repository-invalid',
        });
      });

      it('distinguishes same-size edits and byte-identical replacements at the original path', async () => {
        const { repo, original } = await checkout();
        const file = join(repo, 'README.md');
        await writeFile(file, 'old', { mode: 0o600 });
        const first = await ordinaryRegistrationSeal(repo);
        expect(await ordinaryRegistrationSeal(repo)).toBe(first);
        await writeFile(file, 'new');
        const changed = await ordinaryRegistrationSeal(repo);
        expect(changed).not.toBe(first);
        await files.rename(file, original);
        await writeFile(file, 'new', { mode: 0o600, flag: 'wx' });
        expect(await ordinaryRegistrationSeal(repo)).not.toBe(changed);
      });

      it('rejects a symlink before opening its target', async () => {
        const { repo, original } = await checkout();
        await writeFile(original, 'outside the checkout', { mode: 0o600 });
        const file = join(repo, 'README.md');
        await symlink(original, file);
        const opened = vi.spyOn(files, 'open');
        await expect(ordinaryRegistrationSeal(repo)).rejects.toMatchObject({
          category: 'registration-repository-invalid',
        });
        expect(opened.mock.calls.map(([path]) => path)).toEqual([repo]);
      });

      it.each(['space here', 'newline\nhere', 'café'])(
        'rejects out-of-policy entry names (%j)',
        async (name) => {
          const { repo } = await checkout();
          await writeFile(join(repo, name), '', { mode: 0o600 });
          await expect(ordinaryRegistrationSeal(repo)).rejects.toMatchObject({
            category: 'registration-repository-invalid',
          });
        },
      );
    },
  );

  it('accepts only the native target and a single smoke flag', () => {
    const native = nativeHostTarget();
    const other =
      native === 'aarch64-apple-darwin'
        ? 'x86_64-apple-darwin'
        : 'aarch64-apple-darwin';

    expect(parseDevShellArgs([])).toEqual({ smoke: false, target: native });
    expect(parseDevShellArgs(['--smoke'])).toEqual({
      smoke: true,
      target: native,
    });
    expect(parseDevShellArgs(['--target', native])).toEqual({
      smoke: false,
      target: native,
    });
    expect(() => parseDevShellArgs(['--target', other])).toThrow(
      expect.objectContaining({ category: 'non-native-target' }),
    );
    for (const args of [['--target'], ['--smoke', '--smoke'], ['--unknown']]) {
      expect(() => parseDevShellArgs(args)).toThrow(
        expect.objectContaining({ category: 'invalid' }),
      );
    }
  });

  it('selects only the exact imported read-only profile mode without accepting a path', () => {
    const native = nativeHostTarget();
    expect(parseDevShellArgs(['--profile', 'imported-read-only'])).toEqual({
      smoke: false,
      profileMode: 'imported-read-only',
      target: native,
    });
    expect(parseDevShellArgs(['--profile', 'synthetic'])).toEqual({
      smoke: false,
      target: native,
    });

    for (const args of [
      ['--profile'],
      ['--profile', '/private/arbitrary-profile'],
      ['--profile', 'imported-read-only', '--profile', 'synthetic'],
      ['--profile-root', '/private/arbitrary-profile'],
      [
        '--profile',
        'imported-read-only',
        '--github-repo',
        'octo/repo',
        '--github-pr',
        '1',
      ],
    ]) {
      expect(() => parseDevShellArgs(args)).toThrow(
        expect.objectContaining({ category: 'invalid' }),
      );
    }
  });

  it('accepts a checkout path only through the one explicit imported-profile option', () => {
    const checkout = '/private/Fixture Checkout/répo';
    const imported = ['--profile', 'imported-read-only'];
    const inspection = ['--inspect-repository', checkout];
    expect(parseDevShellArgs([...inspection, ...imported])).toMatchObject({
      smoke: false,
      inspectRepository: checkout,
      target: nativeHostTarget(),
    });
    expect(parseDevShellArgs(imported)).not.toHaveProperty('inspectRepository');

    for (const args of [
      inspection,
      ['--profile', 'synthetic', ...inspection],
      ['--profile', 'imported-repository-read-only'],
      [...imported, '--inspect-repository'],
      [...imported, ...inspection, ...inspection],
      [...imported, ...inspection, '--smoke'],
      [
        ...imported,
        ...inspection,
        '--github-repo',
        'octo/repo',
        '--github-pr',
        '1',
      ],
    ]) {
      expect(() => parseDevShellArgs(args)).toThrow(
        expect.objectContaining({ category: 'invalid' }),
      );
    }
  });

  it('rejects ambiguous checkout spellings without reflecting the path', () => {
    for (const checkout of [
      '',
      '/',
      'relative-private-checkout',
      '//private/checkout',
      '/private//checkout',
      '/private/./checkout',
      '/private/child/../checkout',
      '/private/checkout/',
      '/private/checkout\u0000name',
      '/private/checkout\nname',
      '/private/checkout\ud800',
      `/private/${'é'.repeat(2048)}`,
    ]) {
      expect(() =>
        parseDevShellArgs([
          '--profile',
          'imported-read-only',
          '--inspect-repository',
          checkout,
        ]),
      ).toThrow(
        expect.objectContaining({
          category: 'invalid',
          message: 'Tauri dev-shell launch failed at arguments (invalid)',
        }),
      );
    }
  });

  it('accepts only an all-or-none bounded GitHub fixture', () => {
    const native = nativeHostTarget();
    expect(
      parseDevShellArgs([
        '--github-repo',
        'octo-org/repository_name',
        '--github-pr',
        '42',
        '--github-branch',
        'feature/read-only',
        '--github-resolution',
        'branch',
      ]),
    ).toEqual({
      smoke: false,
      target: native,
      github: {
        owner: 'octo-org',
        name: 'repository_name',
        prNumber: 42,
        branch: 'feature/read-only',
        resolutionMode: 'branch',
      },
    });
    expect(
      parseDevShellArgs(['--github-repo', 'octo/repo', '--github-pr', '1'])
        .github,
    ).toMatchObject({
      branch: 'feature/tauri-dev-shell',
      resolutionMode: 'number',
    });

    for (const args of [
      ['--github-repo', 'octo/repo'],
      ['--github-pr', '1'],
      ['--github-branch', 'feature/x'],
      ['--github-resolution', 'branch'],
      ['--github-repo', 'octo/repo', '--github-pr', '0'],
      ['--github-repo', 'octo/repo', '--github-pr', '1', '--github-pr', '2'],
      ['--github-repo', 'https://github.com/octo/repo', '--github-pr', '1'],
      ['--github-repo', 'octo/repo.git', '--github-pr', '1'],
      [
        '--github-repo',
        'octo/repo',
        '--github-pr',
        '1',
        '--github-resolution',
        'branch',
      ],
      [
        '--github-repo',
        'octo/repo',
        '--github-pr',
        '1',
        '--github-resolution',
        'invalid',
      ],
      [
        '--github-repo',
        'octo/repo',
        '--github-pr',
        '1',
        '--github-branch',
        '../escape',
      ],
    ]) {
      expect(() => parseDevShellArgs(args)).toThrow();
    }

    const privateBranch = 'private-branch-sentinel';
    let thrown: unknown;
    try {
      parseDevShellArgs([
        '--github-repo',
        'octo/repo',
        '--github-pr',
        '1',
        '--github-resolution',
        'branch',
        '--github-branch',
        privateBranch,
        '--unknown',
      ]);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toMatchObject({ category: 'invalid' });
    expect(String(thrown)).not.toContain(privateBranch);
  });

  it('scrubs ambient GitHub credential and host authority without changing unrelated variables', () => {
    const scrubbed = scrubGithubEnvironment({
      GH_TOKEN: 'credential-sentinel',
      GITHUB_TOKEN: 'credential-sentinel',
      GH_ENTERPRISE_TOKEN: 'credential-sentinel',
      GITHUB_ENTERPRISE_TOKEN: 'credential-sentinel',
      GH_HOST: 'host.invalid',
      GH_REPO: 'owner/repo',
      GH_CONFIG_DIR: '/private/config',
      XDG_CONFIG_HOME: '/private/xdg',
      GITHUB_API_URL: 'https://api.invalid',
      GITHUB_GRAPHQL_URL: 'https://graphql.invalid',
      GITHUB_SERVER_URL: 'https://server.invalid',
      PATH: '/usr/bin',
      LANG: 'en_US.UTF-8',
    });

    expect(scrubbed).toEqual({ PATH: '/usr/bin', LANG: 'en_US.UTF-8' });
    expect(JSON.stringify(scrubbed)).not.toContain('credential-sentinel');
  });

  it('canonicalizes the gh executable and encodes only non-secret fixture metadata', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tauri-dev-github-test-'));
    temporaryRoots.push(root);
    const bin = join(root, 'bin');
    const home = join(root, 'home');
    const xdg = join(root, 'xdg');
    await Promise.all([
      mkdir(bin, { recursive: true }),
      mkdir(home),
      mkdir(xdg),
    ]);
    const executable = join(bin, 'gh');
    await writeFile(executable, '#!/bin/sh\nexit 99\n');
    await chmod(executable, 0o700);

    await expect(resolveGithubCliExecutable(bin)).resolves.toBe(
      await realpath(executable),
    );
    const coordinates = validateGithubCoordinates({
      repository: 'octo/repo',
      prNumber: 7,
      branch: 'feature/read',
      resolutionMode: 'branch',
    });
    const fixture = await prepareGithubFixture(coordinates, {
      HOME: home,
      PATH: bin,
      XDG_CONFIG_HOME: xdg,
      GH_TOKEN: 'credential-sentinel',
    });
    const encoded = encodeGithubFixtureEnvironment(fixture);
    const decoded = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8'),
    );

    expect(decoded).toEqual({
      owner: 'octo',
      name: 'repo',
      prNumber: 7,
      branch: 'feature/read',
      resolutionMode: 'branch',
      ghExecutable: await realpath(executable),
      authConfig: {
        home: await realpath(home),
        xdgConfigHome: await realpath(xdg),
      },
    });
    expect(JSON.stringify(decoded)).not.toContain('credential-sentinel');
  });

  it('omits the fixture offline and exposes only encoded non-secret metadata in GitHub mode', () => {
    const common = {
      environment: {
        PATH: '/usr/bin',
        GH_TOKEN: 'credential-sentinel',
        GITHUB_GRAPHQL_URL: 'https://graphql.invalid',
      },
      sessionRoot: '/private/session',
      smoke: false,
      resultPath: '/private/result',
      ledgerPath: '/private/ledger',
    };
    const offline = createDevShellEnvironment(common);
    expect(offline).toEqual({
      PATH: '/usr/bin',
      HARNESS_TAURI_DEV_SHELL_ROOT: '/private/session',
    });

    const fixture = {
      owner: 'octo',
      name: 'repo',
      prNumber: 7,
      branch: 'feature/read',
      resolutionMode: 'number',
      ghExecutable: '/usr/local/bin/gh',
      authConfig: { home: '/private/home' },
    };
    const authenticated = createDevShellEnvironment({
      ...common,
      githubFixture: fixture,
    });
    const encoded = authenticated.HARNESS_TAURI_DEV_SHELL_GITHUB_FIXTURE_B64;

    expect(encoded).toBeTypeOf('string');
    expect(
      JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')),
    ).toEqual(fixture);
    expect(JSON.stringify(authenticated)).not.toContain('credential-sentinel');
    expect(JSON.stringify(authenticated)).not.toContain('graphql.invalid');
  });

  it('scrubs ambient profile authority and injects only launcher-resolved imported roots', () => {
    const environment = createDevShellEnvironment({
      environment: {
        PATH: '/usr/bin',
        HARNESS_TAURI_DEV_SHELL_PROFILE_MODE: 'write-enabled',
        HARNESS_TAURI_IMPORTED_PROFILE_ROOT: '/private/ambient-profile',
        HARNESS_TAURI_IMPORTED_OWNER_ROOT: '/private/ambient-owner',
      },
      sessionRoot: '/private/session',
      smoke: false,
      resultPath: '/private/result',
      ledgerPath: '/private/ledger',
      profileMode: 'imported-read-only',
      importedProfileRoot: '/fixed/imported/generation',
      importedOwnershipRoot: '/fixed/imported',
    });

    expect(environment).toEqual({
      PATH: '/usr/bin',
      HARNESS_TAURI_DEV_SHELL_ROOT: '/private/session',
      HARNESS_TAURI_DEV_SHELL_PROFILE_MODE: 'imported-read-only',
      HARNESS_TAURI_IMPORTED_PROFILE_ROOT: '/fixed/imported/generation',
      HARNESS_TAURI_IMPORTED_OWNER_ROOT: '/fixed/imported',
    });
    expect(JSON.stringify(environment)).not.toContain('ambient');

    expect(
      createDevShellEnvironment({
        environment,
        sessionRoot: '/private/session-2',
        smoke: false,
        resultPath: '/private/result',
        ledgerPath: '/private/ledger',
      }),
    ).toEqual({
      PATH: '/usr/bin',
      HARNESS_TAURI_DEV_SHELL_ROOT: '/private/session-2',
    });
  });

  it('scrubs inherited checkout and smoke settings and enables checkout authority on explicit opt-in', () => {
    const imported = {
      environment: {
        PATH: '/usr/bin',
        HARNESS_TAURI_DEV_SHELL_PROFILE_MODE: 'imported-repository-read-only',
        HARNESS_TAURI_INSPECT_REPOSITORY: '/private/ambient-checkout',
        HARNESS_TAURI_DEV_SHELL_GITHUB_FIXTURE_B64: 'unapproved-fixture',
        HARNESS_TAURI_DEV_SHELL_SMOKE_RESULT: '/private/ambient-result',
        HARNESS_TAURI_DEV_SHELL_PID_LEDGER: '/private/ambient-ledger',
        HARNESS_TAURI_REPOSITORY_SMOKE: '1',
      },
      profileMode: 'imported-read-only',
      sessionRoot: '/private/session',
      importedProfileRoot: '/private/approved-profile',
      importedOwnershipRoot: '/private/approved-owner',
      smoke: false,
      resultPath: '/private/result',
      ledgerPath: '/private/ledger',
    };
    const plain = createDevShellEnvironment(imported);
    expect(plain).toMatchObject({
      HARNESS_TAURI_DEV_SHELL_PROFILE_MODE: 'imported-read-only',
      HARNESS_TAURI_IMPORTED_PROFILE_ROOT: '/private/approved-profile',
      HARNESS_TAURI_IMPORTED_OWNER_ROOT: '/private/approved-owner',
    });
    expect(plain).not.toHaveProperty('HARNESS_TAURI_INSPECT_REPOSITORY');

    const optedIn = createDevShellEnvironment({
      ...imported,
      inspectRepository: '/private/Explicit Checkout',
    });
    expect(optedIn).toEqual({
      ...plain,
      HARNESS_TAURI_DEV_SHELL_PROFILE_MODE: 'imported-repository-read-only',
      HARNESS_TAURI_INSPECT_REPOSITORY: '/private/Explicit Checkout',
    });
    for (const environment of [plain, optedIn]) {
      expect(environment).not.toHaveProperty(
        'HARNESS_TAURI_DEV_SHELL_SMOKE_RESULT',
      );
      expect(environment).not.toHaveProperty(
        'HARNESS_TAURI_DEV_SHELL_PID_LEDGER',
      );
      expect(environment).not.toHaveProperty(
        'HARNESS_TAURI_DEV_SHELL_GITHUB_FIXTURE_B64',
      );
      expect(environment).not.toHaveProperty('HARNESS_TAURI_REPOSITORY_SMOKE');
    }
  });

  it('keeps packaged repository smoke confined to the fixed fixture and rejects a linked checkout', async () => {
    const home = await realpath(
      await mkdtemp(join(tmpdir(), 'harness-tauri-profile-smoke-')),
    );
    temporaryRoots.push(home);
    await chmod(home, 0o700);
    const alternateCheckout = join(home, 'outside-checkout');
    await mkdir(alternateCheckout, { mode: 0o700 });
    await symlink(alternateCheckout, join(home, 'checkout'));

    const options = { smoke: true, profileMode: 'imported-read-only' };
    const context = { profileHome: home, repositorySmoke: 'granted' };
    await expect(runDevShell(options, context)).rejects.toMatchObject({
      stage: 'repository-smoke',
      category: 'fixture-unavailable',
    });
    await expect(
      runDevShell(
        { ...options, inspectRepository: alternateCheckout },
        context,
      ),
    ).rejects.toMatchObject({ stage: 'arguments', category: 'invalid' });
    await expect(
      runDevShell({ ...options, importedSmokeRestart: false }, context),
    ).rejects.toMatchObject({
      stage: 'repository-smoke',
      category: 'invalid-options',
    });
  });

  it('resolves only the fixed private durable generation and rejects a symlinked database', async () => {
    const home = await mkdtemp(join(tmpdir(), 'tauri-imported-home-test-'));
    temporaryRoots.push(home);
    const canonicalHome = await realpath(home);
    const ownershipRoot = join(
      canonicalHome,
      'Library',
      'Application Support',
      'Harness Tauri Migration Rehearsal',
    );
    const generation = '01234567-89ab-4cde-8fab-0123456789ab';
    const profileRoot = join(ownershipRoot, 'generations', generation);
    await mkdir(profileRoot, { recursive: true, mode: 0o700 });
    await chmod(ownershipRoot, 0o700);
    await writeFile(
      join(ownershipRoot, 'current.json'),
      `${JSON.stringify({ version: 1, generation, previousGeneration: null })}\n`,
      { mode: 0o600 },
    );
    await writeFile(join(profileRoot, 'app.db'), 'sqlite', { mode: 0o600 });

    await expect(resolveImportedDevProfile(canonicalHome)).resolves.toEqual({
      ownershipRoot: await realpath(ownershipRoot),
      profileRoot: await realpath(profileRoot),
    });

    await rm(join(profileRoot, 'app.db'));
    const outside = join(canonicalHome, 'outside.db');
    await writeFile(outside, 'sqlite');
    await symlink(outside, join(profileRoot, 'app.db'));
    await expect(
      resolveImportedDevProfile(canonicalHome),
    ).rejects.toMatchObject({
      category: 'unavailable',
    });
  });

  it('does not inspect gh or auth configuration for the default offline fixture', async () => {
    await expect(
      prepareGithubFixture(undefined, {
        GH_TOKEN: 'credential-sentinel',
      }),
    ).resolves.toBeUndefined();
  });

  it('seeds PR identity only for number resolution and leaves branch fallback reachable', () => {
    expect(
      fixtureWorkspacePrNumber({ resolutionMode: 'number', prNumber: 42 }),
    ).toBe(42);
    expect(
      fixtureWorkspacePrNumber({ resolutionMode: 'branch', prNumber: 42 }),
    ).toBeNull();
    expect(fixtureWorkspacePrNumber(undefined)).toBeNull();
  });

  it('accepts only launcher-owned session names beneath the temporary root', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tauri-dev-owned-test-'));
    temporaryRoots.push(root);
    const session = await mkdtemp(join(root, 'harness-tauri-dev-shell-'));
    const canonicalSession = await realpath(session);

    expect(assertOwnedSessionRoot(canonicalSession, root)).toBe(
      canonicalSession,
    );
    expect(() => assertOwnedSessionRoot(root, root)).toThrow(
      expect.objectContaining({ category: 'unowned-root' }),
    );
    expect(() => assertOwnedSessionRoot(join(root, 'unowned'), root)).toThrow(
      expect.objectContaining({ category: 'unowned-root' }),
    );
    expect(() =>
      assertOwnedSessionRoot(
        join(root, '..', 'harness-tauri-dev-shell-x'),
        root,
      ),
    ).toThrow(expect.objectContaining({ category: 'unowned-root' }));
  });

  it('rejects a session-name symlink whose canonical target escapes the temporary root', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tauri-dev-symlink-test-'));
    const outside = await mkdtemp(join(tmpdir(), 'tauri-dev-outside-test-'));
    temporaryRoots.push(root, outside);
    const candidate = join(
      await realpath(root),
      'harness-tauri-dev-shell-escape',
    );
    await symlink(outside, candidate);

    expect(await realpath(candidate)).toBe(await realpath(outside));
    expect(() => assertOwnedSessionRoot(candidate, root)).toThrow(
      expect.objectContaining({ category: 'unowned-root' }),
    );
  });

  it('derives only the fixed launcher-owned mutable roots', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tauri-dev-paths-test-'));
    temporaryRoots.push(root);
    const session = await mkdtemp(join(root, 'harness-tauri-dev-shell-'));
    const canonicalSession = await realpath(session);

    expect(devShellFixturePaths(canonicalSession)).toEqual({
      controlRoot: join(canonicalSession, 'control'),
      lifecycleJournalRoot: join(
        canonicalSession,
        'control',
        'lifecycle-journal',
      ),
      managedWorktreeRoot: join(canonicalSession, 'managed-worktrees'),
      repositoryRoot: join(canonicalSession, 'repository'),
      runtimeProfileRoot: join(canonicalSession, 'runtime-profile'),
      sourceProfileRoot: join(canonicalSession, 'profile-source'),
      worktreeRoot: join(canonicalSession, 'managed-worktrees', 'development'),
    });
  });

  it('copies only the checkpointed database into the fork runtime and leaves the source settings and secret sentinel behind', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tauri-fork-copy-'));
    temporaryRoots.push(root);
    const sessionRoot = await realpath(
      await mkdtemp(join(root, 'harness-tauri-dev-shell-')),
    );
    const { profileRoot, runtimeProfileRoot } = await createModeFixture({
      sessionRoot,
      profileMode: 'synthetic',
      fixtureChat: true,
      fixtureChatForkStream: true,
      stagePlan: {
        externalBinaryTarget: 'fixture-electron-node',
        resourceTarget: process.cwd(),
      },
    });
    expect(await readdir(profileRoot)).toEqual(
      expect.arrayContaining([
        'app.db',
        'settings.toml',
        'root-directory.json',
        'secrets',
      ]),
    );
    expect((await readdir(runtimeProfileRoot)).sort()).toEqual([
      '.tauri-settings-local-a',
      '.tauri-settings-local-b',
      '.tauri-settings-user-a',
      '.tauri-settings-user-b',
      'app.db',
    ]);
    const original = join(profileRoot, 'app.db');
    const copy = join(runtimeProfileRoot, 'app.db');
    const data = await readFile(copy);
    expect(data.subarray(0, 16).toString()).toBe('SQLite format 3\0');
    expect(data.equals(await readFile(original))).toBe(true);
    expect((await files.stat(copy)).ino).not.toBe(
      (await files.stat(original)).ino,
    );
  });
  it('creates only ephemeral control state for an imported-profile session', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tauri-imported-owned-test-'));
    temporaryRoots.push(root);
    const session = await mkdtemp(join(root, 'harness-tauri-dev-shell-'));
    const canonicalSession = await realpath(session);

    await expect(
      createModeFixture({
        profileMode: 'imported-read-only',
        sessionRoot: canonicalSession,
        stagePlan: undefined,
        githubFixture: undefined,
      }),
    ).resolves.toEqual({
      controlRoot: join(canonicalSession, 'control'),
      lifecycleJournalRoot: join(
        canonicalSession,
        'control',
        'lifecycle-journal',
      ),
      managedWorktreeRoot: undefined,
      profileRoot: undefined,
      sourceDigest: undefined,
    });
    expect(await readdir(canonicalSession)).toEqual(['control']);
    for (const forbidden of [
      'repository',
      'managed-worktrees',
      'runtime-profile',
      'profile-source',
    ]) {
      expect(await readdir(canonicalSession)).not.toContain(forbidden);
    }
    await expect(
      createModeFixture({
        profileMode: 'write-enabled',
        sessionRoot: canonicalSession,
        stagePlan: undefined,
        githubFixture: undefined,
      }),
    ).rejects.toMatchObject({ category: 'invalid-profile-mode' });
  });

  it('validates only content-free process counts in the cleanup ledger', async () => {
    await expect(
      assertNoLiveLedgerProcesses({
        schemaVersion: 3,
        processCount: 2,
        processGroupCount: 2,
        destinationRootCount: 2,
      }),
    ).resolves.toMatchObject({ schemaVersion: 3 });
    await expect(
      assertNoLiveLedgerProcesses({
        schemaVersion: 3,
        processCount: 2,
        processGroupCount: 2,
        destinationRootCount: 1,
      }),
    ).rejects.toMatchObject({ category: 'invalid' });
    await expect(
      assertNoLiveLedgerProcesses({
        schemaVersion: 3,
        processCount: 2,
        processGroupCount: 2,
        destinationRootCount: 2,
        destinationRoots: ['/private/runtime'],
      }),
    ).rejects.toMatchObject({ category: 'invalid' });
  });

  it('externally scans for processes whose command retains the owned session root', async () => {
    const session = await realpath(
      await mkdtemp(join(tmpdir(), 'harness-tauri-dev-shell-')),
    );
    temporaryRoots.push(session);
    await expect(assertNoSessionProcesses(session)).resolves.toBe(true);
  });

  it('rejects a live owned descendant whose command omits the session path', async () => {
    const child = spawn('/bin/sh', ['-c', '/bin/sleep 30 & wait'], {
      detached: true,
      stdio: 'ignore',
    });
    if (child.pid === undefined) throw new Error('test child did not start');
    const tracker = createOwnedProcessTracker(child.pid);

    try {
      const deadline = Date.now() + 2_000;
      while (tracker.identities.size < 2 && Date.now() < deadline) {
        await observeOwnedProcessTree(tracker);
      }
      expect(tracker.identities.size).toBeGreaterThanOrEqual(2);
      expect(
        [...tracker.identities.values()].every((entry) => !entry.command),
      ).toBe(true);
      await expect(assertOwnedProcessTreeExited(tracker)).rejects.toMatchObject(
        { category: 'owned-process-survived' },
      );
      await expect(
        waitForOwnedProcessTreeExit(tracker, 0),
      ).rejects.toMatchObject({ category: 'owned-process-exit-timeout' });
    } finally {
      const exited = new Promise<void>((resolveExit) =>
        child.once('exit', () => resolveExit()),
      );
      await terminateProcessGroup(child);
      await exited;
    }

    await expect(waitForOwnedProcessTreeExit(tracker)).resolves.toBe(true);
  });

  it('requires enough independently observed process groups for the ledger', async () => {
    const tracker = createOwnedProcessTracker(100);
    tracker.observationCount = 1;
    tracker.identities.set('100:first', {
      pid: 100,
      parentPid: 1,
      processGroupId: 100,
      startedAt: 'first',
    });
    tracker.processGroupIds.add(100);

    await expect(
      assertObservedProcessCoverage(tracker, {
        schemaVersion: 3,
        processCount: 2,
        processGroupCount: 2,
        destinationRootCount: 2,
      }),
    ).rejects.toMatchObject({ category: 'insufficient-process-observation' });
  });

  it('reaps a separately detached descendant through signal/timeout cleanup', async () => {
    const child = spawn(
      process.execPath,
      [
        '-e',
        "const {spawn}=require('node:child_process'); spawn('/bin/sleep',['30'],{detached:true,stdio:'ignore'}); setInterval(()=>{},1000)",
      ],
      { detached: true, stdio: 'ignore' },
    );
    if (child.pid === undefined) throw new Error('test child did not start');
    const tracker = createOwnedProcessTracker(child.pid);

    try {
      const deadline = Date.now() + 2_000;
      while (tracker.processGroupIds.size < 2 && Date.now() < deadline) {
        await observeOwnedProcessTree(tracker);
      }
      expect(tracker.processGroupIds.size).toBeGreaterThanOrEqual(2);
      await expect(cleanupDevShellProcesses(child, tracker)).resolves.toBe(
        undefined,
      );
      await expect(assertOwnedProcessTreeExited(tracker)).resolves.toBe(true);
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        await terminateProcessGroup(child);
      }
    }
  });

  it('acknowledges only fixed content-free process observation barriers', async () => {
    const control = await mkdtemp(join(tmpdir(), 'tauri-dev-control-test-'));
    temporaryRoots.push(control);
    const tracker = createOwnedProcessTracker(process.pid);
    const ready = join(control, 'process-observation-initial-terminal.ready');
    const acknowledgement = join(
      control,
      'process-observation-initial-terminal.ack',
    );
    await writeFile(ready, '{"ready":true}\n', { mode: 0o600 });

    await expect(
      acknowledgeProcessObservationBarriers(control, tracker),
    ).resolves.toBe(1);
    await expect(readFile(acknowledgement, 'utf8')).resolves.toBe(
      '{"observed":true}\n',
    );
    expect(tracker.observationCount).toBeGreaterThan(0);
    expect(
      [...tracker.identities.values()].some(
        (identity) => identity.pid === process.pid,
      ),
    ).toBe(true);
    expect(tracker.observationBarriers).toEqual(new Set(['initial-terminal']));

    const invalidControl = await mkdtemp(
      join(tmpdir(), 'tauri-dev-control-test-'),
    );
    temporaryRoots.push(invalidControl);
    await writeFile(
      join(invalidControl, 'process-observation-initial-terminal.ready'),
      '{"ready":false}\n',
      { mode: 0o600 },
    );
    await expect(
      acknowledgeProcessObservationBarriers(
        invalidControl,
        createOwnedProcessTracker(process.pid),
      ),
    ).rejects.toMatchObject({ category: 'process-barrier-invalid' });
  });

  it('proves runtime cleanup by scanning the launcher-owned control directory', async () => {
    const control = await mkdtemp(join(tmpdir(), 'tauri-dev-control-test-'));
    temporaryRoots.push(control);
    const journal = join(control, 'lifecycle-journal');
    const worktrees = join(control, 'managed-worktrees');
    await Promise.all([
      mkdir(journal),
      mkdir(join(worktrees, 'development'), { recursive: true }),
    ]);

    const residueRoots = {
      lifecycleJournalRoot: journal,
      managedWorktreeRoot: worktrees,
    };
    await expect(assertNoRuntimeResidue(control, residueRoots)).resolves.toBe(
      true,
    );
    await mkdir(join(worktrees, 'chat-empty'));
    await expect(
      assertNoRuntimeResidue(control, residueRoots),
    ).rejects.toMatchObject({ category: 'worktree-residue' });
    const chatRoots = { ...residueRoots, fixtureChat: true };
    await expect(assertNoRuntimeResidue(control, chatRoots)).resolves.toBe(
      true,
    );
    await mkdir(join(worktrees, 'unexpected'));
    await expect(
      assertNoRuntimeResidue(control, chatRoots),
    ).rejects.toMatchObject({ category: 'worktree-residue' });
    await rm(join(worktrees, 'unexpected'), { recursive: true });
    await rm(join(worktrees, 'chat-empty'), { recursive: true });
    const privateEntry = 'runtime-private-path-sentinel';
    await mkdir(join(control, privateEntry));

    let thrown: unknown;
    try {
      await assertNoRuntimeResidue(control, residueRoots);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toMatchObject({ category: 'runtime-residue' });
    expect(String(thrown)).not.toContain(privateEntry);

    await rm(join(control, privateEntry), { recursive: true });
    await writeFile(join(journal, 'operation.json'), '{}');
    await expect(
      assertNoRuntimeResidue(control, residueRoots),
    ).rejects.toMatchObject({ category: 'journal-residue' });
  });

  it('terminates the detached process group and stops once it is gone', async () => {
    const kill = vi.spyOn(process, 'kill');
    kill.mockReturnValueOnce(true).mockImplementationOnce((() => {
      throw missingProcessError();
    }) as typeof process.kill);
    const child = { pid: 43210 };

    await terminateProcessGroup(child);

    expect(kill.mock.calls).toEqual([
      [-43210, 'SIGTERM'],
      [-43210, 0],
    ]);
  });

  it('pins a strict dedicated dev URL and incognito disposable window', async () => {
    const config = JSON.parse(
      await readFile(
        'spikes/tauri-dev-shell/src-tauri/tauri.conf.json',
        'utf8',
      ),
    );

    expect(config.identifier).toBe('com.serolo.harness.tauri-dev-shell');
    expect(new URL(config.build.devUrl).port).toBe('1433');
    expect(config.app.windows).toEqual([
      expect.objectContaining({ incognito: true }),
    ]);
    expect(config.app.withGlobalTauri).toBe(false);
  });
});
describe.runIf(process.platform === 'darwin' && process.arch === 'arm64')(
  'ordinary simulation pins',
  () => {
    describe.each([
      ['agents', offlineAgentPins],
      ['environment', offlineEnvironmentPins],
      ['integrations', offlineIntegrationsPins],
    ] as const)('%s', (domain, pinsFor) => {
      async function profile() {
        const temp = await mkdtemp(join(tmpdir(), 'tauri-agent-pins-'));
        temporaryRoots.push(temp);
        const root = await realpath(temp);
        const dir = join(root, 'runtime-profile');
        await mkdir(dir, { mode: 0o700 });
        const a = join(dir, `.tauri-${domain}-a`);
        const b = join(dir, `.tauri-${domain}-b`);
        for (const path of [a, b])
          await writeFile(path, '', { mode: 0o600, flag: 'wx' });
        return { root, dir, a, b };
      }
      it('pins two distinct private slots to the original profile without overwriting either', async () => {
        const { root, dir, a, b } = await profile();
        const pins = pinsFor(root);
        const [parent, left, right] = await Promise.all(
          [dir, a, b].map((path) => files.lstat(path)),
        );
        expect(pins).toEqual({
          version: 1,
          profile: [parent.dev, parent.ino],
          a: [left.dev, left.ino],
          b: [right.dev, right.ino],
        });
        expect(left.ino).not.toBe(right.ino);
        for (const slot of [left, right]) {
          expect(slot.isFile()).toBe(true);
          expect(slot.mode & 0o777).toBe(0o600);
          expect(slot.nlink).toBe(1);
          expect(slot.size).toBe(0);
        }
        await writeFile(a, 'unchanged');
        expect(() => pinsFor(root)).toThrow();
        expect(await readFile(a, 'utf8')).toBe('unchanged');
      });
      it('refuses a linked profile even with correctly seeded slots', async () => {
        const { root, dir } = await profile();
        const original = join(root, 'original');
        await files.rename(dir, original);
        await symlink(original, dir);
        expect(() => pinsFor(root)).toThrow();
        expect(await readdir(original)).toHaveLength(2);
      });
    });
  },
);
it('never accepts a workspace review digest or opt-in via launcher input', () => {
  const key = 'HARNESS_TAURI_DEV_SHELL_WORKSPACE_REVIEW';
  expect(
    createDevShellEnvironment({
      sessionRoot: '/private/fixture',
      environment: { [key]: 'a'.repeat(64) },
      smoke: false,
    }),
  ).not.toHaveProperty(key);
  for (const flag of [
    '--workspace-review',
    '--fixture-workspace-review',
    '--offline-environment',
    '--fixture-offline-environment',
    '--offline-agents',
    '--fixture-offline-agents',
  ])
    expect(() => parseDevShellArgs([flag])).toThrow();
});
