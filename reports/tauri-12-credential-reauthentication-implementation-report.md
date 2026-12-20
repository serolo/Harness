# Tauri 12 implementation report

## Plan and source

`plans/tauri-12-credential-reauthentication-plan.md`

The phase began at `af35da7ce309b90cf3a092aad5413fe372baca92` with 73 existing worktree
entries recorded by content digest, including the approved disposable Tauri 11 evidence.
The session used parallel subagents because the team tool was unavailable.

## Tasks

| Task | Result |
| --- | --- |
| Isolated provider and host check | Passed on native arm64 under the disposable graphical login. The ordinary development login was refused before Keychain access. |
| Crash-safe journal | Implemented and verified by the durable failure and replay suite. |
| Packaged launch and Electron fixture | Implemented. The signed arm64 app rejected the current login, and isolated Electron seed and new-process readback passed. |
| Native matrix | Passed all five process-kill checkpoints, exact-item cleanup, and Electron rollback under the disposable graphical login. |
| Review and closure | Independent source review, local verification, and the fresh native arm64 rerun passed. Sebastian Romero approved the disposable-profile security boundary on 2026-11-26. |

## Files

- Added three promotion-spike Rust modules for the provider, journal, and private packaged entry.
- Added the isolated Electron legacy fixture, fixed runner, local gate, and independent suites.
- Updated the promotion build registration, package commands, and readiness documents.

## Validation and limits

See the [credential evidence](tauri-12-credential-reauthentication.md) for confirmed behavior.
The local phase gate passed 52 Vitest and 43 Rust tests, type checks, Rustfmt, and strict Clippy.
The separate Electron boot tests, imported-read-only native smoke, and Tauri 11 packaged arm64
ownership matrix passed. The signed Tauri 12 bundle's ineligible-login check passed independently
of the JavaScript launcher guard.

The full repository gate passed 2,916 tests across 259 files, plus formatting, lint, typecheck,
Electron build, and dependency verification. The initial run had two failures in the existing
Git diff and scheduled-task suites. Both passed in isolation and in the final full run. The
dependency audit reported advisory findings.

The standalone preflight and full packaged matrix passed after provisioning the disposable login
Keychain file with owner-only permissions. Both successful runs removed their temporary fixtures.
The independent verifier observed the rerun under the disposable login and confirmed preflight,
all five crash cases, Electron rollback, the packaged login guard, and cleanup. **Production Tauri
remains NO-GO.**

## Changes from the initial design

- The journal carries a non-secret monotonic attempt number. Review found that a previously
  accepted request could be submitted again after compensation or rollback. The journal now
  consumes the attempt before opening the provider, and local tests cover stale and failed attempts.
- The Tauri proof leaves `HOME` unset so Security.framework can resolve the attested disposable
  login's Keychain settings. Native scratch paths remain private, and the Electron fixture keeps
  its own private home.
- The runner bounds both child exit and pipe closure. It signals only its unreaped direct child.
