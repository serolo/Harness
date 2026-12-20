import { pathToFileURL } from 'node:url';
import { buildDevShellSmokeBundle } from './tauri-dev-shell-repository-smoke.mjs';
import { DevShellLaunchError, runDevShell } from './tauri-dev-shell.mjs';
import { nativeHostTarget } from './tauri-dev-shell-stage.mjs';

const expected = (phase) => ({
  phase,
  schemaVersion: 1,
  status: 'passed',
  restartCount: 1,
  viewEvents: 1,
  writeCount: 6,
  retainedHistory: true,
  noReplay: true,
  staleFeedDenied: true,
  deterministicShutdown: true,
});

export function validEditMarker(value, phase) {
  return (
    ['before', 'after'].includes(phase) &&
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
    throw new DevShellLaunchError('chat-edit', 'arguments');
  await buildDevShellSmokeBundle();
  for (const phase of ['before', 'after']) {
    const { result, sourceDigestUnchanged } = await runDevShell(
      { fixtureChat: true, fixtureChatEdit: true, smoke: true },
      { chatEditSmoke: phase },
    );
    if (!sourceDigestUnchanged || !validEditMarker(result, phase))
      throw new DevShellLaunchError('chat-edit', 'invalid-result');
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
        : 'Chat edit packaged verification failed.',
    );
    process.exitCode = 1;
  });
}
