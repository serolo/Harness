# Tauri 34 implementation report

**Tauri 34 is complete. Production Tauri remains NO-GO.** This phase measures default-shell behavior against the built Electron reference using two pairs of isolated, synthetic profiles. No product features or release permissions were added.

## Plan

[Automated Electron-versus-Tauri workflow comparison and regression reporting](../plans/tauri-34-automated-electron-versus-tauri-workflow-comparison-and-regression-reporting-plan.md) · [Runbook](../docs/tauri-workflow-comparison.md)

## First baseline review

The earlier [manual desktop comparison](tauri-33-electron-vs-tauri-workflow-comparison.md) and independent tests supplied the expected pairs before accepting any result. Two fresh runs from identical sources matched them. The candidate JSON files were byte-identical. The [approved baseline](../scripts/tauri-workflow/baseline.json) contains no run identifiers, timings or filesystem data. Neither driver consumes it.

| SHA-256 input | Digest |
| --- | --- |
| Executable sources | `34d5eae050c8bcd39bfbefad217dcd79d7998717bc2feb595de57f38fd2817bc` |
| Ordered catalog | `4ea0460a70fa298d2667fadca8c8f8fda52ee1217bcfa0b8974197e033df0521` |
| Each candidate JSON | `63e2712ff695998dc3702bda56457d68be8e44f07d5aa20266c4562979c43b8d` |
| Approved baseline | `01594d5a99993849737b68c07634e8754d257b62b1c10aeae8b7d69a054fc16a` |

| What the paired checks establish | Count | Details |
| --- | ---: | --- |
| Equivalent | 4 | Pinned workspace selection in both fixtures, main branch enabling Create before cancellation, one theme change persisted across reload |
| Partial | 5 | Terminal without Browser, local registration refused, worktree location only, agent preferences without account setup, restricted environment |
| Unavailable | 11 | Files and Changes on both trees, GitHub reads, pull request and issue choices, Usage, workspace metrics, integrations and default chat |

The dirty fixture contained exactly one tracked unstaged edit. Electron showed that edit and no staged entry. Tauri displayed an error with zero counts on both trees. That is an unavailable Git query. Default Files also failed on both fixtures. These are the most useful first follow-ups for the ordinary shell. Private staging, account sign-in and real terminal execution cannot be inferred from these rows. The independent route inventory still counts 61/214 commands, 7/24 events and 6/11 streams available with restrictions across all development modes.

## Validation gate results

| Check | Result |
| --- | --- |
| Repository gates | All blocking checks passed. Formatting, lint, types, tests, build, dispatch isolation and dependency dry run passed. |
| Full Vitest run | 3,875 passed. Three skips cover one Windows-only PTY case and two opt-in Yarn smoke cases. |
| Focused checks | 151 passed across 12 files. All 42 Tauri 34 tests passed again across seven files after the full gate. |
| New behavior exercised | `scripts/tauri-workflow-compare.test.ts` covers simultaneous ownership, serial actions, peer loss, linked destinations and cleanup. `scripts/tauri-workflow/observations.test.ts` distinguishes Git errors from clean results and classifies changes. `scripts/tauri-workflow/report.test.ts` covers incomplete runs and interrupted publication. |
| Dev shell | Native macOS arm64. Separate app and sidecar typechecks passed. Offline Cargo formatting, both test modes and strict feature Clippy passed. |
| Integrity | Inventory, default staging restoration, Git whitespace and absence of root `src-tauri` passed. No changes to the lockfiles, shared contract, preload, main, renderer, schema or permissions against the initial manifest. |
| Advisory only | npm audit reported 53 vulnerabilities, comprising 30 moderate, 16 high and 7 critical. No dependency changes. The build also warned about stale Browserslist data. |

- The ordinary dev smoke passed with 25 routes and one restart. The Settings smoke passed reload, restart, project layer, no replay and shutdown. Staging passed workflow, before, prepared, after, replace-before and replace-after. The uninstrumented bundle matched all 698 default resource files. App, Node and three native modules were arm64, Node v22.12.0 ABI 127. The default executable had no comparison markers.

## Normal and strict runs

