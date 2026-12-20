# Plan — Tauri 50 — Offline Concurrent Conversation Streaming and Workspace Status Parity

## Ticket / Feature

Allow two different ordinary null-session conversations to stream synthetic replies concurrently in the launcher-owned disposable Development workspace of `npm run tauri:dev`, with independently controlled turns and Electron-compatible aggregate status.

**Planning only · High complexity · Architecture and security decision pending.** Tauri 41 Browser and Claude in Chrome remain deferred. Production Tauri remains **NO-GO**. No production root `src-tauri`.

### Scope and proposed decision for review before implementation

Keep the existing renderer, eight tabs, supervised Node sidecar and offline simulation label. Introduce a bounded set of jobs keyed by launch, workspace and context, each with an immutable run identity. Node schedules and persists. Rust authenticates the document and verifies ownership, ordered transitions and readback. The renderer projects the verified jobs. Serialize short admissions, writes and consistent observations while letting both synthetic replies progress independently. Require the Task 1 decision before changing the ownership model.

| Committed state and requested action | Proposed rule |
| --- | --- |
| Idle ordinary Send or eligible explicit Resume | Admit after fresh target-specific authorization and reservation. An ordinary sibling may enter under the same checks. |
| One ordinary job, including a stopping job | Allow one other eligible ordinary target. A duplicate context, replay or wrong owner fails immediately. |
| Two occupied slots | Reject further starts without queuing or spending a seed. Preserve independent Stop, Force stop, tab selection, drafts and confirmed active close. |
| Pending seed, executed fork Send, child recovery or fork Resume | Require exclusive workspace ownership from reservation through terminal verification. Reject overlap in either direction before claim. Keep T49 idle behavior. |
| Example source, orphan, ambiguous identity, foreign checkout or profile | Deny execution. Determine lineage from private committed records. A missing child handle or a public null projection cannot confer ordinary rights. Apply T49’s explicit spent-empty and cleared-child transitions only after validating their provenance. |
| Any job outstanding | Block create, rename, inactive close, either clear, fork creation and unrelated edits in UI and at both trust boundaries. A confirmed close of the exact active target is the sole narrow exception. Re-read before granting edits on idle. |

No new public command, event, stream, IPC bridge, schema, capability or permission. Keep Electron, preload, shared contracts, common transport, isolation, sandbox, typed error normalization and minimal native configuration intact. Exclude concurrent forks, arbitrary profiles, imported writes, provider execution including Claude Code and Codex, credentials, attachments, slash commands, external tools and network access. Never automatically send, retry, Resume, fork or consume a seed on selection, startup, reload or recovery.

## Affected Files

### Read before implementing

