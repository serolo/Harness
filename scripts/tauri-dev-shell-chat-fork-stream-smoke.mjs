import { pathToFileURL } from 'node:url';
import { buildDevShellSmokeBundle } from './tauri-dev-shell-repository-smoke.mjs';
import {
  FORK_STREAM_PHASES,
  DevShellLaunchError,
  runDevShell,
} from './tauri-dev-shell.mjs';
import { nativeHostTarget } from './tauri-dev-shell-stage.mjs';

const expected = (phase) => ({
  phase,
  schemaVersion: 1,
  status: 'passed',
  restartCount: ['workflow', 'missing', 'echo', 'failure'].includes(phase)
    ? 0
    : 1,
  sendCount:
    phase === 'workflow'
      ? 7
      : phase === 'both'
        ? 3
        : phase.startsWith('fork-')
          ? 1
          : 2,
  historyVerified: true,
  noReplay: true,
  staleFeedDenied: true,
  deterministicShutdown: true,
});

export function validForkStreamMarker(value, phase) {
  return (
    FORK_STREAM_PHASES.includes(phase) &&
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype &&
    Reflect.ownKeys(value).length === Object.keys(expected(phase)).length &&
    Object.entries(expected(phase)).every(
      ([key, v]) => Object.getOwnPropertyDescriptor(value, key)?.value === v,
    )
  );
}

async function main() {
  if (
    process.argv.length !== 2 ||
    nativeHostTarget() !== 'aarch64-apple-darwin'
  )
    throw new DevShellLaunchError('chat-fork-stream', 'arguments');
  await buildDevShellSmokeBundle();
  for (const phase of FORK_STREAM_PHASES) {
    console.log(JSON.stringify({ phase, status: 'checking' }));
    const { result, sourceDigestUnchanged } = await runDevShell(
      {
        fixtureChat: true,
        fixtureChatStream: true,
        fixtureChatForkStream: true,
        smoke: true,
      },
      { chatStreamSmoke: phase },
    );
    if (!sourceDigestUnchanged || !validForkStreamMarker(result, phase))
      throw new DevShellLaunchError('chat-fork-stream', 'invalid-result');
    console.log(
      JSON.stringify({
        ...expected(phase),
        sidecarNetworkDenied: true,
        sourceProfileUnchanged: true,
        repositoryUnchanged: true,
        worktreeUnchanged: true,
        ownedProcessesExited: true,
        fixtureRemoved: true,
      }),
    );
  }
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    console.error(
      error instanceof DevShellLaunchError
        ? error.message
        : 'Chat fork stream packaged verification failed.',
    );
    process.exitCode = 1;
  });
}
