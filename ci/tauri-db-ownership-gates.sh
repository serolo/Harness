#!/usr/bin/env bash
# Local checks for the disposable Electron/Tauri database ownership proof.
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ "${1:---local}" != '--local' || "$#" -gt 1 ]]; then
  echo "usage: $0 [--local]" >&2
  exit 2
fi
if [[ -f "$HOME/.cargo/env" ]]; then
  # shellcheck disable=SC1091
  source "$HOME/.cargo/env"
fi

manifest=spikes/tauri-promotion/src-tauri/Cargo.toml
npm run tauri:promotion:typecheck
node scripts/vitest-electron.mjs run \
  scripts/tauri-db-ownership-smoke.test.ts \
  scripts/tauri-promotion-stage.test.ts \
  scripts/tauri-dev-shell-profile-smoke.test.ts \
  src/main/db/openAtPath.test.ts \
  src/main/db/profileSnapshot.test.ts \
  spikes/tauri-promotion/sidecar/main.test.ts
cargo fmt --manifest-path "$manifest" --check
cargo clippy --manifest-path "$manifest" --all-targets -- -D warnings
cargo test --manifest-path "$manifest"

test ! -e src-tauri
protected=(src/shared src/preload src/main/index.ts src/main/db electron-builder.yml electron-builder.release.yml electron.vite.config.ts)
git diff --quiet HEAD -- "${protected[@]}"
test -z "$(git ls-files --others --exclude-standard -- "${protected[@]}")"
node --input-type=module <<'NODE'
import { readFileSync } from 'node:fs';
const cap = JSON.parse(readFileSync('spikes/tauri-promotion/src-tauri/capabilities/main.json'));
if (
  cap.identifier !== 'main' ||
  JSON.stringify(cap.windows) !== '["main"]' ||
  JSON.stringify([...cap.permissions].sort()) !== '["allow-promotion-run-proof","allow-promotion-status"]'
) {
  throw new Error('promotion WebView capability mismatch');
}
NODE
git diff --check
