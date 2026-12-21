# Chat session continuity

- Ordinary Development reuses the offline stream UI on the workspace
  review grant. Require a fresh list then history and verify literal text,
  saved context and ordered reply before another Send or Resume in that tab.
  Bind explicit Resume to that exact read and the latest committed
  interruption. Preserve the draft and send only the short follow-up
  with a null session. Never reuse a newer read for an older click.
  After a lost acknowledgement, refresh without resending. Keep
  provider hooks, attachments and tools dormant.
  Display the committed first-message title without invoking rename.
- Ordinary tab edits use the private binding from that exact history read.
  Keep selection and unsent drafts local to the workspace and tab ID.
  Switching tabs never moves a running job. Require a positive scoped
  grant for each of at most two jobs in distinct tabs. Each established
  child needs its own paired action on the exact read, even when both
  forks came from the same example. A separate first-message grant can
  coexist with an ordinary Send or Resume. With a verified established
  peer it requires firstWithEstablished or firstWithFirstAndEstablished
  plus that peer’s paired action. Two first actions require reciprocal
  firstWithFirst or firstWithFirstAndEstablished grants pinned to the
  same siblings. Never infer eligibility from a shared example or a
  captured session. A refresh cannot widen a running job’s permission.
  Retire sibling callbacks on release and read again. Keep the first
  role through settlement. Verify a sibling’s spent seed separately from
  its inserted message and title. Advance surviving tabs and history
  together on coherent readback. Missing-session recovery stays exclusive.
  Confirm saved history even when further actions are unavailable.
  Verify each terminal against its own started
  turn and preserve sibling previews, controls and independent drafts.
  Close requires confirmation with Cancel focused. For a running target
  verify its terminal turn on readback before requesting detachment. Never
  stop a sibling or replay a pending close after navigation or recovery.
  Preserve the separate fixture and Electron paths.
- In ordinary Development, capture the exact clear callback before showing
  its confirmation. Cancel has initial focus. Discard the callback when the
  selection, view or read changes. Block both scopes while any tab runs,
  because settlement verifies the whole visible prefix. Workspace clear can
  remain available for closed conversations alone. Never infer that scope
  from a missing tab. Check the same membership and exact surviving history
  before reporting success. Keep drafts by tab ID until reload. After an
  uncertain result offer only a fresh read, then require a new confirmation.
- In ordinary Development keep Add offline fork example separate from New
  chat. Bind Fork to the selected example's final response and exact read.
  Discard stale actions on selection changes. Verify the saved append and
  history before selecting the new tab. On uncertainty offer Refresh only.
  The visible example and orphaned pending children allow local drafts
  only. Require the exact child callback and a deliberate activation of
  Send first message. Textarea Enter and form submission cannot spend a
  seed. Reject callbacks captured before switching away and back. Verify
  the selected child's saved turn before clearing its submitted draft.
  Keep sibling drafts and any edits during Resume. On ambiguous delivery
  require Refresh. Explain a spent empty branch before fresh Send.
  Never infer ordinary authority from projected null metadata.

- In the separate offline fork-stream fixture use the private start method
  for first Send, ordinary Send and explicit Resume. Never pass parent metadata
  as a child session. Re-read tab state as well as history after a lost reply.
  A consumed empty child needs a fresh ordinary Send. Preserve sibling jobs,
  per-tab drafts and literal prompts. No edit, clear or live-chat fallback.

- In the disposable Resume fixture require the viewer, streaming and Resume
  hints. Keep Resume outside the Send form. Capture the selected interruption
  before awaiting transport and preserve the draft, including edits during
  recovery. Check the synthetic session and mode before reducing frames.
  Confirm the exact committed successor and refresh on ambiguity. Never
  retry a start automatically or fall through to a live chat hook.

- Only the separate streaming fixture pairs the base viewer grant with
  `disposableFixtureChatStream`. Keep live hooks dormant and render test prompts
  as literal text even after reload. A tab switch retains the send, while leaving
  its workspace retires all subscriptions. Stop and Force use the exact manual
  context and keep listening. A terminal frame cannot distinguish interruption
  from completion. Re-list and confirm the saved turn ID without replacing the
  sibling's in-flight transcript. Lost delivery allows read-only refresh only.

- In disposable chat viewing mode, load the manual tabs and history together and
  discard late responses after navigation. Keep the transcript local to this
  view. Never offer Resume, a composer, task hydration, speech or tab editing
  here. The shared projection helpers also supply the Rust Anything reference.
- The separate disposable editing fixture requires both chat hints. List tabs
  before requesting history so the broker can validate ownership. Keep the
  transcript read-only. Confirm closes in the app, with Cancel focused. The
  sidecar creates the replacement for a final close in its own transaction.
  Refetch after success. On uncertain replies offer a read-only retry and
  never repeat the write. Discard completions after navigation or unmount.
  Keep selection and label decisions in `chatTabSelection.ts` for parity checks.
- The standalone conversation actions fixture requires all three hints. Show Fork
  only at the eligible final response without enabling live transcript tools.
  The child stays empty with its synthetic seed unconsumed. Confirm each
  clear scope separately against the current workspace and tab. Never infer
  workspace scope from a missing tab. Confirm success from both the list and
  history because clearing hides messages while leaving tab rows unchanged.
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
- Render `question_request` options as full-width, keyboard-accessible selectable rows.
  Show one question at a time with explicit Back/Next navigation, preserving answers
  between steps and exposing Submit only on the final answered step. When a provider
  falls back to inline numbered prose, recover `(a)`/`(b)` choices into the same
  `QuestionCard`; require at least two choices so ordinary numbered plans remain ordinary
  transcript text.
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
