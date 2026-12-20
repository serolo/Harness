# Tauri 27 implementation report — offline conversation forking and history clearing

[Plan](../plans/tauri-27-offline-conversation-forking-and-history-clearing-plan.md) · [Launch instructions](../spikes/tauri-dev-shell/README.md#fork-a-conversation-and-clear-history-on-apple-silicon) · [Route inventory](tauri-route-inventory.md)

**Tauri 27 is complete for disposable profiles only. Production Tauri remains NO-GO.** Electron remains authoritative for live work.

## What changed

Run `npm run tauri:dev -- --fixture-chat-actions` on native macOS arm64. Choose **Development → Delivery** and select **Fork** on the final answer. The empty child is selected and the source remains unchanged. Return to the source and confirm **Clear this conversation**. Research retains its interrupted history. Confirm **Clear workspace history** to hide the remaining history. Both dialogs focus Cancel and support Escape.

Only this launch adds `chat:contexts:fork`, `chat:clearContext` and `chat:clear`. A fork stores a fixed synthetic seed on a new manual tab. It cannot send, resume, start a provider or consume the seed. Clear marks previously visible or detached target rows as reverted, preserving indexes, prior timestamps, tab ownership, pending forks, events and checkpoint references. Closing a tab still detaches its turns. Reloading or restarting the sidecar keeps the same copy. Quitting discards it.

## Orchestration and tasks

The team API was unavailable. Parallel subagents worked in waves with separate code, test, review and verification ownership. The lead serialized native staging and launches.

| Task | Owner | Result |
| --- | --- | --- |
| 1. Baseline | Lead and independent test author | 227 tests passed in seven files. Before implementation the public flag, SQLite fork and renderer Fork tests failed. Two additional real Electron handler probes passed for both providers, including a null model, active conflicts and retained history. |
| 2. Admission | Lead and Node coder | Single exclusive flag, three private pinned grants and authenticated bootstrap. Earlier chat fixtures retain null metadata and deny the new actions. |
| 3. Persistence | Node coder and test author | Serialized checkout verification, complete fixture validation and transactional mutations in the existing Node sidecar. Tests include injected failures, concurrent requests, corruption, prior clear stamps and closing before a clear. |
| 4. Differential verification | Parity coder and test author | Recorded the runtime TypeScript helper, checked a separate Rust port, independent inputs, stored SQLite outcomes and two deliberate faults. |
| 5. Broker | Lead | Exact requests, registration, generation and revision checks. A pending clear requires matching history and tabs before writes resume. |
| 6. Renderer | Renderer coder and test author | Shared read-only transcript, eligible fork, explicit confirmations and read-only refresh. Late responses cannot publish stale history or claim success. |
| 7. Packaged verification | Lead, code reviewer and verifier | Six crash windows on fresh profiles, persisted-state checks, stale-feed rejection and cleanup. |

### Reference provenance

HEAD was `23e683189b4e7517b0878961e263195803890341`. Earlier migration work was present in the working tree. The baseline used the actual files on disk.

| Pre-change input | SHA-256 |
| --- | --- |
| `src/main/ipc/register.ts` | `e5de9d44f2f06590f2ab52b2129976bf80e2924802235efd0f9cefbe715c6f51` |
| `src/main/db/repos/turns.ts` | `28892b28a5d2f3e4fb0e87d3b29ae2aa9dc5b82ef5aef1763ce4b88dcd414b05` |
| `src/main/tauri/devShellChat.ts` | `2609283a07a65983e62fee82acfb24ee83e7035bbe9bb9462cc278ba773d4b0e` |
| `src/renderer/features/chat/ChatPanel.tsx` | `573e92872e109681684e9f8ac32b37f86721258bb2c6904316f783de836b8420` |
| `spikes/tauri-dev-shell/src-tauri/src/chat_edit.rs` | `9546f62c0e8f3a71502b348072e610a792e9fd05519c760a9261b206323dfee7` |

## Files changed

- Added `src/main/tauri/devShellChat{Actions,ActionStore,Fixture}.ts` and action tests. Updated chat session, seed, sidecar and adjacent tests. Electron changes are confined to `src/main/ipc/register.tasks.test.ts`.
- Updated renderer and spike transports, transport tests, `ChatPanel.tsx`, `Transcript.tsx` and the chat working agreement. Added `ChatPanel.fixtureActions.test.tsx`.
- Added `chat_actions.rs` and `chat_actions_smoke.js` under the spike. Updated `broker.rs`, `supervisor.rs`, `lib.rs`, `chat.rs` and `chat_edit.rs`.
- Added the locked `spikes/tauri-dev-shell/chat-actions-rs/` comparison, parity and packaged smoke scripts and tests, and a separate staged-Node database probe. Updated launcher and tests, package scripts, Vitest config, Prettier exclusions, route inventory and generator tests, workflow matrix, spike README and working agreement.

## Validation evidence

| Check | Result |
| --- | --- |
| Blocking repository gates | Format, lint, TypeScript, Electron build, dispatch isolation and dependency dry run passed. Vitest passed 3,521 tests. The Windows-only PTY test and two opt-in Yarn reuse tests were skipped. |
| Focused checks | 525 tests in 21 files passed after the gate. Tauri typecheck, Rust formatting, Clippy with warnings denied, 75 shell tests and three locked comparison tests passed. |
| Advisory audit | 53 findings, unchanged from Tauri 26. There are 30 moderate, 16 high and seven critical findings. No dependency upgrades were made. |
| Rust Anything | Local 6.1.0, Node 22.12.0, ICU 76.1 and rustc 1.100.0. Seed 27 matched 48 recordings, 100 fresh probes, 50 perturbed probes, 48 distinct independent cases and six real SQLite samples. Zero differences, missing, dropped, ill-typed or waived cases. Broadening a clear caused four failures and admitting a reverted fork caused two. |
| Packaged macOS arm64 | Six debug launches each interrupted one operation before commit or after commit before acknowledgement. The fork cases dispatched one write, the tab cases two and the workspace cases three, including setup. Each launch recorded one restart and one viewed event. The WebView refreshed explicitly, reloaded, and switched workspaces without repeating a write. |
| Isolation | The launcher compared persisted rows to a private copy of the checkpointed source after shutdown. Retained turns and events, expected timestamps, detached rows, pending seeds, workspace status, unchanged source and checkouts, network denial and zero residue passed. |
| Inventory | 52 restricted commands, six events, five streams and 186 unavailable routes across modes. The new commands are exclusive to the actions fixture. |
| Independent verification | 320 focused tests passed in 13 files. A separate probe denied 24 mixed CLI combinations and eight invalid programmatic grants. The verifier independently reproduced the Rust comparison, both negative controls and all six packaged crash outcomes. |
| Public launch | The literal development command opened one app with three private grants, two worktrees and a sidecar holding the copied database. After the test app received a termination signal the launcher exited 0, its processes exited and the temporary root disappeared. Interaction evidence comes from the packaged WebView driver. The public dev window did not receive a separate manual walkthrough. |
| Earlier modes | Tauri 25 and 26 matched their original fingerprints. Both viewer launches and both edit crash windows passed. Knowledge approval and event refresh, seven Settings routes and the 25-route base smoke passed. Default arm64 Node staging was restored with no replay addon. |

The Tauri 27 comparison pinned source fingerprint `4706bb54011ada03`, inputs `8b496d1d02621d75cdc07bae9426b00f0ef3265947036dd22afa60296631e774`, recording `aa729a1ab8306f82c12418e542ac3a418ee58fc53a4eaed81706c5e7ac1e262a` and lock `f72b4afc4a4a23a55f93641df26b86035c72bd23db37f4c7d4842a66898f7cd8`. Rust Anything checks eligibility, seed derivation, next position, affected IDs and visible turn order. The SQLite samples use a stand-in checkout guard. The packaged tests exercise real checkout identity and process recovery separately.

### Regression cases

- `src/main/tauri/devShellChatActions.test.ts` — “preserves the pending seed, rows, checkpoints, sparse indices and earlier stamps when clearing each scope” and “does not commit when checkout ownership changes or SQLite ignores a target”.
- `src/renderer/features/chat/ChatPanel.fixtureActions.test.tsx` — “does not announce a successful clear on an unchanged tab list and stale history” and “hides uncertain history until an explicit refresh and never repeats a committed clear”.
- `chat_actions.rs` — `refresh_cannot_reauthorize_a_queued_fork`, `clear_requires_exact_history_and_never_revives` and `interrupted_clear_allows_only_whole_transition_or_prior_state`.

## Issues, limits and rollback

- The first packaged proof waited for an absent chat panel during reload. WebKit could already have restored the selection. The fixed driver ignores the outgoing document and selects the workspace on the new one. The full matrix then passed twice.
- A Rust documentation test raced a native package build using the same target directory. Running Cargo checks and package builds sequentially resolved the missing crate errors. Existing React timing and Browserslist warnings remain.
- Technical review identified a stale queued-write risk during a same-window refresh. Rust now checks eligibility before queuing and again against the same feed, generation and list revision at dispatch. It refuses a close before commitment if its bounded retired-ID set is full. The launcher checks the database owner and rejects linked files before the read-only probe. The reviewer rechecked these fixes and passed the disposable scope.
- The launcher uses one synthetic Codex tuple. Claude Code with a null model is covered by the controlled SQLite, handler and parity tests. This phase cannot prove a provider-native fork or real account behavior. Roll back by quitting and omitting the actions flag. No schema or live-data rollback is necessary.

## Security review and acceptance

IPC, process control, synthetic Git and filesystem ownership, SQLite writes, synthetic session confinement and packaging received technical review. Shared contracts and preload match main. The main capability SHA-256 remains `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2`. The Tauri config, including the CSP, is unchanged.

- [x] Three scoped commands, guarded UI, transactional history retention, crash recovery, independent Rust Anything and native verification, technical review and blocking gates.
- [x] Sebastian Romero approved the Tauri 27 security boundary for disposable profiles only.
- [x] Production Tauri remains **NO-GO**. No live profiles, release, production root or cutover.

## Human security review and closure

Sebastian Romero’s approval covers offline forking of synthetic conversations and clearing history for one tab or one workspace in `--fixture-chat-actions`. It includes the transactional writes and crash recovery for those operations. Live and imported profiles, provider execution, sending and Resume remain outside this approval.

**Production Tauri remains NO-GO.**
