# Tauri development gaps

## Harness Local

Harness Local remembers named browsing workspaces, the selected folder and file, and appearance settings. Workspaces share one checkout per repository. You can create files and folders and edit UTF-8 files up to 1 MiB. Interactive Claude Code and Codex terminals can run together in the active checkout. Stop both before switching workspaces. Automatic terminal restoration, a general shell, separate worktrees, renaming and deleting files, and reviewing changes remain open. Record issues here without including private project details.

## Disposable development preview

Keep notes here so they survive app restarts. Use synthetic examples and omit credentials, personal paths and private content.

| Workflow | Expected | Observed | Reproduction | Status |
| --- | --- | --- | --- | --- |
| Agent chat | Send a turn to Claude or Codex | Offline simulation only | Select Development and inspect chat | Needs provider security design |
| Project storage | Reopen the same project after quitting | Disposable session | Quit and start again | Separate storage review |
| Browser | Work with embedded browser tools | Unavailable | Inspect workspace tools | Deferred |
