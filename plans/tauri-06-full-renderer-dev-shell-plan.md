# Plan: Tauri 06 — Full-Renderer Development Shell

## Ticket / Feature

Build a disposable Tauri development app that mounts the existing Harness renderer through
`npm run tauri:dev`, provides a runtime-neutral typed renderer transport, reads projects and
workspaces from an isolated synthetic profile with the Tauri 04 semantics, and completes the
existing terminal open/write/resize/close vertical slice without changing Electron behavior or
creating production root `src-tauri/**`.

## Scope and Decisions

Tauri 06 is an integration-development phase, not production promotion. Tauri 05's dated decision
remains **NO-GO** for production `src-tauri/**` until its controlled benchmarks, native x64,
updater, signing/notarization, and human promotion gates close. This phase creates a new sibling
`spikes/tauri-dev-shell/` and leaves Tauri 02–05 evidence directories unchanged.

- Mount the same renderer `App` and feature code used by Electron. Do not copy or fork the UI.
- Put a high-level `RendererTransport` behind the existing `@renderer/ipc` facade. Electron remains
  the lazy default and retains `window.api`, preload error revival, event, stream-ID, and
  cancellation behavior. The Tauri entry installs its adapter once before React bootstraps; it
  never fabricates `window.api` or imports Tauri APIs into the Electron renderer graph.
- Reuse the frozen shared contracts unchanged. The only functional Tauri routes are commands
  `app:ping`, `project:list`, `workspace:list`, `workspace:get`, `pty:write`, `pty:resize`, and
  `pty:close`, plus stream `pty:open`. No new `src/shared/**` entry is required.
- The complete renderer still displays out-of-scope controls. Unsupported commands and streams
  fail locally with a bounded typed `AppError` using the existing `conflict` code; unsupported
  event subscriptions are inert,
  synchronously disposable subscriptions. Rust independently enforces the same closed allowlist.
  Do not add a generic route tunnel merely to silence renderer boot fan-out.
- File attachments remain unavailable: route native file-path lookup through `@renderer/ipc`, keep
  Electron behavior unchanged, and make the Tauri adapter fail closed. This removes the renderer's
  two direct `window.api` exceptions without granting Tauri filesystem authority.
- `npm run tauri:dev` creates a launcher-owned `0700` temporary root containing a synthetic
  Electron-format profile, project, git repository, and real disposable worktree. The sidecar
  snapshots that source into a private destination and opens only the destination read-only.
  There is no real Harness-profile discovery, opt-in live-profile mode, or arbitrary path input.
- PTY working directories come only from a bootstrap-owned mapping of the seeded workspace ID to
  the synthetic worktree. Never trust `worktreePath` read from SQLite, because a copied profile may
  contain a live user path. The renderer cannot choose a program, cwd, argv, or environment.
- Use Tauri `Channel` for PTY output and the Tauri 03 bounded credit/backpressure model across the
  Node/Rust/WebView path. Event emitters are not the PTY data plane.
- Rust owns the sidecar generation, authenticated concurrent protocol, WebView/stream ownership,
  one bounded restart, process group, shutdown escalation, and destination cleanup. The Node
  sidecar owns the read-only repositories and opaque PTY registry. Interactive requests are never
  replayed after a crash; active streams fail exactly once and must be explicitly reopened.
- Native staging remains isolated and pinned to Node 22.12.0 / ABI 127 with `better-sqlite3` and
  `node-pty`. Never rebuild, replace, or borrow root Electron native bindings, and never fall back
  to the system Node executable when staged resources are missing.
- macOS native-host development and smoke are required for this phase. This does not replace Tauri
  05's still-pending packaged x64 or release-signing evidence.
- The disposable app uses a distinct `com.serolo.harness.tauri-dev-shell` identity and an incognito
  WebView; it does not register production schemes, associations, or persistent WebView storage.

Out of scope: production root `src-tauri/**`; production bundle identity, updater, feed, signing,
notarization, or stable release; live profile/DB access or migration; credentials; mutation routes;
Git/worktree management beyond the fixed synthetic fixture; run scripts; terminal actions; chat,
harness, diff, PR, issue-tracker, scheduler, updater, settings-write, menu, deep-link, or filesystem
parity; Windows/Linux; Electron removal; and changes to migration budgets or the Tauri 05 decision.

