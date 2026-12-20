# Plan: Tauri 08 — Synthetic Workspace Lifecycle and Event Parity

## Ticket / Feature

Extend the disposable Tauri full-renderer development shell with a launcher-owned, synthetic-only
workspace lifecycle: seven bounded commands, the `workspace:create` and
`workspace:archiveStream` vertical slices, and four workspace events, while preserving Electron,
the frozen shared contracts, the exact minimal Tauri capability set, and the production Tauri
**NO-GO** decision.

## Scope and Decisions

Tauri 08 remains a disposable development-shell experiment. It runs the existing Harness renderer
against one private synthetic Git repository, launcher-created worktrees, a mutable copy of a
synthetic profile, and a copied database. It neither opens nor migrates a live Harness profile.
Tauri 05's production decision remains **NO-GO**, and no root `src-tauri/**` may be created.

### Blocking entry criteria

`/harness-implement` must stop before changing Tauri 08 files unless all of the following are
present, internally consistent, and tied to a full 40-character reviewed commit SHA:

1. Tauri 07's ordinary offline native smoke passed on the real renderer.
2. Tauri 07's opt-in authenticated native smoke passed with the approved read-only fixture and
   ephemeral sidecar-only `gh` credential, including restart reacquisition and zero residue.
3. A named human reviewer approved the Tauri 07 heightened-scrutiny security boundary.
4. An explicitly reviewed baseline commit contains the completed Tauri 01–07 sources, tests,
   evidence, and reports. The commit must be an ancestor of the implementation HEAD; abbreviated
   SHAs, a dirty retrospective manifest, and current-tree-only hashes do not qualify.

Record these facts in a Tauri 07 closure artifact before implementation begins. The current Tauri
07 report says the native smokes, trusted attribution, and human review are pending, so Tauri 08 is
presently **BLOCKED AT ENTRY**. The plan is intentionally implementation-ready once those gates are
closed; it does not waive or fabricate them.

### Exact parity surface

- Add only these commands to the existing Tauri allowlists:
  `project:listBranches`, `project:getCurrentBranch`, `workspace:suggestNames`,
  `workspace:archivePreview`, `workspace:archive`, `workspace:restore`, and
  `workspace:update`.
- Add only the shared streams `workspace:create` and `workspace:archiveStream`; retain the existing
  `pty:open` stream.
- Deliver only `workspace:status`, `workspace:created`, `workspace:updated`, and
  `workspace:archived` through a private event subscription carried by the existing three custom
  Tauri commands. Do not add a fourth Tauri command, a generic Tauri event permission, or an
  untyped renderer event tunnel.
- Keep the existing Tauri commands exactly `dev_shell_invoke`, `dev_shell_stream_start`, and
  `dev_shell_stream_cancel`. No shell, filesystem, dialog, opener, HTTP, SQL, updater, secret-store,
  or raw sidecar capability is granted to the WebView.
- Keep all frozen DTOs in `src/shared/**` unchanged. The phase implements existing contracts; it
  does not append, reorder, rename, or regenerate them.

### Synthetic authority and lifecycle model

- The launcher creates one private session root containing an immutable source fixture, a mutable
  profile copied from it, a synthetic Git repository with no usable remote, and a managed-worktree
  root. Only canonical descendants of these roots are usable.
- The mutable profile is copied once per app session and survives the one permitted Node sidecar
  restart. Each sidecar generation opens the same copied database read-write only after its
  predecessor is reaped. The immutable source profile remains byte-for-byte unchanged and is the
  safety oracle.
- Bootstrap authority consists of fixed synthetic IDs and canonical launcher-created roots. Paths
  stored in SQLite are data, never authority. On every generation the sidecar reconstructs the
  workspace registry from the copied database, independently checks each active path is beneath the
  managed root and registered by Git against the synthetic repository, and rejects/quarantines any
  mismatch. No renderer or database value may select a repository, profile, or arbitrary path.
- Use a Tauri-only recoverable profile-owner marker/lock. Recovery may remove only the exact
  regular, non-symlink marker for the verified-dead prior generation after Rust has reaped its
  process group. There is never more than one database writer.
- Lifecycle operations use a private, atomically written operation journal beneath the launcher
  root. Journal entries contain bounded synthetic IDs and relative names, not absolute paths,
  tokens, DTOs, command output, or user content. Startup reconciliation either completes a
  committed intent or compensates an uncommitted Git/filesystem change before accepting requests.
  No production schema change is needed.
