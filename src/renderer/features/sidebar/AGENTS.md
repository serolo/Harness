# Sidebar lifecycle rules

- The chat fixture uses the read-only tree for navigation but must still receive
  workspace status after the sidecar acknowledges a conversation view.
- “Remove project” means remove it from Harness, not delete its repository or durable history.
  Keep the action blocked while any workspace is active; users must archive those workspaces first.
  Main enforces the same rule and soft-removes the project so archived chats remain recoverable.
- Ordinary Tauri accepts only a fresh directory selection for the launcher’s onboarding checkout.
  Reconcile the project list before selecting a registered row. Clear the prior workspace,
  suppress stale completions and keep Clone URL navigation visibly offline with submission blocked.
  If a committed removal loses its reply, return the affected selection to Development only
  after the current successful list proves absence. Preserve any newer selection.
  Keep Electron's picker, confirmation and clone behavior unchanged.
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
- In disposable Tauri, show the checked-out branch as context. Creation always uses a synthetic
  branch worktree in special fixtures. Only ordinary Development's seed project may also
  select Current workspace. Require a fresh attached branch. Omit worktree-only fields and
  suppress stale create callbacks. Project-folder rows allow archive and restore only.
  Gate PR and issue previews on the launcher grant and keep credential controls,
  saved setups, Jira and PR/issue creation unavailable. Registered projects are Settings-only.
- Ordinary preview uses the workspace review grant. Show the offline notice and
  filter sample PRs and issues locally. Exact PR misses resolve immediately.
  Keep recommendations and remote lookups in the authenticated fixture. Drop
  old list results and errors when the project, source, request or dialog changes.
- In the disposable Tauri seed project, keep archived rows in a collapsed **Archived workspaces**
  disclosure inside the project workspace region. Show archive and restore confirmations and
  their errors in the app when the Tauri transport opts in.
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
