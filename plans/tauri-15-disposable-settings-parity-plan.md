# Tauri 15 disposable Settings parity

## Ticket / Feature

Make the existing Harness Settings modal usable in the default `npm run tauri:dev` session. Keep
User and Projects navigation and let developers edit the supported preferences on a launcher-owned
synthetic profile. Show the limits of each section in the UI. **Production Tauri remains NO-GO.**

## Starting point

- The [migration roadmap](tauri-migration-plan.md) keeps the shared renderer, frozen contracts,
  and supervised Node sidecar. The [Tauri 14 report](../reports/tauri-14-synthetic-project-registration-parity-implementation-report.md)
  verifies the disposable launcher, native renderer, and project registration boundary. Its
  review covers that phase. Tauri 15 needs its own named review of Settings write authority.
- The current development shell exposes a window-local Light/Dark selector. The full panel expects
  three Settings reads to succeed together and starts several account and CLI probes on mount.
  Enabling the reads alone would leave errors and expose controls the runtime cannot support.
  The Appearance change passed 2,937 repository tests and the native shell smoke. The manual
  WebView click-through remained unverified after the Mac locked.
- The native Intel and release gates keep their recorded status. This phase requires a native
  macOS development-shell proof and makes no production promotion decision.

## Scope and expected behavior

Use the same modal, search, sidebar sections, controls, and project entry points as Electron.
The default synthetic profile gets a fresh set of preferences per launch. Sidecar-backed changes
survive a modal close, WebView reload, and supervised sidecar restart in that run. Fixture changes
are removed with the session. Use a synthetic profile notice and label saved preferences whose
underlying feature is still unavailable. Saving those preferences must never turn on a service.

| Section | Tauri 15 behavior |
| --- | --- |
| User → General | Edit all five `notifications.*` preferences. Label them as saved for the test session. Desktop delivery and sound preview remain unavailable. |
| User → Models | Edit the existing default/review model and effort selectors and fast-mode preference. Use validated, Tauri-scoped session storage through the existing model preference helper. Verify the default model and effort are available to a fresh composer. No provider request or chat turn is part of this proof. |
| User → Agents | Edit `agent.defaultHarness`, `agent.mode` (`plan` or `default`), `agent.idleWatchdogMinutes`, `agent.claudeCodeIdleWatchdogMinutes`, `agent.codexIdleWatchdogMinutes`, and `agent.planTurnWatchdogMinutes` as preferences only. Keep provider setup, browser control, `auto_accept`, real CLI probing, and credentials unavailable. |
| User → Git | Edit `git.branchPrefix` and `git.mergeStrategy`. Apply the prefix to suggested new synthetic branches. Store merge strategy as a preference only. Show the fixed archive behavior and keep dirty-worktree protection and SSH configuration outside this slice. |
| User → Appearance | Save `appearance.theme` through the disposable settings service. Apply Light/Dark across the window after commit. The backend value replaces the window-local theme store in this runtime. |
| User → Environment | Keep the section reachable and explain the limit. Leave environment values, scripts, and MCP configurations and execution unavailable. |
| User → Integrations | Show that live account management is unavailable. Leave GitHub/Jira login, logout, account probes, and installation actions unavailable. The independent opt-in GitHub read fixture keeps its existing scope. |
| User → Privacy | Show telemetry as off for the disposable session. Provide no consent mutation, reporting, or live privacy reads. |
| User → Advanced | Show that the profile is temporary. Provide no root-path reads, folder pickers, relocation, or development-data reset. |
| Projects → Actions | Edit `scripts.run_mode` as a preference. Leave command, setup, and archive editors and execution unavailable. Do not feed saved settings to `terminal:listActions`, whose results can be written to a PTY. |
| Projects → Delegation | Edit the bulk-reader minimum line count and each role's provider selector in the project-shared or project-local layer. Keep workers disabled and all CLI checks and model overrides unavailable. |
| Projects → Knowledge | Edit `knowledge.inject_context`, `knowledge.extract_after_turn`, and `knowledge.search.max_results` as preferences. Keep knowledge disabled and omit activation, configuration of external storage, QMD, indexing, and import actions. |
| Projects → Jira | Edit `jira.projectKeys`, `jira.statusColors`, and `jira.customFields` as bounded fixture metadata. Leave Jira connector queries and mutations unavailable. |

