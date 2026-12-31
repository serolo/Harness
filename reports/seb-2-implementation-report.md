# SEB-2 implementation report

Single-agent execution of [the plan](../plans/seb-2-plan.md) on automation/SEB-2, rebased onto c5e9dae (version bump only). No installed app, live profile, real workspace, user configuration or external issue was changed.

## Delivered behavior

- The [CLI guide](../docs/cli/README.md#saved-workspace-scripts) maps five CLI commands and MCP tools to the v1 methods, scopes, identifiers and retry rules.
- Main uses the existing terminal action resolver, workspace environment and PtyService. Only saved custom actions can enter the execution table. Desktop displays the same host execution in a run-output tab. The table retains active executions and 100 completions for the Desktop session. Starts accept up to 100 idle scripts. Setup and archive remain separate.
- The control adapter binds approvals to the project, workspace, checkout and selected actions. Only IDs enter the write result in the existing request ledger. The frozen shared IPC map has additions only. No schema migration or new dependency.
- The [self-review](seb-2-review.md) identifies the required human review and remaining limitations.

## Reproduction

The Mac used Node v22.24.0 and the repository lockfiles. The first sandboxed npm install encountered a cache permission error. npm ci then completed including native rebuild. The commands below show the successful install and the validation sequence. Run the large gates sequentially because the dependency dry run executes the native postinstall.

```sh
export PATH="$HOME/.nvm/versions/node/v22.24.0/bin:$PATH"
node -v
git ls-remote --heads origin main
git diff --stat HEAD origin/main
git rebase origin/main
npm ci --prefer-offline --no-audit
node_modules/.bin/tsc -b
node scripts/vitest-electron.mjs run src/main/control/server.test.ts
(
  cd crates
  cargo fmt --all -- --check
  cargo clippy --workspace --all-targets --locked -- -D warnings
  cargo test --workspace --locked
  cargo build --workspace --locked
  cargo build --locked --bin harness
)
(
  export HOME=/tmp/seb2-home-59120
  HARNESS_TEST_CLI="$PWD/crates/target/debug/harness" node scripts/vitest-electron.mjs run src/main/control src/main/pty src/renderer/features/terminal
  npm run check
  npm run test:e2e -- e2e/script-groups.spec.ts
  bash ci/harness-gates.sh
)
git diff --check
```

Use a fresh temporary HOME for a new run. The smoke test creates additional disposable socket, checkout and credential fixtures. The installed CLI and Keychain are never used.

## Verification

- Rust formatting, Clippy with warnings denied, 34 tests, workspace build and harness binary build passed.
- Focused Electron run with the debug CLI passed 256 tests with one skip across 21 files. src/main/control/scripts.test.ts tests real PTYs, a child process, exit 0 and 7, working directory and environment, manual and grouped execution, two workspaces, agent isolation, grant denial and expiry, stale settings and checkout, timeout, safe retries and separate automatic approvals. The smoke test starts via CLI, retries via stdio MCP, compares snapshots and stops through both clients. TerminalPanel.test.tsx checks the host tab updates without reopening the PTY.
- One overlapping check failed during the native rebuild because the SQLite binding was temporarily unavailable. Final validation ran sequentially.
- Sequential npm run check passed typechecking, lint, 2,577 tests with 18 skips and the Electron build. The Playwright script-groups case passed in an isolated Desktop profile.
- bash ci/harness-gates.sh exited 0. Formatting, lint, typecheck, 2,577 passing tests with 18 skips, build, dispatch isolation and dependency verification passed. The nonblocking audit reported 49 vulnerabilities (23 moderate, 19 high, 7 critical). No dependency versions were changed.
- After the final rebuild, `HOME=/tmp/seb2-home-59120 HARNESS_TEST_CLI="$PWD/crates/target/debug/harness" node scripts/vitest-electron.mjs run src/main/control` passed all 222 tests, including the CLI/MCP smoke. git diff --check passed.

## Review corrections on bccad704b38e791a696098aef9f2b3dd378e1166

The four regressions first failed on the original implementation. The failure run used `HOME=/tmp/seb2-home-59120 node scripts/vitest-electron.mjs run src/main/control/scripts.test.ts` with the new cases added and no production changes. The observed failures were a successful launch while archive was paused, an unusable catalog, loss of the last completion and a live child after successful stop.

The first focused rerun with the debug CLI passed 81 tests in control/scripts.test.ts and workspace/index.test.ts. The expanded run covered Desktop IPC, PTY, workspace, terminal and control tests and passed 489 tests with three skips. The [review](seb-2-review.md#follow-up-to-independent-review-of-bccad70) records the changes and remaining review requirements.

Commands used for the follow-up, under Node 22.24.0 in the isolated worktree, in order after the initial regression check

```sh
export PATH="$HOME/.nvm/versions/node/v22.24.0/bin:$PATH"
HOME=/tmp/seb2-home-59120 HARNESS_TEST_CLI="$PWD/crates/target/debug/harness" node scripts/vitest-electron.mjs run src/main/control/scripts.test.ts src/main/workspace/index.test.ts
node_modules/.bin/tsc -b
node_modules/.bin/eslint $(git ls-files -mo --exclude-standard | grep -E '\.ts$')
HOME=/tmp/seb2-home-59120 HARNESS_TEST_CLI="$PWD/crates/target/debug/harness" node scripts/vitest-electron.mjs run src/main/control src/main/pty src/main/workspace src/main/ipc src/renderer/features/terminal
(
  cd crates
  cargo fmt --all -- --check
  cargo clippy --workspace --all-targets --locked -- -D warnings
  cargo test --workspace --locked
  cargo build --workspace --locked
  cargo build --locked --bin harness
)
(
  export HOME=/tmp/seb2-home-59120
  npm run check
  npm run test:e2e -- e2e/script-groups.spec.ts
  bash ci/harness-gates.sh
  HARNESS_TEST_CLI="$PWD/crates/target/debug/harness" node scripts/vitest-electron.mjs run src/main/control
)
git diff --check
```

Rust fmt, Clippy, all 34 tests and both build commands passed. An intermediate lint check flagged a constant loop condition in ScriptTree. The loop now has an explicit time bound and the lint rerun passed.

Both npm run check and the full gate passed with 2,585 tests passing and 18 skipped. The isolated Playwright group case passed. The full gate returned zero, including dispatch isolation and dependency verification. The advisory audit repeated the prior 49 findings (23 moderate, 19 high, 7 critical). The final post-rebuild control suite passed 226 tests across 16 files, including the real CLI and MCP fixture. No live pairing or external changes were made.

## Second review verification on 59e2aeb

The local origin/main base c5e9dae (0.0.20) is an ancestor. The five new cases reproduced all four findings before the fix (5 failed, 13 passed, 1 skipped). The focused rerun passed 31 tests. Expanded coverage passed 549 tests with 3 skipped. The commands below ran sequentially with Node v22.24.0. The HOME path file points to the isolated test home /tmp/seb2-home-59120.

```sh
export PATH="$HOME/.nvm/versions/node/v22.24.0/bin:$PATH"
# Regression reproduction before the fixes
HOME=$(cat /tmp/seb2-home-path) node scripts/vitest-electron.mjs run src/main/control/scripts.test.ts src/renderer/features/terminal/scriptTabs.test.ts
# Focused check after the fixes
HOME=$(cat /tmp/seb2-home-path) HARNESS_TEST_CLI="$PWD/crates/target/debug/harness" node scripts/vitest-electron.mjs run src/main/control/scripts.test.ts src/renderer/features/terminal/scriptTabs.test.ts src/main/workspace/setupSteps.test.ts src/main/process/registry.test.ts
# Expanded checks after adding cleanup and reconciliation assertions
node_modules/.bin/prettier --write $(git ls-files -mo --exclude-standard |grep -E '\.ts$')
node_modules/.bin/tsc -b
node_modules/.bin/eslint $(git ls-files -mo --exclude-standard |grep -E '\.ts$')
HOME=$(cat /tmp/seb2-home-path) HARNESS_TEST_CLI="$PWD/crates/target/debug/harness" node scripts/vitest-electron.mjs run src/main/control src/main/pty src/main/process src/main/shutdown.test.ts src/main/workspace src/main/ipc src/renderer/features/terminal src/renderer/features/sidebar/Sidebar.test.tsx
(cd crates && cargo fmt --all -- --check && cargo clippy --workspace --all-targets --locked -- -D warnings && cargo test --workspace --locked && cargo build --workspace --locked && cargo build --locked --bin harness)
(
  export HOME=$(cat /tmp/seb2-home-path)
  npm run check
  npm run test:e2e -- e2e/script-groups.spec.ts
  bash ci/harness-gates.sh
  HARNESS_TEST_CLI="$PWD/crates/target/debug/harness" node scripts/vitest-electron.mjs run src/main/control
)
git diff --check
git diff --cached --check
```

TypeScript, lint, Rust formatting and Clippy passed. All 34 Rust tests and both builds passed. The npm check and repository gate each passed with 2,590 tests passing and 18 skipped. Playwright passed the script-group case. Dispatch isolation and dependency verification passed. The advisory audit reported 49 vulnerabilities (23 moderate, 19 high, 7 critical). The post-rebuild control suite passed all 229 tests, including the compiled CLI and stdio MCP smoke test with one disposable grant. The smoke test checks discovery, shared request replay, matching observations, single stop and workspace stop-all.

Verification used isolated fixtures on macOS. No installed application permissions, live pairing, live workspace or user settings were used or modified. Windows shutdown and signed application behavior remain unverified. Human security review is still required.