Both fresh commands exited 0 with exactly 4 unchanged checks and 16 known gaps. The report reader reproduced the Markdown from each JSON model and matched all expected and observed rows across modes. The normal JSON digest was `833568f55a03fec94624093a185aa2586b97d4794ed207c857a4e6e22936f6a5`. Strict JSON was `538dddd3dbeecec1c29dc003d96911ae2f392de7a53fcb42242727c044ce0cdd`.

The pinned Rust Anything 6.1.0 proof passed with fingerprint `fb4ef27b347c2da2`. All 44 recordings matched. Seed 33 covered 100 fresh and 50 perturbed cases. The 58 Git cases included eight additional and six independent cases. Ten typed invalid inputs and seven malformed refusals were checked. There were zero differences, with mutation detections of 2, 2 and 1 and a restored comparison. This proof covers Git logic only. Neither default Changes row received any credit for it.

## Fault evidence and review

The code reviewer confirmed the fixes on re-review, then separately checked both candidates, the earlier comparison and the baseline. Both verdicts passed. A scratch-only module loader inserted a DOM observer in the disposable Electron page to disable Create after branch selection. Both real drivers ran against both fixtures. The comparison returned exit 1 on `clean.branch`, classifying the broken reference against enabled Tauri as reference drift. The injection was confined to that process.

An injected second launch failure and an actual SIGINT to the test coordinator with both windows ready each rejected the pair. All captured app PIDs were gone, disposable root sets matched the starting sets, and a separately owned sentinel process retained its original start identity. The original user instance was never targeted. The sentinel is the basis for this interference check. Independent tests also cover dirty-as-clean, lost theme persistence, an unauthorized agent grant, misidentified fixture evidence, invalid output links, interrupted publication and mixed failures with earlier evidence retained.

## Orchestration

Parallel subagents with separate ownership because team creation was unavailable. The lead owns the catalog, CLI, first baseline review, integration and evidence. Three coders own Electron and Git fixtures, the packaged Tauri probe, and reporting with Rust evidence. An independent test author supplied seven suites. Native builds share a single staging slot.

## Tasks completed

| Task | Owner | Evidence |
| --- | --- | --- |
| 1. Pin inputs and workflows | Lead | Source hashes, ordered catalog, route verification |
| 2. Evidence rules | Test author and report coder | Independent failure cases, validated observations and deltas |
| 3–4. Isolation and reference | Electron coder and lead | Local test provider, native pilots, shutdown and cancellation |
| 5. Packaged probe | Tauri coder | Debug-only feature, private receipts, ordinary bundle checks |
| 6. Reporting and Rust | Report coder | Atomic local publication, strict pinned Git proof |
| 7. Demonstration | Lead, code reviewer and verifier | Two matching candidates, negative controls, normal and strict runs. Sebastian Romero approved the boundary and first baseline. |

## Files changed

- Created `scripts/tauri-workflow-compare.mjs`, its test, and `scripts/tauri-workflow/` containing the catalog, baseline, fixtures, Electron bootstrap, two drivers, observation rules, Rust evidence, reporting and six test suites.
- Created `spikes/tauri-dev-shell/src-tauri/src/workflow_comparison.{rs,js}`, the [runbook](../docs/tauri-workflow-comparison.md) and this report.
- Modified `package.json` (53), `vitest.config.ts` (79–85), `scripts/tauri-dev-shell-repository-smoke.mjs` (imports and build helper around 102–299), and the dev shell's `AGENTS.md` (304 onward), `src-tauri/Cargo.toml` (14) and `src-tauri/src/lib.rs` (20–21, 697 and 729). The production handlers and capability grants are unchanged.

## Issues and deviations

- First-pass review found unsafe build destinations, ambiguous JSON keys, lost earlier evidence on a second failure, late cancellation and native lifecycle risks. Added build path and environment guards, canonical baseline parsing, per-runtime observation retention and interruption handling through publication. Re-review passed.
- Applying a second macOS process policy to Chromium caused its renderer to terminate before readiness.
- The new Electron startup passed its network, mock, single-window, sandbox and loopback proofs. Native clean and modified reference pilots passed, including one scripted turn, saved usage and context after reload, profile removal and listener shutdown. Git runs read-only under macOS policy during the reference workflow. That intentionally blocks optional checkpoint writes. Electron uses application-level network guards plus the existing Chromium sandbox. Its constraints cover these fixed actions only.
- A deliberate edit during the first paired pilot yielded 20 recorded rows but an incomplete result with exit 2 for source drift. No expectations were accepted from that run. Inherited Playwright debug logging was refused with exit 2. Interruption of the real isolated Electron reference reached cleanup. The reviewer subsequently passed both the protections and the baseline.

