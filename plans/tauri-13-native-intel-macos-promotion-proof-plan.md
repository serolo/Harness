# Plan: Tauri 13 native Intel macOS promotion proof

## Ticket / Feature

Prove that the disposable Tauri promotion app runs, shuts down, updates, and rolls back on native
Intel macOS, and measure its performance against an equivalent Electron package on the same
controlled Intel host. **Production Tauri remains NO-GO.**

## Scope and starting evidence

- Tauri 05 established the disposable package and native arm64 lifecycle. The arm64 comparison
  passed all five candidate budgets, and the separate arm64 updater rehearsal passed signed
  installation, relaunch, twelve rejection cases, and known-good restore. The Intel package and both
  x64 benchmark reports are still pending. The current checkout is on arm64.
- Tauri 11 proved exclusive database ownership and recovery with a generated Harness SQLite
  database on arm64. Tauri 12 independently proved disposable Keychain preflight, five process-kill
  cases, and rollback to the unchanged Electron fixture on arm64. Use their confinement and
  cleanup patterns and run their local regression gates. The Intel package smoke exercises fixture
  models. Keep the architecture and scope of each native database and Keychain result explicit.
- Use the existing `com.serolo.harness.tauri-promotion-proof` identity, the existing two WebView
  permissions, and runner-created synthetic data. Preserve Electron behavior, release workflows,
  and frozen shared contracts. Production root `src-tauri`, live profiles, production credentials
  and feeds, publishing, and production cutover are out of scope. Developer ID signing and
  notarization remain a separate phase. Ad-hoc application signatures and ephemeral updater
  signatures are sufficient for this disposable rehearsal.

## Affected Files

### Read before implementing

- `plans/tauri-migration-plan.md` (lines 217–258) and `docs/adr/tauri-migration.md` (lines 48–93) for
  the existing release, performance, and security gates.
- `reports/tauri-05-promotion-readiness.md` (lines 14–31 and 70–81),
  `reports/benchmarks/arm64-controlled.md` (lines 3–27), and `reports/tauri-real-updater-arm64.md`
  (lines 3–50) for the existing arm64 evidence and open Intel requirements.
- `reports/tauri-11-exclusive-database-ownership.md` (lines 8–31) and
  `reports/tauri-12-credential-reauthentication.md` (lines 18–43) for the completed disposable
  ownership and credential boundaries.
- `.github/workflows/tauri-promotion-readiness.yml` (lines 13–52, 54–80, and 157–179) for native
  setup and the separate credentialed path. `ci/tauri-promotion-gates.sh` (lines 15–73) documents
  the local and packaged gates. Check `spikes/tauri-promotion/AGENTS.md` and
  `spikes/tauri-promotion/src-tauri/capabilities/main.json` before touching the spike.
- `scripts/tauri-promotion-stage.mjs` (lines 35–90 and 327–411) and
  `scripts/tauri-promotion-smoke.mjs` (lines 188–259 and 307–386) for native staging, authenticated
  smoke, and process cleanup. Read their neighboring tests before changing either runner.
- `scripts/tauri-real-update-smoke.mjs` (lines 136–173 and 486–607),
  `spikes/tauri-promotion/src-tauri/src/update_rehearsal.rs` (around line 152), and
  `scripts/tauri-real-update-smoke.test.ts` for the real plugin and loopback failure matrix.
- `docs/benchmarks/desktop.md` (lines 23–57 and 98–167), `electron-builder.yml` (lines 13–37 and
  65–68), `scripts/benchmark-desktop.ts`, `scripts/benchmark-provenance.ts` (lines 55–125), and
  `scripts/tauri-benchmark-compare.ts` (lines 21–94) for native package provenance and comparison.

### Modify

- `reports/benchmarks/electron-baseline-x64.json` and `reports/benchmarks/tauri-promotion-x64.json`
  with validated Intel medians, or an accurate pending state when required inputs are unavailable.
  Preserve the existing arm64 reports and comparison.
