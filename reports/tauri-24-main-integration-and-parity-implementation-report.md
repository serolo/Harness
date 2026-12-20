# Tauri 24 implementation report — main integration and parity

[Implementation plan](../plans/tauri-24-main-integration-and-parity-plan.md) · [Route inventory](tauri-route-inventory.md) · [Remaining workflows](../docs/tauri-route-parity.md#remaining-development-work)

**Tauri 24 is complete for disposable profiles. Technical checks passed on macOS arm64. Production Tauri remains NO-GO.**

## Rebase

Replayed four commits from `af35da7` onto local main `e68db78` (one commit ahead of
`origin/main` at `3235698`). New branch tip is `23e6831`. The migration work remains uncommitted.
The original branch tip is retained at `codex/backup-tauri23-pre-rebase-af35da7` and the
pre-rebase working tree at stash `b540121`. All 80 tracked and 118 untracked paths were restored.
Eight paths overlapped main. Conflict resolution preserved both sets of Knowledge instructions,
the Electron browser, the independent Run fixture and project Settings. The folder reuse editor
belongs to Electron Actions. Existing reviewed baseline hashes still identify their original commits.

## Orchestration and tasks

Parallel implementation and test agents worked in separate files. A technical reviewer checked
the boundaries and a separate verifier attempted to refute completion.

| Task | Owner | Outcome |
| --- | --- | --- |
| Compare main against the shell | Investigation agent and lead | Found schema, browser, Settings, terminal and PR picker changes |
| 1. Settings | Settings and terminal coder | User-only Claude auto-compact window round-trips, defaults and provenance checked across restart |
| 2. Terminal | Settings and terminal coder | In-app cancel or confirm, recheck identity, await process exit and preserve the tab for retry after failure |
| 3. GitHub | GitHub coder | Read unlinked recommendations and look up one open PR in the configured project. Creation remains branch-only |
| 4. Integration | Lead and independent test author | Added transport and broker validation, updated the smoke marker, synthetic schema and renderer driver, tested denials |
| 5. Inventory | Lead | Classified 214 commands, 24 events and 11 streams. Of these, 44 commands, 6 events and 5 streams are admitted in at least one bounded mode |
| Review and verification | Separate reviewer and verifier | Corrected both technical findings. Independently checked all 249 entries with the TypeScript checker and ran 469 tests |

## Files changed

- Added the plan, reports and `scripts/tauri-route-inventory.{mjs,test.ts}`. Registered drift checks in `vitest.config.ts`.
- Updated `src/main/tauri/devShell{Github,Pty,Settings,Sidecar}.ts` and their tests, with picker routes at `devShellGithub.ts:775` and close handling at `devShellPty.ts:309`.
- Updated the renderer transport, AppLayout, SettingsPanel, NewWorkspaceDialog, ProjectGroup, TerminalPanel, adjacent tests, README and subsystem instructions.
- Updated `spikes/tauri-dev-shell/src/transport.ts` and tests, Rust broker, supervisor, Settings validation and the native lifecycle driver in `src-tauri/src/lib.rs` inside the spike.
- Updated the development and read-model SQL seeds, profile snapshot tests, launcher and smoke tests. Version 28 on main is reserved and has no schema operations. No schema or production migration was added.

## Validation and evidence

| Check | Result |
| --- | --- |
| `bash ci/harness-gates.sh` | All blocking checks passed, including format, lint, TypeScript, tests, Electron build, dispatch isolation and dependency verification |
| Full Vitest under Electron | 3,388 passed, 3 skipped (two optional Yarn reuse checks and one Windows-only PTY test). Existing React test warnings remain |
| Post-gate focused Vitest | 473 passed across 18 files, including the renderer, sidecar, transport, inventory and synthetic database checks |
| `npm run tauri:dev:typecheck`, Rust fmt, Clippy with warnings denied and Cargo tests | Passed, 65 Rust tests |
| `npm run tauri:dev:settings:smoke` | Seven Settings routes, reload, sidecar restart, no replay and cleanup passed. The specific new Claude preference is covered by deterministic tests |
| `npm run tauri:dev:knowledge:smoke -- --approval` | Approval and event runs passed with network denied, one decision, one event, search refresh, restart, cleanup and unchanged source, repository and worktree |
| `npm run tauri:dev:smoke` | Real renderer, synthetic lifecycle, terminal and single restart passed after the driver correction. Marker count 25 is the base allowlist size, not a claim that 25 independent workflows passed |
| `npm run tauri:dev:stage` | Restored ordinary arm64 resources. No Knowledge native addon left in the default staging path |
| Rebuilt disposable read-model app, local ad hoc signature check, `npm run tauri:read-model:smoke -- --scenario all` | Version 28 synthetic profile passed four packaged reads, recovery with one restart and cleanup |
| `node scripts/tauri-route-inventory.mjs --check`, `git diff --check`, main ancestry | Passed |
| Dependency audit | Advisory only. 30 moderate, 16 high and 7 critical findings. No dependency upgrades attempted |

Regression examples include the user-layer provenance restart in `devShellSettings.test.ts:440`,
the stalled PTY after two signals in `devShellPty.test.ts:75`, the bounded exact PR lookup
in `devShellGithub.test.ts:430` and the broker's foreign-field and import denials in `broker.rs:3459`.
The first native full-shell smoke timed out because the driver tried to select a project-folder
location. It now waits for the actual branch label, checks the unavailable location stays absent
and creates a branch worktree. The close smoke uses the same main owner as the UI.

## Review and limits

- The first review found a 64 KiB request limit incorrectly applied to PR responses and premature
  PTY success before exit. Regression tests now cover 100 multibyte rows, timeout, duplicate close,
  retry and sanitized wire errors. Both findings were resolved.
- The GitHub picker was exercised with mocked requests only. No authenticated live smoke, real
  credentials, live profile access, remote mutation, service execution or release publication.
- Renderer hardening, Electron preload, shared contracts relative to main, the three native
  permissions and the Node sidecar are preserved. No root `src-tauri`. Imported copies must match
  version 28. Existing copies were neither opened nor upgraded.
- The inventory checks reviewed scopes and source references. It cannot prove all UI paths,
  payload variations or mode combinations work. **194 routes remain unavailable**.

## Human security review and closure

Sebastian Romero approved the Tauri 24 security boundary for disposable profiles only.
The approval covers renderer and broker IPC, GitHub picker read isolation, PTY ownership
and termination, Settings provenance, synthetic worktree and database setup, and native
smoke checks. Live profiles, remote mutations and production cutover remain out of scope.

**Production Tauri remains NO-GO.**

## Rollback and next step

Exit the disposable shell and use `npm run dev` for Electron. There is no live data migration
to reverse. The branch and stash backups represent the state before the rebase. Applying the
stash again over this working tree would duplicate restored changes.

Start the next migration with the synthetic chat tab and history reads in the
[workflow backlog](../docs/tauri-route-parity.md#remaining-development-work). In particular,
`chat:contexts:list` may create an initial tab. Test concurrent opens and keep that write out
of imported profiles. Do not infer permission to execute agent turns from sign-in or tab access.
