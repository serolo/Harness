#!/usr/bin/env bash
# Opt-in gate for the synthetic-only Tauri workspace lifecycle proof.
set -euo pipefail

cd "$(dirname "$0")/.."

mode="${1:-all}"
if [[ "$mode" != "all" && "$mode" != "--local" && "$mode" != "--embedded" && "$mode" != "--entry-only" && "$mode" != "--native-evidence" ]]; then
  echo "usage: bash ci/tauri-workspace-lifecycle-gates.sh [--entry-only|--local|--native-evidence|--embedded]" >&2
  exit 2
fi

echo "==> tauri_workspace_reviewed_baseline"
node scripts/tauri-baseline-inventory.mjs --reviewed-01-07
test ! -d src-tauri
test -z "$(git diff -- src/shared src/preload spikes/tauri-dev-shell/src-tauri/capabilities)"

if [[ "$mode" == "--embedded" || "$mode" == "--entry-only" ]]; then
  exit 0
fi

if [[ "$mode" == "--native-evidence" ]]; then
  echo "==> tauri_workspace_native_smoke"
  npm run tauri:dev:workspace:smoke
  exit 0
fi

manifest="spikes/tauri-dev-shell/src-tauri/Cargo.toml"

echo "==> tauri_workspace_typescript"
npm run tauri:dev:typecheck
node scripts/vitest-electron.mjs run \
  scripts/tauri-baseline-inventory.test.ts \
  scripts/tauri-dev-shell-stage.test.ts \
  scripts/tauri-dev-shell.test.ts \
  scripts/tauri-dev-shell-smoke.test.ts \
  scripts/tauri-dev-shell-workspace-smoke.test.ts \
  spikes/tauri-dev-shell/src/transport.test.ts \
  src/main/ipc/readModelRoutes.test.ts \
  src/main/tauri/devShellPty.test.ts \
  src/main/tauri/devShellSidecar.test.ts \
  src/main/tauri/devShellWorkspace.test.ts
npm run tauri:dev:frontend:build

echo "==> tauri_workspace_rust"
cargo fmt --manifest-path "$manifest" --check
cargo clippy --manifest-path "$manifest" --all-targets -- -D warnings
cargo test --manifest-path "$manifest"

echo "==> tauri_workspace_capability"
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
  throw new Error('Tauri workspace capability exceeds its reviewed allowlist');
}
NODE

if [[ "$mode" == "all" ]]; then
  echo "==> tauri_workspace_native_smoke"
  npm run tauri:dev:workspace:smoke
fi
