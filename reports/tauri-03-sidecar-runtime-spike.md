# Tauri 03 Sidecar Runtime Spike — Evidence Report

## Decision

**Bounded arm64 spike: PASS (complete with concerns).**

**Production sidecar extraction: NO-GO.** The architecture is now evidenced on arm64, but x64
execution, the controlled Electron performance baseline, production signing/notarization, and the
required human security reviews remain promotion gates.

This result proves a disposable packaged Tauri application can own a pinned Node runtime, isolated
Node-ABI native modules, authenticated framed transport, bounded cross-process PTY flow control,
real Harness helper launchers, one-restart crash recovery, and zero-orphan shutdown. It does not
claim production route/data parity or that Electron can be removed.

## Runtime and package matrix

| Item | Pinned / observed value | Evidence |
|---|---|---|
| macOS target | `aarch64-apple-darwin` | Release package and all 15 smoke scenarios passed |
| Node | `22.12.0` | Checksum-verified app-owned runtime |
| Node module ABI | `127` | Staging and authenticated readiness |
| npm | `10.9.0` | Pinned Node distribution |
| `better-sqlite3` | `12.11.1` | Isolated Node-ABI tree and packaged readiness |
| `node-pty` | `1.1.0` | Isolated Node-ABI tree and packaged readiness |
| Rust | minimum `1.100` | Pinned toolchain contract |
| Tauri | `2.12.7` | Exact Cargo dependency |
| `tauri-plugin-shell` | `2.6.0` | Exact Cargo dependency |
| Package size | about 163 MiB | Current spike bundle; not a size target |
| x64 | staging definition present | Packaged execution pending matching hardware |

The Node arm64 archive SHA-256 is pinned in the stage manifest. Download is opt-in and restricted to
the official Node distribution host. Staging is transactional and refuses checksum, archive path,
ABI, architecture, or root-native-module contamination failures.

## Evidence matrix

| Requirement | Result | Evidence |
|---|---|---|
| App-owned runtime | PASS | Rust launches the target-named external binary; no system Node or Electron-as-Node fallback |
| Native ABI isolation | PASS | Nested locked tree; exact native versions and arm64 Mach-O bindings verified |
| WebView authority | PASS | Only three fixed proof commands; no shell/process/filesystem/SQL/network permission |
| Authenticated transport | PASS | 4-byte length, HMAC-SHA-256, generation, sequence, request ID, bounded kinds |
| Framing limits | PASS | 64 KiB frames, 128 KiB receive buffer, 128-byte identifiers, bounded pending work |
| Fault handling | PASS | Real timeout, early exit, stderr flood, bad native readiness, and stdout contamination fixtures |
| SQLite | PASS | Synthetic temp DB write/read/close/confinement; temp root removed |
| PTY semantics | PASS | Input, Unicode, resize, size reporting, exit 0/7, cancel |
| PTY transport | PASS | Rust withholds initial credit; eight 32 KiB credits; 256 KiB maximum in flight |
| PTY integrity | PASS | Exactly 10 MiB; SHA-256 `b5eec3f68ef64d15e82dad91ff908582c5f081e61a62e22427af9bec2cd35f8d` |
| Production helpers | PASS | Actual compiled PTY command, MCP, and Claude activity-hook entries execute under packaged Node |
| Crash recovery | PASS | Active DB, paused PTY, and helper/grandchild crashes fail once, never replay, restart once |
| Shutdown | PASS | Graceful request, bounded wait, process-group TERM, bounded wait, KILL/reap, idempotent cleanup |
| Package integrity | PASS | Ad-hoc deep signing followed by strict deep verification; not production identity signing |
| Electron regression | PASS | Full unchanged Electron gate completed successfully |
| Frozen contract | PASS | `src/shared/**` has no diff |

## Packaged scenario matrix

All scenarios ran through the release `.app`, used sanitized marker/ledger schemas, and passed
external PID and process-group liveness probes:

1. `normal`
2. `startup`
3. `database`
4. `paused-pty`
5. `recovery`
6. `helper-grandchild`
7. `cancelling-pty`
8. `crash-database`
9. `crash-paused-pty`
10. `crash-helper-grandchild`
11. `fault-startup-timeout`
12. `fault-early-exit`
13. `fault-stderr-flood`
14. `fault-native-readiness`
15. `fault-stdout-contamination`

The crash scenarios require an observed active operation, exactly one pending failure, no replay,
fresh authenticated readiness after the one allowed restart, and disappearance of the old process
group. The fault scenarios require exact bounded, content-free categories. No smoke-created process,
process group, database, or temporary root survived validation.

## Validation results

- `bash ci/tauri-sidecar-gates.sh`: sidecar stages passed; its final Electron run once exposed an
  unrelated timing failure after 2,407 tests, and the isolated test passed 9/9.
- Final standalone `bash ci/harness-gates.sh`: **PASS**, 225 files / 2,408 tests, build,
  dispatch-isolation, dependency dry-run, and native rebuild all passed.
- Sidecar TypeScript focused suite: **128/128 passed**.
- Rust: formatting and Clippy with warnings denied passed; **15/15 tests passed**.
- Full 15-scenario packaged smoke: **PASS**.
- `codesign --verify --deep --strict`: **PASS** after deterministic ad-hoc signing.
- `git diff --check`: **PASS**.
- `git diff -- src/shared`: empty.
- `npm audit`: advisory-only existing dependency backlog, 42 findings; not introduced or resolved by
  this spike.

## Review and verification

The named heightened-scrutiny review initially rejected simulated Node-local PTY credit, generic
helper fixtures, incomplete shutdown evidence, restart failure handling, late-response handling,
predictable temp roots, and weak checksum/version validation. Each finding was corrected and the
final review returned **PASS** with no remaining code findings.

Independent verification repeatedly tried to disprove the marker claims. It required real
cross-boundary credit, actual compiled production helpers, synchronized cancellation/recovery,
active-work crashes, five real launch/transport faults, strict bundle verification, and global
cleanup. The final verdict is **COMPLETE WITH CONCERNS** for the arm64 bounded spike.

## Weakest evidence and residual risks

- x64 has deterministic staging support but no execution evidence on matching hardware.
- The package is ad-hoc signed only. Production identity signing and notarization are unproven.
- The 10 MiB case proves correctness and bounded flow control, not a performance budget.
- The controlled Electron baseline and whole-process-tree memory comparison remain pending.
- The Tauri 02 transport review and this phase's required human security review still block
  production promotion.
- The spike deliberately omits production data/profile ownership, credentials, updater, route
  parity, Windows/Linux, and renderer migration.

## Next decision gate

Use this result to plan the next bounded extraction phase, but do not begin production sidecar
promotion until the x64 run, baseline comparison, signing/notarization plan, and human reviews are
recorded.
