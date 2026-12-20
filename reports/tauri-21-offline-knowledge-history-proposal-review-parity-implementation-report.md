# Tauri 21 implementation report — Offline Knowledge History and Proposal Review

## Plan

[Offline Knowledge History and Proposal Review parity](../plans/tauri-21-offline-knowledge-history-proposal-review-parity-plan.md) · December 16, 2026

Run `npm run tauri:dev -- --fixture-knowledge` on the supported arm64 Mac. Select the
seeded workspace, then **More → Knowledge**. Content opens first. History shows two
synthetic commits, newest first, with localized times and seven-character IDs. Review
shows two pending proposals with summaries and affected paths. Neither view applies
changes or reads a repository. **Production Tauri remains NO-GO.**

## Orchestration

The lead used parallel subagents with separate production and test ownership.
Team creation was unavailable. Native commands ran in sequence because staging is shared.

| Role | Work | Outcome |
| --- | --- | --- |
| Coder | Node, staging, Rust and inline tests, transport and renderer | Implemented the two reads and fixed view invalidation |
| Test author | Separate TypeScript and renderer tests | Reproduced redundant reads and stale Content, then confirmed fixes |
| Lead | Broker probes, packaged driver, marker validation, integration and documentation | Verified both packaged cases and the regression suite |
| Automated reviewer | Grant, fixture, renderer and smoke boundaries | PASS after fixes and reinspection |
| Independent verifier | Focused checks, comparison and packaged rerun | PASS, both packaged sessions exited cleanly |

## Tasks completed

| Task | Result |
| --- | --- |
| 1. Immutable reads | The activity manifest is separate from the page corpus and participates in the stage digest. Each read checks the active project and committed wiki setting inside the existing Settings queue. Returned objects are fresh copies. |
| 2. Broker and transport | Only the existing offline grant admits `knowledge:history` and `knowledge:listProposals`. Node and Rust enforce the fixed shapes, order and 8 KiB per-array ceiling. Rust compares the full result against the embedded array and exposes only public data. |
| 3. Browser | Each tab reads on demand. Tab changes discard previous results and invalidate pending reads and timers. Wiki disable removes the views. Re-enabling returns to Content. Only Electron receives proposal decision callbacks. |
| 4. Packaged evidence | The driver checks both tabs and the return to Content. Direct broker probes check disabled reads and denial of create, accept and reject. Both marker schemas require all three proofs. |
| 5. Review and closure | Automated and independent verification passed. Sebastian Romero approved the security boundary for disposable profiles only. |

## Files changed

Line references use the final source. The comparison starts from the working tree, including
untracked migration files. Pre-existing changes were preserved.

- Created `src/main/tauri/devShellKnowledgeActivity.json`, `scripts/tauri-dev-shell-knowledge-smoke.test.ts`
  and this report.
- Updated `src/main/tauri/devShellKnowledge.ts` (11–168, 286, 355–360), its test (5–592)
  and `src/main/tauri/devShellSidecar.test.ts` (758–784, 934–935).
- Updated `scripts/tauri-dev-shell-stage.mjs` (320–336), its test (12–23, 253–295),
  `tsconfig.main.json` (14–18) and `vitest.config.ts` (51).
- In `spikes/tauri-dev-shell/`, updated `src-tauri/src/knowledge.rs` (11–120, 156, 222–388),
  `src/transport.ts` (73–74) and `src/transport.test.ts` (195–283).
- In `src/renderer/features/`, updated `tasks/TasksPanel.tsx` (557–810, 1010–1303),
  its test (1365–1486, 1692–2054) and `settings/SettingsPanel.test.tsx` (1040–1173).
- Updated `spikes/tauri-dev-shell/src-tauri/src/broker.rs` (1096–1126, 1157–1158, 1209),
  adjacent `knowledge_smoke.js` (52–137, 188–287) and
  `scripts/tauri-dev-shell-knowledge-smoke.mjs` (2–17, 85–94).
- Updated `spikes/tauri-dev-shell/README.md` (204–254), its `AGENTS.md` (193–216),
  `src/renderer/app/AGENTS.md` (38–53), `docs/tauri-route-parity.md` (228–268),
  `reports/tauri-settings-parity-audit.md` (21–26, 49) and the plan checklist.

## Validation gate results

The focused suites overlap. Counts below are per command.

