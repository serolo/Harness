# Implementation Report: Local AI Usage Coach

## Plan

`plans/local-ai-usage-coach-plan.md`

## Outcome

Harness now turns its local OTEL usage history into conservative, deterministic coaching for model
experiments and feature discovery. Recommendation loading is local, bounded, exact-scope, and makes
no model or network call. Optional AI explanation remains an explicit, fail-closed capability and is
unavailable until a provider can prove native no-tools/no-read isolation.

## Orchestration

The implementation used the plan's parallel-subagent fallback because the requested agent-team API
was not available in this environment. File ownership was split before integration, followed by an
independent review, verifier rejection, targeted remediation, a complete gate rerun, and fresh
verification.

| Agent / role | Ownership | Outcome |
|---|---|---|
| coder — shared foundations | Coach contract, model catalog, pricing, evidence, and deterministic rules | DONE |
| test-author — foundations | Rule, evidence, pricing, and contract coverage | DONE |
| coder — persistence/service/IPC | Migration 0027, repository, service assembly, and narrowed IPC | DONE |
| coder — ephemeral analysis | Fail-closed, non-recursive provider-analysis boundary | DONE |
| frontend designer | Recommendations UI, dispositions, composer trial, and navigation | DONE |
| test-author — integration | Scope/privacy fixture and renderer action regressions | DONE |
| code-review | Security, privacy, DB, IPC, process, renderer, and test review | PASS after remediation |
| verifier — initial | Challenged all acceptance criteria | INCOMPLETE; found four completeness gaps |
| remediation — persistence | Durable evidence/pricing and failed-attempt accounting | DONE |
| remediation — UI/state | Restorable dispositions, card context, and explicit stale state | DONE |
| remediation — golden flow | Explain isolation and real Try once proof | DONE |
| verifier — final | Re-ran failed criteria and Definition of Done | COMPLETE |

## Tasks Completed

| # | Task | Status | Result |
|---|---|---|---|
| 1 | Freeze the coach contract and rule matrix | DONE | Versioned, process-neutral, append-only DTOs and four narrowed typed IPC commands |
| 2 | Centralize compatible models and pricing replay | DONE | Shared curated metadata and canonical counterfactual billing with pricing-version identity |
| 3 | Add migration 0027 and bounded local state | DONE | Exact-scope preferences, sanitized explanation/accounting rows, caps, TTL, pruning, and partial-schema repair |
| 4 | Build an exact-scope evidence projection | DONE | Bounded numeric/closed aggregates with capped reads and honest partial/missing coverage |
| 5 | Implement deterministic recommendations | DONE | Six closed rules, conservative gates, deduplication, five-card cap, and 128-bit SHA-256-derived fingerprints |
| 6 | Add non-recursive ephemeral analysis | DONE | Private temp directory, bounded input/output, cancellation/timeout, event rejection, and fail-closed provider support |
| 7 | Orchestrate rules, dispositions, explanations, and invalidation | DONE | Revalidation, persistent restore state, bounded cache/accounting, counters, and clear-generation invalidation |
| 8 | Expose narrowed exact-scope IPC | DONE | Main recomputes all evidence and validates scope, range, fingerprint, closed actions, and current targets |
| 9 | Add Recommendations analytics visualization | DONE | Active and saved cards, evidence/coverage, optional explanation, retry/failure/stale states, and accessible actions |
| 10 | Route exact-workspace actions and one-turn trials | DONE | Captured-workspace navigation and exact-context, one-shot model selection without sending or saving defaults |
| 11 | Document privacy and future portability | DONE | Allowlist, lifecycle, clear, local-only scope, non-recursion, and future consent/auth boundary documented |
| 12 | Prove complete behavior | DONE | Golden fixture covers recommendations, persistence, privacy bait, Explain success/failure, non-recursion, and Try once |

## Implementation Highlights

- Deterministic recommendations cover a lower-cost same-provider experiment, Project Knowledge,
  delegation, context pressure, Skills discovery, and Data Trust remediation.
- Model advice compares only like provider/model/mode/effort/origin cohorts, requires sufficient
  samples and coverage, rejects elevated reliability evidence, and checks target context capacity.
- Savings replay each authoritative usage record through the canonical pricing catalog and are
  labeled estimated list-price counterfactuals; missing or unpriced evidence remains unavailable.
- Fingerprints include exact scope, material evidence buckets, rule identity, and pricing version,
  then use a 128-bit SHA-256 prefix for durable collision-resistant local identity.
- Dismissed and snoozed recommendations remain non-active but visible under “Saved for later,” with
  exact-fingerprint Restore that main revalidates before changing state.
- Explanation input is a positive-allowlist numeric envelope. Output is schema-validated, bounded,
  sanitized, visually separated from deterministic facts, and cannot change eligibility or actions.
- No provider is enabled for Explain by default because current CLI contracts do not prove a complete
  no-tools/no-workspace-read mode. Deterministic coaching remains fully functional.
- Future portable aggregates exclude local scope IDs, model IDs, action targets, and generated copy,
  then pass through a second positive-allowlist sanitizer. Nothing is exported in this phase.

## Validation

