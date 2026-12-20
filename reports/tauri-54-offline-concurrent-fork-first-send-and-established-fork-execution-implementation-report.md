# Implementation report — Tauri 54 — Offline Concurrent Fork First Send and Established Fork Execution

[Plan](../plans/tauri-54-offline-concurrent-fork-first-send-and-established-fork-execution-plan.md). **Closed on December 20, 2026.** Independent technical verification passed and Sebastian Romero approved the security boundary for the launcher-owned disposable Development workspace. Browser and Claude in Chrome remain deferred. Production Tauri remains **NO-GO**.

## Outcome

A first Send in one fork can overlap a separate established child’s Send or explicit Resume in either order. The first job keeps that role through settlement. Both child sessions remain distinct. Two first Sends cannot overlap. The limit remains two jobs and eight tabs. Only the launcher-owned disposable Development checkout is eligible.

The measured candidate is `2efc10aa9febfacdc142dce31664350bb04875f8a0cc7434f1aa98238047489d`. The final gate and direct evidence are under **/verify** below. Earlier digests, open items and failures are a chronological record of the intermediate builds.

## Orchestration

Parallel subagents with exclusive file ownership. The team flag is enabled and TeamCreate is unavailable. The lead owns integration, discovery, documentation, checkpoints and verification coordination. Independent test authors own expectations and separate coders own implementation. Independent technical verification and separate named human security approval are required.

## Task 1 — Entry and security decision

HEAD `2c869481c8a94b62d67d76afd0d58deff752a92e` plus local changes. Verified the T53 entry, 1,513 measured inputs at `a500c46361137e9953743eb1b8cb70dbadc1569f608dc369a98edd65228b98e3`, all protected hashes, 62 after-hashes and 29 originals in its private archive. Verified both T53 comparison report hashes and all 20 ordered T44 outcomes. Saved 1,536 originals under the private t54 directory. The originals manifest SHA-256 is `7e33c77e203f087e9a476b9bd7d9ad3c68d8ab250103ddb611f1d22ffd29bc7c`.

**GO to implement only.** The lead and independent security reviewer design54 reached this decision before runtime, proof or test edits.

1. In the original disposable Development checkout only, first Send (F) gets a positive private `firstWithEstablished: true` grant only with proven established eligibility or an active established peer (E). This grant permits O or E. E needs its own paired Send or explicit Resume. Preserve the permission and role across read rotation, capture and settlement. A legacy ordinaryOnly grant cannot gain E through refresh. No F/F, concurrent claims, overlapping reconstruction, general edits or third job. No public API, capability, schema, dependency or Electron change.
2. Bind both reservations to their exact launch, profile, seal, workspace, feed, generation, revision, context, intent, lineage, request and prompt. Before the first await reserve the slot and full retained budget, including provisional captures. Recheck ownership, abort and both budgets at the conditional claim. A consumes the exact original pending tuple once in a separate transaction after revalidating source membership, fingerprint and history. B inserts each provisional turn. C captures only its own handle by exact ID and index. D settles. Node serializes commits, private evidence and status. Never hold supervisor locks over I/O. No working edge at A. One final attention per continuous interval of committed rows.
3. Preserve F’s A/B/C/D receipts. Verify E through the exact captured predecessor, own raw session witness and monotonic digest, plus B/D receipts. Never borrow another detached predecessor. Require per-turn evidence through detachment, replacement and restart. Deny ambiguous successors. Check coherent list and history with monotone sibling progress. Only verified release and fresh actions permit reuse. Reconcile abandoned rows once before grants. A without B leaves a spent empty tab for a new ordinary Send. No automatic retries or seed restoration.
4. Revocation retires WebView delivery and grants permanently. Only exact private accounting can drain under the original launch seal. Keep cancellation and confirmed close tied to the exact job and prove its attached interrupted terminal before detachment. Preserve parent and sibling transcripts and the historical proof chain. Reassess the design if these guarantees cannot be demonstrated.

All five historical entry proofs (T49–53) exited zero and matched the saved receipts byte for byte. T53 receipt SHA-256 `a9808f5b0edc8a00993df40c9047246e13fc29386fd02d2f06b984ad9b8fdbc0`. Route inventory passed.

## Task 2 — Pre-change regressions

