# Implementation report — Tauri 29 offline conversation Resume and session recovery

[Implementation plan](../plans/tauri-29-offline-conversation-resume-and-session-recovery-plan.md) · Native macOS arm64 · Disposable profiles only

**Tauri 29 is complete for disposable profiles only. Production Tauri remains NO-GO.** Sebastian Romero approved the [offline Resume and session recovery boundary](#human-security-review-and-closure).

## What to try

Run `npm run tauri:dev -- --fixture-chat-resume` on an Apple silicon Mac. In **Development → Research**, enter a test draft and click **Resume**. The composer keeps the draft. Select **Stop** during the reply and **Resume** once more. In **Delivery**, the same button exercises a synthetic session. Completion removes Resume. In **Empty**, interrupt an ordinary Send first. The shell uses scripted replies and never starts a provider.

Only the new standalone flag grants Resume. A new click continues the latest saved interruption in that tab. The UI preserves in-view drafts, including edits during recovery. Unsent drafts have no new disk persistence. After a lost response, Refresh reads committed history without replay. Quit to discard the copy and omit the flag to roll back. No database migration or live data rollback is needed.

## Orchestration and tasks

TeamCreate was unavailable. Parallel subagents worked in waves with exclusive file ownership. The lead integrated the shared helper, launcher, transports, packaged checks, documentation and validation.

| Task | Owner | Evidence |
| --- | --- | --- |
| 1. Baseline and independent tests | Lead and test author | 197 baseline tests passed. The new tests initially failed at launcher admission, the synthetic seed, transport discovery and the missing button. |
| 2. Recovery contract | Lead | 174 Electron and IPC tests passed after extraction. A golden test pins the exact pre-extraction recovery string. Existing shared files are unchanged. |
| 3. Guarded execution | Node coder and test author | The real migrated SQLite tests cover simultaneous tabs, repeated interruptions, forged metadata on restart and stale cancellation. |
| 4. Native and private transport | Rust coder and lead | The source ID travels beside the argument in a private envelope. Only a fresh validated feed and a matching committed source can authorize a follow-up. |
| 5. Renderer | Renderer coder and test author | 173 focused tests passed across six suites. The button is separate from Send and never invokes the live chat hook. |
| 6. Offline comparison | Parity coder | The pinned TypeScript recording preceded the isolated Rust comparison. Both negative controls failed as expected. |
| 7. Packaged verification | Lead and independent verifier | Both runs passed eight crash windows and the six-dispatch workflow. |

## Files changed

- Created `src/shared/sessionRecovery.ts`, `src/main/tauri/devShellChatResume.ts` and its test, `src/renderer/features/chat/fixtureChatResume.ts` and `ChatPanel.fixtureResume.test.tsx`. Modified the renderer `sessionRecovery.ts` facade, its tests, `ChatPanel.tsx` around lines 580, 1410 and 1950, `FixtureChatComposer.tsx` and `useFixtureChatStream.ts` around lines 45–269.
- Modified `src/main/tauri/devShellChatSeed.ts` lines 18–142, `devShellChat.ts` lines 496–539, `devShellChatStream.ts` around lines 55–393, `devShellChatStreamStore.ts` lines 47–223, `devShellSidecar.ts` around lines 161, 475–558, 713–744, 1104 and 1594–1614 and the sidecar tests.
- Modified `src/renderer/ipc/{index,transport}.ts`, `index.test.ts` and `spikes/tauri-dev-shell/src/transport.ts` around lines 155–205, 365, 586 and 863–1030 and its tests. Under `spikes/tauri-dev-shell/src-tauri/src/` created `chat_resume.rs` and `chat_resume_smoke.js` and modified `broker.rs`, `chat_stream.rs`, `supervisor.rs` and `lib.rs` for validation, ownership, startup and smoke dispatch.
- Created `spikes/tauri-dev-shell/chat-resume-rs/`, `scripts/tauri-dev-shell-chat-resume-{parity,smoke}.mjs`, both test files and `scripts/tauri-dev-shell-chat-resume-probe.cjs`. Modified `scripts/tauri-dev-shell.mjs` around lines 126, 568, 1193, 1696, 1980, 2100, 2260, 2500 and 2950, its tests, `package.json`, `vitest.config.ts` and `.prettierignore`.
- Updated the [developer guide](../spikes/tauri-dev-shell/README.md#resume-offline-conversations-on-apple-silicon), both fixture `AGENTS.md` files, [route backlog](../docs/tauri-route-parity.md#remaining-development-work) and phase records.

## Baseline and boundary

The checkout started at `23e683189b4e7517b0878961e263195803890341` with earlier uncommitted migration work. The pre-edit SHA-256 manifest of tracked and nonignored working files had digest `4e05822077e47a469ac044554f176d00e80b66dc35ade5d008e0839de64d78b1`. The Tauri 25–28 reports record Sebastian Romero’s approvals for those disposable phases.

The new pure helper is the only addition under `src/shared`. Existing contracts, preload and `scripts/migrate.ts` match main. The route union remains 54 commands, six events and six streams, with 183 unavailable. Only `allow-dev-shell-invoke`, `allow-dev-shell-stream-start` and `allow-dev-shell-stream-cancel` remain. The main capability SHA-256 is `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2`. The Tauri configuration including CSP retains SHA-256 `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b`.

## Behavior and verification

### Independent regression evidence

After the full gate the four Resume suites passed all 28 tests. The independent verifier separately passed 441 tests in 14 suites and rejected 32 mixed launcher arguments. The storage test `reconstructs only the selected transcript, commits one visible follow-up and preserves both sources` verifies the effective executor input and the actual saved rows. The UI test `pins each click to the latest turn without sending or clearing the draft, even on repeated interruption` exercises repeated explicit follow-ups. Tests also cover a lost response with read-only refresh.

The Rust broker pins the grant, feed and generation and invalidates outstanding history reads on start. Node reselects the latest source under the checkout guard and commits the new turn with exactly one visible user message. The original row remains intact. Delivery retains an inert model, session, harness and plan mode. A missing latest session selects explicit null. The recovered transcript has a 24,000 UTF-16 unit JSON budget. An independent synthetic case produced a 72,160-byte effective prompt, larger than a 64 KiB protocol frame. Constructing it within Node keeps the wire compact and the transcript out of stored follow-ups, markers and logs.

### Rust Anything

The pinned local Rust Anything 6.1.0 CLI used Node 22.12.0 and seed 29. The final fingerprint is `8f24877ad94b69ea`. The input SHA-256 is `a64043c36d058803eee97cf52845cfb2c2e6e0bece7c3101d4f8f9628e3b1981` and the recording SHA-256 is `2e34f3c64bf70602d24021070d0ff82c805356137d4cdfefb087cfeb1e296fb6`.

Four generated probes initially exposed different handling of integral JSON numbers written with a decimal point. The Rust port now accepts exactly integral code units in range. Removing potential panics and handling invalid adapter inputs changed adapter metadata. The original inputs and recorded results kept their hashes. The final comparison matched 39 recordings, 100 fresh probes, 50 perturbations, 40 independent valid cases and four SQLite observations with zero differences. A stale-source fault caused one mismatch and an oversized-budget fault caused three. Restoring the comparison passed.

### Packaged macOS arm64 results

Each of the two complete packaged sweeps observed 14 dispatches, eight restarts and nine successful cleanups. The workflow preserved the draft, showed incremental output, ran sibling tabs, stopped and resumed Research, finished Delivery, exercised ordinary Send and Force, reloaded and quit during active replies. Each crash run had exactly one dispatch. A separate SQLite probe checked the private seed snapshot against committed runtime rows after exit.

| Sidecar death | Research and Delivery after restart |
| --- | --- |
| Before initial commit | No new row. The original interruption remained eligible. |
| After commit, before the start frame | One new interrupted row with only the visible follow-up. |
| After a saved delta, before delivery | One interrupted row with exactly the saved prefix. |
| After completion, before terminal delivery | One complete reply. Resume was absent. |

The packaged checks confirmed stale-feed denial, no automatic replay, network denial, unchanged source, repository and worktrees, positive shutdown acknowledgment, process exit and fixture removal.

## Validation gate results

| Gate | Result |
| --- | --- |
| `bash ci/harness-gates.sh format lint typecheck`, `npm run tauri:dev:typecheck` and route inventory check | Passed. A widened string in a negative transport test was corrected to a literal before the rerun. |
| `bash ci/harness-gates.sh` | Passed. 3,593 tests passed, three skipped. One platform-specific PTY case and two opt-in Yarn workspace cases were skipped. Electron build, dispatch isolation and dependency dry run passed. |
| Dependency audit | Advisory findings remain. npm reported 53 vulnerabilities including 30 moderate, 16 high and seven critical. This phase changed no application dependencies. |
| Rust checks | Shell formatting and Clippy passed. Locked tests passed for the shell (83), stream comparator (3) and Resume comparator (4). |
| `npm run tauri:dev -- --fixture-chat-resume` | The actual foreground command launched the native app and staged sidecar. A final terminal interrupt after startup left zero observed processes and zero owned profiles. |
| `npm run tauri:dev:chat:resume:smoke` | Passed twice including the independent rerun. |
| `npm run tauri:dev:chat:resume:parity` | Lead and independent runs returned identical results including both negative controls. |
| Previous fixture checks | Tauri 25–28 parity reruns passed with 30, 36, 48 and 48 recorded cases respectively and zero differences. All earlier chat smokes passed, along with Knowledge approval and event refresh, seven Settings routes and 25 default routes. |
| Frozen surface and scope | Diff and inventory checks passed. Default arm64 Node 22.12.0 staging was restored. Inspection of 841 staged entries found no comparison tooling, replay addon, recordings or comparison fixtures. No development app processes or temporary session roots remained. No production root exists. |

## Issues and deviations

- The first terminal interruption left a detached development process group. The lead stopped the identified app and confirmed the sidecar exited before removing only that launcher-owned profile. The launcher now handles repeated termination signals through cleanup. A follow-up run removed the profile but signaled the foreground process observer too. An interrupted process scan now retries once using the original identity tracker. Other failures propagate. The final terminal replay confirmed cleanup without a scan error. The 56 launcher tests include both regressions.
- The pre-port adapter fingerprint was `68b3e4b674e2324f`. The final adapter handles invalid input explicitly. No runtime expectations were regenerated to explain the numeric mismatch.
- Some renderer tests emitted React `act` warnings. The packaged assertions exercise the actual WebView separately. This proof covers the scripted synthetic cases on native macOS arm64. It does not establish live provider recovery, arbitrary scheduling, Intel compatibility or production readiness.

## Heightened scrutiny and review

The technical review covered the renderer IPC boundary, Rust and sidecar authentication, process ownership, private filesystem and SQLite writes, resource packaging and the comparison tooling. The initial review requested negative bootstrap tests and a launcher setup-failure cleanup case. Both were added, along with seven restart tamper cases. Follow-up technical review passed. The independent verifier also reran the 56 launcher tests after the signal fixes.

The main maintenance risk is drift among the exact allowed session tuple, scripted reply, and fixed validators in Node, Rust and the external probe. Keep the independent checks when any of these change. No provider execution, credentials, tools, attachments, fork consumption, network grant, live or imported profile, signing, publication or cutover is authorized.

## Acceptance criteria

- [x] Explicit, tab-scoped Resume preserves saved progress and the draft. A stale source cannot be reused.
- [x] Synthetic session continuity and bounded text recovery match the reference decisions.
- [x] Both crash matrices, independent SQLite checks and concurrent stop, force and shutdown behavior passed.
- [x] Technical review and independent verification passed.
- [x] Full validation gate, earlier fixture regressions and final staging inspection passed.
- [x] Sebastian Romero approved the Tauri 29 security boundary for disposable profiles only.
- [x] **Production Tauri remains NO-GO.**

## Human security review and closure

Sebastian Romero approved explicit, user-initiated Resume in `--fixture-chat-resume` for disposable profiles only. The approval covers continuing an inert synthetic session or reconstructing bounded text from the same tab, saving the visible follow-up and scripted reply to the temporary database, and recovering committed history without automatic replay.

Live and imported profiles, real provider execution, credentials, tools, network access and production cutover remain outside this approval. **Production Tauri remains NO-GO.**
