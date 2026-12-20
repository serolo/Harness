# Implementation report — Tauri 31 offline Git changes and diff review

**Tauri 31 is complete for disposable profiles only. Production Tauri remains NO-GO.**

## Plan

[Offline Git changes and diff review](../plans/tauri-31-offline-git-changes-and-diff-review-plan.md) covers one read-only review surface in the disposable macOS arm64 shell. The developer can inspect a synthetic worktree against a target, against HEAD or at an individual commit. The existing Node sidecar owns all Git and repository reads. No live or imported profile participates.

## Orchestration and baseline

The working checkout started at `23e683189b4e7517b0878961e263195803890341` with 320 existing status entries, including previous migration work. File hashes were recorded before editing. Host tools were Darwin arm64, Node 22.23.4 and Cargo 1.100.0. TeamCreate was unavailable. Parallel subagents handled separate modules and independent tests in waves. The lead handled the React integration directly and serialized shared staging and proof runs.

| Owner | Scope | Result |
| --- | --- | --- |
| Integration lead | Baseline, launcher, transport, UI, smoke runner, inventory, fixes and docs | Implemented |
| Node coder | Bounded Git, integrity checks, scope and sidecar dispatch | Passed |
| Native coder | Rust grants, supervision and WebView driver | Passed |
| Parity coder | Reference recording, Rust comparison crate and negative controls | Passed |
| Independent test authors | Faults, route isolation, rendered states, reference cases and held-out examples | Passed |
| Code reviewer | Confinement, launch environment and pressure findings | Re-review passed after repairs |
| Verifier | Separate authenticated probes, tests, parity and packaged WebView reruns | Technical PASS for criteria 1–5 |

## Tasks and evidence

| Task | Outcome |
| --- | --- |
| 1. Freeze the baseline | Inventory and 117 reference tests passed. Recorded the working manifest and protected surfaces. Independent tests first failed on missing flag admission and the missing read session. |
| 2. Build a sealed fixture | Standalone `--fixture-diff` creates one private repository with a linked checkout, local history, two comparison targets and a checkpointed SQLite copy. The launcher rechecks the original seal after cleanup of owned processes. |
| 3. Read through Node | The sidecar validates the menu, current scope, latest list and destination before a lazy read. Production Electron Git and diff services provided the comparison baseline. No watcher, write session, repository picker or persisted target. |
| 4. Constrain transport | The grant is scoped to the owner, generation and current selection. Rust limits pressure to eight pending reads. Only four bootstrap reads and `diff:menu`, `diff:query` and `diff:fileQuery` are available to this fixture. Inventory passed with 57 of 214 commands, six events, six streams and 180 unavailable routes out of 249. |
| 5. Show changes | Reused the Harness workspace selector, CommitFilter, FileTree and Monaco. Selection is local. Preview restrictions exclude comments, external links, editing and size overrides. Late successes and failures are discarded. |
| 6. Compare with Rust Anything | Pinned TypeScript, pure Rust projection, independent cases, real Git and three deliberate mismatches passed. Earlier Tauri 25–30 parity commands all passed. |
| 7. Demonstrate native behavior | Two packaged runs and two independent repeats passed. Verified restart, reload, stale access, cleanup under load and a separate launch interruption and timeout. The prior smoke suite passed. |

## Files changed

- **Launcher** — Added `scripts/tauri-dev-shell-diff-{fixture,parity,smoke}.mjs` with matching test files. Updated `scripts/tauri-dev-shell.mjs` (admission and environment at 154–655, execution and cleanup at 2273–3297), its tests, `package.json`, `vitest.config.ts` and `.prettierignore`.
- **Node** — Added `src/main/tauri/devShellDiff.ts`, `devShellDiffGit.ts`, `devShellDiffProjection.ts` and session and Git tests. Updated `devShellSidecar.ts` (192–2082) and its protocol tests.
- **Native and transport** — Added `diff.rs`, `diff.sb` and `diff_smoke.js` in `spikes/tauri-dev-shell/src-tauri/src/`. Modified `broker.rs` (144–2420), `supervisor.rs` (411–3975), `lib.rs` (registration and smoke dispatch), `spikes/tauri-dev-shell/src/transport.ts` (396–781) and its tests.
- **Renderer** — Added `FixtureDiffReview.tsx`, its tests and `useFixtureDiff.ts` under `src/renderer/features/diff/`. Updated `DiffView.tsx` (75–340), `src/renderer/ipc/transport.ts`, `bootstrap.tsx`, `app/App.tsx`, `app/AppLayout.tsx` (43–303) and layout tests.
- **Verification only** — Added `spikes/tauri-dev-shell/diff-rs/` with the locked Rust crate, build and replay adapters, fixtures, transcripts, reference and independent samples. No proof code is needed by the running sidecar.
- **Documentation** — Updated both relevant local agreements, the shell README, `docs/tauri-route-parity.md`, the route inventory script and tests and `reports/tauri-route-inventory.md`. Added this report.