| Check | Evidence |
| --- | --- |
| Knowledge, authenticated sidecar, Settings and staging | PASS, 75 tests |
| Transport and launcher | PASS, 129 tests |
| Tasks, Settings and transport | PASS, 230 tests |
| Exact smoke markers | PASS, three tests rejecting unknown, absent, false and mismatched evidence |
| Tauri typecheck and repository format, lint, typecheck | PASS |
| Rust formatting, Clippy with warnings denied and Cargo tests | PASS, 57 tests including nine Knowledge matches |
| Rust Anything 6.1.0 | PASS, 19 recorded, 100 fresh, 50 perturbed and 32 valid held-out cases. Zero differences or accepted exceptions. The negative control detected 15 differences. The source fingerprint and prepared input, recording and lock digests matched Tauri 19. |
| Packaged arm64 Knowledge | PASS, eight validated native searches, ten changed Settings writes, ten events, one forced restart, no replay. Both views worked with Basic, search disabled and provider None. Wiki disable blocked direct reads before and after reload and restart. Restoring the preferences restored all three views. |
| Fresh copy missing the addon | PASS, two writes and two events, one typed failure, zero native successes. Both previews and the return to Content worked before and after the failure. |
| Ordinary Settings and behavior smoke | PASS, seven Settings routes, reload and restart, sound preview, archive retention, restore, project registration isolation and interruption cleanup |
| Default development shell | PASS, 22 routes and one restart |
| Full repository gate | PASS, 3,122 tests in 269 files, Electron build, dispatch isolation and dependency verification. Ran `VITEST_MAX_WORKERS=2 bash ci/harness-gates.sh` with no skipped gates. |
| Protected inputs | PASS, checked the initial 1,235-file inventory, the native loader separately, whitespace including new files, `git diff --check` and absence of root `src-tauri`. |
| Ordinary restage | PASS, the staged shell no longer includes the fixture search addon. |

The broker required the supervised sidecar to observe outbound network denial before
bootstrap. Both packaged sessions verified that the source profile, repository and worktrees
were unchanged, that owned processes exited and that the launcher removed the fixtures.
The smoke evidence contains status values, counts and booleans only.

The verifier independently ran 340 tests in nine files and repeated the type checks.
Additional checks rejected 249 malformed fixture variants and 24 invalid or unauthorized
requests. Six calls that reached the Settings check made zero native search calls.
The independent run also passed all nine focused Rust tests and reproduced the comparison
and both smoke markers exactly. Across 85 observations of the main run and 33 of the
missing-addon run, the source, repository and worktrees had one stable digest per session.
Six process groups were observed. Zero sessions, owned processes or group members remained.

## Issues and deviations

- The first renderer pass refreshed the Content list while a different view was selected.
  Both authorization refresh tests failed. Refresh now reads only the active tab after
  checking the configuration.
- Automated review found that a denied read without a Settings event could expose old pages
  on return to Content. The regression failed for both tabs. Leaving Content now drops the
  page list immediately. Returning requests a fresh list, even if the denial is still pending.
  The packaged driver waits for that list to render.
- After the full gate, 13 targeted cases passed. These included
  `serves only ordered sample activity and isolates nested objects across reads` in
  `devShellKnowledge.test.ts`, the selected-view and cache regressions in
  `TasksPanel.test.tsx`, and all six lost-reply and lost-event variants in
  `SettingsPanel.test.tsx`. The lost acknowledgements were injected in renderer tests.
  The packaged crash occurred after acknowledged writes.
- A separate marker test and its Vitest registration make both marker schemas executable
  as unit tests. The synthetic operation body remains in the existing typed response and
  never appears in the rendered preview. Node and Rust each validate the shape, so fixture
  changes must keep both checks and the independent DOM expectations aligned.
- The advisory dependency audit reported 53 findings (30 moderate, 16 high, seven critical),
  matching Tauri 20. Dependencies were unchanged. Existing Tasks panel tests still emit
  React `act` warnings.

## Acceptance criteria

- [x] Only the granted live owner and active seed can read the ordered sample arrays.
- [x] The previews operate independently of search. No proposal controls, mutation event
      subscriptions or automatic navigation were enabled in this mode.
- [x] Revocation, tab changes, scope changes, late replies and Settings recovery were tested.
      Existing Electron decision behavior and the Tauri 20 Content journey pass.
- [x] The Rust comparison, both packaged cases, independent rerun and cleanup passed.
- [x] Blocking gates passed. The audit, route matrix, run instructions and report are current.
- [x] Frozen contracts, preload, renderer isolation, permissions, supervision, schema,
      page corpus and native search remain unchanged.
- [x] Named human security review of Tauri 21.

## Heightened-scrutiny paths touched

Review covers the typed IPC allowlist and live owner checks, the two fixture validators,
renderer revocation and preview-only behavior, staging inputs and packaged execution.
No live profile, credential flow, new filesystem operation on a user's workspace or
production packaging change is part of this phase.

## Human security review and closure

Sebastian Romero approved the Tauri 21 security boundary on December 16, 2026,
for disposable profiles only. The approval covers read-only History and proposal
previews using synthetic data. Live profiles and proposal decisions remain outside
the approved scope. **Tauri 21 is complete.**

To roll back, quit the fixture shell and run `npm run tauri:dev:stage`, then launch
`npm run tauri:dev` without the flag. There is no schema or data rollback.
**Production Tauri remains NO-GO.**
