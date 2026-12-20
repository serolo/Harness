# Plan: Tauri 05 — Promotion Readiness and Release Proofs

## Ticket / Feature

Close the remaining pre-production Tauri promotion blockers with a disposable, release-shaped
candidate: controlled Electron-versus-Tauri whole-process benchmarks, packaged macOS x64 execution,
a production-grade cross-runtime database ownership-lock design and proof, explicit credential
reauthentication without legacy-ciphertext loss, signed updater failure/rollback evidence, and
Developer ID signing/notarization readiness. Consume Tauri 01–04 evidence without creating or
implicitly promoting production `src-tauri/**`.

## Scope and Decisions

This is the last architecture-readiness phase before the roadmap may plan production Tauri shell
work. It creates a sibling `spikes/tauri-promotion/` candidate by composing the reviewed Tauri 02
transport, Tauri 03 sidecar/runtime, and Tauri 04 copied-profile patterns. Prior spike directories
remain immutable evidence.

- The promotion candidate is disposable and uses only synthetic or caller-supplied test data. It
  must not discover, open, lock, migrate, or delete the real Harness profile.
- Benchmarks compare release-equivalent packaged artifacts on the same physical machine and native
  architecture, with telemetry/network variability disabled, identical fixtures, five samples per
  scenario, and the complete owned process tree. A workload-equivalence manifest must pass before
  budget evaluation is allowed.
- The Tauri candidate performs the same semantic workload for `cold-start`, `idle-5m`,
  `workspace-idle`, `terminal-idle`, and `terminal-throughput`: the same fixture repository/worktree,
  sidecar/native modules, PTY size, and 10 MiB stream. Because it is not the complete application,
  this is architecture-candidate evidence, not the final stable-cutover benchmark.
- A budget pass is evidence to begin a production shell phase, not evidence for stable cutover. A
  mismatch or missed approved budget is a recorded **NO-GO** and never changes the measurement or
  ADR thresholds.
- arm64 and x64 packaged execution are separate native-host proofs. Cross-compilation, Rosetta, or
  binary inspection cannot substitute for execution on matching hardware.
- The database lock is a runtime-neutral production contract prototyped only inside the promotion
  spike. It uses an OS advisory lock plus content-free owner metadata, a random generation token,
  process-start identity, and durable clean-shutdown state. PID absence alone never authorizes
  silent lock theft.
- Credential evidence models the approved one-time reauthentication path with a fake isolated
  secure-store seam. Legacy Electron `safeStorage` ciphertext is opaque and byte-identical; the
  candidate neither imports nor decrypts it. Selecting a final production credential provider and
  user-entry UX remains out of scope.
- Updater proof uses two throwaway versions, a loopback-only feed, an ephemeral Tauri signing key,
  and no GitHub release. “Rollback” means preserving/recovering the runnable known-good version and
  the retained Electron fallback; it does not enable downgrade-by-default.
- Signing/notarization proof uses existing repository Apple credentials only in an isolated manual
  CI job. It verifies throwaway arm64 and x64 artifacts without publishing, changing the production
  feed, or retaining credential files.
- External prerequisites are fail-closed. If a matching Intel runner or Apple credentials are
  unavailable, the report remains **BLOCKED/PENDING** for that gate; success is never fabricated and
  acceptance criteria are never weakened.

Out of scope: production `src-tauri/**`; live profile discovery or DB access; production schema or
data migration; changing Electron DB ownership; importing Electron credentials; production updater
feed or release publication; full command/event/stream/native-shell/E2E parity; Electron removal;
Windows/Linux; and budget amendments.

## Affected Files

### Read before implementing

- `AGENTS.md:1-45` and `.claude/rules/{security,architecture,conventions}.md` — frozen contracts,
  heightened-scrutiny areas, native-module/toolchain rules, and Definition of Done.
- `docs/adr/tauri-migration.md:47-93,114-142` — exclusive ownership, identity/data/credential policy,
  approved budgets, phase gates, rollback, and amendment rules.
- `plans/tauri-migration-plan.md:187-199,217-247,263-310` — baseline, sidecar, readiness, production
  boundary, and release-infrastructure sequence.
