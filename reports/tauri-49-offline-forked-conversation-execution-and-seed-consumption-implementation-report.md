# Tauri 49 implementation report — Offline forked conversation execution and seed consumption

[Plan](../plans/tauri-49-offline-forked-conversation-execution-and-seed-consumption-plan.md) · **Closed on December 19, 2026** · Approved for disposable profiles only · Browser deferred · Production Tauri **NO-GO**

## Checkpoint 1 — Approved input and architecture before code

Parallel subagents in waves under harness-implement. Team flag 1, TeamCreate unavailable. Lead owns orchestration, integration and evidence. No staging in Git. At 2c869481c8a94b62d67d76afd0d58deff752a92e on codex/tauri-08-workspace-lifecycle, 134 modified and 729 untracked including the new plan. Saved the status, per-file manifest and scoped preimages separately. Darwin arm64, 155 GiB free, Node 22.23.4, Rust/Cargo 1.100.0. Default staged arm64 Node 22.12.0 ABI 127 digest e18417ee996c550bd2c4ff917a91baea9e837e3c37eb1e25b313dd41b60b9764.

All six Task 1 identities matched. 1,364 files, 7c65c48682620e43f3882cb9c23a690590cff9f784a8070e4ada15af7fb44891. Rechecked both approved T48 reports including ordered baseline equality, cleanup, overlap and the one deferred toolbar gap. Inventory check, diff check and all 95 Task 1 tests across six files passed. Checked private constructor, stream barrier and broker instrumentation anchors.

**Lead Codex and independent technical reviewer design49 both give GO for bounded synthetic child execution only.** This decision precedes implementation and tests. T48 approval covers no execution. Require independent integrated review and verification and separate named human review before closure.

Only an authenticated ordinary Development checkout may use the committed source. Renderer labels, provider fields, session strings and generic Send cannot prove ownership. No fixture provider access. Keep the visible example draft-only. Reject a missing, detached, cleared or substituted original source before A. Claim in its own guarded workspace-scoped CAS transaction. Only its winner can admit B. Combining A with execution would allow rollback to rearm the source after use. Abort before commit rolls back. After commit never restore the seed or retry, even on lost delivery. Empty spent becomes ordinary after fresh read. B saves literal text, synthetic tuple and null handle. C may save the child's handle. Check exact writes, authority and retained headroom before committing. Preserve 32 turns, 128 events, 65,536 bytes, detached costs, bounded ordinary reply and one stream at eight tabs. Keep original owner in Rust after detachment. Compare immutable witnesses and clear stamps across reload and replacement. No predecessor after observed progress. Reconcile once at startup. Child continuation survives source loss. Clear drops continuity, retains charges and hidden evidence. Orphaned pending children never execute.

## Task 2 — Frozen private vectors

- Public start remains exactly {workspaceId:'dev-workspace',contextId,prompt,attachments:[],sessionId:null}, 1–1024 nonblank UTF-8 bytes under existing rules. Rust issues ordinaryChildTokens only when nonempty, up to 14 entries of exactly {contextId,intent,expectedLatestTurnId,token}. One first with null latest for eligible pending, or send with latest UUID and optionally resume with same interrupted latest UUID. Distinct random 32 lowercase hex tokens. Never issue ordinary Resume for a child. Private start envelope carries ordinaryChildToken, plus resumeSourceTurnId only for resume with the canonical prompt. Strip grants and witnesses before public history. Public child metadata is null and started session empty.
- Private renderer transport and helper ordinaryChildFor(history,contextId,intent) return an optional callback (arg,onChunk,opts?) => Promise<void> matching the existing start pattern. Bind the action to that exact history and selected view. Require a distinct Send first message button. No textarea Enter or form first Send. Use existing test ID. No fallback or automatic action.
- Node start eighth argument and authenticated envelope field ordinaryChild = {intent,contextId,expectedLatestTurnId,sourceTurnId,feed,generation,revision}. All exact, positive safe integers for the last three (feed N from main:N), generation 1 or 2. sourceTurnId is the original example turn UUID for first and null otherwise. Resume retains the separate sixth argument, seventh forkStream absent. Preserve the ordinary constructor options anchor, pass generation separately. Broker history (read fourth argument true) adds ordinaryChildRevision (positive Node readRevision) and ordinaryChildWitnesses (array) together exactly when pending tabs or retained child turns exist. No native tokens in Node. Spend the entire read at reservation. Reject explicit null optional fields, extra keys, duplicates, wrong selector, stale or mixed authorities and cross-mode traffic.
- Raw child turns go only to Rust on private reads. Ordered retained child witnesses {id,digest,owner,clearedAt} for each inherited turn. id is turn UUID, owner is lowercase SHA-256 of attached context UUID or null upon detachment, clearedAt is positive stamp or null. Rust retains original owner. Digest per T48 example array [id,workspaceId,idx,startedAt,endedAt,sessionId,harness,model,mode,status,events] with [id,turnId,ts,kind,textOrDeltaOrNull] per event, lowercase SHA-256 UTF-8 compact JSON. Validate actual rows, inherited codex and offline-example-v1, events, monotonic attachment and clear changes before trust. Keep pinned T48 helpers on validated copies only.
- Child handle is 72 ASCII bytes, child49- plus lowercase SHA-256 of UTF-8 harness/offline49/ concatenated with canonical UUIDv7. Synthetic vector 018f0000-0000-7000-8000-000000000001 gives b28ff66a161e49467efff069bd82f6fa80f5b27b795d1bd472e2a7ea4c4bd9d5. Replacing final 1 with 2 gives c04694ec5dc96a6ebbb976e03795e758f379bfc2166e3c01ab98a51409189747. Reject substitution. Missing or echoed parent yields null. Null with inherited tuple still requires child authorization and bounded child-only recovery. Ordinary non-forks remain null.

