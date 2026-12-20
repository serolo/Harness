# Plan — Tauri 49 — Offline Forked Conversation Execution and Seed Consumption

## Ticket / Feature

In unflagged `npm run tauri:dev`, let a user explicitly send the first message in an eligible Tauri 48 fork, then stream, interrupt, continue and Resume that child independently in the original disposable Development workspace.

**Planning only.** The recommendations below require a separate architecture and security decision before implementation. The approval for Tauri 48 covered draft-only children. It does not authorize claiming a seed. Tauri 41 Browser, including Claude in Chrome, stays deferred. Production Tauri remains **NO-GO**. No production root `src-tauri`.

### Proposed decision for Task 1

Keep the existing renderer, private Tauri transport, Rust supervisor, authenticated Node sidecar, SQLite repositories and deterministic Development reply. Introduce no new public route, flag, table, migration, external process or native permission. Separate the first Send from ordinary Send at every layer. Only Node may read or claim the saved seed, select session metadata, synthesize provider behavior or reconcile storage. Rust can validate the resulting identities and authorize one exact operation. The renderer chooses a visible tab and bounded literal prompt.

Electron's workspace-scoped `ChatContextsRepo.claimForkSeed` is the authority. The winner receives the original row and the update clears all four seed fields before provider startup. Use a separate durable claim transaction as in Tauri 30. Keep its fixed Delivery tab, provider selector and two-stream behavior confined to its own fixture. Reuse Tauri 48's private source fingerprint and attached owner hash, including the corrected cleared-to-sibling regression. Keep ordinary non-fork conversations explicitly null-session.

**Proposed synthetic identity.** Use a reserved child-only namespace disjoint from the Tauri 48 example and older fixtures. For example, Node derives `child49-` plus the lowercase SHA-256 of UTF-8 `harness/offline49/` followed by the child's canonical UUIDv7. Pin literal vectors, length, byte limits and null handling before coding. Accept a handle only for its original child. A missing handle or provider echo of the source means no child session. Reject unrelated handles, including a sibling's valid marker. Never assign the parent's marker to a child turn or emit it in a stream. Keep validated child identity and inherited synthetic metadata in the disposable store. Check the real rows before projecting the child metadata to the ordinary renderer's null tuple and empty started-session string. Keep the existing example and pending-tab contract intact. No marker, display text, label, tab index or projected null field alone proves authority.

### Committed states and recovery

| Last durable state | Expected behavior on verified readback |
| --- | --- |
| Eligible pending child | Exact unconsumed seed and no turns, including hidden rows. A fresh explicit first Send is possible only while the original completed example is live, visible, intact and unmodified. |
| Claimed, no first turn | Only the selected child's seed fields changed. The empty tab requires a fresh ordinary null-session Send. Never re-arm, reconstruct or reuse the source. |
| Child turn saved before a handle | Retain its own inherited harness and model, null handle, literal prompt and any committed fragments. Reconcile an abandoned stream once. A later explicit Send or eligible Resume uses bounded child-only text. |
| Child handle committed | Continue solely from the latest visible child turn. Preserve identity and transcript through switching, rename, reload, Stop, Force and sidecar replacement. Never fall back to an earlier or workspace-wide session. |
| Source cleared or closed | Unclaimed children remain draft-only permanently, even if renamed or a similar source reappears. A child that already has its own committed turn remains independent. A consumed empty child remains ordinary. The cleared parent follows Tauri 48's ordinary null-session behavior. |
| Executed child cleared | Retain original rows, clear stamps and charges. Remove Resume and all child continuity from the emptied tab. A fresh explicit Send starts ordinary null-session history. Never return to pending. |
| Workspace clear | Idle confirmation hides all eligible turns, including detached ones. Preserve tabs, drafts and unclaimed fields. The original source is no longer eligible. No old session or recovered text can reappear. |
| Ambiguous delivery | Retire every grant, show Refresh and verify the entire committed state. A lost response permits only complete reachable outcomes. An observed commit or started frame rules out its predecessors. Reject partial mutations, rollbacks of observed state or resurrection. |

Preserve one example per launch, eight tabs and **one synthetic stream per workspace**. No new ability to reorder tabs. Respect authoritative ordering after edits, gaps and closes. Keep the visible example draft-only. Never automatically claim, fork, send, retry or Resume on opening a workspace, reading, reloading, changing tabs or recovering. No nested forks. Exclude real Claude Code or Codex execution, credentials, network, external tools, attachments, slash commands, real or imported profile writes and live profiles. Preserve other workspaces and every previous fixture mode.

## Affected Files

Paths relative to the repo. `N` = `src/main/tauri`, `F` = `src/renderer/features/chat`, `I` = `src/renderer/ipc`, `S` = `spikes/tauri-dev-shell`, `R` = `spikes/tauri-dev-shell/src-tauri/src`, `W` = `scripts/tauri-workflow`. Lines refer to the approved Tauri 48 working tree.

### Read before implementing

