# Plan — Tauri 27 offline conversation forking and history clearing

## Ticket / Feature

Let developers fork a saved synthetic response into a new tab and clear history for one tab or one workspace in the real Harness renderer. Reuse Tauri 25–26 on native macOS arm64. Keep the supervised Node sidecar responsible for SQLite and use Rust Anything offline to compare deterministic decisions against TypeScript.

**Tauri 27 is complete for disposable profiles only. Production Tauri remains NO-GO.** High complexity. See the [implementation evidence](../reports/tauri-27-offline-conversation-forking-and-history-clearing-implementation-report.md). Electron remains authoritative for live work.

### User workflow and boundaries

Use the exclusive command `npm run tauri:dev -- --fixture-chat-actions`. Choose **Development → Delivery**, fork its final answer, then return to Delivery and clear just that conversation. Research should still show its interrupted turn. Clear the workspace and verify that all tabs remain, with empty transcripts. Changes survive reload and a supervised restart within the launch. Quitting discards the copy.

| Existing command | Exact request | Effect in this fixture |
| --- | --- | --- |
| `chat:contexts:fork` | `{ workspaceId, turnId }` | Select a new, empty `Forked chat` with a server-assigned UUIDv7, next position and an inert synthetic seed derived solely from the eligible persisted turn. Return its `ChatContextRecord`. |
| `chat:clearContext` | `{ workspaceId, contextId }` | Hide only the matching manual tab's unreverted turns. Keep selection, siblings, detached history and the other workspace intact. Return void. |
| `chat:clear` | `{ workspaceId }` | Hide every unreverted turn in that synthetic workspace, including detached turns. Keep tabs, selection and the other workspace intact. Return void. |

- Both clears follow Electron's implementation. Stamp `reverted_at` only where null. Preserve turns, ownership, events, indexes, checkpoints, previous stamps and any pending fork seeds. Never erase rows, renumber, restore history or silently widen a tab clear. Closing still detaches turns under Tauri 26 rules.
- A fork prepares the tab only. Copy no transcript, consume no seed and never create a provider session. Show a short explanation on the empty pending tab. Existing forks survive clearing or closing their source. A hidden or detached source cannot be forked again.
- Keep `--fixture-chat` and `--fixture-chat-edit` unchanged, including their null metadata constraints. Default, imported and all other modes deny these three commands. No tasks, live profiles, user files, real sessions, credentials, provider CLIs, network access, PTY, composer, sending, Resume, new events or streams. Preserve Electron, frozen shared contracts, preload, schema, CSP and the exact three native permissions. No production root `src-tauri`, release, signing, publishing or cutover.

## Affected Files

### Read before implementing