- The dynamic PTY workspace registry is updated only after lifecycle commit: add after create or
  restore, remove and close owned PTYs before archive. A sidecar restart rebuilds the registry from
  independently verified Git/DB state.

### Bounded behavior

- `project:listBranches` and `project:getCurrentBranch` inspect cached local refs in the synthetic
  repository only. They never fetch, contact a remote, or trust a project path from SQLite.
- `workspace:suggestNames` uses the existing pure naming/port semantics against only the copied
  database and bounded synthetic branch input.
- Creation supports only the fixed synthetic project, explicit `location: 'worktree'`, and explicit
  `sourceKind: 'branch'`. The branch source and `baseBranch` must identify validated cached local
  refs. Reject omitted/`none`, PR,
  issue, Jira, project-location, caller-path, arbitrary environment, and setup-script inputs before
  Git runs. Derive the branch and worktree path beneath the managed root; never accept either as a
  path authority.
- Creation ordering is deterministic: local-only `fetching` phase → `worktree` phase and owned Git
  worktree/branch → `port` phase → database commit → `workspace:created` event → `created` stream
  chunk → end. No `setup`/`setupLog` frame is emitted and no setup command runs.
- `workspace:archivePreview` computes the real synthetic-worktree dirty state and grants a
  short-lived, owner-bound, one-use preview lease keyed by a Git-state fingerprint. Both
  `workspace:archive` and `workspace:archiveStream` require and immediately revalidate that lease.
  A dirty worktree may be archived only after the existing renderer shows the preview and the same
  owner confirms through the ensuing call; unpreviewed deletion and any state change after preview
  fail closed.
- Archive closes owned PTYs/processes before removing an owned registered worktree. It never runs an
  archive script. After the database commit it emits `workspace:archived` exactly once, then the
  archive stream emits its terminal chunk and ends.
- Restore derives the path under the managed root, verifies the existing branch, adds the worktree,
  commits the copied database, updates the PTY registry, and emits the status event. A database
  failure or pre-commit cancellation removes the newly added worktree; crash recovery follows the
  same intent record.
- Update accepts only the frozen request keys and bounded values. A branch rename that is followed
  by database failure is renamed back; a failed rollback is a fatal consistency error handled by
  startup reconciliation. Emit `workspace:status` after a committed status change and
  `workspace:updated` once after the complete committed update, in that order.
- Store canonical worktree paths only inside the private copied database/authority registry. Before
  any workspace DTO crosses to the WebView through existing reads, commands, streams, or events,
  project path fields to stable non-authoritative synthetic sentinels. The renderer can select
  workspace IDs but never learns or supplies executable filesystem authority.
- Cancellation is owner-scoped and idempotent. Before the documented commit point it aborts pending
  work and compensates owned effects. After a database commit/destructive commit point it finishes
  reconciliation to a consistent terminal state but stops sending chunks to the cancelled sink.
  Mutation streams are never replayed after a sidecar crash.
- Event subscriptions are window-owned, bounded, and registered eagerly before lifecycle controls
  become ready. Rust validates the exact four event names and payload shapes, rejects stale
  generation frames, preserves the subscription across the one allowed sidecar restart, and drops
  it on reload/window close. Events are not replayed; after a crash the renderer's existing reads
  reconcile current state.

Explicitly unsupported in Tauri 08: `project:add`, `project:remove`, project cloning/import,
directory pickers, live profile/repository selection, PR/issue/Jira-seeded creation, project-mode
workspace creation, arbitrary setup/archive scripts, caller-controlled environment or paths,
external apps/browser opening, GitHub mutations/connect/logout, production credentials, generic
Git/filesystem/SQL commands, production profile ownership, and production release/update work.

## Affected Files

### Read before implementing

- `AGENTS.md:1-45`, `.claude/rules/security.md`, `.claude/rules/architecture.md`, and
  `.claude/rules/conventions.md` — frozen contracts, sandboxing, typed errors, Git/filesystem/DB/PTY
  heightened scrutiny, test rules, and Definition of Done.
- `src/main/workspace/AGENTS.md` and `spikes/tauri-dev-shell/AGENTS.md` — production workspace
  invariants and disposable-shell confinement.
