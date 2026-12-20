# Tauri 03 Sidecar Runtime Spike — Implementation Report

## Summary

Implemented the disposable Tauri sidecar runtime spike described by
`plans/tauri-03-sidecar-runtime-spike-plan.md`.

Delivered:

- target-aware, checksum-verified Node/native-module staging;
- a sibling Tauri application under `spikes/tauri-sidecar/`;
- matching Rust/TypeScript authenticated framed transport;
- isolated `better-sqlite3` and `node-pty` execution;
- cross-boundary PTY credit, integrity, cancellation, and lifecycle handling;
- production-neutral `HelperRuntime` injection in the three approved Electron paths;
- packaged execution of the actual PTY-command, MCP, and Claude-hook build entries;
- bounded one-restart recovery, process-group teardown, and temp cleanup;
- 15 packaged normal, hostile-close, crash, and launch/transport fault scenarios;
- opt-in gates, independent tests, heightened-scrutiny review, and evidence reporting.

No production Tauri backend, production profile, schema migration, or frozen shared-contract change
was introduced.

## Notable files

- `src/main/process/helperRuntime.ts` — explicit Electron/Node helper runtime descriptor and child
  environment builder.
- `src/main/process/pty-command.ts`, `src/main/harness/codex.ts`, and
  `src/main/harness/claudeActivityObserver.ts` — the three approved injection sites.
- `scripts/tauri-sidecar-stage.mjs` — pinned, transactional target staging and production-helper
  resource closure.
- `scripts/tauri-sidecar-smoke.mjs` — packaged scenario runner and external PID/PGID verification.
- `spikes/tauri-sidecar/sidecar/src/**` — Node protocol, registry, SQLite, PTY, helper, and fault
  endpoints.
- `spikes/tauri-sidecar/src-tauri/src/**` — Rust codec, supervisor, process-group ownership, and
  closed proof commands.
- `ci/tauri-sidecar-gates.sh` — opt-in build, signing, smoke, and Electron-regression gate.

## Task-by-task result

### Task 1 — Runtime manifest and package boundary

Complete. Node `22.12.0`, ABI `127`, both macOS archive hashes, native package versions, and Cargo
dependencies are pinned. Staging is offline by default, architecture-aware, checksum-verifying,
atomic, and isolated from root Electron native modules.

Validation includes URL/host allowlisting, archive traversal, checksum, cache, ABI/architecture,
atomic publication, and root-native hash protections.

### Task 2 — Helper runtime seam

Complete. Electron remains the source-compatible default. Explicit Node mode selects the injected
executable and omits `ELECTRON_RUN_AS_NODE` for PTY-command, Codex MCP, and Claude-hook paths.

The packaged spike builds, stages, and runs the three actual production helper entries with private
synthetic configurations and destinations. The destination verifies the clean environment, while
the smoke ledger verifies helper/grandchild cleanup.

### Task 3 — Authenticated bounded protocol

Complete. Matching codecs implement length-prefix framing, HMAC-SHA-256, generation and sequence
checks, request/stream ownership, strict kinds, readiness-first ordering, late/unknown-frame
rejection, and bounded content-free failures. Shared golden vectors cover fragmented/coalesced
reads and invalid boundaries.

Protocol limits:

- frame: 64 KiB;
- undecoded input: 128 KiB;
- identifier: 128 bytes;
- PTY chunk: 32 KiB;
- PTY credit: eight chunks / 256 KiB.

### Task 4 — Sidecar supervision and native readiness

Complete. Rust alone resolves and launches the app-owned runtime with raw output, process-group
ownership, kill-on-drop, cleared environment, authenticated readiness, exact version/ABI/arch/native
checks, and private randomized `0700` roots. SQLite uses only disposable synthetic data and removes
its database/root on shutdown and failure.

Real packaged fixtures cover readiness timeout, early exit, bounded stderr flood, native-readiness
failure, and stdout contamination.

### Task 5 — PTY semantics and backpressure

