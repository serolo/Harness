# Implementation report — Tauri 32 offline Git workbench and staging review

[Implementation plan](../plans/tauri-32-offline-git-workbench-and-staging-review-plan.md)

**Tauri 32 is complete for disposable profiles. Production Tauri remains NO-GO.** Scope is the read-only disposable Git workbench on macOS arm64. Tauri 31 retains its separate combined comparison.

## Baseline and orchestration

The checkout started at `23e683189b4e7517b0878961e263195803890341` with 344 existing status entries. Captured working file hashes and default staging metadata before editing. Host Node 22.23.4, Cargo 1.100.0, native Darwin arm64. TeamCreate was unavailable. Parallel subagents worked in bounded waves with independent tests. The lead integrated the launcher, transport, renderer entry, inventory and proofs.

## Implementation and regression history

The initial inventory check and 108 reference tests passed. The launcher and area tests first failed on missing admission and the missing read session. After implementing the separate grant and reusing the sealed checkout, 71 launcher, fixture and proof marker tests passed. The independent test author found that the upstream prefix check accepted an unexpected suffix. The new exact comparison fixed the failing regression. All 61 Node tests in four suites and 150 transport tests passed. The new comparison reference was recorded before the Rust port.

### Integration

All three layers now admit the two workbench commands only under the separate grant. The Tauri typecheck, inventory, 202 transport, sidecar and inventory tests and 96 native tests passed. The existing renderer suites passed 49 cases. A sandboxed authenticated probe used three separate disposable fixtures. Each served two generations with stale reads denied and full shutdown acknowledgements. A substituted marker, edited configuration or modified index prevented the next boot. Only a fixed failure category was emitted. All three fixtures were removed.

### Initial review

The first Rust Anything and packaged arm64 runs passed. The independent reviewer found four problems. Regression tests reproduced loss of an original request slot after a duplicate ID, failure to revoke an earlier list when saturated, incorrect handling of non-UTF-8 and oversized previews, and undetected grant edits after byte restoration. Refresh now supersedes pending reads before acquiring capacity, only the handler that claimed a slot can release it, and the two bounded preview errors preserve the usable list. Workbench proof files now use bounded regular-file reads and a compact JSON round trip to reject duplicate keys. The Rust grant and launcher seal also pin marker change time. After the fixes, 364 focused cases across 15 files passed, the four Rust workbench tests passed, and independent code review passed.

The independent verifier saw the OS deny outbound connections in both Node and Git, writes to the database copy and reads outside the sandbox. Read-only access to the copy succeeded. Swapping then restoring a leaf, parent directory or index during a live preview blocked that pending read and subsequent reads. All three probes acknowledged shutdown with empty stderr. Seven earlier Rust Anything suites completed. Post-fix authenticated marker, configuration and index probes passed again.

## Ownership and results

| Owner | Work | Result |
| --- | --- | --- |
| Integration lead | Baseline, launcher and sealing, registration, mode discovery, inventory, integration, corrections, packaged execution and documentation | Implemented |
| git32node | Git observations, projections and Node-side session | Implemented |
| git32native | Broker, supervisor, ledger and packaged driver | Implemented |
| git32ui | Shared React panes and read-only selection | Implemented |
| git32parity | Electron recording adapter, Rust Anything runner and Rust comparison | Implemented |
| git32tests and git32uitypes | Independent Git, protocol, renderer, ledger, seal and comparison tests | Passed after corrections |
| git32review | Independent technical review | Initial fail, then pass on all four findings |
| git32verify | Adversarial process, filesystem, route and packaged checks | Independent technical pass after visibility fix |

## Task evidence

| Task | Outcome |
| --- | --- |
| 1. Baseline | Checked 1,502 file hashes. Reran the pre-change inventory and the five reference suites before implementation. Kept existing working changes. |
| 2. Exclusive launch | Only the standalone flag creates the workbench. The launcher creates the synthetic checkout, seals the profile, index and files, and checks the grant and digest at teardown. |
| 3. Two Git reads | Compared the real Electron handlers with the sidecar on one checkout. Staged uses HEAD and index. Unstaged uses index and worktree. Both accept the same destination independently. Renames use the original name for the old side. Untracked counts are zero. |
| 4. Ownership | Rust and Node both bind selection to the latest list. The broker checks window, feed, generation, ticket and payload. New lists revoke old selections. Only the two workbench reads join the four bootstrap reads. Tauri 31 keeps its three comparison reads. |
| 5. UI | Shared GitChangePanes and restricted Monaco show branch details, ordered lists, stats and unified or split previews. Explicit Refresh renews access after lost authority. No stage, unstage, commit, watcher, event, stream or remote action is granted. |
| 6. Rust parity | Passed recording, held-out inputs, independent cases, real observations and three negative controls. The Rust implementation stays in the verification crate. |
| 7. Packaged workflow | Both post-fix macOS arm64 runs passed with the actual renderer, Git and supervised Node. Additional closure evidence follows below. |

