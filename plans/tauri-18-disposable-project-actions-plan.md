# Plan for Tauri 18 disposable Project Actions

## Ticket and scope

Make **Settings → Projects → Actions → Run script mode** control real runs in the disposable
Tauri development shell. A user launches with `npm run tauri:dev -- --fixture-runs`, selects a
workspace from the seeded test project, saves **Single** or **Concurrent**, then starts or stops
two built-in actions from the existing Harness workspace tools. Exercise the workflow offline
using a launcher-owned profile and worktrees. Production Tauri remains **NO-GO**.

The [Settings audit](../reports/tauri-settings-parity-audit.md) calls for an offline action with a
working run mode. Electron's `run:start` applies this preference. The Terminal action menu uses
`terminal:listActions` and writes commands into an interactive PTY. Use the existing `RunPanel`
and `run:*` contract for this phase. The two actions have fixed IDs `fixture-a` and `fixture-b`.
Each has a bounded lifetime and fixed, distinguishable output. Users configure the mode through
the existing control. User-authored commands, Environment and MCP, automatic setup and archive
scripts, and live project or credential access are out of scope.

## Entry evidence

- [Migration roadmap](tauri-migration-plan.md) defines the supervised Node sidecar, frozen
  contracts, and staged cutover.
- [Tauri 16](../reports/tauri-16-disposable-settings-behavior-implementation-report.md) provides
  layered Project Settings and verified worktree fencing on archive and restore.
- [Tauri 17](../reports/tauri-17-disposable-agent-sign-in-implementation-report.md) is closed for
  the disposable authentication scope. The approved credential boundary stays separate. A fresh
  relaunch following launcher interruption was unobserved and is outside this offline proof.

## Affected files

- `src/shared/ipc.ts:338`, `:1206`, and `:1339` define the existing run commands, stream, and
  payloads. Preserve them without changes.
- `src/main/ipc/register.ts:1947` and `:3219` and `src/main/process/index.ts:207` define the
  Electron behavior to mirror. `src/main/ipc/register.ts:3247` and
  `src/renderer/features/terminal/TerminalPanel.tsx:240` document the separate interactive menu.
- `src/main/tauri/devShellSettings.ts:83` and `:790` provide committed, layered run mode.
  `src/main/tauri/devShellWorkspace.ts:849` and `:894` and
  `src/main/tauri/devShellPty.ts:190` provide active workspace registration and archive fencing.
- `scripts/tauri-dev-shell.mjs:147`, `src/main/tauri/devShellSidecar.ts:74`, and
  `spikes/tauri-dev-shell/src-tauri/src/{broker,supervisor}.rs` own launch admission, route
  validation, framing, and process lifetime. Add a small sidecar fixture-run service and tests.
- `src/renderer/features/settings/SettingsPanel.tsx:1392`,
  `src/renderer/features/terminal/RunPanel.tsx:48`,
  `src/renderer/features/terminal/useRun.ts:47`, `src/renderer/app/AppLayout.tsx`,
  `src/renderer/ipc/transport.ts`, and
  `spikes/tauri-dev-shell/src/transport.ts` own renderer discovery and display.
- Add `scripts/tauri-dev-shell-fixture-runs-smoke.mjs` and a native driver beside the existing
  Settings smoke. Document the flag in `spikes/tauri-dev-shell/{README,AGENTS}.md`, the admitted
  routes in `docs/tauri-route-parity.md`, and outcomes in a Tauri 18 implementation report.

## Ordered tasks

### 1. Admit the launcher-owned run capability

- Pin the flag to the existing synthetic fixture and live main-window owner in Rust and require
  the same grant in the authenticated sidecar bootstrap. Reject the flag with imported modes,
  agent sign-in, GitHub authentication, or optional project registration. Leave the base shell
  usable without the grant. Use the existing broker capability and permission files as-is.
- Explicitly permit `run:list`, `run:start`, and `run:stop` only with that grant. Enforce exact
  request shapes, known action IDs, workspace selection and per-generation ownership on both
  sides. Reject extra fields such as command, path, argv, env, and cwd before any execution.
- **Validate** with launcher argument tests, transport tests, and the nested Rust route tests.

### 2. Run the fixed actions in active synthetic workspaces

- Resolve the workspace from launcher-owned authority and recheck that it is active in the
  seeded project. Reuse the current pinned worktree registration and serialize start against
  archive fencing. Use the sidecar's pinned Node executable, fixed action dispatch, private cwd,
  and a minimal environment. The fixture child performs bounded local work, emits constant text,
  starts no descendants, and needs no network. Keep the child inside the supervisor's process
  ownership. Treat persisted settings and renderer inputs as data.