Only `dev-project`, the launcher's seeded project, has Settings authority. Project selection in this
mode offers that project only. A project added through Tauri 14, an archived row, and an ID supplied
directly by a client cannot acquire this authority. Both imported modes retain their existing
allowlists. The shell must not read an Electron profile, user's settings files, repository TOML,
Keychain, credential stores, or ambient login state. It must not enable any new native permission,
plugin, network route, process launch, packaging change, or production root `src-tauri`.

## Affected Files

### Read before implementing

- `src/shared/ipc.ts:440–466,493,916–924,1110` and `src/shared/settings.ts` define the frozen
  requests, responses, issue shape, and `settings:changed` event. `src/main/ipc/register.ts:4392–4525`
  defines Electron behavior and its preview route. Preserve Electron's preload and main handlers.
- `src/main/settings/schema.ts:99–210,322–391` and `provenance.ts:125–139` provide pure schema and
  precedence logic. `src/main/settings/index.ts:47–101`, `projectStore.ts:24–65`, and `write.ts:71–125,278–311`
  show the Electron path resolution, legacy reads, and file writes. Tauri uses the schema and merge
  helpers without loading those filesystem services or attaching Electron watchers.
- `src/main/db/repos/projectSettings.ts:5–39` is the existing project-shared storage. Read the
  atomic-write analogue at `src/main/tauri/devShellWorkspace.ts:257–265` and no-follow checks at
  `src/main/tauri/devShellProjectRegistration.ts:24–27,89–113` before choosing storage primitives.
- `scripts/tauri-dev-shell.mjs:591–615,860–921,1719–1762` and `src/main/tauri/devShellSidecar.ts:657–779`
  show fixture ownership, mode selection, and the copied database lifecycle. The stage runner
  hashes `src/main` and `src/shared` and checks the bundle's dependencies at
  `scripts/tauri-dev-shell-stage.mjs:217–233,497–558`.
- `spikes/tauri-dev-shell/src-tauri/src/broker.rs:113–157,188–233,412–440` and
  `supervisor.rs:1451–1463,1759–1784` show command and event boundaries. Follow the four workspace
  events' existing owner- and generation-aware feed.
- `src/renderer/features/settings/useSettings.ts:61–101`, `SettingsPanel.tsx:222–389,584–756,1182–1207,1749–1795`,
  `fields.ts:47–200`, `RepoScriptsEditor.tsx:12–39,160–175`, and `modelPreferences.ts:10–60` show
  existing controls and mount-time side effects. Follow `src/renderer/app/providers.tsx:62–94` for
  theme events, `AppLayout.tsx:483–487,741–747,989–996,1039–1050` for modal entry points, and
  `src/renderer/features/chat/Composer.tsx:991–1016` for existing consumers of model defaults.
  Read `src/renderer/features/settings/JiraSettingsPanel.tsx:15–36`,
  `src/renderer/features/privacy/TelemetryConsentControls.tsx:12–49`, and
  `src/renderer/features/terminal/TerminalPanel.tsx:67–74,251–255` for live work that must stay out
  of the synthetic Settings path.
- Read `AGENTS.md`, `.claude/rules/{security,architecture,conventions}.md`,
  `src/main/settings/CLAUDE.md`, `src/renderer/app/AGENTS.md`, and
  `spikes/tauri-dev-shell/AGENTS.md` for the applicable boundaries.

### Modify

