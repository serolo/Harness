# Plan — Tauri 31 offline Git changes and diff review

## Ticket / Feature

Add a read-only review surface to the disposable Tauri development shell. A developer can compare a synthetic workspace against a branch, review the combined uncommitted changes or select an individual commit, then open a file in the existing Monaco viewer. **Production Tauri remains NO-GO.**

### Developer workflow and boundary

Run `npm run tauri:dev -- --fixture-diff` on native Apple silicon. Select the synthetic workspace, choose a comparison and inspect a file. Change targets without saving a base branch. Refresh after a lost session. Closing the app removes the entire fixture. This phase is the first read-only slice of “Review local changes” in the route backlog.

- The launcher may initialize one isolated repository, linked worktree and disposable profile before handoff. After sealing, allow only reads. Keep Git commands and repository filesystem access in the supervised Node sidecar. Rust authenticates and narrows requests, validates replies and owns process lifecycle. Rust Anything verifies deterministic logic offline, outside the app.
- Limit the public addition to three frozen commands. Staged-only, unstaged-only and partially staged edits exercise the **combined** Uncommitted view. A partially staged file appears at most once with its net change from HEAD. Separate index panes depend on `git:workingChanges` and `git:fileChange`. Leave that workbench and the live History tab unchanged.
- No Git or workspace writes, persisted targets, review comments, checks, checkpoints, watchers, generic file browsing, external opening, terminals, providers, credentials, remote operations or network access. No user-supplied repository, imported or live profile, project registration, schema change, new public IPC, native permission, production root `src-tauri` or release work. Preserve Electron and all earlier modes.

### Comparison contract

| Frozen command | Exact request and result |
| --- | --- |
| `diff:menu` | `{ workspaceId, targetRef? }` for `dev-workspace` only. Return `DiffMenuInfo` from the sealed branch list and current checkout. Absent target selects listed upstream, then exact stored remote, `origin/<base>`, local base or first listed branch in Electron order. Reject unknown explicit targets. Keep upstream `behind` distinct from `comparisonBehind`. List only merge-base..HEAD commits in Electron order, with the original timestamp units. |
| `diff:query` | `{ workspaceId, targetRef, scope }` matching the latest successful menu. Return `DiffSet` with `baseRef`, `headRef` and ordered file summaries only. Keep old path, destination, change, additions and deletions. Never return the aggregate patch. |
| `diff:fileQuery` | The exact current query plus `path`, a destination in its latest successful file list. Return one `FileDiff` with path, old and new content and parsed hunks. Derive the old path internally. Reject a stale or absent row before content access. |

| Scope | Comparison and file sources |
| --- | --- |
| `{ kind: 'all' }` | Merge base of HEAD and target against the working tree, including committed and pending changes. Append untracked files once. Preserve Electron’s HEAD label. |
| `{ kind: 'uncommitted' }` | HEAD against the working tree filtered to current status destinations, then append untracked files once. Exclude committed-only changes. |
| `{ kind: 'commit', sha }` | Exact full SHA from this menu, first parent against that commit. Both sides come from Git objects. Exclude later edits, index and untracked content. |

Use the old name for the old blob and the destination for the new side. Pass both names for rename patches. Preserve text including final line endings. Use empty content for a confirmed absent side or an actual empty file. For added files with empty old content and no patch, synthesize an added hunk only in Uncommitted, including Electron’s zero-line case. All changes can list an untracked file with no hunks. Binary or oversized previews receive a bounded typed error and a visible explanation. Keep the list usable. Never send truncated text, invent a binary field or represent an access failure as an empty diff.

## Affected Files

### Read before implementing

