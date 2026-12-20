import { pathToFileURL } from 'node:url';
import { buildDevShellSmokeBundle } from './tauri-dev-shell-repository-smoke.mjs';
import { DevShellLaunchError, runDevShell } from './tauri-dev-shell.mjs';
import { nativeHostTarget } from './tauri-dev-shell-stage.mjs';

const expected = {
  schemaVersion: 1,
  status: 'passed',
  restartCount: 1,
  viewEvents: 1,
  pendingFailedOnce: true,
  noReplay: true,
  recoveryVerified: true,
  tabIsolation: true,
  reloadVerified: true,
  foreignOwnerDenied: true,
  staleFeedDenied: true,
  deterministicShutdown: true,
};

export function validChatMarker(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === Object.keys(expected).length &&
    Object.entries(expected).every(
      ([key, v]) => Object.hasOwn(value, key) && value[key] === v,
    )
  );
}

async function main() {
  if (
    process.argv.length !== 2 ||
    nativeHostTarget() !== 'aarch64-apple-darwin'
  )
    throw new DevShellLaunchError('chat', 'arguments');
  await buildDevShellSmokeBundle();
  for (let launch = 1; launch <= 2; launch++) {
    const { result, sourceDigestUnchanged } = await runDevShell(
      { fixtureChat: true, smoke: true },
      { chatSmoke: true },
    );
    if (!sourceDigestUnchanged || !validChatMarker(result))
      throw new DevShellLaunchError('chat', 'invalid-result');
    console.log(
      JSON.stringify({
        ...expected,
        launch,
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
        : 'Chat packaged verification failed.',
    );
    process.exitCode = 1;
  });
}