### Rust Anything

Rust Anything 6.1.0, Node 22.12.0, ICU 76.1, en-US, rustc 1.100.0. Seed 32. Fingerprint `bde5227f4993a77f`. Recording SHA-256 `ef802d2134e4d6ec5a9e4197b7079f512bfe43bb5946767a0ad8e5ec6f4f6a1d`. The 48 recordings matched. Held-out execution included 100 fresh and 50 perturbed inputs, plus 36 additional cases, four independent cases and eight real Git observations. Zero accepted, failed, ill-typed or unexplained differences. Swapping index and HEAD caused 18 differences, merging same-path rows caused 12 and changing the untracked default caused 48. Restored comparisons passed. The Rust port was corrected to treat integral JSON numbers consistently with JavaScript. Earlier comparison fingerprint `abbc0ce3ca1bb3d0` was preserved.

### Heightened scrutiny

- IPC, process and Git authority are restricted to one synthetic workspace. Only the existing invoke bridge can discover the grant. The sandbox rejects network, external reads and writes to the copy. Git runs with fixed arguments, literal paths, sanitized configuration, no locks or prompts and bounded lifetime. Supersession cancels active work.
- Workbench limits are 8 in flight, 64 combined rows, 512 bytes per path, 64 KiB per side, 128 KiB per patch, 256 hunks, 256 KiB stdout and 8 KiB stderr. Deadlines are five seconds per Git invocation and ten seconds per request. Binary, invalid UTF-8 and oversized previews leave other valid rows usable.
- The packaged driver exercised both views, rapid A/B/A selection of the same path, rename, deletion, empty and untracked files, blocked then valid previews, Refresh, reload and close with Git running. Killing Node during a read gave exactly one restart. Stale reads failed before explicit Refresh. Both runs reported unchanged profile and checkout, all owned processes exited and fixtures removed.
- The route inventory now admits 59 of 214 commands across development modes, with six events and six streams. 155 commands and 178 of 249 routes remain unavailable. No production permissions, credentials, live profile, schema, preload, shared contract, signing, publication or cutover changes.

## Files changed

Line references identify the integration points in this working tree. Generated build products and scratch probes are excluded.

| Modified path | Lines or responsibility |
| --- | --- |
| `.prettierignore`, `package.json`, `vitest.config.ts` | 13, 61–62 and 51–53. Ignore verification build output and register scripts and tests. |
| `scripts/tauri-dev-shell.mjs`, `scripts/tauri-dev-shell.test.ts` | 154–221, 2293–2295, 2529–2770, 2957–2961, 3165–3285, 3336 and tests near 248–378. |
| `scripts/tauri-route-inventory.mjs` and `.test.ts`, `reports/tauri-route-inventory.md`, `docs/tauri-route-parity.md` | Route sources near 27, union assertions near 58, generated coverage and remaining work near 60. |
| `spikes/tauri-dev-shell/README.md` and `AGENTS.md` | Usage and boundaries near 3–25 and 10–17. |
| Shell `src-tauri/src/{lib,broker,supervisor,diff}.rs` | Registration and packaged driver at lib 11 and 719–723, admission and crash check at broker 140–211 and 1467–1536, grant, tickets and recovery at supervisor 647–903 and 2700–2927. Reuse validators in diff 18–199. |
| Shell `src/transport.ts` and `src/transport.test.ts` | Exact selection, discovery and dispatch at 157–178, 421–423, 597–616 and 828, tests near 11–316. |
| `src/main/tauri/devShellDiffGit.ts`, `devShellSidecar.ts` and `devShellSidecar.test.ts` | Preview limit 272–336, bootstrap and protocol through 2085, admission tests near 391 and duplicate ownership at 2459. |
| `src/renderer/ipc/transport.ts`, `bootstrap.tsx`, `app/App.tsx`, `app/AppLayout.tsx`, `app/AppLayout.test.tsx` | Discovery and read-only entry near 26, 28, 16, 290–309 and 63. |
| `src/renderer/features/diff/GitWorkbench.tsx` and `AGENTS.md` | Shared panes and restricted controls near 286–546, boundary notes near 37. |

