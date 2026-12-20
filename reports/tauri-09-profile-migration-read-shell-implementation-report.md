# Implementation report: Tauri 09 profile migration and imported read shell

## Plan

`plans/tauri-09-durable-profile-migration-read-shell-plan.md`

## Implementation

- Pinned the reviewed Tauri 01–08 baseline at `b45385ecaf6788eff7802321a9846b2b515a975e`.
- Added a macOS, dry-run-first migration CLI. Copying uses validated, bounded DB/WAL files in
  private scratch. SQLite backs up that detached copy and migrates the candidate. The publication
  pointer commits a durable generation. Rollback retains an earlier or quarantined copy.
- Preserved optional configuration as inert bytes. Legacy integration references remain in the
  copied database and the Tauri metadata records the need to reauthenticate.
- Added the imported runtime mode to the launcher, authenticated Rust/Node bootstrap, and the
  renderer transport. A shared owner marker coordinates migration, rollback and reads. Runtime
  rechecks the active pointer under the read lease. The Rust broker and Node composition limit
  imported data to the four reviewed reads.
- Added a two-launch native fixture smoke, adversarial migration and lifecycle tests, and a
  dedicated phase gate. The fixture smoke covers real renderer selection, sidecar restart, path
  projection, rollback, and cleanup.

## Orchestration and scrutiny

The implementation skill used separate coder and test-author agents, a read-only integration
audit, and independent security review. Initial review found source WAL side effects and a
publication cleanup error that could invalidate the active pointer. Regression tests now cover a
committed WAL without shared memory and faults on both sides of the pointer commit. The review
also drove fixture confinement, current-pointer revalidation, per-supervisor ownership identity,
and redaction and correlation checks on imported DTOs.

Heightened-scrutiny paths include SQLite, filesystem and process ownership, the broker transport,
and credential and settings handling. Independent technical verification passed the fixture-backed
scope. Sebastian Romero approved the Tauri 09 boundary on 2026-11-25. The real-profile rehearsal
is tracked in the evidence report.

## Plan deviations and limits

- Dry-run creates temporary scratch outside both profiles so that SQLite can inspect committed WAL
  rows without creating shared-memory files in the Electron profile. Dry-run leaves source and
  destination unchanged. An abrupt process kill can leave private scratch for manual cleanup.
- Publication uses generation directories and an atomic pointer. Explicit `--recover` acquires
  the shared Darwin kernel lock first, reconciles known interruptions and quarantines recognized
  artifacts. Ambiguous state remains fail-closed. The previous generation or quarantined first
  import remains available on disk after rollback.
- The generic Tauri 08 gate retains its historical Tauri 08 path allowlist. The Tauri 09 gate uses
  its own reviewed baseline and directly runs the Tauri 08 native workspace regression.
- The baseline manifest records the commit, reviewer and closure digests. The inventory gate
  enforces ancestry and the required path list from code.
- The approved real-profile rehearsal covered dry-run, apply, two launches and idempotent reapply.
  Rollback was exercised on the synthetic fixture. The production Tauri decision is **NO-GO**.

## Validation

See `reports/tauri-09-profile-migration-read-shell.md` for the evidence and current gate results.

The imported UI follow-up uses the shared sidebar with a read-only mode. It suppresses unsupported
background requests and preserves unread markers on selection. The smoke driver compares the
selected row and workspace title in the renderer. It still selects an already-read row, as it did
for the approved rehearsal. The UI follow-up adds no runtime route or capability.

The independent Tauri 10A entry review passed the UI follow-up. Lint, typecheck, and 71 targeted
renderer tests passed. The review confirmed the existing Electron defaults and found no changes to
the frozen shared/preload boundary or the three Tauri capabilities.
