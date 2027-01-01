# Phase 4 implementation report

[Migration plan, Task 4](../plans/rust-sidecar-removal-plan.md) · [Run the checks](../scripts/runtime-parity/README.md#rust-workspace-and-git)

## First slice

The test-only Rust session now handles branch discovery, name suggestions, workspace metadata changes, retained archive and restore, and sealed Combined diff reads. The daily launcher still uses the Node sidecar. No renderer permission, schema, IPC contract, dependency or production configuration changed.

The existing Phase 2 profile treats checkout membership and Git metadata as immutable. This slice keeps that invariant. Allowing worktree creation, branch rename or deletion requires a durable journal that can distinguish an authorized filesystem transition from substitution after interruption. The candidate refuses those actions. No Delete request can become Keep. The primary checkout never participates in workspace removal.

## Implementation

Native paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime.

| Area | Behavior |
| --- | --- |
| workspace/process.rs and storage/profile.rs | Seed and observe through a fixed Git binary with an open directory descriptor, explicit environment, no external protocols, disabled hooks and bounded pipes. Reap owned children on timeout and cancellation. Persist the linked checkout identity before lifecycle edits. |
| workspace.rs, workspace/lifecycle.rs and reads* | Check the primary and linked branches and HEADs before handoff. Allocate city names using the committed branch prefix. Project metadata through the existing path redaction and native response checks. Recheck authorization before committing SQLite and release events only after commit. |
| workspace/combined* | Capture the original HEAD-to-worktree projection once. Use bounded content and patch parsing. Require a current list and an admitted destination. Never use a request path as a Git argument. Rich dirty layouts remain isolated tests. |
| storage.rs and session* | Retain the original capture across worker restart. Bind both seed creation times, branch, location and paths. Discard undelivered grants and stale replies. Consume one acknowledged preview under the current 30-second deadline and policy revision. |
| scripts/runtime-parity/vitest.config.mjs | Discover five additional Node reference suites for workspace, Combined, project-folder and registration behavior. |

## Review and verification

Parallel subagents implemented process ownership and Combined projection, authored session tests, reviewed security and independently verified this slice. The team tool was unavailable. The integration owner implemented the lifecycle and grant checks and added storage and delivery regressions.

The first real Git run found a staged edit canceled by the working tree. Git could list a modified path with an empty patch. The projection now checks the net change against HEAD for that fixture. Early review found missing creation-time checks, authorization before reply collection and stale Combined responses. A failing saturation regression confirmed that an overloaded refresh could preserve the old list. Revocation now precedes capacity checks. Review4 passed the corrected implementation and verify4 independently reproduced the focused results.

| Check | Result |
| --- | --- |
| Locked Rust workspace filters | 16 focused tests passed. The broader workspace filter passed 42 including those 16. |
| Ownership and interruption | Directory swaps, HEAD replacement, stale policy revisions, lost previews, revocation before commit, rollback of an uncommitted SQLite registration edit and retention of uncertain roots passed. |
| Combined transport | 22 mocked Tauri transport tests passed. Real Git fixtures exercised staged, unstaged, partial, canceled, renamed, untracked, binary, malformed and oversized inputs. |
| Node service reference | 148 tests passed in nine files. These include legacy worktree journal and registration cases. |
| Locked Rust suite | 364 passed and four ignored by default. Isolation invokes two private subprocesses. Separate storage and read filters including the Node comparisons passed 16 and 15 respectively. |
| Daily checks | npm run check passed typechecking, 532 tests and the frontend build with existing chunk and browser data warnings. |
| Other checks | Staging, rustfmt, Clippy, locked Cargo check, targeted ESLint and Prettier, route inventory and synthetic chat capture passed. |
| Launch compatibility | npm run dev and npm run tauri:dev each reached renderer bootstrap and exited with status 0 in sequence. |

## Remaining Phase 4 work

- Port managed creation, destructive archive and recreation, branch rename, stream progress, compensation and journal recovery. Integrate terminal drain when the process owner is available.
- Port project-folder lifecycle and registration recovery and run crash and interrupted-cleanup proofs. SQLite rollback alone does not prove cross-filesystem recovery.
- Complete Files, area Git, staging and workbench parity. The ordinary Rust session currently requires a clean sealed launch. The richer Combined tests do not authorize mutable views.
- The historical ci/harness-gates.sh and original private walkthrough tools are unavailable here. Human security review remains open before activation. No daily cutover or release is authorized by these results.

To revert this slice, restore the Phase 3 storage, settings and session hooks and seed command, remove the test-only workspace module and its tests, and revert the reference suite additions. No user data conversion is involved.
