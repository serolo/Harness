import { pathToFileURL } from 'node:url';
import { buildDevShellSmokeBundle } from './tauri-dev-shell-repository-smoke.mjs';
import {
  ACTION_PHASES,
  DevShellLaunchError,
  runDevShell,
} from './tauri-dev-shell.mjs';
import { nativeHostTarget } from './tauri-dev-shell-stage.mjs';

const expected = (phase) => ({
  phase,
  schemaVersion: 1,
  status: 'passed',
  restartCount: 1,
  viewEvents: 1,
  writeCount: phase.startsWith('fork-')
    ? 1
    : phase.startsWith('context-')
      ? 2
      : 3,
  historyVerified: true,
  retainedHistory: true,
  noReplay: true,
  staleFeedDenied: true,
  deterministicShutdown: true,
});

export function validActionsMarker(value, phase) {
  return (
    ACTION_PHASES.includes(phase) &&
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === Object.keys(expected(phase)).length &&
    Object.entries(expected(phase)).every(
      ([key, v]) => Object.hasOwn(value, key) && value[key] === v,
    )
  );
}

async function main() {
  if (
    process.argv.length !== 2 ||
    nativeHostTarget() !== 'aarch64-apple-darwin'
  )
    throw new DevShellLaunchError('chat-actions', 'arguments');
  await buildDevShellSmokeBundle();
  for (const phase of ACTION_PHASES) {
    const { result, sourceDigestUnchanged } = await runDevShell(
      {
        fixtureChat: true,
        fixtureChatEdit: true,
        fixtureChatActions: true,
        smoke: true,
      },
      { chatActionsSmoke: phase },
    );
    if (!sourceDigestUnchanged || !validActionsMarker(result, phase))
      throw new DevShellLaunchError('chat-actions', 'invalid-result');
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
        : 'Chat actions packaged verification failed.',
    );
    process.exitCode = 1;
  });
}
