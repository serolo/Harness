# Tauri 04 Copied-Profile Read Model — Evidence Report

## Decision

**Bounded arm64 copied-profile spike: PASS (complete with concerns).**

**Production Tauri data/runtime promotion: NO-GO.** This phase proves only four read-only routes
against synthetic copied data. It does not authorize live profile access, database writes, broader
route parity, production `src-tauri/**`, or Electron removal.

## Runtime and architecture matrix

| Item | Pinned / observed value | Result |
| --- | --- | --- |
| macOS target | `aarch64-apple-darwin` | packaged execution PASS |
| Node | `22.12.0` | packaged readiness PASS |
| Node module ABI | `127` | packaged readiness PASS |
| `better-sqlite3` | `12.11.1` | isolated native tree PASS |
| Tauri | `2.12.7` | exact Cargo dependency |
| `tauri-build` | `2.7.6` | exact Cargo dependency |
| Package size | 140.28 MiB | evidence only; not a size target |
| x64 macOS | matching runner unavailable | PENDING |

## Route parity matrix

| Route | Shared handler | Packaged parity | Important boundary |
| --- | ---: | ---: | --- |
| `app:ping` | PASS | PASS | exact `ok` result |
| `project:list` | PASS | PASS | public DTO projection strips `directoryName` |
| `workspace:list` | PASS | PASS | ordering and archived filtering retained |
| `workspace:get` | PASS | PASS | DTO or `null`; bounded ID |
| Every other command/event/stream | no | no | explicitly pending |

Eight deterministic response cases passed exact, pre-committed digest comparison. Negative cases
covered unknown routes, missing/wrong/extra fields, empty and oversized IDs, malformed booleans,
oversized frames, duplicate request IDs, authentication, generation, sequence, and unsupported
schema boundaries. Errors are normalized to bounded `AppError` data without fixture content.

## Data, ownership, and lifecycle evidence

| Requirement | Result | Evidence |
| --- | --- | --- |
| WAL-safe snapshot | PASS | SQLite online backup captured a committed WAL-resident sentinel |
| Source integrity | PASS | DB/WAL/settings/opaque fixture file digests and logical query digest stayed unchanged |
| Destination confinement | PASS | randomized private root, allowlisted artifacts, alias/symlink/traversal rejection |
| Read-only current schema | PASS | no migration or write pragma; unsupported schema fails closed |
| Exclusive ownership | PASS | destination lease rejects a duplicate owner |
| Closed broker | PASS | exactly four routes; no path, SQL, shell, filesystem, HTTP, or secret capability |
| Active-read recovery | PASS | pending work failed once, was not replayed, and one fresh generation recovered |
| Restart budget | PASS | one restart; second crash opened the circuit |
| Hostile close matrix | PASS | startup, snapshot, active read, recovery, and normal shutdown |
| Cleanup | PASS | recorded PIDs/groups gone and destination artifacts removed |
| Source rollback safety | PASS | source reopened and matched its pre-run digest after failures and cleanup |

The packaged `.app` passed strict deep inspection after deterministic ad-hoc signing. This is local
bundle-integrity evidence only, not production identity signing or notarization.

## Validation

- Focused database, route, sidecar, stage, and smoke tests: 52/52 PASS.
- Rust formatting, Clippy with warnings denied, and 4 tests: PASS.
- Packaged arm64 smoke: PASS (`routeCount: 4`, `restartCount: 1`).
- Frozen shared/preload/renderer contract diff: empty.
- Full Electron regression: PASS, 232 files / 2,460 tests, build, dispatch isolation, dependency
  dry-run, and native rebuild.
- Named heightened-scrutiny review: PASS with no remaining findings.
- Independent verification: COMPLETE WITH CONCERNS; no implementation blocker remained.

## Weakest evidence and promotion blockers

- Packaged x64 execution remains untested on matching hardware.
- Bad authentication, stale generation, and low-level framing are primarily protocol-unit evidence;
  the package proof focuses on route/error parity and lifecycle boundaries.
- The synthetic destination lease is not the final cross-version production profile lock.
- The package is ad-hoc signed; production identity signing and notarization are unproven.
- No controlled Electron/Tauri memory, startup, or throughput baseline was produced here.
- Live-data migration, credentials, updater, full route/event/stream parity, and required human
  promotion reviews remain pending.

The next production extraction phase must remain blocked until those gates are separately planned
and evidenced.
