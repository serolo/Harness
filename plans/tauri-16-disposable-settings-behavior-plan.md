# Tauri 16 disposable Settings behavior

## Ticket / Feature

In the existing `tauri:dev` Settings modal, preview the selected completion sound, allow Project
Settings for the registered test project, and apply the preference to keep a synthetic worktree
when archiving. **Production Tauri remains NO-GO.**

Start from the [Settings parity audit](../reports/tauri-settings-parity-audit.md), the
[migration roadmap](tauri-migration-plan.md), [Tauri 08 lifecycle plan](tauri-08-synthetic-workspace-lifecycle-event-parity-plan.md),
[Tauri 14 registration evidence](../reports/tauri-14-synthetic-project-registration-parity-implementation-report.md),
and [Tauri 15 Settings evidence](../reports/tauri-15-disposable-settings-parity-implementation-report.md).
Record the exact entry revision and working-tree baseline so the review covers only this phase.
The Tauri 15 named security review is recorded as pending. Carry it forward and obtain named
review of the inherited and extended Settings boundary before recording Tauri 16 as passed.

## Scope

| Workflow | Behavior and authority |
| --- | --- |
| User → General → Work finished sound | In the synthetic main window, preview the saved sound through the existing `notifications:previewSound` contract. Selecting `None` stops a current preview and is silent. Preview remains independent of the notification master switch. Native turn notifications and automatic completion sounds remain outside this phase. |
| Projects → Settings | Under the existing `--project-registration` opt-in, the scoped Projects view can edit the seeded test project and the one active project registered from the Tauri 14 fixture. Both use the existing allowlisted project fields. Project removal and re-registration retain history without transferring preferences to a new identity. |
| User → Git → Delete worktree on archive | Default on. Turning it off changes the next preview to keep the checkout and preserves the original synthetic worktree and its dirty files. Archive still stops the workspace terminal. Restore validates and reactivates the same checkout. The archive effect applies only to the seeded project's managed worktrees. |

Both imported modes keep their current allowlists. The default synthetic launch still runs offline.
The registration opt-in keeps its existing fixture and launch restrictions. All mutable data belongs
to the disposable session. The only sound inputs are the five fixed macOS system tones and `none`.
Preserve Electron behavior, frozen shared schemas and IPC shapes, and the three existing Tauri
broker permissions. Live profiles, arbitrary directories, credentials, GitHub mutations, terminal
actions, shell commands, and production `src-tauri` stay outside this phase. The native Intel,
signing, and notarization decisions retain their recorded status.

## Affected Files

### Read before implementing

- `src/shared/ipc.ts:583` and `src/shared/settings.ts:237` define the preview request and sound
  enum. `src/main/ipc/register.ts:4520`, `src/main/harness/notifications.ts:36`, and
  `src/renderer/features/settings/SettingsPanel.tsx:192` show Electron playback and the save trigger.
