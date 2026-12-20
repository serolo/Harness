# Implementation report — Tauri 30 offline forked conversation execution and session isolation

**Tauri 30 is complete for disposable profiles only. Production Tauri remains NO-GO.** The work targets one synthetic Delivery conversation and one fork. It does not enable live agents or production profiles.

## Plan

[Tauri 30 plan](../plans/tauri-30-offline-forked-conversation-execution-and-session-isolation-plan.md)

## Orchestration and baseline

Parallel subagents ran in bounded waves. TeamCreate was unavailable. The lead owns integration, launcher, transport, independent SQLite probe and documentation. Separate coders own Node, Rust and WebView automation, React and the Rust Anything verification crate. An independent test author owns TypeScript tests. Code review, independent verification and human review are separate gates.

The checkout began on `codex/tauri-08-workspace-lifecycle` at `23e683189b4e7517b0878961e263195803890341` with earlier migration work present. The pre-edit SHA-256 manifest of tracked and untracked source, scripts, development-shell files, docs, reports and configuration was `a7192b9b75b49f9e341e9552c95ea0b6f61fc9c7d429ab5f8b0474100b9208bc`. The status listing digest was `15da7a6dfc2b0b91f48684ce20a6c03d5f62f7763efc044384b1fa6b89ddc7c3`. Tauri 25–29 have individual named approvals. None authorizes this phase.

The native host reported Darwin arm64, Node 22.23.4 and Rust/Cargo 1.100.0. Default staging uses Node 22.12.0 ABI 127. The cached Rust Anything 6.1.0 executable matched SHA-256 `3c321bc9fee537892bab135eb84f20675e6c41246af92e9030e8edd1e6ce7e46`.

## Tasks and validation

| Task | Evidence |
| --- | --- |
| 1. Baseline | Route inventory current and 251 reference tests passed. Two new launcher cases and four SQLite cases initially failed. Four new UI tests reproduced the missing Fork action. |
| 2. Launcher | Standalone marker and exclusive grant wired. The test suite exercises mixed flags and failed setup cleanup. |
| 3. Node | All 82 focused tests passed, including 16 independent fork tests. The test “rolls back the scoped CAS with its owner transaction and admits only one of two competing repository claims” exercises the actual repository. |
| 4. Transport | Private start intent and scoped grants added. The launcher, inventory and transport run passed 214 tests. Tauri typecheck passed. |
| 5. Existing renderer | Fork, per-tab Send, Stop, Force, draft-preserving Resume and read-only refresh run in ChatPanel. A waiting send can be canceled before any bridge call. |
| 6. Rust Anything | Passed the pinned comparison, held-out probes, independent inputs, SQLite observations and three negative controls. |
| 7. Packaged proof | Two complete arm64 sweeps each passed all 13 scenarios. See the recovery matrix below. |

## Files changed

- **Launch and packaging** — `scripts/tauri-dev-shell.mjs` (flag and environment around 126–650, database copying around 1271, proof and admission around 2020–2310, marker and cleanup around 2640–3150), its test file, `package.json`, `vitest.config.ts` and `.prettierignore`. Added `scripts/tauri-dev-shell-chat-fork-stream-{smoke,parity}.mjs`, their unit tests and `tauri-dev-shell-chat-fork-stream-probe.cjs`.
- **Node** — Added `src/main/tauri/devShellChatForkStream.ts`, its test file and `devShellChatForkStore.ts`. Updated `devShellChat.ts`, `devShellChatStream.ts`, `devShellChatStreamStore.ts`, `devShellSidecar.ts` and the authenticated protocol tests. The existing scoped claim and event repositories are unchanged.
- **Native shell** — Added `chat_fork_stream.rs` and `chat_fork_stream_smoke.js` under `spikes/tauri-dev-shell/src-tauri/src/`. Updated `broker.rs`, `supervisor.rs`, `lib.rs`, `chat_stream.rs` and visibility of existing constants and test fixtures in `chat_resume.rs` and `chat_actions.rs`.
- **UI and transport** — Added `fixtureChatForkStream.ts` and `ChatPanel.fixtureForkStream.test.tsx` under `src/renderer/features/chat/`. Updated `ChatPanel.tsx`, `useFixtureChatStream.ts`, `src/renderer/ipc/{index,transport}.ts`, `spikes/tauri-dev-shell/src/transport.ts` and the matching IPC and transport tests. The Electron preload is unchanged.
- **Verification only** — Added the locked `spikes/tauri-dev-shell/chat-fork-stream-rs/` crate, replay adapter, synthetic cases, independent samples and SQLite comparison. These files stay outside packaged resources.
- **Scope and usage** — Updated both local agreements, the development-shell README, `docs/tauri-route-parity.md`, the route inventory script and test, and `reports/tauri-route-inventory.md`. Fork is listed separately from clearing. The union remains 54 commands, six streams, six events and 183 unavailable routes.

