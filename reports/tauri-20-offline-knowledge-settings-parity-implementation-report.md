# Tauri 20 implementation report — Offline Knowledge Settings

## Plan

[Phase plan](../plans/tauri-20-offline-knowledge-settings-parity-plan.md) · [Run instructions](../spikes/tauri-dev-shell/README.md#offline-knowledge-search-on-apple-silicon) · [Route matrix](../docs/tauri-route-parity.md#tauri-20-offline-knowledge-settings)

The goal is to make four project preferences govern the open sample browser and every direct
Knowledge request. The only eligible session is the disposable Apple silicon macOS shell
launched with `npm run tauri:dev -- --fixture-knowledge`. **Production Tauri remains NO-GO.**

## Orchestration

The lead used parallel subagents because the team creation tool was unavailable. Storage and
request enforcement preceded renderer integration. Native runs shared a stage and ran serially.

| Role | Work | Outcome |
| --- | --- | --- |
| `node_policy` | Sidecar, Settings, transport and existing renderer panels | Implemented |
| `rust_policy` | Broker validation, projection and inline Rust tests | Implemented |
| `policy_tests` | Independent TypeScript tests and lost-reply regression | Passed |
| Lead | Packaged proof, integration, regression checks and documentation | Evidence below |
| `security_review` | Automated boundary review and recheck | Passed after recovery fix |
| `independent` | Independent parity, packaged execution and cleanup | Passed on the final renderer |

## Tasks completed

| Task | Behavior and evidence |
| --- | --- |
| 1. Scope storage | Generation one seeds only the wiki flag in an absent shared row of the active seed project. Existing preferences, unrelated keys and project-local overrides survive restart. Invalid state blocks reads. Tests exercise failed transactions, partial slots, no-ops and archived projects. |
| 2. Enforce preferences | Every request runs through the Settings queue. The verified snapshot governs synchronous search. All eight combinations of wiki, search and provider were exercised with spies on preparation and native invocation. An explicit limit cannot bypass a disabled state. Rust projects the exact disabled receipt to an empty array and counts only validated native searches. |
| 3. Update the open panel | The four controls start on Project shared and show the effective source. Project local wins per leaf. The browser subscribes before config, cancels stale work, refreshes the query after limit changes and preserves authorized readers. A rejected save triggers a read without a retry. |
| 4. Exercise the packaged app | The real modal changed a mounted three-result search to one shared result and then two local results. Browsing worked with search disabled. Wiki disable removed the open page. Separate reload and forced restart retained the disabled wiki, None and the local limit. Re-enabling Basic and restoring both limits returned three results. |
| 5. Document and review | Updated the audit, route matrix, run instructions and working agreements. Sebastian Romero approved the disposable Tauri 20 security boundary. |

## Files changed

- Added `src/renderer/features/knowledge/offlineSettingsRecovery.ts` and this report.
- Changed `src/main/tauri/devShellSettings.ts` (field checks, startup and serialized reads),
  `devShellSidecar.ts` (authenticated setup), `devShellKnowledge.ts` (policy and results) and
  the three adjacent test files.
- Changed `spikes/tauri-dev-shell/src-tauri/src/settings_boundary.rs`, `knowledge.rs` and
  `broker.rs` at scope validation, projection and smoke execution. Extended `knowledge_smoke.js`
  and `scripts/tauri-dev-shell-knowledge-smoke.mjs` with fixed transitions and exact markers.
- Changed `spikes/tauri-dev-shell/src/transport.ts`, `src/renderer/features/settings/SettingsPanel.tsx`,
  `src/renderer/features/tasks/TasksPanel.tsx` and adjacent tests for registration, editing,
  revocation and recovery.
- Updated `spikes/tauri-dev-shell/README.md`, its `AGENTS.md`, `src/renderer/app/AGENTS.md`,
  `docs/tauri-route-parity.md` and `reports/tauri-settings-parity-audit.md`.
  Recorded verified criteria in the phase plan.

## Validation gate results

| Check | Result |
| --- | --- |
| Settings, sidecar and launcher | PASS, 77 tests |
| Knowledge, sidecar, Basic and Electron Knowledge service | PASS, 83 tests. This group overlaps the previous group. |
| Settings panel, Tasks panel and transport | PASS, 208 tests after the recovery fix |
| Tauri renderer and sidecar type checks | PASS |
| Repository format, lint and typecheck subset | PASS |
| Rust fmt, Clippy with warnings denied and Cargo tests | PASS, 56 tests including six Settings and eight Knowledge filter matches |
| Rust Anything comparison | PASS, 19 recorded, 100 fresh, 50 perturbed and 32 independent valid cases. Zero differences or accepted exceptions. Negative control detected 15 differences. |
| Packaged offline Knowledge | PASS, eight validated native searches, one restart, ten changed writes and ten events. Disabled direct reads were probed with default and explicit limits. The fresh private copy with the addon omitted passed the disabled probes, then produced the expected typed failure for enabled Basic. |
| Ordinary Settings | PASS, seven routes, reload, one restart, no replay and unchanged source and checkout |
| Settings behavior | PASS, preview, retention, restore, registration isolation and interruption cleanup |
| Default development shell | PASS, 22 routes and one restart |
| Full repository gate | PASS, all blocking checks including 3,094 tests in 268 files, Electron build, dispatch isolation and dependency verification |
| Protected file comparison and whitespace | PASS, 150 protected files matched the starting worktree. The native loader also matched and no root `src-tauri` exists. |

The Tauri 19 reference reproduced under Rust Anything 6.1.0, Node 22.12.0, ICU 76.1,
en-US and Rust 1.100.0. The source fingerprint was `dc5befbf54f1f992`.

| SHA-256 input | Unchanged digest |
| --- | --- |
| Prepared fixtures | `10700671d499fdc23a11f70e5aed13c217cf3b5562da3929852d9cebb24073a2` |
| Recording | `a408a3081beb256404b9713693b1279e65e8d8e823ca43cb73688197662c0d99` |
| Addon dependency lock | `1d4ccaf5a560c2c6842f2d00a17d2cc7d93fd4d120e6615523418c61bf48f9f3` |

The non-blocking dependency audit reported 53 findings, including 30 moderate, 16 high and
7 critical. The counts match the Tauri 19 report. No dependency changes were made.

Each packaged generation required outbound denial in the supervised Node sidecar. The broker
validated the embedded corpus digest on native success. The launcher checked the source copy,
repository and worktrees, observed process and group exits and removed the disposable fixtures.
Only fixed booleans, counts and status values were emitted as smoke evidence.

The independent verifier reran the comparison, 268 focused tests, dispatch isolation and
both packaged scenarios after the recovery correction. The final run validated eight native
searches and one forced restart. All 76 observations of the first session and 27 of the
missing-addon session found stable source, repository and worktree digests. No session,
process or process-group member remained. Marker checks rejected 80 malformed variants.
The packaged arm64 addon matched the staged binary and the digest embedded in the loader.
The new build's SHA-256 was `50d477f83647fb9c6384c58419ad68b1ed405307e8f10ad29a343d15a16fad63`.
This build digest differs from the Tauri 19 artifact. The kernel sources, comparison inputs
and dependency lock matched the baseline. Binary reproducibility was outside this proof.

## Issues and deviations

The first pass verified storage and request enforcement. The second integrated the UI and
packaged driver. Automated review then identified a window between a committed disable and
delivery of both its event and reply. The original reader could remain visible even after
the modal refreshed. Both cases of `revokes an open reader after a committed disable loses
both event and reply` in `SettingsPanel.test.tsx` failed before the fix. They passed afterward
with the modal open and closed. A small additional renderer module lets an unconfirmed save
trigger a project-specific access check before the modal lifecycle guard. There is no new
IPC event, authority cache or automatic write retry. A separate rerun after the full gate
passed both recovery tests and the eight policy cases in `devShellKnowledge.test.ts`.

This combined failure was injected in deterministic renderer tests. The packaged crash
test covers persisted preferences and recovery after acknowledged writes. These tests cover
three immutable pages only. QMD, live repositories, imports, agent retrieval, extraction and
reranking remain outside this phase.

To reverse an edit, restore the prior valid value in the same layer. Exit to discard the
disposable profile. Restage with ordinary `npm run tauri:dev` to omit the grant and addon.
After independent verification, `npm run tauri:dev:stage` restored the default resources.
The Knowledge addon was absent. There is no schema migration or production data rollback.

## Acceptance criteria

- [x] Four controls, per-leaf sources, live refresh, restoration, reload and restart.
- [x] Direct enforcement, stale response protection, failure handling and disabled invocation spies.
- [x] Unchanged Tauri 19 comparison inputs, exact search behavior and negative control.
- [x] Existing Electron, sandbox, frozen contracts, schema, capabilities, kernel and supervision retained.
- [x] Independent verification and final gate evidence recorded.
- [x] Named Tauri 20 human review recorded.

## Heightened-scrutiny paths

The review covers Settings and storage in the disposable database and pinned slots, IPC
authorization and projection, renderer revocation, native invocation, process recovery and
development packaging. The automated reviewer found no remaining blocker after the fix.
Sebastian Romero's Tauri 19 approval remains scoped to Tauri 19.

## Human security review and closure

Sebastian Romero approved the Tauri 20 security boundary on December 16, 2026, for
disposable profiles only. All blocking gates and independent verification passed.
**Tauri 20 is complete.** Live profiles remain outside this approval.
**Production Tauri remains NO-GO.**