- [Migration architecture](tauri-migration-plan.md#architecture-direction), [route backlog](../docs/tauri-route-parity.md#remaining-development-work), [Tauri 08 synthetic worktrees](../reports/tauri-08-workspace-lifecycle-event-parity-implementation-report.md#summary) and the security closures for [Tauri 25](../reports/tauri-25-offline-chat-history-and-conversation-tabs-implementation-report.md#human-security-review-and-closure), [26](../reports/tauri-26-offline-conversation-tab-management-implementation-report.md#human-security-review-and-closure), [27](../reports/tauri-27-offline-conversation-forking-and-history-clearing-implementation-report.md#human-security-review-and-closure), [28](../reports/tauri-28-offline-message-streaming-and-cancellation-implementation-report.md#human-security-review-and-closure), [29](../reports/tauri-29-offline-conversation-resume-and-session-recovery-implementation-report.md#human-security-review-and-closure) and [30](../reports/tauri-30-offline-forked-conversation-execution-and-session-isolation-implementation-report.md#human-security-review-and-closure).
- Root `AGENTS.md`, checked-in `.claude/rules/{security,architecture,conventions}.md`, `src/main/{ipc,git,diff}/CLAUDE.md`, `src/renderer/app/AGENTS.md:1–6`, `src/renderer/features/diff/AGENTS.md:1–44` and `spikes/tauri-dev-shell/AGENTS.md:8–32,249–278`. Treat IPC, process launch, Git, filesystem and packaging as heightened scrutiny.
- `src/shared/ipc.ts:346–362`, `src/shared/review.ts:17–50,80–90,127–148`, `src/shared/errors.ts:1–46`, `src/main/ipc/register.ts:796–841,3510–3522,3829–3847`, `src/preload/index.ts:79–89` and `src/renderer/ipc/index.ts:35–61`. Use the existing typed invoke and error boundary unchanged.
- `src/main/diff/index.ts:95–118,241–364,425–461,722–802,851–890` and `src/main/git/index.ts:605–790,1486–1613,1650–1753` define the TypeScript reference. Keep production source unchanged. Mirror `src/main/git/diff.test.ts:35–253`, `src/main/git/workbench.test.ts:48–120`, `src/main/diff/index.test.ts:160–417` and `src/main/ipc/register.diff.test.ts:85–159,328–437`.
- `src/main/tauri/devShellWorkspace.ts:329–377,556–596,651–674` for Git environment and identity checks. Avoid opening the lifecycle session that reconciles a mutation journal. `spikes/tauri-dev-shell/src-tauri/src/{knowledge.rs:132–147,protocol.rs:9–13,chat_fork_stream.rs:108–206,236–320}` illustrate offline isolation, frame limits and request ownership.
- In `src/renderer/features/diff/` inspect `DiffPanel.tsx:44–77,266–314`, `useGitWorkbench.ts:61–66,101–154` and `useDiff.ts:97–203,222–267` for side effects. Reuse `CommitFilter.tsx:15–47,259–325` and `FileTree.tsx:14–94`. Preserve local workers from `src/renderer/monaco.ts:5–29`.
- `scripts/tauri-dev-shell-stage.mjs:603–696` for dependency exclusions, `scripts/tauri-dev-shell-chat-fork-stream-parity.mjs:150–237,276–364` for offline recording and negative controls and `scripts/tauri-dev-shell-chat-fork-stream-smoke.mjs:42–84` for strict proof validation.

### Modify

- `scripts/tauri-dev-shell.mjs:126–214,578–650,879–975,1017–1080,1092–1316,2020–2110,2240–2310,2640–2668,2906–2920,2975–3150` and `scripts/tauri-dev-shell.test.ts:85–232` for admission, fixture setup, attestation, fault injection and teardown. Register commands and test discovery in `package.json:47–67`, `vitest.config.ts:50–63` and exclude generated target output in `.prettierignore:13–18`.
- `src/main/tauri/devShellSidecar.ts:85–94,508–646,984–1056,1148–1252,1420–1520` and `devShellSidecar.test.ts:363–513` for isolated boot, request routing and cleanup.
- In `spikes/tauri-dev-shell/src-tauri/src/` extend `lib.rs:1–12,640–730`, `supervisor.rs:516–590,729–811,2407–2469,2545–2578` and `broker.rs:150–235,343–352,1385–1455` for exclusive grants, ownership, restart and smoke wiring.
- `spikes/tauri-dev-shell/src/transport.ts:387–452,503–520,555–650,714–799` and `transport.test.ts:1–36,145–220` plus `src/renderer/ipc/transport.ts:15–50` for private discovery, optional read-only capability and command narrowing.
- `src/renderer/app/AppLayout.tsx:291–323,515–520,586–656,803–805,861,982–1046,1194` and `AppLayout.test.tsx:58–92` for layout isolation. `src/renderer/features/diff/DiffView.tsx:18–28,68–108,142–300` for an opt-in restricted preview.
- `scripts/tauri-route-inventory.mjs:26–32,92–145` and `scripts/tauri-route-inventory.test.ts:28–46` for the new scope. Regenerate `reports/tauri-route-inventory.md`. Document the workflow and exclusions in `docs/tauri-route-parity.md:47–65`, `spikes/tauri-dev-shell/README.md:1–33`, its `AGENTS.md:8–32` and `src/renderer/features/diff/AGENTS.md:1–44`.

### Create

- `scripts/tauri-dev-shell-diff-fixture.mjs` and `tauri-dev-shell-diff-fixture.test.ts` for deterministic setup, manifest and cleanup probes.
- Under `src/main/tauri/` add `devShellDiff.ts` for the read session, `devShellDiffGit.ts` for confined I/O and `devShellDiffProjection.ts` for deterministic decisions. Add `devShellDiff.test.ts` and `devShellDiffGit.test.ts` with independent mocked and disposable Git coverage.
- `spikes/tauri-dev-shell/src-tauri/src/diff.rs` with Rust unit tests and `diff_smoke.js` for the fixed native driver. Under `src/renderer/features/diff/` add `FixtureDiffReview.tsx`, `useFixtureDiff.ts` and `FixtureDiffReview.test.tsx`.
- `spikes/tauri-dev-shell/diff-rs/` with locked verification crate, local ignore rules, audited bridge, pinned sources, recordings and held-out cases. Add `scripts/tauri-dev-shell-diff-{parity,smoke}.mjs` and matching `.test.ts` files.
- `reports/tauri-31-offline-git-changes-and-diff-review-implementation-report.md` for evidence, limitations, rollback and review.

## Ordered Tasks

### Task 1 — Freeze the baseline and establish independent expectations

Record implementation HEAD, dirty and untracked files, hashes of touched paths, staged resources, frozen references, native permissions, tool versions and architecture. Planning HEAD was `23e683189b4e7517b0878961e263195803890341` with prior migration work in the checkout. Preserve that work. Check the linked evidence, available offline tools and clean fixture shutdown before relying on earlier results.

Have independent test authors write expected menu, list, content, hunk and denial examples before coding. Drive the real Electron services and IPC projection in tests with controlled Git outputs and disposable repositories. Disable watchers in the test harness and dispose every service. Keep this reference path out of the staged app. Model tests on `src/main/diff/index.test.ts:204–336` and `src/main/ipc/register.diff.test.ts:85–159`. Show the missing grant, a stale result and a guarded file preview failing first. A new implementation generating its own expected results cannot prove parity.

**Validate** the unchanged baseline and record the new failures separately.

```sh
node scripts/tauri-route-inventory.mjs --check
node scripts/vitest-electron.mjs run src/main/git/diff.test.ts src/main/git/workbench.test.ts src/main/diff/index.test.ts src/main/ipc/register.diff.test.ts src/renderer/features/diff/DiffPanel.test.tsx
```

### Task 2 — Seed one sealed synthetic checkout

- Follow `scripts/tauri-dev-shell.mjs:879–975,1092–1316`. Accept `--fixture-diff` once and alone. Reject other modes, extra arguments, inherited overrides, alternate roots and marker reuse. Generate a private launcher grant bound to the session, fixture identity and generation. Verify it independently at each Rust and Node boot. Keep fault selectors fixed, launcher-only and smoke-only.
- Use `dev-project` and `dev-workspace`, deterministic synthetic author, committer, dates and local refs. Seed two targets with different merge bases, at least two selectable non-root commits, a divergent target and differing upstream/comparison counts. Simulate tracking refs locally without remote URLs or fetch. Include a same-tree commit for an empty list. Set repository-local `core.quotePath=false` for the synthetic Unicode case. Keep untracked examples in a tracked directory or at root because Electron status can collapse new directories.
- Cover add, modify, delete, rename with edits, spaces, Unicode, staged-only, unstaged-only, partial edits, an untracked empty file, missing final newline, multiple hunks, binary and just-over-limit text. Ensure an older commit’s content differs from HEAD and the worktree. Add separate tampered fixtures for rejection cases. Fit the positive fixture under the existing digest bounds at `scripts/tauri-dev-shell.mjs:1017–1080` or implement a separate bounded walker for this mode without relaxing older limits.
- After setup, pin the profile, copied database, checkout, linked Git file, common directory, worktree metadata, object store, config, refs, index and file identities and bytes. Validate the expected linkage explicitly. Pass the trusted baseline outside renderer control. Never accept a changed manifest as a new baseline on restart. Enforce private ownership, reject links and unexpected files, and compare again before cleanup on success, failure, timeout and signals.

**Validate** with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts scripts/tauri-dev-shell-diff-fixture.test.ts`.

### Task 3 — Implement the read-only Node session and compare it with Electron

- Select the dedicated session before general synthetic initialization and dispatch in `devShellSidecar.ts:508–646,1148–1252`. Admit only the existing minimum bootstrap reads (`app:ping`, `project:list`, `workspace:list`, `workspace:get` scoped to the fixture) and the three commands above. Keep internal lifecycle control separate. Reject other commands, subscriptions and streams directly at the sidecar. Do not initialize a workspace reconciliation session or import Electron services into the runtime.
- Mirror `devShellWorkspace.ts:329–377` with fixed Git executable and argument arrays, no shell, bounded concurrency, scrubbed environment and a private empty home. Disable global/system config, optional locks, hooks, prompts, credentials, network protocols, pager, fsmonitor, external diffs, textconv, filters, submodules, alternate object stores and replacement refs. Validate the fixture config and metadata before invoking Git. Allow only the sealed branches and derived full object IDs. Reject revision expressions, options, unlisted or abbreviated IDs and refs outside the selected range. Use `--` and literal pathspecs. No renderer-supplied revision syntax, options or cwd.
- Reject unknown fields, foreign IDs, malformed scopes, absolute or drive paths, backslashes, control characters, empty or dot components, traversal, Git metadata, pathspec magic and noncanonical aliases. Match the exact destination bytes from the fresh list. Derive and validate both rename paths. Validate parents and leaf, reject symlinks including Git mode 120000, gitlinks, hard-linked files and special files. Check paths and identities before Git and after reads, use no-follow handles with descriptor identity checks and keep Git confined to the sealed tree. Exercise parent/leaf replacement during reads. Discard results on drift and revoke the session. Never follow a swapped link or trust a lexical prefix check.
- Implement the comparison table using bounded status, branch, merge-base, log, name-status and numstat reads. Mirror `src/main/git/index.ts:634–790,1650–1753`. Join NUL-delimited stats by destination. Preserve R/C old paths, C as added, T as modified and binary `-` counts as zero. Count lines without a phantom final line for untracked text and use zero for NUL data. Parse the log as in `src/main/diff/index.ts:425–461` with committer seconds converted to milliseconds. Fail closed on malformed output. Compute no full-repository patch. Recheck membership for file requests, preflight blob and worktree sizes, read bytes with fatal UTF-8 decoding, then fetch only that file’s patch. Preserve the reference’s newline handling separately for content and patch.
- Start with 16 refs, 32 commits, 64 rows, 512 UTF-8 bytes per path, 64 KiB per file side, 128 KiB per patch, 256 hunks, 256 KiB per Git stdout, 8 KiB per stderr, a five-second command timeout and a ten-second request deadline. Bound actual reads, decoded counts, queued work and the escaped response before writing any frame. Fail closed at limit + 1. No silent truncation. Terminate and reap children on overflow, cancellation, disconnect and shutdown. Use existing typed errors with fixed safe copy, including unavailable preview and stale selection. Never expose stderr, absolute paths or raw error details.
- Compare real menu, list and file results against Electron on the same sealed fixture. Keep deliberate stricter refusals separate from parity claims. Include direct sidecar bypasses, malformed Git data, rename source requests, content swaps, alternate config and a disabled hook/filter sentinel. Assert no index refresh, lock, configuration edit, checkout change, watcher or surviving subprocess.

**Validate** with `node scripts/vitest-electron.mjs run src/main/tauri/devShellDiff.test.ts src/main/tauri/devShellDiffGit.test.ts src/main/tauri/devShellSidecar.test.ts`.

### Task 4 — Bind access to a fresh menu, query and file selection

- Follow `broker.rs:150–235,343–352`, `supervisor.rs:516–590,729–811` and `chat_fork_stream.rs:108–206,236–320`. Discover `__harness:fixtureDiffEnabled` privately through the existing invoke bridge. Require an exclusive authenticated grant and a current renderer owner. Resolve discovery before enabling any generic synthetic tool. On malformed discovery or lost ownership, fail closed. Keep the internal feed for lifecycle identity only. No public event or stream grant.
- In Rust and Node enforce the same exact payload shapes and session rules independently. Validate bounded response fields and membership before publishing. Keep `protocol.rs:9–13` at 64 KiB request and 1 MiB response **including** JSON escaping and authentication. Bound duplicated hunk lines too. Preserve typed errors across the renderer funnel. Test the private bridge directly, including forged discovery, unexpected fields, mixed grants and oversized replies.
- Bind each operation to the owner, feed, sidecar generation, workspace and a monotonic request ticket assigned before async work. Carry private correlation outside frozen DTOs. A new menu invalidates dependent grants immediately, a new query clears file authority and a new file invalidates the previous preview. Grant only on current successful completion. Reject late replies even for A → B → A. Exercise overlapping requests, failed replacement, repeated rows across targets, reload, disposal and sidecar loss. Discard old work without letting it mint fresh access. After restart require a new menu and query before a file read. Never replay an interrupted request.
- Keep prior modes independently gated. Verify base, imported, registered and every earlier fixture deny all three routes. Prove the new mode rejects generic synthetic grants, legacy diff routes, workbench, comments, writes and streams at transport, Rust and Node. Add the three route literals only to the dedicated scope in `scripts/tauri-route-inventory.mjs:26–32` once runtime checks exist.

**Validate** from the root.

```sh
npm run tauri:dev:typecheck
node scripts/vitest-electron.mjs run spikes/tauri-dev-shell/src/transport.test.ts src/main/tauri/devShellSidecar.test.ts scripts/tauri-route-inventory.test.ts
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
node scripts/tauri-route-inventory.mjs --write
node scripts/tauri-route-inventory.mjs --check
```

### Task 5 — Compose the read-only review in the real renderer

- Mirror the isolated layout in `AppLayout.tsx:291–323,982–1046` and its saved-state test at `AppLayout.test.tsx:63–92`. Keep workspace selection and show the review in the central pane. Branch before mounting live chat, PR, workbench, saved tools, palette actions or diff hooks. Keep hooks unconditional within each component. Disable unrelated actions and shortcuts. Avoid `useDiff.ts:97–203,222–267`, which can request comments, fall back to legacy channels and persist `git:setBaseBranch`.
- Use typed `invoke`, `CommitFilter` with `branchOnly=false`, an accessible chooser for every listed commit including older ones, `FileTree` and `DiffView`. Select All changes initially. A target change requests a menu and resets scope, list and selection in memory only. Lazily fetch a selected row. Show loading, empty, blocked preview, failure and Refresh states. Clear old models and invalidate pending operations immediately on switches, reload or restart. Check request generation on success and error. A late response must never replace the current state.
- In restricted previews disable editing, comments, gutter actions, clickable links, file opening and large-file override. Preserve local Monaco workers, compact inline fallback, side-by-side display and three context lines. Keep the default Electron behavior. Test accessible keyboard selection, long paths, Unicode, narrow layouts, no hidden calls and out-of-order results with a recording transport. Confirm a saved workbench layout cannot bypass the restriction.

**Validate** with `node scripts/vitest-electron.mjs run src/renderer/app/AppLayout.test.tsx src/renderer/features/diff/FixtureDiffReview.test.tsx src/renderer/features/diff/DiffPanel.test.tsx`.

### Task 6 — Prove deterministic parity with Rust Anything

1. Follow `scripts/tauri-dev-shell-chat-fork-stream-parity.mjs:150–237,276–364`. Verify the cached Rust Anything 6.1.0 executable against the Tauri 30 SHA-256 `3c321bc9fee537892bab135eb84f20675e6c41246af92e9030e8edd1e6ce7e46`, the staged Node 22.12.0 runtime and locked offline Cargo inputs. Run in disposable scratch. Refuse downloads or unverified binaries. Keep generated bridges, addons, tools and recordings out of staged resources.
2. Before writing the Rust port, record the actual TypeScript decisions. Use test-only controlled Git transcripts through `GitService.diff`, `diffBetween`, `DiffService` and exported `parseUnifiedHunks` to exercise private parsers and target decisions. Supply observed Git primitives to the pure projection. Cross-check the actual Node runtime projection on the same inputs. Pin source digests, fixtures, metadata, recording hash and fingerprint. No handwritten substitute oracle, changing a baseline to fit Rust or reading expected outputs inside the port.
3. Port only pure target selection, comparison range decisions given a known merge base, status filtering, destination/stat joins, change classification, line counting, hunk parsing and added-file rules. Include omitted counts versus explicit zero, multiple files and hunks, EOF markers, CRLF, escaped text, empty files, rename/copy pairs, binary stats and Unicode. Keep graph discovery, access control, processes and file reads in Node. Run the same comparisons against independent held-out examples and observations from real disposable Git. Verify unsafe inputs via separate denial tests.
4. Run Rust Anything `diff` and `gate` with held-out seed 31. Require nonempty recorded, fresh, perturbed and independent sets, exact matches and zero missing, ill-typed, accepted, known or unexplained differences. In isolated builds deliberately change the comparison base, rename destination join and hunk count default separately. Require each to fail for the intended reason against the frozen recording. Restore the port and rerun green. Preserve all earlier parity proofs. Log only counts, versions and fingerprints.

**Validate** with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-diff-parity.test.ts`, `cargo test --locked --manifest-path spikes/tauri-dev-shell/diff-rs/Cargo.toml` and `npm run tauri:dev:diff:parity` after default staging.

### Task 7 — Demonstrate native behavior, shutdown and rollback

- Mirror `scripts/tauri-dev-shell-chat-fork-stream-smoke.mjs:42–84` and `lib.rs:640–730`. Require a packaged native macOS arm64 WebView using the staged Node sidecar. Reject translated execution, stale builds, substituted markers and simulated success. Verify outbound network denial in the supervised process and descendants using the policy check in `knowledge.rs:132–147`. A missing network service is insufficient evidence.
- Exercise actual controls and verify rendered old and new changed lines, inline and side-by-side views, older and newest commits, target resets, file changes, untracked and renamed files, empty comparison and blocked previews followed by a valid selection. Fail on worker or CSP errors, unsupported calls and unexpected effects. Assert the app did not persist its temporary target.
- Reload with a read in flight. In a separate fault run terminate the first sidecar during a file read, confirm invalidation, exactly one supervised restart, renewed identity checks, rejected stale file access and a successful explicit Refresh and reselection. Check a failed restart stays closed. Close during an active Git child and exercise normal quit, fault, interrupted launch and timeout. Verify descendants exit before removing owned roots. Compare sealed digests, including index and database, before deletion. Check no extra processes, lock files, temporary profiles, linked worktrees or staging residue remain.
- Use fixed boolean/count proofs. Keep raw patches, file contents, checkout paths, names, refs, stderr and secrets out of logs, reports and markers. Document manual steps, unsupported capabilities, baseline, test counts, proof hashes, faults, restoration and pending checks. Roll back by disabling the new grant, removing the phase-specific changes, regenerating the prior inventory and restaging the default shell. Never reset unrelated work or touch user data. No database rollback is needed.

**Validate** with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-diff-smoke.test.ts` and `npm run tauri:dev:diff:smoke`. The verifier must independently rerun the native and parity proofs.

## Execution Strategy

- **Shape and pattern** — High complexity across independent launcher, Node, native, UI and verification modules. Use parallel sectioning after Task 1, then evaluator-optimizer review with independent verdicts. The most sensitive decisions are Git confinement, stale access and honest parity evidence.
- **Roster and ownership** — The integration lead owns Task 1, launcher, package and test configuration, inventory, staging, smoke runner and docs. One coder owns the Node session and dispatch, one owns Rust and the native driver, one owns renderer transport and React, and one owns the verification crate and parity runner. Pair each module with an independent test-author responsible for its tests and held-out expectations. Serialize edits to colocated Rust tests. A separate code-review agent inspects the integrated diff and a verifier independently attempts to disprove completion.
- **Orchestration** — At implementation time use a team only if `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` and TeamCreate is available. Otherwise schedule parallel subagents in bounded waves. Freeze private interfaces, fixture graph, limits and expected cases first. Build Tasks 2–5 against those interfaces in parallel, recording the TypeScript reference before the Rust port in Task 6. Integrate in dependency order. Serialize shared Cargo outputs, staging, parity and native runs. The lead resolves integration issues and reruns failed checks.
- **Closure** — Require both independent technical verdicts and a separate named human security approval specific to Tauri 31 after evidence is available. Review process confinement, Git/config isolation, IPC ownership, output bounds, packaged resources and teardown. Record reviewer, scope, decision and evidence. Prior approvals do not transfer. Leave the phase pending if a required proof or approval is missing. Production Tauri remains **NO-GO**.

## Execution Bounds

- Limit each implementation pass to 30 minutes or 40 tool calls, whichever comes first. Record completed tasks, outstanding checks and the next reproducible step at the boundary.
- Stop after 10 minutes without a verified finding or after two failed attempts at the same required dependency. Record the exact blocker, evidence and smallest recovery step. Always reap children, remove owned temporary resources and restore staging before yielding. Never mark a skipped gate as passed.

## Validation Gate

Run all task-specific tests and these commands from the repository root on native macOS arm64. Use cached dependencies and exclusive staging. Restore the default stage even on failure. The two new npm commands and verification crate are implementation deliverables.

```sh
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
node scripts/tauri-route-inventory.mjs --check
cargo fmt --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --check
cargo clippy --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
cargo fmt --manifest-path spikes/tauri-dev-shell/chat-stream-rs/Cargo.toml --check
cargo test --locked --manifest-path spikes/tauri-dev-shell/chat-stream-rs/Cargo.toml
cargo fmt --manifest-path spikes/tauri-dev-shell/chat-resume-rs/Cargo.toml --check
cargo test --locked --manifest-path spikes/tauri-dev-shell/chat-resume-rs/Cargo.toml
cargo fmt --manifest-path spikes/tauri-dev-shell/chat-fork-stream-rs/Cargo.toml --check
cargo test --locked --manifest-path spikes/tauri-dev-shell/chat-fork-stream-rs/Cargo.toml
cargo fmt --manifest-path spikes/tauri-dev-shell/diff-rs/Cargo.toml --check
cargo test --locked --manifest-path spikes/tauri-dev-shell/diff-rs/Cargo.toml
npm run tauri:dev:stage
npm run tauri:dev:chat:parity
npm run tauri:dev:chat:edit:parity
npm run tauri:dev:chat:actions:parity
npm run tauri:dev:chat:stream:parity
npm run tauri:dev:chat:resume:parity
npm run tauri:dev:chat:fork-stream:parity
npm run tauri:dev:diff:parity
npm run tauri:dev:diff:smoke
npm run tauri:dev:chat:fork-stream:smoke
npm run tauri:dev:chat:resume:smoke
npm run tauri:dev:chat:stream:smoke
npm run tauri:dev:chat:actions:smoke
npm run tauri:dev:chat:edit:smoke
npm run tauri:dev:chat:smoke
npm run tauri:dev:knowledge:smoke -- --approval
npm run tauri:dev:settings:smoke
npm run tauri:dev:smoke
npm run tauri:dev:stage
test -z "$(find spikes/tauri-dev-shell/src-tauri/resources/dev-shell -name '*replay*.node' -print)"
bash ci/harness-gates.sh
git diff --check
git diff --quiet main -- src/shared src/preload scripts/migrate.ts ':(exclude)src/shared/sessionRecovery.ts'
test -z "$(git ls-files --others --exclude-standard -- src/shared src/preload | grep -vx 'src/shared/sessionRecovery.ts' || true)"
test "$(shasum -a 256 src/shared/sessionRecovery.ts | cut -d' ' -f1)" = 75731ddce2dfbdff1eddfc1066d625d52b7d7cffd301271eb140e862e787f7ab
shasum -a 256 spikes/tauri-dev-shell/src-tauri/capabilities/main.json spikes/tauri-dev-shell/src-tauri/tauri.conf.json
test ! -e src-tauri
```

Compare the complete permission directory and working-tree manifest against Task 1. Preserve the existing `sessionRecovery.ts` exception exactly as hashed above. No new shared, preload, Electron service or migration changes. The main capability SHA-256 must remain `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` with only `allow-dev-shell-invoke`, `allow-dev-shell-stream-start` and `allow-dev-shell-stream-cancel`. Keep `tauri.conf.json` at `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b`. Retain the sandbox, context isolation, preload boundary and local-only CSP. Inspect restored resources for test binaries, fixtures, recordings and unexpected dependencies.

Check that the generated union changes from 54 to 57 admitted commands out of 214. Six events and six streams remain admitted, leaving 180 unavailable routes out of 249. The default smoke count stays at 25. Inspect the three route names and their negative tests, since inventory counts alone cannot demonstrate runtime isolation. Run `/verify` and record the demonstrated workflow and all unresolved results.

## Acceptance Criteria

- [ ] Only standalone `--fixture-diff` admits the three new reads for the single disposable workspace. All other modes and Electron retain their prior behavior.
- [ ] Menu, All, Uncommitted, individual commits, lazy content, stats and hunks match the actual TypeScript reference on the supported corpus. Staged, unstaged, partial, rename, Unicode, empty and binary/size boundary cases are demonstrated.
- [ ] Independent tests show forged inputs, traversal, links, unexpected config, oversized frames, unlisted refs, stale selections, cross-owner requests and unsupported actions fail safely without disclosing data or changing the fixture.
- [ ] Rust Anything passes pinned and held-out comparisons, each deliberate drift is detected and the restored build passes.
- [ ] Packaged arm64 WebView evidence shows real Monaco rendering, scope and file switching, reload, crash recovery, deterministic shutdown, unchanged sealed state and zero residue.
- [ ] All blocking validation gates and `/verify` pass, the default stage is restored, inventory and documentation are current, and independent code review and verification are recorded.
- [ ] Separate named human approval covers the Tauri 31 disposable security boundary. No production promotion, external signing, publication or root `src-tauri`. **Production Tauri remains NO-GO.**
