# Plan: Tauri 01 — Definition and Electron Baseline

## Ticket / Feature

Record the approved Electron-to-Tauri architecture contract and capture a reproducible Electron
performance baseline before any production Tauri runtime code is introduced.

## Scope and Decisions

This is the first executable child of `plans/tauri-migration-plan.md`. The product owner approved the
parent roadmap's defaults on 2026-11-19:

- Tauri v2 plus a supervised Node sidecar for the first stable release.
- macOS arm64 and x64 first; Windows and Linux follow.
- Full active-route and core-journey parity before stable cutover.
- At least 35% lower median idle total-process-tree RSS, 25% lower median one-workspace/idle-terminal
  RSS, 50% smaller installed footprint, no more than 10% slower cold start, and settled idle CPU
  below 1%.
- Explicit one-time credential reauthentication, with legacy ciphertext retained through rollback.
- A final Electron bridge release followed by a signed Tauri installer.
- Existing app identity, deep-link scheme, SQLite data, settings, project roots, worktrees, and
  history are preserved.
- The frozen `AppInfo.electron` shape remains; later work appends runtime-neutral fields.

This child plan changes documentation and benchmark tooling only. It does **not** add Tauri
dependencies, create `src-tauri`, change IPC, move data, touch credentials, or remove Electron.

## Affected Files

### Read before implementing

- `plans/tauri-migration-plan.md:1-437` — approved parent decisions, architecture, roadmap, budgets,
  risks, and cutover gates.
- `docs/parallel-agents-spec.md:44-84` — current architecture diagram and explicit Electron-over-
  Tauri decision that must become an approved transition contract without pretending Tauri already
  ships.
- `docs/parallel-agents-spec.md:86-100` — current data layout that the migration promises to keep.
- `docs/implementation-plan/README.md:20-65` — locked v1 stack and no-cross-language-codegen rationale.
- `docs/implementation-plan/README.md:71-132` — Electron repository layout and user-data ownership.
- `docs/implementation-plan/README.md:364-426` — Electron security, commands, tests, E2E, and native-
  module notes that remain authoritative until cutover.
- `AGENTS.md:1-45` — current working agreement; do not rewrite active Electron rules prematurely.
- `.claude/rules/security.md:1-35` — heightened-scrutiny boundaries that the ADR must carry forward.
- `.claude/rules/architecture.md:1-33` — current process model; remains active while this child lands.
- `.claude/rules/conventions.md:1-26` — current test/build conventions.
- `package.json:14-31,57-98` — scripts and existing benchmark-capable dependencies (`tsx`, Playwright)
  to reuse without adding a benchmark library.
- `scripts/dev.mjs:12-105` — process launch and signal-forwarding patterns.
- `e2e/boot.spec.ts:24-86` — isolated data root, built-app launch, readiness round trip, and renderer-
  hardening assertions.
- `e2e/session-activity-map.spec.ts:1-60` — representative seeded/interactive E2E setup to mirror for
  non-idle scenarios.
- `playwright.config.ts:1-13` — serialized desktop E2E convention.
- `vitest.config.ts:9-53` — current project includes; a benchmark unit test outside `src/**` needs an
  explicit include or a test under `src/test`.
- `ci/harness-gates.sh:29-103` — current blocking gate; benchmark unit tests should join the normal
  suite, while hardware performance measurements stay out of ordinary CI.
- `.gitignore` — generated app profiles, samples, and raw process snapshots must not be committed.
- `.github/workflows/app-bundle.yml:18-153` — macOS arm64/x64 release-equivalent build inputs and
  artifact layout.

### Modify

- `docs/parallel-agents-spec.md` — supersede the old permanent Electron decision with a dated,
  approved migration decision while labeling Electron as the current production runtime.
- `docs/implementation-plan/README.md` — add a migration-status section pointing to the ADR and parent
  roadmap; preserve current implementation instructions until each child cutover lands.
- `package.json` — add a deterministic `benchmark:desktop` script using existing `tsx`; do not change
  build/package/test scripts or dependencies.