- Launcher, sidecar, and tests in `scripts/tauri-dev-shell.mjs`, `scripts/tauri-dev-shell.test.ts`,
  `src/main/tauri/devShellSidecar.ts`, `src/main/tauri/devShellSidecar.test.ts`,
  `src/main/tauri/devShellWorkspace.ts`, and `src/main/tauri/devShellWorkspace.test.ts`.
- Broker, event validation, and smoke driver in `spikes/tauri-dev-shell/src-tauri/src/{broker,supervisor,lib}.rs`.
  Transport and capability-aware UI in `spikes/tauri-dev-shell/src/transport.ts` and its tests,
  `src/renderer/ipc/transport.ts`, `src/renderer/app/providers.tsx`, and the Settings renderer files
  and tests listed above. Modify existing section components where a supported row must remain
  mounted while another capability is gated.
- `package.json` and `vitest.config.ts` for the smoke entry point and its test registration.
  `spikes/tauri-dev-shell/{README,AGENTS}.md` and `docs/tauri-route-parity.md` for scope and evidence.

### Create

- `src/main/tauri/devShellSettings.ts` and `src/main/tauri/devShellSettings.test.ts` for the bounded
  service, persistence, per-layer field tests, and recovery.
- `scripts/tauri-dev-shell-settings-smoke.mjs` and `scripts/tauri-dev-shell-settings-smoke.test.ts`
  for the renderer-driven native proof and content-free evidence validation.
- `reports/tauri-15-disposable-settings-parity-implementation-report.md` for results and review.

## Ordered Tasks

### Task 1 — Define storage and authorization under the synthetic owner

- Capture the implementation baseline and record the current dirty worktree if present. Preserve
  earlier migration work. Add fixtures and failing tests for layer precedence, invalid values,
  and attempts to use another profile, project, or owner.
- Open a bounded settings session only after the sidecar has acquired the synthetic runtime
  profile. Seed no personal preferences. Use `ProjectSettingsRepo` on the already-open runtime DB
  for project-shared and fixed private files under the pinned runtime profile for user and
  project-local. Project-local models its precedence without writing `.harness` in any checkout.
  Never derive filenames from requests, stored Git paths, settings values, or the working directory.
  Use launcher-owned, restrictive directories, no-follow and identity checks, and regular-file,
  link-count and size checks. Confine atomic replacement and temporary-file cleanup to the owned
  directory. Reject a replaced or redirected parent and keep external canaries untouched. If the
  chosen file API cannot prove containment under a parent swap, use descriptor-relative operations
  within the existing native boundary. Keep DB schema and migrations unchanged.
- Use a closed field/layer allowlist from the scope table and validate the affected leaf before
  validating the merged result. Limit branch prefixes to one ASCII segment, 1–32 characters,
  beginning with a letter or digit and followed by letters, digits, `_`, or `-`. Validate Jira
  editor arrays against the existing schema cardinality and entry bounds, and reject extra keys.
  Treat arrays as replacements. Allow omission of `value` on the wire only to unset an explicitly
  optional allowed provider watchdog override. Preserve the distinction between omitted and `null`.
  Use the existing defaults → user → project-shared → project-local precedence and provenance.
  Project-only writes cannot change user preferences. Project-local writes are limited to the three
  approved Delegation leaves. Revalidate disk/DB layers on restart and project snapshots before
  serialization. A corrupt layer yields a bounded redacted issue and is skipped; reject edits to a
  corrupt target layer without replacing its bytes. Return only schema defaults and values from
  validated fixture layers. Never echo filenames, invalid inputs, or diagnostics from parsers.
- Serialize writes, validate before persistence, update memory after commit, and drain writes before
  closing the settings owner. Use atomic replacement for file-backed layers and transactionally
  check the live fixture project in the same database write scope as the project-shared update.
  A crash leaves a readable old or new layer, and the next generation removes owned orphan temp
  files. Recover committed values on a fresh read without retrying a mutation automatically.
