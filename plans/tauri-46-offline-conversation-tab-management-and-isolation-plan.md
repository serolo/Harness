# Plan — Tauri 46 — Offline Conversation Tab Management and Isolation

## Ticket / Feature

Bring manual conversation tabs into unflagged `npm run tauri:dev` for the original launcher-owned disposable Development workspace. Keep **Offline simulated chat**, one active synthetic reply per workspace, explicit null sessions and the existing Harness renderer.

**Planning only.** Implementation, independent technical verification and a new named human security approval are pending. Tauri 41 Browser stays deferred, including Claude in Chrome. Production Tauri remains **NO-GO**. No production root `src-tauri`.

### Scope and decisions

| User action | Required ordinary behavior |
| --- | --- |
| Open or return | Bootstrap one Untitled tab only if empty. List by persisted position. Restore a remembered live ID, otherwise use the first tab. A fresh document may select the first. No write from a stale view. |
| New | Append and select a fresh unseeded manual tab. At eight live tabs disable New and reject a ninth in Rust and Node. Empty tabs and duplicate titles are valid. |
| Rename | Preserve the ID, position, selection, sibling drafts and all turns. Trim labels. Blank inline edits become Untitled. Direct blank rename is invalid. Cancel discards the edit. |
| First Send | Only name the target if its saved label is Untitled and it has no prior turn. Respect a manual title. Persist the title with the first user event. Never derive a reply from a label. |
| Switch while streaming | Select locally. Keep the job and preview attached to the original ID. Allow composing a different draft. Block all second starts, including Enter and Resume, without queuing. Switching back shows the live prefix or the committed result. |
| Stop, Force, Resume | Act only on the targeted job. Show each tab's own interruption indicator. Resume only its latest eligible interruption. A new turn in another tab leaves it eligible. |
| Close | Confirm in the app with Cancel focused. Explain draft loss and interruption when relevant. Preserve selection when closing an inactive tab. For the selected tab prefer its successor, then predecessor. Closing the last creates one fresh empty replacement atomically. |
| Reload, restart, quit | Restore committed tabs and history within this launch. Reconcile abandoned streams before traffic. Drafts are memory-only across tab switches. A new launch starts clean. Never auto-send, resume, retry a write or continue a pending close after recovery. |

**Boundaries.** The only expanded command scopes are `chat:contexts:create`, `chat:contexts:rename` and `chat:contexts:close`. Reuse `chat:contexts:list`, `chat:history`, `turn:start`, `turn:interruptContext`, `turn:forceInterruptContext` and `workspace:status`. Preserve original request and response types. Use a private ordinary transport extension for read ownership. No new public routes, native permissions, fixture flags or schema changes. Node keeps sole SQLite ownership, checks out no new repository and runs only the deterministic synthetic reply.

Keep all standalone fixtures separate, including edit-only, saved-session Resume and concurrent fork execution. No new chat access on registered projects, new workspaces, replacement checkouts, imported or live profiles. Exclude forks, clearing, task tabs, concurrent ordinary execution, attachments, slash expansion, tools, browser control, real providers, credentials, external network, imported mutations, signing, publishing and cutover. Preserve project registration, workspace lifecycle, Files, Changes, Usage, Metrics, GitHub pickers, Settings and terminal.

## Affected Files

Paths use `N` for `src/main/tauri`, `F` for `src/renderer/features/chat`, `S` for `spikes/tauri-dev-shell`, `R` for `spikes/tauri-dev-shell/src-tauri/src` and `W` for `scripts/tauri-workflow`. Lines refer to the planning tree.

### Read before implementing

Read root AGENTS, `.claude/rules/{security,architecture,conventions}.md` (this checkout has no `.Codex/rules`), `F/AGENTS.md:3–12,35–57,70–83`, `S/AGENTS.md:21–43,94–112,132–148`, `plans/tauri-migration-plan.md:249–262`, `docs/tauri-route-parity.md:14–57,86–92,117–142`, `docs/tauri-workflow-comparison.md` and the completed evidence.

- [Tauri 25 implementation report — offline chat history and conversation tabs](../reports/tauri-25-offline-chat-history-and-conversation-tabs-implementation-report.md)
- [Tauri 26 implementation report — offline conversation tab management](../reports/tauri-26-offline-conversation-tab-management-implementation-report.md)
- [Tauri 27 implementation report — offline conversation forking and history clearing](../reports/tauri-27-offline-conversation-forking-and-history-clearing-implementation-report.md)
- [Implementation report — Tauri 28 offline message streaming and cancellation](../reports/tauri-28-offline-message-streaming-and-cancellation-implementation-report.md)
- [Implementation report — Tauri 29 offline conversation Resume and session recovery](../reports/tauri-29-offline-conversation-resume-and-session-recovery-implementation-report.md)
- [Implementation report — Tauri 30 offline forked conversation execution and session isolation](../reports/tauri-30-offline-forked-conversation-execution-and-session-isolation-implementation-report.md)
- [Tauri 34 implementation report](../reports/tauri-34-automated-electron-versus-tauri-workflow-comparison-and-regression-reporting-implementation-report.md)
- [Implementation report — Tauri 38 Offline Chat Composer and Message Streaming Parity](../reports/tauri-38-offline-chat-composer-and-message-streaming-parity-implementation-report.md)
- [Tauri 44 implementation report — Offline Integrations Settings parity](../reports/tauri-44-offline-integrations-settings-parity-implementation-report.md)
- [Tauri 45 — approved explicit Resume and recovery](../reports/tauri-45-offline-conversation-resume-and-interruption-recovery-implementation-report.md)

