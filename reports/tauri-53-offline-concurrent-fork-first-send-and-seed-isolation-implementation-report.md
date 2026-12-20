# Implementation report — Tauri 53 — Offline Concurrent Fork First Send and Seed Isolation

[Implementation plan](../plans/tauri-53-offline-concurrent-fork-first-send-and-seed-isolation-plan.md). **Closed on December 20, 2026.** Independent technical verification passed and Sebastian Romero approved the disposable-profile security boundary. Browser and Claude in Chrome remain deferred. Production Tauri remains **NO-GO**.

## Result

The ordinary disposable Development workspace can run an ordinary Send or explicit Resume alongside the first message in a pending fork, in either order. First Send claims the seed once, creates a new child turn, and captures its own session. Another child must wait for that first job to settle. An interrupted claim with no saved turn leaves an empty chat requiring a fresh ordinary Send. No startup action retries the request.

The approved T44 comparison baseline is unchanged. Both comparison modes recorded **19 matches, one deferred Browser gap and zero regressions**. Direct T53 functional evidence is separate from that score.

## Orchestration

Parallel subagents by module. The team flag is enabled but TeamCreate is unavailable. Lead coordinates contracts, entry verification, discovery, documentation and integration. Independent authors own tests, distinct from each implementation owner. Separate code review, verification and human approval required.

## Task 1 — Entry and pre-code architecture decision

HEAD `2c869481c8a94b62d67d76afd0d58deff752a92e`, 135 modified and 853 untracked paths. Verified the approved T52 digest `16278df0e66be3914717565197bd88e2d4d0df26c86e9445165dbe6e2833ef40` across 1,480 inputs, all five protected hashes, 60 archive after-hashes, 27 originals, both recorded JSON digests and both sets of 20 ordered T44 outcomes. Captured 1,503 originals under the private t53/before directory. Manifest SHA-256 `705310c325bcac55301882afa67df12318a547df51e456c51c560d9ba558b993`.

**GO for implementation only.** The lead and independent reviewer design53 reviewed the following conditions before runtime or test changes.

1. In original disposable Development, allow one proven ordinary Send or Resume beside one pending first Send in either order. Bind its role through settlement even after handle capture. No concurrent child peer, second claim, reconstruction or general edit. Preserve all four T52 pairings. Limit two slots, eight tabs. Spend the exact scoped single-use grant and reserve both prompts, handle growth and retained quotas before the first await. Recheck source, child, membership, committed revision, private fingerprint, feed, checkout, generation, owner and stream before claim. Allow only verified sibling transitions. No renderer-supplied lineage.
2. Node's serialized writer exclusively owns storage. A commits the exact repository conditional claim separately. B commits the provisional first turn, prompt and status. C captures its own handle by exact ID and index. D settles. Bind each private postcommit receipt to its original request in commit order, before dependent frames. No turn at A, no second claim at B. A cancellation before A leaves the seed pending. After A without B require a fresh ordinary Send after reconciliation. After B without C retain child lineage and require explicit exclusive recovery. Never replay a seed or automatic action.
3. Count working intervals from B to D, even if public delivery lags. No phantom status from a reservation or claim. Preserve the supervisor lock order without waiting on I/O under locks. Keep private claim, insertion, capture and terminal floors across reads. A lost receipt permits only a proven reachable durable successor. Fail closed on ambiguity. Reconcile abandoned rows once before serving a new generation. Checkout loss revokes both deliveries and grants irreversibly. Only matching private accounting under the original launch seal can drain.
4. Verify each overlapping first row against its original reservation, approved peer and retained owner witness, including successive replacements. Reject generic detached or uncaptured exceptions. Confirm close against the exact active identity, prove terminal state while attached before detachment, retain its digest, and preserve survivor ownership through position shifts. No pre-insertion detach, no automatic close after late confirmation. Preserve private evidence through restart. No new public routes, permissions, schema, provider access or baseline changes.

Entry route inventory and T49–52 Rust Anything commands all exited zero. The three T49–51 receipts matched their saved T52 entry logs byte-for-byte. T52 reported 52 recorded, 200 fresh, 100 perturbed, 24 independent and 32 malformed cases, zero differences and 14 negative controls. Its entry receipt SHA-256 is `2cf6339b7d0d7a75d1ea518fec9443e98f96ef83018173e422820238dc43723e`.

## Task 2 — Independent pre-change failures

