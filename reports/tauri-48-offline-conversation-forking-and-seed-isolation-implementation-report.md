# Implementation report — Tauri 48 offline conversation forking and seed isolation

[Plan](../plans/tauri-48-offline-conversation-forking-and-seed-isolation-plan.md)

## Status

**Tauri 48 closed on December 19, 2026.** Independent technical verification passed. Sebastian Romero approved the security boundary for disposable profiles only. Reviewed source SHA-256 `7c65c48682620e43f3882cb9c23a690590cff9f784a8070e4ada15af7fb44891`. Tauri 41 Browser, including Claude in Chrome, remains deferred. Production Tauri remains **NO-GO**.

## Checkpoint 1 — Approved starting point

On December 19, 2026 the initial checkout on `codex/tauri-08-workspace-lifecycle` at `2c869481c8a94b62d67d76afd0d58deff752a92e` had 134 modified and 705 untracked files including this plan. Existing work is preserved. Darwin arm64, 156 GiB free, Node 22.23.4, Cargo and rustc 1.100.0. The default arm64 stage used Node 22.12.0 ABI 127, digest `e7d455ca10a7769657b17f55e24dccec985f6a9fe3a2cf520e3f4c0a66862fd1`. The ordinary constructor, held Stop predicate, clear barriers, ticket, Resume argument and broker block each matched once. The inventory check, 83 reference tests and 280 sidecar/transport tests passed.

| Preflight input | SHA-256 |
| --- | --- |
| 1,342 files | `156132263b9127f6ae37336dd2f4ede4db92b006d85d036ac8f8a37468f68172` |
| Catalog | `3fa050ff97b064e776e6c76ca6f4cf96794c560bb8f02b5fd02bdaaf934215c9` |
| Approved Tauri 44 baseline | `d2b1d1c6ebb0ea156448482fc6e9c2a31ac427cef8556cf30e67d3a5bd7af3ff` |
| Inventory | `046f44cdb124746cd4e1eb2008a0b172f763ce89c052ff8d8c8cf19321f3adeb` |
| Main capability | `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` |
| Configuration | `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b` |

## Task 1 — Architecture and security decision before code

**GO for the isolated example and pending children only.** The implementation lead and independent technical reviewer design48 agreed before runtime or test edits. Electron requires committed provider metadata. A separate explicit sample supplies it without changing normal null-session chats, opening real accounts, changing schema or trusting renderer metadata. Reject converting user turns, magic text, automatic seeding or broad fixture access. Start clean. Allow one synthetic source per launcher-owned profile even after clear or close. Only a fresh verified visible source can create children.

Node alone owns the database and allocates a lowercase UUIDv7. Use the fixed test question “Show an offline fork example.” and exactly the existing Development fragments in order. No provider session exists. The example and its pending children are draft-only. Block starts before stream-ID allocation and independently before and inside the Node transaction. Never claim a seed. Clearing or detaching permanently revokes source eligibility. Pending children keep inert metadata only. Cleared parents can resume ordinary null-session editing with no historical input. Preserve charge for all retained rows. Pin the original witness across recovery, enforce monotonic clear and detach transitions, accept only the exact post-state after acknowledgement, and never retry automatically. Roll back by discarding the owned profile and reverting only this phase. The design decision cannot provide final human approval.

## Task 2 — Private interface

Scope is ordinary `dev-workspace` only. The explicit example action uses `chat:contexts:create` with only `workspaceId`. Rust converts the verified example ticket to a private `ordinaryExample: true` field alongside `workspaceId` inside the Node request. Fork uses `chat:contexts:fork` with exactly `workspaceId` and `turnId`. Both respond with one complete context record. The Node service exposes `example(request,owner)` and `fork(request,owner)` after parsing. Strip the example discriminator in sidecar dispatch. Neither operation receives a native token. Only the existing authenticated main feed can write.

