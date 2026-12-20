# Tauri 08 — Synthetic Workspace Lifecycle and Event-Parity Evidence

## Decision

**PHASE PASS; PRODUCTION TAURI REMAINS NO-GO.** The disposable full-renderer Tauri development
shell implements the bounded synthetic workspace lifecycle and event surface from the Tauri 08
plan. Deterministic tests, native crash/restart evidence, residue checks, the full Electron
regression gate, independent code review, independent verification, and named human security
review pass. Production Tauri remains **NO-GO**.

The trusted Tauri 01–07 entry baseline is commit
`1299ef089e953bb4de18852905d3eaf864c1072e`, reviewed by Sebastian Romero on 2026-11-21. That
approval closed the Tauri 07 entry boundary. Sebastian Romero approved the Tauri 08
Git/filesystem/database/PTY/process/recovery/shutdown security boundary on 2026-11-21.

## Bounded capability

- Commands: `project:listBranches`, `project:getCurrentBranch`, `workspace:suggestNames`,
  `workspace:archivePreview`, `workspace:archive`, `workspace:restore`, and `workspace:update`.
- Streams: the existing PTY stream plus `workspace:create` and `workspace:archiveStream`.
- Events: `workspace:status`, `workspace:created`, `workspace:updated`, and `workspace:archived`
  through one private owner-scoped renderer feed.
- Authority: fixed launcher-owned synthetic repository, worktree, copied profile/database, and
  lifecycle-journal roots; stored paths are data and never grant authority.
- Creation: explicit branch-based workspaces only. Clone/add/remove project routes, directory
  pickers, PR/issue-seeded creation, arbitrary setup scripts, external apps, live profiles,
  production credentials, and GitHub mutations remain unsupported.
- Packaging: exactly the prior three custom Tauri permissions remain; no root `src-tauri/**` exists.

## Evidence matrix

| Evidence | Status | Result |
| --- | --- | --- |
| Reviewed entry baseline | PASSED | Commit `1299ef0` is an ancestor and the allowlisted Tauri 08 delta is validated |
| Exact command/stream/event allowlists | PASSED | Renderer, Rust, and Node independently reject broader routes and malformed payloads |
| Synthetic Git/filesystem authority | PASSED | Canonical launcher roots, fixed IDs, fixed `/usr/bin/git`, no shell, no renderer path authority |
| Lifecycle compensation | PASSED | Create, archive, restore, rename, cancellation, and DB failure paths have regression coverage |
| Dirty-worktree protection | PASSED | Owner-bound preview leases and unchanged-state fingerprints gate archive |
| Event and progress ordering | PASSED | Subscription readiness precedes mutations; success events occur at documented commit points |
| PTY registry parity | PASSED | Active workspaces register after commit, close/unregister before archive, and rebuild after restart |
| Crash recovery and replay | PASSED | One restart reuses the copied profile, reconciles the private journal, and does not replay mutations |
| Deterministic shutdown | PASSED | Active and already-closing PTYs settle before acknowledgement; DB ownership closes; synchronized external PID/start-identity plus PGID probes prove zero process residue |
| Native real-renderer smoke | PASSED | Existing React UI drives create, branch rename, cache/DOM observation, update, and archive; deeper native proof covers dirty protection, archived-state restart, restore, and zero residue |
| Electron regression | PASSED | 250 test files / 2,774 tests and the Electron production build pass |
| Independent code review | PASSED | Final review found zero remaining issues across PTY, archive, shutdown, recovery, and process boundaries |
| Independent verification | PASSED | Final verifier judged every technical Tauri 08 acceptance criterion met |
| Human Tauri 08 review | PASSED | Sebastian Romero approved the heightened-scrutiny boundary on 2026-11-21 |

## Validation

- `bash ci/tauri-workspace-lifecycle-gates.sh`: PASS.
  - Reviewed-baseline and protected-path checks.
  - 10 focused test files / 198 tests.
  - Tauri frontend and sidecar TypeScript checks and full real-renderer build.
  - Rust formatting, Clippy with warnings denied, and 23 Rust tests.
  - Exact three-permission capability check.
  - Native result: `status: passed`, `routeCount: 22`, `eventCount: 4`, `restartCount: 1`.