Tauri 25–26 supply list, selection and manual edits. Tauri 27 and 30 define separate destructive and fork permissions that must stay unavailable. Tauri 28–29 supply streaming and recovery. Tauri 34 defines comparisons, 38 supplies ordinary Send, 44 the immutable comparison baseline and 45 the reviewed single-tab starting point.

- `src/main/ipc/register.ts:2816–2843,2873–2897`, `src/main/db/repos/chatContexts.ts:59–142,192–217` and its tests define create, trim, force-before-close, detachment and position assignment. `src/main/db/repos/turns.ts:85–111`, `src/main/index.ts:402` and `N/devShellOrdinaryChat.ts:48–98` define recovery. Keep repository contracts intact.
- `src/shared/ipc.ts:274–304,838–845,1208–1212,1270–1304`, `src/preload/index.ts:1–49,75–91` and `src/renderer/ipc/index.ts:104–120` are immutable references. Preserve the typed AppError boundary, sandbox, context isolation and disabled Node integration. No raw IPC, Node globals or process handles in UI.
- `F/chatTabSelection.ts:1–34`, `F/ChatPanel.tsx:180–188,729–760,1270–1349,1538–1558`, `F/ChatPanel.fixtureEdit.test.tsx` and `F/ChatPanel.ordinaryResume.test.tsx` define presentation, fallback, first title and draft semantics. Reuse helpers unchanged.
- `N/devShellChat.ts:80–160,222–281,612–680`, `N/devShellChatEdit.test.ts`, `N/devShellChatForkStore.ts:96–119`, `N/devShellWorkspaceReview.ts:331–354`, `N/devShellOrdinaryResume.ts:1–37`, `N/devShellChatResume.ts:20–65`, `N/devShellOrdinaryResumeSqlite.test.ts` and `N/devShellOrdinaryResume.test.ts:244` are the editing, guard, bounded context and capacity references.
- `R/chat_edit.rs:15–65` accepts more than Development. Narrow the existing validator. Do not borrow its seeded state. `R/workflow_comparison.js:1626–1661` and `R/workflow_comparison.rs:434–503` require the genuine initial single tab with one title button, followed by the original one-turn readback. Keep both probes unchanged.
- `scripts/tauri-dev-shell-{chat-edit,ordinary-chat,ordinary-resume,git-staging}-parity.mjs`, especially ordinary-chat lines 315–380, ordinary-resume lines 39–97 and git-staging lines 116–143, pin prior code. Keep `chatTabSelection.ts`, both title extracts, `ordinary_resume_source`, `chat.rs::uuid`, `devShellOrdinaryResume.ts`, the stream reducer, projection, recovery helpers, old replay crates and common `src/renderer/ipc/{index,transport}.ts` byte-stable. Leave earlier runners, pins and lockfiles unchanged.
- `scripts/tauri-dev-shell-offline-github-smoke.mjs:206–301`, `scripts/tauri-dev-shell-ordinary-chat-smoke.mjs:158–183`, `scripts/tauri-dev-shell-ordinary-resume-smoke.mjs:183–209,288–335`, its SQLite probe and `W/ordinary-resume.{js,rs}` are the private-package pattern. Preserve their unique constructor, hold-Stop and broker `request.resume_source.as_deref(),` anchors.

### Modify

