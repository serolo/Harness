# Tauri 25 implementation report — offline chat history and conversation tabs

[Implementation plan](../plans/tauri-25-offline-chat-history-and-conversation-tabs-plan.md) · [Usage](../spikes/tauri-dev-shell/README.md#view-offline-conversations-on-apple-silicon)

**Tauri 25 is complete for disposable profiles.** The macOS arm64 shell can display saved synthetic conversations. Production Tauri remains **NO-GO**. Electron is authoritative.

## What to try

Run `npm run tauri:dev -- --fixture-chat` alone. Open Development and switch between Research and Delivery. Only Research shows the interrupted state. Visit Empty twice and return to Development. The blank tab is created once. The panel remembers the selected tab while mounted. Reload can select the first tab again. Close the app to remove the temporary session and omit the flag to restore ordinary development behavior.

## Orchestration and tasks completed

Used parallel subagents in waves because the team API was unavailable. Only one process staged or drove native apps at a time.

| Task | Ownership | Result |
| --- | --- | --- |
| 1. Freeze reference | Lead and independent test author | Captured the working tree before edits, verified Tauri 24 inventory and ran 170 passing tests in four reference files. Added failing admission, recovery, isolation and renderer tests. |
| 2. Disposable database | Launcher lead and database coder | One migrated synthetic source, two registered worktrees, checkpointed copy, identity checks and isolated sidecar generations. |
| 3. Recovery and reads | Database coder and independent test author | Reconciliation and status changes share a transaction before ready. The checkout guard serializes first opens. Only committed view transitions notify the renderer. |
| 4. Rust verification | Renderer coder, parity coder and independent test author | Extracted the actual TypeScript projection and tab filter, recorded the reference, then compared an isolated Rust port. Independent unseen inputs and a deliberate fault check the comparison. |
| 5. Broker and UI | Lead and renderer coder | Main-window registration and process identity checked across reads. Existing tab strip and transcript render bounded loading, empty, interrupted and retry states. No composer or automatic terminal. |
| 6. Native evidence | Lead, separate code reviewer and independent verifier | Two packaged launches repeated independently. Public CLI tested separately. Technical review passed after corrections. |

### Reference provenance

The branch contained prior migration changes at HEAD `23e683189b4e7517b0878961e263195803890341`. The initial route inventory contained 55 restricted and 194 unavailable routes. The original working files had these SHA-256 values.

| Input | SHA-256 |
| --- | --- |
| `src/renderer/features/chat/ChatPanel.tsx` | `b789e3eb5c6fa077de6a18176dd74e3653cb2d2455f8d638fa02d915076f1e1f` |
| `src/renderer/features/chat/useChat.ts` | `ff249bf49e10e3b36791351d39e30a5857523fa2e908c3c7813f9dbf2fd181d8` |
| `src/main/db/repos/chatContexts.ts` | `61e58f7825aceecec97631bdea76b4bfff80e577a186ba2c065e5adce37a3257` |
| `src/main/db/repos/turns.ts` | `28892b28a5d2f3e4fb0e87d3b29ae2aa9dc5b82ef5aef1763ce4b88dcd414b05` |
| `src/main/harness/turns.ts` | `c49ef58392a1de4267ef0de7ecf5779d376cd5373659f939c7703229f7f740d7` |
| `src/main/workspace/index.ts` | `773d092d30f51dad403f66360451fab33c3871ce0a037c3c06b413b76b1d390c` |

## Files changed

- Added `src/main/tauri/devShellChat{,Seed}.ts`, `src/main/workspace/status.ts` and adjacent tests. Updated `devShellSidecar.ts` and tests, and the existing workspace manager.
- Added `src/renderer/features/chat/chatHistoryProjection.ts`, its tests and `ChatPanel.fixture.test.tsx`. Updated ChatPanel, Transcript, useChat, Sidebar, AppLayout and its tests, and the optional renderer transport hint.
- Added `chat.rs` and `chat_smoke.js` under the spike's Rust sources. Updated broker, supervisor, lib, Tauri transport and transport tests. Added the verification-only `spikes/tauri-dev-shell/chat-history-rs/` crate, lockfile, adapters and fixtures.
- Added `scripts/tauri-dev-shell-chat-{parity,smoke}.mjs` and their tests. Updated launcher and tests, package scripts, Vitest config, Prettier exclusions, inventory generator, [route inventory](tauri-route-inventory.md), [workflow matrix](../docs/tauri-route-parity.md), spike README and subsystem working agreements.

## Validation and behavior

| Check | Evidence |
| --- | --- |
| Format, lint, typecheck | Repository subset and `npm run tauri:dev:typecheck` passed. |
| Rust | Shell format, Clippy with warnings denied and all 68 tests passed. The locked verification crate passed 3 tests. |
| Native staging | macOS arm64, Node 22.12.0, ABI 127. Default stage restored without a replay addon. |
| Rust Anything 6.1.0 | 30 recorded, 100 fresh and 50 perturbed probes with seed 25. 36 independently authored valid inputs and three real session projections. Zero mismatches, drops, invalid probes or waivers. Inverting the tab filter in scratch failed 27 of 30 cases. Reference hashes stayed fixed. |
| Packaged chat | Both launches passed, repeated by the verifier. One restart, one viewed event, one failed in-flight read, zero replays per launch. Verified recovery before selection, bidirectional tab and workspace changes, sibling exclusion, stable tab identities across reload, stale feed and foreign owner denial. |
| Isolation and cleanup | Verified sidecar network denial, unchanged source, repository and worktrees, owned process exit and fixture removal. Tested failed setup cleanup, invalid grants, unsafe links, database replacement, malformed rows, exact 64 KiB limit and one byte over. |
| Public command | Launched `npm run tauri:dev -- --fixture-chat` directly. Observed the dev app and its sidecar holding the disposable runtime database, the private marker and exactly two worktrees. Normal quit returned exit code 0 and the temporary root was gone. |
| Regression | Knowledge approval passed through restart and reload. Settings passed seven routes. The base smoke retained 25 routes and one restart. |
| Inventory | 46 commands, 6 events, 5 streams across all restricted modes. 192 unavailable routes. Only the offline fixture gains `chat:contexts:list` and `chat:history`. |
| Independent rerun | Separate verifier passed 478 focused tests in 18 files, packaged launches and parity. The verifier reproduced a public handoff issue, then verified the fix and six denied combinations. |
| Repository gate | All blocking checks passed. Format, lint, typecheck, 3,430 passing tests, Electron build, dispatch isolation, dependency dry run and diff checks passed. The three skips were one Windows-only PTY case and two opt-in Yarn reuse tests. Existing React test timing warnings and the browserslist warning remain. |
| Dependency audit | Advisory only. The same 53 findings as Tauri 24 remain, including 30 moderate, 16 high and 7 critical. No dependency upgrades attempted. |
| Post-gate verification | 479 tests passed in 18 files including the later setup failure regression. Route inventory, frozen paths, default staging, capability digest and production root absence checked again. |

The verification tool used rustc 1.100.0 and ICU 76.1 with en-US collation. The driver checks the tool digest, source fingerprint `f3dfeedb6d998d51`, inputs `c88aa066a09a682e72e8ca1a6bcf0dea343fc363ba2f314ef00ab86996d99ee9` and recording `47ea15010910d129e8944d9a99c3c6a4d2537ee7af200dcdff9fb0597ed936f3`. The replay uses real migrated SQLite and the chat session with a stub checkout guard. The native test exercises real registered checkouts. Rust Anything runs only during verification.

### Tests that pin the behavior

- `src/main/tauri/devShellChat.test.ts` — “serializes concurrent first mounts and preserves a single empty workspace tab after restart” and “recovers once per boot before reads and acknowledges viewing only once, after commit”.
- `src/renderer/features/chat/ChatPanel.fixture.test.tsx` — “ignores a late workspace result without disclosing cached or sibling turns”. AppLayout coverage also forces a saved open tool pane.
- `scripts/tauri-dev-shell.test.ts` — “removes the private chat session if fixture setup fails before spawn”. The regression first observed a surviving directory. The revised cleanup scope removes it.

## Issues, corrections and heightened scrutiny

- The first packaged run exposed an incorrect one-worktree cleanup assumption. Chat requires exactly two expected directories. Prior modes retain their own expectations.
- Review caught reused renderer feed IDs, a timing assumption in crash simulation, inherited option values and incomplete proof of reverse switching. Rust now assigns each registration a serial and interrupts only after a successful send to the stopped sidecar. The packaged driver checks both directions and rejects the old registration. Launcher options are validated snapshots, staged SQLite resolution is absolute and the chat manifest includes file identities.
- The public launcher initially attached an undefined GitHub option. The exact chat allowlist refused it. A shared argument preparation function now omits that option. Initial permission setup is inside the cleanup scope. The reviewer rechecked both fixes.
- Initial Rust probes exposed differences in number and metadata handling. The adapters were corrected with unchanged recorded inputs and outputs. The fixed native dataset and duplicated Rust expectations deliberately constrain this proof. New event kinds and real transcripts need separate design and validation.
- The existing global `settings:getEffective` read with a null payload is needed by the shared renderer on startup. Other access consists of four base reads, two chat commands and private status delivery. IPC, process supervision, synthetic Git and filesystem ownership, database transactions and packaged staging received technical review. No new permission, public stream, credential access, provider launch, migration or schema rollback. Shared contracts and preload match main. The capability file is unchanged at SHA-256 `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2`.
- Only the synthetic copy receives interruption recovery, viewed status and first-tab bootstrap. No live or imported data, user edits, Resume, sending, merging or production promotion. No production root `src-tauri`.

## Acceptance and handoff

**VERIFIED for the disposable development scope.** The two chat commands, selection and empty state, recovery, independent Rust comparison, native checks, technical review and blocking gates passed. Close the shell and omit the flag to roll back.

## Human security review and closure

Sebastian Romero approved the Tauri 25 security boundary for disposable profiles only.
The approval covers offline conversation tabs and history, the authenticated sidecar and
renderer event path, and three limited writes to the disposable database copy — interruption
recovery, viewed status and first-tab creation. Live and imported profiles, tab editing,
sending, Resume and provider execution remain outside this approval.

**Production Tauri remains NO-GO.**