Created the following files and their tests.

- `scripts/tauri-dev-shell-git-workbench-{fixture,parity,smoke}.mjs` and matching `.test.ts` files.
- `spikes/tauri-dev-shell/git-workbench-rs/` with `.gitignore`, `Cargo.toml`, `Cargo.lock`, `build.rs`, `electron.mjs`, `fixtures.mjs`, `heldOut.mjs`, `independent.mjs`, `index.cjs`, `reference.mjs`, `replay.ts`, `transcript.mjs` and `src/{lib,port}.rs`.
- `spikes/tauri-dev-shell/src-tauri/src/git_workbench.rs` and `git_workbench_smoke.js`.
- `src/main/tauri/devShellGitWorkbench.ts`, `devShellGitWorkbenchProjection.ts`, `devShellGitWorkbench.test.ts` and `devShellGitWorkbenchGit.test.ts`.
- `src/renderer/features/diff/FixtureGitWorkbench.tsx`, `FixtureGitWorkbench.test.tsx`, `useFixtureGitWorkbench.ts` and this implementation report.

## Native verification and corrections

The independent verifier passed 404 tests and repeated the Rust comparisons with identical results. The independent packaged workflow timed out after clicking the first staged row. That result reopened native verification. The verifier restored 698 default resource files byte for byte. The first diagnostic separated the startup selection from the A/B/A race. It incorrectly required split mode for a pure deletion, which Monaco compact mode may render inline. The corrected driver checks that deletion in either layout and still requires both columns for the partial file. Its timeout code 175 means the staged row was selected with two columns but the expected first original line was missing in the sampled DOM. A local Chromium reproduction of the restricted DiffView with the same synthetic text rendered both sides correctly twice. This does not establish WebKit parity.

The final Rust shell Clippy check passed with warnings denied. All 98 shell tests and four workbench Rust tests passed. The packaged timeout probe shortened the child wait to 1.4 seconds in the test process. It produced the expected timeout and zero remaining roots. The developer command launched with its supervised Node process. SIGINT produced the expected interrupted exit and zero remaining roots.

### WebKit recovery

A disposable local WKWebView with the real React workbench, Monaco, bundled CSS, synthetic file replies and the packaged action script reproduced timeout code 175. An occluded WebView retained two 390-pixel columns with zero painted lines. The same view returned success with both expected lines after it became visible. Three new failing tests covered hidden initial and workflow phases and retention of a recorded error. The workbench smoke now pauses on a hidden document, requests visibility once per occlusion via the existing Rust window handle and retains the original deadline. It still checks the original lines, edited lines and both layout geometries. No normal application window behavior or new capability is involved. All five driver tests passed. The isolated WebKit replay now returned the wait code while hidden and success only when visible.

### Final verification

The independent code reviewer reproduced the distinction between hidden (250), visible with empty columns (175) and matching painted lines (255) using the actual driver. Review passed with the 30-second deadline unchanged. The focused set passed 367 tests in 15 files. Tauri 31's packaged comparison passed both phases and all 37 prior packaged chat scenarios passed. Both Knowledge approval scenarios passed, including event refresh. Settings passed with seven routes and one restart. The default shell passed with 25 routes and one restart. The corrected packaged workbench then passed workflow and restart in sequence.

## Validation gate results

| Check | Result |
| --- | --- |
| Format, lint, TypeScript and Tauri typecheck | Passed |
| Electron Vitest | 3,725 passed in 322 passing files. Three skipped tests were the Windows-only PTY case and two opt-in Yarn workspace smokes. |
| Focused behavior | 367 passed in 15 files. The separate post-gate run of the Git workbench suite passed all six cases. |
| Rust | Formatting and shell Clippy with warnings denied passed. 98 shell, 3 stream, 4 Resume, 4 fork execution, 2 diff and 4 workbench port tests passed. |
| Electron build, dispatch isolation and dependency dry run | Passed |
| npm audit | Advisory findings remain open. 30 moderate, 16 high and 7 critical, 53 total. No dependency upgrades were made. |
| Inventory, source checks and restoration | Passed. Frozen paths unchanged, no new permissions or root Tauri project. |
| Independent review and verification | Both passed after corrections. The verifier repeated workflow and restart with zero and one restarts respectively, including real Monaco rendering, stale denial, unchanged seals and no surviving processes or fixtures. |

