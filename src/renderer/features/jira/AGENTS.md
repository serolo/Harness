# Jira renderer notes

- Rich issue details are ephemeral and workspace-scoped. Clear detail payloads and drafts whenever
  the workspace is switched, its association is replaced, or the issue is detached; stale requests
  must never render under a new association.
- Jira ADF is untrusted. Render only normalized shared nodes as React elements, never use
  `dangerouslySetInnerHTML`, and open validated HTTP(S) links through `external:openUrl`.
- Keep the renderer CSP unchanged. Jira people use display-name initials; remote avatars and embedded
  Jira media are intentionally unavailable in this view.
- The responsive view puts key details first and moves the metadata rail below them at narrow widths.
  Empty fields are omitted. Repository custom-field mappings define labels, order, and placement.
- Activity is comments-only in this increment. `All` and `Comments` both show the bounded latest
  comments; History, Work log, Timeline, and Timepiece are not represented as authoritative data.
- Comment and transition mutations are explicit and refresh authoritative summary/details afterward.
  Retain the last successful details payload if a refresh fails.
