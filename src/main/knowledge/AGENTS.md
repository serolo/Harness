# Project knowledge subsystem

- Agent-memory discovery is read-only and project-scoped. Repository paths come from
  `ProjectsRepo`, never from renderer input.
- Provider-managed memory is read only from a directory the user explicitly selects in
  the native folder picker. Never infer ownership from a provider's collision-prone
  encoded project-directory name or broadly scan the user's home directory.
- Discovery returns opaque, short-lived source IDs and sanitized display paths. Re-read,
  re-confine, size-check, binary-check, and secret-scan every selected source when creating
  a proposal.
- Agent memory always enters the wiki through a pending `WikiProposal`. Never write it
  directly to `knowledgeDir`, stage it, commit it, or automatically accept it.
- Never log imported content, secret matches, absolute home paths, or proposal operations.

## Architecture and lifecycle

- Canonical knowledge is a local, app-managed Git repository. `storage = "github"` is
  explicitly unsupported until a remote-storage implementation exists; never silently
  reinterpret it as local storage.
- Enabled local knowledge initializes automatically before an eligible turn receives retrieval.
  Initialization is single-flight per project and must repair an interrupted empty Git repository
  with no `HEAD`. Retrieval remains optional: initialization failure skips knowledge for that turn
  and is retried later without blocking the agent or logging private filesystem paths.
- `knowledge.search.enabled = false` is an enforcement boundary, not a UI preference. Do not attach
  the knowledge MCP server when disabled, and keep the flag in the private gateway configuration so
  a stale or directly constructed gateway rejects search before touching QMD or the filesystem.
- `index.md` is the deterministic navigation/fallback catalog (path-sorted) and may project
  `description`, `applies_when`, `globs`, `source`, and `links` metadata. Search and page loading
  are bounded enrichments; retrieval failure must not block an agent turn.
- MCP-capable turns receive no page content before the turn. Harness appends its own read-only,
  project-scoped MCP server and a compact search-before-read instruction. The per-turn server
  excludes reserved files, enforces canonical status/path confinement, and cumulatively budgets
  actual serialized search/read responses. Non-MCP turns may preselect at most two pages within
  1,000 estimated tokens and never fall back to `index.md`.
- Knowledge availability and use are distinct persisted facts. Every prepared turn must resolve to
  one sanitized `knowledge_status` outcome (`searched`, `read`, `no_results`, `unused`, `fallback`,
  or `failed`); never infer use merely because a wiki or MCP server was available.
- Private MCP traces are consumed and removed on every supervisor exit path, including terminal
  events, stream error/end, rejected starts, and spawn failures. Gateway failures may persist only
  fixed provider/status metadata—never exception messages, prompts, page content, or absolute paths.
  Successful search events may persist only the whitespace-normalized, 240-character-bounded query
  phrase needed to distinguish attempts in the user-visible transcript.
- Post-turn extraction runs through `PostTurnKnowledgeCurator`, a bounded seam. It currently
  preserves the legacy hidden proposal-block protocol. An autonomous provider turn is deferred
  until Harness has a non-recursive ephemeral-turn abstraction; do not run curation through the
  ordinary persisted supervisor lifecycle.
- Post-turn reconciliation is eligible only when detached Git snapshots prove a net
  pre-turn-to-post-turn repository change outside `plans/**`. Provider `file_edit` events and
  proposal blocks are never sufficient evidence; plan mode is ineligible.
- ZIP imports are secret-scanned and converted to pending proposals. Only proposal acceptance
  may write, lint, catalog, log, stage, and commit canonical files. ZIP inflation is asynchronous
  and output-bounded; normalized paths must be unique. Import normalization adds missing `type`
  and `status` fields independently and never overwrites an explicitly authored status.
- User-triggered catalog refresh repairs only parseable, nonreserved pages with a valid `type` and
  no explicit `status`, making the legacy canonical default durable. It preserves every explicit
  status and every malformed page, then commits repaired pages and the rebuilt index atomically.
  Refresh requires an empty Git index so rollback can preserve preexisting staged work exactly.
- Accepted proposals rebuild `index.md` in the same Git commit. Rejected proposals retain the
  optional reviewer reason in proposal audit state. Proposal operation count and content size are
  bounded at the service boundary, and failed acceptance must restore both files and the Git index.
- Successful knowledge mutations emit the project-scoped `knowledge:changed` event. Visible
  knowledge pages, review proposals, selected content, and history refetch from that signal; do not
  add an unconditional renderer polling loop for app-owned mutations.
- A reviewed `create` targeting an existing canonical page is consolidated rather than overwritten:
  preserve canonical frontmatter and existing Markdown, merge proposed content into matching
  sections, and deduplicate identical blocks. Reserved bundle files still conflict.
- Post-turn reconciliation repairs only absent `type` (`Note`) and `status` (`canonical`)
  in otherwise parseable proposal frontmatter. Explicit invalid types are rejected and authored statuses are preserved; all
  normalized operations still pass path, size, and secret validation before pending review.
- Persist and broadcast `knowledge_extraction` separately from retrieval outcomes after the
  turn stream closes. Report skipped/disabled/no-proposal/proposed/failed states and rejected
  counts, including partial success. Never expose model content or exception details in this
  outcome. Curator work is capped by attempted blocks, including invalid blocks.
- Browser paths enter through an explicit pending proposal only. The source is the reviewed, bounded structural journal in main, independent of repository edits or post-turn extraction. Keep browser tools usable when knowledge is disabled and never inject browsing history automatically.

## Basic panel search

- Keep the Basic panel helpers in `basicSearch.ts` in sync with the disposable Tauri kernel.
  `basicSearchReplay.ts` is a synthetic verification entry point. Electron still reads canonical
  pages sequentially and skips enumeration for an empty token list. Preserve duplicate terms,
  locale-based stable path order and the offset from the entire haystack applied to the compacted
  body. JavaScript snippets can end within a surrogate pair. Repair only at the Tauri JSON boundary.
  The agent gateway has its own retrieval algorithm and settings.
