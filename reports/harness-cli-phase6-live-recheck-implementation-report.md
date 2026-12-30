# Phase 6 follow-up fixes

Both failures in the [live recheck](harness-cli-phase6-live-recheck.md) were reproduced before implementation. The targeted checks now pass.

## PTY transport review

Only Codex app-server requests raw stdin in the private launcher configuration. The launcher validates the flag and sets raw mode on the inherited terminal before spawning Codex. The existing startup timeout and protection against replay remain in effect. Git and other providers retain their default terminal behavior.

- The POSIX Electron regression test uses a real PTY and a local protocol peer. Session resume timed out before the change and delivered the exact 7,330-byte multilingual prompt afterward.
- The installed Codex app-server timed out on an 18,606-byte request in canonical mode and returned the intact ID in raw mode.
- A live ephemeral read-only Codex turn through the rebuilt launcher accepted a 6,323-byte turn/start frame and returned the expected final word.

## Git and filesystem review

Planning and creation inspect the pinned Git tree for a mode 120000 parent before checking for nested configuration. No symlink traversal or user checkout is needed. The filesystem guard remains active.

The Git and SQLite regression test previously received no warning. It now verifies the planning warning, checkout refusal, unchanged worktree list, zero workspace rows and acceptance of an ordinary directory on a different branch.

## Validation

The repository gate passed with formatting, lint, type checking, 2,491 tests passed, three skipped, production build, dispatch isolation and dependency verification. The advisory npm audit reported 49 findings including seven critical. The full Jira and MCP workflow was not repeated. Human review of process launch and checkout remains outstanding.