- `reports/tauri-01-definition-baseline-implementation-report.md:1-79` and
  `reports/benchmarks/electron-baseline.json` — benchmark tooling exists, but controlled arm64 and
  x64 baselines remain pending.
- `reports/tauri-02-shell-transport-spike.md`, `reports/tauri-03-sidecar-runtime-spike.md`, and
  `reports/tauri-04-read-model-spike.md` — closed transport, packaged native runtime, copied-profile
  evidence, and unresolved x64/release/promotion blockers.
- `scripts/benchmark-desktop.ts:84-205,208-430,432-693,739-756` — Electron-only launcher,
  scenario lifecycle, whole-tree sampling, cleanup, and artifact inspection to adapterize.
- `scripts/benchmark-scenarios.ts:9-102,204-357,359-430` and
  `scripts/benchmark-desktop.test.ts` — scenario model, five-sample summaries, machine compatibility,
  approved budgets, safe-report validation, and current Electron-only assertions.
- `docs/benchmarks/desktop.md:1-106` — measurement semantics, noise controls, privacy, cleanup, and
  pending-evidence rules.
- `spikes/tauri-sidecar/AGENTS.md`, `spikes/tauri-read-model/AGENTS.md`, and their Rust supervisors —
  authenticated framing, native runtime, process-group, copied-profile, and no-promotion rules.
- `scripts/tauri-sidecar-stage.mjs` and `scripts/tauri-read-model-stage.mjs:22-41,141-180` — pinned
  arm64/x64 Node/native manifests and isolated staging.
- `src/main/db/profileSnapshot.ts:22,233-280` — copied-profile lease that is evidence, not the final
  production cross-runtime lock.
- `src/main/integrations/AGENTS.md`, `src/main/integrations/CLAUDE.md`,
  `src/main/integrations/secrets.ts:1-170`, and `src/main/integrations/index.ts:85-220` — current
  `safeStorage` confinement and reconnect behavior; production files stay unchanged.
- `src/main/update/AGENTS.md`, `src/main/update/index.ts:1-345`, and
  `src/main/update/index.test.ts` — updater trust, state, error, and no-secret rules; production
  updater stays unchanged.
- `electron-builder.release.yml`, `.github/workflows/release.yml:78-248`, and
  `.github/workflows/app-bundle.yml:18-153` — native-host architecture, signing, notarization,
  verification, publication boundary, credential cleanup, and short-retention patterns.
- `package.json:16-50`, `vitest.config.ts`, `.eslintrc.cjs`, and `.gitignore` — opt-in command/test
  wiring and generated-artifact exclusions.

### Modify

- `scripts/benchmark-desktop.ts` — split runtime-neutral orchestration from Electron/Tauri launch and
  scenario adapters; retain privacy, process-tree, cleanup, and report semantics.
- `scripts/benchmark-scenarios.ts` — append a versioned workload-equivalence identity and comparison
  result while retaining existing budgets; reject incompatible or incomplete pairs.
- `scripts/benchmark-desktop.test.ts` — add Tauri parsing/adapter, equivalence, comparison refusal,
  process-tree, residue, and safe-report coverage.
- `docs/benchmarks/desktop.md` — document paired-run protocol, native-host requirements, workload
  equivalence, noise rejection, and interpretation limits.
- `reports/benchmarks/electron-baseline.json` — replace pending entries only with genuine controlled
  native-host results; keep unavailable targets explicitly pending.
- `docs/adr/tauri-migration.md` — append measured evidence and a dated promotion decision only after
  all required reports are reviewed; do not edit constraints or budgets.
- `package.json` and `package-lock.json` — add opt-in promotion stage/build/smoke/benchmark/update
  commands and exact pinned dependencies required by the disposable spike.
- `vitest.config.ts`, `.eslintrc.cjs`, and `.gitignore` — include promotion tests and exclude only its
  generated vaults, keys, feeds, bundles, native trees, markers, and Cargo/Vite output.

### Create

- `spikes/tauri-promotion/AGENTS.md` and `README.md` — disposable-candidate trust, data, benchmark,
  credential, updater, signing, cleanup, and non-promotion boundaries.
