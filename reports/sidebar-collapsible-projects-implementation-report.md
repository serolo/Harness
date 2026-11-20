# Sidebar Projects and Workspace Rows — Implementation Report

## Outcome

The sidebar now provides independently collapsible, default-open project folders with plain
open/closed folder icons. Collapsing a project hides its workspace rows without unmounting their
live observers, so reopening does not cause redundant GitHub lookups.

The Projects heading, add-project controls, project groups, and Recents now share one compact,
edge-aligned scroll region. Workspace and Recent selection use a smaller neutral treatment.
Lifecycle text was replaced by minimal indicators: idle is quiet, working uses a neutral spinner,
and Ready uses a blue dot.

Active workspace rows no longer expose Archive inline. A hover/focus More button opens the existing
workspace menu, while right-click remains supported and Archive stays in the menu. The menu now
supports wrapped Arrow Up/Down and Home/End navigation at both the root and status-submenu levels,
moves focus into the menu when opened from More, and restores focus after closing or running an
action. Archived workspaces retain their inline Restore action.

## Files changed

- `src/renderer/features/sidebar/ProjectGroup.tsx`
- `src/renderer/features/sidebar/Sidebar.tsx`
- `src/renderer/features/sidebar/WorkspaceItem.tsx`
- `src/renderer/features/sidebar/RecentWorkspaceItem.tsx`
- `src/renderer/features/sidebar/StatusBadge.tsx`
- `src/renderer/features/sidebar/WorkspaceContextMenu.tsx`
- `src/renderer/features/sidebar/Sidebar.test.tsx`
- `src/renderer/features/sidebar/WorkspaceItem.test.tsx`
- `src/renderer/features/sidebar/AGENTS.md`
- `src/renderer/index.css`
- `plans/sidebar-collapsible-projects-plan.md`

## Validation

- Focused Sidebar and WorkspaceItem suites: 64 passed.
- Full repository gate passed: 214 test files and 2,156 tests, plus the production Electron build.
- Formatting, ESLint, TypeScript, dependency verification, and dispatch isolation passed.
- `git diff --check` passed.
- Dependency audit remains advisory and reported the repository's existing findings.

## Review

- Frontend design and accessibility review: passed with no actionable findings.
- Code review: lifecycle, scroll ownership, menu behavior, and nested keyboard navigation passed
  after regression fixes.
- Independent completion verification: passed against every acceptance criterion.
- No shared IPC contracts, database schema, preload bridge, or heightened-scrutiny security paths
  changed.
