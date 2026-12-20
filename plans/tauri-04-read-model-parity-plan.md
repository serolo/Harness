# Plan: Tauri 04 — Copied-Profile Read Model and Route-Parity Spike

## Ticket / Feature

Build the next bounded Tauri migration proof: snapshot a synthetic Electron-format profile with
WAL-safe SQLite semantics, open only the disposable copy in a packaged Node sidecar, and prove
Electron/Tauri parity for the existing `app:ping`, `project:list`, `workspace:list`, and
`workspace:get` contracts without promoting a production Tauri runtime or touching live user data.

## Scope and Decisions

This is the final data/route-extraction readiness child before production `src-tauri/**` work. It
consumes the reviewed Tauri 02 transport and Tauri 03 sidecar patterns, but creates a sibling
`spikes/tauri-read-model/` so those evidence artifacts remain stable.

- Extract exactly four existing read-only command handlers into an Electron-neutral table:
  `app:ping`, `project:list`, `workspace:list`, and `workspace:get`.
- Make Electron's existing `registerIpc()` delegate those four routes to the extracted handlers.
  The current Electron application remains authoritative and all other handlers stay untouched.
- Run the same handlers in the packaged Node sidecar against a private copy of a seeded
  Electron-format profile. The WebView never supplies or receives a profile/DB path.
- Snapshot with SQLite's online backup mechanism from an explicitly opened source connection. Never
  raw-copy `app.db` while WAL/SHM may contain committed rows.
- Keep the source fixture open and deliberately WAL-resident during snapshot; prove committed rows
  reach the destination and source DB/WAL/settings/secret-fixture bytes and logical content remain
  unchanged.
- Open the destination read-only, do not run migrations, and reject an old/new/unknown schema with a
  bounded `migration_required` category. No schema change or migration belongs in this phase.
- Use a private destination-owner lease plus the Tauri 03 process-group owner. A second sidecar or
  connection must fail closed; crash recovery must reap the old group and release ownership before
  a fresh authenticated generation opens the copy.
- Use the existing frozen command/DTO declarations. Do not add, remove, reorder, or reinterpret any
  `src/shared/**` entry. Project responses must explicitly strip the main-only `directoryName` field.
- The route broker is a closed four-route allowlist with exact runtime input narrowing, bounded
  payloads, authenticated framing, content-free errors, and no arbitrary SQL/path capability.
- The spike UI may call the production-shaped route table through a spike-local Tauri adapter. It
  must not modify feature UI or expose shell, filesystem, SQL, secret-store, or raw sidecar handles.
- Packaged arm64 execution is required. x64 remains pending matching hardware and must not be
  inferred from staging or cross-build success.

Out of scope: live profile discovery/opening; production DB ownership or migration; DB writes; Git,
worktree, PTY, process, harness, event, or stream routes; credentials or Electron `safeStorage`;
updater/signing identity/notarization; production `src-tauri/**`; full renderer integration; route
parity beyond the four named commands; performance conclusions; Windows/Linux; and Electron removal.

The phase may pass as copied-data and route-extraction evidence while production promotion remains
**NO-GO** pending the controlled Electron/Tauri baseline, x64 package execution, production signing
and notarization, and required human reviews.

## Affected Files

### Read before implementing

- `AGENTS.md:1-45` — frozen shared contract, native modules, DB migration rule, and Definition of
  Done.
- `.claude/rules/security.md:1-35` — IPC, DB, filesystem, process, and packaging heightened-scrutiny
  rules.
- `.claude/rules/architecture.md:1-33` — current Electron trust zones and typed IPC funnel.
- `docs/adr/tauri-migration.md:24-117` — accepted sidecar-first model, isolated beta data,
  exclusive DB ownership, budgets, and rollback policy.
- `plans/tauri-migration-plan.md:233-263,265-284` — readiness Task 5, bounded-child requirement, and
  production shell/sidecar gates.
- `reports/tauri-01-definition-baseline-implementation-report.md:1-75` — controlled arm64 Electron
  medians remain pending and cannot be fabricated in this phase.
- `reports/tauri-02-shell-transport-spike.md:11-67` — closed broker/capability pattern and human
  review limitation.
- `reports/tauri-03-sidecar-runtime-spike.md:1-124` — authenticated sidecar, native ABI, PTY,
  lifecycle, signing, and remaining promotion blockers.