- `docs/tauri-release-readiness.md` and `reports/tauri-05-promotion-readiness.md` with the scoped
  Intel verdict and remaining gates. Keep measured results and pending prerequisites distinct.
- The existing disposable smoke, staging, or updater runner and its focused tests only if native
  execution exposes a reproducible Tauri 13 defect. Reuse the benchmark CLI and its comparator.

### Create

- `reports/tauri-13-native-intel-macos-promotion-proof.md` and
  `reports/tauri-13-native-intel-macos-promotion-proof-implementation-report.md` for evidence and
  implementation handoff.
- `reports/benchmarks/tauri-promotion-comparison-x64.json` from the existing comparator once a
  valid Intel pair exists. An absent valid pair leaves the comparison pending in the evidence report.
- If using hosted CI for functional proof, add a focused manual workflow at
  `.github/workflows/tauri-native-intel-proof.yml` with read-only repository access and no Apple
  secrets. Return only redacted result summaries. A dedicated physical Intel Mac can use the same
  commands locally with no workflow changes.

## Ordered Tasks

### Task 1 — Pin the source and qualify the Intel host

- **Work.** Use an isolated clean checkout of one reviewed commit that contains the proof tooling
  and the intended Tauri 11–12 code. Capture its full SHA, lockfile identity, toolchain versions,
  macOS version, coarse machine class, and whether the host is virtualized. The current worktree
  contains earlier phase changes. Review and preserve them before choosing the proof commit.
  Both benchmark packages and all native evidence in a run must trace to the pinned checkout.
  If a proof fix changes the candidate, pin the corrected commit and repeat the affected runs.
- **Pattern.** `scripts/tauri-promotion-stage.mjs:65` checks Node architecture and binds staging
  to `HEAD`. `scripts/tauri-real-update-smoke.mjs:486` independently checks native hardware.
  `.github/workflows/tauri-promotion-readiness.yml:25` already names an Intel job.
