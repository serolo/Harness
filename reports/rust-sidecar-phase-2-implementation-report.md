# Phase 2 implementation report

[Migration plan, Task 2](../plans/rust-sidecar-removal-plan.md) · [Run the storage checks](../scripts/runtime-parity/README.md#rust-storage-and-startup-recovery)

## Outcome

The isolated Rust helper can now create and clean up its own disposable Git checkout, open and migrate SQLite, seed Development and recover interrupted manual chats before admitting requests. The forced-parent-death test starts that path without Node or the development launcher. The daily Tauri app still dispatches to Node. The Rust implementation is compiled for tests only, with no renderer changes or expanded permissions.

## Implementation

All native paths below are relative to spikes/tauri-dev-shell/src-tauri.

| Files | Behavior |
| --- | --- |
| Cargo.toml and Cargo.lock | Test dependencies pin rusqlite 0.37 with bundled SQLite, UUIDv7 for legacy tab backfill, rustix for descriptor-relative cleanup and ordered JSON for settings repair. |
| src/runtime/storage/profile.rs | Creates a private session and owner lock, initializes a local repository and linked Development checkout with fixed Git arguments, and pins directory and file identities. Refuses links, substitutions and unrecognized profile entries. Cleanup targets known basenames relative to verified directory descriptors. |
| src/runtime/storage.rs | Restricts opens to clean synthetic copies, checks the schema version before opening writable, enables WAL and foreign keys, validates project and workspace columns and seeds one project and workspace in a transaction. Rejects overlapping store lifetimes and repeated or skipped generations. |
| src/runtime/storage/migrations.rs and storage/migrations/*.sql | Mirrors all 28 registry entries in original order including both version 8 and 15 siblings, schema repair probes, legacy data backfills and the version 28 reservation. Each step commits its version and edits atomically. |
| src/runtime/recovery.rs | Closes streaming manual turns with a non-null context and no reversion. Clamps the end to the last event or start, bounded by start and the current clock. Updates affected active working workspaces to needs_attention in the same transaction. Rechecks ownership before commit. No scheduler, provider or automatic Resume runs. |
| src/runtime/mod.rs, session.rs and isolation.rs | The store worker owns the connection and signals successful initialization before Ready. The process lane opens only after this signal. A timed-out or failed startup denies admission. On worker restart the next owner must use the pinned profile. |
| src/runtime/storage/tests.rs and scripts/runtime-parity/storage* | Exercise constraints, rollback, contention, failed startup, clean restarts, owner exclusion and comparison against the existing Node service. The dedicated Vitest config includes storage.test.ts. Both languages run the same recovery.sql and recovery.json fixture. |

## Evidence

| Check | Result |
| --- | --- |
| Locked Cargo test | 324 passed. Three entries are skipped by default. The isolation harness runs two as private subprocesses, and the storage filter runs the Node comparison explicitly. |
| Focused storage with the comparison enabled | 14 passed. Fresh Rust and Node databases and an upgraded legacy copy matched on schema SQL, indexes, constraints, triggers, rows, integrity and foreign keys. Reopening in Node preserved the snapshot. |
| Recovery and process isolation | Two recovery checks and two isolation checks passed. Ownership revocation rolled back both sets of writes. Killing the disposable parent required a drain receipt, exit of the helper and child, and survival of a separate sentinel. |
| Node service suite | 26 passed including the shared recovery scenario. The Phase 0 SQLite capture still matches. |
| npm run check | 531 passed. Typecheck and renderer build passed with existing browser-data and chunk-size warnings. |
| Daily launch compatibility | Both npm run dev and npm run tauri:dev reached renderer bootstrap with the existing Node backend and exited with status 0. |
| Other checks | Locked Cargo check, rustfmt, Clippy, dedicated TypeScript check, ESLint, Prettier and ledger verification passed. |

The Rust SQLite library is 3.50.2 and the Node reference uses 3.53.2. Comparison covers the exercised features and synthetic inputs. The macOS arm64 checks used Rust 1.100 and Node 22.24.0. The existing manifest declares Rust 1.85, but the already locked transitive uuid 1.29.3 requires 1.89. The minimum toolchain remains unverified. No minimum-version change was made.

## Review and limits

Parallel coder agents owned profile management and migration translation. A separate test author implemented the storage comparison. The main session integrated worker admission, storage policy, seed, recovery and lifecycle checks. Independent security review by the code-review agent store_review passed after three corrections. The opener refuses residual WAL, SHM or journal files before any write. Profile removal uses pinned descriptors. Settings repair honors the last repeated JSON key. The phase2verify verifier independently reran storage, recovery, isolation, the Node suite and locked Cargo check.

The profile is an immutable synthetic checkout. Dirty worktrees, live user databases and recovery of uncheckpointed files after an abrupt storage-process crash are outside this proof. An uncertain profile is retained. The helper is a private test process, with no packaged app activation. The historical gate and proof suite are unavailable in this checkout. Human security approval remains open before activation.

## Rollback

The schema stays at version 28. No new on-disk migration or downgrade is needed. Revert the Phase 2 test modules, worker integration, dedicated test dependencies and matching lockfile edits together, keeping Phase 1 intact. Use a new disposable session. Never remove SQLite side files to force admission or run the synthetic profile cleanup on a user checkout.
