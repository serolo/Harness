# Plan: Tauri 42 — Offline Agents Settings and Connection Method Parity

## Ticket / Feature

Make **Settings → User → Agents** interactive in ordinary Apple silicon `npm run tauri:dev` using launcher-owned simulated Claude Code and Codex states. Measure connection **method selection** against Electron and independently verify the simulated lifecycle. A successful scenario says nothing about access to a provider account.

**Planning only. Production Tauri remains NO-GO. Tauri 41 Browser is deferred.** Keep Electron authoritative for real work. No root `src-tauri`, release changes, live data, credentials, provider commands, Keychain, remote requests or external browsers. No change to the separately admitted Tauri 17 sign-in mode.

| Boundary | Decision |
| --- | --- |
| Scope | User Settings in the ordinary disposable launch only. Both simulated providers start installed and disconnected. Support a missing CLI and a recoverable error with bounded, clearly named sample selections. Keep existing preferences and Models independent. |
| Interface | Reuse the existing tabs, method cards and status conventions. Show **Offline simulation · No real account is connected** throughout, including errors and success. Use explicit simulated action labels. No credential entry, reveal or copying. |
| Authority | The supervised Node sidecar owns committed synthetic state, validation and transitions. Rust verifies scope, request and response, lifecycle and evidence. The WebView owns temporary selection and pending presentation. No SQLite schema or shared contract changes. |
| Comparison | Only Tauri `clean.agents` may change from `preferences-only` to `cli-and-key`. Preserve all 20 Electron and 19 other Tauri outcomes, including `terminal-only` for Browser and restricted Environment and Integrations. Target 17 matches, three known gaps, zero regressions and zero failures. |
| Failure | Keep the approved expectations and the gap if selection, isolation, cancellation, recovery, evidence or cleanup cannot be verified. A measured failure stays visible. Never report a broken simulation as an intentional restriction. |

## Affected Files

Line references use the merged working tree, including the uncommitted migration. Paths below abbreviate `spikes/tauri-dev-shell/` as S, its `src-tauri/src/` as R, `src/main/tauri/` as N, `src/renderer/` as U and `scripts/tauri-workflow/` as W.

### Read before implementing

