# Tauri 11 implementation report

## Plan

`plans/tauri-11-exclusive-database-ownership-plan.md`

The implementation started from `af35da7ce309b90cf3a092aad5413fe372baca92` with 58 existing
worktree entries recorded by content digest. The phase delta was compared with that snapshot.

## Orchestration

The session used parallel subagents because the team capability was unavailable. The two coders
owned the native lease and native runtime entry separately. The test author owned Rust and
Vitest tests. The main session integrated the SQLite workload, Electron entry, fixture runner,
and gates.

| Independent role | Outcome |
| --- | --- |
| Test author | 11 cross-process Rust integration tests and 18 focused Vitest tests |
| Code review | Pass after correction of lock and directory binding and worker confinement |
| Verifier | Independent arm64 native rerun passed. An external monitor confirmed removal of its root and zero processes referencing it after exit. |
| Human security review | Sebastian Romero approved the disposable-profile security boundary on 2026-11-26. |

## Tasks completed

| Task | Result |
| --- | --- |
| 1. Capture inputs and construct fixtures | The no-argument runner creates fixed private profiles, app copies, and temporary storage on native macOS. |
| 2. Native lease and journal | Stable nonblocking OS lock, separate atomic journal, exact generation and process-incarnation checks, and recovery audit. |
| 3. Database-open gates | Electron keeps the inherited lease descriptor. The Tauri host registers the bundled Node worker before granting SQLite access. |
| 4. Native matrix | Passed on arm64 with two clean transfers, five start races, three crash recoveries, and startup and invalid-state cases. |
| 5. Verification and review | Independent technical review and verification passed. Named human review approved the disposable-profile scope. |

## Files changed

- Added the native lease and isolated Tauri launch modules and Rust integration tests under
  `spikes/tauri-promotion/src-tauri`.
- Added the headless Electron entry, SQLite workload, and confined private protocol under
  `spikes/tauri-promotion/ownership`.
- Added the native runner, entry bundler, focused Vitest suite, and local gate. Registered the
  new proof and staged the worker in the existing disposable package.
- Updated the promotion boundary notes and readiness evidence.

## Validation

| Gate | Result |
| --- | --- |
| Native arm64 packaged matrix | Pass. [Detailed evidence](tauri-11-exclusive-database-ownership.md) |
| Electron boot and renderer boundary | Two Playwright tests passed using a separate temporary profile. |
| Imported-read-only native regression | Pass. Four routes, unchanged source, destination read-only, verified restart and rollback. |
| Full Harness gate | Pass. 2,911 tests across 258 files, formatting, lint, type checking, Electron build, dispatch isolation, and dependency verification. npm audit findings were advisory. |
| Promotion local gate | Pass. 55 focused tests, 27 Rust tests, formatting, Clippy with warnings denied, capabilities, and source boundaries. One Rust entry runs as a subprocess fixture. |

## Scope and deviations

The native worker runs a fixed, two-second-bounded, read-only `getconf` preflight to verify the
system temp directory independently. It exits before readiness, SQLite initialization, and the
DB-open grant. The database workload holds no DB-capable grandchildren. The rehearsal uses an
ignored Cargo build cache to avoid rebuilding dependencies between runs.

The first staged run corrected the ordering of the native architecture verifier’s arguments. A
later run caught a race when probing a side file that disappeared during orphan shutdown.
The revised probe observes the stable database until the owner exits, then checks any surviving
side files. The retained failed fixture was verified free of handles and processes before cleanup.

## Acceptance and security review

- [x] Disposable actors prove both live contention directions, repeated startup races, and clean
  handoffs.
- [x] Native crash recovery proves generation checks, live-worker veto, WAL integrity, fresh
  writes, and handback.
- [x] The native command verifies fixture and handle cleanup and emits redacted evidence.
- [x] Blocking validation gates, independent technical review, and independent verification passed.
- [x] Sebastian Romero approved the disposable-profile security boundary for native process
  handling, filesystem confinement, and database ownership on 2026-11-26.

Production Tauri remains **NO-GO**. The evidence covers the disposable ownership proof and
native arm64. Production-profile integration, native Intel execution, Developer ID signing and
notarization, credential reauthentication, and promotion review remain open.