- `plans/tauri-migration-plan.md:23-56,150-340` — approved migration boundary, promotion blockers,
  and prohibition on premature production-shell work.
- `reports/tauri-07-github-read-parity.md` and
  `reports/tauri-07-github-read-parity-implementation-report.md` — current Tauri 07 closure state;
  every blocking `PENDING` named above must become independently evidenced `PASS` first.
- `src/shared/ipc.ts:173-198,216-265,553-579,1088-1162,1181-1189` — existing command, event, and
  stream contracts. Read only; no edits are expected.
- `src/main/ipc/register.ts:1522-1604,2512-2605` — Electron stream and command orchestration used as
  parity reference, including the network fetch and broad behaviors the Tauri adapter must omit.
- `src/main/ipc/events.ts:1-42` and `src/main/ipc/stream.ts:1-210` — event/stream lifecycle analogues;
  do not import Electron-specific objects into the sidecar.
- `src/main/workspace/index.ts:187-225,232-577,659-824,835-1030` and
  `src/main/workspace/index.test.ts:637-817,823-931,969-1125` — production create/update/archive/
  restore ordering, dirty-worktree, compensation, and event expectations to mirror narrowly.
- `src/main/git/index.ts:740-1129,1244-1290,2076-2105` — existing Git semantics. Do not expose its
  broad surface or add a renderer-controlled generic Git route.
- `src/main/db/repos/projects.ts`, `src/main/db/repos/workspaces.ts`, and their tests — typed
  repository APIs and transaction boundaries against the copied database.
- `src/main/tauri/devShellSidecar.ts:19-63,81-356,399-478,629-710` and its tests — authenticated
  bootstrap, current per-generation read-only snapshot, route composition, streams, and shutdown
  that must become one-session mutable without weakening prior routes.
- `src/main/tauri/devShellPty.ts` and its tests — fixed bootstrap workspace map, PTY ownership,
  cancellation, restart, and close behavior to extend with a private dynamic registry.
- `spikes/tauri-dev-shell/src/transport.ts:17-164` and its tests — closed renderer command/stream
  tables and currently inert `onEvent` implementation.
- `spikes/tauri-dev-shell/src-tauri/src/protocol.rs:1-150`, `broker.rs:19-160,316-650`,
  `supervisor.rs:90-110,240-435,570-650,900-1050`, and `lib.rs:1-130` — frame kinds, exact route
  validation, single-kind stream ownership, restart cleanup, and private real-renderer smoke driver.
- `scripts/tauri-dev-shell.mjs:28-160,393-555` and its tests — launcher-owned fixture/profile/repo,
  current seeded worktree, launch environment, marker handling, and cleanup.
- `scripts/tauri-dev-shell-stage.mjs` and its tests — sidecar bundle closure, Electron-import audit,
  and staged runtime inventory.
- `src/renderer/features/sidebar/NewWorkspaceDialog.tsx:250-345,423-500`,
  `src/renderer/stores/workspaceCreation.ts:1-90`,
  `src/renderer/features/workspace/actions.ts:1-35`,
  `src/renderer/stores/workspaceArchive.ts:1-90`, and
  `src/renderer/features/sidebar/hooks.ts:61-175` — the existing UI flows and event-cache ownership;
  production renderer code should not be forked or changed.

### Modify

- `spikes/tauri-dev-shell/AGENTS.md` and `README.md` — freeze the exact route/event manifest,
  stable mutable-session authority, commit points, preview lease, reconciliation, unsupported
  surface, evidence privacy, and non-promotion statement.
- `src/main/tauri/devShellSidecar.ts` and its tests — open the launcher-owned mutable copied profile
  under recoverable single-writer ownership, compose the lifecycle adapter, dispatch exact commands
  and streams, emit authenticated event frames, cancel/close pending work, and acknowledge shutdown
  only after DB/Git/journal settlement.
- `src/main/ipc/readModelRoutes.ts` and its tests — if necessary, accept an optional Tauri-only DTO
  projector injected by the sidecar so existing workspace reads return non-authoritative sentinel
  paths; its default path and all Electron output remain unchanged.
- `src/main/tauri/devShellPty.ts` and its tests — replace the immutable bootstrap map with an
  internally mutable, canonical registry that lifecycle commits can add/remove and restart can
  rebuild; close workspace PTYs before archive.
