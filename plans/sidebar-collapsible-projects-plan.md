# Plan: Collapsible Project Folders and Compact Sidebar Scrollbar

## Ticket / Feature

Refine the left sidebar so project folders independently open and close, the project icon is a plain folder, the entire Projects section scrolls with Recents, workspace rows are compact, lifecycle state uses minimal indicators, and hover exposes the existing workspace menu through a dots button.

## Affected Files

### Read before implementing

- `src/renderer/features/sidebar/ProjectGroup.tsx` (lines 1–149) — current static project header and unconditional workspace list.
- `src/renderer/features/sidebar/Sidebar.tsx` (lines 54–138) — nav padding and the project/Recents scroll container.
- `src/renderer/index.css` (lines 34–81) — existing scoped compact scrollbar patterns.
- `src/renderer/features/sidebar/Sidebar.test.tsx` (lines 160–307) — project hierarchy, Recents, and selection coverage.
- `src/renderer/features/sidebar/WorkspaceItem.tsx` — selected-row treatment, status presentation, inline archive action, and context-menu opening.
- `src/renderer/features/sidebar/WorkspaceItem.test.tsx` — workspace status, archive, and context-menu interaction coverage.
- `src/renderer/features/sidebar/AGENTS.md` — current always-open project contract to refine.

### Modify

- `src/renderer/features/sidebar/ProjectGroup.tsx` — add independent default-open disclosure state, use plain closed/open folder icons, and conditionally render the associated workspace region.
- `src/renderer/features/sidebar/Sidebar.tsx` — move the Projects heading/add-project UI into the sidebar-only scroll region and offset its gutter toward the pane edge without moving row content.
- `src/renderer/features/sidebar/WorkspaceItem.tsx` — compact the selected row, replace status text with minimal indicators, remove the inline archive button, and add a hover/focus dots trigger for the existing menu.
- `src/renderer/features/sidebar/StatusBadge.tsx` — present working as a small spinner, needs-attention/ready as a blue dot, and idle with no visible marker.
- `src/renderer/index.css` — define the scoped compact scrollbar style.
- `src/renderer/features/sidebar/Sidebar.test.tsx` — cover independent folder toggling, disclosure accessibility, plain folder icons, Recents stability, and the full Projects-section scroll boundary.
- `src/renderer/features/sidebar/WorkspaceItem.test.tsx` — cover compact selected styling, minimal status indicators, hover/focus menu trigger, and archive-only-in-menu behavior.
- `src/renderer/features/sidebar/AGENTS.md` — document independently collapsible, default-open project folders and scoped scrollbar behavior.

### Create

- None.

## Ordered Tasks

### Task 1 — Write failing sidebar regression tests

- What: Replace the always-open-only assertion with default-open independent disclosure tests, verify toggling one folder leaves siblings unchanged, assert plain folder states, and assert the scoped scrollbar/edge-offset classes.
- Pattern: `src/renderer/features/sidebar/Sidebar.test.tsx:171` — evolve the current project hierarchy test without weakening Recents coverage.
- Gotcha: Do not reintroduce accordion behavior; more than one project may stay open.
- Validate: `node scripts/vitest-electron.mjs run src/renderer/features/sidebar/Sidebar.test.tsx`

### Task 2 — Implement independent project disclosures and plain folder icons

- What: Add per-project `expanded` state defaulting true, make the header label a keyboard-operable disclosure button with `aria-expanded`/`aria-controls`, render `FolderOpen` or `Folder`, and hide only that project’s workspace region when collapsed.
- Pattern: `src/renderer/features/sidebar/Sidebar.tsx:101` — mirror the valid Recents disclosure markup while keeping New/Remove as sibling actions.
- Gotcha: Keep workspace queries mounted at the project-group level so toggling does not refetch; retain the removed tree guide and independent project state.
- Validate: `node scripts/vitest-electron.mjs run src/renderer/features/sidebar/Sidebar.test.tsx src/renderer/features/sidebar/WorkspaceItem.test.tsx`

### Task 3 — Add a scoped compact sidebar scrollbar

