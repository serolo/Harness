# Implementation report — Tauri 52 — Offline Concurrent Forked Conversations and Session Isolation

## Plan

[Implementation plan](../plans/tauri-52-offline-concurrent-forked-conversations-and-session-isolation-plan.md). **Closed on December 20, 2026.** Independent technical verification passed and Sebastian Romero approved the Tauri 52 security boundary for disposable profiles. Tauri 41 Browser and Claude in Chrome remain deferred. Production Tauri remains **NO-GO**.

## Result and acceptance criteria

In ordinary `npm run tauri:dev`, establish each fork separately from the offline example in Development. Then send follow-ups in both tabs. Each child keeps its own session, transcript, draft, Stop, Force stop and Resume. Two jobs and eight tabs remain the limits. First Send, seed consumption and missing-session reconstruction still require an idle workspace.

- [x] Tasks 1–2. Recorded pre-code decision, T51 identity, rollback preimages, original refusal, independent failures and real Electron reference schedules.
- [x] Tasks 3–5. All four ordered pairings, two committed partial replies, distinct handles, isolated authorization, release and status verified. Rejected a third job, duplicate, stale, substituted, replayed, out-of-scope and exclusive requests. Verified source removal, child clear, capacity and no automatic execution.
- [x] Tasks 6–7. Historical proofs and strict Git preserved. Rust Anything, independent tests, packaged Apple silicon verification and unflagged walkthrough passed. Both active close directions, cancellation, late confirmation, replacement, lost acknowledgements, recovery and shutdown verified independently of the comparison score.
- [x] Task 8 technical gates. Both comparisons retained 19 matches, one deferred Browser gap and no regressions. Final source and rollback hashes verified.
- [x] On December 20, 2026, Sebastian Romero approved concurrent execution of two independently established synthetic forks in the launcher-owned disposable Development workspace. First-message seed consumption and missing-session reconstruction remain exclusive.

**Independent technical PASS.** verify52 recomputed all 1,480 final inputs and reproduced the exact 1,447-input T51 digest from the 60-path rollback manifest. Independently checked both JSON reports against every ordered T44 triple and inspected packaged, walkthrough and cleanup evidence. Reproduced 126/126 focused Vitest cases, 17/17 native cases including pre-frame status and checkout revocation, and 11/11 recovery and lost-acknowledgement cases on repeat. Independent fast gate passed. The full gate log exited zero.

**/verify verdict — VERIFIED for the bounded offline behavior.** At closure, the 1,480-input source digest, protected files and both comparison reports still matched the independently verified results. The Tauri 44 baseline is unchanged.

## Orchestration

Parallel subagents by module. Team flag enabled, TeamCreate unavailable. Lead owns architecture, integration, discovery, guidance and evidence. Test authors are independent from runtime and tooling owners. Separate technical verification and named human security approval required.

## Task 1 — Pre-code architecture and security decision

Entry HEAD `2c869481c8a94b62d67d76afd0d58deff752a92e` plus 135 modified and 818 untracked paths. All 1,447 inputs matched `5c977ab7d2ee90f967165e4d842a1d35775561af6611f75ef125ab1199c10533`. Matched all 50 T51 archive paths, both comparison hashes and all 20 ordered T44 rows, inventory, configuration, capability and catalog. Saved 580 originals under the private `spikes/tauri-dev-shell/.smoke/t52/before` directory. Original manifest SHA-256 `0f4868cbe1145ac433d9ec7ca976aad153b766fbafd5a6a5a74f8df9605b11a8`. Record changes separately and never overwrite intervening user edits.

**GO for implementation only.** Lead and independent reviewer design52 accepted this bounded design before code changes. The separate human approval for closure is recorded above.

1. Preserve T51 guards for all existing pairs and add a narrow two-established-child branch. Establish independently using two idle T49 claims. Verify each consumed seed, exact membership and visible predecessor, distinct own handle and inherited tuple, proof of authorized scope, checkout, revision and generation before projection. No generic pair fallback, session sharing, arbitrary inputs or first/reconstruction overlap. Clearing ends continuity. Spent-empty and source-loss rules stay in effect.
2. Reserve and spend by exact context, turn, intent, owner and feed before awaiting. Keep only compatible distinct callbacks. Consume all starts at capacity and require fresh read on settlement. Prove budgets for both prompt reservations and projected handle growth. Validate both in-flight predecessors in the serialized SQLite operation and match insertions by exact ID and index. Allow capture after a newer sibling insert only on the owning provisional row. Propagate independent prefixes without granting authority for unrelated edits. Never change retained quotas.
3. Use private ordered authenticated commit receipts, one after insertion and one after terminal persistence for scoped ordinary jobs, including paired children. Bind to stream request, scope, generation, context and turn. Send from the serialized postcommit path before public status or a later transaction can publish. Rust alone consumes them. Do not forward to the WebView or add public routes. Keep a failed precommit reservation distinct from a committed pre-frame child. Accept attention only for the last committed owner. A terminal commit may precede its public frame. Reject stale, duplicate and crossed receipts. Preserve native lock order and retire stale grants. No wait on I/O under locks.
4. A live child that has not captured a handle remains bound to its own admission. On restart reconcile every abandoned turn once, never reissue actions. Require exclusive explicit reconstruction when capture is missing. Fail closed on ambiguous ownership. Preserve per-tab drafts while switching, require exact active close confirmation, and verify a survivor independently. No synthetic execution outside launcher-owned Development. T51 historical denial remains pinned and will be proven alongside live T52 policy. No public contract, schema, Electron or capability changes.