- `vitest.config.ts` — include the focused benchmark test in the Node project if it lives under
  `scripts/`.
- `.gitignore` — ignore generated benchmark profiles/raw samples while allowing the reviewed summary
  baseline report.

### Create

- `docs/adr/tauri-migration.md` — approved target, current-vs-target process model, alternatives,
  budgets, credential/data/update/platform/parity policies, security invariants, phase gates, and
  amendment rules.
- `scripts/benchmark-desktop.ts` — macOS-first benchmark CLI that launches a supplied built app with
  an isolated profile and emits a versioned, sanitized JSON report.
- `scripts/benchmark-desktop.test.ts` — CLI/schema, process-tree, aggregation, threshold, and
  redaction tests.
- `scripts/benchmark-scenarios.ts` — typed scenario definitions and pure aggregation/process parsing
  helpers shared by CLI and tests.
- `reports/benchmarks/electron-baseline.json` — reviewed median baseline summary with machine class,
  OS, architecture, Harness version/commit, artifact identity, sample count, and no sensitive paths
  or product content.
- `docs/benchmarks/desktop.md` — prerequisites, exact commands, scenario fixtures, interpretation,
  noise controls, redaction, rerun rules, and comparison policy.

## Ordered Tasks

### Task 1 — Record the approved migration ADR and update locked architecture docs

- **What:** Write the ADR with `Accepted` status and the eight approved decisions. Include current and
  target process diagrams; explain why sidecar-first was selected over big-bang Rust and staying on
  Electron; define the WebView/Rust/Node trust zones; retain command-level validation and all
  heightened-scrutiny rules; define rollback/amendment rules. Update the two locked architecture docs
  to point to the ADR and distinguish **current production Electron** from **approved target Tauri**.
- **Pattern:** `docs/parallel-agents-spec.md:77-84` — replace the old rationale with a dated decision
  trail, not an ahistorical rewrite. `docs/implementation-plan/README.md:20-30` — keep existing phases
  honest while linking the new migration program.
- **Gotcha:** Documentation must not claim `src-tauri`, Rust gates, Tauri updater, or sidecar packaging
  exists yet. `AGENTS.md` and active `.claude/rules` continue governing Electron until a later child
  introduces dual-runtime code and updates those rules atomically.
- **Validate:** `rg -n "Accepted|2026-11-19|sidecar|35%|25%|50%|reauthentication|com.serolo.harness|harness://|rollback" docs/adr/tauri-migration.md docs/parallel-agents-spec.md docs/implementation-plan/README.md`

### Task 2 — Define a versioned, privacy-safe benchmark model

- **What:** Create typed scenario/report definitions for `cold-start`, `idle-5m`, `workspace-idle`,
  `terminal-idle`, and `terminal-throughput`. Each raw sample records wall-clock milliseconds,
  complete process-tree RSS KiB, settled CPU percentage, installed footprint bytes, artifact bytes,
  and child count where applicable. The summary records sample count and medians; comparison computes
  percentage deltas against named budgets. Reject non-finite/negative measurements, mixed runtime/
  architecture/version samples, fewer than five samples, and unknown schema versions.
- **Pattern:** `src/shared/telemetry.ts` and `src/main/telemetry/policy.ts` for closed, content-free
  measurement vocabulary; keep this tooling outside the runtime telemetry system.
- **Gotcha:** Reports must not include usernames, home/workspace paths, repository names, process
  command lines, prompts, terminal output, environment variables, tokens, or raw IPC payloads. PID is
  transient collection state and must not appear in committed summaries.
- **Validate:** `node scripts/vitest-electron.mjs run scripts/benchmark-desktop.test.ts`

### Task 3 — Implement process-tree and artifact measurement without shell strings

