# Implementation report — Tauri 47 offline conversation history clearing and retention

[Implementation plan](../plans/tauri-47-offline-conversation-history-clearing-and-retention-plan.md)

## Scope and review status

Ordinary disposable Development only. Both scopes require explicit confirmation on a fresh idle read. Keep historical storage, tabs, drafts and quotas intact. Verify independently of the protected Send comparison. Browser remains deferred. Production Tauri remains **NO-GO**.

**Tauri 47 closed on December 19, 2026.** Implementation and independent technical verification passed. Sebastian Romero approved the security boundary for disposable profiles only. Reviewed source SHA-256 `156132263b9127f6ae37336dd2f4ede4db92b006d85d036ac8f8a37468f68172`.

## Orchestration and preflight

Parallel subagents in waves. TeamCreate was unavailable. The lead owns discovery, scope inventory, staging, documentation, integration and gates. The plan separates runtime authors, independent test authors, code review, verification and human approval.

The initial checkout on `codex/tauri-08-workspace-lifecycle` at `2c869481c8a94b62d67d76afd0d58deff752a92e` had 134 modified and 681 untracked paths including the plan. Preserve this work. Darwin 25.6.0 arm64, 159 GiB free, Node 22.23.4, rustc and Cargo 1.100.0. Cached Rust Anything 6.1.0 present. The default aarch64-apple-darwin stage used Node 22.12.0 ABI 127 and source digest `03beb66ff06a071d070b9b57b8846e2284447c27f8e1e93a0273674728484fb1`. The ordinary constructor, held Stop condition, Resume token and ordinary ticket instrumentation each matched once.

| Initial identity | SHA-256 |
| --- | --- |
| 1,320 files | `9c4e2ce0cbba63f7e3a44e0a7e4e30c163695d5dcd06e98df4581fcd6dad2101` |
| Ordered scenarios | `3fa050ff97b064e776e6c76ca6f4cf96794c560bb8f02b5fd02bdaaf934215c9` |
| Approved Tauri 44 baseline | `d2b1d1c6ebb0ea156448482fc6e9c2a31ac427cef8556cf30e67d3a5bd7af3ff` |
| Route inventory | `185e5ae1190b87625db9532e0d3a440910bb808d1242d2d9519311553af823e0` |
| Main capability | `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` |
| Native configuration | `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b` |

## Checkpoint 1 — Reference and failing regressions

The route inventory matched. Electron register tasks, the Tauri 27 service and the fixture panel passed 58 tests. Before runtime edits, independent author tests47 reproduced a missing service method, rejection of a valid reverted row on reopen and the missing context clear control. Registered both new script suites in Vitest.

Use one distinct private grant per eligible target from an ordered list and history read. Capture it at confirmation, spend the whole read on reservation and keep the native token out of Node. The private detached indicator reveals availability only. A context clear never reaches closed tabs. A workspace clear includes them. Preserve the single stream's complete verification prefix by blocking even an idle sibling clear during execution.

Next run `node scripts/vitest-electron.mjs run src/main/tauri/devShellOrdinaryClear.test.ts src/renderer/features/chat/ChatPanel.ordinaryClear.test.tsx` after integration.

## Checkpoint 2 — Native authorization and retained storage

The working digest at initial staging was `32df6a805fdd29054b2e2ff118b3598393fed71e4505306ed2f07400e24e37f6` over 1,324 files. The default stage digest was `f77a79c0ae9d88eaba70a301efb0cccb6ba7c272dbdff6edc6ee817f84dd4151`. The generated inventory changed only line 32 for the two existing clear commands. Its new digest is `046f44cdb124746cd4e1eb2008a0b172f763ce89c052ff8d8c8cf19321f3adeb`. All eight inventory tests passed and the totals remain 64/214 commands, 7/24 events and 6/11 streams with 172 routes unavailable.

Rust author rust47 reported 18 passing ordinary chat tests in each configuration, 189 default and 200 workflow tests plus fmt and Clippy. Node author node47 implemented the private detached flag, retained ledger and transaction. Independent tests47 initially took a status snapshot before the history read that acknowledges attention. Correcting that setup kept the clear isolated. The lead confirmed 77 Task 3 and 153 Task 4 tests, including 37 new clear tests across the two suites. Counts overlap. No new schema or storage reset.

Next check `node scripts/tauri-dev-shell-ordinary-tabs-parity.mjs` and `npm run tauri:dev:git-staging:parity`. Renderer, replay, packaged tests, review, walkthrough, full gate and independent verification remain open.

## Checkpoint 3 — Development walkthrough

