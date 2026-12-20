# Plan for Tauri 21 — Offline Knowledge History and Proposal Review parity

## Ticket / Feature

In `npm run tauri:dev -- --fixture-knowledge`, let users open **More → Knowledge → History**
and **Review** to inspect synthetic commits and pending proposals in the existing renderer.
Keep Knowledge read-only. **Production Tauri remains NO-GO.**

### Scope and decisions

Add exactly two existing reads to the four Tauri 19 reads. Use the Tauri 20 grant, Settings
queue, live main-window owner and active `dev-project` checks for both. Only accept the exact
request `{ projectId: 'dev-project' }`. Keep the same supervised Node sidecar and Rust broker.

| State                                                                        | History and Review                                                                               | Direct request                                                               |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| Authorized, wiki enabled                                                     | Content opens first. Selecting History or Review loads that view on demand.                      | Return the corresponding fixed array.                                        |
| Wiki enabled, search off, provider None or search addon absent               | Both views still work. A search failure stays local to Content.                                  | Same arrays, zero batch preparation or native invocations.                   |
| Wiki disabled                                                                | Remove all sample content, tabs and counts. Keep the existing explanation and Settings recovery. | Deny both reads with a bounded typed conflict. Config remains readable.      |
| Invalid request, inactive project, bad Settings, missing grant or lost owner | Never display cached data. Keep existing unavailable states.                                     | Reject at the applicable boundary. Never convert failure into an empty list. |

Use only the existing exclusive synthetic launch mode. Ordinary development, imported profiles,
repository inspection, registration, authenticated GitHub, agent sign-in and fixture runs gain
no access. Preserve the existing disposable Settings writes and lifecycle. These two reads
must never create or change a wiki, proposal, file, database row or Git history.

Exclude review decisions, rejection reasons, proposal creation, initialization, lint, catalog
changes, imports, QMD, indexing, agent memory, retrieval, extraction, external navigation,
credentials, network access and live profiles. No new flag, event, stream, public IPC type,
plugin, permission, schema migration, dependency or root `src-tauri`. Preserve Electron
behavior, the frozen contracts, renderer sandbox, native loader, Rust kernel and release gates.

## Affected Files

### Read before implementing

- [Migration roadmap](tauri-migration-plan.md), lines 23–65 and 249–262. Read the approved
  [Tauri 19 search evidence](../reports/tauri-19-offline-knowledge-search-implementation-report.md)
  and [Tauri 20 Settings evidence](../reports/tauri-20-offline-knowledge-settings-parity-implementation-report.md).
  Their approvals remain scoped to those phases. Capture the starting worktree including
  untracked migration files before comparing changes.
- Root `AGENTS.md`, `.claude/rules/{security,architecture,conventions}.md`,
  `src/main/knowledge/AGENTS.md`, `src/renderer/app/AGENTS.md:38–49` and
  `spikes/tauri-dev-shell/AGENTS.md:86–106,193–216`. This phase supersedes only the
  four-read limit and the restriction on showing History and previewing proposals.
- `src/shared/ipc.ts:603–647,1152`, `src/shared/knowledge.ts:61–90`,
  `src/main/ipc/register.ts:4672–4703`, `src/preload/index.ts:75–88` and
  `src/renderer/ipc/index.ts:52–71` define the existing DTOs, typed bridge and errors.
  `src/main/knowledge/index.ts:1081–1098,1470–1479` supplies the ordering reference.
  Its actual Git and filesystem work must stay outside this fixture.
- `src/main/tauri/devShellSidecar.ts:90–92,412–467,838–847,1081–1091` already consumes
  `KNOWLEDGE_READS`. `src/main/tauri/devShellSettings.ts:714–737,910–997` checks the active
  row and effective policy. Reuse both without adding a second authorization path.
- `spikes/tauri-dev-shell/src-tauri/src/supervisor.rs:450–489,1534–1543,1629–1632,1769–1786`
  owns the grant, offline process, bootstrap and event feed. See `lib.rs:644–680,705–723`
  in that directory for the DOM driver. `scripts/tauri-dev-shell.mjs:2062–2095,2311–2352,2389–2438`
  owns the private missing-addon copy and cleanup checks.
- `src/renderer/app/AppLayout.tsx:996–1019`, `src/renderer/features/settings/SettingsPanel.tsx:418–461`
  and `src/renderer/features/knowledge/offlineSettingsRecovery.ts:1–16` define browser
  visibility and recovery when both the write acknowledgement and event disappear.

