# Plan — Tauri 37 Offline GitHub Status and PR/Issue Picker Parity

## Ticket / Feature

In ordinary `npm run tauri:dev` on Apple silicon, show that GitHub is disconnected and let users browse clearly labeled synthetic pull requests and issues in the existing New Workspace dialog. **Production Tauri remains NO-GO.**

This development-shell phase follows [migration Task 6](tauri-migration-plan.md#task-6--generate-bounded-child-plans-and-keep-dual-runtime-gates-green), the [route backlog](../docs/tauri-route-parity.md) and the [comparison runbook](../docs/tauri-workflow-comparison.md). Electron stays the live application. Do not execute roadmap Tasks 7–11.

### Scope and evidence

- [Tauri 07](../reports/tauri-07-closure.md) confines authenticated reads and ephemeral credentials to a separate opt-in session. [Tauri 24](../reports/tauri-24-main-integration-and-parity-implementation-report.md) added recommendations and exact remote lookup with mocked picker coverage. Preserve those paths. Use mocks only for their regression tests.
- [Tauri 34](../reports/tauri-34-automated-electron-versus-tauri-workflow-comparison-and-regression-reporting-implementation-report.md) established the paired, offline 20-row comparison. Reuse the [Tauri 35](../reports/tauri-35-files-and-git-changes-parity-implementation-report.md#human-security-review-and-baseline-approval) launcher grant and [Tauri 36](../reports/tauri-36-offline-usage-and-workspace-metrics-parity-implementation-report.md#human-security-review-and-baseline-approval) verified delivery pattern and approved baseline. No approval transfers to this phase.
- Ordinary access requires the existing launcher-owned disposable review session and initial synthetic Development checkout. No new launch flag, comparison-only grant, public channel, native capability, dependency in the app, persistent data or schema change. Keep all explicit fixtures, imported and verified repositories, registration and sign-in sessions isolated.
- No live profiles or repositories, network or provider calls, credentials, CLI detection, account management, mutations, external links, browser actions, Jira, PR details, activity or review actions. Keep project-folder execution, PR/issue creation of workspaces, seeded prompts and chat execution unavailable. Preserve the existing synthetic branch worktree flow. No production root `src-tauri`, signing, packaging policy or release change.

| Observation | Approved Tauri 36 | Electron and target Tauri 37 | Required Tauri evidence |
| --- | --- | --- | --- |
| `clean.github` | reads-denied | disconnected | Settled no-account status for Development, no linked PR, sign-in or futile retry |
| `clean.prs` | absent | offered | Enabled tab opens the read-only sample list. Filtering, exact hit and miss resolve locally |
| `clean.issues` | absent | offered | Enabled tab opens distinct sample issues. Filtering works, PRs are excluded and Cancel closes the dialog |

Keep all 20 Electron observations, the other 17 Tauri outcomes, row order and comparison schema unchanged. Target **13 matches, 7 known gaps and zero regressions**. Electron checks availability of the two choices. Additional Tauri evidence must demonstrate their behavior. The comparison makes no claim of live GitHub parity.

## Affected Files

Line numbers refer to the planning worktree. Paths below use `S` for `spikes/tauri-dev-shell`, `B` for `S/src-tauri/src`, `M` for `src/main/tauri`, `R` for `src/renderer`, `F` for `R/features` and `W` for `scripts/tauri-workflow`.

### Read before implementing

- Root `AGENTS.md`, `.claude/rules/{security,architecture,conventions}.md` (rules location in this checkout), `S/AGENTS.md:186–205,271–278,291–309,339–353`, `src/main/integrations/github/AGENTS.md`, `R/app/AGENTS.md` and `F/{sidebar,chat,github}/AGENTS.md`. Require named review of IPC, integration isolation, launcher ownership, supervision and native packaging.
- `src/shared/ipc.ts:431–433,671–675`, `src/shared/github.ts:57–75`, `src/main/ipc/register.ts:1096–1118,4541–4555,4634–4649,5052–5082`, `src/preload/index.ts:41–88,210–213`, `R/ipc/index.ts:56–66` and `R/ipc/transport.ts:47–60`. Preserve the frozen invoke and typed error contracts. Never call the Electron account resolver from this path.
- `src/main/integrations/github/client.ts:715–729,786–801` and `client.test.ts:14–25,414–429,518–539` for list projections. `M/devShellGithub.ts:722–809` and `devShellGithub.test.ts:423–548` for the distinct authenticated route set.
- `scripts/tauri-dev-shell.mjs:686,2781–2804,3026–3028`, `W/tauri.mjs:226–318,485–513`, `M/devShellWorkspaceReview.ts:207–289`, `M/devShellAnalytics.ts:109–164`, `B/workspace_review.rs:18–35,290–354` for the pre-existing grant, verified checkout and delivery. `scripts/tauri-dev-shell-stage.mjs:604–699` for the shipped sidecar boundary.
- `F/github/useWorkspacePr.ts:20–41` and `useWorkspacePr.test.tsx:84–141`, `F/sidebar/WorkspaceItem.tsx:243`, `F/diff/DiffPanel.tsx:45`, `F/chat/Composer.tsx:1646–1673`. Multiple consumers share the PR query. The composer can separately request issues.
- `W/electron.mjs:476–479,507–542`, `W/observations.mjs:16–28,100–192`, `W/tauri.mjs:54–70`, `W/report.mjs:61–68`, `scripts/tauri-workflow-compare.mjs:191–252,366–396,470–500`. Preserve the independent Electron driver, evidence validation, count checks and separate baseline digest.
- `scripts/tauri-dev-shell-analytics-parity.mjs:20–85,215–338` and `S/analytics-rs/` for the pinned, standalone Rust Anything replay and controls.

### Modify

- `M/devShellSidecar.ts:121–137,610–618,1016–1024,1466–1474,1522–1578,1694–1726,1898–1907` and `devShellSidecar.test.ts:426–526` for session construction, dispatch, teardown and isolation.
- `B/lib.rs:1–12`, `B/broker.rs:47–53,72–108,148–194,698–716,1169–1187,4367–4444`, `B/supervisor.rs:446–455,894–1059,1949,2693,3032–3037,3144,3948–4092,5219–5350` for dedicated review-session requests, bounded replies, lifecycle and tests.
- `S/src/transport.ts:55–59,725–813,936–938,1187–1198,1285–1325,1381–1384` and `transport.test.ts:852–905,1569–1585,2655–2792,2861–2965` for discovery, exact request snapshots and stale responses.
- `F/sidebar/NewWorkspaceDialog.tsx:95–111,145–149,212–217,306–348,459–546,607–614,754–810,846–898,924–963,1049–1212` and `NewWorkspaceDialog.test.tsx:252–350,978–1002`. `R/app/AppLayout.tsx:332–354,1042–1044`, `AppLayout.nav.test.tsx:284–669`, `F/chat/ChatPanel.tsx:1638–1660` and `ChatPanel.test.tsx:799–804` for error presentation and retry. Keep the shared query's Electron behavior intact.
- `scripts/tauri-route-inventory.mjs:24–25,100–154`, `scripts/tauri-route-inventory.test.ts:55–76` and generated `reports/tauri-route-inventory.md:23`. `B/workflow_comparison.js:1–78,238–288,472–490`, `B/workflow_comparison.rs:212–274,278–334,449–458`, `W/tauri.test.ts:98–219`, `W/observations.test.ts:7–53,132–172` for visible outcomes and regression controls.
- Only in Task 7, update `W/scenarios.mjs` entries for github, prs and issues, then propose changes to `W/baseline.json` after independent review. Update `S/AGENTS.md`, `S/README.md:302–313,388–411`, `F/sidebar/AGENTS.md:18–20,38–43`, `docs/tauri-route-parity.md:10–15,77–83` and `docs/tauri-workflow-comparison.md:32–62`.

### Create

- `M/devShellOfflineGithub.ts` and `M/devShellOfflineGithub.test.ts` for immutable synthetic data, validated requests and Node session ownership.
- `B/offline_github.rs` and `B/offline_github_projection.rs` for admission, reply validation and pure deterministic checks. Keep Rust unit tests beside the implementation.
- `F/sidebar/githubPicker.ts` and `githubPicker.test.ts` for the actual dialog's extracted pure filtering and exact-match decisions.
- `S/github-picker-rs/`, `scripts/tauri-dev-shell-github-picker-parity.mjs` and its `.test.ts` for offline replay. `scripts/tauri-dev-shell-offline-github-smoke.mjs` and its `.test.ts` for isolated packaged probes outside paired comparisons.
- `W/baseline-tauri-36.json` as a byte-identical archive and `reports/tauri-37-offline-github-status-and-pr-issue-picker-parity-implementation-report.md` for sanitized evidence and the approval decision.

## Ordered Tasks

### Task 1 — Authenticate the starting point and write failing tests

Use the Tauri 36 [resumed verification](../reports/tauri-36-offline-usage-and-workspace-metrics-parity-implementation-report.md#resumed-diff-verification-on-december-18-2026) and final approval. Record HEAD, worktree source digest including untracked code, protected file hashes, free disk space and existing sessions before edits. Recompute the ordered catalog from `JSON.stringify(scenarios)` and source from the comparison runner's actual file set. A commit alone cannot identify this worktree.

| Approved input | SHA-256 |
| --- | --- |
| Source before archival | `ef71846e9afef9be7fea4064ee12beefeba6c8123f9aa3cb424fb3edf3ed6ac5` |
| Active baseline | `51fb81eed28c1aa69819ae7299a5cfda5105682b470f2c90fa15d7a5713ca5c6` |
| Catalog | `247e76721bcd896971169546eabea7c377d45f07e5b53b08e01fbfe6757700b2` |
| Inventory | `ebb059fe10cf235402ed7380b15e6139235c1b50452451661be6ad9206283db5` |
| Independent strict report | `7feb0ed6d7a8caf20c447a7a79604630c9d1f315bd30ebf62d012202e30aa8b1` |

- Validate with `node scripts/tauri-route-inventory.mjs --check`, `shasum -a 256 scripts/tauri-workflow/baseline*.json reports/tauri-route-inventory.md`, `npm run tauri:dev:stage` and `npm run tauri:compare` before archival. Require 10 matches, 10 known gaps, zero regressions, successful cleanup and the three original outcomes. Explain any drift before proceeding. Preserve existing edits, archived Tauri 34–35 expectations and protected hashes. Copy the active bytes once to the new archive. The archive changes the subsequent source digest.
- Agree on exact private payloads, fixture cases and public outcomes. Independently author failing tests first for the three reads, old driver classifications, stale response handling, disabled creation, and invalid evidence. Keep a reference independent of generated reports and the proposed baseline. Record expected behavioral failures and retain existing positive and negative coverage.
- Validate with `node scripts/vitest-electron.mjs run src/main/tauri/devShellSidecar.test.ts spikes/tauri-dev-shell/src/transport.test.ts src/renderer/features/sidebar/NewWorkspaceDialog.test.tsx scripts/tauri-workflow/tauri.test.ts`. Verify the new cases fail for the intended reason.

### Task 2 — Provide exactly three offline reads in the supervised Node sidecar

Mirror `devShellAnalytics.ts:109–164` and `devShellWorkspaceReview.ts:235–255`. Construct the offline handler only from the verified ordinary review session. Preserve the 16-field bootstrap and all existing exclusivity rules. Never construct an authenticated client, resolve an origin, consult account storage, run gh or initialize networking here.

| Existing public route | Exact public payload | Bounded response |
| --- | --- | --- |
| `github:getWorkspacePr` | `{workspaceId: "dev-workspace"}` | Fixed private disconnected outcome translated after verification to `AppError('integration', 'no GitHub account connected')` |
| `github:listPrs` | `{projectId: "dev-project"}` | Fixed ordered `PrListItem[]` |
| `github:listIssues` | `{projectId: "dev-project"}` | Fixed ordered `IssueListItem[]`, excluding PR entries |

- Seed small immutable lists with at least two distinct open rows each, overlapping numeric prefixes, one missing author, stable timestamps and inert HTTPS URLs on a reserved `.invalid` host. Include a PR-shaped issue in the source to exercise exclusion. Use deterministic literal text, no HTML, remote avatars or navigable links. Project fresh DTOs on demand and verify exact keys, order, unique positive signed 32-bit numbers and expected content. No renderer-provided filters, coordinates, paths, numbers, cursors or endpoints cross IPC.
- Dispatch the three routes before the generic GitHub handler for ordinary review sessions. Require the main owner and authenticated private request with current feed, generation and ticket. Reject mixed grants, extra fields, stale or forged requests, invalid checkout or workspace identity and unwrapped calls. Use the existing verified workspace checks before work and at delivery. Keep separate latest requests for status, PRs and issues, independent of Files, Changes and Metrics. Retire on teardown without replay. No data writes, even on failure.
- Test simulated malformed and competing requests, reentry after closure, tampering, other profiles and the authenticated fixture with mocked clients. Assert zero secret, process and network calls from offline handlers. Keep invalid request, transport failure and disconnected outcomes distinguishable.
- Validate with `node scripts/vitest-electron.mjs run src/main/tauri/devShellOfflineGithub.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellGithub.test.ts src/main/tauri/devShellWorkspaceReview.test.ts`.

### Task 3 — Bind the broker and transport to the ordinary session

- Follow `broker.rs:148–194` and the supervisor's analytics tickets. Intercept only these three commands in a positively admitted ordinary session. Keep `__harness:fixtureGithubReadsEnabled` false and `disposableGithubReads` unset here. Preserve the existing authenticated branch and its seven commands. No offline fallback from an authentication or discovery failure. Deny ordinary requests for PR detail, activity, recommendations and remote number lookup even below the renderer.
- Validate exact public inputs before issuing private tickets. Bind them to the main WebView's registered event feed, pinned grant, session, operation and sidecar generation. Preserve lock order, bounded concurrency, deadlines and existing frame limits. Consume each response once. Validate the complete response against the expected type and fixture projection, including string bounds, exact inert URLs and order. Drop duplicate, stale, malformed, cross-operation and late data. Only the validated disconnected marker can produce the typed no-account error. Do not accept arbitrary sidecar error text as evidence.
- In `transport.ts:1285–1325`, snapshot exact own data fields before any await, reject accessor or prototype tricks, wait for authenticated discovery, and check activity and ownership again before delivering. Never widen the general allowlist. Handle concurrent status consumers without stale results or accidental invalidation of other operations. Retire pending work on disposal, feed replacement, navigation, timeout, crash and shutdown. One supervised restart permits a fresh request. Do not replay the interrupted request.
- Test direct invocation under missing, forged, mixed and unrelated grants, a second window, expired feed, duplicate delivery, wrong operation, mutated inputs and oversized or injected replies. Preserve the existing imported, explicit fixture, registered project and credential boundaries.
- Validate with `node scripts/vitest-electron.mjs run spikes/tauri-dev-shell/src/transport.test.ts scripts/tauri-dev-shell.test.ts` and `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml`.

### Task 4 — Reuse the real status banner and New Workspace dialog

- Follow `AppLayout.tsx:337,354,1042–1044` and `ChatPanel.tsx:1638–1660`. Keep the shared workspace PR query. Show the verified no-account result in the existing banner, distinguish unavailable or transient failures, and hide Retry only for the settled offline state. Preserve Electron retries, sidebar and diff behavior. Test stale PR data, reselect and reload. Keep the composer disabled and its issue insertion flow unavailable.
- In `NewWorkspaceDialog.tsx:212–217,329–348,459–546`, distinguish ordinary preview using the existing positive `disposableWorkspaceReview` discovery and initial project, independently of authenticated preview. Reuse the tab strip, list views, filter and Cancel. Label synthetic examples as offline and read-only. Bypass account discovery, token/CLI forms and connection actions. Load the complete local list per tab. Do not invoke `github:listWorkspacePrs` or `github:findOpenPr` here. Preserve authenticated recommendations, remote exact search, Electron creation and Settings-only project restrictions.
- Extract the running dialog's pure decisions from lines 145–149, 329–348 and 854–872 without changing semantics. Match trimmed case-insensitive substrings over title, number and PR author. Only a positive safe integer with optional leading # selects an exact PR match. An offline exact miss must end with an empty state and no pending lookup. Preserve issue substring behavior and stable order. Selection here means resolving the matching preview. Keep row buttons disabled and prevent submitting, double-clicking or pressing Enter from creating workspaces, opening links, filling a prompt or changing a branch. Retain Node-side branch-only enforcement against crafted requests.
- Key list, loading and error state by session, project, tab and request generation, including issues. Clear stale content on switch. Invalidate effects and timers on tab change, Cancel, Escape, unmount, project switch and reload. Ignore stale successes and failures. No public cancellation route is needed for bounded invokes. Show a distinct empty state and a sanitized recoverable read failure. Verify fresh retry or reopen, filter reset and successful branch creation in an isolated test.
- Validate with `node scripts/vitest-electron.mjs run src/renderer/features/sidebar/githubPicker.test.ts src/renderer/features/sidebar/NewWorkspaceDialog.test.tsx src/renderer/features/github/useWorkspacePr.test.tsx src/renderer/features/chat/ChatPanel.test.tsx src/renderer/app/AppLayout.nav.test.tsx src/main/tauri/devShellWorkspace.test.ts`.

### Task 5 — Check pure behavior with Rust Anything

- Mirror `scripts/tauri-dev-shell-analytics-parity.mjs:215–338` with cached Rust Anything 6.1.0, staged arm64 Node 22.12.0, locked offline Cargo, private scratch space and bounded processes. Import the exact Rust projection checks used by the broker. Keep Rust counterparts of renderer-only filtering and exact selection in the verification crate. Avoid a second runtime search implementation.
- Record the actual Task 4 TypeScript helpers and actual `GithubClient.listPrs/listIssues` using a fake Octokit request adapter that rejects unexpected calls. Use identical synthetic inputs and compare serialized DTOs, ordered results and exact hit/miss decisions. Test optional fields, PR exclusion, case, whitespace, author, leading zeros, numeric prefixes, punctuation, empty lists, absent authors and invalid or oversized numbers. Verify the extraction independently through the real dialog and client tests. Keep malformed-input rejection tests separate from valid-input parity.
- Pin tool, source, fixture, recording, metadata and bridge digests after review. Require full diff and held-out gate with seed 37, nonempty fresh and perturbed cases, no missing, dropped, unmatched or known differences. In scratch copies deliberately remove author matching, substitute prefix for exact and retain a PR in issues. Each corruption must fail, then rerun clean. Never ship the verifier, recordings, fault controls or native addon. Preserve the Tauri 32, 33 and 36 proofs. Rust Anything cannot verify WebView interaction, credential isolation or cleanup.
- Validate with `node scripts/vitest-electron.mjs run src/main/integrations/github/client.test.ts scripts/tauri-dev-shell-github-picker-parity.test.ts`, `npm run tauri:dev:stage` and `node scripts/tauri-dev-shell-github-picker-parity.mjs`.

### Task 6 — Prove three improvements against the unchanged Tauri 36 catalog

1. Split the seven GitHub entries in `scripts/tauri-route-inventory.mjs:24–25` into three shared with ordinary synthetic mode and four opt-in only. Count each once. Run `node scripts/tauri-route-inventory.mjs --write` and `node scripts/tauri-route-inventory.mjs --check`. Keep 64/214 restricted commands, 7/24 events, 6/11 streams and 172 unavailable routes. Inventory scope alone grants nothing.
2. Update the fixed debug-only `workflow_comparison.js` probes. The current driver treats visible tabs as unsafe and requires a branch form that disappears on tab switch. Check that form before leaving Branch, then follow scoped, visible active-tab and list state across polls. Use idempotent actions and the existing hidden-window focus handling. Require the exact disconnected banner, no linked PR and no conflicting error. Click both enabled choices, verify expected disabled fixture rows and ordering, exercise filter, match, miss and reset, then Cancel and verify closure before Usage. Preserve the chat check after reload. Keep the Electron driver unchanged.
3. Preserve existing outcomes and exit semantics. Check historical denials, hidden or disabled tabs, wrong scope, stale/missing rows, error disguised as empty, endless loading, forged banner, filter that does nothing and unexpected enabled actions. Never click an unsafe control. Require exit 1 for definite regression and 2 for unsafe or incomplete evidence. Reject unverified results even when candidate collection itself succeeds.
4. Separately run the new offline smoke on a disposable packaged arm64 WebView with the ordinary review grant. The base smoke excludes this grant. Reuse the comparison launch and teardown patterns with private verification-only builds for delay, read error, cancellation, stale delivery, renderer reload and one crash in flight. Prove fresh reads after one supervised restart and no replay. Inject at least one broken picker in a private package and verify the affected comparison row fails. No arbitrary scripts, persistent fault switches or extra product grants. Normal pairs must observe zero restarts. Confirm unchanged checkout, index and source profile, bounded shutdown and zero owned residue for success and failure.
5. Run `npm run tauri:compare` with the original Tauri 36 catalog and active baseline. Require exit **1** solely for three candidate improvements, 10 unchanged matches and 7 known gaps. Check every ID and both values. Require offline execution, overlapping live peers, stable source and full cleanup. Investigate any other outcome before modifying expectations.

Validate with `node scripts/vitest-electron.mjs run scripts/tauri-route-inventory.test.ts scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts scripts/tauri-dev-shell-offline-github-smoke.test.ts`, `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --features workflow-comparison` and `node scripts/tauri-dev-shell-offline-github-smoke.mjs`.

### Task 7 — Review the successor and verify independently

- Only after the original delta passes, update those three scenario descriptions, scopes from fixture to default and guidance. Keep route references and ordering intact. Run `npm run tauri:compare -- --candidate` twice sequentially on unchanged inputs. Require exit 0, two distinct fresh runs with identical candidate JSON, complete observations, matching provenance and clean teardown. Have an independent reviewer compare both with the archived reference and native delta.
- After technical mapping review, manually propose only the new catalog digest and three Tauri cells in `baseline.json`. No automatic acceptance. Verify all unchanged cells. Run both comparison modes against that proposal. Repeat affected evidence and both candidates after any measured source change. Keep the active proposal explicitly pending until named approval.
- Complete the gate below. A fresh verifier independently rebuilds, reruns the packaged picker and recovery tests, strict comparison and separate parity proof, checks the controls, fingerprints and cleanup, and records disagreements. Resolve any finding and rerun affected checks. Update the runbook, route backlog, nearest agreements and implementation report with results, actual limits and review status.
- Require separate named human approval of both the disposable security boundary and the exact successor baseline digest after verification. A walkthrough, an automated pass or an earlier approval is insufficient. Until then keep closure pending and Tauri 36 as the last approved reference. **Production Tauri remains NO-GO.**

## Execution Strategy

- **Task shape** — High complexity across IPC, integration isolation, native supervision, shared renderer and regression evidence.
- **Pattern** — Evaluator-optimizer with independent tests, review and verification. Agree on interfaces and failing tests before parallel implementation.
- **Agents and ownership** — Lead owns Tasks 1, 6 and 7, inventory, comparison drivers, evidence, documentation and baseline. Independent `test-author` owns test files and adversarial cases. Hand off inline Rust tests before editing the same modules. Node `coder` owns Task 2. Native `coder` owns Task 3 Rust files. Renderer `coder` owns transport and Task 4. Parity `coder` owns Task 5 tooling after the pure interfaces settle. Separate `code-review` and `verifier` agents check the implementation and reproduce native evidence.
- **Orchestration** — Prefer a team when enabled and available, otherwise parallel subagents. Parallelize only disjoint file ownership. Serialize staging, native builds, desktop runs, parity and comparison jobs apart from each intentional pair. Freeze measured sources during collection.
- **Rationale** — The same route names serve two security contexts. Independent tests and review must catch a credential fallback or a permissive comparison driver even if the visible result looks right.

## Execution Bounds

- Budget 30 minutes or 40 tool calls per pass, whichever comes first. Checkpoint completed checks, owners, pending evidence and the next runnable command.
- Stop after 10 minutes without a verified finding or two failed attempts at the same required dependency. Record blockers. Do not weaken checks, change pins to hide drift or extend deadlines to obtain a pass.
- Preserve the existing comparison timeouts and process limits. Bound all fixtures, messages, waits, retries and scratch builds. Reuse verified caches. Never kill unknown processes, delete uncertain directories or reset prior work.

## Validation Gate

Run serially from the repository root on native macOS arm64 with an unlocked desktop, cached dependencies, Electron-native bindings and the pinned tools. Use only disposable profiles. Do not run the authenticated GitHub smoke. Complete the pre-edit reference, original delta, two candidates and technical review before the successor checks.

```bash
set -e
export CARGO_NET_OFFLINE=true
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
trap 'npm run tauri:dev:stage' EXIT
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
node scripts/tauri-route-inventory.mjs --check
node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts scripts/tauri-dev-shell-stage.test.ts scripts/tauri-dev-shell-github-smoke.test.ts scripts/tauri-dev-shell-offline-github-smoke.test.ts scripts/tauri-dev-shell-github-picker-parity.test.ts scripts/tauri-route-inventory.test.ts scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts
node scripts/vitest-electron.mjs run src/main/integrations/github/client.test.ts src/main/ipc/register.githubPr.test.ts src/main/tauri/devShellGithub.test.ts src/main/tauri/devShellOfflineGithub.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellWorkspace.test.ts src/main/tauri/devShellWorkspaceReview.test.ts spikes/tauri-dev-shell/src/transport.test.ts
node scripts/vitest-electron.mjs run src/renderer/app/AppLayout.nav.test.tsx src/renderer/features/sidebar/githubPicker.test.ts src/renderer/features/sidebar/NewWorkspaceDialog.test.tsx src/renderer/features/github/useWorkspacePr.test.tsx src/renderer/features/chat/ChatPanel.test.tsx
cargo fmt --manifest-path "$manifest" --check
cargo test --locked --offline --manifest-path "$manifest"
cargo test --locked --offline --manifest-path "$manifest" --features workflow-comparison
cargo clippy --locked --offline --manifest-path "$manifest" --all-targets --features workflow-comparison -- -D warnings
npm run tauri:dev:stage
node scripts/tauri-dev-shell-github-picker-parity.mjs
node scripts/tauri-dev-shell-analytics-parity.mjs
npm run tauri:dev:git-workbench:parity
node scripts/tauri-dev-shell-offline-github-smoke.mjs
npm run tauri:dev:smoke
npm run tauri:dev:workspace:smoke
npm run tauri:dev:settings:smoke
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

**Native evidence.** Confirm both comparisons exit 0 with 13 unchanged matches, 7 known gaps, no failures and clean teardown. Check the actual strict Tauri 33 proof and separate Tauri 32 and 36 pins as well as Tauri 37. Verify the app, staged Node and native modules are arm64. Check unchanged shared contracts, preload, Electron handlers, migrations, authenticated references and archived baselines. Keep capability SHA-256 `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` and config SHA-256 `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b`. Inspect ordinary resources for leaked test tooling. Check owner-scoped cleanup of children, listeners, leases, scratch builds, databases and temporary roots. Record only sanitized counts, verdicts and digests. Exclude raw frames, rows, identifiers, repository coordinates, PR numbers, URLs, usernames, paths, environment, screenshots containing data and credential derivatives.

**Ordinary walkthrough.** Run `npm run tauri:dev` without flags. Select Development, confirm the disconnected state, open New Workspace and inspect the branch form. Open PRs, search by author and exact number, try a miss, then switch to Issues. Confirm filter reset, distinct sample rows, issue search, empty state and disabled creation. Cancel, reopen and switch back to Branch. Verify branch creation remains available. Reload, recheck the banner and picker, and exit. Check Files, Changes, Usage and Metrics still work. Record direct observations and any skipped steps. If automation cannot reach the Vite window, obtain a human walkthrough separately from approval. A packaged pass cannot substitute for this check.

**Rollback.** Stop only owned sessions. Remove this phase's changes, restore the reviewed Tauri 36 implementation, catalog and archived expectations together, regenerate the inventory and restage ordinary resources. Reproduce 10 matches and 10 known gaps, the original reads denial and absent tabs. No database repair, credential action or production change is required.

## Acceptance Criteria

- [ ] Ordinary Development shows the verified disconnected state and two usable, clearly synthetic, read-only pickers. Filtering, exact PR hits and misses, empty/error states, retry, cancellation and branch-only creation pass.
- [ ] Only the three scoped commands gain ordinary behavior. No live data, credentials, network, account or browser actions, seeded creation, leaked permissions or changes to Electron, explicit fixtures or frozen contracts. Inventory counts remain unchanged.
- [ ] Independent tests and packaged arm64 checks cover invalid inputs, stale delivery, reload, crash recovery, no replay, shutdown and zero owned residue. The ordinary walkthrough is confirmed.
- [ ] Rust Anything agrees with the authoritative TypeScript on pure behavior. All negative controls fail as expected and prior pins remain intact.
- [ ] Exactly three candidate improvements against Tauri 36, two identical candidate collections, independent mapping review and a three-cell successor plus catalog digest. Both modes confirm 13 matches, 7 known gaps and zero regressions.
- [ ] All blocking gates and `/verify` pass. Independent technical review and fresh native verification are documented with their limits.
- [ ] A named human separately approves the disposable boundary and exact comparison baseline. **Production Tauri remains NO-GO.**