- `N/devShellChatStreamStore.ts:43–56,58–159,180–328` for ordinary-only raw validation and visible projection. `N/devShellChatStream.ts:196–284,415–434,443–590,631–716,780–829` for serialized edits, per-tab selection, title and job ownership. `N/devShellSidecar.ts:917–958,1568–1590,1854–1875,2077–2120,2414–2471` for scoped dispatch and immediate retirement. Share the pure parser from `N/devShellChat.ts:80–160` by extraction into a dependency-free module to avoid a stream import cycle. Keep its standalone behavior unchanged.
- `R/ordinary_chat.rs:19–66,70–224,306–355`, `R/chat_stream.rs:237–335`, `R/broker.rs:110–171,279–297,1153–1190` and `R/supervisor.rs:506–549,1501–1599,2476–2510,2581–2725` for membership, read consumption, scoped edits, status and stream exclusion. Add inline Rust tests.
- `S/src/transport.ts:665–725,1533–1658,2102–2168,2201–2262,2379` and `src/renderer/ipc/ordinaryChatResume.ts:1–19` for typed context-specific read bindings. Extend `S/src/transport.test.ts:2741–2784,4066–4188` with positive bound calls and rejection cases. Preserve generic unbound denials.
- `F/ChatPanel.tsx:584–660,707–867,1191–1396,1491–1521,1792–1958,2082–2149`, `F/useFixtureChatStream.ts:34–96,114–194,226–287,358–491` and `F/FixtureChatComposer.tsx:12–41,69–102` for real tab controls, workspace-wide busy state, local switching, close sequencing, isolated draft and confirmation state.
- `scripts/tauri-route-inventory.mjs:34–36`, `scripts/tauri-route-inventory.test.ts:28–46` and generated `reports/tauri-route-inventory.md` for the corrected three-route scope. `vitest.config.ts:71–79` for script test discovery. `F/AGENTS.md:3–12`, `S/AGENTS.md:27–43`, `S/README.md:19–49` and `docs/tauri-route-parity.md:86–92,122–138` for mode restrictions, walkthrough and rollback.

### Create

- `N/devShellChatEditPolicy.ts` for shared input validation, `N/devShellOrdinaryTabs.ts` for bounded membership, per-tab projection and edit decisions and `src/renderer/ipc/ordinaryChatTabs.ts` for the private typed edit client. Keep stateful writes in the existing transaction owner.
- `N/devShellOrdinaryTabs.test.ts`, `N/devShellOrdinaryTabsSqlite.test.ts`, `F/ChatPanel.ordinaryTabs.test.tsx` and `src/renderer/ipc/ordinaryChatTabs.test.ts` for independently authored tests.
- `S/ordinary-tabs-rs/` for isolated locked replay, adapter and fixtures. `scripts/tauri-dev-shell-ordinary-tabs-parity.mjs` and `scripts/tauri-dev-shell-ordinary-tabs-parity.test.ts` for Rust Anything and controls.
- `scripts/tauri-dev-shell-ordinary-tabs-smoke.mjs`, `scripts/tauri-dev-shell-ordinary-tabs-smoke.test.ts`, `scripts/tauri-dev-shell-ordinary-tabs-probe.cjs` and `W/ordinary-tabs.{js,rs}` for private WebView and SQLite verification only.
- `reports/tauri-46-offline-conversation-tab-management-and-isolation-implementation-report.md` for provenance, scoped edits, results, deviations, rollback, independent verdict and named human decision.

## Ordered Tasks

### Task 1 — Freeze evidence and reproduce the ordinary gap

- **What to do.** Record HEAD, dirty and untracked inventory, free space, host, toolchain, default stage and source identities before editing. At planning, HEAD was `2c869481c8a94b62d67d76afd0d58deff752a92e` with 134 modified and 655 untracked files. Preserve unrelated changes. Have independent authors first demonstrate missing ordinary New/rename/close, blocked second-tab membership and a missing bound edit. Keep existing raw denial tests green.
- **Pattern.** Reproduce `scripts/tauri-workflow-compare.mjs:193–250,369–415` over tracked and untracked inputs. Use the Tauri 45 closure report. Resolve unexpected drift before granting evidence.
- **Gotcha.** Only the measured implementation hash and the accurate inventory should change. Keep `W/baseline.json`, all archives, ordered scenarios, receipts and protected comparison rules untouched. No candidate or baseline approval.
- **Validate.** Run `git status --short --untracked-files=all`, `node scripts/tauri-route-inventory.mjs --check` and the digest checks below. Reproduce the measured input and catalog hashes with this read-only command from the repository root.

```bash
node --input-type=module <<'JS'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {scenarios} from './scripts/tauri-workflow/scenarios.mjs'
const names=execFileSync('git',['ls-files','-co','--exclude-standard','-z','--','src','scripts','spikes/tauri-dev-shell','build','package.json','package-lock.json','electron.vite.config.ts','tailwind.config.js','postcss.config.js','tsconfig*.json'],{encoding:'utf8'}).split('\0').filter(n=>n&&n!=='scripts/tauri-workflow/baseline.json'&&!n.endsWith('.md'))
const files=[...new Set(names)].sort(), d=createHash('sha256')
const h=x=>createHash('sha256').update(x).digest('hex')
for(const f of files)d.update(f).update('\0').update(h(readFileSync(f)))
console.log(files.length,d.digest('hex'),h(JSON.stringify(scenarios)))
JS
```
Record the specific initial failures under `node scripts/vitest-electron.mjs run src/main/tauri/devShellOrdinaryTabs.test.ts src/renderer/features/chat/ChatPanel.ordinaryTabs.test.tsx`.

