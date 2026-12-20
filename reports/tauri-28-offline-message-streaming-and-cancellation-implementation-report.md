# Implementation report — Tauri 28 offline message streaming and cancellation

[Implementation plan](../plans/tauri-28-offline-message-streaming-and-cancellation-plan.md) · Native macOS arm64 · Disposable profiles only

**Tauri 28 is complete for disposable profiles only. Production Tauri remains NO-GO.** Sebastian Romero approved the [offline streaming and cancellation boundary](#human-security-review-and-closure).

## Goal and demonstration

Run `npm run tauri:dev -- --fixture-chat-stream` by itself. In **Development**, enter a short test message in **Research**, then send another in **Delivery**. Return to Research and select **Stop** while the reply is arriving. Research keeps the committed prefix. Delivery completes independently. **Force stop** appears if a stop takes five seconds. **Refresh** reads saved history after a lost reply. It cannot send anything.

The real renderer shows an **Offline simulated chat** composer. Each reply is a fixed four-part script. One job can run per tab, with two total. Test messages are limited to 1,024 UTF-8 bytes and render as literal text. SQLite contains the submitted text in a temporary copy until quit. No external model receives it. Tab switches preserve a job. Workspace changes and reloads cancel subscriptions. A fresh launch resets the database.

## Orchestration and tasks

Team creation was unavailable. Parallel subagents worked in waves. The lead serialized native staging and integrated the separate modules.

| Task | Owner | Evidence |
| --- | --- | --- |
| 1. Baseline | Lead and independent test author | 122 tests in seven files passed. The independent author observed five failures before the corresponding implementation, covering launch, bootstrap, storage and composer admission. |
| 2. Admission | Lead and Node coder | Exclusive viewer plus stream grants. Both markers are pinned across process generations. Existing viewer, edit and actions flags retain their original scopes. |
| 3. Synthetic jobs | Node coder | Enrollment, workspace guards, transaction-local repository writes, committed prefix recovery, deadline and scoped cancellation. The checkout queue is released between deltas. |
| 4. Transport | Lead | Rust pins the current feed, process generation, workspace, context and request identity. Only the scoped synthetic stream and two context interrupt commands are added. |
| 5. Renderer | Renderer coder | The existing chat panel supports literal input, per-tab drafts, busy state and saved-history reconciliation. Shared live chat hooks remain dormant in the fixture. |
| 6. Differential checks | Parity coder and independent test author | Both actual runtime helpers were recorded before the comparison port. Independent cases and two deliberate faults tested the comparison. |
| 7. Native evidence | Lead, code reviewer and independent verifier | Fixed WebView controls, crash barriers and read-only SQLite checks. See validation and review below. |

## Files changed

- Launch and verification — `scripts/tauri-dev-shell.mjs` around lines 126–200, 1944–2118 and 2439–2808, its launcher tests, `package.json`, `vitest.config.ts`, `.prettierignore`, and new `scripts/tauri-dev-shell-chat-stream-{parity,smoke}.mjs`, matching tests and `scripts/tauri-dev-shell-chat-stream-probe.cjs`.
- Supervision — `spikes/tauri-dev-shell/src-tauri/src/{lib,broker,supervisor}.rs` for the entry point, broker routing, grants, ownership, delivery and shutdown. Added `chat_stream.rs` and `chat_stream_smoke.js`. The separate `spikes/tauri-dev-shell/chat-stream-rs/` contains only verification code and its lockfile.
- Node — `src/main/tauri/devShellChat.ts` near lines 479–530 and 692, `devShellSidecar.ts` for authenticated admission and dispatch, its tests and new `devShellChatStream{,State,Store}.ts` plus `devShellChatStream.test.ts`.
- Renderer — `src/renderer/ipc/transport.ts`, `spikes/tauri-dev-shell/src/transport.ts` and its tests, `src/renderer/features/chat/{ChatPanel,Transcript,UserMessage}.tsx`, new `FixtureChatComposer.tsx`, `useFixtureChatStream.ts`, `fixtureChatStreamReducer.ts` and `ChatPanel.fixtureStream.test.tsx`.
- Documentation — the two nearest `AGENTS.md` files, development shell README, `docs/tauri-route-parity.md`, `scripts/tauri-route-inventory.mjs`, generated `reports/tauri-route-inventory.md` and phase records.

## Verification evidence

The starting revision was `23e683189b4e7517b0878961e263195803890341` with earlier uncommitted migration work. The pre-edit digest manifest for the monitored runtime files had SHA-256 `b7b6221575bffd62cd488041ac07202d9761ee405d288e9a3da0bc904d43bffe`. The shared interfaces, preload and migration script match main. The capability directory and configuration match the pre-edit snapshot. The only native permissions remain `allow-dev-shell-invoke`, `allow-dev-shell-stream-start` and `allow-dev-shell-stream-cancel`. Main capability digest `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2`.

### Rust Anything

`npm run tauri:dev:chat:stream:parity` used the pinned local 6.1.0 CLI and staged Node 22.12.0. A private recording of the real TypeScript lifecycle and renderer reducer preceded the verification-only Rust port. The clean comparison matched 48 recorded traces, 100 fresh probes and 50 perturbations with seed 28, 40 independent cases and three disposable SQLite sessions. Reversing output order produced 12 differences. Accepting stale cancellation produced six. The restored comparison passed with zero differences.

| Input | Fingerprint or SHA-256 |
| --- | --- |
| Reference | `19140c474d178293` |
| Node decisions | `8b1e7c3c1f3212a26a9d628c1599bc75ce14743310894bb7d6c1126048f25f18` |
| Renderer reducer | `da91d9cff16f4f291969c06e4ae5e28b83c2d93e07a06d57c7ce4c30399ed5be` |
| Adapter | `62facea57d128951455c490c7d85fde29b474e2f71ec873c5e4bf2417e925c21` |
| Inputs | `9ec868943593b3afc4de6789c57ee8b20991ebbfc47dedfc8a78cfba9f51b19e` |
| Recording | `1e90a1d8cf6839007b2e8378f17ec0f3b931062413047ef203d0590299abb0dd` |
| CLI | `3c321bc9fee537892bab135eb84f20675e6c41246af92e9030e8edd1e6ce7e46` |
| Metadata | `3d7e8edd74a6776c4772737f09bf996816ae38549d5bababce1d08818a011baf` |
| Rust lockfile | `f72b4afc4a4a23a55f93641df26b86035c72bd23db37f4c7d4842a66898f7cd8` |

### Focused tests and full gate

- `bash ci/harness-gates.sh format lint typecheck` and `bash ci/harness-gates.sh` passed. Vitest reported 3,548 passed and three skipped across 303 files. The skips were one Windows-only PTY case and two opt-in Yarn workspace cases. The Electron build, dispatch isolation and dependency dry run passed.
- The nonblocking dependency audit reported 53 findings, including 30 moderate, 16 high and seven critical. No npm dependencies or production release settings were changed. Existing React test warnings and the outdated Browserslist data warning remain.
- `npm run tauri:dev:typecheck`, Cargo formatting, strict Clippy and locked tests passed. The focused pass covered 454 cases in 17 files. The inventory union now admits 54 commands, six events and six streams with restrictions. 183 routes remain unavailable.
- `node scripts/vitest-electron.mjs run src/main/tauri/devShellChatStream.test.ts src/renderer/features/chat/ChatPanel.fixtureStream.test.tsx` passed all 11 cases. These include “persists ordered deltas before publication, scopes stop to one live sibling and restores exact rows” and “offers a read-only refresh on lost terminal delivery without replaying”.

### Packaged WebView and durable history

The packaged driver used fixed UI steps and authenticated barriers in the first sidecar generation. Each crash case started from a fresh launcher-owned database. Each dispatched exactly one send and used exactly one restart. The failed subscription exposed Refresh. After explicit readback and a renderer reload, the outgoing registration was invalid and no send had been replayed.

| Crash window | Committed result after recovery |
| --- | --- |
| Before the first commit | No extra turn or prompt |
| After the first commit and before the first frame | One interrupted turn with just its prompt |
| After the first delta commit and before delivery | One interrupted turn with its prompt and first fragment |
| After the terminal commit and before delivery | One completed turn with its full answer |

The separate workflow sent six messages without restarting the sidecar. One tab stopped while its sibling continued. A later send in the original tab completed. The first turn in Empty exercised Force after a held stop. Reload and shutdown each interrupted a separate turn. The launcher inspected the runtime database and a private copy of the checkpointed seed after exit. It checked original rows, ordered event payloads, tab ownership, status and metadata. Source, repository and worktrees were unchanged. Each generation ran with sidecar network denial. Owned processes exited and fixtures were removed.

### Public launch and regression checks

- The literal developer command started the development shell and Node sidecar. The observer requested a normal macOS quit of the owned app, saw a successful exit and confirmed session removal. The interaction proof used the packaged WebView driver.
- All four chat comparison runs passed. The earlier viewer, editor and action fingerprints were `f3dfeedb6d998d51`, `958e143cd8ec53b3` and `4706bb54011ada03`. Both viewer launches, both edit windows and all six action windows passed.
- Knowledge approval and event refresh, the seven-route Settings smoke and the 25-route default smoke passed. The default arm64 staging was restored with Node 22.12.0 and ABI 127. There was no staged replay addon or production root. No session directories remained.
- The locked Rust suites passed 79 shell tests and three comparison tests. The independent verifier also passed 454 focused tests and rejected 30 mixed launch combinations.

### Security and review

Heightened scrutiny covers the typed renderer IPC path, authenticated Rust–Node protocol, process supervision, temporary SQLite writes, filesystem confinement and packaging. No changes to shared channels or Electron registration were needed. Rust and Node reject invalid inputs independently. A valid context Stop retains delivery. A transport abort detaches and suppresses future delivery. The app never infers completion from a void acknowledgement. Only an authoritative read confirms the outcome.

The technical reviewer identified three issues. The reader could break on a final workspace event before the shutdown acknowledgement. An old feed ID could be reused by another subscription. A membership lock could delay capture of the current turn during Stop. The fixes drain valid shutdown events without publishing, require a positive shutdown acknowledgement for the packaged proof, reserve feed and job IDs together and capture the target before waiting on membership. Technical re-review passed.

### Limits and rollback

The highest maintenance risk is drift between the fixed reply fragments and validation in Node, Rust and the external proof. The duplication lets each boundary verify the other. Keep the packaged tests together with any future script change. The WebView proof checks the selected scenarios on this host. It does not cover arbitrary scheduling or other platforms.

The Rust comparison covers decisions over synthetic traces. The packaged and raw database checks cover process behavior separately. There is no live provider, provider session, tool execution, workspace-wide interruption, Resume, attachment processing, tab mutation, migration or production application here. The bound is native macOS arm64. Quit and omit the flag to roll back. No user database needs repair.

## Independent verification

The verifier independently reproduced the four crash outcomes and the six-send workflow with the final frame counters and positive shutdown acknowledgement assertion. The workflow recorded six starts, 12 text fragments, four terminal events and four transport ends. Reload and shutdown detached two subscriptions. Each lost connection in the crash cases required a fresh read. All five launches passed cleanup, isolation, stale-feed and no-replay checks. The independent Rust Anything rerun reproduced the fingerprint, zero differences and both negative controls. Technical re-review also covered the final counter assertions and the verification-only comparison code.

**VERIFIED for the disposable technical scope.**

- [x] Only the exclusive disposable stream mode admits the three specified routes. Older modes, Electron, shared contracts, preload, schema, CSP and permissions remain unchanged.
- [x] Two tabs stream independently. One send saves one prompt and an ordered response. Stop and Force affect only the intended job. Busy state survives sibling completion and clears after the last owner settles.
- [x] All attached streams settle exactly once. Invalid inputs, stale requests, double sends, reordered frames, cancellation races and capacity failures cannot leak content, duplicate a turn or stop a successor.
- [x] Reload, navigation, all four crash windows and shutdown preserve only committed history, with no automatic replay, Resume, provider execution or residue.
- [x] Rust Anything matches both actual TypeScript helpers and unseen cases. Both deliberate faults fail. Independent storage and packaged WebView proofs pass.
- [x] Blocking gates, `/verify`, independent reruns and technical review pass.
- [x] Sebastian Romero approved the Tauri 28 security boundary for disposable profiles only.
- [x] **Production Tauri remains NO-GO.** No live profiles, production root, publication or cutover.

## Human security review and closure

Sebastian Romero approved offline simulated message streaming and per-tab cancellation in `--fixture-chat-stream` for disposable profiles only. The approval covers saving prompts and synthetic replies to the temporary database, recovering committed history after a crash, and shutting down the sidecar. Live and imported profiles, real provider execution, credentials and Resume remain outside this approval.

**Production Tauri remains NO-GO.**