- What: Add `.sidebar-scrollbar` using a 5px transparent track and rounded token-based thumb, then apply it to the inner project/Recents scroll region with `-mr-3 pr-3` so content alignment stays fixed while the scrollbar moves near the outer edge.
- Pattern: `src/renderer/index.css:61` — mirror `.git-file-list-scrollbar` but keep the selector sidebar-specific.
- Gotcha: Do not change the outer AppLayout scroll wrapper, pane resize divider, or other scrollbars.
- Validate: `bash ci/harness-gates.sh format lint typecheck`

### Task 4 — Document and validate

- What: Update the sidebar AGENTS rule, run focused tests, then the complete repository gate.
- Pattern: `src/renderer/features/sidebar/AGENTS.md` — capture the durable interaction and styling constraints.
- Validate: `bash ci/harness-gates.sh && git diff --check`

### Task 5 — Make the complete Projects section scroll

- What: Move the Projects heading, add-project trigger, and open add-project panel inside the same scroll container as project groups and Recents.
- Gotcha: The workspace-creation error and modal lifecycle remain outside the list; only the list/header content scrolls.
- Validate: `node scripts/vitest-electron.mjs run src/renderer/features/sidebar/Sidebar.test.tsx`

### Task 6 — Compact workspace rows and replace status text

- What: Reduce selected-row padding and remove the large border/inset accent treatment. Render working with a small accessible spinner, needs-attention as an accessible blue ready dot, and idle with no visible status marker. Preserve operation progress and archived/other state behavior where applicable.
- Gotcha: Indicators must retain accessible names even when they have no visible text. Do not conflate the unread dot with the ready indicator in tests.
- Validate: `node scripts/vitest-electron.mjs run src/renderer/features/sidebar/WorkspaceItem.test.tsx`

### Task 7 — Open the existing workspace menu from hover dots

- What: Remove the standalone archive button for active workspaces. Add a `MoreHorizontal` action that appears on row hover or keyboard focus and opens the same `WorkspaceContextMenu` used by right-click, anchored beside the trigger. Keep Archive inside that menu.
- Gotcha: The trigger must remain keyboard reachable and visible on focus; clicking it must not select the workspace. Keep the archived Restore action unchanged.
- Validate: `node scripts/vitest-electron.mjs run src/renderer/features/sidebar/WorkspaceItem.test.tsx`

## Execution Strategy

- **Task shape:** Standard renderer-only refinement across one component, one parent, scoped CSS, and one test suite; low risk.
- **Pattern:** prompt-chaining + evaluator-optimizer.
- **Agents:** test-author → coder → frontend-designer + code-review → verifier.
- **Orchestration:** sequential implementation, then parallel read-only reviews.
- **Parallel decomposition + file-ownership:** Tests precede production work; implementation files are tightly coupled and remain with one coder. Reviews do not edit.
- **Rationale:** The behavior is bounded, but disclosure accessibility and scrollbar scoping benefit from independent review.

## Execution Bounds

- **Work budget:** 30 minutes / 40 tool calls.
- **Progress watchdog:** stop after 10 minutes without a verified finding.
- **Blocked-stop condition:** stop after two failed attempts at the same required dependency and record the blocker instead of waiting indefinitely.

## Validation Gate

```sh
bash ci/harness-gates.sh format lint typecheck
bash ci/harness-gates.sh
```

## Acceptance Criteria

- [ ] Every project starts open and can be opened or closed independently.
- [ ] Toggling one project does not change any sibling project.
- [ ] Project disclosure controls are keyboard-operable and expose accurate `aria-expanded` and `aria-controls` state.
- [ ] Collapsed project headers retain the project name, workspace count, New Workspace action, and Remove Project action.
- [ ] Project headers use plain open/closed folder icons without the Git/PR-style overlay.
- [ ] The Projects heading, project groups, and Recents are inside one 5px rounded scroll region near the pane edge, without moving or clipping row content.
- [ ] Selected workspace rows use the compact neutral rounded treatment without the large border/inset accent.
- [ ] Working shows a small spinner, needs-attention/ready shows a blue dot, and idle shows no visible lifecycle marker; all non-empty indicators are accessible.
- [ ] Active rows have no standalone archive/delete icon; a hover/focus dots button opens the existing menu, where Archive remains available, and right-click still works.
- [ ] No other scrollbar, the pane resize divider, Recents behavior, or workspace data behavior changes.
- [ ] The nested tree guide remains absent.
- [ ] No IPC, shared contract, database schema, or migration change is introduced.
- [ ] All blocking validation gates and independent verification pass.
