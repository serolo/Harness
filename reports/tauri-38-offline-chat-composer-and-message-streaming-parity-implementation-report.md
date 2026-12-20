# Implementation report — Tauri 38 Offline Chat Composer and Message Streaming Parity

[Plan](../plans/tauri-38-offline-chat-composer-and-message-streaming-parity-plan.md) · **Production Tauri remains NO-GO.**

## Current status

**Tauri 38 closed on December 18, 2026.** Technical and independent native verification passed. [Sebastian Romero approved the disposable security boundary and the Tauri 38 comparison baseline](#human-security-and-baseline-approval).

| Plan task | Evidence |
| --- | --- |
| 1. Reference | Verified original catalog, archive and all 20 paired observations |
| 2. Storage and session | SQLite integration tests and independent packaged DB checks passed |
| 3. Native supervision | Both Rust suites and Clippy passed, including status ownership after navigation |
| 4. Existing composer | Renderer and packaged tests passed. Unflagged Vite walkthrough passed |
| 5. Rust Anything | Pinned and ordinary parity and deliberate faults passed |
| 6. Recovery and comparison | Packaged recovery and GitHub passed. The revised original delta passed |
| 7. Candidate and closure | Two matching candidates, technical review and serial gate passed. Independent native verification passed. Sebastian Romero approved both decisions. |

Run `npm run tauri:dev` on Apple silicon. Select Development and look for **Offline simulated chat**. Use only test messages. The local script returns a fixed reply. Quitting removes the temporary conversation.

## Final verification evidence

Only the Tauri value for `clean.chat` changed, from `composer-disabled` to `completed-reloaded`. Both apps selected Development, submitted a message, completed the scripted response and reloaded the persisted transcript. All 20 Electron observations were preserved. This measures offline interactions only.

| Check | Result |
| --- | --- |
| Two separate candidates | Byte-identical JSON and Markdown, 20 observed pairs each |
| Normal and strict comparisons | Both exited 0 with 14 matches, 6 gaps, 0 regressions, 0 failures and no restarts |
| Remaining gaps | Browser tools, project registration, workspace location, Agents, Environment and Integrations |
| Packaged recovery | Ten launches, four crashes, two deliberate corruptions, cancellation and forced interruption, reload, workspace departure, checkout revocation and shutdown |
| Unflagged development | Three messages, interruption, reload, fresh launch and adjacent tools passed. Separate packaged check confirmed a concurrent live terminal |
| Rust Anything | No differences. All three deliberate faults detected |
| Native tests | 139 ordinary and 142 comparison-feature tests passed, formatting and Clippy passed |
| Repository gate | 4,093 passed and 3 skipped. Format, lint, typecheck, build, dispatch isolation and dependency verification passed |
| Advisory | 53 existing dependency findings, including 7 critical. No dependency changes |
| Review | All five new visibility cases and the earlier eleven negative checks passed. The reviewer rejected all 18 replay and substitution attempts and four unrelated protected grants |

The full serial gate passed before the last verification-only correction. The technical reviewer confirmed the correction touched only the private driver and its tests. All affected checks were repeated, including 120 focused tests, the native suites, both private packages, the original one-row improvement, both candidates, both final comparisons and the full repository gate. The unflagged walkthrough and earlier fixture evidence apply unchanged.

| Final input or report | SHA-256 |
| --- | --- |
| [Approved Tauri 38 baseline](../scripts/tauri-workflow/baseline-tauri-38.json) | `e7ff90636934425cb7149f6865f8d6e6444123da012235c1be958a40f9d32ae1` |
| [Tauri 37 archive](../scripts/tauri-workflow/baseline-tauri-37.json) | `b0d0b943ee555d63ea30900f2547de981b52a1f7580338ab38c1ed123e323d2d` |
| Source | `f00ab074557dff77562e8b7aaea200091fe0d5ee92a46d9c6e5e129ff0109d79` |
| Catalog | `dd91431d7a29217bad11dbf40e5ffff90eaa7876928305a609e1fd53f2b73ed5` |
| Inventory | `d5a8c30a648cacb377a8e1f1530f46b2f8ada26af9860c5df05631aa44f9f2a8` |
| Original delta | `d5f3460718ea57c3b2d284e8014d353c05fe718b103d3bfa21819bec962de5f9` |
| Both candidates | `145fdba493f360e8879b12eb3fdfc91bc3f2d57eebfdd39721bc410958e8c8d0` |
| Normal | `922400b044b4527de05d1259afea517cbb4eb75e673c78461a36bafe59ae83a1` |
| Strict | `2bab61d8397035969ed2bdcd3918213f7f3c1e2af9ecae5815d2329afa871fe7` |

## Independent native verification

The independent verifier rebuilt the private package on Apple silicon and verified the arm64 app, Node sidecar and all three native modules. All ten launches passed. The packaged smoke output matched SHA-256 `db821f71f62f8f8d1badd836aa8e2ad09cd19b2b2873c667349b67e879c41b4d`. Rust Anything reproduced `7a67f778738fde7d2aa1298212723fc395cc24dd3181108b0584d8624de60627` with zero differences. The strict run exited 0 and reproduced the final JSON and Markdown byte for byte. All 1,132 source inputs and all 118 protected checksums matched.

The verifier ran 100 tests in five suites, checked dispatch isolation, and confirmed rejection of five copied publications, 40 forged proofs, four prohibited grants and 20 malformed handshakes. The verifier also rejected each of the five earlier visual defects on both submission and restoration. The expected visible transcript passed both checks.

Default staging was restored. No session roots, owned processes, active lock or root production directory remained. After verifying ownership, no tracked files and no open handles, the lead cleaned only the Cargo target created during this run. Cargo reported 19,091 build files removed. The next development launch will rebuild that cache.

## Human security and baseline approval

**Security boundary approved.** On December 18, 2026, Sebastian Romero approved offline simulated chat only in the launcher-owned Development workspace of a disposable profile. This covers bounded temporary SQLite storage, synthetic streaming, cancellation and forced interruption, reload, supervised restart and cleanup. Live and imported profiles, real providers, credentials, network access and external tools remain outside this approval.

**Comparison baseline approved.** Sebastian Romero approved the [Tauri 38 baseline](../scripts/tauri-workflow/baseline-tauri-38.json) with SHA-256 `e7ff90636934425cb7149f6865f8d6e6444123da012235c1be958a40f9d32ae1`. Compared with the [Tauri 37 archive](../scripts/tauri-workflow/baseline-tauri-37.json), only Tauri’s `clean.chat` changed from `composer-disabled` to `completed-reloaded`. All 20 Electron outcomes and the other 19 Tauri outcomes stayed the same.

At approval, both candidates, the normal run and both strict runs matched the source, catalog, inventory and all 20 observation pairs. All five recorded offline operation and cleanup. The normal and strict comparisons confirmed **14 matches, 6 known gaps and zero regressions**. Production Tauri remains **NO-GO**.

## Implementation inventory

| Area | Added | Updated |
| --- | --- | --- |
| Disposable storage and lifecycle | Ordinary chat seed, session and SQLite tests in `src/main/tauri` | Launcher, sidecar and tests, stream engine, seed, store, workspace mutation and checkout checks |
| Native ownership | `ordinary_chat.rs` | Broker, stream validator, supervisor, registration, offline launch and private comparison in the development shell |
| Existing renderer | `ChatPanel.ordinaryChat.test.tsx` | Transport and tests, AppLayout and navigation tests, ChatPanel and fixture stream hook |
| Reproduction | Ordinary parity runner, session and trace inputs, recovery runner, SQLite probe, switch helper and tests | GitHub smoke, workflow coordinator, observation verification, native driver, catalog, inventory and test discovery |
| Documentation | Tauri 37 archive and this report | Shell README, shell and renderer working agreements, comparison guide, route parity guide and generated inventory |

The independent test authors were tests38, checks38 and mixed38. The probe was written by probe38 and the parity runner by parity38. The first technical reviewer was review38. Coders retire38, pair38 and switch38 addressed follow-ups on terminal status, paired authority and workspace departure respectively. The lead integrated the launcher, native evidence, comparison, private driver and gate. The system build used macOS 26.7.3 arm64, host Node 22.23.4, npm 10.9.9 and Cargo 1.100.0.

The review covers IPC and owner binding, synthetic SQLite writes and reconciliation, the supervised sidecar, disposable checkout checks, terminal concurrency, offline enforcement, packaging and proof publication. No new public contract, provider access, migration, release or capability is intended. Rollback requires the Tauri 37 implementation, catalog, comparison protections and approved archive together. Regenerate the inventory and default staging, then verify the disabled composer, standalone stream fixture and original 13/7 comparison.

## Verification history

<details>
<summary>Checkpoints, prior failures and superseded measurements</summary>

### Checkpoint 1 — Reference and integration

Implementation in progress. Tauri 37 remains the approved comparison. No Tauri 38 human approval has been recorded.

The team flag was enabled and the team tool was unavailable. The lead coordinated parallel subagents. Independent test author `tests38` covered ordinary SQLite, transport and ChatPanel. Coders `node38`, `native38` and `ui38` own the Node session, native broker and renderer respectively. The lead owns launcher, comparison and evidence integration.

At entry HEAD was `23e683189b4e7517b0878961e263195803890341` with 436 existing status entries, 166 GiB available, no ordinary Cargo target and zero matching temporary session roots. The source, inventory, catalog and approved Tauri 37 baseline matched the five checksums in Task 1 including the prior strict receipt. The two earlier candidates and three normal or strict reports agreed on all 20 pairs. Staging produced arm64 Node 22.12.0 ABI 127. A fresh normal comparison reproduced SHA-256 `1296c50d6a5a698c966aaa4e70b6dcaf00d6da58118382cfb8ab29e1e19fdf63` with 13 matches, 7 known gaps and clean teardown. The [archive](../scripts/tauri-workflow/baseline-tauri-37.json) is byte-identical to the approved reference.

Before implementation, two ordinary tests failed for the expected missing textbox and denied tab list, with 253 passing. The new expectation-only comparison test failed independently. The new ordinary seed uses existing migrations because the default synthetic seed contained only project and workspace tables. No live migration is involved. The initial six-suite Node check passed 152 tests. The first comparison and inventory batch passed 84 tests.

Next verify the integrated renderer, ordinary chat comparison, packaged recovery and parity. Preserve all existing developer changes and the approved catalog until the measured delta.

### Checkpoint 2 — Packaged fault isolation

The supervised Node, native bridge and renderer are integrated. The first Rust parity run matched pinned history and streaming plus seed 38, including all three negative controls. Rerun after the final probe refinements. The first exploratory clean run returned unverified for chat. A private package subsequently rejected wrong visible output and missing readback. The first three crash barriers recovered and passed independent SQLite checks. Recovery after the final commit timed out. Next isolate that state and repeat the packaged proof. The first technical review identified a missing status update on switch and insufficient binding between comparison peers. The active baseline remains unchanged. Native builds use owned temporary roots, and logs and the hash manifest stay in private scratch.

### Checkpoint 3 — Review corrections

The first review by review38 identified peer substitution, loss of the departing workspace status, error handling before tabs mount and incomplete checkout and multitasking coverage. Independent red tests reproduced the first three findings. The comparison now requires the coordinator's complete immutable pair after successful teardown. The supervisor tracks the final status separately from cancelled text. A visible error or uncertain turn is classified before waiting for tabs. The comparison test author passed 86 cases after the fixes. In a fresh private build the completion barrier recovered, Stop and Force and active reload and shutdown passed raw SQLite assertions. Changing the disposable worktree directory mode, then restoring it and checking its seal apart from the expected change time, replaced the direct guard simulation. Next finish the full crash series, test concurrent terminal and workspace departure, then rerun the private GitHub probe. Only the disposable worktree is used. No baseline update yet.

### Checkpoint 4 — Recovery driver stopped

A second private run stopped on code 252 on recovery after the prompt commit. The earlier attempt passed that barrier and timed out at a different one. All four barriers have passed individually across runs, which does not meet the requirement for a complete pass. Stop this dependency here and isolate the waiting stage before further attempts. No change to deadlines or expected rows. Default staging and the approved Tauri 37 baseline are intact. Next run the independent paired picker regression and native unit checks.

### Checkpoint 5 — WebView isolation

The Task 6 test batch passed 106 tests. In the first private GitHub probe the native window visibly completed the reply but the paired chat step did not verify. A separate diagnostics build now differentiates WebKit callback timeouts, obscured application windows, input, restart and pending transcript stages. A positive private Send and reload passed, including retirement of the initial registration and readback in the next document. The started-window recovery then completed. A new isolated second project appeared in the sidebar but did not list its synthetic workspace. Next verify the ordinary packaged terminal and chat together and correct the second workspace seed before repeating all packaged assertions. The private proof never publishes a passing comparison.

### Checkpoint 6 — Concurrent ordinary packaged terminal

Rust formatting, 139 ordinary and 142 comparison-feature tests and strict Clippy passed. A separate private launcher used the ordinary packaged debug executable with the ordinary disposable seed and no comparison driver. Using macOS accessibility on that window, the lead selected Development, opened the terminal, typed a sample and pressed Send. The UI showed working, a partial reply and Stop, then the complete reply and Send. The terminal stayed open. During a second sample, Stop produced one interrupted turn alongside the completed one. The same local shell was a child of the packaged Node sidecar during both operations. The window closed cleanly, the launcher confirmed unchanged source, and all three processes exited. This separate check preserves the paired driver's process restrictions. The new private secondary project now provides the non-null projection needed for a live sidebar row. Next repeat the private recovery package.

### Checkpoint 7 — Full private recovery series

One packaged arm64 series passed all ten launches. The read-only probe independently validated the current DB and WAL copies at the four barriers and after exit. That included the exact interrupted prefix, the completed but unannounced turn and a single later user-initiated message. The second disposable project used a non-null projected placeholder with no actual path or terminal authority. The working sidebar status changed to ready on departure, and returning showed one interrupted turn without exposing content on the other project. The proof also covered the positive reload, both deliberate corruptions, duplicate submission, graceful and forced stops, shutdown with a live stream and directory permission revocation.

The diagnostic series recorded WebKit hidden during the streaming interaction. Bringing only the private verification window above covering windows restored observation within the existing deadline. This does not prove the cause of every earlier timeout. Moved the visibility correction to the private comparison driver after peer handoff. Removed the extra diagnostics. Repeat in the full gate. Next run the private GitHub recovery and the normal comparison against the original catalog.

### Checkpoint 8 — Original delta and freeze

The updated private GitHub probe passed with its sole deliberate picker fault, cancellation, one restart, reload and cleanup. The original Tauri 37 catalog and baseline then returned the required exit 1. The normal report SHA-256 was `7929f6067c3c8801025ab63631a7b830922b3ad68d1486c728f70612d040c3d9` at source `617d31e783baf85a66121c2c675e4cfce4f7c4572c57e82f7ddd32754004589f`. Direct reconstruction of every observation confirmed only `clean.chat` improved. Both peers reported `completed-reloaded`. There were 13 unchanged matches, 6 known gaps, no failures and one candidate improvement. After that proof only the chat action, route metadata, scope and follow-up guidance changed in the catalog. No baseline edit. Next require two complete matching candidates and technical review.

### Checkpoint 9 — Visible transcript review

The second technical pass confirmed all four original corrections and reproduced a false match for partially hidden or extra content. One preliminary candidate had finished and is excluded. Restored the exact Tauri 37 catalog before implementing the correction. Eleven tests failed against the earlier probe. After requiring a single painted title and a single plain paragraph in each unique message wrapper, 115 focused tests passed. Rerun the private packages, original delta and both candidates from this revision. Keep all historical receipts separate.

### Checkpoint 10 — Updated packaged evidence and locked desktop

Both revised private packages passed with the strengthened painted text checks. All four crashes, both corruptions, active reload, shutdown, switch and invalid checkout passed together. Rust tests repeated at 139 ordinary and 142 feature-enabled with formatting and Clippy green. Before the revised comparison finished, macOS reported the desktop locked. The resulting exit 2 with clean-session and cleanup failure is excluded. A subsequent inspection found no surviving development shell or sidecar, active comparison lock or matching temporary session directory. This inspection cannot replace a successful authenticated shutdown. The Tauri 37 baseline and catalog are still active. Source before catalog change is `9770b7de5b8e7c2b283e8c481aed5caf80bbd65b0d6d62007de1949319b7ac96`. After unlocking, repeat `npm run tauri:compare` and require the sole chat improvement before collecting candidates.

### Checkpoint 11 — Headless checks

The technical reviewer independently replayed twelve visible, hidden and extra-content cases on submission and reload. All twelve passed. Candidate and final native verification remain separate. The three focused batches passed 260, 400 and 219 tests. Format, ESLint, the root and development-shell type checks, inventory, whitespace checks, all 118 protected hashes, the capability and app configuration checks and the absence of production root `src-tauri` passed.

The final pinned Rust Anything 6.1.0 receipt including the trailing newline hashed to `7a67f778738fde7d2aa1298212723fc395cc24dd3181108b0584d8624de60627`. Stream fingerprint `19140c474d178293` matched 48 recordings. History fingerprint `f3dfeedb6d998d51` matched 30. Both matched 100 fresh and 50 perturbed cases with seed 38. The runner also checked 24 independent traces, three database turns, seven titles and ten rejected inputs with zero differences. Negative controls detected 12 reordered streams, 6 stale stops and 20 foreign histories.

### Checkpoint 12 — Repository gate

A preliminary `bash ci/harness-gates.sh` exited 0 with 347 suites passing, one skipped, 4,088 tests passing and three skipped. Electron build, dispatch isolation and dependency resolution passed. The advisory audit reported 53 findings, 30 moderate, 16 high and 7 critical, unchanged from Tauri 37. No dependency changes were made. Both ordinary packaged executables and all three staged native bindings were arm64. No private driver, control or challenge markers were found in the ordinary staged sidecar. The complete serial gate is still required after candidate review.

### Checkpoint 13 — Desktop restored

Tauri 26, 27, 29 and 30 parity reran with zero differences. macOS subsequently reported an unlocked console. The strengthened original comparison returned the required exit 1 with SHA-256 `34a15ef6126bc74c3d1fb7a65b125a147eb6685c401470f2473c3e237ea91a3a` at the source, inventory and approved catalog recorded above. Exact recomputation against the archive verified 13 unchanged, six known gaps and only the chat improvement. This replaces the earlier unsuccessful locked run and preliminary candidate. Both fresh candidate sessions must use the updated catalog.

### Checkpoint 14 — Reproducible candidates

Both fresh candidate processes exited 0. The JSON reports were identical with SHA-256 `88bc519e28410c4a7b3acda2d30a1d67f207e63c0efe02c0e340a7591c89f005`. They recorded 20 complete pairs, 14 equivalent outcomes, six gaps, simultaneous readiness, offline operation and cleanup. Reconstructed SHA-256 values independently using tracked and untracked source bytes, the ordered scenario catalog and the generated inventory.

| Input | SHA-256 |
| --- | --- |
| Source | `b230b5ede398e22acd9a4c59a9fc261de7722318a1f7326bdf3423c974db8745` |
| Catalog | `dd91431d7a29217bad11dbf40e5ffff90eaa7876928305a609e1fd53f2b73ed5` |
| Inventory | `d5a8c30a648cacb377a8e1f1530f46b2f8ada26af9860c5df05631aa44f9f2a8` |

The original 20 Electron outcomes and the other 19 Tauri outcomes were unchanged. The six remaining gaps concern browser tools, project registration, workspace location, Agents, Environment and Integrations. The match applies only to the scripted offline workflow. Technical review and the ordinary walkthrough are next.

### Checkpoint 15 — Technical review and walkthrough

The reviewer independently recomputed both candidate digests, matching Markdown, the prior and proposed source digests and every row. All 18 replay or mixed-pair attempts and four unrelated protected grants were denied. The technical recommendation was to change only the catalog digest and the Tauri value for `clean.chat`. The manually edited [proposed baseline](../scripts/tauri-workflow/baseline-tauri-38.json) has the independently predicted SHA-256 `e7ff90636934425cb7149f6865f8d6e6444123da012235c1be958a40f9d32ae1`. This is not human approval.

The lead exercised two real unflagged `npm run tauri:dev` processes through their macOS accessibility trees. Development opened disconnected with one Untitled tab and the offline label. The first send showed working, a partial reply and completion. Stop during a second send kept the first fragment and showed interruption. Touching the shell HTML timestamp triggered a Vite page reload. Both prompts, a completed response and the interrupted prefix were restored once each. The third send completed in the original tab. The branch list showed main and allowed selection. PR and issue filters each narrowed two sample rows to one. Cancel returned to Development. Usage showed four turns and 600 input tokens. Metrics showed three turns and 150. Files opened README, Changes was clean, the terminal showed Local and Settings opened General and Appearance. No real provider, registration or worktree creation was attempted. Closing and reopening gave an empty unnamed conversation with no earlier sample text. Both launches exited 0 with no surviving process or temporary session. The full serial gate has started.

### Checkpoint 16 — Serial verification

The post-review gate repeated the focused checks, both Rust suites and the Tauri 25–28 standalone parity and packaged checks. The remaining standalone modes and native regressions run serially. Keep default staging and verify the original protected inputs before closing.

### Checkpoint 17 — Packaged regressions

All six earlier conversation modes passed their Rust Anything and packaged checks in the serial gate, including the Resume and fork crash barriers. The ordinary chat parity and full ten-launch package repeated successfully. GitHub parity and the private GitHub probe, analytics, workbench parity and the ordinary, workspace, settings, diff, workbench and staging smoke tests all exited 0. Default staging was restored before the two final comparisons.

### Checkpoint 18 — Paired results before independent challenge

Both final comparisons exited 0 on the reviewed inputs with 14 matches, six known gaps, zero regressions and zero failures. Each required simultaneous peers, denied network, zero restarts and clean teardown. Independently reconstructed all observed pairs and digests against the Tauri 37 archive. Only `clean.chat` changed.

| Mode | SHA-256 of sanitized JSON |
| --- | --- |
| Normal | `0d8c202f384a35aebc141dafe4640aa374231ea0bbc6dd143cee332e61cf6f76` |
| Strict including Rust Git proof | `2ce57bd12b0c57b812e920ae3e519fedc05202d5a08d33c83c7fbecf451d68aa` |

### Checkpoint 19 — Full gate

The entire validation block in the plan ran serially on native macOS arm64 and exited 0. The final repository run repeated 4,088 passing tests and three skips, build, dispatch isolation and dependency verification. The non-blocking dependency advisory was unchanged. Both the final command and exit trap restored default staging. All 118 protected hashes were intact. The native capability digest remains `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` and the app config remains `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b`. The root production directory is absent. Next require independent native reproduction before human review.

### Checkpoint 20 — Independent challenge and verification-only revision

The verifier independently matched the earlier two candidates, normal and strict receipts and all protected hashes. The fresh Rust Anything result had the same digest and zero differences. Four copied publications, 32 forged inputs and four unrelated protected grants were denied. In synthetic negative tests the verifier demonstrated that transparent or zero-size text, a hidden simulation notice, a suffix outside the tab button and a paragraph beside the expected response could defeat the original DOM check. No such content appeared in the actual app.

Only the private comparison driver and its test file changed. Five new cases reproduced the weaknesses and all 51 driver tests passed following the correction. The driver now checks the full tab and response, text visibility and bounds, and the exact paragraph count. The previously reviewed two-field baseline proposal is unchanged. Restored the original Tauri 37 inputs temporarily to reproduce the original delta. Repeat the affected packaged proofs, candidates, technical review, final normal and strict comparisons, repository gate and independent verification before counting the revised evidence. The unflagged renderer, sidecar, ordinary builds, fixture modes, parity kernels, walkthrough, protected contracts and capabilities were unchanged.

### Checkpoint 21 — Replacement receipts after the verifier findings

The additional cases brought the focused comparison and probe tests to 120 passing. Rust formatting, both native suites (139 and 142) and strict Clippy passed. Both private packages passed again. The Tauri 37 input rerun had SHA-256 `d5f3460718ea57c3b2d284e8014d353c05fe718b103d3bfa21819bec962de5f9` at pre-catalog source `f89b943d2beeb7d8f7e840df93a199d6b9c701fff4447f9fbaabe74070ec7f19`. It returned the required exit 1 and exactly the earlier chat improvement. Both replacement candidates exited 0 with SHA-256 `145fdba493f360e8879b12eb3fdfc91bc3f2d57eebfdd39721bc410958e8c8d0`. Recomputed source was `f00ab074557dff77562e8b7aaea200091fe0d5ee92a46d9c6e5e129ff0109d79`. The catalog and inventory hashes are unchanged. These receipts replace the earlier candidate inputs for final review.


### Checkpoint 22 — Technical completion

The technical reviewer reconstructed the preceding source digests by undoing only the two verification-file edits in memory. The revised proposal retained the same baseline digest. Both final comparisons, the repository gate and independent native verification passed. The final evidence section supersedes the preliminary counts and receipts in this history. No Tauri 38 human approval was inferred.

</details>