Next run the paired Task 2 red tests.

## Checkpoint 2 — Independent failures before runtime changes

Registered both script tests in Vitest. At interim 1,366 inputs e7bc0f42b504663488212f655f7da20b7ae7436950d01d54d6c7e7cb30caf5ea, the paired Task 2 run reproduced two behavioral failures. node_test49 reached DevShellChatStream.start and received Offline conversation is unavailable. ui_test49 loaded ChatPanel and the valid first-message action stayed disabled. Legacy transport and sidecar controls passed 286/286. Next run the Task 3, 4 and 5 suites against the implementation.

### Checkpoint at 15:03:35 MST

Interim 1367 files, 98aa705a937de5b2aff1fa25f7b3c56fc108fb225f878cc05ffa84dc0f3a4e17. Legacy negative controls passed. Production work is split across node49, rust49 and ui49. Task 4 preserves the private proof anchors, and Task 3 uses the original status lifecycle. Next run the targeted Node, Rust and renderer validation commands from Tasks 3–5.

### Checkpoint at 15:07:47 MST

Interim 1370 files, 4c8979cb41bd5469fd0ed7aac6d1f33c219b6b88fa066785e8f1855b4e304d29. rust49 passed 33 native ledger cases in each feature configuration, fmt and Clippy. ui49 passed 464 tests across 20 suites and dev typecheck. Node first run passed 328, one independent expectation omitted the existing needs_attention transition before history readback. Retain the T38 behavior and correct that assertion. Next run the expanded Task 3 and 5 suites and npm run tauri:dev:stage.

### Checkpoint at 15:12:30 MST

Interim 1383 files, c5b2eb983fee4fc1811783341c36ca300ba546f7506af2e16dbf82917722ea90. Independent Task 3 pass 358/358, Task 5 pass 479/479. The paired RED cases now pass with all 26 tests in those two files. T48 creation driver, inventory and comparison controls passed 47. Default Node stage 65ed2ec47f03ec6a7eef51dda4aa031dc68b138d9c909a52d131543f3a7fe357. T48, 47, 46, 45, 30 and strict Git staging replays passed unchanged. Next run npm run tauri:dev for the ordinary walkthrough.

### Checkpoint at 15:15:25 MST

Interim 1387 files, ce407fb89a21eb9577e8480525375e38b5f54812419f2ed8d507e8155803b380. Independent tests and two unflagged arm64 runs passed. Native review identified a child Stop race while waiting for the checkout guard. The append no-op can fail its one-write check before acknowledging Stop. Block closure for the independent regression and fix. Next run the focused blocked-append regression.

## Ordinary Development evidence — first two launches