| Planning reference | SHA-256 |
| --- | --- |
| 1,297 measured inputs | `2dfff3cf9974cfdb9572f64f2b7bacc0a280b6476abcaeedd4e8decc15c90d07` |
| Tauri 44 baseline | `d2b1d1c6ebb0ea156448482fc6e9c2a31ac427cef8556cf30e67d3a5bd7af3ff` |
| Serialized catalog | `3fa050ff97b064e776e6c76ca6f4cf96794c560bb8f02b5fd02bdaaf934215c9` |
| Inventory before scope correction | `d5a8c30a648cacb377a8e1f1530f46b2f8ada26af9860c5df05631aa44f9f2a8` |
| Main capability | `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` |
| Native configuration | `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b` |

### Task 2 — Specify one read and one action across the private bridge

- **What to do.** Agree the private envelope, fixtures and error cases before splitting modules. Keep list → history ordered, idle-only and bound to the main feed, current process generation, valid original checkout and `dev-workspace`. Only list may bootstrap a replacement process. Rust validates the complete ordered membership and history before issuing a one-use read. Retain exact IDs, positions, labels and latest per-context turn decisions. Give the document an opaque edit binding and a distinct source-bound Resume token for each eligible context. Preserve the Tauri 45 single-tab path. Strip all private metadata before returning frozen results.
- **Pattern.** Extend `R/ordinary_chat.rs:131–224` and `S/src/transport.ts:2102–2168`. Bind closures by exact returned history object and target ID. Use the existing invoke and stream commands, validated private fields outside frozen payloads, explicit null session and no provider overrides. Validate own plain enumerable data and copy scalars before awaits. Recheck identity after registration and before dispatch. Never refresh a stale closure with a newer grant. Node independently validates its own last read and committed snapshot. Rust-only tokens stay out of SQLite, Node, logs and receipts.
- **Gotcha.** One accepted edit, Send or Resume consumes the entire read, including sibling permissions. Invalidate on superseding or failed reads, retirement, reload and generation change. Deny wrong routes, unknown keys, mixed fixture grants, explicit null token, raw unbound edits, stale or closed IDs and stale source with no side effects. Check authorization before consuming finite stream IDs and preserve a valid read on failed reservation. Preserve current Tauri 45 negative cases. Keep the raw workflow proof free of private metadata.
- **Validate.** Run `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml ordinary_chat` and `node scripts/vitest-electron.mjs run spikes/tauri-dev-shell/src/transport.test.ts src/renderer/ipc/ordinaryChatTabs.test.ts`. Exercise competing operations from one read, old feed with the same turn, cross-tab substitution, disposed transport and invalid attempts followed by a valid start.

### Task 3 — Separate retained storage from visible history and implement guarded edits

- **What to do.** Keep one serialized owner in `N/devShellChatStream.ts:196–284`. Use `withFixtureWorkspace`, verified DB and lease identities, exact pre/post snapshots and precommit owner checks. Fence queued commands with the existing `workspace_retire` signal. Recheck scope inside the queue and immediately before commit. Never replay an edit after uncertain delivery.
- **Pattern.** Mirror the Tauri 26 parser and repository calls under this existing transaction. Create accepts only Development, an optional label and absent or null initial session. Return a fresh server UUIDv7 at MAX(position)+1 or zero. Rename takes only current context ID and label. Close takes only current context ID. Rename and close return void. Reject invalid Unicode, controls, line separators and raw labels over 256 UTF-8 bytes. Preserve trimmed, nonempty stored labels and verify raw bytes. Enforce eight live unseeded contexts, unique bounded sparse positions, stable ordering and ID-based membership. Reject foreign, reverted, task and provider rows. Fail on tampering instead of relaxing the previous title invariant to arbitrary data.
- **Storage invariant.** Keep the complete committed ledger for validation, next global turn index, reconciliation and quotas. Permit null-context rows only as valid terminal detached history. Validate every event and payload byte, including detached rows. Reject dangling non-null references, streaming orphans and orphan events. Never expose detached content in ordinary history, projections, labels, drafts, recovery or reports. Return live rows in increasing original global index order with legitimate gaps. Never renumber retained rows or compute the next index from visible length. Count all rows against 32 turns, 128 events and 65,536 serialized history bytes, including existing admission headroom. Preserve the 1,024-byte prompt and 512 stream ID limits.
- **Gotcha.** Creating or closing a tab must not reset quotas. Track the previous validated membership and allowed transition through sidecar replacement. On an ambiguous commit accept only the exact old or expected committed result, including the one possible fresh server ID, then require a new action. Do not call a nested repository transaction or broaden fixture validators.
- **Validate.** Run `node scripts/vitest-electron.mjs run src/main/db/repos/chatContexts.test.ts src/main/tauri/devShellChatEdit.test.ts src/main/tauri/devShellOrdinaryTabs*.test.ts src/main/tauri/devShellSidecar.test.ts`. Test duplicate labels, byte boundaries, sparse positions, same-position replacement with a fresh ID, limits after repeated closes, rollback, lost replies and altered ownership.