## Task 2 — Independent red observations

Entry T51, T50 and T49 replays exited zero and matched all three saved receipts byte for byte. T51 retained its two-child rejection, nine mutation families, 10 delivery schedules and 94 frames. Lead registered parity and smoke discovery and updated shell guidance, chat guidance, README and route backlog for the target behavior.

Before runtime edits, the lead used unflagged `npm run tauri:dev` on Apple silicon. The project-local macOS Accessibility helper checks the target process and exact debug executable. Two test-only Rust edits caused automatic rebuilds before interaction. After the rebuilds two same-label children were created from one example. Each first Send completed alone. While either was replying, Send on the other tab was disabled, then re-enabled with its unsent draft preserved. This reproduced the T51 denial in both directions. Quit returned zero with matching temporary roots. Evidence in `t52/red-checks.log`.

- dbtest52 found only one persisted partial at 500 ms in both admission orders.
- rstest52 found both second reservation and refreshed sibling grants denied. The missing-session exclusion still passed.
- uitest52 reproduced loss of the other Resume callback and suppression of a second Send even when the clicked sibling had an authorized action. Both orders failed.

### Pass 1 checkpoint

At 23:36 MST, 1,450 inputs at `90e1d6c4dc4a4848b9020538dc53946f9664ac6a37e9acfe663338bab64049c4`. Twelve paths in the private `t52/pass1` snapshot. Red logs `db-red.log`, `rust-red.log`, `ui-grant-red.log`, `ui-panel-red.log`. Additional test vectors in progress. No outstanding desktop launch. Next run `node scripts/vitest-electron.mjs run src/main/harness/supervisor.forkPair.test.ts src/main/tauri/devShellOrdinaryForkPair*.test.ts src/main/tauri/devShellOrdinaryMixedSqlite.test.ts src/renderer/features/chat/ChatPanel.ordinaryForkPair.test.tsx src/renderer/ipc/ordinaryChatForkPair.test.ts spikes/tauri-dev-shell/src/transport.test.ts` before runtime changes. Keep the exact pairing check private to the ordinary transport. No public session projection.

### Completed red phase

The combined command returned 20 failures and 280 passes while the new cases were being added. The expanded SQLite suite then confirmed 15 behavioral failures with eight controls passing, and both pure quota tests passed. The expanded UI run found 16 panel failures and two revoked callback failures. A missing new pairing predicate also failed and does not count as behavioral evidence. trace52 ran ten independent real Electron supervisor schedules with disposable SQLite and mocked adapters three times. All passed. Both owners persist their own handles so this controlled joint release settles in release order. Keep release and settlement traces separate.

### Pass 2 checkpoint

At 23:39 MST 1,453 inputs at `d5bea685fc425d7bd89e29974e5d42500a88b14893599a04fc4cf2237c59b238`. Fifteen paths in the current manifest. Runtime owners node52, rust52 and ui52 are implementing Tasks 3–5. The private writer uses authenticated event frames carrying only the commit transition, context and turn IDs, correlated with the request. Never expose them through public events. Rerun the Task 2 command and `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml ordinary_fork_pair` after integration. No shared launch.

## Tasks 3–5 — Integrated runtime and ordinary walkthrough

| Owner | Independent tests | Result |
| --- | --- | --- |
| node52 | dbtest52 and trace52 | Live pair policy, exact provisional capture, quota and settlement checks. 550 main tests before two additional cases. 437 targeted. |
| rust52 | rstest52 | Private commit ledger and stream correlation. 224 default and 235 workflow tests. 11 dedicated cases. fmt and Clippy passed. |
| ui52 | uitest52 | Context-scoped callbacks, drafts and controls. 544 tests in 26 files. |

The first combined integration exposed six sidecar test failures. The mock omitted commit callbacks. dbtest52 updated the test harness to follow verified commit order and added negative cases for changed predecessors during close. The integrated focused run passed 328/328 across seven suites and all eleven native ledger cases passed. Dev-shell typecheck passed.

The lead ran ordinary unflagged `npm run tauri:dev` on macOS arm64 through the same process-bound accessibility helper. Created two same-label siblings from one example, established each separately, sent into both in both orders and switched while both had Stop. The third tab retained its draft with execution unavailable. Independently stopped and explicitly resumed each, preserving drafts and working status. Reloaded through a timestamp-only HTML touch with unchanged bytes. Verified two interrupted histories. Resumed both, killed only the verified disposable sidecar, refreshed after its supervised replacement and found both partial replies with explicit Resume again. Cancelled close, then confirmed active close and filled the freed slot with an ordinary chat. Established a fresh child and repeated close in the opposite direction. The remaining child stayed working and completed in each case. Force stop needs controlled delayed acknowledgement in the package.

Normal quit, matching launch roots. 169 successful checks/actions in `t52/walkthrough.txt` SHA-256 `5a613344a2e746f1d0b9227c9c80cbc4edb0766a87c935c17608344eef5bd292`. Staged main `0c68d27dbf5e014cbf332aa990c6c26d3945c49fc0a91a8a59225e8bc194f584`.