## Affected Files

### Read before implementing

- `AGENTS.md:1-45` and `.claude/rules/{security,architecture,conventions}.md` — frozen contracts,
  renderer hardening, native-module rules, heightened-scrutiny paths, and Definition of Done.
- `docs/adr/tauri-migration.md:24-93,114-153` — accepted sidecar model, trust zones, data ownership,
  rollback, and the current production-shell **NO-GO** decision.
- `plans/tauri-migration-plan.md:201-247,263-310` — transport/sidecar proofs, production boundary,
  and bounded-child sequencing.
- `reports/tauri-02-shell-transport-spike.md`, `reports/tauri-03-sidecar-runtime-spike.md`,
  `reports/tauri-04-read-model-spike.md`, and `reports/tauri-05-promotion-readiness.md` — reviewed
  transport, runtime, read-model, lifecycle, and unresolved promotion evidence.
- `src/renderer/index.html:1-22`, `src/renderer/main.tsx:1-32`, and
  `src/renderer/app/App.tsx:1-24` — current Electron document, side effects, and the single renderer
  root to mount from both runtimes.
- `src/renderer/ipc/index.ts:1-107` and `src/preload/{index.ts:74-213,api.d.ts:38-79}` — current typed
  renderer funnel and Electron implementation whose behavior must remain the default.
- `src/renderer/features/chat/Composer.tsx:1420-1550` — file-picker/drop flows and the two remaining
  direct `window.api.getPathForFile` calls to put behind the neutral facade.
- `src/renderer/app/providers.tsx:55-87`,
  `src/renderer/features/onboarding/OnboardingWizard.tsx:22-48`, and
  `src/renderer/features/update/useAppUpdate.ts:41-63` — eager calls/subscriptions that must fail
  predictably rather than expand the allowlist.
- `src/renderer/features/sidebar/hooks.ts:28-176`,
  `src/renderer/features/sidebar/Sidebar.tsx:14-47`, and
  `src/renderer/features/sidebar/ProjectGroup.tsx:28-55` — exact project/workspace reads and event
  subscriptions that drive the visible left pane.
- `src/renderer/features/terminal/useTerminal.ts:91-239`,
  `src/renderer/features/terminal/TerminalPanel.tsx:55-89,304-311`, and
  `src/renderer/app/AppLayout.tsx:916-999` — existing started-first PTY lifecycle, automatic tab,
  output, write, resize, abort/close, and deliberately unsupported action menu.
- `src/shared/ipc.ts:327-336,1198-1206,1323-1336` — frozen PTY command, stream, and DTO contracts;
  no edits are expected.
- `src/main/ipc/readModelRoutes.ts:11-127`, `src/main/tauri/readModelSidecar.ts:22-407`,
  `src/main/db/profileSnapshot.ts:233-362`, and `src/main/db/openAtPath.ts:76-136` — the exact four
  neutral read routes, authenticated sidecar boundary, WAL-safe private snapshot, and read-only DB
  opener to reuse.
- `src/main/ipc/register.ts:1879-1925,3165-3205` and `src/main/pty/index.ts:26-145,222-265` —
  production Electron PTY ordering, validation, registry, and close behavior to match without
  refactoring the authoritative implementation.
- `spikes/tauri-shell/src/transport.ts:23-185` and
  `spikes/tauri-shell/src-tauri/src/broker.rs:17-29,118-329` — typed errors, listener barrier,
  Channel streams, cancellation, ownership, and closed capability pattern.
- `spikes/tauri-sidecar/sidecar/src/{native.ts:15-72,protocol.ts:3-25,pty.ts:7-211}` and
  `spikes/tauri-sidecar/src-tauri/src/supervisor.rs:260-283,430-455,500-1010` — pinned native graph,
  authenticated concurrent frames, credit bounds, process groups, restart, and nonblocking
  shutdown. Reuse the mechanisms, not the fixed throughput-only endpoint.