### Task 4 — Isolate streaming, interruption and recovery by conversation

- **What to do.** Enforce one ordinary chat job across the workspace in the hook, Rust reservation and Node queue. Keep independent terminal ownership. Admit only a current tab of the original checkout. Persist the initial title, prompt event, next global index and working status atomically. Use the target's prior history and label, never the first array element or workspace-wide turn count. Retain Tauri 38's Unicode-safe 40-unit title rule, including its surrogate boundary protection. Stream exactly the existing four Development fragments.
- **Pattern.** Validate the whole history before partitioning by live ID. Feed only that partition to unchanged `ordinary_resume_source` and `prepareOrdinaryResume`. For A interrupted → B completed → Resume A, require A's latest source, compare A's immediate predecessor locally and preserve the complete visible prefix including B. Require exactly one new turn in A. Rebuild bounded context using A's text only in Node. Persist only the short follow-up, with explicit null session, default mode and no model or harness metadata.
- **Gotcha.** Tab switches are local, with no new read, abort or viewed event. Never derive the Stop/Force owner from the newly selected tab. Continue to validate started frames, ordered fragments, status ownership and confirmation. Show working until durable finish, then needs_attention and idle on the normal viewed read. Startup reconciliation runs once before traffic on a verified replacement. No automatic continuation. Preserve timeout, force delay, ownership-loss drain and restart limits. The emergency drain must never authorize tab mutations.
- **Validate.** Run `node scripts/vitest-electron.mjs run src/main/tauri/devShellOrdinary*.test.ts src/main/tauri/devShellChatStream.test.ts src/main/tauri/devShellChatResume.test.ts src/main/tauri/devShellChatForkStream.test.ts` and `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml chat`. Prove sibling isolation, stale cancellation, concurrent reservation, interrupted siblings, a completed sibling after an interruption and generation loss.

### Task 5 — Integrate the real tab strip, drafts and confirmed close

- **What to do.** Use existing New, inline rename, selection and in-app confirm components. Keep the ordinary grant distinct from all fixture flags. Support keyboard activation, Enter, Escape, blur without duplicate commits, focus restoration, visible progress and a read-only Refresh on uncertainty. Track drafts by workspace and conversation ID, retain across tab changes and Resume, clear only a confirmed closed draft or unchanged admitted Send. Never store a draft in SQLite. Keep file previews and other tools independent.
- **Pattern.** Use `chatTabSelection.ts` unchanged. Show busy and interrupted indicators by ID. While another tab streams keep switching and drafting available, disable Send/Enter and Resume with an explanation. Disable New and rename during the short active job and serialize all edits. Keep Close available. Retain the real title button as the only button inside the ordinary tab role. Put accessible rename and close controls beside it in the same visual group. Keep the initial one-tab case and unchanged comparison DOM valid without hiding controls or branching on verification mode.
- **Active-close decision.** Capture the target ID, selected ID, read revision and exact pending or running job before showing the dialog. Cancel makes no calls and does not stop the reply. On confirmation reserve the close once and block successor starts. If the target owns the stream, follow Electron's force-before-close behavior via the existing context force route bound to that original stream. Resolve a pre-start race against the exact reservation. Wait outside all queue, database and native locks for durable terminal state and a fresh matching list/history. A natural finish wins without rewriting its outcome. A void interrupt response alone is insufficient. If a sibling owns the job, never interrupt it. Defer that close only in the same live view until the sibling settles, display the pending state and allow cancellation before dispatch.
- **Commit.** Verify target, job outcome and absence of intervening edits before issuing one fresh bound close. In one guarded transaction require no active target, use `ChatContextsRepo.closeInTransaction`, then `listOrBootstrap` for exactly one replacement if empty. Verify detached rows, unchanged siblings and selection on readback. Cancel a pending intent on scope loss, error, ambiguous delivery or stale snapshot. Require fresh confirmation after recovery. Never await a running job while holding the guard it needs to finalize.
- **Validate.** Run `node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel*.test.tsx src/renderer/ipc/ordinaryChat*.test.ts spikes/tauri-dev-shell/src/transport.test.ts`. Test neighbor selection, inactive close, Cancel focus, closing a background streaming tab, sibling close, completion races, lost acknowledgement, stale confirmation, independent drafts, rapid switching, double clicks and workspace departure.

### Task 6 — Verify pure decisions with Rust Anything