### Pass 3 checkpoint

At 23:47 MST 1,468 inputs at `ff1cbf9abbaae96d022c830cb82d80be57bf5da449102665b82717d74d369b69`. 42 paths in `t52/pass3`. Desktop closed. proof52 and prooftests52 own proof and controls. package52 and smoketests52 own packaged probe and independent tests. Next run `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-*-parity.test.ts src/main/harness/supervisor*.test.ts` after historical source checks are integrated. Do not change the T44 baseline.

## Tasks 6–7 — Integration checkpoint

Fixed seed 52 with 52 recorded, 200 generated, 100 perturbed, 24 independent, 32 malformed and eight capacity cases plus ten delivery schedules and 94 frames. The first T52 run passed, including mutation checks. Rerun after regex formatting in the lead session because the completed agent's second job was no longer available. The independent smoke tests exposed acceptance of a started frame without an admission receipt. package52 corrected that validator. The phase-specific parity and supervisor command passed 297 tests in 28 suites. An existing force-kill test emitted a teardown warning about a destroyed driver. The four smoke suites passed 89 tests including the separate Rust validator and SQLite assertions.

### Pass 4 checkpoint

At 23:54 MST 1,479 inputs at `5bccab2d32e67d5c4a72bea10124fa6c10db271b6660fecbd42cf0ddce062a5b`, 59 paths in `t52/pass4`. T51 package session 43563, preserved pending refusal, verified sibling offered without dispatch and rejected third. Historical receipts and T33 session 88365. Current replay session 27445. Continue with `tail -4 spikes/tauri-dev-shell/.smoke/t52/{legacy51,historic,lead-live}.log` and poll each. Next launch `node scripts/tauri-dev-shell-ordinary-fork-pair-smoke.mjs` only after 43563 exits with default staging restored. Independent reviews in progress.

### Pass 5 checkpoint

At 23:58 MST 1,479 inputs at `da62bf2b0b40a5a3be4a61986c271439cfb8eb497daeb33b4dd2ff67599ca403`. 59 paths in `t52/pass5`. T51 all 27 package scenarios including 11 crashes and delayed Force passed. Default stage restored. The three predecessor receipts matched their separate entry results byte for byte. Strict T33 passed 58 Git cases and all controls. Lead T52 Rust Anything 6.1.0 passed with zero differences and positive detections across 14 direct mutation families plus delivery and race controls. Lint and typecheck passed, early format check flagged one multiline map in the new panel test. Prettier changed only whitespace. proof52 reproduced that exact before hash and updated the one reviewed pin, verifying all 117 inputs. Current manifest SHA-256 `fe4e80d117f730908d72282c375d2f61ed88f49187053e484569e176da32633a`, verifier root `e1b66c98c9961808bd8bce1dbf3be23648c83cb11d2ec864d27b6aaeae51506b`.

Independent code review PASS by review52 on runtime integrity, authority, sequence, isolation, confirmed detachment and shutdown. proofreview52 PASS on private package, receipt validation and historical integrity, including independent comparison of 16 reverse edits and seven supplemental preimages. T52 private run session 43663. Static and exact replay repeat session 76238. Monitor `tail -4 spikes/tauri-dev-shell/.smoke/t52/pair1.log`. Keep launches serial. Native T52 and full gate still pending.

### Pass 6 checkpoint

The static rerun passed format, lint and typecheck. The live Rust Anything receipt after the one reviewed formatting update matched byte for byte. Packaged attempt 1 reached both completed replies and checked the draft in `ab`, then failed verification. The private verifier wrote two context digests using the reserved `owner-` prefix. The independent new test reproduced the rejection through the real `assertNoRuntimeResidue`. Changed only these proof names to `pair-context-` and added bounded diagnostic counts. No changes to cleanup. Root set and default stage restored. At 00:01 MST, 1,479 inputs at `b4383a87bec24ceb28cf8b3e6209cf99224724dc2ce07deb8ecdfc007a7b73a9`. 59 paths in `t52/pass6`. Replacement package session 58598. Monitor `tail -6 spikes/tauri-dev-shell/.smoke/t52/pair2.log`.

### Pass 7 checkpoint

Package 2 passed `ab` including cleanup. In `ba`, it released the first starting child B and waited for A to complete. The second verifier blocker was isolated to the release mapping. Preserved the failing `pair2.log` and restored default staging. smoketests52 reproduced with the actual extracted Rust branch. package52 matched the intended release to the committed child identity and its dispatch index. All 93 targeted tests and the static gates passed after correction, including the three distinct release schedules. At 00:04 MST 1,479 inputs at `c03353c7de6157328f1d9e11e20b42c7bdb328a2b0d0475214331d68886c1502`, 59 paths in `t52/pass7`. Monitor session 44068 using `tail -6 spikes/tauri-dev-shell/.smoke/t52/pair3.log`. Packaged gate remains open.

### Pass 8 checkpoint

At 00:11 MST 1,479 inputs at `563c937926a6895e4c43e2e970942761fb1301b66644c954985b9ddd5e59d103`. 59 paths in `t52/pass8`. Last change was the independent Rust trace test at 00:04:30. Confirmed both orders, slot replacement, reverse capture, joint release, Stop and delayed Force both ways, active and late close, reload and two explicitly resumed siblings after a streaming crash. Continue session 44068, `tail -6 spikes/tauri-dev-shell/.smoke/t52/pair3.log`. No concurrent launch.