- `spikes/tauri-promotion/{index.html,tsconfig.json,vite.config.ts,src/**}` — minimal benchmark/proof
  UI with no broad plugin authority or production feature-parity claim.
- `spikes/tauri-promotion/sidecar/**` — isolated Node 22/native graph and fixed workspace/PTy proof
  routes composed from reviewed seams.
- `spikes/tauri-promotion/src-tauri/**` — minimum Tauri app, closed broker, supervisor, profile lock,
  credential transition, updater proof seam, capabilities, packaging, and Rust tests.
- `scripts/tauri-promotion-stage.mjs` and `scripts/tauri-promotion-stage.test.ts` — target-aware,
  checksum/ABI/architecture-verifying candidate staging.
- `scripts/tauri-promotion-smoke.mjs` and `scripts/tauri-promotion-smoke.test.ts` — native packaged
  execution, lock contention/recovery, reauthentication, updater, shutdown, residue, and marker proof.
- `scripts/tauri-benchmark-compare.ts` and `scripts/tauri-benchmark-compare.test.ts` — paired-report
  compatibility, approved-budget evaluation, privacy-safe writing, and deterministic decision.
- `scripts/tauri-update-fixtures.mjs` and `scripts/tauri-update-fixtures.test.ts` — ephemeral
  key/feed/version fixtures and tamper/offline/interruption cases.
- `docs/tauri-profile-ownership.md` — production lock protocol, recovery authority, permissions,
  rollback, and future Electron/Tauri integration points.
- `docs/tauri-credential-transition.md` — legacy opaque-ciphertext inventory, explicit reauth states,
  plaintext boundary, rollback window, and unresolved provider/UX decision.
- `docs/tauri-release-readiness.md` — updater trust roots, signing/notarization checklist, x64 runner,
  artifact identity, credential handling, rollback rehearsal, and publication exclusions.
- `.github/workflows/tauri-promotion-readiness.yml` — manual, non-publishing arm64/x64 native-host
  package/sign/notarize/verify/smoke job with short-retention evidence.
- `ci/tauri-promotion-gates.sh` — opt-in local/static gates plus explicit externally hosted gates.
- `reports/benchmarks/tauri-promotion-{arm64,x64}.json` and
  `reports/benchmarks/tauri-promotion-comparison.json` — sanitized measured or explicit pending data.
- `reports/tauri-05-promotion-readiness.md` — evidence matrix and binary production-shell promotion
  decision.
- `reports/tauri-05-promotion-readiness-implementation-report.md` — results, deviations, reviews,
  verification, external blockers, and residual risks.

Do not modify prior spike directories, production `src-tauri/**`, `src/shared/**`, `src/preload/**`,
renderer feature code, `src/main/integrations/**`, `src/main/update/**`, production release workflow,
or production database startup. Stop for a plan amendment if any such change becomes necessary.

## Ordered Tasks

### Task 1 — Freeze the promotion candidate and proof manifests

- **What:** Define exact versions, architectures, fixture hashes, five semantic workloads, process
  ownership rules, report schemas, lock states, credential states, updater cases, signing checks,
  timeouts, output allowlists, cleanup roots, and local versus external prerequisites.
- **Pattern:** Tauri 03/04 rules and reports — bounded evidence, pinned versions, and non-promotion.
- **Gotcha:** Do not reuse generated resources or call an ad-hoc signature a Developer ID proof.
  Reports contain only digests, versions, counts, categories, and timings—never paths, profile
  content, ciphertext, credentials, raw frames, or commands.
- **Validate:** `rg -n "disposable|synthetic|arm64|x64|five|no production|pending" spikes/tauri-promotion/{AGENTS.md,README.md} docs/tauri-release-readiness.md`

### Task 2 — Build the disposable release-shaped candidate

- **What:** Create the sibling Tauri candidate using the reviewed closed broker and Rust-owned
  supervisor. Stage per-architecture Node 22.12.0 / ABI 127 resources with `better-sqlite3` and
  `node-pty`; expose only fixed readiness and benchmark commands. Rust owns readiness, one restart,
  process-group shutdown, and residue accounting.
