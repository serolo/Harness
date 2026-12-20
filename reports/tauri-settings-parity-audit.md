# Electron and Tauri Settings parity audit

## Scope

This compares the User and Projects tabs in the shared Settings modal against what the default
`npm run tauri:dev` runtime implements. It covers both the controls and the behavior they trigger.
A preference that saves successfully can still be waiting for its feature to be migrated.

The audit uses the disposable synthetic launch. The imported profiles offer read-only project and
workspace views with no Settings access. Production Tauri remains **NO-GO**. This review does not
use a live Electron profile, credentials, or an external account.

## Progress since the audit

- Tauri 16 delivered completion sound preview, Settings for the registered synthetic project,
  and keeping worktrees on archive. [Tauri 16 evidence](tauri-16-disposable-settings-behavior-implementation-report.md)
- Tauri 17 verified Claude Code and Codex sign-in in the separate attested disposable macOS
  login, including shutdown cleanup after interruption. [Tauri 17 evidence](tauri-17-disposable-agent-sign-in-implementation-report.md)
- Tauri 18 wires the saved Project Actions run mode to two built-in offline actions in the
  disposable shell. [Tauri 18 evidence](tauri-18-disposable-project-actions-implementation-report.md)
- Tauri 19 added the read-only sample browser and Rust Basic search under `--fixture-knowledge`.
  [Tauri 19 evidence](tauri-19-offline-knowledge-search-implementation-report.md)
- Tauri 20 connects the existing project controls to that browser, including live refresh,
  revocation and local overrides. [Tauri 20 evidence](tauri-20-offline-knowledge-settings-parity-implementation-report.md)
- Tauri 21 adds read-only History and Review to the sample browser. Both follow the wiki
  switch independently of search. [Tauri 21 evidence](tauri-21-offline-knowledge-history-proposal-review-parity-implementation-report.md)
- Tauri 22 adds a separate disposable rejection option. Review refreshes after a decision.
  [Tauri 22 evidence](tauri-22-offline-knowledge-proposal-rejection-event-parity-implementation-report.md)
- Tauri 23 allows one queue update in a separate approval session. The wiki switch
  controls approval even when Basic search is unavailable.
  [Tauri 23 evidence](tauri-23-offline-knowledge-proposal-approval-synthetic-wiki-updates-implementation-report.md)

## User settings

| Section | What works in `tauri:dev` | Remaining Electron behavior |
| --- | --- | --- |
| General | Saves the desktop notifications master switch, completion, error and attention switches, and the selected completion sound. | Preview the selected sound. Deliver native notifications and play the completion sound when a supported turn finishes. Verify that master and per-event preferences are respected. |
| Models | Saves the default and review model and effort plus fast mode. A fresh composer reads the saved default model and effort. | OpenCode choices appear in Electron when OpenCode is configured. Real provider execution remains outside Settings in Tauri. Review model, review effort, and fast mode have no active consumer in either runtime's current source. Track those separately from migration parity. |
| Agents | Provides Claude Code, Codex, and Cursor tabs and stores the default harness, Plan/Default mode, and common and provider watchdog limits. The saved harness now applies to new synthetic workspaces. | CLI install, version, and authentication status and refresh. Claude Code and Codex terminal sign-in, reauthentication, and API key add, reveal, and delete. Cursor account status. Apply run mode and watchdogs to real turns. Electron also exposes Auto accept, the harness implementation selector, and Claude in Chrome. |
| Git | Uses the branch prefix for new synthetic branch suggestions. Stores merge strategy. Synthetic archive protects dirty worktrees and removes the worktree on confirmed archive. | Apply the merge strategy in the PR merge workflow. Support the preference to retain a worktree on archive and preserve its restore behavior. Discover SSH identity metadata. Connect, refresh, and log out of GitHub through `gh` or connect with a personal access token where supported. |
| Environment | Shows that environment and command configuration are unavailable in the test session. | Edit User run scripts and their execution mode. Edit environment variables. Edit MCP server definitions, arguments, and environment values, including masked values and reveal controls. Prove the settings are used only for their authorized workflows. |
| Integrations | Shows that live account management is unavailable. The separate opt-in GitHub read fixture covers only its documented read routes. | Atlassian CLI detection, refresh, sign-in, reauthentication, logout, and active-site status. GitHub account controls are in the Electron Git section. |
| Appearance | Light and Dark apply throughout the window and restore after reload or a supervised sidecar restart. | No missing control in the disposable scope. Persistence across a new launch follows the lifetime of the profile. |
| Privacy | Shows telemetry as off for the test session. | Anonymous usage analytics opt-in and crash/error reporting opt-in with their separate activation states. An offline proof can use a test sink and keep reporting off by default. |
| Advanced | Explains the temporary profile. | Inspect or change the managed root, browse for a folder, and reset development data with confirmation and restart. A disposable proof would exercise only launcher-owned roots and data. |

