# Implementation Report — Tauri 51 — Offline Mixed Conversation Streaming and Fork Session Isolation

## Plan

[Bounded mixed streaming](../plans/tauri-51-offline-mixed-conversation-streaming-and-fork-session-isolation-plan.md). **Closed on December 19, 2026.** Independent technical verification passed and Sebastian Romero approved the disposable security boundary. Browser and Claude in Chrome remain deferred. Production Tauri remains **NO-GO**.

## Orchestration

Parallel subagents. Team flag enabled, TeamCreate unavailable. Independent test authors, module owners, code review and separate verification. Lead owns integration, test discovery, guidance and evidence.

| Task | Owners | Outcome |
| --- | --- | --- |
| 1. Pre-code boundary | Lead, design51 | GO for disposable implementation |
| 2. Independent regressions | testnode51, testnative51, testui51 | Reproduced both refused starts, delayed capture and renderer failures |
| 3. Admission and SQLite | node51 | Verified mixed reservations and exact-row capture |
| 4. Native authority | rust51 | Verified scoped runs and authenticated history |
| 5. Transport and UI | ui51, review51 | Both title regressions fixed and reviewed |
| 6. Replay and provenance | proof51, proof_tests51 | Runtime and historical verification passed |
| 7. Package and walkthrough | package51, smoke_tests51, proofreview51, lead | Reviewed and passed |
| 8. Integration and closure | Lead, verify51, Sebastian Romero | Gate passed, independently verified and approved for disposable profiles |

## Task 1 — Pre-code architecture and security decision

The independently reviewed T50 tree at HEAD `2c869481c8a94b62d67d76afd0d58deff752a92e` plus local changes has 1,416 measured inputs at SHA-256 `229e49efc0e86998d79b45ca8db8a2b648d240c583532e58a641807d950fc1ae`. Entry status has 135 modified and 785 untracked paths including the plan. All 50 T50 manifest paths, both saved reports with all 20 ordered outcomes, inventory, baseline, capability, catalog and configuration matched. Saved 562 prior files privately under `spikes/tauri-dev-shell/.smoke/t51/before`. Original manifest SHA-256 `9ff4ac7eca1f55ac3e5f7303be5eed5fa874cc0dcb666885e69c328869a3349a`. Separate before/after manifest will cover additions. No rollback over intervening edits.

**GO for implementation only** from the lead and independent security reviewer design51 on these inputs. Keep the entire admission table in the plan. Approval for closure is a separate decision.

1. When ordinary starts first, reserve its literal prompt and retain only compatible sibling grants. A child Send or Resume can win the second slot only for a previously claimed, established child with exactly its own latest committed handle. Revalidate at insertion under checkout guard. When established child starts first, reserve room for its future handle and allow a distinct ordinary owner. If ordinary inserts before child capture, update only the child's committed ID, index and owner. Child first execution and missing-handle recovery keep exclusive ownership even after capture.
2. Private child tokens for established operations alone may include `paired: true` in the native history result. Omission means exclusive. Keep existing start envelopes, intent, exact latest turn, single-use token, pinned feed/generation, checkout, read revision and profile. Never accept renderer lineage. Node and Rust must independently derive eligibility before masking. A verified sibling commit may advance a spent reservation, never revive a stale callback. Keep child-only recovery exclusive. Retained provenance survives source loss, child clear ends continuity and a spent-empty child requires fresh ordinary Send.
3. Native lock order remains ledger → streams → event feeds → workspace reviews. No blocking under locks. Serialize short SQLite operations only. Bind an observed pre-capture turn ID and index separately from delivery of started, accept only the matching first frame once and prove one-way capture. Preserve prefixes and terminal identity. First admission publishes working. A sibling keeps it working until last settlement, with one needs_attention before idle readback. Failed reservations do not publish status. Cancel before dispatch releases the slot. Later interruptions affect only the pinned run. Confirmed active close uses the exact verified terminal or fails closed.
4. On uncertainty retire grants, require Refresh and explicit user action. Reconcile each abandoned turn once before serving traffic. Keep hidden rows and event ordering. Never restore seeds, credentials or sessions from a parent. Verify new live integrations and reconstruct all 54 T50 and eight T49 original pins in memory with the original T50 verifier. Do not execute historical bytes. All private probes stay in disposable verification copies. No public route, schema, Electron, capability, production or real provider change.

