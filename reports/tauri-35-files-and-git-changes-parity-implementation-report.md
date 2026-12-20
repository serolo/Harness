# Implementation Report — Tauri 35 Files and Git Changes parity

## Plan

[Phase 35](../plans/tauri-35-files-and-git-changes-parity-plan.md) covers the initial disposable Development checkout on native Apple silicon. Production Tauri remains **NO-GO**.

**Decision on December 18** — Sebastian Romero [approved the disposable security boundary and updated baseline](#human-security-review-and-baseline-approval). Independent native checks passed with eight of twenty matches. The ordinary launcher and packaged window were checked separately. See [verification and limitations](#verification-and-limitations).

## Orchestration

Parallel subagents in bounded waves. Team creation was unavailable. The lead owns the desktop comparison, inventory, builds, baseline and evidence.

| Role | Responsibility | Status |
| --- | --- | --- |
| Independent test author | Launcher, sidecar, renderer and transport failures | Reproduced before implementation |
| Node coder | Checkout preparation, workspace guard and sidecar | Implemented and tested |
| Rust coder | Pin, supervisor, broker and reply controls | Local tests passed |
| Renderer coder | Transport, ordinary pane and lifetime | Implemented and tested |
| Code reviewer | Boundary and expectation review | Tasks 2–6 passed static review after fixes. Successor mapping passed separate review |
| Verifier | Fresh checks | 429 tests and Tauri 32 proof passed. Restart and signal fixes rechecked. Fresh strict and Tauri 32 reruns passed |

## Initial checkpoints on 2026-12-17

1. The checkout started at `23e683189b4e7517b0878961e263195803890341` on `codex/tauri-08-workspace-lifecycle` with 396 status entries, 3,460,420 KiB and no spike build targets. SHA-256 of the 1,591-entry tracked and unignored source manifest was `722295ee82672536f726885a2c4f610fed6f24b15c5f0d75bba18d1b917bb843`. Preserved pre-existing changes. Inventory, whitespace and 56 reference tests passed.
2. Approved Tauri 34 baseline SHA-256 `01594d5a99993849737b68c07634e8754d257b62b1c10aeae8b7d69a054fc16a`, ordered catalog `4ea0460a70fa298d2667fadca8c8f8fda52ee1217bcfa0b8974197e033df0521`. The archived normal report `833568f55a03fec94624093a185aa2586b97d4794ed207c857a4e6e22936f6a5` for source `34d5eae050c8bcd39bfbefad217dcd79d7998717bc2feb595de57f38fd2817bc` records 4 matches and 16 gaps. Both Files observations were capability-error, both Changes observations were error-zero. A fresh pre-edit run exited 2 at clean cleanup with no usable observations while the console was locked. No visible desktop assertion is inferred from that run.
3. Before implementation the new suites failed on the missing review module, grant, discovery and pane. The inventory tests detected two stale expectations. Three DOM tests failed on the old driver. After integrating the probes and inventory, all 51 comparison and inventory tests passed. Expectations and the scenario catalog stayed unchanged through native verification of the old-baseline delta.

4. After integration, format, lint, both type checks and 545 focused cases passed before review fixes. The independent reviewer found a directory race, Git execution during teardown, a possible inline-only Monaco rendering of pure additions and missing forbidden-control checks. A targeted component test reproduced the inline configuration. These issues were fixed and re-reviewed. Rust now enumerates pinned directory descriptors with a bounded scan. Node checks sealed entries and directory identities without reopening directories for enumeration. The launcher bounds enumeration before handoff and compares its seal only after confirmed process exit. The comparison validates Git before handoff under the same fixed policy. Ordinary review opts out of Monaco compact mode while retaining the narrow-width fallback.
5. A disposable cross-language check ran both actual comparison seed preparations, bundled the Node read class with a test workspace callback, passed the seven clean and changed responses to the compiled Rust grant and ledger code, and checked replay rejection and unchanged seals. The first scratch harness had a relative module import error, fixed in the harness. Real SQLite and registered Electron handlers were tested separately. This exercise excludes the desktop event feed and visual checks. The revised Rust suite passed 118 standard and 121 comparison tests. Base, workspace and Settings smokes passed. Next verify the packaged modes and the full repository gate.
6. An independent verifier identified a restart window for same-size edits of Git configuration. The regression `in_place_config_edit_disables_review_before_sidecar_restart` failed before correction. The broker now checks all sealed files through bounded no-follow opens and hashes before review-triggered process acquisition. The regression, fresh Rust suites and cross-language checks passed again. Ordinary startup via `npm run tauri:dev` reached the shell and supervised sidecar with the review marker. The first interruption reached npm and the launcher together, leaving a detached group. The lead confirmed its process ancestry and open database, stopped only that group and removed the owned root after checking for open files. Reusing the existing retained signal handlers in this mode fixed duplicate delivery. Repeating the same interruption produced the expected signal exit 1 with zero new session directories or surviving app processes.

## Tasks completed

| Task | State | Evidence |
| --- | --- | --- |
| 1. Preserve reference | Partial | Approved hashes and archived observations confirmed. Fresh pre-edit run incomplete. |
| 2. Prepare checkout | Implemented | Same pre-terminal preparation on ordinary launch and both comparison seeds. Only the pinned initial checkout qualifies. |
| 3. Sidecar reads | Implemented | Files and Git use authenticated data and separate list requirements. Disposable SQLite and Electron handler comparisons passed. |
| 4. Broker and transport | Implemented | Private discovery, owner, feed, generation, bounded result checks and drop on replacement. |
| 5. Ordinary renderer | Implemented | Local inert preview, close and refresh. Read-only workbench with expansion. Prior fixtures retain their layout. Verified via the ordinary debug package. See the launcher limitation below. |
| 6. Comparison | Passed | Four improvements on the old baseline. Deliberately corrupted preview flagged in a separate build. |
| 7. Successor and decision | Approved | Two identical collections, independent mapping review and strict verification. Sebastian Romero approved the four updated Tauri outcomes and disposable boundary. |

## Validation gate results

| Check | Outcome |
| --- | --- |
| Focused launcher, inventory and comparison | 157 passed |
| Focused main process, transport and SQLite | 340 passed |
| Focused renderer | 64 passed |
| Additional diff and comparison tests | 95 passed, with overlap |
| Rust format, locked offline tests and Clippy with warnings denied | Passed. 119 standard and 122 with workflow comparison |
| Independent verification | 429 tests across 15 files, formatting, lint, dispatch isolation and protected files passed. Fresh strict comparison matched byte for byte. |
| Tauri 32 Rust Anything 6.1.0 | Lead and verifier independently exited 0. Fingerprint `bde5227f4993a77f`. Matched 48 recordings, 100 fresh and 50 perturbed at seed 32, 36 additional, 4 independent and 8 Git observations. Zero differences. Controls detected 18, 12 and 48. |
| Tauri 33 Rust Anything | Direct staging proof exited 0. Fingerprint `fb4ef27b347c2da2`. Matched 44 recordings and 58 Git cases. Zero differences. Controls detected 2, 2 and 1. The native strict run also verified these exact pinned results. |
| Base, workspace and Settings desktop smoke | Passed again after restart and signal tightening. Base retained 25 routes and one restart. Workspace observed four events. Settings verified reload, restart, no replay, unchanged checkout and source profile. |
| Ordinary package inspection | The non-comparison build used by the diff smoke passed manifest, resources, Node v22.12.0 ABI 127, arm64 app, sidecar and three module checks. No comparison driver or replay addon found. |
| Packaged diff | Both workflow and restart passed on the unlocked desktop, including split rendering and cleanup. |
| Workbench and staging desktop smokes | Passed twice on the visible desktop, including restart, replacement and deterministic shutdown. |
| Comparison | The predecessor delta, native fault injection, two collections, normal, strict and independent strict checks passed after the partial-render correction. |

## Verification and scope

The changed workspace test uses an actual index-to-worktree append and compares it with the registered Electron handlers. The renderer test “discards stale file requests on tab changes and displays index before working tree” also asserts split rendering when space permits. The comparison tests reject missing or wrong preview text, hidden alerts, inconsistent counts, swapped sides, stale refresh and forbidden controls. No hidden document or missing measurement counts as a successful pair.

The restricted route union is 63 of 214 commands, 7 of 24 events and 6 of 11 streams. There are 173 unavailable routes. The two new file reads are unique. The same two Git reads are shared with earlier isolated review. Before collecting the four improvements, the active and archived Tauri 34 baselines were byte-identical. Source digest following archival is `591c647766e6e55336b78455eef2a97f3837db716b1926da8f3d7edd2eda39e4`. No changes to Electron handlers, preload, shared contracts, migrations, Git service, pinned projections, Rust Anything references or the Electron oracle. Capability hash `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` and configuration hash `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b` match. No production root `src-tauri`.

## Initial repository gates and cleanup on 2026-12-17

`bash ci/harness-gates.sh` exited 0. Formatting, lint, type checking, Electron build, dispatch isolation and dependency verification passed. Vitest passed 3,924 tests across 337 files. The three skips were one Windows-only PTY case and two opt-in Yarn smoke cases. The advisory npm audit reported 53 findings (30 moderate, 16 high, 7 critical). Dependencies and the lockfile were left untouched. Existing AppLayout tests printed React act warnings. Tauri type checking, the inventory check, 47 final targeted tests, `git diff --check` and the root exclusion check passed. Protected SHA-256 values were rechecked.

No active comparison lease, owned shell process or new desktop session root remained. The new Cargo target had no tracked files, no open handles and the expected Cargo cache signature. Targeted Cargo cleanup removed 16,702 files (6.5 GiB reported by Cargo). Worktree disk usage fell from 9,586,144 KiB before cleanup to about 3,464,608 KiB. Pre-existing dependency caches and evidence were preserved.

## Files changed

Paths and line anchors refer to this implementation against the pre-edit working tree.

### Created

- `reports/tauri-35-files-and-git-changes-parity-implementation-report.md`
- `scripts/tauri-dev-shell-workspace-review.mjs`
- `scripts/tauri-workflow/baseline-tauri-34.json`
- `spikes/tauri-dev-shell/src-tauri/src/workspace_review.rs`
- `src/main/tauri/devShellWorkspaceReview.test.ts`
- `src/main/tauri/devShellWorkspaceReview.ts`
- `src/renderer/features/diff/DisposableWorkspaceReview.test.tsx`
- `src/renderer/features/diff/DisposableWorkspaceReview.tsx`

### Modified

- `docs/tauri-route-parity.md` near 61, 70
- `docs/tauri-workflow-comparison.md` near 25
- `reports/tauri-route-inventory.md` near 9, 25, 76
- `scripts/tauri-dev-shell.mjs` near 36, 686, 1237, 2781, 2808, 3026
- `scripts/tauri-dev-shell.test.ts` near 2074
- `scripts/tauri-route-inventory.mjs` near 27
- `scripts/tauri-route-inventory.test.ts` near 55, 61, 65
- `scripts/tauri-workflow-compare.mjs` near 234
- `scripts/tauri-workflow/baseline.json` near 3, 11, 16, 96, 101
- `scripts/tauri-workflow/scenarios.mjs` near 11
- `scripts/tauri-workflow/observations.test.ts` near 62
- `scripts/tauri-workflow/report.mjs` near 63, 66
- `scripts/tauri-workflow/report.test.ts` near 152
- `scripts/tauri-workflow/tauri.mjs` near 19, 226, 235, 270, 282, 299
- `scripts/tauri-workflow/tauri.test.ts` near 1, 98, 218
- `spikes/tauri-dev-shell/AGENTS.md` near 9
- `spikes/tauri-dev-shell/README.md` near 2
- `spikes/tauri-dev-shell/src-tauri/src/broker.rs` near 31, 153
- `spikes/tauri-dev-shell/src-tauri/src/lib.rs` near 22, 729, 877
- `spikes/tauri-dev-shell/src-tauri/src/supervisor.rs` near 36, 451, 495, 855, 1311, 1337
- `spikes/tauri-dev-shell/src-tauri/src/workflow_comparison.js` near 81, 93, 101, 117, 138, 144, 210
- `spikes/tauri-dev-shell/src-tauri/src/workflow_comparison.rs` near 57, 283, 331
- `spikes/tauri-dev-shell/src/transport.test.ts` near 10, 48, 62, 65, 71, 74
- `spikes/tauri-dev-shell/src/transport.ts` near 155, 652, 899, 957, 962, 974
- `src/main/tauri/devShellSidecar.test.ts` near 395
- `src/main/tauri/devShellSidecar.ts` near 89, 204, 530, 572, 607, 1016
- `src/main/tauri/devShellWorkspace.ts` near 649
- `src/renderer/app/AGENTS.md` near 3
- `src/renderer/app/AppLayout.test.tsx` near 365
- `src/renderer/app/AppLayout.tsx` near 46, 332, 1093
- `src/renderer/features/diff/AGENTS.md` near 3
- `src/renderer/features/diff/DiffView.tsx` near 22, 94, 293
- `src/renderer/features/diff/FixtureGitWorkbench.tsx` near 69, 72, 75, 83, 85, 170
- `src/renderer/features/diff/WorkspaceFileTree.tsx` near 23, 45, 83

## Issues and decisions

- The ordinary file tree needed an opt-in StrictMode guard to avoid duplicate first listings. The ordinary workbench passes a split preference through the existing view to Monaco. Electron and the earlier fixtures retain their previous defaults. The comparison checks actual painted text, making display availability the weakest remaining part of this proof.
- Heightened scrutiny applies to launcher and process lifecycle, filesystem and Git proofs, broker and transport, scoped renderer reads, and comparison packaging. The independent code reviewer accepted the corrections to Tasks 2–6. The verifier accepted the additional restart and signal fixes. The Tauri 35 decision below is separate from the Tauri 34 review.
- The locked console blocked the initial visual checks on December 17. The first comparison failed at clean cleanup and the packaged diff driver timed out at step 202. The next day’s visible session resolved this blocker.

## Native verification on 2026-12-18

The Mac was unlocked. Native Apple silicon was confirmed with process translation disabled. HEAD, working source digest, original ordered catalog and approved baseline matched the earlier checkpoint. The retry of the packaged diff smoke passed its workflow and restart phases. Both verified split rendering, refusal of stale results, original checkout and profile integrity, process exit and fixture cleanup.

The first normal comparison against Tauri 34 exited 1 as required. All 20 observations completed with overlapping peer readiness, offline execution, cleanup and no failures. The four changes below were the only improvements. All 20 Electron results and the other 16 Tauri results matched the approved values. Four pairs were already equivalent and twelve gaps remain. The sanitized JSON SHA-256 is `1acb25456477bae9a24d034bd4f8ca0781956ff1f38ca45bae7f1e3844039908`.

| Observation | Tauri 34 | Native result | Evidence |
| --- | --- | --- | --- |
| clean.files | capability-error | readme | Opened and closed the exact original text |
| changed.files | capability-error | readme | Verified the tracked addition in the literal preview |
| clean.changes | error-zero | clean | Resolved branch, both empty lists and explicit clean state |
| changed.changes | error-zero | modified | One unstaged file, no staged rows, both Monaco sides rendered before and after Refresh |

The new catalog test failed on both missing preview dependencies before the catalog change. Only the Files and Changes descriptions, scopes, next actions and dependencies changed. The resulting 20-row catalog digest is `b91538d55f7f4621325c3e454df70f2ea93c1e64176925ac21e424e1341ea8fa`. All 58 workflow and route tests passed. The separate fault build initially lacked the ignored package icon. The retry used the original icon in the private copy.

A temporary checkout copy with one extra character in the renderer preview ran the native changed workspace. The WebView returned `broken` for `changed.files`. Selection and the refreshed modified diff still succeeded. Against the frozen Tauri 34 Electron observations the comparator classified exactly that failure as a regression and exited 1. Native cleanup passed. This was a sensitivity check using an archived reference, excluded from paired evidence. The injected change was confined to the test copy.

The first independent collection recorded all 20 rows, simultaneous readiness, offline execution and verified teardown. Source SHA-256 was `0351dc9e28bfc2c6430ed93fbc6f61ee5b0672c19a8a28cbf0c9acd0b1c833d8`. A separate reviewer checked every reference cell and the four loss controls. The successor remained unchanged during both collections.

The second fresh collection matched the first byte for byte. Both candidate JSON reports had SHA-256 `97bcf14c82f934e0e47516edb8d11916ef861a1bb112620325a32e3afda4907f` and exited 0. The independent mapping reviewer checked the old delta, both candidate receipts, the coverage of the driver and the complete cell mapping. The manually proposed successor has SHA-256 `649b37465cfe1cd7c9d1eb146d81cbb50c27ed71731acaf9c7a10e4447c26d60`. Each of the four individual losses returned 1 with the new expectations. Unsafe and incomplete results returned 2 for each row. The archive remains unchanged.

The only additional files edited for the successor were `scripts/tauri-workflow/scenarios.mjs` near line 11 and `scripts/tauri-workflow/baseline.json` near lines 3, 11, 16, 96 and 101, plus the catalog regression in the existing observations suite and runbook updates. Formatting, lint, both type checks, inventory and the three focused groups passed with 154, 340 and 64 tests respectively.

### Successor gate checkpoint

The ordinary uninstrumented launch reached the development window process and supervised sidecar. The first ownership observer failed to match the open runtime database and the launcher removed its session. Resolving the macOS path and allowing startup to finish confirmed the database belonged to the intended sidecar. The desktop automation interface could not select the unbundled executable. No manual interaction is credited from process readiness. A single interrupt closed the owned launch with the expected signal exit and zero new roots left.

Rust formatting, Clippy, 119 base tests and 122 comparison tests passed. The separate pinned Tauri 32 rerun passed with zero differences, and detected 18, 12 and 48 changes in the respective controls. All six smoke commands passed in sequence. Base retained 25 routes. Workspace and Settings each recovered after one restart. The packaged diff and workbench exercised normal and restarted review. Staging passed workflow, before, prepared, after, replace-before and replace-after scenarios. A fresh check of the ordinary package verified the manifest, resources, arm64 executables and native modules, Node version and ABI, and exclusion of comparison code and replay dependencies. Default staging was restored.

### Recovery and first successor comparison

In a separate private test build, the changed workspace switched back from Changes, listed files again and refreshed. An owned sidecar was killed during a deliberately delayed preview. The pending reply, a stale preview and a request from a different window were rejected. A fresh list recovered through exactly one restart and both previews succeeded with cleanup. This test used archived Electron observations and is additional recovery evidence only.

The first successor run exited 1 with seven unchanged pairs, twelve known gaps and a regression on `changed.changes` (`broken`). Its JSON SHA-256 is `4afb025dadcff036310e7d4146ed1ef0eabed73c254f9f8f13d7b2b48c1370dd`. The redacted result does not distinguish an alert from incorrect painted text. A test author reproduced a false terminal failure when Monaco showed the heading before the added line on either mount. Both tests failed with 254. The comparison now waits for complete text if both sides show exact prefixes, using the original deadline. Other incorrect text and reversed sides still fail. All 15 driver tests passed. No change to shipped code, budgets, comparator outcomes or expected cells was needed for this fix.

The correction required a fresh comparison, candidate pair and review.

### Corrected driver and repeated collection

On the restored Tauri 34 catalog and expectation bytes the corrected driver gave exit 1 with the same four improvements, four unchanged pairs and twelve known gaps. Source SHA-256 was `62ae4e223e782de3cecbf07129a7490908f2be3fc80a6f8b4706f94a48682059`. The sanitized delta had SHA-256 `2f55d9d077d5c4fc579ae9ab70ef3a3281aec440689be3b0bea504da274b0a35`.

On the proposed catalog, two new collections exited 0 and produced identical 20-row reports with SHA-256 `500032ff28c53569f5842509516c013431f575a76fd232becdd7db735f91b437` and source `bb56f7897b7e6c3d27afe30a56ae6c3454ac83fb752b5ba7fd6926dcd4a5e883`. The independent reviewer reproduced the source digests, verified lifecycle and the full mapping, checked the bounded waiting behavior and replayed the four loss controls. The previously proposed successor bytes still matched exactly and were restored following review. Historical SHA-256 remained unchanged.

The focused suites passed with 157, 340 and 64 cases, including the three new comparison tests. Locked Rust tests passed with 119 default and 122 comparison cases. Clippy passed with warnings denied. All six desktop smokes, Tauri 32 parity, default staging and package isolation checks passed again.

### Successor evidence

The corrected normal comparison exited 0 with eight unchanged matches and twelve known gaps. It verified overlap, offline execution, teardown, the exact candidate source and catalog, and the proposed baseline. Every Electron observation and every other Tauri observation stayed unchanged. Report SHA-256 was `9485ab5a079a3638457904acb1182dadf5bd27ca78ceecded7aeb6edc90904d5`.

The strict invocation `npm run tauri:compare -- --with-rust` also exited 0 on those same inputs with all 20 observations identical and all lifecycle checks true. Report SHA-256 was `bd2c5a311646f485bc6281a511ead9c3130d5f5ee25f2288a5ef7adfcb577096`. The pinned Tauri 33 proof passed including the exact control counts. Rust Anything checked the reused Git projections. UI, ownership, filesystem and recovery evidence came from the separate tests.

The resume checkpoint started at the same HEAD, with 404 status entries and SHA-256 `31f69164ae089919c783009e409d44563442d45f414b4d15b14e38f9f5f6315f` over 1,599 files. Only the comparison driver, its tests, catalog, proposed baseline, runbook and this report changed during the resume. The remaining files matched the starting manifest.

## Verification and limitations

An independent verifier checked the archived observations against their original reports, recomputed the hashes and launched a new strict pair. It exited 0 without a retry and produced the identical strict JSON digest above. The separate Tauri 32 run also exited 0, with zero differences and all three control counts confirmed. The approved Tauri 34 baseline remains byte-identical. The locked December 17 attempt could not supply new pre-edit observations. The original comparison therefore relies on the authenticated earlier report for that historical state. Both fresh comparisons against its expectations used the current implementation.

The ordinary `npm run tauri:dev` launch and shutdown were verified separately. Desktop controls could only select a bundled app, so a temporary copy of the launcher started the verified uninstrumented debug package with ordinary synthetic setup. No changes to the repository launcher or grants were needed. In the pinned workspace the walkthrough opened the tracked README, checked the read-only text, closed the preview, switched to Changes and used Refresh. The expected branch, two zero counts and explicit clean state were present. Switching back, refreshing Files and reopening the preview worked. Closing the Files tool removed its content and reopening it showed the list without the old preview. The unrelated GitHub read warning remained visible in chat. A further interaction lost the desktop connection. The bounded wrapper timed out, delivered SIGINT and observed zero remaining new roots. These observations cover the packaged window. Direct interaction with the unbundled Vite window is unconfirmed.

`bash ci/harness-gates.sh` passed. Formatting, lint, type checks, 3,928 tests across 337 files, the Electron build, dispatch isolation and dependency verification passed. Three existing tests were skipped. The advisory audit reported 53 findings (30 moderate, 16 high and 7 critical). The subsequent 48 targeted cases passed. Route inventory, whitespace, original capability and configuration hashes, protected source checks and the production root exclusion all passed. The comparison lease, owned processes and disposable roots were absent. Default staging was restored. After checking ownership, Git exclusion and open handles, Cargo removed 13,906 new build files (5.7 GiB reported). Worktree usage fell from 8,945,132 to 3,463,108 KiB.

### Acceptance and review

- [x] The ordinary disposable grant supplies the two file and two Git reads with verified session ownership. Both previews, clean and modified state, negative controls, crash recovery and isolation were exercised.
- [x] The four-cell improvement was reproduced. Two matching candidates, normal, strict and independent strict results support the successor. All 20 Electron cells were preserved.
- [x] Both pinned parity checks, prior native smoke checks, protected hashes, cleanup, repository checks and independent technical review passed.
- [ ] Direct interaction with the unbundled development window remains unconfirmed. For a direct check, launch `npm run tauri:dev` and repeat the walkthrough above in Development.
- [x] Sebastian Romero approved the initial disposable checkout’s read boundary and the Tauri 35 comparison baseline.

## Human security review and baseline approval

On 2026-12-18, **Sebastian Romero** approved the Tauri 35 security boundary for disposable profiles and the updated comparison baseline. The approval covers read-only file listing, file previews, Git change lists and file diffs in the initial launcher-owned synthetic checkout. It excludes live profiles, user repositories, new write permissions and production cutover.

The approved baseline SHA-256 is `649b37465cfe1cd7c9d1eb146d81cbb50c27ed71731acaf9c7a10e4447c26d60`. At approval, the source, catalog, route inventory, baseline and all 20 observations matched the independent strict report. Only the four Tauri Files and Changes outcomes changed from Tauri 34. The baseline now records **8 matches and 12 known gaps**. The historical baseline remains intact.

The direct walkthrough of the unbundled development window remains open. The approval covers the disposable boundary and baseline only.

Production Tauri remains **NO-GO**.
