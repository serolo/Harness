# Plan — Tauri 32 offline Git workbench and staging review

## Ticket / Feature

Add two read-only Git commands to a standalone disposable Tauri mode. In the existing Harness renderer, a developer can inspect what is staged for the next commit and what remains in the working tree, including two different previews of the same partially staged file. **Production Tauri remains NO-GO.**

### Developer workflow and limits

Run `npm run tauri:dev -- --fixture-git-workbench` on native Apple silicon. Select **Development**. Show branch and comparison information, separately scrollable Unstaged and Staged lists, the selected file in restricted Monaco and a Refresh button. The fixture starts with a populated index. Switching lists and refreshing never changes the index. Closing the shell removes the entire session.

Keep Tauri 31's `--fixture-diff` and its combined Uncommitted view unchanged. Grant the workbench only the four existing bootstrap reads for one synthetic project and workspace plus the two frozen commands below. No general synthetic access, `diff:*` calls, history, comments, checkpoints, checks, watchers, public events, streams, file browser, editor launch, terminal, chat, provider or external actions. Exclude staging, unstaging, commit, branch changes, stash operations, pull, push, network, credentials, user repositories, imported and live profiles. No new shared API, preload, schema, permission, production root `src-tauri`, signing, publication or cutover.

### Authoritative comparison contract

| Command | Exact request | Result |
| --- | --- | --- |
| `git:workingChanges` | `{ workspaceId: 'dev-workspace' }` | `GitWorkingState` with branch, upstream and comparison metadata, two ordered arrays of summaries and no file bodies |
| `git:fileChange` | `{ workspaceId: 'dev-workspace', area: 'staged' \| 'unstaged', path }` | One `FileDiff` for an exact destination in that area of the latest authorized list |

| Area | Old side | New side | Patch |
| --- | --- | --- | --- |
| Staged | HEAD blob at old name | Stage-zero index blob at destination | Cached diff |
| Unstaged | Stage-zero index blob at old name | Confined working file at destination | Ordinary index-to-worktree diff |

The existing partially staged example has three distinct versions. The staged preview must show the first-line edit only. The unstaged preview must start from that staged content and show the second-line edit and missing final newline. The index bytes must match on the two adjacent sides. A single combined preview, a list deduplicated across areas or a stale result from the other area fails acceptance.

## Affected Files

### Read before implementing