Entry replay passed before test work. T50 returned 50 recorded, 200 fresh, 100 perturbed, 16 independent and 24 malformed cases. T49 returned 49/200/100/27/32. Both had zero differences and detected all seven and eight mutation families respectively. Logs in the private t51 directory. Independent test authors testnode51, testui51 and testnative51 own the red phase.

## Task 2 — Independent behavioral regressions

testnode51 exercised a real fork and first Send against disposable SQLite. At 500 ms each start order saved one streaming turn instead of two. testui51 observed disabled Send, absent Resume and refused sibling dispatch with positive scoped callbacks. testnative51 independently reproduced both denied second reservations in the native ledger while the missing-handle exclusion passed. The lead combined run in `t51/red51.log` recorded six behavioral failures and 25 passing T50 controls. Vitest discovery now includes the planned parity and smoke suites. Guidance changes describe the target behavior pending verification.

Expanded T50 results before runtime edits. The real Electron supervisor with mocked adapters passed 10 SQLite traces. The disposable sidecar failed 15 of 24 new SQLite cases, including a read between admission and capture. Four new native cases failed while exclusive recovery stayed protected. UI and transport failed 15 cases with 236 controls passing. Interim combined command returned 23 failures and 255 passes while the authors were adding cases. Red evidence used actual services and loaded interfaces.

### Pass 1 checkpoint

At 19:48 MST the red phase measured 1,421 inputs at `71d85e2ff389a806b897d86b2ecb89d812a4be4084d3cb9e16f9130a2d962a2c`. Twelve changed paths including five additions plus this report. Node, Rust and UI module owners are integrating Tasks 3–5 against the new independent tests. Next run `node scripts/vitest-electron.mjs run src/main/harness/supervisor.mixed.test.ts src/main/tauri/devShellOrdinaryMixed*.test.ts src/renderer/features/chat/ChatPanel.ordinaryMixed.test.tsx src/renderer/ipc/ordinaryChatMixed.test.ts spikes/tauri-dev-shell/src/transport.test.ts`. No live app, package build or shared verification process.

## Tasks 3–5 — Implementation and initial verification

- **Node** — node51 added separate established-child and quota decisions and exact-row capture. Both private start envelopes remain unchanged. The T49 selector handles idle starts and missing-session recovery. A reservation for a verified continuation remains bound to its own snapshot across a sibling read. All 24 SQLite cases passed. testnode51 added 21 pure policy cases. All 411 Node tests passed in 24 files.
- **Native** — rust51 added a private established-child decision, paired tokens and run tracking including a pre-frame row witness. 213 default and 224 comparison tests passed with rustfmt and Clippy, including the five independently authored native cases.
- **Renderer** — ui51 updated private transport and confirmation. The existing ChatPanel per-target merge needed no change. 511 tests passed in 24 suites, plus Tauri typecheck and targeted lint and format. Legacy React act warning in ChatPanel.test.tsx. The lead combined run passed 285 tests before the 21 pure cases were added.
- No generic unlock for a fork, no contract or schema change. The T49 exclusive capture path remains unchanged. The new path verifies the exact established child record independently of workspace insertion order.

### Task 7 — Ordinary walkthrough

Unflagged `npm run tauri:dev`, native Apple silicon. The lead used macOS Accessibility limited to the exact workspace debug executable. In a fresh Development profile the visible example produced an empty child. During first Send the ordinary sibling retained its draft and Send was disabled. After completion both mixed orders worked. The first ordinary message automatically titled the tab, both replies were stoppable, a third tab retained its disabled draft and the final tab actions returned. Stopped and explicitly resumed each target while its sibling remained working. Drafts typed before Resume survived.

Triggered the development server's normal page reload by updating the timestamp of unchanged index.html during two partials. Both tabs showed interruptions with the correct saved content and required manual Resume. After restarting both, terminated only the launch-owned child process after checking parent and executable. Refresh recovered both interruptions under a new supervised child. Explicitly resumed both again and verified completion. Cancel and confirmed close on the active child preserved the running ordinary reply. Created another fork through the original example, repeated with the ordinary owner as target and verified child survival. Quit returned zero and launch root sets were identical.