- **What to do.** Add a separate, offline, pinned replay. Record the actual TypeScript selection, name normalization, first-title eligibility, close and replacement decisions, visible history projection and Resume partitions. Compare with live pure Rust membership and eligibility predicates extracted exactly once and verification-only ports for the other pure functions. Reuse byte-verified copies of the Tauri 26 and 45 ports where appropriate. Keep transaction, provider and file operations outside the replay.
- **Pattern.** Mirror the Tauri 45 runner. Pin sources, generated adapter, recordings, toolchain and lockfile. Require nonempty exact matches, fixed held-out seed 46, fresh and perturbed cases, independent examples, no dropped cases or known differences, clean diff and gate. Exercise Unicode boundaries, duplicate titles, sparse IDs and indices, A/B/A interleaving, null metadata, task/foreign rows and malformed scalars. Distinguish the existing Electron title rule from the tested Tauri 38 split-surrogate safeguard. Record any bounded exception explicitly.
- **Gotcha.** In owned scratch deliberately reverse neighbor preference, overwrite a custom title, omit last-tab replacement, expose an orphan and select the workspace's latest interruption. Require each fault to be detected for the intended reason. Restore and rerun. No repinning prior proofs, weakening held-out coverage or shipping adapters.
- **Validate.** Run `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-ordinary-tabs-parity.test.ts`, `npm run tauri:dev:stage`, `node scripts/tauri-dev-shell-ordinary-tabs-parity.mjs` and `npm run tauri:dev:git-staging:parity`. Run every prior proof in the final gate.

### Task 7 — Prove behavior independently in SQLite and the packaged WebView

- **What to do.** Have independent authors exercise the real sidecar against a migrated disposable database and drive the actual renderer on packaged native macOS arm64. Use distinct synthetic messages, partial replies and drafts to identify leaks. Check the UI, the observed bridge sequence and the committed database separately. Make each proof fail on a missing observation, skipped interaction, stale receipt or unexpected write. Require direct tab evidence even if both comparisons pass.
- **Pattern.** Follow the Tauri 45 private smoke and SQLite probe. Use an owned scratch copy with exact single-match instrumentation, bounded delays and one-shot crash points. Verify the executable, Node and native modules run arm64. No changes to normal staging, launch arguments, capabilities, shared APIs or the comparison driver. Never inject a successful response, issue a substitute read on the renderer's behalf or construct a grant in the probe. After writer exit, before replacement where needed, inspect a private copy of the DB with its matching WAL. Repeat after shutdown. Compare against independently calculated rows and events. Emit only bounded case IDs, counts, outcomes and digests. No transcript, draft, label, grant or profile path in evidence.
- **Gotcha.** A lost reply can follow a successful commit. Suspend replacement only in the private harness while obtaining the snapshot. Then allow actual supervised recovery and prove that the new document or replacement has no authority from the old one. Use fresh launches for distinct crash windows within existing restart budgets. Ensure all probes and negative controls are absent from the default package.
- **Validate.** Run `node scripts/vitest-electron.mjs run src/main/tauri/devShellOrdinaryTabsSqlite.test.ts scripts/tauri-dev-shell-ordinary-tabs-smoke.test.ts` and `node scripts/tauri-dev-shell-ordinary-tabs-smoke.mjs`. Record each case and observed outcome independently.

| Exercise | Required evidence |
| --- | --- |
| New, rename and close | Test empty and populated tabs, Unicode, invalid input, duplicate titles, eighth and ninth tab, neighbor choice in both directions, inactive close, Cancel and fresh last replacement. No ID reuse. |
| Interleaved messages | Start A, switch to B and type. Reject a second start. Return to A during output and after finish. Send in B. Compare both titles, ordered transcripts, drafts, status and one stream owner. |
| Two interruptions | Interrupt A and then B. Resume A while B has the later global turn. Cancel, force when held and explicitly Resume again. Verify both partial histories, independent indicators, A's reconstructed input, B's untouched draft and zero automatic starts on reload. |
| Active close | Cancel before dispatch, confirm during start and streaming, allow a natural finish, close a running background tab and close a non-running sibling. Observe terminal commit before detachment. No canceled intent may later close a tab. |
| Unsafe requests | Race two edits, edit versus start, two starts and stale Stop. Replay prior list/history, selection, grant and responses across IDs, checkout replacement, generation, document and profile. Permit only the authorized winner. No response may update the wrong tab or insert twice. |
| Mutation crashes | Kill the writer before commit and after commit before acknowledgement for create, rename, close and final replacement. Include a crash between detachment and bootstrap inside the transaction. Require exactly the old or new committed state, never zero live tabs, duplicate replacements or lost history. |
| Execution crashes | Lose the sidecar during Send, Resume and active close, including after finish before close. Reload during streaming. Reconcile abandoned work exactly once. Keep a terminal turn attached if close never committed. Require new confirmation, fresh reads and explicit Resume. |
| Isolation and teardown | Check detached history before and after another Send and restart. Verify quota enforcement, untouched sibling rows, null sessions, denied foreign modes, separate clean launches and no leaked children, jobs, listeners, database files, disposable profiles or probe artifacts after exit. |

