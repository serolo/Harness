# Plan — Tauri 48 — Offline Conversation Forking and Seed Isolation

## Ticket / Feature

Add **Fork** to a deliberately created, completed synthetic example in the existing **Offline simulated chat** panel in unflagged `npm run tauri:dev`. Limit it to the original launcher-owned disposable Development workspace. Open an independent pending child with an empty transcript and an intact, unconsumed seed.

**Planning only.** The pre-code architecture and security decision, implementation, independent verification and separate named human approval are pending. Tauri 41 Browser, including Claude in Chrome, stays deferred. Production Tauri remains **NO-GO**. No production root `src-tauri`.

### Architecture and security decision required before implementation

Electron’s `chat:contexts:fork` reads a completed saved turn with a nonempty session and a supported harness. Its renderer further restricts Fork to the final eligible response. Ordinary Tauri sends and Resume deliberately use null sessions. A generic completed ordinary turn cannot satisfy this contract. Do not promote it by editing its saved row, accepting a seed from the renderer, recognizing a magic prompt or weakening Transcript’s predicate.

**Proposed decision for Task 1.** Offer **Add offline fork example** separately from **New chat**. Require an explicit click in ordinary Development. The Node owner creates one new manual source tab and one fixed completed exchange atomically. Keep normal startup empty. No new flag, seeded startup, external import, provider execution or second database. A dedicated private grant on the existing create envelope distinguishes this action from ordinary tab creation. The user supplies no example content or metadata.

- Use one deterministic example definition with a fixed short test question, the four existing Development reply fragments, `default` mode, inert `codex` metadata and a fixed synthetic model distinct from the older fixtures. Give it an opaque non-credential session marker generated in Node, for example a versioned offline prefix plus the digest of a domain separator and the fresh source turn UUID. Pin the exact encoding and test vectors in Task 1. This is synthetic data only. No raw parent IDs embedded in child labels or session strings, real provider handles or user content in the marker. No checks based on marker, title or content alone.
- Keep the example tab’s own initial fields null. Only its exact turn and the pending children derived from it may carry the reviewed synthetic tuple. Validate the complete retained source in Node, even when hidden. Bind its identity and permitted lifecycle transitions in the native ledger. Require a matching source marker and retained visibility state on recovery even when the source has been detached or cleared. Keep these checks private. Limit cross-process example and fork metadata to inert values required by the frozen records and bounded private validation fields. Keep auth tokens, hidden rows, drafts and source fingerprints out of public history, telemetry, diagnostics and reports.
- A fresh typed user action creates the child through `chat:contexts:fork` with exactly `{workspaceId, turnId}`. Re-read storage and copy `initialSessionId`, `initialHarness` and `initialModel` from that committed turn. Generate a new ID and position through `ChatContextsRepo.create`, use `Forked chat` and `forkSession: true`. The fork adds no turn or event, changes no source row and calls no seed-claim or execution path.
- Reuse existing schema, typed API and profile lifecycle. The one-source limit and a distinct inert marker per example identify the source without a parent column. Retain private provenance across document reload and the allowed sidecar replacement. A fresh launcher has a different owned profile. If exclusive provenance, non-execution or retention cannot be enforced within existing capabilities, leave the ordinary capability denied and document the blocker. Do not invent a fallback that makes arbitrary chats forkable.

### Interaction and retained state

| Situation | Required outcome |
| --- | --- |
| Fresh launch or normal chat | One normal tab initially. Normal Send, title, Stop, Force, interruption and explicit Resume remain null-session. No example is created on startup. Ordinary replies and the protected comparison never show Fork. The example action is available separately. |
| Add example | Only while idle with at least two free tab slots and sufficient retained storage. Select the verified source. Label it as simulated. One example per launch, including after its turn is cleared or detached. Explain the limit and how to start a fresh disposable launch. |
| Source eligibility | Only the selected live manual tab’s latest visible, unreverted completed example with a nonempty rendered reply and exact tuple. No task, plan, interrupted, failed, pending, streaming, older, hidden, detached, foreign, ordinary null-session or unknown source. Do not use the latest turn across the entire workspace. |
| Fork | Show the existing read-only Fork control only on the eligible response. Disable or hide it while busy or at eight tabs. A successful fresh action appends and selects one verified child. Preserve the source, siblings, ordering, titles and drafts. Duplicate labels are valid. |
| Multiple forks | Allow intentional siblings from the same still-eligible source, each after selecting the source again and obtaining a new verified read. No chaining. Each read admits at most one competing action. At eight tabs no create or fork, while rename, close and eligible clears still work. |
| Drafts and execution | While the example is visible it is draft-only. Children remain draft-only even after losing the source. Use distinct editable, memory-only drafts by workspace and tab ID. Clearly show **Pending offline fork — execution unavailable** on a child. Disable all Send and Resume paths including Enter, form submission and forged direct starts. A normal sibling may still run one synthetic stream. Switching tabs never moves the job or starts work. |
| Rename or close | Preserve identity, position and seed on rename. Use the existing close confirmation, cancellation, neighbor selection and normal last-tab replacement. Closing a child removes just that tab and its draft, never claims its seed. Closing the source detaches its turn and revokes new forks. |
| Clear the source | Preserve the tab, title and draft. Retain the original stamped source in SQLite. The now-empty parent can accept only ordinary null-session messages with fresh visible history. No inherited model, recovered source text or reissued example. Sibling clear leaves an eligible source untouched. |
| Workspace clear | Keep Tauri 47’s explicit confirmation and idle-only scope, including detached-only history. Do not add fake turns or rewrite child tabs. Context clear is unavailable on an empty pending child. Workspace clear remains accessible from that child if history exists. |
| Pending child after source clear or close | Preserve its original unclaimed fields, identity, empty history and draft as Electron does for retained seeds. Mark the source unavailable. Treat the seed as inert metadata, never as authority to read retained content. Any future execution phase must independently revalidate a live unreverted source and deny orphaned seeds. No revival by matching a name, new message or replacement tab. |
| Uncertainty or restart | Drop pending UI actions and all grants. Offer read-only Refresh. Recover only committed state. Never automatically create, fork, select a speculative ID, retry, send, claim, Resume or execute. Restore verified tabs and history. Keep the existing draft lifetime across switches and edits, with drafts discarded on renderer reload or quit. |

