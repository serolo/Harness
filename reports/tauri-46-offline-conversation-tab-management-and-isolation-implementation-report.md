# Implementation report — Tauri 46 Offline Conversation Tab Management and Isolation

[Implementation plan](../plans/tauri-46-offline-conversation-tab-management-and-isolation-plan.md)

**Tauri 46 is complete.** Independent technical verification passed. Sebastian Romero approved the security boundary for disposable profiles only. Browser remains deferred. Production Tauri remains **NO-GO**.

## Orchestration and scope

Parallel subagents with separate authors for runtime and tests. The experimental team flag was enabled but TeamCreate was unavailable. The lead coordinates the private interface, discovery, inventory, documentation and serial checks. Heightened scrutiny covers the renderer bridge, native read authorization, SQLite ownership and private packaging. The scope excludes real providers, credentials, external services, other projects, live profiles and production packaging.

## Task 1 — Starting point and regression

The arm64 Mac ran Darwin 25.6.0 with 160 GiB available, Node 22.23.4 and rustc 1.100.0. The staged default manifest identified aarch64-apple-darwin Node 22.12.0 ABI 127 and source digest `b6b9c80bc9dcccbd1250d06367ef1a6d15079f1b5d819eccfab0fe6a8aab5d19`. Branch `codex/tauri-08-workspace-lifecycle` at `2c869481c8a94b62d67d76afd0d58deff752a92e` had 134 modified and 656 untracked files including this phase's plan before implementation. Existing work remains in place.

| Preflight input | SHA-256 |
| --- | --- |
| 1,297 measured inputs | `2dfff3cf9974cfdb9572f64f2b7bacc0a280b6476abcaeedd4e8decc15c90d07` |
| Catalog | `3fa050ff97b064e776e6c76ca6f4cf96794c560bb8f02b5fd02bdaaf934215c9` |
| Approved Tauri 44 baseline | `d2b1d1c6ebb0ea156448482fc6e9c2a31ac427cef8556cf30e67d3a5bd7af3ff` |
| Inventory | `d5a8c30a648cacb377a8e1f1530f46b2f8ada26af9860c5df05631aa44f9f2a8` |
| Main capability | `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` |
| Native configuration | `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b` |

The initial inventory check passed. Before runtime edits, independent author tests46 ran `node scripts/vitest-electron.mjs run src/main/tauri/devShellOrdinaryTabs.test.ts src/renderer/features/chat/ChatPanel.ordinaryTabs.test.tsx`. The stream service had no edit function and the renderer rejected the two-tab result. The first expected tab was missing.

## Interface agreement

Use the existing command envelopes. The ordinary edit binding belongs to one successful ordered list and history. Each eligible interrupted tab gets its own Resume binding. A successful reservation consumes the read for all tabs. Only validated public payloads reach the sidecar, which owns all SQLite operations. A confirmed close must observe durable finalization before detaching history. Selection alone starts no work.

## Checkpoint 1

Next rerun the two regression suites against the integrated runtime. Validation and security review remain pending.

## Checkpoint 2 — Integrated implementation and focused tests

The independent regressions now pass. The lead reran the exact Task 2 commands (13 Rust and 211 transport and IPC tests), Task 3 (107 Node and repository tests), Task 4 (81 Node and 36 native chat tests) and Task 5 (405 renderer and transport tests). Counts overlap. Spike type checking passed. The tab tests use an ordinary bound edit, exercise duplicate names and drafts, confirm final replacement and refuse detachment on an interrupt acknowledgement alone. The regenerated inventory differs by one description for three commands. Eight inventory tests and the inventory check passed.

Default staging produced arm64 Node 22.12.0 ABI 127. The previous ordinary Resume, ordinary chat, Tauri 26 editing and strict Tauri 33 Git staging parity runs exited successfully. The first new Rust Anything run matched all 37 recordings but found two held-out mismatches. No previous pin was changed. Next verify the corrections with `node scripts/tauri-dev-shell-ordinary-tabs-parity.mjs`, complete `node scripts/tauri-dev-shell-ordinary-tabs-smoke.mjs` and check the ordinary window. Full gate, independent review, verification and human security approval remain open.

## Checkpoint 3 — First packaged run and independent review

The first integrated build passed the three Vitest groups (249, 410 and 637), Rustfmt, 184 default and 195 workflow Rust tests, and strict Clippy. Prettier initially flagged a transport test. Formatting it cleared the fast gate including lint and type checking. These counts predate the added process-loss regression.