The independent SQLite reader in dbtest54 observed just one live row in both admission orders. The real Electron supervisor and claim reference passed 10 schedules. uitest54 demonstrated disabled second actions, missing E Resume and rejected private grants. rstest54 observed missing native grants and second-reservation refusals. The lead repeated the combined suite before runtime changes. It recorded 69 failing and 271 passing assertions across six files, plus 13 failing and one passing native test. Private evidence lives in t54/db-observation.log, db-red.log, db-electron.log, ui-red.log, rstest/red.log, lead-red.log and lead-red-native.log. Split the two superseded cases and retained projected-null, missing-session, third-owner and two-first denials. Registered the two planned script suites.

## Tasks 3–5 — Runtime integration checkpoint

- node54 added the exact peer checks, conditional claim and retained ownership verification. Two new tests initially tried to load history during exclusive missing-session recovery. dbtest54 confirmed the existing boundary and now checks that fresh reads are refused and a competing request from the previous read fails even after capture. Task 3 passed 523 tests in 32 files, including 46 new disposable SQLite cases.
- rust54 added the private firstWithEstablished permission and source binding. The new native suite passed 14/14, default Rust passed 255 and workflow-comparison passed 266. Formatting and Clippy passed.
- ui54 added private grant handling and coherent per-job tab verification. Renderer and transport passed 599 tests in 30 suites. The lead reran all 340 focused tests, 14 targeted native cases and development-shell typechecks successfully.

Private logs and owner-only checkpoints are in `spikes/tauri-dev-shell/.smoke/t54/`. Remaining work includes Rust Anything, native evidence, comparisons, the full gate, independent reviews and human approval.

## Ordinary development walkthrough

Ran unflagged `npm run tauri:dev` twice on native arm64 using the existing Accessibility helper compiled locally and scoped to the exact debug executable and PID. Only synthetic inputs in disposable Development. Both launches exited zero with identical before/after launch-root listings.

- Established first. Completed the initial child and left a draft in a second pending tab. Sent in the established tab, switched, verified the draft and activated Send first message. Observed Stop in both tabs. Stopped E, supplied an unsent draft and explicitly resumed E while F still showed Stop. Verified the draft survived, F completed and its next Send persisted with the original message after reload. The other tab retained its own history.
- Pending first. Started F and then an established follow-up, cancelled close, stopped F and verified E continued. With another pending child, confirmed close of E and observed F still streaming and then complete. In a further pair, closed the active first child, used the released slot for a different first Send, and verified the original established stream still running. Both remaining messages were visible in their own tabs after completion.
- Private observations are in walk1.txt, walk2.txt and walk2b.txt. Graceful Stop completed before Force stop could appear in ordinary development. The five-second pending-stop condition is exercised separately by authenticated packaged instrumentation, never forced in an ordinary launch.

## Heightened scrutiny and remediation

review54 found one high-priority issue. A natural completion while a peer streamed could still yield a scoped close token. The renderer’s late-confirmation check alone was insufficient. Independent native tests reproduced incorrect grants for both roles, and the SQLite test reproduced an actual unauthorized detach for the established child. Private evidence is in rstest/close-red.log and db-stale-red.log.

Rust now requires the latest row in that exact context to be the interrupted target. Node records only interrupted settlements for scoped close and rechecks the latest attached turn inside the transaction. Ordinary idle close remains available. The expanded Node run passed 525/525, native default 257 and workflow-comparison 268. Formatting, lint, main typecheck and Clippy passed. review54 independently rechecked the remediation and passed it. The runtime review covered ownership, capture, checkout revocation, IPC, storage and renderer isolation. proofreview54 reviewed the private package and Rust Anything chain with no blocking findings. T54 still requires the final gate and distinct technical and human reviews.

## Tasks 6–7 — Initial verification

The first private arm64 package completed 39 scenarios including 23 crash windows, both Force stops, both close directions, genuine overlap, repeated first Send after slot release, delayed captures, reload, explicit Resume and shutdown. Exit zero, unchanged temporary root listing and ordinary stage restored. Private pkg1.log SHA-256 `1ac99eaf512d5956c78de816a55a47faef8328e88f48d90156477fad562c8e5d`. This package was built before the reviewed close correction. Require a final gate run from the corrected sources.

Two official seed-54 receipts matched byte-for-byte. T53 also reproduced, but T52 stopped on its source digest. A visibility change on the existing Rust predecessor helper changed the extracted bytes. Keep T52’s exact private implementation and export the required call through a separate wrapper. No legacy pin changes permitted.

## Corrected candidate checkpoint

