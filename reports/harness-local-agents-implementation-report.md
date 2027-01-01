# Harness Local 0.5.0 interactive agents

## Completed work

- Added Claude Code and Codex tabs with explicit launch, permission guidance, interactive input and output, resizing, exit status, stop and restart. The Files tab keeps the current directory and refreshes on return.
- Added a native macOS pseudo-terminal and typed start, read, write, resize, stop and quit requests. The initial working directory comes from a verified checkout descriptor. The renderer cannot supply a program, process flags, environment or working directory.
- Restricted sessions to one per provider in the active checkout. Switching repositories or workspaces requires stopping the sessions. Window close and Quit ask before stopping agents. The editor handles unsaved work first.
- The installed Codex CLI showed YOLO mode on an unconfigured launch. Harness now explicitly requests workspace-write and on-request approvals. Claude Code starts in manual permission mode. No global settings are edited.

## Files

The terminal components and tests live in apps/local/src/agents.tsx, agents.css and agents.test.tsx. Changes to main.tsx and the transport connect them to the workspace. Native process handling lives in apps/local/src-tauri/src/pty.rs and library/agents.rs, with integration in main.rs, library.rs and repo.rs. The local Cargo version, README and gaps list were updated.

## Review and limits

The execution path, typed transport, shutdown, and fixed permission flags passed independent review. The existing Tauri capability is unchanged. No new package dependency, SQLite migration, provider API wrapper or Node sidecar was added. The disposable preview is unchanged.

The agents share a real checkout. Workspace writes can occur without a prompt. CLI settings, hooks, sign-in, history, provider requests and charges are managed by the installed tools. Harness keeps terminal output in memory and has no automatic session restoration. Stop targets the terminal process group. Detached jobs can survive it.

Quit and restore the prior 0.4.0 development bundle for rollback. This preserves the project list, CLI history and working tree changes.

## Verification

The daily check passed 560 tests including 28 local interface and transport tests. All 40 native tests passed. Both locked Cargo checks, Clippy, formatting, lint, synthetic SQLite capture and ledger checks passed. The historical gate script is absent.

The installed macOS 0.5.0 build opened both installed CLIs together in a temporary checkout. Both displayed folder trust prompts. Keyboard input, switching tabs, natural exit on cancel, Stop and the active-session quit prompt were exercised. No trust was granted and no prompt was submitted to a provider. Authentication, model responses and tool execution remain unverified. The app profile matched its original bytes after forgetting the temporary project.
