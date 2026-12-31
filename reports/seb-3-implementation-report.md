# SEB-3 — Workspace Setup through MCP and CLI

## Reproduction

Base `c5e9dae819abd2a59dd417c74fa2a59e06f2aefc` on macOS 15.7.5 arm64. Read-only inspection found Harness 0.0.20 (bundle version 0.0.20) and the installed launcher 0.1.0, SHA-256 `eb0fda8c60db784bee4af1ae7a64d5a010c57b7c05cb2a920c359c525b0a8ee3`. Version labels alone do not identify a source commit. No installed server connection or live project was used.

Before changing production code, the built Desktop creation stream wrote a worktree marker and the compiled CLI passed all four cases. The stdio MCP creation reported saved and ready, then failed the new assertion with `mcp-success: expected "runSetup" to be called 1 times, but got 0 times`. The original MCP adapter deliberately supplied an empty array and published it as the schema default. The control server interprets that value as a request to skip scripts. The CLI already preserved omission. A workspace deliberately created without setup (9484) is excluded from this evidence.

## Change and verification

The MCP adapter preserves absent, empty and named selections. The follow-up also updates Desktop approval for CLI and MCP. The CLI argument mapping, shared contract and database schema are unchanged. The tool description and CLI guide explain the compatibility change. A replay of a pre-update omitted MCP request should use an explicit empty list to match the original wire arguments.

The Playwright test configures project settings through the built app. The control fixture saves synthetic project settings in SQLite and loads them through SettingsService, uses real SQLite, Git, WorkspaceManager and runSetup, and supplies a temporary pairing credential at the private test socket. It simulates Desktop approval decisions. Debug clients bypass Keychain and signed-app checks. Both fixtures use the same marker command, project variables and WORKSPACE_PATH. Neither contacts external providers.

- Desktop, CLI and MCP write one line inside the new checkout on success.
- CLI and MCP persist before setup, then report ready after exit 0. Exit 7 preserves the marker and workspace with needs_attention and remediation, without a ready event. Script output stays off the control connection.
- Explicit skip and absent script create no marker. Identical requests return the same workspace and status without repeating approval or execution. MCP denial before reservation allows an approved retry with the same ID. Missing setup scope blocks omitted setup.

## Local commands

Node 22.24.0 and the repository's Rust 1.100.0 toolchain. The initial offline npm install failed during native compilation. The following cached install and Electron rebuild worked. Run each check sequentially from this worktree with a fresh temporary home for tests.

```sh
npm ci --offline --ignore-scripts --no-audit --no-fund
node node_modules/electron/install.js
npm run rebuild
(cd crates && cargo build --locked --offline --bin harness)
npm run build
(cd crates && cargo fmt --all -- --check && cargo clippy --workspace --all-targets --locked -- -D warnings && cargo test --workspace --locked && cargo build --locked --bin harness)
export HARNESS_TEST_CLI="$PWD/crates/target/debug/harness"
export HOME="$(mktemp -d /private/tmp/seb3-home.XXXXXX)"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
npm run test:e2e -- e2e/script-groups.spec.ts e2e/ipc.spec.ts
node scripts/vitest-electron.mjs run src/main/control
npm run check
bash ci/harness-gates.sh
```

The pre-fix focused command was `node scripts/vitest-electron.mjs run src/main/control/workspaceSetup.test.ts` with the debug binary exported. The initial sandbox blocked GUI launch and socket binding. Both ran with permission outside the sandbox against disposable fixtures.

## Initial results at 225123f

Rust formatting, warning-free Clippy, 33 Rust tests and debug build passed. All 213 control tests and 3 Playwright tests passed. Both npm run check and the full Harness gate exited 0 with 2,582 tests passing per run. The Windows PTY case and two opt-in Yarn smoke tests were skipped. All blocking gates passed. The advisory npm audit reported 49 findings (23 moderate, 19 high, 7 critical). No dependency or lockfile changes were made.

## Consent follow-up after review of 225123f

Before fixing the host, the four-file focused command failed five tests. The CLI callback lacked the project Setup disclosure, the base, Jira and current checkout adapters never requested resolved approval, and a changed named script proceeded instead of conflicting. After the fix, the focused suite including project storage passed 92 tests.

The approval fixture uses the real control server and temporary SQLite project settings. It edits the saved command within the approval callback, verifies the MCP request fails without calling the runner and retries the same ID successfully after restoring the configuration. Separate tests cover named command changes, denial before Jira lookup and read-only legacy settings preview. The existing signed application and native dialog remain outside this fixture.

Sequential follow-up checks used the same toolchains, isolated HOME, Git overrides and debug client export as above. Rust ran with the installed toolchain before setting the temporary HOME for npm commands.