166 successful Accessibility checks with no failed action. [Sanitized record](../spikes/tauri-dev-shell/.smoke/t51/walkthrough.txt) SHA-256 `c219b39bf8de2ae9915c42118eabaf5b6ed633ae69e40d03b0fe4fd590be652d`. Forced close used the real interruption path. Direct five-second Force stop verification is reserved for the private package. The proof owner normalized one sessionRecovery import during this run. Check the staged sidecar against walkthrough SHA-256 `9536df0ace1951cd9ad4c1c535574e0675a3a7670387c20c0e0df0fcd8fca0e3` after restaging.

Restaging after import normalization reproduced the exact sidecar SHA-256 used for the walkthrough. Task 2 combined validation on the expanded suite passed all 306 tests and Tauri typecheck. Inventory unchanged.

## Task 6 — Layered evidence

proof51 implemented the pinned mixed verification crate and provenance chain. proof_tests51 retained predecessor assertions and linked all 10 Electron schedules to the replay expectations. The new verifier measures 79 live inputs, reconstructs 11 changed T50 files in memory and requires the unchanged T50 verifier to attest all 54 T50 inputs and eight T49 preimages. Root at first pass `8a189d16986a16219c541339292e10fd9ef807c1d4eb4da1e73b95874a0097a3`. All 242 focused replay and supervisor tests passed. Rust Anything 6.1.0 matched 51 recorded inputs, 200 fresh and 100 perturbed at seed 51, 16 independent and 24 malformed inputs with zero differences. Eight quota boundaries, 10 schedules and nine mutations with difference counts 2/1/21/1/2/42/1/1/51 verified. Native admission and eligibility use extracted Rust functions. The other pure Rust models are verification-only. The staged sidecar retains SQLite and runtime scheduling.

### Pass 2 checkpoint

Task 7 private package in progress. smoke_tests51 caught acceptance of Resume before Stop committed and of a third busy example tab. package51 corrected both. The legacy T49 smoke is running under session 24703 with `spikes/tauri-dev-shell/.smoke/t51/check49.log`. Wait for exit before running the T51 command. No other desktop process should be started concurrently. Next command `node scripts/tauri-dev-shell-ordinary-mixed-smoke.mjs`.

### Integration finding — automatic ordinary title during child Resume

The T49 package passed (two children, nine crash windows, cancellation, Resume, reload and shutdown). Both historical receipts were byte-identical to entry. Strict Git returned 58 cases and zero differences. The initial T51 arm64 package passed both start orders, reverse settlement, pending exclusion, together and ordinary Stop/Resume. It stopped at `completed-b:stop-b:252` after starting a child Resume alongside an ordinary sibling's first message.

Independent reviewer review51 identified the cause. The child read confirmed the automatic sibling title but the panel still cached Untitled with the newer history. testui51 reproduced three actual failures, legitimate Send and Resume rejected and rollback to Untitled accepted. The unrelated-title and two pre-capture frame controls passed. Runtime changes, new native results and renewed live source pins are required. The prior ordinary walkthrough used an already named sibling during Resume.

### Pass 3 checkpoint

ui51 corrected the panel's verified sibling title merge. Six new tests and all 517 renderer/transport tests passed. The second packaged run (session 40047, `spikes/tauri-dev-shell/.smoke/t51/arm51b.log`) has passed both orders and pending rejection. Snapshot of 50 changed paths in `.smoke/t51/changes.json` at interim source digest `19f70d37ea6c243e256637c7331dc3fb85766e2cd5acf508099033ca56e1d06e`. The private copy predates the pending proof edits. Wait for exit, then `npm run tauri:dev` for a targeted automatic title walkthrough.

proofreview51 found that final-state replay could collapse three completion schedules and that the crash driver did not inspect the original authenticated trace before restart. Require ordered owner events, release batches and exact observed crash prefixes before accepting either proof. No comparison or approval credit for partial runs.


### Pass 4 checkpoint — independent findings resolved