T52’s extracted predecessor implementation now matches the original bytes. A separate free function delegates to it. Rechecked both Rust test modes and Clippy. The historical T52 output again matched the entry receipt. Candidate SHA-256 `3bf98f0b4d6b2eb4e9e8b6d350fe45be914b261e53ce97ec7a9b6af78df46336` across 1,546 inputs. The private manifest records 61 files, 28 originals and 33 additions. Archive reconstruction returned the approved T53 digest without rewriting the worktree.

A repeat automation attempt queried the corrected window before it was ready. The script ended early and lost its launcher exit observation. After finishing the checks on that window and quitting, the lead verified its one extra temporary root using the launch delta, owner, expected synthetic records and absence of any session processes. Removed only that owned residue and checked restoration. Two fresh unflagged walkthroughs on the corrected tree with a longer startup allowance both exited zero, with exact matching temporary-root listings and no running shell. See verifiedwalk1.txt and verifiedwalk2.txt. Both orders, explicit Resume, independent stops, close, slot reuse, follow-up and reload passed.

## Rust Anything and historical replay

On the corrected candidate all five T49–53 historical proofs matched the entry receipts byte for byte. The T54 runner on Rust Anything 6.1.0 produced two identical receipts at SHA-256 `6d29b6e65915ca1f59e7c96347f5fb8535de9c78bca464c8b434abb0a55b31c5`. The seed-54 replay reported 54 recorded, 200 fresh, 100 perturbed, 32 independent and 36 malformed cases, zero differences, 17 policy mutations, ten delivery schedules with 94 frames and eight interleaving boundary checks. Verified legacy, missing, merged, reversed and switched evidence plus grant, capture, replacement and overbooking controls. This intermediate provenance manifest contains 185 live inputs and 24 audited reverse edits. SHA-256 `107c63ed00535128982368adcf20b18a925a96c08241cd2e4b83d4f753a0def7`, combined root `2d08c41d8de6ad1456d45dbb19306cc3de5674bdba621b151fd128b2378c6e1b`.

## Validation gate

The serial gate started at 12:12:05 MST on December 20, 2026. The default stage restoration trap is active. Gate completion, comparisons, independent verification and separate human approval remain pending.

At 12:43 MST the candidate remained unchanged. The focused suites passed 658 Node and Electron, 599 renderer and transport, and 1,006 script tests. Native passed 257 default and 268 workflow tests. The offline parity runners and earlier chat and Git fixture gates had passed, including strict staging verification. The serial run entered the corrected package.

## Package timeout and verification changes

The first gate stopped at `T54-proof:completed-b:ab:252` waiting for the second completed reply. It restored ordinary staging. The same scenario passed immediately in a separate run on the same inputs, leaving the cause uncertain. The original driver could release the second job without proving its partial had painted after switching tabs.

The updated private driver first checks the correct surviving tab, sole live indicator, exact partial reply, disabled creation and enabled Stop. The recovery case checks the interrupted turn and draft. Exact terminal failures have separate diagnostic codes. Joint release remains a separate test. No retry, deadline extension or runtime timing change. The original failure is recorded in gate.log. The new tests ran after the driver edit, so there is no separate pre-fix red result for the barrier itself.

The independent barrier_review54 review passed. The script suites passed 402 smoke tests in 33 files and 323 parity tests in 27 files. Formatting, lint and typecheck passed. The only changes after the corrected unflagged walkthrough were the private JS and Rust drivers, their test, and the two T54 provenance files. The runtime in that walkthrough is unchanged.

### Measured inputs for revalidation

- Candidate `4cc964731eb4f29ca2b089d588e5d5a82a24da3096076ebe3b94d1369b9e8018` across 1,546 inputs. T54 provenance SHA-256 `4c05f151fa2c808d1b7b1f6c745a6f6adab4f898717a560de7153e52c5040ade` with 185 live inputs and 24 reverse edits. Combined root `0a794bef6af0a7850d97a6c13924c6f9ae9164c7a0e570265977c4e84812abff`.
- Private 61-file change manifest SHA-256 `fa811b3f559a58ff1e298acb323c7daaeadcff08c28efd3eb3cb3362432d9011`. The owner-only archive `spikes/tauri-dev-shell/.smoke/tauri-54-preimages-4cc964731eb4.tar.gz` has SHA-256 `9597521d047fc3b527253257c80951f0dfbb6137f998f5412b198556f1984720`. Reconstructed the measured T53 entry from all 28 originals and the 33 additions without overwriting working files.