### Modify

- `src/main/tauri/devShellKnowledge.ts`, `devShellKnowledge.test.ts` and
  `devShellSidecar.test.ts` for two scoped reads and authenticated wire tests.
- `tsconfig.main.json` and `scripts/tauri-dev-shell-stage.mjs` with its adjacent test
  for manifest inclusion and cache invalidation.
- `spikes/tauri-dev-shell/src-tauri/src/knowledge.rs` and its inline tests for exact
  validation. Extend `spikes/tauri-dev-shell/src/transport.ts` and `transport.test.ts`.
- `src/renderer/features/tasks/TasksPanel.tsx`, its adjacent tests and
  `src/renderer/features/settings/SettingsPanel.test.tsx` for navigation and revocation.
- `spikes/tauri-dev-shell/src-tauri/src/{broker.rs,knowledge_smoke.js}` and
  `scripts/tauri-dev-shell-knowledge-smoke.mjs` for packaged verification.
- The two applicable AGENTS agreements, spike README, route matrix and Settings audit
  listed in Task 5.

### Create

- `src/main/tauri/devShellKnowledgeActivity.json` as one immutable synthetic source for
  Node and Rust, separate from `devShellKnowledgePages.json`.
- `reports/tauri-21-offline-knowledge-history-proposal-review-parity-implementation-report.md`
  for measured results, deviations, rollback and review.

## Ordered Tasks

### Task 1 — Define and serve two immutable fixture reads

- Author two history entries and two pending proposals, newest first in each list. Use
  fixed epoch milliseconds, fictional authors, unique synthetic 40-hex commits with distinct
  short forms, stable proposal IDs and the latest fixture commit as the base. Bind proposals
  to the seed project. Include one update of a sample page and one move from another sample
  to a fixed unused guide name. The update requires short synthetic `content` in the frozen
  DTO. Never apply either operation or read its destination.
- Mirror `src/main/tauri/devShellKnowledge.ts:22–27,83–114,196–284`. Validate exact keys,
  types, counts, order, identity, status, operation variants and bounded plain strings.
  Reject malformed dates, duplicate IDs, paths outside the fixed set and unknown fields.
  Cap each encoded array at 8 KiB. Freeze nested data or return fresh copies. Never include
  optional live identities, review decisions, URLs or free-form diagnostics.
- Include the JSON in `tsconfig.main.json:14` and the explicit input list at
  `scripts/tauri-dev-shell-stage.mjs:320–347`. The collector at lines 200–215 only picks up
  TypeScript. Test a manifest-only change in a temporary staging fixture using the digest
  pattern at `scripts/tauri-dev-shell-stage.test.ts:252–268`. Keep the original page manifest
  and Rust Anything comparison inputs byte-for-byte unchanged.
- Add `knowledge:history` and `knowledge:listProposals` to the read set. Require the existing
  queued Settings callback for every call, including repeated reads. Check wiki enablement
  before returning typed arrays. Avoid a nested queued call, startup writes or a search
  dependency. Retain the existing error boundary and default deny behavior.
- Extend `devShellKnowledge.test.ts:20–25,177–232,280–354,358–414` and
  `devShellSidecar.test.ts:620–758,872–930`. Move only these two names from denied cases
  to granted reads. Cover malformed selectors and extra fields, foreign owners, no grant,
  archived projects, broken layers, disable/read ordering, re-enable, mutation attempts and
  all wiki/search/provider combinations. Assert neither new read prepares a batch, calls
  the addon, commits a change or emits an event.
- **Validate** with `node scripts/vitest-electron.mjs run src/main/tauri/devShellKnowledge.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellSettings.test.ts scripts/tauri-dev-shell-stage.test.ts` and `npm run tauri:dev:typecheck`.

### Task 2 — Validate at the Rust broker and transport

- In `spikes/tauri-dev-shell/src-tauri/src/knowledge.rs:11–26,58–76,125–173`, admit the
  two exact project reads. Embed the same fixed manifest. Validate the expected field
  shapes and bounds and compare the complete ordered response with its route's expected
  array, including nested operations. Return only `Projection::Public`. Fail closed on
  unreadable fixtures, swapped arrays, extra keys, missing rows, forged projects, reordered
  records, any status other than `pending_review`, oversized values and private search receipts.
- Preserve the live owner checks on both sides of the sidecar call in `broker.rs:236–269`.
  Neither read may affect the native success or addon-error counters. Extend the tests
  beginning at `knowledge.rs:180`, including direct denials for create, accept and reject.
