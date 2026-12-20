# Plan — Tauri 53 — Offline Concurrent Fork First Send and Seed Isolation

## Ticket / Feature

Let one ordinary conversation and the first message in one pending fork stream together, in either order, in the original launcher-owned disposable Development workspace of `npm run tauri:dev`.

**Planning only · High complexity.** Tauri 52 is the approved boundary. Record the architecture and security decision in Task 1 before changing that boundary. Tauri 41 Browser and Claude in Chrome remain deferred. Production Tauri remains **NO-GO**. Electron remains authoritative for live work.

### Admission and user experience

Create a pending child from the existing **Offline fork example** while idle. An ordinary reply may already be streaming when the user clicks **Send first message**. Conversely, the user can switch away during the first fork reply and explicitly Send or Resume in an eligible ordinary tab. Preserve two independent drafts, previews, histories, activity indicators, Stop, Force stop and confirmed close. A normal follow-up in the child requires a new verified read after settlement.

| Current owner | Ordinary Send or eligible explicit Resume | Established child Send or Resume | Pending first Send | Missing child session |
| --- | --- | --- | --- | --- |
| None | T50 | T51 | T49 | T49 exclusive |
| Ordinary | T50 | T51 | **New** | Deny |
| Established child | T51 | T52 | Deny | Deny |
| First Send, including after capture | **New** | Deny | Deny | Deny |
| Exclusive recovery, two slots occupied or uncertain ownership | Deny | Deny | Deny | Deny |

- Count reservations synchronously. Two jobs across eight tabs maximum, distinct conversations, no queuing. Require the same live workspace, checkout, profile, document feed and generation. Block new starts while settling or draining. At verified release the remaining owner's row controls the newly freed slot. Never upgrade a live first Send to an established job on capture.
- Ordinary means a positively verified ordinary null-session conversation. A masked tuple, missing capture or spent tab during a claim is insufficient. The example remains draft-only. A consumed seed with no inserted turn becomes an empty ordinary tab only after terminal reconciliation, fresh read and explicit user input.
- Keep creation, rename, fork, clear and other unrelated mutations idle-only. Confirmed active close is the narrow exception. Keep T47 hidden and detached history, T48 source ownership, T49 one-shot claims, T50–52 pairings and T52 revocation behavior. Preserve project registration, workspace operations, Files, Changes, Usage, Metrics, GitHub pickers, Settings, terminal and all existing fixture modes.
- Exclude parallel claims, another child alongside first Send, concurrent missing-session reconstruction, nested forks, real providers or tools, credentials, network, attachments, slash commands, imported writes and live profiles. No new public routes, fixture switches, schema, dependencies, native permissions, production root `src-tauri` or baseline change. Never automatically retry, send, fork, claim, reconstruct or Resume on tab changes, startup, reload or recovery.

## Affected Files

### Read before implementing

