#!/usr/bin/env bash
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"

echo '==> tauri_repository_reviewed_baseline'
node scripts/tauri-baseline-inventory.mjs --reviewed-01-09

echo '==> tauri_repository_tests'
node scripts/vitest-electron.mjs run \
  scripts/tauri-baseline-inventory.test.ts \
  scripts/tauri-profile-migrate.test.ts \
  scripts/tauri-dev-shell.test.ts \
  scripts/tauri-dev-shell-stage.test.ts \
  scripts/tauri-dev-shell-profile-smoke.test.ts \
  scripts/tauri-dev-shell-repository-smoke.test.ts \
  src/main/tauri/profileMigration.test.ts \
  src/main/tauri/importedProfileRead.test.ts \
  src/main/tauri/devShellSidecar.test.ts \
  src/renderer/app/ImportedProfile.test.tsx \
  spikes/tauri-dev-shell/src/transport.test.ts

echo '==> tauri_repository_types_and_build'
npm run tauri:dev:typecheck
npm run tauri:dev:frontend:build

echo '==> tauri_repository_rust'
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
cargo fmt --manifest-path "$manifest" --check
cargo clippy --manifest-path "$manifest" --all-targets -- -D warnings
cargo test --manifest-path "$manifest"

echo '==> tauri_08_native_regression'
npm run tauri:dev:workspace:smoke

echo '==> tauri_09_imported_regression'
npm run tauri:dev:profile:smoke

echo '==> tauri_10_packaged_repository_read'
npm run tauri:dev:repository:smoke

echo '==> tauri_repository_static_boundary'
test ! -e src-tauri
git diff --check
git diff --cached --check
baseline=af35da7ce309b90cf3a092aad5413fe372baca92
protected=(src/shared src/preload spikes/tauri-dev-shell/src-tauri/capabilities/main.json)
if ! git diff --quiet "$baseline" -- "${protected[@]}" ||
  ! git diff --cached --quiet "$baseline" -- "${protected[@]}"; then
  echo 'Tauri 10A changed a protected boundary.' >&2
  exit 1
fi

echo 'Tauri repository-read fixture gates passed.'
