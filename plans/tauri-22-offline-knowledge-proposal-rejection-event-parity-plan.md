# Plan for Tauri 22 — Offline Knowledge Proposal Rejection and Event Parity

## Ticket / Feature

Let a developer reject either of the two seeded proposals from **More → Knowledge → Review**
in a disposable arm64 macOS session. Prove that a committed rejection refreshes Review through
the existing `knowledge:changed` event, survives reload and one sidecar restart, and disappears
on quit. **Production Tauri remains NO-GO.**

### Scope and decisions

| Launch or state | Expected behavior |
| --- | --- |
| `npm run tauri:dev -- --fixture-knowledge-rejection` | Standalone synthetic mode. Start with the Tauri 21 samples and six Knowledge reads. Admit only the additional `knowledge:rejectProposal` command and `knowledge:changed` event for the live main window. |
| `npm run tauri:dev -- --fixture-knowledge` | Keep all six reads, existing Settings controls, exact pending-only manifest and read-only UI. Deny every proposal mutation and Knowledge event. |
| Ordinary shell, imports, repository inspection, registration, agent sign-in, GitHub and fixture runs | No rejection grant, decision storage, controls or Knowledge event delivery. |
| Wiki off, invalid Settings, inactive project, lost owner or unregistered feed | Fail closed. Do not commit a new decision. Clear unauthorized sample data. Keep the existing Settings recovery path. |
| Wiki on with search off, provider None or search addon unavailable | Decisions and proposal reads remain available without invoking search. |
| Quit and launch again | The two proposals start pending. No previous reason or decision survives. |

The only new user action changes a proposal's review state. Use the existing supervised Node
sidecar and the Tauri 20 Settings queue. The wiki, History, content, Git repository, worktrees
and Rust search inputs stay unchanged. All proposal IDs come from the immutable Tauri 21
manifest. No create, approve, apply, edit, undo, initialization, lint, catalog update, import,
QMD, retrieval, extraction, agent memory, external service, credential or live profile access.
No new public IPC type, Tauri permission, plugin, dependency, schema, migration or root
`src-tauri`. Preserve Electron, preload isolation and the existing three native broker commands.

### Command and event contract

- Accept exactly `{ projectId: 'dev-project', proposalId, reason? }`. Require one of the two
  fixed IDs and a pending proposal. For this fixture, the optional reason is synthetic,
  single-line text of at most 256 UTF-8 bytes. Validate before trimming. Reject invalid
  Unicode, control characters, line separators, null, non-strings and unknown fields.
  Trim ASCII spaces and omit blank reasons. Use the same boundary cases in TypeScript and Rust.
- Match Electron's full-list behavior. Return both proposals in original order from
  `knowledge:listProposals`. Only a rejected row may replace `status` with `rejected`, add
  a valid epoch-millisecond `reviewedAt` and optionally add the normalized `rejectionReason`.
  The command returns that row. Preserve the immutable base, operations, identity, content,
  timestamps of creation and all other fields byte-for-byte. Only pending rows appear in Review.
- Treat a repeat or concurrent loser as a typed conflict. Keep invalid selectors and
  storage failures bounded. Do not turn an uncertain outcome into a successful response.
  Use one post-commit event with exactly `{ projectId: 'dev-project' }` on a healthy feed.
  Keep reasons, operations, proposal IDs and paths out of the event. No event on failure
  before commit, read, duplicate or restart. A crash can lose delivery after commit.
  Resolve that uncertainty by reading state. Never replay a write or synthesize an event.
- Keep reasons in the private disposable decision files and authorized typed exchange only.
  Never copy them to logs, diagnostics, markers, reports, browser storage or Settings.

## Affected Files

### Read before implementing