Scope excludes fork execution, first-message seed consumption, provider continuation, simultaneous multi-tab execution, real Claude Code or Codex, credentials, network, attachments, slash commands, external tools, imported mutations, live profiles, other workspaces and release work. Preserve project registration, both workspace locations, Files, Changes, Usage, Metrics, GitHub pickers, Settings, terminal ownership and every existing fixture, particularly `--fixture-chat-actions` and `--fixture-chat-fork-stream`.

## Affected Files

Paths below are relative to the repo. `N` means `src/main/tauri`, `F` means `src/renderer/features/chat`, `S` means `spikes/tauri-dev-shell`, `R` means `spikes/tauri-dev-shell/src-tauri/src` and `W` means `scripts/tauri-workflow`. Lines refer to the approved Tauri 47 tree.

### Read before implementing

- Root `AGENTS.md`, `.claude/rules/{security,architecture,conventions}.md` (the referenced `.Codex/rules` is absent), `F/AGENTS.md:3–35,53–68`, `S/AGENTS.md:8–40,89–155` and [.claude/commands/verify.md](../.claude/commands/verify.md). Preserve sandbox, context isolation, disabled Node integration, the typed error boundary and runtime-independent shared contracts.
- [Migration roadmap](tauri-migration-plan.md#task-6--generate-bounded-child-plans-and-keep-dual-runtime-gates-green) lines 249–262, [ADR](../docs/adr/tauri-migration.md), [route backlog](../docs/tauri-route-parity.md#remaining-development-work), [comparison rules](../docs/tauri-workflow-comparison.md) and [approved Tauri 44 expectations](../scripts/tauri-workflow/baseline.json).
- Completed evidence by phase — [25](../reports/tauri-25-offline-chat-history-and-conversation-tabs-implementation-report.md), [26](../reports/tauri-26-offline-conversation-tab-management-implementation-report.md), [27](../reports/tauri-27-offline-conversation-forking-and-history-clearing-implementation-report.md), [28](../reports/tauri-28-offline-message-streaming-and-cancellation-implementation-report.md), [29](../reports/tauri-29-offline-conversation-resume-and-session-recovery-implementation-report.md), [30](../reports/tauri-30-offline-forked-conversation-execution-and-session-isolation-implementation-report.md), [34](../reports/tauri-34-automated-electron-versus-tauri-workflow-comparison-and-regression-reporting-implementation-report.md), [38](../reports/tauri-38-offline-chat-composer-and-message-streaming-parity-implementation-report.md), [44](../reports/tauri-44-offline-integrations-settings-parity-implementation-report.md), [45](../reports/tauri-45-offline-conversation-resume-and-interruption-recovery-implementation-report.md), [46](../reports/tauri-46-offline-conversation-tab-management-and-isolation-implementation-report.md), [47](../reports/tauri-47-offline-conversation-history-clearing-and-retention-implementation-report.md). Reuse 25–27 for saved membership and creation, 28–30 for interruption, seed isolation and crash windows, 34/38/44 for protected comparisons, 45–47 for read ownership, drafts, sparse visible histories and retained quotas. The execution and concurrent job grants of phase 30 stay fixture-only.
- `src/shared/ipc.ts:274–300,926–929`, `src/preload/index.ts:75–90`, `src/renderer/ipc/index.ts:35–49,104–120`, `src/renderer/ipc/ordinaryChatClear.ts:1–27`. Keep public request and response shapes. No new public routes, preload methods, native commands or capabilities.
- `src/main/ipc/register.ts:1789–1820,1891–1911,2783–2808,2845–2872`, `src/main/ipc/register.tasks.test.ts:385–433,734–817`, `F/Transcript.tsx:1464–1470,1525–1536`. Separate the handler’s persisted metadata check from the UI’s latest-response check. The ordinary owner must enforce both plus visibility. Never reach the provider or claim path.
- `src/main/db/repos/chatContexts.ts:66–94,125–188`, `turns.ts:104–185,236–285` and `events.ts:65–90` in the same directory. Preserve UUIDv7 allocation, monotonically increasing turn indices, ordering, detached records and `reverted_at`. `claimForkSeed` is forbidden in this ordinary phase.
- `N/devShellChatEditPolicy.ts:12–31,57–116`, `N/devShellChatActions.ts:36–98`, `N/devShellChatActionStore.ts:135–178`, `N/devShellChatForkStream.ts:24–51`, `N/devShellOrdinaryChat.ts:48–98`, `N/devShellOrdinaryTabs.ts:7–63`, `N/devShellOrdinaryClear.ts:1–49`. The earlier fixed Delivery identity, fixed positions and consumed session rules are inappropriate for a renamed ordinary child.
- `R/chat_actions.rs:10–34`, `R/chat_edit.rs:33–68,104–166`, `R/chat_stream.rs:237–318`, `R/workflow_comparison.js:1599–1663`. Keep fixture write predicates and the clean comparison unchanged. Review `scripts/tauri-dev-shell-ordinary-clear-parity.mjs:38–111` and `scripts/tauri-dev-shell-ordinary-clear-smoke.mjs:178–280` before touching pinned logic or instrumentation anchors.

### Modify

- `N/devShellChatStreamStore.ts:63–166,184–258,262–438` for narrowly validated retained metadata and capacity. `N/devShellChatStream.ts:224–289,308–491,642–822,913–942` for guarded source and child writes, reads and admission. `N/devShellSidecar.ts:154–156,1584–1593,1854–1869,2079–2121,2141–2215,2439–2449` for ordinary-only dispatch. Extend `N/devShellSidecar.test.ts:111–123,1197–1274,3594–3620`.
- `R/ordinary_chat.rs:17–198,233–563,592–1232`, `R/broker.rs:110–143,224–228,310–340,4526–4586` and `R/supervisor.rs:1501–1595,2611–2686` for grants, exact transitions, stream denial and inline tests. Keep additional native pure predicates local to ordinary chat.
- `S/src/transport.ts:696–791,886–903,1617–1757,2183–2433,2475–2540` and `S/src/transport.test.ts:651–692,4320–4546` for private history bindings, strict validation and denied starts. `F/ChatPanel.tsx:141–180,619–659,848–891,1254–1302,1596–1648,1797–1832,2145–2162,2289–2394`, `F/useFixtureChatStream.ts:37–100,114–135,179–212,308–370,520–570` and `F/FixtureChatComposer.tsx:13–71,97–107` for selection, readback and editable draft-only mode.
- `vitest.config.ts:77–81`, `scripts/tauri-route-inventory.mjs:34–40`, `scripts/tauri-route-inventory.test.ts:28–44`, generated `reports/tauri-route-inventory.md:33`, `docs/tauri-route-parity.md:17–52,86–92,130–155`, `F/AGENTS.md:3–35`, `S/AGENTS.md:89–116` and `S/README.md:19–80,171–198`.

### Create

- `N/devShellOrdinaryFork.ts` for pure source, eligibility, seed and execution-denial predicates. `src/renderer/ipc/ordinaryChatFork.ts` for typed, read-bound callbacks.
- `N/devShellOrdinaryFork.test.ts`, `N/devShellOrdinaryForkSqlite.test.ts`, `F/ChatPanel.ordinaryFork.test.tsx` and `src/renderer/ipc/ordinaryChatFork.test.ts` for independent regressions.
- `S/ordinary-fork-rs/` with locked offline crate, adapter and vectors, `scripts/tauri-dev-shell-ordinary-fork-parity.mjs` and its `.test.ts`.
- `scripts/tauri-dev-shell-ordinary-fork-smoke.mjs`, its `.test.ts`, `scripts/tauri-dev-shell-ordinary-fork-probe.cjs` and `W/ordinary-fork.{js,rs}` for private verification only.
- `reports/tauri-48-offline-conversation-forking-and-seed-isolation-implementation-report.md` for the decision, preflight, checkpoints, evidence, exceptions, rollback, independent verdict and human approval.

## Ordered Tasks

### Task 1 — Freeze Tauri 47 and decide the boundary

- **What to do.** Before writing implementation code or introducing non-null metadata, the implementation lead and an independent technical security reviewer must record an explicit **GO for the isolated example and pending children only** or **NO-GO** in the implementation report. Include the proposal above, rejected options, precise encodings and trust boundaries, allowed output, authority lifetime, source clearance and detachment, isolation on restart, irreversible seed-use prohibition and rollback. Record reviewer identity and the decision rationale. If any guarantee cannot be enforced, keep the grant closed and record the specific gap. Final named human security approval is separate.
- **Pattern.** Follow [Tauri 41’s decision process](tauri-41-offline-browser-and-toolbar-parity-plan.md#architecture-and-security-decision-before-implementation) only for review sequencing. Use `scripts/tauri-workflow-compare.mjs:193–250,369–415` for input identity and the Tauri 47 report for evidence.
- **Gotcha.** HEAD understates this worktree. At planning, `codex/tauri-08-workspace-lifecycle` at `2c869481c8a94b62d67d76afd0d58deff752a92e` had 134 modified and 704 untracked files before this plan. Preserve all prior work. Inventory changes in Task 8, while the approved baseline, archives and scenario catalog stay fixed. Do not create a candidate.
- **Validate.** Record `git status --short --untracked-files=all`, `git rev-parse HEAD`, `uname -sm`, `df -h .`, `node -v`, `rustc -V`, `cargo -V`, `cat spikes/tauri-dev-shell/src-tauri/resources/dev-shell/stage-manifest.json`, `node scripts/tauri-route-inventory.mjs --check`, the gate checksum command, private smoke anchors and the measurement below. Save an owned copy of the initial inventory. Investigate drift before depending on earlier evidence. Run `node scripts/vitest-electron.mjs run src/main/ipc/register.tasks.test.ts src/main/tauri/devShellChatActions.test.ts src/main/tauri/devShellOrdinaryClearSqlite.test.ts src/renderer/features/chat/ChatPanel.fixtureActions.test.tsx`. Require the written decision before Task 2.

| Preflight | SHA-256 |
| --- | --- |
| 1,342 measured source files | `156132263b9127f6ae37336dd2f4ede4db92b006d85d036ac8f8a37468f68172` |
| Tauri 44 baseline | `d2b1d1c6ebb0ea156448482fc6e9c2a31ac427cef8556cf30e67d3a5bd7af3ff` |
| Ordered scenarios | `3fa050ff97b064e776e6c76ca6f4cf96794c560bb8f02b5fd02bdaaf934215c9` |
| Tauri 47 inventory | `046f44cdb124746cd4e1eb2008a0b172f763ce89c052ff8d8c8cf19321f3adeb` |
| Capability | `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` |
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

### Task 2 — Agree private envelopes and reproduce missing behavior

- **What to do.** Freeze the internal vectors for Tasks 3–5 in the report. Require the current authenticated `main:<feed>` owner, original checkout and generation. Issue two distinct kinds of one-use grant after `chat:contexts:list` then `chat:history`. An example grant authorizes only the existing `chat:contexts:create` with exactly `{workspaceId}`. A fork grant authorizes only `chat:contexts:fork` with exactly `{workspaceId, turnId}` for the verified source. Both return a frozen `ChatContextRecord`. Leave generic ordinary Fork denied and ordinary New chat unchanged.
- **Pattern.** Mirror `S/src/transport.ts:2183–2409` and `R/broker.rs:110–143`. Use distinct optional private envelope fields, for example `ordinaryExampleToken` and `ordinaryForkToken`, never public payload fields. Associate the fork grant with the source context and turn in the verified read. Use Rust’s existing random 128-bit format. Reject missing, malformed, null, mixed, duplicate, swapped and cross-mode bindings. Native code constructs a fixed private example discriminator for the sidecar from the admitted ticket alone. Keep Node unaware of native tokens. Strip the discriminator before normal parsing. No caller-defined session, harness, label, model, prompt, path, profile or nested request for the example.
- **Gotcha.** Availability must account for hidden and detached records. Let Node return bounded private availability and a source integrity witness alongside history from the same transaction. Fingerprint the immutable source fields and ordered events. Verify ownership, detachment and clear state separately against the expected transition. Rust must check the witness against the originally observed example, then strip it before public projection and proof capture. Never authorize a fork from the witness alone. Preserve raw unbound denial tests separately from authenticated Node dispatch tests. A grant for the example cannot perform an ordinary edit or vice versa.
- **Validate.** Register the two script suites in `vitest.config.ts`. Before runtime edits, independent authors run `node scripts/vitest-electron.mjs run src/main/tauri/devShellOrdinaryFork.test.ts src/renderer/features/chat/ChatPanel.ordinaryFork.test.tsx` and demonstrate missing example creation and missing ordinary Fork on a valid source. Record behavioral failures with the existing code loading successfully. Repeat after integration. Run `node scripts/vitest-electron.mjs run src/main/tauri/devShellSidecar.test.ts spikes/tauri-dev-shell/src/transport.test.ts` for existing denials.

### Task 3 — Commit and validate the source and fork in Node

- **What to do.** Dispatch the two operations under `session.ordinaryChat` before the generic edit path. Validate owner and copy exact scalar fields synchronously with the existing parser and a strict private discriminator check. Reserve the one viewed read at admission. Serialize with tab edit, clear, list replacement, Send and Resume. Recheck idle state, feed revision, generation, checkout, database and lease inside the existing transaction and immediately before commit. Preserve immediate retirement and the single startup reconciliation before traffic.
- **Pattern.** Follow `N/devShellChatStream.ts:224–289,369–491` and `N/devShellChatActionStore.ts:135–178`. Use separate decisions and write branches. For the example, create a normal tab, allocate `TurnsRepo.nextIdx`, create the turn, set its inert session after ID allocation, append one fixed user event and four exact assistant fragments, then finalize as completed with consistent timestamps. No intermediate state visible, status broadcast, job, real provider or synthetic streaming invocation. Read back every field. Check cardinality and full before/after equality including existing events, timestamps, stamps, checkpoints and workspace status. Detect extra trigger writes via transaction-local change counts as in Tauri 47.
- **Fork.** Recompute eligibility from the committed source in the same transaction. Resolve by globally unique ID, validate workspace, live membership, latest visible position in that tab, completed status, exact canonical contents, inert metadata, no stamp, idle execution and room for a child. Validate the next safe tab position. Insert only the child with the persisted tuple. Require a fresh ID, exact append and no change to any other record. Never clone a transcript, execute, claim, consume or silently recreate a lost seed. Block child starts at both admission and transaction recheck even for forged plain null-session requests. Guard the visible source in the same places.
- **Retention.** Extend the raw SQL checks and typed validation in `N/devShellChatStreamStore.ts:262–438` by exact exceptions, preserving null defaults elsewhere. Check types, byte bounds, canonical JSON, UUIDs, retained source identity and unique index even on reopen. Retain only the in-memory native source digest for comparison with a private Node presence and digest witness after a clear or close. Reject drift even if no pending tab remains. Validate all child tuples against the single retained source and require zero child turns, including hidden ones. Fail closed on inconsistent pairs, duplicate sources, substituted profiles, changed metadata or resurrection. Keep all 32 turns, 128 events and 65,536 bytes as upper bounds with admission headroom, including detached ID width and cleared history. Require room for two tabs when offering the example and one for a fork. Do not reserve a slot after the example is created. Creation of a child consumes no turn capacity.
- **Gotcha.** The pinned tab predicate rejects seeded children and the ordinary turn check rejects any provider session. Add a narrow validated branch around each. Never bypass full checks or relax fixture mode. A retained but hidden source can establish storage consistency only. Never pass it to recovery, title calculation, public history or fork admission. For normal tab edits preserve unchanged seeded fields and the existing close transaction. No changes to database schema or Electron repositories.
- **Validate.** `node scripts/vitest-electron.mjs run src/main/db/repos/chatContexts.test.ts src/main/db/repos/turns.test.ts src/main/tauri/devShellOrdinary*.test.ts src/main/tauri/devShellChat*.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellWorkspaceReview.test.ts`. Include injected lease loss, feed retirement, trigger rollback, partial rows, altered bytes, real checkpoint references, quota boundaries and exact pre/post states. Assert zero calls to claim and provider paths.

### Task 4 — Enforce native transitions and execution denial

- **What to do.** Add explicit example and fork transitions to `R/ordinary_chat.rs`. Bind each action to its route, read sequence, ordered membership, verified history fingerprints, applicable source identities, original Development checkout, document feed and sidecar generation. Serialize with stream reservation using the existing streams-before-feeds lock order. Spend the entire read on one successful reservation. Retire all grants on replacement or superseding or failed reads, navigation and cleanup. Only a new list may start a replacement. Reject stale starts before reserving stream IDs in `consume_if`.
- **Pattern.** Mirror `R/ordinary_chat.rs:59–198,273–384,394–563` and `R/supervisor.rs:1501–1595,2611–2686`. Preserve the pinned normal validators. Validate all exceptional fields, IDs and associations first. A temporary copy with only the validated synthetic fields normalized may reuse `valid_membership` and `chat_stream::ordinary_history` for structural checks. Fingerprint and compare the actual unmodified rows. Retain only bounded private identities and fingerprints for verification. Never restore grant authority from a pending transition or SQLite by itself.
- **Readback.** Require append of one exact tab plus one exact source at the previous high-water index for example creation. Require append of one matching pending tab, identical ordered turns, unchanged detached availability and unchanged high-water index for fork. Validate acknowledgement against the subsequent ordered list and history. On lost response allow only the complete pre-state or complete committed result. After success allow only the committed result with that ID. Reject partial changes, old IDs, altered siblings, substituted seeds, reordered rows and stale proof. Preserve hidden-source identity across clear, close, restart and later normal sends without exposing hidden IDs. Verify seeded siblings through ordinary create, rename, close, clear and normal stream settlement.
- **Gotcha.** `chat_edit::Change::acknowledge` only accepts a non-null create result. Do not funnel Fork through that path. Ordinary stream admission currently accepts an unbound Send for a live ID. Reject pending children and the visible example before admission even with an empty default payload. Do not relax the fixture permits or issue a Resume grant from the example.
- **Validate.** `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml ordinary_chat` and `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --features workflow-comparison ordinary_chat`. Test substitution, same-content fresh reads, source disappearance, invalid child linkage, mixed grants, cross-generation loss before and after acknowledgement, races and original proof preservation.

### Task 5 — Wire the real panel and editable draft-only tabs

- **What to do.** Expose only typed no-argument callbacks captured from the exact history object and target. Reject clones, extra fields, accessors, symbols, inherited data, bad UUIDs, mixed grants and disposed transports. Retire the read synchronously on use. Recheck identity after event registration and before dispatch and publication. Preserve the ordinary scope continuity check separately from authorization. Capture denied IDs before `startStreamAfterEventBarrier` discards the read.
- **Pattern.** Extend `F/ChatPanel.tsx:848–891,1254–1302,1797–1832,2145–2162`. Show the example action beside New chat, with an explanation of the temporary sample and remaining space. Pass a bound handler to existing read-only `Transcript` only for the selected eligible response. Keep fixture flags and their handlers independent. Revalidate turn and tab synchronously, prevent double clicks, invalidate stale closures on A → B → A and reject pending clear, rename, close, execution or uncertain state. A tab switch never results in a deferred operation.
- **Selection and drafts.** Verify the acknowledgement, unchanged prefix, expected new tab, exact resulting history and continuity before selecting, focusing or reporting success. Separate the example’s populated readback from the existing empty-child notice. If ambiguous, suppress stale success and offer Refresh without repeating the write. Keep the actual notice and singleton startup DOM used by comparison. Make pending status visible and accessible at narrow widths. Use the existing per-tab draft map. Distinguish permanent draft-only state from temporary execution blocking. No draft transfer or persistence. Hide execution affordances or disable them with the reason. Support ordinary sibling Send, Stop and explicit Resume even with the example and pending siblings present.
- **Gotcha.** Update both initial and post-stream `validOrdinaryHistory` checks. Preserve the exact saved prefix. Keep the existing standalone fork fixture’s first-Send hint out of ordinary mode. Never read parent history into a child, even after clearing or replacing the source.
- **Validate.** `node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel*.test.tsx src/renderer/features/chat/sessionRecovery.test.ts src/renderer/ipc/ordinaryChat*.test.ts spikes/tauri-dev-shell/src/transport.test.ts` and `npm run tauri:dev:typecheck`. Test keyboard, selection, cancellation of close, duplicate labels, draft isolation, forged submit, blocked starts, stale views, lost acknowledgements and reload.

### Task 6 — Verify pure decisions with Rust Anything

- **What to do.** Build a separate locked replay for example capacity, latest eligible source selection, inherited metadata, exact child append, retained versus visible projection, source invalidation, sibling isolation and execution denial. Record actual pure TypeScript functions called in ordinary production paths, including the original validated rows. Compare against exact Rust runtime predicates where applicable and an explicitly identified verification-only port for Node-only logic. Cross-check shared semantics against Tauri 27 vectors and real Electron repository tests. Label stricter ordinary constraints. Keep database, ID generation, launcher and provider work outside the pure replay.
- **Pattern.** Follow `scripts/tauri-dev-shell-ordinary-clear-parity.mjs:38–111,310–407`. Lock cached Rust Anything 6.1.0, Node, source extracts, dependencies, adapter, inputs, recordings and expected digests. Require nonempty exact matches and no dropped cases, seed 48, recorded, fresh and perturbed runs, independent and malformed samples. Include renamed children, lookalike labels, missing or wrong metadata, stamps, detached gaps, unrelated later sibling turns, multiple forks, capacity and attempted execution.
- **Gotcha.** In owned scratch introduce deliberate faults admitting a cleared source, accepting parent substitution, copying history, consuming the pending seed, accepting a ninth tab and allowing child Send. Require each to fail for the expected field. Restore then rerun diff and gate. Do not repin earlier proofs. Preserve the unique `idx: ws.turns.length,` extract, `valid_tab`, `valid_membership`, title, label, UUID, clear and Resume predicates, the Tauri 47 runtime file list, shared recovery, common renderer transport and strict Tauri 33 Git verification. Keep the crate and probes out of shipped resources.
- **Validate.** `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-ordinary-fork-parity.test.ts`, `npm run tauri:dev:stage`, `node scripts/tauri-dev-shell-ordinary-fork-parity.mjs`, `node scripts/tauri-dev-shell-ordinary-clear-parity.mjs`, `npm run tauri:dev:chat:actions:parity`, `npm run tauri:dev:chat:fork-stream:parity` and `npm run tauri:dev:git-staging:parity`. Rerun all earlier suites in the gate.

### Task 7 — Independently prove the ordinary and packaged workflows

- **What to do.** Use independent tests and a private packaged arm64 WebView driver to exercise real controls, the supervised owner and copied SQLite state. Verify the Rust binary, staged Node and native SQLite module are arm64. Use one fresh disposable launch per fault case within the restart budget. Observe actual requests and returned rows. Do not mint grants, inject successful outcomes or bypass the panel. Record only bounded case IDs, digests and counts. No prompts, transcripts, drafts, labels, session markers, tokens or profile paths in logs or reports.
- **Pattern.** Mirror `scripts/tauri-dev-shell-ordinary-clear-smoke.mjs:16–88,178–325`, `scripts/tauri-dev-shell-ordinary-clear-probe.cjs`, `W/ordinary-clear.js:139–256`, `W/ordinary-clear.rs:1–58,190–276` and `scripts/tauri-dev-shell-ordinary-clear-smoke.test.ts:33–91,252–304`. Use the private build copy only for native fault hooks. After writer exit, capture the owned DB and matching WAL before replacement. Compare the independent copies with the shutdown copy. Verify old rows byte-for-byte, including checkpoints, and detect extra writes and missing events. Never write through the probe to the active database.
- **Gotcha.** Preserve previous package anchors including the ordinary constructor, held Stop condition, Resume source argument, `ordinary_chat_ticket`, the contiguous broker block through `ordinary_chat_request`, the clear token hook and clear barriers. Keep the original `clean.chat` proof and DOM untouched. A visible Fork button or an unverified comparison row cannot prove creation or isolation.
- **Validate.** Run `node scripts/vitest-electron.mjs run src/main/tauri/devShellOrdinaryForkSqlite.test.ts scripts/tauri-dev-shell-ordinary-fork-smoke.test.ts`, `node scripts/tauri-dev-shell-ordinary-fork-smoke.mjs` and the ordinary walkthrough below. Document the test layer for each row, observed counts, failures, corrections and final result.

| Exercise | Independent evidence required |
| --- | --- |
| Clean and example | No startup writes beyond normal bootstrap. Ordinary completion remains ineligible. Explicit Add creates exactly one example, one completed turn and five events, with no stream start. No second example after rename, close, clear or restart. |
| Actual Fork | Verify the real response control, fresh selected child ID and position, exact stored seed, empty transcript, original tab and events unchanged, and zero seed claims or execution. Distinct drafts, rename, switch, cancel close, confirmed close, final replacement and multiple same-title children. |
| Clear and close | Test parent close before clear, context clear before close, detached-only workspace clear, workspace clear with pending children, sibling clear, post-clear normal Send and interrupted Resume. No source text in later prompts and no reactivation by previously captured callbacks. |
| Rejection and scope | Independently exercise fake labels, pasted example text, corrupted tuple and events, malicious extra fields, missing source, foreign workspace, bad lease or checkout, old document, changed generation, task, imported, registered, replacement and conflicting fixture modes. Deny raw sends or Resume on draft-only IDs including after reload. |
| Limits and contention | Exercise six, seven and eight tabs, exhausted retained turns, event and byte budgets with closed IDs charged. Race two forks from the same read against example, edit, clear, close, Send and Resume. One valid winner at most. Verify one ordinary sibling stream, Stop and Force remain isolated. |
| Example and fork separately | Kill before write, during the transaction after insertion, after commit before response, and after acknowledgement before readback. Check rollback versus one complete result, unchanged existing rows, no extra seed, no repeated delivery and no stale success. Also lose a read or navigate while holding the original binding. |
| Negative controls and exit | Reject a forged success, altered source event, missing checkpoint, wrong seed, duplicated child, copied transcript and unauthorized stream. Verify reload and supervised recovery, graceful and interrupted shutdown, absence of jobs, subscriptions, processes, leases, profiles, DB/WAL copies, scratch packages and proof hooks. Verify a fresh launch is clean. |

#### Ordinary development walkthrough

1. Launch `npm run tauri:dev` without flags on an unlocked macOS arm64 desktop. Choose Development and send a test message normally. Verify a completed null-session reply has no Fork and New chat still creates a normal empty tab.
2. Choose **Add offline fork example**. Check the simulated response, type a parent draft and click **Fork**. Confirm a selected **Forked chat** with no copied messages. Type a different draft, try Enter and Send, return to the parent and verify its original draft and response. Rename and close a pending tab with cancellation first. Create two intentional siblings from fresh selections.
3. Run a normal sibling reply, switch tabs during streaming and verify Fork remains unavailable. Stop and explicitly Resume the normal conversation. Reload with pending children, confirm saved state, memory-only draft loss and no automatic execution. Clear the example, verify inert existing children and no new forks. In a separate launch close the example before clearing workspace history.
4. Check registration, both workspace locations, Files, Changes, Usage, Metrics, GitHub pickers, Settings and Terminal. Quit, inspect cleanup and relaunch cleanly. Record observations separately from the private smoke. Obtain human observations for any inaccessible ordinary UI steps, without combining them with security approval.

### Task 8 — Correct scope documentation, compare and obtain independent review

- **What to do.** Change the one inventory description for `chat:contexts:fork` to distinguish ordinary example-based creation and the existing standalone fixtures. Preserve the two clear and three edit routes. Update historical denials and current scope in the backlog, nearby guidance and README. Explain the explicit action, one-source lifetime, pending drafts, no execution, retention, fresh-launch reset, ambiguity handling and rollback.
- **Pattern.** Follow the Tauri 47 report. Record actual file and line ownership, initial and final inputs, pre-code decision, red and green tests, replays, package matrix, ordinary walkthrough, exact report hashes, cleanup and deviations. A technical reviewer must challenge broker, transport, session provenance, SQLite, quota, recovery and private package boundaries. Fix findings with independent failing regressions first and repeat the affected checks and full gate on final inputs.
- **Gotcha.** Require an independent verifier distinct from implementation and review to recompute identities, rerun focused including native and Rust Anything checks and inspect the direct package, ordinary, cleanup and comparison evidence. Record separate named human security approval on those exact inputs before closure. Do not carry any earlier approval forward or request a new baseline. Leave unsupported checks pending.
- **Validate.** `node scripts/tauri-route-inventory.mjs --write`, inspect a one-line scope change against the saved preflight copy, then `node scripts/tauri-route-inventory.mjs --check` and `node scripts/vitest-electron.mjs run scripts/tauri-route-inventory.test.ts scripts/tauri-workflow-compare.test.ts`. Run the Validation Gate and `/verify`. Confirm both new scripts’ test suites ran in full discovery.

## Execution Strategy

- **Task shape.** High-complexity private IPC, retained SQLite state, cross-generation authorization, renderer isolation and native verification.
- **Pattern.** Parallelization by module after the architecture decision and independent failing cases, followed by evaluator-optimizer review and independent verification.
- **Agents and file ownership.** Lead owns Task 1, integration, discovery, inventory, staging, documentation, report and gates. An independent technical security reviewer evaluates the design before code. One coder owns Node runtime, another owns Rust and inline Rust tests, another owns renderer and spike transport, and another owns the isolated replay crate and runner. Assign separate test-author agents to Node/sidecar/SQLite tests, UI/transport tests, replay controls and private package/driver/probe tests. No overlapping file ownership. A code-review agent and separate verifier are mandatory. A named human supplies final security approval.
- **Orchestration.** Prefer a team if the experimental flag is enabled and TeamCreate is available, otherwise use parallel subagents in waves. Complete Tasks 1–2 first. Implement Tasks 3–5 in parallel against fixed private vectors. Prepare independent cases concurrently, then bind Tasks 6–7 to integrated sources. Serialize staging, builds, desktop sessions and comparisons except each intended Electron/Tauri pair. Complete Task 8 on the final inputs.
- **Rationale.** Separate ownership allows the renderer, broker and storage proofs to detect disagreement. A private probe must independently catch the UI and broker agreeing on a wrong seed.

## Execution Bounds

- **Work budget.** Limit each pass to 30 minutes or 40 tool calls, whichever comes first. Checkpoint the source digest, most recent verified result and next command in the implementation report. Monitor long suites across bounded passes.
- **Progress watchdog.** Stop after 10 minutes without a new verified finding or completed section.
- **Blocked-stop condition.** After two failed attempts at the same required dependency, record the blocker, evidence and next safe step. Never count unavailable desktop access or a missing tool as success.
- Preserve unrelated work. Stop only owned processes, remove only verified disposable artifacts and restore the default stage on every exit.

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

Stop the owned app and discard the temporary launch. Restore only the Tauri 48 runtime, test, inventory and documentation changes from the recorded preflight files, retaining the decision and report. Restore default staging. Verify ordinary Fork and example creation are denied, normal chats retain Tauri 47 behavior, both standalone fork fixtures still work and both original comparisons pass. No migration, production profile change or seed conversion is required.

## Acceptance Criteria

- [ ] Lead and independent security reviewer record an explicit pre-code decision permitting only the disposable example and inert pending children. Normal startup and conversations retain null-session behavior.
- [ ] Genuine eligible user interaction adds a single example, then one uniquely identified selected empty child per deliberate fork. Sibling histories, metadata, events, timestamps, checkpoints, drafts and quotas remain correct. Duplicate and concurrent attempts cannot reuse a read.
- [ ] Rename, confirmed close, cancellation, new sibling forks, eight-tab limit, both clear scopes, source loss, normal sibling execution, reload and restart pass. No pending child ever starts work, consumes a seed, receives a transcript or restores hidden history.
- [ ] Forged requests, changed owners, misplaced metadata and stale responses fail closed. Independent mocks, real disposable SQLite, native packaged crash matrix, ordinary walkthrough and zero-residue checks pass.
- [ ] New and previous Rust Anything proofs, deliberate fault controls, strict Git checks and all fixture modes pass. No Electron, schema, public API, hardening or capability changes.
- [ ] Both baseline comparisons retain 19 matches, one known Browser gap and zero regressions. Direct evidence of forking is recorded separately.
- [ ] All blocking gates and `/verify` pass. Independent review and technical verification plus separate named human approval are recorded on the reviewed inputs. Tauri 41 Browser remains deferred. No production root `src-tauri`. Production Tauri remains **NO-GO**.