- `spikes/tauri-read-model/src-tauri/src/{broker.rs:17-108,supervisor.rs:102-449,lib.rs:10-24}` —
  four-route allowlist, private-profile lifecycle, no-replay restart, and Tauri-exit cleanup. Its
  synchronous one-request exchange is not suitable for a live terminal stream.
- `scripts/tauri-read-model-stage.mjs:141-338` and `scripts/tauri-sidecar-stage.mjs` — confined,
  checksummed native staging, Electron-import rejection, and isolated native dependency install.
- `scripts/dev.mjs:1-91` — signal-forwarding and process-exit behavior to mirror in the dedicated
  Tauri launcher without changing Electron development.
- `package.json:16-57`, `electron.vite.config.ts:1-107`, `vitest.config.ts:31-71`,
  `.eslintrc.cjs`, `.prettierignore`, and `.gitignore` — build entries, opt-in commands, test
  inclusion, and generated-output boundaries.

### Modify

- `src/renderer/ipc/index.ts` — keep the public typed facade but delegate to a one-time installed
  `RendererTransport`, with a lazy Electron default and a neutral file-path helper.
- `src/renderer/ipc/index.test.ts` — cover default Electron parity, install-before-use, double/late
  install rejection, error revival, events, streams, abort races, and file-path behavior.
- `src/renderer/main.tsx` — call an extracted renderer mount function while preserving Electron's
  current startup order and pricing-call failure containment.
- `src/renderer/features/chat/Composer.tsx` and its focused tests — use the neutral file-path helper
  instead of direct `window.api`; Electron behavior remains identical and Tauri rejection is
  contained.
- `electron.vite.config.ts` — add only the Electron-neutral dev-shell sidecar entry required for
  staged bundling; do not alter Electron main/preload/renderer semantics.
- `package.json` and `package-lock.json` — add exact `tauri:dev*` stage/frontend/typecheck/build/smoke
  commands and only unavoidable pinned dependencies.
- `vitest.config.ts`, `.eslintrc.cjs`, `.prettierignore`, and `.gitignore` — include source/tests and
  exclude only generated Tauri dev-shell runtime, target, frontend, marker, and fixture output.
- `docs/tauri-route-parity.md` — append the Tauri 06 renderer/read/terminal status while keeping all
  other routes explicitly pending and retaining the Tauri 05 production **NO-GO**.

### Create

- `src/renderer/ipc/transport.ts` — runtime-neutral transport interface, lazy Electron adapter, and
  one-time installation state with a test-isolation seam.
- `src/renderer/bootstrap.tsx` — reusable renderer mount function for the same `App`, Monaco workers,
  CSS, and crash/pricing startup ordering.
- `src/main/tauri/devShellSidecar.ts` and focused tests — authenticated concurrent Node entry that
  composes the four read routes with the bounded PTY subsystem and private bootstrap.
- `src/main/tauri/devShellPty.ts` and focused tests — inline native types, private workspace map,
  opaque PTY registry, started-first output, bounds, credit, cancel, and shutdown semantics.
- `spikes/tauri-dev-shell/AGENTS.md` and `README.md` — disposable/full-renderer terminology, exact
  allowlist, synthetic-profile/worktree rule, unsupported-feature behavior, lifecycle, privacy,
  cleanup, and non-promotion boundary.
- `spikes/tauri-dev-shell/{index.html,tsconfig.json,vite.config.ts,src/main.tsx,src/transport.ts}` and
  tests — Tauri-only entry that installs the adapter before mounting the existing renderer, plus
  the closed typed command/event/Channel implementation.
- `spikes/tauri-dev-shell/sidecar/{package.json,package-lock.json,tsconfig.json}` — isolated pinned
  Node/native dependency graph for `better-sqlite3` and `node-pty`.
- `spikes/tauri-dev-shell/src-tauri/**` — disposable Tauri config, exact capabilities/permissions,
  broker, authenticated concurrent protocol, process-group supervisor, owner-scoped Channel
  streams, build configuration, and Rust tests.
- `scripts/tauri-dev-shell-stage.mjs` and `.test.ts` — native-host target resolution, checksummed
  Node staging, isolated native install, sidecar closure validation, architecture/ABI inspection,
  and exact Tauri resource placement.