- The second arm64 package exited zero after 27 launches. That run verified the child automatic title fix. It preceded the expanded crash trace checks.
- review51 then identified a second handoff. A first ordinary message and another ordinary job were running. Stopping the second job preserved the first job's history but lost its automatic title. An established child could start in the freed slot and then reject that title. testui51 reproduced the false Refresh with three accepted starts. ui51 now preserves the verified tab snapshot on every ordinary confirmation. Standalone fixtures retain their per-owner merge. All 17 mixed renderer cases and all 518 renderer and transport tests passed. Independent runtime code/security re-review **PASS**.
- proof51 and proof_tests51 added ordered events, release groups, settlement groups and terminal IDs. Electron's extra child session write affects the controlled joint settlement schedule. The supplemental check distinguished 10 schedules over 94 frames and detected 10 reversed settlement and 10 merged delta controls. 245 focused tests passed. T50 and T49 receipts exactly matched entry, strict Git passed. The three reviewed UI files required one final live pin update to `f6a1947473ff4c998c4051e08b15ddb1e6d0999bb4d01979c59065ea3f3625bb`. Verified 82 live inputs, 54 T50 inputs with 12 reverse edits and eight nested T49 originals.
- smoke_tests51 and package51 added owner-bound dispatch checks at 11 crash points before replacement. Forced exits within transactions are synchronous. Ordered output drains at private boundaries prevent loss of a status already emitted. The denied tab itself must stay idle. All 68 scoped smoke tests passed. proofreview51 re-reviewed proof and package code with 10 distinct TypeScript outputs. **PASS**.
- Repeated unflagged development walkthrough after the changes. The ordinary tab gained its first title during child Stop and Resume. Completion preserved the draft. A second ordinary job stopped and the child took the freed slot, then stopped while the original ordinary owner remained working. Independent drafts survived switching and child Resume. The original reply completed. New chat was disabled at eight tabs. Quit exited zero with the original root set. Initial Accessibility attempts selected the first of two identically named tabs, tried to set drafts in read-only active Send fields and expected an enabled New chat at capacity. Retried with the second tab, editable interrupted drafts and the eight-tab check. The raw private action log retains these attempts under `t51/title-checks.log` at SHA-256 `f48ec131091db1f5cbba809505999307554f0bd5ac1dcf23710831aa64544dfd`.

At 20:17 MST 1,447 inputs at `5c977ab7d2ee90f967165e4d842a1d35775561af6611f75ef125ab1199c10533`. Preview manifest of 31 added and 19 modified paths in `t51/changes.json`. Session 76259 is verifying the revised package in `t51/arm51c.log`. After exit zero, run `bash spikes/tauri-dev-shell/.smoke/t51/gate` with the before/after measurement wrapper. No concurrent desktop launches.


## Task 7 — Packaged result and Task 8 entry

At 20:24 MST the revised arm64 proof exited zero. The 27 private launches covered both start orders and both terminal orders, pending and sibling denial, source clear, joint release, each Stop/Resume, both delayed Force stop buttons, each active close and cancellation, natural completion during confirmation, reload, 11 authenticated crash windows and shutdown with both running. The separate SQLite and renderer tests cover the three-tab handoff, stale/readback cases and actual sibling progress while resuming. Private package holds the peer at its first delta during controlled Stop/Resume. The package is a disposable debug verification build. No distribution signing or release credit.

The three smoke suites passed all 68 assertions. The private log `t51/arm51c.log` has SHA-256 `eee6263a3572d5f7399ee439c9262cff45d5bfb2aac85706b882e80dfc5ad0d4`. An early formatting and typecheck wrapper attempted to assign zsh's read-only status variable after the checks. Reran development typecheck with exit checking and repeated all checks in the main gate.

### Pass 5 checkpoint

At 20:24 MST session 77021 started the full serial gate on the identical 1,447 inputs above. No skips requested, original umask 022, Cargo offline. 50 paths verified against `t51/changes.json` with SHA-256 `dc59819889fd543eb7db8c9c6df48caaddd0acae8cf30de1714f431fc287838d`. Monitor `tail -6 spikes/tauri-dev-shell/.smoke/t51/gate.log`. Wait for completion before final verification.

## Files changed

Relative to the saved pre-implementation worktree, including earlier untracked work. This report is additional. Modified ranges use final line numbers. The legacy parity entry points invoke the composed verifier. No historical proof output has been replaced.

