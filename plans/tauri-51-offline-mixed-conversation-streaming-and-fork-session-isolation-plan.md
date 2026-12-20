# Plan — Tauri 51 — Offline Mixed Conversation Streaming and Fork Session Isolation

## Ticket / Feature

Allow one ordinary null-session chat and one previously executed fork with a verified child session to stream together in the launcher-owned disposable Development workspace of `npm run tauri:dev`. Either tab may start first, Send again or explicitly Resume an eligible interruption while the other continues.

**Planning only · High complexity · Architecture and security decision pending.** Tauri 41 Browser and Claude in Chrome remain deferred. Production Tauri remains **NO-GO**. No production root `src-tauri`.

### Proposed admission policy for review

Keep eight tabs and two occupied slots per workspace. Classify the requested operation using the private committed state **before** projection. Bind its class for the lifetime of the reservation, including stopping, terminal verification and uncertain delivery. A first Send or reconstruction stays exclusive even after capturing a valid handle. The following table describes admission after a fresh authorized read. No rejected start waits in a queue.

| Request | Idle | One ordinary owner | One established child owner | Exclusive owner or two slots occupied |
|---|---|---|---|---|
| Ordinary Send or eligible Resume | Allow | Allow | Allow | Deny |
| Established child Send or eligible Resume | Allow | Allow | Deny | Deny |
| Pending first Send or missing-handle recovery | Existing T49 checks | Deny before claim or reconstruction | Deny | Deny |
| Create, rename, fork, clear or inactive close | Existing rules | Deny | Deny | Deny |
| Example, orphaned seed, ambiguous lineage, duplicate context or invalid authority | Deny | Deny | Deny | Deny |

- Every pair requires different contexts and the same verified launch, checkout, workspace, document feed and generation. Keep the T50 final-settlement barrier. A confirmed close of the exact active owner may interrupt, verify its terminal and detach only that context. A cancelled confirmation has no effect. Never run two children concurrently.
- **Established** requires a verified prior claim, spent seed fields, live child membership, intact retained ownership witnesses, consistent inherited harness/model, a nonempty visible child-only history and the exact independent child handle on its latest committed turn. Resume also requires that exact turn to be eligible and interrupted. An earlier marker, a tab label, the absence of a seed, a derived marker alone or public null fields cannot prove lineage.
- **Missing** means authentic child history with the latest handle absent. Its next explicit action uses T49 bounded child-only reconstruction exclusively. Reject substituted, duplicate across owners, parent or unexplained handles outright. A child with a verified session survives source clear or close. Those operations permanently disable any still-pending children of that source. Keep the example draft-only.
- **Cleared or spent empty** follows only proven T47–49 transitions. Clearing an executed child ends continuity. A spent seed without a persisted turn permits only a new explicit ordinary Send after fresh read. Retain hidden rows, ownership and storage charges. Never fall back to a prior handle, resurrect a seed or expose cleared, detached, sibling or parent text.
- Keep the existing React UI, offline simulation label, generic error boundary, supervised Node sidecar and frozen public IPC. No new public routes, preload changes, schema, native capabilities or permissions. No automatic Send, retry, Resume, fork, claim or reconstruction on selection, launch, reload, retirement or recovery.
- Exclude nested forks, live providers including Claude Code and Codex, credentials, attachments, slash commands, network access, external tools, imported writes, live profiles and execution in any other workspace. Preserve Electron, terminal, project registration, workspace lifecycle, Files, Changes, Usage, Metrics, GitHub pickers, Settings and every existing fixture.

## Affected Files

### Read before implementing