The original package was blocked twice. Gate 1 timed out at the second completion, and the direct reproduction (pkg2.log) passed that case but timed out at setup (`seed:e-admit-during:252`, scenario 31). This was before arming the fault and before the new drivers were present. No crash credit is claimed from that attempt. Both runs exited 1 with ordinary staging restored and no new temporary roots. The differing checkpoints do not identify a common cause. The smallest safe recovery is a separately staged run of the reviewed candidate without concurrent proof builds, retaining the original deadlines and all scenarios.

### Isolated preflight checkpoint

The 4cc964731eb4 candidate passed historical replay and both T54 proofs with identical receipts. The isolated package passed the new survivor checks in both directions, delayed captures, replacement, joint release and Stop/Resume on A. It timed out at `completed-b:stop-b:252` after the B Resume partial was visible. Private pkg3.log SHA-256 `bb51794968e708ae46b466a1c2c8d166b7cf274ef213ddfb0738e5d22e29fb2f`. No other build was running. The ordinary stage was restored and root listings were identical. The barrier strengthens the overlap evidence but did not resolve the intermittent timeout. The failed dependency is the authenticated WebView completion observation. Stop blind retries. Distinguish missing callbacks, hidden documents, exact unmet completion predicates and native frame progress using bounded private numeric evidence before further qualification.

## Packaged arm64 evidence and diagnostic candidate

The private driver now distinguishes WebView visibility, poll delivery and 18 unmet UI conditions, with bounded frame counts and the last event code on timeout. No page content, metadata, IDs or paths are emitted. No extra evaluation, automatic action, deadline change or alternate success result. Independent tests first failed for missing diagnostic behavior (diag-red.log and diag-a-red.log). All 27 focused and 405 smoke tests passed after the change. The separate ui_timeout54 review found no reproducible renderer defect. The earlier T51 automatic-title issue does not explain a pair of already titled children. The cause of the intermittent timeout remains unconfirmed.

- Measured 1,546 inputs at `5da5f10effd426821cd462c33685239767e25ebd006004e86d0f956075f49a5b`. Only the four private packaging and test files plus T54 provenance changed since 4cc964731eb4. No runtime change since the corrected unflagged walkthrough.
- T54 provenance SHA-256 `9c0b9289b7237cfb0677856cf5c3171c1437db7149b94dce220a836e4857db7c`. Combined root `0dad9982c26f55f6711b66921fe1ae15784329f3ffa159c55b4fa8cc54c8bc68`. The 185 live files and 24 reverse edits retain all historical pins.
- The 61-file change manifest SHA-256 is `d0e6b542c1f12d58056470a815e56cba19c632e94fffcecca25dbfca10a0c185`. Owner-only archive `spikes/tauri-dev-shell/.smoke/tauri-54-preimages-5da5f10effd4.tar.gz`, SHA-256 `437fb164188783c70d801b2ddb089cfc327b8b727c215feacd0e55f29eb58f31`, reconstructed T53 exactly.
- Packaged macOS arm64, private diagnostic.log SHA-256 `3f8839e15ada31d9f7ef56b3a234131f10b477d884c44e83727dea9f8881285d`. Passed all 39 scenarios including 23 crashes on December 20 at 13:15 MST. Completed both orders, separate captures, joint release, replacement and overtaking, both Stops, both Force stops, explicit Resume, cancellation and confirmed close, late close, reload, restart and active shutdown. Verified authenticated native ordering and disposable SQLite/WAL copies alongside the UI labels. Exit 0, identical launch-root listings, ordinary stage restored. No timeout codes emitted.

## Full gate with numeric diagnostics

The final replays of candidate 5da5f10effd4 matched all five originals and produced the same T54 receipt twice (qualify-proofs.log). The gate began at 13:25:48 MST. Passed 658 Node/Electron, 599 renderer, 1,012 script, 257 default Rust and 268 workflow Rust tests, Clippy, 28 parity runs, earlier chat and Git smokes. Both former early failure points passed in this run. The private package stopped in scenario 14 at `confirm:late:252` after `T54-timeout:2:0:23:6:2`. The last WebView poll reported a hidden document. The authenticated native trace had 23 frames, including two terminal frames, ending with event 6. No positive UI result is possible while hidden. This observation applies to this failure only. The earlier timeouts lack that evidence. The console was unlocked when checked, with no display-off event during this run. Gate2.log SHA-256 `b19919bd0b6985ce209ae081ae3035d7372a06336142bb742599bc87d85792aa`. Stage restored, no launch-root delta, measured inputs unchanged.

## Visibility correction and measured candidate

