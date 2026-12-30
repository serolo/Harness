# Chat session continuity

- Resume a manual chat from its latest persisted provider `sessionId`.
- Offer Resume only for an idle manual tab whose latest turn is interrupted and has
  a saved user message. Starting or reopening Harness must never send a follow-up.
  An explicit click asks the agent to check progress in the original mode and model,
  preserving the composer draft. Send `sessionId: null` when the id is missing to
  prevent the workspace-wide session fallback from selecting another chat.
- If historical turns exist but the latest turn has no provider session id, the next
  request must use `prepareSessionRecoveryPrompt`: replay only user/assistant text,
  preserve role boundaries, keep the recovery transcript bounded, and leave the visible
  user message unchanged. Never replay tool payloads, attachments, or file contents.
- Preserve the first Markdown number on each ordered list. Bullets, paragraphs and
  code blocks can split a single numbered sequence across several HTML lists.
- Render `question_request` options as full-width, keyboard-accessible selectable rows.
  Show one question at a time with explicit Back/Next navigation, preserving answers
  between steps and exposing Submit only on the final answered step. When a provider
  falls back to inline numbered prose, recover `(a)`/`(b)` choices into the same
  `QuestionCard`; require at least two choices so ordinary numbered plans remain ordinary
  transcript text. A native question takes priority across the turn. Only recover prose
  from the final visible reply. Keep Markdown outside the decision section separate,
  reject ambiguous lists, and submit the actual choice when a recommendation prefixes it.
- When a prose response ends in `Would you prefer:` plus lettered choices, treat that final
  prompt as authoritative over numbered analysis earlier in the message. Keep the analysis
  visible, but remove the duplicated trailing prompt and choices once they are in the card.
- Chat-session close is always available. Confirm that the session's work will be lost; once
  confirmed, stop any active model interaction for that tab and close it without an active-turn
  conflict. Cancelling the confirmation leaves both the tab and its turn untouched.
- Linked Jira and pull-request banners keep the neutral panel background. Their lifecycle
  presentation helpers color the icon and status badges only; keep those elements aligned with
  the workspace-list indicators. Jira colors come from the repository's exact, case-insensitive
  status mappings; unknown statuses use the bounded fallback palette.
- Clicking linked pull-request or Jira banners opens the matching internal workspace tool and
  reveals the right pane when needed. Browser navigation remains an explicit action inside those
  tools, never a banner's primary behavior.
- Keep linked pull-request and Jira banners above the workspace chat tabs. The tab strip uses
  equal-width rounded segments with an inset active pill; inactive contexts retain a subtle status
  dot, while rename/close actions appear on hover or keyboard focus.
- Plan handoff creates and selects a fresh manual chat context, then seeds its composer with the
  implementation prompt. It must not start a model turn before the user has the opportunity to
  select the provider/model they want and explicitly sends the seeded prompt.
- Context capacity comes from explicit curated-model metadata and the turn that supplied the latest
  provider snapshot. Unknown/custom capacity stays unknown (no fabricated percentage or full bar),
  while provider compactions render as transcript markers and remain summarized in the popover.
- Claude's first measured input includes loaded instructions, the prompt, tools and cached tokens.
  Keep it separate from the latest context size. An `inputOnly` snapshot replaces the previous
  request's entire footprint and never contributes to live cost. A compaction boundary replaces
  stale usage with `postTokens` until the next snapshot. Ignore synthetic zero-usage local commands.
- While a turn is streaming, price each provider usage checkpoint and add it to the composer total;
  replace those provisional contributions with the persisted terminal turn cost at completion.
  Claude assistant snapshots and Codex app-server `thread/tokenUsage/updated` increments are the
  live signals. Never count a live checkpoint again after the final cost becomes authoritative.
- Render every `worker_delegation` event as content-free evidence: provider/model, relative paths,
  bytes, actual worker usage when reported, latency, target, and fallback reason. Counterfactual
  coordinator-token avoidance must always say “estimate”; never turn it into a dollar claim.
- Enrich a leading skill invocation in user history only from the current workspace catalogue when
  its provider-compatible identity is uniquely resolvable. Missing, stale, non-skill, or ambiguous
  entries stay ordinary Markdown; hover/focus details must never trigger another catalogue lookup.