- `scripts/tauri-dev-shell.mjs` and `.test.ts` — one-command fixture/Vite/Tauri orchestration,
  strict-port startup, signal forwarding, process-group cleanup, and temporary-root deletion.
- `scripts/tauri-dev-shell-smoke.mjs` and `.test.ts` — bounded real-window/full-renderer read/PTy
  proof, source integrity, crash/close cases, PID/PGID ledger, and privacy-safe marker validation.
- `ci/tauri-dev-shell-gates.sh` — focused static, TS, Rust, capability, stage, smoke, Electron
  regression, protected-boundary, and residue gates.
- `reports/tauri-06-full-renderer-dev-shell.md` — route matrix and behavioral evidence without
  claiming production or release readiness.
- `reports/tauri-06-full-renderer-dev-shell-implementation-report.md` — task results, deviations,
  review, verification, residual risks, and next-phase recommendation.

Do not modify `src/shared/**`, `src/preload/**`, `src/main/pty/**`, current Electron PTY handlers,
existing `spikes/tauri-{shell,sidecar,read-model,promotion}/**`, production release/update files, or
Tauri 05 evidence. Do not create root `src-tauri/**`. Stop for a plan amendment if a frozen shared
contract or a production profile/release change appears necessary.

## Ordered Tasks

### Task 1 — Freeze the disposable shell and route manifest

- **What:** Write the Tauri 06 rules/README and append the route-parity matrix. Pin the seven
  command routes, one stream route, empty event allowlist, request/ID/write/dimension/chunk/credit
  limits, fixture schema, staged runtime/native versions, owner chain, restart policy, strict dev
  port, privacy-safe markers, cleanup roots, and native-host assumptions. State exactly which full
  renderer controls remain visible but unsupported.
- **Pattern:** `spikes/tauri-{shell,sidecar,read-model}/AGENTS.md` — reviewed trust boundaries and
  non-promotion vocabulary.
- **Gotcha:** “Full renderer” means the existing UI boots; it does not mean generic backend parity.
  Do not widen the broker in response to an eager best-effort call from settings, onboarding,
  updater, scheduler, or another feature.
- **Validate:** `rg -n "app:ping|project:list|workspace:list|workspace:get|pty:open|pty:write|pty:resize|pty:close|unsupported|synthetic|NO-GO" spikes/tauri-dev-shell/{AGENTS.md,README.md} docs/tauri-route-parity.md`

### Task 2 — Introduce the runtime-neutral renderer transport

- **What:** Add `RendererTransport` with typed command, event, stream, and file-path methods. Keep
  `@renderer/ipc` as the only feature-facing facade. Resolve `window.api` lazily in the Electron
  adapter so existing tests that install it after import continue to work; install a custom
  transport only before first use, reject late/double replacement, and provide test isolation
  without a production reset API. Move error revival and AbortSignal/exact-once settlement into
  the appropriate common/adapter layer without changing Electron semantics. Route both Composer
  file-path uses through the facade.
- **Pattern:** `src/renderer/ipc/index.ts:27-107` and `src/preload/index.ts:74-203` — preserve typed
  Electron calls, synchronous listener cleanup, renderer-owned stream IDs, and cancellation.
- **Gotcha:** Do not detect runtime from globals, install a fake `window.api`, statically import
  `@tauri-apps/api` from production renderer files, or eagerly capture `window.api`. The preload
  remains unchanged and runtime-dependency-free.
- **Validate:** `node scripts/vitest-electron.mjs run src/renderer/ipc/index.test.ts src/renderer/features/chat/Composer.test.tsx src/preload/index.test.ts && test "$(rg -l 'window\.api\.' src/renderer --glob '!**/*.test.*')" = "src/renderer/ipc/transport.ts"`

### Task 3 — Mount the same renderer from the Tauri entry

- **What:** Extract an idempotent `mountRenderer()` that preserves Monaco/CSS imports, crash
  reporting, initial pricing load, providers, onboarding, and `<App />`. Electron `main.tsx` calls
  it with the lazy default. The spike entry installs its Tauri adapter first, dynamically imports
  the bootstrap, then calls the same mount. Implement the adapter directly from frozen `Commands`,
  `Events`, and `StreamChannels`;
  locally reject unsupported commands/streams, return stable cleanup for unsupported events, and
  use Tauri `Channel` with listener readiness, abort, cancellation, late-frame, and consumer-error
  handling. Give the disposable window a clear Tauri development-shell title and restrictive CSP.
