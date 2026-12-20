# Plan — Tauri 29 offline conversation Resume and session recovery

## Ticket / Feature

Let a developer explicitly resume an interrupted manual conversation in the existing Harness renderer, with either an inert synthetic session or a bounded recovery prompt built from saved text in the same tab. Reuse Tauri 25–28 on native macOS arm64. The supervised Node sidecar owns SQLite and synthetic execution. Rust Anything verifies deterministic parity offline.

**Tauri 29 is complete for disposable profiles only. Production Tauri remains NO-GO.** See the [implementation report](../reports/tauri-29-offline-conversation-resume-and-session-recovery-implementation-report.md). Electron remains authoritative for live work.

### Developer workflow

Launch `npm run tauri:dev -- --fixture-chat-resume` by itself. Open **Development → Research**, type a draft and select **Resume**. The draft stays in the composer. A new visible follow-up and a scripted reply appear below the original interruption. Stop the reply and resume again. Open **Delivery** to exercise the saved-session path. A completed reply removes Resume. No action runs on launch, tab selection, reload, Refresh or restart.

| Fixture case | Starting state | Expected decision |
| --- | --- | --- |
| Research | Keep the earlier completed turn at index 0 and recover the streaming turn at index 2 on startup. Its session is missing. | Use explicit `sessionId: null`. Reconstruct only this tab’s saved user and assistant text. Preserve the original interrupted turn and its partial answer. |
| Delivery | In this mode only, make index 1 interrupted with a fixed synthetic session, harness, model and non-default mode. | Continue with the exact saved fixture tuple. Use the existing follow-up text without transcript expansion. Preserve the tuple through Stop and a second Resume. |
| Empty | Bootstrap the usual empty manual tab on first list. | No Resume until an explicit send has committed a user message and been interrupted. No session fallback to Development. |

- Resume is available only for an idle, currently selected manual tab whose **latest committed turn** is interrupted and contains a nonblank user message. A newer completed, streaming or error turn blocks it. Never search backwards for an eligible turn or an older session. A busy sibling can keep working.
- Retain Tauri 28’s text-only Send, scoped Stop, Force, bounded execution and read-only Refresh. Keep tab editing, clear, fork, fork-seed consumption, attachments, workspace interrupts, tools, PTY, provider processes, credentials, network access, live and imported profiles out of scope. Earlier fixtures, the default shell and Electron keep their behavior.
- Use the existing `turn:start`, `turn:interruptContext`, `turn:forceInterruptContext`, tab/history reads and private status feed. No new public route, native permission or schema. No production root `src-tauri`, signing, publishing or cutover.

### Resume request and trust boundary

1. Capture the clicked source turn ID, workspace and context before any await. Pass the ID as a **private Tauri-only precondition** beside the existing stream argument. Keep it outside `TurnStartArg`. An exact compact argument contains workspace, context, the existing visible `RESUME_PROMPT`, empty attachments and the expected synthetic session ID or explicit null. The private precondition distinguishes Resume from an ordinary Send with identical text. Reject extra fields, explicit null preconditions, unrecognized metadata and preconditions on other routes or modes.
2. Rust checks this selector against the last validated history for the current main window, feed, sidecar generation and manual context. Node checks again against committed rows under the checkout guard before writing. Derive mode, harness, model and session from the source. Renderer values cannot grant authority. Bind cancellation to the **new** stream ID.
3. Build the effective prompt only inside Node. The Electron helper budgets 24,000 UTF-16 code units of serialized transcript. A full UTF-8 request including framing can exceed the 64 KiB wire limit. Keep the expanded prompt in memory only, use it for the synthetic recovery branch, and persist just the visible follow-up once. No renderer-supplied transcript, arbitrary `displayPrompt`, prompt parsing as authorization, or raised frame limits.
4. Preserve all frozen contracts and existing shared files. Add one pure shared helper module so Electron and the sidecar use the same recovery algorithm without importing renderer code into Node. Keep the existing renderer exports and call signatures intact. Keep Rust Anything, its native addon, recordings and test fixtures outside runtime resources.

