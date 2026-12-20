# Tauri 17 disposable agent sign-in implementation report

**Status: DONE for the disposable macOS scope on 2026-11-28.** Codex and Claude Code sign-in,
the Claude Code sidecar restart, normal shutdown, and interrupted cleanup have live evidence.
Sebastian Romero approved the disposable credential and process boundary. A fresh relaunch
after the interruption remains an unobserved check. Production Tauri remains **NO-GO**.

## Scope and implementation

[Tauri 17](../plans/tauri-17-disposable-agent-sign-in-plan.md) adds a packaged macOS auth-only
development mode. **Production Tauri remains NO-GO.** The shared Agents Settings UI uses the
provider CLI's status for **Connect**, **Refresh**, **Cancel sign-in**, and **Disconnect**.

| Area | Implementation |
| --- | --- |
| Admission | `--agent-sign-in` is separate from the normal disposable launcher. The launcher and broker check the attested graphical test account, and the broker verifies the inherited lease and armed fixture identities. The native preflight requires the account's unlocked login Keychain. |
| Provider commands | The Node sidecar uses fixed public CLI commands and validated, root-owned native executables. Claude Code uses a private configuration directory. Codex uses a private `CODEX_HOME` with file storage, a pinned official route, and an isolated log location. Both providers run with a controlled environment. |
| Connection boundary | The provider owns the browser login. The WebView receives installed and authenticated booleans, an optional bounded version, and one provider-bound `finished` outcome. Auth mode denies the general terminal, imported profiles, workspace mutations, and other providers. |
| Cancellation and recovery | Cancellation waits for the owned process and its cleanup acknowledgement. A late cancellation cannot claim success after a completed connection. A launcher-owned, content-free record survives interruption. Cleanup verifies the Keychain before and after logout and keeps the record if eligibility, ownership, or the outcome is ambiguous. A supervised restart probes the same profile and avoids replaying sign-in. |

The implementation used separate launcher, sidecar, and renderer contributors. The main
session integrated the Rust broker, wrote independent regression fixtures, and ran the gates.
A separate reviewer and verifier checked the credential, process, and renderer boundaries.

## Verification

- Independent code review passed after tightening the managed-policy checks, native Keychain
  preflight, and cancellation acknowledgement. The six focused suites passed 208 tests. Tauri
  typechecking, Rust formatting and Clippy, and 46 Rust tests passed.
- The full repository gate passed with two Vitest workers. All 3,025 tests passed across
  265 files, followed by the Electron build, dispatch isolation, and dependency verification.
  Earlier parallel runs hit timing-sensitive tests in the unchanged diff watcher and delegation
  broker. Both passed in isolation. The dependency audit reported advisory findings.
- The regular macOS login was denied by the launcher before staging or running either CLI. The
  packaged native eligibility helper also denied that login.
- The packaged Tauri 16 Settings behavior smoke and all six existing macOS smoke commands passed.
  These runs cover the ordinary Settings, workspace, registration, renderer and terminal, imported
  profile, and imported repository entry points with synthetic fixtures.
- The deterministic launcher tests use the Darwin lease and a mocked provider. They cover exclusive
  admission, armed recovery, Keychain verification failure, and refusal after profile replacement.
- Provider, sidecar, and renderer tests cover sanitized status, route and owner denial, cancellation
  after a mocked provider write, cancellation acknowledgement ordering, and refresh and disconnect.
  Managed or ambiguous provider policy fails closed. An offline test checks the exact policy
  probe outputs without launching providers.
- The protected paths match entry commit `af35da7ce309b90cf3a092aad5413fe372baca92`. This includes
  Electron main and preload, Electron packaging, database schema and migrations, frozen shared
  contracts, and Tauri capability and permission files. No production root `src-tauri` exists.

## Live acceptance

The disposable macOS account, Tauri 12 attestation, and both native provider executables are
provisioned. The installed Apple Silicon executables are Claude Code 2.1.332 and Codex 0.154.0.
Both vendor signatures were verified before installation. The installed copies matched those
verified binaries and passed the launcher’s native executable checks. The portable debug test
kit also passed an in-memory SQLite check with its bundled runtime.

On 2026-11-28, the operator confirmed Codex connected in the disposable macOS account. Claude
Code opened its browser sign-in and the operator authorized it. macOS then displayed
**Keychain Not Found** and offered to reset the defaults. The launcher had checked Keychain
lookup using the disposable account's home while Claude ran under a temporary `HOME`.
[Apple's Keychain implementation](https://github.com/apple-oss-distributions/Security/blob/main/OSX/libsecurity_keychain/lib/StorageManager.cpp#L1919-L1954)
uses `HOME` to resolve relative user Keychain paths. The fix uses the attested account's `HOME`
for Keychain lookup, keeps Claude's credential namespace under a private `CLAUDE_CONFIG_DIR`, and
checks Keychain lookup with the exact environment passed to Claude. Fixture admission refuses
existing default Claude profile entries in the disposable account, and cleanup checks that they
remain absent. The rebuilt debug app and launcher were installed in the existing shared test kit.
The focused suites passed 18 tests, Tauri typechecking passed, and the repository gates passed
with 3,026 tests.

The first retry stopped at fixture admission because the disposable macOS account already had
default Claude profile entries. A separate launcher in the shared test kit can move the two
entries into a private backup in that same account, then start Tauri 17. It verifies the attested
login, holds the existing exclusive lease during the move, and leaves the Keychain untouched.
The helper refused execution from the regular macOS account. The operator reported that the
Claude Code retry worked after running the helper. The launcher independently recorded that the
rebuilt app opened in the disposable account. Provider connection status is operator-reported.

The operator completed the Claude Code restart check in Settings and quit Harness with Claude
still connected. For that run, the launcher independently recorded a passed native preflight,
an observed sidecar restart, and successful cleanup with the disposable fixture removed after
normal shutdown. The launcher checks provider logout and disconnected status before removing
an armed fixture. The receipt records process and cleanup outcomes. The operator observed the
connection status in Settings. Earlier runs also recorded clean shutdown, including a sidecar
restart during the Codex test.

The operator completed the launcher-interruption test with Claude Code connected. The launcher
recorded a passed native preflight, an intentional `SIGTERM`, successful logout and cleanup,
and removal of the disposable fixture. The live control markers were gone after the test.
The run ended at verified cleanup. A separate relaunch after the interruption was not observed.

## Human security review

Sebastian Romero approved the Tauri 17 credential and process boundary for the disposable macOS
account on 2026-11-28. **Production Tauri remains NO-GO.**