## Verification evidence

The packaged debug build used a native Apple silicon WebView and the regular renderer. It ran 30 explicit requests across 13 fresh profiles, with nine single replacements. The smoke driver checked controls and displayed replies. The Rust broker counted requests and delivered frames. A separate Node reader verified SQLite copies, including a WAL if present, at the supervisor’s recovery barrier before new clicks and after exit. It compared the original tabs, turns and events, checked the exact child seed columns and scripted reply prefixes, and verified final session ownership. The first fork-bearing attempt creates an exclusive one-byte marker in smoke mode. It survives a crash, and a repeated attempt cannot overwrite it.

| Scenario | Observed result |
| --- | --- |
| Concurrent workflow | Parent ran with seed pending. Child stopped independently, parent forced, draft preserved through Resume, next child Send completed. Reload interrupted a child and shutdown interrupted both active tabs. |
| Missing handle, parent echo and failed start | Three separate runs kept the first child session null. The next ordinary Send obtained a child ID. The failed start recorded one bounded error. |
| Before and after fork commit | Rollback left no child. Loss of the committed response preserved exactly one pending child. |
| Before and after claim commit | An open claim transaction rolled back to pending. A committed claim left an empty cleared child. Its next Send carried no inherited metadata. |
| After admission, before child capture | One prompt survived with no session. Explicit Resume recovered from child text only. |
| After capture, before started frame | A distinct child handle survived. Explicit Resume continued it. |
| After delta, before delivery | The committed prefix appeared once and the interrupted child resumed. |
| After completion, before terminal delivery | The completed turn survived. An ordinary follow-up succeeded. |
| Both tabs active | Both interrupted rows survived with different session IDs, and only the child resumed. |

The runtime TypeScript helpers were recorded before writing the comparison port. Rust Anything fingerprint `662c1349cbdfd8e3`, recording SHA-256 `add040a28592608dec400b0dcec81d5582ee7668a36b7c9913213361a9e7e1c2`. There were zero differences across 84 recorded decisions, 100 fresh probes, 50 perturbations with seed 30, 48 independently authored examples and eight migrated SQLite comparisons. Replaying a consumed claim, accepting a source echo and leaking sibling text produced two, two and sixteen differences respectively. The restored build passed. The earlier five comparison suites also passed without changing their references.

### Developer workflow

