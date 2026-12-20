#!/usr/bin/env bash
# Opt-in gate for the disposable Tauri sidecar/runtime spike. Target downloads,
# native staging, and packaged execution deliberately remain outside ordinary CI.
set -euo pipefail

cd "$(dirname "$0")/.."

if [ -f "$HOME/.cargo/env" ]; then
  # shellcheck disable=SC1091 -- rustup creates this host-local environment file.
  source "$HOME/.cargo/env"
fi

manifest="spikes/tauri-sidecar/src-tauri/Cargo.toml"
app="spikes/tauri-sidecar/src-tauri/target/release/bundle/macos/Harness Tauri Sidecar Spike.app"
target="$(rustc --print host-tuple)"

echo "==> tauri_sidecar_typescript"
npm run tauri:sidecar:typecheck
node scripts/vitest-electron.mjs run \
  scripts/tauri-sidecar-stage.test.ts \
  scripts/tauri-sidecar-smoke.test.ts \
  spikes/tauri-sidecar/sidecar/src/protocol.test.ts \
  spikes/tauri-sidecar/sidecar/src/review-smoke.test.ts \
  spikes/tauri-sidecar/sidecar/src/registry.test.ts \
  spikes/tauri-sidecar/sidecar/src/sqlite.test.ts \
  spikes/tauri-sidecar/sidecar/src/pty.test.ts
npm run tauri:sidecar:frontend:build

echo "==> tauri_sidecar_rust"
cargo fmt --manifest-path "$manifest" --check
cargo clippy --manifest-path "$manifest" --all-targets -- -D warnings
cargo test --manifest-path "$manifest"

echo "==> tauri_sidecar_capability"
node --input-type=module <<'NODE'
import { readFile } from 'node:fs/promises';

const path = 'spikes/tauri-sidecar/src-tauri/capabilities/main.json';
const capability = JSON.parse(await readFile(path, 'utf8'));
const expected = new Set([
  'allow-sidecar-run-proof',
  'allow-sidecar-start',
  'allow-sidecar-status',
]);
if (
  capability.identifier !== 'main' ||
  JSON.stringify(capability.windows) !== JSON.stringify(['main']) ||
  capability.permissions.length !== expected.size ||
  capability.permissions.some((permission) => !expected.has(permission))
) {
  throw new Error('Tauri sidecar capability exceeds its reviewed allowlist');
}
NODE

echo "==> tauri_sidecar_package_smoke"
npm run tauri:sidecar:stage -- --target "$target"
npm run tauri:sidecar:build
/usr/bin/codesign --force --deep --sign - "$app"
/usr/bin/codesign --verify --deep --strict --verbose=2 "$app"
npm run tauri:sidecar:smoke -- --app "$(pwd)/$app"

echo "==> electron_regression"
bash ci/harness-gates.sh