- `bash ci/harness-gates.sh`: PASS.
  - Formatting, lint, typecheck, 250 files / 2,774 tests, Electron production build, dispatch
    isolation, dependency dry-run, and native rebuild.
  - Dependency audit remains advisory with 42 findings: 21 moderate, 16 high, and 5 critical.
- `git diff --check`: PASS.
- Root production `src-tauri/**`: absent.

## Content-free provenance evidence

- Reviewed-baseline manifest SHA-256:
  `843f693da13f74b20c0cdc025619e127ed25d4e7452b558b7f1e05b433f47413`.
- Native marker schema: 22 routes, 4 events, one restart, renderer lifecycle observed, and status
  passed. Volatile debug-binary hashes are deliberately not recorded as stable provenance.

No evidence marker or report contains workspace/branch names, private filesystem paths, Git output,
DTOs, event payloads, process-identifier values, credentials, or repository coordinates.

## Defects found and resolved

Independent lifecycle tests found that an archive DB failure could leave a live row pointing to a
removed worktree. The implementation now recreates the exact managed worktree, restores PTY
registration, emits no success event, and preserves the recovery journal if compensation itself
fails.

Native evidence then exposed two shutdown-proof gaps: the private path registry survived graceful
close, and it survived the deliberate second crash used to prove the circuit breaker. Node now
removes the registry after settled graceful shutdown. Rust removes only the fixed regular registry
file after the process group is reaped when no Node remains; it does not remove operation journals
and rejects symlinks/non-files. The final evidence validator was also aligned with the new
content-free event-feed registration proof.

The first heightened-scrutiny review then found journal crash windows, cancellation residue,
persisted-path rollback authority, archived-bootstrap restart failure, stale event feeds after a
WebView reload, missing existing-branch behavior, and incomplete native renderer evidence. The
corrected implementation now reconciles every journal stage against Git/DB/filesystem state,
retains journals after unsafe compensation, uses the verified canonical rollback path, supports
bounded existing local branches, restarts with zero bootstrap roots after archive, replaces stale
same-owner event feeds, and drives the existing React lifecycle UI with cache/DOM observation.

The final independent pass found two additional fail-closed gaps. Archive confirmation originally
hashed only porcelain status, which could miss same-path content changes, a new clean commit, or a
branch rename. The lease now binds to HEAD, current branch, tracked diff content, and untracked
content identities, with regression coverage for each missed case. Process cleanup originally
scanned command lines for the session path, which did not identify the sidecar or login-shell PTYs.
The launcher now retains real PID-plus-start identities and process groups only in memory. Six
fixed, content-free ready/ack barriers hold each reviewed sidecar/PTY generation until an external
process-tree observation completes; exact markers publish atomically, time out closed, are removed,
and are followed by bounded external zero-liveness checks. No identifier enters persisted evidence.

The last adversarial reviews found a PTY reopen/process-exit race between archive confirmation and
Git removal, plus incomplete cleanup on launcher failure paths. Archive now removes open authority,
awaits observed PTY exit with bounded HUP/KILL escalation, and only then computes its second
full-state fingerprint; safe pre-removal failure or successful compensation restores the registry.
Launcher cleanup reaps the root group and every still-matching tracked identity/group with bounded
TERM/KILL escalation before it may remove the private root, including descendants in separate
sessions.

The completion verifier then found a narrower close-then-archive race: explicit close and stream
cancel hid a PTY from renderer ownership before its process had exited. Pending termination state
is now retained per workspace after the visible entry is removed. Archive awaits active and
already-closing PTYs, and sidecar shutdown withholds `shutdown_ack` until the same global barrier
settles. Regression tests exercise explicit close immediately before archive, stream cancellation
through the same close path, and a delayed exit that holds shutdown acknowledgement.

## Promotion boundary

This phase does not access a live Harness profile, create production `src-tauri/**`, migrate the
production database, broaden Tauri capabilities, replace Electron, or change release/update
authority. The shell remains disposable development evidence. Production Tauri remains **NO-GO**.
