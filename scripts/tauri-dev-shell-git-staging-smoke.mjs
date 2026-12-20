import { probeGitStagingSandbox } from './tauri-dev-shell-git-staging-probe.mjs';
import { pathToFileURL } from 'node:url';
import { buildDevShellSmokeBundle } from './tauri-dev-shell-repository-smoke.mjs';
import { DevShellLaunchError, runDevShell } from './tauri-dev-shell.mjs';
import { nativeHostTarget } from './tauri-dev-shell-stage.mjs';

const phases = [
  'workflow',
  'before',
  'prepared',
  'after',
  'replace-before',
  'replace-after',
];
export function validGitStagingMarker(value, phase) {
  const published = phase === 'after' || phase === 'replace-after';
  const expected = {
    schemaVersion: 1,
    phase,
    status: 'passed',
    restartCount: ['before', 'prepared', 'after'].includes(phase) ? 1 : 0,
    revision: phase === 'workflow' ? 6 : published ? 1 : 0,
    events: phase === 'workflow' ? 6 : 0,
    slot: published ? 'b' : 'a',
    monacoVerified: true,
    stagingVerified: true,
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
    throw new DevShellLaunchError('git-staging', 'arguments');
  await buildDevShellSmokeBundle();
  await probeGitStagingSandbox();
  console.log(JSON.stringify({ sandboxVerified: true }));
  for (const phase of phases) {
    console.log(JSON.stringify({ phase, status: 'checking' }));
    const { result, sourceDigestUnchanged } = await runDevShell(
      { fixtureGitStaging: true, smoke: true },
      { gitStagingSmoke: phase },
    );
    if (!sourceDigestUnchanged || !validGitStagingMarker(result, phase))
      throw new DevShellLaunchError('git-staging', 'invalid-result');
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
        : 'Packaged staging verification failed.',
    );
    process.exitCode = 1;
  });
}
