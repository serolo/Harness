# Plan — Tauri 28 offline message streaming and cancellation

## Ticket / Feature

Let a developer send a text message, watch a deterministic reply arrive in pieces and stop just that conversation in the existing Harness renderer on native macOS arm64. Keep the supervised Node sidecar in charge of synthetic execution and SQLite. Use Rust Anything offline to verify the TypeScript stream and cancellation decisions.

**Tauri 28 is complete for disposable profiles only. Production Tauri remains NO-GO.** High complexity. See the [implementation evidence](../reports/tauri-28-offline-message-streaming-and-cancellation-implementation-report.md). Electron remains authoritative for live work.

### Developer workflow

Launch `npm run tauri:dev -- --fixture-chat-stream`. Under **Development**, send a test message in **Research**, switch to **Delivery** and send another while Research is busy. Return to Research and press **Stop**. Its partial reply stays visible as interrupted. Delivery keeps streaming to completion. Reload and verify one saved prompt and one reply per send. **Empty** still creates its own default tab on first list. Quitting discards the copy.

Label this mode **Offline simulated chat** and ask for test text only. Use a separate grant for streaming alongside the Tauri 25 viewer. Reuse Tauri 26–27 ownership checks, refresh and crash proofs. Keep tab membership fixed after bootstrap so closing, forking and clearing cannot race a send.

| Frozen surface | Admitted in this mode | Meaning |
| --- | --- | --- |
| `turn:start` | Exactly `{ workspaceId, contextId, prompt, attachments: [], sessionId: null }` | One new manual turn. Resolve mode to `default`. Require explicit null to prevent session fallback. |
| `turn:interruptContext` | Exactly `{ workspaceId, contextId }` | Request graceful stop of the captured owner. Keep listening through its terminal frame. |
| `turn:forceInterruptContext` | Same exact selector | End that synthetic job immediately, including during startup. No OS signal or child process. |
| `workspace:status` | Existing private feed for admitted workspaces | First active turn sets `working`. Only the final sibling finishing sets `needs_attention`. Viewing committed history clears attention to `idle`. |

- Keep the four base reads, global `settings:getEffective`, `chat:contexts:list` and `chat:history`. Require a current list then history for that workspace before sending. Reject missing or extra fields, nonmanual contexts, stale IDs, model, harness, effort, mode, display prompt, fork or session overrides. Accept well-formed nonblank text up to 1,024 UTF-8 bytes, allowing LF and rejecting other control characters. Preserve the submitted text literally. No command expansion, prompt echo in synthetic replies or prompt-controlled fault modes.
- Allow one starting or live job per workspace and context pair, two jobs total. Use fixed, distinct per-tab scripts of four short text deltas with bounded pacing, a cancellable delay between frames and a hard deadline. Give developers time to switch tabs and stop. Test ordering with controlled barriers and fake clocks. Use inert strings and no usage or provider metadata.
- Leave `--fixture-chat`, `--fixture-chat-edit` and `--fixture-chat-actions` unchanged. Deny the three new routes everywhere else in Tauri. No workspace-wide interrupt, `turn:event` broadcast, real agents, Claude Code or Codex execution, provider sign-in, credentials, Resume, fork-seed consumption, attachments, slash commands, external tools, PTY, network, tasks, live or imported profiles. Preserve Electron behavior, renderer sandboxing, frozen shared contracts, preload, schema, CSP and native permissions. No root `src-tauri`, publishing, release or cutover.

## Affected Files

### Read before implementing