- `src/shared/ipc.ts:196-261` and `src/shared/models.ts:21-58` — existing frozen route and DTO
  contracts; do not modify.
- `src/main/index.ts:284-380,1179-1230,1240-1345` — full `AppContext` assembly/startup/shutdown that
  is deliberately not extracted in this slice.
- `src/main/context.ts:56-116` — service graph showing why full-context extraction is out of scope.
- `src/main/ipc/CLAUDE.md:1-35` — typed error boundary and command/stream invariants.
- `src/main/ipc/register.ts:953-1010,2294-2314,2409-2473,2574-2579` — current error wrapper and the
  four handlers to delegate.
- `src/main/db/index.ts:1-52` — current explicit-path seam still coupled to Electron `paths.ts`.
- `src/main/db/migrations/index.ts:42-130` — current schema version and migration ordering; the
  read-only copy must check, never mutate.
- `src/main/db/repos/projects.ts:26-89` — project mapping/list behavior and main-only
  `directoryName` field to strip at the boundary.
- `src/main/db/repos/workspaces.ts:63-162` — workspace mapping, get, and project-list ordering.
- `src/main/workspace/index.ts:579-582,826-833` — existing get/list semantics and archived filter.
- `src/main/paths.ts:25-84,276-294` — Electron-coupled data roots; no live root is used by the
  sidecar.
- `src/main/db/index.test.ts:28-185` — real SQLite fixture/migration/ABI test pattern.
- `src/preload/index.ts:74-198` and `src/renderer/ipc/index.ts:27-107` — unchanged public Electron
  error and renderer-call behavior.
- `spikes/tauri-shell/src/transport.ts:23-185` and
  `spikes/tauri-shell/src-tauri/src/broker.rs:17-25,146-187` — Tauri typed adapter and closed broker
  patterns.
- `spikes/tauri-sidecar/AGENTS.md` and
  `spikes/tauri-sidecar/src-tauri/src/supervisor.rs:25-119` — authenticated readiness, limits,
  lifecycle, and content-free failure patterns.
- `scripts/tauri-sidecar-stage.mjs:591-638` — production-entry closure staging without root native
  mutation.
- `scripts/benchmark-desktop.ts:43-106,147-155` — privacy-safe isolated profile/process-tree
  patterns and the still-Electron-only Tauri benchmark gap.

### Modify

- `src/main/db/index.ts` — preserve `openDb()` while delegating explicit-path native construction to
  an Electron-neutral module.
- `src/main/db/migrations/index.ts` — export a derived latest schema version/probe without changing
  or reordering any migration.
- `src/main/ipc/register.ts` — delegate only the four selected commands to the shared read-model
  route table while retaining the existing Electron boundary wrapper.
- `electron.vite.config.ts` — add one production-shaped read-model sidecar entry; do not alter the
  existing Electron or helper entries.
- `package.json` and `package-lock.json` — add explicit read-model stage/typecheck/build/smoke
  commands and only pinned build dependencies if unavoidable.
- `vitest.config.ts` — include read-model route, snapshot, stage, smoke, and sidecar tests under the
  correct Electron/Node ABI projects.
- `.gitignore` and `.eslintrc.cjs` — exclude only generated read-model archives, native tree,
  resources, Tauri target, markers, and disposable profiles.
- `docs/tauri-route-parity.md` — record the four evidenced routes and mark every other command,
  event, and stream pending; never imply global parity.

### Create

- `src/main/db/openAtPath.ts` and `src/main/db/openAtPath.test.ts` — Electron-neutral read-write
  migrated opener plus current-schema read-only opener.
- `src/main/db/profileSnapshot.ts` and `src/main/db/profileSnapshot.test.ts` — confined online
  backup, source-integrity evidence, destination ownership, and rollback cleanup.
- `src/main/ipc/readModelRoutes.ts` and `src/main/ipc/readModelRoutes.test.ts` — closed typed handler
  table, runtime input narrowing, DTO projection, and parity fixtures.
- `src/main/tauri/readModelSidecar.ts` and focused tests — packaged Node entry using the shared
  handlers and fixed bootstrap-owned profile copy.
- `spikes/tauri-read-model/AGENTS.md` and `README.md` — copied-profile-only, stdout/auth, DB lease,
  privacy, lifecycle, and non-promotion rules.
- `spikes/tauri-read-model/{index.html,tsconfig.json,vite.config.ts,src/**}` — minimal route-parity UI
  and spike-local typed Tauri adapter.
