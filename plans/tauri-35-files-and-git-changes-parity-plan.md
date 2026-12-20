# Plan — Tauri 35 Files and Git Changes parity

## Ticket / Feature

Make **Files → All files** and **Changes** usable for the initial disposable workspace in ordinary `npm run tauri:dev`. Let a developer open the tracked README, distinguish a clean checkout from one unstaged edit and inspect that edit in the existing renderer. Measure the improvement against [Tauri 34](../reports/tauri-34-automated-electron-versus-tauri-workflow-comparison-and-regression-reporting-implementation-report.md#human-security-review-and-closure).

**Production Tauri remains NO-GO.** Keep the supervised Node sidecar. No production root `src-tauri`, live or imported data, real repositories, credentials, network services, native permission changes, new public switches or combined fixture mode. No editor, file writes, staging, commit, stash, pull, push, history, comments or new event subscription. Preserve the independent Tauri 31–33 fixtures, existing workspace and terminal behavior, Electron and the frozen contracts.

### User experience and scope

Start in the ordinary shell on native macOS arm64. Select the pinned Development workspace. Files lists the single tracked `README.md` at its root. Selecting it shows the actual bounded text, with a way back to the tree. Changes shows a read-only workbench. The comparison launcher supplies the same workspace in two states, on separate launches. No picker, Markdown execution, account or terminal interaction is needed.

| Existing check | Tauri 34 result | Required Tauri 35 result | Additional evidence |
| --- | --- | --- | --- |
| `clean.files` | `capability-error` | `readme` | Open and close the exact clean text |
| `changed.files` | `capability-error` | `readme` | Show the tracked edit only here |
| `clean.changes` | `error-zero` | `clean` | Resolved branch, zero unstaged and staged, explicit clean state, no alert |
| `changed.changes` | `error-zero` | `modified` | One unstaged README, zero staged, matching index-to-worktree comparison |

The unit of support is the **launcher-owned initial checkout**, including the edit prepared before handoff. Other workspaces, arbitrary browsing and live edits after handoff are outside this first read boundary. If the approved checkout changes underneath the app, invalidate the affected reads and explain how to refresh or relaunch. Never silently substitute a sample file, truncate a directory into a clean tree or return cached content after ownership loss.

## Affected Files

Line numbers refer to the working checkout at planning time. The base commit alone omits substantial local changes.

### Read before implementing

- [Migration architecture](tauri-migration-plan.md#architecture-direction), [route backlog](../docs/tauri-route-parity.md#remaining-development-work), [manual comparison](../reports/tauri-33-electron-vs-tauri-workflow-comparison.md#recommended-next-test), [comparison runbook](../docs/tauri-workflow-comparison.md) and Tauri 31–34 implementation reports. Follow root and nearest working agreements, particularly `spikes/tauri-dev-shell/AGENTS.md:8–35,274–318` and `src/renderer/{app,features/diff}/AGENTS.md`. The security, architecture and conventions rules are in `.claude/rules/` in this checkout.
- `src/shared/ipc.ts:311–314,768–771,852–867,1479–1483`, `src/main/ipc/register.ts:606–628,3109–3182,3641–3730`, `src/preload/index.ts:75–84,210` and `src/renderer/ipc/index.ts:56–64`. Reuse the four typed commands and serialized error boundary. No schema, database migration, preload or Electron handler changes.
- `src/main/ipc/register.diff.test.ts:357–427,714–745` supplies the trusted reference. `src/main/tauri/devShellDiffGit.ts:19–104,132–239,292–341` supplies bounded file and Git patterns. `devShellGitWorkbench.ts:83–176,246–284` and `devShellGitWorkbenchProjection.ts:16–121` cover status, counts, file sources and hunks. The workbench expects a third branch and upstream that the ordinary seed lacks.
- `spikes/tauri-dev-shell/src-tauri/src/{diff.rs:31–57,154–202,git_workbench.rs:29–144,diff.sb}` covers permits, result validation, tickets and sandbox assumptions. The ordinary sidecar also serves a PTY and mutable workspace lifecycle. It does not inherit the dedicated Git fixture's read-only policy.
- `src/renderer/features/diff/{DiffPanel.tsx:37–77,253–278,WorkspaceFileTree.tsx:42–82,103–136,FixtureGitWorkbench.tsx:9–38,67–170,useFixtureGitWorkbench.ts:24–104}`. Review `src/renderer/features/chat/ChatPanel.tsx:915–1079` before choosing a preview surface. The normal chat inspector automatically attempts additional diff reads.
- `scripts/tauri-workflow/electron.mjs:464–471`, `scripts/tauri-workflow/fixtures.mjs:27–61`, `scripts/tauri-workflow/observations.mjs:85–208`, `scripts/tauri-dev-shell-git-workbench-parity.mjs:108–133,208–275,310–390` and `scripts/tauri-dev-shell-git-staging-parity.mjs:114–141`. Freeze the Tauri 34 Electron oracle and every pinned Rust Anything reference, lock, recording and runner. In particular, leave `src/renderer/ipc/transport.ts`, `useGitWorkbench.ts` and the existing Git projections unchanged.

### Modify

Use `S` below for `spikes/tauri-dev-shell`, `R` for its `src-tauri/src` directory and `W` for `scripts/tauri-workflow`.

- `scripts/tauri-dev-shell.mjs:988–1039,1155–1236,2781–2807,2890–2916`, `scripts/tauri-dev-shell.test.ts:272–356`, `W/tauri.mjs:214–312,485–513` and `W/tauri.test.ts:1–62` for common grant preparation after seeding, isolation and proof tests.
- `R/lib.rs:9–21,697–730`, `R/broker.rs:146–246,965–971`, `R/supervisor.rs:105–126,451–493,890–916,1157–1258,2539–2600,3124–3190,3254–3328` for grant loading, feed ownership, narrowly scoped requests and revocation.
- `src/main/tauri/devShellSidecar.ts:182–245,528–650,997–1008,1340–1475,1623–1764,2229–2248`, `devShellWorkspace.ts:651–674,1509–1557` and sibling tests, including `devShellSidecar.test.ts:395–476`. Keep the ordinary workspace session. Add a serialized guard without an implicit Git subprocess.
- `S/src/transport.ts:157–211,505–587,751–784,966–1088` and `transport.test.ts:90–146,210–260` for private discovery and typed reads. `src/renderer/app/AppLayout.tsx:291–334,1081–1103` and `AppLayout.test.tsx:360–389` for the existing right pane and visibility lifecycle.
- `R/workflow_comparison.js:82–141` and `R/workflow_comparison.rs:199–271,291–343` for debug-only preview probes and positive readiness. Preserve the private handshake and 20 ordered observations.
- `scripts/tauri-route-inventory.mjs:12–29,98–156`, `scripts/tauri-route-inventory.test.ts:48–77`, generated `reports/tauri-route-inventory.md`, `scripts/tauri-workflow-compare.mjs:227–250`, `W/report.mjs:61–66,165–185`, `W/{report,observations}.test.ts`, `W/scenarios.mjs:11–24,125–150` and, only through Task 7, `W/baseline.json`.
- `docs/tauri-route-parity.md:55–78`, `docs/tauri-workflow-comparison.md:23–36`, `S/README.md:1–54`, `S/AGENTS.md` and the nearest renderer agreements above. Keep historic reports intact.

### Create

- `scripts/tauri-dev-shell-workspace-review.mjs` for launcher-owned checkout evidence. Use the already registered launcher suite for tests.
- `src/main/tauri/devShellWorkspaceReview.ts` and `devShellWorkspaceReview.test.ts` for the ordinary Node read session and disposable integration tests.
- `R/workspace_review.rs` with colocated admission, ownership and result tests.
- `src/renderer/features/diff/DisposableWorkspaceReview.tsx` and `DisposableWorkspaceReview.test.tsx` for composition of the existing tree and workbench. Use the existing Vitest globs.
- `W/baseline-tauri-34.json` as a byte-identical historical copy before updating expectations. Create `reports/tauri-35-files-and-git-changes-parity-implementation-report.md` for redacted evidence and decisions. No raw runs in Git.

## Ordered Tasks

### Task 1 — Pin the reference and reproduce the four gaps

Record HEAD, dirty state, a hash manifest of relevant tracked and untracked sources, protected files, existing build targets and disk usage. Preserve all prior work. Use Tauri 34's source calculation and check its [closure](../reports/tauri-34-automated-electron-versus-tauri-workflow-comparison-and-regression-reporting-implementation-report.md#human-security-review-and-closure). The first baseline SHA-256 is `01594d5a99993849737b68c07634e8754d257b62b1c10aeae8b7d69a054fc16a`. Its ordered catalog digest is `4ea0460a70fa298d2667fadca8c8f8fda52ee1217bcfa0b8974197e033df0521`. Investigate mismatches before changing expectations.

Run `node scripts/tauri-route-inventory.mjs --check` and `npm run tauri:compare`. Expect 4 unchanged and 16 known gaps. Confirm both Files refusals and both Changes errors with zero counts. Have the independent test author first demonstrate failures for the new reads, missing preview and false clean state. Keep old refusal, ordering, duplicate, stale and wrong-mode tests. Authenticate the old baseline independently of the code under test.

Validate with `node scripts/vitest-electron.mjs run src/main/ipc/register.diff.test.ts scripts/tauri-workflow/observations.test.ts scripts/tauri-workflow/report.test.ts`. An expected new failing test must fail for the intended reason.

### Task 2 — Establish the ordinary checkout authority before handoff

Use the same internal preparation helper in the ordinary launcher and Tauri 34's direct seed path. Run it **after** the controlled README edit and **before** starting the app or exposing a terminal. Do not branch on a test label to choose a response. Limit the grant to the native arm64, ordinary synthetic launch with the original registered `dev-project` and active `dev-workspace`. Require explicit launcher proof. The runtime mode string alone is insufficient. Exclude imported and verified repositories, registration, authenticated GitHub, agent login, runs, Knowledge, chat, diff, workbench, staging and unrelated smoke modes. Keep the existing base smoke and all prior explicit mode combinations unchanged. No flag, environment override or renderer-provided root may enable access.

Use fresh, disjoint, owner-only roots. Before even seeding Git, supply a fixed environment and argv with no global/system config, hooks, filters, signing, fsmonitor, prompts, remotes, helpers or optional index writes. Mirror `W/fixtures.mjs`. Capture **real Git observations** from the linked worktree while it is still trusted. Require exactly the expected local branches, no upstream, correct HEAD, base, linkage and index, one tracked regular README and either clean state or the single supported unstaged modification. Obtain real porcelain status, NUL-delimited changes and stats for both areas, untracked inventory, index blob and bounded patch. Check against the independent Electron oracle. Never manufacture these outputs from file names or compare the workspace to itself.

Keep this first version read-only against a verified snapshot. Bind the observations privately to the original root identities, worktree registration, linked Git metadata, index entries, refs, directory contents and file bytes. Use an exclusive owner-only control artifact and launcher-authenticated digest, independent of mutable SQLite. Pin it once before handoff, carry only bounded proof on the existing authenticated bootstrap and verify it on restart. Do not load a replacement marker on restart. Keep content, paths and Git data out of the WebView bootstrap, public receipts, logs and reports. Capture commands must be offline and bounded, with fixed executable, sanitized failures, deadlines, output caps and descendant cleanup. Preserve the existing comparison containment. Never give its app permission to run a general helper or launch unconfined Git on the mutable tree.

Test poisoned environment, invalid grant, cross-mode substitution, tampered or duplicated marker, a clean/dirty label swap and changes before handoff. Validate with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts scripts/tauri-workflow/tauri.test.ts`.

### Task 3 — Implement the four narrow sidecar reads

Use the ordinary session in `devShellSidecar.ts`. Dispatch conditional reads before the unknown-route rejection, after authentication, request ownership and capacity checks. Keep `openReviewSession` exclusive. Under the workspace serial queue check active project, workspace, registry and original directory identity against the pinned authority before and after I/O. The existing `withFixtureWorkspace` calls Git through `requireActiveCheckout`. Factor a separate read guard that validates original linkage without invoking Git on mutable metadata. PTY changes can bypass the queue. Recheck the snapshot on **every** list, selection and Refresh. Reject drift, extra files, staged state, stale lists or replaced roots with a typed, sanitized unavailable result. Never reseal on refresh, reload or restart.

| Frozen command | Exact allowed request beyond the seed workspace ID | Required result |
| --- | --- | --- |
| `workspace:listDirectory` | `path` equals the empty string | Enumerate the actual root. Return only the authorized file entry with its relative path and kind. Exclude the verified Git pointer. |
| `workspace:readFile` | `path` equals `README.md` from the current root listing | Read actual text through the verified descriptor and return the exact relative path and content. |
| `git:workingChanges` | No additional fields | Project the authenticated real Git data using the existing status, working files, comparison refs and count functions. Expect null upstream and no remote targets. |
| `git:fileChange` | Exact current `area` and `path` from that list | Only the unstaged README in the changed case. Select index versus verified worktree bytes using `fileSources` and `workingHunks`. No preview on clean or for the wrong area. |

Reject unknown keys, coerced IDs, absolute paths, traversal, alternate separators, normalization or case aliases, NUL, hidden entries, Git internals and arbitrary roots. Mirror `devShellDiffGit.ts` for owner, mode, link count, nonblocking no-follow opens including parent components, descriptor and path identity before and after, bounded reads and fatal UTF-8. Reject links, FIFOs, devices, binary, malformed and oversized input. Limit text to 64 KiB per side and patch to 128 KiB, with a tighter existing wire cap taking precedence. Check escaped frame size. Fail closed on ambiguous or incomplete state. No content-bearing errors or renderer-facing absolute paths.

Exercise real temporary repos and disposable SQLite with actual Electron registered handlers on separate equivalent seeds. Compare response fields, hunks and area semantics. Include altered config, unexpected worktree or untracked file, index replacement, changed bytes between list and preview, archive/restore, branch rename, stale authorization, descriptor swaps and restart. Assert no DB, index, ref or checkout writes by the reads.

Validate with `node scripts/vitest-electron.mjs run src/main/tauri/devShellWorkspaceReview.test.ts src/main/tauri/devShellWorkspace.test.ts src/main/tauri/devShellSidecar.test.ts src/main/ipc/register.diff.test.ts`.

### Task 4 — Bind the reads to the current desktop session

Mirror the broker's bounded request permits and the workbench ledger, keeping a separate state for ordinary review. Pin the launcher proof in Rust before sidecar startup. Reject mixed or ambiguous grants at startup and again on the authenticated Node wire. Expose only a private, exact boolean discovery result on the existing transport. Keep the existing three native handlers, default event feed, CSP, permissions and all base allowlists. No new WebView global, general filesystem or shell plugin. Never set the exclusive review mode to make this work.

For each call, validate the exact public DTO at transport, broker and sidecar. Snapshot it before asynchronous discovery. Keep staging-specific parsing and the existing fixture branches isolated. Bind private tickets to the current main window, live feed, sidecar generation, registered workspace, route and listing. Keep Files and Git selection authority independent. Invalidate the preceding list on refresh admission, including saturation and rejected refresh. For Git require the exact area and path even though the returned file DTO carries only a path. Validate response shape, lengths, status and selection, strip private data and recheck the owner before delivery. Consume a reply once. An old response cannot populate a newer list.

On navigation, reload, sidecar failure, archive, workspace replacement or exit, drop pending authority. A new valid list is required before preview. Allow explicit Refresh after transient session loss with the same proof. Require relaunch for changed checkout identity or content. Do not replay reads into a replacement session. Refusals must leave existing unrelated routes operational. Verify cross-window requests, concurrent refresh, stale same-path selection, duplicate/replayed reply, disconnect, restart, malformed data, exhaustion and teardown in the real broker and mocked transport.

Validate with `npm run tauri:dev:typecheck`, `node scripts/vitest-electron.mjs run spikes/tauri-dev-shell/src/transport.test.ts src/main/tauri/devShellSidecar.test.ts` and `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml`.

### Task 5 — Compose Files and Changes in the ordinary renderer

Follow the existing right-pane behavior. Tauri 34 uses the real renderer. In `AppLayout.tsx` select the restricted component before mounting live hooks and only for a positively discovered ordinary grant. Use a narrow optional structural capability check against the installed transport so the pinned shared renderer transport remains untouched. Do not use `disposableSettings` or workspace name as authorization. Never set `disposableFixtureGitWorkbench` because it switches the entire layout. Other modes and Electron retain their current components. In an admitted session, switching to an ineligible workspace shows a scoped unavailable state without falling through to live hooks.

Preserve the Files entry, the Git tool's Changes entry, active tab semantics, keyboard navigation, existing splitters and narrow-window layout. Mount only for the visible active tool. Key the restricted child by workspace and lifetime, invalidate stale responses on view switch, repeat selection, close, refresh, unmount, feed loss and owner change. Use the existing `WorkspaceFileTree` with a local selection callback. Display escaped, literal, read-only text inside the pane with accessible loading, close and error states. Never forward into the ordinary `mode: 'diff'` chat inspector, automatically request `diff:*`, render active Markdown or expose Finder, clipboard, external links or editing.

Reuse `FixtureGitWorkbench` and its read hook without staging actions. Keep area-aware selection, restricted local Monaco, branch metadata and explicit Refresh. Only a resolved, verified empty list can display “Working tree clean.” Hide counts and stale previews while loading or unavailable. Scope errors to the active panel. On failed preview keep only still-authorized information. No Push, Pull, Stage, Unstage, Commit, comment, history or stash affordances. Never mount the live workbench in a hidden fallback. Test read failures, retry, same-path stale replies, closing while loading, two rapid tab switches, theme reload, missing grants and unchanged Electron and fixture behavior.

Validate with `node scripts/vitest-electron.mjs run src/renderer/app/AppLayout.test.tsx src/renderer/features/diff/DisposableWorkspaceReview.test.tsx src/renderer/features/diff/DiffPanel.test.tsx src/renderer/features/diff/FixtureGitWorkbench.test.tsx`.

### Task 6 — Prove the four improvements without moving the baseline

1. Add the two file reads under an ordinary synthetic scope. Relabel the existing Git pair to cover ordinary and dedicated review. Inventory entries must be unique by kind. Update the tests, hard-coded CLI guard and report counts together. Regenerate with `node scripts/tauri-route-inventory.mjs --write` and check the diff. Expect **63/214** commands restricted and 151 unavailable, **7/24** events and **6/11** streams restricted, **173** unavailable across all modes. The base smoke's 25 routes remain distinct from this union. Check for stale totals in the comparison output.
2. Keep the original catalog and expectation bytes for the first regression run. Require the ordinary grant in the feature-only comparison and reject all alternate grants. Update the scoped DOM probes to recognize the existing read-only workbench instead of waiting for a Push title. Check the visible active tab, successful metadata and resolved panes. A spinner, hidden alert, missing selector or transient zero is insufficient. Preserve the error-with-zero and error-without-counts signatures. Treat newly available writes as unsafe without clicking them.
3. Keep the historical row semantics and denominator. In additional mandatory debug-only steps open the README, verify exact clean or modified text, close it and switch to Changes. On the changed side verify both rendered Monaco sides and the expected addition, with a successful refresh and no stale text. Check both empty areas on clean. Use the fixed driver, bounded terminal-state waits and one action per transition. Emit only bounded success/failure categories. A preview failure must block success even if the four list rows match. No raw file text, DOM, patch, repository paths, tokens or screenshots in evidence. Confirm original Git state before and after each pair, simultaneous readiness, signal cleanup and normal package exclusion.
4. Run `npm run tauri:compare` on the **old** baseline. Require exit **1** and exactly four `candidate-improvement` rows from the table, four unchanged matches, twelve remaining known gaps, unchanged Electron outcomes and zero regressions, unsafe or inconclusive results. Archive the sanitized delta. Reject preflight failure or catalog mismatch masquerading as observed improvement. Preserve negative tests for the old results. Inject a lost README, wrong text, missing preview, swapped diff sides, hidden alert, dirty-as-clean and forbidden write control in test copies only. Include at least one real WebView fault and demonstrate a named failure and clean teardown.

Validate with `node scripts/vitest-electron.mjs run scripts/tauri-route-inventory.test.ts scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts`, `node scripts/tauri-route-inventory.mjs --check` and `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --features workflow-comparison`.

### Task 7 — Verify the reviewed successor and close the phase

Preserve the approved Tauri 34 baseline byte for byte in the historical file. After recording the old-baseline delta, update only the two relevant catalog descriptions, scopes, next actions and route dependencies, including both preview commands. Preserve IDs, order and the 20-row denominator. Collect two fresh `npm run tauri:compare -- --candidate` runs with unchanged inputs. Compare all observations, source and catalog digests and lifecycle evidence. Have the reviewer independently check the mapping against the archived baseline and earlier delta. Never copy measured failures into expectations. If the evidence agrees, prepare the successor in `W/baseline.json` by explicit review of the four Tauri cells and new catalog digest. Keep it proposed until named approval. Verify unchanged Electron cells and other 16 pairs mechanically. No command may update expectations automatically.

Require ordinary and strict runs to exit **0** with **8 unchanged and 12 known gaps**. An injected loss of a newly matched row must now exit 1. Invalid, unsafe or incomplete runs must exit 2. A successful comparison still measures the limited workflow. It does not imply feature or production parity.

Run the pinned Tauri 32 Rust Anything comparison separately for the reused TypeScript projections. Require fingerprint `bde5227f4993a77f`, 48 recordings, 100 fresh and 50 perturbed cases with seed 32, 36 additional, four independent, eight real Git observations, zero differences and restored negative controls detecting 18, 12 and 48 differences. Strict comparison separately runs the unchanged Tauri 33 proof with fingerprint `fb4ef27b347c2da2`, 44 recordings, 58 Git cases and detections of 2, 2 and 1. Require the actual exit statuses and pinned summaries. Do not re-pin inputs, create a duplicate Rust implementation, or claim Rust Anything verifies filesystem safety, UI, Git execution or authorization. Those require native and adversarial evidence.

Document limitations, how to launch and refresh, changed route scope, named decisions, baseline hashes, before/after evidence, issues and skips. Require independent code review, a separate verifier's fresh native strict run and Tauri 32 proof, and a new named human security decision covering this grant and successor baseline. Prior approval covers only Tauri 34. Keep closure pending if any required evidence or decision is missing.

Validate with the complete gate below and the repository's `/verify` loop.

## Execution Strategy

- **Task shape** — High complexity, cross-process reads, filesystem and Git ownership, renderer state and an existing regression gate.
- **Pattern** — Parallel sectioning after agreeing on the authority and evidence contract, followed by evaluator-optimizer review and independent verification.
- **Agents and ownership** — Lead owns Tasks 1, 6 and 7, comparison drivers, inventory, documentation, baseline review and staging. A Node coder owns launcher preparation, workspace serialization and sidecar reads in Tasks 2–3. A Rust coder owns the broker, supervisor, bootstrap and colocated Rust tests in Task 4. A renderer coder owns the Tauri transport and app composition in Tasks 4–5. Independent test authors own the respective TypeScript suites and adversarial cases. Use bounded waves when slots are limited. No concurrent edits to shared files.
- **Orchestration** — Prefer a team if the experimental flag and team creation are available, otherwise use parallel subagents. Start with failing tests, then split by ownership. One owner at a time for shared builds, staging, parity tools and native sessions, except the intentional pair under the comparison launcher.
- **Rationale** — The trusted seed, request validation and rendering can proceed independently once the contract is fixed. A fresh code-review agent checks safety and test sensitivity. A distinct verifier rebuilds and tries to refute success. Both verdicts and separate human approval are mandatory.

## Execution Bounds

- Budget each pass at 30 minutes or 40 tool calls, whichever comes first. Checkpoint verified findings, remaining risks and the next reproducible command.
- Stop after 10 minutes without a verified finding or two failed attempts at the same required dependency. Record the precise blocker and partial evidence. Never widen permissions, change pins or lower validation thresholds to bypass a failure.
- Preserve existing 240-second build and 120-second pair deadlines. Bound reads, Git processes, output, retries and cleanup. No busy polling or automatic replays. Stop only positively identified owned processes. Leave uncertain roots in place and report incomplete cleanup.

## Validation Gate

Run from the repository root on a native arm64 Mac with a GUI session and cached dependencies. The old-baseline exit 1 and two fresh candidates above are prerequisites. Run these checks sequentially against the reviewed successor. Preserve default staging on failures.

```sh
set -e
export CARGO_NET_OFFLINE=true
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
trap 'npm run tauri:dev:stage' EXIT
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
node scripts/tauri-route-inventory.mjs --check
node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts scripts/tauri-route-inventory.test.ts scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts scripts/tauri-dev-shell-git-workbench-parity.test.ts scripts/tauri-dev-shell-git-staging-parity.test.ts
node scripts/vitest-electron.mjs run src/main/ipc/register.diff.test.ts src/main/tauri/devShellWorkspaceReview.test.ts src/main/tauri/devShellWorkspace.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellGitWorkbench.test.ts spikes/tauri-dev-shell/src/transport.test.ts
node scripts/vitest-electron.mjs run src/renderer/app/AppLayout.test.tsx src/renderer/features/diff/DisposableWorkspaceReview.test.tsx src/renderer/features/diff/DiffPanel.test.tsx src/renderer/features/diff/FixtureGitWorkbench.test.tsx
cargo fmt --manifest-path "$manifest" --check
cargo test --locked --offline --manifest-path "$manifest"
cargo test --locked --offline --manifest-path "$manifest" --features workflow-comparison
cargo clippy --locked --offline --manifest-path "$manifest" --all-targets --features workflow-comparison -- -D warnings
npm run tauri:dev:stage
npm run tauri:dev:git-workbench:parity
npm run tauri:dev:smoke
npm run tauri:dev:workspace:smoke
npm run tauri:dev:settings:smoke
npm run tauri:dev:diff:smoke
npm run tauri:dev:git-workbench:smoke
npm run tauri:dev:git-staging:smoke
npm run tauri:compare
npm run tauri:compare -- --with-rust
npm run tauri:dev:stage
node scripts/tauri-route-inventory.mjs --check
bash ci/harness-gates.sh
node scripts/vitest-electron.mjs run src/main/tauri/devShellWorkspaceReview.test.ts src/renderer/features/diff/DisposableWorkspaceReview.test.tsx scripts/tauri-workflow/observations.test.ts
git diff --check
shasum -a 256 scripts/tauri-workflow/baseline-tauri-34.json scripts/tauri-workflow/baseline.json spikes/tauri-dev-shell/src-tauri/capabilities/main.json spikes/tauri-dev-shell/src-tauri/tauri.conf.json
test ! -e src-tauri
```

Demonstrate the ordinary uninstrumented `npm run tauri:dev` flow with a disposable profile, including switching away, reopening, Refresh and teardown. Use the packaged comparison and controlled temporary faults for the changed case, lost replies, restart and ownership checks. Confirm source profile, reserved checkout and index integrity, resource manifest and architecture, no test probes or replay dependencies in normal builds and no leftover processes, locks or private roots. Retain only sanitized local reports. Measure disk use and remove only positively identified build targets created in this pass.

Compare the protected manifest with Task 1. Keep capability SHA-256 `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` and config SHA-256 `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b`. Review the frozen contract, Electron preload, Git, migrations, parity references and historical baseline separately. Record advisory findings apart from blocking gates.

**Rollback** — Stop the comparison, remove only Tauri 35 changes, restore the original grant-free ordinary flow, approved Tauri 34 catalog and baseline together, regenerate the earlier inventory and restore default staging. Verify the original 4 matches and 16 gaps. No user data repair or release change is involved.

## Acceptance Criteria

- [ ] The ordinary shell opens the synthetic README and displays exact bounded text for both fixtures. The real renderer provides a read-only Git list and a correct unstaged preview.
- [ ] Clean, changed, pending, unavailable and stale states are distinguishable. No error with empty rows counts as clean. No unauthorized writes or extra routes are reachable.
- [ ] The four commands require original synthetic ownership and the current session. Tampering, mixed modes, stale results and interrupted reads fail closed. All existing modes and Electron behavior are preserved.
- [ ] The original baseline reports exactly four improvements. Two fresh candidates agree. A reviewed successor reports 8 matches and 12 gaps. Preview faults and regressions cannot pass.
- [ ] The inventory, both Rust Anything proofs, packaged comparisons, prior smoke runs, protected hashes, cleanup, all blocking gates and `/verify` pass.
- [ ] Independent technical review and verification pass. A named human approves the disposable read boundary and successor baseline. **Production Tauri remains NO-GO.**