- Turn actions belong to the persisted response boundary, not the whole transcript. Copy and macOS
  read-aloud are available on every completed response with final assistant text; fork is available
  only on the latest completed, resumable Claude or Codex turn. For a completed plan, place Copy,
  Read Aloud, and Select Text inside the Plan Ready card beside its handoff/approval actions, target
  the rendered plan content, and omit Fork. A saved plan preview remains visible in transcript
  history after approval starts a later implementation turn; only its approval controls disappear.
  Read-aloud is a direct Play/Stop action and only one visible response may present as playing. The
  separate text-selection action selects only the response DOM node and leaves external readers such
  as Speechify to the user's shortcut.
- File previews keep Copy, Select Text, and macOS Read Aloud together in the file header. Selection
  targets the rendered file or diff content without visual source line numbers; native speech stops
  when its file preview unmounts so playback cannot leak into another tab.
- Collapse every model-activity segment containing a tool call or file edit, including tool-only
  streaming segments and turns with a single final response. Keep the latest visible response
  outside the disclosure; questions, permissions, errors, user messages, and task snapshots remain
  visible boundaries that can never be hidden inside model activity.
- Treat `todo_update` events as full checklist snapshots. Keep only the latest snapshot visible per
  active turn, pinned immediately above its timer and outside collapsed tool activity. Preserve
  explicit pending/in-progress/completed state, and remove the checklist when the turn is terminal.
- A fork creates an empty context seeded from the source turn. Until its first message is sent, seed
  the composer with the source provider/model and lock model selection. The first send carries the
  one-shot fork marker and immediately consumes the renderer's local seed mirror, even if provider
  startup fails. Subsequent sends may resume only a newly captured child session, never the source.
- The session activity map consumes only `session_activity` events from the selected context's
  `contextTurns`; task tabs own turns by scheduled turn id and manual tabs by `contextId`. ChatPanel
  mirrors only that selection into the renderer store for the embedded Workspace Tools Activity tab;
  file tabs clear it. Never read workspace-wide activity into the map. Map events stay hidden from
  transcript grouping, search, copy, and cards. Keep all route retention, clocks, concurrency, faults,
  pulses, context thresholds, and feed bounds in the pure reducer; the SVG is only a deterministic
  projection. Provider fidelity banners must expose degraded/unavailable tracing. Feed detail may
  use only closed classifications, sanitized metadata, and the bounded main-sanitized command
  summary — never raw tool or user content. Agent tabs are derived only from sanitized ownership;
  Main remains the default and an agent tab must filter by exact agent id. Project the feed once per
  operation, calculate live duration from its first observation, and freeze duration at its terminal
  observation. Per-row dollars are the owning turn's API estimate and must say “Turn est.” because
  providers do not report trustworthy tool-level cost. Hover/focus detail remains sanitized.
- In the embedded Live Session tool, stack topology above recent activity in two bounded rows. Keep
  both sections inside the panel height and let the recent-activity body own its vertical scrolling;
  do not return this view to a side-by-side split.
- The MCP station shows structured call lifecycle only. Project older Codex MCP actions from Hooks
  into MCP in the map and feed without rewriting stored history.
- Persist explicit composer model choices locally by workspace and chat context. An untouched
  context follows the configured default. A pending fork uses its locked seed until first send,
  and a coach trial applies to just one send in its owning context.
- The chat body owns the full-height scrollbar at the far-right edge. The composer sticks to the
  bottom of that scroll surface and reserves its own space in the layout so the latest message
  scrolls fully into view. Keep the thumb visible in both themes with the shared compact styling.
- Keep the radial topology entirely on semantic color tokens (`surface-*`, `fg-*`, `border-*`,
  accent, and status colors). Do not hard-code the dark reference palette: the same routes, rings,
  icons, labels, and core must retain contrast under both root dark tokens and `data-theme=light`.

## Claude login recovery

Offer interactive CLI login only for the latest failed manual Claude chat with an
authentication error. Keep login output out of the transcript. Retry requires an
explicit click after authentication and must never silently drop attachments.

## Replies during a turn

Queue only on explicit submission in an active manual chat. Stop & send interrupts
that context only. Wait for the matching turn to finish before sending once.
Changing tabs or editing the draft cancels delivery. Never persist an automatic
send across reloads. Keep /clear out of the queue.

Finish turn is explicit, confirmed recovery for a streaming manual reply. Target its exact turn ID,
warn about stopping child processes, and never submit the draft. Cancel queued replies first.

- Prefer the resumed session's provider over stale picker preferences, including when the
  first turn came from the CLI. An explicit provider switch sends a null session ID and
  bounded text recovery. Refresh external session metadata at terminal events even when
  the transport remains open.

- Only the latest completed turn's last question group accepts replies.
  Pass its source turn ID through the ordinary send path so main arbitrates
  simultaneous Desktop and CLI submissions. Keep permission cards independent.
