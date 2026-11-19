# Implementation Report: Comprehensive OTEL usage analytics

## Plan

`plans/comprehensive-otel-usage-analytics-plan.md`

## Orchestration

**Mechanism:** bounded parallel subagents with explicit ownership, followed by primary-session
integration, evaluator remediation, independent code review, and independent verification.

| Agent / role | Scope | Outcome |
|---|---|---|
| coder — contract and catalog | Versioned analytics DTOs, evidence, coverage, and metric catalog | DONE |
| test-author — backend | Projection, lifecycle, health, migration, and IPC regressions | DONE |
| coder — runtime instrumentation | Turn, post-turn, safe-category, and process-health instrumentation | DONE |
| coder — analytics backend | Scope-exact V2 projections, formulas, cohorts, comparisons, and indexes | DONE |
| coder — IPC integration | Fixed typed V2 dashboard, panel, and scoped-trace capabilities | DONE |
| frontend designer / coder | Eight-view local analytics UI, workspace entry, comparisons, traces, and Data Trust | DONE |
| test-author — renderer | Evidence, missing-data, accessibility, stale-response, dimension, and clear behavior | DONE |
| code-review | Privacy, lifecycle, DB/migration, IPC, analytics honesty, and accessibility | PASS after remediation |
| verifier | All acceptance criteria, Definition of Done, and focused behavior demonstration | COMPLETE |

## Tasks Completed

| # | Task | Status | Result |
|---|---|---|---|
| 1 | Freeze a versioned metric, evidence, and coverage contract | DONE | Stable V2 catalog/DTOs distinguish measured facts, estimates, associations, partial evidence, and unavailable capabilities |
| 2 | Write independent projection and instrumentation tests first | DONE | Focused backend and renderer regressions cover formulas, scope, lifecycle, health, evidence, and accessibility |
| 3 | Expose every already-recorded fact through bounded V2 analytics | DONE | Authoritative usage, pricing, model, interaction, context, knowledge, worker, error, trend, and trace projections |
| 4 | Complete Harness-owned turn and post-turn instrumentation | DONE | Exact-once turn outcomes plus checkpoint, diff, checks, and knowledge spans at their real boundaries |
| 5 | Add automation, agent, skill, knowledge-loop, and data-trust analytics | DONE | Separate scheduled, meta, dispatch, worker, skill-reported, knowledge, cohort, and coverage semantics |
| 6 | Add only the indexes proven necessary for bounded analytics | DONE | Migration 0026 is additive, idempotent, index-only, and safe on partial historical schemas |
| 7 | Add non-recursive observability health accounting | DONE | Closed process-lifetime export, rejection, truncation, prune, retention, success, and drop measures |
| 8 | Expose fixed, scope-bound V2 IPC capabilities | DONE | Bounded dashboard, lazy panel, and ownership-checked scoped trace channels; renderer hardening preserved |
| 9 | Build a progressive, decision-focused analytics UI | DONE | Overview plus seven focused views, explicit scopes/ranges, dimension comparisons, retry, and global-only clear |
| 10 | Make charts, comparisons, and traces accessible and bounded | DONE | Text/table equivalents, sample denominators, keyboard trace detail, live states, and top-N bounds |
| 11 | Document and demonstrate the decision boundary | DONE | Privacy/future-portal boundary documented and focused integration demonstration added |

## Implementation Highlights

- Added a versioned metric catalog covering cost/tokens, reliability, interactions/context,
  knowledge/delegation, automation/agents, Data Trust, and traces.
- Preserved requested and resolved model separately and kept scheduled, meta, worker, skill, and
  provider concepts semantically distinct.
- Added exact bounded rollups for high-volume categories and honest partial/unavailable coverage for
  historical or provider-native gaps.
- Added actual previous-period comparisons, safe dimension comparisons, and non-causal matched versus
  unmatched cohorts with minimum sample thresholds.
- Added non-recursive process health and a real timestamp unit for last successful local export.
- Added workspace-header access while preserving global/project entry points and explicit global-only
  derived-data clearing.
- Kept this phase fully local: no MeterProvider, OTLP endpoint, network exporter, portal account,
  tenant routing, receiver, or provider-settings mutation was introduced.

## Validation Gate Results

