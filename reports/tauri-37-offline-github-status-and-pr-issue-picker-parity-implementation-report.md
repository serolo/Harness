# Implementation report — Tauri 37 Offline GitHub Status and PR/Issue Picker Parity

[Plan](../plans/tauri-37-offline-github-status-and-pr-issue-picker-parity-plan.md) · **Production Tauri remains NO-GO.**

**Closed on December 18, 2026.** Implementation, blocking gates and independent native verification passed. [Sebastian Romero approved the disposable security boundary and Tauri 37 comparison baseline](#human-security-review-and-baseline-approval). The ordinary disposable shell offers two searchable sample lists while GitHub is disconnected. Only branches can create worktrees.

| Task | Result |
| --- | --- |
| 1. Reference and failing tests | Passed |
| 2. Three synthetic sidecar reads | Passed |
| 3. Broker, transport and lifecycle | Passed |
| 4. Banner and read-only picker behavior | Passed, including the ordinary walkthrough |
| 5. Rust Anything parity | Passed with all controls detected |
| 6. Paired delta and private packaged checks | Passed |
| 7. Candidate mapping and verification | Both modes and independent reproduction passed. Sebastian Romero approved the disposable boundary and baseline |

The following checkpoints preserve the order of the work. See [final acceptance](#final-acceptance) for the current decision.

## Checkpoint 1 — Runtime and driver

Implementation in progress. The last approved comparison is Tauri 36. The offline path is restricted to the ordinary launcher-owned disposable Development checkout. Real credentials, connections, network calls and creation from PRs or issues remain outside scope.

### Orchestration

The team flag was enabled but TeamCreate was unavailable. The lead coordinated parallel subagents. `test37` independently authored failing tests, `native37` owned the Node and Rust boundary, `ui37` owned the transport and renderer, and `parity37` owns the offline replay. The lead owns comparison evidence and private package probes. `review37` independently challenged the implementation. Native reproduction and separate named human approval remain pending.

### Reference and validation

- Before edits HEAD was `23e683189b4e7517b0878961e263195803890341` with 421 existing status entries, approximately 167 GiB available and no observed active Tauri build. The source, inventory, catalog and baseline matched the Task 1 pins. The new paired run produced SHA-256 `04760e6da4854230215a11f494f3751eecd0cb20e97f4afa4e39103a84dfa7a5`, identical to the approved normal report. It recorded 10 matches, 10 known gaps, offline overlap and cleanup. The archived Tauri 36 baseline is byte-identical.
- Six failures across four suites reproduced the previous behavior. A separate inventory assertion failed before the scope split. After implementation 625 tests passed across 12 focused suites and 134 default Rust tests passed. The inventory keeps the same totals, with three routes shared between synthetic and authenticated sessions and four exclusive to the authenticated fixture.
- Independent review reproduced false positives for an unrelated workspace, invisible evidence, a Connect action and an invalid role. It also found that Retry on a read failure counted as an unsafe action. All five regression cases failed before the driver changes. The repaired driver and packaged probe assertions passed 32 tests. A separate test checks the composer's issue picker remains disabled.

Next run the standalone parity proof and private packaged fault and recovery probe, then compare with the unchanged Tauri 36 catalog. No new expectations or approvals yet.

## Checkpoint 2 — Parity and review

The independent reviewer confirmed the corrected comparison rejects all five false positives or misclassifications. Format, lint and type checking passed. The verification adapter initially rejected two held-out JSON inputs where JavaScript accepted integral decimal values. Normalizing representable integers in the verification adapter and matching the Rust edition allowed the production projection to remain byte-identical. No seed or threshold change.

- Rust Anything 6.1.0 with Node 22.12.0 and seed 37 reproduced fingerprint `04a713c3ad221041`. The recording digest is `4ca3014c086359483c162ada8365894b26be7c5a74243a897a65779fc71560d8`.
- Initial and restored runs passed 54 recordings, 100 fresh inputs, 50 perturbations, 8 independent cases and 16 invalid cases. Zero differences or dropped cases. Removing author matching, accepting prefixes and retaining PRs in issues produced 2, 1 and 26 detections respectively. This checks the real Rust projection plus a test-only port of renderer filtering against the client and dialog implementations.
- The first private package build omitted TypeScript project configurations. A frontend-only preflight reproduced the missing shared configuration, then passed after all referenced configs were copied. No installed profile, app configuration or native capability changed.

## Checkpoint 3 — Packaged fault and recovery

The package builder uses both earlier spike icons. The private copy now includes both. Its original directory-name filter also excluded nested SQLite build products. The new copy excludes only the top-level Tauri build and generator directories and verifies the complete resource tree before building. The normal launch and native policies are unchanged.

The private arm64 package passed. In the clean session a deliberately wrong visible title produced exactly one broken observation. The changed session held a real reply during cancellation, rejected a wrong window, lost delivery authority after an actual WebView reload, then killed the sidecar between read and delivery. A visible read error preceded explicit Retry and exactly one replacement. No paired run uses those fault hooks. Both sessions shut down and passed ownership, seal and residue checks. The workflow feature suite passed 137 Rust tests and 83 focused tooling tests passed.

Next read the paired delta against the archived Tauri 36 expectations and verify all cells before changing the catalog.

## Checkpoint 4 — Original expectations

The reference comparison exited 1 as required. The only improvements were `clean.github` from reads-denied to disconnected, `clean.prs` from absent to offered and `clean.issues` from absent to offered. All 20 Electron and 17 other Tauri cells were unchanged. Overlap, offline checks and cleanup passed. No failures, 10 unchanged matches and 7 known gaps. Delta SHA-256 `e81b59db9674d680dc31c51e0b2c713abf7700704b393856befce175c88decc1` on source `cecb7c360c9beaa9550a8c2de8ae7b28a579b83a2da0704c31242901836d4438`.

Only after that result did the three scenario descriptions, scopes and guidance change. The 75 catalog and comparison tests passed. The new catalog digest is `e130f2fe1ba4e4001185a415ddd5a3665756016b472c3a28257567cfbf4f2471` and inventory digest is `43042409f6e5db6fa847eeb59b3c4a5fbb470b940dfffc17b75d6e49a0884a4c`. Next check the two candidates and request independent technical mapping review.

## Checkpoint 5 — Candidate review and ordinary walkthrough

Two separate candidate runs each exited 0 with 20 observations and identical JSON SHA-256 `f75fd41ecf6ee4fc345fa504cdef57a5765d47e577e27cdd2c8372ac2a85d9b9`. The measured source digest is `23c8bbda8c6ce5f6c1c53d65914ef4ed8524aa35644183192255d338d359d0dd`. Independent reviewer `review37` reconstructed both source digests and confirmed the mapping, isolation and cleanup. After that review only the three Tauri outcomes and catalog digest changed in the [proposed baseline](../scripts/tauri-workflow/baseline-tauri-37.json). SHA-256 `b0d0b943ee555d63ea30900f2547de981b52a1f7580338ab38c1ed123e323d2d`. The [Tauri 36 archive](../scripts/tauri-workflow/baseline-tauri-36.json) remains the last approved reference.

The lead exercised unflagged `npm run tauri:dev` through the owned native process's macOS accessibility tree. Development showed the disconnected banner. PR author and exact-number searches each narrowed two samples to one. A miss reached the empty state. Switching to Issues reset the filter, issue text narrowed the list and a miss showed the empty state. Sample rows and Create were disabled. Cancel and reopen restored Branches, and choosing main enabled Create. The walkthrough stopped before creating a worktree. Usage and Metrics showed distinct expected totals. Changes refreshed and Files opened the README. The app did not take keyboard focus, so a timestamp-only touch of the shell HTML triggered a verified Vite full-page reload. The disconnected banner and both disabled sample lists were observed again. The launcher reported exit 1 for intentional SIGINT. No Tauri process remained. This walkthrough is separate from human approval.

The full serial validation sequence is running. Next verify its receipts, protected files and cleanup and obtain fresh independent native verification.

## Checkpoint 6 — Serial validation

The proposed baseline hash matched the independent review. Format, lint, both TypeScript checks, inventory and the three focused Vitest batches passed (176, 402 and 220 tests). Rust formatting, 134 ordinary tests, 137 comparison feature tests and all-target Clippy with warnings denied passed. The staged Node runtime is arm64 v22.12.0, ABI 127.

The full gate repeated the picker proof with receipt SHA-256 `26783ac136ced986f14df5cedb467e4db1118c4fd511d714f6e8a8a60cc031b6`. It reproduced the Tauri 36 analytics and Tauri 32 Git workbench pins. The new packaged recovery and corruption proof passed again. The base smoke retained 25 routes and one restart. The workspace smoke passed. Continue the planned sequence through the remaining native smokes, normal and strict comparison and repository gate. No human approval has been recorded.

## Checkpoint 7 — Prior modes and normal comparison

The Settings, Git diff, Git workbench and Git staging smokes all passed. The diff and workbench checks include restart, stale rejection and deterministic shutdown. Inspection of the ordinary package confirmed arm64 for the app, staged Node and all three native modules. No comparison driver, replay addon, picker verification tooling or private fault marker was found in that package. The protected manifest matched. Default staging was restored.

The normal paired comparison exited 0 with 13 unchanged matches and 7 known gaps. Strict comparison, repository gate and independent verification follow. The reference remains proposed pending named approval. Production Tauri remains NO-GO.

## Files and ownership

| Area | New files | Updated files |
| --- | --- | --- |
| Sidecar | `src/main/tauri/devShellOfflineGithub.ts` and its tests | `devShellSidecar.ts` and dispatch tests |
| Native boundary | `offline_github.rs`, `offline_github_projection.rs` | Development shell `lib.rs`, `broker.rs`, `supervisor.rs` |
| Renderer | Sidebar `githubPicker.ts` and its tests | Dialog, chat banner, composer, transport and navigation tests |
| Verification | Picker replay crate and runner, private recovery probe, smoke and runner tests, Tauri 36 archive | Driver JS, workflow tests, Vitest discovery, inventory, three catalog entries and proposed baseline |
| Documentation | This report | Sidebar and shell agreements, development README, route matrix and comparison runbook |

The renderer guard also covers the composer's previously available issue shortcut. Tests for the new scripts required explicit inclusion in the Vitest project. The recovery probe is compiled only into a private verification copy. No shared contract, schema, preload, Electron handler or authenticated GitHub integration change was required.

## Comparison evidence

| Run | SHA-256 of sanitized JSON | Verdict |
| --- | --- | --- |
| Normal | `1296c50d6a5a698c966aaa4e70b6dcaf00d6da58118382cfb8ab29e1e19fdf63` | Exit 0 |
| Strict with pinned Tauri 33 proof | `cafb300a43c6a2e0904428ec912719ad110a9f8f99f54dbff86b51c7e36a5d5b` | Exit 0 |

Both checks reproduced the proposed source, inventory, baseline, catalog and all 20 paired observations. Both reported 13 matches, 7 known gaps, zero regressions, offline operation, overlapping peers, successful cleanup and no failures. The seven gaps cover the Browser control, project registration, project-folder location, Agents, Environment, Integrations and the ordinary chat composer. The result measures only the fixed workflow checks. It does not measure overall feature completeness or authenticated GitHub functionality.

## Repository gate and heightened scrutiny

`bash ci/harness-gates.sh` passed. The full suite recorded 4,036 passing tests and three existing skips across 343 passing suites and one skipped suite. The Electron build, dispatch isolation, dependency verification, inventory, whitespace and protected-file checks passed. All 123 protected hashes still match, including the frozen contracts, preload, Electron handlers, migrations, GitHub integration, historical references and native configuration. The measured source digest was unchanged after the gate. Default staging was restored. No production root `src-tauri` exists.

The non-blocking npm audit reported 53 vulnerabilities (30 moderate, 16 high and 7 critical), matching Tauri 36. No dependency upgrade or audit fix was attempted. The IPC, sidecar lifecycle, workspace ownership, credential separation and packaged verification changes require separate human review. The technical review and walkthrough do not authorize production use.

## Independent verification and cleanup

Independent verifier `verify37` reported **PASS** after fresh staging, a new arm64 package, an independent failure and recovery run, the standalone picker proof and a fresh strict comparison. The picker receipt and strict report each reproduced the lead's SHA-256 byte for byte. The strict run included the Tauri 33 Git proof with fingerprint `fb4ef27b347c2da2`, 44 recordings and 58 Git cases. All 20 observations and input hashes agreed. No owned shell processes or temporary session roots remained.

The verifier also passed 271 tests across seven files, dispatch isolation, inventory and whitespace checks. Twelve simulated losses or invalid observations, six invalid candidates and twelve forged report rows were rejected as expected. The normal Vite walkthrough and full repository gate are lead evidence.

The ordinary Cargo target was absent at entry. After all jobs stopped, the lead verified its identity, Cargo cache signature, ignored status, absence of tracked content and absence of open handles. Targeted Cargo cleanup removed 12,346 generated files (5.9 GiB reported). The protected manifest still matched. A subsequent development launch will rebuild the Rust target.

## Final acceptance

- [x] Working read-only offline picker and disconnected status in ordinary development, including reload and branch-only creation availability.
- [x] Existing authenticated fixture isolated. No live access, new route, native permission or shared contract change.
- [x] Packaged failure, cancellation, stale delivery, crash recovery and cleanup checks passed.
- [x] Rust Anything parity and negative controls passed.
- [x] Reviewed three-cell delta, two identical candidates, normal and strict 13/7 results and all blocking gates passed.
- [x] Independent fresh native verification.
- [x] Sebastian Romero separately approved the Tauri 37 disposable security boundary and comparison baseline.

## Human security review and baseline approval

On December 18, 2026, **Sebastian Romero** approved the Tauri 37 security boundary for disposable profiles and the updated comparison baseline. This covers the offline disconnected status and read-only synthetic pull request and issue pickers. It excludes live profiles, credentials, GitHub network access, mutations, account management, browser actions and creating workspaces from pull requests or issues.

The [approved baseline](../scripts/tauri-workflow/baseline-tauri-37.json) has SHA-256 `b0d0b943ee555d63ea30900f2547de981b52a1f7580338ab38c1ed123e323d2d`. Compared with the [Tauri 36 archive](../scripts/tauri-workflow/baseline-tauri-36.json), `clean.github` changed from `reads-denied` to `disconnected`, and `clean.prs` and `clean.issues` changed from `absent` to `offered`. All 20 Electron outcomes and the other 17 Tauri outcomes stayed the same.

At approval, the source, catalog, inventory and all 20 observations matched both candidates, the normal run and both strict runs. The three comparison reports matched the approved digest and confirmed **13 matches, 7 known gaps and zero regressions**. All five runs confirmed offline operation and cleanup.

**Production Tauri remains NO-GO.**
