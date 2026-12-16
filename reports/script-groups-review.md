# Saved script groups review

## Verdict

PASS on local re-review. The code-review agent inspected the changes against the project architecture, conventions and security rules. A separate verifier exercised the fixes. Existing local changes for Claude context usage were outside the review.

## Findings

| Severity | Finding | Resolution |
| --- | --- | --- |
| High | Automatic workspace creation and archive can run lifecycle jobs without terminal tabs. | TerminalPanel checks the workspace creation and archive stores and disables duplicate reruns. The automatic job test covers both transitions. |
| High | Positional IDs broke Rerun after reordering. | The action ID is now independent of list position. A regression test reverses the saved rows and resolves the original IDs. |
| Medium | Different commands with the same name could reserve one another. | Main disambiguates duplicate names by command digest, and the editor excludes ambiguous names from groups. Startup jobs still match by script name. |
| Medium | Windows argv quoting can change double quotes in a saved command. | Windows uses a fixed cmd invocation with a child environment variable for the saved program. A Windows-only PTY test covers quoted input. It was skipped on macOS. |

## Acceptance criteria

- [x] The Run menu hides active scripts per workspace and restores them on completion. TerminalPanel.test.tsx covers tab closure, automatic lifecycle jobs, startup jobs and overlapping selections.
- [x] Project Actions supports saved group creation, editing, renaming and removal. RepoScriptsEditor.test.tsx verifies atomic writes and membership preservation.
- [x] Each selected idle member opens a separate tab. The Electron test checks real worktree output and verifies that the long-running member starts once.

## Security review

- **IPC and preload.** The existing typed pty:open stream accepts an optional action ID. Main validates the workspace and resolves only configured IDs. Failures follow the scoped stream error boundary. No raw IPC or Node access was added to the renderer.
- **Terminal execution.** Main passes each saved program separately to the user shell. Group labels, workspace metadata and renderer-provided command strings never enter the program. PTYs remain registered for teardown, cancellation covers the native load window and closing a running action still requires confirmation.
- **Settings.** Group names are trimmed and bounded. The editor uses the existing project settings write and the existing scripts.run array. No DB schema or migration change.
- Human review of IPC, terminal execution and settings remains part of the repository's pre-merge process.

## Run menu follow-up

PASS. The follow-up review checked group ordering after a settings refresh, the shared horizontal separator, lifecycle ordering and the Electron test. The renderer now puts all available groups first with a single divider before the other scripts. This change has no new IPC, command execution or persistence surface.
