import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runDevShell } from './tauri-dev-shell.mjs';

export function assertDailyLaunch(args, env) {
  if (
    args.length ||
    Object.keys(env).some((name) =>
      /^(HARNESS_TAURI_|TAURI_CONFIG$)/i.test(name),
    )
  ) {
    throw new Error(
      'Run npm run dev without flags or Tauri session overrides.',
    );
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    assertDailyLaunch(process.argv.slice(2), process.env);
    await runDevShell();
  } catch (error) {
    console.error(
      error instanceof Error
        ? error.message
        : 'Tauri development launch failed.',
    );
    process.exitCode = 1;
  }
}