Run `npm run tauri:dev -- --fixture-chat-fork-stream` alone on native macOS arm64. Open **Development → Delivery** and use **Fork** on the completed reply. Send synthetic text, stop the reply, and select **Resume** to continue. The [developer instructions](../spikes/tauri-dev-shell/README.md#run-a-forked-conversation-on-apple-silicon) describe how to try concurrent replies and recover an uncertain start.

The public npm command started the development binary with its dedicated marker and an active sidecar owner. A foreground group SIGINT exercised the launcher’s interruption path. It reported `signal (sigint)` and left zero new disposable roots. The packaged WebView driver exercised the UI actions. No manual human UI run is claimed.

## Gate results

| Check | Outcome |
| --- | --- |
| Fast and full Harness gates | Passed formatting, ESLint, TypeScript builds, 3,639 tests with three skips, Electron build, dispatch isolation and dependency dry run. The advisory audit ran in offline mode and cannot establish a current vulnerability count. |
| Targeted checks | All seven plan groups passed with 251, 106, 82, 152, 184, 2 and 17 tests respectively. Groups overlap. Tauri typecheck passed. |
| Rust | Formatting and Clippy passed. The shell passed 89 tests. The stream, Resume and fork comparison crates passed 3, 4 and 4 tests respectively. |
| Native architecture | Independent architecture checks found arm64 in the packaged app, Node, PTY and SQLite binaries. |
| Frozen surfaces | Baseline comparison and Git checks passed. No changes to shared code, preload, production database or IPC handlers, migrations, native permissions or CSP. No root `src-tauri`. |
| Independent results | The verifier passed 365 focused tests in 16 files, rejected 37 malformed or mixed launcher inputs and verified a long cross-workspace recovery case. Independent parity and all 13 WebView cases passed, with no residual session roots. |

The change manifest excluding this report contains 54 files. Its SHA-256 is `ff3e5b17c88fe98ac82393515cfc28394e5f7ee0fc1125f44ac3fec3425bf246` over sorted lines of file SHA-256, two spaces, repository-relative path and LF. Use this scope to separate Tauri 30 from earlier uncommitted work. The shell capability file SHA-256 is `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` and the native configuration SHA-256 is `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b`.

### Regression checks and restoration

All 24 earlier packaged chat checks passed. The runs covered nine Resume cases, five streaming cases, six fork and clear cases, two tab editing cases and two history cases. Both Knowledge approval scenarios passed, including the event refresh. Settings passed with reload and restart. The default smoke passed with 25 routes and one restart.

Restored the default arm64 stage and verified its manifest. It contains no replay addon, fork probe, comparison recording or Rust Anything executable. The final scan found zero launcher session roots and zero fork-profile test roots. The capability and configuration checks and `git diff --check` passed after restoration.

## Issues and corrections

- The first package boot rejected unrelated synthetic settings and secret sentinel files. The launcher now copies just the closed, checkpointed database into this runtime and leaves the source fixture untouched. The new regression covers the copy and the independent sidecar test rejects an extra file.
- Review identified a sibling start invalidating an in-flight read. The renderer serializes confirmations and defers a conflicting start until the saved state arrives. Cancel during that wait releases only the local reservation. Tests exercise both paths.
- A temporary filesystem mock initially affected unrelated protocol tests. The scoped mock now restores cleanly. The combined launcher, renderer and protocol rerun passed all 110 tests.

## Security and rollback

Heightened scrutiny covers the renderer IPC boundary, native supervision, disposable filesystem and SQLite writes, packaged resources and verification tools. The one-shot claim commits before the first prompt. A crash after consumption can leave a child without a turn. Refresh reads the cleared row and only an explicit ordinary Send can proceed. No seed is restored and no provider is contacted.

Quit the isolated shell and omit the flag to return to the normal development launcher. Restore default staging with `npm run tauri:dev:stage`. Revert only this phase’s changes for code rollback. No user schema or credential migration is involved.

## Acceptance criteria

- [x] One eligible fork, untouched source and original fixture modes preserved.
- [x] One-shot SQLite claim, rollback, competing requests and crash windows verified.
- [x] Concurrent parent and child Send, Stop, Force, follow-up and explicit Resume confirmed in the packaged WebView.
- [x] Stale selectors, sibling leakage, provider echoes and automatic replay rejected.
- [x] Rust Anything parity and independent fault checks passed.
- [x] Shutdown, cleanup, full gates, technical review and independent verification passed.
- [x] Named human security approval recorded for disposable profiles only.

## Human security review and closure

Technical review passed after the startup and sibling-read findings were corrected. Independent verification passed on a fresh run of all 13 packaged scenarios and the full fork comparison. The verifier also checked 37 invalid launch combinations, seven forged or stale selections and a recovery input of 64,000 UTF-16 units.

Sebastian Romero approved the **Tauri 30 disposable-only security boundary** on 2026-12-16. The phase-specific response was “Approve” in this conversation. Reviewer attribution uses his earlier explicit identification in the same thread. The scope is one synthetic parent and child, one-shot seed use and offline session recovery on the implementation manifest above. The approval excludes live or imported profiles, real provider execution, credentials, network access, external actions and production cutover. **Production Tauri remains NO-GO.**