dbtest53 reproduced one persisted streaming row instead of two in each order with a separate SQLite reader. The real Electron supervisor and conditional claim reference passed 10 schedules. rstest53 showed both rejected reservations and the missing ordinary-only permission. uitest53 reproduced the disabled second Send in both directions, unavailable ordinary Resume and the transport refusal. The lead reran the combined suite before runtime edits, with 30 failing assertions and 263 passing tests. The three initial native tests failed as expected. See private `t53/lead-red.log`, `lead-red-native.log`, `db-red.log`, `ui-red.log` and `electron.log`. Registered script test discovery and documented the intended boundary.

Frozen contract for implementation — first grants use private `ordinaryOnly: true`, distinct from an established paired token. A carries context and source turn, B and D retain the T52 context and turn receipts, and C carries context and the same child turn. Only the original request can discharge these checks.


## Tasks 3–5 — Runtime and regression tests

- node53 extended the scoped scheduler, reserved both prompts before the separate CAS, verified its exact winner and retained first-row ownership through capture and detach. The existing sidecar writer can carry A and C without a public route. The storage suite passed 36/36, including 34 disposable SQLite cases. The broader Node run exposed two old T50 tests waiting for a refusal before advancing timers. dbtest53 changed those two live cases to verify one claim, the unchanged parent and the exact interleaving of two replies. Both orders passed and the broader run passed 475/475 across 28 suites.
- native53 separated first grants and claim-only membership changes from inserted rows and captured handles. Verified the new Rust cases, including private drainage and revoked delivery. Cargo default passed 241 tests and workflow-comparison passed 252. Formatting and Clippy with warnings denied passed. The T48 display marker stays inert. The private child handle never authorizes UI dispatch.
- ui53 implemented private grant spending, first-message controls, targeted cancellation and stale-close protection. A stale second click could hit Stop when React reused a button. The offline composer now keys the controls separately. Renderer and transport passed 567 tests in 28 suites.
- Lead integrated rerun passed Tauri typecheck, 313 focused tests in six suites and 11 focused native tests. Results cover overlapping committed rows, one-shot use and simultaneous status, with independent native evidence below.


## Ordinary Development walkthrough

On native Apple silicon, launched unflagged `npm run tauri:dev` twice. Recompiled the T52 Accessibility helper locally. It checks the exact debug executable and PID. Used only synthetic inputs on the launcher-owned Development checkout. No private smoke flags.

- Ordinary first. Started a first reply with an existing draft while the ordinary tab was streaming. Switched between Stop controls. Stopped the ordinary reply and explicitly resumed with an unsent draft while the fork continued. The draft survived. Confirmed active child close in a further pair and saw the ordinary reply continue.
- Fork first. Checked cancellation of close, child interruption, surviving ordinary progress, subsequent child Send and saved messages after reload. In the fresh second launch, started first Send beside a new automatically titled ordinary tab. Confirmed both controls, cancelled close, verified both results, sent a child follow-up and read both child messages after reload. Confirmed active ordinary close during another first reply and verified the surviving child completed.
- Initial control lookups for the newly titled tab and the interrupted child failed. Repeated using the committed title and the actual interrupted label. Successful checks in private `walk3.txt`, `walk5.txt`, `walk6.txt`, `walkb.txt` and `walkc.txt`. Both processes exited zero. The first temporary root listing lost two pre-existing test roots and added none. The second launch had identical before/after listings. No running debug process remained.


## Tasks 6–7 — Rust Anything and arm64 package

proof53 built the isolated replay. scripttest53 supplied independent test vectors and negative controls. package53 implemented private workflow instrumentation. Full script suites passed 282 parity tests in 26 files and 378 smoke tests in 32 files. The lead separately ran both T53 files, passing 59 tests. T51's live pending scenario now checks a usable first action without spending it through Enter or form submission. Both historical denials and live forbidden peers remain covered.

The initial runner assumed 200 fresh cases. Rust Anything 6.1.0 generated 199 for this exact input and seed in repeated diagnostics, with 100 requested and 100 perturbed. Pinned that count for T53 only, preserving the earlier roots. A redundant mutation was masked by the existing paired slot guard, so the proof checks both over-admission and under-admission independently. Two final official offline runs matched byte for byte with receipt SHA-256 `a9808f5b0edc8a00993df40c9047246e13fc29386fd02d2f06b984ad9b8fdbc0`. 53 recorded, 199 fresh, 100 perturbed, 26 independent, 32 malformed, zero differences. Verified 10 schedules, 94 frames, eight capacity decisions, 14 policy mutations and seven delivery and grant mutations.