- `spikes/tauri-dev-shell/src/transport.ts` and its tests — add only the seven commands and two
  streams, implement typed exact-four-event subscriptions over the private broker registration,
  and reject unsupported lifecycle/Git/GitHub routes before Rust.
- `spikes/tauri-dev-shell/src-tauri/src/protocol.rs` — add bounded authenticated event frames and
  lifecycle stream metadata without weakening sequence, generation, HMAC, or directional size
  checks.
- `spikes/tauri-dev-shell/src-tauri/src/broker.rs` — add exact command/stream request validators,
  keep the three-command capability boundary, establish the private event channel, and extend
  negative route tests.
- `spikes/tauri-dev-shell/src-tauri/src/supervisor.rs` — support typed PTY/create/archive stream
  targets, owner-scoped cancellation, exact event forwarding, stable session-profile reuse across
  one restart, verified-dead owner-marker recovery, and deterministic shutdown/reconciliation.
- `spikes/tauri-dev-shell/src-tauri/src/lib.rs` — extend the private fixed real-renderer smoke driver
  for lifecycle/event observations; do not add a renderer-callable automation route.
- `scripts/tauri-dev-shell.mjs` and its tests — create/checkpoint the immutable fixture, copy the
  mutable session profile once, construct a no-remote synthetic repository and managed-worktree
  root, pass only canonical private authority, and verify cleanup.
- `scripts/tauri-dev-shell-stage.mjs` and its tests — stage the lifecycle module/dependencies and
  keep rejecting Electron, shell plugins, production paths, unmanaged native modules, and dynamic
  runtime imports.
- `scripts/tauri-dev-shell-smoke.mjs` and its tests — update route/event counts and validate the
  privacy-safe lifecycle marker while retaining strict port, process-tree, and temporary-root
  residue checks.
- `ci/tauri-dev-shell-gates.sh` — include Tauri 08 deterministic tests and the new lifecycle gate,
  without weakening Tauri 06/07 gates.
- `scripts/tauri-baseline-inventory.mjs` and its tests — require the reviewed Tauri 01–07 commit as
  provenance and permit only the documented Tauri 08 change set; never regenerate historical proof
  from the dirty implementation tree.
- `package.json` and `vitest.config.ts` — add the bounded lifecycle smoke/gate scripts and explicit
  script-test inclusion; no production dependency or shared-contract change is expected.
- `docs/tauri-route-parity.md` — append the exact development-only commands, streams, events,
  constraints, and remaining production gaps.

### Create

- `src/main/tauri/devShellWorkspace.ts` — Electron-neutral lifecycle adapter, exact validators,
  narrow injected DB/Git/registry/event ports, preview leases, operation journal, commit points,
  compensation, startup reconciliation, and deterministic close.
- `src/main/tauri/devShellWorkspace.test.ts` — deterministic and real temporary Git/SQLite tests for
  all routes, stream ordering, events, cancellation boundaries, crash states, dirty protection,
  compensation, path attacks, restart, and shutdown.
- `scripts/tauri-dev-shell-workspace-smoke.mjs` and `.test.ts` — native real-renderer lifecycle
  smoke runner, privacy-safe evidence parser, source-fixture digest check, external PID/worktree/
  owner/journal/temp-root residue probes, and failure-path cleanup.
- `ci/tauri-workspace-lifecycle-gates.sh` — hard entry-gate validation plus deterministic Node,
  Rust, transport, renderer, native smoke, privacy, baseline, and residue checks.
- `reports/tauri-08-workspace-lifecycle-event-parity.md` — entry evidence, route/event matrix,
  cancellation/order/crash/compensation/native/residue results, review states, and explicit
  production **NO-GO**.
- `reports/tauri-08-workspace-lifecycle-event-parity-implementation-report.md` — implementation
  results, deviations, tests, behavior evidence, review/verification, residual risks, and next-phase
  recommendation.

Do not modify `src/shared/**`, `src/preload/**`, Electron's `src/main/ipc/register.ts`, production
workspace/Git semantics, production profile paths, release/update configuration, or prior Tauri
evidence except the explicit Tauri 07 closure record completed before this phase. Do not create root
`src-tauri/**`, accept live paths, add a generic capability, or silently relax an unsupported route.

## Ordered Tasks

### Task 1 — Enforce the Tauri 07 closure and reviewed-baseline entry gate

