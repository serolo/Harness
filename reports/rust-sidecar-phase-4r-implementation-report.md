# Phase 4r implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4q](rust-sidecar-phase-4q-implementation-report.md) · [Reproduction commands](../scripts/runtime-parity/README.md#indirect-moves-in-open-rename-chains)

## Outcome

The isolated Rust observer accepts open rename chains with multiple
intermediate names per branch. A branch can take the name another branch
just vacated while that branch is still moving. In the restart fixture,
gamma took beta while the original beta was on review/middle. After
three commits and several switches, the replacement worker restored the
project on published and verified the three tips and file contents.

The daily application still uses Node. Its reference test confirms a
restart conflict, an unchanged archived registration and no workspace
events after interleaved indirect moves.

## Implementation

Rust paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/moves.rs | Identify open components by fresh final destinations before validating the remaining cycles. Reserve all intermediate names across histories. |
| profile/history/rename/exchange.rs and rename/replay.rs | Follow the original owners blocking a move. Advance inactive logs only for a vacancy, checkout or completion. Preserve alternative owners on equal-tip checkouts and discard redundant positions for the same owner. |
| tests/primary/commits/renames.rs and renames/indirect.rs | Add six Git tests covering restart, stale previews, equal-tip ambiguity, missing or forged HEAD evidence, shared intermediate names and previous-owner substitution. |
| tests/primary/commits/renames/cycles.rs | Reject repeated use of an intermediate name within a single chain. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Record the daily shell's behavior. |

The spike working agreement and parity guide document the rules. The
observer adds no Git execution, renderer capability, IPC route, permission,
database migration or journal format.

## Verification

Parallel subagents handled parsing, test authoring, security review and
independent verification because the team tool was unavailable. The
restart fixture failed before integration. The first integrated run
exposed a cycle regression. Restricting vacancy checks to the original
owner fixed it. The counts below are per run and overlap.

| Check | Result |
| --- | --- |
| Audit4r Git and filesystem security review | Passed with no blocking findings. |
| Verify4r independent checks | 100 primary and 38 workspace tests passed. |
| Focused Git tests | All 57 rename tests passed. |
| Compatibility | 128 storage and 15 reads tests passed including Node comparisons. Route inventory and offline capture matched. |
| TypeScript | 165 reference tests passed including 45 project-folder tests. Combined diff and runtime transport passed 203 tests. Targeted ESLint and Prettier passed. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. 498 tests passed. Four default skips cover two subprocess entry points and two Node comparisons exercised separately. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap sequentially and both exited with status 0. |

## Limits and rollback

Open chains require unique fresh intermediate names. Closed cycles retain
the one-temporary-name rule. Existing repository and log limits apply.
Phase 4 remains open. The historical ci/harness-gates.sh script is absent.
Private walkthroughs, a fresh-copy full rerun and human security approval
remain outstanding before activation.

To roll back, restore Phase 4q parsing and replay and revert these fixtures
and documentation. No persistent data conversion is required.