- [Migration roadmap](tauri-migration-plan.md#task-6--generate-bounded-child-plans-and-keep-dual-runtime-gates-green) 249–262, [ADR](../docs/adr/tauri-migration.md), [route backlog](../docs/tauri-route-parity.md#remaining-development-work) 123–167, [comparison rules](../docs/tauri-workflow-comparison.md#offline-simulated-chat), [approved Tauri 44 evidence](../reports/tauri-44-offline-integrations-settings-parity-implementation-report.md) and [baseline](../scripts/tauri-workflow/baseline.json).
- Completed evidence by phase — [25](../reports/tauri-25-offline-chat-history-and-conversation-tabs-implementation-report.md), [26](../reports/tauri-26-offline-conversation-tab-management-implementation-report.md), [27](../reports/tauri-27-offline-conversation-forking-and-history-clearing-implementation-report.md), [28](../reports/tauri-28-offline-message-streaming-and-cancellation-implementation-report.md), [29](../reports/tauri-29-offline-conversation-resume-and-session-recovery-implementation-report.md), [30](../reports/tauri-30-offline-forked-conversation-execution-and-session-isolation-implementation-report.md), [34](../reports/tauri-34-automated-electron-versus-tauri-workflow-comparison-and-regression-reporting-implementation-report.md), [38](../reports/tauri-38-offline-chat-composer-and-message-streaming-parity-implementation-report.md), [44](../reports/tauri-44-offline-integrations-settings-parity-implementation-report.md), [45](../reports/tauri-45-offline-conversation-resume-and-interruption-recovery-implementation-report.md), [46](../reports/tauri-46-offline-conversation-tab-management-and-isolation-implementation-report.md), [47](../reports/tauri-47-offline-conversation-history-clearing-and-retention-implementation-report.md), [48](../reports/tauri-48-offline-conversation-forking-and-seed-isolation-implementation-report.md) and [49](../reports/tauri-49-offline-forked-conversation-execution-and-seed-consumption-implementation-report.md). Reuse 25–27 for membership and persistence, 28–30 for stream and claim boundaries, 34/38 for real interaction and comparison, 45–48 for Resume, tabs, clear and source ownership, and 49 for exclusive irreversible seed use.
- Root `AGENTS.md`, `.claude/rules/{security,architecture,conventions}.md` (local rule location), `src/main/harness/AGENTS.md:20–22`, `src/renderer/features/chat/AGENTS.md:3–40`, `spikes/tauri-dev-shell/AGENTS.md:29–51,94–124`. Recheck local guidance before editing.
- Electron oracle in `src/main/harness/supervisor.ts:260–289,415–421,748–791,915–978,1014–1046` and `supervisor.test.ts:633–705,844–906` covers starting, active and finalizing contexts. `src/main/ipc/register.ts:1708–1954,2738–2810,2882–2897` covers scoped interruption, viewing history and active close. Read `src/main/db/repos/chatContexts.ts:122–154`, `turns.ts:85–137` and `events.ts:65–90` for claim, retention, reconciliation and order.
- Frozen contracts in `src/shared/ipc.ts:274–304,806–849,926–929,1103,1209,1270–1310`, `src/preload/index.ts:79–85,154–210` and `src/renderer/ipc/index.ts:83–138`. Follow existing private extension seams only.
- Below, `N` = `src/main/tauri`, `S` = `spikes/tauri-dev-shell`, `R` = `S/src-tauri/src`, `F` = `src/renderer/features/chat`, `I` = `src/renderer/ipc`.
- Reuse `N/devShellChatStreamState.ts:16–46` (already supports two reservations), `N/devShellChatForkStore.ts:96–116` (capacity), `N/devShellWorkspaceReview.ts:331–353`, `N/devShellWorkspace.ts:693–730,875–886` (snapshot and teardown), `R/chat_fork_stream.rs:120–155,186–219,262–318` (T30 idle intersection) and `R/chat_stream.rs:145–222,237–385` (frame validation). Keep fixture behavior unchanged.
- Guard against false passes using `N/devShellOrdinaryTabs.test.ts:262–307`, `F/ChatPanel.ordinaryTabs.test.tsx:189–304`, `scripts/tauri-workflow/ordinary-fork-execution.js:93–135`, `scripts/tauri-dev-shell-ordinary-fork-execution-smoke.mjs:331–359` and `scripts/tauri-dev-shell-git-staging-parity.mjs:125–146`.

### Modify

- Node job admission, ownership, reads, finalization and recovery in `N/devShellChatStream.ts:232–407,460–545,630–636,816–1158,1183–1340`, `N/devShellChatStreamStore.ts:201–222,365–420,486–538`, `N/devShellOrdinaryChat.ts:62–114`, `N/devShellSidecar.ts:1408,1597–1608,1868–1882,2147–2168,2362–2369,2492–2539,2738–2754`.
- Native admission, command and event verification in `R/broker.rs:138–239,354–375,1249–1276,4692–4725`, `R/supervisor.rs:470–545,1504–1628,2495–2554,2600–2787,4861–4909,5043–5072,5145–5163,7512–7566`, `R/ordinary_chat.rs:322–416,435–656,686–725,819–1267,1300 onward`. Register a private helper alongside ordinary chat in `R/lib.rs:21`.
- `S/src/transport.ts:899–978,1068–1087,1803–1825,1893–1922,2374–2530,2680–2822,2850–3060`, `F/useFixtureChatStream.ts:45–108,149–354,390–544,596–707`, `F/ChatPanel.tsx:668–735,754–839,900–965,1422–1545,1694–1738,2219–2239,2383–2475`, `F/FixtureChatComposer.tsx:20–115` for scoped controls and history.
- `vitest.config.ts:77–84`, `scripts/tauri-workflow/ordinary-tabs.js:197–227`, `scripts/tauri-dev-shell-ordinary-tabs-smoke.test.ts:251–293` for test discovery and the superseded sibling restriction. Narrow provenance work only in `scripts/tauri-dev-shell-ordinary-fork-execution-parity.mjs:38–164,248–258,332–354,486–545` subject to Task 1.
- `S/README.md:18–113`, `S/AGENTS.md:94–124`, `src/renderer/features/chat/AGENTS.md:3–40` and `docs/tauri-route-parity.md:123–168` for verified behavior, limitations and rollback.

### Create

- `N/devShellOrdinaryConcurrency.ts`, `R/ordinary_concurrency.rs`, `I/ordinaryChatConcurrency.ts` for bounded Node decisions, native validation and private renderer operations respectively.
- `N/devShellOrdinaryConcurrency.test.ts`, `N/devShellOrdinaryConcurrencyStore.test.ts`, `I/ordinaryChatConcurrency.test.ts`, `F/ChatPanel.ordinaryConcurrency.test.tsx`, native unit tests and additional cases in `S/src/transport.test.ts`. Keep all new tests discoverable by the normal gate.
- `S/ordinary-concurrency-rs/`, `scripts/tauri-dev-shell-ordinary-concurrency-parity.mjs` and matching `.test.ts`, plus reviewed replay inputs and source provenance under the new proof directory.
- `scripts/tauri-dev-shell-ordinary-concurrency-smoke.mjs`, matching `.test.ts`, `scripts/tauri-dev-shell-ordinary-concurrency-probe.cjs`, `scripts/tauri-workflow/ordinary-concurrency.{js,rs}` for private package evidence only.
- `reports/tauri-50-offline-concurrent-conversation-streaming-and-workspace-status-parity-implementation-report.md` for the pre-code decision, checkpoints, verification and approval.

## Ordered Tasks

### Task 1 — Freeze the approved input and decide the security boundary

- **What** — Verify T49 closure, the original replay and the hashes below. Inventory the dirty tree, preserve exact preimages of affected files including untracked files privately, and record additions separately. Document two admission race timelines, lock order, grant invalidation, close, status, recovery and proof preservation. Require an independent security review and an explicit recorded architecture GO for these two ordinary slots before any runtime or test edits. Stop on unresolved risk or provenance drift. This decision grants no closure approval.
- **Pattern** — T49 report lines 178–215 and `scripts/tauri-dev-shell-ordinary-fork-execution-parity.mjs:121–164`. T49 is measured over the actual working tree at HEAD `2c869481c8a94b62d67d76afd0d58deff752a92e`. Its rollback archive holds T48 originals.
- **Gotcha** — The approved T49 runner SHA-256 is `bb96910a115f7c058f745a58c7d5bd6be9ea9780dce62dffc00ca0e93fa8c8cb`. Its full-file pins cover integration sites this phase must edit. Before edits, establish a reproducible path to validate both the historical and current source sets in Task 6. No silent re-pinning.
- **Validate** — `git status --short --untracked-files=all`, `node scripts/tauri-route-inventory.mjs --check`, `shasum -a 256 scripts/tauri-dev-shell-ordinary-fork-execution-parity.mjs`, `CARGO_NET_OFFLINE=true node scripts/tauri-dev-shell-ordinary-fork-execution-parity.mjs` and the following from the repo root.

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

Expect 1,387 inputs, SHA-256 `90992682fc8768b8a5e30b01d7f69caae87b401b02733115b7c11f4cf0916a3c` at entry. Record a new count and digest at handoff. Keep these SHA-256 values unchanged throughout.

| Input | SHA-256 |
| --- | --- |
| Scenario catalog | `3fa050ff97b064e776e6c76ca6f4cf96794c560bb8f02b5fd02bdaaf934215c9` |
| T44 baseline | `d2b1d1c6ebb0ea156448482fc6e9c2a31ac427cef8556cf30e67d3a5bd7af3ff` |
| Route inventory | `ac20c380df1f48d024880bc976c5c8099bcd1d4fd50d78eb3212942d10ee235d` |
| Main capability | `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` |
| Tauri configuration | `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b` |

### Task 2 — Establish failing independent tests and preserve earlier coverage

- **What** — Independent authors build a deterministic scheduler with barriers at reservation, commit, delta and terminal receipt. Capture failing observable behavior on the T49 runtime before fixing it. Compare to Electron using mocked jobs and actual disposable SQLite using the existing schema. Exercise A→B and B→A admission/finish, simultaneous starts and finishes, failed second start, same-context race, third tab, missing grants, forged identities, replay, stale snapshots and crossed handles. Assert exact database changes, event order by owner, status counts and unaffected sibling state. Include retained/hidden rows, eight tabs, draft and Resume isolation, and both directions of every fork exclusion.
- **Pattern** — `src/main/harness/supervisor.test.ts:633–705,844–906`, `F/ChatPanel.ordinaryTabs.test.tsx:189–304` and `scripts/tauri-workflow/ordinary-tabs.js:197–227`.
- **Gotcha** — The T46 packaged switch case sends Enter expecting denial while Bravo streams. Replace only that obsolete expectation with a bounded wait for granted sibling Send and eligible Resume without activating either in that scenario. Keep draft, disabled edits, counts and interruption assertions. Test the revised driver against missing, delayed and wrong controls. Actually use both controls in T50 and try Enter on the blocked third tab. Preserve T46 unbound denial, T47 clear denial and T49 waiting-child denial.
- **Validate** — `node scripts/vitest-electron.mjs run src/main/harness/supervisor.test.ts src/main/tauri/devShellOrdinaryConcurrency*.test.ts src/renderer/features/chat/ChatPanel.ordinaryConcurrency.test.tsx src/renderer/ipc/ordinaryChatConcurrency.test.ts scripts/tauri-dev-shell-ordinary-tabs-smoke.test.ts`. A missing import or undiscovered suite is no behavioral evidence. Repeat green after Tasks 3–5.

### Task 3 — Admit, persist and reconcile two independent Node jobs

- **What** — Use a per-workspace coordinator in the supervised sidecar. Count starting, running, stopping and finalizing jobs until settled. Reserve the context, stream identity and budget before any await. Validate the private precondition, authenticated checkout, generation and exact retained state again inside each serialized transaction. Allocate the next index in commit order from all retained rows. Persist user event, title and first working transition atomically. Bind subsequent deltas and terminal updates to the exact turn ID, context, index and next sequence. Accept a streaming row below the global tail only if it is the latest owned turn for its context. Reject extra rows, hidden streaming owners, mixed lineages, unrelated writes, metadata drift or changes to immutable events.
- **Pattern** — `N/devShellChatStream.ts:816–1158,1240–1340`, `N/devShellChatStreamStore.ts:365–420,486–538`, `N/devShellChatForkStore.ts:96–116`, `N/devShellOrdinaryChat.ts:62–114`. Keep AsyncLocalStorage request correlation in `N/devShellSidecar.ts:2492–2539`. Never hold the admission lock for the whole reply.
- **Gotcha** — Reserve all pending prompts exactly once, then transfer each reservation to its committed row and remaining events. Preserve the existing 1–1,024 text bound, 32 turns, 128 events and 65,536 serialized UTF-8 bytes, including reverted, detached and original-width history. Check escaped and multibyte extremes, Resume envelopes and timeout headroom. Prove the T30 six-event budget, JSON prompt + 2,560 bytes, 320 per outstanding event and 128 overhead cover ordinary history or reserve more. Never truncate to fit. Release exactly once on rejection, cancellation or settlement.
- **Status** — Linearize accepted starts and finishes with the same coordinator. One committed first admission emits working. No intermediate finish, read or interruption changes it. The last terminal commit emits needs_attention exactly once even if a different context started the interval. Account for in-flight reservations and rejected starts without flicker or stuck working. Never mark an uncommitted start working. Validate exact changed-row counts (turn and user event plus applicable title/status, then one terminal row plus applicable error/status) and pre/post state, including unexpected trigger writes. Send correlated private commit evidence even when no public status changes. Preserve the existing explicit history acknowledgement to idle only after the final transition and a valid fresh view.
- **Recovery** — Replace single-row startup assumptions. Before IPC and scheduling, verify all abandoned owners, run the existing interrupted-chat reconciliation once, preserve every committed partial and event, and account for each affected workspace once. Prove 0, 1 and 2 rows and idempotent restart. Serialize guarded fallback snapshot and drain with writes. Retirement cancels only jobs of the retiring feed. On uncertain delivery invalidate affected authority, read committed state afresh and require explicit action. Keep a healthy sibling controllable. Never recreate a seed.
- **Validate** — `node scripts/vitest-electron.mjs run src/main/tauri/devShellOrdinary*.test.ts src/main/tauri/devShellChat*.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellWorkspaceReview.test.ts`.

### Task 4 — Authenticate scoped operations and verify concurrent readbacks

- **What** — Agree on a closed private payload and receipts before parallel edits. Serialize short list/history pairs and settlement observations. A consistent pair can authorize a target idle at both observations. Bind separate single-use Send and Resume grants to launch/profile, checkout lease, workspace, context, exact committed target history and latest eligible turn or absence, purpose, membership and lineage, retained history fingerprint, feed and sidecar generation. Bind the unique stream ID atomically at admission. Keep tokens native/private to the transport, deliver only validated preconditions to Node. Never trust renderer-provided session, provider, ownership or job metadata. No generic second admission.
- **Pattern** — `R/chat_fork_stream.rs:120–155,186–219,262–318`, `R/ordinary_chat.rs:435–656,819–1267`, `R/broker.rs:1249–1276,4692–4725`, `R/supervisor.rs:2495–2554,2600–2787,4861–4909` and `S/src/transport.ts:2374–2530,2680–2822`.
- **Gotcha** — A global history hash invalidates legitimate sibling progress. Dropping the hash permits unrelated edits. Keep the exact base and advance it only by independently verified, attributable commits. Validate immutable prefixes, retained counts, owner-specific sequence, first title, allowed status edges, timestamps, terminal payload and matching receipt. A read spanning commits must resolve to a proven ordered snapshot or fail closed. Reject unknown differences, regressions, gaps, repeated terminals and stale feed replies. Never assume the last workspace row owns a receipt.
- **Authority** — On winning admission spend every alternative for that target and all exclusive grants. Preserve distinct eligible sibling authority only across proved transitions. At capacity revoke remaining start grants. Require a fresh read after capacity returns, a target changes or delivery is uncertain. Never queue denied work. Retain strict idle readback. Key native stream handles by exact run and validate Stop, Force stop, expiry and close against that owner. Preserve ledger → streams → event feeds → workspace reviews lock order, with no blocking wait under these locks. Reject forged status, duplicate first/last and stale generation events. Test failed reservations and races between retirement, timeout and completion.
- **Validate** — `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml`, `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --features workflow-comparison` and `node scripts/vitest-electron.mjs run spikes/tauri-dev-shell/src/transport.test.ts src/renderer/ipc/ordinaryChatConcurrency.test.ts`.

### Task 5 — Project streams by conversation and close only the confirmed owner

- **What** — Render live and interrupted indicators independently. Permit a typed Send or explicit Resume only for the selected granted context. Preserve pending drafts on rejection and Resume. Clear only the successfully submitted draft revision. Merge verified committed rows by turn ID and original index with each job’s in-flight preview, avoiding duplication. Preserve sparse history, first titles and per-tab partials across rapid switches. Ignore delayed A→B→A callbacks by selection and run identity. Keep real Electron paths and all opt-in fixtures unchanged.
- **Pattern** — `F/useFixtureChatStream.ts:246–301,390–446,519–553,596–707`, `F/ChatPanel.tsx:684–719,816–839,1422–1542,1717–1735` and `src/main/ipc/register.ts:2738–2810`.
- **Gotcha** — Capture the exact job by context before any await. Never use the first map entry. Confirmation cancellation has no effect. On confirm, revalidate the same job, force only that job, verify committed terminal history, then perform one scoped detach while retaining turns and events. Revalidate the exact closed run if it completed naturally during confirmation. If replaced or uncertain, abort and require fresh interaction. Never grant general edit permission. Preserve sibling streaming, control handles, selection rules and last-tab replacement. Recheck missing-grant fallback and keyboard paths.
- **Validate** — `node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel*.test.tsx src/renderer/features/chat/sessionRecovery.test.ts src/renderer/ipc/ordinaryChat*.test.ts spikes/tauri-dev-shell/src/transport.test.ts` and `npm run tauri:dev:typecheck`.

### Task 6 — Prove decisions against TypeScript and preserve the prior proofs

- **What** — Use pinned offline Rust Anything 6.1.0 in a separate verification crate. Compare actual production TypeScript decision functions and authoritative Electron traces with the live Rust validators where applicable. For Node-only decisions identify independent verification-only Rust models explicitly. Cover admission, owner identity, sequence and interleaving, targeted interruption, status aggregation, reservations and transcript isolation. Separate the two-job and fork policy from Electron’s general behavior. Pin tools, source, integration call sites, lockfile, adapter, recordings, inputs and expected outputs. Fix nonzero corpus counts before running, include seed 50 fresh, recorded, boundary, malformed and independent cases, require zero drops and zero mismatches. Deliberately perturb each decision family and prove detection.
- **Pattern** — `scripts/tauri-dev-shell-ordinary-fork-execution-parity.mjs:38–164,248–258,332–354,486–545`. Preserve original T49 sources pin `1bf9784b7894c40b7251da5c1fc77eabcceb324284881e33689bea1243930d80`. For changed whole-file entries only, use reviewed reversible deltas to reconstruct the exact entry bytes in isolated scratch storage. Verify the original aggregate with all unchanged inputs live **and** independently pin the entire current integration set, helpers and call sites. Require both checks before and after every replay. Run the full differential against live implementations. Prove changes to either source set, reconstruction, anchors or runner fail. Keep verification reproducible without a local ignored archive. Stop for review if this cannot be achieved.
- **Gotcha** — Retain T49’s 49 recorded, 200 fresh, 100 perturbed (seed 49), 27 independent and 32 malformed cases, zero drops, and the eight expected fault counts in order (1, 8, 8, 1, 5, 5, 3, 1). Preserve its oracle, T33 strict Git verification and every earlier source pin. Check operative unique anchors including `appendOrdinaryFork`, `requireStream(!provider && ordinaryCanStart(ws, contextId));`, `idx: ws.turns.length,`, Resume and native ticket/start instrumentation. No dead code for extractors, source alternatives, dynamic repinning or skipped suites. No changes to common IPC files to work around pins.
- **Validate** — `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-*-parity.test.ts`, `CARGO_NET_OFFLINE=true node scripts/tauri-dev-shell-ordinary-concurrency-parity.mjs`, `CARGO_NET_OFFLINE=true node scripts/tauri-dev-shell-ordinary-fork-execution-parity.mjs` and `npm run tauri:dev:git-staging:parity`. Run all prior replays in the gate.

### Task 7 — Demonstrate real overlap, failure isolation and cleanup

- **What** — Build a private macOS arm64 package from the measured sources with the existing disposable launcher. Verify app, sidecar and native module architecture. Exercise actual WebView inputs and controls. Collect independent evidence from the renderer, authenticated frame/status observer and consistent read-only SQLite snapshots. Use bounded barriers in test instrumentation only to prove two simultaneous committed streaming rows and partial replies on both before either terminal. Demonstrate A/B/A or B/A/B frame interleaving, both finish orders and simultaneous release. Check no premature attention or idle, one working and one final needs_attention per busy interval. Never credit two sequential transcripts.
- **Pattern** — `scripts/tauri-dev-shell-ordinary-fork-execution-smoke.mjs:331–359`, associated probe and `scripts/tauri-workflow/ordinary-fork-execution.js:93–135`. Keep fault injection and observation outside distributed code, normal staging, capabilities and comparison scenarios. Fail on missing evidence, skipped observations, wrong package, instrumentation leakage, unsupported host or timeout.
- **Gotcha** — Prove independent graceful and forced stops in either tab, explicit interrupted Resume during sibling progress, close/cancel and natural completion during confirmation. Assert distinct drafts, histories, tabs, title and retained detached events. Reject third and duplicate Sends, crossed controls, expired grants, unauthorized metadata and mixed fork execution. Exercise ordinary-first and fork-first races, then idle T49 first Send, subsequent Send and Resume with exactly one claim and no restoration.
- **Fault matrix** — Reload or retire the document, kill the sidecar before/after either admission commit, during both streams, just before/after each terminal commit and after commit before acknowledgement. Save consistent disposable snapshots including committed WAL state before replacement and cleanup. Compare startup against the precise committed rows. Verify no phantom turns, double-finalization, reused IDs, lost partials, stale callbacks or automatic work. Repeat restart, explicitly Resume each eligible owner and check status once. Test shutdown during two active jobs, bounded drains, no child processes, dangling listeners, open handles, leases, temporary roots or profiles. Keep evidence sanitized to counts, digests, assertion outcomes and architecture. Never print prompts, tokens, private paths or raw payloads.
- **Validate** — `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-ordinary-concurrency-smoke.test.ts scripts/tauri-dev-shell-ordinary-tabs-smoke.test.ts`, `npm run tauri:dev:stage`, `node scripts/tauri-dev-shell-ordinary-concurrency-smoke.mjs`, `node scripts/tauri-dev-shell-ordinary-fork-execution-smoke.mjs` and `node scripts/tauri-dev-shell-ordinary-tabs-smoke.mjs`. Restore ordinary staging even on failure.
- **Separate walkthrough** — Run `npm run tauri:dev` with no fixture, comparison or instrumentation flags. In Development create distinct tabs, send two different synthetic prompts, switch during both, verify indicators and third-tab denial, interrupt one and explicitly Resume while the other progresses. Exercise Force stop, cancel then confirm active close and check the surviving reply, drafts and final status. Reload and inspect histories. Repeat launches as needed for timing. Quit and verify cleanup. Record observed steps and any blocked steps. A locked desktop leaves the walkthrough pending.

### Task 8 — Verify regression boundaries and obtain separate review

- **What** — Run the full gate below on one measured source set. Restore default staging and verify the normal package excludes private drivers. Compare every ordered Electron and Tauri outcome in both modes with the approved T44 baseline. Retain sanitized report hashes, counts and cleanup results. Update the affected guidance and implementation report with limits, evidence, deviations, residual risks and rollback. Recompute file hashes including untracked additions after final edits.
- **Pattern** — `reports/tauri-49-offline-forked-conversation-execution-and-seed-consumption-implementation-report.md:178–215` and `docs/tauri-route-parity.md:123–168`.
- **Gotcha** — No baseline regeneration, comparison approval, changed predicates or new protected credit. Existing `clean.chat` never proves concurrency. Require independent code/security review and a separate technical verifier to reproduce targeted races, pin checks, overlap and aggregate status evidence, inspect native and walkthrough results, compare both reports and attest the exact source digest. Resolve and reverify findings. Obtain separate named human security approval for T50 disposable concurrency only after technical PASS. Sebastian Romero’s T49 approval applies solely to T49.
- **Validate** — `npm run tauri:compare`, `npm run tauri:compare -- --with-rust`, `bash ci/harness-gates.sh`, `git diff --check` and `/verify` with the evidence below. Report incomplete checks explicitly.

## Execution Strategy

- **Task shape** — High-risk, cross-cutting private IPC, native validation, SQLite transactions, renderer state and supervised process recovery.
- **Pattern** — Orchestrator-workers with parallelization by module, followed by evaluator-optimizer review and independent verification.
- **Agents** — Lead owns decision, interface agreement, integration, evidence and docs. One coder per module and independent test-author per module. A code-review agent and separate verifier are mandatory. Human approval is separate.
- **Orchestration** — Prefer a team if `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` and TeamCreate is available. Otherwise use parallel subagents in bounded waves. Never share mutable stage, package or profile directories between verification runs.
- **Parallel decomposition + file ownership** — Task 1 first. Freeze the private message fields, transitions and test vectors, then Task 2 independent red tests. Task 3 coder owns N, Task 4 coder owns R, Task 5 coder owns S/src, I and F including the client half of Task 4. Test authors own separate test files, with native tests handed to the Rust owner for integration. Lead owns Vitest discovery. Task 6 proof owner controls only replay scripts and proof crate. Task 7 evidence owner controls only package, probe and workflow drivers including T46. Finalize source pins after integration, serialize native runs and Task 8. Reviewers do not author their own evidence.
- **Rationale** — Separate tests expose disagreement between scheduler, native verifier and renderer. A single integration owner keeps the status and recovery rules consistent.

## Execution Bounds

- **Work budget** — 30 minutes or 40 tool calls per implementation pass, whichever comes first. Record task, changed files, source digest, completed checks, active process or result location, blockers and exact next command in the report. Monitor long checks across passes without duplicate runs.
- **Progress watchdog** — Stop after 10 minutes without a verified finding or completed checkpoint.
- **Blocked-stop condition** — After two failures of the same required dependency record evidence and the smallest safe recovery step. Preserve user work, restore default staging after owned runs and leave affected gates open. No bypasses, unattended retries or unsupported substitute platforms.

## Validation Gate

Run from the repository root after all tasks on an unlocked native macOS arm64 host. Use the approved offline dependencies and disposable profiles. Require actual successful test discovery and a successful default-stage restore. Record the result of each command. The entry identity check, separate ordinary walkthrough and independent review remain required.

```bash
set -e
export CARGO_NET_OFFLINE=true
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
trap 'npm run tauri:dev:stage' EXIT
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
node scripts/tauri-route-inventory.mjs --check
node scripts/vitest-electron.mjs run src/main/harness/supervisor.test.ts src/main/ipc/register.tasks.test.ts src/main/db/repos/chatContexts.test.ts src/main/db/repos/turns.test.ts src/main/tauri/devShellChat*.test.ts src/main/tauri/devShellOrdinary*.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellWorkspaceReview.test.ts
node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel*.test.tsx src/renderer/features/chat/sessionRecovery.test.ts src/renderer/ipc/ordinaryChat*.test.ts spikes/tauri-dev-shell/src/transport.test.ts
node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts scripts/tauri-dev-shell-stage.test.ts scripts/tauri-dev-shell-*-parity.test.ts scripts/tauri-dev-shell-*-smoke.test.ts scripts/tauri-route-inventory.test.ts scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts
cargo fmt --manifest-path "$manifest" --check
cargo test --locked --offline --manifest-path "$manifest"
cargo test --locked --offline --manifest-path "$manifest" --features workflow-comparison
cargo clippy --locked --offline --manifest-path "$manifest" --all-targets --features workflow-comparison -- -D warnings
npm run tauri:dev:stage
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

Check the unchanged hashes in Task 1 and all historical baselines. Confirm 64/214 commands, 7/24 events, 6/11 streams and 172 unavailable routes. Require the same 20 ordered outcomes per mode, 19 matches, one known `clean.toolbar` Browser gap and zero regressions. Preserve project registration, project-folder and worktree lifecycle, tabs, clear and fork, Files, Changes, Usage, Metrics, GitHub pickers, Settings, terminal and all fixture modes.

**Rollback** — Stop and discard only the owned disposable launch. Compare current hashes with the Task 1 manifest, restore only T50 changes from verified T49 preimages and remove only unchanged T50 additions. Preserve intervening work and evidence. Never restore a claimed seed or open a live profile. No schema conversion. Restage, verify prior single-stream behavior including T46, replay T49, rerun the fork package and both comparisons.

## Acceptance Criteria

- [ ] Pre-code architecture/security GO, input identity, backup manifest, independent failing tests and scope recorded.
- [ ] Two distinct ordinary replies visibly overlap. Both completion orders, simultaneous completion, duplicate/third rejection, deterministic indices, retained budgets and exact status edge counts pass.
- [ ] Scoped Stop, Force stop, confirmed active close, cancellation, tab switching, isolated drafts and explicit sibling Resume pass. Unrelated edits are denied while busy.
- [ ] Unauthorized, forged, stale, replayed, wrong-generation, cross-profile, cross-workspace and cross-conversation operations fail without unrelated changes. T49 forks remain exclusive and claims irreversible.
- [ ] Independent mock and SQLite tests cover races, uncertain delivery, reload, retirement, crash windows, exactly-once reconciliation, no automatic execution and zero residue.
- [ ] Rust Anything and all prior proofs, strict source checks, packaged arm64 WebView evidence and an ordinary walkthrough pass independently of comparison credit.
- [ ] All Validation Gate checks including `bash ci/harness-gates.sh` and `/verify` pass. Both modes retain 19 matches, one deferred Browser gap and zero regressions. Electron, shared contracts, hardening and native capabilities remain unchanged.
- [ ] Independent technical PASS and separate named human security approval recorded for this measured disposable phase. Browser remains deferred. Production Tauri remains **NO-GO**.