- [Migration roadmap](tauri-migration-plan.md), lines 24–35, 54–65 and 250–257.
  Read the [Tauri 19](../reports/tauri-19-offline-knowledge-search-implementation-report.md),
  [Tauri 20](../reports/tauri-20-offline-knowledge-settings-parity-implementation-report.md)
  and [Tauri 21](../reports/tauri-21-offline-knowledge-history-proposal-review-parity-implementation-report.md)
  evidence and approval scopes. Capture tracked and untracked starting inputs. The previous
  approvals do not cover this write.
- Root `AGENTS.md`, `.claude/rules/{security,architecture,conventions}.md`,
  `src/main/knowledge/AGENTS.md`, `src/renderer/app/AGENTS.md:38–53` and
  `spikes/tauri-dev-shell/AGENTS.md:82–104,193–221`. The rejection exception applies
  only to the new mode. The existing read-only rules continue everywhere else.
- `src/shared/ipc.ts:621–640,1152`, `src/shared/knowledge.ts:61–90`,
  `src/main/ipc/register.ts:4672–4703`, `src/preload/index.ts:75–102` and
  `src/renderer/ipc/index.ts:52–71` already define the typed route, event and error path.
  Use `src/main/knowledge/index.ts:1081–1098,1374–1391` for behavior only. Its real
  filesystem and Git operations must stay outside the synthetic session.
- `src/main/tauri/devShellKnowledgeActivity.json:1–50` fixes the identities and order.
  `src/main/tauri/devShellSettings.ts:355–427,597–658,714–737,758–795,830–874,909–973`
  shows private slots, pin checks, serialized project reads, post-commit notification and drain.
  `src/main/tauri/devShellSettings.test.ts:686–825` covers interruption and link substitution.
- `scripts/tauri-dev-shell-stage.mjs:320–347,762–817` already includes main TypeScript and
  both manifests. Reuse `scripts/tauri-dev-shell-repository-smoke.mjs:103–125` for packaging.
  `package.json:47–60` and `vitest.config.ts:44–52,67` already cover the proposed entry
  points and adjacent main tests. Keep the existing search kernel and comparison unchanged.

### Modify

- Launcher and tests in `scripts/tauri-dev-shell.mjs`, `scripts/tauri-dev-shell.test.ts`,
  `scripts/tauri-dev-shell-knowledge-smoke.mjs` and its adjacent `.test.ts`.
- `src/main/tauri/devShellSidecar.ts`, `devShellKnowledge.ts` and their adjacent tests.
- Under `spikes/tauri-dev-shell/`, update `src-tauri/src/{supervisor,knowledge,broker,lib}.rs`,
  inline Rust tests, `src/transport.ts` and `src/transport.test.ts`.
- `src/renderer/ipc/transport.ts`, `src/renderer/features/tasks/TasksPanel.tsx` and its
  adjacent test. Reuse the existing Project Settings and local recovery subscription.
- `spikes/tauri-dev-shell/{README,AGENTS}.md`, `src/renderer/app/AGENTS.md`,
  `docs/tauri-route-parity.md`, `reports/tauri-settings-parity-audit.md` and this checklist.

### Create

- `src/main/tauri/devShellKnowledgeRejections.ts` and `devShellKnowledgeRejections.test.ts`
  for the two fixed decisions, storage validation and failure injection.
- `spikes/tauri-dev-shell/src-tauri/src/knowledge_rejection_smoke.js` for the new DOM journey.
- `reports/tauri-22-offline-knowledge-proposal-rejection-event-parity-implementation-report.md`
  for evidence, limitations, rollback and named review.

## Ordered Tasks

### Task 1 — Separate the launch grant and provision private storage

- Extend `scripts/tauri-dev-shell.mjs:112–113,154–169,246–279,496–531,1793,1887–1936`.
  Parse the new flag alone. Reject repeats, both Knowledge flags together, incompatible
  modes and public smoke arguments. Normalize it internally to the existing Knowledge
  fixture plus an explicit rejection grant. Enforce the same rules for programmatic calls.
  Scrub inherited flags and smoke triggers. Never infer write access from settings or the addon.