```sh
node scripts/vitest-electron.mjs run src/main/control/{workspaceSetup,workspaces,compat,server}.test.ts
node scripts/vitest-electron.mjs run src/main/control/{workspaceSetup,workspaces,compat,server}.test.ts src/main/settings/projectStore.test.ts
node_modules/.bin/tsc -b
(cd crates && cargo fmt --all -- --check && cargo clippy --workspace --all-targets --locked -- -D warnings && cargo test --workspace --locked && cargo build --locked --bin harness)
npm run check
node scripts/vitest-electron.mjs run src/main/control
npm run test:e2e -- e2e/script-groups.spec.ts e2e/ipc.spec.ts
bash ci/harness-gates.sh
```

All blocking checks passed. Rust formatting, Clippy, 33 tests and debug build succeeded. The cross-runtime control run passed 218 tests and Playwright passed 3. Both npm run check and the full Harness gate passed with 2,588 tests and the same 3 platform or opt-in skips per run. The advisory audit again reported 49 findings (23 moderate, 19 high, 7 critical). No dependencies changed.

## Monitoring follow-up after review of 727faeb

A synthetic Jira promise held the real control adapter after approval. Before the fix, operation.watch returned `not_found` during the lookup. With the fix, both a direct control read and the compiled stdio MCP get_operation tool return running with the resolving stage. The test covers omitted and named setup, an empty on-disk ledger while pending, concurrent duplicate rejection, stale settings, inactive requester, removal of project access, other grants, cursor resync and a same-ID retry through terminal replay. It stubs Jira and checkout for this test. The separate full creation fixture still uses real Git and Setup.

Commands ran sequentially with Node 22.24.0 and the isolation variables above for Node commands. Rust used the repository toolchain.

```sh
node scripts/vitest-electron.mjs run src/main/control/workspaceSetup.test.ts -t "observes approved Jira"
(cd crates && cargo fmt --all -- --check && cargo clippy --workspace --all-targets --locked -- -D warnings && cargo test --workspace --locked && cargo build --locked --bin harness)
node scripts/vitest-electron.mjs run src/main/control
npm run check
npm run test:e2e -- e2e/script-groups.spec.ts e2e/ipc.spec.ts
bash ci/harness-gates.sh
```

Rust formatting, Clippy, 33 tests and debug build passed. The control suite passed 219 tests and Playwright passed 3. Both npm run check and the full gate exited 0 with 2,589 tests passing and the same 3 skips. The advisory npm audit reported 49 findings (23 moderate, 19 high, 7 critical). No dependencies changed.

## Legacy settings follow-up after review of bc4917d

The pre-fix focused run had four failures. With no SQLite settings row, a valid legacy Setup and malformed local TOML, both compiled clients wrote the rejected marker under automatic approval. Desktop's strict import rejected the shared layer. Full effective settings comparisons also exposed mismatches for a schema-invalid local value and malformed user TOML.

Desktop migration and the read-only preview now share strict validation, existing-row precedence, concurrent-row recheck and the empty shared layer fallback. The preview exits before any migration writes or removal. Both paths pass an explicit project layer to the tolerant user, shared and local merge. The tests check that user defaults survive rejection, local overrides apply when valid and an existing SQLite row wins even when the local file is malformed.

The native CLI and real stdio MCP used a disposable automatically approved grant in the fixture. Neither ran the rejected script. Both skipped a valid script on explicit opt-out, then wrote exactly one accepted marker per checkout on omission. SQLite settings remained absent and the legacy file remained present. Repairing a malformed local layer during the synthetic Jira wait invalidated approval before checkout.

Commands ran sequentially using the same Node 22.24.0, isolated HOME, Git overrides and debug client export as above. Rust used the repository toolchain.

```sh
node scripts/vitest-electron.mjs run src/main/settings/projectStore.test.ts src/main/control/workspaceSetup.test.ts
node_modules/.bin/tsc -b
node_modules/.bin/eslint src/main/settings/projectStore{,.test}.ts src/main/control/workspaceSetup.test.ts
(cd crates && cargo fmt --all -- --check && cargo clippy --workspace --all-targets --locked -- -D warnings && cargo test --workspace --locked && cargo build --locked --bin harness)
node scripts/vitest-electron.mjs run src/main/control src/main/settings/projectStore.test.ts
npm run check
npm run test:e2e -- e2e/script-groups.spec.ts e2e/ipc.spec.ts
bash ci/harness-gates.sh
```

All blocking checks passed. Rust formatting, Clippy, 33 tests and debug build succeeded. The combined control and project storage suite passed 230 tests. Desktop E2E passed 3 tests. Both npm run check and the full Harness gate passed with 2,596 tests and the same 3 skips. The advisory audit reported 49 findings (23 moderate, 19 high, 7 critical). No dependencies changed.
