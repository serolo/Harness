# Phase 4ap implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4ao](rust-sidecar-phase-4ao-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#renaming-multiple-recreated-branches)

## Outcome

Rust can now observe several branches deleted, recreated and renamed
between two checks, including a temporary visit to another deleted name.
For example, a replacement for `alpha` can move to `beta`, commit there
and leave for `published`. A replacement for `beta` can then start from
`published`, commit again and move to `ready`. Restart recovers the
checkout on `ready` and keeps the earlier commit on `published`.

Independent moves already worked when either order was possible.
The previous observer rejected dependent moves because it treated an
uncreated replacement as occupying its starting name. Replay now waits
for the temporary occupant to leave before allowing creation. Each
possible order retains the exact tips already verified in that order.

## Implementation

Rust paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/exchange.rs | Exclude pending replacements from ownership and consider a temporary source when tracing creation records. |
| profile/history/rename/exchange/shared.rs | Require a vacancy at creation and retain proof of the starting tip before the first move or commit. |
| tests/primary/commits/renames.rs and new renames/multiple_recreated.rs | Cover dependent and independent moves, stale previews, swaps, restart, three-branch chains and impossible histories in eight tests. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Verify the daily Node shell preserves the archive and checkout and emits no events on restart conflict. |

The spike working agreement and runtime parity guide document the rules
and reproduction. Only disposable tests issue extra Git commands. The
schema, journals, launch paths, permissions, transport and pinned
fixtures are unchanged.

## Verification

Independent review identified an inactive variant that failed even
though both attached variants passed. A temporary visit supplied the
tip for a pair of branches whose creation records referred to each
other. Replay now retains the proof established at creation. It still
rejects a later visit offered as evidence for an earlier checkout,
overlapping owners, unknown sources and loss of unmerged commits.

Parallel subagents handled implementation, initial tests, review and
verification because the team tool was unavailable. Counts overlap.

| Check | Result |
| --- | --- |
| Focused Rust | All 28 recreation tests passed. |
| Node reference | 189 tests passed across nine files including 69 project-folder cases. Targeted ESLint and Prettier passed. |
| Independent review | Revised Git, filesystem and storage changes passed with no remaining blockers. |
| Independent locked Cargo runs | 277 primary tests including 223 rename tests, plus 38 workspace tests, passed. |
| Compatibility | 305 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and synthetic SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. The full suite passed 675 tests. Four default skips cover two private subprocess entry points and two Node comparisons run separately. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap with the supervised sidecar in sequence. Both exited with status 0 and the development port was free. |

## Limits and rollback

Each replacement needs a surviving creation record and rename history.
Each deleted tip must remain merged. Replay retains the existing limit
of 1,048,576 stored offsets per expansion, including recreation slots.

Phase 4 remains open. The daily shell uses Node. Checks reused installed
Node 22 dependencies. The historical gate script is absent here.
The original migration suite, fresh installation, private walkthroughs
and human security review remain pending before activation.

To roll back, restore the Phase 4ao versions of the two exchange files
and revert the corresponding tests and documentation. No data conversion
is needed.