Exercised the unflagged npm run tauri:dev window through process-scoped macOS Accessibility. The first launch completed an ordinary turn without Fork. Added the example explicitly, saved a draft there, made two children, renamed one and entered independent drafts. Enter left the first draft unsent. Deliberate Send first message streamed a partial reply. While switching tabs the sibling's draft remained and its Send was disabled. Stop in the original produced an interrupted row and Resume. Explicit Resume preserved an unsent draft. Subsequent Send and the sibling's independent first Send completed. A Vite document reload retained the separate timelines, cleared unsent text and left the example draft-only. Checked README, clean Changes, 150-input Metrics, Terminal, 600-token Usage, General Settings, both workspace locations, both offline GitHub previews and Add project menu. Registration and location mutation proofs remain with their dedicated checks.

The second fresh launch had one Untitled conversation. Ran one child, created a sibling, cancelled closing the source with Cancel initially focused, then confirmed close. The pending sibling preserved its draft with Send disabled. The executed child continued, cleared to an empty ordinary tab and completed a fresh Send. Confirmed workspace clear hid the messages. Both quits exited zero. Temporary launcher root sets returned to the same one pre-existing directory after each quit. These observations precede any reviewer fixes.

### Checkpoint at 15:17:30 MST

Interim 1387 files, e552258b7ad0b64eae76b29dd92546f937ef91b8be07cb34a4267dd22883b8b4. Blocked first-append Stop reproduced the conflict before the correction. Corrected sentinel handling passed 359 Node cases. Four new disposable trigger tests independently detected an extra checkpoint write in retirement, boot reconciliation, idle acknowledgement and detachment. Two walkthrough regressions reproduced overly broad empty and waiting copy. Seven replay runner tests passed including a correction to reject a partially spent seed in the verification adapter. The new replay refused to proceed on changed inputs during calibration. Next run the added regressions and repeat staging after corrections.

### Checkpoint at 15:21:28 MST

Interim 1387 files, 6bf8177750fc964c1393aeac3e543a0e9118217377434208f6e49580b7106b70. All 372 Node cases and 481 renderer/transport cases passed, including the 4 checkpoint trigger regressions, 9 feed retirement windows and both walkthrough wording cases. Retired frames were suppressed at delta and terminal after independent failures. review49 re-reviewed and passed the corrected runtime. The Task 7 SQLite and smoke group passed 73 cases. First private T48 package reached parent after exercising the live pending control but timed out at rename (252). Investigating the control state during the dialog. Next run the corrected private creation and execution package proofs.

## Task 6 — Independent replay

replay49 and replay_test49 used Rust Anything 6.1.0, staged Node v22.12.0 and the new isolated locked verification crate. Passed 49 recorded, 200 fresh, 100 perturbed with seed 49, 27 independently authored and 32 malformed cases. Zero drops or unexplained differences. Fault differences in order were 1 orphan, 8 repeat claims, 8 restored seeds, 1 parent handle, 5 sibling handles, 5 cleared history, 3 sibling history and 1 unauthorized start. Restored replay passed. Seven runner tests passed. Native membership, owner and handle predicates extracted directly. Node-only decisions have a verification port. This replay does not establish SQLite durability, actual authorization or UI behavior. No previous source pin changed.

| Input | SHA-256 |
| --- | --- |
| Source extracts and calls | 1bf9784b7894c40b7251da5c1fc77eabcceb324284881e33689bea1243930d80 |
| Lock | 61e53b5a322bd7d1233cb9c34ab4b6af4e1f30c8f2b4e9541284b855f3d6b822 |
| Adapter | c695e86326fca4067069982672b71199637e83918ead75447b2aaa5ba5a95faa |
| Inputs | 3ee08e9f0062b03f7fde17f34b2f6677b0b566b5f1f5e07ce226af042434f9f7 |
| Oracle | 4fafbc3dc0725b812df5ca5313ef519dc85d1fa788845e0ea19473632f0264ed |
| Recording | cba60d828ef3d056ceee80d384ffdedf5d9362679049ccb2f856247df6630155 |
| Metadata | d2e8ca2c1414e7fcc7c0905975a996583525e253866f4f6db8229efe51a50c4b |

Fingerprint 51ead17669767889. The new checks caught input drift during work on the Stop regression. Calibration and replay resumed after the runtime corrections and fresh staging. The independent T48 driver test reproduced a rename deadlock. It now requires disabled first Send during the editor and a live enabled action again on confirmed readback, maintaining zero activation and no-grant and orphan denials.

### Checkpoint at 15:28:27 MST

