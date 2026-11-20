# Sidebar lifecycle rules

- “Remove project” means remove it from Harness, not delete its repository or durable history.
  Keep the action blocked while any workspace is active; users must archive those workspaces first.
  Main enforces the same rule and soft-removes the project so archived chats remain recoverable.
- Keep every project and its active workspaces visible; project groups are not accordions and the
  indented workspace list has no tree guide line.
- Recents is a renderer-local shortcut list of the ten most recently selected active workspaces.
  Persist its unique IDs locally, keep it collapsible, and never duplicate workspace-side queries or
  destructive actions in the shortcut rows.