Node history for the broker (fourth `read` argument set to true by the sidecar) may add `ordinaryExampleAvailable: true` only when eligible, or `ordinaryExampleWitness: {digest, cleared, detached}` only when the retained source exists. Keep the existing detached indicator separate. The witness digest uses lowercase SHA-256 over UTF-8 JSON of `[id,workspaceId,idx,startedAt,endedAt,sessionId,harness,model,mode,status,events]`, where each event is `[id,turnId,ts,kind,textOrDelta]` in repository order. Native validation of the actual visible row and expected transition must precede pinning. Enforce the matching digest, original owner and evolving visibility separately for the rest of the launch. No hidden row or grant in public history.

Use an inert `codex` value and model `offline-example-v1`. The marker format is `offline48-` followed by lowercase SHA-256 of UTF-8 `harness/offline48/` concatenated directly with the fresh turn UUID. The fixed synthetic UUID `01923456-aaaa-7abc-8bcd-0123456789ab` yields a hash beginning `117a5a03` and ending `51f952a0d`. It conveys no credentials or authorization. Ordinary turns retain null metadata.

Rust strips the witness and availability. On verified history it may add either `ordinaryExampleToken` or `ordinaryForkToken` as a separate private 32-character lowercase hexadecimal token, disjoint from all other tokens. A single visible source identifies the eligible turn unambiguously. The transport strips the private fields, binds by object identity and sends only the applicable token alongside channel and payload. `ordinaryExampleFor(history)` and `ordinaryForkFor(history, contextId, turnId)` return single-use no-argument callbacks resolving to a context record, or undefined. Spend the whole read at reservation. Preserve the non-authorizing scope comparison on readback.

### Checkpoint 2 — Behavioral reproduction

Independent Node and renderer test authors loaded the current app code. Before runtime edits the paired Vitest run reproduced three failures. The Node service lacked `example`, the ordinary panel lacked the explicit action, and reloading the example offered no Fork. Discovery includes both new script test paths. Interim measurement over 1,345 inputs `6c5b101e288e7fbbdd59b9a94d8e8e0c2f9b199a4939ed1697971a555ba588e6`. Next run `node scripts/vitest-electron.mjs run src/main/tauri/devShellOrdinaryFork.test.ts src/renderer/features/chat/ChatPanel.ordinaryFork.test.tsx` after the runtime changes.

### Checkpoint 3 — Native validation and inventory

On the interim 1,348-file digest `06731aa43e917d219bb9c0c5432c06ca19adb520258246ab3ab7fa4ef23fe940`, the native coder reported 23 focused tests in each mode, 194 default and 205 workflow-feature tests, formatting and strict Clippy passing. The witness matched a separate Node vector. The inventory diff against preflight contains exactly line 33. No new route. The scope description for `chat:contexts:fork` now covers ordinary and fixture creation. Inventory SHA-256 `ac20c380df1f48d024880bc976c5c8099bcd1d4fd50d78eb3212942d10ee235d`. Inventory and workflow tests passed 28/28. The UI, Node and direct proof remain in progress. Next run `node scripts/vitest-electron.mjs run src/main/tauri/devShellOrdinaryFork*.test.ts src/main/tauri/devShellSidecar.test.ts` including the corrected checkpoint target.

### Checkpoint 4 — Integrated behavior and unflagged walkthrough

Interim digest `d4aa6bca4c738c1effbd690c8a8d3c9e72c4315d587de384fafa3ceb8f35892b` over 1,363 inputs during proof development. Node's Task 3 run passed 318 tests and the renderer's Task 5 run passed 454. The paired cases that failed on the original app now passed 22/22. The SQLite checkpoint test initially targeted the first unrelated turn. Its new positive control failed before correction. Targeting the actual source and dropping the trigger for the control proved that the guarded insert succeeds only without the fault. The two fork suites and sidecar passed 94 tests together.

