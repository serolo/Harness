# Tauri 06 — Full-Renderer Development-Shell Evidence

## Decision

**PASS FOR THE BOUNDED DEVELOPMENT SHELL.** The existing Harness renderer can now run in the
disposable Tauri shell with isolated project/workspace reads and the terminal vertical slice. This
does not promote production `src-tauri/**`, close Tauri 05 release blockers, or authorize Electron
removal.

## Bounded capability

- Renderer: the existing Harness `App` module graph through a runtime-neutral typed transport.
- Commands: `app:ping`, `project:list`, `workspace:list`, `workspace:get`, `pty:write`,
  `pty:resize`, and `pty:close`.
- Stream: `pty:open` over an owner-scoped Tauri `Channel`.
- Events: registration/cleanup mechanics only; no backend event parity.
- Data: a launcher-generated synthetic profile snapshotted into a private read-only destination.
- Execution: a fixed shell rooted only in a bootstrap-owned synthetic worktree mapping.

Every other command or stream is unsupported and fails closed. The WebView has no shell,
filesystem, dialog, HTTP, opener, updater, SQL, secret-store, raw sidecar, profile-path, or
arbitrary-program authority.

## Evidence matrix

| Evidence | Status | Result |
| --- | --- | --- |
| Runtime-neutral renderer transport and unchanged Electron default | PASSED | Focused renderer/preload tests and the full Electron gate passed |
| Existing renderer boots through `npm run tauri:dev` | PASSED | Native smoke required a successful renderer boot and renderer-owned terminal start |
| Four isolated project/workspace reads | PASSED | Native smoke completed the fixed read routes against the isolated synthetic profile |
| PTY started-first, input, Unicode, resize, abort, close | PASSED | Native smoke proved ordered start, explicit close, Unicode, resize, abort, and terminal end |
| Bounded credit/backpressure and ownership rejection | PASSED | Native smoke observed more than eight bounded chunks; focused Rust checks passed |
| Crash/no-replay/one-restart behavior | PASSED | A fresh PTY started after the sole restart; a second crash opened the circuit and the next request failed closed |
| Window/app/signal cleanup and zero residue | PASSED | External process and private temporary-root probes were empty after smoke exit |
| Minimal capability audit | PASSED | Exact generated broker permissions; no shell/filesystem/dialog/HTTP/opener/updater/SQL/secret-store authority |
| Named heightened-scrutiny review and independent verification | PASSED | Initial review blockers were fixed; final review had zero findings and independent verification passed |

## Native smoke evidence

On 2026-11-21, `npm run tauri:dev:smoke` exited successfully with route count `8`, restart count
`1`, and status `passed`. The exact privacy-safe marker required true renderer boot, renderer-owned
terminal start, explicit PTY close, post-restart PTY start, second-crash failure, circuit-open
rejection, backpressure, Unicode, resize, abort, and deterministic shutdown proofs. The focused
smoke-validator suite passed all 16 cases, and post-run process and private temporary-root scans
were empty.

## Validation evidence

- Focused Tauri 06 suite: 12 files / 110 tests passed.
- Tauri frontend and sidecar TypeScript typechecks and the real-renderer frontend build passed.
- Rust formatting and Clippy with warnings denied passed; all 6 Rust tests passed.
- Native arm64 staging passed with Node 22.12.0 / ABI 127 and isolated arm64
  `better-sqlite3`/`node-pty` addons.
- The Tauri 06 capability and protected-boundary audits passed. Root `src-tauri/**` is absent;
  `src/shared/**`, `src/preload/**`, and prior spike directories have no tracked diff.
- The final exact `bash ci/tauri-dev-shell-gates.sh` invocation passed end to end.
- `bash ci/harness-gates.sh` passed 245 files / 2,634 tests, Electron production build, formatting,
  lint, typecheck, dispatch isolation, and dependency dry-run. The repository-wide dependency audit
  remains advisory and reported 42 existing findings (21 moderate, 16 high, 5 critical).
- One integrated-gate attempt encountered an unrelated same-timestamp FIFO test failure after all
  Tauri-specific stages passed. That test passed in isolation, and the subsequent complete Harness
  gate passed. Earlier load-sensitive DiffService/delegation tests followed the same pattern.

## Review evidence

The first heightened-scrutiny review found two critical Rust lifecycle defects: authenticated
sequence allocation was not serialized with its pipe write, and startup/shutdown did not own every
pre-readiness failure or await graceful shutdown acknowledgement. The runtime now allocates,
encodes, and writes under one send-state mutex; uses a launch mutex and RAII startup guard; bounds
readiness; routes `shutdown_ack`; waits for natural exit; and escalates only after the grace period.
Adversarial Rust tests cover forced concurrent ordering, silent hostile startup cleanup, committed
registration, bounded silent reads, and delayed acknowledgement. Final re-review passed with zero
findings. Independent verification reproduced the focused, Rust, native-smoke, boundary, and
zero-residue evidence and returned **COMPLETE WITH CONCERNS**: human merge review, advisory
dependencies, unrelated test flakiness, and untracked prior-spike history remain explicit concerns.

## Privacy boundary

Evidence may contain only versions, ABI/architecture, route/restart counts, booleans, bounded
categories, dimensions, timings, and digests. Reports and markers must not contain paths,
project/workspace names, profile or DTO content, PTY bytes/commands, SQL, environment values,
authentication material, secrets, or raw protocol frames.

## Promotion boundary

Tauri 05 remains **NO-GO**. Controlled whole-process benchmarks, matching-host x64 execution,
production database ownership, credential reauthentication, real updater rollback, Developer ID
signing/notarization, and human promotion review remain pending independently of Tauri 06.