- Validate with `node scripts/vitest-electron.mjs run src/main/tauri/devShellSettings.test.ts scripts/tauri-dev-shell.test.ts`.

### Task 2 — Wire the Settings commands and event through the existing broker

- Use exactly `settings:getEffective`, `settings:getProvenance`, `settings:getIssues`, `settings:set`,
  `settings:getProject`, `settings:setProject`, and `settings:setProjectLayer`. Use `settings:set`
  for `user`, `settings:setProject` for project-shared, and `settings:setProjectLayer` for the two
  supported project scopes. Leave `settings:schema` and unrelated routes outside this slice.
- Gate the renderer path by runtime and validate mode, owner, exact request shapes, fixture
  selector, layer, and bounded values at the broker and the authenticated sidecar. Keep existing
  frame limits. Reuse typed `AppError` categories with fixed content-free messages. Validate the
  returned snapshot/provenance/issue projection and keep transport DTOs and contracts unchanged.
- Add the exact empty `settings:changed` payload to the owner-bound channel in synthetic mode.
  Emit once after an actual committed layer change, including a changed value shadowed by a higher
  layer. Reject nonempty payloads and imported/foreign/stale delivery. Reuse the existing feed's
  reload and teardown behavior and treat the event as an invalidation signal. Refresh from the
  source of truth on reconnect or the next successful read after a lost reply. Ignore stale UI
  responses across saves, scope switches, and reloads. Preserve existing workspace events and
  sidecar restart limits.
- Validate with the focused sidecar and transport tests and the Rust gate below. The synthetic
  lifecycle smoke currently uses `settings:getEffective` as a denied route in `broker.rs:1454`.
  Move that denial probe to an excluded route and add independent Settings denial cases in both
  imported modes. Keep the native picker, workspace, and PTY tests green.

### Task 3 — Restore the real Settings modal and prove consumer behavior

- Reuse the existing modal and supported field components. Gate eager Effects and specialized
  subcomponents before mounting them so unsupported reads cannot block navigation or hydration.
  Keep unavailable sections searchable with a short reason, and omit action buttons that would
  issue denied requests. Override preference hints that imply live effects in this runtime. Show
  the allowed Knowledge preferences while the service is off. Keep the Project Actions shortcut
  on the existing Projects view.
- Use the committed settings snapshot for the app theme. Remove the synthetic Appearance-only
  branch and its session key from the active code path. The disposable starting theme is the
  schema default. Keep renderer-only model preferences isolated under a Tauri-specific session key
  with existing curated model/effort choices and booleans. Use the same helper from Settings and
  its consumers. Preserve Electron's persistent key and legacy preference decoding.
- Read the effective `git.branchPrefix` when suggesting a new synthetic workspace branch. Preserve
  explicitly selected existing branches, user-edited names, archive rules, and all prior authority
  checks. Reuse the synthetic branch validator and existing collision checks. The preference
  influences the proposed branch name only and adds no Git commands or remote access.
- Test all sections and shortcuts, load and save error isolation, delivery of committed theme
  updates, reload behavior, and a stale project response after leaving the Projects scope. Assert
  zero privileged route calls during Settings navigation. Verify Electron still renders and
  invokes its existing controls. Use the renderer tests and workspace tests in the gate below.

### Task 4 — Verify a native session, crash recovery, and cleanup

- Add `npm run tauri:dev:settings:smoke`. Use the existing disposable launcher and a smoke-only,
  fixed DOM driver as in `spikes/tauri-dev-shell/src-tauri/src/lib.rs:25–68`. Drive the real modal
  from its existing entry points. Save the theme and observe a changed root theme. Save a branch
  prefix and observe it in the real New Workspace dialog. Change a project preference and observe
  its value and layer after navigation and reload. Check that an excluded section renders its
  limitation without issuing an unsupported route.