- **Pattern:** Tauri 03 sidecar staging/supervisor plus Tauri 04 copied-profile broker.
- **Gotcha:** This is not production `src-tauri`, a general route broker, or permission to expose
  shell/filesystem/updater/credential plugins to the WebView. Do not mutate root native modules.
- **Validate:** `npm run tauri:promotion:typecheck && cargo fmt --manifest-path spikes/tauri-promotion/src-tauri/Cargo.toml --check && cargo clippy --manifest-path spikes/tauri-promotion/src-tauri/Cargo.toml --all-targets -- -D warnings && cargo test --manifest-path spikes/tauri-promotion/src-tauri/Cargo.toml`

### Task 3 — Adapterize the whole-process benchmark and enforce equivalence

- **What:** Put runtime adapters behind the existing orchestrator. Electron keeps Playwright launch;
  Tauri uses the packaged executable plus a private test-control channel enabled only by a promotion
  build flag and random launch token. Both return the same readiness/version/workload lifecycle. Add
  a versioned equivalence digest for fixture, settle intervals, PTY dimensions/bytes, process-root
  semantics, optimization, telemetry, and architecture; refuse comparison on any mismatch.
- **Pattern:** `scripts/benchmark-desktop.ts:299-461` and
  `scripts/benchmark-scenarios.ts:272-356` — preserve timing and approved evaluation.
- **Gotcha:** Measuring only Rust/Node, using different readiness, or comparing machines is invalid.
  The control seam must not ship as production authority, listen on a network socket, accept arbitrary
  paths/commands, or survive without the one-run token.
- **Validate:** `node scripts/vitest-electron.mjs run scripts/benchmark-desktop.test.ts scripts/tauri-benchmark-compare.test.ts`

### Task 4 — Capture paired controlled benchmarks and decide budgets

- **What:** On each native host, build both artifacts from one commit, run five samples per scenario
  in interleaved order after preflight/noise checks, measure root plus descendants, and confirm zero
  residue. Evaluate unchanged budgets only after compatibility passes. Record arm64 and x64
  independently; label the composite Tauri workload architecture-candidate evidence.
- **Pattern:** `docs/adr/tauri-migration.md:67-79` and `docs/benchmarks/desktop.md`.
- **Gotcha:** Hosted variability may make performance evidence unsuitable even if execution passes.
  Repeat noisy runs rather than deleting samples; x64 execution is not automatically a controlled
  benchmark.
- **Validate:** Run `benchmark:desktop` for Electron and Tauri with `--scenario all --samples 5` on
  the same host, then `npm run benchmark:tauri:compare -- --electron <report> --tauri <report> --output <comparison>`.

### Task 5 — Prove the production database ownership-lock protocol on copies

- **What:** Specify and implement the spike-local cross-runtime lock with an OS advisory lock and
  owner-only metadata. Exercise Electron-shaped/Tauri owners, simultaneous acquisition, graceful
  handoff, crash, stale metadata, PID reuse, symlink/path substitution, tamper, non-owner release,
  and explicit recovery. Acquire before DB open; release only after runtime/DB teardown. Recovery
  requires verified old-owner death plus deliberate action and a durable audit marker.
- **Pattern:** Tauri 04 destination lease and ADR rollback rules, strengthened without live wiring.
- **Gotcha:** Atomic `wx`, `kill(pid, 0)`, and timestamps alone are insufficient. Never auto-steal,
  put user content in metadata, or let both owners open the synthetic DB concurrently.
- **Validate:** Rust lock tests plus `npm run tauri:promotion:smoke -- --scenario db-ownership` and an
  independent source-integrity/residue probe.

### Task 6 — Prove explicit credential reauthentication and rollback preservation

- **What:** Seed a copied profile with ciphertext-shaped opaque legacy blobs and integration
  references. Expose presence/counts only and classify them `reauthentication_required` without
  decrypting or rewriting. Exercise cancel, retry, store failure, crash, and success with a synthetic
  replacement credential through an injected fake secure store. Commit new state only after the
  store write succeeds; prove restart and rollback while legacy bytes/references remain unchanged.