After authenticated start the temporary package raises only its own window. A hidden document cannot earn a result or trigger a click. A visible pending observation permits one further focus recovery if the window is hidden again. The original deadline and validation checks remain in effect. This code lives only in a private package transformation. No change to the ordinary app, host settings, Electron or the comparison driver used for T44.

Two controls failed before the fix. All 29 focused tests passed afterward, including deterministic tests of the generated native polling loop with callback loss and minimization. All 407 smoke tests passed. Independent barrier_review54 review passed. The private experiment hid the actual Tauri window twice during the same seed poll. It required exactly two recoveries before accepting the real seed result and passed late confirmation. It is excluded from the regular suite. Private occlusion.log SHA-256 `3a3b4e1030a6ca6df89f7ce1e71a53178b1bd426234d9b1a24db06af45867b83`.

Regular macOS arm64 package passed 39/39, including the full 23 crash scenarios. Private focus.log SHA-256 `26047ae415cf9f7b067b0c830814629a74e05cf6bbd7b5751d278db9991ebc1d`. Both native runs exited zero with identical before/after launch-root lists and default staging restored.

- Measured SHA-256 `2efc10aa9febfacdc142dce31664350bb04875f8a0cc7434f1aa98238047489d`, 1,546 inputs. Only T54 private runner, runner test and outer provenance files changed since the diagnostic build. T54 manifest SHA-256 `eaaa2e0eeb84b3bd8a40f41871ccfdb4578b30b931839b0ca4a841076d147e84`, combined root `dab665a951fa77209e0b3a49a59190b91b9078e3f734726a6310ff31c39bc7b7`.
- Change manifest SHA-256 `4935fb961934736c95f1da3cc073549bcdb0ee5d8e84dfca0bf41673a7082ac6`. Owner-only rollback archive `spikes/tauri-dev-shell/.smoke/tauri-54-preimages-2efc10aa9feb.tar.gz`, SHA-256 `41ea61c449cb7688018697f1c0db6f1c8e31e84a35d2757b27c6b830ca367af2`. All 61 outputs verified, 28 original files and 33 additions. Reconstruction reproduced the approved T53 input count and digest.

## Tasks completed and ownership

| Task | Owners | Outcome |
| --- | --- | --- |
| 1. Admission and security decision | Lead and design54 | GO for implementation within the disposable boundary |
| 2. Reference schedules and regressions | Independent dbtest54, rstest54, uitest54 and scripttest54 | Red before runtime changes, green after |
| 3. Reservations, budgets, conditional claim and retention | node54 | Passed two-job schedules, rollback and failure cases |
| 4. Native grants, receipts and supervision | rust54 | Passed both native test configurations |
| 5. Tab state and transcript ownership | ui54 | Passed renderer, transport and ordinary walkthrough |
| 6. Rust Anything and provenance | Proof coder, independent test author and lead | Passed two live replays and all five historical receipts |
| 7. Direct native evidence | package54, probe54, scripttest54, probetest54 and lead | Passed the regular package twice on the final digest and the separate visibility experiment |
| 8. Gate, documentation, reviews and sign-off | Lead, review54, proofreview54, ui_timeout54, barrier_review54 and verify54 | Gate, code review and independent technical verification passed. Sebastian Romero approved the disposable security boundary |

## /verify

The goal was to admit exactly two additional orderings, established then first and first then established, while keeping irreversible claims exclusive. The complete plan gate ran serially on the same measured source through 16:03 MST on December 20, 2026. Private `gate3.log` SHA-256 `8282fda0edb8f7b18860fcf55cd59c6d1ed8e42df67a63302def340fdc76ff72`. Exit 0. All 61 after-hashes matched at both ends, with no new launch roots. The ordinary stage was restored.

### Validation gate results

| Check | Result |
| --- | --- |
| Prettier, ESLint, tsc -b, development-shell typecheck, inventory and git diff --check | PASS |
| Focused main and Electron, renderer and transport, script suites | PASS · 658 + 599 + 1,014 = 2,271 |
| Cargo fmt, offline locked tests and Clippy with warnings denied | PASS · 257 default and 268 workflow-comparison |
| Five historical receipts plus two T54 replays | PASS · byte-identical, zero T54 differences, 17 mutation families caught. Both T54 receipts SHA-256 `6d29b6e65915ca1f59e7c96347f5fb8535de9c78bca464c8b434abb0a55b31c5` |
| All 28 parity runs, strict Git and previous fixture smokes | PASS |
| Packaged arm64 T54 proof inside full gate | PASS · 39/39, 23 crash windows, late confirmation and active shutdown included |
| Both workflow comparisons | PASS · 20 ordered triples identical to T44 in each mode |
| bash ci/harness-gates.sh | PASS · 5,556 tests passed, 3 skipped. Electron build, dispatch isolation and dependency dry run passed |
| Advisory npm audit | 53 findings, 30 moderate, 16 high and 7 critical, unchanged totals from T53. No dependency edits |

