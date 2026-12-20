# Plan: Electron-to-Tauri Migration

## Planning Status

**APPROVED AT DEFINITION OF READY on 2026-11-19.** The eight defaults below are now the migration
contract. This file remains a parent roadmap: do not run `/harness-implement` against it
monolithically. Execute the bounded child plans in dependency order.

The request changes the locked architecture in `docs/parallel-agents-spec.md:77-84` and
`docs/implementation-plan/README.md:34-65`. The repository currently contains approximately 55,624
non-test backend TypeScript lines, 209 registered command handlers, 22 event channels, and 10 stream
channels. A full migration is therefore a staged program, not one bounded implementation task.

Tasks 1-5 are the approved readiness work before production cutover; Tasks 6-11 describe the gated
migration sequence. The first executable artifact is `plans/tauri-01-definition-baseline-plan.md`.

## Ticket / Feature

Replace the Electron shell with Tauri to reduce baseline memory and distribution size while
preserving Harness's local-first behavior, persisted data, security boundary, typed transport, and
user-visible capabilities.

## Approved Product and Architecture Decisions

Approved by the product owner on 2026-11-19.

1. **First stable architecture:** Tauri v2 shell plus a supervised, app-owned Node sidecar. Port
   bounded backend domains to Rust later only when profiling or maintainability justifies it. Do not
   attempt a big-bang rewrite of the 55.6K-line TypeScript backend.
2. **First stable platforms:** macOS arm64 and x64. Windows and Linux follow as parity milestones;
   their current packaging jobs are already disabled.
3. **Stable parity:** every active command, event, stream, deep link, updater flow, and core E2E
   journey must have parity before the stable Electron cutover. Incomplete slices may ship only in a
   side-by-side beta using an isolated data root.
4. **Performance budgets:** against the current signed Electron build on the same hardware, require
   at least 35% lower median five-minute idle total-process-tree RSS, 25% lower median RSS with one
   workspace plus one idle terminal, 50% smaller installed footprint, no more than 10% slower cold
   start-to-interactive, and settled idle CPU below 1%.
5. **Credentials:** require explicit one-time reauthentication in the first Tauri stable release.
   Keep legacy `safeStorage` ciphertext intact through the rollback window and never silently delete
   it. Automatic credential migration is a separate heightened-scrutiny deliverable.
6. **Upgrade path:** publish a final Electron bridge release that directs users to a signed Tauri
   installer and explains the credential transition. Do not assume Electron updater metadata can
   install Tauri artifacts.
7. **Persisted data:** preserve the current application identifier (`com.serolo.harness`),
   `harness://` scheme, SQLite data, settings, project roots, worktrees, and history. Never allow the
   Electron and Tauri runtimes to open the same production DB concurrently.
8. **Frozen `AppInfo` compatibility:** append runtime-neutral fields such as `runtime` and
   `runtimeVersion`; retain the existing `electron` field and return an explicitly documented empty
   sentinel in Tauri builds. No existing shared entry is removed, renamed, or reordered.

## Architecture Direction

Use a strangler migration:

1. The existing React renderer runs in Tauri's system WebView.
2. `src/renderer/ipc/index.ts` keeps its public `invoke`, `onEvent`, and `subscribeStream`
   signatures, but a transport adapter replaces `window.api`.
3. The Rust core owns the native window, minimum Tauri capabilities, CSP, lifecycle, deep links,
   menus, dialogs, clipboard, opener, notifications, updater, signing, and sidecar supervision.
4. The Node sidecar initially owns existing TypeScript services, SQLite/Kysely, Git, PTY/process,
   harnesses, integrations, scheduler, knowledge, and observability.
5. A bounded broker maps typed requests, events, streams, cancellation, and `AppError` frames between
   WebView, Rust, and Node. Tauri channels carry high-throughput PTY/turn streams; global events are
   reserved for small broadcasts.
6. Rust domains replace sidecar routes incrementally behind the same frozen TypeScript contract.
   Electron and, later, the Node sidecar are removed only when route coverage reaches zero.

