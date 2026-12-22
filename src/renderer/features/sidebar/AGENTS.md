# Sidebar lifecycle rules

- “Remove project” means remove it from Harness, not delete its repository or durable history.
  Keep the action blocked while any workspace is active; users must archive those workspaces first.
  Main enforces the same rule and soft-removes the project so archived chats remain recoverable.
- Keep every project visible and make each workspace list an independent disclosure that starts
  open. Collapsing one project must not affect siblings or unmount its workspace query, and the
  indented workspace list has no tree guide line.
- Keep scrolling scoped to the inner Projects + Recents list; the sidebar shell must not become a
  second scroll owner. The Projects heading and add-project panel belong to that same scroll region;
  workspace creation errors and modals remain outside it. Its compact scrollbar size is the
  app-wide standard shared by chat, workbench, terminal, dialogs, and other scrolling surfaces.
- Keep workspace rows compact and neutral. Idle has no lifecycle marker, working uses an accessible
  spinner, and needs-attention is presented as the accessible ready dot. Active workspace actions
  live in the hover/focus More menu; archived Restore remains inline.
- Project and workspace hover/selection surfaces span the full row. Indent workspace labels inside
  their navigation button, not with an outer list margin. Project actions reserve stable slots but
  appear only on hover/focus; settled Ready/working state shares the far-right trailing slot with
  More and fades while that action shows. Associate that visual state with the workspace navigation
  control through one accessible description; do not announce the overlaid marker separately.
- Recents is a renderer-local shortcut list of the ten most recently selected active workspaces.
  Persist its unique IDs locally, keep it collapsible, and never duplicate workspace-side queries or
  destructive actions in the shortcut rows.
- The PR and Jira presets require a source selection before showing workspace fields.
  Both create isolated worktrees. Jira recommendations show unresolved issues assigned to
  the signed-in user and exclude issues already linked to a workspace. Reuse Jira naming
  patterns and an available base ref from the last creation for that project.
  Bring the restored branch into view within the branch list.
- Ignore recent setup entries and messages stored by older versions of a preset.
- An exact PR number can resolve beyond the initial GitHub results. Scope the result
  to the current project and query so late responses cannot replace newer results.
- The PR preset starts with open PRs involving the connected GitHub account as a
  reviewer. Approvals from that account and existing workspaces exclude a PR
  from recommendations. Searching can find other open PRs.
- Learn editable PR workspace and branch patterns per project on the persisted
  creation event. Substitute the selected PR number, title and title slug.
  Keep PR overrides separate from manual fields, Jira preferences and worktree
  directory suggestions. Fall back to generated names for invalid patterns.