- [Migration roadmap](tauri-migration-plan.md) lines 52–66 and 249–262, [ADR](../docs/adr/tauri-migration.md), [route backlog](../docs/tauri-route-parity.md) lines 123–176, [comparison rules](../docs/tauri-workflow-comparison.md#offline-simulated-chat) and [approved T44 baseline](../scripts/tauri-workflow/baseline.json). This is a bounded development extension under roadmap Task 6.
- Completed evidence by phase — [25](../reports/tauri-25-offline-chat-history-and-conversation-tabs-implementation-report.md), [26](../reports/tauri-26-offline-conversation-tab-management-implementation-report.md), [27](../reports/tauri-27-offline-conversation-forking-and-history-clearing-implementation-report.md), [28](../reports/tauri-28-offline-message-streaming-and-cancellation-implementation-report.md), [29](../reports/tauri-29-offline-conversation-resume-and-session-recovery-implementation-report.md), [30](../reports/tauri-30-offline-forked-conversation-execution-and-session-isolation-implementation-report.md), [34](../reports/tauri-34-automated-electron-versus-tauri-workflow-comparison-and-regression-reporting-implementation-report.md), [38](../reports/tauri-38-offline-chat-composer-and-message-streaming-parity-implementation-report.md), [44](../reports/tauri-44-offline-integrations-settings-parity-implementation-report.md), [45](../reports/tauri-45-offline-conversation-resume-and-interruption-recovery-implementation-report.md), [46](../reports/tauri-46-offline-conversation-tab-management-and-isolation-implementation-report.md), [47](../reports/tauri-47-offline-conversation-history-clearing-and-retention-implementation-report.md), [48](../reports/tauri-48-offline-conversation-forking-and-seed-isolation-implementation-report.md), [49](../reports/tauri-49-offline-forked-conversation-execution-and-seed-consumption-implementation-report.md) and [50](../reports/tauri-50-offline-concurrent-conversation-streaming-and-workspace-status-parity-implementation-report.md).
- Use T25–27 for retained history, membership and seeds, T28–30 for streaming, recovery and fixture isolation, T34/38/44 for comparison boundaries, T45–48 for interruption, close, clear and source provenance, T49 for the irreversible claim and T50 for job ownership and status. Review T50 report lines 177–238, including the delayed Force stop evidence limitation.
- Root `AGENTS.md`, local `.claude/rules/{security,architecture,conventions}.md` (no `.Codex/rules` here), `src/main/harness/AGENTS.md:20–22`, `src/renderer/features/chat/AGENTS.md:3–41` and `spikes/tauri-dev-shell/AGENTS.md:27–51,95–116,447–473`.
- Electron authority in `src/main/harness/supervisor.ts:260–289,345–421,748–791,915–978,1014–1046`, `src/main/ipc/register.ts:1708–1954,2738–2810,2882–2897` and `src/main/db/repos/{chatContexts.ts:122–154,turns.ts:85–137,events.ts:65–90}`. Compare actual context ownership and finalization. The two-slot ceiling, allowed pair types and synthetic identities are Tauri development restrictions.
- Frozen surface in `src/shared/ipc.ts:274–304,806–849,926–929,1103,1209,1270–1310`, `src/preload/index.ts:79–85,154–210`, `src/renderer/ipc/index.ts:83–138`. Reuse `chat:contexts:*` operations, `chat:history`, `turn:start`, `turn:interruptContext`, `turn:forceInterruptContext` and `workspace:status` as currently typed.
- Path keys below use `N = src/main/tauri`, `S = spikes/tauri-dev-shell`, `R = S/src-tauri/src`, `I = src/renderer/ipc`, `F = src/renderer/features/chat`, `W = scripts/tauri-workflow`. Paths and line numbers refer to the approved working tree.
- Preserve live pinned decisions in `N/devShellOrdinaryForkExecution.ts:36–143,145–239`, `N/devShellOrdinaryForkExecutionStore.ts:18–115`, `N/devShellOrdinaryConcurrency.ts:15–89`, `N/devShellChatForkStore.ts:96–116`, `N/devShellChatStreamState.ts:16–46`, `N/devShellOrdinaryChat.ts:56–124`, `R/chat_stream.rs:145–385` and `src/shared/sessionRecovery.ts:22–191`. Review `I/ordinaryChatForkExecution.ts:5–34` and `I/ordinaryChatConcurrency.ts:7–47` for opaque callbacks.

### Modify

- `N/devShellChatStream.ts:99–124,285–485,540–574,837–909,924–1259,1294–1355,1430–1515`, `N/devShellChatStreamStore.ts:100–170,202–223,365–420,493–548`, `N/devShellSidecar.ts:2492–2558` for classification, reads, accounting, capture, snapshot verification and correlated settlement.
- `R/ordinary_chat.rs:28–106,326–350,614–650,845–865,1014–1264,1300–1469`, `R/ordinary_concurrency.rs:30–185,207–264`, `R/supervisor.rs:506–539,1545–1551,2620–2740,5173–5184`. Retain strict envelope isolation in `R/broker.rs:192–246,1281–1285`, changing private validation only if needed.
- `S/src/transport.ts:905–976,2503–2602,2865–2936,3046–3112`, `F/useFixtureChatStream.ts:184–220,276–370,483–506,604–647,661–760,774–818`, `F/ChatPanel.tsx:684–724,1378–1391,1532–1572` for private grants, selected controls and independent readback.
- `S/src/transport.test.ts:4842–5190`, `vitest.config.ts:83–86`, proof entry points `scripts/tauri-dev-shell-ordinary-{fork-execution,concurrency}-parity.mjs` and the provenance import in `scripts/tauri-dev-shell-ordinary-concurrency-parity.test.ts:175–230` under Task 6. Keep historical expectations.
- Document verified scope in `S/AGENTS.md:27–51,107–116`, `S/README.md:19–77,112–115`, `F/AGENTS.md:3–41` and `docs/tauri-route-parity.md:151–168`.

### Create

- `N/devShellOrdinaryMixed.ts` for pure eligibility and `N/devShellOrdinaryMixedStore.ts` for guarded capture, plus private `R/ordinary_mixed.rs` under ordinary chat. Reuse existing private renderer operations.
- `N/devShellOrdinaryMixed{,Sqlite}.test.ts`, `R/ordinary_mixed_tests.rs`, `F/ChatPanel.ordinaryMixed.test.tsx`, `I/ordinaryChatMixed.test.ts` and `src/main/harness/supervisor.mixed.test.ts` for independent cases and Electron traces.
- `S/ordinary-mixed-rs/` for the locked offline proof, adapters, recordings, traces and provenance. `scripts/tauri-dev-shell-ordinary-mixed-{parity,provenance,smoke}.mjs`, matching parity and smoke `.test.ts` files, `scripts/tauri-dev-shell-ordinary-mixed-probe.cjs` and `W/ordinary-mixed.{js,rs}` for private package evidence.
- `reports/tauri-51-offline-mixed-conversation-streaming-and-fork-session-isolation-implementation-report.md` for decisions, checkpoints, outcomes, rollback and approvals.

## Ordered Tasks

### Task 1 — Freeze T50 and decide the architecture before implementation

- **What** — Record actual HEAD, tracked and untracked inputs, exact preimages, additions manifest and evidence hashes. Preserve unrelated work. Record a lead decision and independent technical security review with explicit GO or NO-GO before any runtime or test edits. Walk both admission orders, the interval between inserting a child row and capturing its session, cancellation during reservation, finalization, lost acknowledgement, ownership after source loss, restart and proof preservation. Specify the private grant fields, allowed transitions, transaction order, failure handling and evidence for every state above. Leave mixed execution denied if unprovable. Final named human approval is separate.
- **Pattern** — T50 implementation report Tasks 1 and 8. Compare all 50 paths against the approved manifest in `spikes/tauri-dev-shell/.smoke/tauri-50-preimages-229e49efc0e8.tar.gz` (archive SHA-256 `2b29f8f26afacd2db45690eef5e0c1d4cc2808b2ee99b6b4c037fe27c99582cc`) and both saved T50 reports against their recorded hashes and ordered rows. Keep backups private. Replay must work without ignored archives.
- **Gotcha** — HEAD `2c869481c8a94b62d67d76afd0d58deff752a92e` alone does not identify this tree. Before edits expect 1,416 measured inputs at `229e49efc0e86998d79b45ca8db8a2b648d240c583532e58a641807d950fc1ae`. Investigate drift before proceeding. Recompute on the final tree and after validation. Include new untracked source and separately record all documentation changes.
- **Validate** — Run `git status --short --untracked-files=all`, `node scripts/tauri-route-inventory.mjs --check`, `CARGO_NET_OFFLINE=true node scripts/tauri-dev-shell-ordinary-concurrency-parity.mjs`, `CARGO_NET_OFFLINE=true node scripts/tauri-dev-shell-ordinary-fork-execution-parity.mjs` and this measurement. Keep the following five hashes unchanged.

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

| Input | SHA-256 |
| --- | --- |
| Scenario catalog | `3fa050ff97b064e776e6c76ca6f4cf96794c560bb8f02b5fd02bdaaf934215c9` |
| T44 baseline | `d2b1d1c6ebb0ea156448482fc6e9c2a31ac427cef8556cf30e67d3a5bd7af3ff` |
| Route inventory | `ac20c380df1f48d024880bc976c5c8099bcd1d4fd50d78eb3212942d10ee235d` |
| Main capability | `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` |
| Tauri configuration | `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b` |

### Task 2 — Reproduce the current denial and establish independent test oracles

- **What** — Independent test authors create a child through the actual example, fork and idle first-Send flow, then exercise both mixed orders on T50. Capture a failed second admission, a disabled eligible sibling control and a rejected authorized readback. Require the old all-ordinary and pending-child controls to stay green. Use manual barriers around reservation, insertion, capture, first delta and settlement. Run the real Electron supervisor with mock adapters and disposable SQLite under identical owner schedules. Include an ordinary null session and a distinct continuing synthetic session, both finish orders, simultaneous release, cancellation in either direction and explicit Resume.
- **Pattern** — `src/main/harness/supervisor.test.ts:213–329`, `N/devShellOrdinaryConcurrencyStore.test.ts:302–451`, `N/devShellOrdinaryForkExecutionSqlite.test.ts:193–449`, `F/ChatPanel.ordinaryConcurrency.test.tsx:210–340`, `scripts/tauri-dev-shell-ordinary-concurrency-smoke.test.ts`. Register new script suites with Vitest.
- **Gotcha** — Exercise real existing interfaces before importing new helpers. Missing modules and undiscovered tests are invalid red evidence. Keep negative controls for two children, pending first Send in either order, first execution after capture, a later missing handle despite earlier success, stale authority and cross-target Stop. Record persisted identities and event order separately from UI assertions.
- **Validate** — `node scripts/vitest-electron.mjs run src/main/harness/supervisor.mixed.test.ts src/main/tauri/devShellOrdinaryMixed*.test.ts src/renderer/features/chat/ChatPanel.ordinaryMixed.test.tsx src/renderer/ipc/ordinaryChatMixed.test.ts spikes/tauri-dev-shell/src/transport.test.ts`. Repeat after integration and identify each red-to-green case.

### Task 3 — Admit verified pairs and capture the correct SQLite row

- **What** — In Node derive a private start classification from verified state, distinct from the public request. Keep the original T49 first claim transaction, exclusive recovery and idle selector. For continued Send/Resume during a verified ordinary job, implement a separate positive decision matching T49 target checks plus the busy-owner proof. Do not falsify workspace status to call an idle-only helper. Verify latest ID, operation, committed tuple, history and private provenance at reservation and under the checkout guard. Reuse the T50 slot predicate after checking pair compatibility. Reserve synchronously before awaits and serialize short transactions only.
- **Pattern** — `N/devShellChatStream.ts:285–365,384–480,837–880,937–1110,1120–1250,1320–1365,1452–1515`. Keep mutually exclusive private starts and the exact ordinary validation at admission. At grant spend bind revision, authorized history, prompt, intent (Send or Resume), context, latest turn, run ID, profile/checkout identity, feed and generation. After spend use an immutable reservation. A fresh sibling list/history may advance the global revision without cancelling a valid job. Accept only authorized changes, including an ordinary automatic title and the exact confirmed sibling detach. Never reuse an unspent stale read or widen a reservation as slots free up.
- **Capture race** — T49 writes a child row with a null session, then captures the child handle separately. Its exclusive helper at `N/devShellOrdinaryForkExecutionStore.ts:99–115` uses the last workspace row. Keep that helper on exclusive paths. For established operations from either starting order, guard a single exact turn by immutable ID, index, workspace, owner, running state and expected tuple. Use the repository inside the same verified transaction, check one write and reread. Never slice the workspace to make a row appear last. Pause between insert and capture, append the ordinary sibling and refresh, then demonstrate capture updates only the child. Reject a second capture or later rollback. A crash in this window leaves a typed interruption with missing handle and requires fresh exclusive recovery.
- **Persistence** — Replace the blanket child-at-tail check at `N/devShellChatStreamStore.ts:493–505` with per-context predecessor, identity and legal pair checks over the full ordered rows. Support a later settled child while an earlier ordinary turn streams. Reject a successor of a still-streaming turn in its own tab, first-use overlap, two active children, unauthorized session or event changes and duplicate IDs. Include pending prompts for both classes until committed rows take over. Prove 32 retained turns, 128 events, 65,536 bytes, prompt limit of 1,024 UTF-8 bytes, future fragments, possible error and outstanding child handle growth fit before admission and after restart. Include escaped text, cleared and detached rows. Preserve the pinned quota routines and add any missing headroom check separately.
- **Settlement** — Keep one working edge on first committed admission, working while any committed owner survives and exactly one needs_attention after the last finish. Order pending admission or failure ahead of a final status decision. No phantom status on a failed reservation. Acknowledge idle only after verified final readback. Extend correlated end/error handling in `N/devShellSidecar.ts:2531–2558` for an aborted mixed owner. Reconcile every abandoned row once before service using `openOrdinaryChat`, `TurnsRepo.reconcileInterruptedChats` and the current status writer. Preserve partials, events, indices, checkpoints and lineage. No new schema.
- **Validate** — `node scripts/vitest-electron.mjs run src/main/tauri/devShellOrdinary*.test.ts src/main/tauri/devShellChat*.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellWorkspaceReview.test.ts`. Cover both orders, failed second reservations, simultaneous finishes, capacity boundaries, child capture and three cold opens of the same recovered copy.

### Task 4 — Verify both owners and authenticated history in Rust

- **What** — Derive child eligibility before masking using the retained native ledger, previous authorized claim, cleared seed fields, visible rows and exact latest handle. Keep first/reconstruction on the exclusive path. Put every established operation into the concurrency ledger from its first reservation, even when initially alone. Bind both kinds to the concrete request ID before status or frames. Keep the ledger → streams → event feeds → workspace reviews lock order. Never wait on a blocking operation while holding those locks.
- **Pattern** — `R/ordinary_chat.rs:41–106,614–650,1014–1060,1108–1264,1385–1469`, `R/ordinary_concurrency.rs:6–18,30–185,207–264`, `R/supervisor.rs:506–539,1545–1551,2672–2734`. Replace blanket child exclusion only for the proved pair. Carry private authorization through the existing broker. Keep the ordinary tuple strictly null. Distinguish lack of a child grant from positive ordinary eligibility.
- **Gotcha** — A child witness digest includes session, events, status and end time. Verify and advance it from the private row under that run only. Permit a single verified null-to-own capture without allowing prior content to change. Keep a read's frame lower bound at dispatch. Match all other fields, exact event prefixes, immutable terminal rows, retained owners and global ID uniqueness. Do not infer overlap from adjacency or accept a stale response over newer state. Retire either owner independently on abort, release or timeout. Invalidate all grants on feed retirement, crash or changed checkout. Never expose raw handles or witness material to the WebView.
- **Validate** — `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml` and repeat with `--features workflow-comparison`. Include mid-capture read, reordered frames, rollback, unsolicited sibling metadata, forged final attention, wrong owner/generation, crossed cancellation and crash before handle commit.

### Task 5 — Preserve exact renderer authority and independent controls

- **What** — Authorize only opaque, scoped callbacks from the verified ordered read. Native and transport must agree which operations remain available while busy. Retain compatible sibling authority from the exact read only while provable, rotate it with verified refresh, spend target alternatives and all general edits on admission, invalidate starts at capacity and require fresh reads after uncertainty. Leave the public `turn:start` shape unchanged with bounded literal text, empty attachments and explicit null session. Keep child and ordinary paths mutually exclusive and expose no model, provider, seed or session selector.
- **Pattern** — `S/src/transport.ts:905–976,2503–2602,2865–2936,3046–3112`, `F/useFixtureChatStream.ts:184–220,276–370,483–506,627–647,661–760,774–818` and `F/ChatPanel.tsx:684–724,1378–1391`. The current child confirmation expects future permissions and unchanged tabs. Validate the saved terminal independently of future Send or edit tokens. Preserve strict idle and pending-first checks. Permit an absent pending first grant while busy. Handle scoped close coexisting with eligible next actions without making either interchangeable.
- **Gotcha** — Keep both indicators, drafts, titles and history by context ID through switching and out-of-order completion. Preserve edits during Send and Resume. An inactive tab cannot close during execution. Cancel a modal without interrupting. On confirm force only the captured owner, await its committed terminal and revalidate membership before detach. Test either target, natural completion while the dialog remains open, changed scope, old callbacks after reselection and failure before dispatch. Preserve T50 reload behavior for unsaved drafts. Refresh after lost acknowledgements, never resubmit.
- **Validate** — `node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel*.test.tsx src/renderer/features/chat/sessionRecovery.test.ts src/renderer/ipc/ordinaryChat*.test.ts spikes/tauri-dev-shell/src/transport.test.ts` and `npm run tauri:dev:typecheck`.

### Task 6 — Preserve earlier proofs and add Rust Anything mixed replay

- **What** — Use pinned offline Rust Anything 6.1.0. Replay real TypeScript policy functions against the live Rust validators where available. Identify Rust models of Node-only decisions explicitly as verification-only. Compare actual Electron and synthetic traces by context, ordered events, interrupt owner and final status. Normalize repeated Electron working writes only to equivalent state changes and independently require exact Tauri edge counts. Keep the Tauri admission restrictions distinct from Electron behavior.
- **Coverage** — Freeze nonzero counts for recorded, fresh seed-51, perturbed, malformed, boundary and independently authored inputs before running. Include both mixed orders, simultaneous terminal release, interrupted Resume, child/session substitution, stale authorization, capacity, aggregate status and transcript isolation. Perturb each family including a projected-null bypass and crossed events. Require detection, restoration, zero drops and zero unexplained differences. Pin tooling, locks, live decision sources and call sites, verifier, adapters, schedules, recordings and oracle outputs.
- **Pattern** — `scripts/tauri-dev-shell-ordinary-concurrency-provenance.mjs:10–54`, `...-concurrency-parity.mjs:41–108,216–305,485–637` and `...-fork-execution-parity.mjs:40–153,261–350`. Entry SHA-256 values for those three files are respectively `5cd59ba879af4bf1b6ed14e8b38b29f424629fe76564fe22eec0331c3e4e356b`, `c6ab17b5e85c2cb65bedb0eb1840cfc0355592bbff69ae1c7f314eaf8fa3472f` and `3dff9f82453cd43376934a983b481e8903473a3fc967fd4d721316e2c92b266f`.
- **Preservation** — Keep the T50 verifier and manifest at root `f4c74c86a3a5a1598630323413ec105fca88530343b5b741cbbcbb966c1c8b15`. Add an independently pinned T51 manifest for the full live integrations. For changed T50 files only, reconstruct approved bytes in memory using verified descending nonoverlapping reverse edits. Supply those bytes to the unchanged T50 verifier via its read adapter. Verify all 54 T50 files and all eight nested T49 originals, including changed runner imports. Never execute reconstructed code or depend on local backups. Require this conjunction before and after every T49–51 replay. Route the old runners and provenance tests through the composed verifier while preserving all original assertions, corpus sizes, fault counts, T50 four shared schedules and 46 frames. Test drift in either layer, missing files, forged manifests and changed integration call sites.
- **Gotcha** — Preserve the live T49 idle selector, exact ordinary guard, T50 slot and quota helpers, extracted Rust functions and strict T33 Git verification. A generic unverified fork must still fail. Never satisfy a pin with dead code, updated expectations or a history-only replay. Fail closed on an unexplained change.
- **Validate** — `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-*-parity.test.ts src/main/harness/supervisor*.test.ts`, then run `node scripts/tauri-dev-shell-ordinary-mixed-parity.mjs`, both Task 1 replays and `npm run tauri:dev:git-staging:parity` offline.

### Task 7 — Demonstrate actual mixed execution and recovery

- **What** — Use a private disposable macOS arm64 package built from the measured sources. Verify native architecture of the app, sidecar and modules. In the real WebView create the example, fork and complete first Send while idle. Observe one committed claim and independent child identity. Start a new measurement interval after setup. Correlate jobs by owner and request ID, never fixed indices. Use private barriers outside transactions to prove two simultaneously committed streaming rows with distinct user events and partial replies before either terminal. Require A/B/A or B/A/B progress, both start orders, each finish order, simultaneous release, no premature idle or attention and exactly one final attention. Compare authenticated status receipts to consistent read-only database and WAL copies before replacement and after shutdown.
- **Pattern** — `scripts/tauri-dev-shell-ordinary-concurrency-smoke.mjs:97–226`, `...-concurrency-probe.cjs:106–220`, `W/ordinary-concurrency.rs:12–85,167–256`, `...-fork-execution-smoke.mjs:109–217` and `...-fork-execution-probe.cjs:152–261,366–465`. Preserve the T50 ordinary-only probe and T49 first-Send exclusions. Use a separate mixed driver. Check the original source, spent seed, retained child witness, independent handle and ordinary null tuple privately. Count zero further claims or automatic reconstructions. Report only sanitized counts, digests, architecture and outcomes.
- **Interaction** — Verify independent drafts, switching, subsequent Send, manual Resume in either tab while the other progresses, Stop and the actual delayed Force stop button on both targets. Hold only the chosen job in the private test copy. Test Cancel, active close of either owner, survivor completion and natural completion during confirmation. Include third, duplicate, second child, pending and missing-handle denials, source loss, spent-empty and cleared transitions. Require a failing control for sequential transcripts, crossed sessions, misordered attention and any unfired barrier.
- **Fault matrix** — Test document retirement, reload, stale request and response delivery, sidecar loss before and after either admission commit, between child insertion and capture, during and after capture, during both partial replies, before and after each terminal commit and after commit before acknowledgment. Compare exact committed rows on recovery. No phantom or reused IDs, dropped partials, double finalization, sibling leakage, automatic execution or restored seeds. Use one supported replacement per launch. Reopen the same saved crash copy repeatedly in integration tests. Explicitly Resume both eligible owners after one crash and verify overlap. For a missing handle require idle explicit reconstruction first. Shut down with two live owners and verify bounded drains, released listeners, leases and handles, no child processes and no new temporary roots, profiles or storage residue.
- **Separate walkthrough** — Run unflagged `npm run tauri:dev` on an unlocked native arm64 desktop. Establish an offline fork in Development, then start a follow-up and an ordinary reply. Repeat in reverse order. Switch, edit drafts, interrupt and Resume each while its sibling progresses, check disabled third/pending starts, cancel and confirm active close, inspect survivor and final status. Reload during both replies, refresh after a supervised replacement and check independent saved histories. Quit and verify cleanup. Record direct observations and limitations, including if Stop resolves before Force is visible. Keep injection and probes out of normal staging. A locked desktop or missing native evidence leaves this gate pending.
- **Validate** — `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-ordinary-mixed-smoke.test.ts scripts/tauri-dev-shell-ordinary-concurrency-smoke.test.ts scripts/tauri-dev-shell-ordinary-fork-execution-smoke.test.ts`, `npm run tauri:dev:stage`, `node scripts/tauri-dev-shell-ordinary-mixed-smoke.mjs` and both predecessor package commands below. Serialize all launches. Restore default staging even on failure.

### Task 8 — Verify unchanged boundaries and obtain separate approval

- **What** — Complete the Validation Gate, update guidance, and record commands, source identity, results, failed attempts, limitations, closure checks and rollback. Check default app and staged resources exclude the private driver, barriers, replay and probes. Keep route inventory at 64/214 commands, 7/24 events, 6/11 streams and 172 unavailable. Compare every Electron and Tauri outcome in order against T44. Each mode must report 19 matches, only the known `clean.toolbar` Browser gap and zero regressions, with overlap, offline operation, cleanup and matching measured source.
- **Pattern** — T50 report final verification and T44 workflow policy. The `clean.chat` row covers ordinary completion and reload only. No new comparison credit, baseline generation, edited predicates or relaxed protected checks.
- **Gotcha** — Independent code/security review must cover private IPC, authorization, database integrity, checkout confinement, process teardown, logs and packaging. Require a separate verifier to reproduce targeted races, pin drift controls, recovery and status counts, inspect the package and walkthrough evidence and compare both saved reports on the exact measured tree. Resolve and reverify findings. Only after technical PASS obtain separate named human approval for T51 mixed offline execution. Prior approvals do not transfer.
- **Validate** — Run the full gate below and `/verify`. Record a targeted red-to-green case for each admission order, the delayed capture race, the independent verdict and the named decision. Keep closure pending for any missing evidence or approval.

## Execution Strategy

- **Task shape** — High complexity across the supervised scheduler, SQLite, native trust boundary, React renderer and verification tooling.
- **Pattern** — Orchestrator-workers by module followed by evaluator-optimizer review and independent verification.
- **Agents** — Lead for decision, interface agreement, integration, test discovery and documentation. Independent test-author for each layer. Separate coders for Node, Rust, renderer and transport, proof tooling and private package. Mandatory code-review and distinct verifier. Named human security review is separate.
- **Orchestration** — Prefer a team when `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` and TeamCreate is available, otherwise parallel subagents in bounded waves.
- **Parallel decomposition and ownership** — Finish Task 1 first. Freeze private fields, lifecycle and test vectors. Task 2 authors own test files and demonstrate current failures. Tasks 3–5 can then proceed concurrently with exclusive runtime ownership of N, R, and S/src plus I/F respectively. Lead alone edits Vitest discovery and guidance. Task 6 owns replay scripts, pins and proof crate. Task 7 owns private package, probes and W drivers. Coordinate test handoffs, finalize source pins after integration and serialize shared staging, native runs and Task 8.
- **Rationale** — The two implementations must agree on committed lineage and timing. Independent behavioral tests and observation catch shared assumptions that a successful replay could miss.

## Execution Bounds

- **Work budget** — 30 minutes or 40 tool calls per implementation pass, whichever comes first. Record changed files, verified findings, digest, process or log, blockers and exact next command at each checkpoint. Monitor long-running checks across passes without duplicate launches.
- **Progress watchdog** — Stop after 10 minutes without a verified finding or completed checkpoint.
- **Blocked-stop condition** — After two failures of the same required dependency, record the blocker and smallest safe recovery. Preserve user work, restore staging and leave the affected gate open. No bypasses or unsupported substitute hosts.

## Validation Gate

Run from the repository root on an unlocked native macOS arm64 host with disposable fixtures and the approved offline proof dependencies. Run the Task 1 measurement before and after the gate. Check actual suite discovery, exit codes, original capability and configuration hashes, historical baselines and stage restoration. Use private log directories without changing the shell umask inherited by the test suite. The independent ordinary walkthrough and approvals are separate requirements.

```bash
set -e
export CARGO_NET_OFFLINE=true
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
restore_stage() {
  result=$?
  trap - EXIT
  npm run tauri:dev:stage || exit 1
  exit "$result"
}
trap restore_stage EXIT
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
node scripts/tauri-route-inventory.mjs --check
node scripts/vitest-electron.mjs run src/main/harness/supervisor.test.ts src/main/harness/supervisor.mixed.test.ts src/main/ipc/register.tasks.test.ts src/main/db/repos/chatContexts.test.ts src/main/db/repos/turns.test.ts src/main/tauri/devShellChat*.test.ts src/main/tauri/devShellOrdinary*.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellWorkspaceReview.test.ts
node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel*.test.tsx src/renderer/features/chat/sessionRecovery.test.ts src/renderer/ipc/ordinaryChat*.test.ts spikes/tauri-dev-shell/src/transport.test.ts
node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts scripts/tauri-dev-shell-stage.test.ts scripts/tauri-dev-shell-*-parity.test.ts scripts/tauri-dev-shell-*-smoke.test.ts scripts/tauri-route-inventory.test.ts scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts
cargo fmt --manifest-path "$manifest" --check
cargo test --locked --offline --manifest-path "$manifest"
cargo test --locked --offline --manifest-path "$manifest" --features workflow-comparison
cargo clippy --locked --offline --manifest-path "$manifest" --all-targets --features workflow-comparison -- -D warnings
npm run tauri:dev:stage
node scripts/tauri-dev-shell-ordinary-mixed-parity.mjs
node scripts/tauri-dev-shell-ordinary-concurrency-parity.mjs
node scripts/tauri-dev-shell-ordinary-fork-execution-parity.mjs
node scripts/tauri-dev-shell-ordinary-fork-parity.mjs
node scripts/tauri-dev-shell-ordinary-clear-parity.mjs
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
node scripts/tauri-dev-shell-ordinary-mixed-smoke.mjs
node scripts/tauri-dev-shell-ordinary-concurrency-smoke.mjs
node scripts/tauri-dev-shell-ordinary-fork-execution-smoke.mjs
node scripts/tauri-dev-shell-ordinary-fork-smoke.mjs
node scripts/tauri-dev-shell-ordinary-clear-smoke.mjs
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

**Rollback** — Stop only the owned disposable launch and discard its temporary profile. Check each affected path against the saved before/after manifest. Restore exact T50 originals and remove unchanged T51 additions only, preserving intervening user work and review evidence. Never reconstruct spent seeds or touch a live profile. No schema conversion. Restage, confirm two ordinary jobs still overlap and all child execution is exclusive again, then rerun the T49 and T50 replays, native packages and both comparisons.

## Acceptance Criteria

- [ ] Pre-code architecture and security GO recorded against verified T50 inputs, independent tests fail for the intended reasons, and rollback originals are preserved.
- [ ] Two ordinary tabs still work. One ordinary and one established child visibly overlap in both admission and completion orders with deterministic indices, ordered distinct events, correct budgets and exactly one final attention transition.
- [ ] Independent Send, Resume, Stop, Force stop, drafts, switching, active close, cancellation and natural settlement pass for both targets. A surviving owner stays working.
- [ ] Third, duplicate, two-child, stale, forged, replayed, substituted-session, cross-target, wrong-generation, cross-profile and cross-workspace attempts fail without unrelated writes. Pending and missing-session actions stay exclusive. Rejected attempts leave seeds untouched.
- [ ] Source loss, clear, detach, spent-empty, missing handle, child capture behind a newer sibling, reload, crash, restart, uncertain delivery and shutdown preserve isolation, one-shot claims, exact reconciliation and zero residue.
- [ ] Independent mocked and SQLite tests, all pinned Rust Anything proofs including strict Git, native macOS arm64 WebView evidence and separate ordinary walkthrough pass.
- [ ] All blocking gates and `/verify` pass. Both comparison modes retain 19 matches, one deferred Browser gap and zero regressions. Electron, all fixtures, shared contracts, hardening, native capabilities and T44 baseline remain unchanged.
- [ ] Independent technical PASS and separate named human approval recorded for the measured T51 scope. Browser remains deferred. Production Tauri remains **NO-GO**.