Interim 1387 files, 90992682fc8768b8a5e30b01d7f69caae87b401b02733115b7c11f4cf0916a3c. T48 arm64 creation proof passed with zero claims and eight crash windows. T49 first package completed the first four cases and active close controls before storage-exit verification failed for close. Independent tests caught inconsistent receipt key order for detached children and incomplete journal checking after the spent-empty follow-up. Explicit tuples and full journal checks fixed those cases. All 14 T49 smoke tests passed. Repeated both unflagged walkthroughs after runtime fixes. Fresh chats now show plain empty copy, waiting sibling explains the active reply and disables first Send. Rechecked reload, second child, source loss, continued execution, both clears, surrounding tool controls and cleanup. Both new runs exited 0 and restored the initial launcher root set. Next run node scripts/tauri-dev-shell-ordinary-fork-execution-smoke.mjs.

## Task 7 — Direct package verification

All 20 private arm64 cases passed on the corrected proof. T48 creation and T49 execution ran separately. The creation driver types text, exercises Enter and form submission and never activates a child. The execution driver deliberately activates the live button. Both check the original supervisor and sidecar. Scripts and counters are confined to verification copies. Scope is synthetic and disposable only.

| Layer | Cases and observed outcome |
| --- | --- |
| WebView and authenticated supervisor | Two independent children from one source, rename, capacity eight, switching and one stream, Stop, Force during Resume, repeat Resume with draft, continued Send, reload and stable ordered history. Clear source, continue child, clear child, fresh ordinary Send, workspace clear. |
| Selection and execution | Independent SQLite and hashed call journal agree on claim count, literal user events, inherited tuple, distinct handles and child-only recovery for missing and echoed handles. Failure retained the spent seed state. Cancel and confirm active close preserved the source and detached history. |
| Denials | Private raw starts with wrong owner, selector or missing authority rejected. Incorrect token failed with no execution. Independent transport, Rust, owner and SQLite tests cover malformed/mixed requests, ownership, scope, tampering, mutation races and conflicts. |
| Nine hard stops | Before claim and during CAS preserved the pending child. After claim and inside B preserved spent-empty. After B and within capture retained the child turn without a handle. After capture and after the first fragment retained child identity. After terminal retained completion. Compared quiescent DB and WAL copies before replacement and after exit. Explicit fresh ordinary Send after spent-empty made no second claim. |
| Delivery and teardown | Separate loss after A and after terminal, document retirement either side of A, restart, new document readback and active shutdown. Nine additional SQLite feed changes exercise every durable window independently. No automatic execution. Each package case required owned cleanup. |

## Work by role

| Role | Scope | Result |
| --- | --- | --- |
| Lead and design49 | Task 1, architecture, approved inputs, ownership | GO only within the stated boundary |
| node_test49 and ui_test49 | Tasks 2–5, independent behavior, fault injection and regressions | Passed after corrections |
| node49 | Task 3, guarded Node execution and retained storage | Passed |
| rust49 | Task 4, native authorization and transition ledger | Passed |
| ui49 | Task 5, private callbacks and composer | Passed |
| replay49 and replay_test49 | Task 6, replay and independent cases | Passed |
| smoke49 and lead | Task 7, package proof, staging and walkthrough | Passed |
| review49 | Task 8, technical security review | Initial findings corrected, re-review passed |

### Files changed relative to Tauri 48

Includes existing untracked inputs. Line ranges group nearby changes in the resulting files. This new report also records the decision, validation, findings and remaining approval.

