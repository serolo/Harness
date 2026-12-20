#!/usr/bin/env bash
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"

echo '==> tauri_profile_reviewed_baseline'
node scripts/tauri-baseline-inventory.mjs --reviewed-01-08

echo '==> tauri_profile_tests'
node scripts/vitest-electron.mjs run \
  scripts/tauri-baseline-inventory.test.ts \
  scripts/tauri-profile-migrate.test.ts \
  scripts/tauri-dev-shell.test.ts \
  scripts/tauri-dev-shell-stage.test.ts \
  scripts/tauri-dev-shell-profile-smoke.test.ts \
  src/main/tauri/profileMigration.test.ts \
  src/main/tauri/importedProfileRead.test.ts \
  src/main/tauri/devShellSidecar.test.ts \
  src/renderer/app/ImportedProfile.test.tsx \
  spikes/tauri-dev-shell/src/transport.test.ts

echo '==> tauri_profile_types_and_build'
npm run tauri:dev:typecheck
npm run tauri:dev:frontend:build

echo '==> tauri_profile_rust'
cargo fmt --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --check
cargo clippy --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml

echo '==> tauri_08_native_regression'
npm run tauri:dev:workspace:smoke

echo '==> tauri_09_native_imported_profile'
npm run tauri:dev:profile:smoke

echo '==> tauri_profile_static_boundary'
test ! -e src-tauri
git diff --check
if git diff --name-only b45385ecaf6788eff7802321a9846b2b515a975e -- \
  src/shared src/preload spikes/tauri-dev-shell/src-tauri/capabilities/main.json | grep -q .; then
  echo 'Tauri 09 changed a protected boundary.' >&2
  exit 1
fi

echo 'Tauri profile migration gates passed (real-profile rehearsal remains PENDING).'
