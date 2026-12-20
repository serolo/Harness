# Plan — Tauri 30 offline forked conversation execution and session isolation

## Ticket / Feature

Let a developer fork a completed synthetic conversation in the real Harness renderer, send the first child message once, then independently send, interrupt and explicitly resume replies in the parent and child. Keep the supervised Node sidecar responsible for SQLite and scripted execution. Use Rust Anything offline to compare deterministic decisions against TypeScript.

**Tauri 30 is complete for disposable profiles on native macOS arm64 only. Production Tauri remains NO-GO.** See the [implementation report](../reports/tauri-30-offline-forked-conversation-execution-and-session-isolation-implementation-report.md#human-security-review-and-closure). Electron remains the live application. This plan grants no production access.

### Developer workflow and scope

1. Run `npm run tauri:dev -- --fixture-chat-fork-stream` alone. Select **Development → Delivery** and click **Fork** on the last completed reply. Confirm that **Forked chat** opens empty. Its inherited synthetic harness and model are locked for the first request. Opening the tab never sends a message.
2. Enter a short test prompt and press **Send**. Switch to Delivery while the child streams and send a different message. Stop only the child. Check that Delivery finishes, the original source remains unchanged and neither transcript contains the other tab’s new text.
3. In the child, type a draft, select **Resume**, then send a second ordinary message. Confirm that Resume preserved the draft and that the child has an independent session. Refresh after an uncertain result. Quitting discards the profile.

Bound the new mode to one parent and **at most one child per disposable launch**. Use the Tauri 27 completed, non-plan Delivery seed with inert Codex metadata. Research and Empty remain read-only isolation checks in this mode, including normal startup reconciliation and Empty’s default tab bootstrap. The child can be created only while the original eligible Delivery turn is latest and the workspace has no live jobs. Once created, its durable seed survives later parent activity. A new launch resets the fixture. Exercise the synthetic Claude Code tuple with a null model in offline tests. No nested fork, extra tab edits, clearing, real provider, credential, network grant, attachment, tool, terminal, script supplied by the user, imported or live profile, schema change, signing, publishing or production root `src-tauri`.

Reuse `chat:contexts:list`, `chat:history`, `chat:contexts:fork`, `turn:start`, `turn:interruptContext`, `turn:forceInterruptContext` and the existing private feed for `workspace:status`. Preserve the viewer’s base reads. No new public command, stream, event or native permission. All earlier launch modes keep their exact behavior.

### One-shot execution contract

The durable fork seed is the pending child’s initial session, harness and model together with `forkSession: true`. Its only purpose is to start one branch. Store its original session only in the parent conversation and the pending seed. Never expose it as the child’s started session, save it in a child turn, copy parent messages to the child or recover from parent history.

| Transition | Authoritative outcome |
| --- | --- |
| Fork | Validate the exact latest eligible parent by workspace, context and source turn. In one guarded transaction append one empty child with a fresh ID and the persisted seed. Leave all existing rows and events intact. |
| First Send, before commit A | Reserve the child synchronously. Verify owner, snapshot, exact pending state, limits, input and cancellation before the claim. Rejection or rollback leaves the seed intact and creates no turn. |
| Commit A, claim | Call `new ChatContextsRepo(tx).claimForkSeed(childId, workspaceId)` once. Verify the returned row and clear `fork_session` and all three `initial_*` values through the repository. Commit independently before any synthetic execution. No prompt, turn or working status is written here. |
| After A, before commit B | A failure or crash leaves a consumed empty tab. Discard the in-memory claim. Show the saved state after Refresh. Only a fresh, explicit ordinary Send can start a new conversation here. Never re-arm, replay or silently downgrade a stale first Send. |
| Commit B, admission | Revalidate the reservation and consumed child. Atomically append one new streaming turn with inherited harness and nullable model, a null session, one visible user message and the appropriate workspace status. A launch failure after admission settles as a bounded error. Startup reconciles orphaned streaming turns to interrupted. |
| Child session | The scripted executor accepts the winning claim only for this start. Persist a distinct, allowlisted synthetic ID bound to the child context before publishing it. A missing ID or source echo leaves null in storage and an empty started ID. Reject foreign IDs. No parent fallback. |
| Later Send or Resume | Use only the latest committed turn in that context. Continue the validated session or use explicit null and the bounded text recovery helper over that tab alone. Never consult the consumed seed. Resume requires a latest eligible interruption. A newer completed or error turn blocks Resume. |

Keep the same reservation across A and B. Each commit independently verifies the checkout and expected snapshot. Never roll A back because B failed. The conditional SQLite update decides the winner, independent of any UI flag. A parent advancing **before** fork creation invalidates the chosen source. A parent advancing **after** creation cannot change the child’s locked seed.

## Affected Files

### Read before implementing

- [Migration architecture](tauri-migration-plan.md#architecture-direction), [route backlog](../docs/tauri-route-parity.md#remaining-development-work) and the security closures for [Tauri 25](../reports/tauri-25-offline-chat-history-and-conversation-tabs-implementation-report.md#human-security-review-and-closure), [26](../reports/tauri-26-offline-conversation-tab-management-implementation-report.md#human-security-review-and-closure), [27](../reports/tauri-27-offline-conversation-forking-and-history-clearing-implementation-report.md#human-security-review-and-closure), [28](../reports/tauri-28-offline-message-streaming-and-cancellation-implementation-report.md#human-security-review-and-closure) and [29](../reports/tauri-29-offline-conversation-resume-and-session-recovery-implementation-report.md#human-security-review-and-closure).
- Root `AGENTS.md`, `.claude/rules/{security,architecture,conventions}.md`, `src/main/ipc/CLAUDE.md:12–35`, `src/main/harness/AGENTS.md:20–22`, `src/renderer/app/AGENTS.md:3–6` and the development-shell and chat agreements below. Use the checked-in rule paths.
- Electron references in `src/main/ipc/register.ts:1766–1838,1884–1964,2846–2871`, `src/main/db/repos/chatContexts.ts:76–96,155–189`, `src/main/harness/supervisor.ts:346–358,712–723,935–946`, `src/main/harness/turns.ts:74–104,193–194` and `src/main/db/repos/turns.ts:85–123,182`. Keep these production paths unchanged.
- Frozen `src/shared/ipc.ts:806–809,840–843,926–930,1209,1270–1310`, `src/preload/index.ts:79–89,119–201` and `src/renderer/features/chat/useChat.ts:128–205` for explicit null, stream order and typed errors. Preserve the existing Electron preload and isolation.
- `src/main/tauri/devShellChatSeed.ts:14–77`, `devShellChatActionStore.ts:136–177`, `devShellWorkspace.ts:651–674`, `spikes/tauri-dev-shell/src-tauri/src/chat.rs:43–108`, `chat_actions.rs:10–28,68–138`, `chat_edit.rs:317–376`, `chat_resume.rs:65–124` and `protocol.rs:9–13,69–84`. The old validators assume fixed tab counts or fixed histories.
- Preserve the pinned Tauri 25–29 references, including `chatHistoryProjection.ts`, `chatTabSelection.ts`, `devShellChatActions.ts`, `devShellChatStreamState.ts`, `fixtureChatStreamReducer.ts`, `src/shared/sessionRecovery.ts` and `devShellChatResume.ts`. Use the existing exports. Do not change earlier recordings or weaken their checks.

### Modify

- `scripts/tauri-dev-shell.mjs:126–209,568–630,794–813,1090–1219,1696–1729,1983–2163,2267–2295,2492–2538,2679–2717,2796–2888` and `scripts/tauri-dev-shell.test.ts:85–232` for the new flag, seeding, marker, smoke, cleanup and admission matrix. Register evidence commands and tests in `package.json:58–67`, `vitest.config.ts:51–60` and a target directory exclusion in `.prettierignore:13–17`.
- Under `src/main/tauri/`, extend `devShellSidecar.ts:475–565,927–955,1103–1114,1323–1389,1591–1638` and `devShellSidecar.test.ts:362–445`. Update `devShellChat.ts:485–553,679–704`, `devShellChatStream.ts:50–102,143–215,235–394,400–491` and `devShellChatStreamStore.ts:45–110,131–247`.
- Under `spikes/tauri-dev-shell/src-tauri/src/`, change `lib.rs:1–12,640–723`, `broker.rs:102–118,146–166,203–257,311–345,750–767,1340–1476`, `supervisor.rs:499–565,610–864,2277–2285,2437–2448` and `chat_stream.rs:38–185,200–294`. Keep validation for earlier modes independent.
- `spikes/tauri-dev-shell/src/transport.ts:165–211,244–262,365–392,544–595,696–722,863–898,1035`, `transport.test.ts:145–220`, `src/renderer/ipc/transport.ts:15–50`, `index.ts:79–117` and `index.test.ts:49–65` for discovery, a private typed start path and rejection tests.
- Under `src/renderer/features/chat/`, extend `ChatPanel.tsx:569–615,1124–1147,1396–1425,1521–1546,1927–2005` and `useFixtureChatStream.ts:76–130,139–210,240–268`. Reuse `Transcript.tsx:1463–1471,1525–1536` and `FixtureChatComposer.tsx:23–107` unchanged.
- Update `spikes/tauri-dev-shell/{README.md,AGENTS.md}`, `src/renderer/features/chat/AGENTS.md`, `docs/tauri-route-parity.md:25–53` and the fork scope in `scripts/tauri-route-inventory.mjs:26–32` and `scripts/tauri-route-inventory.test.ts:38–41`. Regenerate `reports/tauri-route-inventory.md` without changing totals.

### Create

- `src/main/tauri/devShellChatForkStream.ts` for pure decisions, `devShellChatForkStore.ts` for bounded storage checks and `devShellChatForkStream.test.ts` for SQLite and race coverage.
- `src/renderer/features/chat/fixtureChatForkStream.ts` and `ChatPanel.fixtureForkStream.test.tsx` for UI decisions and independent interaction tests.
- `spikes/tauri-dev-shell/src-tauri/src/chat_fork_stream.rs` with unit tests and `chat_fork_stream_smoke.js` for the fixed WebView driver.
- `spikes/tauri-dev-shell/chat-fork-stream-rs/` with the locked verification crate, adapters, fixtures and held-out samples. Add `scripts/tauri-dev-shell-chat-fork-stream-{parity,smoke}.mjs`, matching `.test.ts` files and `scripts/tauri-dev-shell-chat-fork-stream-probe.cjs`.
- `reports/tauri-30-offline-forked-conversation-execution-and-session-isolation-implementation-report.md` for results, limitations, rollback and review.

## Ordered Tasks

### Task 1 — Freeze the baseline and write independent failure cases

- Planning HEAD was `23e683189b4e7517b0878961e263195803890341` with uncommitted migration work. Record implementation HEAD, branch, dirty and untracked files, hashes of all touched files, frozen references, capabilities, permissions, CSP, staging and tool versions. Preserve existing Tauri 25–29 work in the checkout. Check the five closures above, current route inventory, native arm64 host, offline tools and staged Node prerequisites. Record gaps before claiming any proof.
- Have the test author specify expected rows, changed columns, events and ordered adapter invocations before implementation. Mirror `src/main/db/repos/chatContexts.test.ts:208–250`, `src/main/ipc/register.tasks.test.ts:386–592`, `src/main/harness/supervisor.test.ts:1441–1510` and `src/renderer/features/chat/ChatPanel.test.tsx:4747–4958`. First demonstrate failures for a missing fork grant, a duplicated first Send, stale pending UI, parent echo and child recovery polluted with parent text. Include both provider tuples, two contenders, a null claim and failures before and after the claim. Expected outcomes must be independent of the helpers under test.
- Agree the private wire format before splitting work. Preserve the frozen fork argument `{ workspaceId, turnId }`. Carry a private `forkStream` sibling of the existing `turn:start` argument with exactly `intent` and `expectedLatestTurnId`. Use `first` only for a pending empty child with null latest ID, `send` for a consumed empty child with null latest ID or an exact latest saved turn, and `resume` for the exact latest interrupted turn with `RESUME_PROMPT`. Bind each to a fresh read grant in Rust and recheck the state in Node. Reject omitted fields, generic starts, stale first requests after A, old `resumeSourceTurnId` envelopes, mismatches and unknown intents. Never infer Resume just from matching text.
- Keep the exact five argument fields from `src/main/tauri/devShellChatStream.ts:65–102`. Require explicit `workspaceId`, `contextId`, `prompt`, empty `attachments` and `sessionId`. The latter is null on first Send and when no session exists, otherwise an equality check against the latest validated same-tab ID. Reject renderer-supplied seed, provider, model, flags, mode, display prompt and recovery text. Use typed bounded errors throughout.
- **Validate** the unchanged references first. Save the new failing cases separately.

```sh
node scripts/tauri-route-inventory.mjs --check
node scripts/vitest-electron.mjs run src/main/db/repos/chatContexts.test.ts src/main/ipc/register.tasks.test.ts src/main/harness/supervisor.test.ts src/renderer/features/chat/ChatPanel.test.tsx src/main/tauri/devShellChatActions.test.ts src/main/tauri/devShellChatStream.test.ts src/main/tauri/devShellChatResume.test.ts
```

### Task 2 — Admit one isolated launch mode

- Follow `scripts/tauri-dev-shell.mjs:126–209,568–630,794–813,1090–1219` and `src/main/tauri/devShellSidecar.ts:475–565,927–955`. Accept the new flag once and alone. Derive only the base viewer, stream and new fork-stream state internally. Pin a launcher-owned mode marker and validate the exact combination independently in Rust and Node at every boot. Expose private `__harness:fixtureChatForkStreamEnabled` discovery. Keep edit, actions, clear, Tauri 29 resume mode and all unrelated mutations off. Reject mixed flags, inherited overrides, imported profiles, marker substitution, links, unexpected files, mismatched roots and stale generations before access.
- Use `seedChatProfile` in `src/main/tauri/devShellChatSeed.ts:14–77` with the four private roots, `'codex'` and `false`. The provider argument selects fixture data only. Delivery at index 1 must be completed with a nonblank reply, `fixture-only-codex`, `codex`, `fixture-model` and no plan mode. Reconcile Research at index 2 once on startup. Tauri 29’s interrupted plan seed cannot exercise eligibility.
- Keep the scrubbed environment, offline dependency allowlist, supervised process groups, private temporary tree and shutdown hooks in `scripts/tauri-dev-shell.mjs:1696–1729,2267–2282,2492–2538,2717,2796–2888`. Fault selectors are fixed, smoke-only, launcher-controlled and first-generation-only. No WebView fault switch, renderer-selected path, adapter import, outbound connection or credential lookup. Test denial in default and every older fixture, including a direct sidecar call.
- **Validate** with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts src/main/tauri/devShellChatSeed.test.ts src/main/tauri/devShellSidecar.test.ts`.

### Task 3 — Commit the seed once and run isolated synthetic jobs in Node

- Add a narrow fork dispatch before the read-only stream branch in `src/main/tauri/devShellChat.ts:485–553,679–704` and the matching sidecar route checks. Reuse the checkout and transaction guard in `devShellWorkspace.ts:651–674`. Respect its transaction ownership. Never nest transactions or await a scripted delay while holding SQLite. Use a dedicated snapshot validator alongside `devShellChatStreamStore.ts:131–247`. Its existing total-tab and null-metadata assumptions cannot cover this mode.
- Validate raw rows before and after startup reconciliation, reads and writes. Accept exactly the two original primary tabs, optionally one appended child, and at most one default Empty tab. Check IDs, order, workspace, immutable seed turns and events, contiguous appended indices, ownership, timestamps, legal statuses, event prefixes and metadata. Reject partial seed triples, a seed with child turns, duplicate or swapped identities, changed source, unknown rows and out-of-scope sessions. A nullable model is valid for the approved Claude Code tuple. Recognize a consumed empty child from the cleared row alone. Never reconstruct its seed. Call `TurnsRepo.reconcileInterruptedChats()` once before ready, repair affected working status through the fixture status manager and never start a job at boot.
- Reuse `decideChatAction` in `devShellChatActions.ts:40–96` and the create path in `devShellChatActionStore.ts:136–177` on the guarded snapshot. Require the latest visible, completed, non-reverted manual Delivery source with the exact fixture tuple and final assistant text. Serialize duplicate fork requests, reject missing, stale, plan, task and sibling sources. No replay on lost acknowledgement. Compare appended child and untouched rows before commit. Keep the original three-turn checks confined to the original prefix.
- Reserve one stream per context synchronously before the first await, at most two jobs total. Serialize short writes while allowing either tab to progress. Preflight room for both jobs, including the gap between A and B, final events and serialized framing. Retain 1,024 UTF-8 prompt bytes, 4,096-byte event cap, 32 turns, 128 events, 64 KiB history and the existing transport limits. Reject control characters, malformed Unicode, exhausted capacity, reused stream IDs, duplicate starts and stale or detached owners before A.
- Implement the transition table above. Mirror `src/main/db/repos/chatContexts.ts:155–189` and `src/main/ipc/register.ts:1884–1964`. A null or mismatched claim fails closed. Only the returned row supplies the ephemeral first adapter input, including the source session and fork flag. Drop it on every exit. A stop before A rolls back. A stop after A can leave a consumed empty child. A stop after B settles the admitted turn once. Test the real repository with competing claims and transaction rollback separately from the job reservation.
- Follow `src/main/harness/supervisor.ts:346–358,712–723,935–946` and `src/main/db/repos/turns.ts:182`. In commit C call `TurnsRepo.setSessionId` only for a valid new child ID, e.g. `fixture-child-<child UUID>`, then publish `started`. Never persist an echoed parent ID even transiently. Test a missing or echoed ID, a foreign ID, an adapter throw and a later valid session. Use an in-memory test observer for actual adapter inputs and call counts. Keep all sensitive payloads out of diagnostics.
- For later turns, implement a separate pure selector for valid default-mode parent and child metadata. Derive the tuple from the latest committed same-tab turn, including inherited metadata with a null session. After A without B there is no inherited tuple left. Use the ordinary empty fixture defaults. Never search backwards for an ID. For missing sessions filter by workspace and context **before** `projectResumeHistory` and `prepareSessionRecoveryPrompt`. Keep the 24,000 UTF-16 unit text window, role coalescing and JSON escaping. Store and display only the visible prompt. Resume requires a saved user message and no live owner in that tab. Leave Tauri 29’s two-tuple selector unchanged.
- Mirror `devShellChatStream.ts:235–394,400–491` for bounded scripted replies, timeout, Stop, Force, detach and shutdown. Commit each delta before delivery, one terminal status before the terminal frame, then end. Recheck cancellation at write boundaries. Keep workspace status working while either job remains. Prove the sibling’s transcript, session and job survive independent settlement. On an unknown commit outcome stop and reread storage. Never retry a write blindly.
- **Validate** using mock schedules and real migrated disposable SQLite databases with `node scripts/vitest-electron.mjs run src/main/tauri/devShellChatForkStream.test.ts src/main/tauri/devShellChat.test.ts src/main/tauri/devShellChatActions.test.ts src/main/tauri/devShellChatStream.test.ts src/main/tauri/devShellChatResume.test.ts src/main/db/repos/chatContexts.test.ts`.

### Task 4 — Bind native and renderer transport to fresh tab snapshots

- In `spikes/tauri-dev-shell/src-tauri/src/chat_fork_stream.rs` validate the exact dynamic membership, original prefix, child transitions, latest-turn metadata and allowed scripted frames. Mirror `chat.rs:43–108` and `chat_stream.rs:45–185,200–294`. Do not map every nonzero tab to Delivery or admit an arbitrary third ID. Validate the actual context, IDs, default mode, allowed session or empty ID, reply order and terminal outcome. Reject cross-tab frames, reordered replies and reused IDs.
- At `broker.rs:203–257` capture the main WebView feed, sidecar generation and per-tab read revisions **before** asynchronous dispatch, following `chat_edit.rs:317–376`. Require a validated list followed by matching history. Pin fork eligibility to the source and first Send to the pending child. Invalidate affected grants on accepted mutation before forwarding. Fence both late lists and late histories, including requests spanning a claim or settlement. Preserve independent sibling grants. After lost acknowledgement, reload or replacement require a fresh pair. Never queue automatic replay. Test stale selectors even when the latest child turn ID is null on both sides of A.
- Follow `supervisor.rs:704–864` lock order and bind each stream to its owner before waiting. Reject stale Stop and Force across feed or generation changes, and capture the targeted stream before an asynchronous wait. Attached consumers settle exactly once. Detach clears delivery and cancels owned work. On crash retire old grants, streams and waiters before allowing fresh reads. Preserve deterministic shutdown with two active jobs.
- Add private typed discovery and start methods in `src/renderer/ipc/transport.ts:15–50` and `index.ts:79–117`. Narrow inputs, outputs and errors in `spikes/tauri-dev-shell/src/transport.ts:165–211,365–392,544–595,696–722,863–898`. Reject extra keys, accessors, bad prototypes, omitted nulls and unavailable combinations. No generic invoke, preload fallback, renderer Node globals or raw Tauri API.
- **Validate** with the following commands.

```sh
node scripts/vitest-electron.mjs run src/renderer/ipc/index.test.ts spikes/tauri-dev-shell/src/transport.test.ts
npm run tauri:dev:typecheck
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
```

### Task 5 — Expose Fork, Send, Stop and Resume in the existing chat UI

- Gate on verified viewer, stream and fork-stream discovery. Follow `src/renderer/features/chat/ChatPanel.tsx:569–615,1124–1147,1396–1425,1521–1546,1927–2005,2128–2186`. Reuse the existing transcript Fork action, composer and literal offline output. Hide unsupported controls. Show Fork only for the eligible completed source. Disable it during a job or pending mutation. Confirm the returned child ID against fresh list and history before selection. Opening, switching or refreshing a tab must never send.
- Keep per-context drafts, immutable send snapshots and in-flight guards in `useFixtureChatStream.ts:76–130,139–210,240–268`. Validate the session and mode against the tab before adapting to the existing stream reducer. Distinguish pending, consumed-empty, running, interrupted and settled UI from confirmed data. Clear only the admitted Send’s matching draft. Show Resume outside the form for the latest eligible interrupted turn. Preserve the typed draft and disable duplicate actions immediately. A missing session still permits explicit text recovery.
- After settlement refresh list **and** history. Merge committed results without resetting the other tab’s live stream. The existing edit retry resets all jobs, so avoid it during sibling activity. Discard stale responses after selection changes, workspace changes, detach and reload. On lost acknowledgement block writes until refresh, including when no turn was saved. Never restore a pending badge from a stale cache.
- **Validate** double-click, keyboard, tab switch, independent Stop/Force, stale responses in both orders, lost replies, reload, fallback, literal hostile text and unaffected Electron interactions.

```sh
node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel.fixtureForkStream.test.tsx src/renderer/features/chat/ChatPanel.fixtureActions.test.tsx src/renderer/features/chat/ChatPanel.fixtureStream.test.tsx src/renderer/features/chat/ChatPanel.fixtureResume.test.tsx src/renderer/features/chat/ChatPanel.fixtureEdit.test.tsx src/renderer/features/chat/ChatPanel.test.tsx src/renderer/app/AppLayout.test.tsx
```

### Task 6 — Compare real TypeScript decisions with Rust Anything offline

- Follow `scripts/tauri-dev-shell-chat-resume-parity.mjs:34–104,106–228,238–356` in private scratch with the validated local Rust Anything 6.1.0 executable, verified staged Node 22.12.0 arm64 distribution, offline Cargo cache, scrubbed environment and fixed argv. Missing prerequisites leave parity pending. Keep this crate and its N-API bridge out of the application, staged dependencies and runtime.
- **Record before porting.** Bundle an adapter importing the actual development-shell exports from Tasks 3 and 5, `decideChatAction`, `projectResumeHistory` and `prepareSessionRecoveryPrompt`. Use Rust Anything `bridge` and `record`, freeze synthetic JSONL inputs, recordings and provenance, and pin the tool, source, adapter, metadata and lockfile hashes. Verify the adapter executes the same selectors used by the runtime. Do not write a second TypeScript oracle or port SQL into Rust.
- Compare eligible source and denial reasons, pending versus consumed decisions, winning and losing claim results, first adapter tuple, subsequent session and Resume selection, model nullability and exact same-tab recovery text. Include before/after snapshots from real migrated SQLite tests, altered parent history, newer null overriding older valid ID, foreign selectors, stale child, source echo, mixed contexts, interrupted and error outcomes, malicious text, escapes and UTF-16 truncation boundaries. Preserve JavaScript code units losslessly. Use the SQLite races and crash probes to establish atomicity.
- Port the pure operations to the locked verification crate. Require exact `diff` and `gate --held-out-seed 30` results, nonzero fresh and perturbed coverage, independent unseen cases, no missing cases, exceptions masked as success, known differences or ignored fields. In separate scratch builds deliberately permit a second claim, select the parent ID and leak parent transcript text. Each fault must fail against unchanged recordings. Restore and rerun cleanly. Report counts and hashes only.
- **Validate** serially after default staging.

```sh
node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-chat-fork-stream-parity.test.ts
npm run tauri:dev:stage
npm run tauri:dev:chat:fork-stream:parity
cargo test --locked --manifest-path spikes/tauri-dev-shell/chat-fork-stream-rs/Cargo.toml
```

### Task 7 — Demonstrate packaged WebView behavior and inspect durable outcomes

- Mirror `spikes/tauri-dev-shell/src-tauri/src/lib.rs:640–723`, `broker.rs:1340–1476`, `chat_resume_smoke.js:1–185` and `scripts/tauri-dev-shell-chat-resume-{probe.cjs,smoke.mjs}`. Verify native macOS arm64 execution of the packaged disposable app, staged Node and SQLite binding. Drive real WebView controls using a fixed smoke driver with bounded deadlines. Reject a browser substitute, simulated restart or renderer-only success marker as proof.
- Exercise the workflow above, parent progress while the seed is pending, Stop and Force on either sibling, explicit Resume, ordinary follow-up, missing and echoed session, rejected stale source and first requests, duplicate sends, adapter failure and actual renderer reload both idle and during a stream. Include a restart with **both** jobs live. Require fresh membership after reload, no automatic execution, no duplicate visible deltas and no cross-tab transcript, event or session leakage.
- Use one fresh profile per fault and one supervised replacement per crash. At a fixed barrier terminate the first sidecar, wait for its exit and verify a different ready generation against the same profile. Use durable checkpoints before any recovery clicks and again after the specified action. Compare an independent Node probe of a consistent private SQLite copy with expected UI, persisted rows, attempt counters and event order. Preserve WAL contents using a consistent backup or quiescent copy. Never open a second writer on the active database. Check source and untouched rows byte-for-byte or by canonical row digests. Use an external smoke observer for invocation counts so a process crash cannot erase the evidence.

| Crash barrier | Required state after restart | Deliberate next action |
| --- | --- | --- |
| Before fork commit | No child, no changed source | Fork once |
| After fork commit before response | Exactly one pending child, no child turn | Find by ID after refresh, reject duplicate fork |
| Before A with claim transaction open | Pending seed intact, no attempt, no child turn | Refresh and first Send claims once |
| Immediately after A before B | All seed fields cleared, no attempt, no child turn, no Resume | Reject old first Send, fresh ordinary Send without parent metadata |
| After B before C | One interrupted child with inherited metadata, one user event, null session | Explicit Resume uses only saved child text |
| After C before started delivery | One interrupted child with distinct durable ID | Explicit Resume uses that ID |
| After a delta commit before delivery | Only the saved prefix survives once | Explicit Resume creates one new turn |
| After completion commit before terminal delivery | One completed reply with no active owner | Resume denied, ordinary follow-up allowed |

- Assert zero or one fork-bearing adapter attempt per child across generations, no attempt on startup, no replay after acknowledgement loss, and one final status per admitted turn. Check normal quit, setup failure, SIGINT, timeout, crash and close with two live jobs. Bound all waits, reap observed process groups, close feeds, timers, descriptors and locks, delete the owned profile and scratch, and restore default staging on every exit. Fail on residue or surviving descendants. Emit only allowlisted aggregate results, hashes and failure categories. Never log prompts, transcript, seed values, session IDs, absolute profile paths or environment.
- Split `chat:contexts:fork` from the clear-only scope in `scripts/tauri-route-inventory.mjs:26–32` and update the expectations at `scripts/tauri-route-inventory.test.ts:38–41`. Preserve earlier support and totals. Document launch, interrupt versus Resume, the consumed-empty case, exclusions and cleanup in the listed agreements, README and route backlog. Include the exact validation results, baseline, fault matrix, redacted evidence, open issues and review records in the implementation report.
- **Rollback** by omitting the flag, stopping the owned processes, removing only launcher-owned temporary data and restaging default resources. A code rollback removes only Tauri 30 changes. There is no migration, user database restore or production switch.
- **Validate** by running these checks and manually completing the developer workflow with `npm run tauri:dev -- --fixture-chat-fork-stream`. Quit before changing stages.

```sh
node scripts/tauri-route-inventory.mjs --write
node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-chat-fork-stream-smoke.test.ts scripts/tauri-route-inventory.test.ts
node scripts/tauri-route-inventory.mjs --check
npm run tauri:dev:chat:fork-stream:smoke
```

## Execution Strategy

- **Task shape** — High complexity across renderer IPC, the Rust supervisor, Node execution, SQLite ownership and packaging. Changes to input validation, process lifecycle and storage require heightened scrutiny.
- **Pattern** — Parallelize independent modules after Task 1, then use evaluator-optimizer review with separate code quality and completion verdicts. Concurrent claims and lost acknowledgements need evidence independent of the implementation.
- **Agents and ownership** — The lead owns the contract, launcher, configuration, TypeScript transport, packaged runner, probe, inventory and docs. A Node coder owns the runtime under `src/main/tauri`. A Rust coder owns shell Rust files, native unit tests and the WebView driver. A renderer coder owns the chat feature. A parity coder owns only the verification crate and parity runner. Independent test authors own the TypeScript test files for their assigned modules. A separate code-review agent and verifier are mandatory.
- **Orchestration** — Prefer a team when `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` and TeamCreate is available, otherwise use parallel subagents in bounded waves. Assign one writer per file. Split Tasks 2–5 by the ownership above, integrate transport and runtime before native proof, then record Task 6 after selectors stabilize. Serialize staging, Cargo mutations and native launches. Rerun affected tests after each correction.
- **Closure** — Have the independent verifier repeat the parity and packaged crash matrix, inspect SQLite and cleanup evidence, check frozen surfaces and run the gates against the exact reviewed checkout. Resolve both reviewers’ findings. Obtain **separate named human security approval** for this phase’s disposable boundary and record reviewer, date, revision or manifest and scope. Earlier approvals do not carry forward. Leave the phase open if any evidence or approval is missing.

## Execution Bounds

- **Work budget** — 30 minutes or 40 tool calls per pass, whichever comes first.
- **Progress watchdog** — Stop after 10 minutes without a verified finding or completed section.
- **Blocked-stop condition** — Stop after two failed attempts at the same required dependency. Record the precise blocker, last verified state, cleanup, pending checks and smallest next action. A skipped proof remains pending.

## Validation Gate

Run all task-specific tests and the following commands from the repository root on native macOS arm64. Use the offline prerequisites and exclusive staging. Restore default resources in cleanup even after failure.

```sh
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
node scripts/tauri-route-inventory.mjs --check
cargo fmt --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --check
cargo clippy --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
cargo fmt --manifest-path spikes/tauri-dev-shell/chat-stream-rs/Cargo.toml --check
cargo test --locked --manifest-path spikes/tauri-dev-shell/chat-stream-rs/Cargo.toml
cargo fmt --manifest-path spikes/tauri-dev-shell/chat-resume-rs/Cargo.toml --check
cargo test --locked --manifest-path spikes/tauri-dev-shell/chat-resume-rs/Cargo.toml
cargo fmt --manifest-path spikes/tauri-dev-shell/chat-fork-stream-rs/Cargo.toml --check
cargo test --locked --manifest-path spikes/tauri-dev-shell/chat-fork-stream-rs/Cargo.toml
npm run tauri:dev:stage
npm run tauri:dev:chat:parity
npm run tauri:dev:chat:edit:parity
npm run tauri:dev:chat:actions:parity
npm run tauri:dev:chat:stream:parity
npm run tauri:dev:chat:resume:parity
npm run tauri:dev:chat:fork-stream:parity
npm run tauri:dev:chat:fork-stream:smoke
npm run tauri:dev:chat:resume:smoke
npm run tauri:dev:chat:stream:smoke
npm run tauri:dev:chat:actions:smoke
npm run tauri:dev:chat:edit:smoke
npm run tauri:dev:chat:smoke
npm run tauri:dev:knowledge:smoke -- --approval
npm run tauri:dev:settings:smoke
npm run tauri:dev:smoke
npm run tauri:dev:stage
test -z "$(find spikes/tauri-dev-shell/src-tauri/resources/dev-shell -name '*replay*.node' -print)"
bash ci/harness-gates.sh
git diff --check
git diff --quiet main -- src/shared src/preload scripts/migrate.ts ':(exclude)src/shared/sessionRecovery.ts'
test -z "$(git ls-files --others --exclude-standard -- src/shared src/preload | grep -vx 'src/shared/sessionRecovery.ts' || true)"
test "$(shasum -a 256 src/shared/sessionRecovery.ts | cut -d' ' -f1)" = 75731ddce2dfbdff1eddfc1066d625d52b7d7cffd301271eb140e862e787f7ab
shasum -a 256 spikes/tauri-dev-shell/src-tauri/capabilities/main.json spikes/tauri-dev-shell/src-tauri/tauri.conf.json
test ! -e src-tauri
```

Compare the complete permission directory to Task 1. The main capability SHA-256 is `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2`. Only `allow-dev-shell-invoke`, `allow-dev-shell-stream-start` and `allow-dev-shell-stream-cancel` are admitted. Preserve the CSP and `tauri.conf.json` SHA-256 `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b`. Inspect the full staged resource manifest for verification tools, fixtures, scratch and recordings. Check the unchanged route union of 54 commands, six events, six streams and 183 unavailable routes, with default smoke at 25. Run `/verify`, demonstrate the workflow and record any skipped checks separately.

Compare the working manifest from Task 1, including untracked files and Electron production paths. The explicit hash above pins Tauri 29’s existing `sessionRecovery.ts` outside the main comparison. A new shared or preload change fails the gate. Review the actual inventory diff and inspect the staged bundle for provider code, network clients and test-only dependencies. Keep the completed Tauri 25–29 recordings and gates intact.

## Acceptance Criteria

- [x] The standalone disposable mode opens the existing renderer, creates one eligible child and preserves the original source. All earlier modes pass their existing tests and reject the new authority.
- [x] Independent mocks and migrated SQLite tests demonstrate one winning claim, zero duplicate fork executions and the exact pre-A, post-A, B and C outcomes. No stored child turn or published child session uses the source ID.
- [x] First Send, streaming, Stop, Force, ordinary subsequent Send and explicit Resume work in the actual UI. Parent and child can run simultaneously with independent transcripts, drafts, metadata and correct workspace status.
- [x] Late reads, duplicate submissions, stale generations, foreign selectors and unsupported inputs fail closed. Sessionless recovery uses only bounded same-tab text. Lost responses, reload and restart never auto-send.
- [x] Rust Anything matches the runtime TypeScript decisions, independent unseen cases and held-out checks. Each intentional fault is detected and the restored build passes.
- [x] The native packaged arm64 WebView and independent SQLite probe pass every crash window, shutdown case and zero-residue check. The implementation report distinguishes observed outcomes from pending evidence.
- [x] All Validation Gate checks and `/verify` pass. Frozen contracts, Electron behavior, minimal permissions, CSP, offline restrictions and default staging are unchanged.
- [x] Independent code review, independent verification and separate named human security approval are recorded against the reviewed changes. **Production Tauri remains NO-GO.**