The first packaged run passed 17 private phases including 12 crash points. Independent source reviewer review46 identified an uncovered ordering. A sidecar that dies after delivering stream end but before list readback could let a replacement fulfill a prior close. The first-pass security verdict was FAIL. Independent renderer and transport regressions failed twice with the same-generation control passing. The Rust regression also failed before the correction. The new continuity identifier carries no authority. It must agree between the original history and committed readback before a pending close can obtain a fresh action. Verification must include the additional post-frame window.

The pinned Rust Anything runner now matches the 37 recordings, 200 fresh, 100 perturbed and 24 independently specified cases. The replay normalizes nonnegative integral numeric encodings such as 3.0 at the JavaScript serialization boundary. It refused 16 malformed samples. Five deliberate faults were detected in neighbor selection, manual titles, replacement, orphan visibility and Resume selection. Six independent adapter tests passed. The existing Unicode title safeguard and all earlier pins are unchanged.

Next run `node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel.ordinaryTabs.test.tsx spikes/tauri-dev-shell/src/transport.test.ts` followed by the ordinary walkthrough and serial gate.

## Checkpoint 4 — Re-review and ordinary walkthrough

Technical reviewer review46 cleared the post-frame defect after the scope check and reviewed the updated smoke and replay. This is source review only. The lead reran five suites with 248 passing tests, covering the bridge, ordinary panel, SQLite, replay controls and private proof controls. The corrected source measurement is 1,320 inputs at `9c4e2ce0cbba63f7e3a44e0a7e4e30c163695d5dcd06e98df4581fcd6dad2101`, unchanged catalog.

Used two unflagged `npm run tauri:dev` launches on arm64. A temporary Accessibility driver required the exact local debug executable and PID and sent keyboard input to that process only. The first development window received the renderer correction through Vite before the main exercise. Both sessions closed normally with exit 0.

- In Development, created additional tabs, selected two identically named tabs, typed different drafts and renamed tabs. The first message titled the original conversation. Switching to the second showed its draft and the wait message during the original reply. The committed answer stayed in the first tab. Stop in the original showed the interruption on that tab. Sent from the second, returned to the first and explicitly resumed. The partial turn stayed in the transcript, the new reply completed and the unsent draft remained.
- Canceled a close while a third reply was running. Stop remained available. Confirmed another close of that running tab and observed the preceding conversation. A Vite document reload restored both remaining titles and committed answers without a draft or another execution. Closing a middle tab selected its empty successor, closing the end selected its predecessor and closing the last created an empty Untitled replacement. A new message in the replacement survived a second reload without any older tab history.
- Canceled a queued close of the idle sibling during another reply. Both tabs remained after the reply completed. Also left a confirmation open through natural completion and then confirmed successfully. Relaunch showed one empty Untitled conversation. Confirmed the idle sibling close without canceling in the second launch. The running tab finished with the full answer and became the only remaining conversation.
- Checked the Add project menu, both workspace location options, branch list, synthetic PR and issue results, Files README, clean Changes view, terminal, Workspace Metrics, Usage and Settings. Kept registration and workspace mutations to their dedicated proofs. Browser remained deferred.

Next command on these inputs is `node scripts/tauri-dev-shell-ordinary-tabs-smoke.mjs` with the additional generation-loss case, then the full plan gate.

## Checkpoint 5 — Corrected private package

The integrated packaged arm64 rerun exited 0. Eighteen phases covered 13 crash windows, including post-frame loss. The actual post-frame fault and recovery observations both returned 1. The private runner accepted only unverified comparison results. No workflow credit was awarded for this harness. The independent verifier reproduced the measured input and catalog hashes, the replay, the 285 focused Vitest tests, 37 Rust chat tests and 14 ordinary chat tests with workflow comparison enabled.

The full serial validation block is running on the same source measurement. On any interruption, check the owner and recorded results before resuming. Restore default staging with `npm run tauri:dev:stage` on exit.

## Files and responsibilities