- `spikes/tauri-dev-shell/src-tauri/src/project_registration.rs:119` shows main-thread AppKit work.
  The pinned `objc2-app-kit` dependency already exposes `NSSound` behind its feature flag. Use
  the file initializer and playback controls described by [Apple AppKit](https://developer.apple.com/documentation/appkit/nssound?changes=la_5).
- `src/main/tauri/devShellProjectRegistration.ts:161,220,245,272` shows fixture pinning, the
  UUIDv7 row and projected selector, and serialized add/remove. `src/main/db/repos/projects.ts:69`
  returns only active projects. `src/main/db/repos/projectSettings.ts:5` owns project-shared writes.
- `src/main/tauri/devShellSettings.ts:36,399,501,541,611,677` shows fixed slots, request parsing,
  ownership, and the hard-coded seeded project. `settings_boundary.rs:141,222,275` in the nested
  Tauri crate also restricts selectors, provenance, and the effective `git` settings response.
- `src/main/workspace/index.ts:764,890,955` defines Electron preview, retention and restore.
  `src/main/tauri/devShellWorkspace.ts:97,660,815,943,1114,1252,1343` shows the current preview
  lease, forced removal, recreated restore, PTY registry, and recovery journal. The existing
  Node projection at line 289 already maps non-null paths to synthetic workspace sentinels.
- `src/renderer/features/workspace/actions.ts:6`, `WorkspaceItem.tsx:281` in the sidebar, and
  `src/renderer/app/AppLayout.tsx:570` are the shared preview and archive entry points.
  `src/renderer/features/sidebar/ProjectGroup.tsx:82` provides the established Tauri in-app
  confirmation pattern. `src/renderer/features/sidebar/hooks.ts:158` applies archive events.
- `scripts/tauri-dev-shell.mjs:883,991,1670` seeds and supervises the disposable fixtures.
  The nested crate's `broker.rs:790` and `lib.rs:25,537` drive the existing renderer smoke.
  `supervisor.rs:1698,1722,1841,2146` validates workspace projections, events, and cleanup.
- Read `AGENTS.md`, `.claude/rules/{security,architecture,conventions}.md`,
  `spikes/tauri-dev-shell/AGENTS.md`, `src/main/settings/CLAUDE.md`,
  `src/main/workspace/AGENTS.md`, and `src/renderer/app/AGENTS.md`.

### Modify

- Tauri transport and Rust broker, supervisor, AppKit setup, and Settings boundary under
  `spikes/tauri-dev-shell`. Enable only the `NSSound` feature of the pinned AppKit binding in
  the nested `Cargo.toml` if needed. Preserve the exact capability and permission files.
- The Settings panel and tests, the runtime-neutral renderer transport capability, and shared
  archive confirmation and entry points. Extend existing Settings, sidebar, and navigation tests.
- `src/main/tauri/devShell{Settings,Sidecar,ProjectRegistration,Workspace}.ts` and their tests.
  Keep the production DB schema, migrations, preload, and main process outside the diff.
- Launcher and tests in `scripts/tauri-dev-shell*`, the npm script and Vitest registration,
  development-shell documentation, and `docs/tauri-route-parity.md`.

### Create

- `spikes/tauri-dev-shell/src-tauri/src/sound_preview.rs` for the exact preview parser, native
  playback ownership, and deterministic tests.
- `scripts/tauri-dev-shell-settings-behavior-smoke.mjs` and its evidence test for the three
  workflows. Keep the earlier smoke entry points and their evidence contracts available.
- `reports/tauri-16-disposable-settings-behavior-implementation-report.md`.

## Ordered Tasks

### Task 1 — Connect sound preview to the committed selection

- Handle only `{ sound }` with the frozen enum through the existing broker invoke. The Rust
  broker must prove synthetic mode, the main-window owner, and an active launcher-owned
  synthetic session. Unknown fields, invalid types, foreign owners, and both imported modes
  fail before playback. Preview requests do not start the sidecar or travel over its wire.
- On the AppKit main thread, map `glass`, `hero`, `ping`, `pop`, and `submarine` to the exact
  fixed files used by Electron. Use `NSSound` with a fixed filepath and keep the current sound
  in one main-thread-owned slot. Stop the prior sound before replacing it. `none` takes the
  stop-only path, even when desktop notifications are disabled. Recheck liveness before a
  queued callback plays and stop playback on window teardown, app exit, and smoke completion.
  No path, named resource lookup, external process, prompt, audio input, or device selection is
  available to the renderer. Return typed, content-free errors.
- Reuse the Tauri Settings dropdown. After a successful save, preview only the latest committed
  selection for the mounted panel. Rapid changes, failed or uncertain saves, reload, or event
  refresh must not replay earlier sound choices. A failed sound preview leaves the saved preference
  usable and surfaces a small preview-only error. Keep the Electron save and playback path intact.
- Validate with `node scripts/vitest-electron.mjs run src/main/harness/notifications.test.ts src/renderer/features/settings/SettingsPanel.test.tsx spikes/tauri-dev-shell/src/transport.test.ts`,
  `npm run tauri:dev:typecheck`, and the nested Rust tests. Mock the native adapter for exact
  sound mapping, rejection, replacement, and `none`. Native proof must observe AppKit accepting
  playback and releasing the current preview. Record an audible check separately if performed.

### Task 2 — Authorize Project Settings for the registered fixture

- Keep the route and field sets from Tauri 15. Admit the exact `dev-project` selector or, only
  under the launcher-owned registration opt-in, a syntactically valid registration UUIDv7. Rust
  validates that shape and the live main-window scope. Node independently proves an active row
  and calls the existing registration authority to verify matching pinned fixture identity.
  UUID shape, renderer visibility, persisted path, and case labels grant no authority on their own.
- Serialize registration add/remove and Settings operations for the registered project so removal
  either observes a completed Settings operation or wins and denies it. Hold that authority through
  the read or commit, with one lock order. Use the same active ID in the Settings transaction and
  `ProjectSettingsRepo`. Check the fixture and row before reading or writing its layers. Maintain the
  invariant that `dev-project` and the registered fixture use separate shared rows and local slots.
- Pre-create a second fixed private pair for registered local settings in the launcher-owned
  runtime profile, only when opted in. Use the existing no-follow, descriptor-pinned, alternating
  slot design for both projects. Bind a registered local record to its verified registration ID
  within the checked, versioned payload. Select the latest complete slot first. A valid record
  belonging to a previously removed ID yields an empty layer for a new registration and cannot
  expose history or be replayed. Retain compatibility with existing seeded slot files. Both
  projects inherit the User layer and keep the existing allowed project-local Delegation fields.
- Extend Project selection in the shared renderer based on the current validated synthetic list.
  Preserve the project shortcut and the Tauri 15 stale-response and lost-reply recovery. Cancel
  updates to stale UI after a selection change. When a selected registration is removed, clear
  its values and reload the eligible list. Project settings confer no workspace, PTY, GitHub,
  clone, or external path authority. Keep empty `settings:changed` invalidations after commits.
- Validate with `node scripts/vitest-electron.mjs run src/main/tauri/devShellSettings.test.ts src/main/tauri/devShellProjectRegistration.test.ts src/main/tauri/devShellSidecar.test.ts src/renderer/features/settings/SettingsPanel.test.tsx`.
  Cover both directions of isolation for shared and local layers, forged and archived IDs, a
  replaced fixture, registration without opt-in, removal racing a save, re-registration with a new
  ID, reload, and restart with a committed write whose reply was lost. Retest data and checkout
  isolation with both imported modes and no new route grants outside Settings.

### Task 3 — Make retained archive and restore safe

- Enable only the boolean `git.deleteWorktreeOnArchive` in the User layer. Configure typed
  validation, provenance, and egress in Rust and Node. Default to `true`, matching the existing
  archives and Electron. Read the committed policy in the synthetic worktree session. Bind both
  the decision and a committed preference revision to the existing owner, expiry, and Git-state
  preview lease. An in-memory, per-generation revision advances only after a real commit of that
  preference, so changing it away and back also invalidates an existing lease. Revalidate policy,
  checkout identity, and Git state after draining PTYs and before the per-mode commit point.
  A stale decision in either direction requires a fresh preview. A later preference change
  applies to a subsequent operation. Do not hold the Settings queue while Git or PTY work is in
  flight.
- Reuse the archive confirmation text and existing entry points. For Tauri use the existing
  shared Dialog pattern so Keep or Delete and the effect on uncommitted files are visible in
  the real WebView. Preserve Electron confirmation. Keep one preview and dialog per workspace
  through the resulting archive stream's terminal outcome so a late dialog cannot consume
  another preview. Cancelling the dialog makes no lifecycle change. The existing
  `workspace:archive` command and `workspace:archiveStream` must agree on the decision, and the
  stream emits `stopping` and `complete` with no removal phase when keeping the worktree.
- Keep the validated checkout and Git registration on retain. Store its exact managed relative
  name, branch, and directory identity in a bounded private registry record under the launcher
  root before committing the archived row with its existing `worktreePath`. Use an atomic
  registry update in a pinned private directory, and retain identity metadata across any
  supervised sidecar restart. A live row after interrupted preparation cannot become archived or
  authorize a new path by virtue of that record. The DB status and validated pinned identity
  together govern recovery. Avoid writing a destructive journal for retain or its in-place
  restore. Before any legacy cleanup, reject journal targets reserved by retained rows, including
  a conflicting create intent.
- Fence PTY access in both modes. On a failed or cancelled retain before the DB commit, keep
  the valid live checkout and restore its PTY eligibility. After commit, the retained row stays
  archived and no event or operation is replayed on restart. Restart rebuild must leave retained
  archived rows out of the PTY registry. The existing delete path keeps its journal and dirty
  confirmation behavior. Preflight path occupancy for new or recreated worktrees before any
  intent that could later remove a retained path.
- Restore a retained row by verifying its canonical path, pinned identity, matching Git
  registration and branch, and absence of a conflicting live workspace name. Reactivate that
  row in one DB commit and allow PTY access only afterward. A missing or mismatched retained
  checkout fails closed without repair, fallback recreation, or deletion. Keep the existing
  deleted-worktree restore path, and reject lifecycle transitions into or out of `archived`
  through `workspace:update`. Test pending and committed recovery separately.
- Emit `workspace:archived` after commit with `null` for removal or the exact corresponding
  `synthetic://dev-shell/workspace/<id>` sentinel for retention. Validate that projection in
  affected Rust DTOs and events, including archived list/get and restore, and preserve renderer
  cache and restore wording. Store no native paths, Git contents, or file names in evidence.
- Validate with `node scripts/vitest-electron.mjs run src/main/tauri/devShellWorkspace.test.ts src/main/tauri/devShellSidecar.test.ts src/main/workspace/index.test.ts src/renderer/app/AppLayout.nav.test.tsx src/renderer/features/sidebar/Sidebar.test.tsx`.
  Exercise clean and dirty retain/delete, both stale checkbox directions, expiry/owner/dirty
  fingerprint changes, terminal shutdown and reopen, DB failures and cancellation, path and Git
  identity replacement, restore after restart, and destructive recovery targeting a retained path.

### Task 4 — Verify the three workflows on disposable macOS fixtures

- Add `npm run tauri:dev:settings:behavior:smoke`. Use a dedicated synthetic smoke run for
  preview and keep/restore plus a separate registration-opt-in run for the Settings isolation
  proof. Existing Settings smoke rejects registration mode and checks checkout immutability.
  Keep that proof intact. Use a native debug bundle of the development shell if the user has
  an active `tauri:dev` session on port 1433. Leave that session open.
- Drive the real renderer. Select a sound and then `None`, change the Git preference, see
  Keep and Delete confirmation text, cancel once, and archive and restore a dirty synthetic
  worktree. Observe unchanged tracked and untracked bytes and checkout identity through restart,
  archived PTY rejection, and successful restore. Use a fixed renderer driver and real
  confirmation buttons. A `window.confirm` override cannot serve as native UI evidence.
- Register the approved fixture through the existing UI, save distinct values in both scopes,
  reload and verify isolation, and confirm removal and fresh re-registration behavior. The
  deterministic picker substitute may prove renderer and storage integration. Record a native
  picker check separately from the substitute. Use only launcher-owned repositories and no
  GitHub fixture credentials.
- Check both imported modes, unchanged source and registration fixture digests, expected worktree
  inventory, owned process exit, and entire fixture disposal, including retained checkouts, on
  normal and interrupted shutdown. Keep existing process observations and evidence sanitization.
  A blocked graphical proof stays pending. Record independent verification and the named human
  review of preview, project, recovery, and file authority in the report and parity matrix.

## Execution Strategy

- **Task shape** — three bounded vertical slices with heightened scrutiny across native audio,
  project settings storage, and filesystem lifecycle recovery.
- **Pattern** — evaluator-optimizer.
- **Agents** — a coder with ownership of the cross-runtime implementation, a test author with
  ownership of the focused regression tests, an independent code reviewer, and an independent
  verifier. A named human reviewer closes the Settings and archive authority review.
- **Orchestration** — implement in dependency order across shared broker, Settings, lifecycle, and
  native smoke files. The test author can work in parallel after contract and fixture cases are
  pinned. Review and verification run after integration. Use the available mechanism selected by
  `harness-implement` at runtime.

## Execution Bounds

- Planning budget is 30 minutes or 40 tool calls. Stop after 10 minutes without a verified
  finding or after two failed attempts at a required dependency, and record the precise blocker.
- No SQLite schema migration is expected. Rollback discards the disposable session and reverts
  this slice's code. Retained checkouts leave with the launcher-owned fixture and require no
  cleanup or conversion of existing user data.

## Validation Gate

```sh
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
cargo fmt --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --check
cargo clippy --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
npm run tauri:dev:settings:behavior:smoke
npm run tauri:dev:settings:smoke
npm run tauri:dev:workspace:smoke
npm run tauri:dev:project:smoke
npm run tauri:dev:smoke
npm run tauri:dev:profile:smoke
npm run tauri:dev:repository:smoke
bash ci/harness-gates.sh
git diff --check
test ! -e src-tauri
```

Compare frozen contracts, Electron preload/main and packaging, DB schema/migrations, and Tauri
capability and permission files against the captured baseline. Record actual results and any
pending evidence. **Production Tauri remains NO-GO.**

## Acceptance Criteria

- [ ] Changing the sound in synthetic Settings previews the committed allowlisted choice, honors
  `None`, and survives failures without losing the saved preference. Both imported modes deny it.
- [ ] Settings work for the seeded and registered test projects under their exact authorization.
  Both project layers remain isolated through writes, reload, restart, removal, and registration
  again. Other projects and imported profiles are denied.
- [ ] Keep and Delete confirmations agree with the committed policy. Retained dirty worktrees
  preserve their original checkout and bytes, have no PTY authority while archived, and reactivate
  only through verified restore. Stale confirmations and destructive recovery cannot remove them.
- [ ] Existing regression gates, native proofs, normal and interrupted cleanup, independent
  verification, and named human review pass within the disposable boundary.