### Task 8 — Correct scope documentation and close on verified evidence

- **What to do.** Update only the three editing routes' scope description in the inventory generator and its assertions. Regenerate the inventory. Explain the ordinary restrictions, idle edits, in-memory drafts, force-before-close, recovery, launch lifetime and rollback in the nearest guidance and backlog. Record commands, actual results, failures and reruns, measured source hash, tool versions, cleanup and remaining exclusions in the implementation report.
- **Pattern.** Follow the Tauri 45 report. Distinguish native evidence, the ordinary walkthrough and the two unchanged Tauri 44 comparisons. The only known gap remains `clean.toolbar`. No new baseline, scenario edits, comparison exceptions or additional credit for `clean.chat`.
- **Gotcha.** IPC authorization, SQLite mutations and private packaging need heightened scrutiny. Obtain an independent code review and a separate technical verifier's rerun on the final measured inputs. Record reviewer identities, scope and any outstanding findings. Require separate named human approval of the disposable Tauri 46 security boundary before closure. Earlier approvals do not transfer. Recheck affected evidence after changes.
- **Validate.** Run `node scripts/tauri-route-inventory.mjs --write`, inspect the diff against the preflight copy and run `node scripts/tauri-route-inventory.mjs --check`. Run the complete Validation Gate and `/verify`. Mark any blocked proof pending.

## Execution Strategy

- **Task shape.** High complexity across renderer state, native IPC, sidecar execution, SQLite transactions and verification packaging.
- **Pattern.** Parallelization by module after a shared contract decision, followed by evaluator-optimizer review and independent verification.
- **Agents and ownership.** Lead owns preflight, interface decisions, Vitest discovery, staging, inventory, documentation and gates. One coder owns Rust runtime files and inline Rust tests, one owns Node runtime files, one owns the renderer and spike transport, and one owns the isolated replay crate and runner. Independent test authors own Node and SQLite tests, renderer and transport tests, replay controls and the private native smoke package respectively. A separate code-review agent and mandatory verifier evaluate the integrated result. A named human decides security approval.
- **Orchestration.** Use a team if `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` and TeamCreate are available, otherwise use parallel subagents with disjoint ownership. Complete Task 1 and agree Task 2's private contract first. Split Tasks 2–5 by file owner. Prepare Tasks 6–7 against independent expectations, then bind to the integrated code. Finish with Task 8. Serialize staging, packaging, desktop runs and comparisons except for each comparison's intended Electron/Tauri pair.
- **Rationale.** Independent expectations can detect shared mistakes in ownership and evidence. Serial desktop runs avoid competing for the same staged app or profile.

## Execution Bounds

- Limit each implementation pass to 30 minutes or 40 tool calls, whichever comes first. Checkpoint the last verified result, source identity, remaining checks and exact next command. Split long verification suites across passes.
- Stop after 10 minutes without a verified finding or two failed attempts at the same required dependency. Record the precise blocker, observed failure and next action. Never silently skip a proof or count an unavailable desktop as a pass.
- Preserve unrelated work. Stop only owned processes, remove only verified disposable artifacts and restore default staging on every exit.

## Validation Gate

Run from the repository root against the same reviewed inputs. Use a native unlocked macOS arm64 desktop for packaged runs and comparisons. Check the source identity again between passes. Run the script in Bash.