- `spikes/tauri-read-model/sidecar/{package.json,package-lock.json,tsconfig.json}` — isolated pinned
  Node-ABI dependency graph.
- `spikes/tauri-read-model/src-tauri/**` — minimum capabilities, closed broker, authenticated
  sidecar supervisor, package configuration, and Rust tests.
- `scripts/tauri-read-model-stage.mjs` and `scripts/tauri-read-model-stage.test.ts` — target-aware,
  checksum/ABI/architecture-verifying staging that never mutates root modules.
- `scripts/tauri-read-model-smoke.mjs` and `scripts/tauri-read-model-smoke.test.ts` — seeded WAL
  fixture, packaged parity/error/crash run, source-integrity and PID/PGID checks, and cleanup.
- `ci/tauri-read-model-gates.sh` — opt-in focused checks, package smoke, capability audit, and
  unchanged Electron regression.
- `reports/tauri-04-read-model-spike.md` — evidence matrix and promotion decision.
- `reports/tauri-04-read-model-spike-implementation-report.md` — task results, deviations, review,
  verification, and residual risks.

Do not modify existing `spikes/tauri-shell/**`, `spikes/tauri-sidecar/**`, production
`src-tauri/**`, `src/preload/**`, renderer feature code, or `src/shared/**`. Stop for a plan
amendment if any of those changes appear necessary.

## Ordered Tasks

### Task 1 — Freeze the four-route manifest and copied-profile boundary

- **What:** Create the sibling spike rules/README and route-parity matrix. Pin the four route names,
  exact request/response types, frame/payload/request limits, Node/native versions, source fixture
  schema, destination lease rules, crash/restart budget, sanitized marker schema, and arm64/x64
  matrix. State that only a synthetic/caller-supplied test fixture may be snapshotted; there is no
  default discovery of a real Harness profile.
- **Pattern:** `spikes/tauri-sidecar/AGENTS.md` and
  `reports/tauri-03-sidecar-runtime-spike.md:34-124` — closed evidence and explicit non-promotion
  vocabulary.
- **Gotcha:** The selected shared routes already expose persisted DTOs, including workspace paths.
  They may cross the existing typed response boundary, but must never appear in logs, smoke markers,
  reports, errors, or Rust diagnostics. Do not claim four routes equal application parity.
- **Validate:** `rg -n "app:ping|project:list|workspace:list|workspace:get|pending" docs/tauri-route-parity.md spikes/tauri-read-model/README.md`

### Task 2 — Extract an Electron-neutral explicit-path database opener

- **What:** Move native Kysely/better-sqlite3 construction into `openAtPath.ts`. Keep `openDb()`'s
  default Electron-path behavior, WAL/foreign-key pragmas, and migrations byte-for-byte equivalent.
  Add a separate `openCurrentSchemaReadOnly(path)` that requires an existing canonical file, opens
  SQLite read-only, applies no write pragma/migration, validates the derived latest schema version
  and required tables/columns, and returns a closeable typed handle.
- **Pattern:** `src/main/db/index.ts:26-52` and `src/main/db/index.test.ts:81-185` — explicit-path test
  seam and real native binding coverage.
- **Gotcha:** Merely passing a path to the current `openDb()` still imports Electron through
  `paths.ts` and runs migrations. The sidecar runtime graph must contain no `electron` import. Never
  set WAL mode, migrate, checkpoint, or create a missing DB in read-only mode.
- **Validate:** `node scripts/vitest-electron.mjs run src/main/db/openAtPath.test.ts src/main/db/index.test.ts`

### Task 3 — Extract and share the read-model command handlers

- **What:** Create a generic handler table for the exact four routes. Inject app ping behavior plus
  `ProjectsRepo`/`WorkspacesRepo` dependencies, strictly narrow every request at runtime, reject
  unknown keys and oversized/empty IDs, preserve newest-first and archived filtering semantics, and
  project stored projects to the exact public `Project` shape. Wire Electron `registerIpc()` through
  the same functions and its existing `toBoundaryError` wrapper.
- **Pattern:** `src/main/ipc/register.ts:953-1010,2299-2304,2472-2473,2574-2579` — typed handler and
  error behavior; `src/main/workspace/index.ts:826-833` — list filtering.
- **Gotcha:** `ProjectsRepo.list()` returns `StoredProject[]`, whose `directoryName` is intentionally
  absent from the public DTO. Do not leak it. Runtime narrowing may harden previously malformed raw
  IPC calls, so assert the same typed `AppError` from Electron and sidecar instead of preserving an
  accidental raw failure.
