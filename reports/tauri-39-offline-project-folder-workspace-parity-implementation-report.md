# Implementation report — Tauri 39 Offline Project-Folder Workspace Parity

[Plan](../plans/tauri-39-offline-project-folder-workspace-parity-plan.md) · **Production Tauri remains NO-GO.**

## Status

The full validation run and independent native verification passed. Normal and strict comparisons each showed **15 matches, five known gaps and zero regressions**. The only changed observation was Tauri `clean.location`, from `worktree-only` to `both`. The remaining gaps are Browser, project registration, Agents, Environment and Integrations.

**Tauri 39 closed on December 18, 2026.** Sebastian Romero [approved the disposable security boundary and the exact comparison baseline](#human-security-and-baseline-approval) after independent verification. The [Tauri 38 archive](../scripts/tauri-workflow/baseline-tauri-38.json) remains available for rollback.

## Implementation and validation

| Task | Outcome |
| --- | --- |
| 1. Approved reference | Reproduced 14 matches and six gaps. Preserved the original Tauri 38 bytes in the archive. |
| 2. Node | Added transactional create, preview, archive and restore. SQLite owns the row. An attached branch, verified registration, unused checkout and unique active name are required. Archive retains the checkout even when the managed-worktree preference says to delete. |
| 3. Native supervision | Added private operation and document ownership checks. Retiring a feed cancels streams and invalidates queued commands. A replacement read advances ownership. No public permission, new shared channel or schema change. |
| 4. Renderer | Extended the existing dialog, sidebar, confirmations and restricted view. The project folder cannot open a terminal or inherit Development tools. The two-session walkthrough passed, including a completed offline reply. |
| 5. Rust Anything | Passed the recorded, held-out, independent and negative cases. The Rust implementation is verification-only. |
| 6. Native lifecycle and comparison | The expanded package passed all 19 sessions twice with the unmodified runner. The old baseline identified exactly the location improvement. |
| 7. Approved baseline | Both candidates were byte-identical. Independent technical review, normal and strict comparison and the full serial gate passed. Sebastian Romero approved the verified baseline. |

### Changes by owner

- Node and guard authors added [project lifecycle](../src/main/tauri/devShellProjectFolder.ts), [checkout validation](../src/main/tauri/devShellProjectFolderCheckout.ts) and [policy](../src/main/tauri/devShellProjectFolderPolicy.ts). Integration lives in `devShellWorkspace.ts`, `devShellWorkspaceReview.ts` and `devShellSidecar.ts`.
- Native and retirement authors added [project operations](../spikes/tauri-dev-shell/src-tauri/src/project_folder.rs) and updated the broker, supervisor and private protocol. The lead integrated the comparison feature's JS and Rust probes.
- Renderer author updated [New Workspace](../src/renderer/features/sidebar/NewWorkspaceDialog.tsx), WorkspaceItem, WorkspaceContextMenu, AppLayout, TasksPanel and the workspace creation store. Independent tests cover the dialog and [disposable SQLite](../src/main/tauri/devShellProjectFolder.test.ts).
- Parity author added [the runner](../scripts/tauri-dev-shell-project-folder-parity.mjs) and [isolated crate](../spikes/tauri-dev-shell/project-folder-rs). The lead, private probe author and independent test author added [the package checks](../scripts/tauri-dev-shell-project-folder-smoke.mjs), recovery probes, read-only database checker, test registration, workflow receiver and protected observation tests. The previous private chat and picker probes also need to pass with this feature enabled.
- Updated the [route backlog](../docs/tauri-route-parity.md), [comparison runbook](../docs/tauri-workflow-comparison.md), [development instructions](../spikes/tauri-dev-shell/README.md) and local working agreements. No production shell or dependency changes.

### Heightened-scrutiny paths

Review covered the private bridge, document retirement during a transaction, lifecycle journal recovery, worktree identity, Git inspection, database ownership, bundled sidecar, native test instrumentation and protected comparison publication.

## Orchestration and initial evidence

The team flag was enabled and TeamCreate was unavailable. The lead used parallel subagents with independent test authorship and separate owners for Node, Rust and renderer code. The lead owns comparison integration and evidence.

| Input | Verified value |
| --- | --- |
| Base commit | `23e683189b4e7517b0878961e263195803890341` plus existing working changes |
| Source, 1,132 inputs | `f00ab074557dff77562e8b7aaea200091fe0d5ee92a46d9c6e5e129ff0109d79` |
| Source after adding the archive only | `18a0e9c8308ee457ff985d7023997e61157c89c76e26273f7c68aa390fae0c0c` |
| Protected files, 167 inputs | `2a17c6f57ed16e40c1cce1fdafd9c0348b17990f57a85894dc818ba6ba487603` |
| Tauri 38 baseline and archive | `e7ff90636934425cb7149f6865f8d6e6444123da012235c1be958a40f9d32ae1` |
| Catalog | `dd91431d7a29217bad11dbf40e5ffff90eaa7876928305a609e1fd53f2b73ed5` |
| Inventory | `d5a8c30a648cacb377a8e1f1530f46b2f8ada26af9860c5df05631aa44f9f2a8` |
| Reference report | `922400b044b4527de05d1259afea517cbb4eb75e673c78461a36bafe59ae83a1` |

### Checkpoint 1

Task 1 passed on native macOS arm64. Initial free space was 177 GiB. Staged Node 22.12.0 ABI 127. The reference reproduced 14 matches, six known gaps, successful chat, worktree-only location, verified overlap, offline operation and cleanup. The independent tests reproduced missing location controls and rejection of the branch-source project request before implementation. The first eight comparison suites passed 103 tests after adding separate proof for location and chat.

### Decisions and review scope

Project-folder rows use the existing primary checkout and disposable SQLite. Restore must reject any other live project-folder owner even on the retained-path shortcut. Electron remains unchanged. The sidecar assigns a free metadata port among active rows without opening a listener. Review the private IPC admission, Git reads, retained identity, transaction and cancellation boundaries, PTY exclusion, packaged instrumentation and protected comparison receipts. No schema or native permission expansion is planned.

### Checkpoint 2

Task 2 passed 151 tests before two additional malformed Git object tests exposed unsafe admission. Task 3 passed 144 ordinary and 147 comparison-feature Rust tests, Clippy and 237 transport/sidecar tests. Task 4 passed 253 renderer tests. The review identified pending restore delivery on a retired registration, malformed branch targets and insufficient visibility checks. Corrections and retesting are required.

The first private build used stale staging. Its digest differed from the current source. Restaging allowed the packaged lifecycle and all six pre/post-commit crash windows to pass on arm64. The copied database and WAL evidence passed at writer death and after exit with one restart and no automatic replay. This is preliminary evidence. Rebuild after final hardening. The Tauri 38 navigation probe now uses a separate worktree-labelled inert selector for its unregistered second project. No second project-folder authority is granted.

### Checkpoint 3

The sidecar now rejects invalid loose branch targets. The targeted Node run passed 153 tests. Rust passed 145 ordinary and 148 comparison-feature tests after the retired restore fix. Rust Anything 6.1.0 matched 28 recorded cases including 26 WorkspaceManager observations and two safety divergences, 100 fresh and 50 perturbed cases. Eight independent cases and 14 rejections passed. Deliberate eligibility, naming, branch and retention changes produced 2, 2, 2 and 14 differences. Fingerprint `130d54dc9cbe9723`.

In an ordinary unflagged launch, macOS accessibility actions switched both locations, cancelled, reopened and created on main. After a Vite reload the selected project row was recoverable, showed main and had no tool controls. A different-name duplicate failed. Cancel, archive with retention, archived disclosure, restore confirmation and one active row on main passed. Back on Development, README preview, Changes, Metrics (150 input), terminal input pane, PR and issue examples and Usage (600 input) worked. The composer appeared but accessibility typing did not enable Send. A fresh launch showed no previous row and successfully created an isolated worktree from main. A subsequent Development chat refresh then failed, consistent with the existing checkout protection after a worktree mutation. Do not grant new permissions on refresh. Both owned launches quit with exit 0. Verify Send separately.

The expanded private lifecycle runner now covers 13 sessions. Next check the native results, repeat the focused suites, both earlier private probes and the one-row comparison against Tauri 38. Only the owned temporary checks and build output are retained for verification. No active baseline edit or approval.

### Checkpoint 4

The first expanded packaged lifecycle, partial evidence, duplicate rejection, cancellation, one dirty checkout, same-path edit and six crash cases passed (13 sessions). The 26 smoke and workflow suites passed 259 tests and the GitHub fault/recovery package passed. Chat passed the first reload, then timed out waiting for visibility at the next launch. The Mac was locked. The old-baseline comparison has not run yet. No desktop session remains active.

A second static review found unvalidated linked-worktree registration, unbounded recovery files, pending non-stream commands on navigation, single-toggle visibility misclassification and missing packaged cases. Five failing registration checks now pass after enforcing occupied branches, administrative links and database correspondence. The three linked or oversized registry cases pass after pinning the lifecycle root and limiting no-follow reads. Three more red tests reproduced stale precommit writes. The private driver now checks each hidden location individually. New cases for concurrent creation, restore contention, chat contention, document retirement, detached HEAD and a changed administrative link await native verification.

Next repeat the focused validation, then on the unlocked host rerun the expanded private project-folder, GitHub and chat sessions followed by the unchanged Tauri 38 comparison. The input digests will change. No catalog or active baseline edit. Production Tauri remains NO-GO.

### Checkpoint 5 — blocked on desktop access

The latest disposable source has 1,157 measured inputs with SHA-256 `c1d143e70059f00fd83ad02d96d004d62065bbd06ba1955653a2b6434f2db2b8`. The protected digest, inventory, catalog, active baseline and archive match the initial values. Capability SHA-256 is `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` and configuration SHA-256 is `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b`. No production root directory was created.

| Latest verification | Result |
| --- | --- |
| Focused suites before final directory fix | 234 Node, 348 renderer and transport, 240 script tests passed |
| Rust | 145 ordinary and 148 comparison-feature tests passed. Formatting and Clippy passed |
| Last safety review | Static review passed for the synthetic checkout. The command tests verified rollback on navigation, replacement and shutdown. Each hidden location now fails the protected check individually. |
| Directory substitution | Two regression tests first demonstrated an attempted enumeration. Both passed after checking the open directory and ancestor identities and change times before reading. All 30 project-folder tests passed. Darwin still opens the stream by pathname. This is limited to the disposable scope. |
| Fresh default stage | Native arm64, Node 22.12.0 ABI 127. Fixture-only instrumentation and syntax checks passed. Rust Anything repeated the same counts and fingerprint with zero differences. |
| Repository gate | `bash ci/harness-gates.sh` passed with 4,161 tests and three skips. The nonblocking audit still reports 30 moderate, 16 high and seven critical advisories. No dependency upgrades. Route inventory and `git diff --check` passed. |
| Expanded native package | Build and verification of the private arm64 bundle succeeded without opening a window. Its 19 sessions have **not** run together. The earlier 13-session success predates ownership and feed hardening. |

The desktop stayed locked after the chat failure. No desktop or verification process was left running. Default staging and the local Cargo cache are retained for the next run. No profile or test key is needed.

**Resume on an unlocked Apple silicon desktop.** Recheck measured inputs and staging. Run `node scripts/tauri-dev-shell-project-folder-smoke.mjs`, then the private GitHub and ordinary chat checks, one at a time. Check the remaining matrix requirements, including repeated crash exhaustion and managed-worktree coverage. Repeat the unflagged walkthrough, including an actual message in Development. Run `npm run tauri:compare` with the original catalog and require only the location improvement. Then follow Task 7 for catalog review, two identical candidates, technical review, the manual proposal, the full serial gate, independent native reproduction and separate named approvals. No successor baseline or 15-match result has been claimed.

### Checkpoint 6 — unlocked arm64 verification

The console owner matched the development user and the staging digest, protected set, 1,157 source inputs, inventory, catalog, active baseline and archive still matched checkpoint 5. The first private package timed out at project creation. No change to runtime permissions, timeouts or expectations was made. A temporary private build with extra numeric progress markers passed all 19 sessions. The original unmodified runner then passed all 19 in one series, including the hidden choices individually and together, missing readback, simultaneous creates, restore contention, active offline chat, cancellation, reload, dirty primary, stale preview, detached HEAD, bad registration, six crash windows, independent storage checks and disposal. The cause of the initial timeout is unconfirmed.

The fresh unflagged walkthrough passed on the same source. Accessibility actions switched both locations, cancelled, reopened, checked main, created, reloaded, reselected and exercised duplicate refusal under a different name. The restricted view, cancelled archive, confirmed archive with retention, archived disclosure, restore and original branch all passed. Development completed a typed offline message and reply. README preview, the unstaged Changes list, Metrics (150 input), terminal input pane, both sample pickers and Usage (600 input) were visible. A second ordinary launch showed neither the previous row nor conversation and created an isolated branch worktree from main. Both owned windows closed with exit 0.

The private GitHub and chat checks and the original-catalog comparison are next. The diagnostic build is excluded from baseline evidence.

### Checkpoint 7 — original baseline challenge

The packaged GitHub proof detected its single deliberate fault, restarted once and cleaned up. The ordinary chat proof rejected two corruptions and verified four crash windows, forced stop, reload, checkout revocation and shutdown. With the Tauri 38 expectations and catalog still active the paired command exited 1 as required. All 20 ordered pairs matched the archive except Tauri `clean.location`, which moved from `worktree-only` to `both`. The result was 14 unchanged matches, five known gaps and one candidate improvement. Both peers overlapped, remained offline and cleaned up. Report JSON SHA-256 was `dd122ed75170fd7e64fb340e287b4cfc7b12e94072b956575113322b4a3749ad`, Markdown `99317a11dd27120c34f9cecca8e150fdb6c0201540da6b0a5fb8aacf7ca8a0f0`.

Only the location description, scope and dependencies in the scenario catalog were then updated. The revised catalog digest is `d6b57130d02666ac01491569f646439c8c7a993128e633b2cc71a5a18a40699b` and the source digest is `6283c9fe84bb917a9379eaafbf70988e0dd7e18e5587f53235a18c569c5bd6da`. Next check both candidate receipts and obtain independent technical review before proposing any expectation change. Default staging, local build cache and temporary verification utilities are retained while tests continue.

### Checkpoint 8 — reviewed proposal

Both independent candidate sessions exited 0. JSON was byte-identical with SHA-256 `4e1279c5f971afa83be4b96c286cdd00f5249c03f3f275026d36067e8cdd9a42`. Markdown was byte-identical with SHA-256 `ae6d9a90b7c87e0911509a1ebc39efd375c30fdfc11de01d609b316f5c8c2852`. Both covered all 20 pairs with offline overlap and cleanup. The lead and independent technical reviewer compared each ordered pair to the Tauri 38 archive and found 15 equivalent, four partial and one unavailable. All 20 Electron results and 19 Tauri results stayed unchanged.

The independent reviewer reconstructed the source digests, checked the protected grants, negative evidence and ownership fixes, and approved the technical delta before the proposal was written. Only the catalog digest and Tauri `clean.location` changed in the [proposed baseline](../scripts/tauri-workflow/baseline.json). SHA-256 `01a9fd6c3c7746d2c93a964087475aa84b87e43d6c92b4c63ab0a8ebdf44cd6e` matches the independent calculation. The approved Tauri 38 file remains archived. The full gate is running with default staging restored on exit. Independent native reproduction and named decisions are still pending.

### Checkpoint 9 — full validation in progress

Format, lint, both type checks and inventory passed on the proposed baseline. The focused runs passed 236 Node, 348 renderer/transport and 240 script tests. Native formatting, 145 ordinary tests, 148 comparison-feature tests and Clippy passed. Rust Anything again matched 28 recorded, 100 fresh and 50 perturbed cases, passed the eight independent cases, rejected 14 malformed cases and detected all four deliberate faults. The unmodified 19-session package passed a second time. Ordinary chat and GitHub parity and their packaged negative probes passed again. Remaining commands are running serially with default restaging on exit. The final comparisons, repository gate and independent verification remain pending.

### Checkpoint 10 — paired comparisons

The ordinary shell, workspace lifecycle, registration, Settings, Settings behavior, diff, Git workbench and staging packages all passed. The default shell's second-crash check requires the circuit to open after one restart. The retention fixture checked archive preferences and managed worktree retention separately. The full project-folder dirty matrix with staged, unstaged and untracked changes under both preferences ran in the disposable Node integration tests. The packaged project-folder driver uses a tracked edit and a separate same-path edit after preview. The feedback, link, row, index and ownership checks are split between integration tests and native probes.

| Run | JSON SHA-256 | Markdown SHA-256 |
| --- | --- | --- |
| Normal | `e7371031a06c6850e5aad96d69eb8e8e6815554b0e718eb964d1430f5e503448` | `224a8966900552be2c54c3882a665bf26064a0346ec0ec85fcee455eaed3273e` |
| Strict | `fd75c8745253b51c6c7f0e309f771b481c5cb3ee7297ebf29bf33101b9f6f08c` | `1f0ce2f0e718d893513513930499a4c0a90e485e457e135bea31dbeac92d50bc` |

Both commands exited 0 with 15 unchanged matches, five known gaps, zero regressions, zero failures and no restarts. Both reported native arm64, overlap, offline execution and cleanup. Strict Rust evidence passed. Each report matches the reviewed catalog and source and differs from the Tauri 38 observations only on Tauri location. The route inventory passed. The repository checks and the final staging reset are running. Independent native verification is next.

### Checkpoint 11 — independent native verification

The full serial gate exited 0, including the final staging reset. The repository suite passed 4,161 tests with three skips. Build, dispatch isolation and dependency verification passed. The advisory audit reported 53 existing findings, including seven critical. No dependency changes. Protected hashes, route inventory, whitespace checks and absence of production root `src-tauri` passed.

The independent verifier reproduced all source, protected, archive, catalog and comparison hashes, six focused suites (137 tests), Rust Anything, a fresh native recovery package and a fresh strict comparison. Independent negative checks rejected 18 modified exchanges and all 18 retries, two unpaired replays, four forged publications and three unrelated grants. The verifier observed native arm64 executables for the app, Node, PTY, SQLite and the SQLite test extension. All 19 sessions passed, including the six crash windows. The strict run reproduced the exact JSON and Markdown hashes in checkpoint 10. The verifier found no remaining processes or files under any of the 27 observed session and build roots.

The verifier distinguished the mixed dirty and metadata tests in Node from the 19 packaged sessions. A supplementary private build is checking both archive preference values with staged, unstaged and untracked edits. This is outside the comparison and cannot publish evidence to the baseline.

### Checkpoint 12 — supplementary packaged tests and cleanup

Eight additional sessions passed on temporary arm64 packages. They used fixed variants of the private runner outside the working tree and did not change the comparison, measured sources or the regular 19-session suite. These supplementary probes were run by the lead and were not part of the independent rerun.

- **Two archive preference cases.** After the original seal and create/reload, the sidecar staged the synthetic README, appended an unstaged edit and created an untracked file. The fixture checked Git status and the two-file retention warning. The coordinator pinned the edited checkout, linked worktree, source profile and both indexes before archive and verified them again after restore and shutdown. Both the default delete preference and an actual user setting change to keep worktrees preserved the project folder. The temporary harness initially used the post-edit snapshot before setup and later expected zero Settings events when a private Settings write emitted one. The corrected checks require the original snapshot at startup and exactly one event for the preference change, zero for the default. Both fresh sessions passed storage and cleanup checks.
- **Six refusal cases.** Separate sessions used a project-folder workspace ID in the managed registry, a journal targeting the retained project checkout, a workspace row pointing at the linked worktree, a changed Git configuration, a symlink and a replaced primary directory. The first three exercised real session admission against deliberately corrupted disposable state and checked the rejected inputs remained unchanged before the fixture restored them. The last three changed the checkout after preview. The archive was refused, no archive event was credited, the original row remained active and the coordinator checked the final state and cleanup.

The measured source and protected digests still matched checkpoints 7 and 5. No production root was created. The lead removed only private scratch and the local Cargo target created by this work after checking owner, cache tag, tracked files, open handles and processes. Cargo reported 17,244 generated files removed, 6.3 GiB total. Default staged resources remain available. The next development launch will rebuild the Rust cache.

## Human security and baseline approval

**Security boundary approved.** On December 18, 2026, Sebastian Romero approved Tauri 39 for launcher-owned disposable profiles only. Project-folder workspaces use the synthetic checkout. They gain no access to real repositories, live profiles or terminals.

**Comparison baseline approved.** On December 18, 2026, Sebastian Romero approved the [Tauri 39 baseline](../scripts/tauri-workflow/baseline.json) with SHA-256 `01a9fd6c3c7746d2c93a964087475aa84b87e43d6c92b4c63ab0a8ebdf44cd6e`. The file matched the approved digest at closure. Only the catalog digest and Tauri `clean.location` changed from Tauri 38.

**Production Tauri remains NO-GO.** Neither approval authorizes a production cutover.