| Change | File | Lines in final version |
| --- | --- | --- |
| Created | `scripts/tauri-dev-shell-ordinary-mixed-parity.mjs` | 1–708 |
| Created | `scripts/tauri-dev-shell-ordinary-mixed-parity.test.ts` | 1–303 |
| Created | `scripts/tauri-dev-shell-ordinary-mixed-probe.cjs` | 1–529 |
| Created | `scripts/tauri-dev-shell-ordinary-mixed-provenance.mjs` | 1–78 |
| Created | `scripts/tauri-dev-shell-ordinary-mixed-smoke.mjs` | 1–399 |
| Created | `scripts/tauri-dev-shell-ordinary-mixed-smoke.test.ts` | 1–596 |
| Created | `scripts/tauri-workflow/ordinary-mixed-trace.test.rs` | 1–194 |
| Created | `scripts/tauri-workflow/ordinary-mixed.js` | 1–435 |
| Created | `scripts/tauri-workflow/ordinary-mixed.rs` | 1–580 |
| Created | `spikes/tauri-dev-shell/ordinary-mixed-rs/Cargo.lock` | 1–422 |
| Created | `spikes/tauri-dev-shell/ordinary-mixed-rs/Cargo.toml` | 1–33 |
| Created | `spikes/tauri-dev-shell/ordinary-mixed-rs/build.rs` | 1–3 |
| Created | `spikes/tauri-dev-shell/ordinary-mixed-rs/fixtures.mjs` | 1–91 |
| Created | `spikes/tauri-dev-shell/ordinary-mixed-rs/independent.mjs` | 1–100 |
| Created | `spikes/tauri-dev-shell/ordinary-mixed-rs/index.cjs` | 1–2 |
| Created | `spikes/tauri-dev-shell/ordinary-mixed-rs/provenance.json` | 1–592 |
| Created | `spikes/tauri-dev-shell/ordinary-mixed-rs/replay.ts` | 1–374 |
| Created | `spikes/tauri-dev-shell/ordinary-mixed-rs/src/lib.rs` | 1–9 |
| Created | `spikes/tauri-dev-shell/ordinary-mixed-rs/src/port.rs` | 1–230 |
| Created | `spikes/tauri-dev-shell/ordinary-mixed-rs/traces.mjs` | 1–66 |
| Created | `spikes/tauri-dev-shell/ordinary-mixed-rs/traces.rs` | 1–128 |
| Created | `spikes/tauri-dev-shell/ordinary-mixed-rs/traces.ts` | 1–116 |
| Created | `spikes/tauri-dev-shell/src-tauri/src/ordinary_mixed.rs` | 1–93 |
| Created | `spikes/tauri-dev-shell/src-tauri/src/ordinary_mixed_tests.rs` | 1–162 |
| Created | `src/main/harness/supervisor.mixed.test.ts` | 1–363 |
| Created | `src/main/tauri/devShellOrdinaryMixed.test.ts` | 1–307 |
| Created | `src/main/tauri/devShellOrdinaryMixed.ts` | 1–114 |
| Created | `src/main/tauri/devShellOrdinaryMixedSqlite.test.ts` | 1–775 |
| Created | `src/main/tauri/devShellOrdinaryMixedStore.ts` | 1–34 |
| Created | `src/renderer/features/chat/ChatPanel.ordinaryMixed.test.tsx` | 1–568 |
| Created | `src/renderer/ipc/ordinaryChatMixed.test.ts` | 1–63 |
| Modified | `docs/tauri-route-parity.md` | 154, 164–170 |
| Modified | `scripts/tauri-dev-shell-ordinary-concurrency-parity.mjs` | 3 |
| Modified | `scripts/tauri-dev-shell-ordinary-concurrency-parity.test.ts` | 2 |
| Modified | `scripts/tauri-dev-shell-ordinary-fork-execution-parity.mjs` | 3 |
| Modified | `spikes/tauri-dev-shell/AGENTS.md` | 108–114 |
| Modified | `spikes/tauri-dev-shell/README.md` | 63–72, 120–122 |
| Modified | `spikes/tauri-dev-shell/src-tauri/src/ordinary_chat.rs` | 2–6, 41, 62, 103, 352–354, 713, 1136–1140, 1147, 1261, 1273–1274, 1331, 1346–1358, 1392, 1399–1401, 1416–1427, 1449–1462, 1477–1486, 1497, 1541 |
| Modified | `spikes/tauri-dev-shell/src-tauri/src/ordinary_concurrency.rs` | 36–37, 47–55, 60–65, 80–84, 89–91, 102–112, 137–139, 145–146, 152–156, 205–220, 258, 263 |
| Modified | `spikes/tauri-dev-shell/src-tauri/src/supervisor.rs` | 1545–1546, 2682, 2705–2711, 2734–2741 |
| Modified | `spikes/tauri-dev-shell/src/transport.test.ts` | 4840–5012 |
| Modified | `spikes/tauri-dev-shell/src/transport.ts` | 899–902, 914–915, 929–930, 937, 942–944, 967, 976–977, 982–983, 2538–2539, 2562–2563, 2592, 2788–2796, 2810, 2906–2907, 2931–2935, 3076, 3091–3111, 3126–3134 |
| Modified | `src/main/tauri/devShellChatStream.ts` | 18–26, 879–882, 937–939, 946–966, 991–1000, 1008–1014, 1027, 1074–1079, 1092–1094, 1184, 1215, 1366–1371 |
| Modified | `src/main/tauri/devShellChatStreamStore.ts` | 38, 499–534, 564–566 |
| Modified | `src/main/tauri/devShellSidecar.ts` | 2546–2547, 2554–2555 |
| Modified | `src/renderer/features/chat/AGENTS.md` | 15–19 |
| Modified | `src/renderer/features/chat/ChatPanel.tsx` | 687–699, 724 |
| Modified | `src/renderer/features/chat/useFixtureChatStream.ts` | 19, 113, 183, 203–207, 212–226, 246–253, 271–290, 333, 362, 388–390, 406–416, 435–441, 451, 541–543, 553–556, 572, 578–584, 622–624, 704–711, 825, 832–836, 888–889 |
| Modified | `src/renderer/ipc/ordinaryChatConcurrency.ts` | 8, 38–48 |
| Modified | `vitest.config.ts` | 87–88 |

