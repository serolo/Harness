# Plan — Tauri 34 Automated Electron-versus-Tauri Workflow Comparison and Regression Reporting

## Ticket / Feature

Automate the [paired desktop comparison](../reports/tauri-33-electron-vs-tauri-workflow-comparison.md) on native macOS arm64 and publish repeatable, local evidence of what works, what is missing in the default Tauri shell and what changed since review.

**Production Tauri remains NO-GO.** This phase measures existing behavior. Ship no missing product features, new runtime grants, combined fixture mode, live-data migration or production root `src-tauri`.

### Developer experience

From the repository root, `npm run tauri:compare` builds both apps from the current checkout, runs the paired matrix and writes a versioned JSON result and a readable Markdown summary to an ignored, private run directory under `spikes/tauri-dev-shell/.smoke/workflows/`. Print a short summary and the relative report location using only a generated run label. Include a reproduction command and the most useful next fixes. No manual window positioning, sign-in, network service or OS accessibility permission.

- Start with `npm run tauri:compare -- --candidate` only to collect evidence for the first baseline or a proposed change. Never infer approval from a successful run. Ordinary comparison reads a reviewed, checked-in baseline. Never refresh it automatically.
- `npm run tauri:compare -- --with-rust` adds the Tauri 33 Rust Anything check. Require this for technical closure. Daily runs clearly mark it unrequested. Avoid building unrelated spikes.
- Only the two app lifetimes overlap. Serialize builds, staging, Rust comparisons and native runs. Launch fresh matched pairs for clean and changed worktrees. Exercise one window at a time while its peer stays alive. This is a functional comparison, not a performance benchmark.
- Retain the original React renderer, Electron main and preload, supervised Node sidecar, SQLite ownership, existing transports and all previous modes. No real providers, Keychain access, account setup, browser navigation, remote Git operations, host repository selection or external publication. A separate test login for agent sign-in is out of scope.

## Affected Files

### Read before implementing

