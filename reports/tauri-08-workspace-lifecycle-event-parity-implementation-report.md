# Tauri 08 Workspace Lifecycle and Event Parity — Implementation Report

## Summary

Implemented the bounded synthetic workspace lifecycle and event-parity phase described by
`plans/tauri-08-synthetic-workspace-lifecycle-event-parity-plan.md`. The existing Harness renderer
now exercises branch reads, suggestions, create/archive progress, archive previews, restore/update,
workspace events, and terminal ownership through the disposable Tauri development shell without
forking the workspace UI or changing Electron's frozen renderer contract.

Automated implementation evidence, independent code review, independent verification, and the
named Tauri 08 human heightened-scrutiny review are green. Sebastian Romero approved the boundary
on 2026-11-21. Production Tauri remains **NO-GO**.

## Delivered

- Commit-backed Tauri 01–07 baseline validation and an allowlisted Tauri 08 delta gate.
- Stable launcher-owned synthetic repository, managed-worktree, copied-profile, copied-database,
  and lifecycle-journal authority passed through exact bootstrap schemas.
- Tauri-only lifecycle domain with fixed-argument Git, relative private journals, path sentinels,
  preview leases, serialized mutations, compensation, and startup reconciliation.
- Mutable PTY registry with create/restore registration, archive close/unregister, and restart
  reconstruction from the copied database plus verified Git worktree registration.
- Exact Node command/stream/event dispatch and deterministic shutdown barriers.
- Exact Rust request, stream, chunk, event, ownership, restart, circuit-breaker, and cleanup rules.
- Runtime-neutral renderer transport that uses the existing workspace UI and one private event
  registration route while retaining the exact three prior custom permissions.
- Content-free native smoke evidence and external process, journal, registry, worktree, owner-marker,
  source-digest, and temporary-root residue checks.

## Task results

| Task | Status | Result |
| --- | --- | --- |
| 1. Entry baseline | complete | reviewed Tauri 01–07 commit and allowlisted forward delta enforced |
| 2. Freeze contracts | complete | authority, ordering, recovery, event, marker, and NO-GO contracts documented |
| 3. Synthetic fixture | complete | stable copied profile/DB plus synthetic repository/worktree/control roots |
| 4. Lifecycle domain | complete | seven commands, two lifecycle streams, compensation, journaling, recovery |
| 5. Independent tests | complete | real temp Git coverage drove compensation and complete-state preview fixes |
| 6. Node composition | complete | exact dispatch, event frames, mutable PTY ownership, settled shutdown |
| 7. Rust transport | complete | exact validators, owner feeds, one restart, no replay, circuit breaker, cleanup |
| 8. Existing renderer | complete | no workspace UI fork and no Tauri imports under production renderer code |
| 9. Native proof | complete | existing React UI lifecycle/cache proof plus dirty/restart/restore depth, synchronized external process observation, 22 routes, 4 events, one restart, zero residue |
| 10. Review/verification | complete | independent review PASS, verification COMPLETE, and Sebastian Romero human approval recorded |

## Validation

- Focused Tauri 08 gate: PASS — 10 files / 198 tests, full Tauri renderer build, 23 Rust tests,
  capability validation, and native smoke.
- Full Harness gate: PASS — 250 files / 2,774 tests plus Electron build, native rebuild, dispatch
  isolation, and dependency dry-run.
- Native smoke: PASS — 22 routes, 4 events, one controlled restart, circuit breaker,
  real-renderer lifecycle/cache observation, deterministic shutdown, unchanged source fixture, and
  zero observed residue.
- Formatting, lint, TypeScript, Rustfmt, Clippy `-D warnings`, `git diff --check`: PASS.
- Frozen `src/shared/**`, preload, and capability definitions: unchanged.
- Root production `src-tauri/**`: absent.
- Dependency audit: existing non-blocking advisory, 42 findings (21 moderate, 16 high, 5 critical).
- Independent final code review: PASS — zero remaining findings.
- Independent final verification: TECHNICALLY COMPLETE — every technical acceptance criterion met.

## Review-sensitive corrections

The independent test author identified a missing archive compensation path. A database persistence
failure after Git removal now recreates the managed worktree and PTY registration before rejecting;
if compensation cannot finish, the private journal remains for startup reconciliation.

Native smoke exposed registry residue after graceful shutdown and after the deliberate circuit-open
crash. Node removes the registry only after its mutation queue settles. When the final crashed
generation cannot acknowledge shutdown, Rust performs a post-reap cleanup of the single fixed
regular registry filename, preserves operation journals, and rejects symlink/non-file targets.
Regression tests cover both cleanup boundaries.

The first final review exposed additional crash-consistency and ownership issues. Lifecycle
recovery now observes authoritative Git registration, branches, bounded filesystem state, and the
copied database for every operation and journal stage; cancellation clears safe intent state and
failed compensation retains recovery evidence. Rename rollback retains its verified canonical
path. Existing local branch creation uses `createBranch=false`. Rust restart accepts an archived
bootstrap workspace, and same-owner event feeds replace stale reload channels without duplicate
delivery or cancellation races. The native proof now drives the existing React UI through create,
branch rename, DOM/cache observation, pin update, and archive, while the direct private driver adds
dirty-worktree refusal/confirmation, archived-state restart, restore, and recovery depth.

The corrected final review also tightened archive-preview identity and external process proof.
Preview leases now hash HEAD, the current branch, tracked diff content, and untracked content
identities, so same-path edits, clean commits, and branch renames invalidate a lease. The launcher
keeps observed PID/start identities and PGIDs in memory only. Six fixed content-free barriers hold
each reviewed sidecar/PTY generation until an exact post-ready process-tree observation is
acknowledged; marker publication is atomic, timeout is fail-closed, transient files are removed,
and bounded post-exit probes require every observed identity and group to be gone.

The last review passes closed the remaining concurrency edges. Archive now removes PTY-open
authority, observes existing terminal exit with bounded HUP/KILL escalation, and only then
recomputes the complete lease fingerprint, so no terminal can retain or reopen the cwd between
confirmation and worktree removal; only safe compensation restores the registry. The launcher's
exact failure-path cleanup signals only currently matching tracked PID/start identities and PGIDs,
performs bounded TERM/KILL escalation across separate process groups, verifies zero liveness, and
only then removes the private session root.

The final verifier found that renderer-visible PTY close/cancel removed entries before their OS
process exits were retained. The registry now keeps per-workspace termination promises after an
entry is hidden, so an immediate archive awaits both active and already-closing terminals. Sidecar
shutdown awaits the same global termination barrier before `shutdown_ack`. Deterministic tests
cover explicit close followed by archive, stream cancellation through the identical close path,
and delayed shutdown acknowledgement until the retained exit barrier settles.

## Deviations and residual boundary

No production scope was added. The implementation uses the disposable spike rather than a root
production Tauri application, exactly as planned. No live profile, arbitrary repository, setup
script, external app, project mutation, GitHub mutation, or production credential is supported.

The independent code reviewer accepted the final delta with zero findings, the independent verifier
judged every technical acceptance criterion met, and Sebastian Romero explicitly approved the
Tauri 08 Git/filesystem/database/PTY/process/recovery/shutdown boundary on 2026-11-21.

## Handoff

Electron remains authoritative and fully green. Tauri 08 is ready for its reviewed baseline commit
and the next bounded migration plan. Do not promote to production Tauri or create root
`src-tauri/**` from this evidence.