| Change | File | Lines |
| --- | --- | --- |
| New | `scripts/tauri-dev-shell-ordinary-fork-execution-parity.mjs` | 1–572 |
| New | `scripts/tauri-dev-shell-ordinary-fork-execution-parity.test.ts` | 1–200 |
| New | `scripts/tauri-dev-shell-ordinary-fork-execution-probe.cjs` | 1–549 |
| New | `scripts/tauri-dev-shell-ordinary-fork-execution-smoke.mjs` | 1–455 |
| New | `scripts/tauri-dev-shell-ordinary-fork-execution-smoke.test.ts` | 1–361 |
| New | `scripts/tauri-workflow/ordinary-fork-execution.js` | 1–232 |
| New | `scripts/tauri-workflow/ordinary-fork-execution.rs` | 1–216 |
| New | `spikes/tauri-dev-shell/ordinary-fork-execution-rs/Cargo.lock` | 1–422 |
| New | `spikes/tauri-dev-shell/ordinary-fork-execution-rs/Cargo.toml` | 1–33 |
| New | `spikes/tauri-dev-shell/ordinary-fork-execution-rs/build.rs` | 1–3 |
| New | `spikes/tauri-dev-shell/ordinary-fork-execution-rs/fixtures.mjs` | 1–214 |
| New | `spikes/tauri-dev-shell/ordinary-fork-execution-rs/independent.mjs` | 1–414 |
| New | `spikes/tauri-dev-shell/ordinary-fork-execution-rs/index.cjs` | 1–2 |
| New | `spikes/tauri-dev-shell/ordinary-fork-execution-rs/replay.ts` | 1–194 |
| New | `spikes/tauri-dev-shell/ordinary-fork-execution-rs/src/lib.rs` | 1–9 |
| New | `spikes/tauri-dev-shell/ordinary-fork-execution-rs/src/port.rs` | 1–399 |
| New | `src/main/tauri/devShellOrdinaryForkExecution.test.ts` | 1–580 |
| New | `src/main/tauri/devShellOrdinaryForkExecution.ts` | 1–240 |
| New | `src/main/tauri/devShellOrdinaryForkExecutionSqlite.test.ts` | 1–796 |
| New | `src/main/tauri/devShellOrdinaryForkExecutionStore.ts` | 1–115 |
| New | `src/renderer/features/chat/ChatPanel.ordinaryForkExecution.test.tsx` | 1–572 |
| New | `src/renderer/ipc/ordinaryChatForkExecution.test.ts` | 1–51 |
| New | `src/renderer/ipc/ordinaryChatForkExecution.ts` | 1–30 |
| Modified | `scripts/tauri-dev-shell-ordinary-fork-smoke.test.ts` | 319–332, 350–404 |
| Modified | `scripts/tauri-workflow/ordinary-fork.js` | 163–192, 248–249, 340–346 |
| Modified | `spikes/tauri-dev-shell/src-tauri/src/ordinary_chat.rs` | 25–107, 192, 244, 329–410, 511–522, 581–646, 697, 922–931, 952–1044, 1063–1067, 1107–1114, 1157, 1182–1264, 1659–1660, 1737–1763, 1812–1813, 1839–1853, 1869–2269 |
| Modified | `src/main/tauri/devShellChatStream.ts` | 17–32, 68, 105, 215, 229, 253, 281, 305–308, 346, 367–407, 482–484, 514–522, 538, 728–775, 804–849, 885, 903–946, 965–1007, 1041–1053, 1070–1093, 1112–1122, 1139–1158, 1203–1211, 1244–1249, 1266–1269, 1327–1330 |
| Modified | `src/main/tauri/devShellChatStreamStore.ts` | 31–36, 106–110, 212–219, 257, 403–404, 538 |
| Modified | `src/main/tauri/devShellOrdinaryChat.ts` | 1–17, 77–98, 113 |
| Modified | `src/renderer/features/chat/FixtureChatComposer.tsx` | 20, 43, 67, 108–115 |
| Modified | `src/renderer/features/chat/useFixtureChatStream.ts` | 13–17, 129, 149–208, 291–301, 398–431, 502–505, 625–655, 669–702 |
| Modified | `docs/tauri-route-parity.md` | 149–168 |
| Modified | `spikes/tauri-dev-shell/AGENTS.md` | 40–51 |
| Modified | `spikes/tauri-dev-shell/README.md` | 57–77, 98–113 |
| Modified | `spikes/tauri-dev-shell/src-tauri/src/broker.rs` | 192–197, 221–228, 1267, 4692–4725 |
| Modified | `spikes/tauri-dev-shell/src-tauri/src/supervisor.rs` | 526–529, 2605, 2625–2627, 2680–2702, 4893–4898 |
| Modified | `spikes/tauri-dev-shell/src/transport.test.ts` | 9, 4784–5069 |
| Modified | `spikes/tauri-dev-shell/src/transport.ts` | 49–52, 899–978, 1077, 2381, 2395, 2492–2522, 2737–2782, 2857, 2885–2903, 2930, 3054 |
| Modified | `src/main/tauri/devShellSidecar.test.ts` | 3506–3515, 3732–3789 |
| Modified | `src/main/tauri/devShellSidecar.ts` | 28, 922–936, 950–972, 2484–2485, 2514–2516 |
| Modified | `src/renderer/features/chat/AGENTS.md` | 32–39 |
| Modified | `src/renderer/features/chat/ChatPanel.tsx` | 227–233, 668–680, 694, 795, 946–957, 1722–1735, 2445–2468 |
| Modified | `vitest.config.ts` | 83–84 |

