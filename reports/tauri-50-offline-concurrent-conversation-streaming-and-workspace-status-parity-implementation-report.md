# Implementation Report — Tauri 50 — Offline Concurrent Conversation Streaming and Workspace Status Parity

## Plan

[Bounded disposable chat](../plans/tauri-50-offline-concurrent-conversation-streaming-and-workspace-status-parity-plan.md). **Closed on December 19, 2026.** Independent technical PASS. Sebastian Romero approved the disposable security boundary. Browser deferred. Production Tauri **NO-GO**.

Two ordinary conversations can stream simultaneously in the disposable Development workspace. Each keeps its own draft, history and controls. A third start is rejected. Fork execution remains exclusive. The workspace stays working until the last owner settles.

The chronological checkpoints below record interim results. [Final validation and review](#final-validation-and-review) supersede all earlier pending steps.

## Orchestration

Parallel subagents. Experimental flag enabled but TeamCreate unavailable. Lead owned integration, decisions, registration and evidence. Independent pre-code design reviewer design50 returned PASS.

| Task | Agent or role | Result |
|---|---|---|
| 1. Scope and design decision | Lead and design50 | PASS before runtime edits |
| 2. Independent failing tests | node_tests50, ui_tests50, driver_tests50 and smoke_tests50 | Reproduced single-stream limits and review findings |
| 3. SQLite, admission and reconciliation | node50 | PASS |
| 4. Broker and authorization | rust50 and ui50 | PASS |
| 5. Renderer and transport | ui50 | PASS after active-close correction |
| 6. Rust Anything and interleaving | proof50 and proof_review50 | PASS after adding common schedules |
| 7. Packaged proof and ordinary walkthrough | package50 and lead | PASS with delayed Force button tested in the package |
| 8. Regression and independent review | Lead, review50, proof_review50 and verify50 | Technical PASS. Security approval by Sebastian Romero |

## Task 1 — Pre-code architecture and security decision

**GO for implementation only** within the launcher-owned disposable Development checkout. Verified HEAD 2c869481c8a94b62d67d76afd0d58deff752a92e, 134 modified and 754 untracked files, 1,387 source inputs at 90992682fc8768b8a5e30b01d7f69caae87b401b02733115b7c11f4cf0916a3c, all 43 T49 manifest entries, both original ordered comparison reports (19/1/0), inventory and every Task 1 hash. Private ignored `spikes/tauri-dev-shell/.smoke/t50/before` contains 493 verified originals. Manifest before.json SHA-256 4651d7acfd73b5b745be95ef05852f2d480ec33fa94c185149f07d23fabde54b. Track additions separately. T49 runner hash matched and offline replay passed with 49/200/100/27/32 cases, zero differences and 1/8/8/1/5/5/3/1 deliberate differences. Preserve all old checks by deterministic reverse deltas to these exact originals and independently pinned live integrations checked conjunctively before and after. No dependency on this backup in shipped checks.

1. Simultaneous A/B clicks reserve distinct ordinary null-session targets and capacity synchronously. Queue only short guarded transactions in Node. Commit A then B in allocation order, or vice versa. First commit emits working. A duplicate, third slot or child overlap fails before claim. Spend same-target alternatives and all mutation authority. Preserve other grants only across proved commits from known jobs.
2. If B has reserved while A finishes, serialize B admission or rejection ahead of the final decision. With two completions the first terminal leaves working and the last emits one needs_attention. Check actual row counts, immutable prefixes and every new event ID, including additions to previous rows. Reconcile once before IPC on restart and preserve partials. Invalidate outstanding grants on retirement and uncertainty. No replay.
3. Native lock order is ledger, streams, event feeds, workspace reviews. No blocking wait while held. Capture the run before confirmation, force that exact owner only, allow a dedicated single-use detach only after authenticated terminal readback. Keep generic edits and both clears denied throughout execution. Keep checkout verification and fallback drains serialized. A lost child handle confers no ordinary rights.
4. Private wire agreement for integration. Broker history carries ordinaryRevision (positive integer) from Node. Native history exposes ordinarySendTokens [{contextId, token}] alongside existing Resume bindings. Invoke turn:start with ordinarySendToken for ordinary Send or the existing ordinaryResumeToken for Resume. Node receives ordinaryStart {contextId, generation, feed, revision, expectedLatestTurnId, intent} as ninth start argument with intent send or resume, latest ID nullable. The UI captures ordinarySendFor(history, contextId) returning a callback like the existing child send. Scoped active-close fields and private status receipts to be agreed by adjacent module owners before integration. No new public routes. Preserve private fixture paths.

Next checkpoint is independent failing behavior on the unmodified runtime.

## Task 2 — Independent red behavior

node_tests50 observed only one committed streaming row where two were expected at 500 ms in disposable SQLite. ui_tests50 reproduced disabled Send on Bravo during Alpha with a positive grant. driver_tests50 captured 6 failures and 2 passes on the old T46 switch driver. Registered new smoke and replay tests in vitest.config.ts. Additional negative cases and combined run pending.

Wire details agreed before implementation. ordinarySendFor(history, contextId) returns ChildStart. A verified history during sibling execution withholds ordinaryEditToken and child or mutation grants. Native may return ordinaryCloseTokens [{contextId,turnId,token}] for a just-settled owner only. Use ordinaryEditToken on the existing close command with that unique key and validate privately against the exact terminal ID. Rust adds ordinaryCloseTurnId to the close payload for Node, never trust the public caller to supply that field. Existing started and terminal frames act as correlated commit receipts for jobs with no public status transition. Authenticated working and needs_attention may belong to different stream owners. Preserve original paths for T49 children and T30 fixture.

Combined red run (private red.log) reproduced eight failures across three files. All 29 Electron supervisor cases passed. Expanded test-author runs on the T49 runtime reproduced 16 failures out of 20 disposable SQLite cases and seven failures with one passing malformed-grant control across renderer and transport. The new IPC helper import awaits implementation and is excluded from red evidence. driver_tests50 supplied native cases to rust50. Lead updated guidance in both AGENTS files, the dev-shell README and route backlog, pending implementation verification.

### Implementation checkpoint A

11 test, guidance and discovery changes recorded in the private changes manifest, four additions. Interim 1,391 measured source inputs at 5da436976d059e1f36571316e605f89b1f5e90de109a54f3976208c5585f1c1b. Diff and inventory checks passed. No staged or production changes. node50, rust50 and ui50 implementing in parallel. Next run `node scripts/vitest-electron.mjs run src/main/tauri/devShellOrdinary*.test.ts src/main/tauri/devShellChat*.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellWorkspaceReview.test.ts` after the Node edits. Private t50/gate stores the planned command block with tracing for later serial execution.

### Pass 1 checkpoint

At the boundary between red tests and module integration there were 1,394 measured inputs (0c4d6272269f7de9bd286fcc85d8eadb596715441f6d51711e0cc4c2b4d23df5), with 18 changed paths, 7 new. After this snapshot the lead set distinct deterministic UUIDs in the new two-owner transport test because the shared beforeEach otherwise forces one constant ID. Runtime authors still working. No background gate or package. Next resume the Task 3 focused command above and validate Tasks 4–5. Interim snapshots are checkpoints only.

## Tasks 3–5 — Runtime implementation

- node50 implemented transaction ownership, private start and close validation, bounded budgets, sibling-aware terminal counts and startup reconciliation. 361/361 Node tests passed after updating the two exact broker-only expectations to include revisions 2 and 8. Unprivileged history still omits these fields. Independent follow-up reached 25/25 dedicated SQLite tests covering retained byte boundaries, both close targets, forged detachment and simultaneous settlement.
- rust50 implemented stream ownership, ledger and broker changes. Native helper registered privately under ordinary_chat.rs. Default 206 and comparison 217 tests passed plus fmt and Clippy. driver_tests50 added two further native tests, four focused tests passed including partial row ID immutability, scoped close/Resume and sibling ownership.
- ui50 implemented private transport, per-target Send, independent readback, drafts and close handling. 490 renderer/transport tests passed. Lead corrected an excess-property error in a test mock with typed inference. Fast format/lint/typecheck and Tauri typecheck passed. Updated T46 driver no longer fires Enter on an eligible sibling. Combined Task 2 run 80/80 green, scoped IPC and transport 233/233 green. Full gate pending.
- Strict T33 Git staging replay passed with 44 matched, 100 fresh, 50 perturbed, 58 Git cases and zero differences. Prior proof/route tests 60/60. T49 arm64 package in progress. Additional Task 6 proofs and Task 7 evidence in development.

### Pass 2 checkpoint

Interim 1,410 measured inputs at caf264b749887506e44e25c69df621829e96e6587faf0134d894c114538c72db, 43 changed paths including 23 additions. The private t50 directory contains the logs, preimages and temporary process-scoped Accessibility walkthrough utility. Check `tail -10 spikes/tauri-dev-shell/.smoke/t50/arm49.log` for the current T49 package before starting the next native launch. Next command `npm run tauri:dev` on the unlocked arm64 desktop.

## Ordinary unflagged walkthrough

Ran `npm run tauri:dev` with no mode switches. Used macOS Accessibility scoped to the repo debug application, after the arm64 T49 regression completed all 20 cases including two children, nine crash windows and deterministic shutdown. Observed the following in a fresh disposable Development session.

- Created three tabs. Started Alpha and Bravo in separate tabs. The selected third tab retained Charlie as a draft with Send and New disabled, Close available only on the two active owners and workspace status working. Both prior prompts and replies were visible after completion.
- Started another pair, stopped Alpha, entered a separate draft there, explicitly resumed Alpha while Bravo was streaming, and verified the draft remained while Bravo still showed Stop and working. The sibling completed and tab creation became available again.
- Cancelled active close, then confirmed Close tab on Alpha with Bravo selected. Alpha alone disappeared. Bravo kept its partial and Stop, the workspace stayed working and the third draft survived.
- A simulated Command-R did not refresh this WebView. Triggered the development server's normal full page reload by updating the timestamp of its unchanged index.html during two partial replies. Both tabs showed interrupted and preserved their distinct partials. Explicitly resumed both, then stopped Bravo while Charlie continued.
- Tried to expose Force stop by briefly suspending only this launch's supervised Node child. The five-second request deadline caused sidecar loss before the control was available. Refresh restored the two interrupted tabs. After explicit Resume, Charlie completed. This demonstrates recovery, **not an ordinary Force stop pass**. Test forced interruption using the private delayed-stop package separately. Quit returned zero. The launcher root set matched the initial set exactly.

## Task 6 — Replay progress

Pinned T50 run passed 50 recorded, 200 fresh, 100 seed-50 perturbed, 16 independent and 24 malformed cases with zero differences and negative control counts 8/4/1/2/39/3/40. Measurement exposed integral JSON numbers written with decimals, addressed in the verification-only Rust parser. Recheck live provenance on every change. 177 focused parity tests passed. T49 historical and live conjunction replay pending at this checkpoint.

### Pass 3 checkpoint — native evidence and review

Both the live and reconstructed T49 replay passed, retaining every original case and mutation. Strict Git passed again. Interim runtime 1,412 inputs at 8af0f0fae001d5284376d7ad2867d38bbdefccb4a7086accbd4885490dea3c8f before review corrections. Fast gate, 366 Node tests, 52 smoke driver tests passed before additional regressions.

- review50 found an active close race if both streams settle while the confirmation stays open. Independent ui_tests50 reproduced the missed same-scope detach and passing changed-scope denial. Revalidation under the serialized read queue is required before closure.
- First private arm64 run failed at both:ab:252. The test treated a decorative status dot with aria-hidden as an invisible tab. Independent real-markup tests reproduced the defect. The corrected driver checks each tab’s accessible busy state and dot geometry and excludes hidden ancestors. All 11 targeted controls passed.
- Current private macOS run writes t50/arm50b.log. Next check `tail -12 spikes/tauri-dev-shell/.smoke/t50/arm50b.log`, verify the UI fix and review the changes listed by `python3 spikes/tauri-dev-shell/.smoke/t50/repin.py` before any new live digest. Keep original pins, independently re-run both proofs. Remaining gates include the serial Validation Gate, review, verification and named approval.

### Integration checkpoint — active close reverified

ui50 moved active close resolution into the serialized read queue with same-member, scope and exact latest terminal verification. 492 Task 5 tests passed. Independent review50 reran 301 tests in nine files and accepted the correction, including denial on changed scope. Lead checked both changed runtime files against the pre-fix copies. Updated only the current integration manifest and its verifier digest to 8e1ed848ce8a3e79a1c4c8a434891f998d8d7c36d3209b527facf8f463682500. No oracle, earlier proof pin or baseline changes.

1,412 measured inputs at 8f45889aacc47da19c606b92c624d4d5a516c6712bb590b290756d023ac9381b, 45 changed paths including 25 additions. Both replays running in t50/replayed.log. Private native arm50b.log passed both orders, simultaneous release and sibling Resume. The proof reviewer requested a negative trace to reject early attention even if counts and owners are correct. Next inspect `tail -12 spikes/tauri-dev-shell/.smoke/t50/arm50b.log` and exercise the strengthened trace before the serial gate.

### Task 7 — First complete arm64 series

Second launch set reached 216 successful WebView observations across 17 cases. Both completion orders, simultaneous release, blocked third Enter, independent Stop, Force stop, Resume, confirmed active close, reload, nine crash windows, shutdown and disposable SQLite probes passed. Proof review identified that the observer could accept an early needs_attention. An independent extracted-verifier test reproduced 53 invalid placements. The corrected observer now checks the exact working and first-start prefix, then the last owner's attention and terminal followed by the history acknowledgement. All 57 focused cases passed. Repeat packaged evidence on the final verifier and UI in the gate.

T50 and T49 pinned replays both passed for the corrected close UI. Independent proof review requested two-owner interleavings bound to the real Electron supervisor in addition to the single-owner reducer cases. An extra original file was preserved before testing, src/main/harness/supervisor.test.ts SHA-256 13da56adec6cc2ff5c6616a40a2ff7c9f303d483420b8a89c7e50fbeb59b9d52. No changes to Electron runtime.

### Pass 4 checkpoint

1,413 measured inputs at 31b2aecfdeaa2bce8ea33201d12d7ad0863770e2f6360ae3eafe417342dcb01f. T46 package running under the lead with log t50/arm46.log. Next `node scripts/vitest-electron.mjs run src/main/harness/supervisor.test.ts` after independent trace test authorship, then review the updated proof manifest before the complete gate.

### Task 6 and Task 7 review corrections

The shared schedules now feed actual HarnessSupervisor jobs with mock adapters and disposable SQLite, plus per-owner TypeScript and Rust replay. All four schedules and 46 interleaved frames passed including reversed finish orders. The deliberate crossed-text mutation contaminated exactly two traces. Supervisor wrote working three times in each scenario, followed by needs_attention. The Tauri status event projection deduplicates working. Independent proof_review50 confirmed 54 live source hashes, eight historical reconstructions and strict event placement. Final aggregate provenance root f4c74c86a3a5a1598630323413ec105fca88530343b5b741cbbcbb966c1c8b15. Two earlier supervisor tests emitted teardown warnings about a destroyed driver despite 33/33 passing. The new cases passed in isolation without those warnings.

T46 arm64 passed all 13 crash windows. A second unflagged walkthrough held a close confirmation for 6.2 seconds after both replies started. The target was removed after both finished and the sibling kept its completed history. A repeat while still streaming verified Cancel, then confirmed detach, surviving Stop and working status, survivor completion and a clean quit with identical launcher root sets. No renderer hooks or launch flags were used.

### Serial verification checkpoint

At 17:37:55 MST started the full planned gate in the repository root. 1,416 source files measured at 229e49efc0e86998d79b45ca8db8a2b648d240c583532e58a641807d950fc1ae. The private t50/changes.json manifest lists 50 changed paths including 29 additions before this report. Task runner captures each step in t50/gate.log, restores ordinary staging on exit and compares the initial source and root sets. Next check `tail -8 spikes/tauri-dev-shell/.smoke/t50/gate.log`. Never run a second copy concurrently.

## Files changed

Measured against the exact working tree at entry. The report is an additional new file. The plan predated implementation. The complete touched-file manifest and preimages are local verification artifacts.

| Change | File | Lines in final version |
| --- | --- | --- |
| Created | `scripts/tauri-dev-shell-ordinary-concurrency-parity.mjs` | 1–637 |
| Created | `scripts/tauri-dev-shell-ordinary-concurrency-parity.test.ts` | 1–230 |
| Created | `scripts/tauri-dev-shell-ordinary-concurrency-probe.cjs` | 1–305 |
| Created | `scripts/tauri-dev-shell-ordinary-concurrency-provenance.mjs` | 1–54 |
| Created | `scripts/tauri-dev-shell-ordinary-concurrency-smoke.mjs` | 1–324 |
| Created | `scripts/tauri-dev-shell-ordinary-concurrency-smoke.test.ts` | 1–443 |
| Created | `scripts/tauri-workflow/ordinary-concurrency-trace.test.rs` | 1–62 |
| Created | `scripts/tauri-workflow/ordinary-concurrency.js` | 1–268 |
| Created | `scripts/tauri-workflow/ordinary-concurrency.rs` | 1–277 |
| Created | `spikes/tauri-dev-shell/ordinary-concurrency-rs/Cargo.lock` | 1–422 |
| Created | `spikes/tauri-dev-shell/ordinary-concurrency-rs/Cargo.toml` | 1–33 |
| Created | `spikes/tauri-dev-shell/ordinary-concurrency-rs/build.rs` | 1–3 |
| Created | `spikes/tauri-dev-shell/ordinary-concurrency-rs/fixtures.mjs` | 1–98 |
| Created | `spikes/tauri-dev-shell/ordinary-concurrency-rs/independent.mjs` | 1–124 |
| Created | `spikes/tauri-dev-shell/ordinary-concurrency-rs/index.cjs` | 1–2 |
| Created | `spikes/tauri-dev-shell/ordinary-concurrency-rs/provenance.json` | 1–551 |
| Created | `spikes/tauri-dev-shell/ordinary-concurrency-rs/replay.ts` | 1–189 |
| Created | `spikes/tauri-dev-shell/ordinary-concurrency-rs/src/lib.rs` | 1–9 |
| Created | `spikes/tauri-dev-shell/ordinary-concurrency-rs/src/port.rs` | 1–191 |
| Created | `spikes/tauri-dev-shell/ordinary-concurrency-rs/traces.json` | 1–317 |
| Created | `spikes/tauri-dev-shell/ordinary-concurrency-rs/traces.rs` | 1–89 |
| Created | `spikes/tauri-dev-shell/ordinary-concurrency-rs/traces.ts` | 1–68 |
| Created | `spikes/tauri-dev-shell/src-tauri/src/ordinary_concurrency.rs` | 1–264 |
| Created | `spikes/tauri-dev-shell/src-tauri/src/ordinary_concurrency_tests.rs` | 1–244 |
| Created | `src/main/tauri/devShellOrdinaryConcurrency.ts` | 1–90 |
| Created | `src/main/tauri/devShellOrdinaryConcurrencyStore.test.ts` | 1–580 |
| Created | `src/renderer/features/chat/ChatPanel.ordinaryConcurrency.test.tsx` | 1–369 |
| Created | `src/renderer/ipc/ordinaryChatConcurrency.test.ts` | 1–44 |
| Created | `src/renderer/ipc/ordinaryChatConcurrency.ts` | 1–49 |
| Modified | `docs/tauri-route-parity.md` | 132–133, 154–163 |
| Modified | `scripts/tauri-dev-shell-ordinary-fork-execution-parity.mjs` | 3, 122–124, 150–153, 384–386, 395, 449–451, 479 |
| Modified | `scripts/tauri-dev-shell-ordinary-tabs-smoke.test.ts` | 252–339 |
| Modified | `scripts/tauri-workflow/ordinary-tabs.js` | 202–211 |
| Modified | `spikes/tauri-dev-shell/AGENTS.md` | 107–115 |
| Modified | `spikes/tauri-dev-shell/README.md` | 27–36, 42–43, 63–64, 101 |
| Modified | `spikes/tauri-dev-shell/src-tauri/src/broker.rs` | 192–197, 227–235, 1281–1284 |
| Modified | `spikes/tauri-dev-shell/src-tauri/src/ordinary_chat.rs` | 1–6, 29–30, 326, 339, 703–706, 723–725, 747–748, 766–780, 855–858, 899–901, 954–958, 969–975, 998–1013, 1024–1032, 1075–1114, 1121–1126, 1154–1172, 1186–1191, 1235–1253, 1276–1280, 1320–1361, 1394–1396, 1440–1448, 1512 |
| Modified | `spikes/tauri-dev-shell/src-tauri/src/supervisor.rs` | 466–469, 507–515, 527, 534–538, 1530–1532, 1545–1549, 1589–1590, 1609–1612, 2682, 2726–2731, 5173–5184 |
| Modified | `spikes/tauri-dev-shell/src/transport.test.ts` | 5071–5190 |
| Modified | `spikes/tauri-dev-shell/src/transport.ts` | 1078–1080, 2385–2386, 2401–2402, 2484–2488, 2503–2529, 2534–2537, 2550–2605, 2614–2616, 2772–2792, 2808–2816, 2825–2829, 2854, 2911–2962, 2979–2980, 3003–3008, 3044–3053, 3065–3096, 3151–3157, 3281 |
| Modified | `src/main/harness/supervisor.test.ts` | 11, 213–329 |
| Modified | `src/main/tauri/devShellChatStream.ts` | 16–20, 111–112, 224–246, 285–363, 374–376, 392–404, 418, 433–436, 445, 461–479, 508, 543–573, 583–585, 608–618, 642, 670, 912, 929–949, 955–963, 979–991, 1004, 1030–1031, 1049–1056, 1064, 1122, 1191, 1261, 1280, 1301–1302, 1310–1318, 1326–1329, 1338–1343, 1357, 1370, 1375–1381, 1386–1390, 1438, 1453–1454, 1496–1497, 1502–1507 |
| Modified | `src/main/tauri/devShellChatStreamStore.ts` | 211–222, 498–505, 538 |
| Modified | `src/main/tauri/devShellOrdinaryChat.ts` | 5, 78–87, 97–118 |
| Modified | `src/main/tauri/devShellOrdinaryFork.test.ts` | 186–190, 231 |
| Modified | `src/main/tauri/devShellSidecar.ts` | 28, 931, 939–945, 960, 965, 978–985, 2532–2536, 2541–2554 |
| Modified | `src/renderer/features/chat/AGENTS.md` | 5, 14–17 |
| Modified | `src/renderer/features/chat/ChatPanel.tsx` | 705–715, 764–766, 817, 1378–1384, 1445–1446, 1451, 1532–1572, 2270–2273, 2434, 2442 |
| Modified | `src/renderer/features/chat/useFixtureChatStream.ts` | 17–21, 53, 108–119, 225–237, 273–310, 317, 322, 336–345, 386, 401–415, 429, 481–487, 492–496, 512–513, 552–560, 619–620, 627–643, 648–649, 703–764, 799–818, 864 |
| Modified | `vitest.config.ts` | 85–86 |

### Serial pass checkpoint at 18:01 MST

Still on the original 1,416 inputs at 229e49efc0e86998d79b45ca8db8a2b648d240c583532e58a641807d950fc1ae. Fast checks passed. Focused suites passed with 459 Node, 492 renderer/transport and 770 script cases. Native tests passed 208 default and 219 comparison cases, plus rustfmt and Clippy. The final T50 and T49 replay conjunction and all prior ordered replays completed. All nine standalone chat and Git replay/package pairs passed. The gate is building the T50 package with strict terminal ordering. Monitor the same process (session 91349) with `tail -8 spikes/tauri-dev-shell/.smoke/t50/gate.log` before any further launch.

### Serial pass checkpoint at 18:24 MST

Source digest unchanged. The final corrected T50 native proof passed all 17 expected cases and all 218 successful logged checks, including 184 scenario steps and 34 readiness/workspace observations. In the earlier arm50b log only 216 markers were captured. The final gate includes both additional markers (empty on ab and third on finish1-after). T49–45 packages, Integrations, Environment, Agents and registration passed. The serial job is running project-folder verification. Next check `tail -8 spikes/tauri-dev-shell/.smoke/t50/gate.log` on the existing process. Comparison and the full CI gate remain pending.

## Final validation and review

### Task 7 — Additional recovery walkthrough

On the same measured sources I ran another unflagged `npm run tauri:dev` with a fresh disposable profile. Two distinct tabs each completed an initial turn. I sent another message in each, observed working, the two active close controls and Stop on each tab, then terminated only the verified child of this debug application after checking its executable and parent. Refresh connected to a new supervised child. Both tabs displayed interruption indicators and each retained its own message. I explicitly clicked Resume on Bravo, then Alpha. Both showed Stop while working, and New chat was disabled. On completion both lost their interruption badges, New chat returned and each history showed completed, interrupted, completed. Quit returned 0, the temporary root set matched its initial contents and the source manifest was unchanged. The local sanitized [accessibility checks](../spikes/tauri-dev-shell/.smoke/t50/dual-checks) have SHA-256 `975114a17d64b439251a848d91ea28257cdc433f1de212c68d13dabc749a09f2`.

The supervisor supports one replacement in a launch. Independently, verify50 copied the database and WAL during two committed partial replies with four events. Three cold opens at supported generation 2 reproduced identical interrupted rows, events and tabs with zero automatic emissions. Explicit Resume in reverse order overlapped, preserved the prior rows and gave A/B/B/A at indices 0–3. The only transitions were working and needs_attention, then idle readback. No retained test profile.

### Validation gate results and /verify

The measured build used HEAD `2c869481c8a94b62d67d76afd0d58deff752a92e` plus the existing changes and this implementation. All 1,416 measured inputs hash to `229e49efc0e86998d79b45ca8db8a2b648d240c583532e58a641807d950fc1ae`. The pre-gate, post-gate and post-walkthrough manifests matched byte for byte. Local logs are [serial run](../spikes/tauri-dev-shell/.smoke/t50/gate.log) and [full CI rerun](../spikes/tauri-dev-shell/.smoke/t50/ci-full.log).

| Check | Result |
|---|---|
| Format, lint, TypeScript, Tauri typecheck and route inventory | PASS. Unchanged 64/214 commands, 7/24 events, 6/11 streams and 172 unavailable routes |
| Focused Electron Vitest commands in plan order | PASS. 459 Node, 492 renderer and transport, 770 scripts |
| Offline locked Rust, default and workflow-comparison | PASS. 208 and 219 tests. Format and Clippy with warnings denied passed |
| Rust Anything 6.1.0 | PASS. All five T50 sets above matched. All seven deliberate errors detected. Four shared schedules, 46 frames and two deliberately contaminated traces checked. T49 historical reconstruction and current integration verification both passed |
| Other replays | PASS. Ordinary fork, clear, tabs, Resume, Integrations, Environment, Agents, registration, project folder, chat, GitHub picker, analytics and both Knowledge runs |
| Separate replay and package pairs | PASS. Chat history, edit, actions, stream, Resume, fork stream, diff, Git workbench and Git staging including strict T33 source checks |
| Packaged macOS arm64 T50 | PASS. 17 scenarios with 184 steps plus 34 readiness and workspace observations. Two committed partials, interleaved frames, both orders, simultaneous release, forced and graceful interruption, active close, reload, nine crash windows and shutdown. Rejected 53 misplaced status transitions in regression tests |
| Packaged regressions | PASS. T49–45, Integrations, Environment, Agents, registration, project folder, ordinary chat, offline GitHub, standard shell, workspace, project and both Settings commands |
| Default staging | PASS. Restored arm64 Node v22.12.0 ABI 127. Stage source digest `316bcdc133e74fd8456af298a74ccd965a58b43bf76160d5d62abf2df46a4799`. Checked the debug executable and staged sidecar for private concurrency driver, probe and replay markers. None found |
| Full `bash ci/harness-gates.sh` | PASS, exit 0. 410 test files passed and 1 skipped. 5,006 tests passed and 3 skipped in PTY and Yarn reuse. Format, lint, types, Electron build, dispatch isolation and dependency dry run passed |
| Post-gate checks | PASS. Both report comparisons and frozen hashes rechecked, inventory current, `git diff --check` clean and no root `src-tauri` |

The post-gate isolated test **commits two distinct partial replies before either terminal, with one status edge each way** in `src/main/tauri/devShellOrdinaryConcurrencyStore.test.ts` passed 1/1. The old runtime committed only one. Both **revalidates a naturally completed close after both owners settle** cases in `src/renderer/features/chat/ChatPanel.ordinaryConcurrency.test.tsx` passed 2/2. They distinguish a valid late confirmation from one whose scope changed.

### Comparison results

Both macOS arm64 reports match all 20 ordered Electron and Tauri outcomes of T44 baseline `d2b1d1c6ebb0ea156448482fc6e9c2a31ac427cef8556cf30e67d3a5bd7af3ff`. Both show 19 unchanged matches, only the deferred `clean.toolbar` gap and zero regressions, with offline execution, overlap and cleanup confirmed. No changes to baseline, catalog or protected credit. The ordinary concurrency proof is independent of `clean.chat`.

- [Normal](../spikes/tauri-dev-shell/.smoke/workflows/run-1a4479bb-39db-4f3b-8ff8-6f265b1a0665/report.json) SHA-256 `b017278b21011f86cf234a9e2a089bc3d5b4bf642725835f1089e08833e9aef3`.
- [With Rust](../spikes/tauri-dev-shell/.smoke/workflows/run-26c3bf7b-a1f4-4e60-8a36-b42d68f66651/report.json) SHA-256 `fe0cde98bf3f5a4bfe21f4224d23b8b1d1c0cd4e9f24fd45150cb7e29eeca898`.

### Issues, deviations and heightened scrutiny

- Ordinary Stop settles before the five-second Force button appears. Confirmed active close exercised the actual force-interrupt command in the normal app. Direct interaction with the delayed **Force stop** button was demonstrated only in the private packaged test. The failed attempt to delay ordinary Stop is recorded above. No artificial delay was added to normal development.
- The first full CI invocation inherited umask 077 from private log setup. A delegation file-mode assertion received 0600 instead of 0644. With ordinary umask 022 the unchanged suite passed 39/39, then the complete CI command and remaining checks passed. No configured gate was bypassed, and no code or expectation changed for this retry.
- The non-blocking dependency audit reported 53 findings, including 30 moderate, 16 high and 7 critical. No dependencies were upgraded to address these findings here. The repository gate has no configured secrets scan. The three skipped tests cover Windows PTY and two opt-in Yarn smoke cases.
- The main maintenance risk is keeping the retained history checks in Node, grant checks in Rust and renderer readbacks consistent during interleaving. Independent negative tests, shared schedules and native observation cover different parts of that risk. The proof covers two ordinary offline owners in one disposable Development workspace on macOS arm64. Forked sessions still require exclusivity.
- Heightened scrutiny covered private IPC and native authorization, checkout identity, SQLite transactions, supervised process recovery and private packaging. review50 and proof_review50 accepted the corrections. Frozen shared contracts, preload, Electron runtime behavior, renderer hardening, capabilities and native configuration are unchanged. No new public route or schema change. Guidance updated in the affected AGENTS files, README and route backlog.

### Rollback

Stop and discard only the owned disposable launch. The ignored [rollback archive](../spikes/tauri-dev-shell/.smoke/tauri-50-preimages-229e49efc0e8.tar.gz) has SHA-256 `2b29f8f26afacd2db45690eef5e0c1d4cc2808b2ee99b6b4c037fe27c99582cc`. It contains 21 verified T49 originals and the before/after manifest for 50 paths. Compare each live hash before restoring any original or removing any of the 29 additions. Preserve subsequent edits and this report. Never reconstruct a claimed seed or open a live profile. Restage and verify prior single-stream behavior, T46, T49 replay and fork execution package, then both comparisons. No data conversion.

### Acceptance criteria and closure

- [x] Pre-code decision, verified input identity, rollback manifest and independent red tests.
- [x] Two simultaneous ordinary streams, isolated drafts and controls, both orders, simultaneous completion, deterministic indices, bounded capacity and exact aggregate status.
- [x] Scoped Stop, forced interruption, confirmation, cancellation, switching, sibling Resume and blocking of unrelated mutations during execution.
- [x] Duplicate, third, stale, forged, replayed, unauthorized and crossed operations rejected. Exclusive fork execution and irreversible seed claims preserved.
- [x] Independent mock, SQLite, reload, restart, uncertainty, crash and shutdown coverage with no automatic execution or new residual roots.
- [x] Rust Anything, prior proofs, packaged arm64 and separate ordinary walkthrough, with the Force-button distinction above.
- [x] Full blocking gate, verification and both comparisons. No baseline or capability change.
- [x] Independent technical PASS by verify50 for the exact 1,416-input digest. The verifier reproduced 351 targeted tests, four focused Rust cases per build, both pinned replays and the repeated cold-open check. It checked the native evidence, ordinary walkthrough, both reports and cleanup.
- [x] On December 19, 2026, Sebastian Romero approved the Tauri 50 security boundary for concurrent offline conversations in disposable profiles. This covers two ordinary null-session conversations in the launcher-owned Development workspace. Fork execution remains exclusive.

At closure all 1,416 measured inputs matched the independently verified SHA-256 `229e49efc0e86998d79b45ca8db8a2b648d240c583532e58a641807d950fc1ae`. All 50 phase files matched the archived manifest. The approved Tauri 44 baseline, scenario catalog, route inventory, native capabilities and native configuration matched their recorded hashes. Both saved comparison reports matched their original hashes and all 20 ordered outcomes. Each retained 19 matches, one deferred Browser gap and zero regressions.

**Tauri 50 closed. Browser, including Claude in Chrome, remains deferred. Production Tauri remains NO-GO.**