- [Migration architecture](tauri-migration-plan.md#architecture-direction), [remaining development work](../docs/tauri-route-parity.md#remaining-development-work) and completed [Tauri 25](../reports/tauri-25-offline-chat-history-and-conversation-tabs-implementation-report.md#human-security-review-and-closure), [Tauri 26](../reports/tauri-26-offline-conversation-tab-management-implementation-report.md#human-security-review-and-closure) and [Tauri 27](../reports/tauri-27-offline-conversation-forking-and-history-clearing-implementation-report.md#human-security-review-and-closure) evidence. Prior approvals exclude sending.
- Root `AGENTS.md`, `.claude/rules/{security,architecture,conventions}.md`, `src/main/ipc/CLAUDE.md:12–26`, `src/main/harness/AGENTS.md:20–22`, `src/renderer/app/AGENTS.md:3–6` and the two fixture agreements below.
- `src/shared/ipc.ts:274–286,806–809,840–843,1209,1270–1310`, `src/shared/harness.ts:93–123`, `src/main/ipc/register.ts:1702–1730,1928–1978,2737–2778`, `src/main/ipc/stream.ts:104–160`, `src/preload/index.ts:75–91,108–180` and `src/renderer/ipc/index.ts:52–62,79–94`. Keep the typed stream and serialized error boundary.
- `src/main/harness/supervisor.ts:260–290,472–549,612–618,754–778,840–858,915–985`, `src/main/harness/turns.ts:35–67,85–186`, `src/main/db/repos/turns.ts:85–104`, `src/main/workspace/status.ts:11–23` and `src/main/tauri/devShellWorkspace.ts:651–674` for lifecycle, storage and checkout serialization.
- `src/main/tauri/devShellChatSeed.ts:14–55,99–132`, `devShellChatFixture.ts:1–7` and `spikes/tauri-dev-shell/src-tauri/src/chat.rs:51–108,109–165`. Original rows have fixed ordinals, payloads and recovery status. Keep the old validators strict.
- `src/renderer/features/chat/useChat.ts:135–306`, `chatHistoryProjection.ts:6–49`, `Composer.tsx:794–812,993–1005,2420–2440`, `markdown.tsx:292–322`, `src/renderer/stores/chat.ts:147–161,219–240` and `src/renderer/app/AppLayout.tsx:291–307,982–1007`. Retain the existing fixture layout. Live hooks have unrelated dependencies.
- `scripts/tauri-dev-shell-chat-actions-parity.mjs:34–116,118–224,228–317`, `spikes/tauri-dev-shell/chat-actions-rs/{encode.ts,replay.ts,sidecar.mjs,src/port.rs}`, `scripts/tauri-dev-shell-chat-actions-smoke.mjs:10–71` and `scripts/tauri-dev-shell-chat-actions-probe.cjs:3` for provenance, independent comparison, packaged proof and raw storage inspection.

### Modify

- `scripts/tauri-dev-shell.mjs` and `scripts/tauri-dev-shell.test.ts` for exclusive launch, grants, proofs and cleanup. Register the new scripts in `package.json:58–63` and their tests in `vitest.config.ts:51–56`. Ignore just the comparison target in `.prettierignore:13–15`.
- `src/main/tauri/devShellChat.ts` and `devShellSidecar.ts` for startup, validated reads, dispatch, cancellation and shutdown. Extend `devShellSidecar.test.ts`.
- Under `spikes/tauri-dev-shell/src-tauri/src/`, update `lib.rs`, `broker.rs` and `supervisor.rs` for registration, generation ownership, routing, validated frames and packaged smoke entry. Keep the verification crate separate.
- `src/renderer/ipc/transport.ts:20–22`, `spikes/tauri-dev-shell/src/transport.ts` and `transport.test.ts` for a private hint and scoped transport. Update `src/renderer/features/chat/{ChatPanel,Transcript,UserMessage}.tsx` for the composer and literal prompts.
- `scripts/tauri-route-inventory.mjs:26–30,44–50,89–105`, `scripts/tauri-route-inventory.test.ts:28–47`, generated `reports/tauri-route-inventory.md`, `docs/tauri-route-parity.md:17–45`, `spikes/tauri-dev-shell/{README.md,AGENTS.md}` and `src/renderer/features/chat/AGENTS.md`.

### Create

- Under `src/main/tauri/`, add `devShellChatStream.ts` for synthetic jobs and transactional storage, `devShellChatStreamState.ts` for pure lifecycle decisions and `devShellChatStream.test.ts`.
- Under `src/renderer/features/chat/`, add `FixtureChatComposer.tsx`, `useFixtureChatStream.ts`, pure `fixtureChatStreamReducer.ts` and `ChatPanel.fixtureStream.test.tsx`.
- `spikes/tauri-dev-shell/src-tauri/src/{chat_stream.rs,chat_stream_smoke.js}` for runtime validation and a fixed WebView driver. Add `spikes/tauri-dev-shell/chat-stream-rs/` for the locked, verification-only Rust port, adapters, inputs and independent cases.
- `scripts/tauri-dev-shell-chat-stream-{parity,smoke}.mjs`, matching `.test.ts` files, `scripts/tauri-dev-shell-chat-stream-probe.cjs` and `reports/tauri-28-offline-message-streaming-and-cancellation-implementation-report.md`.

## Ordered Tasks

### Task 1 — Freeze the baseline and independent expectations

- Record HEAD, actual working-file digests, inventory, capability directory, CSP, staged Node and local Rust Anything availability. Planning HEAD was `23e683189b4e7517b0878961e263195803890341` with existing uncommitted migration work. Preserve it. Capture the three prior approvals and current denial in every Tauri mode.
- Mirror `src/main/ipc/register.tasks.test.ts:432–560`, `src/main/harness/supervisor.test.ts:633,1115,1258,1308` and `src/main/tauri/devShellChat.test.ts:83–134`. With mocked adapters trace instant terminal, concurrent tabs, idle interrupt, cancellation during startup, interrupted storage and last-sibling status. Distinguish deliberate fixture limits from Electron semantics. Write failing admission, sidecar and UI cases first. Have the independent test author freeze expected traces without importing either implementation.
- Validate with `node scripts/tauri-route-inventory.mjs --check` and `node scripts/vitest-electron.mjs run src/main/ipc/register.tasks.test.ts src/main/harness/supervisor.test.ts src/main/harness/turns.test.ts src/main/db/repos/turns.test.ts src/main/tauri/devShellChat.test.ts src/main/tauri/devShellChatEdit.test.ts src/main/tauri/devShellChatActions.test.ts`.

### Task 2 — Admit a single disposable mode

- Follow `scripts/tauri-dev-shell.mjs:127–186,542–594,1125–1184,1999–2066,2380–2402,2538–2549`, `supervisor.rs:491–631,1963–2038` and `devShellSidecar.ts:470–567,1046–1057`. Explicitly enumerate valid flag combinations. The existing parser grants editing for every flag other than the viewer. Replace that inference. Require base chat plus a separate stream marker, never edit or actions.
- Pin private launcher-created markers, owner, paths, file identity and bootstrap on every generation. Use the original null-session synthetic seed and one disposable migrated copy. Prove network denial before each generation. Reject malformed, duplicated, mixed, inherited, imported, tampered or replaced grants and public smoke controls before opening a database or staging a conflicting mode. Authenticate fixed smoke phases separately. No extra Tauri capability.
- Mirror `scripts/tauri-dev-shell.test.ts:84–164` and `devShellSidecar.test.ts:359–462` for the negative matrix and setup cleanup. Validate with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts src/main/tauri/devShellChatSeed.test.ts src/main/tauri/devShellSidecar.test.ts` and `cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml chat`.

### Task 3 — Persist and run bounded synthetic turns in Node

- Mirror `devShellSidecar.ts:1160–1201,1261–1316,1460–1522,1644–1722`. Add a dedicated stream type. Reserve the request and context synchronously before the first await. Validate exact requests again under the checkout guard. Keep one pure lifecycle function for admission, pending stop, escalation, cancellation versus completion, late frames and terminal ownership. Bind effects to the original request even after cleanup. Never call the provider supervisor, hooks, tools or scheduler.
- Follow `devShellChat.ts:40–47,188–279,304–389,479–515,675–722`. Validate both workspaces, including hidden rows and event ownership. Pin the seed and admit only attributable new rows with unique UUIDv7 IDs, contiguous workspace indexes, enrolled manual contexts, exact script prefixes and valid timestamps. Keep session, provider, model, token, cache and billing fields null on new turns. Only the stream validator can read an active row backed by its owner. Check both serialized responses and storage bounds. Reserve worst-case room across concurrent jobs for a full answer or error before accepting a prompt. Preserve limits of eight tabs, 32 turns, 128 events, 4 KiB per event text and 64 KiB aggregate and response bounds per workspace. Reject exhaustion without a partial write.
- Use short `withFixtureWorkspace` transactions with existing repositories. Atomically persist a streaming turn, its single `user_message` and working status before `started`. Commit every delta before publishing it. Use transaction-local `TurnRecorder` with `textFlushThreshold: 1` or equivalent repo appends. Its default buffering can lose the whole partial answer. Never hold the checkout queue over a timer or channel wait. Stage status with `WorkspaceStatusManager.setStatus` and emit only after commit. Use a serialized terminal decision and commit status, end time, any fixed error and last-sibling transition exactly once. A stop that wins suppresses further deltas. An already committed completion stands.
- Reconcile interrupted manual turns once per generation before ready via `TurnsRepo.reconcileInterruptedChats()` in the existing validated startup transaction. Accept crash prefixes only inside this recovery path without a live owner. Preserve committed text, mark affected working workspaces for attention and never resend. Test rollback around each write, corrupt rows, simultaneous reservations, stale IDs, read while busy, cancel before and after start, deadline, double stop, force, late completion, restart and capacity.
- Validate with `node scripts/vitest-electron.mjs run src/main/tauri/devShellChatStream.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellChat.test.ts src/main/tauri/devShellChatActions.test.ts`.

### Task 4 — Enforce ownership and ordering across Rust and the WebView

- Follow `broker.rs:133–209,267–310,678–765` and `supervisor.rs:621–645,1392–1449,1478–1540,1578–1610,2217–2393`. Admit only the three exact routes with the new grant. Check the main window, registered feed serial, process generation, workspace and listed context, and bind a unique stream UUID to that tuple. Separate stream IDs from internal request IDs. Reject ID reuse and respect existing per-owner and global limits. Keep stream-specific history validation independent of the fixed Tauri 25 seed validator.
- Pin the expected stream ID **before** queuing any Stop or Force work. Carry it in trusted private transport state through Node and verify it again before acting. Never accept renderer-supplied authority or change the frozen request. Serialize start dispatch with cancellation so cancel cannot overtake registration. A valid idle selector is a no-op. Duplicates are idempotent. Reject foreign or stale ownership. A delayed stop, terminal or EOF must never affect a successor, sibling or restarted generation.
- Validate frames in both directions. Require one `started` with the allocated turn ID, empty wire session and default mode, then ordered `event` chunks with `text.delta` from the script, then exactly one `turn_end` or fixed `error` event and one transport end for an attached, normally settled stream. Persist error content only for a controlled synthetic failure. Keep `turn_end` out of history. A setup rejection or broken transport settles once with a sanitized typed error. Fail closed on early EOF, duplicate, missing, oversized, out-of-order, unknown or cross-owner frames. Use private sequence state since event chunks lack turn IDs and ordinals. Filter status payloads to the admitted workspace and transitions. Keep earlier modes' idle-only gate intact.
- Follow `spikes/tauri-dev-shell/src/transport.ts:307–322,467–505,549–590,602–678,734–909`. Discover a strict sibling grant after base chat. Await feed registration and recheck disposal before dispatch. Keep global stream lists unchanged. Context Stop retains delivery through end. Transport abort detaches, silences and cancels the exact job. Pre-abort sends nothing. Cover abort during start acknowledgement, synchronous callbacks, observer throws and pagehide. Ordinary cancel returns no confirmation. Close the start race with exact-ID cancellation on late acknowledgement and bounded retired IDs.
- Retire old-feed jobs on replacement even without pagehide. Cancel on channel loss, owner close, EOF and shutdown. Abort timers and drain finalization before closing SQLite or acknowledging shutdown. Bound waits and release maps, listeners and queues on every exit. Preserve the single restart budget. Test `transport.test.ts:133–180,270–352,1484–1522,1660–1703` patterns and native races with deterministic barriers.
- Validate with `npm run tauri:dev:typecheck`, `node scripts/vitest-electron.mjs run spikes/tauri-dev-shell/src/transport.test.ts src/main/tauri/devShellSidecar.test.ts` and `cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml`.

### Task 5 — Enable the real chat panel and reconcile saved results

- Follow `ChatPanel.tsx:569–592,639–673,719–748,1887–1931,2060–2127`. Keep `useChat(null)` and local fixture state. Mount an accessible text-only form in the existing panel for the stream grant. Reuse composer interaction conventions without mounting live provider hooks. Support Send, Enter, Shift+Enter, IME composition, Stop and Force after five seconds of an unresolved stop. Scope each timer and draft to its owner. Disable blank, oversized, duplicate or unhydrated sends. Retain rejected drafts and expose a safe error.
- Use typed `subscribeStream` and explicit context commands. Maintain a pure reducer keyed by owner and send identity. Replace a single optimistic prompt on `started`, coalesce adjacent deltas and ignore stale callbacks. Preserve background tab progress and busy indicators. Abort departing workspace subscriptions on navigation or unmount, then reconcile on return. Keep tab switches within a workspace subscribed. Ignore late A → B → A reads. Never let a snapshot overwrite newer deltas or duplicate optimistic content.
- Mirror `Transcript.tsx:56–58,431–440,1352–1362,1452–1526` and `UserMessage.tsx:41–63`. Keep the transcript read-only and omit workspace tools. Render prompt text literally on send and reload, bypassing Markdown links, embedded images, file pills, skill substitution and Knowledge marker stripping. No automatic submission or Resume.
- A stopped turn also receives `turn_end`. Neither that event nor a void Stop reply proves the stored outcome. Re-list then reconcile history by actual turn ID after settlement, verifying the sibling is still current. Show interrupted, completed or error from committed state. On uncertain delivery clear stale ownership, offer read-only refresh and require explicit user action for any new send. Test keyboard interaction, draft isolation, active siblings, stale snapshots, dropped end, delayed Stop, reload and inert content following `ChatPanel.fixtureActions.test.tsx:80–160` and `ChatPanel.test.tsx:5454–5655`.
- Validate with `node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel.fixtureStream.test.tsx src/renderer/features/chat/ChatPanel.fixture.test.tsx src/renderer/features/chat/ChatPanel.fixtureEdit.test.tsx src/renderer/features/chat/ChatPanel.fixtureActions.test.tsx src/renderer/features/chat/ChatPanel.test.tsx src/renderer/features/chat/Composer.test.tsx src/renderer/app/AppLayout.test.tsx`.

### Task 6 — Verify the actual decisions with Rust Anything

- Mirror `scripts/tauri-dev-shell-chat-actions-parity.mjs:34–116,118–224,228–317`. Freeze the pure TypeScript helpers used at runtime from Tasks 3 and 5 first. Export only plain bounded synthetic traces through a local adapter. Record with the pinned Rust Anything 6.1.0 CLI and verified staged Node 22.12.0 in private offline scratch **before** writing the comparison port. Capture source, adapter, CLI, lockfile, input, recording and metadata digests. No upload, user data or regenerated golden output to explain a mismatch.
- Implement an independent Rust reducer and cancellation state machine in the isolated crate. Compare every transition, output order, terminal count, rejected input, merged text, pending identity, busy owners and decision to finalize or ignore. Exercise instant end, Unicode, partial cancellation, forced escalation, owner replacement, stale generation, interleaved siblings, repeated stop and delayed frames. Use logical time and normalized synthetic IDs. Include separate, valid held-out traces and committed SQLite observations checked against independent expected results.
- Run local bridge, record, build, diff and gate with held-out seed 28. Require exact agreement, nonempty fresh and perturbed cases and no accepted drift, ill-typed outcomes or failed cases. Independently break order and cancellation ownership in scratch. Require each negative control to fail against unchanged recordings. Restore clean comparison, remove scratch and exclude tools, inputs and replay add-ons from runtime resources. Parity covers deterministic decisions only. Use integration tests for actual ownership and persistence.
- Validate with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-chat-stream-parity.test.ts`, `npm run tauri:dev:stage`, `npm run tauri:dev:chat:stream:parity` and `cargo test --locked --manifest-path spikes/tauri-dev-shell/chat-stream-rs/Cargo.toml`.

### Task 7 — Demonstrate packaged recovery and close the evidence

- Mirror `lib.rs:701–732`, `broker.rs:1268–1305`, `scripts/tauri-dev-shell.mjs:1923–1994,2682–2731` and `scripts/tauri-dev-shell-chat-actions-smoke.mjs:10–71`. Exercise the literal developer command and separately run a fixed driver against the packaged arm64 WebView and real supervised sidecar. Use authenticated, first-generation-only barriers with bounded timeouts. No public crash flags, arbitrary scripts, magic prompts or sleep-based assertions.
- Demonstrate visible incremental output, busy tabs, graceful stop while a sibling finishes, forced stop with a held graceful response, a new send in the same tab, reload while streaming, explicit refresh and shutdown with active jobs. Count dispatches, frame order, terminal and end, committed rows and status transitions independently. Verify fresh launch reset, stale feed denial and earlier fixtures. Cover these four crash windows on separate fresh launches with one restart each.

| Kill the sidecar | Expected history after re-registration and explicit read |
| --- | --- |
| Before initial transaction commits | No new turn or prompt. |
| After initial commit before `started` | One interrupted turn with its prompt only. |
| After a partial delta commits before delivery | One interrupted turn containing exactly the committed prefix. |
| After terminal commit before delivery | One completed turn with the full answer. Recovery cannot overwrite it. |

- Require the lost subscription to reject once, no automatic replay and no duplicate prompt. After exit inspect the disposable database independently against a private copy of the checkpointed seed. Account for startup recovery, first default tab and viewed status. Check raw events, ordinals, timestamps, absent sessions and no lingering streaming rows. Confirm source, repository and worktrees unchanged, network denial on every generation, no surviving jobs or processes and zero residue on normal exit and setup failure. Limit evidence to fixed categories, counts and digests. Keep prompts, outputs, paths, IDs and credentials out of logs, markers and reports.
- Update agreements, developer instructions and the backlog. Regenerate inventory with `node scripts/tauri-route-inventory.mjs --write`. On the current baseline the union changes from 52 to 54 commands, six events stay admitted and five streams become six. Unavailable routes drop from 186 to 183. Default smoke stays at 25. Record gates, actual observations, limitations, independent reruns, technical review and named human approval separately. Roll back by quitting and omitting the flag. No schema or live-data rollback.
- Validate with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-chat-stream-smoke.test.ts scripts/tauri-route-inventory.test.ts` and `npm run tauri:dev:chat:stream:smoke`.

## Execution Strategy

- **Task shape** — High-risk, cross-cutting IPC, process supervision, renderer ownership, disposable SQLite writes and packaging.
- **Pattern** — Parallel implementation by module followed by evaluator-optimizer review and independent verification.
- **Agents and ownership** — Lead owns Task 1, launcher, configuration, Rust broker and supervisor, transport, native smoke, inventory and docs. Node coder owns the sidecar, session, storage and lifecycle helper. Renderer coder owns chat components, hook and reducer. Parity coder owns the comparison crate and runner. Separate test author owns TypeScript tests, unseen inputs and independent expectations. Rust owners add inline unit tests. A separate code reviewer audits the integrated boundary and a verifier independently reruns parity, native proofs and gates. Require a named human security reviewer before closure.
- **Orchestration** — Prefer a team if `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS` is enabled and team creation is available at implementation time. Otherwise use parallel subagents in waves. Agree on Task 1 traces, grants and private ownership metadata first. Split Task 2 by file owner. Run Tasks 3–5 concurrently behind that agreement. Start the Rust port only after recording both actual helpers. Integrate before Task 7. Serialize staging, Cargo builds and native launches.
- **Rationale** — A matching reducer cannot prove the right tab was stopped or that a displayed delta survived a crash. Independent expected traces, database inspection and packaged runs cover those risks.

## Execution Bounds

- Limit each pass to 30 minutes or 40 tool calls, whichever comes first.
- Stop after 10 minutes without a verified finding or progress.
- After two failed attempts at the same required dependency, record the blocker, last verified result and remaining checks. Missing parity or native evidence stays pending.

## Validation Gate

Run task checks and then the following from the repository root on native macOS arm64. Keep staging exclusive and restore default resources afterward.

```sh
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
node scripts/tauri-route-inventory.mjs --check
cargo fmt --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --check
cargo clippy --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
cargo fmt --manifest-path spikes/tauri-dev-shell/chat-stream-rs/Cargo.toml --check
cargo test --locked --manifest-path spikes/tauri-dev-shell/chat-stream-rs/Cargo.toml
npm run tauri:dev:stage
npm run tauri:dev:chat:parity
npm run tauri:dev:chat:edit:parity
npm run tauri:dev:chat:actions:parity
npm run tauri:dev:chat:stream:parity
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
git diff --quiet main -- src/shared src/preload
shasum -a 256 spikes/tauri-dev-shell/src-tauri/capabilities/main.json
test ! -e src-tauri
```

Compare the complete capability directory and CSP to the baseline. The main capability SHA-256 is `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2`. Retain only `allow-dev-shell-invoke`, `allow-dev-shell-stream-start` and `allow-dev-shell-stream-cancel`. Run `/verify` with the named regressions and demonstrate the user workflow. Document skips and advisory findings separately.

## Acceptance Criteria

- [x] Only the exclusive disposable stream mode admits the three specified routes. Older modes, Electron, shared contracts, preload, schema, CSP and permissions remain unchanged.
- [x] Two tabs stream independently. One send saves one prompt and an ordered response. Stop and Force affect only the intended job. Busy state survives sibling completion and clears after the last owner settles.
- [x] All attached streams settle exactly once. Invalid inputs, stale requests, double sends, reordered frames, cancellation races and capacity failures cannot leak content, duplicate a turn or stop a successor.
- [x] Reload, navigation, all four crash windows and shutdown preserve only committed history, with no automatic replay, Resume, provider execution or residue.
- [x] Rust Anything matches both actual TypeScript helpers and unseen cases. Both deliberate faults fail. Independent storage and packaged WebView proofs pass.
- [x] Blocking gates, `/verify`, independent reruns and technical review pass.
- [x] Sebastian Romero approved the [Tauri 28 security boundary](../reports/tauri-28-offline-message-streaming-and-cancellation-implementation-report.md#human-security-review-and-closure) for disposable profiles only.
- [x] **Production Tauri remains NO-GO.** No live profiles, production root, publication or cutover.
