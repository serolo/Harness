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

## Scoped security follow-up on 948140d

The first independent review identified two P1 gaps. On the reviewed code, the new CLI and stdio MCP cases both archived a manually idle workspace with a streaming turn. The registry and direct runner tests also observed false clearance after a fulfilled stop without exit. The initial regression run failed four tests across three files.

- **Active turns** — Preview, revalidation and the final admission checks now consult the existing supervisor pending-completion predicate. It covers `isActive` (including startup reservations) and turn finalization. The compiled fixtures use the real supervisor, SQLite recorder and workspace status writer with a local MockHarness adapter. They wait for text, set the row to idle and verify a conflict both before and during approval. The turn stays active until the test interrupts it.
- **Unconfirmed stops** — Registry stop removes the actionable handle as before and retains its ID and workspace until the owner reports exit or sequence completion. The runner keeps Desktop's synthetic finalization and observes the child exit independently. A simulated deadline resolves the kill helper without signalling a real one-second sleep child. Archive stays blocked until its exit event. Separate tests cover independent PTY-style callbacks, rejection, and a fulfilled stop with no exit through both compiled transports. No PID guessing, additional process supervision or remote teardown was introduced.
- **Boundaries** — Unconfirmed stops are held in memory for this Desktop session. A missing exit callback can keep remote archive unavailable. The evidence covers observed root exits, with no claim about descendants, detached children or recovery of process state across Desktop restarts. Human security sign-off and CI remain pending.

The locked Cargo tests (33 passed), debug build and compiled control suite (222 passed across 16 files) passed again using the commands above. The full gate runs the ordinary suite separately from the compiled fixture.

Follow-up `bash ci/harness-gates.sh` exited 0 with 2,584 tests passed and 20 skipped across 244 passing and two skipped files. Build, dispatch isolation and dependency verification passed. The advisory audit still reported 49 vulnerabilities (23 moderate, 19 high, 7 critical).

## Second scoped security follow-up on 9937989

Seven regression cases failed before the fixes. Four used a real supervisor and temporary SQLite database to delay persistence. Three used a disposable control profile to reproduce legacy archive ambiguity across restart. After the fixes, `node scripts/vitest-electron.mjs run src/main/{harness/supervisor,control/compat}.test.ts` passed 75 tests with two compiled cases skipped in that run.

- **Turn persistence** — The existing pending-finalization promises now carry their workspace ID through the final write. Startup failures use the same tracking, including failure to write the initial working status and failure to launch the adapter. The archive guard remains active while Desktop computes and writes status. Separate sibling accounting preserves the existing decision about whether to show working. Tests paused the recorder on both failure paths and the status writer on normal completion and adapter failure. They checked the admission predicate with an idle row and no live stream, then verified the saved turn and workspace status after release.
- **Legacy receipts** — Both accepted request shapes keep their existing fingerprint. Matching legacy entries without a durable archiveTarget marker return outcome_unknown for replay and polling. Watch cannot fall through to a same-ID creation. Tests removed the marker from a persisted fixture and restarted the listener, covering a completed receipt, an unresolved reservation and an ID collision. A marked receipt replayed in both shapes with no second mutation. These tests use synthetic records and never run legacy teardown.

The locked Cargo suite passed 33 tests and the debug build succeeded. The separate compiled CLI and stdio MCP control run passed 226 tests in 16 files. After correcting a test lint finding, `bash ci/harness-gates.sh` exited 0 with 2,592 tests passed and 20 skipped in 244 passing and two skipped files. The advisory audit reported 49 vulnerabilities (23 moderate, 19 high, 7 critical). Named human review and CI remain pending.