- **Pattern:** `src/main/integrations/secrets.ts:86-158` and reconnect mapping in
  `src/main/integrations/index.ts:204-220` — confinement and typed reconnect behavior.
- **Gotcha:** Do not teach Tauri to decrypt `safeStorage`, use real providers/network login, log/hash
  a secret, put plaintext in fixtures/SQLite/reports/renderer state, or delete legacy ciphertext.
- **Validate:** credential state-machine tests plus
  `npm run tauri:promotion:smoke -- --scenario credential-reauth`; byte-compare legacy fixtures and
  assert the fake store is empty after cleanup.

### Task 7 — Prove updater signatures, failure safety, and rollback

- **What:** Build two throwaway versions and generate an ephemeral Tauri updater keypair outside
  tracked files. Serve fixed metadata/assets from loopback only. Prove correctly signed forward
  update and reject tampered bytes/manifest/signature, wrong key, wrong architecture/channel,
  downgrade, offline feed, truncation, and interrupted staging. Every failure leaves the known-good
  version runnable and synthetic profile unchanged; rehearse fallback to the retained Electron
  artifact/profile.
- **Pattern:** `src/main/update/AGENTS.md` and ADR rollback rules — fail closed while keeping Electron
  and Tauri updater formats/signing roots separate.
- **Gotcha:** A signature-library unit test is not an updater proof. Never commit a private key,
  contact GitHub Releases, accept downgrade-by-default, overwrite the only runnable bundle, or give
  the WebView control of URL/path/key/install authority.
- **Validate:** `node scripts/vitest-electron.mjs run scripts/tauri-update-fixtures.test.ts scripts/tauri-promotion-smoke.test.ts` and `npm run tauri:promotion:smoke -- --scenario updater-all`.

### Task 8 — Prove native x64 packaging and deterministic lifecycle

- **What:** On `macos-15-intel` or equivalent matching hardware, stage x64 Node/native resources,
  build the candidate, verify all Mach-O/addon architectures, launch the packaged app, run
  read-model/PTy/lock/credential/updater smoke, crash/restart once, close during active work, and
  prove zero child/process-group/temp/store residue. Repeat core smoke on arm64.
- **Pattern:** `.github/workflows/app-bundle.yml:19-52,100-136` and Tauri 03/04 smoke matrices.
- **Gotcha:** Cross-build, `lipo`, or Rosetta is not x64 runtime evidence. Fail before smoke if host,
  Node binary, addon ABI, or target triple differs.
- **Validate:** manual native-host workflow matrix with sanitized smoke markers and architecture
  audit; both jobs pass.

### Task 9 — Prove Developer ID signing and notarization without publishing

- **What:** Add a manual least-privilege workflow that imports credentials into an ephemeral
  keychain, signs nested Node/native/helper binaries inside-out with hardened runtime, signs the app
  and DMG, submits/staples, then checks `codesign --strict`, `spctl`, `stapler`, Team ID/designated
  requirement, and mounted-DMG launch/smoke. Cleanup keychain/key files under `always()` and upload
  only short-retention evidence.
- **Pattern:** current Electron release/app-bundle credential materialization and verification.
- **Gotcha:** Do not modify the production workflow/feed or publish. Ad-hoc signing, unsigned nested
  code, an unstapled DMG, or missing credentials is not a pass.
- **Validate:** `actionlint .github/workflows/tauri-promotion-readiness.yml`, successful arm64/x64
  manual jobs, and independent verification of downloaded artifacts/tickets.

### Task 10 — Gate, review, record the decision, and preserve the boundary

- **What:** Run focused TS/Rust tests, capability audit, stage/package, native-host smoke, paired
  benchmarks, updater cases, full Electron gate, and diff/privacy checks. Obtain named DB/filesystem,
  credential, updater/signing, IPC/process/package review and independent verification. Write both
  reports and append—not rewrite—the ADR with PASS/FAIL/PENDING per architecture and a binary
  production-shell promotion decision.
- **Pattern:** Tauri 04 gate/report, retaining unresolved external evidence explicitly.
- **Gotcha:** Promotion is **GO** only if controlled arm64 budgets, native x64 execution, ownership,
  reauth, updater rollback, signing/notarization, named review, and all blocking gates pass. GO only
  authorizes planning production `src-tauri`; it does not authorize stable release or Electron
  removal.
