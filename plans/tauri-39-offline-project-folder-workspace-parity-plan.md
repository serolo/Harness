# Plan: Tauri 39 — Offline Project-Folder Workspace Parity

## Ticket / Feature

In ordinary `npm run tauri:dev` on Apple silicon, let a developer use the launcher’s existing synthetic project checkout as one workspace, archive and restore it safely, or keep using isolated branch worktrees.

**Planning only. Production Tauri remains NO-GO.** Electron remains authoritative for live work. This is a bounded child of [roadmap Task 6](tauri-migration-plan.md#task-6--generate-bounded-child-plans-and-keep-dual-runtime-gates-green). No production root `src-tauri`, release or cutover.

### What counts as parity

| Observation | Approved Tauri 38 | Tauri 39 target |
| --- | --- | --- |
| `clean.location` | Electron `both`, Tauri `worktree-only` | Both `both`. Require the full disposable lifecycle below on Tauri. |
| Remaining 19 pairs | 16 other clean pairs and three changed pairs | Same ordered IDs and outcomes. Preserve all 20 Electron observations. |
| Normal and strict comparisons | 14 matches, 6 known gaps | 15 matches, 5 known gaps, 0 regressions, 0 failures |

The remaining gaps are Browser, project registration, Agents, Environment and Integrations. The comparison measures 20 workflows. It grants no new production permissions.

| Location in the shared dialog | Checkout and authority | Lifetime |
| --- | --- | --- |
| **Current workspace** (Project Folder) | Existing `dev-project` primary checkout at the launcher's canonical `repository`. Read the attached local branch, initially `main`. | One active project-folder row per project. Archive preserves checkout and history, restore reuses the row. |
| **Add worktree** (Worktree, default) | Existing validated branch flow in `managed-worktrees`. Development stays on its own linked checkout, `dev-workspace`. | Existing isolation, archive preference, retained-worktree checks, compensation and terminal rules continue. |

Use the real renderer and the existing supervised Node sidecar. Project-folder lifecycle changes only the disposable runtime database. Preserve source profile, checkout contents, Git metadata and registration. Final launcher disposal still removes its private session. No renderer paths, arbitrary picker, real repositories, registration, clone, remote access, credentials, external tools, providers, scripts, setup, folder reuse, PR/issue/Jira creation or live/imported profile access. Leave existing fixture flags and imported restrictions unchanged.

## Affected Files

### Read before implementing

Line references use the approved working tree. `N/` denotes `src/main/tauri/`, `S/` denotes `spikes/tauri-dev-shell/`, `R/` denotes `S/src-tauri/src/`, `U/` denotes `src/renderer/` and `W/` denotes `scripts/tauri-workflow/`.

- Read `AGENTS.md` and `.claude/rules/{security,architecture,conventions}.md` (the referenced `.Codex/rules` is absent in this checkout), `src/main/workspace/AGENTS.md:1–12,45–52`, `U/features/sidebar/AGENTS.md:1–32`, `U/app/AGENTS.md:1–23`, `S/AGENTS.md:10–28,173–194,324–367`. Require named review of IPC, Git/filesystem confinement, PTY ownership, SQLite and packaged proof isolation.
- [Architecture and child-phase boundaries](tauri-migration-plan.md#architecture-direction), [route backlog](../docs/tauri-route-parity.md#remaining-development-work), [comparison runbook](../docs/tauri-workflow-comparison.md#review-a-change), [Tauri 38 approval](../reports/tauri-38-offline-chat-composer-and-message-streaming-parity-implementation-report.md#human-security-and-baseline-approval), [current expectations](../scripts/tauri-workflow/baseline.json).
- [08 lifecycle](../reports/tauri-08-workspace-lifecycle-event-parity-implementation-report.md) establishes event order, recovery and preview leases. [14 registration](../reports/tauri-14-synthetic-project-registration-parity-implementation-report.md) isolates the second repository. [16 keep on archive](../reports/tauri-16-disposable-settings-behavior-implementation-report.md) covers both preference values and confirmation. [24 integration](../reports/tauri-24-main-integration-and-parity-implementation-report.md) added current-branch context and worktree-only exclusions.
- Preserve [34 paired ownership](../reports/tauri-34-automated-electron-versus-tauri-workflow-comparison-and-regression-reporting-implementation-report.md), [35 checkout integrity](../reports/tauri-35-files-and-git-changes-parity-implementation-report.md), [36 scoped metrics](../reports/tauri-36-offline-usage-and-workspace-metrics-parity-implementation-report.md), [37 real picker interactions](../reports/tauri-37-offline-github-status-and-pr-issue-picker-parity-implementation-report.md) and [38 protected chat evidence](../reports/tauri-38-offline-chat-composer-and-message-streaming-parity-implementation-report.md#final-verification-evidence).
- Electron reference, unchanged — `src/main/workspace/index.ts:146–156,291–368,453–462,518–564,798–856,918–975,998–1040`, `index.test.ts:580–594,811–816,923–936,1158–1172` in that directory, `src/main/workspace/naming.ts`, `src/main/db/repos/workspaces.ts:18–58,88–141,190–210`. Trace `src/shared/ipc.ts:173–195,221–265,553–569,1103–1109,1173,1196–1204` through `src/main/ipc/register.ts:1534–1606,1685–1712,2665–2718`, `src/preload/index.ts` and `U/ipc/index.ts`. No shared, preload, Electron, migration, package or capability edits.
- Launcher and seed — `scripts/tauri-dev-shell.mjs:996–1034,1163–1177,1273–1320,2803–2819`, `N/devShellOrdinaryChatSeed.ts:9–82`, `scripts/tauri-dev-shell-workspace-review.mjs:81–104,125–218`, `N/devShellWorkspaceReview.ts:239–257`, `R/workspace_review.rs:19–20,212–230`. Ordinary bootstrap uses the real disposable database and a pre-terminal manifest. The additional registered fixture is out of scope.
- `W/electron.mjs:485–518` only checks enabled choices. Keep that driver fixed. `R/lib.rs:257–263` tests absence in a separate smoke. Keep that negative check for its mode.

### Modify

- Node — `N/devShellSidecar.ts:617–625,817–850,1460–1503,1566–1584,2005–2012,2093–2122` and `N/devShellWorkspace.ts:317–331,341–407,454–520,562–651,744–845,846–1001,1012–1101,1207–1250,1400–1498,1517–1570,1600–1694,1738–1919`. Separate project checkout authority before recovery and dispatch. Audit `N/devShellRetainedWorktrees.ts:263–276` for worktree-only membership.
- Native — `R/broker.rs:155–194,1004–1052,1214–1225,1303–1349,4579–4610` and `R/supervisor.rs:945–1028,4299–4310,4598–4790,6205–6275`. Validate mode, owner, request variant, response, progress and event identity. Reuse existing bootstrap identity pins. Extend private launcher/bootstrap evidence only if necessary to preserve original repository identity through restart.
- Renderer — `U/features/sidebar/NewWorkspaceDialog.tsx:210–223,259–273,464–482,620–684,763–781,850–906,1492–1549` and its tests at 370–382, 666–683 and 895–904. Trace `U/stores/workspaceCreation.ts:37–120`, `U/stores/workspaceArchive.ts:28–73`, `U/features/workspace/actions.ts:90–148`, `U/app/AppLayout.tsx:337–342,1048–1055,1221–1230` and `S/src/transport.ts:737–746,1064–1080,1134–1253,1516–1524,1691–1726`. Adjust stale callbacks and tool eligibility only where needed.
- Comparison — `R/workflow_comparison.js:296–342`, `R/workflow_comparison.rs:23–41,118–141,270–297,327–376,412–481`, `W/tauri.mjs:55–155,261–349,465–580`, `scripts/tauri-workflow-compare.mjs:193–228,336–347,394–405,490–516`, `W/observations.mjs:32–48,110–218`, `W/report.mjs` and adjacent tests. Audit `scripts/tauri-dev-shell-offline-github-smoke.mjs:30–119`, `scripts/tauri-dev-shell-ordinary-chat-smoke.mjs:93–211` and `W/chat-switch.mjs` for assumptions about results and private instrumentation. Defer `W/scenarios.mjs:54–59` and `W/baseline.json` to Task 7.
- Add tests to `vitest.config.ts:55–90` where required. Update `S/AGENTS.md`, `U/features/sidebar/AGENTS.md`, `S/README.md`, `docs/tauri-route-parity.md` and `docs/tauri-workflow-comparison.md`. Check existing route classifications in `scripts/tauri-route-inventory.mjs:15–20,50–56`. Regenerate only for a justified description change. No new routes.

### Create

- `N/devShellProjectFolder.ts` and `N/devShellProjectFolder.test.ts` for the isolated policy, checkout checks and lifecycle tests. Add `U/features/sidebar/NewWorkspaceDialog.projectFolder.test.tsx` for interaction and exclusions.
- `S/project-folder-rs/` for verification-only Rust and the TypeScript replay adapter. Add `scripts/tauri-dev-shell-project-folder-parity.mjs` and its `.test.ts`.
- `scripts/tauri-dev-shell-project-folder-smoke.mjs`, its `.test.ts`, `scripts/tauri-dev-shell-project-folder-probe.cjs` and private `W/project-folder-recovery.{js,rs}` for packaged fault injection and independent database evidence.
- `W/baseline-tauri-38.json` as the byte-for-byte approved archive and `reports/tauri-39-offline-project-folder-workspace-parity-implementation-report.md` for sanitized checkpoints, verification and decisions.

## Ordered Tasks

### Task 1 — Pin the reference and reproduce the gaps

1. Record HEAD, tracked and untracked inputs, source digest using the coordinator's exact algorithm, catalog hash of `JSON.stringify(scenarios)`, free space, active sessions, staging and hashes of protected files. Preserve existing changes. Check native arm64, unlocked session, offline caches and rebuilt bindings. Compare the actual checkout against the approved report before creating any source file.
2. Run `node scripts/tauri-route-inventory.mjs --check`, `shasum -a 256 scripts/tauri-workflow/baseline*.json reports/tauri-route-inventory.md`, `npm run tauri:dev:stage`, then `npm run tauri:compare`. Require 14 matches, six gaps, protected chat success, `worktree-only`, overlap and cleanup. Resolve unexplained drift before continuing. Archive the active file once, verify with `cmp scripts/tauri-workflow/baseline.json scripts/tauri-workflow/baseline-tauri-38.json` and record the new source digest.

| Approved Tauri 38 input | SHA-256 |
| --- | --- |
| Source before archive | `f00ab074557dff77562e8b7aaea200091fe0d5ee92a46d9c6e5e129ff0109d79` |
| Baseline | `e7ff90636934425cb7149f6865f8d6e6444123da012235c1be958a40f9d32ae1` |
| Catalog | `dd91431d7a29217bad11dbf40e5ffff90eaa7876928305a609e1fd53f2b73ed5` |
| Inventory | `d5a8c30a648cacb377a8e1f1530f46b2f8ada26af9860c5df05631aa44f9f2a8` |
| Independent strict report | `2bab61d8397035969ed2bdcd3918213f7f3c1e2af9ecae5815d2329afa871fe7` |

3. Have the independent test author capture the missing ordinary location controls and rejected real request, unsafe retained restore, accidental PTY eligibility and fabricated evidence. Keep historical worktree-only tests under their original flags. Record expected failures before implementation. Run `node scripts/vitest-electron.mjs run src/main/workspace/index.test.ts src/main/tauri/devShellWorkspace.test.ts src/renderer/features/sidebar/NewWorkspaceDialog.projectFolder.test.tsx scripts/tauri-workflow/observations.test.ts`.

### Task 2 — Implement one database-only project-folder lifecycle in Node

- Bind admission to the authenticated ordinary synthetic bootstrap, main owner and original `dev-project` before `DevShellWorkspaceSession.open` reconciles anything. Ordinary pairing uses the same permission. Deny imported, registration, authenticated and standalone fixtures. Derive the primary checkout from launcher authority. Compare the database project path against it. Independently revalidate canonical ancestors, original directory and `.git` identities, owner, metadata, local registration, configuration and current attached HEAD before use and commit. Retain the original pins across generations. Never learn a replacement on restart.
- Separate identity from mutable contents. Bound read-only local branch and dirty inspection. Use fixed `/usr/bin/git` argument arrays where needed in Node, with optional locks disabled, fixed environment, no ambient/global config, prompts, remote protocols, hooks, helpers, filters, fsmonitor, external diff or text conversion. Reject unsafe config, linked or escaping metadata, hardlinks, symlink swaps, traversal, missing or detached refs and oversized or ambiguous input. Avoid following untrusted filenames. Do not reuse managed-checkout removal, repair or branch mutation helpers. Preserve the original review manifest and its stricter revocation rules for Development. Never refresh it after a change.
- Serialize create, archive and restore in the existing mutation queue, retaining the active-chat fence. Recheck owner, generation, cancellation, live rows and checkout after awaits and at the commit boundary. Use the existing Node database connection, transaction-scoped repositories and committed readback. One live project row even under concurrent creates or restores. Release the display name on archive. Allow historical archived rows to reference the same canonical repository. No schema migration.
- Accept only the branch-source project variant from Task 3. Match Electron's trimmed unique live name, control/format and nonempty slug checks within transport limits. For an omitted name use `current` if free, otherwise the actual allocator. Reject an explicitly empty name. Persist the observed local branch, project default base, `sourceKind: branch`, null source reference and PR, default harness as inert metadata, normal allocated port, idle state and project location. Allocate no new checkout or Git branch. Publish `workspace:created` once after commit before the matching stream `created` chunk. Never report fictitious worktree or setup progress.
- Bind `workspace:archivePreview` to the current workspace, owner, feed, generation, checkout identity, policy revision, bounded dirty fingerprint and expiry. Report accurate changed-file count and **always** `willDeleteWorktree: false`. Both archive routes consume a fresh lease and reject stale, changed or replayed previews. Preserve staged, unstaged and untracked bytes under either deletion setting. Commit the retained path, status and archive time together. Emit one `workspace:archived` before terminal completion. Keep actual progress ordered and omit deletion and script phases.
- Restore only an archived row, checking live-name and live-location conflicts and the current attached branch before clearing the timestamp and returning to idle. Emit the committed idle status and return the refreshed DTO. Electron's retained-path shortcut at `src/main/workspace/index.ts:1012–1021` precedes its project conflict check. Enforce the user's stronger single-active and detached-HEAD guarantees on **every** restore. Explicitly document and test this guard. Keep Electron untouched.
- Validate active and archived project rows before managed journal replay. Reject forged paths, contradictory IDs, multiple active rows, or project IDs appearing as managed workspace entries. Exclude project-folder rows from the worktree registry, retained records, repair, rename, filesystem rollback, PTY mapping and branch-changing updates, including after restart. Keep existing worktree entry rules. Lost replies require fresh list/detail reads. No automatic replay or synthetic recovery events.
- Validate with `node scripts/vitest-electron.mjs run src/main/tauri/devShellProjectFolder.test.ts src/main/tauri/devShellWorkspace.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellWorkspaceReview.test.ts`. Use temporary Git repositories and real disposable SQLite alongside mocks. Include A archived → B created under a different name → restore A rejected, then successful restore after B archives, same-name collision, changed branch, stale lease, failed commit and mixed-location races.

### Task 3 — Enforce location and ownership across the existing bridge

- In the Rust broker require the ordinary launch grant, current main-window event registration, live generation and exact project selector. Accept only `{ projectId: 'dev-project', location: 'project', sourceKind: 'branch', name?: string }` for the new create variant. The UI sends a name. Reject extra keys, path, branch, base, worktree name, setup, harness, source reference and mixed variants independently in Rust and Node. Keep the current worktree schema exact. Do not widen generic fixture validation or confuse imported read-only project DTOs with authority.
- Validate `workspace:list`, `workspace:get`, restore results, created chunks and event payloads consistently. Enforce location, status, archived timestamp, project, source and row identity. Project rows can never use `dev-workspace`. Expose only the existing per-ID synthetic path sentinel, including on archived rows. Keep real paths and raw Git failures private. Never expose a native handle, Node global or new command.
- Reuse the private event feed and bounded scoped streams. Bind response and event delivery to the admitted operation, window, generation and document. Retire owners and leases on navigation, cancellation, restart and shutdown. Cancel before commit leaves no change. After commit, keep the durable state, suppress retired delivery and reread on the next live feed. No double end, cross-window event, duplicate selection or replay. Preserve terminal credit, cancellation and shutdown behavior.
- Validate with `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml` and `node scripts/vitest-electron.mjs run spikes/tauri-dev-shell/src/transport.test.ts src/main/tauri/devShellSidecar.test.ts`. Cover forged mixed payloads, unknown modes, malformed project DTOs, stale stream IDs, duplicate chunks, navigation during commit and wrong-owner events. Check that the existing special-mode denials still pass.

### Task 4 — Use the real New Workspace dialog and sidebar

- Enable the existing manual location fieldset for the ordinary disposable seed project using transport discovery. Preserve Electron labels, worktree default and keyboard/pressed state. Keep the old behavior with missing discovery, in every other fixture and for registered Settings-only projects. Prevent submission while branch discovery is pending, failed, stale or detached.
- Project selection uses `project:getCurrentBranch` and the existing display name field. Reset stale PR/issue selection, filter errors and source-dependent state, switch to manual branch mode and omit worktree-only fields. Switching back restores functional branch selection, suggestions, validation and preview-only pickers. Ignore late results after project, location, request, dialog or document changes. Block double-clicks. Bind the background run and close/select callback to the committed ID and current dialog.
- Use existing sidebar actions, in-app archive/restore confirmation, archived disclosure and cache invalidation. Display the accurate keep-on-disk message, a retryable conflict and the selected branch. Canceling confirmation leaves state untouched. Test archive of the selected row, refresh after lost completion, and restoration from a reopened disclosure.
- Keep the new workspace in the existing restricted view. Do not enable a terminal, chat, Files, Changes, analytics, GitHub, scripts or any external action through ID substitution or retained pane state. Preserve Development's existing permissions and check stale tool responses on switch. Preserve other workspaces' prior permissions. Keep security checks in the broker and Node regardless of UI state.
- Validate with `node scripts/vitest-electron.mjs run src/renderer/features/sidebar/NewWorkspaceDialog*.test.tsx src/renderer/features/sidebar/Sidebar.test.tsx src/renderer/features/sidebar/WorkspaceItem.test.tsx src/renderer/stores/workspaces.test.ts src/renderer/app/AppLayout*.test.tsx`. Assert actual test IDs, enabled states and exact outgoing requests. An absence assertion against the literal “Project folder” misses the existing “Current workspace” label.

### Task 5 — Verify pure decisions with Rust Anything

- Mirror `scripts/tauri-dev-shell-github-picker-parity.mjs:20–38,257–314` and `scripts/tauri-dev-shell-ordinary-chat-parity.mjs:89–224`. Use pinned offline Rust Anything 6.1.0, cached tools and isolated temporary recordings. Bind source, adapter, toolchain, fixtures and Rust sources to checked digests. Keep the new crate and bindings out of staging, runtime resources and public IPC.
- Exercise actual TypeScript decisions in the new Node policy and existing allocator. Independently run the authoritative `WorkspaceManager` methods with controlled dependencies against the same cases, recording only normalized decisions. Check shared behavior against Electron. Record the extra retained-restore safety guard separately and compare Rust to the enforced TypeScript policy there. Do not copy the expected decisions into a second TypeScript oracle or change Electron to resolve differences.
- Cover both locations, absent/default/custom names, normalization, live and archived collisions, duplicate occupancy, attached versus detached local branch, base versus current branch, retention under either preference and eligible restore. Include hostile variants, independent expected cases and deterministic fresh and perturbed held-out cases. Normalize only nondeterministic identities and time. Require zero unexpected differences, missing results, skipped cases or accepted drift. Alter eligibility, naming, branch choice and retention independently in scratch copies. Each deliberate fault must fail for its intended cases. Restore and reproduce the original result.
- Run `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-project-folder-parity.test.ts`, `npm run tauri:dev:stage` and `node scripts/tauri-dev-shell-project-folder-parity.mjs`. This proof covers pure decisions. Use native and database tests for filesystem integrity, event order, UI and persistence. A missing offline tool leaves verification pending.

### Task 6 — Prove the packaged lifecycle and protect the comparison

**Clean comparison sequence**

1. Keep the original 17 clean and three changed observation slots. The existing JS at `R/workflow_comparison.js:296–307` treats visible location controls as unsafe. In the clean dialog verify both enabled, select Project Folder, check pressed state, real current branch and hidden worktree fields, then return to Worktree. Verify the branch flow still works. Let the existing PR/issue interaction finish and cancel. A control or JS code alone cannot grant `both`.
2. Hold the location result pending while theme and protected chat perform their existing reloads. Preserve the exact chat transcript, fresh document, counters and retirement proof. Reopen the actual dialog after chat. Establish a fresh list and absent project row, choose Project Folder, enter a fixed synthetic name and submit once. Correlate authenticated stream, committed event, selected sidebar row and fresh list/get results for the same newly issued ID. Reload and check persisted identity, location, branch, status and membership in a replacement feed.
3. Drive actual preview, confirmation, archive, archived list, restore and final idle readback for that ID. Check retained path sentinel and event ordering. Return to Development, verify original chat history and checkout integrity without another Send, and resolve only the pending location slot. Preserve the changed pair's three checks. No sidecar restart in a comparison. Exercise actual new **worktree creation** in a separate disposable run because it legitimately changes Git metadata covered by the comparison seal.
4. Extend the private native receipt and receiver within the existing bounded frame. Require the exact ordered observations and fresh, independently validated location evidence on the clean peer. Bind to challenge, child, fixture, run, owner transitions and original checkout. Verify liveness, overlap, offline policy, no restarts, original checkout and seed seals, and both teardowns before publication. Drivers must remain independent of expectations. Never expose private controls or accept a renderer flag, synthetic ID, copied payload or scalar success as proof.
5. Replace the chat-only evidence boolean with separate, one-use proof for each protected result, bound to exact immutable batches, peers and baseline identity through `compare` and `reportRows`. Permit `both` solely on verified `clean.location`. Keep `completed-reloaded` independently protected on `clean.chat`. Keep `cli-and-key`, `editable` and `managed` denied. Distinguish expectation validation from actual authorization. Apply this in candidate, normal, strict, recomputation and interrupted publication paths.
6. Reject wrong order, missing commits, stale or hidden controls, substituted IDs, fabricated successes, replay, altered expectations, unpaired batches, mismatched proofs and uncertain cleanup with exit 2. A verified missing capability or broken interaction after promotion is a regression with exit 1. Preserve historical denial fixtures and the Tauri 37 private picker corruption check. Its unpaired run must still refuse both protected matches even if native observations succeeded. Revalidate the Tauri 38 private probe and every exact instrumentation anchor.

**Separate packaged macOS arm64 proof**

Mirror the private ordinary-chat and GitHub fault builds. Use disposable copies, authenticated fixed barriers and a read-only Node probe over consistent runtime SQLite snapshots including WAL. Inspect state before disposal. Retain no profile. Inject no regular build switch, public route, generic script input or renderer-accessible crash control. Run the following cases in fresh owned sessions.

| Case | Required result |
| --- | --- |
| Create, archive and restore, each interrupted immediately before commit and again after commit before delivery | Six crash windows. One supervised restart, old state before commit or exactly one new committed state after it. Fresh list/detail, no replay, no leaked lease, terminal or duplicate event. |
| Cancel a dialog, cancel an in-flight stream, switch documents, lose an acknowledgement or exhaust restart budget | Correct commit boundary, stale owner rejected, next operation requires refresh, repeated crash closes safely. |
| Duplicate concurrent requests, create against restore, project alongside a managed worktree, mutation during synthetic chat | Single live project row, predictable conflict, no deadlock or unrelated grant. Existing chat and worktree protections survive. |
| Clean and deliberately dirty project folder, both archive preference values, staged, unstaged and untracked changes, same-path edit after preview | Exact preservation of files, index, refs, registration and repository identity across project operations. Accurate dirty count and stale lease rejection. Retest managed keep/delete separately. |
| Detached HEAD, substituted root or metadata, symlink, bad config, tampered row, registry or journal | Fail closed with no repair, deletion, impersonation, out-of-root access or refreshed authority. Existing Development proof revocation stays effective on changed inputs. |
| Missing database write, fake visible success, wrong workspace, dropped archive or restore, interrupted shutdown | No location credit. Demonstrate rejection independently of valid chat evidence and vice versa. |

Compare quiescent snapshots before and after each operation, accounting only for explicitly injected fixture changes. Check owner-scoped shutdown acknowledgements, child and PTY exits, listener/feed retirement, lock release and zero owned database, journal, session or temporary proof residue. Keep raw snapshots and logs private. Verify no probe, tooling or recording enters ordinary resources.

Run `node scripts/vitest-electron.mjs run scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts scripts/tauri-dev-shell-*-smoke.test.ts`, `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --features workflow-comparison`, `node scripts/tauri-dev-shell-project-folder-smoke.mjs`, `node scripts/tauri-dev-shell-offline-github-smoke.mjs` and `node scripts/tauri-dev-shell-ordinary-chat-smoke.mjs`. With the original catalog and baseline still active, `npm run tauri:compare` must exit **1** solely for the verified `clean.location` improvement, 14 unchanged matches and five known gaps. Investigate other drift before proceeding.

### Task 7 — Review the exact delta and reproduce the successor

- Update only the location scenario description, scope and dependencies to describe the tested Tauri workflow and narrower Electron observation. Preserve IDs and order. Document the disposable restriction, extra restore guard, terminal exclusion, archive behavior, reset and rollback. Keep Tauri 38 the approved reference pending the new decision.
- Freeze measured inputs. Run `npm run tauri:compare -- --candidate` twice in separate sessions. Require two exit-0 runs, identical sanitized JSON and Markdown, matching source, catalog and inventory digests and all 20 ordered pairs. Verify every outcome against the archive. Obtain independent technical review of the exact change and negative evidence. Only then manually propose the catalog digest and single Tauri location cell in `W/baseline.json`. Never auto-accept a candidate.
- Run the gate and walkthrough below. Repeat affected checks, both candidates and final comparisons after any measured source change. Record sanitized results, versions, input and report hashes, counts, limitations, disposal, review and exact proposed baseline hash. No raw paths, user text, workspace IDs, challenges, event bodies, database contents or credentials in shared evidence.
- Require an independent verifier to rebuild on native arm64, recheck architecture of app, sidecar and modules, reconstruct digests, challenge proof substitution, rerun Rust Anything, packaged recovery and strict comparison, and independently confirm cleanup. Then obtain separate named human decisions approving the Tauri 39 disposable security boundary and exact baseline SHA-256. Record scope, reviewer and decisions in the report and runbook. Prior approvals do not transfer.

## Execution Strategy

- **Task shape** — High complexity across Git ownership, SQLite recovery, renderer IPC, process supervision and protected comparison reporting.
- **Pattern** — Evaluator-optimizer with independent tests, technical review and independent native verification.
- **Agents** — Lead owns the reference, comparison integration, staging, gates and evidence. Independent `test-author` owns failing cases and adjacent test files. Three `coder` roles own Node, Rust and renderer respectively. A parity `coder` owns the replay tools. Separate `code-review` and `verifier` agents challenge and reproduce results.
- **Orchestration** — Prefer a team if enabled and available, otherwise parallel subagents. Agree on the authority, payload, transitions and evidence after Task 1. Tasks 2–4 can proceed in parallel on disjoint Node, native and renderer/transport files. Hand off inline Rust tests explicitly. Start Task 5 once policy interfaces stabilize. The lead owns Tasks 6–7, including comparison-only native edits after handoff, Vitest registration, documentation and baseline. Serialize desktop sessions, builds, parity, staging and any private instrumentation except for each intentional pair.
- **Rationale** — A working button can mask an unsafe recovery path or a false comparison. Test database state, checkout ownership and evidence integrity independently.

## Execution Bounds

- Budget 30 minutes or 40 tool calls per pass, whichever comes first. Checkpoint evidence, completed steps, pending checks, owned resources and the next command at each boundary.
- Stop after 10 minutes without a verified finding or two failed attempts at a required dependency. Record the concrete blocker, preserve completed evidence and leave affected gates pending.
- Reuse verified caches, monitor disk space and keep existing deadlines. Restore default staging and clean only verified owned output after all processes stop. Preserve unrelated edits, locks and sessions. Never reset a checkout, kill by process name or remove unknown paths.

## Validation Gate

Run serially from the repository root on an unlocked native Apple silicon Mac with cached offline tools and rebuilt Electron modules. Complete the original reference, one-row improvement and two reviewed candidates in order before this final gate. No authenticated fixture or live profile.

```bash
set -e
export CARGO_NET_OFFLINE=true
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
trap 'npm run tauri:dev:stage' EXIT
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
node scripts/tauri-route-inventory.mjs --check
node scripts/vitest-electron.mjs run src/main/workspace/index.test.ts src/main/tauri/devShellWorkspace*.test.ts src/main/tauri/devShellProjectFolder.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellOrdinaryChat.test.ts
node scripts/vitest-electron.mjs run spikes/tauri-dev-shell/src/transport.test.ts src/renderer/features/sidebar/*.test.tsx src/renderer/stores/workspaces.test.ts src/renderer/app/AppLayout*.test.tsx
node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts scripts/tauri-dev-shell-stage.test.ts scripts/tauri-dev-shell-workspace-smoke.test.ts scripts/tauri-dev-shell-project-folder-*.test.ts scripts/tauri-dev-shell-offline-github-smoke.test.ts scripts/tauri-dev-shell-ordinary-chat-smoke.test.ts scripts/tauri-route-inventory.test.ts scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts
cargo fmt --manifest-path "$manifest" --check
cargo test --locked --offline --manifest-path "$manifest"
cargo test --locked --offline --manifest-path "$manifest" --features workflow-comparison
cargo clippy --locked --offline --manifest-path "$manifest" --all-targets --features workflow-comparison -- -D warnings
npm run tauri:dev:stage
node scripts/tauri-dev-shell-project-folder-parity.mjs
node scripts/tauri-dev-shell-project-folder-smoke.mjs
node scripts/tauri-dev-shell-ordinary-chat-parity.mjs
node scripts/tauri-dev-shell-ordinary-chat-smoke.mjs
node scripts/tauri-dev-shell-github-picker-parity.mjs
node scripts/tauri-dev-shell-offline-github-smoke.mjs
node scripts/tauri-dev-shell-analytics-parity.mjs
npm run tauri:dev:git-workbench:parity
npm run tauri:dev:smoke
npm run tauri:dev:workspace:smoke
npm run tauri:dev:project:smoke
npm run tauri:dev:settings:smoke
npm run tauri:dev:settings:behavior:smoke
npm run tauri:dev:diff:smoke
npm run tauri:dev:git-workbench:smoke
npm run tauri:dev:git-staging:smoke
npm run tauri:dev:stage
npm run tauri:compare
npm run tauri:compare -- --with-rust
node scripts/tauri-route-inventory.mjs --check
bash ci/harness-gates.sh
git diff --check
shasum -a 256 scripts/tauri-workflow/baseline*.json spikes/tauri-dev-shell/src-tauri/capabilities/main.json spikes/tauri-dev-shell/src-tauri/tauri.conf.json
test ! -e src-tauri
```

Require both comparisons to exit 0 with live peer overlap, offline execution, zero restarts, 15 matches, five known gaps, zero regressions or failures and verified cleanup. Strict comparison retains its existing Git proof. Verify all protected hashes, including capability SHA-256 `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` and configuration SHA-256 `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b`. Preserve the three original main-window permissions for invoke, stream start and stream cancel.

**Ordinary walkthrough.** Launch unflagged `npm run tauri:dev`. Check Development and open New Workspace. Switch both ways, cancel, reopen, choose Current workspace, verify the attached branch and create. Check selection, reload, duplicate refusal and restricted tools. Cancel an archive, confirm a second attempt, reopen Archived workspaces and restore. Check the preserved branch and one active row. Return to Development and use chat, Files, Changes, Usage, Metrics, GitHub sample pickers and terminal. Quit and confirm no residue. In a fresh session verify the prior row is gone and create a branch worktree. Record observed and skipped steps. Obtain a human walkthrough if automation cannot reach the ordinary window.

**Rollback.** Stop owned sessions and discard only their disposable state. Restore the Tauri 38 implementation, comparison proof checks, catalog and archived baseline together. Restage, verify the route inventory, worktree-only ordinary behavior and protected chat, then reproduce 14 matches and six gaps. No profile repair or schema migration.

## Acceptance Criteria

- [ ] Ordinary New Workspace supports both locations. The project folder uses the checked-out branch with correct naming, metadata and a single active owner. Worktree creation and all special modes retain their existing behavior.
- [ ] Create, preview, archive, restore, cancellation, concurrency, stale replies, reload and the six crash windows pass in disposable SQLite and a packaged macOS arm64 WebView. No deletion, checkout mutation, extra terminal rights, replay or residue.
- [ ] Detached HEAD, links, forged ownership, tampered recovery state and conflicting restores fail safely. Development retains its existing tools and offline chat. No extended permissions, Electron changes, shared contract edits, live access or root production directory.
- [ ] Rust Anything matches the actual TypeScript decisions, detects deliberate faults and stays outside runtime resources. The explicit restore guard is independently tested.
- [ ] Only verified `clean.location` gains `both`. All other protected restrictions remain effective. Two matching candidates and both final modes prove 15 matches, five gaps and zero regressions.
- [ ] All blocking checks, ordinary walkthrough, technical review and independent native reproduction pass. Record `/verify` evidence and cleanup in the implementation report.
- [ ] A named human separately approves the disposable security boundary and the proposed baseline digest. **Production Tauri remains NO-GO.**
