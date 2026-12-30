# Renderer GitHub workspace

- `useWorkspacePr` is the sole branch-to-PR discovery query. The right-panel Pull Request tab is
  visible only when that query returns an explicitly `open` PR; a missing, closed, or merged PR
  returns the active tools tab to Terminal.
- `usePullRequestWorkspace` hydrates details only after discovery and keys them by workspace id plus
  PR number. It owns activity pagination, deduplication, mutations, and authoritative refreshes.
- `Mine` is based only on the authenticated viewer identity returned by main. Never infer the viewer
  from renderer settings or accept a login as authoritative input.
- Mutations use the narrow typed commands in `@renderer/ipc`. The renderer never supplies repository
  coordinates, PR numbers, tokens, routes, or GraphQL documents.
- Preserve the last successful snapshot during refresh/error states. Ignore/detach stale work when
  the workspace or PR identity changes. Pagination, reviewer search, mutations, and merge calls must
  capture the current workspace/PR generation and discard late completions after a switch.
- Check rows are the source of truth for display grouping and counts. Keep queued and in-progress
  checks distinct, poll the active PR every 15 seconds only while either state exists, and stop
  automatic polling after a terminal result or refresh error. The aggregate `checks.pending` remains
  the merge-readiness compatibility signal.
- Pending review requests and completed reviewers are different states: pending requests may be
  removed, while completed user/team reviewers may be re-requested. Derive prior reviewers from
  review history plus reviewer-request activity instead of offering re-request on pending rows.
- Open GitHub/check URLs only through a typed, main-validated IPC command. Renderer CSP permits
  images only from GitHub's dedicated avatar CDN; avatars must retain an initials fallback for
  missing, rejected, or failed URLs, and should avoid sending a referrer.
- The GitHub-style `Files changed` navigation item is an explicit browser handoff to the validated
  canonical PR `/files` URL; file patches are not part of the PR workspace snapshot contract.
- Render remote Markdown with the shared safe `Markdown` component. Never render GitHub HTML with
  `dangerouslySetInnerHTML`, import Node/Electron, or expose a raw browser credential/session.
- Inline review threads carry GitHub's originating review id and render inside that review's
  activity card. Keep unassociated threads standalone, and preserve this grouping in Mine and
  Unresolved filters.
- GitHub's web-only drag/drop attachment uploader is not supported by the public comment API. Do not
  advertise local file upload or invent repository-backed attachment storage.
- The panel uses the existing Harness surface/foreground/semantic/PR tokens. At narrow widths the
  status rail stacks below activity; wide desktop layouts may place it beside the timeline.
- Every successful mutation replaces the snapshot with main's refreshed result and invalidates the
  shared workspace-PR query so tab visibility and lifecycle state remain authoritative.
