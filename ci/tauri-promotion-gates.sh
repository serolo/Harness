#!/usr/bin/env bash
# Opt-in gates for the disposable Tauri promotion-readiness candidate.
set -euo pipefail

cd "$(dirname "$0")/.."

if [ -f "$HOME/.cargo/env" ]; then
  # shellcheck disable=SC1091 -- rustup creates this host-local environment file.
  source "$HOME/.cargo/env"
fi

mode="${1:---local}"
manifest="spikes/tauri-promotion/src-tauri/Cargo.toml"

run_local() {
  echo "==> tauri_promotion_typescript"
  npm run tauri:promotion:typecheck
  node scripts/vitest-electron.mjs run \
    scripts/benchmark-desktop.test.ts \
    scripts/benchmark-provenance.test.ts \
    scripts/tauri-benchmark-compare.test.ts \
    scripts/tauri-promotion-stage.test.ts \
    scripts/tauri-promotion-smoke.test.ts \
    scripts/tauri-update-fixtures.test.ts
  npm run tauri:promotion:frontend:build

  echo "==> tauri_promotion_rust"
  cargo fmt --manifest-path "$manifest" --check
  cargo clippy --manifest-path "$manifest" --all-targets -- -D warnings
  cargo test --manifest-path "$manifest"

  echo "==> tauri_promotion_boundary"
  test ! -d src-tauri
  test -z "$(git diff -- src/shared src/preload src/renderer src/main/integrations src/main/update)"
  test -z "$(git ls-files --others --exclude-standard -- src/shared src/preload src/renderer src/main/integrations src/main/update)"
  node --input-type=module <<'NODE'
import { readFile } from 'node:fs/promises';

const capability = JSON.parse(
  await readFile('spikes/tauri-promotion/src-tauri/capabilities/main.json', 'utf8'),
);
const expected = new Set([
  'allow-promotion-status',
  'allow-promotion-run-proof',
]);
if (
  capability.identifier !== 'main' ||
  JSON.stringify(capability.windows) !== JSON.stringify(['main']) ||
  capability.permissions.length !== expected.size ||
  capability.permissions.some((permission) => !expected.has(permission))
) {
  throw new Error('promotion capability exceeds the reviewed boundary');
}
NODE
}

run_package_smoke() {
  local target
  target="$(rustc --print host-tuple)"
  case "$target" in
    aarch64-apple-darwin|x86_64-apple-darwin) ;;
    *) echo "package smoke requires a native macOS target" >&2; exit 1 ;;
  esac

  echo "==> tauri_promotion_native_package_${target}"
  HARNESS_TAURI_PROMOTION_SOURCE_COMMIT="$(git rev-parse HEAD)" \
    HARNESS_TAURI_PROMOTION_BUILD_CLASS="local-proof" \
    npm run tauri:promotion:stage -- --target "$target"
  npm run tauri:promotion:build -- --target "$target"
  local app
  app="$(pwd)/spikes/tauri-promotion/src-tauri/target/$target/release/bundle/macos/Harness Tauri Promotion Proof.app"
  npm run tauri:promotion:smoke -- --app "$app" --scenario all
}

case "$mode" in
  --local)
    run_local
    ;;
  --package-smoke)
    run_package_smoke
    ;;
  --all)
    run_local
    run_package_smoke
    ;;
  *)
    echo "usage: $0 [--local|--package-smoke|--all]" >&2
    exit 2
    ;;
esac
