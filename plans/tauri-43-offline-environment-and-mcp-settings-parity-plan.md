# Plan: Tauri 43 — Offline Environment and MCP Settings Parity

## Ticket / Feature

Let users edit synthetic environment variables and inert MCP server definitions in **Settings → User → Environment** in ordinary Apple silicon `npm run tauri:dev`. Prove that the editor saves and recovers changes without making any configuration available for execution.

**Planning only. Production Tauri remains NO-GO. Tauri 41 Browser stays deferred.** Electron remains authoritative for live work. No production root `src-tauri`, release work or live profile access.

| Decision | Tauri 43 boundary |
| --- | --- |
| Experience | Show **Offline configuration simulation** throughout, with an explanation that samples are discarded on quit and never run. Support both editors, ordered arguments, per-server variables, masked values, explicit reveal, validation, Save, Cancel, Refresh, confirmed Reset and recovery. |
| Data | A small fixed catalog of sample IDs. No text entry, pasted configuration, free-form names, commands, paths, URLs, credentials, real environment variables or inherited defaults. A new launch starts empty. |
| Authority | Node owns a private launch-scoped snapshot. Rust checks ownership, requests, transitions and evidence. The renderer owns drafts and reveal state. No changes to SQLite, live Settings, public IPC, permissions or shared types. |
| Measurement | Change only Tauri `clean.environment` from `restricted` to `editable`. Preserve all 20 Electron and 19 other Tauri observations. Target 18 matches and two gaps, `clean.toolbar` and `clean.integrations`, with zero regressions and zero failures. |
| Stop rule | Keep the approved baseline if functionality, isolation, recovery or evidence fails. Retain the genuine restriction when the feature is unavailable. Report broken controls or unsafe access as failures. Never manufacture a passing row. |

## Affected Files

Line numbers refer to the working tree, including uncommitted migration files. S = `spikes/tauri-dev-shell`, R = `spikes/tauri-dev-shell/src-tauri/src`, N = `src/main/tauri`, U = `src/renderer`, F = `src/renderer/features/settings`, W = `scripts/tauri-workflow`.

### Read before implementing