- Extend only `FIXTURE_KNOWLEDGE_COMMANDS` in `spikes/tauri-dev-shell/src/transport.ts:68–73`.
  Reuse exact grant discovery and event readiness at lines 318–357 and 395–439. In
  `transport.test.ts:189–305`, extend the positive, blocked-mode, pending registration,
  registration failure and disposed-window matrices. Confirm denied operations never reach
  native invoke. Keep all Knowledge mutation events unsupported.
- **Validate** with `cargo test --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml knowledge`,
  `node scripts/vitest-electron.mjs run spikes/tauri-dev-shell/src/transport.test.ts scripts/tauri-dev-shell.test.ts`
  and `npm run tauri:dev:typecheck`.

### Task 3 — Reuse History and make Review preview-only

- In `src/renderer/features/tasks/TasksPanel.tsx:245–270,929–1026,1090–1257`, reuse
  the tablist, selected states, History entries and proposal list. Show a clear read-only
  sample label. Display subject, author, localized time and seven-character commit in History.
  Show proposal title, summary, operation kind and affected path or move pair in Review.
  Render strings as text. Omit operation bodies, links, rejection input, approval and rejection
  controls. Give the preview branch no decision callbacks. Preserve Electron actions.
- Load only the selected view. Keep automatic review navigation and `knowledge:changed`
  subscriptions exclusive to Electron. Preserve loading, empty and error states. Allow a
  new explicit selection after a failed read. Never poll or automatically replay a write.
- Follow `TasksPanel.tsx:599–735,804–890`. The current History cache and unguarded promises
  can outlive a tab. Invalidate pending page, search, history and proposal work on view
  changes, including debounce timers and late success, failure and completion handlers.
  On Settings invalidation or local recovery, immediately hide old rows, counts and errors.
  Reload the selected view only after fresh authorization. Preserve Tauri 20 query refresh
  and reader behavior in Content. Reset to Content after wiki disable, closure or scope
  change. The last workspace can disappear while its project remains active.
- In `TasksPanel.test.tsx:1349–1783`, replace the hidden-tab expectations at 1653–1683.
  Keep the existing four-call Content journey and ignored review deep link. Add deferred
  responses, rapid tab switches, stale errors, unavailable and empty states, archive, hide,
  re-enable and cleanup. Extend `SettingsPanel.test.tsx:1038–1129` to lose both the reply
  and event with each new view open, including after the modal closes. Assert no stale
  content, duplicate write or mutation control. Retain Electron approval and rejection tests.
- **Validate** with `node scripts/vitest-electron.mjs run src/renderer/features/tasks/TasksPanel.test.tsx src/renderer/features/settings/SettingsPanel.test.tsx spikes/tauri-dev-shell/src/transport.test.ts` and `npm run tauri:dev:typecheck`.

### Task 4 — Prove both views in the packaged arm64 app

- Extend `knowledge_smoke.js:40–74,119–234` inside the spike. Replace the assertion that
  both tabs are absent. Separate Content folder checks from tab checks. Navigate through
  History, Review and back to Content using the real DOM. Verify ordered entries, short
  commits, proposal summaries and operation labels. Avoid locale-specific date strings.
  Assert that no review form, decision button or operation body appears.
- Exercise both views with Basic, search off, provider None and in the missing-addon copy.
  Preserve the existing open-page disable, separate reload, crash while disabled, restoration
  and missing-addon failure after search is enabled. Check that disabled views are absent,
  then reopen both after recovery. Keep the driver phases, observation barriers and timeouts.
- Extend the direct probes at `broker.rs:1049–1198` through `invoke_command`. Prove both
  reads work without search and conflict while the wiki is off, including after reload
  and restart. Check direct mutation denial with well-shaped synthetic requests. No extra
  Settings edits or search counter changes from these probes. Retain at least eight native
  searches, one restart, ten changed writes and ten events in the positive run. Preserve
  the two writes and single typed addon failure in the negative run.
- Match the new evidence booleans in the exact marker validator at
  `scripts/tauri-dev-shell-knowledge-smoke.mjs:6–76`. Reject missing, extra and false
  proof fields. Retain offline denial, unchanged corpus, source profile, repository and
  worktrees, no replay, deterministic process and group exit and zero residual sessions.
  Never emit fixture strings, identifiers, paths, queries, page bodies or raw frames.
