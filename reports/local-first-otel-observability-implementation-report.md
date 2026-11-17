# Implementation Report: Local-first OpenTelemetry observability

## Plan

`plans/local-first-otel-observability-plan.md`

## Orchestration

**Mechanism:** parallel subagents. The experimental agent-team flag was enabled, but a team-creation
capability was not available, so execution used the plan's parallel-subagent fallback with explicit
file ownership and a primary-session integration pass.

| Agent / role | Task(s) | Outcome |
|---|---|---|
| coder — observability/storage | 1–3 | DONE |
| test-author — foundation | 1–3 | DONE |
| primary integration — lifecycle | 4–5 | DONE; the assigned lifecycle agents reached their account limit, so the primary session completed and tested this scope |
| coder — analytics/IPC/UI | 6–8 | DONE |
| primary integration — documentation and cross-cutting behavior | 9 | DONE |
| code-review — privacy, process, DB, and IPC | All | PASS after two optimization rounds and a clean final replacement review |
| verifier | All acceptance criteria and Definition of Done | COMPLETE |

## Tasks Completed

| # | Task | Status | Notes |
|---|---|---|---|
| 1 | Freeze the signal catalog and install the minimal manual trace SDK | DONE | Exact dependency pins, centralized span/resource/attribute catalog, and positive privacy allowlists |
| 2 | Add normalized, bounded span storage and retention | DONE | Migration 0023, transactional writes, continuous 90-day/50,000-row pruning, clear operation, and rollback note |
| 3 | Build the local provider/exporter lifecycle with a future fan-out seam | DONE | Local SQLite exporter, fail-open lifecycle, flush/shutdown ordering, and a sanitized sink interface with no network implementation |
| 4 | Instrument the provider-neutral turn lifecycle exactly once | DONE | Durable turn correlation, safe counters/events, authoritative terminal data, and all cleanup paths |
| 5 | Link delegated workers and selected post-turn work | DONE | Linked content-free worker spans; unused post-turn spans were deliberately deferred as permitted by the plan |
| 6 | Project spans and existing facts into useful local analytics | DONE | Authoritative outcomes/usage/workers, coverage-aware rates, UTC trends, percentiles, breakdowns, and safe trace detail |
| 7 | Expose a narrow read/clear IPC surface | DONE | Three fixed typed commands with bounded input validation and no raw JSON/query authority |
| 8 | Turn the Usage panel into a local Analytics experience | DONE | Overview, reliability, performance, trends, efficiency, interaction, knowledge, delegation, coverage, safe waterfall, and all required states |
| 9 | Document privacy, coverage, rollback, and the enterprise export boundary | DONE | Local/remote separation, exclusions, retention, clearing, fail-open behavior, rollback, and future portal requirements |

## Files Changed

- **Created:** `src/main/observability/AGENTS.md`, `catalog.ts`, `policy.ts`,
  `sqliteSpanExporter.ts`, `turnInstrumentation.ts`, `index.ts`, and focused/integration tests.
- **Created:** `src/main/db/migrations/0023_observability_spans.ts` and its migration test.
- **Created:** `src/main/db/repos/observability.ts` and its repository test.
- **Created:** `src/shared/observability.ts` and `src/main/ipc/register.observability.test.ts`.
- **Modified:** `package.json` and `package-lock.json` for the four exact-pinned manual OTEL packages.
- **Modified:** DB schema/migration registration and schema-version assertions.
- **Modified:** app service assembly/shutdown, `AppContext`, harness supervisor, delegation broker,
  typed IPC registration, shared IPC maps, Usage/Analytics UI, and their tests.
- **Modified:** observability-adjacent subsystem agreements and `docs/privacy.md`.

## Validation Gate Results

| Gate | Result |
|---|---|
| format | PASS |
| lint | PASS |
| typecheck | PASS |
| tests | PASS — 183 files, 1,784 tests; `src/main/observability/integration.test.ts` exercises successful/failed turns, privacy, aggregation, clearing, and preserved history |
| build | PASS |
| dispatch isolation | PASS |
| dependency verification | PASS; Node 22.12 emitted the existing `eslint-visitor-keys` engine warning |
| dependency audit | ADVISORY — reported 42 repository dependency findings; this gate is non-blocking and no unrelated/breaking upgrades were applied |
| `git diff --check` | PASS |
| independent code review | PASS — no remaining blocking or high-severity findings |
| independent verifier | COMPLETE — all acceptance criteria and Definition of Done met |

The final `bash ci/harness-gates.sh` invocation completed successfully with exit code 0.

## Acceptance Criteria

- [x] Real manual OTEL spans are created at the provider-neutral `HarnessSupervisor` lifecycle.
- [x] The catalog includes low-cardinality, content-free turn and linked worker spans.
- [x] Positive allowlists exclude prompts, responses, chat, files/paths, commands, tool payloads,
  queries, raw errors, credentials, identities, sessions, and stable local IDs from portable data.
- [x] Local persistence is independent of PostHog/Sentry consent and performs no network request.
- [x] Turn and worker spans end idempotently across success, failure, interruption, watchdog,
  startup/status/stream failure, cancellation, and application quit.
- [x] Writes are transactional and continuously bounded to 90 days and 50,000 rows; clearing removes
  only derived observability data.
- [x] Migration 0023 is additive/idempotent, indexed, constrained, temp-DB tested, and documented for rollback.
- [x] Analytics visualizes coverage, outcomes, latency/first output, usage/cache, compaction,
  interaction, knowledge, delegation, trends, breakdowns, and a safe bounded waterfall.
- [x] Existing turn/billing and worker tables remain authoritative; missing instrumentation is shown
  as coverage and excluded from instrumentation-dependent denominators.
- [x] IPC exposes only fixed, validated, bounded summary/detail/clear requests and typed DTOs.
- [x] OTEL names and the semantic-convention version are centralized and exact-pinned.
- [x] No endpoint, network exporter, tenant/account model, provider settings mutation, receiver, or
  automatic instrumentation was added; the future sanitized fan-out and separate enterprise policy
  boundary are documented and interface-tested.
- [x] Focused privacy, lifecycle, exporter, repository, migration, IPC, UI, and integration tests pass.

## Issues / Deviations

- Named post-turn checkpoint/diff/check/knowledge spans were deferred because the current local UI
  does not display a bounded duration/outcome for them. This follows Task 5's explicit deferral rule
  and avoids collecting unused data.
- The assigned lifecycle coder/test-author agents reached their usage limit. The primary session
  completed that scope, and independent code-review and verifier agents subsequently passed it.
- The advisory dependency audit reports existing repository vulnerabilities, including fixes that
  require unrelated breaking upgrades. They were not changed as part of this feature.

## Heightened-scrutiny paths touched

- **Telemetry privacy:** per-span/event positive allowlists and a second sanitized fan-out boundary;
  adversarial tests prove content and local IDs cannot reach portable data.
- **Process lifecycle:** exact-once turn/worker termination across all terminal and shutdown paths;
  exporter failures remain fail-open and never alter execution or authorization.
- **Database/migration:** additive migration 0023, closed error types, indexes, bounded transactional
  writes, continuous pruning, derived-data-only clearing, and documented rollback.
- **IPC/preload:** fixed typed capabilities with bounded validation and encoded errors; the generic
  bridge remains unchanged and renderer hardening is intact.

## Ready for Review

All tasks are done, all blocking gates are green, the final heightened-scrutiny code review passed,
and the independent verifier returned COMPLETE.