- **Validate:** `bash ci/tauri-promotion-gates.sh && bash ci/harness-gates.sh && git diff --check && test -z "$(git diff -- src/shared src/preload src/renderer src/main/integrations src/main/update)" && test ! -d src-tauri`.

## Execution Strategy

*How `/harness-implement` should build this. `/harness-implement` reads this verbatim.*

- **Task shape:** cross-cutting, release-critical readiness proof across benchmarks, native packaging,
  process/DB ownership, credentials, updater trust, and Apple release security.
- **Pattern:** parallel independent foundations followed by serialized packaged integration,
  evaluator-optimizer review, and mandatory independent verification.
- **Agents:** coder (benchmark adapters/comparison, Tasks 3–4) · coder (promotion spike/runtime and
  x64 lifecycle, Tasks 1–2 and 8) · coder (lock/credential/updater proofs, Tasks 5–7) · release owner
  (workflow/sign/notarize, Task 9) · independent test-author · code-review agents for named security
  domains · verifier for all acceptance evidence.
- **File ownership:** benchmark owner exclusively owns `scripts/benchmark-*`, benchmark docs/reports,
  and benchmark tests; spike owner owns core broker/supervisor/stage/lifecycle files; trust owner owns
  spike lock/credential/updater modules and fixture scripts; release owner owns the new workflow and
  release-readiness doc. One integration owner alone updates `package*.json`, shared configs, gate,
  ADR, and final reports. Agents are not alone in the worktree and preserve unrelated changes.
- **Sequencing:** freeze manifests → implement/test independent foundations → integrate/package arm64
  → updater/credential/lock smoke → native x64 smoke → signed/notarized matrix → controlled paired
  benchmarks → named review → verifier → decision. Do not parallelize protocol/supervisor ownership,
  lock recovery, credential cleanup, or updater install/rollback state.
- **Rationale:** benchmark and trust primitives can be built independently, but process ownership,
  update replacement, signing order, and final claims share artifact identity and require serialized
  integration and evaluation.

## Execution Bounds

- **Work budget:** 30 minutes / 40 tool calls per implementation wave. Split local foundation,
  packaged arm64, hosted x64/signing, and controlled benchmark collection into resumable waves rather
  than weakening evidence.
- **Progress watchdog:** stop after 10 minutes without a new verified finding or passing task gate.
- **Blocked-stop condition:** after two failures of the same prerequisite, record the exact command,
  sanitized error category, and resume point. Missing Intel capacity, Apple credentials, or stable
  benchmark conditions is an external blocker, not permission to mark the gate passed.

## Validation Gate

Run local gates from the repository root:

```sh
node scripts/vitest-electron.mjs run \
  scripts/benchmark-desktop.test.ts \
  scripts/tauri-benchmark-compare.test.ts \
  scripts/tauri-promotion-stage.test.ts \
  scripts/tauri-promotion-smoke.test.ts \
  scripts/tauri-update-fixtures.test.ts

npm run tauri:promotion:typecheck
cargo fmt --manifest-path spikes/tauri-promotion/src-tauri/Cargo.toml --check
cargo clippy --manifest-path spikes/tauri-promotion/src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path spikes/tauri-promotion/src-tauri/Cargo.toml

bash ci/tauri-promotion-gates.sh --local
bash ci/harness-gates.sh
git diff --check
test -z "$(git diff -- src/shared src/preload src/renderer src/main/integrations src/main/update)"
test ! -d src-tauri
```

Blocking hosted/manual evidence:

```sh
# On matching arm64 and x64 hosts:
bash ci/tauri-promotion-gates.sh --package-smoke

# On the same controlled host for each valid comparison pair:
npm run benchmark:desktop -- --runtime electron --scenario all --samples 5 ...
npm run benchmark:desktop -- --runtime tauri --scenario all --samples 5 ...
npm run benchmark:tauri:compare -- --electron ... --tauri ... --output ...

# Manual CI with Apple credentials; this workflow never publishes:
gh workflow run tauri-promotion-readiness.yml
```

