# Plan — Tauri 52 — Offline Concurrent Forked Conversations and Session Isolation

## Ticket / Feature

In ordinary `npm run tauri:dev`, let two independently established synthetic forks of the same example stream together in the launcher-owned disposable Development workspace. Each child can Send, explicitly Resume, Stop, Force stop or close independently. Switching tabs preserves separate previews, transcripts and local drafts.

**Planning only. High complexity.** Task 1 requires a recorded architecture and security decision before implementation. Tauri 51 remains the approved boundary until then. Tauri 41 Browser and Claude in Chrome stay deferred. Production Tauri remains **NO-GO**.

### Proposed admission policy

Each cell requires a different live context, the same authorized disposable workspace and checkout, two valid operations, fresh grants and sufficient capacity. Count reservations before dispatch. Do not queue rejected requests. Keep the eight-tab limit.

| First owner | Second ordinary | Second established child | Pending first Send or missing-session recovery |
| --- | --- | --- | --- |
| Ordinary with explicit null session | Allow as in T50 | Allow as in T51 | Deny |
| Established child | Allow as in T51 | **New**. Allow only two independently proven child lineages | Deny |
| Pending first Send or missing-session recovery | Deny | Deny | Deny |
| Two slots occupied or uncertain ownership | Deny | Deny | Deny |

- **Establish separately.** Create two empty children from the single eligible T48 example. Complete each first message while idle through the T49 claim path. Require separate durable identities, irreversible seed consumption, matching private witnesses, consistent harness and model, visible committed child history and the exact latest captured session belonging to each child. Sharing a parent never authorizes sharing a session. Never repeat a claim on continuation, Resume, failure, cancellation or recovery.
- **Continue independently.** Send uses the selected child's own established session. Resume also requires its exact latest visible interrupted turn and canonical follow-up. A valid established pair survives source clear or close. Orphaned pending seeds remain unusable. Never import parent or sibling text, handles, drafts, hidden rows or credentials. Ordinary chats retain explicit null sessions. Validate lineage before masking. A public null, a label, a computed marker or a spent flag alone proves nothing.
- **Keep exceptional operations exclusive.** A missing latest handle, even after earlier success, permits only idle, explicit T49 reconstruction from bounded visible child history. A provisional null on an authorized live continuation is distinct from a lost handle. Corrupt or exchanged handles fail closed. Clearing a child ends continuity. A proved spent-empty child needs a fresh ordinary Send. Neither state can regain a former session. Hold exclusive ownership through terminal verification even if capture succeeds early.
- **Preserve boundaries.** No new public routes, schema, permission, CLI flag or generalized execution mode. No extra examples, nested forks, parallel claims or reconstructions, third job, real Claude Code/Codex, attachments, slash commands, external tools, credentials, network, live profiles or imported writes. Preserve all fixture modes, Electron, project registration, workspace lifecycle, tabs, clearing, fork creation and execution, Files, Changes, Usage, Metrics, GitHub pickers, Settings and terminal. Never extend execution rights to other projects or workspaces.

## Affected Files

### Read before implementing

