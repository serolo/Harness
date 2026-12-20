# Implementation report — Tauri 33 offline Git staging and unstaging

[Implementation plan](../plans/tauri-33-offline-git-staging-and-unstaging-plan.md) · [Developer instructions](../spikes/tauri-dev-shell/README.md#stage-and-unstage-whole-files-on-apple-silicon)

**Tauri 33 is closed for disposable profiles only. Production Tauri remains NO-GO.** All blocking checks, independent technical verification and named human security review passed. No live profile, production root, credentials, publishing, signing or cutover was involved.

## Rust Anything gate diagnosis and repair

The gate's only failed check concerned error cases. It matched all 44 recorded comparisons and reported zero differences on held-out inputs. Five deliberate exceptions in TypeScript helpers were caught inside the replay function and returned as empty results. No exception crossed the boundary for the recorder. The adapter now handles invalid observations as explicit absent values, matching the Rust port. Real rejected commands still return typed errors and no events.

Rebuilding the oracle reproduced both the original inputs and recordings byte for byte. Only the verification adapter changed in the pinned source list. The source fingerprint is now `fb4ef27b347c2da2`. The gate now checks the process exit and signal, requires a successful JSON report with an explicit passing error-case check, and rejects contradictory failures or duplicate check names. Failure diagnostics include only fixed labels, booleans and numeric counts. Raw cases, local paths, stderr and parser error excerpts stay out of the report.

Review exposed two additional issues. The Rust port could accept a malformed blob entry preceding two valid blobs, and the gate reader could accept inconsistent success reports. Both regressions were reproduced before the fixes. The Rust guard now checks every blob entry and the gate reader rejects contradictory results. The reviewer passed the corrections. An independent comparison of the old and new TypeScript adapters reproduced identical results across 15,390 synthetic probes, including 68 typed rejections with unchanged index and zero events.

## Scope and orchestration

The start point was `23e683189b4e7517b0878961e263195803890341` with 363 pre-existing status entries. Working tree hashes covered tracked and untracked files. The baseline stage used Node 22.12.0 ABI 127. Host tools were Darwin arm64, Node 22.23.4 and Cargo 1.100.0. TeamCreate was unavailable. Parallel subagents worked in bounded waves with serialized staging, comparison and native execution.

| Owner | Work | Outcome |
| --- | --- | --- |
| Lead | Baseline, launcher, fixture, probe, package, transport, routing, integration, docs and validation | Implemented. All blocking repository checks passed |
| Node coder | Catalog, index, private progress and authenticated sidecar | Implemented |
| Rust coder | Sandbox, ownership, publication and crash barriers | Implemented |
| Renderer coder | Reused workbench, checked selections and change handling | Implemented |
| Parity coder | Real Electron and renderer oracle, Rust port and comparison runner | Passed after replay adapter repair |
| Independent test authors | Electron twins, TypeScript suites, Rust tests and six held-outs | Focused suites passed |
| Code reviewer | Two passes over the writable boundary | Passed after corrections, including a separate review of the gate repair |
| Independent verifier | 21 focused suites, protected paths and inventory | Passed 493 focused tests. Independent verification of the repair passed the 26 parity tests, adversarial probes, offline stage, parity and all six native scenarios |

## Tasks and acceptance

| Task | Result | Evidence |
| --- | --- | --- |
| 1. Baseline and Electron semantics | Passed | Inventory and 64 baseline tests. Registered handlers, GitService, synthetic Git and the renderer selection hook. Omission means All. Empty arrays are invalid. Only explicit destinations move. |
| 2. Exclusive launch and confinement | Passed in scoped checks | Only the standalone flag enables moves. Staged Node and Git proved denial of forbidden writes, outside reads and network access alongside a permitted candidate write. Unknown locks and substituted roots prevent deletion. |
| 3. Node index transitions | Passed in scoped checks | Real Git and Electron twins compared stage-zero entries, ordered rows, metadata, event decisions and both preview areas. Candidate verification includes unchanged entries. |
| 4. Supervisor and events | Passed in scoped checks | Authenticated progress and receipt, guarded publication, process generation, current feed and list, eight-request limit, exclusive write and no replay. |
| 5. Renderer and inventory | Passed in scoped checks | Real workbench, checked paths, single and All actions, selection, binary and size refusals, explicit recovery. Across modes 61/214 commands, 7/24 events and 6/11 streams are restricted. 175 routes remain unavailable. |
| 6. Rust Anything | Passed | All 44 recorded cases, 100 fresh and 50 perturbed held-outs, 8 additional and 6 independent cases matched. All three intentional mutations detected. Restored gate passed. |
| 7. Packaged verification | Passed | All six new packaged scenarios passed on the initial run, independent rerun and final rebuild. Additional teardown probes, earlier regressions, the full blocking gate and final restoration passed. |
| Closure | Passed | Sebastian Romero approved the Tauri 33 security boundary for disposable profiles only on 2026-12-17. |

## Native and verification evidence

`npm run tauri:dev -- --fixture-git-staging` started the actual developer app and supervised Node. The automated interrupt produced the expected SIGINT launch error with zero remaining roots or descendants. `npm run tauri:dev:git-staging:smoke` ran a separate fresh macOS arm64 WebView build, with the actual controls and local Monaco.

| Packaged scenario | Revision and slot | Events | Sidecar restarts |
| --- | --- | ---: | ---: |
| Partial file both ways, selected deletion and untracked file, rename destination, Stage all, Unstage all, Refresh and reload | 6, A | 6 | 0 |
| Crash with authenticated copy and live candidate Git child | 0, A | 0 | 1 |
| Crash after preparation before publication | 0, A | 0 | 1 |
| Crash after publication before notification | 1, B | 0 | 1 |
| Replace renderer before publication | 0, A | 0 | 0 |
| Replace renderer after publication | 1, B | 0 | 0 |

The independent verifier reproduced the table, confirmed the sandbox probe and compared all 698 packaged and staged files before and after the run. The verifier also rejected 78 inconsistent CLI reports or process failures without leaking a private canary.

The driver checked actual old and new rendered text, measured split columns, unified layout, blocked previews followed by a valid preview, and the new feed after reload. The launcher checked unchanged checkout and profile seals, shutdown and cleanup for each scenario. A separate test process shortened the packaged child timeout to 1.4 seconds and observed timeout and cleanup. A process polling probe missed the first short Git process. A second probe interrupted the launcher after observing the first full candidate copy and verified zero remaining roots. Pressure, malformed envelopes, overlap, foreign locks and sacrificial tampering were exercised in focused tests. These cases were not all driven through the packaged UI.

- The fast gate, both development-shell type checks, inventory check, offline Cargo formatting, Clippy with warnings denied, 111 shell tests and 22 verification-crate tests passed. A final launcher, fixture and marker rerun passed 95 tests.
- The independent verifier ran `matches every Electron list, transition, event decision and selected preview on a fresh sealed twin` in `src/main/tauri/devShellGitStaging.test.ts` and the authenticated owner and list test in `devShellSidecar.test.ts`. The wire suite uses SQLite doubles. The package uses the disposable database.
- All eight earlier Tauri 25–32 parity commands passed, retaining Git fingerprints `abbc0ce3ca1bb3d0` and `bde5227f4993a77f`. Tauri 33 recorded 44 distinct inputs before the Rust port. The recording hash remained `ac4af476fbca7ddfdb756b68589a2fd97879823de1c8f1ca2c012a090fcb271f` across the original fingerprint `275bd7ef100f932b` and the repaired adapter. The input SHA-256 remained `53e66ba11e19f2df2b5d8c14b92357ac6ebb85073e4d2ace62471ba117cf49b9`. Review reproduced the original source digest by substituting just the original adapter.
- Direct N-API replay matched all 44 cases. The CLI diff passed after expanding the pinned Tauri 32 parser inside the scratch crate. A separate seed-33 fuzz diagnostic exposed Node strip-only parameter property errors. Enabling TypeScript transformation passed all 100 standalone fresh and perturbed cases. The original gate failure persisted until the adapter repair above.
- The final `npm run tauri:dev:git-staging:parity` used Rust Anything 6.1.0, Node 22.12.0 and seed 33. All 58 real Git comparisons matched, including 10 typed `invalid_input` results without events. Both ports refused seven malformed observations. The held-out run had zero failures, unexpected acceptances or ill-typed cases. Changing empty to All produced two differences, swapping partial sources produced two and expanding a rename produced one. Restoring the original port passed the full comparison again.
- All eleven earlier smoke commands exited successfully. Workbench and diff review each passed two scenarios. Forked chat, resume, streaming, actions, editing and history passed 13, 9, 5, 6, 2 and 2 scenarios respectively. Knowledge approval and event refresh passed. Settings covered seven routes. The default shell covered 25 routes with one restart.
- All blocking checks in `bash ci/harness-gates.sh` passed, including format, lint, typecheck, tests, build, dispatch isolation and dependency verification. Vitest passed 3,833 tests in 328 files. Three tests were skipped, one Windows PTY case and two opt-in Yarn reuse checks. The post-gate `/verify` rerun passed all 26 parity tests and all 18 staging tests, including the real Electron comparison.
- Advisory `npm audit` reported 53 findings (30 moderate, 16 high, 7 critical). Dependency remediation remains separate. Layout tests issued React act warnings and the dev launch reported stale browser data. No dependency versions changed in this repair.

## Security, changes and rollback

Heightened scrutiny applies to Git and filesystem writes, process supervision, sandbox and packaging, copied database isolation and authenticated IPC. Only the private slot paths and their lock names receive Git write access. Node validates the complete candidate. Rust alone selects the winner in memory, using three authenticated progress pins and the exact request receipt. Unknown scratch, a foreign lock or unverifiable ownership fails closed. Cleanup intentionally preserves unverified residue. No schema migration is needed.

The first review found five issues. The crash barrier now waits for a verified copy and a live candidate Git process. The launcher checks original root ownership before cleanup and independently pins the directory and marker identities at admission. Local discovery survives a pending write. Invalid authorized path batches return `invalid_input`. The re-review passed. The remaining inherited identity variable was added to environment scrubbing and the launcher regression test.

The Knowledge approval smoke left its search library in the previous debug app bundle. Restoring default staging alone did not rebuild that bundle. Running `npm run tauri:dev:git-staging:smoke` once more, then `npm run tauri:dev:stage`, produced a matching bundle and stage. Source digest `30865f3b28d4d3b5e881cae4c164b8bb38740d71196ce182bd1929321ebac7d0` reflects the updated runtime. All 698 bundled resources matched staging, including unchanged package manifests. The app, Node and all three native modules were arm64. No replay library or recording was found in the runtime. No staging session root, comparison scratch or supervised process remained. After checking the bundle, offline Cargo cleanup removed the seven generated target directories created by the reruns, including the debug app. The worktree measured 3.3 GiB afterwards. The next native launch will rebuild.

Protected worktree comparisons and `git diff --check` passed, including the prior `sessionRecovery.ts` exception. Electron services, preload, shared contracts, migration script, Tauri 31–32 reference files, permissions, configuration and CSP remain unchanged. No production root exists. Quit and omit the flag to roll back the session. To revert code, remove only the phase-specific edits, regenerate inventory and restore default staging. No user repository or database repair is needed.

## Human security review and closure

On 2026-12-17, **Sebastian Romero** approved the Tauri 33 security boundary for disposable profiles only. The standalone `--fixture-git-staging` mode permits whole-file `git:stage` and `git:unstage` operations on one synthetic checkout. Writes stay confined to private index slots. Only the initiating owner receives `diff:changed` after publication.

Independent review, Rust Anything parity and all six packaged scenarios passed, including crash recovery and cleanup. The native capability and configuration hashes matched the plan at closure. The approval excludes live and imported profiles, user repositories, credentials, network access and production cutover. **Production Tauri remains NO-GO.**

## File inventory

The phase changed 65 files besides this report. The resumed repair touched only the gate reader, parity runner and test, TypeScript replay adapter, Rust port and this report. Principal integration points are the launcher at lines 200–221, 2300–2345 and 2980–3006, transport at 185–260 and 500–580, broker at 136–235 and 1574–1665, supervisor at 900–1110 and sidecar at 1590–1685.

### Created

- `scripts` — `tauri-dev-shell-git-staging-fixture.mjs`, `tauri-dev-shell-git-staging-fixture.test.ts`, `tauri-dev-shell-git-staging-gate.mjs`, `tauri-dev-shell-git-staging-parity.mjs`, `tauri-dev-shell-git-staging-parity.test.ts`, `tauri-dev-shell-git-staging-probe.mjs`, `tauri-dev-shell-git-staging-smoke.mjs`, `tauri-dev-shell-git-staging-smoke.test.ts`
- `spikes/tauri-dev-shell/git-staging-rs` — `.gitignore`, `Cargo.lock`, `Cargo.toml`, `build.rs`, `electron.mjs`, `fixtures.mjs`, `heldOut.mjs`, `independent.mjs`, `index.cjs`, `reference.mjs`, `replay.ts`
- `spikes/tauri-dev-shell/git-staging-rs/src` — `lib.rs`, `port.rs`
- `spikes/tauri-dev-shell/src-tauri/src` — `git_staging.rs`, `git_staging.sb`, `git_staging_smoke.js`
- `src/main/tauri` — `devShellGitStaging.test.ts`, `devShellGitStaging.ts`, `devShellGitStagingIndex.test.ts`, `devShellGitStagingIndex.ts`, `devShellGitStagingProjection.ts`
- `src/renderer/features/diff` — `FixtureGitStaging.test.tsx`, `FixtureGitStaging.tsx`, `fixtureGitSelection.ts`, `useFixtureGitStaging.ts`

### Modified

- Repository root — `.prettierignore`, `package.json`, `vitest.config.ts`
- `docs` — `tauri-route-parity.md`
- `reports` — `tauri-route-inventory.md`
- `scripts` — `tauri-dev-shell.mjs`, `tauri-dev-shell.test.ts`, `tauri-route-inventory.mjs`, `tauri-route-inventory.test.ts`
- `spikes/tauri-dev-shell` — `AGENTS.md`, `README.md`
- `spikes/tauri-dev-shell/src-tauri/src` — `broker.rs`, `diff.rs`, `git_workbench.rs`, `lib.rs`, `protocol.rs`, `supervisor.rs`
- `spikes/tauri-dev-shell/src` — `transport.test.ts`, `transport.ts`
- `src/main/tauri` — `devShellDiffGit.ts`, `devShellGitWorkbench.ts`, `devShellSidecar.test.ts`, `devShellSidecar.ts`
- `src/renderer/app` — `App.tsx`, `AppLayout.test.tsx`, `AppLayout.tsx`
- `src/renderer` — `bootstrap.tsx`
- `src/renderer/features/diff` — `AGENTS.md`, `FixtureGitWorkbench.tsx`, `GitWorkbench.tsx`, `useFixtureGitWorkbench.ts`
- `src/renderer/ipc` — `transport.ts`
