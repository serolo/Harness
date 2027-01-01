# Phase 4f implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4e](rust-sidecar-phase-4e-implementation-report.md) · [Reproduction commands](../scripts/runtime-parity/README.md#new-commits-and-divergent-branches)

## Outcome

The isolated Rust runtime follows new commits and switches between divergent
local branches in its disposable primary repository. The fixture owner runs
Git outside workspace requests. A worker can reopen after several changes,
report the current branch and restore the project on that branch. Moving HEAD
invalidates an archive preview even when the commit changed no files.

Managed creation checks out the verified base commit. Restore uses the
workspace branch's own tip after the base moves. Interrupted creation before
the SQLite commit removes the new checkout and branch while preserving main.
The original development workspace stays pinned to its seed.

## Implementation and review

Paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.
Parallel subagents handled object parsing, history validation, storage tests,
security review and independent verification. The team tool was unavailable.

| Files | Changes |
| --- | --- |
| profile/objects.rs and profile/history.rs | Added bounded loose-object decoding, object ID and ancestry checks, tree validation and matching HEAD and branch reflog checks. Reject changes through protected branches even during intermediate switches. |
| profile.rs, profile/primary.rs and profile/primary_delta.rs | Validate primary changes against the previous snapshot. Validate regular v2 index entries against available blobs. |
| profile/managed.rs and profile/rename.rs | Bind each version 2 worktree intent to a verified commit and reserve space before writing. |
| profile/worktree_delta.rs and profile/transition.rs | Check linked files, modes and index against the intended tree. Allow the original development branch to be renamed after main advances. |
| tests/primary.rs and tests/primary/commits.rs | Added seven real Git scenarios including altered objects, refs and logs. |

The Node reference test in src/main/tauri/devShellProjectFolder.test.ts
confirms the daily shell still rejects restoration after a new commit and
preserves the archived row and working files. The prototype extends this
behavior. No renderer API, daily runtime, shared contract or schema changed.

Audit4f reviewed Git execution and filesystem recovery. Two tests reproduced
the reported failures before fixes. A short base name such as heads/main
could resolve to main. Creation now passes the pinned object ID to Git and
verifies it in the reflog. A restrictive umask could also leave a valid
executable with mode 0700. Validation checks owner execution for executable
files. Both cases passed with umask 077 and Audit4f cleared the findings.

## Verification

| Check | Result |
| --- | --- |
| Verify4f | 38 workspace and 32 primary tests passed independently. Filters overlap. |
| Compatibility | 60 storage and 15 reads tests passed including Node comparisons. Route inventory and offline capture matched. |
| TypeScript | 153 reference tests passed across nine files including 33 project-folder tests. Combined and runtime transport passed 203 tests. |
| Daily build | Staging and npm run check passed with typechecking, 532 tests and frontend build. |
| Full Rust | 430 passed. Four default skips cover two isolation subprocess entry points and the two Node comparisons run separately. |
| Tooling | Locked Cargo check, rustfmt, Clippy, targeted ESLint, Prettier and git diff --check passed. |
| Desktop | npm run dev and npm run tauri:dev both reached renderer bootstrap and exited with status 0. |

## Limits and rollback

This macOS prototype accepts ordinary unsigned single-parent commits with
UTF-8 metadata in bounded loose SHA-1 history descended from the seed. It
checks a 2 MiB decoded object budget, regular files and v2 indexes. Detached
HEAD, merges, history rewrites, unlogged ref changes, packs, links and
submodules remain unsupported. Managed names that look like full object IDs
or start with heads/ or refs/ are refused before journaling. Primary changes
retire the launch Combined evidence and prevent automatic profile cleanup.

The daily application still uses Node. Wider Git and filesystem operations
remain open in Phase 4. The historical ci/harness-gates.sh and private
walkthrough tools are unavailable. Human security approval remains outstanding
before activation.

To roll back, close disposable sessions, restore the Phase 4e profile and
managed intent handling together, and remove the new modules, tests and
documentation changes. Journal evidence is session-local. No database
migration is needed.