```bash
set -e
export CARGO_NET_OFFLINE=true
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
trap 'npm run tauri:dev:stage' EXIT
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
node scripts/tauri-route-inventory.mjs --check
node scripts/vitest-electron.mjs run src/main/db/repos/chatContexts.test.ts src/main/db/repos/turns.test.ts src/main/tauri/devShellChat*.test.ts src/main/tauri/devShellOrdinary*.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellWorkspaceReview.test.ts
node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel*.test.tsx src/renderer/features/chat/sessionRecovery.test.ts src/renderer/ipc/ordinaryChat*.test.ts spikes/tauri-dev-shell/src/transport.test.ts
node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts scripts/tauri-dev-shell-stage.test.ts scripts/tauri-dev-shell-*-parity.test.ts scripts/tauri-dev-shell-*-smoke.test.ts scripts/tauri-route-inventory.test.ts scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts
cargo fmt --manifest-path "$manifest" --check
cargo test --locked --offline --manifest-path "$manifest"
cargo test --locked --offline --manifest-path "$manifest" --features workflow-comparison
cargo clippy --locked --offline --manifest-path "$manifest" --all-targets --features workflow-comparison -- -D warnings
npm run tauri:dev:stage
node scripts/tauri-dev-shell-ordinary-tabs-parity.mjs
node scripts/tauri-dev-shell-ordinary-resume-parity.mjs
for suite in offline-integrations offline-environment offline-agents ordinary-registration project-folder ordinary-chat github-picker analytics
do
  node "scripts/tauri-dev-shell-${suite}-parity.mjs"
done
npm run tauri:dev:knowledge:parity
npm run tauri:dev:knowledge:parity -- --approval
for suite in chat chat:edit chat:actions chat:stream chat:resume chat:fork-stream diff git-workbench git-staging
do
  npm run "tauri:dev:${suite}:parity"
  npm run "tauri:dev:${suite}:smoke"
done
node scripts/tauri-dev-shell-ordinary-tabs-smoke.mjs
node scripts/tauri-dev-shell-ordinary-resume-smoke.mjs
for suite in offline-integrations offline-environment offline-agents ordinary-registration project-folder ordinary-chat offline-github
do
  node "scripts/tauri-dev-shell-${suite}-smoke.mjs"
done
npm run tauri:dev:smoke
npm run tauri:dev:workspace:smoke
npm run tauri:dev:project:smoke
npm run tauri:dev:settings:smoke
npm run tauri:dev:settings:behavior:smoke
npm run tauri:dev:stage
npm run tauri:compare
npm run tauri:compare -- --with-rust
node scripts/tauri-route-inventory.mjs --check
bash ci/harness-gates.sh
git diff --check
shasum -a 256 scripts/tauri-workflow/baseline*.json reports/tauri-route-inventory.md spikes/tauri-dev-shell/src-tauri/capabilities/main.json spikes/tauri-dev-shell/src-tauri/tauri.conf.json
test ! -e src-tauri
```

Verify both comparison exits, actual process overlap, all 20 ordered outcomes, protected checks, unchanged Electron observations and cleanup. Compare baseline, archives, catalog, capability and configuration with preflight. The inventory must still show 64/214 commands, 7/24 events and 6/11 streams, leaving 172 unavailable. Inspect the default stage for test hooks and review new untracked files as well as the tracked diff.

### Ordinary walkthrough

1. Launch `npm run tauri:dev` unflagged. Open Development. Create two more tabs. Rename one and leave distinct drafts. Switch among all three, including two with identical labels. Check focus and draft isolation.
2. Send in the first tab, switch during streaming and type in the second. Verify the second cannot start. Return and Stop the first. Send in the second and inspect its title. Check that the first alone offers Resume. Type a draft there, Resume and verify history and draft preservation.
3. Cancel a close while a reply is running. Confirm a later active close and verify the surviving tabs, focus and status. Reload and verify saved titles and histories with no automatic starts. Exercise supervisor recovery in the controlled package. Record any steps that require controlled timing separately.
4. Close the middle, end and final tabs, creating additional tabs as needed. Check successor, predecessor and clean replacement. Send and reload once more. Check project registration, project-folder and worktree creation, Files, Changes, Usage, Metrics, GitHub pickers, Settings and terminal. Browser stays unavailable.
5. Quit and confirm cleanup. Relaunch and verify no previous history or draft. Record observed results independently from automated checks. Obtain human observations for inaccessible ordinary UI steps.

### Rollback

Stop owned launches. Restore only Tauri 46 implementation, tests and documentation to their recorded preflight state, retaining the report. Restore the prior inventory scope and default stage. Verify ordinary single-tab Send and explicit Resume still work, ordinary edits are denied, the Tauri 26 fixture still edits and both comparisons reproduce the original baseline. No database migration, profile conversion or baseline change is required.

## Acceptance Criteria

- [ ] Unflagged Development supports one to eight manual tabs with validated labels, first titles, correct selection, confirmation and atomic last-tab replacement. No newly registered project or new workspace gains chat access.
- [ ] Independent drafts, histories, null sessions and Resume eligibility survive tab switching. Committed state survives reload and supervised recovery. No automatic Send, retry, Resume or delayed close occurs after recovery.
- [ ] One stream per workspace remains attached to its original tab. Cancel leaves it intact. Confirmed active close proves durable finalization before detachment. Retained turns and events never become another tab's history or recovery input.
- [ ] Duplicate, concurrent, forged and stale operations fail safely. Independent mocks, real disposable SQLite, packaged arm64 WebView and ordinary walkthrough evidence cover the matrix, including crash windows, status and zero residue.
- [ ] Rust Anything and mutation controls pass alongside all previous proofs and strict Git verification. Existing fixtures, Electron behavior, shared contracts, renderer hardening and native capabilities are preserved.
- [ ] Both unchanged comparison modes retain 19 matches, one deferred Browser gap and zero regressions. Direct tab evidence is required separately.
- [ ] All blocking gates and `/verify` pass on the final inputs. Independent technical verification and separate named human security approval are recorded. No production root `src-tauri`. Production Tauri remains **NO-GO**.