Two unflagged `npm run tauri:dev` launches on arm64 used the normal app and macOS Accessibility actions scoped to its verified debug executable. No private probe. The first ordinary completed reply had no Fork. New chat opened empty. Adding the example offered Fork and selected the completed example. Fork selected an empty pending child. Distinct drafts survived switching. Enter did nothing and Send was disabled. Renaming, cancelling close with Cancel focused, confirming close, then creating two equally named siblings worked. During a normal sibling stream, the example lost Fork. Stop exposed Resume in the running tab and explicit Resume completed. A Vite renderer reload preserved the saved tabs, dropped the drafts and started nothing. Clearing the example left an empty ordinary tab. A pending child showed that its source was unavailable and remained blocked.

The app exposed the registration menu and switched between both locations in New Workspace. The PR and issue previews displayed their offline scope. README preview, clean Changes, Usage (600 input tokens), Workspace Metrics (150), General Settings and the Terminal panel opened. This was a control walkthrough, with registration persistence and workspace creation covered by their own packaged checks. A fresh second launch offered the example again with one empty ordinary tab. Closing the source left only detached history. Workspace clear from the child succeeded, both scopes then disabled and Send stayed blocked. Both launches exited 0. The second temporary root disappeared. A separate temporary directory from December 18 predates these launches and was left untouched.

Next run `node scripts/tauri-dev-shell-ordinary-fork-smoke.mjs` on the staged app and `node scripts/tauri-dev-shell-ordinary-fork-parity.mjs` on the finalized replay.

### Checkpoint 5 — Review finding and targeted correction

Interim source digest `ddf06376c4feb0ab37bd59e92963eaff43ea2b87208c5d81888ccc18d2def39f` over 1,364 files. Independent review48 rejected the first design implementation. Moving a cleared turn to an empty ordinary sibling on restart produced the same private witness. The separate test author reproduced equality before the fix. Extend the original three fields with `owner`, the lowercase SHA-256 of the attached context UUID encoded in UTF-8, or JSON null when detached. Compare with the owner fingerprint pinned at creation. The renderer receives neither value. Node reported 95 focused passes followed by 32/32 after the final type guard. Native regressions are in progress.

The private package reached the second child, then the driver's repeated poll incorrectly expected a still-empty draft after typing. Added a regression for that poll. The next private build refused a stale stage after the Node source changed. Neither attempt counts as a package pass. Next command after native owner validation is `npm run tauri:dev:stage`. Rebuild the package from the corrected inputs.

### Checkpoint 6 — Corrected stage and pure replay

The Rust regression `cleared_example_requires_original_owner_on_reopen` demonstrated that a missing owner had been accepted. After correction both focused native configurations passed 24 cases each. Full Rust passed 195 default and 206 with comparison. Formatting and strict Clippy passed. The corrected arm64 stage uses digest `e18417ee996c550bd2c4ff917a91baea9e837e3c37eb1e25b313dd41b60b9764`. Six fork test files passed 70 tests. Inventory, workflow and proof suites passed 54 in a separate run.

On 1,364 inputs `7c65c48682620e43f3882cb9c23a690590cff9f784a8070e4ada15af7fb44891` the locked Rust Anything replay reported fingerprint `59f936fe956a111d`, replay sources `75c4b34e36d663a8c0a29d349bd5c507ef03bdb0cdba1f667ff1da5ed1857d7a` and recording `db52ec0fdd32d9e03fa934c9fbf95cd03e32e18354f0deff540bc4fed23e601b`. 48 recorded, 200 fresh, 100 perturbed with seed 48, 20 independent and 24 malformed cases agreed. Admitting cleared sources, substituting the parent, copying history, consuming a seed, allowing the ninth tab and allowing child Send caused respectively 5, 1, 17, 16, 2 and 21 mismatches. Restoration passed. Runtime TypeScript is the reference. The replay extracts native eligibility and execution predicates and uses a verification-only Rust port for Node decisions. It supplies no SQLite or UI credit. Next monitor `node scripts/tauri-dev-shell-ordinary-fork-smoke.mjs` on the corrected stage.

