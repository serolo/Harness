#!/usr/bin/env bash
# Focused gate for the disposable, read-only Tauri GitHub slice.
set -euo pipefail

cd "$(dirname "$0")/.."

mode="${1:-all}"
if [[ "$mode" != "all" && "$mode" != "--local" && "$mode" != "--authenticated" ]]; then
  echo "usage: bash ci/tauri-github-read-gates.sh [--local|--authenticated]" >&2
  exit 2
fi

manifest="spikes/tauri-dev-shell/src-tauri/Cargo.toml"

echo "==> tauri_github_read_typescript"
npm run tauri:dev:typecheck
node scripts/vitest-electron.mjs run \
  src/main/tauri/devShellGithub.test.ts \
  src/main/tauri/devShellSidecar.test.ts \
  spikes/tauri-dev-shell/src/transport.test.ts \
  src/renderer/features/github/useWorkspacePr.test.tsx \
  src/renderer/features/github/usePullRequestWorkspace.test.tsx \
  src/renderer/features/github/PullRequestPanel.test.tsx \
  scripts/tauri-dev-shell-stage.test.ts \
  scripts/tauri-dev-shell.test.ts \
  scripts/tauri-dev-shell-smoke.test.ts \
  scripts/tauri-dev-shell-github-smoke.test.ts \
  scripts/tauri-baseline-inventory.test.ts
npm run tauri:dev:frontend:build

echo "==> tauri_github_read_rust"
cargo fmt --manifest-path "$manifest" --check
cargo clippy --manifest-path "$manifest" --all-targets -- -D warnings
cargo test --manifest-path "$manifest"

echo "==> tauri_github_read_boundary"
test ! -d src-tauri
test -z "$(git diff -- src/shared src/preload src/main/integrations/github src/main/integrations/secrets.ts)"
# Earlier, still-uncommitted Tauri phases deliberately changed Electron's read-model registrations.
# In this cumulative worktree, enforce Tauri 07's narrower promise: no GitHub-sensitive Electron
# registration line may be added or removed by this phase.
if git diff --unified=0 -- src/main/ipc/register.ts \
  | rg -q '^[+-][^+-].*(github:|GithubClient|githubClient|ghCli|PrWorkflow)'; then
  echo "Tauri GitHub read support changed the Electron GitHub registration boundary" >&2
  exit 1
fi
node scripts/tauri-baseline-inventory.mjs

if [[ "$mode" == "all" ]]; then
  echo "==> tauri_github_read_offline_native_smoke"
  npm run tauri:dev:smoke
elif [[ "$mode" == "--authenticated" ]]; then
  if [[ -z "${HARNESS_TAURI_GITHUB_FIXTURE_REPO:-}" || -z "${HARNESS_TAURI_GITHUB_FIXTURE_PR:-}" ]]; then
    echo "authenticated smoke requires HARNESS_TAURI_GITHUB_FIXTURE_REPO and HARNESS_TAURI_GITHUB_FIXTURE_PR" >&2
    exit 2
  fi
  echo "==> tauri_github_read_authenticated_native_smoke"
  github_args=(
    --repo "$HARNESS_TAURI_GITHUB_FIXTURE_REPO"
    --pr "$HARNESS_TAURI_GITHUB_FIXTURE_PR"
  )
  if [[ -n "${HARNESS_TAURI_GITHUB_FIXTURE_BRANCH:-}" ]]; then
    github_args+=(--branch "$HARNESS_TAURI_GITHUB_FIXTURE_BRANCH")
  fi
  if [[ -n "${HARNESS_TAURI_GITHUB_FIXTURE_RESOLUTION:-}" ]]; then
    github_args+=(--resolution "$HARNESS_TAURI_GITHUB_FIXTURE_RESOLUTION")
  fi
  npm run tauri:dev:github:smoke -- "${github_args[@]}"
fi
