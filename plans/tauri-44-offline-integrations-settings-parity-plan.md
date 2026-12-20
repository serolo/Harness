# Plan — Tauri 44 — Offline Integrations Settings Parity

## Ticket / Feature

In ordinary `npm run tauri:dev`, let a user manage a simulated Jira Cloud connection from **Settings → User → Integrations** for the lifetime of one disposable launch. Keep the existing Harness renderer, supervised Node sidecar and Tauri 43 isolation model. **Tauri 41 Browser stays deferred. Production Tauri remains NO-GO.**

### Scope and meaning of parity

- The combined denial mentions GitHub and Jira. Electron actually places Local GitHub under **Git** and Jira Cloud under **Integrations**. The catalog lists `github:accounts jira:cliStatus`, but the Electron driver checks only that Jira Refresh is visible and enabled. It never verifies a login or even clicks Refresh. Preserve the catalog dependencies, Electron observation and actual provider layout. Limit this phase to the Jira panel. Document this distinction in each report.
- Keep **Offline integration simulation** and **No real account is connected. Samples are discarded on quit.** visible during loading, errors, pending sign-in and settled states. Show the GitHub restriction separately. Exercise missing, signed-out, unsupported-site, inspection-failure and connected states, Refresh, simulated Sign in, Cancel, Sign in again, Log out and recovery. Use a single fixed synthetic active-site label. No identifying or user-entered data.
- Improve only `clean.integrations`, zero-based index 14, from `restricted` to `managed`. Require the actual session lifecycle, persisted state and independent evidence, including the negative paths below. Target 19 of 20 matches, one known gap (`clean.toolbar` stays `terminal-only`), no regressions or reference drift. This measures one offline workflow. It confers no real account or service capability.
- Preserve Git and GitHub settings restrictions, the disconnected GitHub banner, both preview pickers, project Jira preferences, agent sign-in fixtures, offline Agents and Environment, onboarding and every other fixture. Neither browser implementation, GitHub account management, Linear, real Jira status, Jira issue reads/writes, OAuth, credentials, Keychain, CLI detection or execution, PTY login, external links, network, imported-profile mutations nor live profiles enter scope. No production root `src-tauri`.
- If safe equivalence cannot be established, keep the approved reference and report the gap. A genuine unavailable panel earns `restricted`. A broken control, missing proof or unexpected access must fail at the appropriate level. Never turn failure into parity by changing the rubric.

## Affected Files

Paths below are relative to the repository. S = `spikes/tauri-dev-shell`, R = `S/src-tauri/src`, N = `src/main/tauri`, U = `src/renderer`, F = `U/features/settings`, W = `scripts/tauri-workflow`. Line numbers refer to the approved working tree.

### Read before implementing

