#!/usr/bin/env bash
# Opt-in gate for the disposable Tauri shell/transport spike. This is intentionally
# separate from FULL_GATES until every blocking CI host has the pinned Rust toolchain.
set -euo pipefail

cd "$(dirname "$0")/.."

if [ -f "$HOME/.cargo/env" ]; then
  # shellcheck disable=SC1091 -- rustup creates this host-local environment file.
  source "$HOME/.cargo/env"
fi

manifest="spikes/tauri-shell/src-tauri/Cargo.toml"
app="spikes/tauri-shell/src-tauri/target/release/bundle/macos/Harness Tauri Transport Spike.app"

echo "==> tauri_spike_frontend"
npm run tauri:spike:typecheck
node scripts/vitest-electron.mjs run \
  spikes/tauri-shell/src/transport.test.ts \
  scripts/tauri-spike-smoke.test.ts
npm run tauri:spike:frontend:build

echo "==> tauri_spike_rust"
cargo fmt --manifest-path "$manifest" --check
cargo clippy --manifest-path "$manifest" --all-targets -- -D warnings
cargo test --manifest-path "$manifest"

echo "==> tauri_spike_capability"
node --input-type=module <<'NODE'
import { readFile } from 'node:fs/promises';

const path = 'spikes/tauri-shell/src-tauri/capabilities/main.json';
const capability = JSON.parse(await readFile(path, 'utf8'));
const expected = new Set([
  'allow-spike-broker-invoke',
  'allow-spike-event-subscribe',
  'allow-spike-event-unsubscribe',
  'allow-spike-stream-start',
  'allow-spike-stream-cancel',
  'core:event:allow-listen',
  'core:event:allow-unlisten',
]);
if (
  capability.identifier !== 'main' ||
  JSON.stringify(capability.windows) !== JSON.stringify(['main']) ||
  capability.permissions.length !== expected.size ||
  capability.permissions.some((permission) => !expected.has(permission))
) {
  throw new Error('Tauri spike capability exceeds its reviewed allowlist');
}
NODE

echo "==> tauri_spike_package_smoke"
npm run tauri:spike:build
npm run tauri:spike:smoke -- --app "$(pwd)/$app"

echo "==> electron_regression"
bash ci/harness-gates.sh