- **Pattern:** `spikes/tauri-shell/src/transport.ts:23-185` — error revival, asynchronous listener
  barrier, Channel data plane, and exact-once teardown.
- **Gotcha:** Import the real renderer source through Vite aliases rather than copying it. Keep
  `withGlobalTauri: false`; grant no shell, filesystem, HTTP, opener, updater, or dialog plugin.
  Tauri `Channel` does not by itself provide end-to-end backpressure.
- **Validate:** `npm run tauri:dev:typecheck && npm run tauri:dev:frontend:build && node scripts/vitest-electron.mjs run spikes/tauri-dev-shell/src/transport.test.ts src/renderer/app/AppLayout.test.tsx`

### Task 4 — Build the isolated read/PTy Node sidecar

- **What:** Compose `createReadModelRoutes()` with a new application-shaped PTY subsystem. The
  bootstrap supplies only the launcher-owned synthetic source profile, random private destination,
  fixed workspace-ID-to-canonical-worktree mapping, generation, and authentication key. Snapshot
  and open the destination read-only. Resolve `pty:open` by active workspace ID plus that separate
  private mapping, spawn a fixed default shell/env, allocate an opaque ID, send `started` before
  data, and support bounded write/resize/close. Add 32 KiB chunks, eight credits/256 KiB in-flight
  ceiling, maximum concurrent PTYs, idempotent cancel/close, and kill-all shutdown. Reserve stdout
  for authenticated frames and keep errors/logs content-free.
- **Pattern:** `src/main/tauri/readModelSidecar.ts:311-407`,
  `src/main/ipc/register.ts:1879-1925,3165-3205`, and
  `spikes/tauri-sidecar/sidecar/src/pty.ts:7-211` — exact reads, started-first PTY semantics, input
  validation, and bounded credit.
- **Gotcha:** Never use a SQLite `worktreePath` as executable authority, expose a path/program/argv
  option, replay open/write after a crash, import Electron, or let consumer backpressure grow an
  unbounded Node queue. Terminal input is executable by design, so confinement to the disposable
  worktree and owner is load-bearing.
- **Validate:** `node scripts/vitest-electron.mjs run src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellPty.test.ts src/main/ipc/readModelRoutes.test.ts src/main/db/profileSnapshot.test.ts src/main/pty/index.test.ts`

### Task 5 — Implement the closed Rust broker and deterministic supervisor

- **What:** Create exact serde request envelopes and independently validate the route allowlist and
  every shape/bound. Use Tauri 03's concurrent reader/pending-request model so a PTY stream never
  holds the supervisor mutex. Track `WebView owner -> stream ID -> sidecar request ID -> PTY ID`,
  deliver output through an owner-scoped `Channel`, and replenish credit only after bounded
  delivery. Window close, Channel cancellation, explicit close, sidecar crash, and app exit remove
  the full chain. Fail active work once, never replay interactive requests, allow one restart only
  for a later explicit read/new open, then open the circuit. Keep an independent process-group
  handle so shutdown can send authenticated shutdown and escalate TERM to KILL/reap even while a
  request is wedged; remove the private snapshot/destination afterward.
- **Pattern:** `spikes/tauri-sidecar/src-tauri/src/supervisor.rs:260-283,430-455,500-1010` plus
  `spikes/tauri-read-model/src-tauri/src/supervisor.rs:102-161` — concurrent authenticated
  transport, no-replay restart, process-group ownership, and bounded shutdown.
- **Gotcha:** A stream/PTY ID is not authority by itself. Scope write/resize/close to the creating
  window/stream generation and reject foreign, stale, duplicate, oversized, or post-close calls.
  Do not hold a request mutex across I/O or wait for UI cooperation during app exit.
- **Validate:** `cargo fmt --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --check && cargo clippy --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --all-targets -- -D warnings && cargo test --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml`

### Task 6 — Stage the native runtime and deliver `npm run tauri:dev`