### Pass 9 checkpoint

Packaged macOS arm64 T52 PASS. 34 scenarios, 19 crash windows, two committed partial replies, both partials recovered, independent interruptions, pending capture, prior owner overtaking an unshown sibling, explicit exclusive reconstruction, lost acknowledgements, shutdown and unchanged temporary root set. Lead reran with default stage restoration. Private logs SHA-256 for T52 `pair3.log` is `010f554bd2a8462eb3132f19e304f2728c615d9de7d52f7b77f65374d50c404e` and T51 `legacy51.log` is `ca2728802de089c4b6a29085b98a6fbbd83379aad7aa4ed7bd2939c2108e4be5`. Replay `lead-live.log` is `2cf6339b7d0d7a75d1ea518fec9443e98f96ef83018173e422820238dc43723e`.

## Task 8 — Serial validation

At 00:16 MST began the exact ordered validation block under `set -e`, with offline Cargo and a default-stage exit trap. Shell 37936, session 12674, private log `spikes/tauri-dev-shell/.smoke/t52/gate.log`. Source 1,479 inputs SHA-256 `563c937926a6895e4c43e2e970942761fb1301b66644c954985b9ddd5e59d103`. 59 phase files (32 additions) with change manifest `fb4a390809a33bcf693d1e01993623e780755584669318345810f74b7f2fdcf6`. Monitor without duplicate desktop launches.

<details>
<summary>Serial gate monitoring log</summary>

- 00:21 MST — Logged 19 shell steps and 0 offline scenario starts. Latest command begins with `node scripts/tauri-dev-shell-ordinary-concurrency-parity.mjs`. Snapshot and all phase paths unchanged at `563c937926a6`. Continue session 12674 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.
- 00:26 MST — Logged 28 shell steps and 0 offline scenario starts. Latest command begins with `node scripts/tauri-dev-shell-offline-environment-parity.mjs`. Snapshot and all phase paths unchanged at `563c937926a6`. Continue session 12674 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.
- 00:31 MST — Logged 47 shell steps and 0 offline scenario starts. Latest command begins with `npm run tauri:dev:chat:edit:parity`. Snapshot and all phase paths unchanged at `563c937926a6`. Continue session 12674 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.
- 00:36 MST — Logged 60 shell steps and 0 offline scenario starts. Latest command begins with `npm run tauri:dev:chat:fork-stream:smoke`. Snapshot and all phase paths unchanged at `563c937926a6`. Continue session 12674 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.
- 00:41 MST — Logged 68 shell steps and 0 offline scenario starts. Latest command begins with `npm run tauri:dev:git-staging:parity`. Snapshot and all phase paths unchanged at `563c937926a6`. Continue session 12674 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.
- 00:46 MST — Logged 70 shell steps and 7 offline scenario starts. Latest command begins with `node scripts/tauri-dev-shell-ordinary-fork-pair-smoke.mjs`. Snapshot and all phase paths unchanged at `563c937926a6`. Continue session 12674 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.
- 00:51 MST — Logged 70 shell steps and 24 offline scenario starts. Latest command begins with `node scripts/tauri-dev-shell-ordinary-fork-pair-smoke.mjs`. Snapshot and all phase paths unchanged at `563c937926a6`. Continue session 12674 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.
- 00:56 MST — Logged 71 shell steps and 37 offline scenario starts. Latest command begins with `node scripts/tauri-dev-shell-ordinary-mixed-smoke.mjs`. Snapshot and all phase paths unchanged at `563c937926a6`. Continue session 12674 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.
- 01:01 MST — Logged 71 shell steps and 59 offline scenario starts. Latest command begins with `node scripts/tauri-dev-shell-ordinary-mixed-smoke.mjs`. Snapshot and all phase paths unchanged at `563c937926a6`. Continue session 12674 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.
- 01:06 MST — Logged 73 shell steps and 79 offline scenario starts. Latest command begins with `node scripts/tauri-dev-shell-ordinary-fork-execution-smoke.mjs`. Snapshot and all phase paths unchanged at `563c937926a6`. Continue session 12674 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.
- 01:11 MST — Logged 75 shell steps and 112 offline scenario starts. Latest command begins with `node scripts/tauri-dev-shell-ordinary-clear-smoke.mjs`. Snapshot and all phase paths unchanged at `563c937926a6`. Continue session 12674 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.
- 01:16 MST — Logged 77 shell steps and 152 offline scenario starts. Latest command begins with `node scripts/tauri-dev-shell-ordinary-resume-smoke.mjs`. Snapshot and all phase paths unchanged at `563c937926a6`. Continue session 12674 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.
- 01:21 MST — Logged 83 shell steps and 197 offline scenario starts. Latest command begins with `node scripts/tauri-dev-shell-offline-agents-smoke.mjs`. Snapshot and all phase paths unchanged at `563c937926a6`. Continue session 12674 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.
- 01:26 MST — Logged 89 shell steps and 208 offline scenario starts. Latest command begins with `node scripts/tauri-dev-shell-ordinary-chat-smoke.mjs`. Snapshot and all phase paths unchanged at `563c937926a6`. Continue session 12674 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.

