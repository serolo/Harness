# HAR-9 implementation

[Plan](../plans/har-9-plan.md) · Sequential implementation and review, with no subagents.

The CLI and MCP share the strict workspace.setup request. Desktop checks the project grant, resolves effective settings, verifies the registered checkout and asks for one-time consent. It repeats those checks before admission. The control ledger retains the operation ID for the life of the grant, subject to the existing 1,024-entry capacity. The server refuses new writes when full. A lost completion becomes unknown.

The workspace manager runs project Setup in place with its allocated port and an empty reused-folder list. Existing workspaces skip checkout preparation and folder copying. Named startup steps use the Desktop process runner. The final selected name accepts the readiness port, matching creation. Watch step zero represents project Setup. Later entries correspond to the submitted order. No command output is persisted or streamed to control clients.

## Evidence

- The locked offline Rust workspace suite passed 34 tests with two build jobs. Formatting and Clippy with warnings denied passed.
- The disposable fixture in src/main/control/workspaceSetup.test.ts passed with the debug CLI, stdio MCP and a bundled Electron 43.1.0 main process. It exercised SQLite, real Git worktrees, default and ordered named scripts, a real TCP listener, exit 7, skipped and unknown outcomes, replay after listener restart, conflicts, disconnection, changed settings and branch, revoked and wrong grants, and isolation. It also passed with direct control requests.
- The standalone build used cached lockfile inputs, a locally compiled SQLite binding and a small assertion adapter in place of Vitest. Approval responses and bearer injection were fixture-only. No live profile, Keychain or signed release was used.
- Direct checks with cached Prettier, TypeScript solution builder and ESLint passed. Dispatch isolation and the dependency dry run passed. Offline audit provides no current vulnerability assurance.
- The standard full gate stopped at missing local Prettier. The normal Vitest and npm build commands also lacked electron and electron-vite. The checkout had no node_modules and no dependency install was performed. Full repository verification remains outstanding.