- **What:** Stage the native-host Node 22.12.0 runtime and isolated ABI 127
  `better-sqlite3`/`node-pty` tree with checksums, closure inspection, Mach-O architecture checks,
  and no root-native mutation. Add a Node launcher using argument-array `spawn`: reject non-native
  target use, create a mode-`0700` temp root, seed a current-schema synthetic profile plus git repo
  and real worktree, start Vite on a strict dedicated port, launch `tauri dev` with only the fixed
  private-root bootstrap environment, and wait for readiness. On normal window exit, Ctrl-C,
  SIGTERM, Vite/Tauri startup failure, or one child exiting, stop the complete owned tree, reap it,
  and remove the root. Rust is the primary owner; the launcher is the cleanup backstop.
- **Pattern:** `scripts/tauri-read-model-stage.mjs:141-338`, `scripts/tauri-sidecar-stage.mjs`, and
  `scripts/dev.mjs:49-91` — trusted native staging, isolated native dependencies, argument arrays,
  signal forwarding, and exit propagation.
- **Gotcha:** Tauri dev/resource resolution differs from a packaged bundle. Prove the exact staged
  `externalBin` and resource paths in dev mode; never silently use system Node, a live profile, a
  user-selected repo, an occupied fallback port, or a lingering generated fixture.
- **Validate:** `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-stage.test.ts scripts/tauri-dev-shell.test.ts && npm run tauri:dev:stage -- --target "$(rustc -vV | sed -n 's/^host: //p')"`

### Task 7 — Prove the full-renderer read and terminal behavior

- **What:** Add a bounded smoke mode and marker schema that launches the actual dev-shell window,
  observes the existing renderer, and proves the seeded project/workspace is listed and selectable.
  Through the same adapter/broker/sidecar path, open an 80x24 PTY in the synthetic worktree, assert
  `started` precedes data, write ASCII and Unicode, resize, verify cwd without recording the path,
  observe normal and nonzero exit, explicitly close, abort a second stream, crash during a third,
  and reopen only through a fresh request after the one allowed restart. Exercise close during
  startup, active output, recovery, and normal idle. Hash source fixtures before/after and use an
  external PID/PGID/temp-root ledger to prove zero mutation/residue. Keep markers to versions,
  counts, booleans, categories, dimensions, timing, and digests.
- **Pattern:** `scripts/tauri-read-model-smoke.mjs:336-431` and Tauri 03 lifecycle/throughput smoke —
  owned fixtures, integrity digest, externally checked descendants, and privacy-safe results.
- **Gotcha:** A unit test of the adapter or a backend-only proof does not demonstrate the full
  renderer. Do not put project/workspace names, paths, PTY bytes, typed commands, raw frames, or
  profile contents in logs/reports. The smoke may use fixed semantic probes but cannot add a hidden
  general automation/control channel.
- **Validate:** `npm run tauri:dev:smoke`

### Task 8 — Gate, review, verify, and record the bounded outcome

- **What:** Run focused renderer/sidecar/script tests, Rust checks, capability audit, staging,
  frontend/full Electron builds, native-host dev smoke, and the full Harness gate. Confirm no
  protected-path drift, previous-spike drift, root `src-tauri`, live-profile access, native/process
  residue, or privacy leakage. Obtain named reviews for renderer/preload hardening, Rust/Node IPC,
  process/PTy execution, DB snapshot/filesystem confinement, and packaging, followed by independent
  verification. Write the evidence and implementation reports with PASS/FAIL/PENDING per criterion
  and preserve the production **NO-GO** regardless of this phase's result.
- **Pattern:** `ci/tauri-read-model-gates.sh`, `ci/tauri-sidecar-gates.sh`, and prior reports —
  focused opt-in native proof plus unchanged Electron regression.
- **Gotcha:** Passing Tauri 06 means developers can run a bounded real-renderer shell; it does not
  satisfy Tauri 05 release gates, authorize production `src-tauri`, or make unsupported features
  complete. Any missing native smoke or human review stays explicit rather than being inferred.