## Verification evidence

### Automated comparisons

`node scripts/vitest-electron.mjs run src/main/tauri/devShellDiff.test.ts` passed all five tests in a separate rerun. The case “agrees with Electron services for each scope and supported file without starting a watcher” compares the actual menu, ordered list and supported file details. Examples include staged, unstaged and partial changes, additions and deletions, rename, empty files, Unicode, multiple hunks, missing final newline and blocked binary and oversized previews. Uncommitted is the combined difference from HEAD. Index and working changes have no separate panes in this phase.

The independent verifier passed 407 targeted tests across 16 suites and reran all five renderer tests after the cleanup correction. Fresh authenticated sidecar probes rejected foreign owners and workspaces, unknown fields, traversal, revision expressions, an unlisted rename source, unsupported actions and content before renewing the menu and list. Separate marker, configuration and checkout tampering each prevented restart before readiness. Replacing a file or its parent with a link and restoring it during an active read invalidated the pending and subsequent requests. Network probes in Node and Git both received OS denial. An outside file read and a write-open of the copy also received OS denial. The verifier removed each owned root.

### Rust Anything

Both lead and independent runs of `npm run tauri:dev:diff:parity` passed offline with Rust Anything 6.1.0, staged Node 22.12.0, ICU 76.1 and seed 31. The result was 48 recorded matches, 100 fresh probes, 50 perturbations, 36 additional cases, three independently authored cases and nine Git observations. There were zero differences, accepted exceptions, failed probes or ill-typed cases. Changing the base, the rename join and the omitted hunk count separately detected 16, 16 and 24 differences. The restored comparison passed.

| Pin | Value |
| --- | --- |
| CLI SHA-256 | `3c321bc9fee537892bab135eb84f20675e6c41246af92e9030e8edd1e6ce7e46` |
| Fingerprint | `abbc0ce3ca1bb3d0` |
| Recording SHA-256 | `a16237e6cd6e80fc813c1ff1ba9d10ea369de4292df238cf36008a48dc681018` |
| Inputs SHA-256 | `25beacf488779f0a6eabb12443fbdff0624012174ce40918908314bda4fd3b1a` |

### Native workflow and faults

`npm run tauri:dev:diff:smoke` passed twice on native arm64, including the verifier's separate run. The driver checked both changed lines in split and unified Monaco layouts, renamed, untracked and Unicode entries, recovery from blocked previews, combined changes, older commits, the empty latest commit and a target reset. A held Git child was observed during reload and close. The fault run killed the first sidecar during a read, checked that its access was invalid, waited for a new process and required explicit Refresh and reselection.

| Phase | Restarts | Monaco | Stale denied | Shutdown | Seals unchanged | Processes exited | Fixture removed |
| --- | ---: | --- | --- | --- | --- | --- | --- |
| Workflow | 0 | Yes | Yes | Yes | Yes | Yes | Yes |
| Restart | 1 | Yes | Yes | Yes | Yes | Yes | Yes |

A separate launcher probe shortened only the smoke wait deadline to 1.4 seconds in the test process. It received the expected timeout and found zero roots. The actual `npm run tauri:dev -- --fixture-diff` command started the native process and its staged sidecar. Deliberate SIGINT produced a nonzero launcher exit and zero remaining roots. This interruption check is distinct from the successful shutdown checks above.

### Gate results

| Check | Result |
| --- | --- |
| Fast and full Harness gates | Passed format, lint, typecheck, Electron build, dispatch isolation and dependency dry run. Final test count was 3,671 passed and three skipped across 316 passing suites and one skipped suite. |
| Advisory dependency audit | 53 findings including 30 moderate, 16 high and seven critical. No dependency upgrade was performed. |
| Targeted suites | 324 tests in 12 files passed, including the failing-first Monaco lifecycle case. Tauri typecheck and inventory check passed. |
| Rust | Formatting and shell Clippy passed. 94 shell tests, 3 stream, 4 Resume, 4 fork stream and 2 diff crate tests passed. |
| Protected surfaces | 75 protected paths independently matched the baseline. Shared, preload, existing IPC and services, schema and migrations, permissions and CSP unchanged. The existing session recovery exception matched the plan. No root `src-tauri`. |