### Checkpoint at 15:38:40 MST

Interim 1387 files, 90992682fc8768b8a5e30b01d7f69caae87b401b02733115b7c11f4cf0916a3c. Serial final gate in progress. Fast format, lint, typechecks, inventory, focused groups 401/481/709, cargo fmt, default 204 and comparison 215 tests and clippy passed. T49 through T45 proofs, offline integrations, environment, agents and registration replays passed. Next run the remainder of the running Validation Gate, currently project-folder parity.

### Checkpoint at 15:48:17 MST

Interim 1387 files, 90992682fc8768b8a5e30b01d7f69caae87b401b02733115b7c11f4cf0916a3c. Knowledge including approval, ordinary chat, metrics and all earlier standalone chat checks through Resume passed. The isolated T30 fork-stream replay passed, packaged T30 verification is running. Next run the remaining serial gate commands through Git staging and the package proofs.

### Checkpoint at 15:57:37 MST

Interim 1387 files, 90992682fc8768b8a5e30b01d7f69caae87b401b02733115b7c11f4cf0916a3c. T30 package, diff, workbench and strict Git staging checks passed. T49 package passed all 20 cases a second time. No source drift. Next run the remaining serial gate from T48 package verification through the earlier proofs and comparisons.

### Checkpoint at 16:06:54 MST

Interim 1387 files, 90992682fc8768b8a5e30b01d7f69caae87b401b02733115b7c11f4cf0916a3c. Retained T48 zero-execution proof, T47 ten clear windows, T46 thirteen tab windows and T45 five Resume crash windows and three negative controls passed in the final serial gate. Next run the rest of the ongoing arm64 packages starting with offline integrations.

### Checkpoint at 16:16:11 MST

Interim 1387 files, 90992682fc8768b8a5e30b01d7f69caae87b401b02733115b7c11f4cf0916a3c. Offline settings, project registration and Project Folder packaged checks passed. Ordinary chat startup, reload, interrupted recovery and switch checks succeeded. Next run the remaining ordinary chat, GitHub, shell, workspace and Settings package gates followed by both comparisons.

### Checkpoint at 16:24:54 MST

Interim 1387 files, 90992682fc8768b8a5e30b01d7f69caae87b401b02733115b7c11f4cf0916a3c. Both arm64 comparison modes exited 0. Verified every ordered Electron and Tauri result against the original baseline, source, catalog, inventory, head, offline status, overlap, cleanup, zero failures, 19 equivalent unchanged rows, only clean.toolbar known gap. The full CI gate has started. Next run the remaining CI checks in the running serial gate.

## Final comparisons

Both local reports use the same 1,387-file source digest above and head as Task 1. No promotion or change to comparison policy, catalog, prior baseline archives or inventory. Browser and Claude in Chrome remain deferred. The only gap is clean.toolbar. The clean.chat row covers ordinary completion and reload only. Fork execution requires the independent evidence in Task 7.

- [Normal](../spikes/tauri-dev-shell/.smoke/workflows/run-2d14f48f-4356-4856-b905-a0bdefa75463/report.json) SHA-256 52137392b84b11b7912b1097c6fc158946ffd4910b8002ec376b1e1a3facfae7.
- [With Rust](../spikes/tauri-dev-shell/.smoke/workflows/run-8077f404-8f6e-4695-924e-bafcdef26277/report.json) SHA-256 63b64ab1cc262cce685592f5739c2e6208523019337e52e8b5b8625f15317211.

## Final Validation Gate and /verify

The unmodified command block in the plan ran serially with offline Cargo and exit 0. All blocking checks passed. Verification input is 1,387 files with SHA-256 `90992682fc8768b8a5e30b01d7f69caae87b401b02733115b7c11f4cf0916a3c`. Recomputed after the gate. No production root src-tauri.