- [Migration decisions](tauri-migration-plan.md#approved-product-and-architecture-decisions), [remaining work](../docs/tauri-route-parity.md#remaining-development-work), [Tauri 25 approval](../reports/tauri-25-offline-chat-history-and-conversation-tabs-implementation-report.md#human-security-review-and-closure) and [Tauri 26 evidence](../reports/tauri-26-offline-conversation-tab-management-implementation-report.md). Prior approvals cover their original scopes only.
- Root `AGENTS.md`, `.claude/rules/{security,architecture,conventions}.md`, `src/main/ipc/CLAUDE.md:63–84`, `src/main/harness/AGENTS.md:20–42`, `src/renderer/app/AGENTS.md:3–6` and the two agreements below.
- `src/shared/ipc.ts:274–304,811–815,925–929`, `src/shared/models.ts:122–169`, `src/main/ipc/register.ts:2783–2808,2845–2871`, `src/preload/index.ts:75–91`, `src/renderer/ipc/index.ts:52–62`. The workspace clear comment says delete. The handler and repository implement soft clearing. Keep the frozen contract untouched.
- `src/main/harness/turns.ts:206–234`, `src/main/db/repos/turns.ts:85–143,203–215,235–285`, `src/main/db/repos/chatContexts.ts:38–94,127–183`, `src/main/tauri/devShellWorkspace.ts:651–688`. Mirror the real recorder, tab creation, transaction and checkout guard. `getById` alone also finds reverted turns.
- `src/renderer/features/chat/useChat.ts:311–323`, `chatHistoryProjection.ts:6–49`, `chatTabSelection.ts:1–32`, `TurnActions.tsx:95–106,173–192`, `ChatPanel.test.tsx:4747–4997,6470–6554`. The live clear helper can fall back to a whole workspace. Keep explicit scopes in this fixture.
- `scripts/tauri-dev-shell-chat-edit-parity.mjs:35–104,108–218,221–307`, `spikes/tauri-dev-shell/chat-tabs-rs/{encode.ts,replay.ts,sidecar.mjs,src/port.rs}`, `scripts/tauri-dev-shell-chat-edit-smoke.mjs:6–69` and `spikes/tauri-dev-shell/src-tauri/src/chat_edit_smoke.js:1–50` supply the offline comparison and packaged proof patterns.

### Modify

- `scripts/tauri-dev-shell.mjs` and its tests for the exclusive mode, staging, evidence and cleanup. Register scripts and tests in `package.json:58–61`, `vitest.config.ts:51–54` and ignore the new verification target in `.prettierignore:13–14`.
- `src/main/tauri/devShellChatSeed.ts`, `devShellChat.ts`, `devShellSidecar.ts` and adjacent tests for exact fixture metadata, private bootstrap, ownership and serialized mutations.
- Under `spikes/tauri-dev-shell/src-tauri/src/`, update `lib.rs`, `supervisor.rs`, `broker.rs`, `chat.rs` and `chat_edit.rs` for registration, supervision, scoped validation and smoke dispatch. Preserve older validators.
- `src/renderer/ipc/transport.ts:20–21`, `spikes/tauri-dev-shell/src/transport.ts` and its tests. Update the shared `src/renderer/features/chat/{ChatPanel,Transcript}.tsx` and renderer tests.
- `scripts/tauri-route-inventory.mjs:26–29,82–105`, its test at lines 28–43, generated `reports/tauri-route-inventory.md`, `docs/tauri-route-parity.md:17–36`, `spikes/tauri-dev-shell/{README.md,AGENTS.md}` and `src/renderer/features/chat/AGENTS.md`.

### Create

- `src/main/tauri/devShellChatActions.ts` for pure decisions used by the real session, `devShellChatActions.test.ts` for decision and SQLite tests, and `src/renderer/features/chat/ChatPanel.fixtureActions.test.tsx`.
- `spikes/tauri-dev-shell/src-tauri/src/{chat_actions.rs,chat_actions_smoke.js}` for the broker's new checks and a fixed WebView driver.
- `spikes/tauri-dev-shell/chat-actions-rs/` for a locked comparison crate, adapters, synthetic cases and SQLite samples. Add `scripts/tauri-dev-shell-chat-actions-{parity,smoke}.mjs` and matching `.test.ts` files.
- `reports/tauri-27-offline-conversation-forking-and-history-clearing-implementation-report.md` for evidence, review, limitations and rollback.

## Ordered Tasks

### Task 1 — Capture Electron and Tauri 26 behavior

- Record HEAD, actual working-file hashes, capability digest, baseline inventory and both previous approvals. Preserve unrelated work. Confirm local staged Node and pinned Rust Anything availability. Keep source, fixtures and recordings local.
- Mirror `src/main/ipc/register.tasks.test.ts:346–358,383–431`, `src/main/db/repos/turns.test.ts:155–174,285–319` and `src/main/tauri/devShellChatEdit.test.ts:93–162,226–339`. Capture real handler results and before/after rows for both providers, null model, active conflicts, pending forks, scoped clear, detached history and repeat clear. Separate Electron's behavior from stricter fixture admission. Write independent failing tests for missing Tauri actions before wiring them.
- Validate with `node scripts/tauri-route-inventory.mjs --check` and `node scripts/vitest-electron.mjs run src/main/ipc/register.tasks.test.ts src/main/db/repos/turns.test.ts src/main/db/repos/chatContexts.test.ts src/main/harness/turns.test.ts src/main/tauri/devShellChatEdit.test.ts src/renderer/features/chat/ChatPanel.test.tsx src/renderer/features/chat/ChatPanel.fixtureEdit.test.tsx`.

### Task 2 — Admit one isolated launch and synthetic source

- Follow `scripts/tauri-dev-shell.mjs:160–168,524–572,1098–1129,1953–2000,2313–2328,2463–2470,2779` and `supervisor.rs:485–605,2060–2069`. Normalize the single public flag internally to chat + edit + actions. Reject duplicates, combined modes, inherited or accessor overrides and unauthenticated smoke controls. Scrub inherited grants. Require a third exact private marker, pin ownership, mode, no-follow identity and contents alongside the first two before spawn and each restart.
- Reuse the two launcher-owned worktrees, fresh migrated synthetic source, checkpoint, single disposable runtime copy, network denial and one supervised restart. Never reseed on reload or recovery. Extend authenticated bootstrap in `devShellSidecar.ts:157–159,466–544,1019–1026`. Deny partial or inconsistent grants at each layer.
- In `devShellChatSeed.ts:12–67,71–97` keep Research turns 0 and 2, including interrupted recovery, and the Empty workspace. Only the new fixture gives completed Delivery turn 1 a fixed, unmistakably synthetic Codex session and model. Use an alternate fixed Claude Code tuple with a null model in controlled tests. Bind the expected tuple to the fixture, never to renderer input. No ambient or real provider identifiers. No raw seed, transcript, labels, paths or identifiers in output or evidence.
- Validate with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellChat.test.ts` and `npm run tauri:dev:typecheck`.

### Task 3 — Enforce fork and clear semantics inside Node

- Extend `devShellSidecar.ts:105–113,1230–1280,1485–1489` and `devShellChat.ts:19–49,79–148,357–406,417–558`. Use a separate three-command set. Require main owner and current authenticated session. Accept exact own data properties, known workspace selectors and canonical UUIDv7 IDs only. Reject additional fields including session, provider, model, label, scope or confirmation overrides. Return sanitized typed errors and wire null for void.
- Preserve pre-ready `reconcileInterruptedChats()` once per generation with status changes through the shared manager. Extend `checkStorage` at lines 155–245 in the actions mode to bound and verify all rows, including reverted and detached ones, before reads, after writes and on restart. Enforce exact original identities and allowed metadata combinations, valid manual ownership and absence of scheduled-task edges. Keep eight tabs per workspace, 256-byte labels, 32 turns, 128 events, 4 KiB event text and 64 KiB responses. Fail closed on extra, malformed or foreign data.
- Serialize list, history, edits and actions under `withFixtureWorkspace`. Inside one transaction recheck checkout, project, workspace, current membership and applicable active-turn conflicts. Verify again before commit. Publish membership or buffered status only after commit. No new mutation notifications.
- Compute eligibility and affected IDs from the bounded persisted snapshot using the pure helper. Fork only the latest visible turn of its **own** manual context, completed with a final answer, exact synthetic seed and no completed plan. Deny stale, reverted, detached, interrupted, active, task, foreign and over-capacity requests. Use `ChatContextsRepo.create` with `forkSession: true` and authoritative initial session, harness and nullable model. Use the existing next position. Ordinary creates remain unseeded. Never call `claimForkSeed`.
- Invoke transaction-bound `TurnRecorder.clearContext` or `.clear` on explicit scope. Check actual changed rows against the predicted set before commit. Repeated clears on valid empty targets are harmless. Test interleaved clear/fork, close/fork, simultaneous final slots, checkout substitution, failed commit, repeated clears with distinct clocks and restart. Compare full persisted rows, events, next index, latest session lookup and visible history, including close-before-clear and clear-before-close.
- Validate with `node scripts/vitest-electron.mjs run src/main/tauri/devShellChatActions.test.ts src/main/tauri/devShellChatEdit.test.ts src/main/tauri/devShellSidecar.test.ts src/main/db/repos/interruptedChats.test.ts`.

### Task 4 — Verify deterministic behavior with Rust Anything

- Follow the Tauri 26 parity driver and `chat-tabs-rs/sidecar.mjs:21–87`. Check the TypeScript helper from Task 3 against Task 1's observations before recording. Compare eligible source and derived seed, next position, clear target IDs and surviving ordered visible turn IDs. Feed raw bounded synthetic rows, tab order and selectors to both implementations. Neither adapter may decide eligibility, order, target membership or scope. Exclude wall clocks, random IDs, SQL, UI and process operations from the port.
- Use pinned local Rust Anything 6.1.0, verified staged Node 22.12.0, private scratch, offline Cargo and a locked verification-only crate. Run `bridge` and `record` before building the Rust candidate. Pin source, inputs, recording and lock hashes. Run `build`, `diff` and `gate` with held-out seed 27. Preserve nulls, absence, IDs, order and sparse positions. Leave the Tauri 25–26 reference hashes intact.
- Require at least 32 recordings, both fresh and perturbed probes, 32 distinct valid independent unseen cases and real SQLite samples covering each command. Include both providers, missing metadata, newer interrupted siblings in the same tab, newer turns in another tab, prior clears, detached rows, foreign ownership, duplicate labels, capacity and empty sets. Check actual session outcomes directly against stored rows independently of the adapter. Distinguish expected denials from malformed probes.
- Require zero mismatches, missing, invalid, dropped, accepted differences or waivers. Deliberately broaden one tab clear to the workspace and allow a reverted fork in separate scratch mutations. Both must fail comparison for the expected cases. Verify unchanged reference hashes and remove scratch files. Keep Rust Anything, replay code and native addons out of the application and staging.
- Validate with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-chat-actions-parity.test.ts`, then `npm run tauri:dev:stage` and `npm run tauri:dev:chat:actions:parity`.

### Task 5 — Bind actions to a verified tab list and history

- Extend `broker.rs:140–152,191–198,266–273`, `supervisor.rs:1077–1151`, `chat.rs:43–159` and `chat_edit.rs:29–61,128–267`. Mirror the private discovery and transport checks in `spikes/tauri-dev-shell/src/transport.ts:155–202,294–303,448–474,571–643`. Advertise the optional actions hint only with positive chat and edit discovery. Hints never authorize operations. Reject forged calls independently in transport, Rust and Node. Ambiguous discovery must not enable general tools.
- Retain the four base reads, global null Settings read, chat reads, three Tauri 26 edits and private status feed. Deny everything else except the three scoped actions. Confirm main window, registration, generation and workspace before queuing, dispatch and completion. Reject stale ownership even if IDs are reused. Require an authenticated list followed by validated history before allowing actions. Pin seeded tab, turn and event IDs and exact fixture metadata across reloads and restarts. Retain only bounded identity and state information. Reject arbitrary subsets, ID reuse, revived turns and unexpected metadata.
- **A tab list cannot acknowledge a clear.** Tauri 26 removes pending changes on list readback. For this mode retain the pending operation per workspace until the matching list **and history** validate together. Allow those reads while pending and block further writes in that workspace. Verify a fork adds exactly one allowed empty row with matching seed and unchanged history. A clear leaves tabs unchanged and removes exactly its visible targets. Account separately for detached rows in Node and the database proof.
- After a lost acknowledgement, invalidate active authority while preserving the last verified snapshot and pending change. On fresh reads accept only the previous state or the exact authorized transition. Acknowledged writes require the latter. Reject partial, reordered or unrelated changes. Never resend the mutation. Keep other workspaces usable. Test reload, stale completion, malformed responses, duplicate dispatch and recovery after each operation.
- Validate with `node scripts/vitest-electron.mjs run spikes/tauri-dev-shell/src/transport.test.ts src/main/tauri/devShellSidecar.test.ts`, `npm run tauri:dev:typecheck` and `cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml`.

### Task 6 — Connect the real chat panel

- Follow `ChatPanel.tsx:538–558,587–596,653–714,1034–1074,1166–1185,1664–1729` and `Transcript.tsx:1395–1415,1433–1458,1512–1520`. Keep `useChat(null)`, local fixture snapshots and the read-only transcript without a workspace prop. Add a narrowly scoped Fork button at the eligible response boundary. Reuse the real eligibility predicate. Keep speech, slash loading, tools, task hydration, plan execution and live composer controls unavailable.
- Use the guarded fixture mutation path, re-list and refresh history, then select the validated new ID via the Tauri 26 selection helper. Disable Fork when busy or at capacity. Repeated intentional forks after refresh may create separate tabs. Suppress double clicks and stale completions. Allow rename and close of pending forks without consuming their seeds.
- Provide distinct **Clear this conversation** and **Clear workspace history** controls. Show scope and consequences in accessible in-app confirmation dialogs with Cancel focused, Escape and focus restoration. Disable empty scopes in the UI. Capture workspace, tab and request identity, dismiss stale dialogs on navigation or selection change and never derive workspace scope from a missing tab. No mutation on cancellation. Preserve selection after clear.
- Announce success only after authoritative refresh. On ambiguity hide stale content and offer a read-only refresh. Test A → B → A, unmount, retry, interrupted and plan responses, keyboard navigation, disabled states and no sibling content or unintended IPC. Mirror `ChatPanel.fixtureEdit.test.tsx:107–260` and keep Electron behavior intact.
- Validate with `node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel.fixtureActions.test.tsx src/renderer/features/chat/ChatPanel.fixtureEdit.test.tsx src/renderer/features/chat/ChatPanel.fixture.test.tsx src/renderer/features/chat/ChatPanel.test.tsx src/renderer/features/chat/TurnActions.test.tsx src/renderer/app/AppLayout.test.tsx`.

### Task 7 — Prove recovery, isolation and rollback in the packaged shell

- Mirror `lib.rs:699–726`, `broker.rs:1259–1345`, `devShellSidecar.ts:852–873` and `scripts/tauri-dev-shell.mjs:1895–1949,2604–2649`. Use fixed packaged WebView steps and authenticated first-generation barriers only. No public fault injection, arbitrary scripts or sleep-based assertions.
- Exercise six fresh launches, one per command and crash window. Interrupt immediately before commit or after commit before reply, with nonempty targets so each outcome is observable. Require one failed outstanding call, one restart, stale feed denial, explicit refresh and zero automatic replays. Check the exact original or committed result, including one child after a committed fork. Count dispatched writes independently.
- Across the runs prove the opening workflow, both cancellations, surviving siblings, retained pending seeds, closed-source denial, detached turns covered by workspace clear, workspace switching, reload and fresh launch reset. After process exit compare the runtime database with a private copy of the checkpointed source. Account for startup recovery and viewed status. Verify expected timestamps, unchanged row identities and events, retained seeds and no other changes. Never open the original source for the proof.
- Check network denial on each generation, unchanged source and checkouts, deterministic shutdown, setup failure cleanup and zero residue. Emit exact content-free counts and fixed categories only. Exercise the literal public command once and record actual observation limits. Roll back by quitting and omitting the flag. No schema or user data rollback.
- Document the scope, checks, skips, audit findings and independent results. Regenerate with `node scripts/tauri-route-inventory.mjs --write`. With the current baseline, 49 restricted commands become 52, events stay at six and streams at five. Unavailable routes fall from 189 to 186. Default smoke stays at 25.
- Validate with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-chat-actions-smoke.test.ts scripts/tauri-route-inventory.test.ts` and `npm run tauri:dev:chat:actions:smoke`.

## Execution Strategy

- **Task shape** — Cross-cutting and high risk across IPC, synthetic checkout identity, process supervision, SQLite mutations and packaged verification.
- **Pattern** — Parallel implementation by module followed by evaluator-optimizer review and independent verification.
- **Agents and ownership** — Lead owns launcher, Rust broker and supervisor, transport, native smoke, configuration, inventory and docs. Database coder owns Node seed, bootstrap, session and pure decisions. Renderer coder owns ChatPanel and Transcript. Parity coder owns the comparator and parity script. Independent test author owns TypeScript tests and unseen cases. Rust owners write inline tests. Separate code reviewer and verifier audit the final integration.
- **Orchestration** — Prefer a team if enabled and available at implementation time, otherwise use parallel subagents in waves. Freeze Task 1 and agree on fixture tuples and readback transitions first. Split Tasks 2–3, 5 and 6 by ownership. Record the actual helper before porting in Task 4. Integrate before Task 7. Serialize every staging and native run.
- **Rationale** — Independent expected results guard against matching the same mistake in both languages. Database and native checks separately establish atomicity and recovery.

## Execution Bounds

- Budget each pass for 30 minutes or 40 tool calls, whichever comes first.
- Stop after 10 minutes without a verified finding or progress.
- After two failed attempts at the same required dependency, record the blocker, last verified result and remaining checks. Leave unavailable native or parity evidence pending.

## Validation Gate

Run the task checks and then the following from the repository root on native macOS arm64. Keep staging exclusive and restore default resources at the end.

```sh
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
node scripts/tauri-route-inventory.mjs --check
cargo fmt --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --check
cargo clippy --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
cargo fmt --manifest-path spikes/tauri-dev-shell/chat-actions-rs/Cargo.toml --check
cargo test --locked --manifest-path spikes/tauri-dev-shell/chat-actions-rs/Cargo.toml
npm run tauri:dev:stage
npm run tauri:dev:chat:parity
npm run tauri:dev:chat:edit:parity
npm run tauri:dev:chat:actions:parity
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

Compare the entire capability directory and CSP against the pre-change snapshot. The current main capability SHA-256 is `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2`. Run `/verify` after the gate, naming the focused regression cases and demonstrating the workflow. Require independent parity and packaged reruns, technical review and a separate named human security review before closure.

## Acceptance Criteria

- [x] Only the new exclusive disposable mode gains the three frozen commands. Older modes, Electron, permissions, contracts, preload and schema remain unchanged.
- [x] A valid fork selects one persisted empty child with the exact inert seed. Ineligible, stale, forged and over-capacity requests cannot write. No provider execution or seed consumption.
- [x] Both clear scopes are separately confirmed, cancelable, idempotent and transactional. History and latest-session reads exclude reverted turns. Raw turns, events, checkpoints, previous stamps and pending forks survive.
- [x] Authoritative list and history agree after navigation, reload and all six crash cases. No unauthorized visibility, lost committed changes or repeated writes.
- [x] Rust Anything matches the actual TypeScript decisions and unseen cases. Both deliberate mismatches fail. Independent SQLite comparisons pass. Verification tools stay outside runtime.
- [x] Public CLI, packaged UI, network denial, deterministic shutdown, cleanup, prior-mode regressions, blocking gates, independent verification and technical review pass.
- [x] Sebastian Romero approved the [Tauri 27 security boundary](../reports/tauri-27-offline-conversation-forking-and-history-clearing-implementation-report.md#human-security-review-and-closure) for disposable profiles only.
- [x] Production Tauri remains **NO-GO**. No live data, production root, publication or cutover.
