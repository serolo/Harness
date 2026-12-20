#!/usr/bin/env bash
# Opt-in gate for the disposable copied-profile Tauri read-model proof.
set -euo pipefail

cd "$(dirname "$0")/.."

if [ -f "$HOME/.cargo/env" ]; then
  # shellcheck disable=SC1091 -- rustup creates this host-local environment file.
  source "$HOME/.cargo/env"
fi

manifest="spikes/tauri-read-model/src-tauri/Cargo.toml"
app="spikes/tauri-read-model/src-tauri/target/release/bundle/macos/Harness Tauri Read Model Spike.app"
target="$(rustc --print host-tuple)"

echo "==> tauri_read_model_typescript"
npm run tauri:read-model:typecheck
node scripts/vitest-electron.mjs run \
  src/main/db/openAtPath.test.ts \
  src/main/db/profileSnapshot.test.ts \
  src/main/ipc/readModelRoutes.test.ts \
  src/main/ipc/readModelRoutes.regression.test.ts \
  src/main/tauri/readModelSidecar.test.ts \
  scripts/tauri-read-model-stage.test.ts \
  scripts/tauri-read-model-smoke.test.ts
npm run tauri:read-model:frontend:build

echo "==> tauri_read_model_rust"
cargo fmt --manifest-path "$manifest" --check
cargo clippy --manifest-path "$manifest" --all-targets -- -D warnings
cargo test --manifest-path "$manifest"

echo "==> tauri_read_model_capability"
node --input-type=module <<'NODE'
import { readFile } from 'node:fs/promises';

const capability = JSON.parse(
  await readFile('spikes/tauri-read-model/src-tauri/capabilities/main.json', 'utf8'),
);
const expected = new Set([
  'allow-read-model-call',
  'allow-read-model-run-proof',
  'allow-read-model-status',
]);
if (
  capability.identifier !== 'main' ||
  JSON.stringify(capability.windows) !== JSON.stringify(['main']) ||
  capability.permissions.length !== expected.size ||
  capability.permissions.some((permission) => !expected.has(permission))
) {
  throw new Error('Tauri read-model capability exceeds its reviewed allowlist');
}
NODE

echo "==> tauri_read_model_package_smoke"
npm run tauri:read-model:stage -- --target "$target"
npm run tauri:read-model:build
/usr/bin/codesign --force --deep --sign - "$app"
/usr/bin/codesign --verify --deep --strict --verbose=2 "$app"
npm run tauri:read-model:smoke -- --app "$(pwd)/$app" --scenario all

echo "==> electron_regression"
# Target staging is isolated, but the full regression must always begin from the
# repository's Electron ABI rather than inheriting any host-Node native state.
npm run rebuild
bash ci/harness-gates.sh