- **Validate:** `bash ci/tauri-dev-shell-gates.sh && bash ci/harness-gates.sh && git diff --check && test ! -d src-tauri && test -z "$(git diff -- src/shared src/preload spikes/tauri-shell spikes/tauri-sidecar spikes/tauri-read-model spikes/tauri-promotion)"`

## Execution Strategy

*How `/harness-implement` should build this. `/harness-implement` reads this verbatim.*

- **Task shape:** Cross-cutting and heightened-scrutiny across the shared renderer bootstrap,
  Electron/Tauri transport boundary, read-only DB snapshot, native Node sidecar, Rust broker,
  interactive PTY execution, native staging, and deterministic multi-process development cleanup.
- **Pattern:** parallelization for independent renderer/runtime/tooling foundations, followed by
  serialized integration, evaluator-optimizer review, and mandatory independent verification.
- **Agents:** coder (renderer transport/bootstrap and Tauri adapter, Tasks 2–3) · coder (Node
  read/PTy sidecar and Rust broker/supervisor, Tasks 1, 4–5) · coder (stage/dev runner/smoke/gates,
  Tasks 6–7) · independent test-author (renderer races, hostile inputs, PTY ownership/backpressure,
  crash/shutdown) · code-review (named IPC/process/DB/package review) · verifier (Task 8 and every
  acceptance criterion).
- **Orchestration:** prefer a team if `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS` is enabled; otherwise
  use parallel subagents for non-overlapping foundations, then sequence integration, review, and
  verification.
- **Parallel decomposition + file-ownership:** the renderer owner exclusively owns
  `src/renderer/ipc/**`, `src/renderer/bootstrap.tsx`, `src/renderer/main.tsx`, the narrow Composer
  change, and `spikes/tauri-dev-shell/src/**`; the runtime owner exclusively owns
  `src/main/tauri/devShell*` and `spikes/tauri-dev-shell/src-tauri/**`; the tooling owner exclusively
  owns `scripts/tauri-dev-shell*` and `ci/tauri-dev-shell-gates.sh`. The independent test author
  owns new regression files after interfaces freeze and must not weaken implementation assertions.
  `electron.vite.config.ts`, `package*.json`, `vitest.config.ts`, lint/ignore files, shared spike
  config, docs, and reports are integration-owner-only. Do not parallelize the Node protocol with
  its Rust framing, or the supervisor owner chain with smoke lifecycle assertions.
- **Rationale:** renderer injection, backend runtime, and launcher foundations are separately
  testable, but the PTY owner/credit/crash path is one security and lifecycle model that needs
  serialized integration and adversarial verification.

## Execution Bounds

- **Work budget:** 30 minutes / 40 tool calls per implementation wave; split renderer, runtime, and
  native smoke into explicit resumable waves rather than weakening evidence.
- **Progress watchdog:** stop after 10 minutes without a verified finding or newly passing task
  gate.
- **Blocked-stop condition:** stop after two failed attempts at the same required dependency and
  record the exact blocker instead of waiting indefinitely.

## Validation Gate

Run after all tasks from the repository root:

```sh
node scripts/vitest-electron.mjs run \
  src/renderer/ipc/index.test.ts \
  spikes/tauri-dev-shell/src/transport.test.ts \
  src/main/tauri/devShellSidecar.test.ts \
  src/main/tauri/devShellPty.test.ts \
  scripts/tauri-dev-shell-stage.test.ts \
  scripts/tauri-dev-shell.test.ts \
  scripts/tauri-dev-shell-smoke.test.ts

npm run tauri:dev:typecheck
npm run tauri:dev:frontend:build
cargo fmt --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --check
cargo clippy --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml

npm run tauri:dev:smoke
bash ci/tauri-dev-shell-gates.sh
bash ci/harness-gates.sh format lint typecheck
bash ci/harness-gates.sh
git diff --check
test ! -d src-tauri
test -z "$(git diff -- src/shared src/preload spikes/tauri-shell spikes/tauri-sidecar spikes/tauri-read-model spikes/tauri-promotion)"
```

Runtime download, native staging, `tauri dev`, and real-window smoke remain explicit Tauri 06 gates;
they do not become part of the ordinary Electron developer command or default CI in this phase.

## Acceptance Criteria

