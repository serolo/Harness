# Implementation report: Tauri 10A verified local repository reads

## Plan and status

`plans/tauri-10-verified-local-repository-read-plan.md`

The disposable, fixture-backed phase is closed. Sebastian Romero approved the Tauri 10A checkout
boundary on 2026-11-25. Production Tauri remains **NO-GO**.

## Implementation

| Task | Work |
| --- | --- |
| Baseline | Independently reviewed the Tauri 09 imported UI and passed its historical gate. Committed the baseline as `af35da7`. Added the exact reviewed inventory and fixtures for its guard. |
| Native reader | Pins the launcher-selected directory and reads one bounded `.git/HEAD` file only after authorization. Rejects indirect paths and unsafe metadata. Releases the grant on directory replacement, sidecar loss, or main-window destruction. |
| Launch and authorization | Adds `--inspect-repository` only for imported launches. The initial authenticated Node generation checks the active project's stored path for exact equality and returns a private boolean. Rust serves the existing `project:getCurrentBranch` contract. |
| Renderer | Adds the manual branch button to the existing imported view in the opt-in mode. Separates the live checkout branch from the copied workspace branch and scopes pending/results to the selected workspace. Both imported modes skip event subscription and cancellation. |
| Native and regression proof | Adds a fixed, fixture-only packaged runner, a Tauri 10A phase gate, and diagnostics restricted to counts and verdicts. The runner observes three packaged launches, mismatch denial, restart revocation, byte stability, and process cleanup. |

The implementation reused the existing Tauri shell, typed renderer transport, and DB read lease.
No schema migration or shared/preload change was needed. The three Tauri commands and capability
manifest match the baseline. Electron remains the production shell.

## Orchestration and review

Parallel subagents provided implementation and independent test authoring. Tasks followed the
baseline, native reader, authorization, renderer, and smoke dependency order. The independent
code reviewer examined IPC, read-only database use, the native Git/filesystem boundary, process
and window ownership, and package isolation. The independent verifier checked the implementation
against the plan, including the frozen interfaces and the packaged evidence.

The first technical review found that the inventory could miss a staged protected-path change
when the unstaged bytes matched the approved commit. The regression reproduced the gap in a
disposable clone. Independent re-review passed after the inventory checked both Git states.

## Validation and limits

See `reports/tauri-10-verified-local-repository-read.md` for the evidence matrix, test cases, and the
packaged result. `npm run tauri:dev:repository:smoke` demonstrates the branch button in the
same deployed WebView as the read-only profile. It verifies the successful branch response and
the sanitized denial after restart.

**VERIFIED** for the fixture-backed scope. The full Harness gate passed 2,887 tests. The Tauri
phase gate passed 216 focused tests, 33 Rust tests, the existing two native regression smokes,
and the packaged repository smoke. The full gate reported a non-blocking npm audit advisory.

The packaged smoke drives the Tauri CLI from the repository root and uses a fixed icon override
from the Tauri 04 fixture. The existing build entry point changes directories before running the
frontend build, and the default development icon lacks a suitable macOS bundle representation.
Those pre-existing limits are outside this phase's package proof. The smoke uses an unsigned
debug app and leaves the committed Tauri configuration and signing settings intact.

The optional real-checkout rehearsal awaits separate explicit authorization. The fixture proof
covers the selected checkout's branch read in the disposable shell. Release readiness and broader
Git, GitHub, terminal, settings, and write parity remain open.