## Rollback

[Verified private preimages](../spikes/tauri-dev-shell/.smoke/tauri-51-preimages-5c977ab7d2ee.tar.gz), mode 0600, SHA-256 `5ba45ef2ec364f5a608ad11deb0c1ebd139055244f159e1099d3c789f5e3721d`. Reopened and matched every byte of 19 originals and the 50-path before/after manifest. This local archive is ignored by Git. Preserve the report and archive until review. Stop only the owned disposable launch. Validate the manifest against each live path first. Restore verified originals for unchanged modifications and remove only exact T51 additions. Resolve any intervening edits separately. Never touch live profiles or restore a spent seed. No schema rollback. Restage, check T50's two ordinary slots and exclusive child execution and rerun T49/T50 proofs, both packages and both comparisons.

## Gate checkpoints


- 20:32 MST — 514 main, 518 UI, 817 tooling tests, both native configurations, Clippy and the mixed, T50, T49, T48, T47, T46 and T45 replays passed. Snapshot and all 50 paths unchanged at `5c977ab7d2ee`. Continue session 77021 with `tail -6 spikes/tauri-dev-shell/.smoke/t51/gate.log`.
- 20:42 MST — Settings, registration, project folder, ordinary chat, GitHub, analytics and Knowledge parity passed. Legacy chat through Resume passed both parity and smoke. Snapshot and all 50 paths unchanged at `5c977ab7d2ee`. Continue session 77021 with `tail -6 spikes/tauri-dev-shell/.smoke/t51/gate.log`.
- 20:52 MST — Legacy fork streaming, Git diff, workbench and strict staging parity and package runs passed. The integrated T51 package has passed both start orders, reverse finish and pending denial. Snapshot and all 50 paths unchanged at `5c977ab7d2ee`. Continue session 77021 with `tail -6 spikes/tauri-dev-shell/.smoke/t51/gate.log`.
- 21:00 MST — The integrated T51 mixed package and T50 concurrency package passed. T49 package underway. Snapshot and all 50 paths unchanged at `5c977ab7d2ee`. Continue session 77021 with `tail -6 spikes/tauri-dev-shell/.smoke/t51/gate.log`.
- 21:10 MST — T49 execution, T48 fork creation, T47 clearing and T46 conversation tabs passed, including the earlier 13-window tab checks. T45 Resume underway. Snapshot and all 50 paths unchanged at `5c977ab7d2ee`. Continue session 77021 with `tail -6 spikes/tauri-dev-shell/.smoke/t51/gate.log`.
- 21:19 MST — Resume, offline Integrations, Environment, Agents and registration package suites passed. Checking project folder. Snapshot and all 50 paths unchanged at `5c977ab7d2ee`. Continue session 77021 with `tail -6 spikes/tauri-dev-shell/.smoke/t51/gate.log`.
- 21:28 MST — All planned packaged smoke checks passed. Default stage restored, ordinary comparison exited zero, with-rust underway. Snapshot and all 50 paths unchanged at `5c977ab7d2ee`. Continue session 77021 with `tail -6 spikes/tauri-dev-shell/.smoke/t51/gate.log`.

