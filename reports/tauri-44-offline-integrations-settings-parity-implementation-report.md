# Tauri 44 implementation report — Offline Integrations Settings parity

[Plan](../plans/tauri-44-offline-integrations-settings-parity-plan.md)

**Tauri 44 is complete.** Sebastian Romero approved the disposable security boundary and the exact comparison baseline on December 19, 2026. Browser stays deferred. Production Tauri remains **NO-GO**.

The Electron driver checks that Jira Refresh is enabled. Tauri exercises the synthetic connection lifecycle. Neither result establishes real connectivity or GitHub account management.

## Orchestration and reference

Parallel subagents with independent testing, review and native verification. The team creation tool was unavailable. Starting HEAD `2c869481c8a94b62d67d76afd0d58deff752a92e`, 133 modified and 599 untracked files. Measured source (1,244 files) `28e6675453a65e0cc7b227247a25f1d01020ea2697ab8d6fe1cd0581162b61bf`, catalog `55c7f0875805bff9147b84ecdbbd7a7a8302816d2bdbc17107f8779db236631e`, approved Tauri 43 baseline `26c8456f81d1862dce9c20c707f4e414bd907eb6068113988e50bc125028af31`. Route inventory, main capability and configuration match the plan. Native arm64 macOS 26.7.3, Node 22.23.4, npm 10.9.9, Cargo 1.100.0, 162 GiB free. Offline staging passed with arm64 Node 22.12.0.

## Frozen protocol

- Ordinary synthetic main window only. Private `__harness:offlineIntegrations`, method `offlineIntegrations`, lifetime signal `integrationsLifetime`, feed cancellation `retiredIntegrationsLease`. Marker `offlineIntegrations` mirrors Environment. Pins `offlineIntegrationsPins` and `readOfflineIntegrationsPins`. Six distinct private slots with one parent.
- Read is {action:'read'}. Other requests are {action,revision,token} with only sample adding {sample:0..3}. Replies {version:1,revision,status,pending,token}. Status 0 signed out, 1 missing, 2 unsupported, 3 inspection failure, 4 connected. Maximum revision 1,000,000. One-use lease of 32 lowercase hex characters. Only missing disables begin among settled samples with revision capacity. Enforce 4s requests and 120s pending maximum. Compact request/reply schema maxima 92/102 bytes. Slot record {version:1,launch,revision,status,checksum} in order, SHA-256 over preceding fields, identical !/? convention to Environment. Maximum committed length 198 bytes. Bounds 512 bytes per payload, 1,024 per frame and slot.
- Driver trace for clean row 14 in exact order. Read, refresh, sample 1, sample 0, begin, cancel, refresh, prefix checkpoint, begin, complete, refresh, visit General and reopen, read, begin, cancel, begin, complete, refresh, logout, refresh, visit General and reopen, read. Collapse only adjacent identical mount reads. Return 3 at prefix and resume with `integrations-finish`. Revision 5 signed out in A and 4 connected in B. Receipt `integrations` = [1,5,5,2,2,binding] with binding SHA-256 over JSON [challenge,"integrations",markerDigest,5,5,2,2].
- Panel test IDs `offline-integrations` with data-state (loading, ready, pending, busy, error), data-revision and data-status, children `integrations-{sample,refresh,begin,complete,cancel,logout,retry}`. Sample select with numeric options. No live API. Node exports DevShellOfflineIntegrations, DevShellOfflineIntegrationsStore, parseOfflineIntegrations, transitionOfflineIntegrations. Workflow helper exports integrationsRecord(launch,revision,status), completedIntegrations(grant), inspectIntegrationsSlots, consumeIntegrationsEvidence and integrationsMatch.

## Pass 1 — reference and initial integration

