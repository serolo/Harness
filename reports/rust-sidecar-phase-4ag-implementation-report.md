# Phase 4ag implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4af](rust-sidecar-phase-4af-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#temporary-name-reuse-across-swaps)

## Outcome

Separate closed swaps and rotations can now take turns using the same
temporary branch name between observations. In the restart fixture, two
branches commit while each holds `hold`. The first branch moves on to
`waiting` before the second takes `hold`. Rust restores the project on
`delta` with the second commit's contents and preserves the first commit on
`beta`.

The previous observer rejected inactive reuse, restart and a sequence
where two different names connected three swaps. These fixtures now pass.
A forged history that requires simultaneous ownership still fails during
observation and restart.

## Implementation

Rust paths are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/moves.rs | Keep temporary names exclusive to open chains when used there. Record links between closed cycles that use the same exact spelling. |
| profile/history/rename/moves/group.rs | Combine cycles sharing a name after resolving creation dependencies. Replay the linked histories together so each new owner must wait for the previous owner to leave. |
| tests/primary/commits/renames/cycles.rs and disjoint.rs | Cover a rotation followed by a swap, three inactive swaps and stale preview rejection, restoration with distinct commits, and impossible ownership. |
| tests/primary/commits/renames/linked_swaps.rs | Verify that a child inherits the correct commit when the middle swap shares different temporary names with two neighbors. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Exercise separate and shared names. Node reports a restart conflict, preserves the archived registration and checkout, and emits no workspace events. |

The spike working agreement and runtime parity guide describe the checks.
Only synthetic tests run extra Git commands. The daily runtime, schema,
journals, transport and native permissions remain unchanged.

## Verification

Parallel subagents handled production changes, initial tests, review and
verification because the team tool was unavailable. Counts overlap.

| Check | Result |
| --- | --- |
| Rust rename suite | All 161 tests passed. |
| Independent Git, filesystem and storage review | Passed. Each cycle still needs its own vacancy and shared replay enforces exclusive ownership. |
| Node reference | 180 tests passed across nine files including 60 project-folder cases. Targeted ESLint and Prettier passed. |
| Independent locked Cargo runs | 212 primary tests including 161 rename tests, plus 38 workspace tests, passed. |
| Compatibility | 240 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and offline SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. 610 tests passed. Four default skips cover two subprocess entry points and two Node comparisons exercised separately. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap in sequence and exited with status 0. |

## Limits and rollback

Open chains still reserve their temporary names exclusively. Case aliases,
overlapping paths and protected names remain invalid. The existing shared
replay limit of 1,048,576 stored branch offsets per expansion still applies
when multiple swaps share a name.

Phase 4 remains open and the daily shell uses Node. Checks reused installed
Node 22 dependencies. The historical gate script is absent here. The original
migration suite, a fresh installation run, private walkthroughs and human
security review remain pending before activation.

To roll back, restore the Phase 4af versions of moves.rs and moves/group.rs
and revert the corresponding tests and documentation. No data conversion
is needed.
