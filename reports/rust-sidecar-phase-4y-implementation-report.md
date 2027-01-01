# Phase 4y implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4x](rust-sidecar-phase-4x-implementation-report.md) · [Reproduction commands](../scripts/runtime-parity/README.md#branch-creation-chains)

## Outcome

Rust now follows a series of local branch creations between observations
even if no checkout visits the intermediate branches. In the reference
case, main supplies zulu, zulu supplies middle and middle supplies alpha.
Node and Rust both restore the archived project on alpha after restart.
The Rust test also checks that a commit on alpha leaves both parent tips
unchanged. Inactive creation invalidates the previous archive preview.

## Implementation

Rust paths are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history.rs and new profile/history/creation.rs | Index the initial names and commits of ordinary branches. Follow matching creation records iteratively, cache shared roots and reject cycles. Replay still validates each log and final ref. |
| profile/history/rename/replay.rs | Follow ordinary parents when grouping related exchanges. Include the original names of moved branches when validating creation sources. |
| tests/primary/commits.rs and new tests/primary/commits/creation_chain.rs | Exercise inactive creation, restart, parent commits, mixed swaps, stale previews and invalid evidence. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Verify that the existing daily Node implementation restores on the checked out leaf. |

The spike working agreement and parity guide document the new checks.
Git commands for the new scenarios run only in disposable repositories.
The daily runtime, schema, journals, permissions and transport are unchanged.

## Verification

Parallel subagents handled ordinary creation replay, initial fixtures,
independent review and verification because the team tool was unavailable.
Before implementation, three valid histories failed while the Node
reference restored the checked out leaf. A fourth regression exposed a
missing link when the outer branches swapped and the intermediate branch
kept its name. The checks below overlap.

| Check | Result |
| --- | --- |
| Creation chains | All eight new Rust tests passed. |
| Independent Git, filesystem and storage review | Passed. |
| Reference suite | 172 tests passed across nine files including 52 project-folder tests. Targeted ESLint and Prettier passed. |
| Independent locked Cargo runs | 153 primary tests including 102 rename tests, plus 38 workspace tests, passed. |
| Compatibility | 181 storage and 15 reads tests passed with Node comparisons enabled. The route inventory and offline SQLite capture matched. All 203 combined diff and runtime transport tests passed. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. 551 tests passed. Four default skips cover two subprocess entry points and two Node comparisons exercised separately. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap sequentially and both exited with status 0. |

## Limits and rollback

Only matching original names and starting commits establish a creation
chain. A later commit still needs matching checkout and commit evidence.
Missing or damaged logs, mismatched commits and circular sources block
recovery.

The daily shell continues to use Node. Phase 4 remains open. This run
used installed Node 22 dependencies. The historical gate script is absent
in this checkout. A full fresh-copy run, private walkthroughs and human
security review remain outstanding before activation.

To roll back, restore Phase 4x history validation and rename replay, remove
the new creation index and test module, and revert the matching reference
test and documentation changes. No data conversion is required.