| Gate | Result |
|---|---|
| format | PASS |
| lint | PASS |
| typecheck | PASS |
| tests | PASS — 208 files, 1,988 tests |
| production build | PASS |
| dispatch isolation | PASS |
| dependency verification | PASS |
| dependency audit | ADVISORY — 42 existing findings; non-blocking, with no unrelated breaking upgrades applied |
| final focused verifier suite | PASS — 8 files, 166 tests |
| `git diff --check` | PASS |
| independent code review | PASS — no blocking or high-priority findings after remediation |
| independent verifier | COMPLETE |

The final `bash ci/harness-gates.sh` invocation completed with exit code 0.

## Golden-flow Evidence

- `src/main/usage-coach/integration.test.ts` constructs sufficient exact-workspace priced evidence,
  emits a cheaper-model experiment plus feature advice, rejects sibling-scope private bait, persists
  snooze across repository/service recreation, and preserves preferences/authoritative facts on clear.
- The same integration fixture exercises optional explanation success and failure, proves the runner
  receives only sanitized exact-scope data, and verifies unchanged ordinary turn, priced-turn, event,
  span, and checkpoint counts across both paths.
- `src/renderer/features/chat/ChatPanel.test.tsx` drives the real pending-trial seam and proves Try
  once applies only to the captured workspace/context, consumes once, keeps the draft unsent, emits no
  `turn:start`, and leaves saved model preferences byte-for-byte unchanged.
- Renderer suites cover loading, empty, partial/unavailable, active, snoozed, dismissed, explaining,
  failed, retry, restore, and explicitly announced stale-response behavior.

## Acceptance Criteria

- [x] Recommendation loading is deterministic, local, bounded, exact-scope, and model/network free.
- [x] Minimum sample and coverage gates prevent unsupported prescriptive advice.
- [x] Cards expose versioned rule, scope/range, fingerprint, confidence, samples, coverage, evidence,
  limitations, estimated impact when valid, and closed actions.
- [x] Missing and unpriced data never becomes zero; savings is a labeled list-price counterfactual.
- [x] Cheaper-model candidates are runnable, same-provider, cohort-compatible, capacity-safe, and
  reliability/coverage qualified.
- [x] Feature and Data Trust rules use only allowlisted closed aggregates and non-causal language.
- [x] Scheduling and custom-agent personalization remain deferred without a content-free suitability signal.
- [x] Exact global/project/workspace ownership prevents sibling evidence, state, explanation, or target leakage.
- [x] Dismiss and 30-day snooze persist by exact material fingerprint and can be safely restored.
- [x] Try once is exact-context, one-shot, empty-draft-only, and changes neither defaults nor turn state.
- [x] Feature actions navigate to the captured workspace without creating or configuring data.
- [x] Explain is explicit, sanitized, bounded, non-recursive, failure-isolated, and unable to alter facts/actions.
- [x] Clear invalidates derived advice, cached explanations, and late responses while preserving
  authoritative facts and preferences.
- [x] Persisted state/accounting is content-free, bounded, pruned, additively migrated, and repair-tested.
- [x] Portable output is identity-free, second-sanitized, and not exported in this phase.
- [x] Focused privacy, pricing, rule, migration, repository, IPC, process, renderer, accessibility,
  action, stale-response, and golden-flow tests pass.

## Heightened-scrutiny Review

- **IPC/preload:** fixed typed channels use the existing error boundary; requests are rebuilt from
  allowlisted fields, exact ownership is checked, and renderer sandbox/context isolation are unchanged.
- **Database/migration:** migration 0027 is additive and idempotent, repairs earlier partial v27
  tables with column probes, and may be rolled back by dropping only the two coach tables.
- **Process execution:** ephemeral analysis uses argv arrays with no shell, a private empty temp
  directory, caps/timeouts/cancellation, event rejection, tree termination, and cleanup after actual exit.
- **Privacy/non-recursion:** prompts, responses, commands, paths, URLs, branches, identities, provider
  sessions, tokens, and raw errors are excluded from DTOs, persistence, runner input, and portable output.
- **Scope/action safety:** mutations re-evaluate current deterministic evidence, restore validates the
  suppressed fingerprint, and renderer actions retain their captured workspace/context.

## Issues and Deviations

- Initial independent verification correctly rejected the implementation because dispositions were
  invisible, planned evidence/pricing and failed-attempt persistence was incomplete, cards lacked
  explicit period/rule/stale presentation, and Task 12 did not yet prove the complete golden flow.
  Each gap was implemented and the verifier returned COMPLETE on the integrated result.
- An earlier complete-gate attempt encountered the repository's timing-sensitive scheduled-task FIFO
  test; it passed immediately in isolation. The final complete gate passed all 1,988 tests.
- Real optional explanation remains unavailable until a provider proves no-tools/no-read isolation.
  This follows the plan's blocked-stop condition and does not reduce deterministic coach behavior.
- Personalized scheduling and custom-agent recommendations remain intentionally deferred because the
  current content-free instrumentation cannot establish semantic repetition or task suitability.
- Existing dependency advisories remain outside this feature's scope; automatic fixes would include
  unrelated breaking upgrades.

## Ready for Review

All twelve tasks are implemented, the full repository gate is green, the named heightened-scrutiny
review passed, and the independent verifier returned COMPLETE after explicitly rechecking every
previously failed criterion.