- Read the effective committed run mode when admitting each start. Match Electron's **Single**
  behavior by waiting for the same workspace's previous run to exit before starting the new run.
  In **Concurrent**, support overlapping different actions with one run per action per workspace.
  Serialize starts to enforce the policy and keep other workspaces independent. Keep the existing
  `command` DTO member as an empty string for fixture listings. The Run panel uses the action ID.
- Send `started`, bounded `log`, then exactly one `exit` in that order. Enforce stop authority by
  workspace, owner, generation, and run ID. Drain on cancellation, archive, shutdown, and sidecar
  failure. Fail closed if termination or worktree identity is ambiguous. Reconcile list state
  after restart and avoid replaying work. Use content-free diagnostics.
- **Validate** mode changes, same-workspace start races, independent workspaces, malformed or
  stale ownership, cancellation during start, archive fencing, spawn failure, and process
  reaping. Run the new service tests and `src/main/tauri/devShellSidecar.test.ts`.

### 3. Enable the shared renderer workflow

- Update the existing Project Actions notice and mount the existing `RunPanel` from the workspace
  tools when the Tauri run capability is available. Use the current workspace selection and
  show fixed action names, run state, output, exit result, and Stop. Ensure pending and failed
  starts settle visibly, and confirm that an obsolete run cannot update a reselected workspace.
  Keep Electron navigation, the interactive Terminal menu, and the existing Settings write
  contracts intact.
- **Validate** by testing both Settings and the workspace entry point through the shared renderer.
  Exercise unavailable modes, a failed mode save, a rejected start, and restart refresh.

### 4. Prove the packaged workflow

- Add `npm run tauri:dev:fixture-runs:smoke` using the packaged arm64 debug bundle and the real
  renderer. Save Single, start both actions in sequence, and observe the first exit before the
  second starts. Save Concurrent, observe both runs live, and stop each. Use deterministic
  launcher-owned barriers so timing alone cannot make either scenario pass.
- Exercise close or cancellation, archive and restore, and a supervised sidecar crash while an
  action runs. Confirm the saved mode survives within the session, running actions are absent on
  the replacement sidecar, and all observed children are gone. Include normal quit and launcher
  interruption, require disposable fixture removal, and compare the unchanged source profile.
  Retain only booleans and counts in evidence. Re-run the existing Settings, workspace lifecycle,
  and terminal smokes with the flag absent.
- **Validate** with the new native smoke, the nested Rust suite and Clippy, Tauri TypeScript
  checks, and `bash ci/harness-gates.sh`. Obtain independent verification of the native evidence
  and named human review of the new process and workspace authority before closing the phase.

## Execution strategy

Implement the fixture service and ownership tests first, then broker admission and renderer
integration, then the native proof. The IPC and process changes need separate review and a
verification pass. Run focused tests at each step before the full gate.

## Validation commands

```sh
node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellWorkspace.test.ts
node scripts/vitest-electron.mjs run src/renderer/features/settings/SettingsPanel.test.tsx src/renderer/features/terminal/RunPanel.test.tsx src/renderer/app/AppLayout.nav.test.tsx spikes/tauri-dev-shell/src/transport.test.ts
npm run tauri:dev:typecheck
cargo fmt --check --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
cargo test --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
cargo clippy --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --all-targets -- -D warnings
npm run tauri:dev:fixture-runs:smoke
npm run tauri:dev:settings:behavior:smoke
npm run tauri:dev:workspace:smoke
npm run tauri:dev:smoke
bash ci/harness-gates.sh
```

## Acceptance criteria

- The opted-in Tauri development app runs, stops, and displays the two test actions through
  the real renderer. A saved Project Actions mode changes the observed scheduling behavior.
- A validated workspace and owner are required for every start and stop. Archived, stale,
  unregistered, and foreign selectors fail closed. The ordinary synthetic shell, both imported
  modes, and the credential shell lack fixture-run authority.
- Reload and restart preserve the saved mode within the session. Interruption and shutdown reap
  owned runs and remove the disposable fixture. Evidence contains no path, PID, or raw output.
- The frozen contracts, Electron behavior, minimal Tauri capability and permission files, and
  existing non-opt-in smoke evidence stay intact. The work creates no production root `src-tauri`.
  Production Tauri remains **NO-GO**.
