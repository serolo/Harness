import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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

export function launchLocal(args, env, run = execFileSync) {
  assertDailyLaunch(args, env);
  const cwd = fileURLToPath(new URL('../', import.meta.url));
  const options = { cwd, stdio: 'inherit', env };
  run('npm', ['run', 'build'], options);
  run(
    '/usr/bin/open',
    ['apps/local/src-tauri/target/debug/bundle/macos/Harness Local.app'],
    options,
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    launchLocal(process.argv.slice(2), process.env);
  } catch (error) {
    console.error(
      error instanceof Error
        ? error.message
        : 'Tauri development launch failed.',
    );
    process.exitCode = 1;
  }
}