- **What:** Implement a macOS-first CLI with explicit argument parsing: `--runtime electron`,
  `--app <absolute .app path>`, `--scenario <id>`, `--samples >=5`, `--profile-fixture <path>` where
  required, and `--output <path>`. Launch through Playwright's Electron API with a fresh temp data root
  per sample, wait for the real `app:ping` readiness round trip, and close cleanly. For each sampling
  point, call fixed OS executables with argument arrays (for example `/bin/ps` and `/usr/bin/du`),
  discover descendants by PID/PPID, and aggregate the complete tree. Bound startup, settle, scenario,
  and shutdown timeouts; on failure, kill the owned tree and emit a content-free diagnostic.
- **Pattern:** `e2e/boot.spec.ts:27-69` for built app launch/readiness and `scripts/dev.mjs:25-29,86-105`
  for argument-array process/signal handling.
- **Gotcha:** This is process-execution tooling. Never interpolate app/profile paths into a shell
  command. Do not count unrelated WebKit/Electron processes: start from the launched root PID and
  follow PPID ownership. Do not compare Debug vs Release or signed vs unpacked builds. Temporary
  profiles must be explicit validated paths and removed only after the owned app is closed.
- **Validate:** `node scripts/vitest-electron.mjs run scripts/benchmark-desktop.test.ts` and a one-
  sample non-committing smoke run against a local packaged Electron app.

### Task 4 — Add deterministic scenario drivers and noise controls

- **What:** Implement each scenario using isolated, versioned fixtures: boot readiness for cold start;
  five-minute post-start settle for idle; one seeded workspace for workspace idle; one open xterm/PTY
  for terminal idle; and a fixed local byte generator for terminal throughput. Each scenario must
  verify it reached the intended state before sampling, avoid network access and real provider CLIs,
  stop all processes afterward, and fail rather than silently falling back to idle. Document power,
  thermal, foreground/background, warm-cache, sample-order, and outlier policy.
- **Pattern:** existing E2E fake harness and temporary-profile patterns under `e2e/**`; reuse fixtures
  rather than a user's DB or repository.
- **Gotcha:** `AGENTAPP_E2E=1` changes single-instance behavior and registers a test channel; record
  the mode and use the identical mode for Electron and Tauri comparisons. Terminal throughput data
  must be generated locally and must not be retained in reports.
- **Validate:** focused benchmark tests plus five samples per scenario on one release-equivalent local
  Electron artifact; assert zero owned descendants after every sample.

### Task 5 — Capture and review the Electron baseline

- **What:** Build/package a release-equivalent Electron artifact for each available first-release
  architecture, run five or more samples per scenario on a quiet machine, and write only the reviewed
  median summary to `reports/benchmarks/electron-baseline.json`. Record the exact artifact hash,
  Harness version/commit, OS version, CPU model, architecture, and measurement timestamp. Run the
  documented redaction checker before commit. If only one architecture is locally available, mark the
  other baseline as pending rather than fabricating or mixing CI numbers.
- **Pattern:** `.github/workflows/app-bundle.yml:18-153` for architecture-specific release-equivalent
  inputs and artifact verification.
- **Gotcha:** Hosted CI performance numbers are noisy and not interchangeable with the approved
  same-hardware comparison. Signing/notarization credentials are not required for local collection,
  but Electron and Tauri comparisons must use equivalently optimized packaged artifacts. Never use a
  real user profile.
- **Validate:** `npm run benchmark:desktop -- --runtime electron --app <absolute-app-path> --scenario all --samples 5 --output reports/benchmarks/electron-baseline.json`, then the report validator/redaction test.

### Task 6 — Wire documentation and tests into the existing gate without adding flaky perf CI

- **What:** Add `benchmark:desktop` to package scripts, include the benchmark unit test in the Node
  Vitest project, and ensure the normal test gate exercises parsing/aggregation/redaction. Add ignore
  rules for temporary profiles and raw sample files. Document that real performance collection is a
  manual/release-host gate until a dedicated controlled runner exists; ordinary PR CI must not fail
  on wall-clock/RSS variance.
- **Pattern:** `package.json:16-30`, `vitest.config.ts:31-43`, and
  `ci/harness-gates.sh:56-63` — join the deterministic suite and leave hardware measurement outside
  the general gate.