This follows current official Tauri guidance for
[commands and channels](https://v2.tauri.app/develop/calling-rust/),
[frontend events and streaming](https://v2.tauri.app/develop/calling-frontend/),
[Node sidecars](https://v2.tauri.app/learn/sidecar-nodejs/),
[capabilities](https://v2.tauri.app/security/capabilities/),
[deep links](https://v2.tauri.app/plugin/deep-linking/), and the
[updater](https://v2.tauri.app/plugin/updater/).

## Affected Files

### Read before implementing

- `AGENTS.md:1-45` — current Electron working agreement, append-only shared contract, security
  boundary, native-module, migration, and Definition-of-Done rules.
- `.claude/rules/security.md:1-35` — heightened-scrutiny IPC, process/PTY, filesystem, DB, secrets,
  and packaging paths whose protections must be translated rather than discarded.
- `.claude/rules/architecture.md:1-33` — current main/preload/renderer trust zones to replace with
  Rust-core/sidecar/WebView zones.
- `.claude/rules/conventions.md:1-26` — current Electron-native testing and build gate.
- `docs/parallel-agents-spec.md:77-100` — explicit Electron-over-Tauri stack decision and persistent
  data layout; this contract must be superseded deliberately.
- `docs/implementation-plan/README.md:34-65,71-132` — locked v1 stack, process model, repository
  layout, and Electron-backed data root.
- `src/shared/ipc.ts:1-7,151-156,204-1237` — frozen append-only contract: 209 commands, 22 events,
  10 streams, and the Electron-specific `AppInfo.electron` field.
- `src/shared/errors.ts:118-141` — Electron message codec whose public error semantics must survive
  even when its transport-specific encoding becomes unnecessary.
- `src/renderer/ipc/index.ts:1-107` — highest-leverage portability seam; feature code already avoids
  direct Electron access.
- `src/preload/index.ts:13-213` and `src/preload/api.d.ts:42-79` — Electron-only bridge to replace
  after the Tauri transport proves parity.
- `src/main/index.ts:22-31,284-953,955-1001,1025-1135,1144-1345` — Electron imports, context
  assembly, window/CSP, deep links/menu, startup, and ordered teardown currently combined in one
  entrypoint.
- `src/main/context.ts:56-116` — service graph that the sidecar bootstrap must preserve.
- `src/main/ipc/register.ts:21-35,955-1010,1460-1550,2237-2341,5133-5169` — Electron-native APIs,
  typed error boundary, stream registry/control, application handlers, and test-only transport
  probes. There are 209 `handle(...)` registrations in this file.
- `src/main/ipc/events.ts:1-42` and `src/main/ipc/stream.ts:1-294` — typed broadcasts and scoped stream
  lifecycle/backpressure to reproduce with transport-neutral ports.
- `src/main/pty/CLAUDE.md:1-48`, `src/main/pty/index.ts:76-219`, and
  `src/main/process/index.ts:100-150` — PTY, process registry, streaming, and teardown behavior.
- `electron.vite.config.ts:5-89` — renderer plus ten Node/helper build entries; Tauri cannot execute
  those JavaScript helpers without a Node runtime or native rewrites.
- `src/main/process/pty-command.ts:45-49`, `src/main/meta-harness/index.ts:951-953`,
  `src/main/harness/codex.ts:1791`, `src/main/harness/claudeActivityObserver.ts:415-426`, and
  `src/main/delegation/broker.ts:260-320` — representative `process.execPath` /
  `ELECTRON_RUN_AS_NODE` dependencies that must target an explicit bundled runtime.
- `src/main/db/index.ts:11-52`, `src/main/paths.ts:35-70,276-294`, and
  `scripts/migrate.ts:21-39` — SQLite ownership, legacy locations, packaged resources, and
  Electron-ABI migration runner.
- `src/main/integrations/secrets.ts:21-53,86-127` — Electron `safeStorage` ciphertext format; it is
  not directly readable by Tauri Stronghold or a generic Rust keyring.
- `src/main/update/AGENTS.md:1-29`, `src/main/update/index.ts:19-340`, and
  `electron-builder.release.yml:1-30` — updater trust/state machine and current release assumptions;
  Tauri updater signatures and metadata are incompatible.
- `src/main/telemetry/AGENTS.md:1-19`, `src/main/telemetry/index.ts:1-68`, and
  `src/renderer/telemetry.ts:1-29` — Electron Sentry/crashReporter integrations and consent contract.
- `package.json:14-98`, `scripts/dev.mjs:12-105`, `scripts/vitest-electron.mjs:1-62`,
  `vitest.config.ts:1-54`, `playwright.config.ts:1-13`, and `e2e/boot.spec.ts:1-86` — current
  Electron build, native ABI, unit runner, and E2E infrastructure.
- `ci/harness-gates.sh:29-103`, `.github/workflows/ci.yml:1-38`,
  `.github/workflows/app-bundle.yml:1-254`, and `.github/workflows/release.yml` — gates, CI, signing,
  notarization, architecture verification, and publishing that require a staged replacement.

### Modify during the readiness milestone (Tasks 1-5 only)

- `docs/parallel-agents-spec.md` — after approval, record the new target architecture and budgets.
- `docs/implementation-plan/README.md` — after approval, replace the locked Electron decision with
  the approved staged Tauri model.
- `package.json` — add benchmark/spike scripts without removing the Electron path.
- `ci/harness-gates.sh` — add opt-in Tauri spike/performance gates; keep the current blocking gate
  until stable cutover.
- `.gitignore` — ignore Rust/Tauri and benchmark outputs while retaining committed fixtures/reports.

### Create during the readiness milestone

- `docs/adr/tauri-migration.md` — approved target, rejected alternatives, budgets, credential/data
  policy, platform scope, and cutover gates.
- `docs/tauri-route-parity.md` — disposition matrix for every command, event, and stream.
- `scripts/benchmark-desktop.mjs` and `scripts/benchmark-desktop.test.ts` — repeatable total-process-
  tree benchmark and report schema.
- `reports/benchmarks/electron-baseline.json` — same-machine baseline evidence (machine metadata but
  no user paths, repository names, prompts, or terminal output).
- `spikes/tauri-shell/` — disposable Tauri v2 shell/transport/sidecar prototype, kept isolated from
  production configuration until the ADR is accepted.
- `plans/tauri-01-foundation-plan.md` through later bounded child plans — executable PIV artifacts
  produced after the readiness gates pass.

### Candidate production migration areas (decompose; do not edit as one task)

- `src-tauri/**` — production Rust core, capabilities, plugins, broker, lifecycle, tests, and bundle
  configuration.
- `src/renderer/ipc/index.ts` and focused transport tests — Tauri adapter behind stable feature API.
- `src/main/index.ts`, `src/main/ipc/**`, `src/main/paths.ts`, `src/main/logging.ts`,
  `src/main/telemetry/**`, `src/main/update/**`, and native shell handlers — extract portable backend
  runtime and host ports.
- Every `process.execPath` / `ELECTRON_RUN_AS_NODE` call site — target an explicit bundled Node/helper
  executable.
- Packaging, CI, E2E, privacy/release docs, root/nested `AGENTS.md`, and `.claude/rules/**` — move
  gates and documentation only as each runtime becomes authoritative.
- `src/preload/**`, Electron configuration, Electron dependencies, and Electron-only scripts — delete
  only in the final zero-route cutover.

## Ordered Tasks

### Task 1 — Approve the Definition of Ready and write the architecture ADR

- **What:** Resolve the eight decisions above; record the approved end state, sidecar lifetime,
  platform order, parity policy, performance budgets, credential policy, data ownership,
  `AppInfo.electron` compatibility, beta isolation, and rollback policy. Amend the locked spec before
  production code changes.
- **Pattern:** `docs/parallel-agents-spec.md:77-84` — replace an explicit stack decision with an
  equally explicit, evidence-backed decision rather than silently diverging.
- **Gotcha:** Approval selects the sidecar-first route; changing to an immediate full-Rust rewrite or
  changing the budgets/platform/credential policy requires an ADR amendment before implementation.
- **Validate:** `rg -n "Tauri|sidecar|RSS|credentials|rollback|com.serolo.harness|harness://" docs/adr/tauri-migration.md docs/parallel-agents-spec.md docs/implementation-plan/README.md`

### Task 2 — Capture a reproducible Electron performance baseline

- **What:** Build a benchmark harness that launches a signed/release-equivalent app with an isolated
  profile and measures cold start-to-interactive, complete process-tree RSS/CPU after five minutes,
  one-workspace idle RSS, one-idle-terminal RSS, sustained-terminal RSS/CPU, installed footprint, and
  packaged artifact size. Run at least five samples, retain medians, record OS/CPU/architecture/app
  version, and redact user content and paths.
- **Pattern:** `e2e/boot.spec.ts:27-47` — reuse the isolated data-root approach; extend process-tree
  observation outside the renderer rather than measuring one PID.
- **Gotcha:** Measuring only the Tauri binary would hide WebView and Node-sidecar costs. Electron and
  Tauri must be built with equivalent optimization, telemetry, startup data, and hardware.
- **Validate:** `node scripts/vitest-electron.mjs run scripts/benchmark-desktop.test.ts` and
  `npm run benchmark:desktop -- --runtime electron --samples 5`

### Task 3 — Prove the Tauri transport and minimum capability boundary

- **What:** In `spikes/tauri-shell`, render the existing React entry; prove typed request/response,
  broadcast event, high-throughput channel stream, cancellation, listener cleanup, and serialized
  `AppError { code, message, details }` round trips. Configure one main-WebView capability containing
  only custom broker commands and minimum core window/event permissions. Do not grant frontend shell,
  filesystem, SQL, updater-install, or secret-store access in the spike.
- **Pattern:** `src/renderer/ipc/index.ts:49-107` and `e2e/ipc.spec.ts:45-103` — preserve caller-facing
  behavior while swapping the transport below it.
- **Gotcha:** Tauri events are JSON and not intended for high-throughput PTY/token output; use
  `Channel<T>` for streams. Tauri capabilities restrict exposure but do not replace payload
  validation in privileged code.
- **Validate:** `cargo fmt --manifest-path spikes/tauri-shell/src-tauri/Cargo.toml --check`,
  `cargo clippy --manifest-path spikes/tauri-shell/src-tauri/Cargo.toml --all-targets -- -D warnings`,
  `cargo test --manifest-path spikes/tauri-shell/src-tauri/Cargo.toml`, and the spike transport E2E.

### Task 4 — Prove sidecar packaging, helper runtime, PTY, and shutdown

- **What:** Package a per-architecture Node sidecar with `better-sqlite3` and `node-pty`; launch it
  only from Rust; use authenticated bounded framing with request IDs; and prove crash detection,
  bounded restart, cancellation, and descendant teardown. Inject an explicit helper runtime path and
  prove representative MCP, hook, and launcher entrypoints no longer depend on Electron's executable.
  Exercise PTY input/output, resize, Unicode, exit code, 10 MB sustained output, backpressure, and
  cancellation.
- **Pattern:** `src/main/pty/index.ts:94-219`, `src/main/process/registry.ts`, and
  `src/main/ipc/stream.ts:104-160` — retain current ownership and terminal-path cleanup guarantees.
- **Gotcha:** Tauri's sidecar support packages binaries, not a magical Node environment. Native
  addons, helper JS entries, architecture suffixes, signing, stdout protocol corruption, and
  `process.execPath` behavior must all be proven. Never expose the shell plugin to the WebView.
- **Validate:** sidecar protocol unit tests; packaged smoke on macOS arm64 and x64; a post-close
  process-tree assertion showing zero surviving sidecar, PTY, agent, run-script, MCP, or hook PIDs.

### Task 5 — Prove data discovery, credential policy, updater transition, and benchmark delta

- **What:** Open a copied Electron profile read-only, discover the legacy DB/settings/project roots,
  confirm WAL/SHM-safe backup and exclusive ownership, and demonstrate the approved credential UX
  without deleting ciphertext. Build a signed throwaway Tauri artifact, exercise updater signature
  validation, and compare its complete process tree/artifact against Task 2. Update the ADR with
  measured results and a go/no-go decision.
- **Pattern:** `src/main/paths.ts:35-70`, `src/main/db/index.ts:30-52`,
  `src/main/integrations/secrets.ts:86-127`, and `src/main/update/AGENTS.md:1-29`.
- **Gotcha:** Never run Electron and Tauri against the same live DB. Tauri Stronghold is not an
  Electron `safeStorage` decoder. Electron updater metadata/assets are not Tauri updater metadata or
  signatures. Test only copied disposable profiles.
- **Validate:** upgrade-spike test from a seeded copied profile; invalid-signature/offline updater
  tests; `npm run benchmark:desktop -- --runtime tauri-spike --samples 5`; ADR records whether all
  approved budgets passed.

### Task 6 — Generate bounded child plans and keep dual-runtime gates green

- **What:** Turn the approved ADR and spike evidence into separately executable plans. Minimum split:
  `tauri-01-foundation`, `tauri-02-transport`, `tauri-03-sidecar-runtime`,
  `tauri-04-native-shell`, `tauri-05-data-secrets`, `tauri-06-testing-packaging`, and
  `tauri-07-cutover`. Each child plan must name route/file ownership, parity fixtures, rollback,
  exact validation, and heightened-scrutiny review.
- **Pattern:** this plan's `## Execution Strategy`; one owner for shared transport files, independent
  owners for non-overlapping native shell, data, runtime, and packaging modules.
- **Gotcha:** Do not execute Tasks 7-11 from this parent roadmap. Every child phase gets a fresh PIV
  loop and must leave the Electron path green until its cutover gate is met.
- **Validate:** every child plan passes `/harness-plan` structure review and contains an independently
  runnable validation gate.

### Task 7 — Build the production Tauri shell and transport in dual-runtime mode

- **What:** Create production `src-tauri/**`, minimum capabilities/CSP, window/menu/deep-link/single-
  instance lifecycle, transport broker, and renderer adapter. Keep Electron bootable. Add exhaustive
  route-manifest and representative payload/error/stream fixtures; preserve all feature-code imports.
- **Pattern:** readiness transport spike plus `src/renderer/ipc/index.ts:49-107`.
- **Gotcha:** IPC/preload replacement is heightened scrutiny. A single generic broker command still
  requires a closed route allowlist, bounded payloads, ownership checks, and current handler-level
  validation.
- **Validate:** child plan `tauri-01`/`tauri-02` gates plus both Electron and Tauri smoke suites.

### Task 8 — Extract and supervise the Node backend sidecar

- **What:** Separate `AppContext` creation and ordered shutdown from Electron lifecycle; make command,
  event, and stream registration transport-neutral; package the backend/native modules/helpers; and
  make Rust own sidecar readiness, crash handling, cancellation, and descendant teardown.
- **Pattern:** `src/main/index.ts:284-953,1179-1345` and `src/main/ipc/register.ts:955-1010`.
- **Gotcha:** Process/PTY, DB, filesystem, secrets, and transport are all heightened scrutiny. A
  sidecar crash must fail pending work with typed errors and cannot leave the DB or processes owned by
  a replacement process accidentally.
- **Validate:** child plan `tauri-03` gates, route parity matrix at 100%, crash/restart and zero-orphan
  golden tests.

### Task 9 — Cut native shell, data, secrets, telemetry, and updater behavior to Tauri

- **What:** Move dialogs, clipboard, opener, notifications, menus, window focus, deep links, single
  instance, native file drop, updater, logging, and crash reporting to narrow Rust host services.
  Preserve the approved legacy data root/migration, reauthentication UX, consent behavior, signing,
  notarization, and forward-update flow.
- **Pattern:** current Electron-native imports in `src/main/index.ts`, `src/main/ipc/register.ts`,
  `src/main/harness/notifications.ts`, `src/main/telemetry/**`, and `src/main/update/**`.
- **Gotcha:** Do not enable broad frontend plugin defaults. Keep sensitive operations behind custom
  validated commands. A migration without a rollback marker/backup is not acceptable even if the DB
  schema is unchanged.
- **Validate:** child plans `tauri-04`/`tauri-05`; seeded-profile upgrade, deep-link/single-instance,
  consent, invalid update signature, signing/notarization, and rollback tests.

### Task 10 — Replace Electron-bound test, CI, packaging, and release infrastructure

- **What:** Run backend Vitest under plain Node ABI, renderer tests with Tauri IPC mocks, Rust mock-
  runtime tests, protocol integration tests, and WebdriverIO Tauri E2E (embedded provider on macOS).
  Add blocking `cargo fmt --check`, Clippy warnings-denied, Cargo tests, frontend/backend Vitest,
  Tauri build, dependency/audit, E2E, packaged smoke, and performance budgets. Produce signed,
  notarized Tauri artifacts and Tauri updater signatures without weakening the current release
  authority.
- **Pattern:** `ci/harness-gates.sh:43-103`, `vitest.config.ts:31-53`, and current CI/release workflows.
- **Gotcha:** Keep the Electron gates until the stable cutover. Do not treat a smaller installer as
  success if the complete Tauri/WebView/sidecar process tree misses memory budgets.
- **Validate:** child plan `tauri-06` full matrix and two-version signed update rehearsal.

### Task 11 — Perform stable cutover and remove Electron only at zero routes

- **What:** Freeze route additions, prove every active route and golden journey on Tauri, publish the
  final Electron bridge release, complete a beta rollback rehearsal, then remove `src/preload/**`,
  Electron main/window adapters, electron-vite/builder/updater/Sentry dependencies, Electron ABI
  rebuild/test scripts, and Electron-only documentation. Keep the Node sidecar until separate Rust
  child plans reach zero sidecar routes.
- **Pattern:** the route-parity matrix and approved ADR, not a search-and-delete pass.
- **Gotcha:** Deleting Electron before update/data/credential/process parity can strand users or lose
  access. Deleting the Node sidecar is a separate milestone from deleting Electron.
- **Validate:** child plan `tauri-07`; full gate, signed update from bridge release, clean-profile and
  upgraded-profile E2E, zero Electron imports/dependencies/config, performance gate, named security
  review, independent verifier, and human review.

## Execution Strategy

*How later `/harness-implement` child plans should build this. Do not implement the parent roadmap
monolithically.*

- **Task shape:** Cross-cutting, heightened-scrutiny, multi-release architecture migration across
  native shell, IPC, streaming, process/PTY execution, DB/data, secrets, updater, packaging, and all
  test infrastructure.
- **Pattern:** orchestrator-workers for independent bounded contexts, with evaluator-optimizer at
  every transport/data/release cutover.
- **Agents:** deep-dive/architecture owner · coder (Tauri shell/security) · coder (transport) · coder
  (Node runtime/process/PTY) · coder (data/secrets) · coder (testing/packaging) · independent
  test-author per child phase · mandatory code-review · mandatory verifier.
- **Orchestration:** prefer a team if available, otherwise parallel subagents; sequence phases through
  explicit evidence gates. Use a single augmented agent for narrow child tasks.
- **Parallel decomposition + file ownership:** only the transport owner edits `src/shared/ipc.ts`,
  `src/renderer/ipc/**`, transport fixtures, and the route matrix. Shell owner owns `src-tauri` window/
  plugin/capability modules. Runtime owner owns sidecar protocol, backend bootstrap, process/PTY, and
  helper executable injection. Data owner owns paths/DB/secrets/migration. Packaging owner owns gates,
  E2E, workflows, release docs, and benchmarks. Shared entrypoints change only in sequenced
  integration tasks.
- **Rationale:** the modules are independently investigable but converge on sensitive boundaries;
  bounded ownership reduces file conflicts while independent testing/review refutes parity and
  security assumptions before each cutover.

## Execution Bounds

- **Parent-roadmap rule:** never attempt this entire plan in one `/harness-implement` run. Tasks 1-5
  form the readiness milestone; Tasks 7-11 require approved child plans and fresh PIV loops.
- **Per child-plan work budget:** 30 minutes / 40 tool calls per implementation session; split again
  when the child cannot meet that bound honestly.
- **Progress watchdog:** stop after 10 minutes without a verified finding, passing focused test, or
  completed plan section.
- **Blocked-stop condition:** stop after two failed attempts at the same required dependency and
  record the blocker instead of waiting indefinitely.
- **Cutover rule:** no phase removes the currently working runtime until its replacement passes route
  parity, packaged smoke, rollback, and the relevant performance/security gates.

## Validation Gate

During readiness and dual-runtime work, the current gate remains blocking:

```sh
bash ci/harness-gates.sh format lint typecheck
bash ci/harness-gates.sh
```

Every production Tauri child plan must add and pass, at minimum:

```sh
npx prettier -c .
npx eslint .
npx tsc -b
node scripts/vitest-node.mjs run
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
npm run build:tauri
npm run test:e2e:tauri
npm run benchmark:desktop -- --compare electron-baseline tauri-release
```

Commands naming files that do not exist yet are target gates for the corresponding child plan, not
commands to run against the current Electron tree.

## Acceptance Criteria

- [ ] A repeatable benchmark records Electron and Tauri cold start, five-minute idle total-process-
  tree RSS/CPU, one-workspace RSS, active-terminal RSS, and installed artifact size on identical
  hardware.
- [ ] The signed Tauri release meets every approved numeric performance budget.
- [ ] All 209 commands, 22 events, and 10 streams have an explicit disposition and automated
  contract coverage; no channel is silently dropped or renamed.
- [ ] Renderer feature code continues to use stable `invoke`, `onEvent`, and `subscribeStream`
  functions and receives no Node, Rust, raw sidecar, filesystem, SQL, shell, or secret capability.
- [ ] Typed `AppError` data survives requests and streams; cancellation releases listeners and
  backend producers.
- [ ] PTY output/input/resize/Unicode/exit/backpressure/cancellation works without ordering or leak
  regressions.
- [ ] Closing, crashing, or updating stops the sidecar, agents, PTYs, run scripts, helpers, watchers,
  scheduler, telemetry, and DB cleanly; automated evidence finds no surviving descendants.
- [ ] Existing SQLite data, settings, roots, worktrees, history, and tasks remain available; rollback
  is possible without concurrent DB access or schema downgrade.
- [ ] Credentials follow the approved policy; plaintext never reaches logs, renderer state, SQLite,
  protocol errors, reports, or artifacts, and legacy ciphertext is not silently deleted.
- [ ] `com.serolo.harness`, `harness://`, single-instance/deep-link behavior, menus, dialogs,
  clipboard, external opening, notifications, focus behavior, and native file handling retain parity.
- [ ] The first stable artifact is signed/notarized, uses Tauri updater signatures, and has tested
  forward-update and rollback runbooks.
- [ ] The main WebView has minimum capabilities; frontend-wide shell, filesystem, SQL, updater-
  install, and secret-store permissions are absent.
- [ ] Rust format/Clippy/tests, frontend/backend Vitest, protocol integration, Tauri build, E2E,
  dependency, packaged-smoke, and performance checks are blocking gates.
- [ ] Electron/preload/ABI/build/update/telemetry infrastructure is removed only after Electron route
  coverage is zero; the Node sidecar is removed only after separate Rust route coverage reaches zero.
- [ ] Spec, rules, workflows, release/privacy docs, and README describe the new trust/process model.
- [ ] Every heightened-scrutiny child phase receives named security review, independent verification,
  and human review.

## Key Risks

1. Silent loss of Electron-encrypted credentials.
2. Orphaned PTYs, agents, hooks, or helper processes on sidecar/app shutdown.
3. Reordered or unbounded high-throughput PTY/turn streaming.
4. Concurrent Electron/Tauri access to one SQLite database or unsafe WAL migration.
5. WebView differences affecting Monaco, xterm/WebGL, drag/drop paths, CSP, shortcuts, and layout.
6. Shipping a smaller installer while the Node sidecar leaves total memory above budget.
7. Incompatible updater/signing transition stranding installed Electron users.
8. Over-broad Tauri capabilities recreating the renderer-to-system exposure the preload prevents.
9. A big-bang branch that makes parity, review, and rollback unprovable.