- Root `AGENTS.md`, `.claude/rules/{security,architecture,conventions}.md` (the referenced `.Codex/rules` is absent), `S/AGENTS.md:8–40,273–304,358–407` and `U/app/AGENTS.md:93–111`. Require named review of private IPC, Settings isolation, file ownership, process boundaries, packaging and comparison authority.
- [Migration architecture and Task 6](tauri-migration-plan.md#task-6--generate-bounded-child-plans-and-keep-dual-runtime-gates-green), [route backlog](../docs/tauri-route-parity.md#remaining-development-work), [inventory](../reports/tauri-route-inventory.md), [comparison runbook](../docs/tauri-workflow-comparison.md) and [approved reference](../scripts/tauri-workflow/baseline.json). Keep the roadmap's production tasks closed.
- [15 Settings](../reports/tauri-15-disposable-settings-parity-implementation-report.md), [16 behavior](../reports/tauri-16-disposable-settings-behavior-implementation-report.md) and [17 isolated sign-in](../reports/tauri-17-disposable-agent-sign-in-implementation-report.md). Use 15–16 implementation evidence without inferring their pending human reviews. Do not launch 17.
- Preserve [34 paired runs](../reports/tauri-34-automated-electron-versus-tauri-workflow-comparison-and-regression-reporting-implementation-report.md), [35 Files and Changes](../reports/tauri-35-files-and-git-changes-parity-implementation-report.md), [36 analytics](../reports/tauri-36-offline-usage-and-workspace-metrics-parity-implementation-report.md), [37 pickers](../reports/tauri-37-offline-github-status-and-pr-issue-picker-parity-implementation-report.md), [38 chat](../reports/tauri-38-offline-chat-composer-and-message-streaming-parity-implementation-report.md), [39 location](../reports/tauri-39-offline-project-folder-workspace-parity-implementation-report.md), [40 registration](../reports/tauri-40-offline-project-registration-parity-implementation-report.md), [41 deferral](../reports/tauri-41-offline-browser-and-toolbar-parity-implementation-report.md) and [42 Agents and named decisions](../reports/tauri-42-offline-agents-settings-and-connection-method-parity-implementation-report.md#human-security-and-baseline-decisions).
- Electron authority — `F/useSettings.ts:65–138`, `src/shared/settings.ts:180–185,214–220`, `src/shared/ipc.ts:442–463`, `src/main/ipc/register.ts:4669–4706`, `src/preload/index.ts:75–107`, `U/ipc/index.ts:56–100`, `src/main/settings/schema.ts:56–62,419–427`, `write.ts:278–312` and `provenance.test.ts:65–90` in that Settings directory. The schema accepts arbitrary strings. Never use schema acceptance as authorization.
- Execution sinks — `src/main/ipc/register.ts:1625–1651,2011–2020,2096–2120` supplies environment to setup, PTY and runs. `src/main/harness/turnPreparation.ts:148–150,275–283` consumes MCP. `N/devShellSettings.ts:71–101,528–545,946–968` layers User into Projects. Keep those paths untouched. Preserve `R/settings_boundary.rs:285–339,390–397,855` and `N/devShellSettings.test.ts:684–710,778–821` denial and empty effective values.
- Mirror `U/ipc/offlineAgents.ts:1–79`, `F/OfflineAgentConnection.tsx:58–78,115–239`, `N/devShellOfflineAgents.ts:19–86,157–end`, `N/devShellOfflineAgentStore.ts:79–end` and `R/offline_agents.rs:17–103,225–369,405–530`. Reuse the design without changing signed-off Agents logic or combining leases.
- Protect every Tauri 33 source listed in `scripts/tauri-dev-shell-git-staging-parity.mjs:114–147`, especially `U/ipc/transport.ts`, `U/ipc/index.ts`, `src/main/ipc/register.ts` and the lockfile. Check Tauri 42 runtime and validator pins in `scripts/tauri-dev-shell-offline-agents-parity.mjs:20–40,134–161`. Preserve all earlier replay sources, pinned tools and expected results. Never repin an old proof to pass this phase.

### Modify

- Launcher — `scripts/tauri-dev-shell.mjs:44–45,1525–1540,2940–2956,3189`, `scripts/tauri-dev-shell-workspace-review.mjs:350–424` and `scripts/tauri-dev-shell.test.ts:2154–2188`. Add distinct fixed slots and pins. Update hand-seeded ordinary fixtures in `N/devShellWorkspaceReview.test.ts:82` and `N/devShellProjectFolder.test.ts:91`.
- Node — `N/devShellWorkspaceReview.ts:50–58,107–156` and `N/devShellSidecar.ts:127,1041,1669–1708,1808,1843–1860,2569–2591` plus `N/devShellSidecar.test.ts:13–60`. Add private admission, framed replies, document retirement and disposal.
- Native — `R/lib.rs:16`, `R/broker.rs:26,162–180`, `R/supervisor.rs:467–530,1060–1172,3142,6047–6065`. Keep `R/lib.rs:106–113` testing the original restriction in the separate Settings smoke.
- UI — `S/src/transport.ts:116,778–803,1189,1308,1611–1674`, `S/src/transport.test.ts:3285–3549`, `F/SettingsPanel.tsx:62–73,909–925,2451–2459`, `F/RunScriptEditor.tsx:30–38,103–135,248–338,342–423,492–716` and `F/SettingsPanel.test.tsx:985–1020,2624–2855`. Preserve real editors and exclusive fixture fallbacks.
- Comparison — `R/workflow_comparison.js:856–1011`, `R/workflow_comparison.rs:133–149,342–369,703–774,820–850,956–1063`, `W/tauri.mjs:61–100,129–273,417–475,694–750,805–832`, `scripts/tauri-workflow-compare.mjs:45–108,193–228,337–363,504–520`, `W/observations.mjs:25–46,109–153,205–255`, `W/report.mjs:166–201` and `scripts/tauri-dev-shell-offline-github-smoke.mjs:22–99,311–319`. Preserve `W/electron.mjs:338–351`.
- Tests — `W/tauri.test.ts:233–315,530–601`, `W/observations.test.ts:51–173,302–311,571–588`, `W/report.test.ts:69–133,237–end`, `scripts/tauri-workflow-compare.test.ts:211–end`, `scripts/tauri-dev-shell-offline-github-smoke.test.ts:32–79` and runner discovery in `vitest.config.ts:44–96`.
- Guidance — `S/README.md:385–405`, `S/AGENTS.md:273–290,388–407`, `U/app/AGENTS.md:102–106`, `docs/tauri-route-parity.md:105–115,300–319` and `docs/tauri-workflow-comparison.md:175–203`. Keep historical references pointing at the approved bytes. Defer `W/scenarios.mjs:95–101` and `W/baseline.json:3,70–74` until Task 8.

### Create

- `W/baseline-tauri-42.json` as an exact archive during implementation. `reports/tauri-43-offline-environment-and-mcp-settings-parity-implementation-report.md` for checkpoint, validation, rollback and review evidence.
- `U/ipc/offlineEnvironment.ts`, `F/environmentPolicy.ts`, `F/OfflineEnvironmentEditor.tsx`, `N/devShellOfflineEnvironment.ts`, `N/devShellOfflineEnvironmentStore.ts`, `R/offline_environment.rs` and independent adjacent tests. Use `src/test/tauriOfflineEnvironment.ts` for synthetic profiles following `src/test/tauriOfflineAgents.ts:1–50`.
- `S/offline-environment-rs/` for verification only, `scripts/tauri-dev-shell-offline-environment-{parity,smoke}.mjs` and matching `.test.ts` suites, `W/environment-storage.mjs` for independent inspection and `W/environment-recovery.{js,rs}` for the throwaway package. No test helpers in the ordinary app.

## Ordered Tasks

### Task 1 — Reproduce the approved start and capture failures

1. Record HEAD, local changes including untracked files, tools, native architecture, cache, space and desktop readiness. Recompute sorted tracked plus untracked source using the coordinator at lines 193–228 before adding files to measured paths. At planning HEAD was `2c869481c8a94b62d67d76afd0d58deff752a92e`, 132 modified and 563 individual untracked files. Preserve unrelated work. Investigate any drift before attributing changes.
2. Run `node scripts/tauri-route-inventory.mjs --check`, `npm run tauri:dev:stage` and `npm run tauri:compare`. Require all 20 ordered observations, 17 matches, three gaps, no failures, offline overlap and cleanup. Archive the verified baseline with an exclusive create if absent, otherwise require equality. Run `cmp scripts/tauri-workflow/baseline{,-tauri-42}.json`. Record the new source digest because the archive counts as an input.
3. Independent test-author first records ordinary editor absence, an invalid duplicate case, a stale mutation and a positive claim lacking proof. Keep prior negative tests. Run `node scripts/vitest-electron.mjs run src/renderer/features/settings/SettingsPanel.test.tsx src/main/settings/provenance.test.ts src/main/tauri/devShellSettings.test.ts scripts/tauri-workflow/observations.test.ts`.

| Planning checkpoint | SHA-256 |
| --- | --- |
| Measured source before archive, 1,211 inputs | `df74e5a6fadc94e20945780ff8ad8946c60312e5d82605ddce8e6dd6475d2c07` |
| Approved Tauri 42 baseline | `a718191e4bfd7990d8e45dd18d5c77ef2c21e7c3f0c34e7ef67b9423f8a5da95` |
| Serialized scenario catalog | `7451f12b0847b1c0d87bfc9e872eb983a4f8b1d9616735d5046a0545cf07ae22` |
| Route inventory | `d5a8c30a648cacb377a8e1f1530f46b2f8ada26af9860c5df05631aa44f9f2a8` |
| Main capability | `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` |
| Native configuration | `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b` |

### Task 2 — Agree the closed editor contract and isolate the launch

- Admit the existing ordinary native synthetic launch and its paired equivalent only. Use the existing launcher decision and workspace review marker. No new switch. User scope is independent of project and checkout state. No new Project, registered project or workspace rights. Deny imported, sign-in, authenticated GitHub, registration-only, runs, chat, Git, Knowledge and all other exclusive fixtures, including direct calls and mixed hints.
- Create two empty fixed files `.tauri-environment-a` and `.tauri-environment-b` exclusively at mode 0600 under the owned 0700 runtime profile. Bind version, parent and both distinct device/inode identities in a separate marker field within the existing 16 KiB cap. Bind records to the original authenticated launch digest. Keep source and repository seals unchanged. Keep Electron's independent seed unchanged. The changed Tauri fixture performs no Environment actions.
- Add an optional typed extension of `RendererTransport` like Tauri 42, implemented only by the spike, over the existing invoke bridge using reserved `__harness:offlineEnvironment`. No generic fallback, global, event, public command, plugin or shared contract edit. Discovery controls presentation only. Revalidate ordinary scope, launch, main window, document feed, generation and pins at each trusted boundary.
- Freeze a finite catalog before splitting work. Proposed bounds are four dedicated sample names, three synthetic value IDs, two inert server choices, four ordered arguments per server and four env rows per collection. Use small enumerated selectors for names, values, server templates and arguments. Allow an explicit blank draft choice where Electron permits it. Represent an inert server by an ID with no command field. Derive display labels locally. Never resolve a binary. No map with caller-selected keys in the protocol. Do not store rendered strings.

| Private operation | Contract |
| --- | --- |
| Read / Refresh | Return only versioned, bounded canonical samples, revision and a new one-use lease. A fresh read retires pending work. Read is the only way to recover after losing ownership. |
| Prepare | Require current lease and expected revision. Accept one complete ordered env collection, one complete structured MCP collection, or an empty reset intent. Validate, normalize and retain one temporary proposal. Return a fresh bounded operation identity. No disk write. |
| Commit / Cancel | Consume a matching prepared operation once. Commit replaces only the chosen collection, preserving the sibling, or atomically clears both on confirmed Reset. Cancel discards the proposal. Rotate the lease. No arbitrary patch paths or optimistic success. |

Snapshot plain own data before awaiting. Reject getters, serialization hooks, sparse or extra array properties, unknown keys, unexpected strings, unsafe numbers, aliases outside the catalog, invalid combinations, excessive depth, repeated nested keys and oversized frames. Check before serialization, in Rust and Node, then on both return paths. Use fixed error codes only. Define exact byte caps from the largest valid fixture plus framing before coding, test both edges and keep global limits unchanged.

Validate with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts src/main/tauri/devShellWorkspaceReview.test.ts src/main/tauri/devShellProjectFolder.test.ts spikes/tauri-dev-shell/src/transport.test.ts` and `node scripts/tauri-route-inventory.mjs --check`. Keep 64/214 commands, 7/24 events, 6/11 streams and 172 unavailable routes.

### Task 3 — Implement sidecar persistence, native admission and recovery

- Use the Tauri 42 store and ledger pattern. Start empty at revision zero. Serialize operations per launch. Require bounded monotonic revisions, short deadlines, owner-bound tokens generated by trusted code and a single in-flight proposal. Block double submit, parallel replacements, stale or cross-profile leases, ABA reuse, exhaustion and mutations attempting to restart a dead sidecar. Reject no-op saves. The native supervisor independently validates each transition and retains the last acknowledged revision and contents across retirement.
- Keep separate state from Agents and ordinary preferences. Validate parent, path, descriptor, UID, permissions, link count, size and identities before reading and around each write. Reject symlinks including ancestors, hard links, overlaps with other slots, swaps, off-root paths and foreign/tampered records. Use canonical versioned, launch-bound bytes with checksum, exact shape, revision parity and consecutive complete records.
- Invalidate and sync the inactive slot, write the staged body, truncate, sync, read back, then recheck owner, expected revision, deadline and pins immediately before single-byte publication. Sync and verify before acknowledging. A staged write cannot supersede a committed slot. Reject corrupt committed bytes, rollback below acknowledged state and revision substitution. Fail closed on ambiguity. No silent reset or automatic mutation retry.
- Let one valid cancellation bypass saturated read permits. Capture its target before waiting. Retire on feed replacement, timeout, panel exit, shutdown or sidecar loss. An accepted pre-publication cancellation cannot commit. A race after publication requires a fresh read and honest committed status. Clear drafts and ignore late replies. Do not promise reversal of an already committed save.
- Keep configuration absent from `process.env`, launch options, real settings files, SQLite, provenance, Settings events, preferences, project views, telemetry, logs, CLI arguments, scripts, Git, PTY, agents, workers and MCP services. No calls to providers, network, Keychain, browser, shell or MCP loaders. No migration. Use independent fail-on-call doubles and check captured child options against harmless sentinels, including when exercising normal terminal and chat.
- Validate with `node scripts/vitest-electron.mjs run src/main/tauri/devShellOfflineEnvironment*.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellSettings.test.ts` and `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml offline_environment`.

### Task 4 — Share Electron's editing logic without enabling execution

Use a discriminated simulation branch in the existing `RunScriptEditor`. Share section layout, row controls, accessible labels, list operations and pure normalization helpers used by Electron. Keep the existing Electron props, fields and callbacks intact. The simulation branch receives only the private editor model. It cannot receive `effective`, `updateSetting` or an arbitrary key-path writer. Never mount Scripts, run mode, the real command editor or the Playwright preset, which supplies `npx` at lines 349–355. Never hide live inputs behind CSS.

| Behavior | Required handling and tests |
| --- | --- |
| Top-level env | Extract the actual lines 263–268 serializer. Skip blank keys, preserve order and let the last duplicate value win. Flag collisions and preview the result before saving. Do not silently adopt the stricter MCP rule. Save the complete map represented as canonical ordered pairs. |
| MCP | Use the actual draft and serialization helpers at lines 357–423. Keep server order, argument boundaries, repeated arguments and optional empty-string argument elements. Omit absent or zero-length args and empty env on projection. Skip empty keys. Block duplicate nonempty env names **within a server**, leave the draft visible for correction and write nothing to either collection. The same name in another server is valid. Do not invent an Electron uniqueness rule for server names. |
| Inert projection | Factor command-independent helpers used by both paths. Keep Electron command handling entirely on its existing path. A test-only adapter can compare safe sample IDs with the equivalent typed reference shape. Never send a command or full effective configuration to the simulator. Treat the finite catalog as a separate restriction from Electron schema validation. |
| Masking | Preserve Electron's plain top-level fields and explicit MCP reveal. In Tauri mask both types by default. Use neutral option labels, explicit per-row Reveal / Hide and stable row identity. Clear reveals on changes, deletion, reordering, refresh even with identical data, reset, error, scope change, close, reload and restart. Check accessible names, titles and hidden controls for accidental disclosure. |
| Editing and recovery | Add, change and remove rows in both editors, including nested args and env. Keep drafts local until Save. Use one dirty collection at a time with an explicit discard choice. Disable conflicting controls while loading or saving. Support keyboard interaction, visible pending state, Cancel before confirmation, Refresh, Retry and confirmed Reset. Mark success only on validated committed readback. Keep invalid drafts editable. Discard uncertain state and require a fresh read after transport loss. |

Gate the simulation in `SettingsPanel` on User scope, ordinary disposable review and the typed method, rejecting conflicting modes as in `canSimulateAgents`. Keep the exact unavailable note elsewhere. Preserve the Electron, Agents and Integrations branches. Label both editors and all feedback **Offline configuration simulation**. Never offer a live connection or execution control. Avoid copying values to the clipboard or persisting them in the WebView.

Run `npm run tauri:dev:typecheck` and `node scripts/vitest-electron.mjs run src/renderer/features/settings/environmentPolicy.test.ts src/renderer/features/settings/OfflineEnvironmentEditor.test.tsx src/renderer/features/settings/SettingsPanel.test.tsx src/renderer/features/settings/OfflineAgentConnection.test.tsx spikes/tauri-dev-shell/src/transport.test.ts`. Include StrictMode remounts, rapid tab changes, unexpected replies, duplicate clicks, focus and shifted-row masking. Assert zero ordinary Settings mutations by the simulation.

### Task 5 — Differentially verify pure decisions with Rust Anything

- Mirror `scripts/tauri-dev-shell-offline-agents-parity.mjs:89–161,185–327` and `S/offline-agents-rs/`. Run offline in owned scratch with pinned Rust Anything, staged arm64 Node, locked dependencies and fixed seed 43. Use the actual extracted Electron functions invoked by the real editor and actual TypeScript sidecar policy. Exercise the real schema on inert reference data separately if it cannot be loaded in the pure adapter. Never replace the oracle with a second hand-written TypeScript model.
- Compare the Rust validator and independent Rust projections against those decisions. Cover valid and invalid selectors, blank keys, duplicate ordering and scope, optional field omission, argument boundaries and order, both masks and reveal resets, whole-value sibling preservation, revision transitions and reset. Distinguish deliberate Tauri restrictions from shared Electron semantics. Keep any verification-only port, generated bridge and recordings outside packaged resources.
- Pin source inputs, adapters, any byte-checked extracts, toolchain, corpus, lockfile, recording and metadata before the gate. Require repeatable record, build, diff and gate runs with zero unexplained differences, fresh, perturbed, held-out and independently expected cases, plus invalid inputs. Deliberately perturb each decision family in scratch and require detection. Reject drift, missing coverage and unavailable tooling. Record only counts and digests. This does not prove UI, I/O or isolation.
- Run `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-offline-environment-parity.test.ts`, `node scripts/tauri-dev-shell-offline-environment-parity.mjs` and `node scripts/tauri-dev-shell-offline-agents-parity.mjs`. Replay previous suites in the full gate. Preserve the strict Git comparison unchanged.

### Task 6 — Exercise native failure windows and isolation

Mirror the throwaway package at `scripts/tauri-dev-shell-offline-agents-smoke.mjs:27–178`, `W/agents-recovery.{js,rs}` and independent slot reader at `W/agent-storage.mjs:33–79`. Build from sealed working inputs on native macOS arm64. Inspect app, staged Node and all native modules with `lipo -archs`. Keep crash hooks, delays, keyboard automation and storage inspection in the private copy. No ordinary debug route or general injection mechanism.

| Exercise | Evidence required |
| --- | --- |
| Visible editing | Use the real WebView and both Add controls, edit and remove rows, add multiple args and nested values, reveal and remask, correct a duplicate, refresh, cancel, save and reset. Check UI against both pinned files independently. Test keyboard focus and activation. |
| Ownership | Two independent disposable sessions. Cross their leases, markers and slot bytes. Test replacement paths, hard links, corrupt and oversized slots, forged actions and unsolicited responses. Confirm isolation across sessions and project views. |
| Races | Double Save, competing revisions, cancel under saturated reads, late replies following section change, reload while dirty and during an outstanding save, stale feed and expired lease. Verify exact writes, zero automatic replay and fresh-read recovery. |
| Process loss | Kill only the owned sidecar before staging, mid-body, after staged sync before publication, and after publication before acknowledgement. Cover first write, alternating replacement and reset. Read the last complete snapshot or the published successor as appropriate, never a mixture. Recheck after a second read. Prove ordinary restart, restart exhaustion, acknowledged-state rollback rejection and shutdown during a pending operation. |
| No execution or leakage | With fixed harmless invalid samples, test extra fields, arbitrary strings, credential-shaped input, shell syntax, paths, URLs, host variable names and prototype keys at every boundary. Verify no inherited values in either direction, no MCP startup, process spawning from edits, network, external tools, real file writes or provider calls. Compare effective User and Project snapshots and launch envelopes before and after edits. Prove the observers detect a harmless deliberate fault in doubles. Keep values, selectors, tokens, paths, raw errors and identifiers out of console output, markers and public reports. |
| Teardown | Verify both profiles, control files, temporary builds, helpers, processes, PTYs, timers, listeners, descriptors and leases are gone. Preserve original source seals, caches and unrelated sessions. Stop on uncertain ownership. Never remove anything by name alone. |

Run `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-offline-environment-smoke.test.ts`, `node scripts/tauri-dev-shell-offline-environment-smoke.mjs` and `npm run tauri:dev:settings:smoke`. The latter remains restricted by the original launcher exclusions. Require the private suite again on final measured sources. Never transfer its authority into a paired comparison.

### Task 7 — Earn a separate, single-use Environment comparison grant

1. Leave Electron's check at `W/electron.mjs:343–346` unchanged. It checks two enabled buttons inside `run-script-editor`. It does not save configuration. Split only Environment from `R/workflow_comparison.js:995–1006`. Preserve the exact Integrations restriction. Require the original unavailable note and absence of controls for `restricted`. Hidden, duplicate, placeholder, disabled or partially working editors cannot earn credit. Never treat a settled failure as an intentional restriction.
2. At clean index 13 after Agents, drive the actual visible controls. Verify the label, both enabled Add buttons, no text, command, preset or execution inputs, and the ordered trace below. Wait for settled transitions and verify the rendered values through fixed choices and reveal actions. No direct storage edits or bridge shortcuts. Leave Settings ready for Integrations. Keep 17 clean and three changed observations.

| Revision after step | Required visible interaction and independent effect |
| --- | --- |
| 0 | Read empty, prepare an env sample, Cancel and Refresh. No publication. |
| 1 | Add a variable and save. Refresh, reveal the expected sample and hide it. |
| 2 | Change the value, save and verify remasking. Confirm the sibling collection stays empty. |
| 2 | Add a server with ordered arguments and a repeated nonempty nested key. Verify an inline error, no serialization or commit, and a correctable draft. |
| 3 | Correct the duplicate, save, refresh, verify argument order and reveal one nested sample only. Verify the env variable survived. |
| 4 | Edit the server choice, change an argument and remove a nested variable. Save, reopen Environment on the same document and verify the exact persisted projection with all values masked. |
| 5 | Remove the variable and save. Confirm the edited server survives a fresh read. |
| 6 | Remove the server and save. Verify an empty readback. Independently check that slot A contains revision 5 and B revision 6. Exercise nonempty Reset, sidecar loss and renderer reload in Task 6. |

3. Require a fifth domain-separated receipt, minted only by the private native comparison build. Bind the challenge, original launch marker, clean fixture, feed, generation, phase, ordered action/result trace, canonical before/after states and revisions. Correlate actual UI steps with broker-accepted Node replies. Check no writes for invalid edits or Cancel. Allow only identical adjacent mount reads where StrictMode requires them. Seal under the admission lock before later theme/chat reloads. Recheck the sealed evidence before releasing the result. Do not map a generic DOM success code directly to `editable`.
4. Use an independent reader to verify exact previous and final canonical slot bytes, identity, mode and integrity while quiescent before acknowledgement and again after process exit. Separate cleanup acknowledgement from successful verification. Failure at either point precludes a grant. Keep the current response deadline and 120-second pair deadline, including teardown. Preserve the Agents trace and storage checks, registration, location and chat proofs, theme counts (0,0) then (1,1), membership (1,5), overlap, frame limits and zero paired restarts. The private recovery suite must pass independently before promotion.
5. Admit the new outcome only for `clean.environment` with its exact receipt. Reject missing, surplus or malformed fields. Keep `editable` in `protectedGrants`. Distinguish reviewed expectation validation from runtime evidence. Bind the original immutable clean array, exact peer batches, baseline object or candidate mode and published rows. Consume proof on first attempt even when a binding, metadata or publication fails. Require verified offline overlap, both pairs closed, provenance, seals, strict checks when requested and cleanup before publication. Never pass raw receipts to the report. Keep `managed` denied.
6. Test positive coexistence with the four earlier grants and negatives for wrong row, stale feed, wrong launch, mismatched challenge, changed fixture, counterfeit UI, skipped steps, wrong counts, final-empty-only evidence, stale slot, extra receipt, replay, cloned rows, wrong peer, expired deadline, abort and second publication. Missing or unsafe evidence exits 2 in every mode. A verified functional regression exits 1. Update the offline GitHub corruption runner to consume all five raw receipts eagerly and still show only the intentional PR regression and five unpaired boundary failures, exit 2. Preserve private build splice anchors around the adjacent snapshot and `prepareWorkspaceReview`, `let count = if token.fixture`, `let expected = usize::from(saved);` and `token.send("result", Some(&records))?;`.
7. Run `node scripts/vitest-electron.mjs run scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts scripts/tauri-dev-shell-*-smoke.test.ts`, the comparison-feature Cargo tests and all six private packages below. Before changing the scenario or baseline, run `npm run tauri:compare` against the original Tauri 42 catalog. Require **exit 1 solely for the independently proved Environment improvement**, 17 unchanged matches, two remaining gaps, no regressions, no reference changes and no failures. Inspect all rows. Otherwise retain the gap and stop promotion.

### Task 8 — Reproduce the one-cell change and obtain separate decisions

- Only after the original-catalog challenge change the Environment action, scope and guidance at `W/scenarios.mjs:95–101`. Retain Electron's frozen dependencies. Explain the limited Electron observation and the synthetic Tauri behavior in the runbook and sanitized report. Keep private operations out of route counts. Update the agreements, spike README and backlog. Preserve the historical Tauri 42 approval and link to its immutable archive.
- Freeze measured inputs. Run `npm run tauri:compare -- --candidate` twice in fresh sessions. Require exit 0, identical sanitized JSON and Markdown bytes, matching provenance, catalog and inventory digests, overlap and cleanup. Compare all 20 ordered IDs and observations with the archived Tauri 42 bytes. Only Tauri `clean.environment` may differ. Record both artifact hashes. Candidate labels alone cannot establish equivalence.
- Independent technical review must pass on the editor, process isolation, ownership, replay, recovery and paired evidence before manually proposing changes to only `catalogDigest` and the Tauri value at zero-based index 13 in `W/baseline.json`. Never overwrite archives or auto-promote. Validate both final modes on the proposed bytes. Rerun affected proofs and both candidates after any measured change. Retain the approved reference if validation or approval is withheld.
- The independent verifier reconstructs hashes, rebuilds arm64 artifacts, challenges denials and receipt replay, reruns the new parity and recovery suites and the strict paired comparison, inspects both candidates and checks cleanup. Record versions, relevant warnings, failures, skips, reruns, outcomes, hashes and `/verify` evidence. Require two separately recorded named human decisions after technical verification, one for Tauri 43 disposable security and one for the exact proposed baseline SHA-256. No previous approval transfers. Record both decisions in the implementation report and runbook before closure.

## Execution Strategy

- **Task shape** — High complexity across private IPC, settings, process isolation, crash recovery and measurement integrity.
- **Pattern** — Evaluator-optimizer with independent module ownership, test author, technical review and verification.
- **Agents and ownership** — Lead owns reference capture, launcher, marker format, integration, private smoke drivers, comparison coordinator, W modules, docs and baseline handling. Node coder owns N files and private persistence. Native coder owns Rust admission, ledger, supervisor and native receipt. Renderer coder owns U, spike transport and the JS WebView probe. Parity coder owns verification-only crate and replay runner. Independent test-author owns test files, test discovery and failing cases, coordinating inline Rust tests before integration. Separate code-review and verifier agents challenge security, evidence and completion.
- **Orchestration** — Prefer team when enabled, otherwise parallel subagents. Agree Task 2 protocol and ownership before splitting Tasks 3–4. Begin Task 5 after policy extraction. Integrate before Tasks 6–8. Serialize staging, Cargo builds, private packages, native runs, independent verification and gates except the intended paired peers. Never edit the same files concurrently.
- **Rationale** — Editor and storage authors cannot independently establish their own parity or approve the security boundary.

## Execution Bounds

- Work budget of 30 minutes or 40 tool calls per pass, whichever comes first. Checkpoint completed evidence, active owned resources, next command and unresolved decisions in the report.
- Stop after ten minutes without a verified finding or two failed attempts at the same required dependency. Clean up owned resources and mark blocked evidence pending. Never substitute mocks for missing native verification.
- Use an unlocked native Apple silicon Mac, cached tools and disposable fixtures only. Monitor disk space. No live credentials, provider commands, network-dependent tests, permission changes, published artifacts or cleanup of unrelated files. On possible exposure, stop the affected flow, withdraw the ordinary grant and retain only safe diagnostic evidence.

## Validation Gate

Run from the repository root on final inputs after the challenge, candidate runs and technical review. Use the same tools and isolation for independent repetition. The separate Environment replay supplements the strict Git proof. The Knowledge runner’s `--approval` flag exercises the earlier synthetic proposal suite and grants no human approval.

```bash
set -e
export CARGO_NET_OFFLINE=true
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
trap 'npm run tauri:dev:stage' EXIT
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
node scripts/tauri-route-inventory.mjs --check
node scripts/vitest-electron.mjs run src/main/tauri/devShellOfflineEnvironment*.test.ts src/main/tauri/devShellOfflineAgent*.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellSettings.test.ts src/main/tauri/devShellWorkspaceReview.test.ts src/main/tauri/devShellProjectFolder.test.ts src/main/tauri/devShellAgentRuntime.test.ts
node scripts/vitest-electron.mjs run src/main/settings/index.test.ts src/main/settings/write.test.ts src/main/settings/provenance.test.ts src/main/harness/turnPreparation.test.ts src/main/browser/service.test.ts
node scripts/vitest-electron.mjs run src/renderer/ipc/offlineEnvironment.test.ts src/renderer/features/settings/environmentPolicy.test.ts src/renderer/features/settings/OfflineEnvironmentEditor.test.tsx src/renderer/features/settings/SettingsPanel.test.tsx src/renderer/features/settings/OfflineAgentConnection.test.tsx src/renderer/app/AppLayout.nav.test.tsx spikes/tauri-dev-shell/src/transport.test.ts
node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts scripts/tauri-dev-shell-stage.test.ts scripts/tauri-dev-shell-agent-launcher.test.ts scripts/tauri-dev-shell-*-parity.test.ts scripts/tauri-dev-shell-*-smoke.test.ts scripts/tauri-route-inventory.test.ts scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts
cargo fmt --manifest-path "$manifest" --check
cargo test --locked --offline --manifest-path "$manifest"
cargo test --locked --offline --manifest-path "$manifest" --features workflow-comparison
cargo clippy --locked --offline --manifest-path "$manifest" --all-targets --features workflow-comparison -- -D warnings
npm run tauri:dev:stage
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
for suite in offline-environment offline-agents ordinary-registration project-folder ordinary-chat offline-github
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

Both final comparisons must exit 0 with 18 matches, two known gaps and no regressions or failures. Require unchanged permissions, CSP, route inventory, all old archives and source pins. Verify restoration of default staging. No authenticated native fixture runs.

**Ordinary walkthrough.** Separately run unflagged `npm run tauri:dev`. Use Settings → User → Environment. Demonstrate both collections, keyboard editing, duplicates, error correction, explicit reveal and remasking, Cancel, Save, Refresh and confirmed Reset. Reopen Settings and reload with committed and unsaved changes. Confirm the committed state survives, pending edits disappear and a fresh launch is empty. With samples saved, verify the original Agents simulation, preferences, project registration, both workspace locations, Files, Changes, Usage, Metrics, GitHub pickers, simulated chat and terminal. Check Projects has no simulated values and Browser and Integrations remain unavailable. Record actual steps, skips and cleanup. Obtain a human walkthrough for inaccessible steps.

**Rollback.** Close owned sessions and restore only the Tauri 43 edits, including UI, marker, transport, storage, comparison proof, scenario catalog and active expectations together. Preserve the Tauri 42 archive, all prior archives and unrelated work. Restage and reproduce both Tauri 42 modes with 17 matches and three gaps, ordinary Environment restricted and Agents intact. No real settings, account or database repair.

## Acceptance Criteria

- [ ] Ordinary User Environment supports complete synthetic env and structured MCP edits, correct duplicate behavior, masked values, explicit reveal, loading, validation recovery, save, refresh, cancel and reset.
- [ ] No arbitrary input, command, real credential, inheritance, injection, MCP startup, network, external action, sensitive output or cross-profile access. No expanded routes, permissions, shared contract, schema or Electron behavior.
- [ ] Independent tests, Rust Anything parity and fault detection, packaged arm64 isolation and crash windows, ordinary walkthrough, deterministic teardown and zero residue are demonstrated.
- [ ] Existing features, all fixture boundaries, earlier protected grants and strict Git source pins remain intact. Browser remains deferred.
- [ ] Only `clean.environment` improves with independent single-use proof, two byte-identical candidate pairs and 18 matches plus two known gaps in both final modes. Otherwise retain the prior baseline.
- [ ] All blocking gates, technical review, independent native verification and `/verify` pass. Record named security and exact baseline approvals separately. **Production Tauri remains NO-GO.**