| Task and author | Changes |
| --- | --- |
| 2 and 4 · rust46 | Modified `spikes/tauri-dev-shell/src-tauri/src/{broker,supervisor,ordinary_chat,chat_stream,chat_edit}.rs`. Issue, consume and retire one scoped read. Validate membership transitions, title and transcript fingerprints across restarts, including gaps after close. |
| 3 and 4 · node46 | Created `src/main/tauri/devShellChatEditPolicy.ts` and `devShellOrdinaryTabs.ts`. Modified `devShell{Chat,ChatStream,ChatStreamStore,OrdinaryChat,Sidecar}.ts` there. One guarded writer serializes admission, title updates, edit transactions and terminal reconciliation. |
| 2 and 5 · ui46 | Added `src/renderer/ipc/ordinaryChatTabs.ts`. Modified `ordinaryChatResume.ts`, `spikes/tauri-dev-shell/src/transport.ts` and `src/renderer/features/chat/{ChatPanel.tsx,FixtureChatComposer.tsx,useFixtureChatStream.ts}`. Bind actions to exact objects. Preserve the owner on tab changes. |
| 1–6 · tests46 | Added `devShellOrdinaryTabs.test.ts`, `devShellOrdinaryTabsSqlite.test.ts`, `ChatPanel.ordinaryTabs.test.tsx`, `ordinaryChatTabs.test.ts` and `scripts/tauri-dev-shell-ordinary-tabs-parity.test.ts`. Extended `devShellSidecar.test.ts` and spike `transport.test.ts`. |
| 6 · replay46 | Added `spikes/tauri-dev-shell/ordinary-tabs-rs/` and `scripts/tauri-dev-shell-ordinary-tabs-parity.mjs`. Verification-only Rust ports use exact extracts of the live predicates. |
| 7 · smoke46 | Added `scripts/tauri-dev-shell-ordinary-tabs-{smoke.mjs,smoke.test.ts,probe.cjs}` and `scripts/tauri-workflow/ordinary-tabs.{js,rs}`. Controlled packaged checks and disposable SQLite inspection run separately from the scoring rubric. |
| 8 · lead | Updated `vitest.config.ts`, `scripts/tauri-route-inventory.{mjs,test.ts}`, generated `reports/tauri-route-inventory.md`, chat and spike AGENTS, spike README and `docs/tauri-route-parity.md`. Added this report. |

## Checkpoint 6 — Validation Gate

On the corrected inputs, format, lint, repository and spike types, inventory, three focused groups (249, 413 and 638 tests), Rustfmt, both native suites (185 and 196) and strict Clippy passed. The inventory digest is now `185e5ae1190b87625db9532e0d3a440910bb808d1242d2d9519311553af823e0`. Admission remains 64 of 214 commands, 7 of 24 events and 6 of 11 streams. The new replay and the prior Resume replay passed again.

## Checkpoint 7 — Prior-proof regression coverage

The serial pass cleared the prior offline Settings, registration, location, ordinary chat, picker, analytics and both Knowledge replays. It then cleared the parity and native smoke pairs for chat, tab editing, conversation actions, streaming, Resume, fork execution, diff, Git workbench and strict Git staging. The full gate repeated the updated packaged tab proof successfully with 13 crash windows. The next section starts at `node scripts/tauri-dev-shell-ordinary-resume-smoke.mjs`. The serial process continues through ordinary smokes, the original comparisons and the full repository gate.

## Final validation and /verify evidence

The goal is one to eight isolated manual conversations in the original disposable Development workspace. The four stages of evidence are independent mocks and SQLite integration, direct packaged WebView checks, ordinary development use and unchanged workflow regression checks.

| Gate | Result |
| --- | --- |
| Runtime and static checks | Passed the final TypeScript, renderer, Rust and Clippy groups above. The new tests include `uses the bound New action, selects the replacement and keeps the composer` and `does not carry confirmed active close across scope changes`. |
| Native regression | Passed the remaining Resume, Integrations, Environment, Agents, registration, project-folder, ordinary chat and GitHub packages. Default, workspace, project and both Settings smokes passed. |
| Comparisons | Both commands exited 0. The standard and Rust-assisted comparisons retained all 20 ordered observations. |
| Repository | First `bash ci/harness-gates.sh` saw two callbacks instead of one in the existing Settings file watcher debounce test. No watcher or test timing changes. Its three cases passed alone. A full rerun exited 0 with 4,643 passed, 3 skipped, 387 suites passed and 1 skipped. Formatting, lint, types, Electron build, dispatch isolation and dependency dry run passed. |
| Advisory | npm audit reported 53 findings, including 30 moderate, 16 high and 7 critical. This check is advisory in the repository gate. No dependency upgrades or automatic fixes were applied. |
| Integrity | The default arm64 stage was restored. The same 1,320 measured inputs, catalog, baseline and all archives, native configuration and capability digests were checked again. The final diff check passed. No root `src-tauri`. |