| Check | Result |
| --- | --- |
| Formatting, lint, tsc -b, Tauri typecheck, routing | Passed. Inventory remains 64/214 commands, 7/24 events, 6/11 streams and 172 unavailable. |
| Focused gate | 401 Node, 481 renderer and 709 script tests passed. Both new script suites discovered again in the full gate. |
| Native | Rustfmt, 204 default tests, 215 comparison-feature tests and Clippy with warnings denied passed. |
| Rust Anything, arm64 packages, comparison | All commands in plan order passed, including strict Git and earlier fixtures. Both peers overlapped offline, cleaned up and matched all 20 expected pairs. |
| bash ci/harness-gates.sh | 4,905 tests passed, 3 skipped (Windows-only PTY and two opt-in Yarn checks). Electron build, dispatch isolation, dry-run installation and all other blocking checks passed. |
| Advisory | npm audit reported 53 findings, 30 moderate, 16 high and 7 critical. No dependency changes or audit fixes in this phase. |
| Integrity | git diff --check passed. Reviewed 23 new files and 20 modified files against preimages plus this report. No frozen shared, Electron IPC, preload, schema, renderer privilege, capability, native configuration or baseline changes. Default arm64 stage restored, digest cef8451da7a2e1d661939b2a86a840a4ee882b1c849e07d6572d859c87a62f2c. Checked its main bundle for private probes, receipts and replay code. |

The post-gate isolated run of `devShellOrdinaryForkExecution.test.ts` passed “consumes the selected seed once on an authorized first message and saves a distinct child session”. The same test failed through the real loaded interface before runtime work. The package and repeated unflagged walkthrough show the user behavior independently.

### Rollback and review boundary

Discard the owned disposable launch. Never reconstruct a consumed seed. For rollback, compare current files with the manifest and preserve intervening work. The local ignored [preimage archive](../spikes/tauri-dev-shell/.smoke/tauri-49-preimages-90992682fc87.tar.gz) holds only the 20 affected T48 originals and a before/after SHA-256 manifest, including all new files. Archive SHA-256 a7e89c3c6426c88b3910da4d2f451509838c65d313804fed5f6edc64c557063a. Restore those prior versions and remove only T49 additions, retaining this report. Restage, check draft-only children, prior creation and clearing, T30 and both comparisons. No data conversion.

Heightened scrutiny covers private IPC, native grants, SQLite transactions, checkout identity, supervised process recovery and private packaging. The main maintenance risk is agreement between the Node retained ledger, Rust transition checks and the independent verification model. The replay and private package cover different failure modes. The package samples actual document retirement around the claim and reloads after recovery. The independent SQLite matrix exercises all nine feed changes. Results apply only to disposable macOS arm64 offline Development. They provide no authority for real credentials, providers, production cutover or Browser.

## Acceptance and independent verification

- [x] Task 1 pre-code design decision and Task 2 independent failing behavior recorded.
- [x] Tasks 3–5 passed. Exactly one committed claim, explicit first action, independent sessions, stale request rejection, scoped recovery, retained history and cleanup verified.
- [x] Tasks 6–7 passed. New and prior replay, private package, four ordinary launches, all required crash windows, workflow regressions and default staging verified.
- [x] Task 8 technical checks passed. Independent review by review49 and separate verification by verify49 after corrections. Technical verdict **PASS**. The verifier reconstructed the T48 and T49 identities, checked the gate commands and results, 135 successful WebView observations across 20 T49 scenarios, four walkthrough launch records and root sets, both comparison reports and every ordered outcome. Reran inventory, diff check, dispatch isolation, 387 focused tests in eight files, 33 native tests per configuration and the pinned replay including all eight mutations. The verifier inspected the gate and native run evidence and did not launch additional packages.
- [x] On December 19, 2026, Sebastian Romero approved the Tauri 49 security boundary for disposable profiles, including synthetic fork execution and irreversible one-time seed consumption in the launcher-owned Development workspace.

At closure, all 1,387 measured inputs matched the independently verified source SHA-256 `90992682fc8768b8a5e30b01d7f69caae87b401b02733115b7c11f4cf0916a3c`. All 43 phase files matched the saved manifest. The scenario catalog, route inventory, native capabilities, native configuration and approved Tauri 44 baseline matched their recorded hashes. Both saved comparison reports matched their original hashes and all 20 ordered outcomes. Each retained 19 matches, one deferred Browser gap and zero regressions.

**Tauri 49 closed. Browser, including Claude in Chrome, remains deferred. Production Tauri remains NO-GO.**
