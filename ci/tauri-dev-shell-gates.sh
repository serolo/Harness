#!/usr/bin/env bash
# Opt-in gate for the disposable full-renderer Tauri development shell.
set -euo pipefail

cd "$(dirname "$0")/.."

mode="${1:-all}"
if [[ "$mode" != "all" && "$mode" != "--local" ]]; then
  echo "usage: bash ci/tauri-dev-shell-gates.sh [--local]" >&2
  exit 2
fi

manifest="spikes/tauri-dev-shell/src-tauri/Cargo.toml"

bash ci/tauri-workspace-lifecycle-gates.sh --embedded

echo "==> tauri_dev_shell_typescript"
npm run tauri:dev:typecheck
node scripts/vitest-electron.mjs run \
  src/renderer/ipc/index.test.ts \
  src/renderer/features/chat/Composer.test.tsx \
  spikes/tauri-dev-shell/src/transport.test.ts \
  src/main/tauri/devShellGithub.test.ts \
  src/main/tauri/devShellSidecar.test.ts \
  src/main/tauri/devShellPty.test.ts \
  src/main/tauri/devShellWorkspace.test.ts \
  src/main/ipc/readModelRoutes.test.ts \
  src/main/db/profileSnapshot.test.ts \
  src/main/pty/index.test.ts \
  src/preload/index.test.ts \
  scripts/tauri-dev-shell-stage.test.ts \
  scripts/tauri-dev-shell.test.ts \
  scripts/tauri-dev-shell-smoke.test.ts \
  scripts/tauri-dev-shell-workspace-smoke.test.ts \
  scripts/tauri-dev-shell-github-smoke.test.ts
npm run tauri:dev:frontend:build

echo "==> tauri_dev_shell_rust"
cargo fmt --manifest-path "$manifest" --check
cargo clippy --manifest-path "$manifest" --all-targets -- -D warnings
cargo test --manifest-path "$manifest"

echo "==> tauri_dev_shell_capability"
node --input-type=module <<'NODE'
import { readFile } from 'node:fs/promises';

const capability = JSON.parse(
  await readFile(
    'spikes/tauri-dev-shell/src-tauri/capabilities/main.json',
    'utf8',
  ),
);
const expected = new Set([
  'allow-dev-shell-invoke',
  'allow-dev-shell-stream-start',
  'allow-dev-shell-stream-cancel',
]);
if (
  capability.identifier !== 'main' ||
  JSON.stringify(capability.windows) !== JSON.stringify(['main']) ||
  capability.permissions.length !== expected.size ||
  capability.permissions.some((permission) => !expected.has(permission))
) {
  throw new Error('Tauri dev-shell capability exceeds its reviewed allowlist');
}
NODE

echo "==> tauri_dev_shell_boundary"
test ! -d src-tauri
test -z "$(git diff -- src/shared src/preload src/main/pty src/main/integrations src/main/update)"
test -z "$(git diff -- spikes/tauri-shell spikes/tauri-sidecar spikes/tauri-read-model spikes/tauri-promotion)"
if rg -n 'window\.api\.' src/renderer --glob '!**/*.test.*' | grep -v '^src/renderer/ipc/transport.ts:'; then
  echo "renderer feature bypasses the runtime-neutral IPC facade" >&2
  exit 1
fi

if [[ "$mode" == "all" ]]; then
  echo "==> tauri_dev_shell_native_smoke"
  npm run tauri:dev:workspace:smoke
fi

echo "==> electron_regression"
bash ci/harness-gates.sh