Independent reviewers review53 (runtime) and proofreview53 (tooling) found no material issues. The latter required checking the new package sources in the finished provenance chain. Lead verified all 152 live hashes including the six additional package inputs, all 24 historical reverse edits and the extra T50 refusal preimage against the saved originals. Final manifest SHA-256 `cc10299d31a1b828f7d750e7e91d0ba8d137a8585aa3230c9fb50d31acc0682d`.

First direct packaged arm64 run passed 29 scenarios including 14 crash windows, both orders, delayed capture, replacement, simultaneous release, both Stops, both Force stops, both closes, late confirmation, ordinary Resume, reload and shutdown. The proof used authenticated phase order, controls and copies of the disposable DB and WAL. Process exit zero. Temporary root listings matched. Private log `pkg1.log` SHA-256 `3b8ecda644fafd49c3635da5d592c30b7316e1098c4311a51f492c7d0ea92c9f`.

## Task 8 — Validation gate and comparison

Serial run 74789 completed from 09:54:32 to 11:22:56 MST on December 20, 2026. Exit zero, default arm64 stage restored. All 1,513 measured inputs matched SHA-256 `a500c46361137e9953743eb1b8cb70dbadc1569f608dc369a98edd65228b98e3` before and after. Snapshots at intervals under five minutes confirmed the same candidate. The private gate log has SHA-256 `4b6e64ad3eb62c9c9144cc5ebfc8bf093d778631c0a2652af09039a369f32e9a`. Logs are under `spikes/tauri-dev-shell/.smoke/t53/`.

| Blocking check | Result |
| --- | --- |
| Formatting, lint, repository and development-shell typechecks, route inventory | PASS |
| Focused Electron and Node, renderer and transport, proof and workflow suites | PASS · 598, 567 and 944 tests respectively |
| Rust formatting, default, workflow-comparison and Clippy with warnings denied | PASS · 241 and 252 tests |
| Historical verification | PASS · T49–52 replay receipts matched entry byte for byte. Strict Git and all earlier parity commands passed |
| Native and regression packages | PASS · 247 offline scenario starts including the second T53 run, T51 first-offered, T38 checkout checks and prior fixtures |
| Both comparisons | PASS · all 20 ordered scenario IDs and both outcomes matched the approved T44 rows |
| Full `bash ci/harness-gates.sh` | PASS · 5,394 tests passed, 3 skipped. Build and blocking repository checks passed |
| Final checks | PASS · diff whitespace, original protected hashes, no production root `src-tauri`, default stage and unchanged temporary root listing |

The three existing skips were the Windows-only PTY case and two opt-in Yarn workspace smoke tests. No T53 test was skipped in the full run. The advisory npm audit reported 53 existing findings, including 30 moderate, 16 high and seven critical. No dependency changes were made.

Both fresh reports recorded arm64, actual process overlap, offline operation, successful cleanup, exit zero and no failures. Only `clean.toolbar` differs between Electron and Tauri. The Rust comparison verifies Git logic. Neither comparison grants new chat credit.

| Mode | Local JSON under `spikes/tauri-dev-shell/.smoke/workflows/` | SHA-256 |
| --- | --- | --- |
| Normal | `run-ff94c62c-959b-41cd-8fba-865da713d3a3/report.json` | `7e0ea6ad929bfea8506f9d3e78049f31e56f2a596264b6cd3d23dc6c7fc0d0b2` |
| With Rust | `run-145e4618-fe1f-4b0b-a61d-2e697c7c4543/report.json` | `3128c3d3594bf1425916b9473f5244f61f0cc4267f76a0596e36c397ae8780cb` |

## /verify — Direct behavior and security review

The named regression `commits overlapping ordinary and first replies (fork first %s)` in `src/main/tauri/devShellOrdinaryForkFirstSqlite.test.ts` detected only one active row before implementation. After the full gate, both orders passed again in isolation. The case reads committed partial replies, checks the single repository claim, private event order, source preservation and independent sessions. The arm64 WebView and two ordinary launches separately demonstrated control behavior.

Heightened scrutiny covered private IPC and renderer grants, SQLite state changes, native supervision, checkout identity and private package instrumentation. design53 reviewed the architecture, review53 reviewed runtime behavior and proofreview53 reviewed tooling. Electron runtime, preload, frozen shared contracts, renderer sandbox, CSP and native permissions did not change. No new schema or migration. No real agents, external sites, new public capabilities, live profiles or persistent credentials. The existing inert T48 example marker is visible and grants no authority. The weakest maintenance point is synchronization between the three layers and the historical proof extractors. Future edits need renewed negative controls, reviewed pin changes and replay.