The initial serial invocation stopped at the watcher failure after all native and comparison steps. The rerun covered the failing suite and full repository gate. The remaining integrity checks ran separately on the same inputs. No measured source changed during those checks.

### Comparison reports

Both report files identify Apple silicon, offline execution, actual overlap and cleanup. Compared each ordered ID and both application outcomes to Tauri 44. Each comparison has 19 matches and one known gap, `clean.toolbar` (Electron browser and terminal, Tauri terminal only). No regressions or candidates. The `clean.chat` result remains `completed-reloaded`. Only the dedicated tab and storage evidence verifies tab behavior.

| Mode and run | JSON SHA-256 | Markdown SHA-256 |
| --- | --- | --- |
| normal `run-ec652255-387b-40aa-8e53-293c7600abfa` | `05468c1722897c0caed5f51510c86db1a1626e49f405cd15f0f7f7d5c26c5eda` | `f4c11f09075b1a334b6b4ea29e2d2f8dc9b812662223ddc0a2203bb6a562ec42` |
| with-rust `run-3977d9e7-d278-49ac-8bc1-33d5785b6431` | `fa05a0970eb8c53b4512e7f034494f595bf7c691a2c832028c1136aa76519627` | `46241593b880d6f01a5854072f8c53d0de735ea8ea84453c89a67f5ff9f95c25` |

### Security scope and limitations

The renderer has no direct process or database access. The public typed contracts, preload, Electron execution, SQLite schema, sandbox and capability set are unchanged. Closed histories remain in the disposable ledger and continue to consume capacity. The private transport admits one bound action per read. The continuity marker can compare two reads but grants no action. Each manual tab uses a null session. Neither tab selection nor recovery starts execution.

New and rename wait for an idle workspace. Drafts survive tab switches in memory and are intentionally lost on reload. The first-title logic retains the Tauri 38 safeguard against splitting a UTF-16 surrogate pair. The post-frame crash is a critical ordering to keep covered whenever the supervisor or stream completion path changes. Real providers, multiple concurrent ordinary streams, forks, clearing, other workspaces and imported writes remain excluded. The native proofs are specific to disposable arm64 development sessions.

### Rollback

Stop the owned session. Restore only the listed Tauri 46 edits and the earlier inventory scope from the preflight tree, preserving unrelated work. Restore ordinary staging. Recheck single-tab Send and explicit Resume, denial of ordinary edits, the separate Tauri 26 fixture and both Tauri 44 comparisons. No schema conversion or baseline restoration is needed.

## Independent technical verification — PASS

Verifier `verify46` independently reproduced the measured source, focused tests, static checks and Rust Anything run. The verifier inspected both complete native tab runs, the serial gate, the successful repository rerun and both workflow reports. Each native run contained all 18 phases and 13 matching crash and recovery pairs. The verifier independently matched all ordered IDs and both outcomes for all 20 rows in each report. Strict Git verification matched 44 cases and checked 58 Git cases. The verifier relied on recorded packaged evidence and the ordinary walkthrough for native behavior. No further blocking defect was identified.

## Acceptance and review status

- [x] Manual creation, selection, naming, confirmed close and atomic replacement in ordinary Development.
- [x] Per-tab history, drafts across switches, explicit null-session Resume and recovery without automatic starts.
- [x] One stream per workspace, confirmed terminal state before detachment and isolated retained history.
- [x] Negative cases, disposable SQLite, packaged crash recovery, ordinary walkthrough and deterministic cleanup.
- [x] New and previous parity proofs, strict Git checks, Electron and native boundaries preserved.
- [x] Tauri 44 unchanged in both comparisons, 19 matches, one deferred Browser gap and zero regressions.
- [x] Blocking gates, /verify evidence, independent technical review and verification.
- [x] On December 19, 2026, Sebastian Romero approved the Tauri 46 security boundary for disposable profiles only. Approval covers offline conversation tab management and isolation in the original launcher-owned Development workspace.

At closure, all 1,320 measured inputs matched the independently verified source digest `9c4e2ce0cbba63f7e3a44e0a7e4e30c163695d5dcd06e98df4581fcd6dad2101`. The catalog, route inventory, native capabilities, configuration and approved Tauri 44 baseline were unchanged from verification. Both saved comparison reports matched all 20 approved outcomes, with 19 matches, one known Browser gap and zero regressions.

Tauri 41 Browser stays deferred. Production Tauri remains **NO-GO**.
