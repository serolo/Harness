# Implementation report — Tauri 36 Offline Usage and Workspace Metrics Parity

[Plan](../plans/tauri-36-offline-usage-and-workspace-metrics-parity-plan.md) · **Production Tauri remains NO-GO.**

**Closed on December 18, 2026 for disposable profiles only.** Sebastian Romero [approved the security boundary and comparison baseline](#human-security-review-and-baseline-approval). Both comparison modes and independent native reproduction passed with 10 matches, 10 known gaps and zero regressions.

| Task | Result |
| --- | --- |
| 1. Authenticate the baseline and establish failures | Passed |
| 2. Isolate the synthetic SQLite store | Passed |
| 3. Authenticate requests and validate replies | Passed |
| 4. Check the shared Rust calculations against TypeScript | Passed |
| 5. Show the existing overviews with restricted controls | Passed in component and packaged checks |
| 6. Demonstrate exactly two improvements | Passed |
| 7. Review, verify and document the proposal | The [packaged diff repair](#resumed-diff-verification-on-december-18-2026) passed. The user confirmed the unbundled walkthrough. Sebastian Romero separately approved the disposable boundary and baseline. |

The sections below record each checkpoint in order. The final acceptance checklist takes precedence over earlier work-in-progress notes.

## Orchestration and reference

The lead coordinates parallel subagents. Team creation was unavailable. The scope is the initial disposable workspace on native Apple silicon. No release or live profile is authorized.

On December 18, 2026, the worktree started at `23e683189b4e7517b0878961e263195803890341` with 405 status entries including the new plan, 3,463,148 KiB and no development shell Cargo target. The 1,600-file manifest SHA-256 was `a3b8eac257806ad34a3ec86d83d094b6f1cc18c5d89103c73dbaf1fafa740592`. Protected source, catalog, route inventory, capabilities, configuration and Tauri 35 expectations matched the approved inputs. The historical Tauri 34 file remained intact.

Before any edits, staging, inventory and a new paired comparison passed. All 20 outcomes matched the independent Tauri 35 evidence. Eight matched Electron and twelve were known gaps. Usage and Metrics both returned capability errors. Offline execution, overlap and cleanup passed. The fresh report digest `9485ab5a079a3638457904acb1182dadf5bd27ca78ceecded7aeb6edc90904d5` also matched the earlier ordinary run. The archived Tauri 35 baseline SHA-256 is `649b37465cfe1cd7c9d1eb146d81cbb50c27ed71731acaf9c7a10e4447c26d60`.

## Test-first evidence

The four reference suites passed 55 tests. The independent sidecar test reproduced a denied ordinary request with all five isolation controls passing. Eleven new UI and transport checks failed on missing or unrestricted behavior and 202 cases passed. The new comparison and inventory checks initially failed five cases, including both status-only success paths. Updating the driver fixed the two UI probes. Regenerating inventory remained blocked until all three runtime layers supplied evidence of the command.

## First implementation checkpoint

The two-table default fixture remains unchanged. A separate Node-owned in-memory database uses existing migrations, five synthetic turns, an analytics-only sibling and a launch epoch. Query-only mode follows seeding. Year and month overviews have distinct counts and token sums. UI and transport tests cover failure, retry, StrictMode, scope and selection changes. The development shell type checks passed. Focused suites passed 341 main/transport tests, 74 renderer tests and 65 inventory/comparison tests. Existing layout tests produced React act warnings. The generated inventory now shows 64 of 214 commands restricted, 150 unavailable commands and 172 unavailable routes across all modes. The ordinary smoke remains separate.

Next verify the Rust reply checks and cross-language proof, then run the original catalog and expectations with `npm run tauri:compare`. No new expectations are approved at this checkpoint. Technical review, native checks, cleanup and human review remain pending.

## Review and private native checkpoint

The Rust validator accepted seven independently generated Node replies and passed 131 ordinary and 134 comparison tests. The authenticated response has a 56 KiB frame ceiling and 54 KiB decoded serialization limit. The catalog digest is `c10c3b15f9ad392c95d37392619dc6d4d2c1ffe279b6bb2fdc379443e59826db`. The independent replay suite failed before the adapter existed, then passed all 15 tests.

In a separate private build, a one-token rendering error produced exactly one regression, `clean.usage`, with verdict 1 against the proposed values and archived Electron observations. A separate changed fixture rejected a different window, lost its in-flight read on forced sidecar death, rejected the old result and returned identical scoped data only after a fresh request with one replacement. Both closed. This sensitivity test does not count as a paired comparison.

Independent reviewer `review36` identified a failed initialization promise retained through Retry, incomplete surface checks and a gap after worker validation. Three regression cases failed as predicted, then 27 tests passed. The native marker-revocation test also failed first and passed with a final grant check outside the ledger locks. The two Rust suites and Clippy passed again. Node registration identity and visibility controls remain under review. The parity author owns the build slot for `node scripts/tauri-dev-shell-analytics-parity.mjs`. Next repeat the private native checks on corrected inputs, then verify the original expectations. Production remains NO-GO.

## Corrected runtime and replay checkpoint

Four tests changing project or workspace creation times before and during reads failed first. The original registration is now checked twice for analytics alone. The 88 focused tests passed. Three DOM tests reproduced hidden evidence and an ambiguous launch month. The 18 driver tests passed after checking the active overlay, current month, selected workspace, rolling interval, visible text, coverage and allowed controls. The independent reviewer repeated the concealment cases and verified an unverified result inside the 120-second rollover window. This assumes a stable host clock.

The second private packaged run repeated the one-row regression and recovery proof after those fixes. A new probe held a successful result through an actual renderer reload. The original feed lost authority, the new feed received the same dashboard on the same sidecar generation and the crash fixture independently required one restart. Both owned sessions closed. No private hook was added to the application.

The initial analytics diff succeeded but its gate failed. The verification module now follows the existing self-contained bridge layout with a separate Rust port source. No changes to the CLI, seed, production code, timeouts or prior Git pins. The independent reviewer confirmed the generated source from the actual repository functions and original Rust projection, 49 unique recordings and expected fault counts. The first successful gate matched all 49, 100 fresh and 50 perturbed CLI inputs with seed 36, four independent valid cases and 16 invalid rejections. The generated inputs exercise an encoded string interface. They are not 150 independent SQL dashboards. Pristine checks repeated after detecting 12 rounding faults, 24 missing-value substitutions and 37 inverted differences.

Next reproduce the pinned proof, run the focused checks and restage, then collect the original two-cell delta with `npm run tauri:compare`. The lead owns the comparison slot after parity handoff. No Tauri 36 baseline or human approval yet.

## First paired measurement checkpoint

The pinned proof reproduced fingerprint `ed787be175c6f173`, recording SHA-256 `edd3f6451cb240944242bacc73d0a8046ea7599ff4c0083420b79f436ec78c1a` and metadata SHA-256 `7467f119e01859042e5ac6bbdb1a377287404a2d999f1a844ab5459f7a536cce`. The runner SHA-256 is `ebbe11da73fa1f8819cf7a8928f55c05254feec5aeae7c63f8d8c7c590c97aa1`. The Rust projection digest is `994527ec59d19efea6a8114372bb3d3ee96ec1ef0e68511ceccadfd93ddc8046`.

The initial integrated preflight passed format, lint, both type checks, inventory, staging and 177 + 345 + 74 focused cases after fixing two test-only type imports. The first post-edit normal comparison exited 2. The initial clean workspace was unverified, which stopped all 17 clean steps. All three changed steps matched. Offline, overlap and cleanup were true. The discarded report digest is `b165b42900889ade56441d4f131d94bf5a8a3094e89490bbf89afb601014f9dd`.

The console was unlocked. This report cannot identify the exact focus or layout condition. A new test independently reproduced a hidden document without a laid-out row returning pending instead of requesting focus. The comparison build now brings its existing main window forward after the Electron turn and checks document visibility before requiring layout. The focus test passed with all 18 others. No timeout, grant, production code or expected value changed. The lead is repeating `npm run tauri:compare` on the Tauri 35 catalog and baseline.

## Verified delta against Tauri 35

On December 18 the second normal comparison with the original catalog exited **1**. Both desktop sessions overlapped. Offline checks and cleanup passed, with no failures or regressions. Eight observations stayed equivalent and ten retained their known gaps. Only the following results changed. The source digest was `569623f532f7770405a57af7ee19154f16422be85e0749594dc7c3e7d4184898`. The sanitized JSON SHA-256 was `8587c2a0f162f6bc5b52c1e19a4d09ab95d9f3488c8ba707c74cc5081ea10b62`.

| Observation | Electron before and after | Tauri 35 | Tauri 36 | Evidence in the active surface |
| --- | --- | --- | --- | --- |
| clean.usage | loaded | capability-error | loaded | Current month, 4 turns, 600 input tokens, 3 of 4 observed, 75%, unavailable cache writes and turn comparison 4 versus 0 |
| clean.metrics | loaded | capability-error | loaded | Development, last 366 days, 3 turns, 150 input tokens, 2 of 3 observed, 67%, unavailable cache writes and no period table |

The paired run measures overview availability. For numerical equivalence, `src/main/tauri/devShellAnalytics.test.ts` compares the registered Electron handler with the disposable service under identical seeded facts and disconnected health, including empty and nonempty prior periods. The initial workspace has an older turn 90 days before the launch time. The sibling contributes to the global view only. This explains the different totals.

The new scenario test first failed on both missing scopes. Changing only the two action descriptions, scopes and next steps preserved their single dashboard dependency and passed all 17 observations tests. The lead now owns two sequential `npm run tauri:compare -- --candidate` collections. The reviewer will examine both before any baseline edit.

## Candidate collection

Two fresh paired runs on identical inputs exited 0. All 20 comparisons, ordering, provenance, overlap, offline checks and teardown receipts matched byte for byte. The collection mode does not accept its own observations. The archived Tauri 35 file and the active expectations were still identical for both runs. Source hashes were recomputed from the tracked and unignored inputs, including the pre-change scenario and test files for the earlier measurement.

| Artifact | SHA-256 |
| --- | --- |
| Candidate JSON, both runs | `4f87d76db1f16c718c4517ba6823238d7a7dd732b6999312bc7f512d5d7ca560` |
| Candidate source | `d556b8b4b0b3a1c488cf71714c685055777f03575d25cf723faa3e22d5ab684e` |
| Ordered catalog | `247e76721bcd896971169546eabea7c377d45f07e5b53b08e01fbfe6757700b2` |
| Generated route inventory | `ebb059fe10cf235402ed7380b15e6139235c1b50452451661be6ad9206283db5` |

## Roles and files

| Owner | Responsibility | Evidence |
| --- | --- | --- |
| Lead | Baseline preservation, inventory, comparison driver, integration and verification | Original delta, private fault builds and two candidates |
| Independent Node, renderer, Rust and parity test authors | Red cases before implementation | SQLite, transport, dashboard, native reply and replay fixtures |
| Node, renderer and native coders | Tasks 2, 3 and 5 | Query-only store, original grant, response validation and view lifecycle |
| Parity coder | Task 4 | Pinned runner and standalone test bridge |
| Independent code reviewer `review36` | Privacy, ownership, visibility, parity and mapping | Initial findings fixed, scoped runtime and replay design passed |

Created `src/main/tauri/devShellAnalytics{,Seed,.test}.ts`, native `analytics.rs`, `analytics_projection.rs`, `analytics_tests.rs`, the separate `analytics-rs/` bridge, `scripts/tauri-dev-shell-analytics-parity.mjs` and its test, the byte-identical Tauri 35 archive and this report.

Modified the sidecar, workspace queue and review verifier, Rust broker, supervisor, module declarations, shell transport, AppLayout, UsagePanel, AnalyticsDashboard and corresponding tests. Comparison changes cover the feature-only JavaScript and Rust drivers, route inventory, workflow preflight, scenarios, report counts and negative tests. Updated the Vitest test list, shell README and agreements, renderer agreement, workflow runbook and route documentation. The inventory was regenerated.

## Proposed expectations and validation checkpoint

Independent reviewer `review36` passed the Task 7 mapping on December 18 before the baseline was touched. The reviewer recomputed source, inventory and catalog digests, checked the four original report files, examined the final replay pins, and confirmed the post-Electron window handoff is comparison-only. No adverse finding remains open from that review. The lead then manually changed exactly the catalog digest and the Tauri values for Usage and Metrics in `scripts/tauri-workflow/baseline.json`. The provisional file SHA-256 is `51fb81eed28c1aa69819ae7299a5cfda5105682b470f2c90fa15d7a5713ca5c6`. It has no human approval yet.

The lead has exclusive ownership of the serialized validation gate. Start with `bash ci/harness-gates.sh format lint typecheck`, then run the remaining commands in the plan. Ordinary and strict results, independent native reproduction, the unbundled walkthrough, disk cleanup and approval remain to be checked. No sign-off transfers from Tauri 35.

## Gate checkpoint and packaged diff blocker

The proposed inputs passed the plan's format, lint, both type checks, inventory check, 179 comparison and tooling tests, 345 main and transport tests and 74 renderer tests. Rust formatting, 131 ordinary and 134 comparison tests and all-target Clippy passed. The Tauri 36 proof reproduced with zero differences. The unchanged Tauri 32 proof reproduced `bde5227f4993a77f` with 48 recordings, 100 fresh, 50 perturbed, seed 32, 36 additional, four independent, eight real Git cases, zero differences and detections 18/12/48. Base, workspace and Settings smokes passed. Base remained at 25 routes. Workspace emitted four events. Settings verified reload, restart, no replay and deterministic shutdown.

**Initial failure, resolved in the resumed pass** — `npm run tauri:dev:diff:smoke` exited 1 twice at initial step 202. First the display had slept. Before the second attempt the display was woken, the current console was confirmed unlocked and temporary display sleep prevention was applied for the command. The same step timed out. The cause is unconfirmed. In `diff_smoke.js` this means the story file was clicked, the Monaco editor existed with width in [880, 920) CSS pixels, and the geometry check did not observe two distinct side-by-side columns. It is not a dashboard failure. The dedicated fixture lacks the separate workbench driver's occlusion signal. No third attempt, timeout increase, assertion change or fixture modification. Ordinary staging was restored after each failure.

The two-attempt limit stopped that pass. The next pass measured window visibility and original column geometry in isolation. The ordinary package inspection passed for the native arm64 app, Node 22.12.0 ABI 127 and all three native modules. The resource tree matched default staging with digest `35c9a7263bd0939b9ff4ccaa40196446d63d9c5a3807243a33ff6dcc6a463287`. No replay addon or comparison driver marker was present.

## Independent checks outside the failed fixture

The two comparison modes ran on identical candidate sources and the manually proposed baseline. Both exited 0 with 10 matches, 10 known gaps, all 20 observations, zero regressions and no additional failures. Overlap, offline operation, unchanged source profiles and checkout/index seals, zero paired restarts and full teardown were required by the drivers. Report files on disk matched the copies and their source digests were recomputed independently. The strict check validated Tauri 33 fingerprint `fb4ef27b347c2da2`, 44 recordings, 58 Git cases, zero differences and detections 2/2/1.

| Sanitized JSON | SHA-256 |
| --- | --- |
| Normal | `c65d9b09373a9b3683b671c3380d8fdcd0acb61ca1e33d7cfd48376dec0aba66` |
| Strict | `228d8dc1f73a2e6b7895ceb8175bb8389eece9b9e604999cab8b903577ad0714` |

The ten remaining comparisons cover toolbar actions, GitHub state, project registration, workspace location, PR and issue selection, Agents, Environment, Integrations and chat. This tally measures these workflows only.

### Repository verification

On December 18 `bash ci/harness-gates.sh` exited 0. Format, lint, types, Vitest, the Electron build, dispatch isolation and dependency verification passed. Vitest passed 3,983 tests across 339 files. One platform-specific PTY case and two opt-in Yarn smoke tests were skipped. The advisory audit reported 53 findings (30 moderate, 16 high and seven critical). The gate also logged existing React act and browser data warnings. No dependency was upgraded for this change.

A focused rerun passed 36 tests across the SQLite analytics service, AnalyticsDashboard and paired observations suites. In particular, the real handler comparison includes empty and non-empty prior periods. The renderer test “renders actual measured cards, coverage, unavailable evidence and period values without unsupported controls” checks the overview in the existing UI. The comparison controls fail an individual loss with exit 1 and unsafe or inconclusive observations with exit 2.

**Heightened scrutiny.** The new logic touches private IPC validation, immutable registration checks, sidecar retirement, in-memory SQLite, packaging evidence and comparison expectations. The shared IPC maps, preload, Electron handlers, authoritative analytics repository, database schema, migrations, native configuration and permissions retain their original bytes. No credential or network capability was added. Independent verifier `verify36` now owns the build slot for a fresh strict run and Tauri 32 and 36 proofs. At this checkpoint the standalone diff gate was blocked.

## Independent native verdict

On 2026-12-18 at 19:24 UTC, independent verifier `verify36` completed fresh default staging, a native strict comparison and the two separate parity commands. All four commands exited 0. The strict JSON and both separate receipts matched the lead's copies byte for byte. The verifier checked 218 protected files, source, both catalogs, archives, inventory and the four failure classifications for each analytics row. It found no remaining comparison leases, processes, session or parity scratch roots or workflow databases. **Pass for this evidence only.** The verifier did not count the failed packaged diff as a pass.

## Launch and rollback

Start `npm run tauri:dev` without flags on a native Apple silicon Mac. Follow [the disposable walkthrough](../spikes/tauri-dev-shell/README.md#read-synthetic-usage-and-workspace-metrics). No existing Harness profile, provider connection or setup is required. The dataset is fixed to the launch time. An app left open across a month boundary can have no turns in the new month. Retry repeats the requested range. A new launch creates a fresh seed.

To withdraw the proposal, close owned sessions and revert only the Tauri 36 edits. Restore `scripts/tauri-workflow/baseline-tauri-35.json` to `baseline.json` and the Tauri 35 scenario catalog together. For the two rows restore the following action and next-step text, both with scope `missing` and the same single dashboard dependency.

| Row | Original action | Original next step |
| --- | --- | --- |
| clean.usage | Load global Usage overview | Provide a bounded overview for synthetic data. |
| clean.metrics | Load workspace metrics overview | Scope the overview to the selected workspace. |

Verify the historical scenario file SHA-256 `afc4642af36f27870a3768934ec2d77fa9aae9b088c313b34338afd0646f7632` and the Tauri 35 catalog digest from the plan. Regenerate inventory with `node scripts/tauri-route-inventory.mjs --write`, restore ordinary staging with `npm run tauri:dev:stage` and rerun `npm run tauri:compare`. Expect 8 matches, 12 gaps, both analytics denials and four working Files and Changes observations. Do not reset the shared worktree. No live data, schema, credential or installed app changes need reversal.

## Other packaged checks and ordinary development launch

Both independent Git Workbench phases and all six Git Staging phases passed with Monaco and deterministic shutdown. The latter covered normal use, crash before preparation, prepared and committed changes, and replacement before and after. Neither suite retries or proves the standalone diff workflow. The launcher restored the ordinary resources. The package inspection passed again with the same source digest.

The unflagged `npm run tauri:dev` launched a debug shell and a descendant sidecar attached to the new session's disposable database. Its workspace review manifest was present. The desktop control interface rejected the unbundled executable and listed only the separate Electron app. No interaction with that app was attempted. A human walkthrough was requested separately. Process checks alone cannot show which UI actions worked.

## Initial cleanup

The supervised development session ended on the planned SIGINT with launcher exit 1 at the signal stage. No new session roots or owned descendants remained. The automated packaged runs independently verified graceful teardown. The initial walkthrough remained unconfirmed until the resumed pass below.

The final manifest check found no missing pre-existing file or unexpected path. The Tauri 34 and 35 archives retained their approved hashes. Native capabilities SHA-256 `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` and config `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b` were unchanged. Inventory and whitespace checks passed. No production root was created. The worktree measured 9,467,772 KiB before cleanup. With no busy handles, matching Cargo marker, no tracked content and no active lease or shell, targeted Cargo cleanup removed 16,456 files (6.2 GiB reported by Cargo). The worktree returned to about 3,464,320 KiB. Existing caches and sanitized comparison reports were retained.

## Resumed diff verification on December 18, 2026

The user requested a new diagnostic pass after the two original timeouts. The lead verified the previous Tauri 36 candidate source, both baseline archives, proposal and catalog. The starting worktree had 420 pre-existing status entries and used 3,464,320 KiB with no shell Cargo target. Team creation remained unavailable. Independent test author `diff_red`, coder `diff_fix` and investigator `diagnosis` worked in parallel with the lead holding the native build slot.

### Reproduction and repair

The earlier step 202 alone identified a failed split measurement in an 880–919 px editor. In a private packaged copy the lead hid the original window before initial selection. The diagnostic code distinguished that same width bucket with a hidden document and a zero-width original column. This occurred in both initial sessions. Restoring visibility after five seconds allowed each preview to prove its real contents. The original restart workflow later stalled at action 3. That action number alone does not establish its cause.

Four of eight driver tests first failed against the old script, including hidden initial and reload previews returning 202. The existing packaged review visibility mechanism now covers the standalone diff. After any recorded error takes precedence, `diff_smoke.js` pauses on a hidden document before querying or clicking. The existing Rust polling loop in `lib.rs` requests visibility and focus on transition to 250 for an admitted review smoke. It does not reset its 30-second deadline. The normal development window, file and Git authority, split geometry, unified layout, text checks and marker schema are unchanged.

A private forced-occlusion build then hid both initial windows and the restart view. Each recorded one focus request and completed. Both workflow and restart markers proved Monaco rendering, stale denial, deterministic shutdown, unchanged checkout and source profile, process exit and fixture deletion. All eight standalone tests and 31 combined driver tests passed. Independent reviewer `review_diff` passed the repair. No private hide call, diagnostic code or extra operation was added to the repository driver.

This repair changed the measured source digest. The following checks therefore repeat the archived baseline comparison, both candidates, mapping review and successor gate. They supersede the initial results.

### Resumption checkpoint

The unmodified launcher ran the repaired `npm run tauri:dev:diff:smoke` successfully in both phases. The workflow recorded zero restarts. The restart fixture recorded one. Both markers confirmed rendering, stale-read rejection, shutdown, source and checkout integrity, descendant exit and fixture removal.

The first comparison against the archived baseline observed both analytics improvements but timed out on theme verification. Its two inconclusive rows were theme and the subsequent chat check. It exited 2 with overlap, offline operation and cleanup confirmed. The discarded report SHA-256 was `ad6e20ac8cad367ac451a7b5a9d8b176fd3657ab2c8a23353c20ff56a62d288c`. The earlier results were kept separate. No settings, timeouts or expectations were changed to accommodate the failure. The lead is repeating `npm run tauri:compare` against the same archived inputs with both display and idle-system sleep prevention. Next compare the two independent candidate receipts and recheck the gate.

### Repeated measurement on the repaired sources

The replacement measurement exited 1 with all 20 observations, eight matches, ten gaps and exactly the Usage and Metrics improvements. Both subsequent candidates exited 0 and were byte-identical. Offline execution, overlap and clean teardown were confirmed. `review_diff` recomputed source, inventory and catalog hashes, validated all three original JSON and Markdown reports, and checked every cell before the successor gate. The original provisional baseline was restored byte for byte. No change to the approved Tauri 35 archive or the proposed Tauri 36 expectations was needed.

| December 18 evidence | SHA-256 |
| --- | --- |
| Source with historical catalog | `389e19af676602101466fe4f1bfcc39718a953d995c537fdd093c5739806e6b4` |
| Delta JSON | `9d7460f73231237f45ea91e20ff94a97a5b21e7ab28ea5cef3c869724978a2d4` |
| Repaired source with current catalog | `ef71846e9afef9be7fea4064ee12beefeba6c8123f9aa3cb424fb3edf3ed6ac5` |
| Candidate JSON, both runs | `0d79f0bc0234768a70d71a54cf18462b4d7806aa988cd1ac8e934012de5c4f08` |

The lead confirmed the packaged arm64 app and Node runtime, all three arm64 native modules, ABI 127, default resource digest and absence of diagnostic and replay markers. The isolated native builds were removed after confirming ownership and closed handles. The lead owns the next pass through the plan's full gate from `bash ci/harness-gates.sh format lint typecheck`, followed by a fresh independent rebuild and the unflagged development launch.

### Results on the repaired source

| Check | Result |
| --- | --- |
| Regular packaged diff | Passed twice across the direct run and full gate, including reload, interrupted read and restart |
| TypeScript checks | Format, lint, both type checks, route inventory and 179 + 345 + 74 focused tests passed |
| Rust checks | Format, 131 default tests, 134 comparison tests and Clippy with warnings denied passed |
| Other smokes | Base, workspace, Settings, both Workbench phases and all six Staging phases passed |
| Rust Anything | Same pinned 32, 33 and 36 fingerprints and controls as above. Zero differences |
| Normal and strict comparison | Both exited 0 with 10 matches and 10 known gaps, overlap, offline evidence and cleanup |
| Normal report SHA-256 | `04760e6da4854230215a11f494f3751eecd0cb20e97f4afa4e39103a84dfa7a5` |
| Strict report SHA-256 | `7feb0ed6d7a8caf20c447a7a79604630c9d1f315bd30ebf62d012202e30aa8b1` |
| Repository gate | Exit 0. 3,989 passed, three existing skips across PTY and Yarn tests. Build, dispatch isolation and dependency checks passed. All 36 targeted verification tests passed |
| Advisory audit | 53 findings including seven critical, 16 high and 30 moderate. Dependency upgrades are outside this repair |

The new regression suite in `scripts/tauri-dev-shell-diff-smoke.test.ts` exercises the actual action driver. It rejects overlapping panes, a 50-pixel pane, missing or incorrect lines and a reload that has not yet replaced the old document. A hidden workspace cannot receive a click. Repeated hidden polls at the preview preserve the action until the visible document has both correct lines. The tests make no claim that elapsed time alone establishes a rendered diff.

The remaining verification used fresh builds in a separate pass, followed by the unflagged development window.

### Independent verification of the fix

At 20:04 UTC on December 18, `independent_diff` reported **PASS** for the native scope. The independent stage, packaged diff workflow and restart, strict comparison, Git Workbench proof and analytics proof exited 0. The independent diff output, strict JSON and both separate parity receipts matched the lead's copies byte for byte. The verifier passed 114 focused tests, dispatch isolation and 18 additional in-memory visibility and error cases. Each affected row rejected loss, unsafe and incomplete evidence with the expected exit codes. No active lease, process, session root, workflow database or proof directory remained.

The ordinary unflagged `npm run tauri:dev` then started the development executable and its supervised Node child on a fresh runtime database with the launcher review manifest. The lead owns this session. Direct interaction with the unbundled window could not be established by desktop automation, so a human walkthrough was requested separately. That walkthrough is recorded below.

### Ordinary walkthrough and cleanup

The user confirmed all requested steps worked in the ordinary, unbundled development window. The walkthrough covered Usage and month paging, Development metrics, switching tools, reopening the panel, README preview, Files and Changes refresh and reload. No read failure was reported during this walkthrough. Explicit Retry after failure is covered by the renderer and initialization failure tests.

The supervised launcher reported exit 1 at the expected SIGINT after the walkthrough. The process and root checks found zero surviving owned descendants and zero new session directories. The default staged resources remained intact. The resumed pass changed only the JS driver, the Rust smoke polling condition, the driver tests, the shell agreement and this report. The pre-existing Git status list, archived references, proposal, capability and configuration hashes were unchanged. Inventory and whitespace checks passed. The new Cargo target had the expected signature, no open handles and no tracked content. Targeted cleanup removed 12,074 files (5.7 GiB reported by Cargo). The worktree returned from 9,015,188 KiB to approximately 3,464,516 KiB.

## Final acceptance

- [x] Both computed overviews, disposable scopes, verified registration and query-only storage passed.
- [x] The command inventory, frozen contracts and existing capabilities were preserved through the repair.
- [x] The packaged diff workflow, reload, stale rejection, crash recovery and deterministic shutdown passed in three ordinary package runs, including the independent rebuild.
- [x] The Tauri 35 delta, two identical candidates, reviewed two-cell proposal, normal and strict comparisons and all pinned parity proofs passed.
- [x] Repository gates passed. The user confirmed the ordinary Vite walkthrough.
- [x] Sebastian Romero separately approved the Tauri 36 security boundary for disposable profiles and the updated comparison baseline.

## Human security review and baseline approval

On December 18, 2026, **Sebastian Romero** approved Tauri 36 for disposable profiles only. The approval covers read-only monthly Usage and rolling 366-day Development workspace metrics through `observability:dashboard`. The Node sidecar serves synthetic data from a query-only, in-memory SQLite database. This approval excludes live profiles, real telemetry, credentials, new native permissions and production cutover.

The [approved baseline](../scripts/tauri-workflow/baseline.json) has SHA-256 `51fb81eed28c1aa69819ae7299a5cfda5105682b470f2c90fa15d7a5713ca5c6`. Compared with the [Tauri 35 archive](../scripts/tauri-workflow/baseline-tauri-35.json), only the Tauri outcomes for `clean.usage` and `clean.metrics` changed from `capability-error` to `loaded`. All 20 Electron outcomes and the other 18 Tauri outcomes stayed the same.

At approval, the source, catalog, inventory, baseline and all 20 observations matched the normal report and both strict reports from the resumed verification. The independent strict report matched the original byte for byte. All three recorded **10 matches, 10 known gaps and zero regressions** and confirmed cleanup.

**Production Tauri remains NO-GO.**
