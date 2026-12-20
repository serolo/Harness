import { pathToFileURL } from 'node:url';
import { buildDevShellSmokeBundle } from './tauri-dev-shell-repository-smoke.mjs';
import { DevShellLaunchError, runDevShell } from './tauri-dev-shell.mjs';
import { nativeHostTarget } from './tauri-dev-shell-stage.mjs';

const phases = ['workflow', 'restart'];
export function validDiffMarker(value, phase) {
  const expected = {
    schemaVersion: 1,
    phase,
    status: 'passed',
    restartCount: phase === 'restart' ? 1 : 0,
    monacoVerified: true,
    staleDenied: true,
    deterministicShutdown: true,
  };
  return (
    phases.includes(phase) &&
    value !== null &&
    typeof value === 'object' &&
    Object.getPrototypeOf(value) === Object.prototype &&
    Reflect.ownKeys(value).length === Object.keys(expected).length &&
    Object.entries(expected).every(
      ([key, v]) => Object.getOwnPropertyDescriptor(value, key)?.value === v,
    )
  );
}

async function main() {
  if (
    process.argv.length !== 2 ||
    nativeHostTarget() !== 'aarch64-apple-darwin'
  )
    throw new DevShellLaunchError('diff', 'arguments');
  await buildDevShellSmokeBundle();
  for (const phase of phases) {
    console.log(JSON.stringify({ phase, status: 'checking' }));
    const { result, sourceDigestUnchanged } = await runDevShell(
      { fixtureDiff: true, smoke: true },
      { diffSmoke: phase },
    );
    if (!sourceDigestUnchanged || !validDiffMarker(result, phase))
      throw new DevShellLaunchError('diff', 'invalid-result');
    console.log(
      JSON.stringify({
        ...result,
        sourceProfileUnchanged: true,
        checkoutUnchanged: true,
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
        : 'Packaged diff verification failed.',
    );
    process.exitCode = 1;
  });
}