Complete. The sidecar starts with zero credit and pauses the actual PTY. Rust intentionally
withholds credit, grants an eight-chunk window, consumes authenticated chunks, returns credit, hashes
the stream, and cancels on timeout. The packaged result is exactly 10 MiB with SHA-256
`b5eec3f68ef64d15e82dad91ff908582c5f081e61a62e22427af9bec2cd35f8d`.

Input, Unicode, resize, clean/non-zero exit, cancellation, cancel-vs-close, late frames, and ID reuse
are covered.

### Task 6 — Crash recovery and shutdown

Complete. The supervisor uses explicit starting/ready/recovering/failed/shutting-down/stopped states,
fresh generation/authentication per launch, one automatic restart, exactly-once pending failure, no
replay, and circuit-open failure after the budget is consumed.

Real packaged crashes occur while SQLite is active, a PTY is paused, and a production MCP
helper/grandchild is active. Shutdown is graceful request, bounded wait, process-group TERM, bounded
wait, KILL/reap, then temp removal. The external runner independently probes every recorded PID and
PGID.

### Task 7 — Packaged macOS proof

Complete on arm64. The release `.app` runs all 15 fixed scenarios listed in the evidence report.
The WebView has only the reviewed fixed proof commands. Markers and ledgers contain only allowlisted
versions, booleans, categories, counts, checksums, generations, and numeric process identifiers.

The bundle is deterministically ad-hoc deep-signed and passes strict deep verification. This is
local integrity evidence, not production signing or notarization.

### Task 8 — Gates, review, and readiness record

Complete. Final results:

- sidecar TypeScript: 128/128;
- Rust: 15/15, formatting and Clippy clean;
- packaged scenario matrix: 15/15;
- full Electron gate: 225 files / 2,408 tests plus build and dependency checks;
- shared contract diff: empty;
- heightened-scrutiny review: PASS;
- independent verifier: COMPLETE WITH CONCERNS.

## Architecture execution matrix

| Target | Stage support | Package | Execute | Status |
|---|---:|---:|---:|---|
| arm64 macOS | yes | yes | yes | PASS |
| x64 macOS | yes | pending matching runner | pending matching runner | PENDING |

Cross-compilation or staging alone is not counted as x64 execution evidence.

## Deviations and corrections made during implementation

- Early PTY work simulated credit inside Node. Review rejected it; the final implementation moves
  authenticated stream chunks and credits across the Rust/Node boundary.
- Early helper proof used one generic fixture. Review rejected it; staging now packages and executes
  the actual three production build entries with a bounded transitive resource closure.
- Early lifecycle markers claimed cleanup before observing it and leaked disposable databases. The
  final marker derives from observed shutdown, random private roots are removed, and external
  PID/PGID probes are mandatory.
- Early smoke covered only a happy path. Independent verification expanded it to synchronized
  hostile close, active-work crash, and real launch/transport fault cases.
- Strict verification initially failed on an unsealed local bundle. The opt-in gate now applies an
  ad-hoc deep signature and verifies it strictly before smoke.

Obsolete debug processes and temporary roots created while finding these defects were terminated
or moved to Trash. Final packaged runs produced no observed residue.

## Review findings and resolution

All named review findings were resolved:

- cross-boundary credit and bounds;
- real packaged production helpers;
- truthful shutdown/PID/PGID evidence;
- restart-launch failure state;
- late/unknown response rejection;
- randomized private temp-root ownership;
- exact digest and native versions;
- cancellation/recovery synchronization;
- active-operation crash matrix;
- real startup/transport fault fixtures;
- generated-output lint isolation.

The final heightened-scrutiny review reported no blocking or non-blocking code findings.

## Remaining concerns and go/no-go

The implementation phase is complete for the bounded arm64 spike. Production extraction remains
**NO-GO** until:

- the same package executes on x64 macOS hardware;
- the controlled Electron baseline and memory/throughput comparison are recorded;
- production signing identity and notarization are designed and proven;
- required human reviews for the Tauri 02 transport and Tauri 03 process/PTY/package boundaries are
  complete.

The current 163 MiB spike package is evidence of runtime ownership and correctness, not proof of the
final lightweight product size.
