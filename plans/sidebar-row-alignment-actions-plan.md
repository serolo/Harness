# Plan: Sidebar Row Alignment and Hover Actions

## Ticket / Feature

Refine project and workspace rows so their hover/selection surfaces share the full available width,
project creation actions appear only on hover/focus, project counts are removed, and workspace
lifecycle indicators yield to the More action on hover/focus.

## Affected Files

### Read before implementing

- `src/renderer/features/sidebar/ProjectGroup.tsx` — project header actions and nested workspace indentation.
- `src/renderer/features/sidebar/WorkspaceItem.tsx` — workspace row content padding, lifecycle indicator, and More action.
- `src/renderer/features/sidebar/Sidebar.test.tsx` — project disclosure and header-action coverage.
- `src/renderer/features/sidebar/WorkspaceItem.test.tsx` — row selection, lifecycle, and More-menu coverage.
- `src/renderer/features/sidebar/AGENTS.md` — durable sidebar lifecycle and layout rules.

### Modify

- `src/renderer/features/sidebar/ProjectGroup.tsx` — make the entire project header the shared hover surface, hide New Workspace until hover/focus, remove workspace counts, and remove the nested list margin while preserving label indentation through inner padding.
- `src/renderer/features/sidebar/WorkspaceItem.tsx` — apply child indentation inside the workspace button while keeping the row background full-width, and cross-fade lifecycle indicators with the More action.
- `src/renderer/features/sidebar/Sidebar.test.tsx` — cover project action visibility, removed counts, and full-width nested list geometry.
- `src/renderer/features/sidebar/WorkspaceItem.test.tsx` — cover full-width row/inner padding and lifecycle-marker hiding while More appears.
- `src/renderer/features/sidebar/AGENTS.md` — document full-width row surfaces and mutually exclusive lifecycle/action affordances.

### Create

- `reports/sidebar-row-alignment-actions-implementation-report.md` — validation and review evidence.

## Ordered Tasks

### Task 1 — Write failing row-layout and hover-state regressions

- What: Assert that project New Workspace is hidden until project hover/focus, project count text is absent, the nested region has no horizontal margin/padding, workspace indentation is applied inside its button, and lifecycle indicators hide when the More action is revealed.
- Pattern: `src/renderer/features/sidebar/WorkspaceItem.test.tsx` — extend the existing compact-selection and More-action tests.
- Gotcha: CSS hover is represented through Tailwind class contracts in component tests; keep keyboard focus visibility covered as an equivalent interaction.
- Validate: `node scripts/vitest-electron.mjs run src/renderer/features/sidebar/Sidebar.test.tsx src/renderer/features/sidebar/WorkspaceItem.test.tsx`

### Task 2 — Align project and workspace row surfaces

- What: Remove `ml-2 pl-2` from the workspace-region wrapper, move the visual indent to workspace-button and empty/loading content padding, and apply the project hover background to the full header container rather than only the disclosure label.
- Pattern: `src/renderer/features/sidebar/WorkspaceItem.tsx` — retain the existing full-width neutral selected container and focus ring.
- Gotcha: The disclosure button and project action buttons remain separate keyboard targets; clicking New Workspace must not collapse the project.
- Validate: `node scripts/vitest-electron.mjs run src/renderer/features/sidebar/Sidebar.test.tsx`

### Task 3 — Refine project and workspace hover actions

- What: Remove the project workspace count; make New Workspace use the same hover/focus opacity behavior as Remove Project; reserve action width to avoid layout shifts. Wrap the lifecycle indicator so it becomes transparent whenever the row More action becomes visible on hover/focus.
- Pattern: `src/renderer/features/sidebar/WorkspaceItem.tsx` — mirror the existing More action `group-hover`/`group-focus-within` visibility classes.
- Gotcha: Keep the status indicator accessible when visible, do not hide PR/Jira/pin/unread state, and preserve creating/archiving operation progress behavior.
- Validate: `node scripts/vitest-electron.mjs run src/renderer/features/sidebar/WorkspaceItem.test.tsx`

### Task 4 — Document, review, and validate

- What: Update the sidebar rule, run focused tests and the full gate, then record implementation and review evidence.
- Validate: `bash ci/harness-gates.sh && git diff --check`

## Execution Strategy

- **Task shape:** Standard renderer-only refinement in one bounded sidebar topology; low risk.
- **Pattern:** prompt-chaining + evaluator-optimizer.
- **Agents:** test-author → coder → frontend-designer + code-review → verifier.
- **Orchestration:** sequential implementation, then parallel read-only reviews.
- **Parallel decomposition + file-ownership:** Test author owns the two test files; coder owns production and documentation files. Reviewers do not edit.
- **Rationale:** The implementation is small, but hover/focus parity and layout geometry benefit from independent tests and visual review.

## Execution Bounds

- **Work budget:** 30 minutes / 40 tool calls.
- **Progress watchdog:** stop after 10 minutes without a verified finding.
- **Blocked-stop condition:** stop after two failed attempts at the same required dependency and record the blocker.

## Validation Gate

```sh
bash ci/harness-gates.sh format lint typecheck
bash ci/harness-gates.sh
```

## Acceptance Criteria

- [ ] Project and workspace hover/selection backgrounds span the same full row width.
- [ ] Workspace content remains visually indented through inner padding, not an outer list margin.
- [ ] Project headers contain no workspace-count number.
- [ ] New Workspace and Remove Project actions are hidden until project hover or keyboard focus, and clicking either does not toggle the project disclosure.
- [ ] Ready/working lifecycle indicators disappear exactly when the workspace More action appears on hover/focus, without hiding other integration or unread indicators.
- [ ] Existing disclosure, menu, Recents, archived Restore, mounted-query, and keyboard behaviors remain unchanged.
- [ ] All blocking validation gates and independent verification pass.
