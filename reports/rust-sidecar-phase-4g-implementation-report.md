# Phase 4g implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4f](rust-sidecar-phase-4f-implementation-report.md) · [Reproduction commands](../scripts/runtime-parity/README.md#standalone-branch-creation)

## Outcome

A local branch created with `git branch topic/notes` now appears in the
Rust prototype's branch list while the project stays on main. If main
advances before the next request, switching to topic/notes still restores
its original files. A managed worktree can start from an inactive branch.
Adding the branch invalidates an outstanding archive preview.

## Implementation

The fixture owner runs Git in a disposable repository. No request runs
a new Git command. In `runtime/storage/profile/history.rs`, replay records
each attached tip, including intermediate commits. New loose branch refs
must have a matching creation entry in their own reflog. HEAD as a source
must refer to a tip seen during replay or the current verified HEAD. Named
sources must match a previously verified branch or its replayed history.
Two new branches with no observed checkout cannot establish each other's
origin. Git does not record the creation in the HEAD log, so these checks
validate a possible origin without establishing the precise creation time.

Parallel subagents handled history validation, regression tests, security
review and verification. The team tool was unavailable. Two positive cases
in `runtime/storage/tests/primary/commits.rs` reproduced conflicts before
the fix. All five new cases now pass. Negative cases cover mismatched tips,
unknown sources and missing or repeated records. The Node reference test in
`src/main/tauri/devShellProjectFolder.test.ts` confirms that project restore
follows the separately created branch only after checkout.

## Verification

| Check | Result |
| --- | --- |
| Audit4g | Git and filesystem review passed with no blocking findings. |
| Verify4g | 37 primary and 38 workspace tests passed independently. The filters overlap. |
| Compatibility | 65 storage and 15 reads tests passed including Node comparisons. Route inventory and offline capture matched. |
| TypeScript | 154 reference tests across nine files passed including 34 project-folder tests. Combined and runtime transport passed 203 tests. |
| Daily build | Staging and npm run check passed including 532 tests and the frontend build. Browser-data and chunk-size warnings remain. |
| Rust | 435 passed. The four default skips are two subprocess entry points and two Node comparisons exercised separately. |
| Tooling | Locked Cargo check, rustfmt, Clippy, targeted ESLint, Prettier and git diff --check passed. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap sequentially and exited with status 0. |

## Limits and rollback

The candidate remains test-only. The daily runtime uses Node. Branch deletion,
force updates, merges and arbitrary revision expressions remain unsupported.
The historical gate script and private walkthroughs are absent. A separate
full rerun on a fresh copy and human security approval remain outstanding.

To roll back, restore Phase 4f history validation and remove the standalone
branch tests and associated documentation. No schema, journal format, IPC
contract or native permission changed.