- **Gotcha:** Do not add network dependencies, privileged process inspection, production telemetry,
  or a flaky threshold check to ordinary CI. `package-lock.json` should remain unchanged because this
  child reuses installed dependencies.
- **Validate:** `bash ci/harness-gates.sh format lint typecheck tests` followed by the full gate.

## Execution Strategy

*How `/harness-implement` should build this child plan.*

- **Task shape:** Bounded architecture/documentation plus performance-tooling milestone with
  process-execution and privacy concerns, but no production IPC/runtime change.
- **Pattern:** prompt-chaining + evaluator-optimizer.
- **Agents:** coder (ADR/docs + benchmark tooling) · test-author (independent parser/process-tree/
  redaction tests) · code-review (process execution, privacy, reproducibility) · verifier (baseline
  evidence and gate truth).
- **Orchestration:** sequential for Tasks 1-3; benchmark scenario fixtures and independent tests may
  proceed in parallel after the report schema is frozen; code-review and verifier are mandatory at
  the end.
- **Parallel decomposition + file ownership:** coder owns docs, package/config, and benchmark source;
  test-author owns `scripts/benchmark-desktop.test.ts` and may add non-overlapping fixtures. Only one
  owner edits `package.json`, `vitest.config.ts`, and `.gitignore`.
- **Rationale:** the schema and launch contract are dependencies for every scenario; independent
  tests/review are worthwhile because a benchmark can look precise while measuring the wrong process
  tree or leaking machine data.

## Execution Bounds

- **Work budget:** 30 minutes / 40 tool calls per implementation session. If Tasks 3-5 exceed the
  bound, stop after the latest green task and continue in a fresh session using the implementation
  report; do not weaken scenarios to claim completion.
- **Progress watchdog:** stop after 10 minutes without a verified finding, passing focused test, or
  completed artifact.
- **Blocked-stop condition:** after two failed attempts at the same packaging, process-inspection, or
  fixture dependency, record the blocker and exact resume step instead of retrying indefinitely.
- **External evidence:** missing access to one architecture blocks only that architecture's baseline;
  mark it pending and do not substitute unrelated hardware.

## Validation Gate

Run after all tasks from the repository root:

```sh
node scripts/vitest-electron.mjs run scripts/benchmark-desktop.test.ts
bash ci/harness-gates.sh format lint typecheck tests
bash ci/harness-gates.sh
```

Then demonstrate the benchmark against a disposable packaged Electron profile using the exact command
documented in `docs/benchmarks/desktop.md`.

## Acceptance Criteria

- [ ] The accepted ADR records all eight approved decisions, alternatives, security invariants,
  budgets, phase gates, rollback, and amendment policy.
- [ ] Locked architecture docs distinguish current Electron reality from approved Tauri target
  architecture without claiming unimplemented work exists.
- [ ] The benchmark covers cold start, idle, workspace idle, terminal idle, terminal throughput,
  installed footprint, artifact size, settled CPU, complete process-tree RSS, and child count.
- [ ] Each scenario uses an isolated deterministic profile/fixture, verifies readiness, avoids network
  and user data, and leaves zero owned descendants.
- [ ] Reports reject invalid/mixed/undersampled input and committed summaries contain no paths,
  usernames, commands, repository data, prompts, output, environment values, tokens, raw payloads, or
  PIDs.
- [ ] At least five samples per available macOS architecture/scenario produce reviewed medians in the
  versioned Electron baseline; unavailable architecture evidence is explicitly pending.
- [ ] Benchmark parser, process-tree aggregation, medians, percentage deltas, budgets, timeouts,
  redaction, and failure cleanup have focused automated tests.
- [ ] Ordinary CI runs deterministic benchmark tests but not hardware threshold measurements.
- [ ] Existing Electron build/package/runtime behavior and frozen `src/shared/**` remain unchanged.
- [ ] All Validation Gate blocking gates pass and `/verify` records the artifact, baseline, named
  process-execution/privacy review, and weakest remaining evidence.