## Task 8 — Validation gate and /verify

The [full serial gate](../spikes/tauri-dev-shell/.smoke/t51/gate.log) exited zero at 21:32 MST after 67 minutes and 43 seconds on macOS arm64. Log SHA-256 `90cfa8f54bf56e97bd55335af9b513410de167539e3f6f35fbd3005673b3e678`. Before and after measurements matched byte for byte, including the 50-path manifest and the set of temporary launch roots. The final stage trap returned zero. No root `src-tauri`.

| Gate | Result |
| --- | --- |
| Format, ESLint, project TypeScript, Tauri TypeScript and route inventory | PASS. 64 of 214 commands, seven of 24 events and six of 11 streams admitted across modes. 172 unavailable |
| Supervisor, service, SQLite and IPC | PASS. 514 tests across 29 files including ten Electron schedules, 21 mixed policy cases and 24 mixed SQLite cases |
| Renderer and transport | PASS. 518 tests across 24 files including 17 mixed panel cases |
| Proof tooling, private package drivers and workflow protections | PASS. 817 tests across 64 files including 25 mixed replay and 22 mixed smoke cases |
| Rust | PASS. rustfmt, 213 default and 224 comparison tests, Clippy with warnings denied |
| Offline replay | PASS. T51 51 recorded, 200 fresh, 100 perturbed, 16 independent and 24 malformed at seed 51. No unexplained differences. All nine mutation families detected plus delivery controls. All required earlier replays including strict Git passed |
| Native package matrix | PASS. 27 T51 scenarios again, both ordinary predecessors, all planned fixtures and earlier packages. Private trace, probe, receipt and proof markers absent from default native debug executable and staged sidecar. Sidecar digest matched walkthrough |
| `bash ci/harness-gates.sh` | PASS. 417 test files passed and one skipped. 5,134 tests passed, three skipped. Build, dispatch isolation and dependency verification passed. No gate skipped |
| Final guards | PASS. `git diff --check`, measured inputs, historical comparisons, stage recovery, no production tree |

The focused counts overlap full CI. Windows-only PTY and two opt-in Yarn tests were skipped. Existing React act warnings, experimental SQLite and Browserslist notices remain. The advisory dependency audit still reported 53 findings, 30 moderate, 16 high and seven critical. No dependency remediation in this phase.

### Direct behavior

After the full gate, reran these tests independently of the comparison rubric.

```bash
node scripts/vitest-electron.mjs run src/main/tauri/devShellOrdinaryMixedSqlite.test.ts -t 'commits distinct simultaneous partial replies|captures the earlier child only|cold-opens two committed'
node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel.ordinaryMixed.test.tsx -t 'checks sibling automatic title|keeps an automatic title'
```

Four SQLite cases passed. On both formerly failing start orders, at 500 ms the two owners each had their own committed prompt and text, turn indices 2 and 3, a private established handle only on the child, masked public sessions and one working workspace. The terminal edge was needs_attention once, then idle on readback. A delayed child capture behind another insertion updated the correct row. Repeated cold opens preserved interrupted turns and explicit reverse Resume. Five renderer cases passed covering both title failures and rejection of unrelated and rolled-back titles.

### Baseline identity