## Checkpoint 7 — Independently reviewed packaged behavior

On the same 1,364 inputs `7c65c48682620e43f3882cb9c23a690590cff9f784a8070e4ada15af7fb44891`, review48 passed the ownership correction and independently checked replay source and lockfile identities. The native ledger pins the attached owner and requires null only on detachment. The private arm64 package passed 13 disposable launches with 75 WebView steps, 21 database inspections and eight barrier rechecks. Run log SHA-256 `030b06d70b691ccffcb8356fda5de52d0e58ceda9bcbfff35a87310189582cda`. No private scratch packages remained. The separate SQLite and smoke suites passed 40 tests.

| Private run | Evidence |
| --- | --- |
| Exercise | Ordinary completion, explicit addition, Fork, distinct drafts, rename, cancelled and confirmed close, siblings, renderer reload, clear, interruption and Resume |
| Replacement, detached and bounds | Fresh last tab, closed parent, detached clear, pending child isolation, six, seven and eight tab boundaries |
| Example and fork, four windows each | Before write and inside transaction returned the complete old state. After commit and after acknowledgement before readback returned one committed result. Each lost owner recovered once without replay. Copies of SQLite and WAL were inspected outside the live database. |
| Shutdown | Confirmed pending child and ordinary sibling remain separate through exit. No provider, seed claim or copied transcript. |

After correction I repeated both unflagged walkthroughs on the packaged proof's source, including the unrelated controls listed above. Both exited 0. I tracked both new temporary roots and verified their removal. The Tauri 47, 27, 30 and strict Tauri 33 replays all passed on the restored default stage. Regeneration still changed only inventory line 33. Inventory and workflow tests passed 28/28 again. Next monitor the complete Validation Gate from the plan, started at 13:39 MST with no gate exclusions and a default-stage restoration trap.

### Checkpoint 8 — Full gate, focused tests

At 13:44 MST the 1,364 files still measured `7c65c48682620e43f3882cb9c23a690590cff9f784a8070e4ada15af7fb44891`. Formatting, lint, both type checks, inventory and 348 Node, 454 renderer and 688 script tests passed. Both Rust configurations (195 and 206), rustfmt, strict Clippy and the four ordinary fork, clear, tabs and Resume replays passed. The next command under monitoring is `node scripts/tauri-dev-shell-offline-integrations-parity.mjs`. The gate is still running.

## Files and responsibilities

The experimental flag was on. TeamCreate was unavailable, so the lead ran parallel subagents in waves with separate implementation, test, review and verification roles. Locations below identify areas of responsibility in the working tree. The original HEAD predates many files.

| Owner | Created and modified paths |
| --- | --- |
| Lead and design48 | Pre-code decision and this report. Lead coordinated integration, walkthroughs, builds and gates. Updated `vitest.config.ts` 81–82, `scripts/tauri-route-inventory.mjs` 39 and its test 36–42, `reports/tauri-route-inventory.md` 33, `docs/tauri-route-parity.md` 17–152, chat `AGENTS.md` 28–69, spike `AGENTS.md` 34–42 and `README.md` 52–95. |
| node48 | In `src/main/tauri`, created `devShellOrdinaryFork.ts`. Extended `devShellChatStream.ts` 14–899, `devShellChatStreamStore.ts` 25–528 and `devShellSidecar.ts` around 2080–2145. |
| node_test48 | Created `devShellOrdinaryFork.test.ts` and `devShellOrdinaryForkSqlite.test.ts`. Extended `devShellSidecar.test.ts` 33–3640. |
| rust48 | In `spikes/tauri-dev-shell/src-tauri/src`, modified `ordinary_chat.rs` 14–1520, `broker.rs` 127–4885 including test constructors and `supervisor.rs` around 1501–1595. Inline native regressions. |
| ui48 | Created `src/renderer/ipc/ordinaryChatFork.ts`. Updated `src/renderer/features/chat/ChatPanel.tsx` around 35–2495, `useFixtureChatStream.ts` 12–565, `FixtureChatComposer.tsx` 19–73 and spike `src/transport.ts` 48–2737. |
| ui_test48 | Created `ChatPanel.ordinaryFork.test.tsx` and `ordinaryChatFork.test.ts` alongside the relevant components and IPC adapter. Extended spike `src/transport.test.ts` around 4550–4766. |
| replay48 and replay_test48 | Created `scripts/tauri-dev-shell-ordinary-fork-parity.mjs`, `spikes/tauri-dev-shell/ordinary-fork-rs/{Cargo.toml,Cargo.lock,build.rs,index.cjs,replay.ts,fixtures.mjs,src/lib.rs,src/port.rs}`. Separate author supplied `independent.mjs` in the crate and the runner's `.test.ts`. |
| smoke48 | Created `scripts/tauri-dev-shell-ordinary-fork-{smoke.mjs,smoke.test.ts,probe.cjs}` and `scripts/tauri-workflow/ordinary-fork.{js,rs}`. |
| review48 | Read-only technical review, initial rejection, then pass on the corrected owner check, proof inputs and package logic. |

