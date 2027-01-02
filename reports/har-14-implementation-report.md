# HAR-14 local implementation and verification

Work ran sequentially on `automation/HAR-14` in `/Users/macmini/src/Serolo/Harness-automation-HAR-14` following [the plan](../plans/har-14-plan.md). Initial HEAD and origin/main both resolved to `62aa869a0727f409824f9bbae47daa0b544d96e5`. No parked branch was used.

## Changes and security review scope

- **Local control and grants** — The existing CLI and new MCP tool call the same project-scoped `workspace.archive` handler. Both Rust clients send `keepCheckout: true`. The base v1 server uses a strict two-field schema, so it rejects that extra field. Updated Desktop accepts the older target shape with the same keep-only semantics. The grant editor and decision code prevent permanent archive consent. Unattended grants are denied. Pairing and archive keep the socket readable for disconnect detection.
- **Git and filesystem** — Main checks managed or project location, registration, common Git directory, branch, HEAD, directory and pointer identity, index, Git operation state and tracked and untracked status. Inspection uses local-only Git, disabled optional writes and a bounded index/status read. Submodules, incomplete inspection, malformed settings, filters and ambiguous targets can prevent archive. Git-ignored files remain. Local Desktop teardown is separate inside the existing manager. Remote archive never requests worktree repair or removal. A failed remote create may leave a checkout for manual inspection.
- **Process lifecycle** — Setup and restore are tracked through completion. The registry records pending and rejected stops, even after removing a handle. Archive refuses observed activity, uncertain stops, configured archive scripts and non-idle status. It never invokes the stop hook. Detached children are outside that observation and no cleanup guarantee is made.
- **Persistence** — The original manager writes and emits the archive transition. The database update checks the reviewed identity, status and archive stamp. No schema or shared IPC changes. Grant identity, revision, expiry, peer and membership are checked across waits and reservation. Filesystem reads and SQLite are separate operations, so the checkout always remains intact even if an external writer races the final write.
- **Polling** — The originating grant needs archive and observe access. Failed previews are retryable and retained in a bounded in-memory map. The existing ledger retains reservations and results for seven days. Lost confirmation after reservation yields `outcome_unknown`. Creation and archive require distinct operation IDs.

## Local evidence

Node v22.24.0, npm 10.9.9, Cargo 1.100.0, Apple Git 2.39.5. Installed locked local dependencies using `npm ci --no-audit --no-fund`. The new missing-checkout test failed against the original implementation before the fix.

- `(cd crates && cargo fmt --all -- --check && cargo test --workspace --locked && cargo build --locked --bin harness)` passed. 33 Rust tests passed.
- `HARNESS_TEST_CLI="$PWD/crates/target/debug/harness" node scripts/vitest-electron.mjs run src/main/control` passed 222 tests in 16 files. The two archive cases in `workspaceSetup.test.ts` used the compiled debug executable over CLI and stdio MCP, a temporary Git repository, SQLite, Desktop control server, real workspace manager, process runner and Setup. The fixture supplies a disposable paired token at the socket and simulates dialog choices, MetaHarness availability and notification callbacks. It does not launch the packaged GUI or use Keychain.
- Both transports verified refusal on tracked edits, untracked files, active and stopping processes, archive scripts, denial, expiry, changes during approval and directory replacement with identical contents. A real sleep process exited normally. Clean approval retained the checkout. Replays returned the same result, while a changed target conflicted. Polls reported failed, archived and unknown outcomes. An injected notification failure after the real write exercised uncertainty. Separate socket tests cover peer abandonment, grant changes and restart.
- Fresh creation used the merged SEB3 Setup path. The retained checkout and separate replacement each contained exactly one `prepared` marker line. The HAR-9 existing-workspace path is absent from this base and was neither duplicated nor tested. Removal was deliberately excluded because Desktop teardown can force-remove worktrees and stop processes.

### Full repository gate

`bash ci/harness-gates.sh` exited 0. Format, lint, typecheck, Vitest, build, dispatch isolation and dependency verification passed. Final Vitest totals were 2,582 passed and 20 skipped across 244 passing and two skipped files. The separate compiled control run above enables the debug fixture tests. The advisory npm audit reported 49 vulnerabilities (23 moderate, 19 high, 7 critical). Dependency manifests and the lockfile are unchanged.

## Release boundary

Named human security review and CI remain with the parent. This local verification does not satisfy that review gate. No PR, push, signing, release or installed app change.
