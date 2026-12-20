# Tauri 42 implementation report — Offline Agents Settings and Connection Method Parity

[Plan](../plans/tauri-42-offline-agents-settings-and-connection-method-parity-plan.md)

**Tauri 42 closed on December 18, 2026.** Technical verification and [both human approvals](#human-security-and-baseline-decisions) are complete. Production Tauri remains **NO-GO**. Browser remains deferred.

In ordinary Apple silicon `npm run tauri:dev`, open **Settings → User → Agents** to try the offline Claude Code and Codex samples. No account is connected. Normal and strict comparison both returned **17 matches, three known gaps and zero regressions**. Only the Agents outcome changed. See [the final source](#checkpoint-8--final-source-and-completed-ordinary-walkthrough), [gate results](#checkpoint-9--full-validation-on-final-source) and [independent verification](#independent-verification). Earlier checkpoints document intermediate attempts.

## Checkpoint 1 — Reference and test failures

The lead verified HEAD `2c869481c8a94b62d67d76afd0d58deff752a92e` with 130 modified entries, no staged edits and 532 untracked files. The 1,181 measured inputs hashed to `8d6b1264602d3713b5d7162756d7166fab6f1d0831c91a7e021658c72490ba06`. Baseline and existing archive matched `45388f43fd26ba3b645511b1e99fe16044932d69fb052375cb8e3c3fcf543c41`. Catalog, route inventory, capabilities and configuration matched the plan.

The active Apple silicon desktop ran macOS 26.7.3 with Node 22.23.4, npm 10.9.9, Rust 1.100.0, a 5.6 GiB Cargo cache and 164 GiB free. Offline arm64 staging selected Node 22.12.0. The reference comparison exited 0 with both pairs offline and overlapping, verified cleanup, 16 matches and four known gaps. All 123 initial focused tests passed.

Parallel subagents are working under separate ownership. The independent test author reproduced five failures before implementation covering missing cards, stale cancellation, protected expectations and proof reuse after invalid comparison or publication. The next check is the launcher and marker suite. No reference sessions remain open.

## Checkpoint 2 — Launcher and sidecar

The ordinary launcher creates two empty private slots and binds both identities and their parent into the existing marker. Initial regression tests exposed older workspace fixtures without those slots. Updated both hand-seeded fixtures to mirror real startup. The project-folder, workspace, auth launcher and route suites passed 70 tests. The combined rerun of 11 launcher, provider, ownership and sidecar suites passed 292 tests. Route inventory and Tauri type checks passed. The independent test author also confirmed 24 targeted cases. No credential route or database migration was added.

Node owns the synthetic state, one-use confirmation and two-slot publication. The provider resolution functions were moved unchanged into a pure module with the original exports preserved. The native coder owns the ongoing Rust checks. Next verify the completed UI, replay and private package before scoring. The active native resource is the existing Cargo target. No paired run or temporary test account is active.

## Checkpoint 3 — Interaction and first private package

The type checks passed. The initial teardown assertion counted a normal event-feed cancellation. The independent test now checks only the Agents request count. All 337 tests across nine focused suites passed. The first comparison and smoke test run passed 293 tests. Native checks initially passed 155 default and 159 comparison tests, fmt and Clippy. The first private arm64 package passed all 11 lifecycle phases including delayed completion, both providers, independent slot bytes, restart exhaustion and shutdown. Settings smoke passed with one restart. Temporary packages and sessions closed.

Independent review identified loss of an acknowledged state after an in-place truncation across restart, possible cancellation starvation when unrelated reads saturate the broker, and an expired pair during final shutdown. The next step is to exercise the independent regression tests, then rerun native proofs. A settled recoverable failure now scores as a regression, while missing or unsafe evidence is still refused. Rust Anything replay remains in progress in owned temporary storage. No change to the catalog or approved baseline.

## Checkpoint 4 — Review fixes and recovery

Independent technical review found five issues. The old behavior failed the two Rust rollback and permit saturation regressions and the JavaScript deadline test. The supervisor now retains per-provider acknowledged state across lease retirement. One validated Cancel has independent admission. The private comparison seals the ledger, checks final slot bytes twice, verifies the deadline after shutdown and distinguishes a recoverable visible failure from missing or unsafe evidence. All 162 Rust comparison tests and 201 focused JavaScript tests passed. The test author confirmed 412 renderer, transport and proof tests.

The pinned Rust Anything replay passed 217 recordings, 196 fresh, 100 perturbed and 17 independent cases, 24 rejected cases and six detected fault families. A diagnostic run exposed two Codex fallback differences which were fixed before verification. The verifier uses byte-checked native validator extracts because Rust Anything rejected a custom build script. Formatting subsequently changed one conditional in Node. Updated the source pin and queued a final replay.

The second Agents package passed all 11 phases including AppKit Space down/up on the focused WebKit sample. Registration, project folder and chat private runs passed. The GitHub corruption run caught an out-of-scope reference in the added storage check. Corrected the closure to use the captured paths and pins. Type checking also exposed an older sidebar fixture passing false for a presence-only hint. It now omits that hint outside ordinary mode. Format, lint and type check pass. All 74 targeted tests passed. The GitHub private runner and old-catalog comparison are queued serially. No live profile or production capability is involved.

## Checkpoint 5 — Baseline challenge and candidate evidence

The repaired GitHub proof detected the sole picker corruption, refused four unpaired grants and passed restart and cleanup. With the unmodified Tauri 40 baseline and catalog the paired challenge exited 1 solely for the verified Agents improvement. All 20 rows were checked. Sixteen were unchanged matches, three were known gaps and there were no regressions, reference changes or failures. Source SHA-256 was `040c9f364fa5fa8eca8c12267419142d415931c12f5b7d2cc27977dc14bc4fa2`.

After updating only the Agents scenario, two independent candidate runs exited 0 with byte-identical reports, offline overlap and cleanup. Checked all 20 ordered IDs and values against the archive. Every Electron observation and all 19 unrelated Tauri observations matched. Only `clean.agents` moved from `preferences-only` to `cli-and-key`. Remaining gaps are Browser on the toolbar, Environment and Integrations. The candidate therefore has 17 matching outcomes and three differences. Neither candidate approves a baseline.

| Artifact | SHA-256 |
| --- | --- |
| Measured source, 1,210 files | `3b8b1017f4dda8a459d03d47fa124fe38f0cc0481c782818928a0f11d31ea407` |
| Catalog | `7451f12b0847b1c0d87bfc9e872eb983a4f8b1d9616735d5046a0545cf07ae22` |
| Inventory | `d5a8c30a648cacb377a8e1f1530f46b2f8ada26af9860c5df05631aa44f9f2a8` |
| Both candidate JSON files | `eefb515c49f95275e37f36b6e84da55363841e2f30773b84bb2310c76e616d48` |
| Both candidate Markdown files | `6a6d2cccb68643c7bd03e97d6fc9a156ef4c8deb5912f30c60a25ed9a43f6199` |

Final replay used Rust Anything 6.1.0 and staged arm64 Node 22.12.0. Source pin `15af6a361f8f1e599897e460fcb80f64ace758a50f25b56c6854c698c1a04642`, recording `3ff3417fc774310bb162c93eb85e0b975fd3a957793c17b79ed71c691ae3ed2a`, metadata `9fb9d00150af6c74ff18acfe27a9c5c43a7d94950662e3dcf4f8c4cbb76528a2`, fingerprint `165e49f45faf74ee`. Seed 42 repeated the same 217 matches, 196 fresh cases, 100 perturbations, 17 independent checks, 24 rejected inputs and zero differences. Deliberate fault counts were Claude 1, Codex 6, eligibility 18, selection 6, stale 4 and precedence 22. This covers decisions only.

The unflagged ordinary shell launched for a separate walkthrough. Independent technical re-review is in progress. Next close the walkthrough, then run the serialized validation gate on the reviewed proposal. No decision has transferred from Tauri 40.

## Checkpoint 6 — Technical re-review and ordinary walkthrough

Independent re-review passed all five fixes, verified the exact working-tree digest, inspected all 20 rows and independently reproduced the proposal hash. Only `catalogDigest` and Tauri `clean.agents` changed in the proposed baseline. SHA-256 is `a718191e4bfd7990d8e45dd18d5c77ef2c21e7c3f0c34e7ef67b9423f8a5da95`. Tauri 40's archive remains unchanged. This is a technical proposal pending named human decisions.

Two unflagged `npm run tauri:dev` launches used existing macOS accessibility access scoped to the owned development window. No permission change. The first showed the warning and both methods. Claude setup cancelled without a connection, then completed and refreshed. Applied a sample key and verified the current method. Codex remained disconnected, applied and removed its own sample, then displayed missing and error states and recovered via Retry. Cursor had no setup. Claude still showed its sample after switching providers and a Vite page reload. Removing the sample restored CLI. Disconnected, started setup and confirmed a second reload cleared the pending attempt. Closing and reopening Settings preserved a new sample. The second launch started both providers disconnected. Codex completed CLI setup.

Also inspected auto-compact, watchdog, Models navigation and Appearance, missing Chrome and Browser controls, both workspace location choices, current main branch, both pickers, terminal text area, Files preview, clean Changes, Refresh and the expected Usage and Metrics numbers. Cancelled the native directory sheet, then reopened and registered only the launcher-owned sample. The ordinary automation focused the cards but could not confirm Space or submission of the synthetic chat text. The private package proved keyboard activation and paired comparison proved chat. Both unflagged windows exited 0. The temporary helper was removed. No human walkthrough is inferred from automation.

The serialized plan gate is running and will restore default staging on exit. Next check the full suite, ordinary follow-up and separate native verifier.

## Checkpoint 7 — Strict verification caught a pinned input change

The initial gate passed 134 sidecar, 171 provider and Settings, 330 UI, and 396 launcher and comparison tests, Rust 157 default and 162 comparison cases, formatting, lint, type checks, Clippy, seven replay commands, five private packages, eight other smokes, and normal comparison at 17 matches and three gaps. Strict mode refused before launching peers. This attempt is superseded. Default staging was restored.

The Tauri 33 Git proof authenticates the entire common renderer transport module. Reconstructed its source digest with and without Tauri 42 additions and reproduced the original `73ec26a0f4c08e59cd4aa3630733b9073ab2425ec156b72b072668aa2223b116` by removing those additions alone. Moved the optional typed extension and closed validators into `src/renderer/ipc/offlineAgents.ts`. The original common transport and the older registration test are unchanged. No Git pin or checker edits. The Settings panel now checks for the ordinary hint before reading it, following the existing shell convention. The original strict Git proof passed 44 recordings and 58 Git cases. Type checks and 287 focused tests passed.

With Tauri 40 expectations and catalog restored, the new challenge exited 1 with only the same Agents improvement and no other row changes. Its 1,211 inputs had digest `924952f58540129820ddc7cb6b113a9084fde75e36541957db9362f6c7ec59a1`. The new candidates are being measured in serial. Next repeat technical review before restoring the proposal and rerunning the gate. Checkpoints 5–6 are historical and their report hashes and review do not confer credit on the new source.

## Checkpoint 8 — Final source and completed ordinary walkthrough

Independent technical re-review passed for the extracted transport. The reviewer reconstructed all 21 Tauri 33 input hashes, the original gate and runner, and the full 1,211-file source hash. Each of the 20 ordered observations was checked against the archive in both refreshed candidates and the challenge. Only the Agents outcome differs. Reapplied the same two-field proposal after this check.

| Final input or evidence | SHA-256 |
| --- | --- |
| Source | `df74e5a6fadc94e20945780ff8ad8946c60312e5d82605ddce8e6dd6475d2c07` |
| Candidate JSON, both runs | `e1cf34eca9555c8739aa938c664d6b051bc8ccb3ca2070f8dad0e3c4f2530aea` |
| Candidate Markdown, both runs | `b605550b80a008483899be783c280db6df599b6fefb87fdf17c596a17dd862da` |
| Proposed baseline | `a718191e4bfd7990d8e45dd18d5c77ef2c21e7c3f0c34e7ef67b9423f8a5da95` |

A third ordinary launch confirmed the previously unverified steps. Using focused process-targeted Unicode key events, Space selected Claude Code's API key card and Codex's CLI card. Applied a sample key, cancelled, completed and refreshed a simulated CLI connection, then used the offline composer with synthetic keyboard input and observed the simulated reply. The transcript survived a Vite reload. Verified provider isolation, removal, error recovery, disconnect, loss of a pending attempt on reload and survival of a committed CLI session on reload. The app exited normally. Removed the temporary accessibility helper. This walkthrough used the existing desktop permission and only the supervised application's own window. No live login, real credential, system-wide input or production account was used.

The full plan gate restarted on this final source. Next inspect strict and normal results and the repository gate, then obtain independent native verification and both human decisions.

## Implementation and files

The lead used parallel subagents because the team tool was unavailable. Separate coders owned the sidecar, native broker, Settings UI and differential replay. Independent test authors exercised the transport, storage, UI, receipts, reports and recovery. The lead integrated launcher ownership, private packages, comparison coordination and evidence. A separate code reviewer passed the final technical proposal. Independent native verification and human decisions are distinct.

| Plan task | Main files | Result |
| --- | --- | --- |
| 1. Reference | Tauri 40 archive, working-tree source and inventory | Reference reproduced, failing tests recorded |
| 2. Launch | `scripts/tauri-dev-shell{,-workspace-review}.mjs`, `src/main/tauri/devShellWorkspaceReview.ts` | Empty pinned slots on ordinary and paired launches only |
| 3. Ownership | `devShellOfflineAgents.ts`, `devShellOfflineAgentStore.ts`, `devShellSidecar.ts`, native `offline_agents.rs`, `broker.rs`, `supervisor.rs`, `lib.rs` | Exact request parsing, disposable state, one-use leases and recovery |
| 4. UI | `OfflineAgentConnection.tsx`, `agentConnectionPolicy.ts`, `SettingsPanel.tsx`, `src/renderer/ipc/offlineAgents.ts`, spike `src/transport.ts` | Method selection and sample lifecycle. No change to the shared renderer transport or real sign-in |
| 5. Decisions | `src/main/harness/agentAuthMethods.ts`, Claude and Codex re-exports, `offline-agents-rs/`, Agents parity runner | Pure replay and negative controls passed |
| 6. Recovery | Agents smoke runner and `scripts/tauri-workflow/agents-recovery.{js,rs}` | Eleven throwaway arm64 package sessions passed |
| 7. Scoring | `workflow_comparison.{js,rs}`, `agent-storage.mjs`, `tauri.mjs`, `observations.mjs`, `report.mjs`, comparison coordinator and GitHub smoke | Four separate protected proofs, one new match |
| 8. Review | Catalog, approved baseline, spike README and agreements, renderer agreement, route backlog, runbook and this report | Candidates, technical review, full gate and independent verification passed. Both human decisions recorded |

Tests live beside the affected sources, with `src/test/tauriOfflineAgents.ts` providing a disposable test profile and `vitest.config.ts` discovering both new runner suites. No changes to the shared IPC contracts, Electron preload, SQLite schema, native permissions or CSP. Inventory remains 64/214 commands, 7/24 events, 6/11 streams and 172 unavailable routes.

**Review scope and limits.** The private IPC path, file ownership, process recovery, sign-in separation, packaging and evidence handling received independent technical review. Duplicate checks across renderer, Rust, Node and the independent reader defend distinct boundaries but require keeping the closed shapes consistent. The proof depends on specific visible labels, private staging anchors and the pinned toolchain. It does not establish real sign-in, account security, provider execution, browser support or production readiness.

**Rollback.** Close owned sessions, restore only Tauri 42 code, catalog and expectations together from the post-merge reference, preserve the Tauri 40 archive and unrelated work, restage and reproduce 16 matches and four gaps in both modes. No account repair or database migration is needed.

## Checkpoint 9 — Full validation on final source

The complete prescribed serial gate exited 0, including restoration of default staging. It passed format, lint, both type checks, route inventory, 134 sidecar, 171 provider and Settings, 330 renderer and 396 workflow tests. Cargo passed formatting, 157 default and 162 comparison tests and Clippy with warnings denied. All seven replay commands, all five private packages, and all eight development smoke commands passed. Both modes retained offline overlap, zero paired restarts, verified cleanup, 20 ordered rows, 17 matches, three known gaps, zero regressions and zero failures.

| Final mode | Exit | JSON SHA-256 | Markdown SHA-256 |
| --- | ---: | --- | --- |
| Normal | 0 | `58bfde5942ab8f38540f3896a8728435fb217a33fb0d87713c7da9b37936cd50` | `9d942b6a5eb10bbc36a4cbedd638ccc10e9d42a4ecbaa7bd9d080c6ed3be4b3d` |
| With Rust | 0 | `c6ce35265dfb3e5c22abeb7d6d0da1db12df218e742e7f6df1c6b61ff43b6763` | `2cdf44cb48422e6c96bc525cf5ebb0e20197022a885b5178343f574047c14e8d` |

The full repository suite passed 4,294 tests in 361 files with three skipped tests and one skipped file. Counts from focused suites overlap. The Electron build, dispatch isolation, dependency verification, whitespace and root-directory checks passed. The advisory dependency audit reported 30 moderate, 16 high and seven critical findings, the same counts as Tauri 40. No dependency changes. Browserslist, React test timing and experimental Node SQLite warnings were observed. No Tauri 42 proof was skipped. Capability SHA-256 remains `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2`. Configuration remains `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b`. No production root exists.

The independent verifier now owns serial native access. Next compare the independent strict result with the lead's hashes, confirm cleanup and record the two separate human decisions when available.

## Independent verification

**VERIFIED for the disposable technical scope.** The independent verifier rebuilt on macOS arm64 and separately inspected the app, Node and all three native modules with `lipo -archs`. All five binaries were arm64. Formatting, lint, type checks, dispatch isolation, inventory, 12 targeted Rust tests and 535 tests across 19 Vitest suites passed. The independent Agents replay matched all final pins and case counts. All 11 private package phases passed. No new owned process, temporary profile, build, scratch directory, lease or incomplete report remained. Pre-existing unrelated directories were left alone.

The independent strict comparison exited 0 with 44 Git recordings and 58 Git cases. Both output files matched the final strict run byte for byte. The verifier reconstructed the original archive, candidate delta, 1,211-file source, catalog, permissions, configuration and inventory hashes. The lead repeated the byte comparisons and separately ran `keeps manual selection across refresh, restores the retained CLI on key removal and then disconnects` and `never commits after cancellation, feed replacement or restart`. Both passed.

## Acceptance criteria

- [x] Both providers, clear simulation label, current versus selected methods, failure recovery, cancellation, reload, restart and fresh profile reset.
- [x] Closed selectors and responses, no real credential entry, no provider or external effects, isolated state and cleanup.
- [x] Existing Electron and fixture paths preserved, no new public route, account access, schema, native permission or browser capability.
- [x] Independent tests, Rust Anything, native packages, ordinary walkthrough, technical review, full plan gate and independent verification.
- [x] One verified comparison improvement with two identical final candidates, 17 matching outcomes and three known gaps.
- [x] Named human approval of the disposable Tauri 42 security boundary.
- [x] Named human approval of the exact comparison baseline.

## Human security and baseline decisions

On December 18, 2026, Sebastian Romero replied “Approved” to the two Tauri 42 decisions listed after independent verification. The reviewer name comes from his earlier identification in the same conversation. This approval applies only to the two items below.

**Disposable security boundary approved.** Sebastian Romero approved offline Claude Code and Codex simulation in launcher-owned disposable profiles. This excludes real credentials, provider execution, live profiles and production cutover. The separate Tauri 17 real sign-in fixture was never launched.

**Comparison baseline approved.** Sebastian Romero approved the [Tauri 42 baseline](../scripts/tauri-workflow/baseline-tauri-42.json) with SHA-256 `a718191e4bfd7990d8e45dd18d5c77ef2c21e7c3f0c34e7ef67b9423f8a5da95`. At closure, the baseline and the 1,211 measured source files matched the independently verified hashes. Only the catalog digest and Tauri `clean.agents` changed from the unchanged [Tauri 40 archive](../scripts/tauri-workflow/baseline-tauri-40.json).

**Production Tauri remains NO-GO.**