- `AGENTS.md`, `.claude/rules/{security,architecture,conventions}.md` (the checkout's rules), `docs/ai_harness/DEVELOPER_WORKFLOW.md` and `spikes/tauri-dev-shell/AGENTS.md:8–33,132–184,255–302`. Preserve the nested agreements in `src/renderer/app`, `src/renderer/features/{sidebar,chat,diff,terminal}` and relevant main subsystems.
- [Migration architecture](tauri-migration-plan.md#architecture-direction), [route backlog](../docs/tauri-route-parity.md#remaining-development-work), [generated inventory](../reports/tauri-route-inventory.md), [Tauri 33 closure](../reports/tauri-33-offline-git-staging-and-unstaging-implementation-report.md#human-security-review-and-closure) and the manual comparison above. The earlier approval covers the staging fixture only.
- `scripts/tauri-route-inventory.mjs:10–81,98–190` exposes contract and rendered inventory checks. `src/shared/ipc.ts:282,768,852,1040–1049,1123,1501` anchors chat, file, Git, analytics, settings and browser observations. Key routes by both kind and name.
- `e2e/chat.spec.ts:24–126`, `scripts/benchmark-desktop.ts:458–530,1117–1178`, `scripts/tauri-db-ownership-smoke.mjs:333–365` and `scripts/migrate.ts:17–56` cover Electron launch, mock providers, readiness and scratch databases. Reuse the patterns without inheriting the ambient environment or benchmark timing assumptions.
- `src/main/index.ts:305–331,489–502,822–853,1173–1245,1267–1378`, `src/main/billing/pricing.ts:142–208`, `src/main/process/executable.ts:33–55` and `src/renderer/features/settings/SettingsPanel.tsx:258–330,638,876–908,2444`. Pricing starts before the first window. Settings can probe SSH, integrations and installed executables. E2E mode alone cannot provide isolation.
- `scripts/tauri-dev-shell.mjs:623–778,942–1028,1155–1392,1446–1566,1689–1851,1956–2032,3127–3334` for the exact synthetic fixture, environment, ownership, signal and cleanup helpers. `scripts/tauri-dev-shell-stage.mjs:93–112,351–373,761–810` for pinned staging. `spikes/tauri-dev-shell/src-tauri/src/supervisor.rs:2757–2795,2837–2879,2942–2951` exposes native activity, shutdown and Settings counters. `broker.rs:965–971,1432–1497` shows why default-mode string checks alone are insufficient.
- `src/renderer/app/AppLayout.tsx:285–334,719–768,850–941,1047–1216`, `src/renderer/features/sidebar/AddProjectMenu.tsx:130`, `features/chat/{ChatPanel.tsx:1739–1882,Composer.tsx:1915}`, `features/diff/{WorkspaceFileTree.tsx:131–187,GitWorkbench.tsx:397–519}`, `features/usage/{UsagePanel.tsx:148,analytics/AnalyticsDashboard.tsx:437–442,500–507}` under `src/renderer`. Scope selectors to the active view. Inactive tools can stay mounted.
- `scripts/tauri-dev-shell-settings-smoke{.mjs,.test.ts}`, `scripts/tauri-dev-shell-git-staging-smoke.mjs:1–86`, `scripts/tauri-benchmark-compare.ts:15–87` and `scripts/tauri-dev-shell-git-staging-parity.mjs:350–388,431–506` for strict proof shapes, comparisons, restored controls and diagnostics.

### Modify

- `package.json:47–65` adds one npm entry. `vitest.config.ts:37–86` explicitly includes the new Node test files. No new dependency, postinstall or default native test.
- `scripts/tauri-dev-shell-repository-smoke.mjs:102–156` factors the existing unsigned debug build into a private helper with a separate fixed comparison build entry. Preserve the current function signature and defaults, isolation from Knowledge and normal bundle paths. No caller-supplied Cargo flags, executable, target path or config.
- `spikes/tauri-dev-shell/src-tauri/Cargo.toml:9–16` adds a non-default verification feature `workflow-comparison`. `src-tauri/src/lib.rs:1–34,644–689,692–884` gates the fixed driver and its teardown to that debug build. Preserve the normal setup, three handlers, smoke dispatch and exit behavior.
- `spikes/tauri-dev-shell/AGENTS.md:255–302` records comparison-only boundaries and evidence rules.

### Create

- `scripts/tauri-workflow-compare.mjs` for CLI, preflight and pair coordination. Under `scripts/tauri-workflow/` add `scenarios.mjs`, `baseline.json`, `fixtures.mjs`, `electron.mjs`, `electron-bootstrap.cjs`, `tauri.mjs`, `observations.mjs`, `report.mjs` and `rust-evidence.mjs`. Keep wrappers thin and reuse existing helpers.
- `spikes/tauri-dev-shell/src-tauri/src/workflow_comparison.rs` and `workflow_comparison.js` for the test-only native driver and fixed DOM probes. Colocate Rust unit tests. No WebView global API.
- `scripts/tauri-workflow/{observations,fixtures,electron,tauri,report,rust-evidence}.test.ts` and `scripts/tauri-workflow-compare.test.ts` for independent expectations and failure injection.
- `docs/tauri-workflow-comparison.md` for the runbook and `reports/tauri-34-automated-electron-versus-tauri-workflow-comparison-and-regression-reporting-implementation-report.md` for sanitized evidence, independent verdicts and the named decision. Preserve the historical Tauri 33 report. Never commit raw runs.

## Ordered Tasks

### Task 1 — Pin the reference and agree on comparable scenarios

Record the current HEAD, dirty state and SHA-256 manifest over relevant tracked and untracked sources before edits. The planning checkout is based on `23e683189b4e7517b0878961e263195803890341` with substantial local work. A commit hash alone cannot identify the binaries. Exclude generated outputs. Record protected paths, existing targets and disk sizes. Do not reset, rebase, stage user changes or clean shared caches.

Use `scripts/tauri-route-inventory.mjs:98–190` and the manual comparison to define a versioned, ordered catalog. Give every assertion a stable ID, fixture, safe UI action, required positive Electron evidence, expected Tauri observation, route kinds and names, scope, and failure category. Verify mappings against the checked inventory and public contracts. Record its digest and counts separately. Today 61/214 commands, 7/24 events and 6/11 streams are restricted across all modes. The other 175 are unavailable. Never present these totals as a completion percentage or as one session's permissions.

| Required observation | Electron reference | Default Tauri hypothesis to verify |
| --- | --- | --- |
| Sidebar and workspace | Select the pinned row and verify project, title and branch | Same semantic selection and matching seed |
| New Workspace | Choose main, observe enabled Create and cancel. Record location, PR and issue choices separately | Branch flow works with narrower choices. No created row or worktree |
| Chat | Verify active context and editable composer. Submit exactly one scripted prompt, wait for completion and tab rename, then verify history after reload | No usable default context, disabled composer and model selector. Never infer this from disabled Send on empty |
| Files | Open All files and observe the tracked README row | Scoped capability error. Generic directory reads are absent |
| Changes, clean and changed | Clean has no alert and zero rows. Changed has exactly one tracked unstaged edit and no staged rows | Record alert and displayed counts independently. Never call an error with empty lists a clean tree |
| Usage and Workspace Metrics | Open each independently and wait for its own loaded overview | Each currently reports a load failure. Keep global and workspace scope separate |
| Settings | Verify theme change, applied appearance and persisted choice after same-window reload | Same preference within the session. Record Agents, Environment and Integrations restrictions separately |
| Project menu | Observe local and clone entries without invoking a host picker | Observe the default local-add refusal only with registration confirmed absent. No real picker or URL. Distinguish visible action from usable registration |
| Toolbar and GitHub | Browser and terminal affordances, disconnected PR status | Browser absent, terminal affordance present, GitHub reads unavailable. No claim of connected or PTY parity |

Run the full matrix on the clean pair. Repeat workspace, Files and Changes on the changed pair. Use one tracked README edit prepared before launch. Confirm the actual Git state independently on both sides. Compare analytics readiness before the asymmetric mock turn or use a fresh pair. No real chat sends, terminal input, stash, commit, push, archive, clone or account activity. Link terminal execution to the separate default smoke and private staging to the Tauri 33 proof.

Validate before editing and again after catalog tests exist:

```sh
git status --short
node scripts/tauri-route-inventory.mjs --check
git diff --check
test ! -e src-tauri
shasum -a 256 spikes/tauri-dev-shell/src-tauri/{capabilities/main.json,tauri.conf.json}
```

### Task 2 — Define evidence and regression rules before building the drivers

Following the strict marker tests in `scripts/tauri-dev-shell-settings-smoke.test.ts:1–60`, have the test author specify independent observations first. Keep observations, expected differences and the final verdict separate. Neither driver receives expected outcomes. Require a bounded exact schema, one record per required runtime/fixture/assertion, stable ordering, finite enums, safe counts, visible and enabled flags, scoped success or refusal category and relevant event/reload proofs. Bind each receipt privately to its run, runtime, scenario, step and window generation. Reject stale, duplicate, unknown, truncated, oversized, contradictory and out-of-order data.

- Report observed comparison as equivalent, partial, unavailable or unverified. Annotate separate fixture support and missing routes independently. A partial match names the subchecks that differ. Keep static inventory, previous proofs and current-run evidence distinct.
- Compare **both** runtimes against a reviewed expectation per assertion. Report unchanged match, known gap, regression, candidate improvement, reference drift or inconclusive. A missing selector, timeout, hidden panel, failed setup, generic unexpected error or two broken runtimes is never a known gap. Require positive anchors for intentional absence. A wrong value or lost effect on a previously working path is a regression.
- Improvements need explicit review before changing the baseline. Unexpected access to a protected operation is a boundary failure even if Electron supports it. Never click through newly enabled sensitive controls. Record independent discrepancies even when another row fails. Count each required row once and pin the denominator. No fuzzy snapshots or text similarity.
- Default exit 0 requires all required observations, unchanged reviewed outcomes including enumerated gaps, inventory alignment, any requested Rust check and cleanup. Exit 1 for observed drift requiring review. Exit 2 for invalid, unsafe, unsupported-host, missing-baseline or incomplete evidence, with precedence over 1. Candidate mode is explicitly ungated and cannot satisfy closure. For mixed failures preserve all reasons.

Validate with `node scripts/vitest-electron.mjs run scripts/tauri-workflow/observations.test.ts scripts/tauri-workflow/report.test.ts`. Include equal failures, loading followed by success, stale hidden alerts, a zero count with an alert, a lost known match, a newly exposed action and a removed required scenario.

### Task 3 — Isolate and supervise two disposable runtimes

Mirror `scripts/tauri-dev-shell.mjs:1155–1392,1502–1851`. Require native macOS arm64, cached pinned tools, a GUI session and current source builds. Refuse translated processes, occupied shared staging and concurrent comparisons. Do not open a live or imported profile. Acquire a private run lease, use unique mode-0700 roots and check identities before handoff and teardown. Keep Electron data, Chromium storage, Tauri source and runtime copies, repository and worktree roots, Git metadata, logs and build output disjoint. Reject symlink, hard-link and path-substitution attacks on controlled files. Never accept arbitrary input paths, commands, selectors or mode switches.

Use separate local Git repositories with the same logical tree, tracked contents, base and branch. Disable ambient Git config, hooks, signing, filters, prompts, credentials and remotes. Apply the safe environment **before** fixture creation, including the ordinary Tauri seed's inherited Git process at `scripts/tauri-dev-shell.mjs:1207–1236`. Use fixed argv, a fresh synthetic database per app, and the shipped Electron migration/ABI on its own file. No shared SQLite handles, user data copy, schema change or migration. Seal source and checkout content after setup. Compare meaningful Git state and file contents, accounting explicitly for transient index stat caches. Require unchanged refs, staged entries, expected dirty state, immutable input profiles and no extra worktrees.

Constrain both test processes to offline disposable operation. Prove denial before interacting, including an early Electron main-process fetch and external helper discovery. Use the existing sandbox probe pattern from `scripts/tauri-dev-shell-git-staging-probe.mjs` where applicable. Allow only essential local automation and OS IPC. The installed Playwright Electron launcher requests `--inspect=0` and `--remote-debugging-port=0` (`node_modules/playwright-core/lib/coreBundle.js:43427`). Restrict those two ephemeral test listeners to loopback on the disposable instance, verify their binding and closure and never log connection details. No debugger on Tauri, externally reachable listeners, proxy to live services, real credentials or WebView isolation downgrade. Treat missing containment as incomplete. Keep app logs private and bounded. No inherited provider, proxy, shell init, SSH agent, telemetry, signing or build-injection variables.

Track owned identities immediately, including child groups and OS start identity. Use bounded ready/ack barriers, observe both live at the same time and keep one foreground driver active. Verify graceful close, output drain, sidecar acknowledgement and descendant exit on success. Handle peer failure, signals, timeout, occlusion, interrupted process scan and PID reuse. Retry an interrupted scan only under the bounded existing ownership rules. No broad kills, partial-scan success or deleting unverified roots. A forced close remains a failed teardown even if eventual cleanup succeeds.

Validate with `node scripts/vitest-electron.mjs run scripts/tauri-workflow/fixtures.test.ts scripts/tauri-workflow-compare.test.ts scripts/tauri-dev-shell.test.ts`. Exercise collisions, substitution, poisoned environments, foreign processes, failure before the second launch and interruption after both starts.

### Task 4 — Drive the actual Electron reference

Reuse `scripts/benchmark-desktop.ts:458–530` and `e2e/chat.spec.ts:42–126`. Build `out/main/index.js` and launch via Playwright Electron using a verification-only bootstrap, both `AGENTAPP_USER_DATA` and `--user-data-dir`, `AGENTAPP_E2E=1`, acknowledged synthetic onboarding, `--use-mock-keychain`, disabled telemetry and background networking, private HOME, config and temp directories. Ensure the renderer loads the local build. Verify the effective profile, expected main window, hardening, mock provider and `app:ping` before actions.

Block pricing refresh before importing the original main entry, verify bundled fallback, and prevent network and host CLI access from startup through teardown. Page routing alone misses main-process traffic. Prevent executable fallback to user or Homebrew tools even on Settings mount. Use deterministic unavailable helpers where required. Never stub the UI, transport, Git responses or analytics to match expectations. Seed via existing repositories or trusted fixture setup before measuring. Reload after bootstrap and count no setup action as observed UI work.

Use scoped locators, fixed actions and terminal-state waits. Capture only typed outcomes. Verify the scripted turn exactly once, the visible saved theme after reload and relevant bounded event counts via existing supported test surfaces. Dispose observers. Wait for asynchronous `before-quit` even if the window disappears. Reproduce the manual run's lingering-process failure in a negative test.

Validate with `npm run build` and `node scripts/vitest-electron.mjs run scripts/tauri-workflow/electron.test.ts`. Include a pricing attempt before first navigation, host helper fallback, duplicate windows, a stuck reference and an unexpected real provider.

### Task 5 — Probe the default Tauri WebView without a new grant

Mirror the packaged build in `scripts/tauri-dev-shell-repository-smoke.mjs:102–155`. Build the comparison variant into a distinct launcher-owned Cargo target using only the fixed non-default feature. Keep normal packages and stage manifests free of comparison drivers, replay libraries and records. Verify the current renderer and pinned Node 22.12.0 ABI 127, app, Node and native module architecture. No reuse of stale bundles. Use the existing exported stage plan, synthetic fixture, environment, tracker and residue helpers. Validate the direct packaged executable and use the normal synthetic runtime and supervised sidecar.

Restrict the comparison code to the debug arm64 macOS verification build. It must fail closed before any probes if started without its private launch handshake, with unexpected profile, credentials, registration, other fixture or smoke controls, or wrong window. Reject unknown mode values explicitly. Use a bounded parent-child pipe with a fresh challenge and fixed ready/start/result/ack phases. Bind the handshake to a launcher-owned synthetic root with verified directory identity and a one-use control record. Accept no arbitrary script, path or command input. Keep it private to the launcher and Rust, never inherited by the sidecar or exposed through the WebView. Use the existing app setup and shutdown paths. No new public CLI flag on `tauri:dev`, IPC, Tauri plugin, permissions, global bridge or remote debugging.

Follow `lib.rs:550–582,644–689` with fixed compiled-in DOM steps and `eval_with_callback` for the main WebView. Validate small numeric/enum results in Rust. Never return DOM text or raw errors. Wait for active scope, mounted controls, resolved queries and the expected document generation. Allow a bounded paint retry for an occluded view. Never retry a click with side effects. Treat a missing selector as inconclusive unless the enclosing view is ready and absence is explicitly tested. Confirm bootstrap and feed activity from the supervisor, a single theme change and event with no replay after reload, and no unexpected restart. A capability error plus a zero count must remain visible as a distinct failure signature. Verify shutdown and destination removal before reporting success.

Validate with `node scripts/vitest-electron.mjs run scripts/tauri-workflow/tauri.test.ts scripts/tauri-dev-shell-repository-smoke.test.ts` and `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --features workflow-comparison`. Include forged or replayed receipts, wrong scope, loss of owner, hidden panels, signal and pipe loss, and a normal build without the probe.

### Task 6 — Produce the comparison and separate Rust evidence

Use the validated-report pattern in `scripts/tauri-benchmark-compare.ts:48–85` and the rejection tests in `scripts/tauri-dev-shell-settings-smoke.test.ts`. Render both formats from the same validated model. Include schema, catalog, baseline and source fingerprints, version and architecture fields, mode, isolation, overlap and teardown proofs, both observations, evidence type, known limitation, delta, route references and next action per row. Sort deterministically. Separate volatile metadata from the reproducible result. Report baseline gaps and regressions first, then fixture-only capabilities and successes. Generate a separate, explicit incomplete result on failure wherever safe. Never reuse an earlier result as current evidence.

Use bounded, exclusive, no-follow output in a newly owned run directory. Publish the pair atomically after cleanup checks. Protect earlier results and the baseline. Allow only reviewed IDs and descriptions, categories, booleans, versions, counts and safe source digests. Never persist raw JSON frames, DOM, prompts, screenshots, terminal text, names, credentials or credential hashes, local paths, URLs, branch names, PIDs, launch arguments or unfiltered child output. Test canaries across success, crash, parser and cleanup failures. No telemetry, uploads or new scheduled jobs.

For `--with-rust`, run the existing pinned `npm run tauri:dev:git-staging:parity` once with default staging and no apps running. Use the real exit status and strictly parse the single bounded summary from the underlying script. Require the reviewed Rust Anything 6.1.0 fingerprint `fb4ef27b347c2da2`, 44 recordings, seed 33 with 100 fresh and 50 perturbed, 58 Git cases including 8 additional and 6 independent, 10 typed invalid inputs, 7 malformed refusals, zero differences and all three mutations detected (2, 2, 1). Verify the runner's restored comparison and existing source, tool and recording pins. Reject process failure, mismatched pins, partial output and skipped controls. Do not re-pin to turn a failure green.

Associate this result only with the existing Git decision logic. It cannot promote the default Changes row or validate WebView behavior. No new Rust implementation of report scoring, no fabricated recording, and no Rust Anything dependency in the application. Future feature phases can add a deterministic comparison only when an actual TypeScript reference and Rust implementation exist.

Validate with `node scripts/vitest-electron.mjs run scripts/tauri-workflow/report.test.ts scripts/tauri-workflow/rust-evidence.test.ts scripts/tauri-dev-shell-git-staging-parity.test.ts`. Test mismatched source, false-positive success, missing held-outs, zero mutation detections, unexpected output, an output link, interrupted publish and identical semantic reports from valid observations collected in different cross-runtime arrival orders. Preserve strict per-runtime step order.

### Task 7 — Review the first baseline and demonstrate a real regression signal

Run candidate collection twice from the same reviewed inputs with fresh roots. Hash the baseline separately from executable inputs so adding the reviewed baseline does not change the program fingerprint. Rebuild and compare fresh evidence on subsequent revisions, listing source changes without invalidating the baseline solely because HEAD changed. Require identical canonical observations across runs and simultaneous readiness of both apps in each pair. Confirm the first baseline against the manual comparison and an independent native run. Investigate any discrepancy. Never make the first measured failure automatically expected. Create the initial versioned baseline by explicit review of the allowed observations, rationale, evidence and affected scopes. Exclude transient machine values and timing. Pin scenario IDs and route mappings. Require explicit review for changes to expected gaps and coverage in future phases.

Use independent negative controls in disposable copies of the evidence and temporary test builds only. Demonstrate loss of a working branch-selection control, a dirty tree misreported as clean, a lost reload effect, a change in the Electron reference and a fixture result mislabeled as default. At least one injected failure must exercise a real driver against a controlled missing or disabled control, without modifying production sources. Prove the appropriate nonzero exit and named row. Restore clean inputs, run normal and strict comparison, and verify that known gaps remain visible on a successful check. Exercise cancellation with both apps live and a failed peer, including no zombies, residual sessions, false green report or change to an unrelated running instance. No persistent fault switches.

Document launch, prerequisites, failure triage, output location, baseline review, extending a scenario, and distinction from existing proofs. Record run summaries, issues, skips, advisories, protected comparisons and rollback. Measure new disk usage. Remove only owned temporary build targets and scratch after verifying exit and identity. Leave any pre-existing targets and unrelated work untouched. Restore default staging even on failure. If safety or ownership cannot be proven, retain the affected root, mark cleanup failed and document recovery without raw paths.

Validate with `npm run tauri:compare -- --candidate` twice, then the normal and strict commands below. Repeat the native checks independently. A missing host, inaccessible dependencies or failed isolation is a reported blocker, never a substitute mock pass.

## Execution Strategy

- **Task shape** — High complexity, cross-cutting test infrastructure, native packaging, process supervision, IPC observation, Git and disposable database safety.
- **Pattern** — Parallel sectioning after the observation contract is frozen, then evaluator-optimizer review and independent verification.
- **Lead** owns Tasks 1 and 7, npm and Vitest wiring, CLI coordination, scenarios, baseline, documentation, validation and integration. The lead controls shared staging.
- **Coders** — One owns fixtures, ownership and Electron bootstrap/driver in Tasks 3–4. One owns the Tauri adapter, packaging helper, Cargo feature and native probe in Task 5. One owns observations, reporting and Rust evidence in Tasks 2 and 6.
- **Independent test author** owns the seven test files, held-out outcomes and fault cases. Agree the observation schema first. Write failing regression tests before fixes. Coordinate colocated native tests without concurrent edits to one file. Never derive independent expectations by copying the implementation.
- **Orchestration** — Prefer a team when `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` and TeamCreate is available, otherwise use parallel subagents in bounded waves. Follow root and nested agreements. No parallel use of shared build outputs, parity tools or packaged smoke sessions beyond the single coordinated pair.
- **Closure** — A code-review agent assesses isolation, test sensitivity and evidence integrity. A separate verifier independently rebuilds and runs the native pair, Rust proof, negative controls and cleanup checks. Require both verdicts plus a separate named human security review after evidence is available. Scope it to the disposable comparison, process and filesystem boundaries, instrumentation, packaging and first baseline. Earlier approvals do not transfer.

## Execution Bounds

- Budget each implementation pass at 30 minutes or 40 tool calls, whichever comes first. Checkpoint completed evidence, remaining risks and the next reproducible step.
- Stop after 10 minutes without a verified finding or two failed attempts at the same required dependency. Do not widen permissions, relax a deadline, edit baseline expectations or skip verification to bypass failure.
- Bound builds, output bytes, each UI transition, pair lifetime and cleanup. Start with the existing 240-second build, 30-second renderer and 120-second native smoke budgets. One action per transition. Terminate only verified owned processes on every error path.

## Validation Gate

Run from the repository root. New commands are implementation deliverables. Use offline Cargo and cached tooling. Run the ordinary smoke checks outside the paired run, keep results distinct, and restore default staging in a finally path. Do not invoke native app comparisons as a side effect of normal unit tests.

```sh
set -e
export CARGO_NET_OFFLINE=true
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
node scripts/tauri-route-inventory.mjs --check
node scripts/vitest-electron.mjs run scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts scripts/tauri-route-inventory.test.ts scripts/tauri-dev-shell.test.ts scripts/tauri-dev-shell-repository-smoke.test.ts scripts/tauri-dev-shell-settings-smoke.test.ts scripts/tauri-dev-shell-git-staging-parity.test.ts
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
cargo fmt --manifest-path "$manifest" --check
cargo test --locked --offline --manifest-path "$manifest"
cargo test --locked --offline --manifest-path "$manifest" --features workflow-comparison
cargo clippy --locked --offline --manifest-path "$manifest" --all-targets --features workflow-comparison -- -D warnings
npm run tauri:dev:stage
npm run tauri:dev:smoke
npm run tauri:dev:settings:smoke
npm run tauri:dev:git-staging:smoke
npm run tauri:compare
npm run tauri:compare -- --with-rust
npm run tauri:dev:stage
node scripts/tauri-route-inventory.mjs --check
bash ci/harness-gates.sh
git diff --check
shasum -a 256 spikes/tauri-dev-shell/src-tauri/capabilities/main.json spikes/tauri-dev-shell/src-tauri/tauri.conf.json
test ! -e src-tauri
```

Compare the post-run hashes with Task 1, including all permission files, CSP, frozen shared and preload contracts, main and renderer sources, migration script, Tauri 31–33 parity inputs and prior exceptions. Keep capability SHA-256 `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` and configuration SHA-256 `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b`. Verify default resources and the uninstrumented build remain free of comparison code and verification artifacts. Complete the repository's `/verify` loop with a post-gate focused rerun and demonstrated workflow. Keep advisory audit findings separate.

Rollback by stopping the comparison and omitting the test-only build feature. Revert only this phase's changes if necessary. No user repository, database, credentials or production installation requires repair.

## Acceptance Criteria

- [ ] One command runs both actual desktop apps concurrently on each of two isolated matched pairs, one clean and one dirty. Native evidence proves overlap, fixture integrity, offline operation and deterministic teardown.
- [ ] Every required row reports both observed states, its scope, reviewed expectation and delta. A capability failure with zero rows cannot count as successful Git review.
- [ ] Two fresh candidate runs agree. The reviewed baseline never updates itself. Known gaps remain visible. Negative controls prove regressions, unsafe access, reference drift and incomplete runs cannot pass.
- [ ] JSON and Markdown agree, contain no private payloads and cannot be confused with stale or partial output. Route counts remain separate from measured workflow coverage.
- [ ] Strict mode passes the existing Rust Anything gate and negative controls independently of the native UI verdict. No verification code or dependency ships in normal builds.
- [ ] Prior smoke tests, all blocking gates, protected hashes, cleanup and `/verify` pass. Independent code review and verification are recorded.
- [ ] A named human approves only the disposable Tauri 34 comparison boundary and reviewed baseline. **Production Tauri remains NO-GO.**