At the end of this pass the in-progress digest was `836f45987c10b199f4c7de0538fd6cfecfae71696dd777a70e42ee022af421af` over 1,342 files. Both native filters passed 18 tests each on rerun. The Tauri 46 tab replay and strict Git staging replay passed with previous pins intact. The two original red suites passed 14 tests before expansion. ui47 reported the initial Task 5 group, lint and type checks green.

The lead launched unflagged `npm run tauri:dev` on arm64 and used macOS Accessibility restricted to that development executable and PID. The original Development tab showed both controls disabled on empty history. After an interruption in A and a Send in B, both controls stayed disabled when switching to A during B's stream. Both dialogs focused Cancel, Escape restored the opener, and A's Resume and draft survived. Confirming only A left its title and draft, removed its messages and Resume, and kept B's reply and distinct draft. A new interruption in A could be explicitly resumed to completion.

After closing populated C, workspace clear left both tabs and drafts and disabled both controls. After a new Send, a Vite document reload showed only that completed exchange. Closing the only populated tab left workspace clear usable until confirmed. Closing a populated final tab and clearing the detached history also succeeded. Saw the README entry, Changes, workspace metrics, terminal input, Usage with 600 input tokens, Settings, both location choices, each offline GitHub picker and the Add project menu. Quit returned exit 0. No credentials, live profiles or external services were used. Check a fresh launch separately.

Next run `node scripts/tauri-dev-shell-ordinary-clear-smoke.mjs` and the expanded tests. These observations are separate from the comparison and security approval.

## Checkpoint 4 — Review and regression correction

Independent review47 initially returned **FAIL**. Replacing a quoted UUID with JSON null on close freed 34 bytes per turn. The tests47 SQLite case `enforces the retained byte edge budget across clear, close and restart` proved a 971-quote prompt could fit after restart despite prior denial. node47 corrected admission and snapshot sizing for ordinary detached turns. Sizing uses a validated equal-width ID in memory only. It leaves the actual rows detached. The regression turned green. Tasks 3 and 4 passed 78 and 154 tests. Independent re-review passed 296 tests, format, lint and typecheck and found no further blocking issues.

Earlier development checks caught formatting of the private probe, an unused test variable and a test callback's return type. The focus test initially queried an inaccessible Resume button inside a modal. The corrected suite verifies blocked execution. The first private native exercise stalled when the second dialog reused the first dialog's selector. smoke47 corrected the poll and added a regression. All 15 phases then passed on the first stage, before the quota correction was restaged. Repeat against the final build.

replay47 reported Rust Anything 6.1.0 fingerprint `21da77af34faa892`, 40 recorded, 200 fresh, 100 perturbed and 24 independent matches, 24 malformed rejections, seed 47. Five deliberate changes were detected in scope (8), detached inclusion (4), stamp retention (9), Resume (10) and next index (35). Restored diff and gate passed. Six independent replay tests passed.

The corrected pass measured `156132263b9127f6ae37336dd2f4ede4db92b006d85d036ac8f8a37468f68172` across 1,342 files. The fast gate passed, including spike typecheck, inventory and the three plan groups (316, 436, 662). Both Cargo suites passed (189 and 200), as did Rustfmt and Clippy. Next complete the fresh unflagged launch and run the plan's Bash gate starting with `bash ci/harness-gates.sh format lint typecheck`.

## Checkpoint 5 — Corrected ordinary build

The corrected unflagged launch used arm64 stage digest `e7d455ca10a7769657b17f55e24dccec985f6a9fe3a2cf520e3f4c0a66862fd1` with the same 1,342 inputs. It started with a single Untitled tab, empty draft, empty transcript and both actions disabled. A new interrupted turn could be cleared. Closing the final populated tab after a second Send and Stop left context clear disabled and workspace clear enabled. After confirming, the workspace notice appeared and both controls were disabled. Exit 0, no matching debug app. The full serial Bash gate started at 12:14 local time. Next inspect `node scripts/tauri-dev-shell-ordinary-clear-parity.mjs` and the prior proof runs.

## Checkpoint 6 — Serial gate through Git

At 12:37 local the reviewed digest remained `156132263b9127f6ae37336dd2f4ede4db92b006d85d036ac8f8a37468f68172` and the corrected stage remained in place. The full gate repeated 316, 436 and 662 Vitest checks, both Cargo configurations, fmt and Clippy successfully. The new replay repeated the exact expected matches, zero differences and all five negative controls. All earlier parity checks through Git staging and the packaged fixtures through Git staging exited 0. The ordinary clearing package passed its exercise, reload, detached and bounds probes. Next check the fault windows and `node scripts/tauri-dev-shell-ordinary-tabs-smoke.mjs` without restarting the serial run.