| Gate | Result |
|---|---|
| format | PASS |
| lint | PASS |
| typecheck | PASS |
| tests | PASS — 197 files, 1,923 tests |
| build | PASS |
| dispatch isolation | PASS |
| dependency verification | PASS |
| dependency audit | ADVISORY — 42 existing repository findings; non-blocking and no unrelated breaking upgrades applied |
| focused final demonstration | PASS — 4 files, 25 tests |
| `git diff --check` | PASS |
| independent heightened-scrutiny review | PASS — no blocking or high-priority findings |
| independent verifier | COMPLETE — every acceptance criterion and Definition of Done item met |

The final `bash ci/harness-gates.sh` invocation completed successfully with exit code 0.

## Focused Behavior Demonstration

`src/main/observability/integration.test.ts` now demonstrates the sensitive end-to-end boundary:

1. Runs successful and provider-error turns through the real supervisor and local exporter.
2. Exercises the broader knowledge, compaction, delegation, skill, scheduled/meta, and post-turn
   families through the focused repository/lifecycle suites.
3. Reads the V2 workspace dashboard, Data Trust panel, and an ownership-checked scoped trace; renderer
   suites demonstrate view/range/dimension switching and stale-response protection.
4. Verifies measured and estimated labels, unavailable/missing behavior, and sibling-scope rejection.
5. Injects a failing sanitized future-export sink and proves the underlying turn still completes while
   Data Trust records a closed export-failure category.
6. Clears derived spans globally and proves authoritative turn, chat-event, billing/usage evidence
   remains while turn-span coverage becomes zero.

The demonstration also confirms that no network fetch occurs and private project/workspace names,
paths, and raw error content do not appear in analytics output.

## Acceptance Criteria

- [x] Versioned catalog with unit, source, denominator, scope, coverage, evidence, and export policy.
- [x] Requested/resolved models, meta origin, and watchdog outcomes remain distinct.
- [x] Existing cache, price/usage, interaction, context, knowledge, worker, safe-error, and trace facts are visible.
- [x] Exact high-volume rollups are bounded; capped historical evidence is labeled partial.
- [x] Four post-turn operation spans are real-boundary, parent-correlated, content-free, and fail-open.
- [x] Scheduled, meta, dispatch, worker, skill, and knowledge analytics retain distinct semantics.
- [x] Skill and agent evidence is never presented as proof of compliance or causation.
- [x] Cohorts expose samples, thresholds, coverage, and explicit non-causal language.
- [x] Data Trust exposes coverage plus non-recursive closed-category process health.
- [x] Eight lazy, bounded views provide retry and complete empty/error/partial states.
- [x] Charts have accessible text/table equivalents and trace detail is keyboard operable.
- [x] All/project/workspace aggregates and traces are exactly scoped and ownership checked.
- [x] Clear-local-data is flush-safe, explicitly global, and derived-data-only.
- [x] Unsupported provider-native, productivity, quality, and exact-attribution signals remain unavailable.
- [x] No network/tenant/receiver/provider-settings implementation was added for the local phase.
- [x] Migration 0026 is additive/idempotent/index-only with documented rollback and compatibility.
- [x] Focused privacy, lifecycle, repository, migration, IPC, renderer, accessibility, and integration tests pass.

## Issues / Deviations

- The first final gate attempt exposed unrelated timing-sensitive scheduled-task FIFO and Git watcher
  tests. Both passed in isolation, and the subsequent complete gate passed all 1,923 tests. No
  unrelated production behavior was changed.
- Migration 0026 initially assumed the latest complete schema. A historical partial-schema fixture
  caught this; the migration now probes tables/columns and safely skips unavailable indexes.
- The dependency audit remains advisory and reports existing findings whose blanket fixes include
  unrelated breaking upgrades.

## Heightened-scrutiny Review

- **Telemetry privacy:** every portable field is positively allowlisted; prompts, responses, paths,
  commands, URLs, identities, stable local IDs, provider IDs, and raw errors remain excluded.
- **Process lifecycle:** turn, worker, and post-turn spans close exactly once; export/health failures
  never delay or alter app execution.
- **Database/migration:** exact joins, bounded reads, deterministic formulas, additive indexes,
  partial-schema compatibility, and rollback behavior were reviewed and tested.
- **IPC/preload:** capabilities are fixed, typed, validated, scope-bound, ownership checked, and use
  the existing error boundary; sandbox/context isolation remain intact.
- **Analytics honesty/accessibility:** missing is not zero, estimates and associations are explicit,
  denominators are visible, causal claims are avoided, and non-color/keyboard/text equivalents exist.

## Ready for Review

All eleven tasks are complete, the final repository gate is green, the named heightened-scrutiny
review passed, and the independent verifier returned COMPLETE.