## Project settings

| Section | What works in `tauri:dev` | Remaining Electron behavior |
| --- | --- | --- |
| Project selection | The existing Settings modal accepts the seeded test project. | Projects registered through the disposable Add Local Repo flow still cannot use Settings. Support a second authorized fixture and verify cross-project isolation and archived-project denial before expanding project selection. |
| Actions | Stores the project run mode. | Add, edit, reorder, and remove named terminal actions. Configure workspace setup and archive scripts. Prove run mode, invocation, cancellation, and cleanup. The existing PTY and terminal actions would consume script content, so a storage test alone cannot prove parity. |
| Delegation | Edits each role's provider and the bulk-reader threshold in shared or local layers. | Enable or disable Bulk reader and Code writer, configure model overrides, recheck Gemini/Kimi CLI status, and apply these settings to worker execution. |
| Knowledge | The default session stores shared retrieval, extraction and result limit preferences with the service off. With `--fixture-knowledge`, the seeded project controls wiki and search enablement, Basic or None, and a 1–100 result limit in shared and local layers. History and previews work with search off. `--fixture-knowledge-rejection` permits rejection. `--fixture-knowledge-approval` permits rejection and approval of one fixed update while the wiki is enabled. | Live wikis and Git history, proposal creation, moves, arbitrary edits, persistent conflict handling, QMD, indexing, reranking, retrieval and extraction, context budgets, imports and catalog changes remain outside the fixture. |
| Jira | Edits project keys, status colors, and custom-field mappings with the existing editor. | Exercise those choices in a Jira issue workflow with an isolated fixture. Live account setup is the separate User integration capability. |

## Cross-cutting gaps

- Electron persists preferences across fresh launches and supports user TOML, a project-shared DB
  layer, repository-local TOML and file watching. Tauri uses disposable storage and retains
  eligible edits within the current launch. Keep real settings migration, legacy repository
  settings, and external editing as distinct acceptance cases.
- Credential storage was rehearsed with disposable credentials in Tauri 12. Wiring GitHub,
  Jira, and agent authentication into this renderer still needs its own proof. Never use the
  existence of a credential rehearsal to mark a Settings connector as functional.
- Full parity includes effects from Settings. Validate equivalent behavior from the actual modal,
  then verify reload, restart, and cleanup for each new capability. Keep fixtures and release
  gates independent. The named Tauri 15 boundary review is still pending.

## Suggested implementation order

1. **Local Settings behavior.** Add sound preview using the existing fixed sound choices. Admit
   the specifically registered synthetic project to Project Settings and prove isolation. Add
   the retain-worktree preference with archive, restore, crash, and dirty-worktree tests.
2. **Offline workflows.** The fixture actions and sample Knowledge browser now consume
   disposable preferences. Treat arbitrary shell commands, environment values,
   MCP setup, agent memory reads, and executable workers as separate authority decisions.
3. **Accounts and native effects.** Add GitHub, Jira, and agent setup in separately reviewed
   disposable slices. Follow with native notification delivery, SSH metadata, privacy controls
   against a local sink, and launcher-owned Advanced operations. Live credentials, data roots,
   and reporting require separate release decisions.

## Gap closed during the audit

New synthetic workspaces now use the saved **Default harness** when their create request omits a
harness. A caller's explicit choice still takes precedence. With no saved setting, the same
schema default used by Electron applies. The selection is workspace metadata and does not launch
or authenticate a provider. Existing workspace records retain their original selection.

The full repository gate passed 2,986 tests. A native arm64 debug bundle of the disposable shell
passed Settings and workspace lifecycle smokes while the existing `tauri:dev` session kept its
port. The native check found the expected harness on both newly created fixture workspace rows.
Focused tests cover an edited default, restart recovery, and explicit override precedence. The
verification removed its fixtures and reaped its own processes.

## Source and evidence

- [Shared Settings modal](../src/renderer/features/settings/SettingsPanel.tsx),
  [declared controls](../src/renderer/features/settings/fields.ts),
  [environment editor](../src/renderer/features/settings/RunScriptEditor.tsx), and
  [project actions editor](../src/renderer/features/settings/RepoScriptsEditor.tsx).
- [Tauri Settings service](../src/main/tauri/devShellSettings.ts),
  [synthetic workspace lifecycle](../src/main/tauri/devShellWorkspace.ts), and
  [broker allowlist](../spikes/tauri-dev-shell/src-tauri/src/settings_boundary.rs).
- [Tauri 15 implementation evidence](tauri-15-disposable-settings-parity-implementation-report.md),
  [Tauri 12 credential evidence](tauri-12-credential-reauthentication-implementation-report.md),
  and [Tauri release readiness](../docs/tauri-release-readiness.md).