- **Validate:** `node scripts/vitest-electron.mjs run src/main/ipc/readModelRoutes.test.ts src/main/ipc/register.projects.test.ts src/main/workspace/index.test.ts`

### Task 4 — Build a WAL-safe copied-profile snapshot and ownership seam

- **What:** Seed a versioned Electron-format source profile with projects, active/archived
  workspaces, settings, a ciphertext-shaped opaque fixture, and committed rows left in WAL with
  auto-checkpoint disabled. Snapshot SQLite with the native online backup API into a random private
  destination, copy only the allowlisted non-DB fixtures, then open only the destination through the
  read-only opener. Hash/inspect source artifacts before and after; verify logical row counts and the
  WAL-resident sentinel; reject symlinks, traversal, missing/extra artifacts, unsupported schema,
  and source/destination aliasing. Acquire an exclusive destination lease before DB open and prove a
  second owner is rejected.
- **Pattern:** `src/main/paths.ts:25-84` — explicit isolated-root seam; Tauri 03 random `0700` temp
  roots and canonical confinement.
- **Gotcha:** `copyFile(app.db)` is invalid evidence when committed pages live in WAL. Do not run
  migrations against either source or destination, decrypt/copy a real credential, or log any path,
  row content, project/workspace name, SQL, or opaque blob. A disposable lease is evidence for this
  spike, not the final cross-version production lock design.
- **Validate:** `node scripts/vitest-electron.mjs run src/main/db/profileSnapshot.test.ts src/main/db/openAtPath.test.ts`

### Task 5 — Package the real read-model sidecar behind a closed Rust broker

- **What:** Build `readModelSidecar.ts` as a production-shaped Node entry, stage it with the pinned
  Node 22.12.0 / ABI 127 `better-sqlite3` tree, and launch it only from Rust. Reuse the reviewed
  Tauri 03 authenticated frame/generation/sequence/request limits and one-restart lifecycle. Rust
  resolves the fixed smoke-owned source fixture and private destination; the WebView can supply only
  a route name and typed payload for the closed four-route manifest. Reserve stdout for frames and
  keep stderr diagnostics bounded/content-free.
- **Pattern:** `spikes/tauri-sidecar/src-tauri/src/supervisor.rs:25-119` and
  `spikes/tauri-shell/src-tauri/src/broker.rs:146-187` — supervised runtime plus minimum WebView
  broker authority.
- **Gotcha:** Do not import, symlink, or mutate Tauri 03 generated resources; stage an isolated
  Node-ABI tree. Do not expose a profile path, SQL string, arbitrary command, raw sidecar handle,
  shell plugin, filesystem plugin, or generic route fallback to the WebView.
- **Validate:** `npm run tauri:read-model:typecheck && cargo fmt --manifest-path spikes/tauri-read-model/src-tauri/Cargo.toml --check && cargo clippy --manifest-path spikes/tauri-read-model/src-tauri/Cargo.toml --all-targets -- -D warnings && cargo test --manifest-path spikes/tauri-read-model/src-tauri/Cargo.toml`

### Task 6 — Prove Electron/Tauri result and error parity

- **What:** Generate deterministic fixtures for empty data, project ordering, active/archived
  filtering, workspace lookup/miss, Unicode, nullable/optional fields, and maximum accepted IDs.
  Run them through the Electron registration path and the packaged sidecar path. Compare exact DTO
  keys/values and normalized `AppError` code/message/details. Add negative cases for arbitrary route,
  missing/wrong/extra request fields, over-limit payload/ID, duplicate request ID, bad auth,
  stale generation, and unsupported schema. The package marker stores only counts, categories,
  booleans, version/ABI/arch, and response digests—not fixture content.
- **Pattern:** `spikes/tauri-shell/src/transport.ts:23-185` and
  `src/renderer/ipc/index.ts:27-107` — caller-facing typed error behavior.
- **Gotcha:** Structural TypeScript compatibility is not runtime validation. Equality must catch
  extra internal fields such as `directoryName`, omitted optional fields, ordering drift, and an
  Electron-only serialized error shape.
- **Validate:** `node scripts/vitest-electron.mjs run src/main/ipc/readModelRoutes.test.ts scripts/tauri-read-model-smoke.test.ts spikes/tauri-read-model/sidecar/src/**/*.test.ts`