## Affected Files

### Read before implementing

- [Migration architecture](tauri-migration-plan.md#architecture-direction), [workflow order](../docs/tauri-route-parity.md#remaining-development-work) and completed [Tauri 25](../reports/tauri-25-offline-chat-history-and-conversation-tabs-implementation-report.md#human-security-review-and-closure), [26](../reports/tauri-26-offline-conversation-tab-management-implementation-report.md#human-security-review-and-closure), [27](../reports/tauri-27-offline-conversation-forking-and-history-clearing-implementation-report.md#human-security-review-and-closure) and [28](../reports/tauri-28-offline-message-streaming-and-cancellation-implementation-report.md#human-security-review-and-closure) evidence.
- Root `AGENTS.md`, `.claude/rules/{security,architecture,conventions}.md`, `src/main/ipc/CLAUDE.md:12–34`, `src/main/harness/AGENTS.md:20–22`, `src/renderer/app/AGENTS.md:3–6` and both fixture agreements listed below.
- `src/shared/ipc.ts:806–809,840–843,1209,1270–1310`, `src/main/ipc/register.ts:1702–1726,1772–1836,1891–1978,2737–2767`, `src/preload/index.ts:119–201` and `src/renderer/features/chat/useChat.ts:135–205`. Omission can activate workspace-wide fallback. Preserve explicit null, visible message handling and the typed error boundary.
- `src/renderer/features/chat/ChatPanel.test.tsx:388–550`, `sessionRecovery.test.ts:21–110`, `chatHistoryProjection.ts:6–47`, `fixtureChatStreamReducer.ts:18–51` and `ChatPanel.fixtureStream.test.tsx:148–255`. Tauri 25 and 28 pin the projection and reducer digests. Keep those files and the Node `devShellChatStreamState.ts` reference unchanged.
- `src/main/tauri/devShellWorkspace.ts:651–674`, `src/main/db/repos/turns.ts:85–123`, `src/main/workspace/status.ts:11–23`, `src/main/tauri/devShellChatStream.test.ts:129–291` and `spikes/tauri-dev-shell/src-tauri/src/protocol.rs:9–13,69–84` for recovery, transactional writes, ownership and limits.
- `scripts/tauri-dev-shell-chat-stream-parity.mjs:34–104,106–183,199–322`, `spikes/tauri-dev-shell/chat-history-rs/encode.ts:1–27` and `chat-stream-rs/{replay.ts,heldOut.mjs,sidecar.mjs,src/port.rs}` for lossless encoding and real database comparisons. `scripts/tauri-dev-shell-stage.mjs:672–680` already resolves `@shared`.

### Modify

- `scripts/tauri-dev-shell.mjs` and `scripts/tauri-dev-shell.test.ts:84–170` for exclusive admission, seeding, proof phases, database inspection and cleanup. Register scripts and tests in `package.json:58–65` and `vitest.config.ts:51–58`. Add only the verification target to `.prettierignore:13–16`.
- Under `src/main/tauri/`, update `devShellChatSeed.ts`, `devShellChat.ts`, `devShellChatStream.ts`, `devShellChatStreamStore.ts` and `devShellSidecar.ts`. Extend seed and bootstrap tests.
- Under `spikes/tauri-dev-shell/src-tauri/src/`, update `lib.rs`, `broker.rs`, `supervisor.rs` and `chat_stream.rs` for isolated grants, the private precondition, history checks and proof dispatch. Update `spikes/tauri-dev-shell/src/transport.ts` and its tests.
- Update `src/renderer/ipc/{transport,index}.ts` and `index.test.ts` for a narrow fixture-only path. Under `src/renderer/features/chat/`, update `sessionRecovery.ts`, `ChatPanel.tsx` and `useFixtureChatStream.ts`. Keep the existing composer form and transcript.
- Update `spikes/tauri-dev-shell/{README.md,AGENTS.md}`, `src/renderer/features/chat/AGENTS.md` and `docs/tauri-route-parity.md:37–48`. The generated inventory should remain unchanged.

### Create

- `src/shared/sessionRecovery.ts` for the pure recovery helper and narrow structural input. No changes to shared IPC maps, models or existing files. Add `src/main/tauri/devShellChatResume.ts` and `devShellChatResume.test.ts` for session policy, scoped history and transactional tests.
- `src/renderer/features/chat/{fixtureChatResume.ts,ChatPanel.fixtureResume.test.tsx}` for UI decisions and tests. `spikes/tauri-dev-shell/src-tauri/src/{chat_resume.rs,chat_resume_smoke.js}` for native validation and the fixed WebView driver.
- `spikes/tauri-dev-shell/chat-resume-rs/` for the locked comparison crate, adapters and synthetic cases. Add `scripts/tauri-dev-shell-chat-resume-{parity,smoke}.mjs`, matching `.test.ts` files and `scripts/tauri-dev-shell-chat-resume-probe.cjs`.
- `reports/tauri-29-offline-conversation-resume-and-session-recovery-implementation-report.md` for evidence, limitations, approvals and rollback.

## Ordered Tasks

### Task 1 — Pin the baseline and write independent regressions

- Record the implementation checkout, local changes and working-file hashes. Planning HEAD was `23e683189b4e7517b0878961e263195803890341` with uncommitted migration work. Preserve it. Record Tauri 25–28 approvals, pinned helper hashes, tool versions, capabilities, CSP, inventory and current Resume denial. Confirm native arm64 and offline prerequisites before claiming runnable proofs.
- Mirror `src/main/ipc/register.tasks.test.ts:432–560`, `ChatPanel.test.tsx:388–550`, `sessionRecovery.test.ts:21–110` and `devShellChatStream.test.ts:129–291`. Before extraction, capture Electron’s eligibility, follow-up arguments, projected text and exact prompt outputs with mocked execution. Include explicit null versus omission, metadata, multi-tab isolation, empty history, blank inputs and interrupted partial replies. Freeze independent expected values and rejected cases without calculating them with the new helpers. Write failing launcher, Node, transport and renderer Resume tests first.
- Validate the baseline with `node scripts/tauri-route-inventory.mjs --check` and `node scripts/vitest-electron.mjs run src/main/ipc/register.tasks.test.ts src/main/db/repos/turns.test.ts src/main/tauri/devShellChatStream.test.ts src/renderer/features/chat/ChatPanel.test.tsx src/renderer/features/chat/sessionRecovery.test.ts src/renderer/features/chat/ChatPanel.fixtureStream.test.tsx`. Record the expected new failures separately.

### Task 2 — Share the recovery algorithm and freeze the private request

- Extract `src/renderer/features/chat/sessionRecovery.ts:1–130` into the new import-safe shared module. Keep the renderer facade, signatures, constants and output byte-for-byte compatible. Use narrow structural event types. No renderer, Electron, Node or DOM dependencies in shared code. Define a pure latest-turn eligibility and session selection function for the two fixture callers. Keep live Electron decisions covered by the pre-extraction cases.
- Mirror `ChatPanel.tsx:148–149,675–698,1398–1432,2071–2099`. Reuse the exact follow-up literal. Use ordered turns from the selected manual context only. Reject tasks, orphans, pending forks, active contexts, empty latest prompts and non-interrupted latest turns. The latest session alone selects continuity. Missing means explicit null, even with an older ID. Reject foreign or malformed session values.
- Match `chatHistoryProjection.ts:6–47` first. Merge adjacent text deltas without a separator in event order, including timestamp ties. Then keep only nonblank `user_message` and `text`, joining adjacent same-role messages with LF. Budget the JSON array with role before content, newest request before partial reply, marked tail via binary search on overflow, then contiguous older messages until the first that cannot fit. Preserve wrapper, blank-history behavior and JS string semantics. Never split the history between tabs or include tool, file or attachment data.
- Freeze the exact private envelope, synthetic metadata, allowed outcomes and crash barriers for Tasks 3–5. Validate with `node scripts/vitest-electron.mjs run src/renderer/features/chat/sessionRecovery.test.ts src/renderer/features/chat/ChatPanel.test.tsx src/main/ipc/register.tasks.test.ts` and `bash ci/harness-gates.sh typecheck`.

### Task 3 — Seed, authorize and execute one follow-up in Node

- Mirror `devShellChatSeed.ts:14–64,132–139`. Use a distinct seed discriminator. The existing optional provider selects actions, so passing a truthy Resume flag in its place would grant the wrong behavior. Retain null initial session fields and false fork flags. Pin Delivery to one inert `codex` label, a synthetic model and session, and `plan` mode. Keep the Research interrupted seed without provider metadata. Allow only the exact new seed and valid committed successors in this mode.
- Follow `devShellSidecar.ts:472–583,894–930,1075–1092,1565–1600,1748–1812` and `devShellChat.ts:495–535,692`. Authenticate launcher grants and recheck path and file identity before opening the copy each generation. Validate the snapshot before and after startup reconciliation. Run `TurnsRepo.reconcileInterruptedChats()` once before ready, reconcile affected working workspaces via the existing status manager and never start a job here. Reject invalid metadata, ownership, event order or partial rows. Test tampering and restart with real migrated synthetic SQLite.
- Follow `devShellChatStream.ts:54–86,129–190,215–290,294–430`, `devShellChatStreamStore.ts:40–101,111–222` and `devShellWorkspace.ts:651–674`. Reserve synchronously per context with at most two jobs overall. Under the guarded transaction reselect the latest source, match the exact ID, workspace, context, status and session, validate capacity and derive the effective request from committed history. Insert one fresh turn and one visible user event atomically. A newer committed row supersedes the source even if the new turn is interrupted immediately. Leave the old row immutable. No automatic retry on ambiguous outcome.
- Feed the derived request into a deterministic synthetic executor. Prove which session or recovered text it received with an in-memory test double. Keep expanded history out of replies, stored prompts, logs, markers, errors and reports. Preserve the existing 1,024-byte Send input, 4,096-byte event and 32-turn, 128-event, 64 KiB workspace bounds. Commit each delta before publishing. Validate permitted reply prefixes on restart. Keep workspace status working through the last owner, then use the existing attention and viewed transitions. Release only the matching reservation on all exits.
- Validate with `node scripts/vitest-electron.mjs run src/main/tauri/devShellChatSeed.test.ts src/main/tauri/devShellChat.test.ts src/main/tauri/devShellChatResume.test.ts src/main/tauri/devShellChatStream.test.ts src/main/tauri/devShellSidecar.test.ts`. Include stale queued clicks after Stop, capacity rejection without writes, altered history, concurrent sibling jobs, Force, cancellation before start and shutdown.

### Task 4 — Enforce the exclusive grant across launcher, Rust and transport

- Mirror `scripts/tauri-dev-shell.mjs:126–200,559–609,1147–1202,1944–2030,2055–2112,2439–2444,2601–2610,2778–2804` and `supervisor.rs:516–662,669–795,1682–1788,2211–2214,2370–2375,2478–2510,2631–2676`. Require base chat, stream and an independently pinned Resume grant together. Reject mixed or repeated flags, inherited grants, public proof controls, imports and replaced markers. Scrub the environment. Pin owner, private roots, identity and generation. Prove network denial before each generation. Keep destructive fault injection restricted to authenticated proof runs.
- Use `src/renderer/ipc/transport.ts:15–45`, `src/renderer/ipc/index.ts:79–94` and `spikes/tauri-dev-shell/src/transport.ts:155–195,352–360,550–566,804–866,969–981`. Add a typed optional fixture entry point that fails closed when absent. Pass `resumeSourceTurnId` beside `arg` only on this private `turn:start` path. Require exactly `workspaceId`, `contextId`, `prompt`, `attachments: []` and `sessionId` inside the Resume argument. Reject unexpected keys, accessors, missing fields, oversized requests and renderer overrides. Never fall back to ordinary Send or live preload. Ordinary Send with the same text stays ordinary.
- Mirror `broker.rs:102–116,140–226,304–312,727–747` and `chat_stream.rs:15–34,36–92,130–152,164–252`. Validate the latest source against authoritative list and history responses for this main window, feed serial and generation. Invalidate it at every accepted start in that context. Fence old in-flight reads and delayed callbacks. Require a fresh validated read after ambiguity. Forward only a checked selector to Node. Retain Tauri 28’s strict null/default validation elsewhere. Check the exact session and mode on started frames and committed histories.
- Preserve nonreusable feed and job IDs. Pin Stop and Force to the matching new stream before any await. Exercise stale same-context source IDs with identical metadata, forged sessions, owner loss, repeated clicks, restart and late cancellation. Each attached stream receives one terminal outcome and one end. Detach and abort follow Tauri 28 cleanup without replay. Shutdown drains owners before `shutdown_ack`.
- Validate with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts src/renderer/ipc/index.test.ts spikes/tauri-dev-shell/src/transport.test.ts`, `npm run tauri:dev:typecheck` and `cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml`.

### Task 5 — Expose Resume in the real fixture chat panel

- Follow `ChatPanel.tsx:569–617,739–804,1948–2004,2071–2099`, `FixtureChatComposer.tsx:23–107` and `useFixtureChatStream.ts:50–90,127–183,194–236`. Use a separate accessible `type="button"` outside the Send form. Gate it on confirmed current history and the Task 2 decision. Snapshot owner, tab, source and epoch synchronously. Keep the fixture isolated from live agent hooks. Disable duplicate actions immediately, preserve Stop and Force, and allow work in a sibling tab.
- Clear a draft on started only for ordinary Send. Never submit, clear or overwrite the draft on Resume, including edits during a reply, Stop, validation failure and in-view refresh. Preserve existing draft lifetime across navigation. No new disk or reload persistence for drafts. Reject a wrong session or mode before adapting a valid started frame to the pinned Tauri 28 reducer. Reconcile from committed history using the new turn ID, visible prompt, metadata and final status. Ignore stale callbacks. After a lost reply use read-only Refresh. Reload, returning to the tab and restart must never replay a send.
- Mirror `ChatPanel.fixtureStream.test.tsx:148–255`. Validate with `node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel.fixtureResume.test.tsx src/renderer/features/chat/ChatPanel.fixtureStream.test.tsx src/renderer/features/chat/ChatPanel.fixtureActions.test.tsx src/renderer/features/chat/ChatPanel.test.tsx src/renderer/features/chat/Composer.test.tsx src/renderer/app/AppLayout.test.tsx`. Assert keyboard behavior, ineligible states, drafts, two successive interruptions, stale responses and no synthetic transcript wrapper appearing in the visible timeline.

### Task 6 — Verify deterministic decisions with Rust Anything

- Follow `scripts/tauri-dev-shell-chat-stream-parity.mjs:34–104,106–183,199–322`. Bridge and record the **actual runtime TypeScript functions** from Tasks 2, 3 and 5 before writing the Rust comparison port. Use pinned Rust Anything 6.1.0 and verified staged Node 22.12.0 in private offline scratch. Pin sources, adapter, tool versions, locks, fixtures, recording and metadata digests. Recheck earlier Tauri 25–28 parity without refreshing their references. No upload or live inputs.
- Independently implement eligibility, latest-session selection, transcript projection and reduction, and exact recovery prompt construction in the isolated crate. Compare rejection decisions, selected source, null versus omission, mode, harness, model, recovered flag, serialized text and visible follow-up. Mirror `chat-history-rs/encode.ts:1–27` for lossless UTF-16. Exercise JSON key order, quotes, backslashes, newlines, JS whitespace including BOM, astral characters and sliced surrogate pairs. Include 23,999, 24,000 and 24,001-unit cases, an oversized newest request, a long partial answer, skipped tools, equal timestamps and stale older sessions. Keep deliberately oversized vectors at the pure helper boundary.
- Run the local build, diff and gate against the frozen recording with seed 29. Require nonempty fresh and perturbed sets, independently authored valid held-out cases and exact agreement with no drift, malformed outputs or skipped failures. Replay both paths and repeated interruptions against actual migrated disposable SQLite. Separately introduce wrong source or session selection and wrong truncation or role ordering in scratch. Both negative controls must fail independently. Restore the clean port and pass again. Destroy scratch. Runtime process safety and persistence require the separate tests below.
- Validate with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-chat-resume-parity.test.ts`, `npm run tauri:dev:stage`, `npm run tauri:dev:chat:resume:parity` and `cargo test --locked --manifest-path spikes/tauri-dev-shell/chat-resume-rs/Cargo.toml`.

### Task 7 — Prove packaged recovery and document rollback

- Mirror `lib.rs:711–720`, `broker.rs:1316–1368,2140–2160`, `chat_stream_smoke.js:1–160` and `scripts/tauri-dev-shell-chat-stream-{smoke.mjs,probe.cjs}`. Demonstrate the developer command, then run the packaged arm64 WebView with the real supervised sidecar and a fixed driver. Use time-bounded first-generation-only barriers. No arbitrary injection, magic prompt, public kill switch or sleep-based assertion.
- Demonstrate a preserved draft, two concurrent tabs, visible partial output, Stop, held graceful stop followed by Force, repeated interruption and explicit Resume, completion, ordinary Send, switching tabs, renderer reload, read-only refresh and shutdown with active jobs. Count dispatches and commits separately. For each of Research and Delivery run all four crash windows below on fresh launches, one supervised restart per launch. Re-register the feed and explicitly refresh. A lost subscription settles once. No replay before or after refresh.

| Kill the sidecar | Authoritative result after restart |
| --- | --- |
| Before the initial transaction commits | No new row or event. The original source remains eligible. |
| After commit before `started` | One new interrupted turn with the visible follow-up only. Only the new source can resume. |
| After a delta commits before delivery | One new interrupted turn with precisely the committed prefix. A fresh click continues from this source. |
| After completion commits before terminal delivery | One completed turn with the full response. No Resume and no overwrite by reconciliation. |

- Probe the disposable database independently after exit against the private checkpointed seed. Account for startup recovery, default tab creation and viewed status. Check source immutability after reconciliation, event order, exact prompt counts, session tuple, untouched siblings and zero streaming rows. Prove network denial every generation, unchanged repository and worktrees, positive shutdown acknowledgment on orderly exit, no surviving processes and zero residue after success, crash and failed setup. Record only counts, fixed categories and digests. Exclude prompts, replies, IDs, paths and credentials from evidence.
- Update the developer instructions, both fixture agreements and route backlog. Record independent reruns, technical review, limitations and named human approval separately. Roll back by quitting, removing the flag and restoring default staging. No schema or live-data rollback is needed.
- Validate with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-chat-resume-smoke.test.ts scripts/tauri-route-inventory.test.ts`, `npm run tauri:dev -- --fixture-chat-resume` and `npm run tauri:dev:chat:resume:smoke`.

## Execution Strategy

- **Task shape** is high-complexity, cross-module work with heightened scrutiny for IPC, process control, disposable filesystem ownership, SQLite writes and packaged resources.
- **Pattern** combines parallel module ownership with evaluator-optimizer review and independent verification. Use a team if `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` and TeamCreate are available at implementation time. Otherwise use parallel subagents in bounded waves.
- **Agents and ownership** — the lead owns Task 2, launcher, IPC transport, Rust shell, configuration, packaged proof, docs and report. One Node coder owns `src/main/tauri/` implementation in Task 3. One renderer coder owns the chat UI in Task 5 after the helper handoff. A parity coder owns the comparison crate and parity runner. An independent test-author owns the new TypeScript tests and expected traces. Assign each existing test file to one writer. A separate code-review agent and verifier are mandatory.
- **Order** — first freeze expectations and the helper and request contracts in Tasks 1–2. Then run Tasks 3–5 in parallel. Prepare parity inputs alongside them, record only after the runtime helpers stabilize, then port and compare. Integrate before Task 7. Serialize Cargo, staging and native runs to avoid shared output races. Independent checks must compare real storage and WebView behavior as well as pure decisions.
- **Closure** requires independent reruns and resolution of blocking findings, followed by separate named human security approval for this exact disposable boundary. Prior approvals do not transfer.

## Execution Bounds

- Budget each pass at 30 minutes or 40 tool calls, whichever comes first. Record completed tasks, exact commands and outstanding evidence at the boundary.
- Stop after 10 minutes without a verified finding or after two failed attempts at the same required dependency. Report the blocker and smallest next step. Keep unavailable native, parity or security checks pending.

## Validation Gate

Run the task tests and then these commands from the repository root on native macOS arm64. Keep staging exclusive and restore default resources on failure as well as success.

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
npm run tauri:dev:stage
npm run tauri:dev:chat:parity
npm run tauri:dev:chat:edit:parity
npm run tauri:dev:chat:actions:parity
npm run tauri:dev:chat:stream:parity
npm run tauri:dev:chat:resume:parity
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
test -f src/shared/sessionRecovery.ts
shasum -a 256 spikes/tauri-dev-shell/src-tauri/capabilities/main.json spikes/tauri-dev-shell/src-tauri/tauri.conf.json
test ! -e src-tauri
```

Compare the complete permission directory to Task 1. The main capability SHA-256 is `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2`. Only `allow-dev-shell-invoke`, `allow-dev-shell-stream-start` and `allow-dev-shell-stream-cancel` are admitted. Preserve the CSP and `tauri.conf.json` SHA-256 `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b`. Inspect the full staged resource manifest for verification tools, fixtures, scratch and recordings. Check the unchanged route union of 54 commands, six events, six streams and 183 unavailable routes, with default smoke at 25. Run `/verify`, demonstrate the workflow and record any skipped checks separately.

## Acceptance Criteria

- [x] Only the exclusive disposable flag grants Resume. No new public channels, capabilities, schema, preload or existing shared file changes. Electron and all earlier fixtures pass their regressions.
- [x] Only the latest eligible manual interruption can resume on a fresh click. The original saved progress and draft survive. A new turn has one visible follow-up. Stale, duplicate, malformed and over-capacity requests add no rows.
- [x] Delivery preserves the exact synthetic session and metadata. Research uses explicit null and bounded same-tab text. Expanded history stays in sidecar memory. Neither path consumes fork state or invokes a provider.
- [x] Sibling streams, repeated interruption, Stop, Force, reload and shutdown preserve ownership. All eight packaged crash cases recover the expected rows with zero automatic sends, duplicate messages or residue.
- [x] Rust Anything matches actual TypeScript and held-out cases. Both negative controls fail and the clean rerun passes. Independent SQLite and native WebView proofs pass.
- [x] Blocking gates, `/verify`, independent verification and technical review pass. The report records the evidence and any limitations.
- [x] Sebastian Romero approved the [Tauri 29 security boundary](../reports/tauri-29-offline-conversation-resume-and-session-recovery-implementation-report.md#human-security-review-and-closure) for disposable profiles only.
- [x] **Production Tauri remains NO-GO.** No live profile access, production root, publication or cutover.