- **Boundary.** Prefer a controlled physical Intel Mac for both jobs. A native Intel CI runner can
  establish functional evidence if its GUI and WebKit can run the package. The current hosted
  runner reference lists `macos-15-intel`. Verify access and the actual host at execution time.
  The controlled benchmark follows the repository's physical-host policy. A dedicated, self-hosted
  physical Intel CI machine can qualify. [GitHub-hosted runner reference](https://docs.github.com/en/actions/reference/runners/github-hosted-runners#supported-runners-and-hardware-resources)
- **Validate.** On the selected host run the commands below. Require `Darwin`, `x86_64`, `darwin x64`,
  `x86_64-apple-darwin`, the pinned SHA, and clean status. Check that `hw.optional.arm64` and
  `sysctl.proc_translated` are zero or absent. A positive value fails host eligibility.

  ```sh
  uname -s
  uname -m
  node -p 'process.platform + " " + process.arch'
  rustc --print host-tuple
  /usr/sbin/sysctl -in hw.optional.arm64
  /usr/sbin/sysctl -in sysctl.proc_translated
  git rev-parse HEAD
  git status --porcelain=v1 --untracked-files=all
  ```

### Task 2 — Build and run the x86_64 disposable package

- **Work.** Use Node 22.12.0 and both repository lockfiles. Build a native release-mode `.app`.
  Seal it ad hoc in the private staging area. Verify the bundle identifier, strict signature, and
  the x86_64 slice in the actual packaged Rust executable, Node sidecar, `better_sqlite3.node`,
  `pty.node`, and any bundled Mach-O helper. Record the executable SHA-256 and Node ABI 127. Run
  the `all` smoke against that exact package in a graphical session. Require workspace open, real
  PTY, the expected 10 MiB and checksum, backpressure, authenticated shutdown, and no owned app,
  WebKit, Node, PTY, or helper residue. Observe process exit using the existing proof ownership
  data and verify that the private smoke fixture has been removed.
- **Pattern.** `scripts/tauri-promotion-stage.mjs:345` checks staged native bindings and
  `scripts/tauri-promotion-smoke.mjs:317` exercises the workspace, PTY, and shutdown.
  `.github/workflows/tauri-promotion-readiness.yml:91` shows the packaged binary inventory.
- **Boundary.** Use an isolated checkout and runner-owned outputs. Staging compiles native modules
  for Node in its private copy. Electron keeps its own Electron-ABI modules. Use ad-hoc signing
  with no production certificate or notarization step. Keep staged proof artifacts off release
  feeds and out of CI uploads. The package-smoke gate labels its bundle `local-proof`. A benchmark
  package needs the release-equivalent provenance produced by the commands below.
- **Validate.** From the pinned checkout, with `PROOF_COMMIT` set to its full SHA, run the commands
  below. The PNG referenced by the Tauri config is ignored and must be generated on a clean host.
  `lipo -archs` must confirm x86_64 on the packaged inventory. The smoke result must say
  `architecture: x64`, `deterministicShutdown: true`,
  `processesGone: true`, and `temporaryStateRemoved: true`.

  ```sh
  npm ci
  /usr/bin/sips -z 512 512 build/icon.png \
    --out spikes/tauri-read-model/src-tauri/icons/icon.png
  HARNESS_TAURI_PROMOTION_SOURCE_COMMIT="$PROOF_COMMIT" \
    npm run tauri:promotion:stage -- --target x86_64-apple-darwin
  npm run tauri:promotion:frontend:build
  npm run tauri:promotion:build -- --target x86_64-apple-darwin --no-sign
  TAURI_APP="$PWD/spikes/tauri-promotion/src-tauri/target/x86_64-apple-darwin/release/bundle/macos/Harness Tauri Promotion Proof.app"
  /usr/bin/codesign --force --deep --sign - --timestamp=none "$TAURI_APP"
  /usr/bin/codesign --verify --deep --strict "$TAURI_APP"
  /usr/bin/lipo -archs "$TAURI_APP/Contents/MacOS/harness-tauri-promotion-spike"
  npm run tauri:promotion:smoke -- --scenario all --app "$TAURI_APP"
  ```

### Task 3 — Run the real Intel updater and rollback rehearsal

- **Work.** Reuse the private native updater entry and the existing command. Build its throwaway
  x64 v1 and v2 bundles from the same pinned checkout, sign the update with fresh fixture keys,
  and verify installation and a fresh launch of v2. Reproduce the twelve expected rejections from
  the arm64 run. After each rejection, verify the v1 bundle and executable digest, boot it again,
  and compare the synthetic profile bytes. Restore the retained v1 bundle after the success case
  and boot it. Confirm that the loopback listener, private signing material, updater scratch,
  rehearsal directories, and owned processes are gone. Capture the cleanup verdict independently
  of the install result.
- **Pattern.** `scripts/tauri-real-update-smoke.mjs:500` owns the fixture and checks application
  identity and profile bytes. The rejection list and recovery are at lines 543–605.
- **Boundary.** Keep the loopback host and the two routes fixed, with redirects and proxies disabled.
  Allow HTTP only in the throwaway updater configuration and keep the normal feed empty. Retain the
  requested download-interruption proof. An interruption during the filesystem swap and a live
  database migration remain separate evidence gaps. Keep tests that use actual Keychain and shared
  SQLite ownership scoped to the previously documented disposable proofs.
- **Validate.** Run `node scripts/vitest-electron.mjs run scripts/tauri-real-update-smoke.test.ts`
  and `npm run tauri:promotion:update:smoke`. Require native x64, twelve rejections, observed
  download interruption, unchanged profile, v2 relaunch, recovered v1 boot, and verified cleanup.

### Task 4 — Run the controlled Intel performance pair

- **Work.** Build the Electron x64 package from the pinned checkout using its usual optimized build
  and Electron-rebuilt native dependencies from `npm ci`. Strip sourcemaps and build a local
  directory package in the proof environment with signing identity discovery and notarization
  disabled. Embed Electron provenance before final ad-hoc signing. Tauri staging already embeds
  benchmark provenance, so use the exact release-equivalent Tauri package from Task 2. Check
  both embedded manifests, verify both signatures and launchers, and record both artifact hashes.
  Use the same executable identity fallback for both directory packages.
- **Pattern.** `docs/benchmarks/desktop.md:103` defines comparison identity and collection controls.
  `reports/benchmarks/arm64-controlled.md:15` shows the equivalent package class and controls.
- **Controls.** Run one smoke sample for all scenarios on both packages first. Use a fresh shared
  pair ID, a quiet physical Intel host, AC power, matched OS/display/cache/foreground state,
  disabled telemetry, and the same built-in synthetic Git/workspace/PTY workloads. Run one app
  at a time. Retain the run order and power/thermal observations for review. Use all five scenarios
  and at least five complete samples per runtime per scenario. Count the whole owned process tree,
  including resident Node and the attested WebKit helpers. Missing ownership evidence or a disturbed
  run requires a full replacement run, with its reason recorded. Keep raw samples and operator
  observations in ignored local storage and record only validated medians.
- **Validate.** Build with the commands below, then set `ELECTRON_APP` to the resulting package
  path. With both app paths and absolute report paths set, stamp Electron before sealing it.
  Substitute a newly generated UUID for `PAIR_ID` once per pair. Write into private or ignored
  outputs first, and promote only schema-validated summaries.

  ```sh
  npm run build
  npm run telemetry:strip-sourcemaps
  CSC_IDENTITY_AUTO_DISCOVERY=false npm exec -- electron-builder \
    --config electron-builder.yml --mac --x64 --dir --publish never \
    -c.mac.identity=null -c.mac.notarize=false
  ```

  ```sh
  npm run benchmark:provenance -- --runtime electron --app "$ELECTRON_APP" \
    --commit "$PROOF_COMMIT" --target darwin-x64
  /usr/bin/codesign --force --deep --sign - --timestamp=none "$ELECTRON_APP"
  /usr/bin/codesign --verify --deep --strict "$ELECTRON_APP"
  npm run benchmark:desktop -- --runtime electron --app "$ELECTRON_APP" --scenario all --samples 1 --smoke
  npm run benchmark:desktop -- --runtime tauri --app "$TAURI_APP" --scenario all --samples 1 --smoke
  npm run benchmark:desktop -- --runtime electron --app "$ELECTRON_APP" --scenario all \
    --samples 5 --pair-id "$PAIR_ID" --output "$ELECTRON_REPORT"
  npm run benchmark:desktop -- --runtime tauri --app "$TAURI_APP" --scenario all \
    --samples 5 --pair-id "$PAIR_ID" --output "$TAURI_REPORT"
  npm run benchmark:tauri:compare -- --electron "$ELECTRON_REPORT" --tauri "$TAURI_REPORT" \
    --output "$COMPARISON_X64"
  ```

- **Decision.** Apply the existing thresholds for at least 35% lower five-minute idle RSS, at
  least 25% lower active workspace/terminal RSS, at least 50% smaller installed footprint,
  at most 10% slower cold start, and below 1% idle CPU. The comparator uses the smaller active
  RSS improvement. It can exit successfully when it writes a failed budget result. Check the JSON
  for `architecture: x64`, `status: pass`, and all five `passed` verdicts before closing the gate.
  Record failure if any budget is missed. If native packaging passes but a controlled pairing
  cannot run, record `controlled-run-pending` and retain the functional proof.

### Task 5 — Verify independently and record the bounded verdict

- **Work.** Have an independent verifier observe or rerun the native functional checks. The
  verifier checks the Intel host, source/artifact binding, package inventory, smoke and updater
  outcomes, and cleanup against actual evidence. Independently validate the exact schemas and
  rerun the comparator on the fresh benchmark pair. Review the run controls, sample counts, pair
  identity, and all budget verdicts. Obtain named security review for packaging, updater, temporary
  state, and key handling. Record verdicts separately for native package, updater, and performance
  so a missing dependency leaves only the affected proof pending. Close the scoped x64 gate only
  when all three are verified and the named boundary review is recorded.
- **Pattern.** `reports/tauri-12-credential-reauthentication.md:28` records independent observation
  and artifact verification. `ci/tauri-promotion-gates.sh:32` checks the exact capability file.
- **Boundary.** Evidence is limited to reviewed source and artifact digests, coarse environment,
  toolchain versions, redacted statuses, counts, medians, and reason categories. Exclude keys,
  credentials, paths, PIDs, environment contents, raw frames, and fixture data. Compare against the
  pinned baseline for changes to shared contracts, Electron, and capabilities. Leave production
  Tauri **NO-GO**, including after an Intel pass.
- **Validate.** Run the validation gates below. Verify every native command produced fresh Intel
  evidence before setting that row to passed. A CI build, translated launch, smoke-only sample,
  or copied arm64 result does not qualify.

## Execution Strategy

- **Task shape.** Bounded packaging, updater and performance proof with heightened-scrutiny paths.
- **Pattern.** Sequential proof runs with independent evaluation.
- **Agents.** One coder or run operator, a test-author for any runner regression, a code-review
  agent, and an independent verifier. Record the named human boundary review.
- **Orchestration and ownership.** The operator owns the proof checkout and native host. The
  test-author owns focused tests if a runner change is needed. Reviewers and the verifier read the
  evidence independently. Run package, updater, and performance workloads serially on each host.
  Select the team or subagent mechanism at implementation time.
- **Rationale.** The runs share staging resources, and concurrent workloads would invalidate the
  benchmark. Independent review can verify the trust boundary and measure interpretation without
  changing the candidate.

## Execution Bounds

- **Work budget.** 30 minutes or 40 tool calls per bounded implementation session. Schedule the
  uninterrupted Intel benchmark separately. Allow roughly 90 minutes initially, based on the
  arm64 pair taking 61 minutes and 24 seconds. A longer native run can continue across
  implementation work windows. Keep the full five-minute settles and all required samples.
- **Progress watchdog.** Stop an implementation work window after 10 minutes without a verified
  finding. Leave a healthy benchmark running within its reserved window and use its progress
  evidence when resuming.
- **Blocked-stop condition.** After two failed attempts at the same host or required tool
  dependency, report the exact blocker and record the verified subset. No eligible hardware or
  inability to verify native execution leaves the Intel gate pending.

## Validation Gate

```sh
bash ci/harness-gates.sh format lint typecheck
bash ci/tauri-promotion-gates.sh --local
bash ci/tauri-db-ownership-gates.sh --local
bash ci/tauri-credential-gates.sh --local
node scripts/vitest-electron.mjs run scripts/tauri-real-update-smoke.test.ts
bash ci/harness-gates.sh
git diff --check
test ! -e src-tauri
```

Run the Task 2–4 commands on the qualified host or hosts. Verify the optional workflow syntax
and read-only/no-secrets scope if created. Local gates supplement the native execution evidence.

## Acceptance Criteria

- [ ] A clean pinned source commit and matching physical architecture are independently verified.
  The packaged Rust app, Node sidecar, native modules, and helpers pass x86_64 checks.
- [ ] The disposable x64 app passes authenticated packaged smoke with native PTY, full throughput,
  deterministic shutdown, and no surviving owned processes or synthetic smoke fixture.
- [ ] The real x64 updater installs and relaunches the signed update, rejects the twelve fixture
  failures, preserves profile bytes, and restores and boots the known-good version. Owned tasks,
  listener, fixture keys, and scratch state are gone.
- [ ] The same-host controlled Intel pair contains at least 50 total valid samples across both
  runtimes and five scenarios. The existing comparator publishes a verdict for all five budgets.
  The performance gate passes only if each budget passes.
- [ ] Independent verification, named human review, redacted evidence, and regression gates are
  recorded. Missing native evidence remains pending, and real failures are reported as failures.
- [ ] The existing capability set, Electron behavior, and frozen contracts are preserved. No
  production credentials, live profiles, published artifacts, or production root `src-tauri` are
  used or created. Developer ID signing and notarization remain separate. Production Tauri is
  **NO-GO**.