- [Migration roadmap](tauri-migration-plan.md) lines 52–66 and 249–262, [ADR](../docs/adr/tauri-migration.md), [route backlog](../docs/tauri-route-parity.md) lines 123–194, [comparison rules](../docs/tauri-workflow-comparison.md#offline-simulated-chat) and [approved T44 baseline](../scripts/tauri-workflow/baseline.json). This is a bounded development extension under roadmap Task 6.
- Completed evidence by phase — [25](../reports/tauri-25-offline-chat-history-and-conversation-tabs-implementation-report.md), [26](../reports/tauri-26-offline-conversation-tab-management-implementation-report.md), [27](../reports/tauri-27-offline-conversation-forking-and-history-clearing-implementation-report.md), [28](../reports/tauri-28-offline-message-streaming-and-cancellation-implementation-report.md), [29](../reports/tauri-29-offline-conversation-resume-and-session-recovery-implementation-report.md), [30](../reports/tauri-30-offline-forked-conversation-execution-and-session-isolation-implementation-report.md), [34](../reports/tauri-34-automated-electron-versus-tauri-workflow-comparison-and-regression-reporting-implementation-report.md), [38](../reports/tauri-38-offline-chat-composer-and-message-streaming-parity-implementation-report.md), [44](../reports/tauri-44-offline-integrations-settings-parity-implementation-report.md), [45](../reports/tauri-45-offline-conversation-resume-and-interruption-recovery-implementation-report.md), [46](../reports/tauri-46-offline-conversation-tab-management-and-isolation-implementation-report.md), [47](../reports/tauri-47-offline-conversation-history-clearing-and-retention-implementation-report.md), [48](../reports/tauri-48-offline-conversation-forking-and-seed-isolation-implementation-report.md), [49](../reports/tauri-49-offline-forked-conversation-execution-and-seed-consumption-implementation-report.md), [50](../reports/tauri-50-offline-concurrent-conversation-streaming-and-workspace-status-parity-implementation-report.md), [51](../reports/tauri-51-offline-mixed-conversation-streaming-and-fork-session-isolation-implementation-report.md) and [52](../reports/tauri-52-offline-concurrent-forked-conversations-and-session-isolation-implementation-report.md).
- Use T25–27 for membership, retention and seeds, T28–30 for deterministic execution, recovery and fixture isolation, T34/38/44 for the protected comparison, T45–48 for Resume, active close, clearing and the example source, T49 for claim outcomes, T50–51 for concurrent and mixed admission and T52 for receipts, delayed capture, retained witnesses, revocation and closure evidence.
- Root `AGENTS.md`, `.claude/rules/{security,architecture,conventions}.md` (the local rules directory), `src/main/harness/AGENTS.md:20–44`, `src/renderer/features/chat/AGENTS.md:3–50,155–161` and `spikes/tauri-dev-shell/AGENTS.md:8–51,95–145`. Keep the sandbox, context isolation, CSP and typed AppError boundary. No raw IPC, Node globals or native modules in renderer/shared code.
- Electron references — `src/main/ipc/register.ts:1708–1965,2738–2897`, `src/main/db/repos/chatContexts.ts:122–189`, `src/main/harness/supervisor.ts:260–289,345–421,748–791,915–978,1014–1046` and `src/main/db/repos/{turns.ts:85–137,events.ts:65–90}`. Reuse the authoritative workspace-scoped conditional update, actual winning tuple, context ownership and interruption. Tauri imposes its own stronger source and capacity checks.
- Frozen `src/shared/ipc.ts:274–304,806–849,926–929,1103,1209,1270–1310`, `src/preload/index.ts:79–85,154–210`, `src/renderer/ipc/index.ts:83–138`. Reuse `chat:contexts:*`, `chat:history`, `turn:start`, `turn:interruptContext`, `turn:forceInterruptContext` and `workspace:status`. No Electron behavior changes.
- Paths below use `N = src/main/tauri`, `S = spikes/tauri-dev-shell`, `R = S/src-tauri/src`, `F = src/renderer/features/chat`, `I = src/renderer/ipc` and `W = scripts/tauri-workflow`. Ranges refer to the approved T52 tree.
- Study `N/devShellOrdinaryFork.ts:23–82`, `N/devShellOrdinaryForkExecution.ts:36–239`, `N/devShellOrdinaryForkExecutionStore.ts:18–115`, `N/devShellOrdinaryMixed.ts:18–114`, `N/devShellOrdinaryMixedStore.ts:11–34`, `N/devShellOrdinaryForkPair.ts:1–130`, `N/devShellOrdinaryConcurrency.ts:15–90`, `N/devShellChatForkStore.ts:93–116` and `N/devShellOrdinaryChat.ts:56–124`. Keep the pinned idle selectors, legacy quota calculations and standalone fixtures intact.

### Modify

| Owner | Existing paths and relevant lines | Change |
| --- | --- | --- |
| Node | `N/devShellChatStream.ts:99–142,238–404,460–535,601–694,891–937,994–1336,1379–1479,1538–1604`, `N/devShellChatStreamStore.ts:200–234,493–582` | Reserve compatible jobs, serialize the independent claim, admission and capture, validate overlap, terminal close and restart |
| Node boundary | `N/devShellSidecar.ts:2490–2565,2701–2710` and `N/devShellSidecar.test.ts:3747–3795` | Reuse the authenticated writer, extend private receipt typing only where needed, add correlation and rejection checks |
| Rust | `R/ordinary_chat.rs:28–117,363–433,505–674,725–751,860–1193,1310–1519`, `R/ordinary_concurrency.rs:30–179,185–441`, `R/ordinary_mixed.rs:27–86`, `R/ordinary_fork_pair.rs:43–61` | Separate first-run identity, claims, grant filtering and readback. Preserve extracted T52 functions |
| Rust supervisor | `R/supervisor.rs:508–655,1640–1667,2810–2863,5039–5062,5154–5185,5258–5283,5356–5385` | Correlate ordered private receipts, cancellation and private drains through shutdown |
| Transport | `S/src/transport.ts:899–990,2397–2414,2516–2639,2888–2953,3087–3215,3340`, `I/ordinaryChatForkExecution.ts:5–49` | Private positive permission for a first Send with an ordinary peer, synchronous spending, exact callbacks |
| Renderer | `F/useFixtureChatStream.ts:184–237,274–436,509–611,667–737,781–967`, `F/ChatPanel.tsx:668–727,960–968,1719–1776,2467–2493` | Verify sibling title and seed transitions, per-job controls, waiting and spent-empty states. Preserve `F/FixtureChatComposer.tsx:43–115` explicit activation |
| Independent tests | `S/src/transport.test.ts:4828–5358`, `vitest.config.ts:83–90` | Add role, grant and replay negatives and register the two new script suites |
| Proof | `scripts/tauri-dev-shell-ordinary-{fork-execution,concurrency,mixed,fork-pair}-parity.mjs:3` and the `{concurrency,mixed,fork-pair}-parity.test.ts` imports at lines 2–4 with the same prefix | Delegate verification through the new chain, retain historical results and checks |
| Package | `W/ordinary-mixed.rs:249–308`, `W/ordinary-mixed.js:137–169,222–284`, `scripts/tauri-dev-shell-ordinary-mixed-smoke.test.ts:165–241,485–508` | Change just the free-slot observation in the live pending scenario. Keep denial replays |
| Lead | `S/AGENTS.md:27–51,107–127`, `F/AGENTS.md:12–41`, `S/README.md:56–94,116–135`, `docs/tauri-route-parity.md:149–181` | Document click, restrictions, recovery, proof commands and historical scope |

### Create

- `N/devShellOrdinaryForkFirst.ts` and `N/devShellOrdinaryForkFirstStore.ts` for role selection, eligibility, reservations, claim verification and exact capture. `R/ordinary_fork_first.rs` for the corresponding native policy and evidence.
- `N/devShellOrdinaryForkFirst{,Sqlite}.test.ts`, `R/ordinary_fork_first_tests.rs`, `F/ChatPanel.ordinaryForkFirst.test.tsx`, `I/ordinaryChatForkFirst.test.ts` and `src/main/harness/supervisor.forkFirst.test.ts`. Include native tests under test-only modules.
- `scripts/tauri-dev-shell-ordinary-fork-first-{parity,provenance}.mjs`, `scripts/tauri-dev-shell-ordinary-fork-first-parity.test.ts` and `S/ordinary-fork-first-rs/`. Mirror T52's local Cargo manifest, lock, build script, adapter, port, replay, fixtures, independent cases, race and delivery traces and provenance manifest. No new product dependency.
- `scripts/tauri-dev-shell-ordinary-fork-first-smoke.mjs`, its `.test.ts` companion, `scripts/tauri-dev-shell-ordinary-fork-first-probe.cjs` and `W/ordinary-fork-first.{js,rs}` with `W/ordinary-fork-first-trace.test.rs`. These run only in private verification.
- `reports/tauri-53-offline-concurrent-fork-first-send-and-seed-isolation-implementation-report.md` for decisions, results, rollback and named review.

## Ordered Tasks

### Task 1 — Freeze T52 and decide whether the claim can safely overlap an ordinary job

- **What** — Measure the tracked and untracked worktree. Before runtime, proof or test edits, have the lead and an independent security reviewer record an explicit architecture and security GO or NO-GO in the T53 report. Agree the roles, phase transitions, authenticated evidence, storage accounting, close protocol, checkout retirement, lock order and crash windows below. This decision enables implementation only. If a legitimate overlap cannot be distinguished from unauthorized lineage after a crash or detachment, retain the T52 refusal and document the unresolved boundary.
- **Pattern** — T52 report Tasks 1 and 8. Entry HEAD `2c869481c8a94b62d67d76afd0d58deff752a92e` plus local changes. Expect 1,480 measured inputs at `16278df0e66be3914717565197bd88e2d4d0df26c86e9445165dbe6e2833ef40`. Verify the 60 after-hashes and 27 originals in `S/.smoke/tauri-52-preimages-16278df0e66b.tar.gz` (SHA-256 `addc359201d3deb7dd31d2fe3a4078324b5b63fcbd174879f6f995a2cd581d97`). Check both T52 comparison JSON files against the report hashes and all 20 ordered T44 triples. Investigate drift. Save separate private, owner-only T53 preimages with path hashes and a new-files manifest, including previously untracked files, docs and proof tooling.
- **Gotcha** — Reservations are volatile. They count against capacity but cannot establish working status. A claim changes a tab but saves no turn. A committed turn counts as working even if no public frame has arrived. A captured handle never changes the role in the current job. Keep SQLite and scheduling in Node. Rust checks ordered evidence and owns delivery authority. The renderer cannot supply lineage, metadata, sessions, seed material or commit evidence.
- **Validate** — Run `git status --short --untracked-files=all`, `node scripts/tauri-route-inventory.mjs --check`, and `for proof in fork-execution concurrency mixed fork-pair; do CARGO_NET_OFFLINE=true node "scripts/tauri-dev-shell-ordinary-$proof-parity.mjs" || exit 1; done`. Require all four successful historical receipts. Measure at entry, before and after the gate and at closure. Record the source separately from the five protected inputs.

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

#### Proposed state machine for review

| Last durable point | Required private proof and effects | Cancellation, lost acknowledgement or restart |
| --- | --- | --- |
| Reserved only | Spend one exact action and reserve a job, prompt and future growth. No DB change, turn index or status | Drop reservation, retire grant. If claim definitely did not commit, seed remains pending |
| A — claim | Separate SQLite commit. Consume only the proven child's tuple via `claimForkSeed`. Publish a private claim receipt without a turn ID. Hold winner only in that live job | No B means spent-empty. Release only after reconciliation. Require fresh ordinary Send with no inherited session. Never replay the winner |
| B — insert | Separate commit of first child turn with inherited harness/model, provisional null handle, literal prompt event, allocated index and working state. Bind receipt to exact row | Reconcile abandoned turn once. It remains a child. Preserve partials and require explicit, exclusive recovery if no valid handle |
| C — capture | Commit that row's own synthetic handle and authenticate its identity independently of event delivery. Continue the same first job | No substitution or reassignment. Only verified surviving child history can support subsequent explicit actions |
| D — terminal | Commit final events and status in order, authenticate settlement, then verify readback and release. Cover interruptions before C and empty failure before B separately | Never settle twice. A lost public terminal, stale confirmation or missing acknowledgement cannot trigger another action |

Require matching validated storage and the exact reachable successor of the last authenticated private evidence, including commit-before-receipt crashes. If uncertain, revoke further actions, reconcile through the supervisor and fail closed on ambiguity. No repair by inferred labels, matching text, null projection or speculative replay. Distinguish a worker crash from an ordinary user cancellation. Status follows contiguous intervals of committed live rows. If the ordinary row settles before B and no other row is live, finish that interval once. A subsequent B starts a new one. If B commits first, no intermediate attention is allowed.

### Task 2 — Capture the current refusals and independent reference behavior

- **What** — Independent authors first reproduce T52 denying ordinary → first and first → ordinary with a free slot. Save the disabled state, lost or unavailable callback, native refusal and one persisted partial as separate red observations. Create positive tests that fail for those reasons on T52. Add passing exclusions for third, same-context, pending + pending, pending + established in both directions, missing reconstruction, invalid source and unrelated edits. Check the pending tuple before and after every rejected attempt.
- **Pattern** — Drive real `src/main/harness/supervisor.ts:260–289,351–416,915–978`, `src/main/ipc/register.ts:1789–1818,1885–1965` and `src/main/db/repos/chatContexts.ts:155–189` with disposable SQLite, deterministic IDs and barrier-controlled synthetic adapters as in `supervisor.forkPair.test.ts:1–395` and `register.tasks.test.ts`. Race the actual workspace-scoped conditional claim, assert one winner with the committed tuple, one loser and no claim across workspaces. Capture both admission orders, each terminal order, joint release, interrupt, force, ordinary Resume, cancellation and late confirmation. Compare ordered persisted events and delivered frames separately. Document Tauri's narrower fixture restrictions.
- **Gotcha** — Preserve `N/devShellOrdinaryMixedSqlite.test.ts:615–656` (established peer), `F/ChatPanel.ordinaryForkExecution.test.tsx:305–348` (two pending), `S/src/transport.test.ts:5075–5146` (malformed paired first) and `R/ordinary_chat.rs:2141–2183` (no token). Only the ordinary-peer refusal changes. Use the same parent and distinct prompts, repeated labels and differing tab positions so a label or global tail shortcut fails. Keep independent expected outcomes outside product selectors.
- **Validate** — Run `node scripts/vitest-electron.mjs run src/main/harness/supervisor.forkFirst.test.ts src/main/tauri/devShellOrdinaryForkFirst*.test.ts src/renderer/features/chat/ChatPanel.ordinaryForkFirst.test.tsx src/renderer/ipc/ordinaryChatForkFirst.test.ts spikes/tauri-dev-shell/src/transport.test.ts` and `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml ordinary_fork_first`. Record discovered counts and assertion failures. Missing imports, filters matching zero tests or missing native bindings do not prove the refusal. Repeat green after integration.

### Task 3 — Reserve both jobs and make each Node commit independently verifiable

- **What** — Extend the real scheduler in `N/devShellChatStream.ts:994–1067,1124–1179`. Freeze a discriminated role and exact authorization before any await. Bind workspace, context, operation, source and child IDs, history revision and latest turn, lineage, private owner fingerprint, stream, launch, verified checkout, feed and generation. Reserve the stream ID and slot synchronously. Validate both possible peers against committed storage and private live reservations. Reject duplicate, expired, stale, forged, replayed, cross-feed, cross-workspace and cross-profile starts before any claim. Re-check ownership and phase at each transactional boundary and after waits.
- **Pattern** — Extend the scoped path for a proven first Send only. Preserve isolated legacy paths. T52 omits first Send from scoped prompt reservation, spends the workspace read and later tests a rotating global revision. Freeze accepted inputs and advance the verified snapshot only for exact sibling commits, including legitimate auto-title, interrupt, terminal and confirmed reindex. Rotate unspent reads independently. Do not loosen whole-workspace comparison to accept arbitrary revisions.
  1. Use `N/devShellChatForkStore.ts:93–116`, `N/devShellChatStreamStore.ts:205–232,551–572` and `N/devShellOrdinaryMixed.ts:103–114`. Charge both queued prompts exactly once, provisional handle expansion, all stored rows and original widths including hidden, reverted and detached records. Retain 32 turns, 128 events and 65,536 bytes. Include six envelopes per job, JSON prompt bytes plus 2,560, outstanding event growth and fixed margin. Atomically replace each reservation with its committed cost. Reprice before A and B. Prove exact fit, one over each cap, multibyte input, pending peer and simultaneous last-slot races. A second job must never steal promised capacity.
  2. Under the serialized SQLite writer re-read the actual owner, membership, checkout and source immediately before A. Verify `ordinaryExampleWitness(ordinaryProjection(ws))` as in `N/devShellChatStreamStore.ts:228–229`, the original fingerprint, exact committed example ID, context, visible unreverted completed turn, fixed events, synthetic session, harness and model. Require a matching live pending child with its own ID, correct tuple, null expected latest and no previous rows. Reject a cleared, closed, detached, replaced or altered source even after rename or a new turn. Compare with `N/devShellOrdinaryFork.ts:23–82` and `N/devShellOrdinaryForkExecution.ts:145–199`. Keep idle selectors intact. Add a narrow sibling-aware decision checking the real workspace including a proven sibling transition to needs_attention. Never simulate idle or omit inconvenient rows.
  3. Follow `N/devShellOrdinaryForkExecutionStore.ts:81–97` with combined capacity. Call the actual repository CAS once. Require the returned row to equal the proven winner, clear exactly the four seed fields and recheck cancellation, scope and reservation before commit. Roll back on mismatch. Publish the private A receipt after commit in writer order. B uses that job's in-memory winner only. No parent prompt, transcript, session transfer to durable child rows or changes to parent timestamps, indices, events or checkpoints. A timeout after A cannot undo the claim.
  4. At B allocate the next workspace index in commit order. At C follow `N/devShellOrdinaryMixedStore.ts:11–34` by exact ID, index, context and provisional lineage even behind a newer ordinary insertion. Require a unique synthetic handle distinct from parent and every sibling. Validate event ordinals and owner at each write. At D apply aggregate status from committed live rows. Serialize private receipts in `N/devShellChatStream.ts:315–404,891–937,1161–1179,1226–1238,1281–1315` through `N/devShellSidecar.ts:2490–2565,2701–2710` before dependent frames or later transactions. Release on proven terminal or reconciled abort only.
- **Gotcha** — `N/devShellChatStreamStore.ts:495–532` assumes an overlapping child always has a predecessor. Accept a first row without one only with the retained private first-admission witness and compatible peer. Record how the supervisor validates a B commit lost before its receipt using the reserved identity, authorized A transition and exact durable row delta. Verify both insertion orders, completed peer, multiple replacements, pre-capture interruption and detachment after confirmed close (`N/devShellChatStream.ts:653–673`). Never give an arbitrary null foreign key that exception. Check the exact shifted tab position after a lower-index sibling closes between A and B or serialize the detach until safe. Preserve startup checks in `N/devShellOrdinaryChat.ts:56–124` on both sides of once-only reconciliation before accepting work. Verify parent removal after establishment still permits independent follow-ups. Clearing never resets quotas or restores lineage.
- **Validate** — Run `npm run tauri:dev:typecheck` and `node scripts/vitest-electron.mjs run src/main/tauri/devShellOrdinary*.test.ts src/main/tauri/devShellChat*.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellWorkspaceReview.test.ts`. Inspect committed snapshots from a separate read-only test connection. Hold each barrier on both sides of commit, cancel, release and restart twice. Require zero writes on denied A and exactly one durable consumption for accepted A.

### Task 4 — Authenticate native reservations, claims, captures and settlement

- **What** — Extend `R/ordinary_chat.rs:1080–1193,1310–1449` with a distinct first role. Derive eligibility from unmasked verified history, the exact original source and owner witnesses. Give a proven first token only an ordinary-peer permission (proposed private `ordinaryOnly` flag). Keep `paired: true` exclusive to established children. Isolated legacy first tokens stay exclusive. With one ordinary reserved, retain only compatible different-context actions. With a first reserved retain only ordinary Send and eligible ordinary Resume. Drop unrelated mutations, consume all starts at capacity, reject conflicting flags, rotate on read or retirement and require fresh read after release.
- **Pattern** — Compose around `R/ordinary_mixed.rs:27–39,63–86` and `R/ordinary_fork_pair.rs:43–61`. In `R/supervisor.rs:508–655,1640–1667,2810–2863,5039–5062,5154–5185,5258–5283,5356–5385` and `R/ordinary_concurrency.rs:83–179,283–402,425–441` bind Node's private postcommit messages to the original registered request, stream, generation, launch, feed, checkout, scope, context, role and stage. Check source and child witnesses for A, then exact index and turn for B, C and D. Verify serialized order before accepting dependent delivery. Reject skipped, swapped, duplicated, crossed and late receipts, including a second A and a C after retirement presented as live. No invented turn at A. Permit only the reviewed pre-capture terminal or no-insert abort. Do not forward private evidence to the WebView or include sensitive payloads in logs.
- **Gotcha** — `R/ordinary_chat.rs:363–397,974–991` and `R/ordinary_concurrency.rs:213–224,260–278` use changes to tabs and appended turns to infer admission. Prove a claim-only tab delta exactly once, independently of a sibling auto-title. Do not claim again on append. Accept only authorized committed prefixes across split list/history reads, with a monotonic read floor. Prevent stale reads from rolling back A, issuing ordinary authority to the gap before B, manufacturing permission through a sibling or reattaching detached turns. Hold no native lock across I/O.
- **Revocation** — Preserve the original launch seal and T52 lock order. On checkout loss retire both public jobs and all grants immediately. Only already-owned accounting may drain privately. No new irreversible operation, public frames, actions or restored authority on path replacement. Recheck before A, after A and before B. Revocation before A must leave the seed pending. A committed claim without B stays spent. Document retirement also invalidates stale callbacks. Bind post-restart reads to a new generation after validating durable state. Ensure Stop and Force stop cannot target the peer and shutdown drains or reconciles both without indefinite waits.
- **Validate** — Run the four Cargo commands in the Validation Gate with `manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml`. Require the six existing `R/ordinary_chat_revoke_tests.rs` cases and new both-order tests for commit-before-frame, receipt loss, duplicate and malformed phases, late captures, simultaneous settlement, scope changes and shutdown. Retain the unmodified T38 checkout smoke.

### Task 5 — Carry narrow permissions through transport and the existing composer

- **What** — In `S/src/transport.ts:901–988,2516–2638,2888–2953,3092–3156` and `I/ordinaryChatForkExecution.ts:12–49` validate exact private shapes. Expose only the existing scoped action pattern to the UI. Keep action tokens in the transport closure. Never send receipts, fork seeds, provider tuples or session handles to the WebView. Spend synchronously before dispatch or await, invalidate all same-context alternatives and preserve compatible sibling callbacks only. A stale function reference must fail even after a same-label tab replaces its owner. Reject arbitrary renderer-supplied metadata in all layers.
- **Pattern** — Replace blanket waiting in `F/ChatPanel.tsx:668–727,960–968,1719–1776,2467–2493` with proven availability. Keep the offline simulation and one-use explanation visible. Require a fresh explicit **Send first message** activation per attempt. Enter in the composer and form submission cannot consume it (`F/FixtureChatComposer.tsx:43,67,108–115`). Keep the waiting explanation for forbidden peers. Update `F/useFixtureChatStream.ts:184–237,274–291,361–425,536–611,684–737,781–850,855–967` to key jobs, partials, title transitions, draft clearing and terminal readback by the actual conversation, generation and request. Authenticate the transition from pending to spent independently of a future action grant. Permit an ordinary auto-title during the child's first reply. Clear only the submitted draft version on proven acceptance. Preserve unsent edits, tab switches and ordinary Resume drafts.
- **Gotcha** — Review the pre-start wait at `F/useFixtureChatStream.ts:509–533`. Allow targeted cancellation before the first frame. Cancelled confirmation changes nothing. Confirmed close binds the exact active owner, finalizes it, verifies terminal readback, then detaches only its rows. No speculative close without B. Require fresh confirmation if identity changed or settlement won while the dialog was open. Check the survivor's position, status, draft and independent controls. After a spent-empty result explain the outcome and require a fresh explicit Send. A reconnect, tab switch or delayed response cannot submit text.
- **Validate** — Run `npm run tauri:dev:typecheck` and `node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel*.test.tsx src/renderer/features/chat/sessionRecovery.test.ts src/renderer/ipc/ordinaryChat*.test.ts spikes/tauri-dev-shell/src/transport.test.ts`. Assert double clicks, stale closures, callback theft, pre-frame stop, both close directions, natural completion during confirmation, same-tick sends, switching and interrupted ordinary Resume. Re-run Task 2.

### Task 6 — Verify live policy and preserve historical denials with Rust Anything

- **What** — Build the offline seed-53 Rust Anything proof alongside T52. Use actual TypeScript decisions from Tasks 2–5 and the real Electron reference schedules. Compare with the independently implemented Rust port and independently authored expected cases. Include role and source classification, exact metadata inheritance, one-shot claim outcome, capacity, admission in both orders, grant consumption, capture and session selection, targeting, commit and delivery ordering, aggregate status, finalization, readback and transcript isolation. Keep DB I/O and stateful execution in Node.
- **Pattern** — Follow `scripts/tauri-dev-shell-ordinary-fork-pair-parity.mjs:31–152,287–449,471–811`. Freeze nonzero counts per family, generated schedules, seed, independent vectors, malformed inputs, perturbed traces, raw and canonical outputs and digests. Exercise the real adapters and reject unused implementations. Mutate both sides independently, including reversed claim order, stolen slot, skipped capacity, alias session, unproved first row, dropped revocation, crossed cancellation, late grant resurrection and premature attention. Require a failure specific to each mutation and byte-exact restoration. Repeat for determinism.
- **Provenance** — Add an outer T53 verifier patterned on `scripts/tauri-dev-shell-ordinary-fork-pair-provenance.mjs:10–92`. Pin T52's unmodified verifier and manifest (file SHA-256 `0a2829955bca2934d88c31f14fba68af7a171064df9c89377c176a0ea5af6dd7`, root `a3e649fa4dce2ef141d0f7fa4190fff988abf731c89a5c4ba1736a256b8adf1d`). Verify live inputs before and after each run. Reconstruct only audited reverse edits as data in memory and hand the exact T52 bytes to the previous chain. Preserve all 118 live T52 inputs, 16 reverse edits, seven supplemental originals, earlier T51/50/49 sets and pre-change denial controls. Verify all changed runners, imports, independent test sources and live smoke expectations. No alternate root, silent refresh, skipped check, execution of reconstructed text or change to T33 strict Git pins.
- **Gotcha** — T52 extracts `reserve_run` and the literal transport grant rotation beginning with `read.sends.delete(context)` (`fork-pair-parity.mjs:569–611`). Preserve the real existing path. Compose a new role-specific filter around it for eligible first grants. Exercise that composition in T53. Do not keep dead helpers just to satisfy extraction. Document the historical first exclusivity in T49–52 separately from today's two new ordered permissions. Keep all pending + established and pending + pending negatives live.
- **Validate** — Run `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-*-parity.test.ts` and `CARGO_NET_OFFLINE=true node scripts/tauri-dev-shell-ordinary-fork-first-parity.mjs` twice. Repeat the four Task 1 replays, compare historical receipts byte for byte and run every previous proof in the gate. Verify corruption of a historical pin, live input, adapter, reverse edit or missing family independently fails.

### Task 7 — Demonstrate real overlap, recovery and cleanup on Apple silicon

- **What** — Use a private packaged arm64 WebView runner modeled on `scripts/tauri-dev-shell-ordinary-fork-pair-smoke.mjs:63–120,283–365` and `W/ordinary-fork-pair.rs:1–242,274–625`. Use the actual composer, authenticated native traces and a read-only test observer of disposable SQLite including WAL. Correlate by exact launch, action, owner, turn and bounded sequence. Require two distinct committed streaming rows with partial events before either terminal, two independent live indicators and correct per-tab text after switching. Verify one claim, one own handle and unchanged parent data. Use deterministic barriers and independent deadlines. Buttons, timers, labels and `clean.chat` credit cannot prove overlap.
- **Pattern** — Preserve the T51 historical negative. Update only the live free-slot observation in `W/ordinary-mixed.rs:249–308` and `W/ordinary-mixed.js:137–169,222–284` and its script tests. With Alpha running, verify first Send is available with the one-use explanation and a typed draft. Enter and form submission must leave it pending. Proceed with the existing Bravo established action and reject the pending third job. Keep prior T49–52 packages strict. Scope new first-only receipts precisely so an existing parser cannot miscount claim or capture as terminal. Do not suppress unrecognized events.
- **Direct evidence matrix** — Record outcomes by scenario, with negative controls that fail when observations are omitted, replayed or swapped. Keep probes, delays and fault controls out of ordinary builds and public commands.

| Scenario | Required observations |
| --- | --- |
| Send in each order, competing starts, both finish orders, joint release | Two real partials, exact indices, separate ordered events, one claim, independent child handle, no shared text, working until last committed exit and one final needs_attention |
| A held while ordinary settles, B before public start, C behind a newer sibling | Correct interval boundaries, no phantom active row, no duplicate attention, correct older child capture and no promotion of its current job |
| Stop, Force stop, eligible ordinary Resume while first runs | Each target independently, preserved partials and drafts, no interruption of survivor, fresh child follow-ups under T51–52 only after settlement |
| Active close either way, cancelled dialog, late confirmation, freed slot | No unconfirmed detach, retained witnesses, survivor controls, new ordinary only beside first, each compatible type beside an ordinary after fresh read, third denied |
| Denied claims and boundary races | Source clearance, closure, replacement, detachment, tamper, session swap or duplication, duplicate requests, stale scope, eight tabs, exhausted storage, excluded pairs and unauthorized history changes fail safely |
| Kill or cancel before, during and after A, B, C and D | Durable outcome table from Task 1, including failed commits and lost acknowledgements. Inspect two successive startups, retain partials, count each interruption once, preserve empty spent state, require explicit exclusive missing-session recovery |
| Reload, feed retirement, generation change, checkout revocation during either job | Stale starts, reads, receipts and public frames refused. Old private drains only. Restoring a path grants nothing. No automatic work or repeated claim |
| Teardown after success, failed probe, timeout and dual active exit | No extra owned process, listener, callback, grant, lock, temporary DB, WAL, launch root, staged probe or surviving authority. A new launch cannot see the previous seed or history |

- **Gotcha** — Use controlled private schedules for crash windows and verify the ordinary binary separately. Run unflagged `npm run tauri:dev` in fresh launches on an unlocked native arm64 Mac. Create the fork while idle, prepare two drafts, demonstrate both start orders, switch, stop each side, Resume an interrupted ordinary tab during a first reply, cancel and confirm close, send a child follow-up, reload and quit. Record exactly what was observed and check residue. If the host or walkthrough is unavailable, leave verification pending.
- **Validate** — Run `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-*-smoke.test.ts`, `npm run tauri:dev:stage` and `CARGO_NET_OFFLINE=true node scripts/tauri-dev-shell-ordinary-fork-first-smoke.mjs`. Run prior packages in the serial gate. Verify default staging on all exits including failed launches. Retain only sanitized counts, hashes, verdicts and private artifact references in reports.

### Task 8 — Verify the exact tree and record separate closure decisions

- **What** — Update guidance and the route backlog for the narrow offline behavior. Record test discovery, pre-change evidence, changed paths and hashes, decisions, all gate outcomes and limitations in the report. Run `/verify` with direct evidence. Require independent code review of IPC, storage, package, proof provenance and failure handling. Resolve findings and repeat affected evidence against the final source. A distinct verifier must challenge completion from fresh measurements, reproduce the critical positive and negative cases and inspect private cleanup evidence.
- **Pattern** — Follow T52 report sections on comparison, direct behavior, independent review and rollback. Compare fresh normal and Rust JSON results under `S/.smoke/workflows/` to all 20 ordered T44 scenario IDs and both Electron and Tauri outcomes. Require the same measured tree, catalog, native host, genuine process overlap, successful cleanup, zero failures and exit zero. Each mode must record 19 matches, only `clean.toolbar` deferred and zero regressions. No candidate regeneration, score substitution or new comparison grants.
- **Gotcha** — HEAD alone omits local implementation inputs. Include independent before/after verification of documentation, test registration, package and proof changes outside the source digest. Verify restoration of the ordinary stage and the preimages archive. A previous approval or a technical PASS cannot close T53. After technical verification, obtain separate named human security approval for irreversible first Send alongside one ordinary owner in a disposable profile. Bind approval to the verified source and record reviewer, date and scope. Keep all open results pending until proven.
- **Validate** — Execute the full block below serially. Recompute Task 1 hashes, reproduce the T52 entry digest from T53 preimages without rewriting the checkout, and recheck the two new JSON report digests at closure. Include the unflagged walkthrough, independent verifier verdict and human decision separately.

## Execution Strategy

- **Task shape** — High complexity. Cross-cutting enhancement to scheduling, SQLite, private IPC, native supervision, renderer and packaging. Heightened scrutiny applies to irreversible state and process boundaries.
- **Pattern** — Orchestrator-workers with parallel module ownership, followed by independent evaluator-optimizer review and verification.
- **Agents** — Lead owns the decision, contracts, test discovery, guidance, integration, report and gate. Independent test-author agents own regression cases, Electron schedules and negative controls. Coder agents own Node, Rust, transport and UI, Rust Anything and private smoke tooling respectively. Mandatory code-review and a distinct verifier. Separate named human security reviewer.
- **Orchestration** — Prefer a team when `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` and TeamCreate is available. Otherwise use parallel subagents in bounded waves.
- **Parallel decomposition and file ownership** — Finish Task 1 before edits. Freeze receipt fields, fault points and red observations in Task 2. Tasks 3–5 may then proceed concurrently with exclusive ownership of N, R and S/src plus I/F respectively. Test authors retain test files. Hand off inline test modules and entry imports sequentially. Task 6 owns proof runners, provenance and the standalone crate. Task 7 owns the W drivers, smoke runner and probe. Independent authors own both script suites. Finalize live hashes after integration. Serialize staging, desktop use, native launches and Task 8.
- **Rationale** — Different layers must agree on the same irreversible transition. Independent fault injection and real storage observations can expose an incorrect shared assumption even when the TypeScript and Rust decisions agree.

## Execution Bounds

- **Work budget** — 30 minutes or 40 tool calls per implementation pass, whichever comes first. Record measured progress, changed paths, source digest, log paths, outstanding session IDs, blockers and the exact next command. Monitor a long serial gate across checkpoints without relaunching it.
- **Progress watchdog** — Stop after 10 minutes without a new verified finding or completed checkpoint.
- **Blocked-stop condition** — After two failed attempts at the same required dependency, record the blocker, evidence and smallest safe recovery. Preserve the worktree and restore ordinary staging after the owned run ends. No bypasses, disabled checks or substituted platforms.

## Validation Gate

Run from the repository root on an unlocked native macOS arm64 host with disposable fixtures and the approved offline proof dependencies. Run the Task 1 measurement before and after the gate. Check actual suite discovery, exit codes, original capability and configuration hashes, historical baselines and stage restoration. Use private log directories without changing the shell umask inherited by the test suite. The independent ordinary walkthrough and approvals are separate requirements.

```bash
set -e
test -z "${SKIP_GATES:-}"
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
node scripts/vitest-electron.mjs run src/main/harness/supervisor.test.ts src/main/harness/supervisor.mixed.test.ts src/main/harness/supervisor.forkPair.test.ts src/main/harness/supervisor.forkFirst.test.ts src/main/ipc/register.tasks.test.ts src/main/db/repos/chatContexts.test.ts src/main/db/repos/turns.test.ts src/main/tauri/devShellChat*.test.ts src/main/tauri/devShellOrdinary*.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellWorkspaceReview.test.ts
node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel*.test.tsx src/renderer/features/chat/sessionRecovery.test.ts src/renderer/ipc/ordinaryChat*.test.ts spikes/tauri-dev-shell/src/transport.test.ts
node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts scripts/tauri-dev-shell-stage.test.ts scripts/tauri-dev-shell-*-parity.test.ts scripts/tauri-dev-shell-*-smoke.test.ts scripts/tauri-route-inventory.test.ts scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts
cargo fmt --manifest-path "$manifest" --check
cargo test --locked --offline --manifest-path "$manifest"
cargo test --locked --offline --manifest-path "$manifest" --features workflow-comparison
cargo clippy --locked --offline --manifest-path "$manifest" --all-targets --features workflow-comparison -- -D warnings
npm run tauri:dev:stage
node scripts/tauri-dev-shell-ordinary-fork-first-parity.mjs
node scripts/tauri-dev-shell-ordinary-fork-pair-parity.mjs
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
node scripts/tauri-dev-shell-ordinary-fork-first-smoke.mjs
node scripts/tauri-dev-shell-ordinary-fork-pair-smoke.mjs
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

**Rollback** — Stop only the owned disposable launch. Check the private T53 archive digest and compare current files to the T53 after-hashes. Restore exact T52 bytes only for matching originals and remove only unchanged T53 additions. Preserve intervening user edits and review records. Discard only the owned temporary profile. Never restore a consumed seed or roll back a disposable database to replay a claim. No schema migration. Restore default staging and verify T52's four supported ordered pairs, the two original first-send refusals, exclusive reconstruction, T49–52 replays and packages and both comparisons.

## Acceptance Criteria

- [ ] Verified T52 entry, reviewed architecture and security GO before code, independent refusal evidence, Electron reference and tested rollback manifest.
- [ ] Both new orders show two simultaneously committed partial replies with distinct private identities and isolated visible histories. All four T52 orderings still work. Two jobs and eight tabs remain hard limits.
- [ ] Exactly one proven claim in its own transaction after reservation and before insertion. Rejected starts leave the seed intact. No reuse after commit. Parent unchanged and sibling or source transcripts never enter child execution.
- [ ] Historical, retained and provisional storage budgets hold. Invalid ownership, metadata, unauthorized mutations, stale reads, replay, duplicate jobs, third jobs, missing-session overlap and every disallowed pairing rejected.
- [ ] Independent Stop, Force stop, ordinary Resume, active close, late confirmation, drafts, switching, delayed capture, explicit child follow-ups and compatible replacements verified. Exactly one final attention per continuous working interval.
- [ ] Reload, checkout loss, private drainage, lost acknowledgements, crash windows A–D and repeated startup converge without automatic execution, seed recovery or leakage. Deterministic shutdown leaves zero launch residue.
- [ ] Independent mocked and disposable SQLite tests, Rust Anything and historical replays, mutation controls, strict Git, native arm64 package and unflagged walkthrough pass with direct T53 evidence.
- [ ] Both comparisons preserve all T44 outcomes, 19 matches, one deferred Browser gap and zero regressions. All older fixtures and supported features preserved. Frozen contracts, Electron, renderer hardening and minimal capabilities unchanged.
- [ ] All blocking Validation Gate checks and `/verify` pass for the final tree. Independent technical verification and separate named human security approval recorded. Browser and Claude in Chrome deferred. No production root `src-tauri`. Production Tauri remains **NO-GO**.
