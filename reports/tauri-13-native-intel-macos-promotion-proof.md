# Tauri 13 native Intel macOS promotion proof

**Native Intel evidence is pending. Production Tauri remains NO-GO.**

The functional proof is prepared in a [manual Intel workflow](../.github/workflows/tauri-native-intel-proof.yml).
It checks the native runner architecture and source, inventories and verifies the packaged Mach-O
files, runs the workspace and PTY proof, and runs the real loopback updater. The workflow checks
the exact fixture throughput digest, checks WebKit exit in the launcher smoke, and checks for new
updater fixture and process residue. Its summary carries redacted results and source, lockfile,
and executable digests. It uses temporary ad-hoc bundle signatures and disposable updater keys.

| Check | Status | Evidence |
| --- | --- | --- |
| Proof source | Pinned locally | `27ab2c254a57e34920c602d15a4c5257e4664d44` checked out cleanly on an isolated proof ref. It includes the earlier Tauri 11–12 proof source and the Intel workflow. |
| Native Intel host | Pending | The available Mac reports Darwin arm64, with native arm64 Node and Rust. The new proof workflow is absent from the remote default branch and cannot be dispatched from this session. |
| Packaged smoke and shutdown | Pending | The Intel workflow requires x86_64 Rust, Node, `better-sqlite3`, `node-pty`, and Mach-O helpers, then validates the packaged smoke and fixture cleanup. |
| Real updater and rollback | Pending | The planned x64 run requires signed install and relaunch, twelve rejected updates, unchanged synthetic profile bytes, known-good recovery, and cleanup. The separate arm64 evidence passed. |
| Controlled x64 performance | Pending | Both x64 reports remain `architecture-hardware-unavailable`. A controlled physical Intel host must collect both runtimes' five scenarios with at least five samples each. The arm64 comparison remains separate. |
| Independent native verification and named security review | Pending | Required before closing the scoped Intel gate. |

The local Apple Silicon checks exercise the proof code and validate the workflow shape. They
cannot establish Intel execution, artifact architecture, or an Intel performance result.
The normal Electron path, frozen contracts, and disposable promotion capability are preserved.
Developer ID signing and notarization remain a separate phase.

## Resuming native verification

Use a dedicated Intel Mac with a graphical session and run Tasks 1–4 of the
[Tauri 13 plan](../plans/tauri-13-native-intel-macos-promotion-proof-plan.md) from the pinned source.
GitHub Actions can run the functional subset once the reviewed workflow exists on the remote
default branch and a maintainer with write access dispatches the selected proof ref. The available
GitHub account reported read access, and no workflow was dispatched.
[GitHub manual workflow requirements](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_dispatch)