- **What:** Before any implementation edit, require a Tauri 07 closure record containing both
  native smoke verdicts and privacy-safe artifact digests, the named human security approval, and a
  full reviewed baseline commit. Verify the commit exists, is an ancestor of HEAD, contains the
  listed Tauri 01–07 paths/reports, and matches the approved closure digests. Extend the inventory
  validator so later checks distinguish the reviewed baseline from the allowlisted Tauri 08 diff.
  If any check fails, write no Tauri 08 implementation and report the exact missing artifact.
- **Pattern:** `reports/tauri-07-github-read-parity.md` and `scripts/tauri-baseline-inventory.mjs` —
  retain their truthful pending states and current-tree inventory checks, but add commit-backed
  provenance rather than treating a regenerated manifest as history.
- **Gotcha:** The present report is incomplete: deterministic gates do not substitute for native
  behavior, a human approval, or historical attribution. Never commit, approve, or invent these on
  the user's behalf.
- **Validate:** `bash ci/tauri-workspace-lifecycle-gates.sh --entry-only`

### Task 2 — Freeze authority, ordering, recovery, and evidence contracts

- **What:** Update the spike agreement, README, and parity matrix with the exact seven commands,
  three total streams, four events, exact rejected surface, input grammars, operation commit points,
  event/chunk order, preview-lease semantics, single-restart recovery matrix, shutdown barriers,
  marker/report schema, and production NO-GO. Document that UI behavior is supplied by the existing
  renderer and that stored paths never grant authority.
- **Pattern:** `spikes/tauri-dev-shell/AGENTS.md` and the Tauri 07 manifest sections — privileged
  authority and privacy limits are frozen before code.
- **Gotcha:** The copied database is mutable state, not a second source of filesystem authority.
  Do not describe eventual consistency loosely; name the pre/post-commit outcome for create,
  archive, restore, and rename.
- **Validate:** `rg -n "project:listBranches|workspace:create|archiveStream|workspace:status|preview lease|commit point|reconciliation|NO-GO" spikes/tauri-dev-shell/{AGENTS.md,README.md} docs/tauri-route-parity.md`

### Task 3 — Build the stable launcher-owned mutable session fixture

- **What:** Change the launcher/bootstrap so it checkpoints and closes the synthetic seed database,
  copies it once into a private mutable session profile, creates the synthetic no-remote repository
  and managed-worktree root, and passes canonical roots plus fixed IDs through Rust without exposing
  them to the WebView. Keep the source fixture immutable and digest it before/after. Add hostile
  tests for symlinks, hard links where relevant, traversal, swapped roots, forged DB paths, remotes,
  permissions, and failed partial setup. Define cleanup ownership for every created path/process.
- **Pattern:** `scripts/tauri-dev-shell.mjs:393-555` and the current Rust bootstrap validation — keep
  launcher-owned temporary authority and fail-closed canonicalization, replacing per-generation
  disposable DB state only where lifecycle persistence requires it.
- **Gotcha:** Copying a live WAL database with ordinary file copies is invalid. Use the existing
  WAL-safe snapshot/backup pattern after a checkpoint, and never reopen the immutable source as the
  mutation target.
- **Validate:** `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts src/main/tauri/devShellSidecar.test.ts`

### Task 4 — Implement the Tauri-only workspace lifecycle domain and recovery journal

- **What:** Add `devShellWorkspace.ts` with exact request validators and narrow injected ports for
  the copied repositories, fixed-argv/no-shell Git operations, clock/IDs, dynamic PTY registry,
  events, and atomic journal. Implement cached branch reads, current branch, suggestions, create,
  preview/lease, archive, restore, and update. Define and test compensation for every pre-commit
  cancellation/failure, especially created worktree/branch deletion, restored worktree removal, and
  branch rename rollback. Reconcile every journal state on generation startup before readiness and
  project real path fields to non-authoritative sentinels on every renderer-bound DTO.
- **Pattern:** `src/main/workspace/index.ts:245-577,659-1030` and its real Git tests — mirror the
  domain semantics and frozen DTOs, but omit network, caller paths, project mode, external process
  discovery, and arbitrary scripts.
- **Gotcha:** Do not directly import Electron-bound paths/events or instantiate the production
  `WorkspaceManager` with broader authority. Git arguments must remain fixed arrays; names/branches
  need length/character checks and derived descendant validation. No operation may cross the
  synthetic repository or managed root.
