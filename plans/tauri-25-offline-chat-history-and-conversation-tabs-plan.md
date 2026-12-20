# Plan — Tauri 25 offline chat history and conversation tabs

## Ticket / Feature

Open a disposable Harness workspace, switch between saved manual conversations and read the correct transcript after reload or sidecar failure, with Rust Anything checking a Rust implementation against the actual TypeScript rendering logic.

**Planned 2026-12-17.** High complexity. Tauri 25 is complete for disposable profiles. Production Tauri remains **NO-GO**. Electron is authoritative. See the [verified implementation and human security review](../reports/tauri-25-offline-chat-history-and-conversation-tabs-implementation-report.md).

### Scope and decisions

- Add only `npm run tauri:dev -- --fixture-chat` on the existing macOS arm64 development shell. The launcher owns a fresh synthetic profile and worktrees. Reuse the real React panel, supervised Node sidecar, authenticated Rust broker and existing event channel. No production root `src-tauri`.
- Follow the first step of [Tauri 24's backlog](../docs/tauri-route-parity.md#remaining-development-work). Conversation tabs means list, select, switch and restore within the existing panel's lifetime. Show multiple saved manual tabs, an empty workspace and an interrupted conversation. After a full reload guarantee persisted tabs, order and contents. A fresh renderer may select the first tab. No new global or cross-launch selection storage.
- Only two additional public commands. Both require the main window, current authorized generation and an exact plain `{ workspaceId }` request for an active registered synthetic fixture checkout. No renderer-selected paths, context IDs, SQL, profile names, event data or user-supplied transcripts.

| Existing contract | Result | Only permitted incidental writes |
| --- | --- | --- |
| `chat:contexts:list` | Ordered `ChatContextRecord[]` | Bootstrap exactly one `Untitled` tab if empty |
| `chat:history` | `ChatHistory` containing ordered raw turns and events | A viewed workspace transitions from `needs_attention` to `idle` via the status manager |

Startup also reconciles interrupted manual turns on the disposable copy. This is a viewing experience with limited database writes. Imported modes remain strictly read-only and get neither command. No new public event, stream, preload API, native permission or contract. No provider, credentials, user data, task execution, actual Resume, model turn, browser, attachment, tool replay, chat creation by the user, rename, close, fork, clear or plan handoff. Keep those for separate phases.

Rust Anything verifies a pure Rust port of history projection and manual-tab membership. Keep Rust verification tooling outside the app. The runtime keeps the existing TypeScript renderer and Node repositories. Rust enforces IPC scope and validates DTOs. The replay proof does not establish database, UI, crash or performance parity. Require separate evidence below.

## Affected Files

### Read before implementing

All lines refer to the Tauri 24 working tree on rebased tip `23e6831`. Include its uncommitted work when recording the implementation baseline. Preserve unrelated edits and historical baseline pins.

- `AGENTS.md` including Agent chat recovery, `.claude/rules/{security,architecture,conventions}.md` (the checked-in rules), `src/main/{workspace,harness}/AGENTS.md`, `src/renderer/features/chat/AGENTS.md` lines 1–35 and 79–100, and `spikes/tauri-dev-shell/AGENTS.md` lines 9–47 and 174 onward.
- `plans/tauri-migration-plan.md:19–36`, [Tauri 19 verification](../reports/tauri-19-offline-knowledge-search-implementation-report.md), [Tauri 24 report](../reports/tauri-24-main-integration-and-parity-implementation-report.md) and [current inventory](../reports/tauri-route-inventory.md). Tauri 24 passed technical verification and has its own recorded security approval for disposable profiles.
- `src/shared/ipc.ts:274–304,812–818,926–929,1310–1313`, `src/main/ipc/register.ts:2769–2781,2816–2897`, `src/preload/index.ts:79–85,213`, `src/renderer/ipc/index.ts:52–60`. Reuse the frozen shapes and typed errors. No changes to these files.
- `src/main/db/openAtPath.ts:62–73`, `src/main/db/migrations/index.ts:93–141`, `src/main/db/schema.ts:91–128,275–291`, `src/main/db/repos/chatContexts.ts:65–95,183–209`, `turns.ts:85–100,249–260`, `events.ts:33–51,89–99` in that directory and `src/main/harness/turns.ts:55–69,206–212`. Check actual tables, ordering and the parser's warning path.
- `src/main/index.ts:402–426`, `src/main/tauri/devShellWorkspace.ts:556–597,651–681,1586–1598`, `src/renderer/stores/chat.ts:15–33,249–252`, `src/renderer/features/chat/ChatPanel.test.tsx:388–520,813–850`. Preserve existing Electron behavior.
- `scripts/tauri-dev-shell-knowledge-parity.mjs:32–95,144–292`, `spikes/tauri-dev-shell/knowledge-search-rs/`, `scripts/tauri-dev-shell-knowledge-smoke.mjs:9–139`, `scripts/tauri-dev-shell-stage.mjs:640–642` and `spikes/tauri-dev-shell/src-tauri/src/knowledge.rs:132–151`. Reuse the pinned local verification and network denial techniques without changing the Knowledge proof.

### Modify

| Area | Existing paths and anchors |
| --- | --- |
| Launcher | `scripts/tauri-dev-shell.mjs:157–293,509–558,766–809,1059–1102,1914–1980,2106–2140,2241–2249` and `scripts/tauri-dev-shell.test.ts:68–100` for exclusive flags, seed and cleanup |
| Status and session | `src/main/workspace/index.ts:39,194–234,1117–1121` for a shared Electron-free status implementation. `src/main/tauri/devShellSidecar.ts:91–152,382–521,826–1012,1095–1180,1474–1496` and `devShellSidecar.test.ts:293–345` for bootstrap, recovery, authorization and teardown |
| Native shell | In `spikes/tauri-dev-shell/src-tauri/src/`, `supervisor.rs:462–544,910–950,1615–1646,1717–1740`, `broker.rs:220–304,597–655,1176–1345` and `lib.rs:635–748` for launch grant, validation, supervision and smoke |
| Renderer | `src/renderer/ipc/transport.ts:15–29`, `spikes/tauri-dev-shell/src/transport.ts:246–283,361–426,472–527,597–629` and `transport.test.ts:11–54` for private discovery and restrictions. `src/renderer/features/chat/useChat.ts:40–73,116–150` and `ChatPanel.tsx:526–644,688–720,939–1086,1317–1625` for hydration, selection and action gating |
| Workspace tools | `src/renderer/app/AppLayout.tsx:324–335,665–720,856–880,996–1070`, `AppLayout.test.tsx:62–84` and `AGENTS.md:3–11` in the same directory for chat-only workspace controls |
| Tests, docs and commands | `package.json:52–63`, `vitest.config.ts:44–57,86–87`, `scripts/tauri-route-inventory.mjs:12–44`, `reports/tauri-route-inventory.md`, `docs/tauri-route-parity.md:3–30`, `spikes/tauri-dev-shell/{README,AGENTS}.md`, `src/renderer/features/chat/AGENTS.md` and `src/main/workspace/AGENTS.md` |

### Create

- `src/main/workspace/status.ts` for status-only manager code and `src/main/tauri/{devShellChat,devShellChatSeed}.ts` for the session and launcher-only seed. Add adjacent `*.test.ts` files.
- `src/renderer/features/chat/chatHistoryProjection.ts`, `chatHistoryProjection.test.ts` and `ChatPanel.fixture.test.tsx` in the same directory.
- `spikes/tauri-dev-shell/chat-history-rs/` with audited Rust source, Cargo manifest and lock, scratch bridge, replay adapter and independent synthetic fixtures. `scripts/tauri-dev-shell-chat-parity.mjs` and its `.test.ts`.
- `spikes/tauri-dev-shell/src-tauri/src/{chat.rs,chat_smoke.js}` and `scripts/tauri-dev-shell-chat-smoke.mjs` with `.test.ts`.
- `reports/tauri-25-offline-chat-history-and-conversation-tabs-implementation-report.md` for evidence, limits, review and rollback.

## Ordered Tasks

### Task 1 — Freeze the reference behavior and negative tests

- Record HEAD and content digests for the actual dirty-tree reference inputs. Verify the Tauri 24 inventory and review status. Capture the existing Electron behavior with synthetic inputs before extracting pure code. Write failing tests for unavailable chat reads, duplicate bootstrap, late workspace responses, attempted agent actions and startup recovery. Keep the expected results independent of the port.
- Mirror `ChatPanel.test.tsx:388–520,813–850` and `src/main/db/repos/interruptedChats.test.ts:68–128`. Cover two interleaved manual tabs, a second empty workspace, an orphan or scheduled turn, reverted history, equal timestamps, interruption and no session ID. Never run a provider to generate examples.
- Validate the unchanged baseline with `node scripts/tauri-route-inventory.mjs --check` and `node scripts/vitest-electron.mjs run src/main/db/repos/chatContexts.test.ts src/main/db/repos/interruptedChats.test.ts src/main/harness/turns.test.ts src/renderer/features/chat/ChatPanel.test.tsx`. Keep the new red tests separate and document the expected failures.

### Task 2 — Add one isolated launch mode and a real disposable database

- Admit exactly `--fixture-chat`. Reject duplicate, unknown and combined arguments and contradictory programmatic options, including imports, repository inspection, registration, agents, GitHub, Runs and Knowledge. Scrub inherited flags. A private smoke control must require the same launch authority. Pin the grant and database identity before process start. Use authenticated, generation-bound bootstrap and a main-window-only boolean discovery route. Deny activation by renderer input alone.
- The ordinary SQL seed at `scripts/tauri-dev-shell.mjs:776–794` declares version 28 but only creates two tables. For chat only, run the existing migration registry on an empty launcher-owned database using the staged Node ABI and an isolated bundled seeder. Never mark that partial seed current and expect migrations to fill in missing tables. Use repository APIs, a private, bounded, deterministic dataset and real launcher-owned Git registrations for both worktrees. Seed one working workspace with multiple tabs including a stale manual stream and one empty workspace.
- Checkpoint and close before copying once. Pin and hash the immutable source, runtime ownership and checkout identities. Never reseed on sidecar restart. Keep the standard seed unchanged. Require outbound denial for each chat sidecar generation following `knowledge.rs:134`, including an actual policy denial before bootstrap. Do not add an external dependency, permission or runtime addon.
- Validate with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts src/main/tauri/devShellChatSeed.test.ts`. Cover stale markers, symlinks, missing tables, replacement and cleanup after failed setup.

### Task 3 — Recover once and serve the two bounded commands

- After exclusive ownership, before ready, IPC dispatch or scheduling, run `TurnsRepo.reconcileInterruptedChats()` once per sidecar generation. Apply `WorkspaceManager.setStatus` only for affected nonarchived working workspaces, moving them to `needs_attention`. Keep task, orphaned, reverted and completed turns untouched. Start no agent or scheduler. Suppress startup frames before ready and verify recovery from the first workspace read.
- The full manager imports Electron through `../paths`. Extract its existing status-only implementation into an Electron-neutral manager base shared by the full manager and disposable session. Keep the single `setStatus` path and post-commit event semantics. No fake process dependencies, raw status writes or weakened bundle checks. Guard the gap between turn and status writes with one transaction and buffered notifications after commit, or equivalent tested recovery. Abort startup on incomplete reconciliation.
- Mirror `devShellWorkspace.ts:651–681`. Serialize both reads under the session's existing workspace lock. Verify active checkout, registered identity and project before access and before returning. Use `ChatContextsRepo.listOrBootstrap` inside the lock. Race at least two calls against an empty workspace and verify the same ID, position zero and exactly one row after restart.
- Reproduce the Electron view transition via the manager, then call `TurnRecorder.history`. Preserve unreverted turn index order, event timestamp then ID and raw DTOs. Keep contextless turns out of manual tabs. Require only bounded synthetic user and text events and allowlisted metadata. Reject unsupported or corrupt fixture content before a parser can log it. Keep provider IDs and initial-session seeds null. Bound counts and bytes before materialization and enforce a 64 KiB chat response ceiling without silent truncation. Test the limit and one over.
- Validate with `node scripts/vitest-electron.mjs run src/main/workspace/index.test.ts src/main/workspace/status.test.ts src/main/tauri/devShellChat.test.ts src/main/tauri/devShellSidecar.test.ts src/main/db/repos/interruptedChats.test.ts`.

### Task 4 — Verify Rust parity against the original TypeScript

- Extract `historyToTurns` from `useChat.ts:40–73` and the manual tab filter at `ChatPanel.tsx:1077–1082` without changing behavior. Keep the task path separate. The renderer and the TypeScript replay adapter must call the same helpers. Compare against Task 1 results before recording. Preserve absence versus zero, order, inactive contexts, nullable IDs, event boundaries and adjacent text coalescing without mutating inputs.
- Use Tauri 19's verified local Rust Anything 6.1.0 binary, digest, staged Node and private scratch procedure. Fail on mismatched tool, source or recording fingerprints. Record synthetic cases **before** building the Rust port. Use a deterministic bounded serialization with explicit optional fields and lossless UTF-16 units where necessary. Never preset expected results in Rust or precompute tab membership or merged deltas in the adapter.
- Run `record`, `build`, `diff` and `gate` with held-out seed 25. Require at least 24 recorded cases, fresh and perturbed probes and 32 independently constructed valid, unseen inputs. Include multi-tab interleaving, empty/missing selections, same-time events, interrupted turns, zero usage, missing end time, repeated text separated by non-text, emoji and combining characters. Compare with an independent TypeScript check using synthetic history returned by the actual sidecar.
- Require zero mismatches, missing, dropped, invalid or waived cases. Deliberately break context filtering or coalescing in a scratch copy. Require a failed comparison and unchanged reference hashes. Remove all scratch recordings and binaries. No Rust Anything invocation from the launcher and no Rust dependency in Electron or the sidecar.
- Validate with `node scripts/vitest-electron.mjs run src/renderer/features/chat/chatHistoryProjection.test.ts scripts/tauri-dev-shell-chat-parity.test.ts` and the new `npm run tauri:dev:chat:parity` after default staging.

### Task 5 — Connect the authenticated broker and existing renderer

- Mirror `broker.rs:246–304` and `transport.ts:361–426,472–527`. Add a separate chat allowlist. Recheck current owner, fixture, event feed and generation at dispatch and completion. Validate exact keys, selector, workspace ownership, duplicate IDs, turn/event links, ordering, allowed values, counts and byte bounds independently in Node and Rust. Return sanitized typed errors. Reject raw forged requests, stale generations and mixed authorities. Keep the base smoke count at 25.
- Start the chat-mode allowlist from `app:ping`, `project:list`, `workspace:list`, `workspace:get`, the two chat commands and existing status delivery. Trace startup and explicitly enumerate any required existing safe Settings reads in tests. Deny public streams, PTY opening, workspace mutations and provider/account routes at transport, broker and sidecar. Keep private event registration. No general-purpose IPC escape hatch.
- Do not mount unsupported workspace tools in chat mode, even when a saved pane preference is open. `TasksPanel.tsx:443` mounts `TerminalPanel.tsx:514–522`, which opens a tab automatically. Exercise this case in `AppLayout.test.tsx`. Skip scheduled-task hydration in the chat fixture.
- Use the same tab strip and transcript. Ignore late responses on navigation, unmount or generation change. Show bounded loading, empty and retryable failure states. Never display another workspace's cached turns during hydration. Preserve remembered selection only while still valid. Show interrupted status and a short viewing-only explanation. Suppress composer submission, keyboard sends, Resume and editing affordances. Keep Electron's active-tab close, recovery prompt, task tabs and draft behavior unchanged.
- Validate with `node scripts/vitest-electron.mjs run spikes/tauri-dev-shell/src/transport.test.ts src/renderer/app/AppLayout.test.tsx src/renderer/features/chat/ChatPanel.fixture.test.tsx src/renderer/features/chat/ChatPanel.test.tsx src/renderer/features/chat/useChat.extraction.test.tsx src/main/tauri/devShellSidecar.test.ts` and `npm run tauri:dev:typecheck`.

### Task 6 — Prove the packaged workflow and document the limits

- Add `npm run tauri:dev:chat:smoke` following `lib.rs:635–748` and `scripts/tauri-dev-shell-knowledge-smoke.mjs:100–139`. Drive the real packaged debug WebView with a fixed native script. Correlate visible results with authenticated requests and committed state. No test API in the renderer.
- Observe startup recovery before selection, then one viewed-status transition. Switch tabs and workspaces in both directions, verify ordered text and absence of sibling content, open the empty workspace twice, reload and verify stable IDs. Force one sidecar failure with a pending call, prove one failure and zero replay, then explicitly refetch after restart. Verify no duplicate defaults, lost tabs, resumed streams or provider starts. Check stale-owner denial and a second fresh launch.
- Validate exact content-free markers containing only counts, pass flags and fixed categories. Verify network denial, source and worktree digests, process exit, deterministic cleanup and fixture removal on success and failure. No paths, transcript bodies, identifiers, credentials or raw errors in logs, reports or markers.
- Update the route matrix and regenerate the inventory with `node scripts/tauri-route-inventory.mjs --write`. If the baseline is unchanged, expect 46 admitted commands, 6 events and 5 streams, with 192 unavailable routes. Mark both commands fixture-only. Document usage, limited writes, remaining tab actions, proof boundaries, independent evidence and human review status.
- Validate with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-chat-smoke.test.ts scripts/tauri-route-inventory.test.ts` and `npm run tauri:dev:chat:smoke`.

## Execution Strategy

- **Task shape** — Cross-cutting IPC, database recovery, renderer and Rust verification with heightened scrutiny.
- **Pattern** — Parallel implementation after reference capture, followed by evaluator-optimizer review and mandatory independent verification.
- **Agents and ownership** — Lead owns launcher, supervisor, broker integration, transport, configuration, smoke and documentation. One coder owns the session, seed and shared status manager. A second owns renderer extraction and UI. A third owns the verification crate and replay script after the reference is frozen. Independent test author owns new and adjacent TypeScript tests, including unseen inputs. Rust owners maintain their inline tests. A code reviewer audits boundaries and a separate verifier reruns evidence.
- **Orchestration** — Prefer a team if enabled and available, otherwise parallel subagents in waves within available slots. Task 1 precedes all edits. Tasks 2–3 and the independent projection work can overlap after agreeing on the fixture shape. Task 5 integrates them. Task 6 and native staging run serially. Never share mutable recordings or stage concurrent app builds.
- **Rationale** — Separate the reference, implementation and verification so a shared modeling error cannot count as parity.

## Execution Bounds

- Work budget per pass is 30 minutes or 40 tool calls, whichever comes first.
- Stop after 10 minutes without a verified finding or progress.
- Stop after two failed attempts at the same required dependency. Record the exact blocker, last verified step and remaining checks. Missing native execution or pinned tooling leaves that proof pending.

## Validation Gate

Run the focused commands above and these checks from the repository root. Run native commands sequentially on macOS arm64. The chat commands are deliverables of this phase.

```sh
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
node scripts/tauri-route-inventory.mjs --check
cargo fmt --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --check
cargo clippy --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
cargo test --locked --manifest-path spikes/tauri-dev-shell/chat-history-rs/Cargo.toml
npm run tauri:dev:stage
npm run tauri:dev:chat:parity
npm run tauri:dev:chat:smoke
npm run tauri:dev:knowledge:smoke -- --approval
npm run tauri:dev:settings:smoke
npm run tauri:dev:smoke
npm run tauri:dev:stage
test ! -e spikes/tauri-dev-shell/src-tauri/resources/dev-shell/basicsearchreplay_rs.node
bash ci/harness-gates.sh
git diff --check
test ! -e src-tauri
```

Run `/verify` with the focused tests again after the gate. Record capability-file equality, unchanged frozen contracts and preload, independent parity and native reruns, every skip and audit finding. Rollback by closing the shell and omitting the flag. Confirm default launch has no chat authority, staged chat artifacts or retained profile. No live schema migration or rollback is needed.

## Acceptance Criteria

- [x] Exactly two new commands work only for the authorized disposable chat session. Other modes, Electron behavior, frozen contracts, native permissions and the Node sidecar remain intact.
- [x] Two manual conversations switch without leakage, order and Unicode match the reference, and concurrent first opens yield one persisted default tab.
- [x] Startup recovers eligible manual turns once per generation before ready. Status transitions commit before notification. No automatic Resume, agent execution, external services or live data.
- [x] Rust Anything and independent replay match the actual TypeScript helpers exactly. A deliberate fault fails. The verification port stays out of the runtime.
- [x] Packaged DOM, reload, crash, no replay, restart, isolation and cleanup evidence pass. Default launch and prior fixtures retain their behavior.
- [x] All blocking gates, independent verification and technical review pass.
- [x] Sebastian Romero approved the [Tauri 24](../reports/tauri-24-main-integration-and-parity-implementation-report.md#human-security-review-and-closure) and [Tauri 25](../reports/tauri-25-offline-chat-history-and-conversation-tabs-implementation-report.md#human-security-review-and-closure) security boundaries for disposable profiles only. Each approval is recorded separately.
- [x] Production Tauri remains **NO-GO**. No publishing, signing promotion or cutover.
