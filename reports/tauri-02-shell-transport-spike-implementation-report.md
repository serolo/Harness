# Implementation Report: Tauri 02 — Shell and Transport Spike

## Plan

`plans/tauri-02-shell-transport-spike-plan.md`

## Orchestration

**Mechanism:** parallel subagents. `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`, but the `TeamCreate`
tool was unavailable, so implementation used the skill's parallel-subagent fallback.

| Agent / role | Task(s) | Outcome |
| --- | --- | --- |
| coder | Toolchain, spike frontend, Rust broker, capability, packaging, smoke runner, gates, docs | DONE |
| test-author | Independent TypeScript, Rust boundary/state, and smoke lifecycle tests | DONE — found three defects before review |
| code-review | Named capability/IPC/process security review and re-review | PASS after four findings were remediated |
| verifier | Acceptance criteria, release bundle, live smoke, isolation, cleanup, and evidence audit | COMPLETE / PASS |

## Tasks Completed

| # | Task | Status | Notes |
| --- | --- | --- | --- |
| 1 | Bootstrap and pin the isolated Tauri toolchain | DONE | Installed Rust 1.100.0 with rustfmt/Clippy; pinned npm and Cargo dependencies. |
| 2 | Build the spike-local typed transport and React proof screen | DONE | Mirrored `invoke`, `onEvent`, and `subscribeStream`; production `src/**` stayed unchanged. |
| 3 | Implement the closed Rust broker and minimum capability | DONE | Exact five-command broker plus core event listen/unlisten; closed typed input and bounded errors. |
| 4 | Prove broadcasts, channels, cancellation, and teardown | DONE | 4 MiB ordered stream, live structured stream error, generation-safe cancellation, capacity bounds, and cleanup. |
| 5 | Run the packaged macOS proof | DONE | 13.89 MiB `.app`; strict WKWebView smoke and native visual confirmation passed. |
| 6 | Gate, audit, review, and record the spike | DONE | Opt-in gate, full Electron gate, named security re-review, and independent verification passed. |

## Files Changed

- **Created:** `spikes/tauri-shell/AGENTS.md`, `README.md`, isolated React/Vite frontend,
  `src-tauri` Rust application, capability/permission manifests, tests, icon, and Cargo lockfile.
- **Created:** `scripts/tauri-spike-smoke.mjs` and `scripts/tauri-spike-smoke.test.ts`.
- **Created:** `ci/tauri-spike-gates.sh`.
- **Created:** `reports/tauri-02-shell-transport-spike.md`.
- **Modified:** `package.json` and `package-lock.json` with exact Tauri CLI/API dependencies and
  spike scripts while preserving Electron scripts and native rebuild behavior.
- **Modified:** `vitest.config.ts` to discover spike frontend and smoke tests.
- **Modified:** `.gitignore` for spike build, smoke, and prior benchmark scratch artifacts.
- **Unchanged:** production `src/main/**`, `src/preload/**`, `src/renderer/**`, `src/shared/**`, and
  production `src-tauri/**` (which remains absent).

## Validation Gate Results

| Gate | Result |
| --- | --- |
| Rust toolchain | PASS — Rust/Cargo 1.100.0, rustfmt, Clippy |
| frontend typecheck/build | PASS |
| frontend + smoke tests | PASS — 19/19 |
| Rust fmt / Clippy | PASS — warnings denied |
| Rust broker tests | PASS — 12/12 |
| capability audit | PASS — exact seven-permission allowlist; forbidden plugins absent |
| release package | PASS — macOS arm64 `.app`, 13.89 MiB |
| real packaged WKWebView smoke | PASS — 4,194,304 ordered bytes, checksum `319553536`, live structured command and stream errors |
| visual proof | PASS — six visible checks reported `PASSED` and the success diagnostic rendered |
| full Electron gate | PASS — 217 files, 2,230 tests, Electron build |
| diff check | PASS |

The first full Electron run had one unrelated timing failure in the existing diff watcher test. Its
22-test file passed immediately in isolation and the complete gate passed on subsequent full runs.
Two concurrent packaged-smoke attempts also interfered with one another; serialized runs passed and
the timeout cleanup left no process behind.

## Acceptance Criteria

- [x] Pinned, recorded Tauri/Rust/npm toolchain and isolated disposable spike.
- [x] Packaged macOS proof screen renders visibly without a blank window.
- [x] Typed `invoke`, `onEvent`, and `subscribeStream` behavior is proven without production renderer
  changes.
- [x] No Node/Electron/raw-Tauri/sidecar or forbidden privileged plugin API is exposed.
- [x] Command and live stream failures preserve bounded `AppError` code, message, and safe details.
- [x] Broadcast subscribe/unsubscribe ownership and Rust-authored provenance are proven.
- [x] Ordered multi-megabyte `Channel<T>` stream is proven without global-event bulk transport.
- [x] Cancellation, late-frame suppression, exactly-once settlement, generation-safe ID reuse, and
  registry cleanup are proven.
- [x] Unknown, malformed, duplicate, oversized, capacity-exhausting, and closed-receiver cases fail
  safely with content-free diagnostics.
- [x] The only enabled capability is the reviewed main-WebView allowlist.
- [x] Success and timeout/failure paths leave no owned process or disposable smoke root.
- [x] Production runtime code and the frozen shared contract remain unchanged.
- [x] Focused, Rust, packaging, smoke, opt-in, and full Electron gates pass.
- [x] Named automated security review and independent verification are recorded.
- [x] Unproven sidecar/data/credentials/updater/signing/parity/performance work and the pending
  controlled Electron baseline remain explicit.

## Issues / Deviations

- The plan intentionally uses a spike-only React proof screen rather than mounting the full product
  renderer, whose startup would require accidental backend parity.
- Independent tests found and the coder fixed raw Tauri rejection detail leakage, an unreachable
  stream-failure index, and raw missing-executable path leakage.
- The first named security review failed on unbounded registries, an ABA producer cleanup race,
  renderer-forgeable broadcast provenance, and missing subsystem guidance. The implementation added
  per-owner/global capacities, exact-generation worker ownership, Rust-authored fields, closed
  deserialization, regression tests, and `spikes/tauri-shell/AGENTS.md`; re-review passed.
- The verifier found that the initial packaged smoke did not exercise the live stream-error path.
  The final smoke now requires the exact Rust `AppError` and a strict `streamError: true` marker;
  reverification passed.
- The controlled Electron arm64 performance baseline remains pending and x64 evidence remains
  hardware-unavailable. This spike makes no performance or production-promotion claim.

## Heightened-Scrutiny Paths Touched

- New disposable Tauri capability/IPC boundary under `spikes/tauri-shell/src-tauri/**`.
- Process-launching packaged smoke under `scripts/tauri-spike-smoke.mjs`.
- Packaging configuration for the disposable spike.

Named automated security review: **PASS after remediation**. Repository policy still requires a
human reviewer before merge or promotion of this privileged boundary.

## Ready for Review

All implementation tasks are done and all blocking technical gates are green. The disposable spike
is ready for required human review; it is not ready for production promotion or performance-based
go/no-go decisions.