- **Validate:** `node scripts/vitest-electron.mjs run src/main/tauri/devShellWorkspace.test.ts src/main/workspace/index.test.ts`

### Task 5 — Add cancellation, dirty protection, deterministic ordering, and event ownership tests

- **What:** Independently author tests covering each operation at validation, Git, pre-DB,
  post-DB, event, chunk, cancellation, crash, and close barriers. Prove create and archive stream
  order, one terminal outcome, no replay, stale-generation rejection, owner isolation, one-use
  preview leases, dirty and changed-after-preview rejection, exact event count/order, rename/restore
  compensation, journal recovery, and bounded listener/lease/journal cleanup. Include injected
  failures for DB commits, Git commands, event sinks, cancelled channels, and fatal compensation.
- **Pattern:** `src/main/workspace/index.test.ts:637-817,823-931,969-1125` plus current PTY stream
  cancellation tests — use real temporary Git where filesystem truth matters and injected ports for
  deterministic barrier placement.
- **Gotcha:** A mocked `git status` alone cannot prove worktree confinement or dirty protection.
  Conversely, native timing alone is not deterministic enough to prove every commit boundary; use
  both test levels.
- **Validate:** `node scripts/vitest-electron.mjs run src/main/tauri/devShellWorkspace.test.ts src/main/tauri/devShellPty.test.ts`

### Task 6 — Compose lifecycle routes and mutable ownership in the Node sidecar

- **What:** Open the stable copied database read-write only after acquiring the generation owner,
  reconcile the journal, rebuild the verified registry, and then report ready. Add the exact command
  dispatchers and create/archive stream controllers. Emit authenticated, bounded exact-four event
  frames. On cancellation/close abort queued work, honor commit boundaries, await Git/DB/event
  settlement, close PTYs and the database, release the exact marker, clear sensitive/in-memory
  state, and only then send `shutdown_ack`.
- **Pattern:** `src/main/tauri/devShellSidecar.ts:399-478,629-710` — preserve authenticated framing,
  content-free typed errors, prior read/GitHub routes, and close barriers while replacing the
  read-only per-generation session for this fixture.
- **Gotcha:** A sidecar crash must not restore the original database or delete the stable profile.
  Rust may recover a stale marker only after verified process-group death. Do not emit absolute
  paths, Git stderr, journal bodies, or request payloads in errors/logs.
- **Validate:** `node scripts/vitest-electron.mjs run src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellWorkspace.test.ts src/main/tauri/devShellPty.test.ts`

### Task 7 — Extend the Rust protocol, broker, supervisor, and event multiplexer

- **What:** Add exact validators for the seven commands and two lifecycle streams; refactor stream
  targets into typed PTY/create/archive ownership without a generic route. Carry a private
  event-subscription registration through the existing stream-start command, retain it per window
  across one sidecar restart, validate exact event payloads and generation, and forward only to the
  owner. Keep lifecycle streams failed exactly once and unreplayed on crash. Reap the old process
  and recover its marker before restarting against the same session profile. Extend shutdown to
  wait for reconciliation, stream/event teardown, process-group death, and profile close.
- **Pattern:** `broker.rs:19-160`, `supervisor.rs:90-110,240-435,570-650`, and current PTY
  backpressure/ownership tests — make target kinds explicit and retain the existing authentication,
  sequence, bounds, one-restart circuit breaker, and three-command capability set.
- **Gotcha:** Workspace event traffic is not PTY traffic: it gets no byte-credit protocol, cannot
  select an arbitrary event name, and must not survive a window owner. Never replay a mutation or
  synthesize a success after restart.
- **Validate:** `cargo fmt --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --check && cargo clippy --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --all-targets -- -D warnings && cargo test --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml`

### Task 8 — Wire the existing renderer through the runtime-neutral transport

- **What:** Extend only the disposable transport tables for the seven commands and two streams.
  Implement `onEvent` with one eagerly established, window-owned private subscription that
  dispatches the four typed shared events and removes backend registration when no longer owned.
  Exercise the existing New Workspace dialog, workspace cards/actions, stores, and query-cache
  hooks without forking production workspace UI. Add renderer/transport tests for branch-only
  creation, lifecycle progress, event-driven cache updates, preview/dirty errors, restore, rename,
  and unsupported PR/issue/project/script/external routes.
