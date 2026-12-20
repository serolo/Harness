# Plan — Tauri 47 — Offline Conversation History Clearing and Retention

## Ticket / Feature

Add **Clear this conversation** and **Clear workspace history** to the existing **Offline simulated chat** panel in unflagged `npm run tauri:dev` for the original launcher-owned disposable Development workspace.

**Status** — Planning only. The implementation, independent verification and separate named human security approval are pending. Tauri 41 Browser, including Claude in Chrome, stays deferred. Production Tauri remains **NO-GO**. No production root `src-tauri`.

### Decisions and observable behavior

| Situation | Expected result |
| --- | --- |
| Clear this conversation | Require the selected live manual context with visible committed turns. Confirm the named tab. Hide only that context’s unreverted turns. No change to siblings or detached rows. |
| Clear workspace history | Confirm the broader scope separately. Hide every unreverted Development turn, including those detached by closing a tab. Keep this option usable when only detached history remains. Expose no detached content. |
| Empty or previously cleared scope | Disable the corresponding control when nothing remains to hide. A duplicate delivery has no effect. The underlying Electron repository operations remain idempotent and never restamp old rows. |
| Cancel, Escape or leave the view | Focus Cancel by default. Restore focus when possible. Cancel before dispatch makes no write, stops no reply and keeps the same history, selection and drafts. Never schedule a later clear. |
| Any pending, running, stopping or unconfirmed reply | Disable both clears and explain why. Reject competing requests. Require a new click and confirmation after settlement or verified refresh. Clear never invokes Stop, Force or Close. |
| Successful clear | Retain tab IDs, order, names, selection and all unsent drafts. Remove affected messages, partial replies, interruption indicators and Resume offers. Recompute eligible siblings from a fresh read. No replacement tab. |
| Next Send | Append at the next original workspace index. Use explicit null session and only visible history in that tab. Preserve any non-Untitled title. Apply the existing first-message rule to an Untitled tab with zero visible turns. Never rename during clear. |
| Reload, restart or uncertain delivery | Read the committed result. No automatic clear, Send, Resume or retry. Discard pending confirmations. Drafts stay memory-only across tab switches and clear, with Tauri 46’s existing reload lifetime. A new launch starts clean. |

**Inactive sibling decision.** Electron checks only the named context for a context clear and the whole workspace for a workspace clear. Ordinary Tauri consumes its one workspace read at stream admission. The supervisor refuses tickets during execution and the renderer compares the entire saved prefix when the stream ends. Removing even an idle sibling’s history would break that verification. Keep both clears idle-only in this phase. Preserve Electron and the standalone fixtures. Supporting concurrent sibling clears would require a separate review of read ownership and prefix validation.

**Scope limits.** Keep eight tabs, one synthetic stream per workspace, the supervised Node sidecar and its existing SQLite database. Only the two existing clear commands gain ordinary scope. No new public routes, schema changes, fixture flags, native permissions or dependencies. Preserve project registration, both workspace locations, Files, Changes, Usage, Metrics, GitHub pickers, Settings, terminal behavior and every fixture. No chat grants for registered projects, new workspaces, changed checkouts or imported profiles. Exclude ordinary forks, simultaneous streams, task tabs, attachments, slash commands, external tools, real providers, credentials, external network access, imported writes, live profiles and release work.

## Affected Files

Use `N` for `src/main/tauri`, `F` for `src/renderer/features/chat`, `S` for `spikes/tauri-dev-shell`, `R` for `spikes/tauri-dev-shell/src-tauri/src` and `W` for `scripts/tauri-workflow`. Line numbers refer to the preflight tree.

### Read before implementing