The changed-file digest excluding this report covers 55 files. SHA-256 is `7f2858aa515848b5258d75ce9b8d4deae247d52cea54166319509f96490c6084` over sorted file hashes, two spaces, repository-relative path and LF. The capability SHA-256 remains `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` and the native configuration SHA-256 remains `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b`.

### Regression checks and restoration

All 37 previous chat scenarios passed, covering 13 fork executions, nine Resume, five streaming, six actions, two tab edits and two history cases. Both Knowledge approval cases passed, including event refresh. Settings passed with seven routes, reload and one restart. The default smoke passed with 25 routes and one restart.

The final default stage reported arm64, Node 22.12.0, ABI 127 and source digest `c99d2f94d45ad334515d0f6202156202c24687cc47f2546f2b74ce4f48357d25`. The native executable, staged Node, PTY and SQLite modules were arm64. The verifier found identical default resource inventories before and after independent runs. The final package matched the sidecar package with only the two direct dependencies. The SQLite build includes its own `test_extension.node`. No Tauri 31 test binary, fixture payload, Rust Anything executable, replay addon, recording or Knowledge overlay remained. Final scans found zero launcher or synthetic test profiles and zero running shell or sidecar processes. Inventory and `git diff --check` passed after restoration.

## Issues, scope and corrections

- A byte-only seal missed a modification followed by restoration. The failing regression now passes with identity and filesystem change-time checks. Re-review passed after adding pressure controls, dedicated read, execution and write restrictions in the sandbox and explicit filtering of the launcher environment. Git uses the system empty home with system and global configuration disabled. It never uses a developer's Git home.
- The synthetic rename uses simple names because the Electron status parser receives quoted rename pairs for names with spaces. A separate committed change covers spaces. The supported fixture is intentionally narrow. This evidence cannot establish arbitrary-repository compatibility.
- The first native attempts exposed a CSS assumption in the driver, a Monaco disposal error and an incomplete inline-text check. The split check now measures both columns. The restricted viewer releases its unnamed models after widget disposal, with a regression that failed before the fix. A local Playwright reproduction showed Unified mode renders the deleted and added lines in separate containers. The driver verifies both in the visible column.
- The main maintenance risk is duplication between the Electron decisions, the bounded Node projection and the test-only Rust port. Preserve source and fixture pins. Rerun comparison and deliberate drifts when the TypeScript implementation changes. The WebView proof depends on Monaco's DOM structure and should be rechecked after upgrades.

## Heightened scrutiny and rollback

The security boundary includes launcher and packaging, process supervision, Git and filesystem access, the disposable database copy, native broker and renderer transport. Git uses fixed arguments, disabled optional locks, a five-second command timeout and a ten-second request deadline. The session caps previews at 64 KiB per side and 128 KiB per patch. The reviewer and verifier checked confinement, generation changes, output bounds, sandbox enforcement and teardown. No credentials, production or imported data, network access, real agent, external tools, Git writes after sealing, signing or publication are granted.

Quit and omit the flag to return to regular development. For a source rollback, remove only this phase's files and edits, regenerate the previous inventory and run `npm run tauri:dev:stage`. Preserve previous migration changes. No database migration or rollback is required.

## Acceptance criteria

- [x] Standalone fixture, three scoped reads, no production grants.
- [x] TypeScript comparison, combined changes, individual commits and bounded previews.
- [x] Independent adversarial probes and stale-owner tests.
- [x] Offline Rust Anything parity with all three negative controls.
- [x] Packaged native rendering, restart, invalidation and cleanup.
- [x] Full regression suite, documentation, independent technical verdicts and final restoration.
- [x] Sebastian Romero approved the Tauri 31 security boundary for disposable profiles only.

## Human security review and closure

On 2026-12-17, **Sebastian Romero** approved the Tauri 31 security boundary for disposable profiles. The approval covers the standalone `--fixture-diff` mode on one synthetic checkout, its three read-only diff commands, sandboxed Node and Git processes, bounded previews and cleanup.

Independent technical review, Rust Anything parity and both packaged WebView scenarios passed. At closure, the 55-file implementation digest, native capabilities and configuration matched the [verified baseline](#gate-results). The approval excludes live and imported profiles, user repositories, Git writes after sealing, credentials, network access and production cutover. **Production Tauri remains NO-GO.**
