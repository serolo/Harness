# Plan — Tauri 26 offline conversation tab management

## Ticket / Feature

Let a developer create, rename and close manual conversation tabs in the existing Harness renderer on a disposable macOS arm64 profile. Preserve the saved turns, selection behavior and isolation proven in Tauri 25. Use Rust Anything to check deterministic tab behavior against the real TypeScript implementation.

**Tauri 26 is complete for disposable profiles only. Production Tauri remains NO-GO.** High complexity. See the [implementation evidence and human security review](../reports/tauri-26-offline-conversation-tab-management-implementation-report.md#human-security-review-and-closure). Electron stays authoritative for live work. The supervised Node sidecar keeps SQLite ownership. Rust enforces the broker boundary. The Rust comparison runs outside the application.

### Scope and defaults

| Launch | Allowed behavior |
| --- | --- |
| `npm run tauri:dev -- --fixture-chat-edit` | New exclusive mode. Reuse Tauri 25's fresh two-workspace fixture, offline policy, startup recovery, history, tab list and status delivery. Add exactly the three commands below. |
| `npm run tauri:dev -- --fixture-chat` | Preserve the approved viewer. Only the existing recovery, viewed status and empty-list bootstrap may write. No editing controls or write grant. |
| Default, imported profiles and all other fixtures | Preserve existing behavior. Deny all three new routes even if invoked directly. |

| Frozen command | Accepted request in the editing fixture | Required result |
| --- | --- | --- |
| `chat:contexts:create` | Exact plain object with `workspaceId`, optional string `label`, and `initialSessionId` absent or null | Return the persisted manual record with a new server ID and next position. Select it. No session, model, harness or fork seed. |
| `chat:contexts:rename` | Exactly `contextId` and string `label` | Commit the trimmed nonblank label. Preserve ID, position, selection and turns. Return void. |
| `chat:contexts:close` | Exactly `contextId` | On confirmation detach its turns, delete its row and ensure a replacement if empty, in one transaction. Return void. Retain all turns and events. |

- Retain the eight-tab limit per workspace. Propose a 256-byte UTF-8 limit on raw labels, with the same bound on stored labels. Reject malformed Unicode, NUL, control characters and multiline input. Preserve Unicode and duplicate labels. Never truncate or use a label as identity. Omitted or whitespace-only create labels become `Untitled`. The existing inline editor maps blank input to `Untitled` before sending. A raw blank rename remains invalid.
- Edits survive a WebView reload or sidecar restart inside this launch. Fresh launch starts from the original fixture. Preserve valid remembered selection during navigation. A fresh renderer may select the first tab.
- No sending, agent execution, Resume, forks, clearing, transcript editing, task tabs, PTY, provider access, browser, attachments, external services, new public events or streams. No live profiles, imported writes, schema change, production root `src-tauri`, signing, publishing or cutover. Preserve frozen shared contracts, preload, Electron behavior and all three existing native permissions.

## Affected Files

### Read before implementing

- [Migration decisions](tauri-migration-plan.md#approved-product-and-architecture-decisions), [Tauri 24 approval](../reports/tauri-24-main-integration-and-parity-implementation-report.md#human-security-review-and-closure), [Tauri 25 evidence and approval](../reports/tauri-25-offline-chat-history-and-conversation-tabs-implementation-report.md), [workflow backlog](../docs/tauri-route-parity.md#remaining-development-work) and [route inventory](../reports/tauri-route-inventory.md). Both approvals cover their original disposable scopes. Tauri 26 has a separate approval.
- Root `AGENTS.md`, the checkout's `.claude/rules/{security,architecture,conventions}.md`, `spikes/tauri-dev-shell/AGENTS.md:8–22`, `src/renderer/{app,features/chat}/AGENTS.md` and `src/main/ipc/CLAUDE.md:63–84`.
- `src/shared/ipc.ts:274–304`, `src/main/ipc/register.ts:2816–2845,2873–2901`, `src/preload/index.ts:75–91` and `src/renderer/ipc/index.ts:52–62` define the Electron reference and typed error boundary. Reuse the existing channels unchanged.
- `src/main/db/repos/chatContexts.ts:59–136,183–207`, its tests at lines 60–152 and 262–366, `src/main/tauri/devShellWorkspace.ts:651–688` and `src/main/tauri/devShellChatSeed.ts:71–97` define ordering, transactional close, checkout serialization and the migrated seed.
- `src/renderer/features/chat/ChatPanel.tsx:621–679,973–1111,1397–1465,1510–1564` and `ChatPanel.test.tsx:4295–4325,4527–4677,5693–5738` cover the real tab UI. Mirror `src/renderer/features/terminal/TerminalPanel.tsx:407–449,676–690` for Tauri confirmation.
- `scripts/tauri-dev-shell-chat-parity.mjs:44–100,134–211,238–281`, `spikes/tauri-dev-shell/chat-history-rs/{encode.ts,replay.ts,sidecar.mjs,src/port.rs}` and `scripts/tauri-dev-shell-chat-smoke.mjs:6–58` supply verification patterns. Retain the Tauri 25 reference fingerprints and viewer driver.

### Modify

- `scripts/tauri-dev-shell.mjs` and its test for admission, bootstrap, staging and teardown. `package.json:58–59`, `vitest.config.ts:37–59` and `.prettierignore:13` for dedicated checks and generated target exclusion.
- `src/main/db/repos/chatContexts.ts` and its test for a transaction-aware close operation. `src/main/tauri/devShell{Chat,Sidecar}.ts` and adjacent tests for scoped reads and writes.
- Within `spikes/tauri-dev-shell/src-tauri/src/`, update `chat.rs`, `supervisor.rs`, `broker.rs` and `lib.rs` for grants, validation, dispatch, recovery and smoke. Include Rust tests.
- `src/renderer/ipc/transport.ts:20`, `spikes/tauri-dev-shell/src/transport.ts` and its tests, `src/renderer/features/chat/ChatPanel.tsx` and adjacent renderer tests. Retain the shared panel and existing read-only transcript.
- `scripts/tauri-route-inventory.mjs:26,82–142`, its test, `reports/tauri-route-inventory.md`, `docs/tauri-route-parity.md`, spike README and working agreement, and the chat working agreement.

### Create

- `src/renderer/features/chat/chatTabSelection.ts`, `chatTabSelection.test.ts` and `ChatPanel.fixtureEdit.test.tsx` for shared pure decisions and UI regression tests.
- `src/main/tauri/devShellChatEdit.test.ts` and `spikes/tauri-dev-shell/src-tauri/src/chat_edit.rs` for database coverage and separate editing validation.
- `spikes/tauri-dev-shell/chat-tabs-rs/` with a locked verification crate, adapter, fixtures, independent cases and session comparison. Add `scripts/tauri-dev-shell-chat-edit-{parity,smoke}.mjs`, corresponding `.test.ts` files and `spikes/tauri-dev-shell/src-tauri/src/chat_edit_smoke.js`.
- `reports/tauri-26-offline-conversation-tab-management-implementation-report.md` for evidence, limitations, rollback and human review.

## Ordered Tasks

### Task 1 — Capture the reference before extraction

- Record HEAD and SHA-256 hashes of the actual working files used as references, including uncommitted Tauri 25 work. Confirm both separate approvals, the route inventory, capability digest, staged Node and pinned local Rust Anything availability. Never upload repository files or transcripts.
- Freeze expected Electron behavior for restored selection, new tabs, inline rename, cancellation, active middle and end closes, inactive close and last-tab replacement. Cover duplicate labels, sparse positions, interrupted turns and retained history. Capture the original outputs before changing the helpers.
- Independently write red tests for edit admission, stale selection, double bootstrap, close rollback, restart and the public CLI handoff. Separate those expected failures from the passing baseline.
- Validate with `node scripts/tauri-route-inventory.mjs --check` and `node scripts/vitest-electron.mjs run src/main/db/repos/chatContexts.test.ts src/main/ipc/register.tasks.test.ts src/main/tauri/devShellChat.test.ts src/renderer/features/chat/ChatPanel.test.tsx src/renderer/features/chat/ChatPanel.fixture.test.tsx`.

### Task 2 — Authorize one disposable editing session

- Mirror `scripts/tauri-dev-shell.mjs:158–170,517–567,1085–1186,1880–1915,2228–2235,2650–2682` and `supervisor.rs:472–550,1752–1809,1900–1902`. Normalize the single public flag to chat plus an explicit editing grant internally. Reject duplicates, combined flags, conflicting programmatic options, inherited accessors and private smoke controls outside their mode. Scrub inherited grants. Test the actual CLI options passed to the launcher.
- Require a private, exact launcher marker for edits alongside the base grant. Check owner, permissions, links and identity before spawn and each restart. Reuse Tauri 25's migrated copy, two registered checkouts, pinned database identity and network denial for every sidecar generation. No reseeding on restart. Fail closed on missing, replaced, malformed or conflicting grants.
- Extend authenticated bootstrap at `src/main/tauri/devShellSidecar.ts:458–535,970–973`. Keep `disposableFixtureChat` true for both fixtures. Expose a separate optional edit hint only after positive private discovery for the main renderer. Ambiguous discovery must never enable writes or fall back to general tools. The renderer cannot grant access.
- Validate with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts src/main/tauri/devShellSidecar.test.ts spikes/tauri-dev-shell/src/transport.test.ts` and `npm run tauri:dev:typecheck`.

### Task 3 — Serialize edits and preserve history in Node

- Extend the chat-only allowlist and dispatch at `devShellSidecar.ts:1176–1224,1310–1325,1427–1431`. Require the edit grant, current generation and main owner. Narrow exact request keys and values in Node independently of Rust. Emit sanitized typed errors without raw repository details. Encode successful void results as wire null.
- Mirror `devShellChat.ts:73–137,139–194,234–310`. Keep the fixed viewer label check. For edit sessions validate bounded dynamic labels at startup and on every operation, including stored byte lengths before materializing rows. Preserve the 64 KiB result ceiling, eight contexts, 32 turns, 128 events, event limits, original synthetic metadata and active checkout checks. Reject invalid rows without logging them.
- Rename and close carry only a context ID. Resolve its workspace from authoritative membership, then re-read and verify the row under `withFixtureWorkspace` and inside the transaction. Require the same active synthetic project, workspace and checkout before commit. Reject task, foreign, unknown and stale targets. Never accept a workspace override or update turns linked from another workspace.
- Serialize reads, list bootstrap and mutations under the same queue. Check capacity and calculate the next position inside the create transaction. Preserve gaps. Rename only the matching label. A rename that loses a close race must return a sanitized failure. A duplicate close of a previously authorized, already closed tab in the same session is a no-op. Bound any receipts and invalidate them on ownership change.
- `ChatContextsRepo.close` opens a transaction. Extract its update-and-delete body into a reusable transaction-aware operation. Keep Electron's wrapper and active-turn handling intact. In the edit fixture use one outer transaction to detach turns, delete the tab, run `listOrBootstrap` if empty, validate and commit. Avoid nested Kysely transactions. Do not delete turns or events. Return only visible manual history, excluding detached turns.
- Preserve once-per-generation pre-ready recovery and post-commit status delivery. No new mutation events. Test simultaneous creates at capacity, concurrent lists and last close, duplicate close, stale rename, foreign links, invalid labels, checkout replacement and injected failures between each write. Compare exact rows and events before and after rollback and restart.
- Validate with `node scripts/vitest-electron.mjs run src/main/db/repos/chatContexts.test.ts src/main/tauri/devShellChat.test.ts src/main/tauri/devShellChatEdit.test.ts src/main/tauri/devShellSidecar.test.ts src/main/db/repos/interruptedChats.test.ts`.

### Task 4 — Check deterministic tab decisions with Rust Anything

- Extract the actual TypeScript decisions at `ChatPanel.tsx:653–657,993–996,1059–1082,1090–1110`. Use the same helpers in the panel and replay adapter. Compare the extracted functions with Task 1 outputs first. Cover restored selection, successful create selection, rename display normalization and fallback after a close. Keep I/O, confirmation, UUID generation, timestamps and persistence outside the port.
- Use Tauri 25's pinned local Rust Anything 6.1.0 binary and digest, verified Node 22.12.0 archive, private scratch directory and locked dependencies. Record the synthetic TypeScript results before building the Rust port. Pin source, input, recording and lock hashes. Preserve order, nulls, absence and UTF-16 units. Supply the raw tab order, action, active and remembered IDs. Do not precompute fallback, membership or normalized text in the adapter.
- Run `record`, `build`, `diff` and `gate` with held-out seed 26. Require at least 24 recordings, fresh and perturbed probes and 32 independent valid unseen cases. Include duplicate names, gaps, missing remembered tabs, stale duplicate close, first/middle/end/inactive/last close, combining characters, emoji and JS whitespace edge cases. Compare real disposable session snapshots with the renderer helpers directly, bypassing the adapter for expected values.
- Require zero differences, invalid, dropped, missing or waived probes. Deliberately select the wrong neighbor in scratch, require a failing comparison, verify unchanged reference hashes and remove scratch files. No Rust Anything dependency or replay binary in the app, sidecar or staging.
- Validate with `node scripts/vitest-electron.mjs run src/renderer/features/chat/chatTabSelection.test.ts scripts/tauri-dev-shell-chat-edit-parity.test.ts`, then `npm run tauri:dev:chat:edit:parity` after default staging.

### Task 5 — Connect the broker and shared tab strip

- Extend `broker.rs:140–149,241–269,652–654`, `supervisor.rs:1027–1062,1240–1283` and `spikes/tauri-dev-shell/src/transport.ts:243–246,391–405,502–567`. Enforce the same three commands, exact keys, byte limits, UUID selectors and null-only session rule at each boundary. Keep the four base reads, global null Settings read, chat reads and private status feed. Deny all other operations, public streams and forged calls.
- Preserve `chat.rs:43–148` for the original viewer. Its fixed labels, immutable tab pair and three contiguous turns cannot validate edited lists. For editing, bind targets to the current main feed registration, process generation and validated workspace list. Capture the initial seeded context identities before edits. Retain those pins across restarts. Bind new IDs only from validated list or create results. Validate ownership, unique IDs, ordered sparse positions, allowed metadata and exact response shape. Validate surviving seeded turns by original index and context ID, including indices 0 and 2 together, only index 1, or none. New tabs can never inherit a closed transcript.
- Serialize edit dispatch and refresh membership after writes. Reject stale registration or process changes at dispatch and completion, including reused feed IDs. Invalidate mutable membership on reload, restart or ambiguous acknowledgement. Require a fresh validated list before editing again. A lost reply can mean a committed write. Refetch authoritative state without resending the mutation. No new shared payload fields.
- Reuse the existing New, double-click, keyboard rename and close controls. Keep the inactive History button, task hydration, composer, Resume, tools and saved terminal pane unavailable. Show a concise editing-mode notice. Enter and blur commit once, Escape cancels. Use an accessible Tauri in-app confirmation with Cancel focused and Escape support. Preserve Electron's confirmation and close behavior.
- Guard asynchronous results with workspace, mount and request identity, including A → B → A navigation. Dismiss stale dialogs and reject repeated submissions. Adopt server results only after success. Closing the active tab selects its successor, then predecessor. Closing an inactive tab preserves selection. Re-list after final close to adopt the sidecar's replacement. Never issue Electron's extra create in this path. On ambiguous failure offer a read-only refresh, with no stale or sibling transcript displayed.
- Validate with `node scripts/vitest-electron.mjs run spikes/tauri-dev-shell/src/transport.test.ts src/renderer/features/chat/ChatPanel.fixtureEdit.test.tsx src/renderer/features/chat/ChatPanel.fixture.test.tsx src/renderer/features/chat/ChatPanel.test.tsx src/renderer/app/AppLayout.test.tsx` and `npm run tauri:dev:typecheck`.

### Task 6 — Prove the packaged workflow and rollback

- Mirror `lib.rs:699–718`, `broker.rs:1226–1290` and the controlled-input pattern at `knowledge_approval_smoke.js:23–32`. Use a separate fixed packaged WebView driver. Keep `chat_smoke.js` checking New is absent in viewer mode. No renderer test API or arbitrary script input.
- Exercise two fresh launches. Correlate DOM state, authenticated request counts and persisted data. Create, rename, cancel rename and close, confirm active and inactive closes, close a populated tab, switch workspaces, close the last tab, reload, then verify stable surviving IDs, exactly one replacement and no reattached turns. Confirm unchanged historical turn and event counts independently of the filtered UI.
- Exercise process loss before commit and after commit before acknowledgement with deterministic smoke-only barriers. Check rollback in the first case and exactly one durable result in the second. Verify one failed outstanding call, zero automatic write replays, explicit refetch, stale owner denial, unchanged source and registered checkouts, network denial, process exit and fixture removal. Prove initial setup failure cleanup too. No sleep-based proof. Emit only exact content-free counts, flags and fixed categories.
- Run the literal `npm run tauri:dev -- --fixture-chat-edit` entry point, verify the expected UI and quit cleanly. Recheck viewer and default modes. Roll back by closing and omitting the flag. No schema migration or live data rollback.
- Regenerate with `node scripts/tauri-route-inventory.mjs --write`. If the current baseline holds, expect 49 restricted commands, 6 events, 5 streams and 189 unavailable routes. Preserve base smoke count 25. Document flags, limits, approvals, audit findings, skips, independent results and remaining unsupported actions.
- Validate with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-chat-edit-smoke.test.ts scripts/tauri-route-inventory.test.ts` and `npm run tauri:dev:chat:edit:smoke`.

## Execution Strategy

- **Task shape** — Cross-cutting, heightened scrutiny for authenticated IPC, process control, disposable Git and filesystem ownership, SQLite writes and packaging.
- **Pattern** — Parallel implementation by module after reference capture, followed by evaluator-optimizer review and mandatory independent verification.
- **Ownership** — Lead owns launcher, transport, Rust broker and supervisor, configuration, native smoke, inventory and docs. Database coder owns Task 3 and sidecar bootstrap. Renderer coder owns the shared helper extraction and panel. Parity coder owns the verification crate and driver after reference capture. An independent test author owns TypeScript tests and unseen fixtures. Rust owners supply inline tests. Separate code reviewer and verifier independently assess the final result.
- **Orchestration** — Prefer a team when enabled and available at implementation time, otherwise use parallel subagents in waves. Task 1 precedes edits. Agree on mode, payloads and fixture data, then parallelize Tasks 2–4 and renderer preparation. Integrate in Task 5. Run all native staging and smoke steps serially. Keep source recordings separate from candidate outputs.
- **Rationale** — Separate the reference, port, tests and verification. A passing projection comparison cannot prove transaction safety, rendering or process recovery.

## Execution Bounds

- Work budget per pass is 30 minutes or 40 tool calls, whichever comes first.
- Stop after 10 minutes without a verified finding or progress.
- Stop after two failed attempts at the same required dependency. Record the blocker, last verified result and remaining work. Missing native or parity proof stays pending.

## Validation Gate

Run the focused tests above and the following from the repository root on macOS arm64. Run each stage and native launch sequentially.

```sh
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
node scripts/tauri-route-inventory.mjs --check
cargo fmt --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --check
cargo clippy --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
cargo fmt --manifest-path spikes/tauri-dev-shell/chat-tabs-rs/Cargo.toml --check
cargo test --locked --manifest-path spikes/tauri-dev-shell/chat-tabs-rs/Cargo.toml
npm run tauri:dev:stage
npm run tauri:dev:chat:parity
npm run tauri:dev:chat:edit:parity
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
test ! -e src-tauri
```

Run `/verify` with the focused tests again after the gate. Compare native capability files against the pre-change snapshot. Obtain independent parity and native reruns, technical review and a separate named human security review of the new disposable write boundary before closing the phase.

## Acceptance Criteria

- [x] Exactly three frozen commands are enabled exclusively in the new offline edit fixture. Tauri 25 viewing mode, other fixtures, imported profiles and Electron retain their prior behavior.
- [x] Creation, inline rename, cancellation, active and inactive close, fallback selection and one persisted last-tab replacement work in the shared UI. No cross-workspace or stale result leakage.
- [x] Closing retains historical turns and events transactionally. Concurrency, forged requests, invalid labels, capacity, ownership changes and both crash windows are covered without write replay.
- [x] Rust Anything matches the captured TypeScript reference and independent valid cases. The deliberate mutation fails. Verification tooling stays outside runtime.
- [x] Packaged behavior, public CLI, network denial, isolation, shutdown and cleanup pass. All blocking gates, independent verification and technical review pass.
- [x] Sebastian Romero approved the [Tauri 26 security boundary](../reports/tauri-26-offline-conversation-tab-management-implementation-report.md#human-security-review-and-closure) for disposable profiles only.
- [x] Production Tauri remains **NO-GO**. No production root, publication or cutover.