- Offline staged reference `run-867d760a-b5e9-4a5e-b9c6-8804cacfc006` exited 0 with overlap, cleanup, 18 unchanged and only toolbar and integrations gaps. Reference tests passed 196/196. [Archived Tauri 43 bytes](../scripts/tauri-workflow/baseline-tauri-43.json) compare equal. Archive alone changes measured input to 1,245 files at `b4a802d03835535a7f07055a7166024e89dd56d7a75f4ba292fbe6667ec259d6`.
- Independent preimplementation probes reproduced the original panel denial and missing method. Unproved managed outcomes failed closed. The six-domain authorization and expectation tests initially failed. Launcher and marker fixtures now include Integrations. The initial Task 2 suite passed 333 with only the new method still red. Comparison unit run passed 157 with the prior five-receipt GitHub test awaiting conversion.
- Node implementation and its scoped static checks complete. Native owner holds the Cargo lane. Renderer and independent Node testing in progress. No active launch. Next implement private recovery and rerun `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts src/main/tauri/devShellWorkspaceReview.test.ts src/main/tauri/devShellProjectFolder.test.ts spikes/tauri-dev-shell/src/transport.test.ts` after integration. No catalog change or security decision.

## Pass 2 — cross-boundary integration

- The launch and transport group passed 334/334 after the method landed. Mocked Electron Jira checks passed 27/27. Native broker, ledger, restricted fixture and receipt tests passed 11 focused, 176 default and 186 comparison-feature Rust tests. Cargo formatting and Clippy with warnings denied passed. These totals overlap. Recheck the integrated probe in the final gate.
- Report publication now binds the paired run's mode, source, baseline, catalog, architecture, Node version and inventory. The recovery package uses only temporary instrumentation and verifies both files against independently computed bytes. The scoped launcher, smoke, report and observation lint checks passed. Default staging completed before packaging.
- Private package run active on the lead's lane. Next examine the 22 phases, then release the lane for the pure replays. Independent tests continue. Held resources are the mode-0700 scratch logs and local accessibility helper restricted to the unbundled development executable. No change to system permissions. The active Tauri 43 baseline and catalog remain intact.

## Pass 3 — test and package evidence

- The integrated renderer and transport group passed 359 checks including the previously failing panel, bridge and comparison checks. The targeted spike typecheck passed. The sidecar, database and Settings group passed 121 tests. The private smoke helper's three tests independently cover expected storage bytes, instrumentation and ownership. The independent Node author also checked all public Jira denials, real disposable chat and captured terminal options.
- All **22** throwaway Apple silicon WebView scenarios passed with the real renderer and isolated arm64 bundle. These include the lifecycle prefix and trace, keyboard activation, unsupported and failed samples, cancelled, switched and reloaded pending attempts, all three held completion interruptions, idle loss after acknowledgement, first write, renewal, logout, torn third write, pre-write, partial body, staged and post-publication losses, reload, restart exhaustion and shutdown while pending. The temporary package checked exact surviving slots and cleanup. It issued no paired receipt.
- The parity coder owns the lane for Tauri 44 and 43 replay. Next run the restricted Settings check and the previous private suites serially. The independent test author is extending metadata substitution and DOM coverage. Two intentionally outdated successful report fixtures need the same run binding as the coordinator. The earlier five-receipt GitHub fixture also needs a sixth independent receipt.

## Pass 4 — decision replay and independent findings

- Rust Anything 6.1.0 with seed 44 agreed on all 1,551 recorded vectors, 196 fresh and 100 perturbed, with 31 independent decisions, 8 view projections, 8 numeric spelling checks and 26 rejections. No differences or drops. Initial held-out inputs included three whole-number decimal spelling mismatches. Only the verification adapter now models how JavaScript emits integral values before invoking the original validators. Raw native validation still rejects decimal representations. All 15 deliberate faults were detected, including reproducing exactly the original three when removing this normalization. Tauri 43 repeated unchanged with 295 matches and all 11 faults detected.
- Replay source aggregate `8749c5f4dcb658dd72a22b8a46126c6fb54fe9fc4b78f7aa6edd9dcdde83105c`, fingerprint `268ecf70d7398cba`, recording `23e4d7dc4d8d6438f6b9d13541d711fd2ee6acb326df71e920277975dd24a805`, metadata `cc1399e0b65c91ed0e0c077142d18fba999c8fe34397a61be5ce1706a078191e`. The independent reviewer reproduced the source, lock and unique corpus measurements. Replay covers pure decisions only.
- Initial independent reviews withheld approval. A replayed A → B → A token could be accepted in the renderer. Three red tests now pass with a bounded document history (two generations of 4,096 requests). All 205 transport checks and the spike typecheck passed. Six misleading accessible name or visual mutations initially passed the UI driver. They now fail closed. The driver suite passes 110 tests, including disabled Finish and Cancel. Readback after reload can no longer select a sample. Remaining work is to prove failure-only native sealing, calibrate the external-effect mocks through their entry points and repeat the reviews.
- Native owner holds Cargo for the failure classification check. Next run the restricted Settings package and seven private packages, then the original catalog comparison after freezing measured inputs. The reviewed Tauri 43 files still match each other.

