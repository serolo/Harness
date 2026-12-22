# Git workbench UI

- Keep the disposable Files preview local and literal. Never send it to the
  chat inspector or interpret Markdown. In Changes use the read-only
  workbench without staging actions. Clear stale previews on refresh and
  owner change. Only a resolved empty listing can indicate a clean tree.

- The ordinary Combined view uses only `diff:query` and `diff:fileQuery`
  with the fixed Development workspace, main target and uncommitted scope.
  Never request the fixture menu or add together the two area lists.
  A resolved empty combined result can coexist with a nonempty index diff.
  Require deliberate preview selection and clear prior content on refresh,
  owner loss or a newer request. Keep all selection tickets private.

- Only the separate Tauri staging fixture can enable whole-file moves here.
  Keep checkboxes scoped to one area and distinct from preview selection.
  Omit paths only for an explicit All action. Clear old content on admission,
  coalesce the matching event and command into one reload, and require manual
  Refresh on ambiguous completion. Never retry a move on remount.

- The disposable Git workbench uses only `git:workingChanges` and
  `git:fileChange` for review. Reuse the list presentation, splitters and
  restricted local Monaco viewer. Keep live hooks, mutations, commit controls,
  comments and event subscriptions out of this view. Refresh invalidates the
  old preview even when the same area and path are selected again. Require
  explicit Refresh after session loss.

- The disposable Tauri diff fixture composes the existing file tree and
  restricted Monaco viewer separately from the live workbench. Use only the
  three explicit diff queries. Its Uncommitted comparison is the combined
  HEAD-to-worktree result. Keep target changes in memory. A new menu, scope,
  file selection or owner invalidates older work, even for repeated paths.
  Keep comment listeners, links, large-file overrides and live hooks off.

- The Changes view is a four-region, index-aware workbench: Unstaged and Staged lists at left, the
  selected file comparison at right, and Commit Description below the comparison. Keep the local
  working-copy flow here; target-branch/commit comparisons belong in History.
- A path may be present in both lists when only part of a file is staged. Selection therefore uses
  `{ path, area }`, not path alone, and asks main for the matching index-aware comparison.
- Commit acts only on Staged. Never call the older stage-all commit flow from this surface.
- Pull remains fast-forward-only, Push publishes only the current branch, and Stash includes
  untracked files. All filesystem and Git access stays behind typed IPC; renderer code must not
  receive or construct a workspace checkout path.
- The primary Pull targets `origin/<current-branch>`; its split-menu action separately targets the
  persisted `origin/<base-branch>`, also fast-forward-only. Pull/Push badges compare against the
  same-named origin branch, not the review target/configured upstream.
- Keep staged and unstaged changes available when branch comparisons fail. Show the main-process
  sanitized Git error and withhold Pull targets whose comparison could not be computed.
- Keep every Git toolbar action wrapped in the shared styled tooltip, including disabled controls
  and the stash-menu chevron. Disabled-state copy should explain why the action is unavailable.
- Stash is a split action: its primary button saves changes and its chevron lazily lists recent
  stashes. Selecting a stash opens a confirmation dialog; applying keeps it by default, while the
  explicit delete option uses conflict-safe pop semantics. Keep the dialog open on failure so the
  retained stash and recovery message remain actionable.
- The workbench itself never owns a page-level scrollbar. Unstaged, Staged, History, All Files,
  comments, and Monaco own their local scrolling so one pane never moves the others. The default
  app layout shows it as a full-height right-hand tool, and user width resizing remains
  authoritative. The titlebar Files action requests All Files directly; the GitHub action requests
  Changes, without creating a second filesystem browser.
- Keep splitters between the change lists/File Changes and between Unstaged/Staged mouse- and
  keyboard-accessible. Commit Description is deliberately content-sized and must not receive a
  resize handle; File Changes consumes the remaining height.
- Keep change-list bodies, File Changes, and Commit Description on the content surface; only the
  section title bars use the raised panel surface. Long repository paths must stay clipped inside
  their pane and must never push header actions across a splitter.
- History is branch-only: list commits from the configured target's merge base through `HEAD`,
  never the repository's full log or uncommitted files. Its commit list and selected-commit detail
  are vertically resizable, and selecting a commit scopes all file/detail queries to that commit.
- Monaco must be configured from the locally bundled `monaco-editor` package. The production CSP
  intentionally blocks the CDN that `@monaco-editor/react` otherwise uses, which leaves the editor
  stuck on its own `Loading...` placeholder.
- Keep Monaco diff compact mode enabled. Narrow Git panes automatically fall back to inline diff;
  compact mode removes its redundant original-file line-number gutter while true side-by-side
  comparisons still retain a counter for each pane.
- Keep Monaco's unchanged regions collapsed with three context lines around each hunk. Reviewers
  can expand a region when needed, but the default Changes and History views stay change-focused.