### Resource and baseline comparison

The final default stage used arm64 Node 22.12.0, ABI 127 and source digest `bd111b4768f88552360d0f14895435c8b2ef63182d1545c5312e19e5af0aced1`. The verifier compared 698 staged files across the final rerun, inventory SHA-256 `1115e376376107598d5a9adb51d2fbcc1e50b65c29ee48fef062eaee4673f996`. The packaged shell, Node, PTY and SQLite modules were arm64. Package and lock files matched the sidecar with only better-sqlite3 and node-pty as direct dependencies. The pre-existing SQLite test extension and tar-fs dependency fixtures remain. No workbench test binary, recording, fixture or Rust replay library was staged.

The baseline comparison found 56 files changed or added excluding this report. SHA-256 `5ac78b8fd9ad5c46f2bb1820de1feb5af693de9cae04982a102b334afb4dc6f8` covers sorted file hashes, two spaces, repository-relative path and LF. The verifier compared 95 protected files. The frozen sessionRecovery exception retained its planned digest. The main capability hash is `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` and the configuration hash is `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b`. The three existing grants remain invoke, stream start and stream cancel. The workbench itself denies all streams.

## Verification procedure

1. On Apple silicon, run `npm run tauri:dev -- --fixture-git-workbench` and select **Development**. Inspect `partial.txt` under **Staged**. Only the first line changes. Under **Unstaged**, the left side starts with the staged version and the second line changes. Toggle the layout, select another file, and use **Refresh**. Quit to remove the fixture.
2. Run `npm run tauri:dev:git-workbench:parity` with the default stage and cached verification tools. Run `npm run tauri:dev:git-workbench:smoke` separately with an available macOS desktop. The test needs WebKit to paint both layouts. It can bring its own test window to the foreground.
3. The focused behavior test `isolates staged and unstaged areas even for a partially staged path` in `src/main/tauri/devShellGitWorkbench.test.ts` checks both sides against the fixture. The same suite compares all fields against the registered Electron handlers and exercises invalidation and rejected paths.

### Limits and rollback

The proof covers a sealed Apple silicon fixture. Review is read-only. Unsupported paths, Git metadata and large or binary previews are intentional refusals. Monaco DOM changes may require another native proof. Rust Anything validates a test port against the pinned TypeScript reference. Node still owns execution and SQLite. Neither these results nor an approval for this phase establishes production readiness or native Intel support.

Quit the disposable app and omit the flag to return to the default development shell. For source rollback, remove only Tauri 32 changes, regenerate the route inventory and run `npm run tauri:dev:stage`. No data migration or database rollback is needed.

## Acceptance and review status

- [x] Exclusive disposable admission and unchanged earlier modes.
- [x] Separate index-aware previews and metadata match the supported Electron cases.
- [x] Bounded reads, rejection of mutations and isolation under pressure and races.
- [x] Rust Anything agreement and detection of all deliberate changes.
- [x] Packaged workflow, crash recovery, tamper rejection and cleanup.
- [x] Blocking gates, focused behavior, inventory, staged resource restoration, technical review and independent verification.
- [x] Sebastian Romero approved the Tauri 32 security boundary for disposable profiles only.

## Human security review and closure

On 2026-12-17, **Sebastian Romero** approved the Tauri 32 security boundary for disposable profiles only. The approval covers the standalone `--fixture-git-workbench` mode on one synthetic checkout, its read-only `git:workingChanges` and `git:fileChange` commands, sandboxed Node and Git processes, index integrity, request ownership, bounded previews, packaged resources and cleanup.

Independent review, Rust Anything parity and both packaged WebView scenarios passed. At closure, the 56-file implementation digest, native capability and configuration hashes matched the [verified baseline](#resource-and-baseline-comparison). The approval excludes live and imported profiles, user repositories, Git mutations after sealing, credentials, network access and production cutover. **Production Tauri remains NO-GO.**