- **Pattern:** `spikes/tauri-dev-shell/src/transport.ts:17-164`,
  `src/renderer/features/sidebar/hooks.ts:61-175`, and the current IPC transport mock — preserve the
  typed `IpcTransport` contract and existing UI ownership.
- **Gotcha:** Do not import Tauri APIs into `src/renderer/**`, special-case the UI by runtime, or add
  optimistic duplicate events. Subscription readiness must precede any mutation that can emit.
- **Validate:** `node scripts/vitest-electron.mjs run spikes/tauri-dev-shell/src/transport.test.ts src/renderer/features/sidebar/NewWorkspaceDialog.test.tsx src/renderer/features/sidebar/hooks.test.tsx src/renderer/stores/workspaceCreation.test.ts src/renderer/stores/workspaceArchive.test.ts`

### Task 9 — Prove native real-renderer lifecycle, crash recovery, shutdown, and zero residue

- **What:** Extend the private internal smoke driver and add a bounded native runner. Through the
  real renderer, list branches, create a branch workspace, observe ordered progress/event/cache
  state, open/close a PTY, update/rename, protect a deliberately dirty worktree, clean and archive,
  restore, exercise the alternate archive command/stream as appropriate, and end with only the
  fixture's declared state. Inject one sidecar crash at a documented pre- or post-commit barrier,
  verify one restart and state reconciliation, then close normally and by hostile interruption.
  Externally prove source digest unchanged, journal/owner markers cleared, worktree registry pruned,
  database/PTY handles closed, all PID/PGIDs dead, and the private session root removed.
- **Pattern:** Existing `run_internal_smoke`, `scripts/tauri-dev-shell-smoke.mjs`, and Tauri 03/04
  lifecycle residue ledgers — keep automation private and evidence independently observable.
- **Gotcha:** Reports/markers may contain route/event counts, booleans, bounded timing buckets, and
  safe source/artifact digests only. They must not contain workspace/branch names, paths, Git
  output/status content, DTOs, event payloads, PIDs, tokens, repository coordinates, or user data.
- **Validate:** `npm run tauri:dev:workspace:smoke && bash ci/tauri-workspace-lifecycle-gates.sh --native-evidence`

### Task 10 — Run regression, privacy, baseline, review, and verification gates

- **What:** Stage/package the disposable shell, audit its import/capability closure, run focused and
  full Electron regressions, scan reports/markers for forbidden fields and sentinels, compare the
  final diff to the reviewed Tauri 01–07 commit allowlist, and confirm no root `src-tauri/**` exists.
  Write both Tauri 08 reports with actual commands/counts/artifact digests and explicit
  PASS/FAIL/PENDING states. Obtain independent code review, verifier evidence, and named human
  security review for the Git/filesystem/DB/process boundary before declaring the phase complete.
- **Pattern:** `ci/tauri-github-read-gates.sh`, `ci/harness-gates.sh`, and the Tauri 07 evidence
  reports — deterministic tests first, native proof second, independent judgments last.
- **Gotcha:** A locally green test suite is not phase completion. Native crash/residue proof,
  commit-backed baseline attribution, and human approval are blocking; production remains NO-GO
  even when Tauri 08 passes.
- **Validate:** `bash ci/tauri-workspace-lifecycle-gates.sh && bash ci/harness-gates.sh && git diff --check && test ! -d src-tauri`

## Execution Strategy

*How `/harness-implement` should build this. `/harness-implement` reads this verbatim.*

- **Task shape:** Cross-cutting, high-stakes process/PTY + Git/filesystem + SQLite + Rust/WebView
  boundary with independently separable lifecycle-domain, broker/runtime, and renderer/evidence
  modules.
- **Pattern:** parallelization for non-overlapping implementation modules, followed by mandatory
  evaluator-optimizer review and independent completion verification.
- **Agents:** coder (launcher + Node lifecycle/DB/Git; owns `src/main/tauri/**` and launcher files) ·
  coder (Rust protocol/broker/supervisor; owns `spikes/tauri-dev-shell/src-tauri/**`) · coder
  (transport/UI tests/smoke/docs; owns transport, smoke, CI, docs) · test-author (independent
  cancellation/crash/compensation tests after interfaces settle) · code-review (heightened security
  and quality) · verifier (acceptance evidence and adversarial completion check).
