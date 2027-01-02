# HAR-11 — Setup outcomes on workspace creation

## Scope and implementation

Base `62aa869a0727f409824f9bbae47daa0b544d96e5` already includes SEB-3. The compiled CLI fixture initially failed the new assertion because the response lacked `setupOutcome`. Existing default creation and approval behavior was retained. Work followed [the plan](../plans/har-11-plan.md) sequentially in one checkout.

- Desktop records the saved identity before scripts. The workspace manager reports actual project execution to the control adapter. A missing exit code no longer counts as zero. Named steps retain their existing exit and loopback readiness checks.
- The v1 contracts, Rust DTOs and client support negotiated outcomes for creation and monitoring. The flag is outside fingerprinted parameters. MCP normalizes the scalar default alias to omission. The CLI continues to treat `--setup default` as a script name.
- The [CLI guide](../docs/cli/README.md#workspace-creation-and-setup) describes the combined outcome, fixed reason codes and recovery. No database, renderer or shared IPC changes.

## Local verification before commit

Node 22.24.0, Cargo 1.100.0, locked repository-local npm ci with Electron native rebuild. The tests used an isolated home, disabled global and system Git configuration and the debug binary in `HARNESS_TEST_CLI`.

- Rust formatting, Clippy with warnings denied, 33 tests and the locked harness build passed.
- The compiled client control suite passed 220 tests. The full gate also ran these fixtures after the final compatibility assertions were added.
- The full `bash ci/harness-gates.sh` run passed all blocking stages with 2,596 tests passing. Four skipped cases covered Windows PTY, opt-in Yarn smoke tests and the proxy requiring prior build output. An earlier lint failure from a nested function declaration was corrected. The advisory audit reported 49 findings (23 moderate, 19 high, 7 critical). Dependencies were unchanged.
- Built Electron passed all three Playwright tests in `e2e/script-groups.spec.ts` and `e2e/ipc.spec.ts`, including the real Setup marker.

## Evidence and limitations

`src/main/control/workspaceSetup.test.ts` uses independent disposable servers per transport, synthetic grants, simulated approvals, real SQLite, Git worktrees, the workspace manager and process runners. CLI and stdio MCP observed a saved ID during Setup and terminal outcomes afterwards. Default Setup wrote one marker line, a selected script named `default` appended a second, and opt-out and absent configuration wrote none. Exit 7, signal termination and startup readiness failure preserved the workspace without a ready message. The MCP default alias replayed as omission. Restart and legacy replay coverage in `compat.test.ts` verifies unknown completion without re-execution.

Debug socket fixtures bypass signed-app identity and Keychain checks. The built Desktop marker test uses renderer IPC separately from these control fixtures. No installed app or live provider was used. See [local review](har-11-review.md) for the outstanding named human security gate.