## Acceptance criteria and review

- [x] Entry verification, independent pre-code decision, rollback preimages and failing regression tests.
- [x] Two new orders and four retained pairings. Two jobs, eight tabs, one irreversible claim per child and exclusive missing-session recovery.
- [x] Direct evidence for independent transcripts and controls, cancellation, close, reload, failure recovery, checkout retirement and deterministic cleanup.
- [x] Rust Anything, historical proofs, protected inputs, arm64 packaged verification, ordinary walkthrough, both comparisons and full blocking gate.
- [x] Independent technical verification on December 20, 2026. verify53 recomputed the candidate and reconstructed T52, checked provenance, all ordered comparison results and the two packaged runs, inspected the ordinary walkthrough and reproduced 397 focused tests in nine files, 11 native first-message cases, 12 revocation cases and the fast gate. No new launch root or running shell remained.
- [x] On December 20, 2026, Sebastian Romero approved concurrent execution of an ordinary conversation and a pending fork's first Send in the launcher-owned disposable Development workspace, including irreversible one-time seed consumption.

**/verify verdict — VERIFIED for the bounded offline implementation.** At closure the approved 1,513-input source digest remained `a500c46361137e9953743eb1b8cb70dbadc1569f608dc369a98edd65228b98e3`. All 62 phase files, the successful gate log, the T44 baseline and both comparison reports matched the independently verified evidence. Browser and Claude in Chrome remain deferred. Production Tauri remains **NO-GO**.

## Rollback

Verified the owner-only archive `spikes/tauri-dev-shell/.smoke/tauri-53-preimages-a500c4636113.tar.gz` with SHA-256 `2b7a8cfb71b91f75da6deab253f760d013b0c9b0a9a47220973e65e0211728cf`. The 29 originals and 33 additions reconstruct the 1,480-input T52 digest without modifying the checkout. Stop only the owned disposable launch. Match each current file to its after-hash before restoring an original or removing an unchanged addition. Preserve later user edits and review evidence. Discard only the owned disposable profile. Never restore a database or rearm a consumed seed. Restage and rerun T49–52 proofs and packages, the T52 exclusions and both comparisons.

## Files changed

The phase manifest covers the following paths. This report is separate. Ranges refer to the final candidate.

