# Plan — Tauri 36 Offline Usage and Workspace Metrics Parity

## Ticket / Feature

Enable the two read-only analytics overviews in ordinary `npm run tauri:dev` on Apple silicon, through the existing `observability:dashboard` command, using only disposable synthetic evidence. **Production Tauri remains NO-GO.**

This is a development-shell child of [migration Task 6](tauri-migration-plan.md#task-6--generate-bounded-child-plans-and-keep-dual-runtime-gates-green). Follow the [route backlog](../docs/tauri-route-parity.md), [comparison runbook](../docs/tauri-workflow-comparison.md) and [Tauri 35 approval](../reports/tauri-35-files-and-git-changes-parity-implementation-report.md#human-security-review-and-baseline-approval). Preserve Electron as the live application. No production roadmap tasks, root `src-tauri`, release, profile migration or new native permissions.

### Expected change

| Existing observation | Electron | Approved Tauri 35 | Proposed Tauri 36 | Required visible evidence |
| --- | --- | --- | --- | --- |
| `clean.usage` | loaded | capability-error | loaded | Global monthly overview, scoped totals, coverage and previous-period table |
| `clean.metrics` | loaded | capability-error | loaded | Development overview, workspace-only totals, rolling range and no previous-period controls or results |

Keep the same 17 clean and three changed observations. The target is **10 matches and 10 known gaps**, up from 8 and 12. These are workflow checks, not a percentage of all application features. Keep every Electron observation and the other 18 Tauri outcomes unchanged, including the four Files and Changes improvements. The historical comparison measures whether each overview loads. Verify numerical parity separately with identical synthetic facts, ranges and health inputs on both implementations.

### Decisions and exclusions

- Restrict this route to the ordinary native arm64 launcher grant for the initial synthetic project and workspace, including the existing offline comparison. Reuse its positive discovery and ownership checks. A mode name, caller ID, environment switch or database row alone grants nothing. No opt-in flag, alternate comparison-only implementation, new event or stream.
- The ordinary seed creates only projects and workspaces while declaring schema version 28. Opening that copy does not reconstruct the missing analytics tables. Use a separate, small, Node-owned `:memory:` SQLite database initialized with the existing migrations and fixed facts. Keep actual workspace authorization in the ordinary session. No schema change, production data access, extra persistent DB, raw SQL from clients, telemetry initialization or new dependency.
- Keep detailed panels, project scope, traces, summaries, clearing, exports, Usage Coach, provider calls, live pricing, credentials, network, real usage collection and mutations unavailable. Preserve every other fixture and imported/verified mode. No change to existing Git or file grants, Electron IPC behavior, preload, shared contracts, migrations, CSP, sandbox, isolation, signing or updater configuration.
- Tauri 35 approved the baseline and disposable read boundary. The unbundled development-window walkthrough is still unconfirmed. Carry it as an explicit check below. Never infer approval for Tauri 36, a completed Vite walkthrough or production readiness from that decision.

## Affected Files

Line numbers refer to the working tree at planning time. Below, `S` means `spikes/tauri-dev-shell`, `B` means `S/src-tauri/src`, `M` means `src/main/tauri`, `U` means `src/renderer/features/usage` and `W` means `scripts/tauri-workflow`.

### Read before implementing

- Root `AGENTS.md`, `.claude/rules/{security,architecture,conventions}.md` (actual rule location), `S/AGENTS.md:8–21,286–330`, `src/main/observability/AGENTS.md` and `src/renderer/app/AGENTS.md:18–38`. Apply the named security review requirement to IPC, process lifecycle, database, checkout ownership and packaging.
- `src/shared/ipc.ts:1040–1048`, `src/shared/observability.ts:165–181,304–341,382–411`, `src/main/ipc/register.ts:296–398,467–498,2969–2981`, `src/preload/index.ts:75–88,210–213` and `src/renderer/ipc/index.ts:56–66`. The typed method already exists. Use the renderer facade. No public bridge addition.
- `src/main/db/{openAtPath.ts:55–76,migrations/index.ts:114–137}`, `src/main/db/repos/observabilityAnalytics.ts:225–315,354–362,494–532,635–927,929–1072,1387–1422`, `src/main/observability/catalog.ts`, `src/main/db/repos/observabilityAnalytics.test.ts:73–318,390–486,604–658` and `src/main/ipc/register.observability.test.ts:352–419`. Read the actual coverage and period rules, nullable fields, cost units, join predicates and fallback health behavior. Keep these references independent.
- `scripts/tauri-dev-shell.mjs:947–990,1261–1392,2781–2804,3026–3028`, `W/tauri.mjs:226–318,485–513`, `M/devShellChatSeed.ts:91–143` (transaction pattern only), `M/devShellWorkspace.ts:651–690`, `M/devShellWorkspaceReview.ts:104–149,207–289`, `B/workspace_review.rs:18–35,290–354,450–515`, `B/protocol.rs:8–14` and `scripts/tauri-dev-shell-stage.mjs:320–348,604–699`. The chat seeder is launcher-only. Keep test tooling and fixtures for other modes out of the sidecar.
- `U/analytics/AnalyticsPanels.tsx:39–81,112–151`, `U/analytics/AnalyticsCharts.tsx:209–250`, `U/coach/useUsageCoach.ts:57`, `W/electron.mjs:524–539`, `W/observations.mjs:18–30,113–189`, `W/rust-evidence.mjs:22–86` and `scripts/tauri-dev-shell-git-workbench-parity.mjs:34–149,238–401` plus `S/git-workbench-rs/`. Reuse the comparison model and the test-only Rust Anything tooling pattern.

### Modify

- `M/devShellSidecar.ts:97–103,528–618,1016,1372–1471,1549–1588,1676–1704`, `M/devShellSidecar.test.ts:395–476` and `M/devShellWorkspaceReview.ts:207–289` for session ownership, lifecycle and shared verification. Preserve the 16-field ordinary bootstrap and the two existing list/preview domains.
- `B/lib.rs:21–22,731,883`, `B/broker.rs:147–184`, `B/supervisor.rs:451–496,855–1002,1801–1804,2880,2987,3293,3477–3486,3796,3896–3935,5044–5112` for admission, pinned time, private requests, reply validation and invalidation.
- `S/src/transport.ts:652–709,955–983,1074–1085,1172–1213,1234–1278` and `S/src/transport.test.ts:48–49,2606–2780`. Mirror discovery and disposal. Keep the general allowlist unchanged.
- `src/renderer/app/AppLayout.tsx:332–342,449–479,939–963,1194–1256`, `U/UsagePanel.tsx:26–65,100–205`, `U/analytics/AnalyticsDashboard.tsx:93–195,219–295,308–404,437–527`. Cover with `src/renderer/app/AppLayout.nav.test.tsx:284–669`, `U/UsagePanel.test.tsx:152–400` and `U/analytics/AnalyticsDashboard.test.tsx:126–409`.
- `scripts/tauri-route-inventory.mjs:12–38`, its test at lines 55–76, generated `reports/tauri-route-inventory.md`, `scripts/tauri-workflow-compare.mjs:230–252`, `W/report.mjs:62–66`, `W/report.test.ts:153–157`, `W/observations.test.ts:7–119`, `W/tauri.test.ts:98–148`, `B/workflow_comparison.js:288–319` and tests in `B/workflow_comparison.rs:246–273,430–455`. Change `W/scenarios.mjs:75–87` and `W/baseline.json` only at the review steps below.
- `S/AGENTS.md`, `S/README.md:3–18`, `src/renderer/app/AGENTS.md`, `docs/tauri-route-parity.md:72–91` and `docs/tauri-workflow-comparison.md:25–48` for scope, controls, counts, evidence and rollback.

### Create

- `M/devShellAnalytics.ts`, `M/devShellAnalyticsSeed.ts` and `M/devShellAnalytics.test.ts` for bounded read service, synthetic seed and independent SQLite cases. `B/analytics.rs` and `B/analytics_projection.rs` for supervision checks and pure reply invariants, with Rust tests.
- `scripts/tauri-dev-shell-analytics-parity.mjs`, its `.test.ts` and `S/analytics-rs/` for a verification-only replay adapter, fixtures, independent cases, reference loader, reviewed bridge and locked test build. Share the actual projection source. No N-API dependency in the application.
- `W/baseline-tauri-35.json` as the byte-identical historical reference, plus `reports/tauri-36-offline-usage-and-workspace-metrics-parity-implementation-report.md`. Preserve the Tauri 34 archive too. Keep generated reports, scratch fault copies, recordings and build products out of Git.

## Ordered Tasks

### Task 1 — Authenticate the baseline and define failing tests

Record HEAD, working state, tracked and unignored source hashes using `scripts/tauri-workflow-compare.mjs:191–228`, protected files, build targets and disk usage before changes. Preserve unrelated edits. At planning time HEAD was `23e683189b4e7517b0878961e263195803890341` with 404 status entries. The following values matched the independently verified Tauri 35 report.

| Input | SHA-256 |
| --- | --- |
| Source | `bb56f7897b7e6c3d27afe30a56ae6c3454ac83fb752b5ba7fd6926dcd4a5e883` |
| Baseline | `649b37465cfe1cd7c9d1eb146d81cbb50c27ed71731acaf9c7a10e4447c26d60` |
| Ordered catalog | `b91538d55f7f4621325c3e454df70f2ea93c1e64176925ac21e424e1341ea8fa` |
| Inventory | `a9fd5deb9e8af3455ed29e74b1127caa9f23e50119243b61dde044d6d07835d8` |
| Independent strict JSON | `bd2c5a311646f485bc6281a511ead9c3130d5f5ee25f2288a5ef7adfcb577096` |

Investigate any drift. On an unlocked native arm64 Mac, run `npm run tauri:dev:stage`, `node scripts/tauri-route-inventory.mjs --check` and `npm run tauri:compare` **before editing inputs**. Require exit 0, 8 unchanged and 12 gaps including both analytics errors. Verify overlap, cleanup and offline evidence. Archive the approved baseline byte for byte after that run. Keep its original catalog available for rollback.

Have the independent test author reproduce the missing route and write failing service, broker, UI and comparison tests before implementation. Show why loaded status with blank cards, wrong scope or hidden alerts is insufficient. Preserve Tauri 34 negative controls. Run `node scripts/vitest-electron.mjs run src/main/ipc/register.observability.test.ts src/main/db/repos/observabilityAnalytics.test.ts scripts/tauri-workflow/observations.test.ts scripts/tauri-workflow/tauri.test.ts` and record passing references separately from intended failures.

### Task 2 — Build a deterministic sidecar-only analytics store

1. Bind one trusted epoch in milliseconds at ordinary grant admission, retained by the Rust supervisor through reloads and restarts. Pass it only inside the authenticated private request envelope alongside feed, ticket and the exact argument. Never read the epoch or seed facts from the renderer. Reject epoch drift. A new launch gets a new epoch. No new public clock control.
2. Under this grant only, lazily create one `openDbAtPath(':memory:')` per sidecar generation. Apply existing migrations, seed fixed rows transactionally through the DB layer, then enable SQLite query-only mode and prove writes fail. Bound every seed table and row size. No arbitrary statements or paths. Share initialization across concurrent calls. Destroy the handle on failed setup, retirement and shutdown, draining or canceling pending reads. Reconstruction after a crash must produce identical facts. Never run analytics queries against the two-table profile or expose seed rows in workspace, chat or terminal lists.
3. Use a deterministic example with two eligible turns for Development and two in an analytics-only sibling workspace at the pinned epoch. Include one older Development turn 90 days earlier. With a current-month overview and a rolling year ending after the epoch, expect four global turns and three scoped turns. Give the groups distinct small token sums, include a missing field and measured zero, a priced and unpriced turn, and pin hand-calculated values and denominators in tests. Keep the sibling inaccessible as a requested scope. Add fixed-clock test cases with nonempty previous periods, boundary timestamps, excluded streaming and reverted rows, multiple statuses and cross-workspace span, worker and origin sentinels. Do not make fixtures depend on query parameters. Detect clock or month rollover during native measurement and report inconclusive if the fixed expectations cannot apply.
4. Execute `new ObservabilityAnalyticsRepo(db).dashboard(query)` using Electron's unavailable-health fallback. No exporter or health counter fabrication. Verify identical fixtures through the registered Electron handler with equivalent health availability, plus independent literal expectations. Assert complete DTO semantics including stored microdollar costs, missing versus zero, evidence labels, coverage rounding, prior values and nullable deltas. Compare global and scoped results on the **same interval** in repository tests to isolate workspace filtering from different UI windows. Empty facts can still produce count metrics.
5. Use the current session and `withReviewWorkspace` before and after each read, including global, to confirm the original grant and active registration. Reuse the pinned manifest checks. No Git or terminal execution on this path. Deny archived, replaced, edited, stale, foreign or missing registrations without global fallback. Do not interfere with active file/Git previews.

Validate with `node scripts/vitest-electron.mjs run src/main/tauri/devShellAnalytics.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellWorkspaceReview.test.ts src/main/db/repos/observabilityAnalytics.test.ts src/main/ipc/register.observability.test.ts` and `npm run tauri:dev:typecheck`.

### Task 3 — Admit exactly one typed command and verify each response

- Mirror the dedicated Tauri 35 branch in `B/broker.rs:147–184`. Require the authenticated main window, current event feed, live registration, original pinned grant and generation. Keep separate latest-request slots for all and workspace. Enforce existing permits, deadlines, lock ordering, owner and pending-request limits. Pin the request before any await. A caller cannot provide a feed, nonce, ticket, anchor or path. Keep analytics separate from Files and Git listing requirements and counters.
- Independently validate in transport, Rust and Node. Require a plain exact record with only `scope`, `startAt`, `endAt`, `comparison`. Allow exactly `{kind:'all'}` with `previous_period` or `{kind:'workspace',workspaceId:'dev-workspace'}` with `none`. Reject project, other workspace, mixed mode, inherited or extra keys, unsafe numbers, arrays and coercions. Enforce nonnegative safe integer milliseconds, start strictly before end and duration at most 366 × 86,400,000 ms. Preserve half-open intervals. Global comparison uses the preceding equal elapsed duration clamped at epoch, not a calendar-month subtraction. The workspace result has null previous range and no period rows.
- Keep the private message under 64 KiB. Measure the real version-2 reply and enforce a tighter route-specific byte and row ceiling within the 1 MiB authenticated response cap, including frame overhead. Never truncate. Accept only the expected scope, exact range, previous range and schema. Check the canonical metric IDs, units, evidence classes, matching current values, catalog and bounded coverage fields, expected optional keys, finite values, null semantics and correct period rows. Reject unknown fields, duplicate or missing measures, swapped scopes, invalid deltas, injected strings, extra payloads and oversized replies. Pin allowed text to reviewed static definitions and supported coverage notes. Keep any generated proof of catalog identity tied to the authoritative catalog. Do not forward arbitrary labels, traces, errors or identifiers.
- Check current ownership again at dispatch, after the query and once immediately before delivery. Consume each response once. Invalidate on newer query, navigation, feed replacement, window loss, process death, timeout or shutdown. No automatic replay. A fresh overview request can use the existing bounded restart policy. A missing grant after restart must not disable unrelated shell functions. Use bounded typed errors and no raw diagnostics.
- Add positive and adversarial Rust, Node and transport tests, including concurrent global/workspace reads, rapid month changes, duplicate responses, a crash between request and reply, generation replacement and independent Tauri 35 tickets. Keep all explicit fixtures, imported profiles, unrelated routes, the base smoke and other windows denied even when calling below the UI.

Validate with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts src/main/tauri/devShellSidecar.test.ts spikes/tauri-dev-shell/src/transport.test.ts`, `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml` and `npm run tauri:dev:typecheck`.

### Task 4 — Verify the pure Rust checks against TypeScript with Rust Anything

Use the existing offline Rust Anything 6.1.0 setup and pinned staged Node 22.12.0. Follow the Tauri 32 runner's private scratch, bridge, recording, diff, gate and cleanup pattern. Limit this proof to pure Rust invariants actually used when accepting a dashboard reply, such as coverage percentage/status and nullable period deltas. Keep SQL, aggregation and seed ownership in Node.

- In a test-only bundle, expose the actual TypeScript `coverage` and `periodComparisons` functions from `observabilityAnalytics.ts:225–252,297–315` with an in-memory build transform that checks the source shape and pins. Do not edit Electron, copy its formulas into a substitute oracle or bundle the DB into the WebView. Cross-check replay inputs against real dashboard DTOs. Include the same pure Rust source used by the broker in the verification crate. The adapter must exercise its decisions, not return recorded answers.
- Cover zero eligible, partial and complete samples, rounding boundaries, current or prior null, previous zero, negative changes, missing prior IDs, reordered inputs and unit/identity mismatch. Include independent valid and invalid cases beyond generated perturbations. Separate rejection of malformed wire data from comparison of valid TypeScript outputs. Keep replay inputs synthetic and finite. Pin reviewed source, adapter, tool, lock, case counts and fingerprints after independent inspection. Never accept zero cases or silently replace a failed pin.
- Require successful build, full diff and held-out gate with seed 36, nonempty fresh and perturbed sets, zero differences, missing, dropped, ill-typed or unexpectedly accepted cases. Prove controls by corrupting rounding, substituting zero for missing and inverting a nonzero delta in disposable copies. Each must be detected. Restore pristine inputs and rerun. No generated addon, replay dependency, fault hook or raw recording may ship.
- Keep existing Tauri 32 and 33 pins and strict report schema unchanged. Run this proof separately. A blocked tool is missing evidence. Rust Anything does not establish SQL filtering, UI, grant enforcement or cleanup.

Validate with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-analytics-parity.test.ts`, `npm run tauri:dev:stage` and `CARGO_NET_OFFLINE=true node scripts/tauri-dev-shell-analytics-parity.mjs`.

### Task 5 — Reuse the renderer for overview-only navigation

Mirror `AppLayout.tsx:332–342` and the existing transport discovery. Enable restricted options only in the reviewed ordinary shell. Use the existing Usage panel, Workspace Metrics panel, analytics dashboard, cards, accessible evidence guide and period table. Preserve all Electron defaults and existing behavior of other modes.

- Keep global Usage in the sidebar as a full-window surface. Use local calendar boundaries, previous/next month paging through the current month, and previous-period comparison. Workspace Metrics stays in the right pane with the original selected workspace and one rolling 366-day interval captured per open. No date paging or previous period there. A different, archived or unregistered workspace must show an honest unavailable state without a wider query. Label the data as synthetic and read-only.
- Hide unsupported controls and block their calls, including clear/confirmation, panel tabs, trace detail, recommendations, model actions and coaching. Keep the existing overview metrics, units, evidence, accessible labels, estimates and unavailable information. No false zero on failed reads. Show loading, a truthful no-eligible-turns state, sanitized failure and an explicit Retry for recoverable errors. Do not expose raw errors, hide a real failure with static cards or use the production data-clear action to test empty state.
- Keep query identity stable across unrelated renders. Drop old data and invalidate pending results on month, scope, selection, close, retry, reload or navigation. A CSS-hidden right pane can remain mounted. Retire the restricted dashboard when closed without remounting unrelated PTYs. Ensure an out-of-order completion cannot replace new results or trigger a second query. Test rapid close/reopen, simultaneous requests, StrictMode effects, month-end, leap and DST ranges with fixed clocks, no automatic retry loops and unchanged Electron detail behavior.

Validate with `node scripts/vitest-electron.mjs run src/renderer/app/AppLayout.nav.test.tsx src/renderer/app/AppLayout.test.tsx src/renderer/features/usage/UsagePanel.test.tsx src/renderer/features/usage/analytics/AnalyticsDashboard.test.tsx src/renderer/features/usage/analytics/AnalyticsPanels.test.tsx src/renderer/features/usage/analytics/AnalyticsCharts.test.tsx`.

### Task 6 — Demonstrate exactly two improvements against Tauri 35

1. Count `observability:dashboard` once under ordinary synthetic overview reads. Update the inventory assertions, comparison preflight and report totals together. Regenerate with `node scripts/tauri-route-inventory.mjs --write`. Expect **64/214 restricted commands, 150 unavailable commands, 7/24 restricted events, 6/11 restricted streams and 172 unavailable routes overall**. Preserve the 25-route base smoke. Keep the original scenario catalog and baseline bytes for this measurement.
2. Strengthen only the debug Tauri driver. Both existing drivers currently recognize the loaded status. Require the correct active surface, loaded status, visible expected turn and token values, partial coverage, an unavailable signal and global-only previous-period evidence. Use scoped semantic selectors, locale-aware formatting and bounded polling for resolved states. Verify global close before Metrics and Metrics close before Settings. Reject contradictory or hidden errors, stale views, spinners, wrong denominators and status-only success. Treat exposed mutations as unsafe without clicking. Retain the old denial classification. Keep Electron’s existing loaded criterion and the 20-row schema.
3. Test empty, partially rendered, missing, swapped, cross-scope, stale and corrupted values. Prove at least one real packaged WebView fault in a private copy. Require a named affected row, nonzero result and clean teardown. Exercise delayed replies, wrong-owner requests, reload, crash during a read, explicit fresh read after one restart, unchanged data and deterministic cleanup in separate native recovery probes. Paired comparisons must still observe zero restarts. Never add an arbitrary script bridge, wide capability, persistent test switch or log actual payloads.
4. Run `npm run tauri:compare` with approved Tauri 35 expectations. Require exit **1** with exactly `clean.usage` and `clean.metrics` as candidate improvements, 8 unchanged and 10 known gaps. All 20 Electron observations and all other Tauri values must match. No regressions, boundary failures, inconclusive results or preflight failures. Confirm offline operation, simultaneous readiness, unchanged source profile, checkout and index, and full teardown. Preserve sanitized digests and counts. Investigate discrepancies before touching expectations.

Validate with `node scripts/tauri-route-inventory.mjs --check`, `node scripts/vitest-electron.mjs run scripts/tauri-route-inventory.test.ts scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts` and `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --features workflow-comparison`.

### Task 7 — Review the successor, verify natively and document the decision

After Task 6 only, change the two scenario scopes from missing to default with accurate descriptions and next actions. Keep their existing route dependency and all IDs and ordering. Do not change any other scenario. Run `npm run tauri:compare -- --candidate` twice sequentially against identical sources. Both must exit 0 with complete matching rows, source, inventory, catalog and lifecycle evidence. Have an independent reviewer check candidate receipts against the archived baseline and native delta. If inputs change, repeat the affected proof and both collections.

Only after that review, manually propose the two Tauri values as `loaded` and the new catalog digest. No automated acceptance. Verify every untouched cell. Run normal and strict comparisons against this proposal. Require exit 0, 10 unchanged, 10 known gaps, zero regressions. Each injected loss must yield exit 1. Unsafe, incomplete or invalid evidence must yield exit 2. Retain tests for earlier baseline failures. A fresh verifier must independently rebuild and run strict plus the Tauri 32 and 36 proofs, checking the exact receipts, negative controls and cleanup.

Record the provisional result, residual gaps, named technical review, independent verdict, timestamp, fingerprints, platforms, observed counts, advisory findings, skips, failures, launch instructions and rollback in the implementation report and nearest agreements. Keep only bounded sanitized output. Exclude raw rows, timestamps tied to private activity, traces, paths, identifiers, tokens, DOM and screenshots. Require separate named human approval for the Tauri 36 disposable analytics boundary and successor baseline before closure. Do not carry forward Tauri 35 approval.

Validate with the gate below and the repository `/verify` evidence procedure.

## Execution Strategy

- **Task shape** — High complexity across IPC, analytics evidence, SQLite lifecycle, Rust supervision, renderer state and the regression gate.
- **Pattern** — Parallel sectioning after agreeing on the contract and red tests, followed by evaluator-optimizer review and independent verification.
- **Agents and ownership** — Lead owns Tasks 1, 6 and 7, comparison drivers, inventory, runbook, baseline and evidence. Independent `test-author` agents own the Node and UI/transport test suites and adversarial fixtures. Agree on Rust tests first, with explicit handoff before editing the same file. A Node `coder` owns Task 2 and sidecar dispatch. A native `coder` owns the Rust broker, supervisor and projection in Task 3. A renderer `coder` owns transport and Task 5. A parity `coder` owns only Task 4 tooling and imports the agreed Rust kernel after handoff. The lead integrates and updates agreements. A fresh `code-review` agent checks privacy, ownership, parity sensitivity and baseline mapping. A separate `verifier` independently reproduces native evidence.
- **Orchestration** — Prefer a team if enabled and available at implementation time, otherwise parallel subagents. Parallelize disjoint edits only. One owner at a time for shared builds, staging, comparison, Rust Anything and native app launches except the intentional pair. No concurrent edits to measured sources.
- **Rationale** — The overview read is shared, but presentation, authentication and data isolation can fail independently. Neither an implementation author nor a passing comparison can approve the new boundary.

## Execution Bounds

- Budget each pass at 30 minutes or 40 tool calls, whichever comes first. Checkpoint completed evidence, work remaining, ownership and the next reproducible command.
- Stop after 10 minutes without a verified finding or after two failed attempts at the same required dependency. Record the precise blocker and partial results. No blind retries, pin changes, permission changes or weakened assertions to pass.
- Keep existing 240-second comparison build, 120-second pair and pinned runner timeouts. Bound each additional test process, seed size, concurrency, query, response and shutdown. Use owned scratch directories. Do not stop unknown processes, remove uncertain roots or reset shared work.

## Validation Gate

Run from the repository root on native macOS arm64 with an unlocked visible desktop, cached dependencies, Electron native modules and the reviewed Node and Rust Anything toolchain. Require the pre-edit reference, two-improvement delta, two candidate runs and mapping review before the successor gate. Run serially. Restore ordinary staging even after failure.

```bash
set -e
export CARGO_NET_OFFLINE=true
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
trap 'npm run tauri:dev:stage' EXIT
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
node scripts/tauri-route-inventory.mjs --check
node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts scripts/tauri-route-inventory.test.ts scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts scripts/tauri-dev-shell-analytics-parity.test.ts scripts/tauri-dev-shell-git-workbench-parity.test.ts scripts/tauri-dev-shell-git-staging-parity.test.ts
node scripts/vitest-electron.mjs run src/main/ipc/register.observability.test.ts src/main/db/repos/observabilityAnalytics.test.ts src/main/tauri/devShellAnalytics.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellWorkspace.test.ts src/main/tauri/devShellWorkspaceReview.test.ts spikes/tauri-dev-shell/src/transport.test.ts
node scripts/vitest-electron.mjs run src/renderer/app/AppLayout.nav.test.tsx src/renderer/app/AppLayout.test.tsx src/renderer/features/usage/UsagePanel.test.tsx src/renderer/features/usage/analytics/*.test.tsx src/renderer/features/diff/DisposableWorkspaceReview.test.tsx
cargo fmt --manifest-path "$manifest" --check
cargo test --locked --offline --manifest-path "$manifest"
cargo test --locked --offline --manifest-path "$manifest" --features workflow-comparison
cargo clippy --locked --offline --manifest-path "$manifest" --all-targets --features workflow-comparison -- -D warnings
npm run tauri:dev:stage
node scripts/tauri-dev-shell-analytics-parity.mjs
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
node scripts/vitest-electron.mjs run src/main/tauri/devShellAnalytics.test.ts src/renderer/features/usage/analytics/AnalyticsDashboard.test.tsx scripts/tauri-workflow/observations.test.ts
git diff --check
shasum -a 256 scripts/tauri-workflow/baseline*.json spikes/tauri-dev-shell/src-tauri/capabilities/main.json spikes/tauri-dev-shell/src-tauri/tauri.conf.json
test ! -e src-tauri
```

Require unchanged Tauri 32 fingerprint `bde5227f4993a77f`, 48 recordings, 100 fresh and 50 perturbed with seed 32, 36 additional, four independent, eight real Git cases, zero differences and control detections 18/12/48. Strict mode must verify Tauri 33 fingerprint `fb4ef27b347c2da2`, 44 recordings, 58 Git cases, zero differences and 2/2/1 control detections. Verify all actual exit codes. Keep the Tauri 36 proof separate.

**Ordinary walkthrough** — Run `npm run tauri:dev` without flags. Open global Usage, page backward to an empty month and forward, and close. Select Development, open Workspace Metrics, check distinct values and no previous comparison, close and reopen. Exercise switch-away, reload, retry and teardown. Recheck the carried Tauri 35 Files preview, close, Changes, both refresh buttons and reopening. Record direct interaction only when observed. A packaged walkthrough or running process alone cannot confirm the Vite window. If desktop controls cannot reach it, record that limitation and request a human walkthrough separately from approval.

**Protection and cleanup** — Check original shared, preload, migrations, Electron handlers, analytics reference, Git proofs, Tauri 34 archive and Tauri 35 baseline hashes. Require capability SHA-256 `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` and config `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b`. Inspect ordinary package architecture, resource manifest, modules, ABI and absence of comparison probes or replay addons. Confirm no surviving owned descendants, leases, database files or session roots. Record disk usage and clean only positively identified new build targets without open handles. Preserve existing caches and evidence.

**Rollback** — Stop owned sessions, remove only Tauri 36 changes, restore the reviewed Tauri 35 catalog and expectations together, regenerate its inventory and restage default resources. Verify the 8/12 result, Files and Changes, and both original analytics denials. No production DB repair, credential changes or cutover action.

## Acceptance Criteria

- [ ] Ordinary disposable Usage and Metrics render genuinely computed, distinguishable overviews. Electron behavior and all previous modes remain intact.
- [ ] Actual TypeScript analytics and the disposable implementation agree on identical fixtures, ranges, empty states, missing data, comparisons and exact workspace isolation. No live facts, external services, hidden writes or persistent analytics store.
- [ ] One restricted command, 64/214 command coverage and 172 unavailable routes overall. No extra capabilities, project analytics, details, traces, Coach or clearing. Invalid, stale and mixed requests fail closed.
- [ ] Negative controls catch false loaded states, wrong scope, leaks and unsafe actions. Restart, explicit retry, navigation, renderer reload, shutdown, cleanup and the ordinary walkthrough have evidence.
- [ ] Two improvements on Tauri 35, two repeatable candidates, reviewed two-cell successor, 10 matches and 10 known gaps in both modes, all previous matches preserved and no regressions.
- [ ] The new pure Rust proof and both existing pinned checks pass. All blocking gates and `/verify` pass, with independent code review and fresh native verification.
- [ ] A named human separately approves the disposable analytics boundary and baseline. Any missing required evidence or approval keeps closure pending. **Production Tauri remains NO-GO.**