- [ ] `npm run tauri:dev` stages/validates the native-host runtime, creates a private synthetic
  profile/repository/worktree, starts Vite and the disposable Tauri app, and mounts the same Harness
  `<App />` used by Electron without manual prerequisite commands.
- [ ] Electron remains the default renderer transport; `npm run dev`, preload tests, renderer tests,
  stream cancellation, error revival, and production build behavior are unchanged.
- [ ] No production renderer feature directly accesses `window.api`; file-path resolution is behind
  `@renderer/ipc`, Electron preserves its result, and Tauri denies it without filesystem authority.
- [ ] The Tauri adapter and Rust broker allow exactly `app:ping`, `project:list`, `workspace:list`,
  `workspace:get`, `pty:write`, `pty:resize`, `pty:close`, and `pty:open`; unsupported calls fail
  closed with bounded typed behavior and do not reach a generic broker.
- [ ] The full renderer displays the seeded project and active workspace with exact Tauri 04
  ordering/filtering/DTO/error parity from a private read-only snapshot; source data is unchanged
  and unsupported schemas fail without migration.
- [ ] PTY open resolves only a bootstrap-owned synthetic workspace mapping, uses a fixed shell/env,
  returns `started` before all data, and supports interactive ASCII/Unicode input, resize, output,
  normal/nonzero exit, abort, explicit idempotent close, and reopening.
- [ ] The renderer cannot choose or learn the shell executable, cwd, argv, environment, profile/DB
  path, sidecar handle, authentication key, raw frame, or native module path.
- [ ] PTY output is chunked and bounded end to end; credit is not replenished until bounded delivery,
  backpressure pauses the producer, and a slow/throwing/closed consumer cannot grow queues or retain
  a PTY.
- [ ] Command, stream, and PTY IDs are generation- and WebView-owner-scoped; foreign/stale IDs,
  unknown/extra fields, invalid dimensions, oversized writes/payloads, duplicate starts, and
  post-close requests are rejected with content-free errors.
- [ ] A sidecar crash fails active reads/streams exactly once, never replays PTY open/write, allows
  at most one restart for a new explicit request, and opens the circuit after a second crash.
- [ ] Window close, app exit, Ctrl-C, SIGTERM, frontend/Tauri startup failure, active output, and
  recovery all terminate/reap the Tauri/sidecar/PTY process groups and remove private snapshots,
  staged run markers, and launcher-owned temporary roots with zero recorded residue.
- [ ] The WebView has only the exact generated broker permissions and required Tauri core authority;
  `withGlobalTauri` is false and no shell, filesystem, dialog, HTTP, opener, updater, SQL, or
  secret-store plugin permission exists.
- [ ] `src/shared/**`, `src/preload/**`, current Electron PTY implementation, prior spike directories,
  production release/update files, and the Tauri 05 evidence/decision have no diff; no root
  `src-tauri/**` or schema migration is created.
- [ ] Smoke/report output contains only allowlisted counts, booleans, versions, categories, timing,
  dimensions, and digests—never paths, names, profile/DTO content, PTY bytes/commands, SQL, secrets,
  keys, raw frames, or environment values.
- [ ] Documentation labels this a disposable bounded development shell: project/workspace reads and
  terminal work, not full backend parity, production readiness, stable cutover, or Electron removal.
- [ ] Named heightened-scrutiny review and independent verification pass; all Validation Gate
  blocking gates pass.

## Implementation Report

After implementation, write `reports/tauri-06-full-renderer-dev-shell-implementation-report.md`
with:

- delivered files and approved deviations;
- exact renderer transport/allowlist and Electron-regression evidence;
- runtime, ABI, native architecture, capability, and sidecar-closure evidence;
- synthetic profile/read parity and source-integrity results;
- PTY started-first, Unicode, resize, backpressure, ownership, cancel/close, crash/restart, and
  zero-residue evidence;
- exact commands and results for focused, Rust, Tauri smoke, and full Electron gates;
- named security review and independent verifier findings/resolutions;
- unsupported feature matrix and privacy scan;
- confirmation that production `src-tauri/**` remains unauthorized and Tauri 05 remains **NO-GO**;
- weakest evidence, residual risks, and the recommended next bounded migration phase.