- Root `AGENTS.md`, `.claude/rules/{security,architecture,conventions}.md` (the referenced `.Codex/rules` is absent), `F/AGENTS.md:3–83`, `S/AGENTS.md:8–45,85–131` and `.claude/commands/verify.md`. Preserve sandbox, context isolation, disabled Node integration, typed errors and the frozen bridge.
- [Migration roadmap](tauri-migration-plan.md#task-6--generate-bounded-child-plans-and-keep-dual-runtime-gates-green) 249–262, [ADR](../docs/adr/tauri-migration.md), [route backlog](../docs/tauri-route-parity.md#remaining-development-work) 123–167, [comparison rules](../docs/tauri-workflow-comparison.md#offline-simulated-chat), [approved Tauri 44 evidence](../reports/tauri-44-offline-integrations-settings-parity-implementation-report.md) and [baseline](../scripts/tauri-workflow/baseline.json).
- Completed evidence by phase — [25](../reports/tauri-25-offline-chat-history-and-conversation-tabs-implementation-report.md), [26](../reports/tauri-26-offline-conversation-tab-management-implementation-report.md), [27](../reports/tauri-27-offline-conversation-forking-and-history-clearing-implementation-report.md), [28](../reports/tauri-28-offline-message-streaming-and-cancellation-implementation-report.md), [29](../reports/tauri-29-offline-conversation-resume-and-session-recovery-implementation-report.md), [30](../reports/tauri-30-offline-forked-conversation-execution-and-session-isolation-implementation-report.md), [34](../reports/tauri-34-automated-electron-versus-tauri-workflow-comparison-and-regression-reporting-implementation-report.md), [38](../reports/tauri-38-offline-chat-composer-and-message-streaming-parity-implementation-report.md), [44](../reports/tauri-44-offline-integrations-settings-parity-implementation-report.md), [45](../reports/tauri-45-offline-conversation-resume-and-interruption-recovery-implementation-report.md), [46](../reports/tauri-46-offline-conversation-tab-management-and-isolation-implementation-report.md), [47](../reports/tauri-47-offline-conversation-history-clearing-and-retention-implementation-report.md) and [48](../reports/tauri-48-offline-conversation-forking-and-seed-isolation-implementation-report.md). Reuse 25–27 for membership and persistence, 28–30 for stream and claim boundaries, 34/38 for real interaction and comparison, 45–48 for Resume, tabs, clear and source ownership.
- `src/shared/ipc.ts:274–300,806–849,926–929,1103,1205–1210,1270–1310`, `src/preload/index.ts:154–206`, `I/index.ts:83–138`. Reuse list, history, creation, fork, rename, close, clear, `turn:start`, `turn:interruptContext`, `turn:forceInterruptContext` and `workspace:status`. No changes to shared, Electron IPC, preload or common transport.
- `src/main/ipc/register.ts:1789–1820,1884–1963,2845–2872` and `register.tasks.test.ts:385–598,734–817`. Compare winner-only claims, retry rejection and parent echo handling. `src/main/db/repos/chatContexts.ts:66–94,155–200`, `turns.ts:104–215,236–285`, `events.ts:65–90` supply scoped conditional updates, persistence and retention.
- `N/devShellChatForkStream.ts:8–137`, `N/devShellChatForkStore.ts:93–116`, `N/devShellChatForkStream.test.ts:23–158`, `N/devShellOrdinaryChat.ts:18–100`, `N/devShellOrdinaryFork.ts:14–205`, `N/devShellOrdinaryTabs.ts:24–63`, `N/devShellOrdinaryClear.ts:1–49`. Keep checkout/lease checks, first-launch emptiness and one startup reconciliation before any traffic. Never import the fixed position or name check into ordinary execution.
- `N/devShellChatResume.ts:20–64`, `N/devShellOrdinaryResume.ts:1–38`, `src/shared/sessionRecovery.ts:22–65,77–191`, `I/ordinaryChatResume.ts:1–23`, `I/ordinaryChatFork.ts:10–161`, `R/chat_stream.rs:25–38,149–225,237–383`, `R/chat_fork_stream.rs:35–95,227–318`. Study the different null-session and fixed-provider assumptions.
- `scripts/tauri-dev-shell-ordinary-{resume,clear,fork}-parity.mjs` source extraction and `scripts/tauri-dev-shell-ordinary-fork-smoke.mjs:17–86,184–315`, `W/ordinary-fork.rs:5–251,258–310`, `scripts/tauri-dev-shell-ordinary-fork-probe.cjs:120–345`. Preserve the existing Rust Anything source pins, reservation ordering, independent barrier copies and cleanup.

### Modify

- `N/devShellChatStream.ts:92–190,227–375,424–501,590–679,701–975,977–1090` and `N/devShellChatStreamStore.ts:76–177,193–254,347–530` for ordinary child transactions, retention and private reads. `N/devShellSidecar.ts:917–964,1584–1593,2126–2154,2459–2511` and `N/devShellSidecar.test.ts:110–126,3594–3735` for authenticated dispatch.
- `R/ordinary_chat.rs:14–89,103–234,265–512,535–555,710–935,1210–1520`, `R/broker.rs:172–229,1218–1259,4677–4708`, `R/supervisor.rs:506–525,1501–1625,2597–2759,4840–4890,7480–7565` for exact authorization, frame observation, recovery and inline tests.
- `S/src/transport.ts:984–1005,1721–1735,2289–2431,2636–2784,2892–2901` and `S/src/transport.test.ts:4130–4218,4550–4785` for private child bindings and direct denial. `F/ChatPanel.tsx:678–709,873–948,1490–1519,1661–1705,1863–1897,2412–2448`, `F/useFixtureChatStream.ts:46–102,129–160,192–245,317–454,514–588` and `F/FixtureChatComposer.tsx:21–110` for consent, settlement and drafts.
- `vitest.config.ts:75–86` for script discovery. `W/ordinary-fork.js:58–70,145–190,229–289,314–362,404–416` and `scripts/tauri-dev-shell-ordinary-fork-smoke.test.ts:312–364` for the reviewed distinction between eligible and orphaned child controls. Do not change its zero-execution checks.
- `docs/tauri-route-parity.md:145–165`, `F/AGENTS.md:28–40,74–83`, `S/AGENTS.md:34–42,85–116` and `S/README.md:52–95,186–216`. No new inventory entry. The existing offline streaming group already covers this route.

### Create

- `N/devShellOrdinaryForkExecution.ts` for pure decisions and `N/devShellOrdinaryForkExecutionStore.ts` for transaction helpers. `I/ordinaryChatForkExecution.ts` for private typed callbacks.
- `N/devShellOrdinaryForkExecution.test.ts`, `N/devShellOrdinaryForkExecutionSqlite.test.ts`, `F/ChatPanel.ordinaryForkExecution.test.tsx`, `I/ordinaryChatForkExecution.test.ts`.
- `S/ordinary-fork-execution-rs/` with locked replay crate, reference adapter and independent samples. `scripts/tauri-dev-shell-ordinary-fork-execution-parity.mjs` and its `.test.ts`.
- `scripts/tauri-dev-shell-ordinary-fork-execution-smoke.mjs`, its `.test.ts`, `scripts/tauri-dev-shell-ordinary-fork-execution-probe.cjs` and `W/ordinary-fork-execution.{js,rs}` for private verification only.
- `reports/tauri-49-offline-forked-conversation-execution-and-seed-consumption-implementation-report.md` during implementation for the pre-code decision, checkpoints, proof receipts, review and approval.

## Ordered Tasks

### Task 1 — Freeze the approved inputs and decide the security boundary

- **What to do.** Before implementation code or test edits, record the lead's and an independent technical security reviewer's explicit **GO for bounded synthetic child execution only** or **NO-GO** in the new report. Review the state table, identity encoding, witnesses after detachment, authority lifetime, cancellation points, output limits, lost delivery and rollback. Explain why automatic seed retry, renderer-supplied sessions, ordinary generic starts on seeded children, opening fixture provider access and one transaction spanning claim and execution are unsafe. If proof of ownership or irreversibility fails, leave execution denied. Final named human approval is a separate closure requirement.
- **Pattern.** [Tauri 48 report](../reports/tauri-48-offline-conversation-forking-and-seed-isolation-implementation-report.md) Tasks 1–2 and Checkpoints 5–7, [Tauri 30 evidence](../reports/tauri-30-offline-forked-conversation-execution-and-session-isolation-implementation-report.md) 40–58. Record actual review identities, proposal and any deviations before opening the implementation path.
- **Gotcha.** At planning, `codex/tauri-08-workspace-lifecycle` at `2c869481c8a94b62d67d76afd0d58deff752a92e` had 134 modified and 728 untracked files before this plan. HEAD alone cannot reconstruct this tree. Preserve an owned copy of the affected preimages and file manifest. Investigate drift. Never reset, clean or bulk-stage earlier work.
- **Validate.** Run `git status --short --untracked-files=all`, `git rev-parse HEAD`, `uname -sm`, `df -h .`, `node -v`, `rustc -V`, `cargo -V`, `cat spikes/tauri-dev-shell/src-tauri/resources/dev-shell/stage-manifest.json`, the digest below, inventory and gate checksum commands. Inspect private smoke instrumentation anchors. Run `node scripts/vitest-electron.mjs run src/main/ipc/register.tasks.test.ts src/main/tauri/devShellChatForkStream.test.ts src/main/tauri/devShellOrdinaryFork*.test.ts src/renderer/features/chat/ChatPanel.ordinaryFork.test.tsx src/renderer/features/chat/ChatPanel.fixtureForkStream.test.tsx`. Require the recorded decision before Task 2.

| Approved input | SHA-256 |
| --- | --- |
| 1,364 Tauri 48 source files | `7c65c48682620e43f3882cb9c23a690590cff9f784a8070e4ada15af7fb44891` |
| Tauri 44 baseline | `d2b1d1c6ebb0ea156448482fc6e9c2a31ac427cef8556cf30e67d3a5bd7af3ff` |
| Ordered scenarios | `3fa050ff97b064e776e6c76ca6f4cf96794c560bb8f02b5fd02bdaaf934215c9` |
| Tauri 48 inventory | `ac20c380df1f48d024880bc976c5c8099bcd1d4fd50d78eb3212942d10ee235d` |
| Main capability | `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` |
| Native configuration | `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b` |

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

### Task 2 — Agree private bindings and reproduce the denied first Send

- **What to do.** Freeze exact positive and negative vectors before parallel work. The public start stays `{workspaceId, contextId, prompt, attachments: [], sessionId: null}` for a bounded literal prompt. No fork flag, provider, model, path, raw seed or recovery text from the WebView. Use a private, strictly parsed child token on the existing start envelope. Distinguish first Send, continued Send and Resume by the operation pinned to that token. Use the existing Resume source field only for Resume, exactly matching the latest eligible interrupted turn and canonical follow-up. Keep all legacy argument shapes and error normalization.
- **Pattern.** Mirror `R/broker.rs:172–229` and `S/src/transport.ts:2289–2431,2636–2675`. After an ordered list then history, issue a bounded private `ordinaryChildTokens` array of exact `{contextId, intent, expectedLatestTurnId, token}` records. Limit to one first action per eligible pending tab, or one Send and at most one Resume per live executed child. `expectedLatestTurnId` is null only on first Send. Only `ordinaryChildToken` travels back on the private start envelope. Do not issue an ordinary Resume grant alongside a child Resume grant. Use separate unpredictable 128-bit tokens per operation, disjoint from all other grants. Capture the authenticated read, child ID, latest turn or absence, source ID, source owner and immutable digest for first Send, exact ordered membership, history fingerprints, original checkout, feed and generation. One reservation spends the whole read. Acquire fresh grants for all eligible siblings on the next verified readback, even if their visible data did not change. Strip entries before public history or proof capture.
- **Gotcha.** Node receives only a Rust-constructed, mutually exclusive ordinary child precondition over the authenticated channel. Bind its exact selectors and read revision to the Node snapshot, including the main feed behind the stream owner `main`. Never forward native tokens. Validate null, absent, malformed, duplicate, mixed, stale and cross-mode fields independently. No downgrade to unbound Send.
- **Validate.** Register both new script tests in Vitest. Independent authors first run `node scripts/vitest-electron.mjs run src/main/tauri/devShellOrdinaryForkExecution.test.ts src/renderer/features/chat/ChatPanel.ordinaryForkExecution.test.tsx` on the pre-runtime tree. Record genuine behavioral failures through loaded interfaces. Preserve unbound denials and rerun green after integration. Validate legacy denial suites with `node scripts/vitest-electron.mjs run src/main/tauri/devShellSidecar.test.ts spikes/tauri-dev-shell/src/transport.test.ts`.

### Task 3 — Claim once and execute in the supervised Node owner

- **What to do.** Under the existing workspace guard, parse and capture immutable fields synchronously, reserve one job and invalidate competing reads. Verify the authenticated launch, DB, lease, checkout, feed, generation, job phase, retirement, abort signal and full committed snapshot at admission, inside each transaction and before commit. Race against edits, clears, closes, starts, Resume, navigation and replacement. Reject invalid requests before spending a seed or allocating a job to a stale owner.
- **A — Claim.** Resolve the empty pending tab by UUID. Check the exact retained Tauri 48 source by turn ID, live attachment and pinned owner, workspace, original row and ordered events, completion, latest visibility, absence of a stamp, matching pending tuple and no child turns. Reject ordinary, detached, cleared, substituted, task or nested sources. Check storage headroom before claim. Call `new ChatContextsRepo(tx).claimForkSeed(childId, workspaceId)` once inside its own guarded transaction. The winner must exactly equal the validated pending row. Confirm only that child's fork flag and three initial fields cleared, one change including triggers, no status, title, turn or event edits. Commit before any simulated execution. A loser or lost authority cannot launch.
- **B — Admit.** Revalidate the exact post-claim state, recheck capacity and require the same active reservation. Only the in-memory winner supplies first execution's source, harness and model. Commit one next-index turn with the literal prompt, inherited synthetic harness/model, null child session initially, one user event and working status. Preserve explicit titles and the original ordinary Untitled rule. Never persist the parent's session as the child's session. Continued Send and Resume skip A and select only that child's latest committed visible history.
- **C — Capture and stream.** Exercise a real deterministic synthetic branch decision in Node. Prove the winner's source is used once by that operation. Validate the independently derived child handle before persisting it. Exercise missing and echoed handles separately from rejected foreign ones. Emit ordered started, delta and terminal behavior through the normal Development path. Enforce empty projected started-session, exact turn identity and existing liveness, deadline, Stop, Force, retirement and final status semantics. Interrupted replies retain their partial text. Never strand a working row or steal a sibling's job.
- **Recovery.** Project only `ordinaryTabTurns(unrevertedTurns(ws), childId)`. For missing metadata use `projectResumeHistory` then `prepareSessionRecoveryPrompt` for both Send and explicit Resume. Preserve role boundaries and text limits. Keep expanded prompts in Node memory only. Reject corrupt metadata instead of treating it as missing. No workspace fallback. On process restart reconcile interrupted chats once before accepting traffic and emit no automatic turn.
- **Storage.** Bound SQL types and bytes before parsing. Validate the actual child records and all retained rows before passing a normalized validation copy to pinned Tauri 48 checks. Do not classify every non-null session as the example. Include private, bounded child evidence in broker reads, including after clear or detach. Rust must pin the original child association and compare it on later reads. Never use a digest of an unverified row as authority. Never normalize the underlying database, quota accounting or equality comparison. Fingerprint immutable child rows and ordered events with separate owner and clear state. Preserve attached identity after a clear and pin the old association across authorized detachment. Validate changed or missing hidden rows even on restart. Keep original indices, timestamps, previous stamps, checkpoint references and charges after close or clear. Preserve 32 retained turns, 128 events and 65,536 bytes, reserving maximum handle, detached-ID width, prompt, deltas and error overhead. Compare complete pre/post state and transaction-local change counts to catch trigger writes.
- **Pattern.** `N/devShellChatStream.ts:227–309,592–679,701–975`, `N/devShellChatStreamStore.ts:197–254,296–320,347–530` and the repository CAS. Keep ordinary eligibility independent of Tauri 30's `tabs[2]`, label and provider. Revalidate at eight tabs without invoking a creation-capacity predicate. Cancellation before A commits rolls back. After A it never restores the seed. Serialize close/clear with A–C. Never charge one child's claim to another child.
- **Gotcha.** Keep the Tauri 48 guard in the operative unbound path with its exact indentation. Both pending and executed child paths require private authorization, including after a process restart. Distinguish spent-empty and cleared-to-ordinary by authoritative transitions. Do not allow null-projected live child rows to fall through to generic execution.
- **Validate.** `node scripts/vitest-electron.mjs run src/main/db/repos/chatContexts.test.ts src/main/db/repos/turns.test.ts src/main/tauri/devShellChat*.test.ts src/main/tauri/devShellOrdinary*.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellWorkspaceReview.test.ts`. Use real disposable SQLite, independent mocked admission, lost leases, racing CAS, tampering and extra-write triggers. Require exact retained state and zero real provider calls.

### Task 4 — Lock admission, stream observations and native readback to one transition

- **What to do.** In the broker and supervisor reject cross-mode child bindings, unexpected keys, explicit nulls, stale or wrong selector, mixed Tauri 30 or ordinary Resume authorization and inconsistent intent. Preserve the existing streams-before-feeds lock order and checkout validity checks. Spend the correct operation with the stream-ID reservation in one critical section. Reject stale or conflicting calls before reservation. Retire grants on supersession, failure, retirement, generation change or teardown. Keep only bounded transition evidence for reconciliation.
- **Pattern.** Extend `R/ordinary_chat.rs:191–234,265–512,710–935`. For first Send permit exactly the pre-state, consumed-empty state, or consumed state with one valid child append at the prior high-water index. Require an unchanged ordered prefix and all sibling, parent and hidden witnesses. Permit only the existing deterministic first-title exception on actual turn admission. Check IDs against the used set. Validate subsequent Send and Resume without any seed mutation. Bind observed started ID and ordered delivery to saved history. After a commit is observed never accept an earlier state. Retain evidence across the allowed sidecar restart and document reload.
- **Gotcha.** A committed claim without a turn is a legal tab change. Validate raw inherited fields and marker ownership before projecting verified copies to ordinary history and Resume predicates. Disallow child grants on the source, a missing or revoked parent for first Send, or an ordinary tab masquerading as a fork. Parent loss after execution cannot invalidate child-only continuation. Strip all private witnesses, handles and tokens from public and comparison material. Preserve the old unbound refusal, original status ownership and exact ordinary frame shape.
- **Validate.** Run `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml ordinary_chat` and `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --features workflow-comparison ordinary_chat`. Exercise all three outcomes, stale feeds and generations, invalid child linkage, missing owner, parent/sibling substitution, duplicate handles across tabs, forbidden predecessor states and unchanged original proof.

### Task 5 — Wire explicit first Send and child continuation into the real composer

- **What to do.** Use the existing **Offline simulated chat** UI. An eligible pending child gets one accessible **Send first message** button explaining the one-use branch point. It requires a valid 1–1,024 UTF-8 byte nonblank prompt under the existing text rules. Require a deliberate activation, including keyboard activation of the button. Keep textarea Enter and generic form submission from claiming a pending seed. Orphaned, unverified and example tabs stay draft-only. Keep the existing composer action ID and make the first action a real `type="button"` with a distinct accessible name. Use ordinary Send controls after consumption and a separate explicit Resume only for an eligible interrupted child. Never route through live hooks.
- **Pattern.** Bind callbacks to the exact history object and selected view epoch before awaiting anything. Validate entry arrays, IDs, selection, allowed intent and token uniqueness. Keep the bindings private to the transport. Handle A → B → A, duplicate clicks, same-label siblings, late replies, unmount and release. Reread list and history after settlement. Confirm the correct child row, literal prompt, saved prefix, terminal state, uninterrupted siblings and refreshed callbacks. Keep one stream through tab switches. Confirm only the owning tab on settlement and preserve the current selection. For a tab renamed to Untitled, apply only the existing title rule on the first visible turn. Use the original job's Stop/Force and confirm a terminal turn before a confirmed active close. If uncertain, block writes and offer read-only Refresh. A consumed empty result must explain that a new Send starts fresh.
- **Drafts.** Preserve parent and sibling drafts, clear only the exact submitted draft after confirmed admission and preserve edits during Resume. Keep unsent drafts memory-only. Discard them on reload. Do not silently resubmit an uncertain message or expose stale success. No nested Fork on child responses.
- **Gotcha.** Tauri 48's mock without an execution grant must still show the disabled state. Keep the Tauri 30 first-Send hint exclusive to that fixture. Update both initial and post-stream history validation. Use a separate private callback for child operations even when the displayed history uses null sessions.
- **Validate.** `node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel*.test.tsx src/renderer/features/chat/sessionRecovery.test.ts src/renderer/ipc/ordinaryChat*.test.ts spikes/tauri-dev-shell/src/transport.test.ts` and `npm run tauri:dev:typecheck`. Prove draft isolation, click and keyboard behavior, stale callback rejection before IPC, cancellation, confirmed close, reload and no fallback.

### Task 6 — Compare pure decisions with Rust Anything

- **What to do.** Record the actual ordinary runtime TypeScript decisions for validated source eligibility, claim winner and post-state, metadata inheritance, child identity, session selection, prompt recovery, ordered visibility and clearing. Cross-check with Electron repository tests and Tauri 30 cases. Compare the exact Rust ledger predicates where present. Identify any verification-only port for Node-only decisions. Keep SQL, session allocation, process behavior, user gestures and crash durability outside the replay's claims.
- **Pattern.** Mirror `scripts/tauri-dev-shell-ordinary-fork-parity.mjs:39–143,347–528` and the recovery extracts in `scripts/tauri-dev-shell-ordinary-resume-parity.mjs:38–82`. Lock the new verification crate, cached Rust Anything 6.1.0, Node, toolchain, dependencies, actual source extracts and call sites, adapter, inputs, recording and result digests. Require recorded, fresh, seed-49 perturbed, separately authored and malformed samples with exact nonzero counts, zero drops and zero unexplained differences. Include owner substitution, consumed empty, multiple renamed children, sparse visibility, source loss, missing session and bounded Unicode cases.
- **Gotcha.** No prior pin changes, skipped suites or decorative copies of pinned code. Retain the whole Tauri 48 `devShellOrdinaryFork.ts`, `appendOrdinaryFork`, exact operative `requireStream(!provider && ordinaryCanStart(ws, contextId));` line and native source predicates. Preserve Tauri 47's unique `idx: ws.turns.length,`, titles, label, UUID, clear and Resume helpers, shared recovery, ordinary reducer, Tauri 30 selector and strict Tauri 33 Git checks. In owned scratch deliberately admit an orphan, repeat a claim, restore a spent seed, adopt the parent's or sibling's session, replay cleared text, mix sibling transcripts and accept an unauthorized start. Each fault must fail on the expected field. Restore, repeat diff and gate, and keep all replay material out of the app.
- **Validate.** `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-ordinary-fork-execution-parity.test.ts`, `npm run tauri:dev:stage`, `node scripts/tauri-dev-shell-ordinary-fork-execution-parity.mjs`, `node scripts/tauri-dev-shell-ordinary-fork-parity.mjs`, `node scripts/tauri-dev-shell-ordinary-resume-parity.mjs`, `npm run tauri:dev:chat:fork-stream:parity` and `npm run tauri:dev:git-staging:parity`.

### Task 7 — Independently prove native execution and recovery

- **What to do.** Run a private macOS arm64 package on synthetic disposable profiles. Check native app, staged Node and SQLite architecture. Drive actual controls and observe the real authenticated request, claim and synthetic execution counts. Verify from independent SQLite copies, comparing all original tabs, turns, events, indices, timestamps, checkpoints, statuses and charges. Capture database and matching WAL after writer exit before replacement, and again at shutdown. Never write to active storage through the probe. Reject incomplete or linked evidence. Use fresh launches per fault within the one-replacement budget.
- **Pattern.** Reuse Tauri 48 private packaging, driver and probe patterns plus `scripts/tauri-dev-shell-chat-fork-stream-smoke.mjs:10–28`. Put fault selectors, held Stop, provider return variants and counters in the private copy only. Prove the actual execution received the winning tuple once, then selected child-only state. Use bounded booleans, case IDs, counts and digests. Never log prompts, transcripts, drafts, identifiers, grants, markers, recovery content or private paths. No fabricated success, direct SQLite seeding of a happy path or injected native grants.
- **Resolve the Tauri 48 proof conflict explicitly.** Its WebView driver assumes all pending children always show execution unavailable. Amend only that obsolete UI assumption and corresponding driver tests. For a live eligible child require the distinct first-message action, disabled for an empty draft and enabled on valid text. Type without activating it. Prove generic textarea Enter and form submit still cannot claim. For a lost source or absent grant retain draft-only controls and the negative click check. Keep the original parent denial, exact absence of child execution, zero claims, full creation/retention, restart and cleanup assertions. Reject forged readiness and stale repeated polls. Do not disable grants in the app or fake an unavailable state to satisfy the test. Leave the Tauri 48 Rust Anything proof and comparison driver untouched.
- **Gotcha.** Preserve exact staged instrumentation anchors including the ordinary constructor, Stop timing, `request.resume_source.as_deref(),`, contiguous broker ticket/request block, clear and example/fork barriers. Fail on missing or multiple replacements. Restage whenever Node inputs change. No proof hooks or fixture authority in ordinary resources.
- **Validate.** `node scripts/vitest-electron.mjs run src/main/tauri/devShellOrdinaryForkExecutionSqlite.test.ts scripts/tauri-dev-shell-ordinary-fork-smoke.test.ts scripts/tauri-dev-shell-ordinary-fork-execution-smoke.test.ts`, `npm run tauri:dev:stage`, `node scripts/tauri-dev-shell-ordinary-fork-smoke.mjs`, `node scripts/tauri-dev-shell-ordinary-fork-execution-smoke.mjs` and the separate ordinary walkthrough. Record layer, counts, failure corrections and observed outcomes for every row.

| Exercise | Required evidence |
| --- | --- |
| Two children and parent | Deliberately create two children from the same source. Rename, switch, preserve drafts and run sequentially, including an existing child at eight tabs. Exactly one claim per child and distinct child sessions. No copied messages, parent writes or sibling crossing. |
| Authorization and races | Mock and native denial for wrong owner, checkout, profile, scope, generation, stale or swapped token, foreign selectors, hidden source, mutated fields, duplicate requests, two different children racing, competing edit, clear, close, ordinary stream and Resume. At most one winner. Include raw and authenticated dispatch, replacement workspace, imported and conflicting fixture modes. |
| Claim crash windows | Kill before A, inside A after conditional update and after A commit before B. First two retain pending state. The last has cleared fields and zero turns. Drop the acknowledgement separately. Verify read-only recovery and no second use, including a fresh explicit ordinary Send from the spent-empty state. |
| Admission and handle windows | Kill inside B after insertion, immediately after B before C, during handle persistence, after handle commit before started delivery, after a partial delta and after terminal commit before readback. Assert the exact state table, no partial transaction, at most one new turn, correct reconciliation, no stale success and no automatic action. Lose a response and change the document feed at each material boundary. |
| Lifecycle and retention | Exercise cancellation before and after claim, Stop, Force, repeated explicit Resume, interruption during Resume, switching mid-stream, cancelled and confirmed close while active, post-claim failure, missing/echoed handle, later Send and Resume with child-only recovery. Clear or close source before and after execution, clear child, clear workspace, reopen and test retained quota limits. |
| Negative controls and cleanup | Reject forged success, substituted owner, unrelated or duplicate session, restored seed, missing or extra event, parent data copied into a child, checkpoint drift, duplicate execution and unauthorized start. Verify orderly and interrupted exit, no owned jobs, subscriptions, processes, leases, DB/WAL copies, packages, probes or disposable roots left behind. Verify clean relaunch. |

#### Ordinary development-shell walkthrough

1. On an unlocked native macOS arm64 desktop launch `npm run tauri:dev` without flags. In Development send a normal message and verify no Fork on its reply. Add the offline fork example explicitly. Save a parent draft and create two empty siblings with distinct drafts. Rename one.
2. Deliberately activate **Send first message** in one child. Observe a partial reply, switch tabs while it runs and check the one-stream restriction. Stop in the original tab. Type an unsent draft, Resume explicitly, verify preservation and send a subsequent message. Check isolation before and after reload. Test the other child independently.
3. In fresh launches test a pending sibling losing its parent and an executed child continuing after parent loss. Clear a child and verify fresh ordinary behavior. Exercise close confirmation and cancellation, workspace clear and fresh-launch reset. Check registration, both workspace locations, Files, Changes, Usage, Metrics, GitHub previews, Settings and Terminal. Quit and verify cleanup.
4. Record actual observations separately from private fault injection. Obtain human observations for inaccessible steps. A normal completion, comparison row or security approval cannot substitute for a walkthrough.

### Task 8 — Review the integrated scope and close on verified inputs

- **What to do.** Update the route backlog, README and both local guidance files. Document the explicit first action, one-use claim, spent-empty recovery, draft limits, child-only sessions, permanent orphan denial and rollback. Preserve all original fixtures, Electron behavior and every existing comparison and protected grant. Keep project registration, project-folder and worktree lifecycle, Files, Changes, Usage, Metrics, GitHub pickers, Settings and Terminal in scope for regression checks.
- **Pattern.** Follow Tauri 48's report. Record exact ownership, touched paths and lines, entry and final hashes, pre-code decision, red and green tests, replay receipts, package matrix, ordinary observations, limitations and advisory findings. Have an independent reviewer challenge the boundary, early cancellation, stale reads, hidden ownership, private package and proof changes. Fix findings with an independent failing regression first. Repeat checks and the complete gate after corrections on final inputs.
- **Gotcha.** Require a separate verifier to recompute all identities, rerun focused mocked, SQLite, Rust and pinned replay checks, inspect direct native, unflagged, cleanup and dual comparison evidence and issue a technical verdict. Then require separate named human security approval covering child execution and irreversible seed consumption on those exact inputs. Do not carry Tauri 48 approval forward. No baseline promotion. Unsupported evidence stays pending.
- **Validate.** `node scripts/tauri-route-inventory.mjs --check`, `node scripts/vitest-electron.mjs run scripts/tauri-route-inventory.test.ts scripts/tauri-workflow-compare.test.ts`, full Validation Gate and `/verify`. Confirm full discovery includes the new replay and smoke suites. Record both new local report paths and hashes and independent results.

## Execution Strategy

- **Task shape.** Cross-cutting privileged IPC, durable SQLite claims, synthetic session isolation and native lifecycle verification. High complexity.
- **Pattern.** Parallelization by module following the design decision and independent failing cases. Evaluator-optimizer review and separate verification are mandatory.
- **Agents and ownership.** Lead owns Task 1, decisions, staging, integration, discovery, documents, report and gates. A separate technical security reviewer evaluates the design before code. Assign a Node coder to `N` runtime, a Rust coder to `R` and inline native tests, a renderer coder to `F`, `I` and spike transport, and a replay coder to the isolated crate and runner. Separate test-author agents own Node/SQLite/sidecar tests, UI/IPC/transport tests, independent replay vectors and runner tests, and private package evidence including the prior creation-driver compatibility assertions. A code-review agent challenges the integrated result. A distinct verifier checks completion. A named human reviews the final boundary.
- **Orchestration.** Prefer a team if enabled and available, otherwise parallel subagents in waves. Tasks 1–2 precede runtime work. Tasks 3–5 run against fixed vectors with non-overlapping ownership. Prepare independent cases concurrently, then bind Tasks 6–7 to integrated sources. Serialize staging, builds, desktop runs and comparisons except each intentional Electron/Tauri pair. Run Task 8 after integration.
- **Rationale.** A working UI can conceal repeated seed use or cross-tab recovery. Independent storage, native and renderer checks must agree.

## Execution Bounds

- Limit each implementation pass to **30 minutes or 40 tool calls**, whichever comes first. Checkpoint the source digest, latest verified outcome and next command in the report. Monitor long serial gates across bounded passes.
- Stop after **10 minutes** without a verified finding or completed section.
- After **two failed attempts at the same required dependency**, record the blocker, evidence and smallest safe next step. Never bypass a gate or infer a desktop pass. Preserve unrelated work, stop only owned processes and remove only verified disposable artifacts. Restore the default stage on every exit.

## Validation Gate

Run in Bash from the repository root on the same reviewed inputs with the pinned tool caches, sufficient disk and an unlocked native macOS arm64 desktop. Preserve the strict checks and prior command order.

```bash
set -e
export CARGO_NET_OFFLINE=true
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
trap 'npm run tauri:dev:stage' EXIT
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
node scripts/tauri-route-inventory.mjs --check
node scripts/vitest-electron.mjs run src/main/ipc/register.tasks.test.ts src/main/db/repos/chatContexts.test.ts src/main/db/repos/turns.test.ts src/main/tauri/devShellChat*.test.ts src/main/tauri/devShellOrdinary*.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellWorkspaceReview.test.ts
node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel*.test.tsx src/renderer/features/chat/sessionRecovery.test.ts src/renderer/ipc/ordinaryChat*.test.ts spikes/tauri-dev-shell/src/transport.test.ts
node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts scripts/tauri-dev-shell-stage.test.ts scripts/tauri-dev-shell-*-parity.test.ts scripts/tauri-dev-shell-*-smoke.test.ts scripts/tauri-route-inventory.test.ts scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts
cargo fmt --manifest-path "$manifest" --check
cargo test --locked --offline --manifest-path "$manifest"
cargo test --locked --offline --manifest-path "$manifest" --features workflow-comparison
cargo clippy --locked --offline --manifest-path "$manifest" --all-targets --features workflow-comparison -- -D warnings
npm run tauri:dev:stage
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

Recompute the Task 1 digest. Inspect untracked files separately. Verify both newly published local reports against the final source, catalog, inventory and unchanged active baseline. Require successful offline overlap and cleanup, ordered equality of all 20 Electron and Tauri outcomes and exit 0 in both modes. Preserve the archives and protected checks. Exactly 19 matches, only the deferred `clean.toolbar` gap and zero regressions. No new comparison credit, candidate or rubric change. Inventory remains 64/214 commands, 7/24 events, 6/11 streams and 172 unavailable. Check staged resources and deployment paths for unintended probes, secrets or authority.

### Rollback

Stop the owned launch and discard the disposable copy. Restore only the recorded Tauri 49 changes against the Tauri 48 preimages, including the creation driver and its assertions. Retain the report and unrelated work. Restore default staging. Verify ordinary forks are draft-only again, source creation and clearing still work, the separate Tauri 30 execution fixture passes and both comparisons match the Tauri 44 baseline. Never recreate a consumed seed in an existing profile. No schema or production data conversion.

## Acceptance Criteria

- [ ] Lead and independent design reviewer recorded explicit authorization before code for the bounded synthetic mechanism only. Ordinary source remains draft-only and ordinary non-fork sessions remain null.
- [ ] A genuine first action consumes exactly one eligible child's committed seed before execution. The parent and siblings remain unchanged. Independent siblings can execute sequentially at capacity. No stale request, orphan, nested fork, session substitution or repeated claim can start work.
- [ ] Subsequent Send, interruption, Force, explicit Resume, missing-session recovery, drafts, switching, renaming, close and both clear scopes preserve tab ownership and retained limits. No parent or hidden history enters recovery.
- [ ] Independent mocks, real disposable SQLite, negative controls, all claim and execution crash windows, packaged arm64 WebView proof, ordinary walkthrough, deterministic shutdown and zero-residue evidence passed.
- [ ] New and all earlier Rust Anything proofs, strict Git checks, prior fixtures and both comparisons passed on the final inputs. Exactly 19 matches, one deferred Browser gap and zero regressions. Direct execution proof is separate from `clean.chat`.
- [ ] All Validation Gate blocking gates and `/verify` passed. Independent technical review and verification plus separate named human security approval are recorded. Frozen contracts, Electron, renderer hardening and minimal capabilities remain unchanged. No production root `src-tauri`. **Production Tauri remains NO-GO.**
