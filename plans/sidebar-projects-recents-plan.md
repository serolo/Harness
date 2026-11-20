# Plan: Always-open Projects and Recents Sidebar

## Ticket / Feature

Redesign the left workspace list so every project stays open, the nested vertical guide is removed, and recently selected active workspaces are available in a Recents section.

## Affected Files

### Read before implementing

- `src/renderer/features/sidebar/Sidebar.tsx` (lines 13–88) — project-tree composition and the sidebar scroll region.
- `src/renderer/features/sidebar/ProjectGroup.tsx` (lines 17–174) — current accordion state, project actions, nested guide, and workspace rendering.
- `src/renderer/features/sidebar/WorkspaceItem.tsx` (lines 385–480) — canonical workspace-row selection and state presentation; do not duplicate its network queries in Recents.
- `src/renderer/stores/workspaces.ts` (lines 18–258) — existing local selection persistence and cross-project workspace cache.
- `src/renderer/features/sidebar/Sidebar.test.tsx` (lines 156–227) — accordion expectations that must become always-open expectations.
- `src/renderer/stores/workspaces.test.ts` (lines 43–140) — selection persistence and archive behavior.
- `src/renderer/features/sidebar/AGENTS.md` — nearest subsystem rules.

### Modify

- `src/renderer/features/sidebar/Sidebar.tsx` — render all project groups without expansion inputs and add an accessible, collapsible Recents section below Projects.
- `src/renderer/features/sidebar/ProjectGroup.tsx` — remove accordion state/chevron semantics, render workspaces unconditionally, and remove the left vertical guide while preserving indentation and project actions.
- `src/renderer/stores/workspaces.ts` — maintain a bounded, deduplicated, renderer-local MRU list of workspace IDs and keep it safe across archive/remove operations.
- `src/renderer/features/sidebar/Sidebar.test.tsx` — replace accordion assertions and cover Recents rendering, selection, deduplication, persistence, and archived filtering.
- `src/renderer/stores/workspaces.test.ts` — cover bounded MRU persistence and cleanup.
- `src/renderer/features/sidebar/AGENTS.md` — document always-open projects and renderer-local Recents behavior.

### Create

- `src/renderer/features/sidebar/RecentWorkspaceItem.tsx` — lightweight recent shortcut that reuses selection/highlight/status semantics without mounting duplicate PR/Jira requests or destructive controls.

## Ordered Tasks

### Task 1 — Define failing sidebar and store tests

- What: Replace the accordion expectations with simultaneous visibility for all projects and add tests for recent selection order, uniqueness, persistence, selection, collapse, and archive/remove filtering.
- Pattern: `src/renderer/features/sidebar/Sidebar.test.tsx:156` and `src/renderer/stores/workspaces.test.ts:43` — extend existing integration and store tests.
- Gotcha: Reset both last-workspace and recent-history localStorage between tests so state cannot leak.
- Validate: `node scripts/vitest-electron.mjs run src/renderer/features/sidebar/Sidebar.test.tsx src/renderer/stores/workspaces.test.ts`

### Task 2 — Persist bounded recent workspace selection

- What: Add `recentWorkspaceIds` to the renderer store, seed it from localStorage, move selected active IDs to the front, cap at 10, and remove archived/deleted IDs without affecting navigation when storage fails.
- Pattern: `src/renderer/stores/workspaces.ts:18` — mirror the existing guarded last-selection persistence.
- Gotcha: Project workspace queries arrive independently; do not prune IDs merely because another project has not loaded yet.
- Validate: `node scripts/vitest-electron.mjs run src/renderer/stores/workspaces.test.ts`

### Task 3 — Make project groups permanently open

- What: Remove `expanded`/`defaultExpanded`, the chevron, accordion effects and `aria-expanded`; keep the project header, count, new/remove actions, loading/empty states, workspace ordering, and indentation.
- Pattern: `src/renderer/features/sidebar/ProjectGroup.tsx:98` — preserve the current action row while making the folder label non-collapsible.
- Gotcha: Remove only the nested `border-l`; retain the pane resize divider and selected-row styling.
- Validate: `node scripts/vitest-electron.mjs run src/renderer/features/sidebar/Sidebar.test.tsx`

### Task 4 — Add Recents shortcuts

- What: Render a default-open collapsible Recents section after all Projects. Resolve at most 10 MRU IDs to non-archived loaded workspaces, show a clear empty state, and select the same workspace/project when clicked.
- Pattern: `src/renderer/features/sidebar/WorkspaceItem.tsx:385` — mirror selected highlight, readable label, pin and status presentation without duplicate remote queries/actions.
- Gotcha: A workspace intentionally appears in both its project and Recents; Recents is a shortcut, not a second source of truth.
- Validate: `node scripts/vitest-electron.mjs run src/renderer/features/sidebar/Sidebar.test.tsx src/renderer/features/sidebar/WorkspaceItem.test.tsx`

### Task 5 — Document and validate the finished behavior

- What: Update the nearest AGENTS rule, format the touched files, run focused tests, then the repository gate.
- Pattern: `src/renderer/features/sidebar/AGENTS.md` — record the durable UI contract.
- Validate: `bash ci/harness-gates.sh format lint typecheck && bash ci/harness-gates.sh`

## Execution Strategy

- **Task shape:** Standard renderer feature spanning one bounded UI/store topology; medium complexity and low security risk.
- **Pattern:** prompt-chaining + evaluator-optimizer.
- **Agents:** test-author → coder → frontend-designer + code-review → verifier.
- **Orchestration:** sequential implementation with independent review and verification.
- **Parallel decomposition + file-ownership:** Tests and implementation touch the same sidebar/store files, so author them sequentially; design and code reviews can run in parallel after implementation without edits.
- **Rationale:** MRU persistence and navigation semantics warrant independent tests and review, but no process-boundary or database work is involved.

## Execution Bounds

- **Work budget:** 30 minutes / 40 tool calls.
- **Progress watchdog:** stop after 10 minutes without a verified finding.
- **Blocked-stop condition:** stop after two failed attempts at the same required dependency and record the blocker instead of waiting indefinitely.

## Validation Gate

Run after all tasks from the repository root:

```sh
bash ci/harness-gates.sh format lint typecheck
bash ci/harness-gates.sh
```

## Acceptance Criteria

- [ ] Every registered project and each active workspace list are visible simultaneously without expansion.
- [ ] Selecting a workspace never hides another project.
- [ ] The nested left vertical guide is absent; the pane divider and selected-state styling remain.
- [ ] Recents is shown below Projects, defaults open, and can be collapsed accessibly.
- [ ] Recents contains up to 10 unique active workspaces ordered by most recent selection.
- [ ] Recent history survives remount/relaunch through guarded renderer-local persistence.
- [ ] Selecting a recent shortcut focuses the same workspace and project.
- [ ] Archived, removed, missing, and stale workspace IDs are not rendered in Recents.
- [ ] Existing project/workspace actions, ordering, status, selection, Jira, and PR behavior remain functional.
- [ ] No IPC, shared contract, database schema, or renderer hardening change is introduced.
- [ ] All Validation Gate blocking gates pass and independent verification succeeds.