</details>

### Resolved blocker — checkout revocation

Session 12674 stopped at 01:27 MST on the unchanged T38 checkout proof, after passing all stages through registration and project folders. Reproduced in standalone session 52635 at 01:29. Both reached `T38-proof:revoke:checkout:1` then failed `tauri-comparison-shutdown`. Stopped unchanged retries. Preserved `gate.log.revoked` (SHA-256 `9e3ae9ab2704065a8a207bdae9234625417bbd9da65841e5ee7e510dd36518a7`), `checkout-retry.log` (`9bfcfba717218a55c155281da2559b05efed3afecdb9ac095bc52460547293f3`) and matching source measurements in `before-gate.revoked` and `at38`. No active launch. Default staging restored both times, matching roots. The first full run logged all 34 T52 scenarios including the first example action, which was required by the native driver but absent from one chunk of the diagnostic-only `pair3.log`. proofreview52 independently checked source, proof and release changes on that snapshot.

**Initial gate result.** The new native receipt handling filters out revoked checkout events, so a previously committed turn can lose the internal settlement required for a clean release. Smallest recovery is to test and fix that internal drain with exact ownership while keeping revoked content out of the WebView. No change to T38, no waiver of settlement. Validate via focused native tests then rerun `node scripts/tauri-dev-shell-ordinary-chat-smoke.mjs` only on corrected code. Remeasure and rerun the full gate on the new source.

### Corrected runtime and fresh gate

rstest52 reproduced dropped private settlement on the original checkout guard and two additional failures under transient checkout loss. A restored checkout could permit later sibling delivery or reuse of an older Send grant. See `rust-revoke-red.log` and `rust-revoke-chunk-red.log`. rust52 now requires the original launch marker, scope, request, context, turn and expected edge for private accounting. Delivery stays off for that group through settlement. Suppress both jobs and invalidate unspent grants even if a later checkout check succeeds. No new authority from a marker alone. review52 independently passed the change. All six revocation cases passed, including stale chunks. Default 230 and workflow 241 native tests passed. T38 standalone session 62637 passed all ten scenarios, including checkout, with restored stage and identical roots. Repeat it on the final source as part of the gate.

The only proof input changes were `ordinary_chat.rs`, `supervisor.rs` and new `ordinary_chat_revoke_tests.rs`. Verified 118 live inputs, 16 reversals and seven supplemental preimages. Manifest SHA-256 `0a2829955bca2934d88c31f14fba68af7a171064df9c89377c176a0ea5af6dd7`, verifier root `a3e649fa4dce2ef141d0f7fa4190fff988abf731c89a5c4ba1736a256b8adf1d`. No earlier pins or T38 changes.

