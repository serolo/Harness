# Tauri 26 implementation report — offline conversation tab management

[Plan](../plans/tauri-26-offline-conversation-tab-management-plan.md) · [Launch instructions](../spikes/tauri-dev-shell/README.md#manage-offline-conversation-tabs-on-apple-silicon) · [Route inventory](tauri-route-inventory.md)

**Tauri 26 is complete for disposable profiles only. Production Tauri remains NO-GO.** Electron remains authoritative for live work.

## What changed

Run `npm run tauri:dev -- --fixture-chat-edit` on native macOS arm64. Open Development and click **+**. Double-click the new tab's name, type a label and press Enter. Escape cancels. Choose Close and try both Cancel and confirmation. Closing the active tab selects the next tab or the previous one at the end. Closing an inactive tab preserves selection. Closing the last tab creates a single blank tab.

Only the temporary database changes. A close removes the tab and detaches its turns while retaining all historical turns and events. Edits persist across renderer reloads and sidecar restarts within the same launch. Quitting removes the fixture. The existing `--fixture-chat` viewer retains its original limits. No sending, Resume, execution, forks, clearing, live data or imported writes.

## Orchestration and tasks completed

Used parallel subagents in waves. The team API was unavailable. The lead coordinated integration and serial native staging. Independent test, review and verification roles were separate from the implementation owners.

| Task | Owner | Outcome |
| --- | --- | --- |
| 1. Capture reference | Lead and independent test author | 201 original tests passed across five files. Negative tests first exposed missing public admission, edit transport, bootstrap, tab actions and writes. Existing Electron behavior and synthetic expectations were fixed before the port. |
| 2. Admission | Lead and database coder | Exclusive public flag, private pinned grants and authenticated edit-only bootstrap. The main window needs both the chat and editing hints. Controls fail closed. |
| 3. Storage | Database coder and independent test author | Serialized commands, validated checkout and tab ownership, transaction-aware close, rollback, capacity and retained history tested. Electron retains its close wrapper. |
| 4. Rust comparison | Renderer and parity coders, independent test author | Extracted the renderer decisions. Recorded TypeScript before building the verification port. Tested independent cases, real SQLite session samples and a deliberate wrong neighbor. |
| 5. Integration | Lead and renderer coder | Real tab strip and in-app confirmation. Registration and generation checks protect selection and edits. Uncertain replies offer a read-only refresh. No automatic write retry. |
| 6. Native proof | Lead, code reviewer and independent verifier | Technical review passed after fixes. The verifier independently repeated packaged crash, parity and focused checks. |

### Reference provenance

HEAD was `23e683189b4e7517b0878961e263195803890341`. Earlier migration work was present in the working tree. Key pre-edit SHA-256 values were recorded before the 201-test reference run.

| Input | SHA-256 |
| --- | --- |
| `src/renderer/features/chat/ChatPanel.tsx` | `ba46867bc280c8a5b9cee2544176999e48259af7c5a130f8be09eda3bba072e8` |
| `src/main/db/repos/chatContexts.ts` | `61e58f7825aceecec97631bdea76b4bfff80e577a186ba2c065e5adce37a3257` |
| `src/main/tauri/devShellChat.ts` | `b91d1bc5ebd757f6f8530b0a97a2cd604b4533acd1047e0b9f9d3ef49914b107` |
| `spikes/tauri-dev-shell/src-tauri/src/chat.rs` | `7a2bb730b5ea48445e76be93a937d980bd73953c9cb145ea8c5e543f4fbb2ee6` |

## Files changed

- Added `src/renderer/features/chat/chatTabSelection.ts`, its test and `ChatPanel.fixtureEdit.test.tsx`. Updated the existing panel, chat working agreement and renderer transport hint.
- Added `src/main/tauri/devShellChatEdit.test.ts`. Updated `devShellChat.ts`, `devShellSidecar.ts`, the sidecar tests and `src/main/db/repos/chatContexts.ts` with its repository tests.
- Added `chat_edit.rs` and `chat_edit_smoke.js` in the spike's Rust sources. Updated `chat.rs`, `supervisor.rs`, `broker.rs`, `lib.rs`, the Tauri transport and tests.
- Added `spikes/tauri-dev-shell/chat-tabs-rs/` including the verification crate, lock, fixtures and adapters. Added `scripts/tauri-dev-shell-chat-edit-{parity,smoke}.mjs` and tests. Updated launcher and tests, package scripts, test configuration, Prettier exclusions, inventory generator and tests, generated inventory, workflow matrix and spike documentation.

## Validation evidence

| Check | Result |
| --- | --- |
| Focused development checks | Format, lint, TypeScript project build and Tauri typecheck passed. Rust shell format, Clippy with warnings denied and 71 tests passed. Three locked parity crate tests passed. |
| Rust Anything | Local 6.1.0, verified Node 22.12.0, ICU 76.1 and rustc 1.100.0. Seed 26 matched 36 recordings, 100 fresh and 50 perturbed probes, 40 independently authored inputs and four disposable database session samples. Zero differences, invalid, missing, dropped or waived cases. The wrong-neighbor control failed five recordings. |
| Packaged editing | Two fresh debug launches, repeated by the verifier. Each had six edit dispatches, one viewed event and one restart. The driver checked create, cancel, rename, active and inactive close, final-tab replacement, workspace switching, reload and absence of sibling content. |
| Failure windows | The first generation stopped immediately before or immediately after committing a rename. The original name survived the first case. The committed name survived the second. No automatic replay. The launcher checked the barrier, turn and event IDs and the detached turn independently of the filtered transcript. |
| Isolation | Both runs denied network access, revoked old feeds, preserved source, repository and worktrees, exited owned processes and removed fixtures. Setup failure tests cover both launch flags. |
| Public CLI | The literal command started one dev app with both grant markers, two worktrees and the Node sidecar holding the temporary database. The Mac was locked during the separate visual check. The app received a termination signal, the launcher returned 0 and its temporary root disappeared. UI interactions were verified in the packaged WebView. |
| Independent verification | 466 focused tests in 16 files, 22 invalid CLI combinations, both packaged launches, Rust comparison, inventory, capability digest and frozen path checks passed. Additional adjacent rollback and inventory tests ran separately. |
| Coverage | Only `chat:contexts:create`, `chat:contexts:rename` and `chat:contexts:close` were added. The union of restricted modes contains 49 commands, six events and five streams. 189 routes remain unavailable. |
| Prior modes | Tauri 25 matched 30 recordings, 150 generated probes, 36 independent cases and three SQLite samples. Both viewer launches passed. Knowledge approval and event refresh passed. Settings passed seven routes. The base shell retained 25 routes and restarted once. Default Node staging was restored without a replay addon. |
| Full repository gate | All blocking checks passed. 3,477 tests passed in 294 files. The Windows-only PTY test and two opt-in Yarn reuse cases were skipped. Electron build, dispatch isolation and dependency dry run passed. Existing React timing and browserslist warnings remain. |
| Advisory audit | 53 dependency findings, unchanged from Tauri 25. There are 30 moderate, 16 high and seven critical findings. No dependency upgrades were applied. |
| Post-gate verification | 468 focused tests in 16 files passed, including the two additional tests. Route inventory, frozen shared contracts and preload, unchanged capabilities, diff whitespace, absence of a production root and default staging checks passed. |

The comparison driver pins source fingerprint `958e143cd8ec53b3`, input digest `21103dbadfa8d1a133fdfacf86d0e8bef4543525a7a6b3f6afd22a5a63d8214a`, recording digest `0067101638fa03fcaceec6c18da62f023cc51f82e124e145e99dab09d0699199` and lock digest `3ed2761b67a99cfd8612f812562f23f0203ed44c42138b31f896f7fca0100208`. Rust Anything verifies deterministic selection and label behavior. The SQLite samples use the real session with a stand-in checkout guard. The packaged proof separately exercises checkout identity and recovery.

### Tests that exercise new behavior

- `src/main/tauri/devShellChatEdit.test.ts` — “serializes closing the final tab against a duplicate close and concurrent first reads” and “detaches only the closed tab and keeps exact sparse indexes, original turn data and all events after restart”.
- `src/renderer/features/chat/ChatPanel.fixtureEdit.test.tsx` — “prevents double submit and drops a late A → B → A mutation reply” and “refreshes authoritative data after a lost acknowledgement without retrying the write”.
- `chat_edit.rs` — `lost_ack_does_not_block_other_workspace` and `pins_feed_generation_order_and_reconciles_only_one_lost_write`.

## Review, limitations and rollback

- Technical review identified a pending acknowledgement that could block a different workspace. Pending changes are now scoped by workspace. The broker captures the process generation before queuing a write and requires the current list before history can change viewed status. Stale requests rejected before dispatch preserve newer membership.
- The launcher probes a separate copy of the checkpointed source to avoid SQLite side files in the immutable source. Grant links, replacements, setup failures and mixed modes are rejected. The crash trigger is limited to the authenticated first generation of the packaged edit test.
- The three validators in TypeScript and Rust must agree on labels, identity and bounds. Eight tabs per workspace and 256 UTF-8 bytes per single-line name are fixture limits. The broker deliberately validates only synthetic history and keeps original context identities across restart.
- Heightened scrutiny covered IPC, sidecar process control, synthetic checkout ownership, SQLite and packaged staging. Shared contracts and preload remain unchanged. Native capability SHA-256 remains `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2`. No production root or schema change.
- Roll back by quitting and omitting the editing flag. No durable data migration or database reversal is needed.

## Human security review and closure

Sebastian Romero approved the Tauri 26 security boundary for disposable profiles only. The verified scope covers creating, renaming and closing synthetic conversation tabs in `--fixture-chat-edit`, including authorization checks, transactional writes and recovery after a sidecar crash.

Live and imported profiles, provider execution, sending or resuming conversations, forking and clearing history remain outside this approval. **Production Tauri remains NO-GO.**