- [Migration roadmap, Task 6](tauri-migration-plan.md#task-6--generate-bounded-child-plans-and-keep-dual-runtime-gates-green), [route backlog](../docs/tauri-route-parity.md#remaining-development-work), [route inventory](../reports/tauri-route-inventory.md), [comparison runbook](../docs/tauri-workflow-comparison.md), [Tauri 43 approval](../reports/tauri-43-offline-environment-and-mcp-settings-parity-implementation-report.md#independent-verification-and-human-decisions) and the [Tauri 43 implementation plan](tauri-43-offline-environment-and-mcp-settings-parity-plan.md). Review completed Tauri 07, 15–17, 34, 37, 42 and 43 evidence for the boundaries being preserved.
- Root `AGENTS.md`, `.claude/rules/{security,architecture,conventions}.md` (the referenced `.Codex/rules` is absent), `src/main/integrations/AGENTS.md:1–26`, `S/AGENTS.md:8–25,272–302,395–414` and `U/app/AGENTS.md:102–112`. Named review covers IPC, process and credential isolation, file ownership, native packaging and comparison authority.
- Electron references only — `src/shared/jira.ts:4–12`, `src/shared/ipc.ts:515–549,1243–1249,1453–1473`, `src/main/ipc/register.ts:2211–2220,4310–4315`, `src/main/integrations/jira/index.ts:26–39`, `cli.ts:81–151,916–922`, `cli.test.ts:47–72`, `U/features/onboarding/OnboardingLoginTerminal.tsx:45–107` and `W/electron.mjs:289–292,335–352`. Never mount that terminal, run the service or probe an installation in the simulation.
- Analogues — `F/OfflineEnvironmentEditor.tsx:26–49,133–262`, `F/OfflineAgentConnection.tsx:108–212`, `U/ipc/offlineEnvironment.ts:5–47,135–236`, `N/devShellOfflineAgents.ts:86–155`, `N/devShellOfflineEnvironment.ts:18–247`, `N/devShellOfflineEnvironmentStore.ts:135–325`, `R/offline_environment.rs:16–69,208–398`. Reuse patterns without changing any earlier replay-pinned source.

### Modify

| Area | Files and purpose |
| --- | --- |
| Launcher | `scripts/tauri-dev-shell.mjs:44–45,1525–1540`, `scripts/tauri-dev-shell-workspace-review.mjs:350–442` and `scripts/tauri-dev-shell.test.ts:2151–2181` for a third private slot pair. Update hand-seeded ordinary fixtures in `N/devShellWorkspaceReview.test.ts:83–86` and `N/devShellProjectFolder.test.ts:92–95`. |
| Node | `N/devShellWorkspaceReview.ts:50–58,108–179` for marker and identity checks. `N/devShellSidecar.ts:39,132,475–478,1057,1696–1737,1838–1892,2622–2645` and `N/devShellSidecar.test.ts:1331–1366,2121–2122` for scoped admission, retirement, framed replies and disposal. |
| Native | `R/lib.rs:16–18`, `R/broker.rs:26–29,181–201`, `R/supervisor.rs:128–130,469–560,581–628,1199–1334,3302,4878,5013–5040,5084–5099,6287–6359` for a separately scoped ledger and loss handling. Preserve existing restricted smoke behavior. |
| Renderer | `F/SettingsPanel.tsx:172–180,284–310,843–928,1494–1509`, `F/JiraSettingsPanel.tsx:9–165`, `F/SettingsPanel.test.tsx:469–621,1733–1776,2162–2175`. Extract pure decisions only from the live panel. Add an independent branch for the simulator. `S/src/transport.ts:25–33,127,790–816,1132–1167,1408–1419,1729–1812` and `transport.test.ts:3558–3760` for private transport and races. |
| Evidence | `R/workflow_comparison.js:15–65,1304–1313` and `.rs:135–162,355–383,791–868,904–990,1096–1135`. `W/tauri.mjs:79–125,155–310,465–503,747–803,858–893`, `W/agent-storage.mjs:37–85`, `scripts/tauri-workflow-compare.mjs:43–108,337–364,488–522`, `W/observations.mjs:27–39,112–189,216–262` and `W/report.mjs:170–202` for a sixth independent grant. Update `scripts/tauri-dev-shell-offline-github-smoke.mjs:22–103,315–323`. |
| Tests | `W/tauri.test.ts:119–148,280–320,648–805`, `W/observations.test.ts:51–128,225,305,488–497,767`, `W/report.test.ts:73–138`, `scripts/tauri-workflow-compare.test.ts:115–281`, `scripts/tauri-dev-shell-offline-github-smoke.test.ts:34–105` and `vitest.config.ts:44–96` for explicit test discovery. |
| Guidance and reference | `S/README.md:405–421`, `S/AGENTS.md:283–296,395–414`, `U/app/AGENTS.md:102–112`, `docs/tauri-route-parity.md:111–131`, `docs/tauri-workflow-comparison.md:205–229`, Tauri 43 report line 158. Point historical approval links to archived bytes. Defer `W/scenarios.mjs:102–108` and `W/baseline.json:3,75–79` until Task 8. |

### Create

- `W/baseline-tauri-43.json` as an exclusive byte-for-byte archive during implementation. Record checkpoints, gate evidence and decisions in `reports/tauri-44-offline-integrations-settings-parity-implementation-report.md`.
- `U/ipc/offlineIntegrations.ts`, `F/jiraConnectionPolicy.ts`, `F/OfflineIntegrationsPanel.tsx`, `N/devShellOfflineIntegrations.ts`, `N/devShellOfflineIntegrationsStore.ts`, `R/offline_integrations.rs`, adjacent tests and `src/test/tauriOfflineIntegrations.ts` for synthetic test doubles.
- `S/offline-integrations-rs/` with its own locked replay harness. `scripts/tauri-dev-shell-offline-integrations-{parity,smoke}.mjs` with adjacent `.test.ts` files. `W/integrations-storage.mjs` and `W/integrations-recovery.{js,rs}` for independent record inspection and the throwaway native build.

## Ordered Tasks

### Task 1 — Reproduce the approved start

Capture HEAD, tracked and untracked changes, native architecture, tools, disk, unlocked desktop and cached prerequisites. Recompute the sorted tracked-plus-untracked source digest exactly as `scripts/tauri-workflow-compare.mjs:193–228` does. A commit alone cannot identify this worktree. Reconcile any drift before building on it.

| Checked reference | Approved value |
| --- | --- |
| HEAD | `2c869481c8a94b62d67d76afd0d58deff752a92e` |
| 1,244 measured files before archiving | `28e6675453a65e0cc7b227247a25f1d01020ea2697ab8d6fe1cd0581162b61bf` |
| Tauri 43 baseline SHA-256 | `26c8456f81d1862dce9c20c707f4e414bd907eb6068113988e50bc125028af31` |
| Serialized scenario catalog | `55c7f0875805bff9147b84ecdbbd7a7a8302816d2bdbc17107f8779db236631e` |
| Inventory | `d5a8c30a648cacb377a8e1f1530f46b2f8ada26af9860c5df05631aa44f9f2a8` |
| Main capability | `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` |
| Native configuration | `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b` |

Run `node scripts/tauri-route-inventory.mjs --check`, `npm run tauri:dev:stage`, `npm run tauri:compare` and `node scripts/vitest-electron.mjs run src/renderer/features/settings/SettingsPanel.test.tsx scripts/tauri-workflow/observations.test.ts scripts/tauri-workflow/tauri.test.ts`. Require 18 matches and exactly the two approved gaps with offline overlap and cleanup. Archive exclusively, or verify an identical existing archive. Never overwrite it. Recompute provenance because the archive counts as source. Have the independent author first demonstrate the missing ordinary panel, unavailable private call and denied unproved `managed` result. Keep the last denial as a permanent negative test.

### Task 2 — Freeze the private protocol and launch ownership

Follow the Tauri 43 launcher and settings-slot pattern. Admit only the ordinary synthetic, launcher-owned workspace-review session and its private comparison equivalent. Keep admission independent of current checkout. Exclude imported and repository-read modes, authenticated GitHub, agent sign-in, registration-only launches, all exclusive fixtures and mixed or missing grants. No new switch. Discovery controls presentation only.

- Add `.tauri-integrations-a` and `.tauri-integrations-b` as exclusively created, initially empty 0600 files under the owned 0700 runtime profile. Pin parent and both distinct device/inode pairs under `offlineIntegrations` in the authenticated marker. Prove a common parent and six distinct slots across the three domains. Keep the 16 KiB marker cap, immutable profile/repository seals and Electron seed intact.
- Use an optional private typed transport method `offlineIntegrations` over the existing reserved invoke path `__harness:offlineIntegrations`. Never route through generic invoke, public Jira commands, an onboarding stream, Settings writes or a new event. Keep all 12 public Jira commands unavailable. Preserve the Electron preload, shared contracts, CSP and capabilities.
- Freeze the following grammar in the report before splitting work. `read` has only an action. All other requests require action, revision and a one-use lease token. Only `sample` adds a closed numeric selection. Replies contain exactly version 1, revision, status code, pending flag and renewed lease token. No provider field, user input, version string, actual site, URL, path, credential, email, diagnostic text or session data. Use bounded nonnegative integer revisions through 1,000,000, 32 lowercase hex characters for the private lease and no identity in reports.
- Derive exact maximum encoded lengths with examples in tests. Cap requests and replies at 512 bytes each, framed messages and slots at 1,024 bytes each. Keep global limits unchanged. Snapshot own plain data before awaiting. Reject extra/inherited keys, accessors, serialization hooks, unsafe numbers, unexpected types, nesting, oversize and noncanonical responses before dispatch and at every boundary. Return fixed typed errors only.

Validate with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts src/main/tauri/devShellWorkspaceReview.test.ts src/main/tauri/devShellProjectFolder.test.ts spikes/tauri-dev-shell/src/transport.test.ts` and `node scripts/tauri-route-inventory.mjs --check`. Expect 64/214 commands, 7/24 events, 6/11 streams and 172 unavailable routes.

### Task 3 — Own synthetic state in Node and validate transitions in Rust

Use `N/devShellOfflineEnvironment.ts:96–247` for request ownership, `N/devShellOfflineEnvironmentStore.ts:135–325` for two-slot persistence and `R/offline_environment.rs:208–398` for independent native admission. Keep mutable simulation state and all filesystem writes in Node. No Settings key, database schema change or migration.

| Action | Eligibility and effect |
| --- | --- |
| `read` | On mount, reopen or Retry, retire previous pending work and return committed state with a fresh lease. Start at revision 0, installed and signed out. Only a fresh read may recover after sidecar loss. |
| `refresh` | Explicit user Refresh or the existing post-login/logout status check. Require the current settled lease. Re-read storage, rotate the lease, preserve state and revision. Keep distinct from mount reads in the trace. |
| `sample` | When settled and disconnected, choose one of four fixed samples differing from the current state. Codes 0–3 mean installed and signed out, missing, unsupported site and inspection failure. Persist one revision. A sample cannot directly set connected, bypass logout or select an arbitrary site. |
| `begin` | When available and settled, start a pending simulation. From connected this is reauthentication. Keep the committed state unchanged. Missing disables sign-in. |
| `cancel` | Discard only the matching pending attempt, including a held completion before publication. Keep the prior revision and status, including an existing connection. Rotate the lease. |
| `complete` | Require the exact live pending attempt. Publish connected (code 4) at the next revision. Explicit reauthentication renews the same single synthetic active session at a new revision. No additional account. |
| `logout` | Only when connected and settled. Publish installed and signed out at the next revision. Require verified refresh. Deny repeated logout. |

- Verify original launch, authenticated role, main window, current document feed, live generation, slot pins, exact shape, current token, expected revision and eligibility in the broker and sidecar. Revalidate requests and replies independently in the transport. One operation in flight. Reject duplicates, stale tokens, cross-domain/profile reuse, expired leases, stale generations, revision exhaustion and out-of-order replies. Use the four-second request budget and at most 120 seconds pending. Preserve a cancellation path under saturated read permits. Avoid blocking cancellation behind a held completion.
- Store only version, launch binding, revision, status and integrity check in canonical ordered bytes. Empty files mean revision zero only at inception. Odd revisions use A, even use B. Follow the existing unpublished and committed markers. Verify ancestors, canonical root, lstat and descriptor identity, owner, mode, size and link count before and during I/O. Reject aliases, swaps, stale siblings, invalid checksums, foreign records and acknowledged rollback. An unpublished record cannot replace a committed predecessor. Fail closed on ambiguity.
- Invalidate and sync the inactive slot, stage, truncate, sync and read back. Recheck pins, predecessor, ownership and deadline immediately before the one-byte publication. Sync and verify before acknowledging. Keep the last acknowledged state and sole dispatched successor in Rust across process replacement. After loss, allow only the last valid commit or its exact possible successor. No auto-retry or silent reset. If publication won the race, force readback before reporting an outcome.
- Retire pending work on cancel, panel exit, document replacement, timeout, process death and shutdown. Preserve User state on workspace changes. Mirror Tauri 43’s private lease cancellation on the original feed. A notification may precede the invoke reply, or a timeout may mark the generation dead before EOF. Bound remembered retirements, reject late replies and ignore older retirements after a fresh lease. Clear transient UI immediately, including idle loss. No new public event or token in telemetry.
- Verify that changes leave effective User and Project settings, provenance, SQLite, CLI environment, project associations, account caches, Agents, Environment, terminal and chat behavior untouched. Reject direct provider requests even if the renderer fabricates an available UI.

Validate with `node scripts/vitest-electron.mjs run src/main/tauri/devShellOfflineIntegrations*.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellSettings.test.ts` and `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml offline_integrations`. Include separate concurrent sessions and both orderings of the retirement race.

### Task 4 — Reuse the User panel and preserve Electron

In `F/SettingsPanel.tsx:895–909` choose the offline component only when disposable Settings, ordinary synthetic workspace review and the typed extension are present. Reject conflicting hints as in `F/OfflineEnvironmentEditor.tsx:26–49`. All other disposable modes retain the exact denial with no controls. Non-disposable Electron keeps `JiraSettingsPanel` and its existing IDs, mount timing, busy state, install link, terminal, calls and error behavior. Never enter its live effects in Tauri. Keep GitHub auth in Git and project preferences in Projects unchanged.

- Factor a pure, dependency-free projection from `F/JiraSettingsPanel.tsx:53–145` and call it in the actual Electron and offline components. Use only availability, authentication and busy flags for shared decisions. Preserve Electron’s existing handling of incomplete status. Map simulation codes separately. Check missing → unavailable, signed out/unsupported/inspection failure → available and unauthenticated, connected → available and authenticated with one active site. Match the availability of Sign in, Sign in again, Refresh, Log out and the active-site explanation. Do not copy raw Electron status into the simulation.
- Use existing components and keyboard navigation. Provide clearly simulated action labels and a finite sample chooser. Missing shows inert installation guidance and an installed sample choice. Other unavailable states give bounded explanations and a way back. Display a neutral synthetic site and optional fixed version indicator only. No text input, URL, account identifier, external install action, popup, QR/device code, terminal or clipboard. Use fixed accessible status and alert text throughout.
- Read lazily on entering the panel. Disable conflicting actions while working. Show explicit Finish and Cancel for pending sign-in, with safe cancellation during held completion. Distinguish a deterministic failed-inspection sample from a transport error. Retry after loss always reads storage. Never claim connection based on a click. Confirm results from the sidecar, refresh after successful completion and logout, retain the prior connection after cancelling reauthentication. Closing a pending dialog, switching sections, StrictMode remount and renderer reload must not leak listeners, timers or stale results. No effect on GitHub, wizard, project Jira controls or workspace tools.

Validate with `npm run tauri:dev:typecheck`, `node scripts/vitest-electron.mjs run src/renderer/features/settings/jiraConnectionPolicy.test.ts src/renderer/features/settings/OfflineIntegrationsPanel.test.tsx src/renderer/features/settings/SettingsPanel.test.tsx src/renderer/ipc/offlineIntegrations.test.ts spikes/tauri-dev-shell/src/transport.test.ts` and `node scripts/vitest-electron.mjs run src/main/integrations/jira/cli.test.ts src/main/integrations/jira/index.test.ts src/main/ipc/register.jira.test.ts`. Ensure provider dependencies are mocked. Assert zero live invocations and subscriptions from the simulated panel.

### Task 5 — Differentially verify pure decisions with Rust Anything

Follow `S/offline-environment-rs/reference.mjs:6–101` and `scripts/tauri-dev-shell-offline-environment-parity.mjs:26–148,230–492`. Use locally cached Rust Anything and the staged arm64 Node executable, seed 44, a separate locked crate, deterministic record/build/diff/gate and owned scratch. No runtime Rust dependency on the verification tool.

- Run the actual TypeScript policy consumed by the Electron Jira panel, the offline status adapter and the Node transition and request validators. Compare with the Rust broker’s real pure validators and successor predictions plus a verification-only Rust view projection. Import directly where safe or use byte-checked pure extracts. Do not load React, Electron, provider I/O or real CLI output. Test status parsing separately with existing mocked CLI tests. Identify which decisions have an Electron reference and which exist only in the simulation.
- Exhaust the small flag and state/action matrices. Include loading, missing, unsupported site, inspection failure, reauthentication cancellation, renewal, logout, stale revision, overflow, illegal pending combinations, malformed input, sibling isolation and post-loss eligibility. Require independent expected cases and fresh, perturbed, held-out and rejected vectors. Deliberately perturb each family in scratch and show the gate detects it. No unexplained mismatches, dropped cases or silent fallback.
- Pin actual source files, extracts, adapter, lockfile, corpus, executable, recording, metadata and toolchain. Verify ownership and original directory identity before and after external steps and immediately before cleanup. Record counts and digests only. Keep all earlier pins, especially Tauri 33, 42 and 43, and the strict comparison’s Git proof unchanged. This proof covers pure decisions only.

Validate with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-offline-integrations-parity.test.ts`, `npm run tauri:dev:stage`, `node scripts/tauri-dev-shell-offline-integrations-parity.mjs` and `node scripts/tauri-dev-shell-offline-environment-parity.mjs`. Repeat all earlier replays in the final gate.

### Task 6 — Prove recovery and isolation on native macOS arm64

Mirror `scripts/tauri-dev-shell-offline-environment-smoke.mjs:37–260` and `W/environment-recovery.{js,rs}` using the private copy helper at `scripts/tauri-dev-shell-offline-github-smoke.mjs:199–296`. Restage after measured sidecar changes. Verify actual app, bundled Node and all three native modules via `lipo -archs`. Require a real WebView on native arm64. Place fault hooks, deliberate delays, keyboard activation and external record inspection exclusively in throwaway copies. No smoke-only public route or ordinary debug control.

| Exercise | Required evidence |
| --- | --- |
| Interaction | Real panel mount, warning, Refresh, every synthetic status, keyboard navigation, loading, correction, sign-in and reauthentication, both cancellations, refresh, logout, reopen and retry. Check slot bytes independently. |
| Ownership | Cross two independent launches, feed replacements, workspace changes, wrong windows, forged flags, shared identities across all six slots, replaced parent, symlink and hard link, stale and corrupt records, oversize, wrong revision, duplicate requests and response reordering. |
| Interruptions | Switch sections and reload while pending and during a held completion. Cancel under load. Exercise idle process loss and early retirement. Kill only the owned sidecar before writing, mid-body, after staged sync, after publication before reply and after acknowledgement. Cover first connection, renewal, logout overwriting a populated slot, restart exhaustion and shutdown while pending. Verify exact slots, status after two fresh reads and no replay. |
| External effects | Use independent fail-on-call doubles and harmless canaries for CLI and PTY spawn, OAuth, network, provider APIs, Keychain/files, links, clipboard, settings writes, events, account and project caches. Check captured chat and terminal launch options and both settings scopes. Prove each observer can catch a deliberate fault. Reject unsolicited identity text, URLs, credential-shaped data and arbitrary fields at every layer. Suppress raw errors, payloads, paths, tokens and identities in logs, reports and markers. |
| Teardown | Check shutdown with active and idle UI. Verify no owned helpers, PTYs, processes, profiles, locks, control files, timers, open descriptors, subscriptions or private packages left. Preserve approved artifacts, staging, unrelated sessions and caches. Never delete on uncertain ownership. |

Validate with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-offline-integrations-smoke.test.ts`, `node scripts/tauri-dev-shell-offline-integrations-smoke.mjs` and `npm run tauri:dev:settings:smoke`. The existing exclusive Settings smoke checks Environment at `R/lib.rs:107–114`. Keep that check and add a separate Integrations visit before Projects. Assert the original denial, no interactive controls and zero simulator requests. Private recovery evidence cannot authorize a paired result.

### Task 7 — Earn an independent `managed` result

Keep `W/electron.mjs:347–351` unchanged. In `R/workflow_comparison.js:1304–1313` replace the loose text check with exact, visible, scoped verification. In `R/workflow_comparison.rs:952–990` mirror the special Environment branch. Only the private comparison build may attest this clean row. Never map a generic success code directly to `managed`.

| Committed revision | Required ordered observations in the real User panel |
| --- | --- |
| 0 | Enter Integrations. Verify warning, disconnected status, correct enabled controls and no real account action. Click Refresh and require its fresh reply. |
| 1 | Select the missing sample. Verify availability guidance and absence of login, logout, links and external tools. |
| 2 | Restore installed/signed out. Begin and cancel sign-in. Refresh and prove no publication or connection. Verify this prefix independently before continuing. |
| 3 | Begin again and complete. Observe a refreshed connected projection, one simulated active site, Sign in again and Log out. Visit General and reopen Integrations on the same document, require a fresh read, then cancel a reauthentication. Preserve the exact prior connection and revision. |
| 4 | Complete a new reauthentication. Verify the renewed revision after refresh, still one active sample. |
| 5 | Log out. Verify refreshed signed-out status and absence of the connected display. Reopen and read again. Independently verify slot A at revision 5 signed out and slot B at revision 4 connected. |

- Verify painted text, enabled state, exact choices, focusable controls, pending indicators and the absence of hidden alternate actions, inputs, terminal and external elements. Reject counterfeit, duplicate or inert panels. Accept `restricted` only for the original, visible, exact denial with no controls or trace. Unexpected authority or unsafe evidence fails closed. An evidenced functional regression is `broken`. Timeouts or incomplete pairs are never matches.
- Correlate the UI actions with the exact ordered native trace of accepted requests, pending state, replies, committed states and revisions on the same original launch marker, main document feed and generation. Require empty evidence on entry, both distinct cancellations and both completions. Bound trace length. Permit only identical adjacent mount reads when required by StrictMode. Separate an explicit Refresh from mount reads. Seal under the admission lock before theme and chat reloads. Recheck the sealed trace before issuing the result. No actions or receipt on the changed fixture.
- Add a sixth domain-separated single-use receipt for index 14. Freeze an exact versioned tuple containing revision 5, five publications, two cancellations, two completions and a binding over challenge, domain, original marker digest and verified counts. The native issuer must independently validate the entire trace before minting. Bind to the original immutable result. Reject missing, mismatched, repeated, surplus or out-of-phase fields. Keep the 4,096-byte frame limit, existing response and acknowledgement deadlines, 120-second pair timeout, genuine overlap and zero paired restarts. Keep all five earlier proofs, Settings counts (0,0) then (1,1) and membership counts (1,5).
- Mirror `W/environment-storage.mjs:1–30` with independent canonical expectations, without importing the runtime writer. Add only the exact Integrations prefix to `W/agent-storage.mjs`. Verify both pinned files before acknowledgement and again after process exit. Verify empty slots for unused sessions. Do not grant on failed inspection, lost peer, abort, source drift or uncertain teardown. Preserve the distinction between a cleanup acknowledgement and verified evidence.
- Keep `managed` protected in `W/observations.mjs`. Allow a reviewed expectation only for this exact row. Live authority requires the dedicated Integrations proof. Consume all six proofs eagerly on the original clean batch, bind them to the immutable paired peers and exact baseline object or candidate mode. Spend on the first attempted handoff, assessment and publication, including malformed or rejected attempts. Cloning, replay or changing metadata must invalidate authority. Keep the old negative cases when only the Environment or Agents grant is present. Update the obsolete blanket expectation denial at `W/observations.test.ts:488–497`. Explain the asymmetric scope in `W/report.mjs`.
- Extend the isolated GitHub picker corruption runner and tests. It must collect all six independent raw receipts in the private module graph, still detect only the intentional PR regression and reject unpaired publication at indices 5, 7, 12, 13, 14 and 16 with exit 2. Preserve the legacy restricted fixture. Protect the throwaway splices around `switch (step)`, `let count = if token.fixture`, `let expected = usize::from(saved);`, `token.send("result", Some(&records))?;`, the adjacent snapshot and `prepareWorkspaceReview`, `openTauri(fixture, signal)`, frame creation, byte counter and residue check. Test every existing runner.
- Challenge wrong peer, marker, feed, generation, challenge, row, phase, storage, cancelled revision, omitted refresh, final-state-only proof, replayed rows, failed cleanup, timeouts and second publication. Missing or unsafe evidence exits 2 in all modes. A verified regression exits 1 against a reviewed baseline.

Run `node scripts/vitest-electron.mjs run scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts scripts/tauri-dev-shell-*-smoke.test.ts` and `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --features workflow-comparison`. Stage and run all seven private packages in the gate below. **Before changing the catalog or baseline**, run `npm run tauri:compare`. Require exit 1 solely for `clean.integrations` as a candidate improvement, 18 unchanged matches, one known toolbar gap, no reference drift, regression or failure. Inspect every row. Otherwise stop promotion and keep the approved reference.

### Task 8 — Reproduce the proposal and obtain separate approvals

1. After the original-catalog challenge update only the Integrations action, scope (`missing` to `default`) and guidance at `W/scenarios.mjs:102–108`. Explain exactly what each runtime demonstrated. Preserve dependencies and all row IDs and ordering. Update the agreements, README, backlog, historical links, comparison runbook and sanitized report. A private operation changes no public route count.
2. Freeze measured inputs. Run `npm run tauri:compare -- --candidate` twice in distinct fresh sessions. Require exit 0 and byte-identical corresponding JSON and Markdown using `cmp`. Check actual hashes, source, catalog, inventory, overlap, cleanup and observations. Relative to the archive the only observational change permitted is Tauri row 14, `restricted` to `managed`. Verify every Electron outcome, the other 19 Tauri values and exact order. Compute matches independently of candidate labels.
3. Independent technical review must pass on the code, isolation, failure windows, Rust Anything proof and paired artifacts. Only then manually propose edits at `W/baseline.json:3,78` for the catalog digest and one Tauri observation. Never auto-promote. Record the precise proposed SHA-256. Run the final gate and ordinary walkthrough. If measured inputs change, restore the Tauri 43 catalog and reference before repeating affected proofs, original challenge and both candidates. Keep the approved catalog and baseline together if evidence fails or approval is declined.
4. An independent verifier must reconstruct the source and baseline digests, inspect both candidate pairs, challenge unsupported routes and saved-report replay, rebuild native arm64, repeat the new replay and packaged suite, run the strict comparison and check cleanup. Record actual counts, failures, fixes, skips, warnings, digests and `/verify` evidence. After verification obtain and record two named human decisions separately in the report and runbook, one for disposable security and one for the exact proposed baseline SHA-256. Earlier approval does not transfer. No production promotion.

## Execution Strategy

- **Task shape** — Cross-cutting, heightened scrutiny for private transport, simulated authentication, storage, process lifetime, packaging and evidence integrity.
- **Pattern** — Evaluator-optimizer with parallel module ownership, independent test authors, technical review and mandatory independent verification.
- **Agents and ownership** — Lead owns Task 1, launcher, marker format, integration, recovery runner, W modules, comparison coordinator, documentation and baseline. Node coder owns N, including persistence. Native coder owns R including receipt validation and native tests, except the JavaScript probe. Renderer coder owns U, spike transport and WebView JavaScript probe. Parity coder owns the verification crate and replay runner. Independent test-author owns test files, test discovery and initial failing cases, coordinating inline Rust cases with the native owner. Separate code-review agents check security and evidence. A verifier who authored no implementation repeats native proofs.
- **Orchestration** — Prefer a team if enabled, otherwise parallel subagents. Freeze Task 2 before parallel work on Tasks 3–4. Begin Task 5 after the shared policy is stable. Integrate before Tasks 6–8. One owner per file. Serialize staging, Cargo, private packages, native runs, gates and independent repetition except the two intended comparison peers.
- **Rationale** — Each side of the process boundary can be built independently once the protocol is fixed. Implementation owners cannot certify their own parity or security.

## Execution Bounds

- Work in passes of at most 30 minutes or 40 tool calls, whichever comes first. Checkpoint evidence, owned jobs and resources, next command and open decisions in the report.
- Stop after ten minutes without a verified finding or two failed attempts at the same required dependency. Clean up verified owned resources and record the blocker. Never substitute mocks for native verification.
- Use an unlocked native Apple silicon Mac, cached tools and disposable inputs. Monitor free space. No live provider test, external service request, permission change or publication. If isolation fails, stop the affected flow and withhold the new grant. Preserve only sanitized evidence.

## Validation Gate

Run from repository root on final inputs. The new replay supplements the unchanged strict Git proof. The Knowledge `--approval` flag runs a synthetic scenario and grants no human approval.

```bash
set -e
export CARGO_NET_OFFLINE=true
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
trap 'npm run tauri:dev:stage' EXIT
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
node scripts/tauri-route-inventory.mjs --check
node scripts/vitest-electron.mjs run src/main/tauri/devShellOfflineIntegrations*.test.ts src/main/tauri/devShellOfflineEnvironment*.test.ts src/main/tauri/devShellOfflineAgent*.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellSettings.test.ts src/main/tauri/devShellWorkspaceReview.test.ts src/main/tauri/devShellProjectFolder.test.ts src/main/tauri/devShellAgentRuntime.test.ts
node scripts/vitest-electron.mjs run src/main/integrations/jira/cli.test.ts src/main/integrations/jira/index.test.ts src/main/ipc/register.jira.test.ts src/main/settings/index.test.ts src/main/settings/write.test.ts src/main/settings/provenance.test.ts src/main/harness/turnPreparation.test.ts src/main/browser/service.test.ts
node scripts/vitest-electron.mjs run src/renderer/ipc/offlineIntegrations.test.ts src/renderer/features/settings/jiraConnectionPolicy.test.ts src/renderer/features/settings/OfflineIntegrationsPanel.test.tsx src/renderer/ipc/offlineEnvironment.test.ts src/renderer/features/settings/environmentPolicy.test.ts src/renderer/features/settings/OfflineEnvironmentEditor.test.tsx src/renderer/features/settings/SettingsPanel.test.tsx src/renderer/features/settings/OfflineAgentConnection.test.tsx src/renderer/app/AppLayout.nav.test.tsx spikes/tauri-dev-shell/src/transport.test.ts
node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts scripts/tauri-dev-shell-stage.test.ts scripts/tauri-dev-shell-agent-launcher.test.ts scripts/tauri-dev-shell-*-parity.test.ts scripts/tauri-dev-shell-*-smoke.test.ts scripts/tauri-route-inventory.test.ts scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts
cargo fmt --manifest-path "$manifest" --check
cargo test --locked --offline --manifest-path "$manifest"
cargo test --locked --offline --manifest-path "$manifest" --features workflow-comparison
cargo clippy --locked --offline --manifest-path "$manifest" --all-targets --features workflow-comparison -- -D warnings
npm run tauri:dev:stage
node scripts/tauri-dev-shell-offline-integrations-parity.mjs
node scripts/tauri-dev-shell-offline-environment-parity.mjs
for suite in offline-agents ordinary-registration project-folder ordinary-chat github-picker analytics
do
  node "scripts/tauri-dev-shell-${suite}-parity.mjs"
done
npm run tauri:dev:knowledge:parity
npm run tauri:dev:knowledge:parity -- --approval
for suite in chat chat:edit chat:actions chat:stream chat:resume chat:fork-stream diff git-workbench git-staging
do
  npm run "tauri:dev:${suite}:parity"
done
for suite in offline-integrations offline-environment offline-agents ordinary-registration project-folder ordinary-chat offline-github
do
  node "scripts/tauri-dev-shell-${suite}-smoke.mjs"
done
npm run tauri:dev:smoke
npm run tauri:dev:workspace:smoke
npm run tauri:dev:project:smoke
npm run tauri:dev:settings:smoke
npm run tauri:dev:settings:behavior:smoke
npm run tauri:dev:diff:smoke
npm run tauri:dev:git-workbench:smoke
npm run tauri:dev:git-staging:smoke
npm run tauri:dev:stage
npm run tauri:compare
npm run tauri:compare -- --with-rust
node scripts/tauri-route-inventory.mjs --check
bash ci/harness-gates.sh
git diff --check
shasum -a 256 scripts/tauri-workflow/baseline*.json reports/tauri-route-inventory.md spikes/tauri-dev-shell/src-tauri/capabilities/main.json spikes/tauri-dev-shell/src-tauri/tauri.conf.json
test ! -e src-tauri
```

Both final comparisons must exit 0 with 19 matches and only the known toolbar gap. Verify the historical archives, previous replay pins, permission and configuration digests, restored default staging and absence of unowned changes. No authenticated fixture runs.

**Ordinary walkthrough.** Start unflagged `npm run tauri:dev`. Open Settings → User → Integrations. Check the warning, keyboard operation, status on mount, missing and unsupported states, failed inspection and recovery, Refresh, Cancel, successful connection, cancellation while reauthenticating, successful renewal and logout. Reopen Settings, switch projects and workspaces, reload while connected and while pending. Verify only committed state returns. Check that the disconnected GitHub banner, preview pickers, Git restriction, project Jira preferences, Agents, Environment, preferences, registration, both workspace locations, Files, Changes, Usage, Metrics, chat and terminal still behave as before. Browser remains absent. Quit with a simulated connection and verify a fresh launch starts signed out. Record actual steps and cleanup. Get a human walkthrough for inaccessible steps.

**Rollback.** Close owned sessions. Revert only Tauri 44 edits to the simulator, transport, storage, marker, proofs, catalog and active baseline together. Preserve the Tauri 43 archive and unrelated work. Restore default staging and reproduce both Tauri 43 comparisons with 18 matches and two gaps. Confirm the original Integrations denial and working Agents and Environment. No database, credential or account repair.

## Acceptance Criteria

- [ ] Ordinary disposable User Integrations offers functional, clearly simulated Jira management. Missing, disconnected, unsupported, error, connected, renewal, cancellation, logout and retry paths work. Reopening, reloading and restarting preserve only the authorized committed state. A fresh launch starts empty of connections.
- [ ] No real account input, identity leak, CLI, OAuth, credential store, external link, network, PTY login, project or provider mutation. GitHub account management and all public Jira commands remain unavailable. Earlier fixtures, Electron behavior, shared contracts, renderer hardening, capability set and route inventory are preserved.
- [ ] Independent mocked and disposable tests, Rust Anything parity and deliberate fault detection, packaged arm64 recovery, verified cleanup and ordinary walkthrough pass.
- [ ] Exactly one observed Tauri improvement has independent, single-use proof. Two fresh candidate pairs reproduce byte for byte. Both final modes return 19 matches, one known gap and no regressions.
- [ ] All blocking checks and `/verify` pass, including independent native repetition. Separate named security and exact baseline approvals are recorded before closure. **Browser stays deferred. Production Tauri remains NO-GO.**
