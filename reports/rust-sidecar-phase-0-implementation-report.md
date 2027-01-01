# Phase 0 implementation report

[Migration plan](../plans/rust-sidecar-removal-plan.md) · [Route inventory](../plans/rust-sidecar-coverage.md) · [Run the checks](../scripts/runtime-parity/README.md)

## Scope and orchestration

Only Task 0 is in scope. Parallel subagents handled inventory, service capture, independent test design, review and reproduction. The main session built and measured an isolated reference. No application logic, permissions, shared contracts, dependencies, build settings or schema changed.

## Frozen reference

macOS 15.7.5 arm64, Node 22.24.0, npm 10.9.9, rustc and Cargo 1.100.0, Apple Git 2.39.5. Staged Node 22.12.0, ABI 127. The reference came from git archive, excluding IDE files and all Phase 0 edits.

| Input | Identifier |
| --- | --- |
| Revision | `276569d7a1b2b55f4359a7bdb44acdabff411085` |
| Git tree | `ce3e93c42cd09786307f8608117fbe9f053eba16` |
| Source tar SHA-256 | `7a507483635c4f960f3e349ba090697d3ec78d0e6380fe88aaf2a4b0bf30e642` |
| Root npm lock SHA-256 | `dff2e54da7362b6370575e05f1e2a9c5805a9b6dc4683936d0ee8b229aafd49f` |
| Sidecar lock SHA-256 | `c2cdbfaa9dafcaac86468b7628756081189c27fa6e944db619a425f5b35821b7` |
| Cargo lock SHA-256 | `060ad929454702bf5945f1caa5400dadd707c730cd17fabf1796cd6c6a42e16f` |
| Stage source digest | `a5d5ccee71bbc87785ced0126e5bdfb391a79bea887fd8d521ced8a7740aab4e` |
| Debug executable, runtime, resources and renderer tar SHA-256 | `72b2f27d75929d4f51792103ada2ca377e63efaf00bf92e478d5435b6dcf0f67` |

Retain the private source.tar, rollback.tar, working reference build, measurement scripts and logs together. Verify hashes before restoring into an empty private directory. Use the pinned Node version, npm ci --ignore-scripts, npm run tauri:dev:stage and the normal launcher with a fresh disposable session. The debug executable relies on its launcher and Vite. Never attach a live profile.

## Changes and limits

- scripts/runtime-parity/ledger.mjs checks the coverage document against transport, native and sidecar sources. Review the actual guards before moving any route. Matching names do not establish authorization.
- scripts/runtime-parity/capture.ts, its tsconfig and baseline.json record one real in-memory SQLite and ordinary chat service example using the launcher's insertDevelopment function. The tooling README and AGENTS.md explain how to reproduce it.
- spikes/tauri-dev-shell/src/transport.runtime.test.ts replays the example through the renderer using a mocked native bridge. Four controls remove a status event, widen a history grant, change the error code and duplicate a stored turn. Native delivery, process death and Git ownership require separate tests.

## Development measurements

The ordinary launcher ran without flags, personal data or provider input. The observer sampled descendants roughly every 100 ms and requested termination by the owned app PID. The first launch compiled the app. Three subsequent launches used fresh processes with warm build caches.

| Measurement | Result | Method |
| --- | --- | --- |
| First development launch | 16.71 s to native process, 18.36 s to first sidecar or bootstrap observation | Includes incremental compilation. Renderer bootstrap separately confirmed in Vite timing output |
| Three fresh launches after compilation | 4.730, 4.500, 4.445 s from npm to bootstrap | DEBUG=vite:time, first renderer/bootstrap.tsx request after getRuntimeMode resolves. Native process to bootstrap took 1.183, 0.857, 0.855 s |
| Idle RSS, app and Node child | Median 135.64 MiB, two processes | Sum of ps RSS eight seconds after bootstrap, range 130.45–148.03 MiB |
| Idle RSS, development tree | Median 671.36 MiB, nine persistent processes | Includes npm, Vite and build helpers. Excludes transient ps and separately parented WebKit processes. RSS can double-count shared memory |
| Staged Node footprint | 121,482,128 executable bytes plus 34,625,018 resource bytes | Regular files under target/debug, excluding symlinks. Native debug executable 45,883,912 bytes and dist assets 14,682,807 bytes counted separately |
| PTY reads | Median 68.81 MiB/s over five idle runs | Staged Node and node-pty, 80×24, fixed /bin/dd producing 128 × 65,536 zero bytes. Spawn to 8 MiB received including JS counting. Excludes renderer and credit flow |

Proposed thresholds for review before runtime changes are a 15% increase in median bootstrap time or app-tree RSS, or 15% lower PTY throughput. Repeat on the same host and build profile before diagnosing a regression. Node processes and bundled Node bytes must reach zero. Bootstrap does not measure first interactive paint or cold filesystem caches. These are development measurements only.

## Validation

| Check | Outcome |
| --- | --- |
| Clean reference installation, native staging, npm run check | Passed. 351 tests, typecheck and renderer build |
| Locked Cargo check and test on reference and working tree | Passed. 292 tests each |
| npm run dev and npm run tauri:dev | Both reached bootstrap and exited with status 0. No listener remained on port 1433 |
| Updated npm run check | Passed. 530 tests across 11 files, typecheck and build. Existing bundle size warning remains |
| Focused launcher and transport tests | 457 passed including 179 new tests. The denial matrix exercises 172 operations for 171 names |
| Separate scripts/runtime-parity/vitest.config.mjs | 25 passed across PTY, ordinary chat and SQLite Resume. No change to daily discovery |
| Node 22 capture, ledger check, dedicated capture typecheck, ESLint and Prettier on new code | Passed. Repeat capture matched the checked-in example |

## Review and remaining decisions

The code-review agent reviewed IPC, storage and process isolation for test safety. The verifier independently ran the focused suite and SQLite comparison and checked rollback hashes. Their review raised missing internal messages and incomplete credit and lifecycle references. The integrated inventory now covers 100 route names, 14 control frames and three retirement messages separately from denied names. The main session reran the checks after correction. Removing each of seven credit, lifecycle and retirement test references in memory caused the expected rejection.

The daily checkout lacks ci/harness-gates.sh and the historical migration proof suite. No historical inputs were changed. This report records the local Phase 0 baseline only. Independent security design approval for runtime changes, agreement on performance thresholds and the Phase 1 process isolation decision remain open. No runtime migration or release approval is implied.