## Checkpoint 7 — Packaged verification on the reviewed inputs

At 12:57 local the same 1,342 inputs measured `156132263b9127f6ae37336dd2f4ede4db92b006d85d036ac8f8a37468f68172`. The corrected macOS arm64 package completed all 15 phases. The separate tabs and Resume packages passed 13 and five crash windows respectively. The earlier Integrations, Environment, Agents, registration, project folder, ordinary chat, GitHub, dev shell, workspace, project and both Settings smokes all exited 0. Next check `npm run tauri:compare` and `npm run tauri:compare -- --with-rust` on the approved Tauri 44 baseline.

| Private arm64 exercise | Result on corrected build |
| --- | --- |
| Interleaved conversations | PASS. Actual confirmations and both cancellations, exact surviving sibling, two independent Resume inputs, rejection of spent authority and new messages after both clears. |
| Reload | PASS. Discarded an open confirmation and reloaded committed results without repeating the clear. |
| Detached only | PASS. Closing a populated tab left a workspace action available with no public transcript. |
| Eight tabs | PASS. Clear remained available at capacity. Closing afterward preserved historic records. |
| Context before, during and after commit | PASS. Death before update and inside the transaction preserved pre-state. Death after commit preserved exactly the selected clear. |
| Workspace before, during and after commit | PASS. Copied SQLite and WAL showed the corresponding complete pre-state or whole-workspace result. |
| Context and workspace after acknowledgement | PASS. A new generation recovered the committed result without a duplicate write. |
| Context and workspace during confirmation | PASS. A stale click could not consume the new generation's read. |
| Active shutdown | PASS. Process exit and private package cleanup completed. |

Each packaged phase uses a fresh disposable launch. Assertions observe actual control interactions, request counts and storage through private probes. The database suite separately checks a real checkpoint reference, quota exhaustion, malformed retained rows, lease replacement, transaction rollback and interruption isolation. Test-only tools remain outside ordinary resources.

## Files and responsibilities

| Owner | Implementation and tests |
| --- | --- |
| rust47 | Modified `spikes/tauri-dev-shell/src-tauri/src/{broker,supervisor,ordinary_chat}.rs` for typed envelope rejection, admission, original membership, private one-use grants, detached availability and exact recovery readback. Includes inline Rust tests. |
| node47 | Added `src/main/tauri/devShellOrdinaryClear.ts`. Updated `devShellChatStreamStore.ts`, `devShellChatStream.ts` and `devShellSidecar.ts` in that directory. SQLite owns the stamps. The read projection excludes cleared history before naming, Send and Resume. |
| ui47 | Added `src/renderer/ipc/ordinaryChatClear.ts`. Updated `spikes/tauri-dev-shell/src/transport.ts` and `src/renderer/features/chat/ChatPanel.tsx` for grant capture, confirmation, focus and verified readback. |
| tests47 | Added `devShellOrdinaryClear.test.ts`, `devShellOrdinaryClearSqlite.test.ts`, `ChatPanel.ordinaryClear.test.tsx`, `ordinaryChatClear.test.ts` and `scripts/tauri-dev-shell-ordinary-clear-parity.test.ts`. Extended `devShellSidecar.test.ts` and the spike's `transport.test.ts`. |
| replay47 | Added `spikes/tauri-dev-shell/ordinary-clear-rs/` and `scripts/tauri-dev-shell-ordinary-clear-parity.mjs`. This is an offline verification crate only. |
| smoke47 | Added `scripts/tauri-dev-shell-ordinary-clear-{smoke.mjs,smoke.test.ts,probe.cjs}` and `scripts/tauri-workflow/ordinary-clear.{js,rs}` for private WebView verification. |
| Lead | Updated `vitest.config.ts`, `scripts/tauri-route-inventory.mjs` and its test, `reports/tauri-route-inventory.md`, chat and spike `AGENTS.md`, the spike README and `docs/tauri-route-parity.md`. Added this report. |
| review47 | Reviewed IPC, transaction integrity, native authorization, retained sizes and private packaging. Confirmed the quota correction. |

## Rollback

Stop the owned launch, discard the disposable copy and restore only the listed Tauri 47 changes against the preflight files. Preserve unrelated work and this evidence. Restage the default build. Verify ordinary clears are denied, tabs and Resume remain functional, the Tauri 27 fixture clears and both comparisons retain their approved results. No database migration or production conversion is involved.

## Verification and acceptance