- Reuse staging at lines 2029 and 2070–2076. Only for the new mode, create a second private
  grant marker in the control directory and two fixed, exclusive 0600 decision slots under
  the stable runtime profile after copying it (1072–1087). Never place slots
  in the source copy, per-generation destination or worktree. Cleanup stays launcher-owned.
- In `supervisor.rs:389–432,450–489,1510–1536,1629–1630` and `lib.rs:702–717`, pin both
  grants, the runtime root and slot identities before starting Node. Check them across
  generations. Require exact marker contents, private ownership and compatible synthetic
  mode. Carry the stronger grant and expected identities only in authenticated bootstrap.
  No renderer-supplied path or internal selector. Reject incomplete or mixed grants at
  `devShellSidecar.ts:119–137,412–477`. Keep writes unavailable until all checks are wired.
- Extend `scripts/tauri-dev-shell.test.ts:62–109`, `devShellSidecar.test.ts:620–655` and
  `supervisor.rs:2789–2808`. Cover ambient environment, forged marker, wrong owner,
  link substitution, mixed grants, default and imported sessions, restart and shutdown.
- **Validate** with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts src/main/tauri/devShellSidecar.test.ts`,
  `npm run tauri:dev:typecheck` and `cargo test --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml supervisor`.

### Task 2 — Commit a single rejection inside the Settings queue

- Implement the private store using the slot patterns above. Use one preallocated slot
  per proposal with a fixed version, project and proposal binding. Pin descriptors with
  no-follow, regular-file, single-link, owner, mode and identity checks. Verify the root and
  slots before access, before publication and on recovery. Cap each record at 2 KiB.
  Never construct a path from a request or open an operation target.
- Define an explicit commit point. For example, initialize a fixed pending header at launch,
  write a bounded length, payload and checksum behind it, sync, then publish a committed
  byte and sync before acknowledging. Handle short writes. Recover an intact pending
  header with an interrupted unpublished payload as pending. Validate every committed
  record. Fail closed on missing slots, changed pins, impossible states or corruption.
  Never silently reseed on restart. After an ambiguous publication error, reread before
  accepting further decisions. This proof covers sidecar process crashes.
- In `devShellKnowledge.ts:87–168,278–360`, leave `KNOWLEDGE_READS` at six. Add a separate
  guarded write path and merge validated decisions into fresh list copies only when granted.
  Reuse `withKnowledgeSettings` for each list and decision. Keep the active-project check,
  wiki check, pending check, bounded slot update and post-commit emit in one serialized
  operation. Avoid a nested Settings call. Neither the addon nor search policy controls rejection.
- In `devShellSidecar.ts:90–98,759,837–847,894–950,1081–1091,1157–1171,1389` dispatch
  the new command separately, use the authenticated event writer and drain before closing
  descriptors, including setup failure. Commands can overlap. Two attempts for one ID
  must yield one commit, one event and one conflict. Do not change Settings counters.
- Extend `devShellKnowledge.test.ts:76–187,343–347,580–592` and
  `devShellSidecar.test.ts:656–784,934–935`. Cover all wiki/search/provider combinations,
  malformed and oversized reasons, foreign IDs, invalid layers, archived projects, ordering
  against disable and re-enable, independent IDs, no-grant dispatch and exact event envelopes.
  In the new storage tests interrupt before and after publication, drop the acknowledgement,
  reopen on generation two and prove corrupt records fail closed with no replay, link escape or residue.
- **Validate** with `node scripts/vitest-electron.mjs run src/main/tauri/devShellKnowledgeRejections.test.ts src/main/tauri/devShellKnowledge.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellSettings.test.ts`
  and `npm run tauri:dev:typecheck`.

### Task 3 — Enforce the command and event across Rust and the transport

- Keep the base discovery response boolean. Add a private boolean discovery request inside
  the existing broker at `broker.rs:230–269`. Require a null payload and a live main owner.
  Check the stronger grant and registered main feed before a write, even for direct calls.
  Pin the originating sidecar generation, reject stale results and recheck authority after
  the call. Follow `supervisor.rs:639–664,855–886,939–963`. Never retry across generations.
- At `knowledge.rs:11–120,148–166,217–224` preserve exact Tauri 21 manifest equality for
  read-only calls. Add a separate projection for the new mode. Require the two ordered rows
  with exact immutable fields and valid decision metadata. For the write match the requested
  ID and normalized reason. Reject forged fields, mixed states, status drift, changed bodies,
  oversized arrays, private receipts and mismatched dates. Use the existing public projection
  and bounded error boundary. Leave search success and failure counters unchanged.
- In `supervisor.rs:1040–1082,1179–1192,1681–1702,1766–1790,2152` validate the exact
  event and payload in the authenticated reader. Check the stronger grant, active generation,
  process liveness and current main feed. Never fan out to other owners or to a replaced
  channel. Preserve reload replacement, cancellation, teardown and Settings event behavior.
  Do not hold a feed lock across a blocking sidecar request.
- Extend the optional runtime hints in `src/renderer/ipc/transport.ts:15–32`. In the spike
  `src/transport.ts:68–138,233–250,273–287,320–359,381–439,467–490`, discover rejection
  only after exact base grant success. Require exact true, active mode and event readiness
  before invoking. Check admission on subscription **and** delivery, validate the payload,
  and drop stale or malformed frames. Keep blocked calls out of native invoke.
- Extend inline Rust tests near `knowledge.rs:274–388`, `supervisor.rs:3203–3207,3308–3340`
  and `src/transport.test.ts:10–44,190–309,792–889`. Exercise malformed grants, denied
  direct calls, auxiliary windows, pending/failed registration, reload, late generations,
  unsubscribe and disposal. Preserve denial for create, accept and all other Knowledge events.
- **Validate** with `cargo test --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml`,
  `node scripts/vitest-electron.mjs run spikes/tauri-dev-shell/src/transport.test.ts scripts/tauri-dev-shell.test.ts`
  and `npm run tauri:dev:typecheck`.

### Task 4 — Enable only Reject in the existing Review panel

- Follow `TasksPanel.tsx:84–85,248–265,639–810,867–875,929–968,1022–1124,1187–1303`.
  Keep Content first. Use three explicit control states for read-only previews, disposable
  rejection and Electron decisions. Share the proposal display. The new mode shows a
  disposable-session label, a bounded optional reason field with synthetic-only guidance,
  and Reject. It has no approve callback, operation body, link or automatic review navigation.
  Keep reason text local to the form and clear it when leaving the view or losing authority.
- Guard against double submission before the first await. Subscribe to the scoped event
  before the initial read in this mode and detach on teardown. A matching event invalidates
  the affected list and refreshes an open Review after current authorization. Do not
  navigate, preload inactive views or attach Electron's initialization workflow.
- Handle event-before-reply, missing event, missing reply, both lost, timeout and late failure.
  Coalesce refreshes where possible. Resolve uncertainty with a fresh authorized list, even
  if Review closed and reopened while the write was pending. Use the Tauri 21 request
  generation and the project-scoped recovery pattern in
  `src/renderer/features/knowledge/offlineSettingsRecovery.ts:1–16`. Never restore revoked
  rows, clear a newer scope's state or retry automatically. Offer an explicit retry only
  after a fresh read confirms the item remains pending.
- Extend `TasksPanel.test.tsx:997,1289–1342,1451–1486,1687–2054` with those races,
  concurrent clicks, reason bounds, event-only refresh, empty Review, Settings revocation,
  closure, archive and workspace/project change. Preserve the Tauri 21 control-free journey,
  both Electron actions and `SettingsPanel.test.tsx:1040–1173` recovery tests.
- **Validate** with `node scripts/vitest-electron.mjs run src/renderer/features/tasks/TasksPanel.test.tsx src/renderer/features/settings/SettingsPanel.test.tsx spikes/tauri-dev-shell/src/transport.test.ts`
  and `npm run tauri:dev:typecheck`.

### Task 5 — Prove event delivery and recovery in the packaged app

- Add `npm run tauri:dev:knowledge:smoke -- --rejection` using the existing script
  (`scripts/tauri-dev-shell-knowledge-smoke.mjs:7–85`). The no-argument command must
  still run both Tauri 21 cases unchanged. Admit a distinct internal rejection smoke mode
  only with its grant. Update `scripts/tauri-dev-shell.mjs:1915–1936,1986,2133–2137,2170–2172,2311–2352`.
  The current restart check recognizes only mode `1`. Require two observed generations
  and both process barriers for the rejection pass. Preserve the private missing-addon copy.
- Reuse `lib.rs:645–681,705–723`, `broker.rs:1049–1222` and the DOM conventions from
  `knowledge_smoke.js:40–137,188–287`. Add a separate driver and broker branch. Keep
  numeric progress, bounded timeouts, offline network denial, shutdown and ledger checks.
  The supervisor allows one restart per launch (`supervisor.rs:1452–1464`).
- Start with two pending rows. Reject one with a synthetic reason through the actual UI,
  check the typed list and duplicate denial, then reload. Prove wiki disable blocks a direct
  rejection of the remaining row without changing state. Restore access with search off.
  Force one crash, wait for recovery and reopen Review. Confirm one pending row, the first
  persisted decision and no replay. Prove create and accept remain blocked.
- With Review open and idle, reject the second proposal without a reason via the real broker.
  Require the empty state **without** a UI write, reload, tab switch, Settings edit or polling
  the API. This isolates event delivery from local success handling. Require exactly two
  committed transitions and two authenticated change events on the healthy path. Compare
  History, page contents and search results before and after restoring search. Verify
  unchanged source, repository and worktrees, zero residual sessions, owned processes or
  group members. Check that a fresh launch starts with both pending again.
- Use a separate exact marker schema. Extend `scripts/tauri-dev-shell-knowledge-smoke.test.ts:1–65`
  to reject absent, extra, false and cross-mode evidence or wrong counts. Emit only fixed
  status, counts and booleans. Keep fixture data, identifiers, reasons, queries, paths,
  private records and raw frames out of evidence. Report injected failures separately from
  the packaged crash after an acknowledged commit.
- **Validate** in order with `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-knowledge-smoke.test.ts`,
  `npm run tauri:dev:knowledge:parity`, `npm run tauri:dev:knowledge:smoke` and
  `npm run tauri:dev:knowledge:smoke -- --rejection`.

### Task 6 — Verify independently and record the boundary

- Update `spikes/tauri-dev-shell/README.md:194–254`, `spikes/tauri-dev-shell/AGENTS.md:193–221`,
  `src/renderer/app/AGENTS.md:38–53`, `docs/tauri-route-parity.md:228–268` and
  `reports/tauri-settings-parity-audit.md:21–26,49`. Document both commands, disposable
  reason lifetime, event delivery, exclusions, crash recovery and rollback. Quit the
  session and restage without the grant. No data migration or user cleanup is required.
- Have the reviewer inspect grant separation, slot identity, durability, payload validation,
  event ownership, stale UI and evidence privacy. Fix findings with failing regressions
  first. The independent verifier repeats the focused tests, Rust comparison and all three
  packaged cases on final source. Use the repeat launch to verify reset. Independently
  observe process groups and stable source, repository and worktree digests.
- Compare protected inputs against the initial working tree. Record actual counts, deviations,
  test names, limitations and review outcomes. Keep named human security approval for this
  new write and event pending until explicitly given. Do not carry forward Tauri 21 approval.
- **Validate** with the complete gate below. After independent native verification, restage
  the ordinary shell and check that it contains no Knowledge addon.

## Execution Strategy

- **Task shape** Cross-cutting, heightened-scrutiny change to private storage, command
  admission, authenticated events, renderer behavior and packaged verification.
- **Pattern** Evaluator-optimizer with separate review and independent verification.
- **Ownership** A `coder` owns Tasks 1–4 runtime files and inline Rust tests. An independent
  `test-author` owns the adjacent TypeScript tests, including the smoke marker tests.
  The lead owns the packaged launcher integration, DOM driver, broker smoke, docs and report.
  A `code-review` agent examines the integrated boundary. A separate `verifier` reruns evidence.
- **Orchestration** Select team or parallel subagents at implementation time. Agree on
  grant shape, decision record and negative cases first. Run implementation and tests in
  parallel on disjoint files within each task. Complete each task's validation before the
  next. Hand off shared launcher and Rust files to the lead before Task 5. Serialize native
  staging, builds and smokes, including the independent run, because they share resources.
- **Rationale** A hidden control cannot prove direct denial. A local update cannot prove
  event delivery. Independent boundary probes and an event-only UI test cover both gaps.

## Execution Bounds

- Limit each pass to 30 minutes or 40 tool calls, whichever comes first.
- Stop after ten minutes without a verified finding or two failed attempts at the same
  required dependency. Record the blocker, last verified checkpoint and smallest continuation.
- If native arm64 macOS evidence is unavailable, mark it pending. Never substitute a live
  profile, cross-build or simulated run for native evidence.

## Validation Gate

Run the focused checks above and these commands from the repository root. Reuse passing
results from identical final source. Run the independent native checks before the ordinary
restage. Use the pinned prerequisites in the spike README.

```sh
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
cargo fmt --check --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
cargo clippy --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
npm run tauri:dev:knowledge:parity
npm run tauri:dev:knowledge:smoke
npm run tauri:dev:knowledge:smoke -- --rejection
npm run tauri:dev:settings:smoke
npm run tauri:dev:settings:behavior:smoke
npm run tauri:dev:smoke
# Complete the independent native rerun before restaging.
npm run tauri:dev:stage
test ! -e spikes/tauri-dev-shell/src-tauri/resources/dev-shell/basicsearchreplay_rs.node
bash ci/harness-gates.sh
git diff --check
test ! -e src-tauri
```

## Acceptance Criteria

- [x] Only the new standalone opt-in admits rejection and scoped change events. Both
      original Knowledge smoke cases and the default and Settings regressions pass.
- [x] Only active, authorized, pending proposals transition. Two competing submissions
      for one proposal produce one commit and one healthy-feed event. Invalid requests,
      disabled wiki, duplicates and failed pre-commit writes produce neither.
- [x] The real UI offers only Reject in the new mode. Event-only refresh, reason limits,
      empty state, revocation, lost replies, stale responses and teardown are verified.
- [x] Decisions survive reload and one forced restart without replay. A fresh session resets.
      Corrupt or replaced storage fails closed. No fixture, process or group residue remains.
- [x] Rust Anything matches 19 recorded, 150 generated and 32 valid held-out cases with
      zero accepted exceptions and a detected negative control. History, page corpus,
      protected inputs, Electron behavior, frozen contracts and capability set stay intact.
- [x] All blocking gates and `/verify` pass. The evidence includes automated review,
      independent native verification, rollback and named human approval for Tauri 22.
      **Production Tauri remains NO-GO.**

[Implementation evidence](../reports/tauri-22-offline-knowledge-proposal-rejection-event-parity-implementation-report.md)
records the passing gates, automated review, independent native verification and ordinary
restage on December 16, 2026. Sebastian Romero approved the Tauri 22 security boundary
on December 16, 2026, for proposal rejection and change events in disposable profiles only.
**Tauri 22 is complete. Production Tauri remains NO-GO.**
