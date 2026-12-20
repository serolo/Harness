# Plan — Tauri 54 — Offline Concurrent Fork First Send and Established Fork Execution

## Ticket / Feature

Allow one pending fork’s first Send and one established fork’s Send or explicit Resume to stream together in either order in the original launcher-owned disposable Development workspace of `npm run tauri:dev`.

**Planning only · High complexity.** T53 remains the approved boundary. Task 1 requires a design decision before any implementation changes. Separate named human security approval is required for closure. Tauri 41 Browser and Claude in Chrome stay deferred. Production Tauri remains **NO-GO**.

### Admission contract

Create both children from the same **Offline fork example** while idle. Finish a first message in one tab, leave the other pending, then start replies in both. Each tab must show its own draft, partial reply, activity, Stop and Force stop. Switching tabs never redirects a stream. After verification of the first reply, the new child can use its own established session on fresh explicit actions.

| Current job | Ordinary Send or Resume (O) | Established child Send or Resume (E) | Pending first Send (F) | Missing child session |
| --- | --- | --- | --- | --- |
| None | T50 | T51 | T49 | T49 exclusive |
| O | T50 | T51 | T53 | Deny |
| E | T51 | T52 | **T54** | Deny |
| F, including after capture | T53 | **T54** | Deny | Deny |
| Exclusive recovery, both slots occupied, settling, draining or uncertain | Deny | Deny | Deny | Deny |

- Exactly two new ordered permissions. Eight of nine ordered O/E/F pairs are eligible, conditional on complete proof. Count reservations toward the two-job maximum across eight tabs. Distinct contexts only. Never queue a denied action. Keep F immutable until verified release. Even a first job with its own handle cannot run beside another first job. Only one seed claim can be in flight.
- Keep the source draft-only. An eligible pending tab needs deliberate **Send first message** activation. Resume always targets the latest eligible committed interruption in the selected tab. Recovery for a missing latest handle remains exclusive through settlement even if it acquires a handle. Never infer O from a projected null.
- Keep creation, rename, Fork, both clear scopes, inactive close and unrelated edits idle-only. Retain the narrow confirmed active-close exception. Preserve all fixture modes, registration, workspace lifecycle, tabs, history retention, Files, Changes, Usage, Metrics, GitHub pickers, Settings and terminal. No authority for new workspaces or registered projects.
- No nested forks, live profiles, imported writes, real Claude Code or Codex execution, credentials, network, tools, attachments, slash commands or external apps. No schema, dependency, public route, fixture flag, Electron behavior, baseline or permission change. No production root `src-tauri`. Never automatically send, retry, Resume, fork, reconstruct a session or claim a seed at startup, selection, reload or recovery.

## Affected Files

### Read before implementing