Both [normal](../spikes/tauri-dev-shell/.smoke/workflows/run-1f5410de-2d7b-4634-a5f9-0ff8488bc00f/report.md) and [with Rust](../spikes/tauri-dev-shell/.smoke/workflows/run-cb6c92e9-82b3-480b-be85-908e9833b810/report.md) ran offline with overlap, cleanup and exit zero. Compared every ordered id, Electron result and Tauri result to T44. Each returned 19 unchanged matches and one known gap, `clean.toolbar`, with zero regressions. No comparison credit added. `clean.chat` still covers ordinary completion and reload only.

| Input or receipt | SHA-256 |
| --- | --- |
| Measured sources | `5c977ab7d2ee90f967165e4d842a1d35775561af6611f75ef125ab1199c10533` |
| T44 baseline | `d2b1d1c6ebb0ea156448482fc6e9c2a31ac427cef8556cf30e67d3a5bd7af3ff` |
| Scenario catalog | `3fa050ff97b064e776e6c76ca6f4cf96794c560bb8f02b5fd02bdaaf934215c9` |
| Inventory | `ac20c380df1f48d024880bc976c5c8099bcd1d4fd50d78eb3212942d10ee235d` |
| Native capability | `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` |
| Native configuration | `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b` |
| Normal JSON | `7fdcf7f3b101a2eb003faef276b35bbbc0edfbfce0920176151b5cfbf2c417aa` |
| With Rust JSON | `1dffb95d548919eaeb989bfc619c0d76e8fa5c9cda0c5ccf5163c28e4db678cd` |

## Heightened scrutiny and limitations

The change crosses private UI transport, native stream authorization, Node-owned SQLite transactions, checkout validation and private process faults. review51 reviewed runtime isolation and proofreview51 reviewed packaging, observations and teardown. No public route, shared type, preload capability, schema, provider, live repository permission or credentials introduced. The main renderer remains isolated. Guidance updated in the chat and development-shell working agreements, shell README and route backlog.

The main maintenance risk is duplicated lineage checks in Node and native code. A new transition needs agreement at both boundaries and new negative controls. Controlled schedules and finite crash points cannot cover every real timing. Private barriers change timing, so the separate ordinary walkthrough also matters. Evidence covers disposable synthetic execution on arm64 only. It provides no live provider, Intel, release or Browser clearance.


## Acceptance and decisions

- [x] Reviewed design, failing regressions and verified rollback preimages.
- [x] Two ordinary jobs or one ordinary and one established child overlap in both orders. One working edge and one final attention edge.
- [x] Independent drafts, interruption, Resume, Force stop, active close, natural settlement and title handoff.
- [x] Reject conflicting, forged, substituted, stale and cross-owner starts. Preserve pending seeds and exclusive first Send and reconstruction.
- [x] Retained history, capture, session ownership, restart, reload, crash and teardown checks passed.
- [x] Full blocking gate, both comparisons, ordinary walkthrough, arm64 package, independent tests and replay passed.
- [x] Independent technical verification **PASS**. verify51 independently ran 120 tests across seven suites, lint, typecheck and dispatch isolation. Reproduced both SQLite orders, delayed capture, repeated cold recovery, exact status edges, pin drift controls and the three-tab title handoff. Recomputed all 1,447 source inputs and compared both sets of 20 rows with T44. Inspected the saved 27-phase package, 11 crash checks, both walkthroughs, rollback bytes, root sets and exclusion of private markers. The verifier used the recorded desktop evidence, with no second independent desktop launch.
- [x] On December 19, 2026, Sebastian Romero approved the Tauri 51 security boundary for mixed offline conversations in disposable profiles. This covers one ordinary conversation and one established synthetic fork running together in the launcher-owned Development workspace. First-message seed consumption and missing-session reconstruction remain exclusive. Two forks cannot run together.

At closure, all 1,447 measured inputs matched the independently verified SHA-256 `5c977ab7d2ee90f967165e4d842a1d35775561af6611f75ef125ab1199c10533`. All 50 phase files matched the archived manifest. The T44 baseline, scenario catalog, route inventory, native capability and configuration retained their recorded hashes. Both saved comparison reports matched their original hashes and all 20 ordered outcomes, with 19 matches, one deferred Browser gap and zero regressions in each mode.

**Tauri 51 closed. Browser and Claude in Chrome remain deferred. Production Tauri remains NO-GO.**
