# Phase 4n implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4m](rust-sidecar-phase-4m-implementation-report.md) · [Reproduction commands](../scripts/runtime-parity/README.md#larger-branch-rename-cycles)

## Outcome

The isolated Rust prototype recognizes one cycle involving two or more
previously observed local branches. A branch moves to a fresh temporary
name. Each subsequent move fills the name left vacant by the previous
move. The branch under the temporary name takes the final vacancy.

The observer follows the original logs through moves, switches and commits.
A replacement worker restores the project on the final attached branch.
A rotation also invalidates an archive preview when the branch list,
checked-out branch and all commit IDs appear unchanged.

## Implementation

Paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Changes |
| --- | --- |
| profile/history/rename.rs | Require exact equality of the old and new sets of names before considering occupied destinations. |
| profile/history/rename/moves.rs | Identify the single log containing two moves. Follow each destination to its source and require every log to participate in the same closed cycle. |
| profile/history/rename/cycle.rs and rename/replay.rs | Replace the two-branch swap module with a replay position for each feasible stage and an offset for each participating log. Check the active branch and every commit against HEAD. |
| tests/primary/commits/renames.rs and renames/cycles.rs | Add six tests covering recovery, interleaved commits, equal tips, dirty checkout reversal, changed evidence and invalid cycles. |

The Node project-folder test records the daily shell's existing conflict
after three branch names rotate. The row stays archived. The fixture owner
performs the Git operations. No new renderer command, runtime permission,
managed intent or database migration was introduced.

## Verification

Parallel subagents handled log parsing, initial regression tests, review and
independent verification. The team tool was unavailable. Three valid cases
failed before integration. All 37 rename tests passed afterward, including
the two-branch regressions and rotations of three, four, five and twelve
branches. The twelve-branch test reversed the cycle and verified the staged
index and working file after each rotation.

| Check | Result |
| --- | --- |
| Audit4n | Git and filesystem security review passed with no blocking findings. |
| Verify4n | 80 primary and 38 workspace tests passed independently. The filters overlap. |
| Compatibility | 108 storage and 15 reads tests passed including Node comparisons. Route inventory and offline capture matched. |
| TypeScript | 161 reference tests passed across nine files including 41 project-folder tests. Combined and runtime transport passed 203 tests. |
| Daily build | Staging and npm run check passed including 532 tests and the frontend build. Browser data and chunk size warnings remain. |
| Rust | 478 passed. Four default skips cover two subprocess entry points and two Node comparisons exercised separately. |
| Tooling | Locked Cargo check, rustfmt, Clippy, targeted ESLint, Prettier and git diff --check passed. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap sequentially and exited with status 0. |

## Limits and rollback

The prototype accepts a single closed cycle per observation, subject to the
existing repository and log limits. Open chains that reuse occupied names,
disconnected cycles, protected branches, ambiguous aliases and multiple
temporary names remain unsupported. The daily runtime still uses Node.
Phase 4 remains open. The historical gate script and private walkthroughs
are unavailable. A fresh-copy full rerun and human security approval remain
outstanding before activation.

To roll back, restore the Phase 4m swap module, rename observer, move parser
and replay logic. Remove the cycle module, tests and associated documentation.
No schema or journal migration is required.
