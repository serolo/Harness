# Phase 4ae implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4ad](rust-sidecar-phase-4ad-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#returning-to-an-earlier-name-between-swaps)

## Outcome

A newly created branch connecting two swaps can now return to its original
name or revisit an intermediate name. For example, `bridge` becomes `relay`,
supplies `child` and returns to `bridge`. The second swap moves `child` to
`second`. A later commit on `bridge` survives restart while `second` retains
the commit inherited from `relay`.

The original observer rejected the inactive sequence. Grouping the logs
alone fixed that case but broke checkout after a return. Rust now uses
the actions after checkout to distinguish visits to the same name and
commit. It accounts for all remaining renames, including a second return
after the child was created.

## Implementation

Rust paths are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/moves/group.rs | Reserve each exact name once per connecting branch before checking case and namespace collisions. |
| profile/history/rename/exchange.rs and replay.rs | Index each owner once per name, check the following HEAD records at checkout and verify every remaining inactive move. |
| tests/primary/commits/renames/bridged_swaps.rs | Add six real Git cases covering inactive returns, restart, repeated intermediate names, multiple returns, case aliases and a forged late source. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Check the daily Node restart conflict after the connecting branch returns. Verify the archived row, checkout and absence of workspace events. |

The spike working agreement and parity guide describe the scope. Only
synthetic tests run additional Git commands. Native permissions, transport,
journals, schema and daily runtime ownership are unchanged.

## Verification

Parallel subagents handled grouping, initial tests, review and verification
because the team tool was unavailable. Counts overlap.

| Check | Result |
| --- | --- |
| Focused Rust | All 12 tests passed, including the six new cases. |
| Independent Git, filesystem and storage review | Passed. Name ownership and checkout order remain enforced. |
| Node reference | 178 tests passed across nine files including 58 project-folder cases. Targeted ESLint and Prettier passed. |
| Independent locked Cargo runs | 202 primary tests including 151 rename tests, plus 38 workspace tests, passed. |
| Compatibility | 230 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and offline SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. 600 tests passed. Four default skips cover two subprocess entry points and two Node comparisons exercised separately. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap in sequence and exited with status 0. |

## Limits and rollback

Exact returns apply within the connecting branch's own log. Temporary names
within the swaps remain unique. Phase 4 remains open and the daily shell
uses Node. Checks reused installed Node 22 dependencies. The historical
gate script is absent in this checkout. The original migration suite,
a fresh installation run, private walkthroughs and human security review
remain pending before activation.

To roll back, restore the Phase 4ad versions of moves/group.rs, exchange.rs
and replay.rs and revert the matching test and documentation changes.
No data conversion is needed.
