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
- Learn Jira workspace suggestions per project from the persisted creation frame. Reuse the
  checkout location, source, branch mode, and available new-branch base ref. Rebuild naming
  patterns with the new issue's key and title. Never preselect a previous PR, issue, or existing
  branch, and keep explicit checkout/source/branch selections in the current dialog.