- **Validate** sequentially with `npm run tauri:dev:knowledge:parity`,
  `npm run tauri:dev:knowledge:smoke`, `npm run tauri:dev:settings:smoke`,
  `npm run tauri:dev:settings:behavior:smoke` and `npm run tauri:dev:smoke`.

### Task 5 — Document boundaries, verify independently and record closure

- Update `spikes/tauri-dev-shell/README.md:190–247`, `spikes/tauri-dev-shell/AGENTS.md:193–216`,
  `src/renderer/app/AGENTS.md:38–49`, `docs/tauri-route-parity.md:228–253` and
  `reports/tauri-settings-parity-audit.md:21–24,47`. Distinguish preview from decisions.
  Document rollback by quitting and restaging without the grant. No data rollback is needed.
- Have an independent verifier repeat the focused tests, parity, both packaged cases and
  cleanup on the final source. Compare protected inputs against the starting worktree.
  Record actual results and limitations in the report. Keep previous approvals separate.
  Require named human review of IPC, fixture validation, read-only UI, revocation and packaged
  execution before closing Tauri 21. Leave unavailable evidence explicitly pending.
- **Validate** with the complete gate below, `git diff --check` and `test ! -e src-tauri`.

## Execution Strategy

- **Task shape** Cross-cutting, heightened-scrutiny IPC and renderer change.
- **Pattern** Evaluator-optimizer with independent review and verification.
- **Agents and ownership** A `coder` owns Node, staging, Rust, transport and panel changes.
  A separate `test-author` owns adjacent TypeScript tests. Keep Rust inline tests sequential
  with the owning module. The lead owns the packaged driver, broker smoke, documentation
  and integration. A `code-review` agent inspects boundaries and a separate `verifier`
  reruns the final evidence.
- **Orchestration** Agree on the fixture shape first. Within Tasks 1–3 run production and
  test work concurrently on disjoint files. Validate each task before its dependent task.
  Select team or subagents at implementation time. Serialize all native builds and smoke
  runs, including independent verification, because they share staged resources.
- **Rationale** The same grant and committed Settings must govern UI and direct calls.
  Independent tests can detect unauthorized reads even when the UI hides the controls.

## Execution Bounds

- Limit each pass to 30 minutes or 40 tool calls, whichever comes first.
- Stop after ten minutes without a verified finding or two failed attempts at the same
  required dependency. Record the blocker, last verified checkpoint and smallest continuation.
  Never substitute a live profile or count simulated native results as a pass.

## Validation Gate

Run from the repository root using the cached prerequisites in the spike README. Run the
focused commands above, then the following checks. Reuse current results from the same
source when recording the gate. Restage the ordinary shell after independent native checks.

```sh
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
cargo fmt --check --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
cargo clippy --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
npm run tauri:dev:knowledge:parity
npm run tauri:dev:knowledge:smoke
npm run tauri:dev:settings:smoke
npm run tauri:dev:settings:behavior:smoke
npm run tauri:dev:smoke
npm run tauri:dev:stage
test ! -e spikes/tauri-dev-shell/src-tauri/resources/dev-shell/basicsearchreplay_rs.node
bash ci/harness-gates.sh
git diff --check
test ! -e src-tauri
```

## Acceptance Criteria

- [x] Only the authorized active seed gains the two reads. Exact requests and ordered
      responses pass. Invalid, inactive, revoked and ungranted cases fail closed.
- [x] Both tabs show read-only synthetic data on demand, independent of search and the
      addon. No mutation controls, mutation calls, automatic review navigation or new events.
- [x] Late replies, tab switches, scope changes and lost Settings acknowledgements cannot
      restore revoked data. Electron decisions and Tauri 20 Content behavior still pass.
- [x] Rust Anything matches 19 recorded, 150 generated and 32 valid held-out cases with
      zero accepted exceptions. The negative control detects drift. The packaged proof and
      independent rerun pass offline, restart, rollback, missing-addon and cleanup checks.
- [x] All blocking gates pass. The audit, instructions, route matrix, implementation report,
      automated review, independent verification and named human sign-off are recorded.
- [x] Frozen contracts, Electron, capabilities, database schema, native search and
      production boundaries remain intact. **Production Tauri remains NO-GO.**

[Implementation evidence](../reports/tauri-21-offline-knowledge-history-proposal-review-parity-implementation-report.md)
records the passing gates, automated review, independent packaged verification and ordinary
restage on December 16, 2026. Sebastian Romero approved the Tauri 21 security boundary
on December 16, 2026, for disposable profiles only.
**Tauri 21 is complete. Production Tauri remains NO-GO.**