| Change | Path | Lines |
| --- | --- | --- |
| Modified | `docs/tauri-route-parity.md` | 154, 167–168, 177–183 |
| Modified | `scripts/tauri-dev-shell-ordinary-concurrency-parity.mjs` | 3 |
| Modified | `scripts/tauri-dev-shell-ordinary-concurrency-parity.test.ts` | 2 |
| Modified | `scripts/tauri-dev-shell-ordinary-fork-execution-parity.mjs` | 3 |
| Created | `scripts/tauri-dev-shell-ordinary-fork-first-parity.mjs` | 1–894 |
| Created | `scripts/tauri-dev-shell-ordinary-fork-first-parity.test.ts` | 1–414 |
| Created | `scripts/tauri-dev-shell-ordinary-fork-first-probe.cjs` | 1–517 |
| Created | `scripts/tauri-dev-shell-ordinary-fork-first-provenance.mjs` | 1–93 |
| Created | `scripts/tauri-dev-shell-ordinary-fork-first-smoke.mjs` | 1–427 |
| Created | `scripts/tauri-dev-shell-ordinary-fork-first-smoke.test.ts` | 1–652 |
| Modified | `scripts/tauri-dev-shell-ordinary-fork-pair-parity.mjs` | 3 |
| Modified | `scripts/tauri-dev-shell-ordinary-fork-pair-parity.test.ts` | 4 |
| Modified | `scripts/tauri-dev-shell-ordinary-mixed-parity.mjs` | 3 |
| Modified | `scripts/tauri-dev-shell-ordinary-mixed-parity.test.ts` | 3 |
| Modified | `scripts/tauri-dev-shell-ordinary-mixed-smoke.test.ts` | 159–223 |
| Created | `scripts/tauri-workflow/ordinary-fork-first-trace.test.rs` | 1–183 |
| Created | `scripts/tauri-workflow/ordinary-fork-first.js` | 1–362 |
| Created | `scripts/tauri-workflow/ordinary-fork-first.rs` | 1–613 |
| Modified | `scripts/tauri-workflow/ordinary-mixed.js` | 238–268, 285, 288–293 |
| Modified | `scripts/tauri-workflow/ordinary-mixed.rs` | 290 |
| Modified | `spikes/tauri-dev-shell/AGENTS.md` | 109–111, 118–122 |
| Modified | `spikes/tauri-dev-shell/README.md` | 75–83, 139–141 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-rs/Cargo.lock` | 1–422 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-rs/Cargo.toml` | 1–33 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-rs/build.rs` | 1–3 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-rs/fixtures.mjs` | 1–98 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-rs/independent.mjs` | 1–141 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-rs/index.cjs` | 1–2 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-rs/provenance.json` | 1–720 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-rs/race.rs` | 1–120 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-rs/race.ts` | 1–92 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-rs/replay.ts` | 1–436 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-rs/src/lib.rs` | 1–9 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-rs/src/port.rs` | 1–249 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-rs/traces.mjs` | 1–66 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-rs/traces.rs` | 1–136 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-rs/traces.ts` | 1–116 |
| Modified | `spikes/tauri-dev-shell/src-tauri/src/ordinary_chat.rs` | 5–6, 46, 371–378, 880–885, 1004–1010, 1167–1177, 1187, 1389, 1445–1448, 1457, 1466–1467, 1592 |
| Modified | `spikes/tauri-dev-shell/src-tauri/src/ordinary_concurrency.rs` | 42–46, 70, 80–82, 93–103, 105, 151–152, 154–169, 253, 255–257, 262–264, 309–330, 379–382, 452–453 |
| Created | `spikes/tauri-dev-shell/src-tauri/src/ordinary_fork_first.rs` | 1–97 |
| Created | `spikes/tauri-dev-shell/src-tauri/src/ordinary_fork_first_tests.rs` | 1–544 |
| Modified | `spikes/tauri-dev-shell/src-tauri/src/ordinary_mixed.rs` | 37–38 |
| Modified | `spikes/tauri-dev-shell/src-tauri/src/supervisor.rs` | 562–577, 581, 585, 592 |
| Modified | `spikes/tauri-dev-shell/src/transport.test.ts` | 4852–5020 |
| Modified | `spikes/tauri-dev-shell/src/transport.ts` | 901, 930, 939, 944, 946–948, 972, 981–983, 2895–2911, 3134, 3136, 3138–3142, 3147, 3178–3189 |
| Created | `src/main/harness/supervisor.forkFirst.test.ts` | 1–361 |
| Modified | `src/main/tauri/devShellChatStream.ts` | 26–27, 30–34, 37, 45, 122–123, 132–142, 241–245, 265–272, 282–286, 288–295, 354, 376, 389–392, 410, 701–703, 705–726, 991–993, 1058–1062, 1107–1112, 1131, 1203, 1219, 1234–1241, 1244, 1246, 1248–1266, 1272–1277, 1403, 1534, 1547, 1575–1580 |
| Modified | `src/main/tauri/devShellChatStreamStore.ts` | 39, 201–208, 379, 508–510, 514–527 |
| Modified | `src/main/tauri/devShellOrdinaryConcurrencyStore.test.ts` | 402, 435–441, 443–488, 490–515 |
| Created | `src/main/tauri/devShellOrdinaryForkFirst.test.ts` | 1–88 |
| Created | `src/main/tauri/devShellOrdinaryForkFirst.ts` | 1–172 |
| Created | `src/main/tauri/devShellOrdinaryForkFirstSqlite.test.ts` | 1–864 |
| Created | `src/main/tauri/devShellOrdinaryForkFirstStore.ts` | 1–32 |
| Modified | `src/main/tauri/devShellSidecar.test.ts` | 3772–3794, 3796–3798 |
| Modified | `src/renderer/features/chat/AGENTS.md` | 17–20 |
| Created | `src/renderer/features/chat/ChatPanel.ordinaryForkFirst.test.tsx` | 1–547 |
| Modified | `src/renderer/features/chat/ChatPanel.tsx` | 1542–1548, 2476–2478 |
| Modified | `src/renderer/features/chat/FixtureChatComposer.tsx` | 107–108, 110 |
| Modified | `src/renderer/features/chat/useFixtureChatStream.ts` | 15, 185–221, 256, 288, 292–295, 319–321, 326–327, 337, 358, 456–458, 558, 587–595, 604, 622, 631, 652–655, 797–806, 842, 846–855, 866, 959–964, 970–973, 975 |
| Modified | `src/renderer/ipc/ordinaryChatForkExecution.ts` | 13–17, 30–47 |
| Created | `src/renderer/ipc/ordinaryChatForkFirst.test.ts` | 1–53 |
| Modified | `vitest.config.ts` | 91–92 |