## Pass 5 — corrections and review

The independent security reviewer confirmed the replay fix and returned PASS. The comparison reviewer verified the four proof corrections and returned PASS on the code. The failure-only seal now retires a quiescent pending lease only for a broken control, under the admission lock, after checking owner and complete trace. The focused regression went from red to green. All 187 feature tests passed, plus Clippy and formatting. The validator file retained SHA-256 `68852fd72e6a4666da540908c939ebb9cbf396a55e9f3fd2757944eb941daa5a`. External-effect observers are calibrated via the installed mocked entry points. All 17 tests in that file passed.

The restricted Settings launch passed with seven existing routes, one supervised restart, no replay, source and checkout preserved and fixture removed. All 22 private Integrations scenarios passed again on the corrected probe and transport. The independent reviewer's four stale revision-2 readbacks produced zero writes. A permanent regression for this case is being added before freezing the inputs.

The lead's serialized runner owns the earlier private packages. Next run the integrated comparison tests and `npm run tauri:compare` against the unchanged catalog and baseline. No baseline proposal yet.

## Implementation map

| Owner | Work | Files |
| --- | --- | --- |
| Lead | Ordinary launcher, identity and existing test fixtures | `scripts/tauri-dev-shell{,-workspace-review}.mjs`, `scripts/tauri-dev-shell.test.ts`, `N/devShell{WorkspaceReview,ProjectFolder}.test.ts` |
| Node coder | Authenticated simulator and private publication | `N/devShellOfflineIntegrations{,Store}.ts`, `N/devShell{WorkspaceReview,Sidecar}.ts` |
| Native coder | Independent lease and recovery checks, restricted smoke, trace and final receipt | `R/{offline_integrations,lib,broker,supervisor,workflow_comparison}.rs` |
| Renderer coder | Shared Electron projection, disposable panel and private client | `F/{SettingsPanel,JiraSettingsPanel,OfflineIntegrationsPanel}.tsx`, `F/jiraConnectionPolicy.ts`, `U/ipc/offlineIntegrations.ts`, `S/src/transport.ts`, `R/workflow_comparison.js` |
| Parity coder | Isolated Rust Anything verifier | `S/offline-integrations-rs/`, `scripts/tauri-dev-shell-offline-integrations-parity.mjs` |
| Independent test authors | Renderer, IPC, disposable Node, driver, identity, fault and publication tests | Adjacent tests for the new modules, SettingsPanel, transport, sidecar, workflow comparison and private runners, `src/test/tauriOfflineIntegrations.ts`, `vitest.config.ts` |
| Lead | Private crash build, independent storage checks and paired evidence | `scripts/tauri-dev-shell-offline-{integrations,github}-smoke.mjs`, `scripts/tauri-workflow-compare.mjs`, `W/integrations-recovery.{rs,js}`, `W/{agent-storage,integrations-storage,observations,report,tauri}.mjs` |
| Lead | Agreements, reference and guidance | `S/{AGENTS,README}.md`, `U/app/AGENTS.md`, `docs/tauri-{route-parity,workflow-comparison}.md`, archived baseline and Tauri 43 report link |