- **Orchestration:** Prefer a team only if the runtime supports it; otherwise use parallel
  subagents with the ownership boundaries above. Task 1 is sequential and blocking. Tasks 3–4
  establish interfaces before Tasks 6–8 fan out. The test-author works from the frozen contracts,
  not the implementation's happy path. Run code-review and verifier independently after integration;
  retain mandatory named human security review.
- **Coordination:** No agent may edit `src/shared/**`, production Electron IPC/workspace files, or a
  file owned by another implementation agent. Integrate at the sidecar/protocol interfaces only,
  and rebase test expectations on concurrent edits rather than reverting them.

## Validation Gate

```bash
bash ci/tauri-workspace-lifecycle-gates.sh --entry-only
node scripts/vitest-electron.mjs run \
  src/main/tauri/devShellWorkspace.test.ts \
  src/main/tauri/devShellSidecar.test.ts \
  src/main/tauri/devShellPty.test.ts \
  spikes/tauri-dev-shell/src/transport.test.ts \
  scripts/tauri-dev-shell.test.ts \
  scripts/tauri-dev-shell-stage.test.ts \
  scripts/tauri-dev-shell-smoke.test.ts \
  scripts/tauri-dev-shell-workspace-smoke.test.ts
cargo fmt --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --check
cargo clippy --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
bash ci/tauri-workspace-lifecycle-gates.sh
npm run tauri:dev:workspace:smoke
bash ci/tauri-workspace-lifecycle-gates.sh --native-evidence
bash ci/harness-gates.sh format lint typecheck
bash ci/harness-gates.sh
git diff --check
test ! -d src-tauri
```

## Acceptance Criteria

- [x] Tauri 07 offline and authenticated native smokes, named human security approval, and the full
  reviewed Tauri 01–07 baseline commit are verified before the first Tauri 08 implementation edit.
- [x] The existing renderer can use exactly the seven requested commands, `workspace:create`,
  `workspace:archiveStream`, and the four requested events in the disposable Tauri shell.
- [x] Every other newly considered lifecycle/Git/filesystem/project/GitHub/external-app route is
  rejected in the renderer transport, Rust broker, and Node dispatcher before side effects.
- [x] Creation is branch-only in the fixed synthetic project/worktree root; PR/issue/Jira/project
  modes, arbitrary scripts, caller paths/environment, remotes, live profiles, and production
  credentials cannot be reached.
- [x] The immutable source fixture is unchanged; the mutable copied profile persists across exactly
  one sidecar restart with single-writer ownership and is destroyed at session end.
- [x] Paths stored in SQLite confer no authority; every active workspace is independently verified
  as an owned registered worktree under the canonical managed root before use.
- [x] Create/archive stream progress and lifecycle events have deterministic documented ordering,
  exact ownership, one terminal result, no replay, stale-generation rejection, and bounded cleanup.
- [x] Cancellation at each pre-commit barrier compensates owned Git/filesystem effects; post-commit
  cancellation/crash finishes reconciliation without duplicating events/chunks or corrupting state.
- [x] Dirty worktrees cannot be archived without the existing preview/confirmation flow; preview
  leases are owner-bound, short-lived, single-use, revalidate unchanged Git state, and are cleared
  on restart/close.
- [x] Restore and branch rename failures/crashes are compensated or recovered to one verified
  Git/DB state before readiness.
- [x] Archive closes owned PTYs/processes before removal, and lifecycle changes update/rebuild the
  private PTY path registry without granting renderer path authority.
- [x] Native real-renderer evidence demonstrates create, update/rename, dirty protection, archive,
  restore, event/cache parity, one crash/restart, deterministic shutdown, and zero process,
  worktree, journal, lock, database, or temporary-root residue.
- [x] Evidence markers and reports pass privacy scans and contain no paths, names, Git output,
  payloads, credentials, repository coordinates, PIDs, environment values, or user content.
- [x] Electron behavior and tests remain green; `src/shared/**`, preload hardening, production
  workspace/Git behavior, release/update files, and earlier evidence remain unchanged outside the
  reviewed/allowlisted Tauri 08 diff.
- [x] The Tauri capability set remains exactly three custom commands; no production root
  `src-tauri/**` exists and production Tauri remains **NO-GO**.
- [x] Focused and full validation gates pass, independent code review and verifier verdicts are
  recorded, and a named human approves the heightened-scrutiny boundary.
