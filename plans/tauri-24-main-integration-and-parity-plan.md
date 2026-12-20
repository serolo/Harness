# Plan for Tauri 24 — Integrate main and inventory remaining functionality

## Ticket / Feature

Restore usable development flows after rebasing onto main at `e68db78` and track every
remaining shared route. Keep the approved fixture boundaries, frozen IPC and production NO-GO.
No live profile, agent execution, external browser, arbitrary script, credential import, remote
mutation, new Tauri permission or production app. Continue the existing Electron behavior.

## Affected Files

### Read before implementing

- Root and nested AGENTS, .claude/rules, `docs/tauri-route-parity.md`, `src/shared/ipc.ts:1077–1095`,
  `src/main/ipc/register.ts:3328–3351,4564–4629`, `src/main/pty/index.ts:249–266`,
  `src/main/integrations/github/client.ts:632–650,730–778`. Preserve the single authenticated broker.
- `src/main/tauri/devShellWorkspace.ts:1434–1486` restricts creation to synthetic branches.
  Keep project folders, remote seeds, setup steps and reusable folders unavailable.

### Modify

The launcher shell, transport and boundary files below, their adjacent tests, the route matrix
and nearest AGENTS. The rebased layout keeps Electron Browser and the independent fixture Run pane.

### Create

A reproducible command, event and stream inventory, a Vitest check, and the phase report.

## Ordered Tasks

1. Restore Settings compatibility. Mirror `src/main/tauri/devShellSettings.ts:78–84,225`,
   `spikes/tauri-dev-shell/src-tauri/src/settings_boundary.rs:84–104,284–340,366–384,625`
   and `SettingsPanel.tsx:146,565–592` for the exact Claude window enum, default and
   provenance. Validate user-only writes, recovery and rejection of malformed snapshots.
   Keep folder reuse on Electron Actions only. Exercise
   `node scripts/vitest-electron.mjs run src/main/tauri/devShellSettings.test.ts src/renderer/features/settings/SettingsPanel.test.tsx`.
2. Migrate terminal close. Use an in-app confirmation for uncertain activity, checking the
   same tab and PTY again on confirm. No monitor or arbitrary process access. Reuse owner checks
   and bounded termination in `devShellPty.ts:291–301`, sidecar routing at
   `devShellSidecar.ts:1234–1244`, typed transport and broker. Suppress unsupported terminal
   action calls while keeping fixture Run. Test cancel, foreign or replaced ID and explicit
   close in `TerminalPanel.test.tsx:360–390` and the registry and sidecar tests.
   Run `node scripts/vitest-electron.mjs run src/main/tauri/devShellPty.test.ts src/main/tauri/devShellSidecar.test.ts src/renderer/features/terminal/TerminalPanel.test.tsx`.
3. Restore read-only GitHub picker behavior for the configured fixture. Use
   `devShellGithub.ts:64–82,608–678,713–772` for exact project validation, bounded lookup
   and recommendation filtering. Keep CLI credentials in Node only and deny all authentication
   and mutation controls in `NewWorkspaceDialog.tsx:94–114,458–536,739–778,1019–1051`.
   Keep ordinary synthetic branch creation usable. Validate with mocked requests only.
   Run `node scripts/vitest-electron.mjs run src/main/tauri/devShellGithub.test.ts src/renderer/features/sidebar/NewWorkspaceDialog.test.tsx`.
4. Integrate the three newly admitted commands at `transport.ts:34–61,458–491`,
   `broker.rs:29–50,674–762` and `supervisor.rs:65–77`. Check imported-mode denial,
   narrow payloads and counts. Update marker validation (`scripts/tauri-dev-shell-smoke.mjs:54–90`).
   Run `node scripts/vitest-electron.mjs run spikes/tauri-dev-shell/src/transport.test.ts scripts/tauri-dev-shell-smoke.test.ts scripts/tauri-dev-shell-github-smoke.test.ts scripts/tauri-dev-shell-workspace-smoke.test.ts`.
5. Inventory merged TypeScript interfaces by channel kind. Distinguish restricted routes from
   unsupported ones. Document remaining user workflows by dependency and risk. Detect drift
   without changing the contracts. Check the generated inventory and run the validation gate.

## Execution Strategy

Use parallel subagents for independent modules with evaluator-optimizer review. One coder owns
Settings and terminal Node/UI. A second owns the GitHub sidecar module and picker. A separate
test author owns adjacent TypeScript tests. Each coder owns inline Rust tests in their files.
The lead owns common Rust broker, supervisor, transport, marker integration, route inventory and docs.
A code reviewer and an independent verifier check the final changes. No parallel staging.

## Execution Bounds

Per pass use 30 minutes or 40 calls. Stop after ten minutes without a finding or two failed
attempts at the same dependency. Record blocking evidence without claiming unsupported behavior.

## Validation Gate

```sh
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
cargo fmt --check --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
cargo clippy --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
npm run tauri:dev:settings:smoke
npm run tauri:dev:knowledge:smoke -- --approval
npm run tauri:dev:smoke
npm run tauri:dev:stage
bash ci/harness-gates.sh
git diff --check
test ! -e src-tauri
```

## Acceptance Criteria

- [x] Main is an ancestor. All initial tracked and untracked work is accounted for.
- [x] Settings survive reload, terminal confirmation works and GitHub reads stay fixture-only.
- [x] Every shared route has a status. Broader migration and release gaps remain explicit.
- [x] Blocking gates, native checks, technical review and verification pass.
- [x] Sebastian Romero [approved the Tauri 24 security boundary](../reports/tauri-24-main-integration-and-parity-implementation-report.md#human-security-review-and-closure) for disposable profiles only. Production Tauri stays NO-GO.