- Prove valid values survive one supervised sidecar crash with no replay. Exercise interrupted,
  failed, and committed-without-reply writes in deterministic tests, and verify native recovery
  reads through the owned renderer. Compare source profile and checkout bytes with their baselines,
  and check that normal exit and interrupted exit remove owned files and reap owned descendants.
  Run the imported smoke denial cases against launcher-owned fixtures. Report booleans and counts
  only, with no profile content, test values, paths, or process IDs in smoke evidence.
- Run the full gate and record the native WebView proof, independent verification, and named human
  security review of the Settings boundary. If the graphical session blocks the WebView proof,
  record it as pending. A build or broker-only smoke cannot pass the renderer gate. Update the
  parity matrix with actual scope and results. Rollback discards the owned fixture on exit and
  removes only this phase's code changes. It needs no conversion of existing user data.

## Execution Strategy

- **Task shape** — bounded cross-runtime Settings workflow with heightened-scrutiny storage and IPC.
- **Pattern** — evaluator-optimizer with independent reviews of the implemented boundary and proof.
- **Agents** — one coder for the launcher, broker, sidecar, and renderer. A test author owns the
  failing persistence/authorization and renderer tests. A code reviewer and an independent verifier
  close the technical gates. A named human reviewer reviews the scope before parity is recorded.
- **Orchestration** — sequential for storage, routing, and renderer integration. Test authoring can
  run in parallel after request shapes and fixture inputs are pinned. Keep production code and
  test files under distinct owners. Review and verification follow the assembled implementation.

## Execution Bounds

- Planning budget is 30 minutes or 40 tool calls, with a 10-minute progress watchdog and a stop
  after two failed attempts at the same required dependency. Record the precise blocker and the
  independent evidence available. Keep the authorized implementation limited to this phase.

## Validation Gate

```sh
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
node scripts/vitest-electron.mjs run src/main/tauri/devShellSettings.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellWorkspace.test.ts src/main/settings src/main/ipc/register.delegation.test.ts
node scripts/vitest-electron.mjs run src/renderer/features/settings src/renderer/app/AppLayout.nav.test.tsx src/renderer/features/chat/Composer.test.tsx src/renderer/features/sidebar/NewWorkspaceDialog.test.tsx spikes/tauri-dev-shell/src/transport.test.ts scripts/tauri-dev-shell-settings-smoke.test.ts
cargo fmt --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --check
cargo clippy --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
npm run tauri:dev:settings:smoke
npm run tauri:dev:smoke
npm run tauri:dev:workspace:smoke
npm run tauri:dev:project:smoke
npm run tauri:dev:profile:smoke
npm run tauri:dev:repository:smoke
bash ci/harness-gates.sh
git diff --check
test ! -e src-tauri
```

Compare `src/shared`, Electron preload/main/packaging, production DB schema, Tauri capability and
permission files, and Tauri 02–05 spike code against the captured entry baseline. Confirm the
Electron renderer path still passes. Keep verification evidence in the report for this phase.

## Acceptance Criteria

- [ ] Default `npm run tauri:dev` opens the real Settings modal with working allowed controls,
      searchable sections, and clear limits. The initial Settings load shows no unavailable error.
- [ ] The seven commands and the empty event implement the exact synthetic owner/mode boundary.
      Both imported modes and non-main windows reject all Settings routes. Project routes also
      reject unapproved project IDs.
- [ ] Safe values retain their layer, provenance, and consumer effect. Invalid or excluded values
      leave state unchanged and cause no unrelated IPC, Git, account, environment, or OS activity.
- [ ] Native UI proof shows a committed theme change, the branch suggestion, a project setting
      change, proper reload/restart recovery, and deletion of disposable state on exit.
- [ ] Concurrency, fault injection, filesystem confinement, imported-mode denial, and zero-residue
      assertions pass. All blocking gates pass and the independent verifier and named human
      security reviewer sign off. Production Tauri remains **NO-GO**.