- [Migration roadmap](tauri-migration-plan.md) lines 52–66 and 249–262, [ADR](../docs/adr/tauri-migration.md), [route backlog](../docs/tauri-route-parity.md) lines 123–198, [comparison rules](../docs/tauri-workflow-comparison.md#offline-simulated-chat) and [approved T44 baseline](../scripts/tauri-workflow/baseline.json). This is a bounded development extension under roadmap Task 6.
- Completed evidence by phase — [25](../reports/tauri-25-offline-chat-history-and-conversation-tabs-implementation-report.md), [26](../reports/tauri-26-offline-conversation-tab-management-implementation-report.md), [27](../reports/tauri-27-offline-conversation-forking-and-history-clearing-implementation-report.md), [28](../reports/tauri-28-offline-message-streaming-and-cancellation-implementation-report.md), [29](../reports/tauri-29-offline-conversation-resume-and-session-recovery-implementation-report.md), [30](../reports/tauri-30-offline-forked-conversation-execution-and-session-isolation-implementation-report.md), [34](../reports/tauri-34-automated-electron-versus-tauri-workflow-comparison-and-regression-reporting-implementation-report.md), [38](../reports/tauri-38-offline-chat-composer-and-message-streaming-parity-implementation-report.md), [44](../reports/tauri-44-offline-integrations-settings-parity-implementation-report.md), [45](../reports/tauri-45-offline-conversation-resume-and-interruption-recovery-implementation-report.md), [46](../reports/tauri-46-offline-conversation-tab-management-and-isolation-implementation-report.md), [47](../reports/tauri-47-offline-conversation-history-clearing-and-retention-implementation-report.md), [48](../reports/tauri-48-offline-conversation-forking-and-seed-isolation-implementation-report.md), [49](../reports/tauri-49-offline-forked-conversation-execution-and-seed-consumption-implementation-report.md), [50](../reports/tauri-50-offline-concurrent-conversation-streaming-and-workspace-status-parity-implementation-report.md), [51](../reports/tauri-51-offline-mixed-conversation-streaming-and-fork-session-isolation-implementation-report.md), [52](../reports/tauri-52-offline-concurrent-forked-conversations-and-session-isolation-implementation-report.md) and [53](../reports/tauri-53-offline-concurrent-fork-first-send-and-seed-isolation-implementation-report.md).
- Use T25–30 for disposable history, tabs, clearing, streaming, recovery and child isolation. T34/38/44 establish the protected comparison. T45–48 govern explicit Resume, close, retention and source ownership. T49–53 establish the claim, two slots, mixed jobs, retained session witnesses, revocation and the ordinary/first pairing.
- Root `AGENTS.md`, local `.claude/rules/{security,architecture,conventions}.md` (this checkout has no `.Codex/rules`), `src/main/harness/AGENTS.md:20–44`, `src/renderer/features/chat/AGENTS.md:3–46,155–161` and `spikes/tauri-dev-shell/AGENTS.md:8–51,95–132`. Keep the typed AppError boundary, sandbox, context isolation, CSP and minimum capabilities. No raw IPC, Node globals, secrets or private session tuples in renderer-facing APIs.
- Electron authority — `src/main/ipc/register.ts:1785–1818,1884–1965,2738–2756`, `src/main/db/repos/chatContexts.ts:155–189`, `src/main/harness/supervisor.ts:260–293,346–421,748–790,915–978` and `src/main/db/repos/{turns.ts:85–137,events.ts:65–90}`. Reuse the workspace-scoped conditional claim and its winning tuple, per-context interrupts and last-owner status. Record the stricter disposable limits separately.
- Frozen `src/shared/ipc.ts:274–304,806–849,926–929,1103,1209,1270–1310`, `src/preload/index.ts:79–85,154–210` and `src/renderer/ipc/index.ts:83–138`. Reuse `chat:contexts:*`, `chat:history`, `turn:start`, `turn:interruptContext`, `turn:forceInterruptContext` and `workspace:status`.
- Below, `N = src/main/tauri`, `S = spikes/tauri-dev-shell`, `R = S/src-tauri/src`, `FUI = src/renderer/features/chat`, `I = src/renderer/ipc` and `W = scripts/tauri-workflow`. Lines refer to the measured T53 tree.
- Study `N/devShellOrdinary{Fork.ts:23–82,ForkExecution.ts:36–239,ForkExecutionStore.ts:19–115,Mixed.ts:18–114,MixedStore.ts:11–34,ForkPair.ts:30–130,ForkFirst.ts:17–172,ForkFirstStore.ts:14–32,Concurrency.ts:15–90,Chat.ts:25–124}`, `N/devShellChatForkStore.ts:93–116` and `N/devShellSidecar.ts:2490–2565,2701–2710`. Preserve pinned pure helpers, the seven-field private child start and the ordered writer.
- Review `R/ordinary_fork_first.rs:5–96`, `R/ordinary_fork_pair.rs:4–60` and `S/ordinary-fork-first-rs/{race.ts:1–92,replay.ts:1–436}` alongside the production paths. The T53 policy and extraction anchors must still execute in their original cases.

### Modify

| Owner | Existing files and anchors | Purpose |
| --- | --- | --- |
| Node | `N/devShellChatStream.ts:122–142,241–304,424–439,492–563,690–735,945–995,1053–1136,1193–1301,1371–1405,1534–1580` and `N/devShellChatStreamStore.ts:201–234,503–600` | Pair-specific reservation, peer revalidation, storage and retained overlap verification |
| Native | `R/ordinary_chat.rs:34–46,870–894,980–1017,1063–1227,1423–1486,1592`, `R/ordinary_concurrency.rs:34–111,130–214,225–328,366–505`, `R/ordinary_mixed.rs:27–85` | Positive grants, immutable roles, private proof across split reads and release. Keep extracted functions intact |
| Supervision | `R/supervisor.rs:508–627,1654–1675,2821–2874,5165–5196` and `N/devShellSidecar.test.ts:3772–3798` | Check per-request correlation, private drains and status. Change dispatch only if the reviewed evidence requires it |
| Transport | `S/src/transport.ts:899–998,2523–2647,2895–2976,3132–3193`, `I/ordinaryChatForkExecution.ts:12–72` | Decode and spend private permissions in both orders while preserving the legacy path |
| Renderer | `FUI/useFixtureChatStream.ts:185–274,319–337,435–467,587–655,747–763,837–911,928–1009`, `FUI/ChatPanel.tsx:668–715,1542–1548,1748–1783,2476–2478` | Verify sibling tab changes alongside transcripts, keep per-job controls. Preserve `FixtureChatComposer.tsx:43–115` click and separate button keys |
| Independent tests | `N/devShellOrdinaryMixedSqlite.test.ts:615–663`, `R/ordinary_fork_first_tests.rs:58–133`, `S/src/transport.test.ts:4852–5020,5225–5314` and `vitest.config.ts:86–94` | Split superseded expectations, retain legacy negatives, register both script suites |
| Proof | `scripts/tauri-dev-shell-ordinary-{fork-execution,concurrency,mixed,fork-pair,fork-first}-parity.mjs:3` and `scripts/tauri-dev-shell-ordinary-{concurrency,mixed,fork-pair,fork-first}-parity.test.ts:2–4` | Route provenance checks through the T54 verifier, preserve earlier runner semantics |
| Lead | `S/README.md:68–95,133–142`, `S/AGENTS.md:106–132`, `FUI/AGENTS.md:12–46` and `docs/tauri-route-parity.md:149–185` | Describe ordinary use, exclusions, recovery, proof commands and historical boundaries |

### Create

- `N/devShellOrdinaryForkFirstEstablished.ts` and `N/devShellOrdinaryForkFirstEstablishedStore.ts` for the narrow policy and exact claim integration. `R/ordinary_fork_first_established.rs` for native evidence and grant composition.
- `N/devShellOrdinaryForkFirstEstablished{,Sqlite}.test.ts`, `src/main/harness/supervisor.forkFirstEstablished.test.ts`, `R/ordinary_fork_first_established_tests.rs`, `FUI/ChatPanel.ordinaryForkFirstEstablished.test.tsx` and `I/ordinaryChatForkFirstEstablished.test.ts`. Register Rust test modules under test-only configuration.
- `scripts/tauri-dev-shell-ordinary-fork-first-established-{parity,provenance}.mjs`, `scripts/tauri-dev-shell-ordinary-fork-first-established-parity.test.ts` and `S/ordinary-fork-first-established-rs/`. Mirror T53’s locked standalone crate, build files, replay adapter, independent port, fixtures, races, traces and provenance.
- `scripts/tauri-dev-shell-ordinary-fork-first-established-smoke.mjs`, `scripts/tauri-dev-shell-ordinary-fork-first-established-smoke.test.ts`, `scripts/tauri-dev-shell-ordinary-fork-first-established-probe.cjs`, `W/ordinary-fork-first-established.{js,rs}` and `W/ordinary-fork-first-established-trace.test.rs`. Instrument only the private staged copy.
- `reports/tauri-54-offline-concurrent-fork-first-send-and-established-fork-execution-implementation-report.md` for decisions, evidence, review, approval and rollback.

## Ordered Tasks

### Task 1 — Verify the approved tree and decide the security boundary

- **What** — Before runtime, proof or test edits, have the lead and an independent security reviewer record an explicit architecture and security GO or NO-GO in the report. Decide how each side proves F and E, capture ordering, slot release, crash recovery, read consistency, revocation and lock ordering. Require verifiable ownership even after detachment. If a valid interleaving cannot be distinguished from substituted history, keep the T53 refusal and record why. A design GO permits implementation only.
- **Pattern** — [T53 report](../reports/tauri-53-offline-concurrent-fork-first-send-and-seed-isolation-implementation-report.md), Tasks 1 and 8. Entry HEAD `2c869481c8a94b62d67d76afd0d58deff752a92e` plus local work. Expect 1,513 measured inputs with SHA-256 `a500c46361137e9953743eb1b8cb70dbadc1569f608dc369a98edd65228b98e3`. Verify the T53 report’s two JSON hashes and ordered outcomes, the 62 after-hashes and 29 originals in `S/.smoke/tauri-53-preimages-a500c4636113.tar.gz` (SHA-256 `2b7a8cfb71b91f75da6deab253f760d013b0c9b0a9a47220973e65e0211728cf`). Investigate drift before proceeding.
- **Gotcha** — Preserve local and untracked work. Save owner-only T54 preimages, new-file list and before/after hashes including guidance and `vitest.config.ts` outside the measured set. Measure at entry, before and after the gate, and at closure. Keep proof outputs outside the measured set.
- **Validate** — Run `git status --short --untracked-files=all`, `node scripts/tauri-route-inventory.mjs --check`, the measurement below and the protected-file hash command in the gate. Save separate stdout receipts from `for proof in fork-execution concurrency mixed fork-pair fork-first; do CARGO_NET_OFFLINE=true node "scripts/tauri-dev-shell-ordinary-$proof-parity.mjs" || exit 1; done`.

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

#### Proposed decision for independent review

| Evidence | Required condition | Effect |
| --- | --- | --- |
| Scope | Original launch and profile, workspace and checkout seal, document feed, sidecar generation, live membership, read revision and exact target history | Bind single-use action to context, intent, lineage, source or predecessor, session ownership, stream and request. Spend alternatives before the first await |
| E | Previously consumed seed, retained child witness, visible committed history, exact latest terminal with own captured marker, matching harness and model | Only matching Send or explicit eligible Resume. A provisional new row cannot replace its own predecessor proof |
| F | Exact original visible completed example and owner fingerprint, live source tab, original tuple, matching pending child with no history or previous child witness | Only deliberate first Send. Pin source and role at reservation. Revalidate inside the claim transaction |
| Pair | One verified F and one verified E, same scope, distinct contexts and distinct expected child markers, neither equal to parent, both budgets sufficient | New positive private permission. Preserve all six earlier combinations. Deny F/F even after one capture, missing reconstruction, duplicate or third owner |
| Release | Exact durable terminal, authenticated accounting and verified readback, or reconciled pre-insertion end | Issue fresh rights only for the remaining owner’s compatible peers. Never revive another request’s callback |

Node remains the only writer, scheduler and synthetic executor. Rust validates ordered private evidence and controls delivery. The WebView can invoke an exact opaque action only. No provider identity, model, session, seed, lineage or trusted evidence supplied by the renderer. Keep T48’s visible inert example marker non-authoritative. Do not hold a supervisor lock over I/O.

### Task 2 — Establish independent reference schedules and failing regressions

- **What** — Have test authors drive both new orders on T53. Demonstrate the disabled second action, native refusal and a single committed partial instead of two. Observe a standalone E and F first so a broken fixture cannot masquerade as a refusal. Use same-source siblings, repeated labels, distinct prompts, different positions and an additional pending tab. Record each pre-change failure and all still-required denials.
- **Pattern** — Mirror `src/main/harness/supervisor.{forkFirst.test.ts:196–361,forkPair.test.ts:145–395}` with the real Electron supervisor, repository and synthetic adapters. Race two workspace-scoped conditional claims in disposable SQLite. Require exactly one committed winner returning the pre-update tuple, no cross-workspace success and no mutation of the parent. Compare both admission orders, both completion orders, joint release, targeted interrupts, explicit Resume and aggregate status. Distinguish Electron behavior from the extra Tauri restrictions.
- **Gotcha** — Split only the pending-seed case at `N/devShellOrdinaryMixedSqlite.test.ts:615–639` and the established branch at `R/ordinary_fork_first_tests.rs:82–133` for positively authorized peers. Keep original refusal preimages and runnable legacy cases. Preserve null downgrade, missing latest, two pending, unmarked, stale and third-owner negatives, including `N/devShellOrdinaryForkFirstSqlite.test.ts:486–547`, `FUI/ChatPanel.ordinaryForkExecution.test.tsx:305–348`, T53’s exclusive-grant UI cases and `scripts/tauri-dev-shell-ordinary-fork-first-parity.test.ts:23–68`. A sole legacy `ordinaryOnly` grant must still fail against E.
- **Validate** — Run `node scripts/vitest-electron.mjs run src/main/harness/supervisor.forkFirstEstablished.test.ts src/main/tauri/devShellOrdinaryForkFirstEstablished*.test.ts src/renderer/features/chat/ChatPanel.ordinaryForkFirstEstablished.test.tsx src/renderer/ipc/ordinaryChatForkFirstEstablished.test.ts spikes/tauri-dev-shell/src/transport.test.ts` and `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml ordinary_fork_first_established`. Require discovered assertion failures on the existing behavior. Missing imports, filters with zero tests or setup failures are inconclusive. Repeat after integration.

### Task 3 — Reserve both jobs and protect the irreversible claim in Node

- **What** — Add a narrow E/F policy beside T53. Classify from committed unmasked SQLite and private ownership only. Freeze `firstSource` or `establishedFrom`, request and peer identities before the first await. Check both directions at reservation and again at the serialized write. Keep the old paths for other combinations. Never allow a failed proof to fall back to an ordinary path.
- **Pattern** — `N/devShellChatStream.ts:1053–1136,1193–1283` currently combines `firstCompatible` and `forkPairSlot`. Both matter. `pendingFirst` and `claimedFirstInput` reject child peers, while `forkPairInput` expects a predecessor on each child. Compose the new selectors from exact role-specific evidence. E must prove its own predecessor even if its latest insertion is provisional. F has no predecessor and must instead prove its reservation, source, winning claim and any admitted row. Verify E’s latest eligible interruption and fixed Resume prompt. Never substitute an older handle when the latest is missing.
- **Capacity** — Reuse `canAdmitOrdinary`, `reserveChildHandles` and `canAdmit`. Count every pending prompt until insertion transfers its reservation. Charge both provisional handles, remaining events, UTF-8 growth, retained cleared turns and original detached widths. Enforce 32 turns, 128 events, 65,536 bytes and existing prompt bounds. Test exact edges and one-unit overruns. Recheck all reserved operations under the writer immediately before A. If F starts alone, hold its full budget, then admit a later E only if both fit. A rejected later E cannot undo an earlier valid claim.
- **Gotcha** — Reservation order can differ from insertion order. Pin the original peer’s exact progress even if it finishes during the queue wait. Before B, validate the current roster against authorized transitions, including a newly reserved compatible peer. A missing or replaced job must never inherit the previous peer’s proof. Preserve T53’s whole-snapshot equality checks around the transaction, owner and abort checks at commit, exact write counts and postcommit publication under the same serialization boundary.

| Durable step | Evidence and state | Cancellation, failure, lost acknowledgement or crash |
| --- | --- | --- |
| Reservation | Spend once, reserve slot and capacity. No saved index or working edge | Retire grant and release through verified accounting. An uncommitted claim leaves the seed pending |
| A · F only | Recheck the exact tab and source, private owner fingerprint, membership, checkout, feed, generation, metadata, unreverted completed turn and both budgets. Call `ChatContextsRepo.claimForkSeed` in its own committed transaction. Compare the exact winner before commit. Bind claim receipt to original request, child and source | Without B, reconcile an empty spent tab. No title, turn, status or inherited handle. Require fresh read and explicit ordinary Send. Never persist or replay the winner |
| B · either | Separately commit the exact owner’s provisional turn with null handle, bounded literal prompt, inherited harness/model, ordered index, initial event and status. F alone uses the live winner once as synthetic input | A surviving row retains its own lineage and partial events. Reconcile abandoned rows once. Missing latest handle requires deliberate exclusive recovery |
| C · either | Bind only its own synthetic handle using `captureEstablishedHandle` and exact workspace, context, turn ID and index. Validate against parent, peer and retained sessions. Authenticate F’s capture independently of its public frames | Missing capture never licenses concurrency. Reject duplicate, exchanged, foreign or regressing handles. Keep F’s live role unchanged |
| D · either | Persist ordered final events and aggregate status. Match private settlement and terminal read to the same request before release | Never finalize twice or replay an unacknowledged action. Verify the exact durable successor or withhold further authority |

- **Retention and recovery** — `N/devShellChatStreamStore.ts:503–552` and `N/devShellOrdinaryForkFirst.ts:121–172` also inspect later terminal rows while an earlier one streams. Extend the bounded ownership evidence by turn for every F and E crossing that interval, including closed tabs, sequential replacements and uncaptured rows. Never allow a generic child exception or borrow an arbitrary detached predecessor. Preserve original source, indices, timestamps, events and checkpoints. Cleared or detached source blocks pending starts. Established children remain independent when their parent later disappears. Preserve existing clear semantics for executed children.
- **Status** — Count committed live rows from B to D. If E finishes between A and B with no other live row, end its interval once and start another at B. If B wins, emit no intermediate attention. Serialize simultaneous settlements and publish exactly one final `needs_attention` for each continuous working interval. Reservations and claims alone never imply `working`.
- **Validate** — Run `node scripts/vitest-electron.mjs run src/main/tauri/devShellChat*.test.ts src/main/tauri/devShellOrdinary*.test.ts src/main/tauri/devShellSidecar.test.ts src/main/harness/supervisor.fork*.test.ts`. Inspect committed rows from an independent reader and prove failures before A preserve the complete pending tuple.

### Task 4 — Authorize the new pair and verify private evidence in Rust

- **What** — Introduce a scoped positive private first-grant variant, for example `firstWithEstablished: true`, for a validated first action eligible with O or E. Issue it only where there is proven established eligibility or an active established peer. E needs its own exact `paired` Send or Resume. Bind to the same validated read or fresh read of a proven active owner. Keep `ordinaryOnly: true` restricted to O, `paired` restricted to established actions and unmarked child actions exclusive. Reject malformed, conflicting, inherited, false, extra or mismatched fields. No caller-provided role flag.
- **Pattern** — Compose a reviewed wrapper around `R/ordinary_fork_first.rs:32–53` and `R/ordinary_mixed.rs:64–85`. Preserve T52’s exact predecessor check in `R/ordinary_fork_pair.rs:28–60` for E, skipping only its authenticated current insertion. Verify F through its own original source and claim progression even after the seed disappears. Require the positive evidence at issuance, spending, same-read rotation and fresh busy reads. Spend all alternatives and edits immediately, retain only proven sibling actions, retire the read on the second reservation. A new free slot requires a fresh list/history pair.
- **Receipts** — T53’s `capture_child` authenticates F only. Retain F’s A/B/C/D and E’s B/D plus independent native verification of E’s exact raw predecessor, turn, captured marker and monotonic digest. Exercise E’s C with an independent private observation. If this cannot prove the interleaving, require a reviewed role-specific private capture receipt before proceeding. Never route E through F’s claim or infer capture from a delta. Validate order per request and durable index across requests, including snapshots ahead of the first public frame. Deny gaps, replay, switched source or turn, out-of-order or post-terminal evidence.
- **Gotcha** — `N/devShellChatStream.ts:492–563` splits list and history. A or B may change the pending tuple or title between them. Require coherent revision, membership and authenticated deltas before advancing either read. Discard torn grants. Permit a bounded fresh read only for a proven read race, otherwise require Refresh. Never replay the mutation. On retirement or restart, reconcile every abandoned committed turn once before serving traffic. Require each recovered change to be a reachable successor of the last authenticated evidence, including commit-before-receipt windows. Read for reconciliation only until private witnesses verify. Fail closed on ambiguous history.
- **Revocation** — Preserve `R/supervisor.rs:508–627,5165–5196`. Checkout loss permanently revokes delivery and grants for both jobs. Allow only correctly bound private accounting under the intact original launch seal. Restoring the directory never reopens the old feed. Exercise document retirement, generation changes, private drain, shutdown and malformed late receipts.
- **Validate** — Run `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml` and repeat with `--features workflow-comparison`. Confirm new module discovery, all role combinations, receipt permutations, active close, retained witnesses and revocation. Run both Cargo format and Clippy commands below.

### Task 5 — Keep controls, drafts and verified history independent

- **What** — Extend the private transport parser and IPC helper with a positive first permission. Enforce exact field descriptors, token uniqueness, intent and scope, count limits and fresh callbacks. Coordinate synchronous rotation with Task 4 before any async call. Preserve the original dispatch token and only compatible unspent sibling callbacks. Check both same-tick dispatch and switching to a fresh read midstream. Keep `ordinaryOnly` behavior and pinned rotation intact.
- **Pattern** — Update `FUI/useFixtureChatStream.ts:185–274,324–333,435–467,619–637,747–763`. Today `sameChildTabs` expects only the initiating child to spend a seed and `advanceHistory` advances transcript history alone. Track verified tab state alongside that history for each surviving job. Accept only the exact sibling’s unchanged pending tuple → committed claim without title → proven insertion with any justified automatic title. Allow a read to span multiple proven steps. Keep predicted changes separate from verified state. Reject rollback, unrelated membership, changes to another tuple, selection reuse and foreign text. Cover E spanning F1 then F2 and E settling while F is claim-only.
- **Controls** — Keep first Send click-only, preserve the one-time warning, block Enter and implicit form submission, and keep distinct Send/Stop control keys. Show **Offline simulated chat**. Verify per-tab previews and transcript order. Clear only the proven submitted draft. Preserve edits made in flight, independent drafts across switches and unsent text during Resume. Reload keeps saved history and drops local drafts under existing policy. Refresh never resends.
- **Close** — Follow `FUI/useFixtureChatStream.ts:837–911` and `N/devShellChatStream.ts:690–735`. Focus Cancel, bind confirmation to the exact live owner, interrupt only that target, prove its attached interrupted terminal before detachment, then retain evidence and update survivor positions. No detach before insertion, on changed selection, natural completion during confirmation, stale read or uncertain delivery. No queued close on recovery.
- **Validate** — Run `npm run tauri:dev:typecheck` and `node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel*.test.tsx src/renderer/features/chat/sessionRecovery.test.ts src/renderer/ipc/ordinaryChat*.test.ts spikes/tauri-dev-shell/src/transport.test.ts`. Test stolen callbacks, double-click, tab reselection, split reads, same-source duplicate labels, both stop types, close, explicit E Resume and repeated freed-slot use. Repeat Task 2.

### Task 6 — Prove the live policy with Rust Anything and replay the historical controls

- **What** — Mirror `scripts/tauri-dev-shell-ordinary-fork-first-parity.mjs:28–152,244–320,410–588,611–716` with the approved offline toolchain and seed 54. Exercise real TypeScript eligibility and session selectors, the actual composed reservation, spending and projection paths, and Electron-derived schedules against an independent Rust port. Include independent human-readable expectations, recorded, fresh, perturbed and malformed cases. Measure and pin exact nonzero family counts for this seed. T53 generated 199 fresh cases, which is no guarantee of T54’s count.
- **Coverage** — Verify all ordered roles and replacements, claim preconditions and irreversible outcomes, committed metadata inheritance, independent handles, provisional and retained quota charges, source and session substitution, single-use authority, interruption targeting, event and receipt order, aggregate status, terminal settlement and isolated transcript/tab projection. Keep SQLite, scheduling, allocation and execution in Node. Exercise mutations of both decision paths, including over-denial, silent widening of `ordinaryOnly`, F promotion after C, exchanged handles, wrong turn behind a later insert, replayed claim, omitted reservation, lost sibling progress, premature attention and restored revoked delivery. Require specific failures, restore bytes and detect unused implementations.
- **Provenance** — Add one outer verifier following `scripts/tauri-dev-shell-ordinary-fork-first-provenance.mjs:10–93`. Preserve the T53 manifest SHA-256 `cc10299d31a1b828f7d750e7e91d0ba8d137a8585aa3230c9fb50d31acc0682d` and combined root `2d8f1dc903f33fcf42a6662776cf09c2211c8c911b915d4baac2dbd75c5951e1`. Verify all 152 live inputs, 24 reverse edits and one supplemental preimage through the T53 chain. Pin all new implementation, test, runner, package and adapter inputs. Reconstruct audited earlier bytes only in memory as data for the prior verifier. No executing reconstructed text, alternate checkout fallback, silent repinning or weakening T33 strict Git.
- **Gotcha** — `scripts/tauri-dev-shell-ordinary-fork-first-parity.mjs:39–56,611–658` pins entire TS helper files and extracts native `reserve_with_first`, `reserve_run`, predicates and the transport block beginning `read.sends.delete(context)`. Keep these real legacy paths live. Compose the new narrowly scoped path outside the extracted blocks and verify that composition directly. Preserve T49–53 historical denials and every still-valid live control. Check prior private smoke instrumentation’s exact source anchors before changing runtime text.
- **Validate** — Run `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-*-parity.test.ts` and `CARGO_NET_OFFLINE=true node scripts/tauri-dev-shell-ordinary-fork-first-established-parity.mjs` twice with byte-identical receipts, zero differences and all negative controls. Reproduce the five Task 1 receipts byte for byte, including T53 SHA-256 `a9808f5b0edc8a00993df40c9047246e13fc29386fd02d2f06b984ad9b8fdbc0`. Corrupt a pin, live input, reverse edit and required family independently to demonstrate rejection in isolated copies.

### Task 7 — Observe two live children in a packaged WebView and ordinary development

- **What** — Launch a private packaged macOS arm64 WebView with deterministic barriers and bounded deadlines. Use the actual composer and independently correlate UI observations, authenticated native ordering and read-only copies of disposable SQLite including WAL. Require two distinct committed streaming rows with partial replies before either terminal, separate live indicators, tab-specific visible text and exactly one new claim relative to the established setup. Check parent bytes and distinct child identities. A visible button, elapsed time or `clean.chat` score cannot establish overlap.
- **Pattern** — Follow `scripts/tauri-dev-shell-ordinary-fork-first-smoke.mjs:16–112,113–237,283–427`, `scripts/tauri-dev-shell-ordinary-fork-first-probe.cjs:123–288,364–517` and `W/ordinary-fork-first.{js:129–362,rs:27–245,246–613}`. Correlate launch, feed, generation, request, context, turn and sequence. Reject absent, duplicated, reordered, swapped or cross-launch observations. Preserve older package assertions, including existing third-job and F/F denials. Keep instrumentation, clocks and fault controls in private copies only.

| Direct evidence | Required result |
| --- | --- |
| Both admission and completion orders, same-tick Send/Resume, joint release | Two real partials, deterministic turn indices, exact per-owner frames and events, independent own handles and one final attention for continuous overlap |
| E waiting for capture, F capture after a newer E insertion, both capture orders, E finishing between A and B | Correct target rows even when provisional, no borrowed predecessor or temporary session reuse, correct status intervals |
| Stop and Force stop on each side, E Resume during F, subsequent Send | Surviving tab progresses, partials and drafts preserved, eligible Resume only, no claim on follow-up. Settled F can become E only on a fresh read |
| Cancel and confirm active close either way, late confirmation, shift positions | No stale detach, no cross-tab interruption, exact retained witnesses even for an interrupted uncaptured child |
| Reuse a freed slot | Run successive distinct F1 and F2 alongside one long E with two separate claims. Allow O/E alongside surviving F and O/E/F alongside surviving E after release. Reject F/F before and after capture and during settlement |
| Invalid lineage, exhausted storage or scope | Reject missing, exchanged, substituted and duplicated sessions, orphaned source, wrong owner, duplicate, third, cross-profile, stale, replayed and forged actions. No claim for a denied first action. Existing child survives prior parent clear or close |
| Kill before, during and after F’s A and each child’s B/C/D, cancellation at each side of A and B, lost receipts | Check transaction outcome independently, including commit-before-publication and interleaved sibling progress. Inspect two startups. No duplicate interruption, resurrected seed or automatic action. Show spent-empty and exclusive missing-session recovery |
| Reload, sidecar restart, document change and checkout revocation during either operation | Only matching private drains after revocation. Old delivery and execution never return. Fresh reads preserve exact committed prefixes, partials and independent explicit Resume eligibility |
| Normal exit, failed proof, timeout and shutdown with both active | No new owned processes, listeners, callbacks, outstanding grants, locks, DB/WAL files, launch roots or staged probes. Verify fresh launch isolation and default stage restoration |

- **Walkthrough** — On an unlocked native Apple silicon Mac run unflagged `npm run tauri:dev` separately. From Development create the example, establish one child and prepare pending siblings while idle. Try each order, switch with unsent text, Stop and Force stop independently, Resume E during F, cancel then confirm close, reuse a slot, send a follow-up, reload and quit. Use fresh launches as needed. Record actual observations and residue checks separately. If the host or walkthrough is unavailable, leave that gate pending.
- **Validate** — Run `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-*-smoke.test.ts`, `npm run tauri:dev:stage` and `CARGO_NET_OFFLINE=true node scripts/tauri-dev-shell-ordinary-fork-first-established-smoke.mjs`. Restore ordinary staging on every exit. Preserve only sanitized counts, digests, verdicts and private artifact references in reports.

### Task 8 — Verify the final tree and obtain separate approval

- **What** — Update the nearest guidance and route backlog. Record architecture decision, red and green evidence, discovered suites, changed files, hashes, limitations and rollback in the report. Run `/verify` with the direct Task 7 results. Independent review must cover IPC, persistence, supervision, private packaging and historical verification. Resolve findings and rerun affected evidence and the blocking gate on the final tree.
- **Pattern** — Follow T53 report Task 8. Compare fresh normal and Rust reports under `S/.smoke/workflows/` against the exact 20 ordered `id`, `electron` and `tauri` triples in T44. Require the measured candidate, catalog and baseline digests, native arm64, actual process overlap, offline operation, successful cleanup, exit zero and no failures. Both modes retain 19 matches, only `clean.toolbar` as a known gap and zero regressions. Rust comparison credit concerns Git. No baseline rewrite or new comparison grant.
- **Gotcha** — A distinct verifier must independently measure the candidate, reconstruct the T53 entry from T54 preimages without rewriting the tree, challenge both admission orders and forbidden cases, inspect crash, walkthrough and cleanup evidence and reproduce critical checks. After technical verification require separate named human security approval for concurrent first Send and established child execution, including irreversible seed consumption in disposable profiles. Record reviewer, scope, date and verified digest. No inherited approval.
- **Validate** — Run the complete serial gate below, repeat Task 1 measurements, verify protected hashes, compare both report digests at closure and test rollback reconstruction. Keep pending items explicit.

## Execution Strategy

- **Task shape** — High complexity, with heightened scrutiny for SQLite, private IPC, process supervision and package verification.
- **Pattern** — Orchestrator-workers with parallel module ownership, then independent evaluator-optimizer review and verification.
- **Agents** — Lead coordinates contracts, integration, discovery, docs, report and gates. Independent security reviewer participates in Task 1. Coder agents own runtime and tooling. Independent test-author agents own Electron schedules, regression tests and negative controls. Require code-review and a distinct verifier, followed by the named human reviewer.
- **Orchestration** — Prefer a team if `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` and TeamCreate is available, otherwise use parallel subagents in bounded waves.
- **Parallel decomposition and file ownership** — Complete Task 1 before edits. Freeze decisions, wire fields and test observations in Task 2. Tasks 3–5 can then proceed in parallel with separate owners for N, R and S/src plus I/FUI. Test authors retain test files. Sequence inline Rust module registration and shared imports. Task 6 owns proof runners, provenance and standalone crate. Task 7 owns private workflow drivers, smoke runner and probe. Independent authors own their script tests. Finalize live pins after package integration. Serialize staging, native launches, walkthrough and final gate.
- **Rationale** — The three runtime layers must agree on immutable roles and observable commits. Independent database and UI evidence can expose the same mistake repeated in both policy implementations.

## Execution Bounds

- **Work budget** — 30 minutes or 40 tool calls per implementation pass, whichever comes first. Record progress, changed paths, digest, private log locations, active session IDs, blockers and exact next command. T53’s serial gate took about 88 minutes. Monitor a single owned run across checkpoints without relaunching it.
- **Progress watchdog** — Stop after 10 minutes without a verified finding or completed checkpoint.
- **Blocked-stop condition** — After two failed attempts at the same required dependency, document the blocker, evidence and smallest safe recovery. Preserve local work and restore the ordinary stage when the owned run ends. No bypasses, disabled checks or substituted platforms.

## Validation Gate

Run from repository root on an unlocked native macOS arm64 host with disposable profiles and approved offline dependencies. Use a private log directory without changing the test suite’s inherited umask. Record actual discovery, skips, exit codes, protected hashes and default stage restoration. Require the ordinary walkthrough and both review decisions separately.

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
node scripts/vitest-electron.mjs run src/main/harness/supervisor.test.ts src/main/harness/supervisor.mixed.test.ts src/main/harness/supervisor.forkPair.test.ts src/main/harness/supervisor.forkFirst.test.ts src/main/harness/supervisor.forkFirstEstablished.test.ts src/main/ipc/register.tasks.test.ts src/main/db/repos/chatContexts.test.ts src/main/db/repos/turns.test.ts src/main/tauri/devShellChat*.test.ts src/main/tauri/devShellOrdinary*.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellWorkspaceReview.test.ts
node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel*.test.tsx src/renderer/features/chat/sessionRecovery.test.ts src/renderer/ipc/ordinaryChat*.test.ts spikes/tauri-dev-shell/src/transport.test.ts
node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts scripts/tauri-dev-shell-stage.test.ts scripts/tauri-dev-shell-*-parity.test.ts scripts/tauri-dev-shell-*-smoke.test.ts scripts/tauri-route-inventory.test.ts scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts
cargo fmt --manifest-path "$manifest" --check
cargo test --locked --offline --manifest-path "$manifest"
cargo test --locked --offline --manifest-path "$manifest" --features workflow-comparison
cargo clippy --locked --offline --manifest-path "$manifest" --all-targets --features workflow-comparison -- -D warnings
npm run tauri:dev:stage
node scripts/tauri-dev-shell-ordinary-fork-first-established-parity.mjs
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
node scripts/tauri-dev-shell-ordinary-fork-first-established-smoke.mjs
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

**Rollback** — Stop only the owned disposable launch. Verify the private T54 archive digest and after-hashes. Restore exact T53 originals only where matching and remove only unchanged T54 additions. Preserve user edits and review evidence. Discard only the owned temporary profile. Never restore a disposable database or rearm a consumed seed. No migration is planned. Restore default staging and verify the six T53 ordered pairings, E/F and F/E refusals, F/F denial, exclusive recovery, T49–53 replays and packages and both comparisons.

## Acceptance Criteria

- [ ] Measured T53 entry, protected hashes, reviewed pre-code GO, independent failing regressions, Electron authority and rollback reconstruction documented.
- [ ] Both new orders show two committed overlapping partial replies, independent sessions, drafts and isolated transcripts. All six previous pairs pass. Eight tabs and two jobs maximum.
- [ ] Exact pending source revalidated after reservation. One irreversible workspace-scoped claim before insertion, no reuse or simultaneous claims. F remains F through release. Rejected admission preserves its seed.
- [ ] Both provisional handles and retained rows fit existing budgets. Missing-session reconstruction stays exclusive. Stale, duplicate, third, forged and cross-owner actions fail closed.
- [ ] Independent controls, explicit E Resume, active close, cancellation, delayed capture, sequential replacements, split reads and exactly one attention per continuous working interval verified.
- [ ] Restart, reload, revocation, private settlement, A–D crash windows and lost acknowledgements converge without replay or lineage changes. Deterministic shutdown leaves zero launch residue.
- [ ] Independent mocked and disposable SQLite tests, Rust Anything with historical replay and negative controls, strict Git, packaged arm64 WebView evidence and unflagged walkthrough pass.
- [ ] Both comparison modes preserve T44 exactly with 19 matches, one deferred Browser gap and zero regressions. Electron, frozen contracts, renderer hardening, capabilities, workflow features and existing fixtures preserved.
- [ ] Blocking gate and `/verify` pass for the final tree. Independent technical verification and separate named human security approval recorded. Browser and Claude in Chrome deferred. No root `src-tauri`. Production Tauri remains **NO-GO**.
