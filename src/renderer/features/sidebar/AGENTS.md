# Sidebar lifecycle rules

- “Remove project” means remove it from Harness, not delete its repository or durable history.
  Keep the action blocked while any workspace is active; users must archive those workspaces first.
  Main enforces the same rule and soft-removes the project so archived chats remain recoverable.
