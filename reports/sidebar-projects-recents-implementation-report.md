# Implementation Report: Always-open Projects and Recents Sidebar

## Plan

`plans/sidebar-projects-recents-plan.md`

## Orchestration

**Mechanism:** sequential subagents (the experimental team flag was enabled, but no TeamCreate tool was available)

| Agent / role | Task(s) | Outcome |
|---|---|---|
| spec-writer | Definition of ready and acceptance criteria | DONE |
| explorer | Sidebar/store architecture and risk analysis | DONE |
| test-author | Failing regression tests for hierarchy and MRU history | DONE |
| coder | Renderer store, project list, Recents UI, documentation | DONE |
| frontend-designer | Design-system and accessibility review | PASS after fixes |
| code-review | Correctness, persistence, loading, and regression review | PASS after fixes |
| verifier | Independent acceptance-criteria and gate verification | PASS |

## Tasks Completed

| # | Task | Status | Notes |
|---|---|---|---|
| 1 | Define failing sidebar and store tests | DONE | 13 expected failures demonstrated before implementation. |
| 2 | Persist bounded recent workspace selection | DONE | Renderer-local, unique, newest-first, maximum 10. |
| 3 | Make project groups permanently open | DONE | Accordion state and tree guide removed; project actions retained. |
| 4 | Add Recents shortcuts | DONE | Accessible disclosure with lightweight status rows and no duplicate remote queries. |
| 5 | Document and validate behavior | DONE | Nearest AGENTS rule updated; focused and full gates pass. |

## Files Changed

- **Created:** `src/renderer/features/sidebar/RecentWorkspaceItem.tsx`
- **Created:** `plans/sidebar-projects-recents-plan.md`
- **Created:** `reports/sidebar-projects-recents-implementation-report.md`
- **Modified:** `src/renderer/features/sidebar/Sidebar.tsx`
- **Modified:** `src/renderer/features/sidebar/ProjectGroup.tsx`
- **Modified:** `src/renderer/features/sidebar/Sidebar.test.tsx`
- **Modified:** `src/renderer/features/sidebar/AGENTS.md`
- **Modified:** `src/renderer/stores/workspaces.ts`
- **Modified:** `src/renderer/stores/workspaces.test.ts`

## Validation Gate Results

| Gate | Result |
|---|---|
| format | PASS |
| lint | PASS |
| typecheck | PASS |
| focused tests | PASS (67/67) |
| full tests | PASS (2,146/2,146 across 214 files) |
| production build | PASS |
| code review | PASS |
| frontend design review | PASS |
| independent verification | PASS |

## Acceptance Criteria

- [x] Every registered project and each active workspace list are visible simultaneously without expansion.
- [x] Selecting a workspace never hides another project.
- [x] The nested left vertical guide is absent; the pane divider and selected-state styling remain.
- [x] Recents is shown below Projects, defaults open, and can be collapsed accessibly.
- [x] Recents contains up to 10 unique active workspaces ordered by most recent selection.
- [x] Recent history survives remount/relaunch through guarded renderer-local persistence.
- [x] Selecting a recent shortcut focuses the same workspace and project.
- [x] Archived, removed, missing, and stale workspace IDs are not rendered in Recents.
- [x] Existing project/workspace actions, ordering, status, selection, Jira, and PR behavior remain functional.
- [x] No IPC, shared contract, database schema, or renderer hardening change was introduced.

## Issues / Deviations

- The test author used structural assertions rather than screenshot comparison for the removed guide line.
- Existing React `act(...)` warnings remain in legacy tests; they predate this change and do not fail the gate.
- The repository's existing dependency audit findings remain advisory and non-blocking.

## Heightened-scrutiny paths touched

None. The change is confined to renderer UI and renderer-local state.

## Ready for Review

All implementation tasks, blocking gates, reviews, and independent completion verification are complete.
