# Plan: Project-configurable Gemini/Kimi worker routing

## Ticket / Feature
Add Spotify-style I/O shunting for manual Claude Code and Codex chats through local Gemini/Kimi workers, with project settings, safe one-file writes, evidence, and a savings dashboard.

## Affected Files

### Read before implementing
- `src/main/harness/turnPreparation.ts` and `src/main/harness/claude-code.ts` — provider-neutral turn enrichment and Claude per-turn settings/MCP construction.
- `src/main/meta-harness/{control-broker,mcp-stdio}.ts` — private authenticated main-process broker pattern.
- `src/main/settings/schema.ts`, `src/shared/settings.ts`, and `src/renderer/features/settings/SettingsPanel.tsx` — layered settings contract and project UI.
- `src/main/db/migrations/index.ts`, `src/main/db/schema.ts`, and `src/renderer/features/usage/UsagePanel.tsx` — additive schema and monthly usage presentation.

### Modify / create
- Append shared delegation settings, evidence, event, and IPC contracts without changing existing entries.
- Add `src/main/delegation/**`, a packaged worker MCP entry, hook runner, provider adapters, invocation repository, and migration 0021.
- Extend manual turn preparation, Claude/Codex integration, AppContext/bootstrap, IPC, Settings, chat transcript, and Usage UI.

## Ordered Tasks

### Task 1 — Contracts, settings, and persistence
- What: append delegation DTOs/settings/events/commands; add schema defaults and migration/repository.
- Gotcha: `src/shared/**` is append-only; settings writes preserve layer provenance; migration rollback loses metrics only.
- Validate: `node scripts/vitest-electron.mjs run src/main/settings/index.test.ts src/main/db/migrations/0021_worker_delegation.test.ts`

### Task 2 — Main worker service and transports
- What: implement bounded path validation, Gemini headless JSON/stdin, Kimi ACP resource transport, atomic one-file writer, cancellation, and sanitized evidence.
- Gotcha: argument arrays and `shell:false`; no worker gets repository filesystem/shell authority; no source/output content in logs or SQLite.
- Validate: `node scripts/vitest-electron.mjs run src/main/delegation`

### Task 3 — Run-scoped MCP, automatic routing, and fallback
- What: add authenticated transport-only MCP proxy, turn preparation, Claude hooks, Codex advisory instruction, degraded-state fallback, supervisor cleanup, and packaged entry points.
- Gotcha: manual Claude/Codex only; plan mode omits code-write; renderer cannot reach broker authority; cleanup every terminal/start-failure path.
- Validate: `node scripts/vitest-electron.mjs run src/main/harness/turnPreparation.test.ts src/main/harness/claude-code.test.ts src/main/harness/codex.test.ts`

### Task 4 — Renderer settings, evidence, and dashboard
- What: add project-scoped toggles/provider/model/threshold controls, transcript evidence cards, and project/month delegation aggregates in Usage.
- Gotcha: show Claude enforcement vs Codex advisory honestly; label savings as estimates; never render private paths or content.
- Validate: `node scripts/vitest-electron.mjs run src/renderer/features/settings/SettingsPanel.test.tsx src/renderer/features/chat src/renderer/features/usage/UsagePanel.test.tsx`

### Task 5 — Independent coverage, documentation, and integration
- What: add provider/security/writer/hook/integration/aggregation tests, benchmark fixtures, and nearest `AGENTS.md` behavior notes; reconcile existing dirty changes.
- Validate: `bash ci/harness-gates.sh format lint typecheck`

## Execution Strategy
- **Task shape:** cross-cutting, multiple dependent modules, heightened scrutiny for process execution, workspace filesystem, settings, IPC, and DB migration.
- **Pattern:** prompt-chaining plus evaluator-optimizer.
- **Agents:** coder (shared/main production) → frontend-designer (renderer production) + test-author (independent tests) → code-review + verifier.
- **Orchestration:** sequential backend foundation, then parallel renderer/tests with non-overlapping ownership; review and verification after integration.
- **File ownership:** coder owns `src/shared/**`, `src/main/**`, build config, migration, and backend documentation; frontend-designer owns renderer production files only; test-author owns new/extended test files only and never production files.
- **Rationale:** shared contracts and backend services are prerequisites for UI/tests, while independent test authorship and mandatory review are required by the repository workflow.

## Execution Bounds
- Work in dependency order and preserve all pre-existing dirty-tree changes.
- Stop after two failed attempts at the same external dependency; local fake providers must keep validation deterministic.
- Do not install/authenticate Gemini or Kimi automatically.
- Approved v1 safety adjustment (2026-11-05): `code_write` creates new validated targets only and
  rejects every existing target. Portable Node does not expose an atomic compare-and-swap rename,
  so existing-file replacement is deferred rather than accepting a concurrent-write overwrite race.
- Approved v1 filesystem threat model (2026-11-05): protect against accidental/conventional
  concurrency, workspace-controlled paths, symlinks, and existing-target replacement. A malicious
  process already running as the same OS user and deliberately racing Harness's random temporary
  pathname is out of scope; such a process already has the user's repository authority. Windows
  `code_write` remains unavailable and fails before reference access or provider egress until its
  publication boundary has equivalent platform evidence.

## Validation Gate

```sh
bash ci/harness-gates.sh format lint typecheck
bash ci/harness-gates.sh
```

## Acceptance Criteria
- [x] Both delegation roles default off and cause no worker/MCP/hook/content-egress activity.
- [x] Either Gemini or Kimi can back either role with an optional model override.
- [x] Claude enforces large-read routing; Codex receives advisory MCP routing; fallback is visible and restores direct operation.
- [x] Bulk source bodies never enter coordinator context; code-write atomically changes exactly one validated target and returns metadata only within the approved v1 filesystem threat model.
- [x] Per-call evidence and project/month token-latency aggregates are persisted/rendered without source or generated content.
- [x] Migration is additive with a documented metrics-only rollback.
- [ ] Full gate passes and heightened-scrutiny code receives named code review plus independent verification.