The main maintenance risk is drift between two sets of native selectors and the finite observation vocabulary. A selector change requires review against the active window and the Electron behavior. The launcher also checks Playwright’s pinned signal handlers, which merit rechecking after upgrades. These fixed workflows do not prove arbitrary third-party execution, connected services, timing parity or production readiness.

## Heightened-scrutiny paths

Disposable Git and database setup, process launch and ownership, isolated browser automation, test-only packaging and evidence publication. The Tauri 34 decision below covers these areas for the disposable comparison only.

## Protected inputs and rollback

Before editing, the local checkout at `23e683189b4e7517b0878961e263195803890341` had 388 short-status entries. The initial 1,569-file manifest digest was `04e9aa2d01c24632a71f55c6cc42a7b2f27fd4d62ef82edebc3a8e705e5fbd46`. The worktree occupied 3,459,676 KiB with no pre-existing dev shell Cargo target. Preserved prior work and the existing desktop instance.

The route inventory digest was `837ebb3681e952539714c2dfb54869d8d16f596238fb1d4382eb02958f87658a`. Capability SHA-256 stayed `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2`. Configuration SHA-256 stayed `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b`. All 1,563 other starting files matched. The phase modified six files and added 21.

For rollback, stop comparisons and use ordinary development builds without the feature. Restore default staging and remove only these changes if required. No changes to a live profile, database or production installation need to be rolled back.

## Independent verification and cleanup

**Technical verification passed.** A separate verifier rebuilt and ran strict comparison from the same sources, with its own fresh profiles. JSON matched the earlier strict report byte for byte. Both drivers reached the live readiness barriers and all 20 observations were collected. An auxiliary poll by process name was inconclusive. The simultaneous readiness proof comes from the live processes, ordered barriers and receipts in each pair.

The verifier independently passed formatting, lint, typechecks and 151 tests across 12 files. Additional checks reproduced the expected exit codes for branch loss, false clean state, lost theme, reference drift, unsafe access and incomplete evidence. The verifier rejected replayed and mixed-fixture evidence and checked loading, stale hidden alerts, visible Git errors with zero rows and hidden panels. There were no leftover session roots, run locks or partial publications.

Default staging was restored. After confirming ownership, exclusion from Git, the cache marker, no active build, no open files and the original target identity, cleanup removed the newly generated Cargo target. It occupied 5,478,240 KiB. Worktree usage fell from 8,938,624 KiB just before cleanup to 3,460,388 KiB, about 712 KiB above the starting measurement. Ignored local reports accounted for 164 KiB. Pre-existing caches were retained.

## Acceptance criteria

- [x] Two isolated pairs run actual Electron and the packaged Tauri WebView with common readiness and deterministic teardown.
- [x] The 20 required checks show scope, observed results, reviewed expectations and deltas. Failed Git reads stay visible on both trees.
- [x] Two matching candidates and independent negative controls support an explicitly reviewed baseline. The runner never writes to it.
- [x] JSON and Markdown agree. The runner rejects invalid evidence and publishes private, bounded results.
- [x] Strict mode verifies the existing Rust Anything proof separately. Ordinary builds remain free of the probe.
- [x] Native smokes, blocking gates, protected inputs, cleanup, focused verification, technical code review and an independent native rerun passed.
- [x] Sebastian Romero approved the disposable comparison boundary and first baseline.

## Human security review and closure

On 2026-12-17, **Sebastian Romero** approved the Tauri 34 security boundary for disposable profiles and the first comparison baseline. The decision covers the isolated Git repositories and databases, process ownership and cleanup, offline controls, test-only drivers, packaging and local reports.

At closure, the source, catalog, inventory and baseline fingerprints matched the independently verified strict run. The approved baseline records 4 matches and 16 known gaps across 20 checks. Future changes to those expectations require separate review.

The approval excludes live or imported profiles, user repositories, real credentials, external services and production cutover. **Production Tauri remains NO-GO.**