The three skips were the Windows-only PTY case and two opt-in Yarn workspace tests. No T54 test was skipped by the full gate.

### Direct evidence

The SQLite regression `commits overlapping established and first replies (fork first %s)` in `src/main/tauri/devShellOrdinaryForkFirstEstablishedSqlite.test.ts` saw one active row before the implementation. After the full gate, the isolated command below passed both false and true orders. The case observes both committed streaming rows through an independent reader, distinct child sessions, unchanged source records, one claim and workspace status. Full script tests also cover failure under altered evidence.

```sh
node scripts/vitest-electron.mjs run src/main/tauri/devShellOrdinaryForkFirstEstablishedSqlite.test.ts -t 'commits overlapping established and first replies' --reporter=verbose
```

In the private package the real composer reached the dual-partial checkpoint in both orders. The surviving B tab still showed its own partial after A finished in both schedules. The gate recorded `T54-proof:replaced:replace:1`, `T54-proof:resume-a:stop-a:1`, `T54-proof:resume-b:stop-b:1`, `T54-proof:confirm:late:1` and `T54-proof:both:shutdown:1`. Verified the matching authenticated traces and retained database rows before counting results. The two unflagged runs above provide separate UI evidence. Force stop was exercised in the private package only.

### Comparison results

Each local report records arm64, real process overlap, offline behavior, cleanup, no failures and exit zero. Compared every ordered ID and both runtime outcomes with T44, SHA-256 `d2b1d1c6ebb0ea156448482fc6e9c2a31ac427cef8556cf30e67d3a5bd7af3ff`. Catalog SHA-256 `3fa050ff97b064e776e6c76ca6f4cf96794c560bb8f02b5fd02bdaaf934215c9`. Both retain 19 matches, one known gap at `clean.toolbar` and zero regressions. The Rust comparison covers Git. The chat comparison score provides no credit for concurrent execution.

| Mode | Private report under `spikes/tauri-dev-shell/.smoke/workflows/` | SHA-256 |
| --- | --- | --- |
| Normal | `run-4995215c-03b5-4ef6-907e-4a687b5c4430/report.json` | `378e4f9aa0fd03924962f3131e909ea5cbe663d96b8849cfb77923bf427a71df` |
| With Rust | `run-01a30e40-8c31-4af5-b54a-5494cb6d7f53/report.json` | `90613b3010c554c8eafb92d3470f164e5a0caaacdc55b65ba410719a3348bf4f` |

### Security review and limitations

Review covered private transport, SQLite and claim transactions, checkout ownership and revocation, supervision, renderer isolation and the temporary package. No new public IPC or native capabilities. Electron runtime, shared types, preload, sandbox, CSP, schema and migration files are unchanged. Updated the shell and chat guidance, shell README and route backlog. The inert source marker remains display-only. Synthetic execution stays in the supervised Node sidecar. No credentials, network, real provider execution or live profile access were added.

The main maintenance risk is that the restrictions are checked in Node, Rust and the renderer. A change to one layer can make a valid operation fail in another. Historical proof extraction and temporary packaging also depend on precise source anchors. Preserve the negative controls and repeat the historical proofs after changes. The visibility fix addresses the documented hidden WebView. The earlier uninstrumented timeouts have no confirmed cause.

### Rollback

Stop the owned disposable launch. Verify the archive and change manifest against the final hashes above. Restore only original bytes where current after-hashes match, and remove only unchanged T54 additions. Preserve independent edits and review records. Discard only the owned disposable profile. Never restore a database or rearm a spent seed. Rebuild ordinary staging, verify the original six pairings, confirm E/F, F/E and F/F refusal and exclusive reconstruction, and repeat historical replays, packages and both comparisons.

## Files changed

The measured manifest includes implementation, tests, documentation and tooling. This implementation report is additional and excluded from source measurement.

