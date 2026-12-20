# Tauri 05 Promotion Readiness — Evidence Report

## Decision

**Disposable arm64 promotion candidate: PASS for the bounded local package proof.**

**Planning production `src-tauri/**`: NO-GO.** Native x64 execution, Developer ID signing and
notarization, production profile ownership and credential integration, and final human promotion
review remain open.

The [controlled arm64 pair](benchmarks/arm64-controlled.md) passed all five performance budgets on
2026-11-26. The original local package details below describe the earlier Tauri 05 artifact.

## Evidence matrix

| Gate | Result | Evidence / limitation |
| --- | --- | --- |
| Disposable boundary | PASS | no root `src-tauri/**`; two custom WebView commands; no shell/filesystem/SQL/HTTP/updater/credential capability |
| arm64 native stage/package | PASS | Node 22.12.0 / ABI 127; native `better-sqlite3` and `node-pty`; 162.19 MiB local-proof app (167,868 KiB allocated) |
| arm64 packaged execution | PASS | authenticated control, real git worktree, native PTY, exact 10 MiB stream, active backpressure barrier |
| Deterministic shutdown | PASS | app plus both recorded sidecar process groups gone; runner root absent after final smoke |
| x64 native execution | PENDING | Tauri 13 prepared a manual no-secrets workflow. The disposable package and real updater await native Intel execution. [Tauri 13 proof status](tauri-13-native-intel-macos-promotion-proof.md) |
| Ownership primitive | PASS with production integration pending | advisory lock, real OS process-start identity, PID-reuse distinction, no-follow/fstat checks, deliberate recovery, durable audit marker |
| Cross-runtime DB ownership | PASS on disposable arm64 profiles | Electron and packaged Tauri shared one lease, including live-sidecar recovery veto and dirty WAL recovery. [Tauri 11 evidence](tauri-11-exclusive-database-ownership.md) |
| Credential transition model | PASS | persisted synthetic legacy bytes/references remain identical through cancel, failed write/retry, state restart, and rollback; fake store ends empty |
| Packaged credential reauthentication | PASS on disposable arm64 profiles | Tauri 12 independently repeated the Keychain preflight, five process-kill cases, Electron rollback, and cleanup under the provisioned test login. Production provider selection remains open. [Tauri 12 evidence](tauri-12-credential-reauthentication.md) |
| Updater signature primitive | PASS, non-blocking | bounded custom model rejects wrong key/arch/channel, downgrade, tamper, and truncation |
| Real updater install/recovery | PASS on arm64 | signed forward install and relaunch, 12 rejected cases, restored known-good Tauri bundle, retained Electron smoke, unchanged synthetic profile |
| Controlled arm64 benchmarks | PASS | 50 samples on the same Apple M4 Pro, all five architecture-candidate budgets passed |
| Developer ID/notarization | PENDING | manual non-publishing workflow exists; no credentialed signed/notarized/stapled arm64/x64 result |
| Full Electron regression | PASS | 238 files / 2,563 tests, production build, dispatch isolation, dependency dry-run, native rebuild |

## Local arm64 artifact identity

Base HEAD: `948c6c5fc27f748752f3ad50999e9d59537e435a` on macOS 26.6.2 / Apple M4 Pro.
The working tree contained the migration implementation, so staging deliberately classified this
artifact as `local-proof`; it is not a clean-source, release-equivalent benchmark candidate.

| Component | Version / digest |
| --- | --- |
| Harness candidate | `0.1.0`; executable SHA-256 `b541040348c7c1315c985f4192e230d456c0b1ff9e9a922fc3640c477ea71628` |
| Node runtime | `22.12.0`, ABI `127`; SHA-256 `53dc65febda99ecaafe692de5ec60efdc2f7bd4fb14d1ba8cd30dc2af103953f` |
| Native modules | `better-sqlite3` 12.11.1; `node-pty` 1.1.0 |
| Tauri | 2.12.7; CLI 2.12.6; updater plugin 2.14.1 |
| Provenance resource | SHA-256 `220fedb2afc4c0e56bb8142a0ce4fa55f292c72ccd170dca5e681e149446b7cc` |

The local app is ad-hoc development output. Its hashes and size identify only this local proof; the
benchmark parser rejects `local-proof` provenance. They are not performance, Developer ID,
notarization, or stable-release evidence.

## Validation

- Promotion local gate: PASS — 188 TypeScript tests, 11 Rust trust tests, both TypeScript projects,
  frontend build, Rust formatting, Clippy with warnings denied, and capability/boundary checks.
- Fresh arm64 stage, release app build, and packaged `all` smoke: PASS.
- Final smoke observed native PTY throughput of 10,485,760 bytes, exact digest/category evidence,
  authenticated control, explicit lock/credential model checks, clean app exit, zero recorded process
  groups, and removed runner state.
- Full repository gate: PASS — formatting, lint, type checking, 2,563 tests, build, isolation, and
  dependency verification. The existing `npm audit` findings remain advisory.
- Final heightened-scrutiny local review: PASS — no remaining actionable local blocker.
- Independent verification: local arm64 package PASS; overall phase INCOMPLETE/NO-GO because the
  explicit external acceptance gates remain pending. `actionlint` was unavailable locally; the
  workflow parses as YAML, but hosted workflow validation remains pending.
- At the initial Tauri 05 checkpoint the benchmark reports were pending. The follow-up arm64
  comparison records controlled medians and all budget verdicts.
- The [packaged arm64 updater rehearsal](tauri-real-updater-arm64.md) records the separate native
  install, failure handling, and rollback evidence.

## Remaining blockers

1. Execute the packaged x64 matrix on native Intel hardware, including updater rehearsal and
   zero-residue checks. Run the controlled benchmark pair on one physical Intel Mac.
2. Run the manual Apple-credential workflow for arm64 and x64 and independently verify hardened
   runtime, Developer ID, notarization, stapling, Gatekeeper, mounted DMG, smoke, and cleanup.
3. Integrate the fixture-proven ownership contract into normal application startup and shutdown,
   including the production supervisor descendant ledger, before any production profile is opened.
4. Select the production credential provider and prove real packaged crash/relaunch behavior.
5. Complete the named review of the updater boundary and final human promotion review.

Production-shell planning remains **NO-GO** while those gates are open.