### Task 7 — Prove crash recovery, exclusive ownership, and rollback

- **What:** Hold a real read request after the copied DB is open, crash the sidecar, fail the pending
  request exactly once, reap the old process group/DB handle, release the destination lease, restart
  once with fresh auth/readiness, and prove the interrupted read is not replayed. Separately start a
  duplicate owner and require conflict. Close during snapshot/startup/read/shutdown, assert zero
  PIDs/PGIDs and no destination artifacts, then reopen/query the untouched source fixture and match
  the pre-run digest. A second crash opens the circuit.
- **Pattern:** Tauri 03's 15-scenario packaged matrix and `src/main/index.ts:1240-1345` ordered DB
  teardown.
- **Gotcha:** Sidecar death is not proof that SQLite, its lease, descendants, or Rust pending map are
  gone. Never delete the source on any cleanup path; cleanup targets must be canonical descendants
  of the runner-owned destination root.
- **Validate:** `npm run tauri:read-model:smoke -- --scenario all` and independent post-run process/profile probes in `scripts/tauri-read-model-smoke.mjs`

### Task 8 — Gate, review, verify, and record the no-promotion decision

- **What:** Add the opt-in gate for formatting/typecheck, route/snapshot/runner tests, Rust
  fmt/Clippy/tests, capability audit, isolated staging, release bundle, strict local signature
  inspection, packaged parity/crash smoke, and zero-residue checks. Run the unchanged full Electron
  gate. Write both reports with source-integrity evidence, route matrix, architecture matrix,
  weakest evidence, review/verifier findings, and a binary decision. Obtain named DB/filesystem,
  IPC/protocol, process/package review and independent verification.
- **Pattern:** `ci/tauri-sidecar-gates.sh` and `reports/tauri-03-sidecar-runtime-spike.md` — opt-in
  target work plus explicit pending evidence.
- **Gotcha:** A copied-profile pass does not authorize live profile access, production DB writes,
  full route parity, performance claims, or production shell promotion. Keep x64, controlled
  baseline, signing/notarization, credentials/updater, and human review pending unless separately
  evidenced.
- **Validate:** `bash ci/tauri-read-model-gates.sh && bash ci/harness-gates.sh && git diff --check && test -z "$(git diff -- src/shared)"`

## Execution Strategy

*How `/harness-implement` should build this. `/harness-implement` reads this verbatim.*

- **Task shape:** Cross-cutting, high-stakes bounded vertical slice across DB snapshot/ownership,
  Electron IPC delegation, authenticated Node sidecar, Rust broker/supervision, native packaging,
  and packaged rollback evidence.
- **Pattern:** parallelization for independent foundations, followed by evaluator-optimizer and
  mandatory independent verification.
- **Agents:** coder (DB opener/profile snapshot, Tasks 2 and 4) · coder (read-model handlers/Electron
  delegation, Task 3) · coder (spike sidecar/Rust/package runner, Tasks 1 and 5-7) · independent
  test-author (fail-first parity, WAL, ownership, and crash cases) · code-review (named DB/IPC/process
  security review) · verifier (all acceptance criteria and packaged evidence).
- **Orchestration:** prefer a team if `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS` is enabled; otherwise
  use parallel subagents for non-overlapping foundations, then sequence integration, review, and
  verification.
- **Parallel decomposition + file-ownership:** DB owner exclusively owns
  `src/main/db/{openAtPath,profileSnapshot}*` and the minimal `db/index.ts`/migration-version edits;
  route owner exclusively owns `src/main/ipc/readModelRoutes*` and the four call sites in
  `register.ts`; spike owner exclusively owns `spikes/tauri-read-model/**`, stage/smoke scripts,
  package/config/gate/docs wiring. The test author owns new independent regression files and must
  not weaken implementation-authored assertions. `electron.vite.config.ts`, `package*.json`,
  `vitest.config.ts`, `.gitignore`, `.eslintrc.cjs`, and reports are integration-owner-only after
  interfaces freeze. Do not parallelize Rust supervisor/broker files or sidecar protocol/ownership
  files.
- **Rationale:** DB and handler extraction are independently testable, but the final DB lease,
  authenticated transport, crash recovery, and package claims share one ownership model and require
  sequential integration plus adversarial review.

## Execution Bounds

- **Work budget:** 30 minutes / 40 tool calls per implementation wave; packaged target work may be
  split into explicit resumable waves rather than weakening evidence.