| Change | Path | Lines |
| --- | --- | --- |
| Modified | `docs/tauri-route-parity.md` | 184–192 |
| Modified | `scripts/tauri-dev-shell-ordinary-concurrency-parity.mjs` | 3 |
| Modified | `scripts/tauri-dev-shell-ordinary-concurrency-parity.test.ts` | 2 |
| Modified | `scripts/tauri-dev-shell-ordinary-fork-execution-parity.mjs` | 3 |
| Created | `scripts/tauri-dev-shell-ordinary-fork-first-established-parity.mjs` | 1–927 |
| Created | `scripts/tauri-dev-shell-ordinary-fork-first-established-parity.test.ts` | 1–496 |
| Created | `scripts/tauri-dev-shell-ordinary-fork-first-established-probe.cjs` | 1–555 |
| Created | `scripts/tauri-dev-shell-ordinary-fork-first-established-provenance.mjs` | 1–94 |
| Created | `scripts/tauri-dev-shell-ordinary-fork-first-established-smoke.mjs` | 1–497 |
| Created | `scripts/tauri-dev-shell-ordinary-fork-first-established-smoke.test.ts` | 1–1114 |
| Modified | `scripts/tauri-dev-shell-ordinary-fork-first-parity.mjs` | 3 |
| Modified | `scripts/tauri-dev-shell-ordinary-fork-first-parity.test.ts` | 4 |
| Modified | `scripts/tauri-dev-shell-ordinary-fork-pair-parity.mjs` | 3 |
| Modified | `scripts/tauri-dev-shell-ordinary-fork-pair-parity.test.ts` | 4 |
| Modified | `scripts/tauri-dev-shell-ordinary-mixed-parity.mjs` | 3 |
| Modified | `scripts/tauri-dev-shell-ordinary-mixed-parity.test.ts` | 3 |
| Created | `scripts/tauri-workflow/ordinary-fork-first-established-trace.test.rs` | 1–228 |
| Created | `scripts/tauri-workflow/ordinary-fork-first-established.js` | 1–483 |
| Created | `scripts/tauri-workflow/ordinary-fork-first-established.rs` | 1–739 |
| Modified | `spikes/tauri-dev-shell/AGENTS.md` | 110–117 |
| Modified | `spikes/tauri-dev-shell/README.md` | 81–91, 150–152 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-established-rs/Cargo.lock` | 1–422 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-established-rs/Cargo.toml` | 1–33 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-established-rs/build.rs` | 1–3 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-established-rs/fixtures.mjs` | 1–99 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-established-rs/independent.mjs` | 1–170 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-established-rs/index.cjs` | 1–2 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-established-rs/provenance.json` | 1–859 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-established-rs/race.rs` | 1–144 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-established-rs/race.ts` | 1–117 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-established-rs/replay.ts` | 1–515 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-established-rs/src/lib.rs` | 1–9 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-established-rs/src/port.rs` | 1–254 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-established-rs/traces.mjs` | 1–63 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-established-rs/traces.rs` | 1–135 |
| Created | `spikes/tauri-dev-shell/ordinary-fork-first-established-rs/traces.ts` | 1–130 |
| Modified | `spikes/tauri-dev-shell/src-tauri/src/ordinary_chat.rs` | 7–8, 49, 1120–1121, 1136–1137, 1171, 1182, 1223, 1385, 1441–1444, 1461–1462, 1470–1474, 1592 |
| Modified | `spikes/tauri-dev-shell/src-tauri/src/ordinary_concurrency.rs` | 37–38, 78 |
| Modified | `spikes/tauri-dev-shell/src-tauri/src/ordinary_fork_first.rs` | 1–3, 69–75 |
| Created | `spikes/tauri-dev-shell/src-tauri/src/ordinary_fork_first_established.rs` | 1–111 |
| Created | `spikes/tauri-dev-shell/src-tauri/src/ordinary_fork_first_established_tests.rs` | 1–663 |
| Modified | `spikes/tauri-dev-shell/src-tauri/src/ordinary_fork_first_tests.rs` | 83, 126–141 |
| Modified | `spikes/tauri-dev-shell/src-tauri/src/ordinary_fork_pair.rs` | 43–47 |
| Modified | `spikes/tauri-dev-shell/src-tauri/src/ordinary_mixed.rs` | 37–38 |
| Modified | `spikes/tauri-dev-shell/src-tauri/src/supervisor.rs` | 1673–1674 |
| Modified | `spikes/tauri-dev-shell/src/transport.test.ts` | 4852–5115 |
| Modified | `spikes/tauri-dev-shell/src/transport.ts` | 901–907, 937–941, 950–954, 959–964, 989, 995–999, 1003–1004, 2934–2950, 3180–3181, 3228–3239 |
| Created | `src/main/harness/supervisor.forkFirstEstablished.test.ts` | 1–408 |
| Modified | `src/main/tauri/devShellChatStream.ts` | 27–34, 131–132, 277–280, 298–305, 388, 422, 702–703, 711, 723–724, 729, 1076–1077, 1081–1083, 1122, 1125–1126, 1128–1140, 1153–1155, 1260–1261, 1283–1293, 1299–1300, 1305–1306, 1360, 1362–1365, 1436, 1562, 1581, 1612 |
| Modified | `src/main/tauri/devShellChatStreamStore.ts` | 40–43, 204, 209, 211, 382, 511–512, 516–519, 521–538 |
| Created | `src/main/tauri/devShellOrdinaryForkFirstEstablished.test.ts` | 1–89 |
| Created | `src/main/tauri/devShellOrdinaryForkFirstEstablished.ts` | 1–286 |
| Created | `src/main/tauri/devShellOrdinaryForkFirstEstablishedSqlite.test.ts` | 1–1200 |
| Created | `src/main/tauri/devShellOrdinaryForkFirstEstablishedStore.ts` | 1–39 |
| Modified | `src/main/tauri/devShellOrdinaryMixedSqlite.test.ts` | 615–617, 619, 629–651 |
| Modified | `src/renderer/features/chat/AGENTS.md` | 18–25 |
| Created | `src/renderer/features/chat/ChatPanel.ordinaryForkFirstEstablished.test.tsx` | 1–609 |
| Modified | `src/renderer/features/chat/useFixtureChatStream.ts` | 16, 188–191, 198–202, 205, 225–227, 231–233, 235, 238, 240–277, 291, 329–333, 341–345, 449–452, 470–471, 474–478, 648–649, 666–667, 766, 768, 811, 855, 915–916, 919 |
| Modified | `src/renderer/ipc/ordinaryChatForkExecution.ts` | 14–18, 52–70 |
| Created | `src/renderer/ipc/ordinaryChatForkFirstEstablished.test.ts` | 1–53 |
| Modified | `vitest.config.ts` | 93–94 |