Repeated the entire unflagged walkthrough in session 25244 on the corrected native code, including an independently verified owned sidecar loss and replacement. Same 169 observations and sanitized hash in `walkthrough2.txt`, same sidecar digest, clean exit and unchanged roots. At 01:35 MST restarted the full validation block from the beginning in session 59923, owner 30918. Final candidate at 1,480 inputs SHA-256 `16278df0e66be3914717565197bd88e2d4d0df26c86e9445165dbe6e2833ef40`. 60 changes, 33 new. Change manifest SHA-256 `b8c9d013e5b2c3f53ecf02a5abbe7e984af9c51ead85702b8373de84bece416e`. Snapshot `before-gate`, monitor `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.

<details>
<summary>Serial gate monitoring log</summary>

- 01:41 MST — Logged 20 shell steps and 0 offline scenario starts. Latest command begins with `node scripts/tauri-dev-shell-ordinary-fork-execution-parity.mjs`. Snapshot and all phase paths unchanged at `16278df0e66b`. Continue session 59923 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.
- 01:46 MST — Logged 30 shell steps and 0 offline scenario starts. Latest command begins with `node scripts/tauri-dev-shell-offline-agents-parity.mjs`. Snapshot and all phase paths unchanged at `16278df0e66b`. Continue session 59923 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.
- 01:51 MST — Logged 48 shell steps and 0 offline scenario starts. Latest command begins with `npm run tauri:dev:chat:edit:smoke`. Snapshot and all phase paths unchanged at `16278df0e66b`. Continue session 59923 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.
- 01:56 MST — Logged 60 shell steps and 0 offline scenario starts. Latest command begins with `npm run tauri:dev:chat:fork-stream:smoke`. Snapshot and all phase paths unchanged at `16278df0e66b`. Continue session 59923 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.
- 02:01 MST — Logged 68 shell steps and 0 offline scenario starts. Latest command begins with `npm run tauri:dev:git-staging:parity`. Snapshot and all phase paths unchanged at `16278df0e66b`. Continue session 59923 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.
- 02:06 MST — Logged 70 shell steps and 7 offline scenario starts. Latest command begins with `node scripts/tauri-dev-shell-ordinary-fork-pair-smoke.mjs`. Snapshot and all phase paths unchanged at `16278df0e66b`. Continue session 59923 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.
- 02:11 MST — Logged 70 shell steps and 24 offline scenario starts. Latest command begins with `node scripts/tauri-dev-shell-ordinary-fork-pair-smoke.mjs`. Snapshot and all phase paths unchanged at `16278df0e66b`. Continue session 59923 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.
- 02:16 MST — Logged 71 shell steps and 38 offline scenario starts. Latest command begins with `node scripts/tauri-dev-shell-ordinary-mixed-smoke.mjs`. Snapshot and all phase paths unchanged at `16278df0e66b`. Continue session 59923 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.
- 02:21 MST — Logged 71 shell steps and 58 offline scenario starts. Latest command begins with `node scripts/tauri-dev-shell-ordinary-mixed-smoke.mjs`. Snapshot and all phase paths unchanged at `16278df0e66b`. Continue session 59923 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.
- 02:26 MST — Logged 73 shell steps and 79 offline scenario starts. Latest command begins with `node scripts/tauri-dev-shell-ordinary-fork-execution-smoke.mjs`. Snapshot and all phase paths unchanged at `16278df0e66b`. Continue session 59923 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.
- 02:31 MST — Logged 75 shell steps and 112 offline scenario starts. Latest command begins with `node scripts/tauri-dev-shell-ordinary-clear-smoke.mjs`. Snapshot and all phase paths unchanged at `16278df0e66b`. Continue session 59923 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.
- 02:36 MST — Logged 77 shell steps and 150 offline scenario starts. Latest command begins with `node scripts/tauri-dev-shell-ordinary-resume-smoke.mjs`. Snapshot and all phase paths unchanged at `16278df0e66b`. Continue session 59923 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.
- 02:41 MST — Logged 83 shell steps and 197 offline scenario starts. Latest command begins with `node scripts/tauri-dev-shell-offline-agents-smoke.mjs`. Snapshot and all phase paths unchanged at `16278df0e66b`. Continue session 59923 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.
- 02:46 MST — Logged 89 shell steps and 208 offline scenario starts. Latest command begins with `node scripts/tauri-dev-shell-ordinary-chat-smoke.mjs`. Snapshot and all phase paths unchanged at `16278df0e66b`. Continue session 59923 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.
- 02:48 MST — Logged 91 shell steps and 218 offline scenario starts. Latest command begins with `node scripts/tauri-dev-shell-offline-github-smoke.mjs`. Snapshot and all phase paths unchanged at `16278df0e66b`. Continue session 59923 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.
- 02:53 MST — Logged 99 shell steps and 218 offline scenario starts. Latest command begins with `npm run tauri:compare -- --with-rust`. Snapshot and all phase paths unchanged at `16278df0e66b`. Continue session 59923 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.
- 02:56 MST — Logged 101 shell steps and 218 offline scenario starts. Latest command begins with `bash ci/harness-gates.sh`. Snapshot and all phase paths unchanged at `16278df0e66b`. Continue session 59923 with `tail -6 spikes/tauri-dev-shell/.smoke/t52/gate.log`.

</details>

### Final validation gate results

Session 59923 exited **0** at 02:57:36 MST on 20 December 2026. Default staging restored by the exit trap. Identical `before-gate` and `after-gate` measurements and launch root lists. Private `gate.log` SHA-256 `4e85139a7b3bd331c140092e6d229c21ca18cbf6d4896a582c4716aa9fe01fdb`.

| Check | Result |
| --- | --- |
| Format, lint, TypeScript, dev-shell types, route inventory | PASS. 64/214 commands, 7/24 events, 6/11 streams. 172 unavailable |
| Electron supervisor and sidecar, UI and transport, scripts | PASS. 552 in 32 files, 544 in 26 and 884 in 66. Includes 42 T52 parity tests and 25 smoke cases with compiled Rust trace tests |
| Cargo offline with locks, formatting, Clippy with warnings denied | PASS. 230 default tests and 241 with workflow comparison |
| Rust Anything and strict Git | PASS. T49, T50, T51 and T52 each matched the corresponding saved receipt byte for byte. All planned predecessors and negative controls passed |
| Packaged Apple silicon WebView | PASS. T52 all 34 cases including 19 crashes. T51 all 27 including 11 crashes. Previous packages through Settings behavior passed, including unmodified checkout revocation |
| Both workflow comparisons | PASS. 19 unchanged matches, one known gap, zero regressions each |
| `bash ci/harness-gates.sh` | PASS. 424 test files passed, one skipped. 5,265 tests passed, three skipped. Build, dispatch isolation and dependency resolution passed |
| Final cleanup, protected hashes and `git diff --check` | PASS. No phase-specific private proof drivers, barriers or receipt-file markers in the staged sidecar or debug executable. No production root `src-tauri` |

The focused runs overlap repository CI. Skips are the Windows-only PTY case and two opt-in Yarn smoke tests. Existing React act, teardown, experimental SQLite and Browserslist warnings remain. The nonblocking npm audit reported the same counts as T51, 53 findings (30 moderate, 16 high, seven critical). No dependency remediation was attempted here.

### Workflow comparison

Both JSON reports match the exact source and entry HEAD. Checked all 20 ordered id, Electron and Tauri outcomes against the unchanged T44 baseline. Both runs recorded arm64, offline execution, process overlap, successful cleanup, exit zero and no failures. Only `clean.toolbar` remains a known gap. No comparison credit was added for these forks.

| Mode | Local report in `spikes/tauri-dev-shell/.smoke/workflows/` | JSON SHA-256 |
| --- | --- | --- |
| normal | `run-2a238bda-b8f1-40ec-a60f-80549ac17216/report.json` | `88cb4ad9e9229e1f1702ae3c53a33643412d9cb30f1b734a1c6c6372ac89062f` |
| with-rust | `run-5356b9bf-4d5b-435a-b332-8424aa2ef773/report.json` | `b5fd375d802fd32f984eccf1fa29047249614650f04b6aa82cb5c6b18920d9ae` |

Protected SHA-256 values matched before and after.

- T44 baseline `d2b1d1c6ebb0ea156448482fc6e9c2a31ac427cef8556cf30e67d3a5bd7af3ff`
- Scenario catalog `3fa050ff97b064e776e6c76ca6f4cf96794c560bb8f02b5fd02bdaaf934215c9`
- Inventory `ac20c380df1f48d024880bc976c5c8099bcd1d4fd50d78eb3212942d10ee235d`
- Capability `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2`
- Native configuration `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b`

## /verify — Direct behavior and regression evidence

**Goal.** Permit two independently established synthetic children of the same offline example to stream at once in Development. Keep the other three pairings, two slots, eight tabs, one-shot seed claim, private lineage and exclusive reconstruction.

Post-gate focused run in `t52/lead-verify.log` passed all seven selected SQLite cases, eleven native pair tests and six native revocation tests. Reproduce the SQLite checks with

```sh
node scripts/vitest-electron.mjs run src/main/tauri/devShellOrdinaryForkPairSqlite.test.ts src/main/tauri/devShellOrdinaryForkExecutionSqlite.test.ts --reporter=verbose -t 'persists two simultaneous|binds both provisional|reconciles both partial|recovers after losing child-admitted|keeps a child missing'
```

- `persists two simultaneous sibling replies` passed both start orders. The former single saved partial became two separate live histories with independent handles.
- `binds both provisional rows before started` passed both capture orders. An older callback may update only its own provisional row despite a newer sibling insertion. The pre-frame attention regression and terminal receipt rollback regression passed.
- `reconciles both partial replies exactly once` and the missing-handle case passed. Reconstruction remains exclusive. `recovers after losing child-admitted without replaying a seed` passed. Packaged `finish2-after` verified terminal commit before a lost acknowledgement and preserved both complete replies after recovery.
- The two ordinary walkthroughs and private package prove UI interaction and actual overlapping execution independently of `clean.chat`. The paired barrier required separate authenticated requests, simultaneous committed partials, distinct established identities and per-owner release. Both Stop and forced interruption preserved the survivor. Only the final settlement emitted attention.

**Definition of Done and heightened scrutiny.** The changes affect private IPC, the supervised synthetic execution path, checkout revocation, SQLite ownership, native teardown and isolated proof packaging. review52 reviewed the runtime and the revocation fix. proofreview52 reviewed the proof chain and private harness. No new public IPC, schema, migrations, credentials, renderer globals, permissions or changes to shared contracts, preload, Electron runtime, CSP, sandbox or context isolation. Node retains all SQLite writes and synthetic execution. The nearest shell and chat guidance and migration backlog document the change.

**Limitations.** Scripted barriers give deterministic interleavings but cannot cover every scheduling delay. The private validator duplicates part of the protocol and has its own failure modes, as the initial release mapping showed. Keep the independent mutation tests and the uninstrumented walkthrough. Proof is limited to synthetic data and supported pairings. No live providers, credentials, nested forks, additional jobs, imported-profile writes or production promotion.

## Rollback and files changed

Private archive `spikes/tauri-dev-shell/.smoke/tauri-52-preimages-16278df0e66b.tar.gz` is mode 0600 with SHA-256 `addc359201d3deb7dd31d2fe3a4078324b5b63fcbd174879f6f995a2cd581d97`. Verified all 27 originals, the manifest and 60 after-hashes. Use this final archive only. Stop the owned disposable launch, verify each current path matches the after-hash, restore the 27 originals and remove only unchanged additions. Preserve later edits and reports, discard only the owned profile, never restore consumed seeds. Restage, rerun T49–51 proofs and both comparisons. Confirm ordinary and mixed pairs, T51 second-child denial, exclusive first Send and reconstruction. No schema rollback. The existing shared worktree was left unstaged.

The following manifest excludes this newly created implementation report.

| Change | File | Lines in final version |
| --- | --- | --- |
| Created | `scripts/tauri-dev-shell-ordinary-fork-pair-parity.mjs` | 1–849 |
| Created | `scripts/tauri-dev-shell-ordinary-fork-pair-parity.test.ts` | 1–394 |
| Created | `scripts/tauri-dev-shell-ordinary-fork-pair-probe.cjs` | 1–572 |
| Created | `scripts/tauri-dev-shell-ordinary-fork-pair-provenance.mjs` | 1–92 |
| Created | `scripts/tauri-dev-shell-ordinary-fork-pair-smoke.mjs` | 1–469 |
| Created | `scripts/tauri-dev-shell-ordinary-fork-pair-smoke.test.ts` | 1–791 |
| Created | `scripts/tauri-workflow/ordinary-fork-pair-trace.test.rs` | 1–251 |
| Created | `scripts/tauri-workflow/ordinary-fork-pair.js` | 1–406 |
| Created | `scripts/tauri-workflow/ordinary-fork-pair.rs` | 1–658 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-pair-rs/Cargo.lock` | 1–422 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-pair-rs/Cargo.toml` | 1–33 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-pair-rs/build.rs` | 1–3 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-pair-rs/fixtures.mjs` | 1–92 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-pair-rs/independent.mjs` | 1–136 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-pair-rs/index.cjs` | 1–2 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-pair-rs/provenance.json` | 1–578 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-pair-rs/race.rs` | 1–98 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-pair-rs/race.ts` | 1–83 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-pair-rs/replay.ts` | 1–401 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-pair-rs/src/lib.rs` | 1–9 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-pair-rs/src/port.rs` | 1–296 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-pair-rs/traces.mjs` | 1–63 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-pair-rs/traces.rs` | 1–133 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-pair-rs/traces.ts` | 1–114 |
| Created | `spikes/tauri-dev-shell/src-tauri/src/ordinary_chat_revoke_tests.rs` | 1–197 |
| Created | `spikes/tauri-dev-shell/src-tauri/src/ordinary_fork_pair.rs` | 1–61 |
| Created | `spikes/tauri-dev-shell/src-tauri/src/ordinary_fork_pair_tests.rs` | 1–496 |
| Created | `src/main/harness/supervisor.forkPair.test.ts` | 1–395 |
| Created | `src/main/tauri/devShellOrdinaryForkPair.test.ts` | 1–78 |
| Created | `src/main/tauri/devShellOrdinaryForkPair.ts` | 1–130 |
| Created | `src/main/tauri/devShellOrdinaryForkPairSqlite.test.ts` | 1–864 |
| Created | `src/renderer/features/chat/ChatPanel.ordinaryForkPair.test.tsx` | 1–512 |
| Created | `src/renderer/ipc/ordinaryChatForkPair.test.ts` | 1–51 |
| Modified | `docs/tauri-route-parity.md` | 168–175 |
| Modified | `scripts/tauri-dev-shell-ordinary-concurrency-parity.mjs` | 3 |
| Modified | `scripts/tauri-dev-shell-ordinary-concurrency-parity.test.ts` | 2 |
| Modified | `scripts/tauri-dev-shell-ordinary-fork-execution-parity.mjs` | 3 |
| Modified | `scripts/tauri-dev-shell-ordinary-mixed-parity.mjs` | 3 |
| Modified | `scripts/tauri-dev-shell-ordinary-mixed-parity.test.ts` | 3 |
| Modified | `scripts/tauri-dev-shell-ordinary-mixed-smoke.test.ts` | 206–220 |
| Modified | `scripts/tauri-workflow/ordinary-mixed.js` | 239–261 |
| Modified | `scripts/tauri-workflow/ordinary-mixed.rs` | 287–291 |
| Modified | `spikes/tauri-dev-shell/AGENTS.md` | 108–116 |
| Modified | `spikes/tauri-dev-shell/README.md` | 69–75, 129–131 |
| Modified | `spikes/tauri-dev-shell/src-tauri/src/ordinary_chat.rs` | 5–6, 726–732, 739, 1144, 1405–1410, 1554 |
| Modified | `spikes/tauri-dev-shell/src-tauri/src/ordinary_concurrency.rs` | 36–40, 46, 69–72, 85–92, 108, 113–123, 199–201, 281–389, 426–437 |
| Modified | `spikes/tauri-dev-shell/src-tauri/src/ordinary_mixed.rs` | 64, 71–73 |
| Modified | `spikes/tauri-dev-shell/src-tauri/src/supervisor.rs` | 471–472, 519–616, 621–623, 632–643, 648–653, 1663, 2821–2823, 2856, 5033–5045, 5056–5067, 5154–5186, 5258–5263, 5271–5276, 5363–5373, 7741–7742 |
| Modified | `spikes/tauri-dev-shell/src/transport.test.ts` | 4852–4984 |
| Modified | `spikes/tauri-dev-shell/src/transport.ts` | 2888–2903, 3142–3149 |
| Modified | `src/main/tauri/devShellChatStream.ts` | 20–25, 117–118, 123–131, 229–230, 244–267, 323, 399, 517–518, 604–607, 612, 653–654, 661–671, 1002–1007, 1044, 1134–1135, 1314, 1428–1431, 1475, 1598 |
| Modified | `src/main/tauri/devShellChatStreamStore.ts` | 39, 509–510, 515 |
| Modified | `src/main/tauri/devShellOrdinaryMixedSqlite.test.ts` | 615–639 |
| Modified | `src/main/tauri/devShellSidecar.test.ts` | 19, 32, 120, 428, 3737–3762, 3773–3775 |
| Modified | `src/main/tauri/devShellSidecar.ts` | 2699–2703 |
| Modified | `src/renderer/features/chat/AGENTS.md` | 15–18 |
| Modified | `src/renderer/features/chat/ChatPanel.ordinaryMixed.test.tsx` | 202–212 |
| Modified | `src/renderer/features/chat/useFixtureChatStream.ts` | 15, 296, 312–318, 550–556, 567, 879–884, 897–903, 909–911 |
| Modified | `src/renderer/ipc/ordinaryChatForkExecution.ts` | 13–17, 23–37 |
| Modified | `vitest.config.ts` | 89–90 |
