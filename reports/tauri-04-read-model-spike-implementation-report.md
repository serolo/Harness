# Tauri 04 Copied-Profile Read Model — Implementation Report

## Summary

Implemented the bounded phase in `plans/tauri-04-read-model-parity-plan.md`. Electron remains the
authoritative application. The work extracts exactly four transport-neutral read routes, runs them
inside a packaged authenticated Node sidecar against a disposable WAL-safe profile copy, and proves
arm64 parity, ownership, crash recovery, and cleanup without opening live user data.

## Delivered

- Electron-neutral explicit-path database construction and current-schema read-only opening.
- Online SQLite profile backup with source-integrity evidence, confined artifacts, and exclusive
  destination ownership.
- One shared handler table for `app:ping`, `project:list`, `workspace:list`, and `workspace:get`.
- Existing Electron registration delegated to those handlers under the existing error boundary.
- Isolated Node 22.12.0 / ABI 127 sidecar with `better-sqlite3` 12.11.1.
- Closed authenticated Rust broker, bounded I/O, one-restart supervisor, process-group ownership,
  no-replay recovery, circuit breaking, and deterministic shutdown.
- Minimal Tauri spike UI/capability, transactional staging, packaged smoke runner, opt-in gate,
  parity documentation, and focused regression tests.

No shared DTO, preload, renderer feature, prior spike, production `src-tauri/**`, schema, or
migration change was required.

## Task results

1. **Boundary and manifest — complete.** The four-route manifest, payload/frame limits, synthetic
   data rule, ownership rule, and pending-route matrix are recorded.
2. **Database opener — complete.** `openDb()` retains Electron behavior while the sidecar graph uses
   an Electron-free explicit-path opener. Read-only opening validates the current schema and never
   migrates.
3. **Shared handlers — complete.** Electron and Tauri use the same functions. Inputs reject unknown
   fields and invalid bounds, ordering/filtering is preserved, and internal project fields are
   removed.
4. **Copied profile — complete.** Native online backup captures a WAL-resident committed row. File
   and logical digests prove the source remains unchanged. Alias, symlink, artifact, schema, and
   duplicate-owner failures are closed.
5. **Packaged sidecar — complete.** The isolated single-entry closure has no Electron import. Rust
   alone supplies source/destination ownership and launches the authenticated sidecar.
6. **Parity — complete.** Eight deterministic response cases match fixed digests. Typed negative
   cases cover route, request, bound, protocol, and schema failures without recording content.
7. **Recovery and rollback — complete.** A synchronized active read fails once, is not replayed,
   recovers under one fresh generation, then a second crash opens the circuit. Hostile closes leave
   no recorded process group or destination.
8. **Gate and evidence — complete.** Focused checks, packaged arm64 proof, the full Electron gate,
   heightened-scrutiny review, and independent verification all completed.

## Runtime and architecture matrix

| Target | Stage | Package | Execute | Status |
| --- | ---: | ---: | ---: | --- |
| arm64 macOS | yes | yes | yes | PASS |
| x64 macOS | defined | pending matching runner | pending matching runner | PENDING |

Pinned versions: Node `22.12.0`, module ABI `127`, `better-sqlite3` `12.11.1`, Tauri `2.12.7`, and
`tauri-build` `2.7.6`. The observed arm64 bundle is 140.28 MiB; that is package evidence, not a
lightweight or performance conclusion.

## Validation results

- Focused database/route/sidecar/stage/smoke tests: 52/52 PASS.
- Rust: formatting and Clippy clean; 4/4 tests PASS.
- TypeScript sidecar/spike typecheck: PASS.
- Release arm64 package and strict ad-hoc signature inspection: PASS.
- Packaged parity/crash/cleanup smoke: PASS (`routeCount: 4`, `restartCount: 1`).
- Full Electron regression: 232 files / 2,460 tests PASS; build, dispatch isolation, dependency
  dry-run, and native rebuild PASS.
- The read-model gate's first Electron handoff exposed a missing root native binding after target
  staging. The gate now restores the Electron ABI explicitly; the complete Tauri stages and final
  Electron rerun pass.
- `src/shared/**`, preload, and renderer feature diff: empty.

## Corrections and deviations

- The requested independent test-author slot was unavailable during the parallel implementation
  wave. An independent route regression file was added by the database owner; implementation tests
  were retained and not weakened.
- The sidecar is staged as its own Vite entry rather than reusing the multi-entry Electron bundle,
  preventing transitive Electron contamination.
- Review first found an idle crash proof, reusable request IDs, incomplete close coverage,
  unbounded pipe waits, weak source evidence, and startup cleanup gaps. The implementation now uses
  an active-read marker, generation-lifetime duplicate protection, bounded pipe I/O, logical source
  digests, a five-state close matrix, and transactional child cleanup.
- A final packaged run exposed a fixture-ID collision between normal parity and crash injection.
  The fault barrier now uses a separate archived fixture and the release smoke passes.

## Review and verification

Named database/filesystem, IPC/protocol, and process/package review: **PASS**. Its initial lifecycle
finding showed shutdown waiting behind an in-flight request mutex. The final implementation adds an
independent atomic process-group cancellation handle, explicit startup/snapshot/read/recovery phase
barriers, per-scenario residue probes, restart suppression during shutdown, and stale-PGID cleanup.
The re-review reported no remaining findings.

Independent verifier: **COMPLETE WITH CONCERNS**. It independently confirmed the lifecycle
corrections, 52 focused tests, Rust gates, fresh release packaging, strict ad-hoc signature check,
packaged smoke, and zero residue. Its concerns are the explicitly pending x64, production signing,
and broader promotion evidence below, not implementation blockers.

## Residual risks and decision

Production promotion is **NO-GO**. The bounded arm64 copied-profile proof passes, but x64 package
execution, controlled resource baselines, live-data ownership/migration, final production locking,
credentials, updater, production signing/notarization, complete route/event/stream parity, and human
promotion reviews remain pending. Low-level authentication/generation rejection has strong unit
coverage but less packaged negative-path depth than the primary parity and lifecycle proof.
