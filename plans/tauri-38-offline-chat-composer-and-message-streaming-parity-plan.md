# Plan: Tauri 38 — Offline Chat Composer and Message Streaming Parity

## Ticket / Feature

Enable one clearly labeled **Offline simulated chat** in the initial Development workspace of ordinary `npm run tauri:dev` on native macOS arm64. A developer can type test text, watch a scripted reply arrive, stop it, reload saved history and send another message. Quitting discards the launcher-owned profile.

**Planning only. Production Tauri remains NO-GO.** Electron remains authoritative for live work. Implement one bounded child of [the migration roadmap](tauri-migration-plan.md#task-6--generate-bounded-child-plans-and-keep-dual-runtime-gates-green). No root `src-tauri`, release, deployment or cutover.

### Outcome and limits

| Check | Approved Tauri 37 | Tauri 38 target |
| --- | --- | --- |
| `clean.chat` | Electron `completed-reloaded`, Tauri `composer-disabled` | Both `completed-reloaded` after observed Send, completion and reload |
| Other observations | 19 pairs | Identical ordered IDs and values, including the changed checkout |
| Fixed comparison | 13 matches, 7 known gaps | 14 matches, 6 known gaps, 0 regressions or failures |

The match covers the scripted workflow only. Browser, project registration, project-folder location, Agents, Environment and Integrations remain gaps. Keep all 20 Electron outcomes. No provider parity claim.

- Reuse the actual renderer, supervised Node sidecar and existing disposable runtime SQLite copy. Keep one manual default conversation, one active or starting turn and one launcher lifetime. No flag or alternate chat screen. No writes to the seed, checkout, live or imported profiles.
- Expose only the existing contracts below to the main window through the ordinary workspace grant. Rust owns admission, supervision, delivery and retirement. Node owns SQLite, workspace status and synthetic execution. No new public API, event, native permission, preload, schema, dependency or Electron change.
- Preserve all standalone modes including Tauri 25–30. No tab management, clear, fork, Resume, session continuation, automatic retry or background tasks in ordinary chat. No Claude Code, Codex, provider or account lookup, credentials, remote access, telemetry, attachments, slash expansion, tools, scripts, shell, PTY or browser execution from chat. Existing unrelated tools keep their own permissions.

| Frozen surface | Admitted ordinary request or result |
| --- | --- |
| `chat:contexts:list` | Exact `{workspaceId}` for `dev-workspace` in `dev-project`. Bootstrap one Untitled tab if absent. |
| `chat:history` | Same selector, after a current list. Return only the complete bounded manual transcript of that tab. |
| `turn:start` | Exactly `{workspaceId, contextId, prompt, attachments: [], sessionId: null}` after current history, default mode. No additional keys, missing fields or overrides. |
| `turn:interruptContext`, `turn:forceInterruptContext` | Exactly `{workspaceId, contextId}`. Resolve the current owned stream before any wait. Stop cooperatively or end only that synthetic job. |
| `workspace:status` | Existing owner feed, only committed transitions. No global turn broadcasts. |

## Affected Files

### Read before implementing

Line numbers refer to the approved working tree. Below, `S/` means `spikes/tauri-dev-shell/`, `R/` means `S/src-tauri/src/`, `N/` means `src/main/tauri/`, `C/` means `src/renderer/features/chat/`, and `W/` means `scripts/tauri-workflow/`.

- `AGENTS.md`, the security, architecture and conventions rules in `.claude/rules/` (the referenced `.Codex/rules/` is absent here), `S/AGENTS.md:10–20,52–125,346–359`, `src/renderer/app/AGENTS.md:3–20`, `C/AGENTS.md:1–34`. Review IPC, process isolation, workspace ownership, SQLite, secrets and packaging explicitly.
- [Architecture](tauri-migration-plan.md#architecture-direction), [route backlog](../docs/tauri-route-parity.md#remaining-development-work), [comparison runbook](../docs/tauri-workflow-comparison.md), [Tauri 37 approval](../reports/tauri-37-offline-github-status-and-pr-issue-picker-parity-implementation-report.md#human-security-review-and-baseline-approval). Read the implementation reports for [history](../reports/tauri-25-offline-chat-history-and-conversation-tabs-implementation-report.md), [tabs](../reports/tauri-26-offline-conversation-tab-management-implementation-report.md), [actions](../reports/tauri-27-offline-conversation-forking-and-history-clearing-implementation-report.md), [streaming](../reports/tauri-28-offline-message-streaming-and-cancellation-implementation-report.md), [Resume](../reports/tauri-29-offline-conversation-resume-and-session-recovery-implementation-report.md) and [fork isolation](../reports/tauri-30-offline-forked-conversation-execution-and-session-isolation-implementation-report.md). Those approvals apply to standalone fixtures.
- [Paired execution](../reports/tauri-34-automated-electron-versus-tauri-workflow-comparison-and-regression-reporting-implementation-report.md), [pinned checkout](../reports/tauri-35-files-and-git-changes-parity-implementation-report.md), [scoped read and recovery](../reports/tauri-36-offline-usage-and-workspace-metrics-parity-implementation-report.md), [private failure proof](../reports/tauri-37-offline-github-status-and-pr-issue-picker-parity-implementation-report.md). Preserve the existing peer, offline, provenance, interruption and cleanup checks.
- `src/shared/ipc.ts:271–286,806–809,840–843,1103,1209,1270–1320`, `src/main/ipc/register.ts:1708–1750,2738–2825`, `src/preload/index.ts`, `src/renderer/ipc/index.ts:1–136`, `W/electron.mjs:392–449`. Electron's scripted provider and token counts are specific to its test. Keep its driver unchanged.
- `scripts/tauri-dev-shell.mjs:1183–1351,2781–2798,3027–3029`, `W/tauri.mjs:226–319`. Ordinary and comparison use the workspace review manifest. Smoke and special modes have different admission. Never seed the Research, Delivery or Empty fixtures into this profile.
- `src/main/db/repos/chatContexts.ts:60–109`, `src/main/db/repos/turns.ts:85–102`, `N/devShellChat.ts:482–564`, `N/devShellWorkspaceReview.ts:235–257`, `N/devShellWorkspace.ts:657–732`. Preserve the single database owner and serialized checkout guard.

### Modify

- Node — `N/devShellSidecar.ts:613–624,1379–1495,1553–1589,1818–1862,2145,2297–2359`, `N/devShellChatStream.ts:111–155,187–267,395–605`, `N/devShellChatStreamStore.ts:28–104,149–278`. Factor ordinary admission and storage validation away from seeded assumptions. Coordinate workspace mutations and verification in `N/devShellWorkspace.ts` and `N/devShellWorkspaceReview.ts`.
- Native — `R/lib.rs:5–25,698–734,877–884`, `R/broker.rs:339–450,976–1006,1740–1851`, `R/supervisor.rs:902–969,1746–2059,2705–2828,2869–3005,3607–3614,3853–4166`, `R/chat_stream.rs:45–150,222–255,357–400`. Reuse the job state machine with a distinct ordinary owner. Keep `R/chat.rs:45–76` fixture restrictions.
- Renderer — `S/src/transport.ts:508–562,743–764,1140–1256,1357–1505,1647–1682`, `src/renderer/app/AppLayout.tsx:335–355,1044–1079`, `C/ChatPanel.tsx:175–184,578–637,757–835,1502–1550,1648–1660,1919–2103`, `C/useFixtureChatStream.ts:33–39,92–135,149–332`. Reuse `C/FixtureChatComposer.tsx:23–96`, `C/fixtureChatStreamReducer.ts` and `C/chatHistoryProjection.ts`.
- Comparison — `R/workflow_comparison.js:55–62,591–638`, `R/workflow_comparison.rs:177–245,268–386`, `W/tauri.mjs:55–129,323–410,437–548`, `scripts/tauri-workflow-compare.mjs:42–93,389–435,487–530`, `W/observations.mjs:31–37,107–207`, `W/report.mjs:82–161,342,439`. Adapt `scripts/tauri-dev-shell-offline-github-smoke.mjs:30–115` for the new clean chat result without weakening its corruption check. Defer `W/scenarios.mjs:115–121` and `W/baseline.json` to Task 7.
- Tests and docs — adjacent tests listed below, `vitest.config.ts:55–88` for new script tests, `scripts/tauri-route-inventory.mjs:34–61`, generated `reports/tauri-route-inventory.md`, `docs/tauri-route-parity.md`, `docs/tauri-workflow-comparison.md`, `S/README.md` and the three subsystem agreements above.

### Create

- `N/devShellOrdinaryChat.ts`, `R/ordinary_chat.rs` for scoped policy and validation. Add `N/devShellOrdinaryChat.test.ts` and `C/ChatPanel.ordinaryChat.test.tsx`.
- `scripts/tauri-dev-shell-ordinary-chat-smoke.mjs` and its `.test.ts`, `scripts/tauri-dev-shell-ordinary-chat-probe.cjs` and private `W/chat-recovery.rs` for native and independent storage checks. Keep all instrumentation out of regular builds.
- `scripts/tauri-dev-shell-ordinary-chat-parity.mjs` and its `.test.ts` for ordinary traces using the pinned chat proofs. `W/baseline-tauri-37.json` for the immutable reference. `reports/tauri-38-offline-chat-composer-and-message-streaming-parity-implementation-report.md` for sanitized evidence and approval.

## Ordered Tasks

### Task 1 — Verify the reference and capture failures

1. Record HEAD, tracked and untracked source via `scripts/tauri-workflow-compare.mjs:192–228`, catalog via SHA-256 of `JSON.stringify(scenarios)`, existing sessions, staging, free disk space and protected hashes. Preserve existing edits. Protect shared types, preload, Electron handlers and driver, migrations, archived baselines, app configuration and native capabilities.
2. Before adding the archive, run `node scripts/tauri-route-inventory.mjs --check`, `shasum -a 256 scripts/tauri-workflow/baseline*.json reports/tauri-route-inventory.md`, `npm run tauri:dev:stage` and `npm run tauri:compare`. Require 13 matches, 7 known gaps, disabled chat, clean overlap and teardown. Explain drift before continuing. Copy active bytes once to the archive and verify with `cmp scripts/tauri-workflow/{baseline,baseline-tauri-37}.json`. The archive changes subsequent source hashes.

| Approved Tauri 37 input | SHA-256 |
| --- | --- |
| Source before archive | `23c8bbda8c6ce5f6c1c53d65914ef4ed8524aa35644183192255d338d359d0dd` |
| Baseline | `b0d0b943ee555d63ea30900f2547de981b52a1f7580338ab38c1ed123e323d2d` |
| Catalog | `e130f2fe1ba4e4001185a415ddd5a3665756016b472c3a28257567cfbf4f2471` |
| Inventory | `43042409f6e5db6fa847eeb59b3c4a5fbb470b940dfffc17b75d6e49a0884a4c` |
| Independently reproduced strict report | `cafb300a43c6a2e0904428ec912719ad110a9f8f99f54dbff86b51c7e36a5d5b` |

3. Have the independent test author first capture missing ordinary chat, duplicate or stale sends, mixed grants, forged successful comparisons and reload without saved rows. Keep independently specified expected events and historical denial tests. Validate with `node scripts/vitest-electron.mjs run src/main/tauri/devShellSidecar.test.ts spikes/tauri-dev-shell/src/transport.test.ts src/renderer/features/chat/ChatPanel.ordinaryChat.test.tsx scripts/tauri-workflow/observations.test.ts`. Record intended failures before changes.

### Task 2 — Integrate one unseeded conversation into the owned SQLite copy

- Derive eligibility from the verified ordinary checkout, pinned registration, initial active workspace and current generation. Never set `fixtureChat`. Use the existing ownership lease, repositories and runtime connection. Add a separate snapshot validator. Tauri 28 assumes two workspaces, fixed labels and three seeded turns. Here allow unrelated lifecycle rows, zero or one manual tab and initially zero turns. Reject foreign, scheduled, orphaned, duplicated, malformed or inconsistent chat data, provider sessions, fork seeds and hidden execution metadata.
- Before readiness on each boot, validate the complete owned chat state before calling `TurnsRepo.reconcileInterruptedChats()` once. Reconcile abandoned manual turns and their workspaces through `WorkspaceStatusManager.setStatus` inside the guarded transaction. Validate again before commit. Never revive a provider or replay a send. Reuse the same private copy on the one permitted restart.
- Serialize list/bootstrap and each transaction with workspace mutation. Check identity before and after. Do not re-enter the serial queue or use the outer database connection from its transaction. Release locks between frames. Reserve one capacity slot before any wait and revalidate the latest list/history revision inside the write. Consume start authority once even if delivery fails. A later explicit Send may use identical text after a fresh read.
- Persist one prompt before `started`, each of four fixed text fragments before its delivery and final status before the terminal notification. Use a constant script independent of labels and prompts. Derive a bounded first-message tab title once with the semantics of `ChatPanel.tsx:175–184` in the first successful prompt transaction. Preserve valid Unicode and plain text. No rename RPC. Keep IDs stable. Enforce Tauri 28 limits of 32 turns, 128 events and 64 KiB history with room for the full remaining reply. Reject overflow before starting, preserving readable history.
- Publish committed `working` then `needs_attention`, and `idle` on viewing saved history. Verify completion, stop, timeout, rollback and recovery. Coordinate archive, rename, branch creation and simultaneous terminal activity. A changed checkout invalidates authorization. Never reseal or follow a replacement. Drain an affected job safely using only the still-owned database or leave recovery to guarded startup if ownership is uncertain.
- Validate with `node scripts/vitest-electron.mjs run src/main/tauri/devShellOrdinaryChat.test.ts src/main/tauri/devShellChatStream.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellWorkspace.test.ts src/main/tauri/devShellWorkspaceReview.test.ts`. Use real disposable SQLite, controlled transaction barriers and independent raw-row checks.

### Task 3 — Bind reads, streaming and cancellation to the current owner

- Reuse the launcher and Rust-pinned workspace review grant. Reject conflicting markers, imported, registered, unauthenticated or authenticated special modes, wrong window, stale registration, wrong workspace, generation or session. Keep `chat_enabled()` and the exclusive fixture route filters unchanged. They would suppress ordinary PTY, GitHub and workspace events. Validate exact payloads, IDs, result bounds and script order independently in Rust and Node. No UI hint conveys authority.
- Ensure sidecar network denial before enabling ordinary chat in every generation. Mirror `R/knowledge.rs:134–139` and test an actual OS permission denial, never a refused connection. The comparison already inherits the policy in `W/fixtures.mjs:28–39` and blocks extra executables. Verify inherited denial there without requiring a nested sandbox launcher or widening the allowlist. Preserve local Vite and the ordinary synthetic terminal. No network path, credentials, shell or process launch from text.
- Tie fresh ordered list/history permits, stream and replies to the main feed, session, generation, workspace, context and latest committed revision. Check at admission and delivery. Reserve stream IDs against feeds, workspace work and PTYs. Keep existing total limits but count chat jobs separately. Reject double starts, repeated IDs, cross-context interrupts, stale reads, malformed frames, duplicate or out-of-order text and late events. Use typed, content-free failures. Do not leak a frame through generic event routing.
- Bind Stop and Force to the captured original job before queueing. Stop keeps listening, including during startup. Force ends only the synthetic job, without OS signals. Transport abort detaches delivery and cancels that job. Retire on page load, feed replacement, workspace departure, crash, deadline or exit. Drop locks before draining. Never cancel a later job on the same tab. Preserve PTY credits, unrelated status events and shutdown acknowledgment. Drain before closing SQLite. Keep the existing 20-second turn deadline and one no-replay restart.
- Update the inventory scopes for four commands and one stream. Keep the union at 64 commands, 7 events and 6 streams. Validate with `node scripts/tauri-route-inventory.mjs --write`, inspect the diff, then `node scripts/tauri-route-inventory.mjs --check`, `node scripts/vitest-electron.mjs run scripts/tauri-route-inventory.test.ts src/main/tauri/devShellSidecar.test.ts` and `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml`.

### Task 4 — Enable the ordinary composer without enabling live chat

- Reuse explicit `disposableWorkspaceReview` discovery. Capture immutable request data before awaiting transport. Scope the ChatPanel branch to the original Development ID, separate from GitHub state and the exclusive chat fixture hints. Keep the full shell, disconnected GitHub banner, pickers, terminal, sidebar, Settings, Files, Changes, Usage and Metrics. Failed or delayed discovery and ineligible workspaces must never fall through to a live sender.
- Reuse the actual offline composer and stream reducer inside ChatPanel. Show **Offline simulated chat** and test-only, discard-on-quit guidance. Load list then history, keep live chat hooks dormant and block model selection, tab actions, task hydration, shortcuts, drops, provider fallbacks and hidden command paths. Render literal text. Preserve Enter, Shift+Enter, IME and accessible controls. Accept nonblank, well-formed test text up to 1,024 UTF-8 bytes including LF. Reject other controls, lone surrogates, extra fields and invalid values at every layer. Test whitespace and multibyte edge cases across JS and Rust.
- Allow a single submit even on rapid click/Enter. Keep the draft until admission. Show incremental output, Stop and Force stop after five seconds of pending Stop. Keep partial interrupted history. A terminal frame or void interrupt reply alone cannot confirm success. Re-list and confirm the exact saved tab, turn, prompt, ordered events and status before enabling a subsequent message. On ambiguity show explicit read-only Refresh, never resubmit. Ignore retired replies on navigation, unmount and reload.
- Validate with `npm run tauri:dev:typecheck` and `node scripts/vitest-electron.mjs run spikes/tauri-dev-shell/src/transport.test.ts src/renderer/app/AppLayout.test.tsx src/renderer/app/AppLayout.nav.test.tsx src/renderer/features/chat/ChatPanel.ordinaryChat.test.tsx src/renderer/features/chat/ChatPanel.fixtureStream.test.tsx src/renderer/features/chat/ChatPanel.test.tsx`.

### Task 5 — Verify streaming decisions with Rust Anything

- Reuse `scripts/tauri-dev-shell-chat-stream-parity.mjs:94–194,232–340`, `S/chat-stream-rs/replay.ts:1–125` and the Tauri 25 history proof. Run both unchanged pins. Exercise actual `decideChatStream`, `reduceFixtureReply`, `historyToTurns` and `manualContextTurns` against their Rust counterparts using additional ordinary traces in isolated scratch. Keep verification-only code out of runtime resources. For new pure decisions use small adapters to the actual implementation and auditable Rust equivalents. Never use a duplicated TS oracle.
- Pin cached Rust Anything 6.1.0, staged arm64 Node 22.12.0, locked offline Cargo, source, inputs, tool and recording hashes. Preserve stream fingerprint `19140c474d178293` and history fingerprint `f3dfeedb6d998d51`. Compare intermediate state, chunk order, completion, interrupted prefixes, stale owners, consecutive turns, post-reload context filtering and transcript merging. Cover stop before start, forced cancellation, duplicate terminal, timeout and lost delivery.
- Require nonempty recorded, fresh, perturbed and independent cases including synthetic DB-derived traces. Use seed 38 for new generated cases. Require zero differences, drops or missing matches. Separately reject invalid inputs. In throwaway copies reverse deltas, ignore stale Stop ownership and admit foreign history. Each fault must fail before a clean rerun. Use SQLite and WebView tests for persistence and interaction.
- Validate with `npm run tauri:dev:stage`, `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-ordinary-chat-parity.test.ts scripts/tauri-dev-shell-chat-stream-parity.test.ts`, `npm run tauri:dev:chat:parity`, `npm run tauri:dev:chat:stream:parity` and `node scripts/tauri-dev-shell-ordinary-chat-parity.mjs`.

### Task 6 — Prove the protected outcome and recovery before changing expectations

**Observed evidence.** Keep the original Tauri 37 catalog and baseline active. Use only the existing private debug comparison build and pinned ordinary grant. Neither driver reads expectations.

1. After the existing theme reload, verify Development, one selected empty manual tab, the offline label and editable test input. Use actual DOM input and one Send click with the same fixed prompt as `W/electron.mjs:392–449`. Observe an intermediate reply and exact final visible text and tab title. Do not invoke a start directly, inject state, enable a model or fabricate provider usage.
2. Corroborate with Rust-owned lifecycle and ordered frame counts and authoritative Node-backed tab/history reads. Require zero initial turns, exactly one accepted job, one started frame, four correct deltas, one successful terminal and stream closure, one completed persisted turn, one prompt, no duplicated events or residual stream. Trigger a **second** full reload using the native driver. Prove previous feed retirement, new document and fresh list/history with the same tab and turn IDs, prompt, title, full reply and status. Require visible reconstruction without another start, one theme change and zero sidecar restarts. Keep the changed fixture read-only for chat execution.
3. Extend the private bounded challenge exchange in `W/tauri.mjs:76–129,323–410` for this exact clean success. Require ordered, exact evidence from the native process bound to this pair and challenge. Preserve the 4 KiB frame limit, process identity, single-use checks and teardown. Keep proof authority in the coordinator, separate from serialized rows, and carry it through comparison and publication. Bind to the exact run and observed outcome. Never accept a page flag, scalar code, copied receipt, baseline value or caller-supplied success boolean as proof. Persist only sanitized deterministic results.
4. Separate validation of allowed expectations from verification of observed success. Replace the simulated comparison of baseline rows at `scripts/tauri-workflow-compare.mjs:389–396` with strict expectation validation. Keep `completed-reloaded` protected everywhere except verified Tauri `clean.chat`. Require proof in ordinary, strict, candidate and publication paths including recomputation by `reportRows`. Keep `cli-and-key`, `editable`, `managed` and `both` denied. Test forged, replayed, mixed, malformed, missing, interrupted and wrong-fixture evidence and a crafted baseline. Preserve exit 2 for unsafe or unverifiable evidence. A verified disabled composer or broken workflow after promotion must regress with exit 1.
5. Update the Tauri 37 private GitHub probe for the changed chat step, preserving exact instrumentation anchors, real chat evidence and its deliberate one-row picker regression, delayed cancellation and separate recovery run. Preserve old negative tests. Validate with `node scripts/vitest-electron.mjs run scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts scripts/tauri-dev-shell-offline-github-smoke.test.ts scripts/tauri-dev-shell-ordinary-chat-smoke.test.ts` and `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --features workflow-comparison`.

**Separate packaged proof.** Mirror the private build in `scripts/tauri-dev-shell-offline-github-smoke.mjs:68–270` and the independent read-only probe in `scripts/tauri-dev-shell-chat-stream-probe.cjs:1–80`. Use the actual ordinary path. Keep authenticated, fixed fault barriers in temporary copies only. No production switch, public route, prompt trigger, generic eval or fixture promotion. Demonstrate that incorrect visible output and missing saved data each prevent a match. Prove a second Send, Stop, held Stop then Force, stale callbacks, duplicate suppression, active reload, workspace switch, concurrent terminal, invalid checkout and shutdown during streaming.

| Fresh disposable launch, kill first sidecar at barrier | Required committed result after one restart and explicit read |
| --- | --- |
| Before prompt commit | No added turn |
| Prompt committed, before started frame | One interrupted prompt, no text |
| First delta committed, before delivery | One interrupted turn with exactly that prefix |
| Completion committed, before terminal delivery | One completed turn with all four fragments |

Require no automatic replay, a later explicit Send after refreshed history, stale owner rejection and fail-closed behavior on exhausted restart budget. Independently inspect consistent private copies including WAL at quiescent barriers and before teardown. Verify exact rows, status, foreign-row isolation, unchanged source and checkout. The runtime database may be removed on shutdown. Capture proof before deletion without keeping the profile. Verify shutdown acknowledgment, process exit and zero owned children, feeds, jobs, listeners, leases, locks, databases or temporary roots.

Run `node scripts/tauri-dev-shell-ordinary-chat-smoke.mjs`, `node scripts/tauri-dev-shell-offline-github-smoke.mjs` and `npm run tauri:compare`. Require the last command to exit **1** solely for `clean.chat` candidate improvement with 13 unchanged matches and 6 known gaps. Reject any other drift before Task 7.

### Task 7 — Review the single change and reproduce the successor

- Change only chat action metadata in `W/scenarios.mjs` to describe actual ordinary send and reload, retaining ordered IDs and all other checks. Update docs to distinguish standalone flags, ordinary restrictions, recovery, reset limits and the protected proof. Record that Tauri 37 remains approved pending separate human approval.
- Freeze measured inputs. Run `npm run tauri:compare -- --candidate` twice in independent sessions. Require exit 0 twice, identical sanitized JSON hashes and all 20 observed pairs. Independently reconstruct source, catalog and inventory digests. Compare every row with the approved archive. Require a technical reviewer to verify the protective checks and the sole changed Tauri observation before manually proposing the catalog digest and that single cell in `W/baseline.json`. Never auto-accept a candidate.
- Run the full validation gate below and the ordinary walkthrough. If measured code changes, repeat affected proofs, both candidates and both comparisons. Record sources, tool versions, digests, test counts, deviations, security review, cleanup and exact baseline hash in the implementation report. Keep text, event bodies, IDs, paths, challenges, credentials, raw logs and database contents out of shared artifacts.
- Require an independent verifier to rebuild on native arm64, challenge false positives, rerun the packaged recovery, Rust Anything and strict paired checks, compare receipts and independently confirm cleanup. Then require separate named human approval of the Tauri 38 disposable security boundary and exact proposed SHA-256. Record reviewer, scope and decision in the report and runbook. An earlier approval or walkthrough cannot close this phase.

## Execution Strategy

- **Task shape** — High complexity across renderer IPC, native supervision, temporary SQLite writes, cancellation and comparison integrity.
- **Pattern** — Evaluator-optimizer with independent failing tests, technical review and native verification.
- **Agents** — Lead owns the reference, comparison integration, gate, evidence and documentation. Independent `test-author` owns test files. Three `coder` roles handle Node, Rust and renderer. A parity `coder` owns verification-only tools. Separate `code-review` and `verifier` agents review and reproduce evidence.
- **Orchestration** — Prefer a team when enabled and available, otherwise parallel subagents. After Task 1 agree on ownership, private envelopes, script and expected state transitions. Tasks 2–4 can proceed on disjoint Node, Rust and renderer/transport files. Hand off inline Rust tests explicitly. Start Task 5 once helpers stabilize. Lead owns Tasks 6–7 and coordinates changes in shared Rust files after handoff. Serialize staging, native runs, parity and desktop jobs except each intentional comparison pair.
- **Rationale** — A working composer can still hide lost writes or authorize a stale stream. Independent tests must challenge those failures and the evidence used to classify success.

## Execution Bounds

- Budget 30 minutes or 40 tool calls per pass, whichever comes first. Checkpoint completed work, evidence, owned resources and the next command.
- Stop after 10 minutes without a verified finding or two failures of the same required dependency. Record the specific blocker and unfinished checks. Keep existing deadlines, offline pins and cleanup checks.
- Reuse verified caches and monitor disk space. Clean only proven owned artifacts after all work stops. Preserve unrelated edits and sessions. Do not kill by process name, reset a checkout or remove unknown locks.

## Validation Gate

Run serially from the repository root on native Apple Silicon macOS with an unlocked desktop, cached tools, rebuilt Electron bindings and default staging. Complete the pre-change reference, original delta and reviewed candidates first. Do not launch authenticated fixtures.

```bash
set -e
export CARGO_NET_OFFLINE=true
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
trap 'npm run tauri:dev:stage' EXIT
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
node scripts/tauri-route-inventory.mjs --check
node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts scripts/tauri-dev-shell-stage.test.ts scripts/tauri-dev-shell-chat-*.test.ts scripts/tauri-dev-shell-ordinary-chat-*.test.ts scripts/tauri-dev-shell-offline-github-smoke.test.ts scripts/tauri-route-inventory.test.ts scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts
node scripts/vitest-electron.mjs run src/main/tauri/devShellChat*.test.ts src/main/tauri/devShellOrdinaryChat.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellWorkspace*.test.ts spikes/tauri-dev-shell/src/transport.test.ts
node scripts/vitest-electron.mjs run src/renderer/app/AppLayout*.test.tsx src/renderer/features/chat/ChatPanel*.test.tsx
cargo fmt --manifest-path "$manifest" --check
cargo test --locked --offline --manifest-path "$manifest"
cargo test --locked --offline --manifest-path "$manifest" --features workflow-comparison
cargo clippy --locked --offline --manifest-path "$manifest" --all-targets --features workflow-comparison -- -D warnings
npm run tauri:dev:stage
for mode in chat chat:edit chat:actions chat:stream chat:resume chat:fork-stream; do
  npm run "tauri:dev:$mode:parity"
  npm run "tauri:dev:$mode:smoke"
done
npm run tauri:dev:stage
node scripts/tauri-dev-shell-ordinary-chat-parity.mjs
node scripts/tauri-dev-shell-ordinary-chat-smoke.mjs
node scripts/tauri-dev-shell-github-picker-parity.mjs
node scripts/tauri-dev-shell-offline-github-smoke.mjs
node scripts/tauri-dev-shell-analytics-parity.mjs
npm run tauri:dev:git-workbench:parity
npm run tauri:dev:smoke
npm run tauri:dev:workspace:smoke
npm run tauri:dev:settings:smoke
npm run tauri:dev:diff:smoke
npm run tauri:dev:git-workbench:smoke
npm run tauri:dev:git-staging:smoke
npm run tauri:dev:stage
npm run tauri:compare
npm run tauri:compare -- --with-rust
node scripts/tauri-route-inventory.mjs --check
bash ci/harness-gates.sh
git diff --check
shasum -a 256 scripts/tauri-workflow/baseline*.json spikes/tauri-dev-shell/src-tauri/capabilities/main.json spikes/tauri-dev-shell/src-tauri/tauri.conf.json
test ! -e src-tauri
```

Require exit 0 in both paired modes, live peer overlap, offline operation, 14 matches, 6 known gaps, zero regressions, zero restarts and verified cleanup. Strict comparison retains the Tauri 33 Git proof. Check protected hashes and native arm64 app, Node and modules. Require unchanged capability SHA-256 `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` and config SHA-256 `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b`. Inspect ordinary resources for leaked drivers, proof bindings or fault controls.

**Ordinary walkthrough.** Launch unflagged `npm run tauri:dev`. Select Development, verify one tab and the label, type synthetic text, watch it stream and complete. Send again, stop mid-reply, inspect interrupted text and reload. Verify exact saved history without duplicates. Send a third message. Check disconnected GitHub, PR/issue filters, branch availability, Files, Changes, Usage, Metrics, Settings and the terminal. Quit, confirm cleanup and verify a fresh launch contains no prior text. Record direct observations and any skipped steps. Obtain a human walkthrough if automation cannot reach the window. Keep forced-stop timing and crashes in controlled packaged tests.

**Rollback.** Stop only owned sessions and discard their disposable copies. Restore the Tauri 37 implementation, comparison protections, catalog and archived baseline together. Regenerate inventory and restage. Verify disabled ordinary chat, intact standalone streaming and 13 matches with 7 gaps. No schema migration or profile repair.

## Acceptance Criteria

- [ ] Ordinary Development shows **Offline simulated chat** with one durable manual tab, bounded literal Send, visible streaming and subsequent messages.
- [ ] Graceful Stop, Force, duplicate prevention, stale-owner rejection, status transitions, reload, all four crash windows and deterministic teardown pass against disposable SQLite and a packaged arm64 WebView.
- [ ] Ordinary tools and standalone fixtures retain their boundaries. No new native permissions, Electron changes, live access, provider execution or root `src-tauri`.
- [ ] Rust Anything reproduces lifecycle, ordering, cancellation and transcript projections with zero differences and all deliberate faults detected.
- [ ] Only verified `clean.chat` gains `completed-reloaded`. Historical, fabricated and unverified evidence cannot authorize a match. Two identical candidates and both final comparisons prove 14 matches, 6 gaps and zero regressions.
- [ ] All blocking gates, ordinary walkthrough and independent native verification pass. Record `/verify` evidence and technical review.
- [ ] A named human separately approves the disposable security boundary and exact baseline digest. **Production Tauri remains NO-GO.**