The hosted x64 job, real Developer ID/notarization job, and controlled paired benchmarks are
blocking acceptance evidence, but remain opt-in rather than joining ordinary Electron CI.

## Acceptance Criteria

- [ ] No production `src-tauri/**` exists or is created; prior spikes, frozen shared contracts,
  preload, renderer feature code, integrations, updater, and production release flow are unchanged.
- [ ] The disposable candidate has a closed capability/route manifest, no broad WebView shell,
  filesystem, SQL, HTTP, updater-install, or credential-store authority, and no production data
  discovery.
- [ ] Electron and Tauri run all five semantically equivalent workloads with matching fixture/
  equivalence identity, optimization, telemetry state, architecture, hardware, OS, settle intervals,
  and five-sample policy.
- [ ] Measurements include the complete WebView/Rust/Node/native/PTY owned process tree, retain all
  valid samples, use medians, redact content/paths, and leave zero descendants/profiles.
- [ ] Controlled arm64 evidence evaluates every unchanged ADR budget; each miss is a NO-GO. x64
  performance is recorded only if its environment satisfies the same controlled protocol.
- [ ] A packaged x64 candidate with x64 Node/native addons executes on Intel hardware, passes the
  smoke/crash/shutdown matrix, and leaves zero process/profile/credential residue.
- [ ] The ownership lock rejects concurrent owners, symlink/tamper, stale generation, PID reuse, and
  non-owner release; recovery requires verified owner death plus explicit durable recovery, and no
  test ever concurrently opens the synthetic DB.
- [ ] Legacy ciphertext/references remain byte-identical through reauth/cancel/failure/restart/
  rollback; no code attempts Electron `safeStorage` decryption.
- [ ] Reauthentication exposes status/categories only, confines the synthetic replacement secret to
  the injected store/use boundary, commits only after store success, and leaves no plaintext or store
  residue.
- [ ] The real throwaway updater accepts only the correctly signed newer artifact; invalid signature,
  wrong key/arch/channel, tamper, downgrade, offline, truncation, and interruption preserve a runnable
  known-good version and unchanged profile.
- [ ] Electron fallback is rehearsed; updater metadata/signing keys are never treated as compatible,
  and no production feed is contacted.
- [ ] arm64 and x64 throwaway artifacts are Developer ID signed with hardened runtime, notarized and
  stapled; nested binaries, Team ID/requirement, Gatekeeper, mounted DMG, packaged smoke, and credential
  cleanup verify without publishing.
- [ ] Reports contain only allowlisted versions, architecture, hashes, counts, timings, booleans, and
  categories; no user path/content, row, ciphertext, secret, raw frame, token, or command line.
- [ ] Full Electron gates pass; named heightened-scrutiny reviews have no unresolved findings; an
  independent verifier and required human promotion review confirm blocking evidence.
- [ ] The ADR gets an append-only dated decision. GO means only “plan production Tauri shell”; live
  migration, full parity, stable cutover, and Electron removal remain pending.

## Implementation Report

After implementation, write `reports/tauri-05-promotion-readiness-implementation-report.md` with:

- delivered files and approved deviations;
- exact Electron/Tauri/Node/native/Cargo versions, commits, artifact hashes, runners, and arm64/x64
  matrix;
- task commands/results, external blockers, and resumable commands;
- workload-equivalence identity, paired medians, all budget results, rejected/noisy-run accounting,
  and why each comparison is or is not controlled;
- lock contention/crash/recovery/tamper/rollback and source-integrity evidence;
- reauthentication transitions, legacy-byte preservation, store cleanup, and plaintext-boundary
  audit without recording a credential value or digest;
- updater valid/invalid/tamper/offline/interruption/known-good/fallback evidence and proof no
  production feed/key was used;
- native x64 execution, process residue, Developer ID, hardened runtime, notarization, stapling,
  mounted-DMG, and credential-cleanup evidence;
- capability/privacy audit, unchanged Electron gate, named review/verifier findings and fixes;
- weakest evidence, remaining stable-cutover blockers, and the binary decision on whether planning
  production `src-tauri/**` may begin.