## Independent technical verification

**PASS** by verify54 on December 20, 2026 for `2efc10aa9febfacdc142dce31664350bb04875f8a0cc7434f1aa98238047489d`. Independently measured the source, checked the complete change manifest and reconstructed the approved T53 entry. Reproduced 342 focused TypeScript and 16 Rust tests, formatting, lint and typecheck (v54focused.log and v54check.log). Challenged both admission orders and forbidden peers. Five independent corruptions of live TypeScript, package input, T54 verifier and manifest, and T53 manifest were rejected. Verified identical replay receipts, gate script and exit, cleanup, walk observations, both sets of 39 ordered scenarios and 23 recovery checkpoints, and every comparison outcome. Force stop was proven by the packaged fixtures.

## Acceptance criteria

- [x] T53 entry, design review before implementation, red regressions, Electron reference and rollback reconstruction verified.
- [x] Both new orderings and all six existing pairings pass with separate sessions, transcripts and drafts. Two jobs and eight tabs maximum.
- [x] Validate source and budgets before the irreversible conditional claim. Keep the first-job role immutable. Never replay a claimed seed.
- [x] Reject malformed grants, stale identities, third jobs and concurrent first Sends. Keep missing-session reconstruction exclusive.
- [x] Independent interruption, explicit Resume, late close, delayed capture, successive slot use, readback and aggregate status covered.
- [x] Crash recovery, revocation, reload, receipt loss, retained history and residue checks passed.
- [x] Independent mocked, SQLite, Rust, Rust Anything, packaged arm64 and ordinary development checks passed within the limitations above.
- [x] Both comparisons preserve all T44 outcomes. Browser and Claude in Chrome remain deferred. No root `src-tauri`.
- [x] Blocking gate, direct evidence and independent technical verification passed.
- [x] On December 20, 2026, Sebastian Romero approved a pending fork’s first Send running concurrently with a different established fork’s Send or explicit Resume, in either order, including irreversible one-time seed consumption in disposable profiles.

## Closure

**VERIFIED and approved** for the bounded offline implementation. At closure, all 1,546 measured inputs reproduced SHA-256 `2efc10aa9febfacdc142dce31664350bb04875f8a0cc7434f1aa98238047489d`. The 61 phase files, rollback archive, successful gate log, packaged evidence and both comparison reports matched the independently verified build. Both modes preserved the approved T44 baseline with 19 matches, one deferred Browser gap and zero regressions.

Browser and Claude in Chrome remain deferred. Production Tauri remains **NO-GO**.