### Checkpoint 9 — Fixture validation

At 13:54 MST the source digest is still `7c65c48682620e43f3882cb9c23a690590cff9f784a8070e4ada15af7fb44891`. Offline integrations through analytics and both Knowledge replays passed. Standalone chat history, editing, actions and streaming passed replay and smoke. Continuing the serial gate through `npm run tauri:dev:chat:resume:smoke` and the standalone fork-stream and Git suites.

### Checkpoint 10 — Repeated native evidence

At 14:13 MST the 1,364-file digest remained `7c65c48682620e43f3882cb9c23a690590cff9f784a8070e4ada15af7fb44891`. The serial gate passed all listed replay commands and fixture smoke through strict Git staging. The fresh fork package repeated all 75 proof steps. Ordinary clearing, tabs and Resume passed, as did the packaged Integrations and Environment checks. Next monitor `node scripts/tauri-dev-shell-offline-agents-smoke.mjs` and the remaining package and comparison runs.

## Checkpoint 11 — Final validation and comparison

The full Validation Gate in the plan ran in order under Bash with `set -e`, offline Cargo and no skip flags. Exit **0**. At 14:30 MST all 1,364 measured inputs matched `7c65c48682620e43f3882cb9c23a690590cff9f784a8070e4ada15af7fb44891`. Gate log SHA-256 `8b43aba2504e2726c495ec61e1d7357688b3e3aba8d67f901face9fb74b6c98b`. The stage restoration trap returned the default arm64 payload. Next run the focused fork tests separately for `/verify` and complete independent verification.

| Check | Outcome |
| --- | --- |
| Format, lint, TypeScript and Tauri typecheck | PASS |
| Rust default, comparison, formatting and Clippy | PASS, 195 and 206 tests |
| New and earlier Rust Anything suites, including strict Git | PASS without repinning any earlier proof |
| Packaged fixtures and ordinary workflows | PASS including workspace, project, Settings and Settings behavior. Separate fork proof required and repeated. |
| Repository gate | PASS, 4,804 tests passed in 399 files. Full discovery included the seven new replay tests and 19 package proof tests. Three existing skips cover one Windows-only PTY case and two opt-in Yarn reuse cases. Build, dispatch isolation and dependency dry run passed. |
| Advisory dependency audit | 53 findings, 30 moderate, 16 high and 7 critical. No dependency upgrade or audit suppression in this phase. |
| Tree and release boundary | PASS, clean whitespace check. No shared or preload edits, database migration, native capability changes or root `src-tauri`. No private driver or probe hooks found in the staged sidecar or normal Rust sources. |

Both arm64 runs reported offline overlap, cleanup, exit 0 and no failures. All 20 ordered Electron and Tauri outcomes matched the existing baseline. The only gap is `clean.toolbar` with Browser deferred. No comparison credit comes from adding a visible Fork button. Source, catalog, inventory and approved baseline identities match each report, with all archived baselines unchanged. The ignored local reports belong to this worktree.