- Root `AGENTS.md`, `.claude/rules/{security,architecture,conventions}.md` (the referenced `.Codex/rules` directory is absent), `src/main/harness/AGENTS.md:77–84`, `src/main/browser/AGENTS.md:1–8`, `U/app/AGENTS.md:25–26,93–105` and `S/AGENTS.md:8–45,250–300,350–393`. Treat the bridge, storage, credential separation, packaging and comparison authority as heightened-scrutiny changes.
- [Roadmap architecture and Task 6](tauri-migration-plan.md#task-6--generate-bounded-child-plans-and-keep-dual-runtime-gates-green), [route backlog](../docs/tauri-route-parity.md#remaining-development-work), [inventory](../reports/tauri-route-inventory.md), [comparison runbook](../docs/tauri-workflow-comparison.md#review-a-change) and [approved baseline](../scripts/tauri-workflow/baseline.json).
- Carry forward [12 credential isolation](../reports/tauri-12-credential-reauthentication-implementation-report.md), [15 Settings](../reports/tauri-15-disposable-settings-parity-implementation-report.md), [16 behavior](../reports/tauri-16-disposable-settings-behavior-implementation-report.md) and [17 auth-only sign-in](../reports/tauri-17-disposable-agent-sign-in-implementation-report.md). The 15 and 16 reports still mark human review pending. Use their implementation evidence without asserting approval. The 17 approval covers only its attested account.
- Preserve [34 paired runs](../reports/tauri-34-automated-electron-versus-tauri-workflow-comparison-and-regression-reporting-implementation-report.md), [35 visible evidence](../reports/tauri-35-files-and-git-changes-parity-implementation-report.md), [36 scoped reads](../reports/tauri-36-offline-usage-and-workspace-metrics-parity-implementation-report.md), [37 interactive controls](../reports/tauri-37-offline-github-status-and-pr-issue-picker-parity-implementation-report.md), [38 chat](../reports/tauri-38-offline-chat-composer-and-message-streaming-parity-implementation-report.md), [39 location](../reports/tauri-39-offline-project-folder-workspace-parity-implementation-report.md) and [40 registration and approval](../reports/tauri-40-offline-project-registration-parity-implementation-report.md#human-security-and-baseline-approval).
- Use the [post-merge reference in the deferred 41 report](../reports/tauri-41-offline-browser-and-toolbar-parity-implementation-report.md) and [browser switch](../reports/browser-chrome-switch-implementation-report.md). Review `U/app/providers.tsx:96–132`, `U/app/AppLayout.tsx:343–345,448–477,783,1237`, `U/features/settings/fields.ts:102–107`, `N/devShellSettings.test.ts:691` and `R/settings_boundary.rs:329,387`. Keep `agent.claudeChromeEnabled` off and unwritable in Tauri. No Browser launcher, reveal subscription, guest or Chrome handoff.
- Trace `src/shared/harness.ts:338–351`, `src/shared/ipc.ts:325,682–708,1244–1248,1315–1321`, `src/main/ipc/register.ts:160–202,1138–1156,2211,2478–2532,3284`, `src/preload/index.ts:75–107,162–175,210`, `U/ipc/index.ts:56–100` and `U/stores/harness.ts:21–48`. Keep these unchanged. The global store caches detection for other features. Never place simulated results there.
- Electron detection and ordering come from `src/main/harness/claude-code.ts:103–154,606–651` and `src/main/harness/codex.ts:149–182,1979–1998`. Review `U/features/settings/DisposableAgentConnection.tsx:29–128,140–219`, `R/agent_sign_in.rs:422–505` and `scripts/tauri-dev-shell-agent-{launcher,runtime}.mjs` for Tauri 17's separate CLI-only contract. Do not relax those validators or call those services.
- Mirror `N/devShellSettings.ts:405–469,604–638,796–887` for private file handling, `N/devShellWorkspace.ts:622–628` for document retirement and `R/workspace_review.rs:299–367` for the difference between launch identity and checkout authority. Preserve `S/src-tauri/capabilities/main.json` and `S/src-tauri/tauri.conf.json` byte for byte.

### Modify

- Launcher and Node — `scripts/tauri-dev-shell.mjs:192–199,1292–1300,1524–1537,2938–2954,3184–3188`, `scripts/tauri-dev-shell-workspace-review.mjs:350–384`, `N/devShellWorkspaceReview.ts:50–65,105–122` and `N/devShellSidecar.ts:613–633,1028,1536–1559,1654–1694,1776–1819,1905–1935,2341–2388,2460–2475,2525–2556`. Extend `scripts/tauri-dev-shell.test.ts:1198–1218,2144`, `N/devShellSidecar.test.ts:13–60` and relevant workspace review fixtures.
- Native — `R/lib.rs:1–31`, `R/broker.rs:150–195,328–362,506–535,784–814`, `R/supervisor.rs:466–470,955–1050,2240–2265,2313–2329,2616–2655,3341–3459,3639–3709`. Register a distinct private operation, admission, retirement and bounded response validation.
- Renderer — `U/ipc/transport.ts:16–54`, `S/src/transport.ts:775–792,1149–1224,1345–1388,1526–1620`, `U/features/settings/SettingsPanel.tsx:142–150,573–589,768–827,1050–1111,2368–2675,2755–2963`. Extend `S/src/transport.test.ts:1395–1478,2610–2659,3199` and `U/features/settings/SettingsPanel.test.tsx:586–647,1639–1921,2399–2422`. Preserve the Electron and Tauri 17 paths.
- Proof — `R/workflow_comparison.js:1–87,856–880`, `R/workflow_comparison.rs:23–46,131–200,317–352,688–855`, `W/tauri.mjs:59–233,335–428,502–524,548–647,654–778`, `scripts/tauri-workflow-compare.mjs:45–108,193–257,336–361,431–555`, `W/observations.mjs:25–46,109–149,203–249`, `W/report.mjs:110–160,165–182,315–325` and adjoining tests including `W/tauri.test.ts:200–266`, `W/observations.test.ts:50–95,456`, `W/report.test.ts:25–30` and `scripts/tauri-workflow-compare.test.ts`. Update `scripts/tauri-dev-shell-offline-github-smoke.mjs:35–94` and its test at lines 13–70. Preserve `W/electron.mjs:338–346,473–475`.
- Test discovery — `vitest.config.ts:44–95`. Guidance — `S/README.md:340–398`, `S/AGENTS.md:20–26,273–300,380–393`, `U/app/AGENTS.md:93–105`, `docs/tauri-route-parity.md:99–116,325–335` and `docs/tauri-workflow-comparison.md:139–173`. Defer `W/scenarios.mjs:89–94` and `W/baseline.json:66–69` until Task 8.

### Create

- `N/devShellOfflineAgents.ts` and `N/devShellOfflineAgentStore.ts` with independent tests, `R/offline_agents.rs` with Rust tests, `U/features/settings/OfflineAgentConnection.tsx` and `OfflineAgentConnection.test.tsx`. Extract production UI decision functions into `U/features/settings/agentConnectionPolicy.ts` with tests.
- `S/offline-agents-rs/` for verification only, `scripts/tauri-dev-shell-offline-agents-{parity,smoke}.mjs` with matching `.test.ts` files and private `W/agents-recovery.{js,rs}` for the throwaway build. Do not package verification code.
- `reports/tauri-42-offline-agents-settings-and-connection-method-parity-implementation-report.md` for checkpoints, evidence, limitations and approval records. The [Tauri 40 archive](../scripts/tauri-workflow/baseline-tauri-40.json) already exists. Never replace it.

## Ordered Tasks

### Task 1 — Verify the post-merge reference and capture failures

1. Record HEAD, staged, modified and untracked inputs, native architecture, unlocked desktop, available space, caches and tools. Use the sorted tracked-plus-untracked source algorithm in `scripts/tauri-workflow-compare.mjs:193–227`. At planning time HEAD was `2c869481c8a94b62d67d76afd0d58deff752a92e` with parents `23e6831` and `00fa0bd`, 130 modified entries and 349 untracked entries. HEAD alone omits migration work. Investigate drift, preserve unrelated work and do not reset the tree.
2. Run `cmp scripts/tauri-workflow/baseline{,-tauri-40}.json`, `node scripts/tauri-route-inventory.mjs --check`, `npm run tauri:dev:stage` and `npm run tauri:compare` before measured edits. Verify all 20 ordered rows, 16 matches, four gaps, offline overlap, cleanup and zero failures. Never use the earlier pre-merge source digest.
3. Have the independent test author capture failing cases for ordinary method selection, stale cancellation and a claimed positive result without the new proof. Keep denial tests for exclusive modes and retain the existing unpaired `cli-and-key` rejection. Establish the existing Electron selection and browser regressions first with `node scripts/vitest-electron.mjs run src/renderer/features/settings/SettingsPanel.test.tsx src/renderer/app/AppLayout.nav.test.tsx scripts/tauri-workflow/observations.test.ts`. Record the new red cases before implementing.

| Input | Expected SHA-256 |
| --- | --- |
| Merged source, 1,181 inputs | `8d6b1264602d3713b5d7162756d7166fab6f1d0831c91a7e021658c72490ba06` |
| Active baseline and archive | `45388f43fd26ba3b645511b1e99fe16044932d69fb052375cb8e3c3fcf543c41` |
| Serialized catalog | `4bdda41931c3c77dbf422cc2173ecf9dda211e5e274bbf69f10b48b2dc29d233` |
| Inventory | `d5a8c30a648cacb377a8e1f1530f46b2f8ada26af9860c5df05631aa44f9f2a8` |
| Main capabilities | `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` |
| Configuration | `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b` |

### Task 2 — Freeze the private operation and isolate the launch

- Agree the following wire matrix before dividing work. Mirror the optional transport method in `U/ipc/transport.ts:51–53` and the dedicated branch in `R/broker.rs:784–814`. Use a **different** typed method and reserved `__harness:offlineAgents` operation over the existing invoke bridge. No new public command, event, stream, Tauri capability, plugin or global. Never use the generic renderer command path as a fallback. Use the existing ordinary review discovery hint for presentation only. Do not reuse the Tauri 17 flag, provider aliases, credentials, operation state or login stream.
- Admit only the ordinary launch selected at `scripts/tauri-dev-shell.mjs:2938–2954` and its existing paired equivalent at `W/tauri.mjs:335–388`. No new switch. Create two exclusive private 0600 state files in the owned runtime profile at seed time. Bind their fixed names, file and parent identities, format version and initial state to the authenticated launch marker, within its 16 KiB limit. Keep the immutable checkout and source seals unchanged. Never accept a path, environment grant, renderer flag or SQLite row as authority.
- Treat this as **user Settings**, independent of project selection. Require the verified ordinary launch marker, pinned runtime profile, main document feed and current sidecar generation throughout. The launch check is separate from current checkout validity, like registration. It confers no rights to read a changed checkout, execute a provider, open a terminal or act on a project. No project override or workspace selector. Reject absent, malformed, mixed, substituted or retired authority in all layers, including direct calls. Deny imported modes, auth-only, standalone registration, authenticated GitHub and every other opt-in fixture. Unrelated existing features retain their original permissions.

| Operation | Accepted data and effect |
| --- | --- |
| Read / refresh | Return only fixed provider IDs, simulated installation, CLI session and configured fixture booleans, effective method, authenticated flag, bounded revision and fixed status codes. Derive the detection subset from frozen `DetectResult`. Only a fresh read can establish a generation or recover lost ownership. |
| Select sample | Only an enumerated installed, missing or recoverable-error case for the selected provider. Explain that this changes a simulation. No arbitrary scenario payload. Keep selection of a card local and separate from changes to provider state. |
| Begin / complete / cancel CLI | Require a current read, exact provider, expected revision and an owner-bound, one-use operation identity for follow-ups. Use an explicit simulated confirmation step so a pending attempt can always be cancelled. Begin and cancel cannot create a session. No live terminal, account prompt or URL. |
| Configure / remove sample key | Offer one fixed sample action per supported provider. The provider determines the sample. Store only a presence bit. No string value, key-shaped constant, encrypted value, hint, reveal or arbitrary identifier. |
| Disconnect CLI | Clear only that provider's simulated CLI session. Key removal is separate. A refresh must report the resulting effective method. Never invoke provider logout. |

- Limit the private DTO to exact keys and closed action-specific shapes. Use `claude_code` and `codex` consistently. Generate bounded operation IDs in trusted code, never accept user strings for correlation. Cap serialized requests and responses, reject unknown keys, nested extras, invalid types, inconsistent states and unsupported providers. Validate before bridge serialization, at Rust admission, in Node, on return and before display. Snapshot inputs before any await. Surface only fixed typed errors. Use harmless invalid sentinels to verify rejection without handling real secrets.
- Keep ordinary `harness:list`, `onboarding:login`, Tauri 17 disconnect and all eight Claude/Codex key routes unavailable. Preserve Tauri 17's own reviewed exceptions only in its original mode. No copying status into onboarding, the live provider cache, chat, model discovery, telemetry or ordinary Settings events. Keep public inventory at **64/214 commands, 7/24 events, 6/11 streams and 172 unavailable**. Review the private operation separately. Never edit scanner rules to manufacture coverage.
- Validate with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts scripts/tauri-dev-shell-agent-launcher.test.ts src/main/tauri/devShellWorkspaceReview.test.ts scripts/tauri-route-inventory.test.ts` and `node scripts/tauri-route-inventory.mjs --check`. Check the new pins in both launch paths and every excluded mode.

### Task 3 — Implement Node state and Rust ownership

- Follow the two-slot persistence pattern in `N/devShellSettings.ts:796–887`. Use a separate versioned, bounded record for the two providers, per-provider revision, launch binding and commit sequence. No real account data, CLI output, environment, secrets, model writes, database migration or new Settings invalidations. Verify owner, permissions, canonical parents, no links, single-link files and original descriptor identities before use and across restart. Reject foreign, corrupt or ambiguous state. A checksum detects torn records and cannot establish ownership. Never reseed on failure.
- Serialize read-modify-write across the two providers. Reject a second in-flight mutation and stale revisions. Validate the live owner immediately before publishing the next complete record to the inactive slot. Define one durable commit point and test crashes on either side. Preserve the last complete record across interrupted writes. Do not roll back a known committed record silently. Node alone writes the mutable simulation after seeding. Keep SQLite access in Node through the existing DB layer.
- Mirror the feed and generation checks at `R/supervisor.rs:2240–2265,2616–2655`. Capture a main-window scope synchronously before dispatch. Fence late responses at each await, before commit and before delivery. Reject concurrent or replayed actions, forged completions, cross-provider IDs, wrong launches, retired feeds and generation mismatches. Give each mounted panel a fresh binding and retire predecessors. Never attach an old action to a replacement. Do not hold a native lock across a blocking sidecar call.
- Keep pending attempts in memory only. On provider/method switch, modal close, unmount, timeout, reload, feed retirement, EOF, sidecar failure or shutdown cancel and drain them. Cancellation must reach the pending operation without waiting behind it. Bound attempts, request lifetimes and cleanup. If cancellation wins, no commit. If commit wins or acknowledgement is lost, require a fresh authoritative read before further changes. No false cancellation success, automatic reconnect or replay. Refresh after restart recovers committed state only. A new launcher session starts clean.
- Use the actual TypeScript method resolvers, or extract them unchanged into a pure module used by both original providers and the fixture if necessary. Keep live provider imports and all process, environment, secret and filesystem detection out of the simulator bundle. Prefer a minimal simulation reducer over importing a live adapter. Preserve the distinction between installed, configured, connected and selected. A key takes precedence over a retained CLI session. Removing it restores that session if present. A CLI attempt while a key is active cannot be reported as current CLI unless detection agrees. Missing installation cannot yield a connected provider. Model errors separately from disconnected status.
- Validate with `node scripts/vitest-electron.mjs run src/main/tauri/devShellOfflineAgents.test.ts src/main/tauri/devShellOfflineAgentStore.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellAgentRuntime.test.ts src/main/tauri/devShellSettings.test.ts`, `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml agent` and `npm run tauri:dev:typecheck`. Include two concurrent disposable profiles, independent provider edits, linked/swapped slots, invalid modes, cancelled and late work, process loss and unchanged SQLite and Settings fixtures.

### Task 4 — Reuse the real Settings panel

- Keep the Tauri 17 branch in `DisposableAgentsSettings` intact. Choose a separate ordinary offline panel only with the verified transport hint and method. Conflicting hints must fail closed. Other modes retain the existing restriction. No simulation calls on initial app boot or while viewing another Settings section.
- Reuse `AgentSettingsTabs` and `AgentAuthCard`. Extract pure eligibility and projection decisions from `AgentsSettings` and use them in both renderer paths. Preserve Electron's labels, actions and tests, the keyboard-accessible switch from main and the existing tab ordering. Both Claude Code and Codex support CLI and API key. Cursor keeps its existing preferences, no simulated connection, disabled API key and no login.
- Match Electron's initial Claude/CLI choice, authenticated-without-method CLI fallback, synchronization to a connected method on provider or effective-method change, and preservation of a manual method choice across an unchanged refresh. Separate selected styling from the effective current badge. Missing CLI changes the message and resulting action outcome without disabling otherwise supported cards. Clear obsolete editor and pending state on switches. Preserve the behavior of `agent.mode`, default harness, auto-compact, watchdog preferences and Models. Verify real theme reconciliation after reload.
- Present explicit sample controls, pending status, Cancel, Refresh, Retry, Remove sample key and Disconnect simulated CLI. Make busy and error states accessible. Guard duplicate clicks and StrictMode remounts. Keep status updates scoped to the current panel and provider. Recover a failed read with a safe fresh read. No real password editor, reveal, copy, paste target, terminal, popup, sign-in URL or browser setting. Keep the offline label visible in the narrow layout. Avoid implying that a signed-in account, subscription or billable usage exists.
- Validate with `node scripts/vitest-electron.mjs run src/renderer/features/settings/agentConnectionPolicy.test.ts src/renderer/features/settings/OfflineAgentConnection.test.tsx src/renderer/features/settings/SettingsPanel.test.tsx src/renderer/features/settings/modelPreferences.test.ts src/renderer/app/AppLayout.test.tsx src/renderer/app/AppLayout.nav.test.tsx spikes/tauri-dev-shell/src/transport.test.ts`. Include keyboard operation, delayed initial replies, cancellation on tab switches, failed reconnect, refresh after key removal, provider isolation, no accidental Tauri 17 discovery, missing grants and both browser switch regressions.

### Task 5 — Prove pure decisions with Rust Anything

- Mirror `scripts/tauri-dev-shell-ordinary-registration-parity.mjs:20–56,120–216,267–332` and `S/project-registration-rs/`. Pin offline Rust Anything 6.1.0, staged arm64 Node 22.12.0, Rust source and lock, actual TypeScript decision code, fixture generator, adapter, recordings and metadata. Build in owned temporary storage. No verification dependency, app resource or runtime Rust replacement for Node state.
- Use the exported `resolveClaudeAuthDetails` and `resolveCodexAuthMethod` functions with synthetic inputs only, the extracted UI functions used by Electron and the actual Node transitions. Isolate side effects in a verification-only adapter. Never run detection, read an account or invoke a CLI. Compare a pure Rust implementation against these TypeScript results, including the Rust response validator where applicable. Do not introduce a second TypeScript oracle.
- Cover provider eligibility, unsupported Cursor actions, missing CLI, API precedence, key removal with and without an existing CLI, malformed Claude status, unsuccessful Codex status and successful unrecognized Codex output, manual selection versus effective state, refresh, cancellation, duplicates and stale revisions. Verify fixed-fixture restrictions independently. Real credential syntax, encryption and provider authentication are outside the equivalence claim.
- Require seeded recordings, fresh perturbed inputs, independent boundary vectors, at least one detected deliberate fault per decision family, zero unexplained differences and sanitized counts and digests. Missing tools, skipped cases, source drift or replay mismatches block credit. Keep the existing strict Git proof independent.
- Validate with `npm run tauri:dev:stage`, `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-offline-agents-parity.test.ts src/main/harness/claude-code.test.ts src/main/harness/codex.test.ts` and `node scripts/tauri-dev-shell-offline-agents-parity.mjs`.

### Task 6 — Exercise the packaged application and recovery

Use the real renderer, broker, supervised Node and launch seals in a private throwaway comparison build. Follow `scripts/tauri-dev-shell-ordinary-registration-smoke.mjs:174–245,301–382` and `W/registration-recovery.{js,rs}`. Check app, bundled Node and every native module with `lipo -archs`. Keep failure injection, trace collection and automation out of ordinary resources. Do not run real Tauri 17 preflight or sign-in.

| Proof | Required observations |
| --- | --- |
| User interaction | Open Settings and Agents from the sidebar. Verify the label and visible, enabled cards. Switch both providers and methods, observe current versus selected, complete and refresh CLI, configure and remove a fixture key, disconnect and return to disconnected. Exercise keyboard, error, missing and recovery states. |
| Boundaries | Deny unexpected fields and dynamic values at each layer, wrong window, wrong profile, mixed modes, invalid launch pins and stale operations. Test that selecting a method cannot change global detection or enable chat execution, browser control, authenticated onboarding or credentials. |
| Cancellation | Deterministically hold an attempt pending, cancel and await confirmation. Release the delayed completion and show no subsequent write. Exercise duplicate completion, cancel-after-commit, switching provider, closing Settings and a new mount while responses are pending. |
| Recovery | Reload before and after completion. Kill only the owned sidecar before persistence, during partial publication and after commit before reply. Verify previous or next complete state, isolation, no automatic replay and a usable fresh read. Test exhausted restart allowance and app quit while pending. |
| No external effects | Instrument disallowed provider, credential-store, network, opener and child-process entry points with fail-on-call doubles in tests. In the private package verify the offline process policy, normal launch restrictions and an independently observed operation trace. Confirm instrumentation detects deliberate harmless violations in isolated doubles. Never attempt a real login or use a real secret. |
| Cleanup | Verify quiescence, shutdown, no owned PTYs, workers, pending attempts, listeners, open descriptors, comparison leases, temporary profiles, staging copies or private builds. Recheck source profile, repository and launch identities. Preserve unrelated processes and data. |

Keep fixture contents, requests, raw errors, challenge values, file paths, identifiers and agent output out of logs and public artifacts. Validate only sanitized fixed evidence. Run `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-offline-agents-smoke.test.ts`, `node scripts/tauri-dev-shell-offline-agents-smoke.mjs` and `npm run tauri:dev:settings:smoke`. Stop on any possible credential, provider or cross-session access. Disable unsafe ordinary exposure before handoff.

### Task 7 — Require independent proof before scoring Agents

1. Preserve Electron's existing inspection of the two enabled Claude cards at `W/electron.mjs:338–342`. It does not authenticate either provider. Split only Agents from the blanket refusal at `R/workflow_comparison.js:856–880`. Keep the original restrictions for Environment and Integrations. For a genuinely restricted shell retain `preferences-only` only with the original visible preferences and restriction evidence. A partial, hidden or failed simulator cannot take this fallback.
2. At clean index 12, before Environment, exercise the real Settings UI. Check the simulation label and no secret-entry controls in the connection area. Start Claude CLI, cancel, confirm unchanged state via refresh, then complete a fresh attempt. Select the key card, apply the fixed sample, refresh and verify the key is current. Switch to Codex and demonstrate independent selection and configuration. Return to Claude, remove the key, verify CLI recovery, disconnect and verify both providers finish clean after removing the Codex sample. Include a Codex CLI connect and disconnect. Confirm each selected card and visible status. Keep Settings open for the next step. Preserve the 17 clean plus three changed observations and no Agents action in the changed fixture.
3. Correlate the ordered visible steps with native broker observations and independent Node commits. Require a fourth one-use receipt for Agents bound to the private challenge, launch, clean fixture, document/feed, generation, operation sequence, provider, actual revisions and final state. Retain the original verified trace through later expected reloads without granting authority to a new document. Verify the pinned committed records independently while quiescent before acknowledgement, like `W/tauri.mjs:548–647,755–779`. Require exact expected transitions and revision deltas, including no commit on cancellation. Final disconnected state alone is insufficient. No renderer success flag, scripted return code or copied receipt may substitute.
4. Preserve deadlines (60-second worker response and 120-second pair), command caps, no paired sidecar restarts, existing event counts before theme `(0,0)`, after theme `(1,1)` and after membership `(1,5)`, and chat, location and registration proofs. Keep crash testing in Task 6. Preserve private smoke splice points including `let count = if token.fixture`, `let expected = usize::from(saved);`, `token.send("result", Some(&records))?;` and the adjacent snapshot and `prepareWorkspaceReview` calls.
5. Admit `cli-and-key` in the Tauri receiver only for the exact Agents result with complete evidence. Keep it in `protectedGrants`. Distinguish allowing a reviewed expectation from verifying a result. Bind the exact immutable clean array, original peer batches, current baseline identity or candidate mode and publication rows. Release the grant only after overlap, offline execution, both shutdowns, seals, cleanup and provenance checks pass. Consume once at every handoff, including rejected attempts. Address the current validation-before-consumption order in `compare` and `reportRows`. Keep every other restriction, including denial of `editable` and `managed`.
6. Reject forged, missing, duplicate or extra receipts, wrong challenge, cloned arrays, wrong provider, skipped or reordered steps, hidden cards, status-only changes, stale writes, changed fixture, wrong peer, replay, interrupted publication and uncertain cleanup. Unsafe or unverified claims must exit 2 in normal, strict and candidate modes. A measured functional regression exits 1. Adapt the GitHub corruption runner and test to consume four raw proofs and reject all four unpaired protected outcomes, preserving the sole PR regression. No private smoke may mint a paired grant.
7. Run `node scripts/vitest-electron.mjs run scripts/tauri-route-inventory.test.ts scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts scripts/tauri-dev-shell-*-smoke.test.ts`, `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --features workflow-comparison` and the five private smoke runners below. With the original catalog and approved expectations run `npm run tauri:compare`. Require **exit 1 solely for the verified Agents improvement**, 16 unchanged matches, three gaps and zero regressions or failures. Inspect every row. Otherwise withhold promotion and preserve the reference.

### Task 8 — Review the single change and reproduce it

- Only after Task 7 update the Agents action, default scope, relevant frozen dependencies for Electron and limitations in `W/scenarios.mjs:89–94`. Distinguish Electron inspection, Tauri's private simulator and the separate Tauri 17 real sign-in in the report and runbook. Keep private names out of the shared route catalog. Update local agreements, usage instructions and route backlog. Document unchanged inventory, deferred Browser, offline recovery and exclusions.
- Freeze measured inputs. Run `npm run tauri:compare -- --candidate` twice in fresh sessions. Require exit 0 and byte-identical sanitized JSON and Markdown, equal provenance, catalog and inventory hashes and exactly the requested one-cell difference against the archive. Compare all 20 ordered observations explicitly because candidate labels do not establish equivalence. Keep both report hashes.
- Independent technical review must pass on the actual evidence, isolation, hostile cases, grant consumption and exact delta before manually proposing changes to **only** `catalogDigest` and the Tauri `clean.agents` value in `W/baseline.json`. No automatic promotion or archive edits. Run the gate and ordinary walkthrough. Reproduce affected proofs and both candidates again after any measured source change.
- Have an independent verifier reconstruct hashes, rebuild on native arm64, check architectures, run the pure replay and negative cases, repeat the packaged lifecycle and strict comparison, inspect both candidates, verify cleanup and produce `/verify` evidence. Record tool versions, warnings, failures, skips, reruns, exclusions, rollback and exact proposed baseline SHA-256 in the report. Require two explicit named human decisions before closure, one for the Tauri 42 disposable security boundary and one for that exact digest. Record both in the report and runbook. No earlier approval transfers.

## Execution Strategy

- **Task shape** — High complexity across renderer, private IPC, sidecar state, recovery and evidence integrity.
- **Pattern** — Evaluator-optimizer with parallel module owners, independent tests, mandatory technical review and independent verification.
- **Agents and ownership** — The lead owns Task 1, wire agreement, launcher and marker, integration, private smoke drivers, JS comparison coordinator, inventory, docs and baseline handling. One Node coder owns the state modules, sidecar and marker reader. A native coder owns Rust validation, broker, supervision and feature-only Rust evidence. A renderer coder owns transport, reusable policy, Settings UI and the visible JS driver. A parity coder owns the verification-only crate and replay runner. An independent test-author owns test files, agrees inline Rust test ownership before edits and records failing tests first. A code-review agent inspects the heightened-scrutiny paths and comparison delta. A separate verifier challenges completion.
- **Orchestration** — Prefer a team when available and enabled, otherwise parallel subagents. Complete Task 1 and agree Task 2's exact DTOs and lifecycle first. Split Tasks 3–4 by ownership. Start Task 5 after the policy stabilizes. Integrate before Task 6, protect the comparison in Task 7, then review Task 8. Serialize staging, builds, native sessions and gates except the intended paired peers.
- **Rationale** — The UI and paired driver cannot establish their own authority. Keep the reviewers independent from the authors of the simulated results and scoring code.

## Execution Bounds

- Budget 30 minutes or 40 tool calls per pass, whichever comes first. Checkpoint findings, active owned resources, next command and unresolved decisions in the report.
- Stop after ten minutes without a verified finding or two failed attempts at the same required dependency. Record the blocker, clean up owned resources and leave the affected proof pending. Never substitute mocked results for missing native evidence.
- Use an unlocked native Apple silicon Mac, local caches, rebuilt Electron bindings and disposable data only. Monitor free space, reuse verified caches and remove only owned temporary outputs after shutdown. No authenticated fixture launch, live profile, system permission change, network-dependent provider action or publishing.

## Validation Gate

From the repository root after the old-catalog challenge, candidate pair and technical review, run on the proposed baseline. Keep staging and private proofs serial.

```bash
set -e
export CARGO_NET_OFFLINE=true
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
trap 'npm run tauri:dev:stage' EXIT
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
node scripts/tauri-route-inventory.mjs --check
node scripts/vitest-electron.mjs run src/main/tauri/devShellOfflineAgents.test.ts src/main/tauri/devShellOfflineAgentStore.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellSettings.test.ts src/main/tauri/devShellAgentRuntime.test.ts src/main/tauri/devShellWorkspaceReview.test.ts
node scripts/vitest-electron.mjs run src/main/browser/service.test.ts src/main/browser/privacy.test.ts src/main/harness/claude-code.test.ts src/main/harness/codex.test.ts src/main/harness/turnPreparation.test.ts src/main/settings/index.test.ts
node scripts/vitest-electron.mjs run src/renderer/features/settings/agentConnectionPolicy.test.ts src/renderer/features/settings/OfflineAgentConnection.test.tsx src/renderer/features/settings/SettingsPanel.test.tsx src/renderer/features/settings/modelPreferences.test.ts src/renderer/app/AppLayout.test.tsx src/renderer/app/AppLayout.nav.test.tsx spikes/tauri-dev-shell/src/transport.test.ts
node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts scripts/tauri-dev-shell-stage.test.ts scripts/tauri-dev-shell-agent-launcher.test.ts scripts/tauri-dev-shell-offline-agents-*.test.ts scripts/tauri-dev-shell-*-smoke.test.ts scripts/tauri-route-inventory.test.ts scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts
cargo fmt --manifest-path "$manifest" --check
cargo test --locked --offline --manifest-path "$manifest"
cargo test --locked --offline --manifest-path "$manifest" --features workflow-comparison
cargo clippy --locked --offline --manifest-path "$manifest" --all-targets --features workflow-comparison -- -D warnings
npm run tauri:dev:stage
node scripts/tauri-dev-shell-offline-agents-parity.mjs
node scripts/tauri-dev-shell-ordinary-registration-parity.mjs
node scripts/tauri-dev-shell-project-folder-parity.mjs
node scripts/tauri-dev-shell-ordinary-chat-parity.mjs
node scripts/tauri-dev-shell-github-picker-parity.mjs
node scripts/tauri-dev-shell-analytics-parity.mjs
npm run tauri:dev:git-workbench:parity
node scripts/tauri-dev-shell-offline-agents-smoke.mjs
node scripts/tauri-dev-shell-ordinary-registration-smoke.mjs
node scripts/tauri-dev-shell-project-folder-smoke.mjs
node scripts/tauri-dev-shell-ordinary-chat-smoke.mjs
node scripts/tauri-dev-shell-offline-github-smoke.mjs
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

Both final comparisons must exit 0 with 17 matches, three known gaps, no regressions or failures, simultaneous offline peers, zero paired restarts and verified cleanup. Strict mode retains the existing Git proof. The Agents replay is separate. Recheck the Tauri 40 archive and original permissions, CSP and inventory hashes.

**Ordinary walkthrough.** Run unflagged `npm run tauri:dev` separately. Open User → Agents, inspect the offline warning, switch Claude Code and Codex, cancel and complete CLI setup, apply and remove the sample key, refresh, exercise missing and error scenarios and recover. Check keyboard selection, closing and reopening, reload with a committed method, reload with a pending attempt, and fresh reset after quit. Check Cursor, preferences, Models, appearance and absence of both browser capabilities. Verify simulated chat, terminal, Files, Changes, Usage, Metrics, GitHub pickers, registration and both workspace locations still work within their original scope. Record any skips and obtain a human walkthrough for inaccessible steps. Never use an actual account.

**Rollback.** Close owned sessions, revert only Tauri 42 changes to the post-merge working state including UI, launcher, supervisor, sidecar, proof code, catalog and expectations together. Preserve the merged Electron preference and the existing Tauri 40 archive. Restage, confirm ordinary preferences-only behavior, unchanged Tauri 17 denial tests and both comparison modes at 16 matches and four gaps. No live database migration or account repair.

## Acceptance Criteria

- [ ] Both providers support real method selection in the normal disposable UI. Simulation is explicit. Missing, error, cancel, reconnect, key removal, reload, restart and clean launch behavior are demonstrated.
- [ ] No actual credential, editable secret input, live status, provider execution, Keychain, network, external browser or expanded permission. Cross-session substitution, stale operations and replay are rejected. Shutdown leaves no owned residue.
- [ ] Electron, frozen contracts, models, preferences, existing fixture modes, Tauri 17 isolation, post-merge browser restrictions and all unrelated workflow outcomes remain intact.
- [ ] Independent tests, Rust Anything parity and fault detection, packaged native arm64 checks and an ordinary walkthrough pass. No skipped proof is counted as success.
- [ ] Only `clean.agents` changes with independent one-use proof, two identical candidates, 17 matches and three gaps in both final modes. Otherwise retain the gap and withhold promotion.
- [ ] All blocking gates, independent review, native verification and `/verify` pass. Record named security and exact baseline decisions separately. **Browser remains deferred. Production Tauri remains NO-GO.**