Read root `AGENTS.md`, `.claude/rules/{security,architecture,conventions}.md` (the referenced `.Codex/rules` directory is absent), `F/AGENTS.md:3–19,45–64`, `S/AGENTS.md:16–40,89–107,127–149`, [the migration roadmap](tauri-migration-plan.md#task-6--generate-bounded-child-plans-and-keep-dual-runtime-gates-green) lines 249–262, [the route backlog](../docs/tauri-route-parity.md#remaining-development-work) and [the comparison rules](../docs/tauri-workflow-comparison.md).

| Evidence | Reuse |
| --- | --- |
| [25 saved tabs](../reports/tauri-25-offline-chat-history-and-conversation-tabs-implementation-report.md), [26 tab edits](../reports/tauri-26-offline-conversation-tab-management-implementation-report.md), [27 clear semantics](../reports/tauri-27-offline-conversation-forking-and-history-clearing-implementation-report.md) | Ordered reads, confirmation dialogs, scoped retention, detached turns and SQLite witnesses. |
| [28 streams](../reports/tauri-28-offline-message-streaming-and-cancellation-implementation-report.md), [29 recovery](../reports/tauri-29-offline-conversation-resume-and-session-recovery-implementation-report.md), [30 fork isolation](../reports/tauri-30-offline-forked-conversation-execution-and-session-isolation-implementation-report.md) | Interruption reconciliation, recovery inputs and separation of seeded sessions. |
| [34 comparison](../reports/tauri-34-automated-electron-versus-tauri-workflow-comparison-and-regression-reporting-implementation-report.md), [38 ordinary Send](../reports/tauri-38-offline-chat-composer-and-message-streaming-parity-implementation-report.md), [44 approved baseline](../reports/tauri-44-offline-integrations-settings-parity-implementation-report.md) | Protected comparison, ordinary checkout ownership, fixed synthetic replies and [unchanged expectations](../scripts/tauri-workflow/baseline.json). |
| [45 explicit Resume](../reports/tauri-45-offline-conversation-resume-and-interruption-recovery-implementation-report.md), [46 tab isolation](../reports/tauri-46-offline-conversation-tab-management-and-isolation-implementation-report.md) | Latest eligible source, one-use reads, cross-generation close protection, title and draft behavior, native fault and storage probes. |

- `src/shared/ipc.ts:274–276,812–815`, `src/preload/index.ts:75–91` and `src/renderer/ipc/index.ts:35–49,104–120` define the frozen typed boundary. Keep normalized AppError handling, sandbox, context isolation and disabled Node integration. No raw IPC, process, database or filesystem access from the WebView.
- `src/main/ipc/register.ts:2783–2808`, `src/main/ipc/register.tasks.test.ts:348–362,788–817`, `F/useChat.ts:310–322`, `F/ChatPanel.tsx:1604–1628` and `src/main/harness/turns.ts:206–233` define Electron’s scope, busy checks, naming and recorder behavior.
- `src/main/db/repos/turns.ts:52–71,85–111,136–147,236–285`, `src/main/db/repos/chatContexts.ts:125–142` and `src/main/db/schema.ts:127–139` define visibility, global indices, detachment and checkpoint ownership. Keep these unchanged.
- `N/devShellChatEditPolicy.ts:48–95`, `N/devShellChatActions.ts:49–65,98–111`, `N/devShellChatActionStore.ts:27–101,178–209` and `N/devShellChatActions.test.ts:132–216` supply the parser, decision and retention examples. The fixture also admits forks and a second workspace. Never enable that grant in ordinary mode.
- `N/devShellOrdinaryChat.ts:48–98`, `N/devShellOrdinaryTabs.ts:10–30`, `N/devShellOrdinaryResume.ts:1–37`, `F/useFixtureChatStream.ts:37–95,128–135,189–216,246–278,525–555`, `F/ChatPanel.fixtureActions.test.tsx:167–185,209–272,317–330` and `F/ChatPanel.ordinaryTabs.test.tsx:188–217` define recovery, isolation, draft ownership, focus and uncertainty.
- `R/chat_actions.rs:16–43`, `R/chat_stream.rs:270–316`, `R/workflow_comparison.js:1626–1661` and `R/workflow_comparison.rs:434–503` define separate fixture authority, sparse history and protected Send evidence.
- `scripts/tauri-dev-shell-ordinary-tabs-parity.mjs:39–117`, `scripts/tauri-dev-shell-ordinary-tabs-smoke.mjs:49–98,161–224`, `scripts/tauri-dev-shell-ordinary-tabs-probe.cjs:93–227` and `W/ordinary-tabs.{js,rs}` are the replay and packaged evidence patterns.

### Modify

- `N/devShellChatStreamStore.ts:60–173,177–225,254–341` to validate all retained records, `N/devShellChatStream.ts:214–439,635–770,839–888` for serialized clear and visibility, and `N/devShellSidecar.ts:1854–1869,2079–2111,2141–2204` for scoped dispatch. Extend `N/devShellSidecar.test.ts:1189–1266,3546–3682`.
- `R/ordinary_chat.rs:17–145,177–285,309–428,503–545` for scope-specific decisions and exact readback, `R/broker.rs:109–120,203–207,290–315` and `R/supervisor.rs:1501–1598,7548` for private request validation, identity and exclusion. Add inline Rust tests.
- `S/src/transport.ts:667–728,824–841,1553–1678,2115–2250,2323–2377` and `S/src/transport.test.ts:651–692,2784,4194–4282` for private bindings, strict payloads, consumption and retirement. `F/ChatPanel.tsx:130–160,621–659,691–737,819–875,1213–1252,1572–1589,1689–1763,2054–2093,2220–2256` for selection, dialogs and verified outcomes.
- `vitest.config.ts:73–80`, `scripts/tauri-route-inventory.mjs:34–39`, `scripts/tauri-route-inventory.test.ts:28–45` and generated `reports/tauri-route-inventory.md:31–33` for discovery and corrected scope. Update `F/AGENTS.md:3–19`, `S/AGENTS.md:89–100`, `S/README.md:19–65` and `docs/tauri-route-parity.md:123–145`.

### Create

- `N/devShellOrdinaryClear.ts` for pure clear decisions and retained-to-visible projection. `src/renderer/ipc/ordinaryChatClear.ts` for the private typed binding beside `ordinaryChatTabs.ts`.
- `N/devShellOrdinaryClear.test.ts`, `N/devShellOrdinaryClearSqlite.test.ts`, `F/ChatPanel.ordinaryClear.test.tsx` and `src/renderer/ipc/ordinaryChatClear.test.ts`.
- `S/ordinary-clear-rs/`, `scripts/tauri-dev-shell-ordinary-clear-parity.mjs` and `scripts/tauri-dev-shell-ordinary-clear-parity.test.ts` for the isolated Rust Anything proof.
- `scripts/tauri-dev-shell-ordinary-clear-smoke.mjs`, `scripts/tauri-dev-shell-ordinary-clear-smoke.test.ts`, `scripts/tauri-dev-shell-ordinary-clear-probe.cjs` and `W/ordinary-clear.{js,rs}` for private verification only.
- `reports/tauri-47-offline-conversation-history-clearing-and-retention-implementation-report.md` for measured inputs, results, exceptions, rollback, independent verdict and human review.

## Ordered Tasks

### Task 1 — Freeze the approved starting point and reproduce the missing actions

- **What to do.** Record HEAD, status including untracked paths, host, toolchains, available disk, stage identity, baselines and inventory. At planning, branch `codex/tauri-08-workspace-lifecycle` at `2c869481c8a94b62d67d76afd0d58deff752a92e` had 134 modified and 680 untracked files before this plan. Protect unrelated work. Reproduce any drift before accepting evidence.
- **Pattern.** Use the Tauri 46 report and `scripts/tauri-workflow-compare.mjs:193–250,369–415`. Capture the initial and final identities. After capturing preflight, register the two new script suites next to their Tauri 46 counterparts in Vitest so targeted runs discover them. Have independent test authors first reproduce absent ordinary controls, a refused bound clear and the current ordinary rejection of legitimately reverted history. Keep the original unbound denial tests green.
- **Gotcha.** Inventory and measured implementation inputs will change. The comparison baseline, archives, catalog, protected checks, shared API and native permissions must stay fixed. No candidate.
- **Validate.** Run `git status --short --untracked-files=all`, `node scripts/tauri-route-inventory.mjs --check`, the measurement below and the final gate’s checksum command. Record private hook anchors before changes. Run `node scripts/vitest-electron.mjs run src/main/ipc/register.tasks.test.ts src/main/tauri/devShellChatActions.test.ts src/renderer/features/chat/ChatPanel.fixtureActions.test.tsx` for the reference. Record expected initial failures from `node scripts/vitest-electron.mjs run src/main/tauri/devShellOrdinaryClear.test.ts src/renderer/features/chat/ChatPanel.ordinaryClear.test.tsx` and rerun after integration.

| Planning input | SHA-256 |
| --- | --- |
| 1,320 measured inputs | `9c4e2ce0cbba63f7e3a44e0a7e4e30c163695d5dcd06e98df4581fcd6dad2101` |
| Tauri 44 baseline | `d2b1d1c6ebb0ea156448482fc6e9c2a31ac427cef8556cf30e67d3a5bd7af3ff` |
| Ordered catalog | `3fa050ff97b064e776e6c76ca6f4cf96794c560bb8f02b5fd02bdaaf934215c9` |
| Inventory before scope correction | `185e5ae1190b87625db9532e0d3a440910bb808d1242d2d9519311553af823e0` |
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

### Task 2 — Define and enforce private clear authorization

- **What to do.** Agree the exact private fields, mock vectors and error behavior before splitting the work. Preserve `chat:contexts:list` then `chat:history`. Use `chat:clearContext` only with `{ workspaceId, contextId }` and `chat:clear` only with `{ workspaceId }`. Both return void. Route exclusively through the current main feed, original checkout grant and existing generation. Only list may start a replacement. No scope inference, fixture fallback or new command.
- **Pattern.** Extend `R/ordinary_chat.rs:196–428`. Issue a distinct random 128-bit clear token per eligible context and a separate workspace token from the same verified read. Bind each to the route, workspace, applicable live ID, read sequence, ordered membership, committed history fingerprints and scope. Keep the non-authorizing Tauri 46 continuity marker separate. A successful clear reservation, edit, Send or Resume spends the whole read. Retire on replacement, failed or superseding reads and navigation. Preserve the native stream lock ordering and block pending writes until resolved.
- **Private metadata.** Have Node return a bounded private boolean indicating unreverted detached rows alongside its ordinary history response. Derive it under the same transaction, strip it in Rust before frozen validation and proof capture, and verify consistency with prior accepted close and clear transitions. The renderer only needs action availability. Keep detached IDs, counts, content, stamps and private state out of public replies. Keep tokens out of Node, storage, comparison observations and logs.
- **Readback.** Model clear separately from edit. Require the same ordered tab records and unchanged next global index. After a successful acknowledgement, require exactly the original ordered visible fingerprints minus the selected set and the expected detached availability. A context clear leaves detached availability unchanged. Workspace clear resets it. On loss before acknowledgement permit only the complete old or expected committed state. Reject partial, reordered, substituted or resurrected rows. Keep the pending transition across process replacement for validation only. Never carry authorization forward.
- **Gotcha.** Require one exact private token on the matching route. Reject null, malformed, mixed, foreign, expired or swapped bindings, extra fields, stale IDs, task tabs, forged owners and raw calls. Use the existing authenticated `main:<feed>` sidecar path. Preserve generic ordinary denials, separate fixture handling and the eight-tab edit boundary. A clear at eight tabs must still work.
- **Validate.** Run `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml ordinary_chat` and `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --features workflow-comparison ordinary_chat`. Prove same-content fresh reads, wrong scope, stale Resume, competing reservations, failed acknowledgement, post-ack generation change and unchanged raw proof.

### Task 3 — Separate retained storage from the visible transcript

- **What to do.** Keep `StreamWorkspace.turns` complete and ordered by original index. Add private ordinary-only stamp state keyed by turn ID to deep snapshot equality. The public TurnRecord has no clear stamp. Load bounded raw IDs and stamps under the transaction, hydrate each via `TurnsRepo.getById` and `EventsRepo.listByTurn` or equivalent validated repository projections. Keep byte and JSON validation before parsing. Do not use filtered `TurnRecorder.history` as the retained ledger.
- **Pattern.** Mirror `N/devShellChatActionStore.ts:27–101,178–209` for raw validation without borrowing fixed seeds. Accept only null or valid positive safe integer stamps on terminal ordinary turns. Reject hidden or detached streaming records, dangling ownership, malformed payloads and metadata, duplicate indices and orphan events. Verify every event byte including hidden rows. Keep the exact existing 32-turn, 128-event and 65,536-byte limits and admission headroom over the complete ledger. No relaxation for nonordinary modes.
- **Projection.** Exclude reverted rows before existing live membership and context filters. Apply the same projection to history, preflight and transactional Resume decisions, bounded prompt construction and first-title eligibility. Preserve sparse visible indices. Keep append indices, quotas, emergency drain and startup reconciliation based on complete storage. Retain the original one-time reconciliation before traffic. Keep ordinary session IDs explicitly null, default mode and no model or harness inheritance.
- **Gotcha.** A tab may have only cleared turns. Preserve its existing title during clear, including an earlier automatic title. A subsequent message may name only an Untitled tab with no visible history. Do not feed a preserved title into recovery. Keep the original Unicode-safe title rule and 1,024-byte prompt cap.
- **Validate.** Run `node scripts/vitest-electron.mjs run src/main/db/repos/turns.test.ts src/main/tauri/devShellOrdinaryClear*.test.ts src/main/tauri/devShellOrdinaryResume*.test.ts src/main/tauri/devShellOrdinaryTabs*.test.ts`. Cover cleared-only, detached-only, mixed and empty histories, quota exhaustion, index gaps and tampering during restart.

### Task 4 — Commit each clear once under the existing Node guard

- **What to do.** Dispatch only the two exact ordinary clears from `N/devShellSidecar.ts:2079–2111`. Use a dedicated operation in the existing stream owner. Parse copied scalar data with `parseEdit` after feed validation and require the matching clear kind and `dev-workspace`. Do not route through the tab edit fallback that closes a context.
- **Pattern.** Mirror `N/devShellChatStream.ts:214–439`. Consume a current viewed read once, join the existing workspace queue, check idle state, feed revision, checkout, database and lease, and compare the entire snapshot again inside the transaction. Recheck ownership immediately before commit. Reject concurrent list replacement, clear, tab mutation, Send or Resume once a winner owns the reservation. Keep `workspace_retire` immediate.
- **Mutation.** Compute affected IDs before writing. On the same transaction handle call `TurnsRepo.clearContextHistory(workspaceId, contextId)` or `clearWorkspaceHistory(workspaceId)`. The database owner supplies the timestamp. Verify one valid new stamp on exactly the previously unreverted targets, preserving all earlier stamps even if the clock repeats. Compare every other column, all events, tab membership, selection inputs and workspace status. Roll back mismatches. No delete, detachment, checkpoint write, replacement, implicit viewed action or stream on clear.
- **Gotcha.** Context clear excludes closed tabs. Workspace clear includes them. Closing an already cleared tab still detaches its historical rows under Tauri 46 without revealing or restamping them. Storage remains bounded after repeated clears. If a commit might have succeeded, recovery performs reads only. Require a fresh action after uncertainty.
- **Validate.** Run `node scripts/vitest-electron.mjs run src/main/tauri/devShellOrdinaryClear*.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellChatStream.test.ts src/main/tauri/devShellChatActions.test.ts src/main/tauri/devShellWorkspaceReview.test.ts`. Inject ownership loss at queue and commit, mid-transaction failure, duplicate and competing requests, malformed arguments and lost replies. Compare raw before and after records with a real checkpoint witness in the test database.

### Task 5 — Wire both confirmations into the ordinary panel

- **What to do.** Extend the private transport pattern beside `ordinaryEditFor`. Return a no-argument callback bound to the exact history object, operation and target, captured when the dialog opens. Strip all private fields before returning frozen history. Validate plain own enumerable fields, unique eligible IDs, token shapes and disjoint grants. Copy scalars before awaits. Check the same read after event registration and before dispatch. Reject disposed transports, old documents and cloned history objects.
- **Pattern.** Reuse the two Tauri 27 buttons, dialogs, accessible names, Escape, Cancel focus and selection restoration in `F/ChatPanel.tsx:1689–1763,2054–2093,2220–2256`. Keep `fixtureChatActions` and all fork predicates separate. Display the selected name for context and an explicit all-tabs warning including closed conversations for workspace. Explain that messages are hidden and storage limits persist. Keep the exact Offline simulated chat notice and the established `chat-clear-context` and `chat-clear-workspace` controls. Announce success separately after readback.
- **Interaction.** Capture the opener, selected ID, scope and original read. Invalidate on selection or view change, superseding read, edit, stream reservation, cleanup or scope loss, including A → B → A. Block Send, Enter, Resume and conflicting edits while confirming or writing. Guard double clicks synchronously. Preserve all drafts in the existing hook. Disable both controls while busy or uncertain, and never wait in a queue to execute a clear after a reply.
- **Gotcha.** The tab list alone cannot prove success. Refetch list then history, verify the unchanged membership and exact survivors, and rebuild transcript, activity selection, interruption badges and Resume from fresh data. Discard stale completions. On ambiguous delivery or failed verification hide uncertain history and offer read-only Refresh. Never reuse a newer grant for an earlier click or announce stale success. Preserve the frozen notice and real tab DOM used by the comparison. Keep both controls usable at narrow widths without covering the composer.
- **Validate.** Run `node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel*.test.tsx src/renderer/ipc/ordinaryChat*.test.ts spikes/tauri-dev-shell/src/transport.test.ts` and `npm run tauri:dev:typecheck`. Cover focus, keyboard cancellation, duplicate titles, eight tabs, stale selection, disabled sibling clear, independent drafts, inactive file view, lost acknowledgements and sequential recovery.

### Task 6 — Verify pure decisions with Rust Anything

- **What to do.** Add a separate locked offline replay, using the actual TypeScript functions called by the ordinary owner. Compare clear eligibility, target IDs, retained and visible ordering, per-tab Resume invalidation, title eligibility and next index with exact extracted Rust runtime predicates where applicable and verification-only ports for Node-only decisions. Cross-check the shared target semantics against Tauri 27 and real Electron repository tests. Keep the stricter ordinary busy rule explicit. No database writes, I/O or provider execution in the pure replay.
- **Pattern.** Mirror `scripts/tauri-dev-shell-ordinary-tabs-parity.mjs:39–139`. Pin new sources, toolchain, adapter, recordings and lockfile. Use seed 47 with recorded, fresh, perturbed, independently authored and malformed cases. Cover mixed stamps, detached rows, repeated clear, duplicate labels, interrupted siblings, non-null sessions, empty and full histories. Require nonempty exact matches, zero differences, no dropped cases, clean diff and gate.
- **Gotcha.** In owned scratch deliberately broaden context to workspace, omit detached rows, restamp cleared history, reuse a cleared Resume source and derive the next index from visible length. Require each change to fail for the intended reason, restore and rerun. Verify the replay cannot ship. Preserve all prior pins, including `devShellOrdinaryTabs.ts`, `devShellOrdinaryResume.ts`, `devShellChatResume.ts`, `chatTabSelection.ts`, title, label, UUID and native membership and Resume extracts, shared recovery and common IPC transport. Keep strict Tauri 33 Git checks.
- **Validate.** Run `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-ordinary-clear-parity.test.ts`, `npm run tauri:dev:stage`, `node scripts/tauri-dev-shell-ordinary-clear-parity.mjs`, `node scripts/tauri-dev-shell-ordinary-tabs-parity.mjs` and `npm run tauri:dev:git-staging:parity`. Rerun all earlier proofs in the gate.

### Task 7 — Prove behavior with independent storage and packaged checks

- **What to do.** Have independent authors exercise real migrated SQLite, the authenticated sidecar and a private packaged macOS arm64 WebView. Drive the actual controls and observe the renderer’s own requests. Check unchanged sibling and hidden records separately from what is painted. Use deterministic synthetic data only. Verify native architecture and offline confinement.
- **Pattern.** Use `scripts/tauri-dev-shell-offline-github-smoke.mjs:206–301` for owned scratch and the Tauri 46 smoke, `W/ordinary-tabs.rs:155–244` and probe for one-shot fault injection. After writer exit, copy the owned database and matching WAL before the supervisor replaces the process. Inspect again after shutdown. Use fresh launches within the restart budget. Never write to the live copy from a probe, create substitute grants, count injected outcomes as proof or alter public launch options.
- **Gotcha.** Preserve the unique ordinary constructor, held Stop predicate, Resume broker argument and `ordinary_chat_ticket` instrumentation anchors used by earlier packages. Keep new hooks in the private copy only. Require the expected phase order, observed writes and stream counts, restart counts and cleanup. Negative controls must catch stale history, missing or changed sibling/event rows, forged success and duplicated writes. Log only bounded case IDs, counts and digests. No transcripts, prompts, labels, drafts, tokens or profile paths.
- **Validate.** Run `node scripts/vitest-electron.mjs run src/main/tauri/devShellOrdinaryClearSqlite.test.ts scripts/tauri-dev-shell-ordinary-clear-smoke.test.ts` and `node scripts/tauri-dev-shell-ordinary-clear-smoke.mjs`. Record each matrix result separately from the comparisons.

| Exercise | Required evidence |
| --- | --- |
| Direct interaction | Create A and B with independent drafts, titles and interleaved turns. Interrupt both. Cancel each dialog. Confirm A only. Keep B’s exact events and Resume eligibility. Try reusing the stale A binding. Resume B only via a new read and click. |
| Retention | Close populated C, clear A, send and interrupt a new turn in A, then Resume it. Inspect the bounded recovery input privately for absence of pre-clear text. Confirm workspace clear. C is included, the old A stamps are unchanged, and every event and checkpoint reference survives. Test clear then close and a separate detached-only workspace. |
| Next messages | Send after both scopes, including a manual title and a deliberately renamed Untitled tab. Verify the global high-water mark, four ordered fragments, cancellation, new Resume eligibility and explicit null session. Earlier messages never appear in the new reply context. |
| Limits and isolation | Reach the turn, event and byte bounds including hidden and detached records. Clear, close, reopen and restart. No new capacity appears. Confirm eight tabs still work. Deny forged IDs, replaced lease, changed checkout, foreign feed, other workspaces, imports and mixed fixture modes. |
| Races | Race clear with clear, edit, close, Send and Resume from one read. Only one may commit. Reject active, workspace and inactive sibling clears during streaming, including Stop and Force settlement. The original stream and status sequence remain intact. |
| Both scopes and process loss | For each scope, crash before the write, after updating inside the transaction before commit, after commit before acknowledgement, and after acknowledgement before readback. Only the complete pre-state or committed result may survive according to the barrier. Detect partial updates and extra stamps. No second write or stale success. |
| Document and process lifetime | Reload with a dialog open and after each successful operation. Lose the sidecar while confirming and during readback. Revoke stale clicks across new generations even with identical rows. Require explicit refresh and fresh confirmation after uncertainty. No automatic execution, clear or retry. |
| Exit | Graceful and interrupted shutdown leave no owned sidecar, job, subscription, lease, profile, WAL copy or scratch package. A fresh launch has no earlier messages or drafts. |

### Task 8 — Update scope documentation and obtain review

- **What to do.** Update the inventory description and exact assertion for only `chat:clearContext` and `chat:clear`. Keep fork fixture-only. Regenerate and inspect the one scope change. Document the confirmation UX, idle-only sibling restriction, detached-only case, draft lifetime, storage limits, recovery and rollback in the nearby guidance. Verify both new script suites run in the full gate.
- **Pattern.** Follow the Tauri 46 implementation report. Record the measured source digest, commands, real failures and reruns, direct evidence, cleanup, ordinary walkthrough and both comparison report hashes. Keep the approved Tauri 44 baseline and archives unchanged.
- **Gotcha.** Require independent code review of the IPC boundary, SQLite transactions, native admission and private packaging. A separate verifier must recompute final inputs, rerun targeted gates and examine native, cleanup and comparison evidence. Resolve findings and repeat affected checks. Obtain separate named human security approval for Tauri 47 on the final reviewed inputs before closure. Earlier approvals do not transfer.
- **Validate.** Run `node scripts/tauri-route-inventory.mjs --write`, compare with the preflight copy, then run `node scripts/tauri-route-inventory.mjs --check`, the Validation Gate and `/verify`. Leave blocked checks pending.

## Execution Strategy

- **Task shape.** High complexity across renderer state, private IPC, guarded SQLite writes, recovery and native packaging.
- **Pattern.** Parallelization by module followed by evaluator-optimizer review and independent verification.
- **Agents and file ownership.** The lead owns Task 1, the common interface decision, Vitest discovery, inventory, staging, docs, report and final gates. Assign one coder to Rust runtime and inline Rust tests, one to Node runtime, one to renderer and spike transport, and one to the replay crate and runner. Independent test authors own the Node and SQLite tests, renderer and transport tests, replay controls and private package/probe tests respectively. Keep each file with one owner. A code-review agent and separate verifier are mandatory. A named human decides security approval.
- **Orchestration.** Prefer a team only when `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` and TeamCreate is available. Otherwise use parallel subagents in waves. Finish preflight, failing tests and the Task 2 interface first. Implement Rust and renderer alongside Node Tasks 3–4. Prepare independent cases in parallel. Bind Tasks 6–7 to integrated code before Task 8. Serialize staging, builds, desktop runs and comparisons except the intended Electron and Tauri pair.
- **Rationale.** Independent database witnesses can catch a UI and broker agreeing on the wrong survivors. Serial desktop runs protect profile ownership.

## Execution Bounds

- Limit each work pass to 30 minutes or 40 calls, whichever comes first. Checkpoint the source digest, last verified result and next exact command in the report. Split long suites across passes.
- Stop after 10 minutes without a verified finding or two failed attempts at the same required dependency. Record the specific blocker, evidence and next step. Never count an unavailable desktop or missing tool as a pass.
- Preserve unrelated work. Stop only owned processes, remove only verified disposable artifacts and restore default staging on every exit.

## Validation Gate

Run in Bash from the repository root on the same measured inputs. Use an unlocked native macOS arm64 desktop for packaged runs and comparisons. Confirm tool caches and disk capacity before starting.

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

Recompute the Task 1 measurement. Match both reports to the reviewed source, catalog, inventory and baseline. Verify actual overlap, offline operation, clean shutdown and every ordered ID and Electron/Tauri outcome. Both modes must exit 0 with 19 matches, only the deferred `clean.toolbar` gap and zero regressions. Preserve all protected checks. No new `clean.chat` credit, candidate, rubric change or baseline approval. The inventory must stay at 64/214 commands, 7/24 events and 6/11 streams, leaving 172 unavailable. Inspect new files, restored stage and runtime resources for unintended hooks, data or permissions.

### Ordinary development walkthrough

1. Launch `npm run tauri:dev` without flags. Select Development, create two tabs, give them distinct drafts and interleave synthetic messages. Check both clear scopes are disabled during streaming, even from the idle sibling.
2. Stop a reply. Cancel each dialog by keyboard and check focus and drafts. Confirm only the interrupted tab. Verify the sibling’s transcript, names and selection, and disappearance of Resume for the cleared history. Send again, interrupt and explicitly resume the new turn.
3. Close a populated tab, then confirm workspace clear. Check empty histories, intact tabs and drafts. Send a new message, reload and verify only the new message and reply return. Separately close the sole populated tab and verify workspace clear remains possible until the detached rows are marked.
4. Check project registration entry, workspace location choices, Files, Changes, Metrics, Usage, GitHub pickers, Settings and terminal. Quit, inspect cleanup and relaunch cleanly. Record actual observations and timing-dependent checks separately. Obtain human observations for inaccessible ordinary UI steps.

### Rollback

Stop the owned launch and discard its disposable copy. Restore only the Tauri 47 runtime, test, inventory and documentation changes from the recorded preflight tree, retaining the report. Restore default staging. Verify ordinary clears are denied again, Tauri 46 tabs and Resume still work, the Tauri 27 fixture still clears and both original comparisons pass. No migration or production data conversion is required.

## Acceptance Criteria

- [ ] Each clear requires a separate explicit confirmation on the correct read. Cancel, stale selection, duplicates, active execution and uncertain delivery never trigger an unintended clear.
- [ ] Context and workspace scopes affect exactly their unreverted targets, including detached rows where appropriate. Existing stamps, timestamps, IDs, indices, events, checkpoint references, tab state, drafts and quotas are preserved.
- [ ] Cleared history cannot return through transcript, stale Resume, subsequent Send, restart or reconstruction. New messages and new interruptions work independently in each tab.
- [ ] Independent mocks, disposable SQLite, packaged arm64 verification, ordinary walkthrough, crash matrix, ownership checks, shutdown and zero residue pass.
- [ ] New and prior Rust Anything proofs and strict Git verification pass. All fixtures, Electron behavior, public contracts, renderer hardening and native capabilities remain intact.
- [ ] Both unchanged comparisons produce 19 matches, one Browser gap and zero regressions. Direct clearing evidence is recorded separately.
- [ ] All blocking gates and `/verify` pass. Independent technical verification and separate named human approval are recorded. Browser stays deferred. Production Tauri remains **NO-GO**.