| Mode | Matches / gaps / regressions | SHA-256 of report.json |
| --- | --- | --- |
| [Normal](../spikes/tauri-dev-shell/.smoke/workflows/run-f85a4156-9d96-43d2-b3b1-cb4292237305/report.json) | 19 / 1 / 0 | `c7ffa5a98862c2d0a6ef44b429addf27b9a4e1ceab7b1662db1fa7056b29450e` |
| [With Rust](../spikes/tauri-dev-shell/.smoke/workflows/run-bb29c21e-cfdc-4346-8953-902960b3b759/report.json) | 19 / 1 / 0 | `7c5205fcbc7d82e48c5b10710a79dabff2a7dc6762fff8aa3413a7480a0ad17d` |

## Rollback and heightened scrutiny

Review covers private renderer bindings, authenticated sidecar dispatch, broker and supervisor admission, retained SQLite state, original checkout verification and private native instrumentation. Discard the owned disposable launch. Restore only this phase's listed edits to the preflight Tauri 47 versions, leaving unrelated work and this evidence intact. Restage the default shell and rerun both comparisons and the two standalone fork fixtures. Confirm ordinary Fork and example addition are unavailable. No persisted production data or schema needs conversion.

## Verification and acceptance

The goal was to create a real, separate conversation from one deliberately added offline example without giving it execution authority. The ordinary source and child have independent draft storage, and the child starts empty with its retained seed unclaimed. All evidence is limited to the original disposable Development workspace on macOS arm64.

- [x] Tasks 1–2. The lead and design48 approved the bounded design before implementation. The independent regression cases failed first.
- [x] Tasks 3–5. Guarded SQLite writes, one-use reservations and renderer selection passed. The lead's separate post-gate run passed 44 tests in four files. These include `devShellOrdinaryFork.test.ts` (“creates the explicit offline example in a separate conversation after ordered reads”), `ChatPanel.ordinaryFork.test.tsx` (“offers Fork on the selected completed example after reload”) and the cleared-owner regression in `devShellOrdinaryForkSqlite.test.ts`.
- [x] Tasks 6–7. Pinned replay, independent vectors, deliberate faults, both native proof runs on corrected sources and the repeated unflagged walkthrough passed. No seed consumption, automatic execution, child transcript or transferable permission. Closing or clearing a parent cannot revive a seed.
- [x] Task 8 technical work. Route counts remain 64/214 commands, 7/24 events and 6/11 streams with 172 unavailable. All earlier comparison outcomes and baseline files are unchanged. The full gate and independent review passed.
- [x] Independent verifier verify48 recomputed the 1,364-file source identity, stage, report hashes and all ordered outcomes. It reran 356 focused tests in eight files, 24 native tests in each configuration, dispatch isolation and the actual pinned Rust Anything proof including all six negative controls. It inspected the two package logs, ordinary launch evidence and cleanup. The verifier did not launch a third package or re-run the entire serial gate. Technical verdict **PASS**.
- [x] On December 19, 2026, Sebastian Romero separately approved the Tauri 48 security boundary for disposable profiles only. Approval covers creating one explicit synthetic example and isolated, draft-only forks in the original launcher-owned Development workspace. Fork execution and seed consumption remain out of scope.

At closure, all 1,364 measured inputs matched the independently verified source digest. The scenario catalog, route inventory, native capabilities, native configuration and approved Tauri 44 baseline matched their recorded hashes. Both saved comparison reports matched their original hashes and all 20 ordered outcomes. Each retained 19 matches, one deferred Browser gap and zero regressions.

The technical checks exercise synthetic state and fault injection. They cannot establish safety for live profiles, real credentials or executing these pending children. Any future execution work must revalidate the original live, unreverted source separately. Browser remains deferred and production Tauri remains **NO-GO**.