Path abbreviations follow the [plan](../plans/tauri-44-offline-integrations-settings-parity-plan.md#affected-files). Heightened review covers private IPC, native packaging and the WebView, process lifetime, file ownership, credential exclusion and evidence authority. No new public API, preload export, database migration, capabilities, credentials or release artifacts.

## Pass 6 — original catalog challenge

- The permanent stale-read test passed with the other three smoke helper tests. Earlier Environment, Agents, registration, project-folder, chat and offline GitHub packages all passed. The isolated corruption check detected exactly its intended PR failure, collected six raw receipts and refused all six unpaired grants. The restricted Settings run preserved its prior route count. Fast gates, spike typecheck, inventory and diff checks passed. The challenge test group passed **382/382** across 31 files.
- Original challenge `run-4dca1f2d-392c-4010-a6dd-79f12973a3a3` on 1,275 measured files at `d76f9ae7937a23b66ff3e0a663945a63efe9d8b427c11752af195137feeef013`, approved catalog and baseline. Expected exit 1 with 18 unchanged, one candidate improvement and one toolbar gap. Offline, overlapping and cleaned. No failures. Every row inspected, all Electron values identical, only Tauri row 14 changed, from restricted to managed. JSON `d7509688693fdfb87e25d1486617da07b25f1c22e3ac05b678d3aa9bd7e31c4d`, Markdown `570d744f6e2caf1dcd5d1925ff85a6b513235545b538f6be6fd5c37f69b320db`.
- Updated only the action, scope and guidance of Integrations in `W/scenarios.mjs`. Fresh native candidate pairs are running serially. Next compare both files, verify provenance and seek independent artifact review. Baseline unchanged pending this review.

## Pass 7 — reproducible candidates

- `run-51ec30a1-246c-42ab-82df-ec0e06d3545e` and `run-c7de82d8-0920-44c1-aeb4-1150674e54ad` were separate fresh pairs. Both exited 0 in candidate mode, completed offline with overlap and cleanup, and left the active Tauri 43 file unchanged.
- Both `cmp` checks passed. JSON `4f6f97e421ecb8443e2cbada9fc04f4ad9a342ad8279a3576ec94ba2bb9f9283` and Markdown `f557efbc45dfe0f4d23136fffc97fa80cddb2142d701f5cba8c1b1585c265301`. Comparing each runtime's values to the approved archive produced 19 equal pairs, only the known toolbar difference and exactly one changed Tauri value, Integrations. No Electron drift.
- Source `360b4517c659f79bdccd2d72d5075b0a2185083967d5240588ce06dbf9b2aace` over 1,275 files. Catalog `3fa050ff97b064e776e6c76ca6f4cf96794c560bb8f02b5fd02bdaaf934215c9`. Unchanged inventory `d5a8c30a648cacb377a8e1f1530f46b2f8ada26af9860c5df05631aa44f9f2a8`.

The independent artifact reviewer reproduced the original and candidate source and catalog digests, independently compared all JSON and Markdown observations and confirmed that replay of each artifact was denied on all six protected rows in both candidate and proposed normal modes. Technical verdict PASS. I then manually changed only the catalog digest and Tauri row 14 in `W/baseline.json`. The proposed SHA-256 is `d2b1d1c6ebb0ea156448482fc6e9c2a31ac427cef8556cf30e67d3a5bd7af3ff`, matching the independent calculation. This is not human approval.

## Pass 8 — ordinary walkthrough

Ran unflagged `npm run tauri:dev` twice on native Apple silicon. Used existing macOS accessibility access scoped to the development executable and its PID. No permission changes. Both sessions exited 0. The walkthrough used the ordinary renderer without automation hooks in the application.

- Opened Development and User Integrations. Confirmed the simulation heading, no-account warning, installed and signed-out sample and GitHub restriction. Refreshed. Used keyboard sample selection to check missing with Sign in absent, unsupported and inspection failure, then returned to installed. Activated sign-in by keyboard. Cancel preserved signed out. Finish, cancelled renewal, successful renewal and Refresh preserved one sample site.
- Verified the disconnected GitHub banner, no Browser launcher, synthetic chat reply and completed status, 600 input tokens in Usage and 150 in Metrics. Opened Terminal and sent a harmless test line. Refreshed Files and previewed the synthetic README. Refreshed Changes and saw a clean tree. Both preview pickers showed their expected sample results. Selected both workspace locations. Created a worktree from main, switched to it, observed that chat and file access stayed confined to Development and checked the saved site there in User Settings.
- Refreshed simulated Agents, checked Git restrictions, switched theme and confirmed Light after reopening Settings. Returned to Development. Registered only the synthetic onboarding repository via the native picker. Viewed Jira preferences for both projects with real connection unavailable. Returned to User Settings with the connection intact.
- Two ordinary Vite reloads exercised a connected session and a pending renewal. Only the committed state returned. Log out removed the site. Added and cancelled an Environment draft. Reopening Integrations still showed signed out. Connected, then quit. The fresh launch showed installed and signed out, no registered project, no new worktree and the default dark theme.
- Recomputed the 1,275-file source and catalog after the walkthrough. Both were unchanged. The lead owns the serialized full validation script with default staging restoration on exit. Next inspect every group and arrange independent native verification.

## Pass 9 — final gate on proposed bytes

Started the full plan gate after the two ordinary runs, with no other native job active. Formatting, lint, both TypeScript checks, route inventory and focused Vitest-under-Electron groups passed (234, 129, 374 and 585 tests). Rust formatting, 176 default and 187 comparison tests and Clippy with warnings denied passed. All 19 replay commands passed, including both Knowledge scenarios, all six chat modes and the unchanged Git staging proof. Integrations again matched 1,551 recorded and 196 fresh cases with 100 perturbations and zero differences. Browser remains deferred.

The serial gate owns the seven private packages next, followed by the restricted native runs, paired comparisons, repository gates and final default staging. Independent native repetition and both named human decisions remain pending.

## Pass 10 — packaged verification on proposed bytes

All seven private suites passed in order on the proposed baseline. This includes the 22 Integrations phases, Environment, Agents, registration, project folder, chat and intentional GitHub picker fault. Ordinary development, workspace, project and both exclusive Settings smoke modes passed. The fixture denied the simulator in exclusive Settings while still allowing its seven existing routes. Git review checks and paired modes are still owned by the same serialized validation job. No other native run is active.

## Pass 11 — final comparisons and repository checks

The remaining diff, workbench and staging packages passed including restart scenarios. Default staging was restored. The normal and strict Electron comparisons both exited 0 with 19 unchanged matches and one known gap. Tauri's toolbar remains terminal-only. Both runs reported offline execution, overlap, cleanup, no failures, no regressions and no reference drift. Source, catalog, inventory and the proposed baseline digests matched. The strict run also passed its independent Git proof.

| Mode and run | JSON SHA-256 | Markdown SHA-256 |
| --- | --- | --- |
| Normal `run-2c0e55e8-fc79-4849-b01f-bcd66491b205` | `a3339399cbd3721024f87ccb2fede552620c13fd00090182c2a02f40407f84a3` | `466eaca3fdc462fa5f81672bc24b9a88cb1d33ab74a0b2d26a1f54c497e380d1` |
| Strict `run-4041f65b-af10-45b3-a2c3-25be8eaef088` | `4b28d0d02db6e90d0430eecd6acf70510fb52df8611f1859be79a9811d67a189` | `30eda74cb60fa04d8654fa24dbefbdbec2c599a6e6eeb8a167c34a4267229a59` |

The exact plan validation script exited 0 including its restore trap. Independent verifier now has exclusive use of the native lane for fresh builds, denial checks, replay, the 22 crash and lifecycle scenarios, strict comparison and cleanup verification.

## Verification evidence

| Gate or criterion | Result | Evidence |
| --- | --- | --- |
| Tasks 1–2 | PASS | Archived reference, original challenge, per-launch pins and denial tests |
| Tasks 3–4 | PASS | Private transport, Rust ledger and sidecar. `OfflineIntegrationsPanel.test.tsx` waits for refresh, cancels reauthentication without losing the site, renews once and logs out. The three replay tests and the preimplementation denial probes went from red to green. |
| Task 5 | PASS | Pure TypeScript and Rust decisions agree. Deliberate mismatches detected. |
| Task 6 | PASS | Real packaged macOS arm64 WebView, recovery, explicit keyboard selection, readback after interruptions and ordinary walkthrough. |
| Task 7 | PASS | Native trace plus independent storage and six protected grants. Counterfeit UI, wrong owner, changed metadata, replay and missing proof denied. |
| Task 8 | PASS | Both candidates matched byte for byte. Both comparison modes and independent native verification passed. Sebastian Romero approved both decisions below. |
| Repository format, lint and typecheck | PASS | `bash ci/harness-gates.sh` exited 0 |
| Tests | PASS | 4,539 passed, 3 skipped, 0 failures. 375 test files passed, one skipped. One PTY test and two Yarn reuse smoke tests skipped. |
| Build and isolation | PASS | Electron renderer, main and preload built. Dispatch isolation and dependency dry run passed. |
| Audit | Advisory | npm reported 53 dependency vulnerabilities, 30 moderate, 16 high and 7 critical. No dependency changes in this phase. Additional warnings included stale Browserslist data, experimental SQLite and React test timing warnings. |
| Hardening | PASS | No changes under `src/shared` or `src/preload`. Route inventory remains 64/214 commands, 7/24 events, 6/11 streams, 172 unavailable. Main capability `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` and native configuration `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b` are unchanged. Diff whitespace check passed. No production root `src-tauri`. |

### Scope and limitations

The comparison is asymmetric. Electron checks an enabled Jira Refresh control. Tauri demonstrates an entire simulated workflow. Neither proves real credentials, OAuth, external service availability or GitHub account management. The strict UI probe deliberately duplicates visible text and the independent file reader duplicates the canonical synthetic record grammar. Changes to either require deliberate test and proof review. Rust Anything compares deterministic decisions. Only native runs exercise the WebView, file ownership and process lifetime.

### Rollback

Close owned disposable sessions. Revert only the Tauri 44 implementation and proof changes together. Restore the prior Integrations scenario and the exact Tauri 43 active baseline together, retaining the archive. Restore default staging and repeat normal and strict comparison. Expect 18 matches, two known gaps and the original Integrations denial. Verify Agents and Environment still work. No migration, account or credential repair is needed.

## Independent verification and human decisions

**Technical verdict — VERIFIED.** A verifier who authored no implementation independently checked the source, catalog, proposed two-line baseline diff, nine archived baselines, both candidate pairs and both final reports. Replaying saved observations in either mode failed closed on all six protected rows with exit 2. Independent fast gates, 636 tests in 18 files, 15 focused Rust tests, all replay families and 15 intentional faults, a fresh arm64 package and its 22 scenarios passed.

Fresh strict `run-efa559fd-2484-4850-a1c9-4003ab9ca7b5` exited 0 with 19 unchanged matches, one known toolbar gap, no failures, overlap, offline execution and cleanup. JSON and Markdown were each byte-identical to the lead's strict run. Default stage digest `bcf7c86bbe9ccc2682e4983ed48458686025a675a3d44cd5e09ecf1a346272e3` matched the resources. The staged Node executable and three native modules were arm64.

The verifier confirmed no owned temporary sessions, processes, locks or private package directories remained. Two earlier temporary entries predated this phase and were preserved. The lead checked the original scratch directory identity and removed only its 32 owned files and the empty directory. The untracked shared session recovery file predates this phase and belongs to Tauri 29.

| Required human decision | Status |
| --- | --- |
| Disposable Tauri 44 security boundary for simulated Jira | Approved by Sebastian Romero on December 19, 2026 |
| Exact comparison baseline `d2b1d1c6ebb0ea156448482fc6e9c2a31ac427cef8556cf30e67d3a5bd7af3ff` | Approved by Sebastian Romero on December 19, 2026 |

At closure, all 1,275 measured inputs, the catalog and the [approved Tauri 44 baseline](../scripts/tauri-workflow/baseline.json) matched the independently verified digests. Only the catalog digest and Tauri's `clean.integrations` outcome changed from the [Tauri 43 archive](../scripts/tauri-workflow/baseline-tauri-43.json). Both approvals apply only to the disposable development shell. Production Tauri remains **NO-GO**.