- [Architecture](tauri-migration-plan.md#architecture-direction), [review backlog](../docs/tauri-route-parity.md#remaining-development-work), [Tauri 31 plan](tauri-31-offline-git-changes-and-diff-review-plan.md) and [completed evidence and named decision](../reports/tauri-31-offline-git-changes-and-diff-review-implementation-report.md#human-security-review-and-closure). Retain the earlier proof inputs and restrictions. The earlier approval covers Tauri 31 only.
- Root `AGENTS.md`, checked-in `.claude/rules/{security,architecture,conventions}.md`, `src/main/{git,diff,ipc}/CLAUDE.md`, `src/renderer/app/AGENTS.md:1–6`, `src/renderer/features/diff/AGENTS.md:1–51`, `spikes/tauri-dev-shell/AGENTS.md:1–17`. Treat process launch, Git, filesystem, copied database, IPC and packaging as heightened scrutiny.
- `src/shared/ipc.ts:851–875`, `src/shared/git.ts:20–51`, `src/shared/review.ts:17–50`, `src/preload/index.ts:75–89`, `src/renderer/ipc/index.ts:56–65` and `src/main/ipc/register.ts:671–673,3641–3730`. Preserve the typed invoke and normalized error boundary. The commands already exist.
- Electron reference in `src/main/git/index.ts:634–844,1055–1080,1383–1408,1486–1613,2258–2278`, `src/main/diff/index.ts:102–118,367–422,763–799`, `src/main/git/workbench.test.ts:26–120` and `src/main/ipc/register.diff.test.ts:328–437`. Observe actual services and registered handlers in tests only.
- `scripts/tauri-dev-shell-diff-fixture.mjs:65–151`, `src/main/tauri/devShellDiffGit.ts:17–104,132–349`, `devShellDiffProjection.ts:50–end`, `devShellDiff.ts:142–167,326–end` and `devShellDiff.test.ts:79–end` for sealing, file access, bounds, projection and session lifetime. Preserve the pinned fixture, projection and reference sources listed in `scripts/tauri-dev-shell-diff-parity.mjs:24,108–141,194–223`.
- `spikes/tauri-dev-shell/src-tauri/src/{diff.rs:1–285,diff.sb,protocol.rs:9–13,diff_smoke.js:1–206}`, `spikes/tauri-dev-shell/src/main.tsx:5–19` and `scripts/tauri-dev-shell-stage.mjs:603–696,806–841`. Keep proof binaries and recordings outside staged resources.
- In `src/renderer/features/diff/` read `useGitWorkbench.ts:45–161`, `DiffPanel.test.tsx:312–335,426–540`, `DiffView.tsx:75–87,276–340`, `useFixtureDiff.ts:18–end` and `FixtureDiffReview.test.tsx:87–end`. The live hook subscribes to changes and exposes mutations.

### Modify

- `scripts/tauri-dev-shell.mjs:154–155,208–211,578–656,844–865,1145–1182,1280–1349,2273–2301,2506–2526,2712–2740,2896–2929,3082–3145,3237–3297` and `scripts/tauri-dev-shell.test.ts:190–308` for admission, fixture setup, supervision and cleanup. Register proof commands in `package.json:61–62`, script tests in `vitest.config.ts:51–53` and generated build output in `.prettierignore:13`.
- `src/main/tauri/devShellSidecar.ts:56–57,192–193,510–591,937,1128–1203,1255,1558–1581,1889,2053–2082,2121–2140` and `devShellSidecar.test.ts:363–end` for exclusive bootstrap, protocol, reads and teardown.
- Under `spikes/tauri-dev-shell/src-tauri/src/` update `lib.rs:9,708–723`, `supervisor.rs:78–86,411–452,641–840,1851,2038–2098,2631–2700,2797–2802,2907–3019,3975–end`, `broker.rs:140–199,877–881,1456–1517,2420` and, only for shared validators, `diff.rs:40–194`. Keep the existing sandbox policy and grant boundaries.
- `spikes/tauri-dev-shell/src/transport.ts:388–397,506,557–583,729–739,779–857,890,998–1013` and `transport.test.ts:10–190`, `src/renderer/ipc/transport.ts:25`, `src/renderer/bootstrap.tsx:25`, `app/App.tsx:13–26`, `app/AppLayout.tsx:43,288–313`, `app/AppLayout.test.tsx:58–100` and `features/diff/GitWorkbench.tsx:53–246,317–460` under the renderer for capability discovery, isolated layout and shared presentation.
- `scripts/tauri-route-inventory.mjs:26,95–154`, its test at `scripts/tauri-route-inventory.test.ts:46–68`, generated `reports/tauri-route-inventory.md:7–47`, `docs/tauri-route-parity.md:55–73`, the shell README at lines 3–23 and both shell and diff feature agreements above.

### Create

- `scripts/tauri-dev-shell-git-workbench-{fixture,parity,smoke}.mjs` and matching `.test.ts` files for the grant, comparison runner and native verification.
- `src/main/tauri/devShellGitWorkbench.ts`, `devShellGitWorkbenchProjection.ts`, `devShellGitWorkbench.test.ts` and `devShellGitWorkbenchGit.test.ts` for the bounded session, pure decisions, mocked tests and real disposable Git comparisons.
- `spikes/tauri-dev-shell/src-tauri/src/git_workbench.rs` with unit tests and `git_workbench_smoke.js`. In `src/renderer/features/diff/` add `FixtureGitWorkbench.tsx`, `useFixtureGitWorkbench.ts` and `FixtureGitWorkbench.test.tsx`.
- `spikes/tauri-dev-shell/git-workbench-rs/` for the locked verification crate, bridge, replay, transcripts, reference and independent samples. Add `reports/tauri-32-offline-git-workbench-and-staging-review-implementation-report.md` for evidence and closure.

## Ordered Tasks

### Task 1 — Establish the baseline and independent expectations

Record HEAD, status, dirty and untracked file digests, existing stage, inventory, permissions, architecture and offline tool versions. Planning HEAD was `23e683189b4e7517b0878961e263195803890341` with previous migration work present. Preserve the working checkout. Check the Tauri 31 evidence and capture its current pinned inputs before changes.

Independent test authors should exercise the actual handlers via the registration harness in `register.diff.test.ts` and disposable services in `workbench.test.ts`. Record both ordered arrays, all returned metadata fields, both previews of the partial file and the empty and untracked cases before implementing the Rust comparison. Use explicit expectations for denied actions, invalid index modes and superseded results. Demonstrate missing admission and missing area isolation with failing tests before wiring the new mode. Disable watchers and dispose test services.

**Validate** the unchanged reference first. Record expected failures separately.

```sh
node scripts/tauri-route-inventory.mjs --check
node scripts/vitest-electron.mjs run src/main/git/workbench.test.ts src/main/diff/index.test.ts src/main/ipc/register.diff.test.ts src/renderer/features/diff/DiffPanel.test.tsx src/main/tauri/devShellDiff.test.ts
```

### Task 2 — Launch one sealed workbench

Accept the flag exactly once and alone. Reject mixed flags, inherited grant and smoke variables, injected dependencies, alternate roots, unsupported hosts and stale or substituted markers. Follow the launcher admission and cleanup paths above. Use a distinct `.fixture-git-workbench` marker, pinned digest, dedicated private grant and fixed smoke-only fault selectors. Do not enable the diff grant. Reuse the underlying `seedDiffFixture` and checkpointed database setup. The prior seal helper writes a diff-specific marker, so call the existing `diffDigest` from a separate workbench adapter without editing the pinned seed.

Only launcher setup may write the synthetic repository, linked worktree, index and copied database. Seal them before handoff. Pin original ownership, linkage, config, object store, refs and files through restarts. Reuse the filtered environment, private modes, process tracker and read-only sandbox for Node and descendants. Recheck original and copied profile and repository state before removal on every exit path. Detect transient replacement and restoration. Never adopt a fresh baseline after drift.

**Validate** with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts scripts/tauri-dev-shell-git-workbench-fixture.test.ts scripts/tauri-dev-shell-diff-fixture.test.ts`.

### Task 3 — Implement the two Node reads and prove Electron behavior

1. Open a dedicated read-only session before general synthetic initialization. Verify the marker, one project and workspace, checkout identity, copied database and stored branch and base against committed storage on each boot. Reuse the private feed for lifetime only. Admit exactly `app:ping`, `project:list`, `workspace:list`, `workspace:get` with the Tauri 31 checks and the two workbench routes. Reject extra keys, foreign owners, wrong workspaces, missing or invalid areas and other requests, streams and subscriptions directly at the authenticated sidecar.
2. Mirror `GitService.status` and `workingChanges`. Use separate NUL-delimited name-status and numstat reads for ordinary and cached diffs. Join by destination within each area. Preserve order, old names and the reference classification for renames, copies and type changes. Treat binary stats as zero. Append unique untracked destinations from `ls-files --others --exclude-standard -z` to Unstaged with **zero additions and deletions**, even for nonempty text. Do not reuse the combined diff's line counting or a status map keyed by path alone.
3. Match the actual `git:workingChanges` handler. Separate upstream ahead/behind from publication and base comparisons. Compare against the listed same-name origin branch, then origin base, then local base for publication ahead. Without the same-name origin use null publish ref and zero publish behind. Base fields require the tracked origin base. Retain rows on optional comparison failure with safe warning text and no misleading targets. Test distinct upstream, absent tracking, detached state, fallback, comparison failures and warning behavior through controlled transcripts. Keep the fixture's local refs unchanged. A failed primary read, malformed data or failed seal revokes access.
4. Before reading content, require exact membership in the latest successful list and recheck the actual area and destination. Resolve old names internally. Validate HEAD via bounded tree records and index entries via literal `ls-files --stage -z` records. Require one matching regular stage-zero blob when present. Check mode, exact name, full object ID and size before bounded blob reads. Reject conflicts, duplicate stages, symlinks, gitlinks, intent-to-add placeholders and ambiguous records. Use the existing no-follow working-file reader and verify identities before and after I/O. A deleted side may be empty only when absence is confirmed. Reject access errors instead of returning fabricated empty content.
5. Use both names for rename patches. Preserve file line endings and match patch newline handling. Apply `addedFileHunks` only for added entries with empty old content and no patch in either area, including the zero-line case. Otherwise parse the actual file patch. No aggregate patch. Binary, invalid UTF-8 and over-limit previews must fail with a bounded typed error while leaving valid selections usable.
6. Use `DiffGit` with fixed executable and arguments, literal pathspecs, scrubbed config and no optional locks, hooks, filters, external diffs, textconv, submodules, replacement objects or prompts. Deny traversal, absolute or drive paths, metadata, aliases, control characters, options, revision syntax, hard links, swapped ancestors and special files. Keep the sealed tree limits. Cap the two arrays at 64 total entries counting each area separately, paths at 512 UTF-8 bytes, each side at 64 KiB, patch at 128 KiB, hunks at 256, stdout at 256 KiB and stderr at 8 KiB. Use five seconds per command and ten per request. Abort and reap on cancellation, supersession, timeout, overflow, disconnect or shutdown. Test each limit and one beyond it.

**Validate** with `node scripts/vitest-electron.mjs run src/main/tauri/devShellGitWorkbench.test.ts src/main/tauri/devShellGitWorkbenchGit.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellDiffGit.test.ts`. Compare actual Electron and sidecar results on the same sealed Git fixture. Record intentional safety refusals separately from parity.

### Task 4 — Enforce ownership through Rust and transport

- Mirror `diff.rs:195–285` with a separate ledger. Pin the workbench during native setup and revalidate on each spawn. Share the sandbox, exact base checks, eight pending or running request limit and bounded validators. Apply the same deadline, process isolation, bootstrap restrictions, event suppression and stream denial on every path, including direct bridge calls. Preserve Tauri 31's private discovery. Add `__harness:fixtureGitWorkbenchEnabled` through the existing invoke bridge. Resolve the exclusive grant before mounting the renderer. Deny inconsistent or malformed discovery and lost authority without falling back to generic synthetic tools.
- Bind list and preview tickets to the current window, private feed, generation and workspace. Assign before asynchronous work. A new list immediately revokes previews and prior membership, including on failed refresh. Only a current successful list grants exact pairs of area and destination. Permit one occurrence per area and the same path in both. A new preview invalidates earlier tickets even for A → B → A. Carry private correlation outside frozen public payloads. Validate independently in Rust and Node. `FileDiff` contains no area, so matching the returned path alone is insufficient.
- Bound and validate exact response shapes before committing grants, including counts, nullable fields, safe warnings, old paths, content and hunk lines. Enforce 64 KiB requests and 1 MiB responses including JSON escaping and authentication. Reject stale successes and errors, unexpected fields, duplicate rows within an area, mismatch, queue pressure and oversized frames. Revoke pending reads on renderer reload, feed change, disposal, sidecar loss or seal drift. Only a fresh `git:workingChanges` can renew list access after restart. Never replay a preview.
- Add an isolated inventory row for the two literals after all three layers enforce them. Verify default, imported, registered, Tauri 31 and other fixture modes refuse both. Prove the workbench rejects the three Tauri 31 commands and all unrelated actions. Keep the original diff row. Update the union assertion in `tauri-route-inventory.test.ts:46–55`.

**Validate** from the repository root.

```sh
npm run tauri:dev:typecheck
node scripts/tauri-route-inventory.mjs --write
node scripts/tauri-route-inventory.mjs --check
node scripts/vitest-electron.mjs run spikes/tauri-dev-shell/src/transport.test.ts src/main/tauri/devShellSidecar.test.ts scripts/tauri-route-inventory.test.ts
cargo test --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
```

### Task 5 — Compose the read-only workbench

Branch in `AppLayout` before mounting live hooks. Reuse the read-only workspace picker and suppress onboarding, runtime theme, pricing, telemetry, saved tool panels and shortcuts as in Tauri 31. Share the presentation of `ChangeSection` and `SplitResizeHandle` with explicit read-only props. Omit all move controls, action menus, commit form and comment callbacks. Keep Electron's full controls intact. Use the restricted `DiffView` with local workers, compact inline fallback, three context lines and deferred model disposal. Never mount the live `useGitWorkbench` or `useDiff` flow.

Show branch metadata, distinct counts, comparison warnings, loading, clean, empty-area, unavailable-preview and lost-session states. Keep an exact selection through successful Refresh when possible, otherwise choose first unstaged, first staged, then none. Clear visible content immediately on invalidation. Key reads and models by list generation, area and path. Reload the selected preview even if the pair survives Refresh. After a crash show explicit Refresh before renewed access. Test keyboard operation, splitters, focus, clipping, narrow panes, Unicode, both layouts, out-of-order replies and StrictMode with a recording transport. Assert no hidden actions or subscriptions and no preference writes.

**Validate** with `node scripts/vitest-electron.mjs run src/renderer/app/AppLayout.test.tsx src/renderer/features/diff/FixtureGitWorkbench.test.tsx src/renderer/features/diff/FixtureDiffReview.test.tsx src/renderer/features/diff/DiffPanel.test.tsx`.

### Task 6 — Verify deterministic parity with Rust Anything

Mirror `scripts/tauri-dev-shell-diff-parity.mjs:24–149,194–274,296–370` and `spikes/tauri-dev-shell/diff-rs/reference.mjs:12–147`. Use cached Rust Anything 6.1.0 with SHA-256 `3c321bc9fee537892bab135eb84f20675e6c41246af92e9030e8edd1e6ce7e46`, verified Node 22.12.0 and locked offline Cargo inputs in disposable scratch. Refuse downloads, changed pins and unverified binaries. No generated addon, bridge, tool, transcript or recording in the app.

1. Before porting, record the actual TypeScript decisions through controlled Git transcripts for `GitService.status`, `workingChanges`, `DiffService.workingFileDiff`, `parseUnifiedHunks` and the registered IPC projection. Exercise private parsers through those entry points. Pin source digests including registration, fixture and test adapters, recording, fingerprint and lock. Check the runtime Node projection against the same observations. The new implementation cannot supply its own expectations.
2. Port only pure decisions about status, area classification, destination/stat joins, untracked defaults, comparison metadata from observed counts, old and new sources, patch and added-file hunks. Keep permissions, Git execution, SQLite, graph discovery and filesystem I/O in Node. Cover partial changes with distinct versions, renames, copy and type codes, zero counts, omitted hunk counts, multiple hunks, empty files, EOF markers, CRLF, binary stats, spaces and Unicode.
3. Run Rust Anything `diff` and `gate` with held-out seed 32. Require nonempty recorded, fresh, perturbed and independently authored sets and real disposable Git observations. Require exact agreement with zero missing, ill-typed, accepted, known or unexplained differences. In isolated copies separately swap index and HEAD, collapse same-path cross-area membership and change the untracked stats default. Each must produce the expected mismatch against unchanged recordings. Restore and rerun green. Preserve Tauri 31's fingerprint `abbc0ce3ca1bb3d0`. Report only versions, counts and hashes.

**Validate** with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-git-workbench-parity.test.ts`, `cargo test --locked --manifest-path spikes/tauri-dev-shell/git-workbench-rs/Cargo.toml` and `npm run tauri:dev:git-workbench:parity` after default staging.

### Task 7 — Demonstrate packaged behavior, recovery and cleanup

Follow `scripts/tauri-dev-shell-diff-smoke.mjs:1–64`, `broker.rs:1456–1517` and `diff_smoke.js:1–206`. Require a fresh native macOS arm64 packaged WebView, staged Node and native modules. Reject translation, stale builds, substituted proof markers and simulated success. Verify OS denial of outbound connections in both Node and Git, writes to the copy and reads outside the permitted roots.

- Drive actual controls. Check rendered old and new lines in split and unified views, including multiple Monaco line containers. Rapidly switch the same partial path between areas and back. Confirm the staged view never includes the working-only edit. Verify metadata, stats, rename, deletion, untracked and empty previews, blocked binary and oversized previews followed by a valid file, stable Refresh and no mutation controls. Fail on unsupported requests, worker or CSP errors.
- Observe a live Git child during reload and close. In a separate run kill the first sidecar mid-preview, verify one supervised restart, stale denial and successful explicit Refresh. Demonstrate a changed marker, index or config blocks restart on separate sacrificial fixtures. Cover failed refresh, late results, normal exit, timeout and interrupted launch. Confirm no replay or unexpected writes. Verify original seals including index and copied database before removal on all unchanged runs. Prove drift detection on tamper runs. Reap every owned descendant before removing roots and check for locks, profiles, worktrees and staging residue.
- Use exact bounded markers. No patches, file content, names, refs, checkout paths, stderr or secrets in reports or logs. Record baseline, gate counts, proof hashes, limitations, independent reviewer and verifier verdicts, restoration and named human decision. Document developer steps and exclusions. Roll back by omitting the flag, removing only phase-specific edits, regenerating the previous inventory and restoring default staging. No database migration or data rollback.

**Validate** with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-git-workbench-smoke.test.ts` and `npm run tauri:dev:git-workbench:smoke`. The verifier must independently rerun both phase-specific proof commands.

## Execution Strategy

- **Task shape and pattern** — High complexity, cross-cutting IPC, Git, filesystem, process and packaging risk. Use parallel sectioning after Task 1, then evaluator-optimizer review with independent verdicts. Shared contracts, grant names, limits, proof phases and file ownership must be agreed first.
- **Agents and ownership** — The integration lead owns baseline, launcher, package and test configuration, inventory, smoke runner, staging and documentation. One coder owns Node and sidecar dispatch, one owns Rust and the native driver, one owns renderer and transport, and one owns the verification crate and parity runner. Independent test authors own corresponding tests and held-out expectations. Serialize colocated Rust tests with the native coder. A separate code-review agent examines the integrated changes and a verifier independently attempts to disprove completion.
- **Orchestration** — At implementation time prefer a team only when `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` and TeamCreate is available. Otherwise use parallel subagents in bounded waves. Parallelize Tasks 2–5 against the frozen interfaces. Record the Task 6 reference before the Rust port. Integrate in dependency order. Serialize Cargo outputs, staging, parity and packaged runs. This keeps independent module work separate while protecting shared evidence.
- **Closure** — Require technical review, independent verification and a separate named human security decision specific to Tauri 32 after evidence is available. Review process confinement, index integrity, IPC ownership, payload limits, packaged resources and teardown. Record reviewer, scope, decision and evidence. Leave closure pending if any required proof or approval is missing. **Production Tauri remains NO-GO.**

## Execution Bounds

- Limit each implementation pass to 30 minutes or 40 tool calls, whichever comes first. Record progress, remaining checks and the next reproducible step at the boundary.
- Stop after 10 minutes without a verified finding or after two failed attempts at the same required dependency. Record the blocker, evidence and smallest recovery step. Reap children, clean up owned scratch and restore default staging before yielding. Never count a skipped check as passed.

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
cargo fmt --manifest-path spikes/tauri-dev-shell/git-workbench-rs/Cargo.toml --check
cargo test --locked --manifest-path spikes/tauri-dev-shell/git-workbench-rs/Cargo.toml
npm run tauri:dev:stage
npm run tauri:dev:chat:parity
npm run tauri:dev:chat:edit:parity
npm run tauri:dev:chat:actions:parity
npm run tauri:dev:chat:stream:parity
npm run tauri:dev:chat:resume:parity
npm run tauri:dev:chat:fork-stream:parity
npm run tauri:dev:diff:parity
npm run tauri:dev:git-workbench:parity
npm run tauri:dev:git-workbench:smoke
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

Confirm the generated union changes from 57 to 59 admitted commands of 214, with 155 unavailable commands. Six events and six streams remain admitted, leaving 178 unavailable routes of 249. The default smoke stays at 25 routes. Inspect the two new route names, the original three diff grants and negative tests independently of the counts. Run the repository's `/verify` evidence loop and record the demonstrated workflow, baseline comparison, known limitations and unresolved checks.

## Acceptance Criteria

- [ ] Only standalone `--fixture-git-workbench` admits the two reads for one synthetic workspace. Tauri 31, all earlier modes and Electron retain their previous behavior.
- [ ] Two independent lists, branch metadata, partial-file previews, rename, untracked defaults, statistics and hunks match the actual Electron reference on supported cases. Both areas handle empty, error and restricted previews safely.
- [ ] Mocked and disposable Git tests prove area membership, exact index sources, stale denial, safe warning behavior, bounded reads, confinement and rejection of all mutation, stream and watcher paths.
- [ ] Rust Anything matches the TypeScript recording, held-out and real Git observations. All three deliberate drifts fail as expected and restored comparisons pass.
- [ ] Packaged native arm64 WebView proves both layouts, rapid switching, explicit Refresh, reload, restart, failed restart denial and deterministic cleanup. Repository, index, worktree and database remain unchanged during permitted operations.
- [ ] Blocking gates and `/verify` pass, previous proofs remain green, default staging is restored, documentation and route inventory are current and independent technical verdicts are recorded.
- [ ] Separate named human approval covers only Tauri 32's disposable security boundary. No production promotion or root `src-tauri`. **Production Tauri remains NO-GO.**
