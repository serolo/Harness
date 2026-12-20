# Cross-runtime profile ownership contract

Status: Tauri 05 prototype. It is exercised only on runner-created synthetic profiles and is not
wired into Electron or production startup.

## Contract

Both runtimes must acquire the same advisory lock file before opening SQLite, checking migrations,
or starting a service that can reach the database. The profile root is canonical, owner-only, and
not a symlink; the marker is mode `0600`. The held file descriptor—not marker contents—is the
exclusive authority. Metadata contains only schema version, runtime category, random generation,
PID, and OS process-start identity; it never contains a profile path, command, workspace, or user
value. PID is not identity and is never evaluated without the recorded start identity.

The future Electron implementation must use a Node binding/helper with Unix `flock(2)` semantics
matching Rust's `LOCK_EX | LOCK_NB`. Atomic creation alone is insufficient because a crash can leave
the marker behind. A non-owner cannot unlock or unlink the marker.

## State and teardown

1. Validate and canonicalize the profile root.
2. Open the fixed marker without following a symlink and acquire the advisory lock.
3. Write and sync `owned` metadata with a new generation.
4. Only then open SQLite or run a migration.
5. On shutdown, stop new work, reap child processes, close database handles, write/sync `clean`, and
   release the lock last.

Crash recovery never trusts a caller-supplied liveness boolean, PID, or timestamp alone. The spike
queries the OS for the recorded PID's process-start identity, presents deliberate recovery
confirmation, matches the generation, and acquires the no-follow/fstat-validated OS lock before
writing a durable recovery audit marker. A live matching process, mismatched generation, symlink or
hard-link substitution, tamper, or active lock fails closed; a reused PID is distinguished by its
different start identity. Production integration must additionally require its supervisor's durable
child/process-group ledger to prove all registered descendants are gone before recovery.

## Rollback

Recovery and rollback operate on a backed-up synthetic copy during this phase. The source DB, WAL,
SHM, settings, and opaque credential blobs remain byte-identical. Production adoption still needs an
Electron implementation, backup/durable migration marker, reverse path, and a separate reviewed
schema rollback note if schema changes are introduced.