- [Migration roadmap](tauri-migration-plan.md) lines 52–66 and 249–262, [ADR](../docs/adr/tauri-migration.md), [route backlog](../docs/tauri-route-parity.md) lines 123–189, [comparison rules](../docs/tauri-workflow-comparison.md#offline-simulated-chat) and [approved T44 baseline](../scripts/tauri-workflow/baseline.json). This is a bounded development extension under roadmap Task 6.
- Completed evidence by phase — [25](../reports/tauri-25-offline-chat-history-and-conversation-tabs-implementation-report.md), [26](../reports/tauri-26-offline-conversation-tab-management-implementation-report.md), [27](../reports/tauri-27-offline-conversation-forking-and-history-clearing-implementation-report.md), [28](../reports/tauri-28-offline-message-streaming-and-cancellation-implementation-report.md), [29](../reports/tauri-29-offline-conversation-resume-and-session-recovery-implementation-report.md), [30](../reports/tauri-30-offline-forked-conversation-execution-and-session-isolation-implementation-report.md), [34](../reports/tauri-34-automated-electron-versus-tauri-workflow-comparison-and-regression-reporting-implementation-report.md), [38](../reports/tauri-38-offline-chat-composer-and-message-streaming-parity-implementation-report.md), [44](../reports/tauri-44-offline-integrations-settings-parity-implementation-report.md), [45](../reports/tauri-45-offline-conversation-resume-and-interruption-recovery-implementation-report.md), [46](../reports/tauri-46-offline-conversation-tab-management-and-isolation-implementation-report.md), [47](../reports/tauri-47-offline-conversation-history-clearing-and-retention-implementation-report.md), [48](../reports/tauri-48-offline-conversation-forking-and-seed-isolation-implementation-report.md), [49](../reports/tauri-49-offline-forked-conversation-execution-and-seed-consumption-implementation-report.md), [50](../reports/tauri-50-offline-concurrent-conversation-streaming-and-workspace-status-parity-implementation-report.md) and [51](../reports/tauri-51-offline-mixed-conversation-streaming-and-fork-session-isolation-implementation-report.md).
- Use T25–27 for retained history, membership and seeds, T28–30 for streaming, recovery and fixture isolation, T34/38/44 for comparison boundaries, T45–48 for interruption, close, clear and source provenance, T49 for irreversible claims, T50 for concurrent status, and T51 for paired authority, delayed capture, automatic title handoff and crash prefixes. Read the T51 report from its architecture decision through the closure measurements.
- Root `AGENTS.md`, local `.claude/rules/{security,architecture,conventions}.md` (no `.Codex/rules` here), `src/main/harness/AGENTS.md:20–22`, `src/renderer/features/chat/AGENTS.md:3–41` and `spikes/tauri-dev-shell/AGENTS.md:27–51,95–116,447–573`.
- Electron authority in `src/main/harness/supervisor.ts:260–289,345–421,748–791,915–978,1014–1046`, `src/main/ipc/register.ts:1708–1954,2738–2810,2882–2897` and `src/main/db/repos/{chatContexts.ts:122–154,turns.ts:85–137,events.ts:65–90}`. Compare actual context ownership and finalization. The two-slot ceiling, allowed pair types and synthetic identities are Tauri development restrictions.
- Frozen surface in `src/shared/ipc.ts:274–304,806–849,926–929,1103,1209,1270–1310`, `src/preload/index.ts:79–85,154–210`, `src/renderer/ipc/index.ts:83–138`. Reuse `chat:contexts:*` operations, `chat:history`, `turn:start`, `turn:interruptContext`, `turn:forceInterruptContext` and `workspace:status` as currently typed.
- Path keys below use `N = src/main/tauri`, `S = spikes/tauri-dev-shell`, `R = S/src-tauri/src`, `I = src/renderer/ipc`, `F = src/renderer/features/chat`, `W = scripts/tauri-workflow`. Paths and line numbers refer to the approved working tree.
- Preserve live pinned decisions in `N/devShellOrdinaryForkExecution.ts:36–143,145–239`, `N/devShellOrdinaryForkExecutionStore.ts:18–115`, `N/devShellOrdinaryConcurrency.ts:15–89`, `N/devShellChatForkStore.ts:96–116`, `N/devShellChatStreamState.ts:16–46`, `N/devShellOrdinaryChat.ts:56–124`, `R/chat_stream.rs:145–385` and `src/shared/sessionRecovery.ts:22–191`. Review `I/ordinaryChatForkExecution.ts:5–34` and `I/ordinaryChatConcurrency.ts:7–47` for opaque callbacks.

### Modify

- Node orchestration in `N/devShellChatStream.ts:99–124,285–369,431–482,843–889,934–1104,1167–1297,1460–1540` and retained snapshot checks in `N/devShellChatStreamStore.ts:203–224,494–582`. Reuse `N/devShellOrdinaryMixedStore.ts:11–34` for exact-row capture. Review private correlation at `N/devShellSidecar.ts:2157–2190,2492–2558` if Task 1 requires earlier committed-owner evidence.
- Native policy and witnesses in `R/ordinary_mixed.rs:42–93`, `R/ordinary_chat.rs:28–117,622–654,1021–1207,1320–1459`, `R/ordinary_concurrency.rs:39–159,162–251,268–307` and `R/supervisor.rs:506–541,1512–1583,2615–2745`. Preserve the exact T51 pure selectors at `R/ordinary_mixed.rs:6–25`.
- Private callback and UI state in `S/src/transport.ts:899–990,2516–2639,2888–2936,3092–3156,3192–3204`, `I/ordinaryChatForkExecution.ts:11–30`, `F/useFixtureChatStream.ts:203–231,273–439,536–586,616–725,776–942`. Reuse `F/ChatPanel.tsx:684–727,1442–1458,1527–1567,1745–1775` and the existing composer. Change shared rendering only for a reproduced Tauri-specific issue.
- Tests and discovery in `N/devShellOrdinaryMixedSqlite.test.ts:615–637`, `S/src/transport.test.ts:4828–5012`, `vitest.config.ts:83–88`. Version the one changed T51 live sibling expectation in `W/ordinary-mixed.js:157–251`, `W/ordinary-mixed.rs:243–306` and `scripts/tauri-dev-shell-ordinary-mixed-smoke.test.ts:166–229`. Review `scripts/tauri-dev-shell-ordinary-mixed-probe.cjs:66–76,454–463` for unchanged persisted outcomes.
- Only provenance delegation at line 3 of `scripts/tauri-dev-shell-ordinary-{fork-execution,concurrency,mixed}-parity.mjs` and lines 2–3 of the concurrency and mixed parity tests. Task 6 specifies how to keep those inputs verifiable.
- Replace the explicit two-child prohibitions in `S/AGENTS.md:107–121`, `F/AGENTS.md:12–24`, `S/README.md:63–76,115–123` and update `docs/tauri-route-parity.md:159–175`. Document the precise additional pair, exclusions and manual checks. Preserve T51 as historical evidence.

### Create

- `N/devShellOrdinaryForkPair.ts` and `R/ordinary_fork_pair.rs` for the narrow new decision, composed with existing policy. Keep these pure where possible.
- `N/devShellOrdinaryForkPair{,Sqlite}.test.ts`, `R/ordinary_fork_pair_tests.rs`, `F/ChatPanel.ordinaryForkPair.test.tsx`, `I/ordinaryChatForkPair.test.ts` and `src/main/harness/supervisor.forkPair.test.ts`. Include the Rust test module under the existing test configuration.
- `S/ordinary-fork-pair-rs/` for the locked replay, traces, fixtures, adapters and provenance, `scripts/tauri-dev-shell-ordinary-fork-pair-{parity,provenance,smoke}.mjs`, matching parity and smoke `.test.ts` suites, `scripts/tauri-dev-shell-ordinary-fork-pair-probe.cjs`, `W/ordinary-fork-pair.{js,rs}` and `W/ordinary-fork-pair-trace.test.rs` for private package evidence.
- `reports/tauri-52-offline-concurrent-forked-conversations-and-session-isolation-implementation-report.md` for decisions, measured inputs, failures, checkpoints, evidence, rollback, independent verdict and separate approval.

## Ordered Tasks

### Task 1 — Freeze T51 and decide whether two children can share the workspace

- **What** — Before production or test edits, measure the actual tracked and untracked tree. Save private, hash-checked preimages and an additions manifest, including documentation and scripts outside replay provenance. Record a lead architecture decision and independent technical security review with an explicit GO or NO-GO. Specify how each reservation, SQLite insertion, owner witness, handle capture, frame, terminal, release and freed slot is authenticated. Include the interval before a second child's started frame, uncertain delivery, source removal and shutdown. Leave pair execution denied if the evidence cannot distinguish two independent owners. T51 human approval does not authorize T52 closure.
- **Pattern** — T51 report Tasks 1, 7 and 8. HEAD `2c869481c8a94b62d67d76afd0d58deff752a92e` alone is insufficient. Expect 1,447 inputs at `5c977ab7d2ee90f967165e4d842a1d35775561af6611f75ef125ab1199c10533`. Compare all 50 phase paths to the manifest in `S/.smoke/tauri-51-preimages-5c977ab7d2ee.tar.gz` (SHA-256 `5ba45ef2ec364f5a608ad11deb0c1ebd139055244f159e1099d3c789f5e3721d`). Compare both saved T51 JSON reports with their recorded digests and all 20 ordered T44 rows. Investigate drift before continuing.
- **Gotcha** — Decide how to prove a peer is durably admitted when its provisional row exists but the public started frame is delayed. An uncommitted reservation can fail. A committed sibling must prevent premature attention. A reserved token alone cannot prove either outcome. Require a bounded private, authenticated ordering or commit witness if existing evidence is insufficient. Never add a public event or block the entire second stream until first completion.
- **Validate** — Run `git status --short --untracked-files=all`, `node scripts/tauri-route-inventory.mjs --check`, `CARGO_NET_OFFLINE=true node scripts/tauri-dev-shell-ordinary-mixed-parity.mjs` and the concurrency and fork-execution parity commands below. Capture T51's existing sibling denial before revising any live expectation. Run this measurement at entry, immediately before the full gate, after it and at closure. Record the final source separately from the five unchanged inputs.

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

### Task 2 — Establish independent failures and the Electron reference

- **What** — Test authors use the real T48 example, fork twice and finish each first Send alone. Give both tabs the same label and distinct histories. On T51 demonstrate the refused second continuation in both orders, missing or expired second grant and disabled sibling action through existing code. Capture failures before importing new helpers. Retain passing controls for ordinary pairs, mixed orders, duplicate contexts and exclusive operations. Register script suites in Vitest. Exercise actual Electron `HarnessSupervisor` with disposable SQLite and deterministic mock adapters for two continuations, independent interrupt, both Resume orders and joint terminal release.
- **Pattern** — `src/main/harness/supervisor.mixed.test.ts:65–151,198–330`, `N/devShellOrdinaryMixedSqlite.test.ts:186–398,431–546,615–743`, `R/ordinary_mixed_tests.rs:5–137`, `F/ChatPanel.ordinaryMixed.test.tsx:313–567` and `S/src/transport.test.ts:4828–5012`. Drive real commit boundaries, observable actions and frames. Use controlled latches and fake time, with bounded timeouts as failure signals.
- **Gotcha** — Split the combined T51 SQLite rejection at lines 615–637. Test pending first Send, missing recovery and projected-null downgrade independently with a slot still free, then prove a valid second child succeeds and a third owner fails. Assert zero additional seed claims, unchanged source and pending rows, and distinct handles through both jobs. Preserve the old negative as a historical policy check in Task 6. Do not count import errors, missing tests or a disabled-by-capacity button as valid evidence.
- **Validate** — `node scripts/vitest-electron.mjs run src/main/harness/supervisor.forkPair.test.ts src/main/tauri/devShellOrdinaryForkPair*.test.ts src/main/tauri/devShellOrdinaryMixedSqlite.test.ts src/renderer/features/chat/ChatPanel.ordinaryForkPair.test.tsx src/renderer/ipc/ordinaryChatForkPair.test.ts spikes/tauri-dev-shell/src/transport.test.ts` and `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml ordinary_fork_pair`. Verify nonzero discovery, save exact failures and repeat after integration.

### Task 3 — Authorize and persist two established children in Node

- **What** — Retain T51 decisions for the existing matrix. Add a distinct branch only for a new established target plus a different positively identified established peer. Bind both to the validated committed read, workspace, profile, checkout ownership, context, intent, latest visible turn, history prefix, lineage, revision, document feed, generation, request and stream. Verify the latest session is unique across owners, never the source's, and exactly the committed handle for this child. Recheck on reservation and inside the serialized admission transaction. Distinguish two uncommitted reservations, either provisional insert, both captures and terminal settlement. Reject unauthorized changes to any other stored field. Neither job can use the other's callback, session or capacity.
- **Pattern** — Compose `N/devShellOrdinaryMixed.ts:18–114` with the new helper. `childLineage` validates an idle target and explicitly rejects streaming. For a live peer verify the immutable admission record, preceding unreverted child terminal, private ownership and permitted current progression. Preserve the existing T49 prompt and session selector for idle starts. Derive continuation metadata exclusively in Node. Replace the blanket peer denial in `N/devShellChatStreamStore.ts:494–535` with proof of both histories, covering a later terminal row while an older one streams. Keep the checkout guard, exact write counts and full expected snapshot checks in `N/devShellChatStream.ts:285–369`.
- **Gotcha** — Reserve synchronously, consume target alternatives once, and permit only provably compatible sibling grants. A valid sibling commit may advance the known snapshot without reauthorizing unrelated actions. Upon admission transfer each pending budget once to its committed row. Keep `N/devShellChatForkStore.ts:96–116` ceilings of 32 turns, 128 events and 65,536 bytes including cleared and detached rows. Charge both pending prompts, remaining deltas, timeout envelopes and both prospective handles even while both rows are null. Exercise exact and over-limit UTF-8 cases. Capture only by original workspace, context, index and turn ID from null to own handle. Never substitute the last inserted row. A detached null row needs its exact prior witness, never an arbitrary detached child. Preserve settled history and fail closed on ambiguity.
- **Validate** — `node scripts/vitest-electron.mjs run src/main/tauri/devShellOrdinary*.test.ts src/main/tauri/devShellChat*.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellWorkspaceReview.test.ts` and `npm run tauri:dev:typecheck`. Test reversed capture, cancellation before and after durable insertion, source loss, child clear, missing, duplicated, exchanged, substituted and parent handles, same-prompt concurrent Resume, retained quotas, duplicate and third starts, stale grants, lost acknowledgements and cold reopen.

### Task 4 — Verify authority, ordering and aggregate status in Rust

- **What** — Validate independent witnesses against unmasked child history and spent-seed provenance. Preserve the `paired: true` private callback convention only for eligible continuations. Retain only distinct compatible contexts when the first slot is spent. Remove both Send and Resume alternatives for that target and all mutation grants. Retire all starts at capacity. On confirmed settlement require a new verified read before reusing a slot. Bind each grant to its own latest turn and actual request before dispatch. Prevent use across scopes, generations and document feeds. Do not accept session, model, harness, seed or lineage assertions from the renderer.
- **Pattern** — Replace the blanket filtering at `R/ordinary_mixed.rs:64–93` and `R/ordinary_chat.rs:1121–1166,1383–1438` with the narrowly reviewed decision. Keep T51's pure guard as the live default branch. Validate two independently advancing prefixes in `R/ordinary_concurrency.rs:95–233`, including both provisional rows before started, later own capture, exact first frame once and immutable terminal witnesses. Prove reservation and SQLite insertion order agree or match newly committed rows by their exact owners in contiguous committed index order. Capture and completion can reverse insertion order. Reject missing, duplicate, exchanged or regressing IDs, indices, prefixes, metadata and unsolicited updates. Keep the read's dispatch lower bound and stale-response guards.
- **Gotcha** — At `R/supervisor.rs:506–541` and `R/ordinary_concurrency.rs:268–307`, test the second admission before any started frame. Publish working on the first admission, remain working across all overlapping owners, emit needs_attention exactly once after the last settles and retain idle on the existing verified readback. Distinguish a failed reservation with no committed turn. Reject early attention, duplicate terminal frames, settlement for another job and obsolete releases. Keep the ledger → streams → event feeds → workspace reviews lock order. Never wait for I/O under locks. Retire only the exact owner on abort or close and invalidate all grants on checkout loss, crash or feed retirement.
- **Validate** — `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml` and repeat with `--features workflow-comparison`. Run the rustfmt and Clippy commands below. Include both pre-frame reads, conflicting callbacks, duplicate grants, same-context substitution, malformed paired fields, wrong generation/profile, stale status and handoff without premature idle.

### Task 5 — Keep controls and readback independent in the renderer

- **What** — Rotate transport authority synchronously before any await. Preserve the original dispatch binding for post-await validation. Carry forward only other contexts' exact compatible binding objects. Keep child and ordinary actions disjoint. Use only positive per-history, per-context and per-intent proof of pairing for a child, including Resume. Never infer pairing from generic scoped support, a nonpending tab or null projection. Retire old callbacks even if a context is reselected. Reject ambiguous sends and require explicit Refresh after uncertain delivery.
- **Pattern** — Mirror `S/src/transport.ts:2888–2936,3092–3156`, `I/ordinaryChatForkExecution.ts:11–30` and `F/useFixtureChatStream.ts:536–562,853–942`. Permit two verified child previews. Reconcile each saved terminal against its own prompt, ordered deltas and exact owner even if no next action exists. Preserve T51's verified tab list alongside each history, automatic titles, sparse retained indices and independent drafts. Keep normal Send field behavior and editable Resume drafts. Switching preserves drafts. Reload retains saved history and drops local drafts as before.
- **Gotcha** — Serialize confirmation reads and close transactions without serializing streaming. Cancel leaves both running. Confirm force-stops only the captured active owner, verifies its terminal before detachment, and preserves the survivor. If natural completion wins, revalidate before detaching and never interrupt a replacement. Block inactive close, rename, new tab, clear and fork creation during execution. Test both close targets and cancel, labels that collide or change, reordered selection, old modal callbacks, both orders of ending and handing off a slot, same-tab fresh Send and Resume with a survivor and stale callbacks after replacement. Verify every ordinary/child combination of survivor, departing job and replacement from fresh reads, including T51's automatic title regression.
- **Validate** — `node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel*.test.tsx src/renderer/features/chat/sessionRecovery.test.ts src/renderer/ipc/ordinaryChat*.test.ts spikes/tauri-dev-shell/src/transport.test.ts` and `npm run tauri:dev:typecheck`. Test subscription delay, crossed interrupts, pre-start row observed by a peer, drafts during Resume and no automatic dispatch on selection or readback.

### Task 6 — Prove the new policy and retain the T51 denial as historical evidence

- **What** — Use the pinned offline Rust Anything 6.1.0 workflow. Compare real TypeScript helpers and extracted live native decisions. Clearly mark Rust models for Node-only decisions as verification-only. Match Electron's actual mock-adapter traces by owner, committed index, ordered event boundaries, chosen session, interrupt receipt, release groups, actual settlement order and terminal state. Normalize repeated Electron working writes to state changes only while requiring exact Tauri counts. Keep Tauri's two-slot and synthetic restrictions explicit.
- **Pattern** — `scripts/tauri-dev-shell-ordinary-mixed-parity.mjs:41–137,301–323,405–527,553–675` hashes entire TypeScript modules and extracted Rust functions. Preserve the exact old helpers, corpus, toolchain, locks, recordings, output and mutation pins. Retain `N/devShellOrdinaryMixed.test.ts:36–44`, the T51 `twoChildren` mutation at line 467 and its ten schedules over 94 frames. Reuse the pinned helpers on existing production paths. Bind T52 proofs to the new live decision and its callers. Demonstrate that T51 rejects the very pair T52 accepts, and T52 still rejects an unverified peer even with one slot free.
- **Provenance** — Mirror `scripts/tauri-dev-shell-ordinary-mixed-provenance.mjs:10–77`. Keep the T51 verifier root `f6a1947473ff4c998c4051e08b15ddb1e6d0999bb4d01979c59065ea3f3625bb` and manifest SHA-256 `f7719b41a4538b0a5d6868295048ecd16a6604706a7126c78a128ed9fdf32432`. Pin the T52 live inputs, callers, runners, tests, adapters, schedules, expected outputs and prior verifiers. Reconstruct only reviewed changed T51 inputs as data in memory through checked descending nonoverlapping reverse edits. Supply exact bytes through the unchanged T51 verifier's read adapter. Verify all 82 T51 inputs, 54 T50 inputs and eight T49 originals. Include changed runner imports and separately retain preimages for revised integration and smoke checks outside the 82 files. No execution of reconstructed source, ambient fallback, ignored archive dependency, blind repinning or bypass of strict T33 Git checks.
- **Gotcha** — Freeze seed 52 and nonzero counts for recorded, generated, perturbed, malformed, independent and boundary cases before running. Cover admission, lineage, auth spending, handle choice, quotas, prompt isolation, capture order, interruptions, status, settlement and freed-slot reuse. Corrupt each family, including accidental universal denial, projected-null acceptance, shared handles, swapped events, merged deltas, early attention, reversed settlement and missing handle reservations. Require positive mutation detection, exact restoration, zero dropped cases and zero unexplained differences. Check pin drift, missing inputs, altered call sites and forged reverse edits. Require joint live and historical verification before and after each affected replay.
- **Validate** — `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-*-parity.test.ts src/main/harness/supervisor*.test.ts`. Run `CARGO_NET_OFFLINE=true node scripts/tauri-dev-shell-ordinary-fork-pair-parity.mjs`, the T49–51 runners and `npm run tauri:dev:git-staging:parity`. Compare unchanged predecessor receipts to entry.

### Task 7 — Prove visible overlap, independent control and recovery on macOS arm64

- **What** — Build a private disposable verification copy of the real development package. Drive actual WebView actions. Establish two children separately, then hold both at committed distinct partials before either terminal. Prove logical overlap with two simultaneous streaming rows, separate owners, distinct previously verified child handles, both indicators and authenticated frames from each. A pair of sequential transcripts fails. Exercise both admission and completion orders, joint release, repeated messages, Send/Resume combinations including simultaneous explicit Resume, independent draft and tab switching, Stop, real delayed Force stop on either target, close and cancel, natural completion during confirmation and a fresh replacement while the survivor progresses. Show no further claims or parent mutations.
- **Pattern** — Adapt `scripts/tauri-dev-shell-ordinary-mixed-smoke.mjs:55–95,144–206,224–339`, `W/ordinary-mixed.rs:4–181,243–390,485–559`, the JS driver and SQLite probe. T51's boolean child selector cannot distinguish these targets. Correlate barriers, dispatches and frames by verified context, request, turn when available, feed and generation. Never use a tab label, fixed position or child flag as identity. Hold only the selected job to reveal Force stop and prove the other continues. Use only private copies, synthetic fixtures, owned debug processes and bounded waits. Log sanitized counts, outcomes, architecture and digests only.
- **Gotcha** — The T51 package expects a free-slot denial. Preserve all 27 live T51 scenarios with one documented change. In `siblings`, with only one established owner running, check the other eligible child offers Send, retains its draft and has no dispatch without a click. Admit the ordinary peer as before. At capacity reject the third Send and Enter and verify the extra child's stored transcript is unchanged. Keep the separate free-slot pending refusal and all original T51 historical controls. T52 must actually start the two children in its own package. Never credit an enabled control alone.
- **Fault matrix** — Test either owner before, during and after insertion, between insertion and handle capture, during and after capture, while both have partials, before and after each terminal transaction, including lost acknowledgements. Include both provisional rows, reverse capture and the older owner finishing while a later admission is uncertain. For each crash check the exact ordered authenticated prefix and owner dispatches **before** replacement or trace reset, plus the private DB and WAL snapshot, reconciled state, subsequent replay and final shutdown. A first committed child can emit working before started. A second commit must not add another working edge. Never credit an unfired fault, unexpected prefix or premature terminal. Keep transaction failures synchronous and flush receipts only outside transactions. Add negative tests for wrong owner, reused barrier, missing or extra frames and sequential work.
- **Recovery** — Reopen identical saved crash copies repeatedly in SQLite tests. Reconcile abandoned turns once before serving requests and preserve all committed partials, original indices, timestamps, events, checkpoints, child provenance, spent seeds and hidden rows. Explicitly resume both captured interrupted children after a single supervised replacement and prove real overlap. Require idle explicit recovery if either latest handle is missing. Test renderer reload, feed retirement, stale requests and responses, generation change, exhausted restart allowance and quitting with two active owners. Never automatically Send, retry, Resume, fork, consume a seed or reconstruct a session on selection, initialization, reload or recovery. Verify bounded drains, listener and lease release, no orphaned child processes and identical launch root sets after cleanup.
- **Separate walkthrough** — Run unflagged `npm run tauri:dev` on an unlocked native Apple silicon desktop. In Development create both children from the same example and finish each first message alone. Optionally rename while idle for clarity. Start follow-ups in both orders. Switch, check both indicators and drafts, stop and explicitly resume each while its sibling runs. Exercise a third denial, cancel then confirm an active close and inspect the survivor. Use fresh launches as needed for reload and a verified launch-owned sidecar loss. Inspect interrupted tabs, explicit recovery, final status and cleanup on quit. Record observed actions, limitations and results separately. Normal Stop may resolve before Force appears. Require direct Force evidence in the private package. A locked host leaves this gate open.
- **Validate** — `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-ordinary-fork-pair-smoke.test.ts scripts/tauri-dev-shell-ordinary-mixed-smoke.test.ts scripts/tauri-dev-shell-ordinary-concurrency-smoke.test.ts scripts/tauri-dev-shell-ordinary-fork-execution-smoke.test.ts`, `npm run tauri:dev:stage`, `node scripts/tauri-dev-shell-ordinary-fork-pair-smoke.mjs`, the T49–51 package checks and the walkthrough. Serialize launches. Restore default staging on every exit and check the staged sidecar and native executable exclude probes, barriers, test drivers and replay tooling.

### Task 8 — Verify the exact tree and record separate closure decisions

- **What** — Complete the full gate, guide updates, rollback verification and `/verify`. Record actual command outcomes, failure-first cases, warnings, skipped tests, before/after measurements and sanitized evidence in the implementation report. Preserve the T44 baseline, scenario catalog, all protected checks and Electron outcomes. Each normal and with-rust JSON report must match the measured source, HEAD, catalog, inventory, baseline and all 20 ordered id/Electron/Tauri triples. Require offline, overlapping, cleaned-up arm64 runs with exit zero, 19 unchanged matches, only `clean.toolbar` as a known gap and zero regressions. `clean.chat` measures single-conversation completion and reload only. No new comparison credit or baseline candidate.
- **Pattern** — T51 report validation and acceptance. Require independent code/security review of private IPC, execution ownership, DB integrity, checkout confinement, shutdown, package isolation, proof integrity and redaction. A distinct verifier must reproduce focused races, pre-frame attention rejection, drift controls and repeated recovery, check stored native and ordinary evidence, verify rollback hashes and independently compare both reports. Resolve findings and reverify the exact tree.
- **Gotcha** — Only after technical PASS record separate named human security approval for concurrent established synthetic forks in disposable profiles. Earlier phase approval cannot transfer. Leave closure pending if absent. The route inventory stays at 64/214 commands, 7/24 events and 6/11 streams, with 172 unavailable. Keep the frozen public contracts, typed error boundary, sandbox, context isolation, CSP and minimal capabilities. No renderer Node globals or raw IPC. No schema or dependency change. No production root `src-tauri`.
- **Validate** — Run the Validation Gate below and the Task 1 measurements. Check actual test discovery, including both new script suites and the private Rust trace tests. Run `/verify` with named regression cases for each start order, two simultaneous provisional handles and one lost acknowledgement. Document remaining risk and any departure from this plan.

## Execution Strategy

- **Task shape** — Cross-cutting, high complexity and heightened scrutiny across IPC, SQLite, native supervision and private packaging.
- **Pattern** — Orchestrator-workers by module followed by independent evaluator-optimizer review and verification.
- **Agents** — Lead owns Task 1, interface agreement, test discovery, integration, guidance and report. Independent test-author agents own failing cases, Electron schedules and negative controls. Separate coder agents own Node, native Rust, renderer/transport, replay and private package tooling. Mandatory code-review and distinct verifier roles. Named human security approval remains separate.
- **Orchestration** — Prefer a team when `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` and TeamCreate is available, otherwise parallel subagents in bounded waves.
- **Parallel decomposition and file ownership** — Finish Task 1 before changes. Task 2 freezes the red evidence, test vectors, private fields and fault points. Tasks 3–5 may then proceed in parallel with exclusive ownership of N, R and S/src plus I/F respectively. Authors own tests, including any inline test sections by sequential handoff. Task 6 owns replay runners, provenance and the proof crate. Task 7 owns private smoke scripts, W drivers and probes. Separate independent test authors for both. Lock source pins after runtime and test integration. Serialize stage writes, desktop launches and Task 8.
- **Rationale** — Both participants now carry private handles. Independent traces and real storage checks catch mistakes that two matching policy implementations can share.

## Execution Bounds

- **Work budget** — 30 minutes or 40 tool calls per implementation pass, whichever comes first. Save verified findings, changed paths, source digest, open issues, log and process identity and exact next command. Monitor long serial gates across checkpoints without launching duplicates.
- **Progress watchdog** — Stop after 10 minutes without a verified finding or completed checkpoint.
- **Blocked-stop condition** — After two failures of the same required dependency record the blocker and smallest safe recovery. Preserve the worktree, restore default staging and leave the affected gate open. No disabled checks, simulated host or unsupported fallback.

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
node scripts/vitest-electron.mjs run src/main/harness/supervisor.test.ts src/main/harness/supervisor.mixed.test.ts src/main/harness/supervisor.forkPair.test.ts src/main/ipc/register.tasks.test.ts src/main/db/repos/chatContexts.test.ts src/main/db/repos/turns.test.ts src/main/tauri/devShellChat*.test.ts src/main/tauri/devShellOrdinary*.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellWorkspaceReview.test.ts
node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel*.test.tsx src/renderer/features/chat/sessionRecovery.test.ts src/renderer/ipc/ordinaryChat*.test.ts spikes/tauri-dev-shell/src/transport.test.ts
node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts scripts/tauri-dev-shell-stage.test.ts scripts/tauri-dev-shell-*-parity.test.ts scripts/tauri-dev-shell-*-smoke.test.ts scripts/tauri-route-inventory.test.ts scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts
cargo fmt --manifest-path "$manifest" --check
cargo test --locked --offline --manifest-path "$manifest"
cargo test --locked --offline --manifest-path "$manifest" --features workflow-comparison
cargo clippy --locked --offline --manifest-path "$manifest" --all-targets --features workflow-comparison -- -D warnings
npm run tauri:dev:stage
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

**Rollback** — Stop only the owned disposable launch. Verify the saved archive and compare each current path with the T52 after-hash. Restore exact T51 originals and remove unchanged T52 additions only. Preserve intervening work and review evidence. Discard only the owned temporary profile. Never recreate a consumed seed or touch live data. Restage and prove T51 mixed execution, ordinary pairs, denial of two children with one free slot and exclusive first Send and reconstruction. Rerun T49–51 replays and packages and both comparisons. No schema rollback.

## Acceptance Criteria

- [ ] T51 entry identity, historical refusal and independent red evidence recorded. Pre-code architecture and security GO and verified rollback preimages available.
- [ ] All four ordered pairs work within two slots and eight tabs. Both established siblings show overlapping committed partials with distinct private sessions, separate controls and retained histories, regardless of admission, capture and completion order.
- [ ] Independent Send, explicit Resume including both interrupted siblings, Stop, Force stop, switching, drafts, cancel, confirmed close, natural settlement and fresh slot replacement pass. Exactly one working and one final needs_attention transition per continuous busy interval.
- [ ] Duplicate, third, exclusive, stale, forged, replayed, substituted, crossed, wrong-generation, cross-workspace and cross-profile requests fail without unauthorized writes, disclosure, claims or automatic retry.
- [ ] Source clear or close preserves established children. Cleared, detached, spent-empty and missing-session cases follow existing rules. Reservation, capture, retained capacity, restart, reload, crash and lost-ack proofs preserve committed data with zero residue.
- [ ] Independent mocked and SQLite cases, Rust Anything live and historical proofs including T51 denial and strict Git, native arm64 package, ordinary walkthrough and all blocking gates pass.
- [ ] Both comparisons retain 19 matches, one deferred Browser gap and zero regressions. Electron, prior fixtures, contracts, capabilities, hardening and baseline unchanged.
- [ ] Independent technical PASS and separate named human security approval recorded for the measured T52 scope. Browser and Claude in Chrome remain deferred. Production Tauri remains **NO-GO**.