- **Progress watchdog:** stop after 10 minutes without a verified finding or newly passing task gate.
- **Blocked-stop condition:** stop after two failed attempts at the same required dependency and
  record the exact blocker instead of waiting indefinitely.

## Validation Gate

Run after all tasks from the repository root:

```sh
node scripts/vitest-electron.mjs run \
  src/main/db/openAtPath.test.ts \
  src/main/db/profileSnapshot.test.ts \
  src/main/ipc/readModelRoutes.test.ts \
  scripts/tauri-read-model-stage.test.ts \
  scripts/tauri-read-model-smoke.test.ts

npm run tauri:read-model:typecheck
cargo fmt --manifest-path spikes/tauri-read-model/src-tauri/Cargo.toml --check
cargo clippy --manifest-path spikes/tauri-read-model/src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path spikes/tauri-read-model/src-tauri/Cargo.toml

bash ci/tauri-read-model-gates.sh
bash ci/harness-gates.sh format lint typecheck
bash ci/harness-gates.sh
git diff --check
test -z "$(git diff -- src/shared)"
```

Target downloads, native staging, package build, and smoke stay opt-in through the read-model gate;
they do not become part of ordinary Electron CI in this phase.

## Acceptance Criteria

- [ ] Electron and the packaged Tauri sidecar execute the same transport-neutral handlers for only
  `app:ping`, `project:list`, `workspace:list`, and `workspace:get`.
- [ ] Existing route names and DTOs are reused unchanged; `src/shared/**`, preload, renderer feature
  code, and prior spike directories have no diff.
- [ ] Runtime input narrowing rejects arbitrary routes, unknown fields, empty/oversized IDs,
  malformed booleans, oversized payloads, duplicate IDs, bad auth, and stale generations with
  bounded typed errors.
- [ ] `project:list` returns only public `Project` keys and never leaks `directoryName` or another
  internal column.
- [ ] A deliberately WAL-resident committed row is present in the copied destination, proving
  SQLite online backup rather than raw main-file copying.
- [ ] Source DB/WAL/settings/opaque-secret fixtures and logical query digest remain unchanged across
  success, rejection, crash, and rollback; no source migration/checkpoint/delete occurs.
- [ ] The destination is a private confined copy, opens current-schema read-only without migration,
  rejects unsupported schemas, and refuses source/destination alias or symlink escape.
- [ ] Exactly one sidecar generation owns the destination DB/lease; duplicate ownership fails
  closed, crash releases ownership only after the old group is gone, and a fresh generation can
  reopen it.
- [ ] Electron and packaged sidecar fixtures match exact response keys, ordering, nullable/optional
  values, archived filtering, missing lookup behavior, and normalized `AppError` data.
- [ ] A crash during an active DB read fails pending work exactly once, never replays it, restarts at
  most once after fresh authenticated readiness, and opens the circuit on a second crash.
- [ ] Close during snapshot, startup, active read, recovery, and normal shutdown is idempotent and
  leaves zero recorded PIDs/process groups, DB handles, leases, or destination artifacts.
- [ ] The WebView capability exposes only fixed read-model proof/broker commands and required core
  permissions; no shell, filesystem, SQL, HTTP, opener, updater, or secret-store permission exists.
- [ ] Packaged arm64 smoke and strict local bundle inspection pass. x64 execution is explicitly
  pending matching hardware.
- [ ] Reports contain no paths, SQL, names, DTO content, ciphertext, raw frames, secrets, or command
  lines; only allowlisted versions, counts, booleans, categories, timings, and digests.
- [ ] The controlled baseline, live data migration, production DB lock, credentials, updater,
  signing/notarization, full route parity, and human-review promotion gates remain explicitly
  pending.
- [ ] Named heightened-scrutiny review and independent verification pass; all Validation Gate
  blocking gates pass.

## Implementation Report

After implementation, write `reports/tauri-04-read-model-spike-implementation-report.md` with:

- delivered files and any approved deviations;
- exact runtime/native/Cargo versions and arm64/x64 matrix;
- task-by-task commands and results;
- source snapshot/integrity and destination ownership evidence;
- exact four-route response/error parity results;
- crash/restart, no-replay, lease release, rollback, and zero-residue evidence;
- capability audit and confirmation that Electron remains green;
- named review/verifier findings and resolutions;
- weakest evidence, residual promotion blockers, and go/no-go for production `src-tauri/**` work.