The full plan gate exited **0** on the same 1,342 measured files. SHA-256 `156132263b9127f6ae37336dd2f4ede4db92b006d85d036ac8f8a37468f68172`. Both comparison reports have this digest, the reviewed HEAD, the original scenario catalog and baseline digests, and the corrected inventory digest. Ordered IDs and both outcomes match every original expectation. Both runs report arm64, overlapping desktop sessions, offline operation and successful cleanup. No candidate was generated. Neither the comparison rubric nor its protected grants changed.

| Mode | Result | Local report and JSON SHA-256 |
| --- | --- | --- |
| Normal | 19 equivalent, one known `clean.toolbar` gap, zero regressions | [Report](../spikes/tauri-dev-shell/.smoke/workflows/run-27f71918-6527-44b6-9bfb-e5f6e60105f9/report.md) · `565a3cea0aeb8f4d7128b65ef900e0bf90ee583e7c105d580f8b586146b8fb6f` |
| With Rust | Same results. Git matched 44 recordings and 58 Git cases, fingerprint `fb4ef27b347c2da2` | [Report](../spikes/tauri-dev-shell/.smoke/workflows/run-a32688ce-3f5a-4622-87a5-dcc0d76b5df7/report.md) · `4bae9980f080014f1c2184735b7caeaf8d41eaee8fdab7c6baf433ab96539e9d` |

The reports are local, ignored files. Neither supplies credit for clearing. Direct evidence appears in the walkthrough and packaged results above.

| Gate | Result |
| --- | --- |
| Formatting, lint, TypeScript, spike typecheck, inventory | PASS |
| Focused Node, renderer, scripts, Rust and replay checks | PASS on corrected inputs. Counts above overlap the full suite. |
| `bash ci/harness-gates.sh` | PASS. 393 suites passed, one skipped. 4,728 tests passed and three skipped (one Windows PTY check and two opt-in Yarn project checks). Both new script suites ran in this gate. Electron build, dispatch isolation and dependency dry run passed. |
| Dependency audit | Advisory only. npm reported 53 findings, 30 moderate, 16 high and 7 critical. No dependency changes in this phase. |
| Frozen inputs, stage restoration and diff | PASS. Original baseline, all archives, capabilities, configuration, shared contracts, preload and schema unchanged. Default stage restored. No private proof markers found in staged main. No production root `src-tauri`. |
| Isolated regression after the gate | PASS. `node scripts/vitest-electron.mjs run src/main/tauri/devShellOrdinaryClearSqlite.test.ts -t 'retained byte edge'` ran the previously failing boundary case successfully. |

### Heightened scrutiny and limitations

The reviewed paths include the renderer IPC adapter, native broker and supervisor, guarded SQLite writes, checkout and lease revalidation, and temporary package instrumentation. The frozen public command payloads and error boundary remain intact. The sidecar alone owns SQLite. There is no new preload API, dependency, process privilege, provider connection or schema change.

A limitation is that an idle sibling cannot be cleared while another tab streams. This is stricter than Electron's per-context check because the ordinary stream verifies the whole workspace prefix. A new confirmation is required once it settles. Retention is intentional. Hidden messages remain in the disposable database until exit and cannot be recovered through the chat UI. Drafts are memory-only. The private packaged probes depend on source anchors and must fail closed if those anchors move. The ordinary walkthrough used programmatic macOS Accessibility actions. It did not provide human security approval.

- [x] Tasks 1–5. Both confirmed scopes, busy exclusion, history projection, independent tabs, retained records, single-use authorization and restart behavior verified.
- [x] Tasks 6–7. New and earlier replays, negative controls, mock, SQLite, packaged and ordinary results recorded separately.
- [x] Task 8 engineering checks. Documentation, inventory, both comparison modes and full validation passed.
- [x] Independent technical verification by verify47. Recomputed the source, frozen identities and comparison results. Reviewed the 15 native phases, walkthrough and cleanup. Independently reran the fast gate, 296 focused tests, isolated quota regression, 18 native workflow tests and the Rust Anything proof. All passed. The independent check used the recorded native run and did not repeat the desktop launches.
- [x] On December 19, 2026, Sebastian Romero approved the Tauri 47 security boundary for disposable profiles only. This approval covers offline conversation and workspace history clearing and retention in the original launcher-owned Development workspace.

At closure, all 1,342 measured inputs matched the independently verified source digest. The catalog, route inventory, native capability set, native configuration and approved Tauri 44 baseline matched the recorded hashes. Both saved comparison reports matched their original hashes and all 20 ordered outcomes, with 19 matches, one known Browser gap and zero regressions.

**Technical verdict — VERIFIED.** Tauri 41 Browser stays deferred. Production Tauri remains **NO-GO**.
