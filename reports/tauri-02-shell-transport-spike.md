# Tauri 02 — Shell and Transport Spike Evidence

## Scope

This is disposable readiness evidence under `spikes/tauri-shell/`, not a production Tauri runtime.
Production Electron code and the frozen shared contract remain unchanged.

## Environment

| Component | Version |
| --- | --- |
| macOS / architecture | 26.6.2 / arm64 |
| Xcode | 26.5 |
| Node.js / npm | 22.12.0 / 10.9.0 |
| Rust / Cargo | 1.100.0 / 1.100.0 |
| Tauri JS API / CLI | 2.12.5 / 2.12.6 |
| Tauri Rust / build | 2.12.7 / 2.7.6 |

## Evidence

| Area | Evidence | Status |
| --- | --- | --- |
| Closed typed broker | 12 passing Rust boundary/state tests | PASS |
| Structured command errors | 12 passing frontend adapter tests plus Rust serialization test | PASS |
| Structured stream errors | Packaged WebView receives `internal` / `synthetic stream failure` / `{kind: synthetic}` | PASS |
| Broadcast lifecycle | Async registration/unsubscribe and ownership tests | PASS |
| Channel stream | Packaged 4 MiB ordered payload; checksum `319553536` | PASS |
| Cancellation | Abort, duplicate cancel, producer removal, and late-frame coverage | PASS |
| Renderer hardening | Packaged WebView reports no forbidden globals | PASS |
| Visible proof UI | Native packaged window rendered six `PASSED` checks and the success diagnostic | PASS |
| Capability boundary | Named security re-review passed the exact seven-permission allowlist | PASS |
| Independent verification | Release rebuild (13.89 MiB), strict packaged smoke, cleanup, and acceptance-criterion audit | PASS |
| Electron regression | Full gate passed: 217 files and 2,230 tests | PASS |

## Capability Audit

The main WebView capability includes only the five custom spike commands and core event
listen/unlisten. No shell, process, filesystem, SQL, updater, opener, HTTP, or secret-store plugin is
included. Capabilities supplement the broker's closed route and payload validation.

## Named Security Review Remediation

The named capability/broker review identified unbounded registries, an ABA cleanup race, a
renderer-supplied authoritative broadcast field, and missing packaged stream-error evidence. The
implementation now enforces per-owner/global capacity, retains worker reservations through exact-
generation exit, prevents stale completion from removing a replacement, constructs broadcast
`source` in Rust, rejects unknown request fields, and requires the live WebView to revive the exact
bounded stream `AppError`. The named security re-review passed with no blocking findings, and the
independent verifier passed the implementation after the real stream-error and visual evidence were
recorded. Repository policy still requires a human reviewer for this privileged boundary.

## Limitations and Weakest Evidence

- The proof UI is a bounded React transport harness, not the complete product renderer.
- The macOS WebView smoke self-reports from real frontend JavaScript; it is not DOM automation.
- The Node sidecar, native modules, PTY, SQLite/data discovery, credentials, updater, signing,
  notarization, full route parity, Windows, and Linux remain unproven.
- The controlled arm64 Electron baseline remains pending. Smoke measurements are not performance
  evidence and cannot support production promotion.
- Human review remains required by the repository's two-reviewer rule before this privileged
  boundary is merged or promoted.

## Recommendation

The disposable shell/transport proof is ready for required human review. Do not promote it into
production configuration: the sidecar, data/credentials, updater/signing, full parity, x64 evidence,
and controlled arm64 performance baseline remain separate blocking migration work.
