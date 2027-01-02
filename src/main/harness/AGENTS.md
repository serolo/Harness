# Harness provider adapters

- Provider CLI flags are versioned contracts, not interchangeable conventions. In particular,
  Codex does not accept Claude's `--mcp-config` or the legacy `--ask-for-approval` flag; use its
  native `-c` configuration overrides and keep a focused argv contract test.
- Codex MCP server commands, arguments, and environment values may contain secrets. Keep them in
  the private `0600` per-turn launch files consumed by `mcp-launcher`; only launcher paths belong
  in provider argv. Clean the containing directory on spawn failure and every terminal path.
- All adapters launch with argument arrays and `shell: false` (or the existing fixed PTY wrapper).
  Never interpolate prompts, workspace data, MCP metadata, or credentials into shell source.
- Every project-backed turn producer must call `TurnPreparationService.prepareTurn`; do not duplicate
  project settings or knowledge injection in IPC, scheduler, or meta-harness code. The supervisor
  owns an accepted knowledge trace, while a producer must call `discard` if start-up fails first.
- Linked Jira metadata is optional turn enrichment: refresh caches older than 60 seconds,
  fall back without blocking, and inject only key/title/status/URL under an explicit untrusted-
  metadata marker. Never inject descriptions, comments, account details, or CLI output.
- `HarnessSupervisor` closes accepted knowledge traces exactly once on every terminal, stream-end,
  stream-error, or start-failure path. It persists detailed sanitized retrieval events followed by
  one turn-level outcome; an MCP configuration being prepared is never evidence that it was used.
- Manual chat turns are keyed by `(workspaceId, contextId)` and may run concurrently across tabs.
  Scheduler/meta turns keep the legacy workspace-exclusive path; workspace status remains `working`
  until the final live context finishes, and context interrupts must never target a sibling tab.
- Claude Code may emit a successful `result` while background `Agent` work is still running and then
  continue the same stream. Treat results as terminal candidates and publish only the latest one when
  the Claude process exits. If a top-level success remains quiet for 30 seconds with no tracked
  background tasks, stop that turn's process tree and finish once even if the exit callback is lost.
  Heartbeat and rate-limit metadata preserve the deadline. If the last tracked task retires after
  success, start the grace period then. Further work requires a fresh success. Never infer completion from prose or todo counts.
- Every raw agent PTY must carry its `workspaceId` into `PtyService.spawnRaw`, register as an `agent`
  process, and terminate through `treeKillEscalate`. Adapter interrupts must never call node-pty's
  root-only `kill()` directly; force-stop uses the separate immediate tree-wide SIGKILL path.
- Supervisor watchdogs are event-progress based: every non-terminal provider event resets the idle
  limit, while the total limit applies only to plan mode. Snapshot settings at turn start and clear
  both timers on every terminal or startup-failure path. Claude Code and Codex may override the
  shared idle limit independently; an absent provider override must retain the shared fallback.
- Curated model choices must reach the provider as exact runtime IDs. Codex model selections use the
  native `--model` argv pair on both fresh and resumed `exec` turns. Keep the narrow legacy mapping
  for UI-only model IDs already persisted by older scheduled tasks.
- Fresh Claude turns preallocate a UUID and pass it with `--session-id`; never wait on provider
  output to learn the resumable id. Keep the returned handle mutable for provider-reported session
  metadata and persist it again at finalization so delayed startup cannot split one chat into fresh
  sessions.
- A provider-native fork's source session is process input, never child-turn persistence. Begin the
  child turn with a null session and persist only a distinct session id captured from the provider;
  a failed fork or one that reports no child id must not make the source branch resumable here.
- A force-stop for a reserved manual context must survive until its provider handle exists. Tab
  close revalidates context ownership immediately before reservation so a request prepared during
  close cannot spawn a model behind the closed tab.
- Only the Codex app-server launcher opts into `rawStdin`. Set raw mode before spawning the
  server so the terminal cannot discard long JSON lines. Keep the initial handshake small
  and wait for the server response before sending a prompt. Preserve normal terminal input
  for Git and other providers.
- Production Codex turns use the official bidirectional app-server v2 protocol over the managed raw
  PTY, with `approvalPolicy: never` and explicit decline responses for blocking requests. Do not
  retry a failed app-server negotiation through `exec --json`: a lost `turn/start` response is an
  ambiguous commit and retrying could execute the prompt twice. Non-bidirectional injected/legacy
  transports retain the explicit exec-json path and must advertise its lower fidelity.
- A mutually-exclusive choice is one `question_request` question with an `options` array, never one
  free-response question per option. Narrowly collapse numbered `Decision 1`/`Decision 2` batches
  from providers so the renderer can present a single selector plus its free-form fallback.
- Context snapshots describe only the coordinator branch. Preserve subagent text and tool activity,
  but never publish their assistant usage as `context_usage`; normalize top-level Claude
  `system/compact_boundary` records into persisted `context_compaction` events.
- Launch Claude Code from the worktree with native instruction discovery. Never concatenate
  `CLAUDE.md` or rules into the prompt. Use partial messages only for the coordinator's
  `message_start` input snapshot, including cache reads and writes. Mark it `inputOnly` so the
  completed assistant record supplies content and live billing exactly once.
- Manual Claude chats may set `autoCompactWindow` through the existing temporary settings overlay.
  Read the preset from global user settings only, omit it for `inherit`, and let Claude enforce
  model limits and environment overrides. Never change saved Claude settings or model capacity.
- Worker delegation is eligible only for manual Claude/Codex turns. Snapshot its project settings at
  turn preparation, omit `code_write` in plan mode, and keep scheduled, meta-agent, and Cursor turns
  unchanged. Claude receives a temporary hook overlay; Codex receives advisory MCP guidance only.
- The supervisor owns an accepted `workerDelegationTrace`: activate it only after the turn row exists,
  abort it with the provider, and revoke it on every terminal or startup-failure path. Every fallback
  must remain visible and re-enable the coordinator's normal read/write path.
- The supervisor also owns the provider-neutral local OTEL turn span. Start it only after the durable
  turn ID exists, observe only closed counts/categories, and end it exactly once on completion,
  error, interruption, watchdog, startup failure, status-write failure, stream failure, or app quit.
  Instrumentation is fail-open and must never receive prompts, output, tool payloads, paths, session
  IDs, or raw errors. Preserve the completed span context only until the detached turn-end hook
  claims it; checkpoint, diff, checks, and knowledge spans must use that explicit parent without
  exporting the durable turn ID.
- Claude-in-Chrome is user-owned browser authority: default it off, read the opt-in only from the
  global user settings snapshot, and pass `--chrome` only to manual Claude Code turns. Project layers,
  scheduled tasks, meta agents, Codex, and Cursor must never activate it.
- Manual Claude turns receive the Harness-owned `harness-progress` MCP server and checklist guidance
  for multi-step work. Normalize its `update_tasks` calls into `todo_update` events that drive the
  inline Tasks card. Keep simple one-step answers checklist-free, and do not inject the server into
  scheduled, meta-agent, Codex, or Cursor turns.
- Session activity is passive, privacy-bounded observability. Persist only bounded identifiers,
  fixed classifier labels, coarse statuses/error classes, ownership, timing, provider-reported
  context/model metadata, a short sanitized provider agent role, and the main-sanitized shell
  command summary. Agent roles are display-only labels, never authority or routing input. That summary
  must redact assignments, credentials, URLs, paths, and token shapes before persistence and must
  never be reused for execution. Never include prompts, responses, raw tool I/O, stderr, hook
  payloads, permission reasons, or provider error text. Observer failure is fail-open and must not
  affect execution, permissions, interruption, or turn outcome.
- Classify structured MCP calls before generic tool categories. Claude's hook and stream records
  use the same operation ID for an MCP call so the activity tracker can coalesce the lifecycle.
- Claude activity hooks are authenticated per-turn local capabilities with owner-only temporary
  material, bounded messages, replay rejection, short timeouts, and cleanup on every terminal or
  start-failure path. Merge their settings groups additively with worker-routing hooks; never mutate
  user/project/global Claude settings. The observer never returns a tool decision.
- Activity fidelity must be honest: Claude structured hooks/stream can report full fidelity; Codex
  app-server v2 reports hooks, compaction, model reroutes, approvals, and agent/background items but
  has no distinct per-execution skill notification; the legacy exec-json path also omits hooks,
  compaction, and model reroutes. Cursor/raw-terminal reports none. Never infer missing lifecycle
  from text or terminal bytes. Activity uses the existing opaque event/history path, so no schema
  migration is required; rollback removes the writer/UI while old builds retain or ignore rows.
- A usage-coach explanation is never a `HarnessSupervisor` turn. Its provider capability defaults to
  unavailable and may be enabled only by a focused current-CLI contract test proving no tools, no user
  workspace access, no persistent session, and no MCP. Read-only or plan mode alone is insufficient.
- Ephemeral coach analysis accepts only a fixed main-generated aggregate envelope, runs in a private
  disposable directory, and enforces time/output/schema/event bounds plus shutdown cleanup. Any tool,
  file, question, permission, or session event aborts it. It has no recorder, turn instrumentation,
  billing, knowledge, delegation, scheduler, meta-agent, Chrome, resume, attachment, or post-turn hook.
- A terminal event frees the turn slot before persistence finishes. Track finalization
  through the last workspace status write and drain pending writes in `quitAll()`.
  Skip new background checkpoint and scheduler work once shutdown starts.
- On macOS, Claude and Codex share one login PATH probe per app launch. Use
  `providerLaunch` for both detection and turns so MCP children inherit the same
  PATH used to find the CLI. Keep other shell exports out of the app and rebuild
  the sanitized environment per launch. Never source profiles from a worktree.

## Stuck turns

A quiet assistant reply or an outstanding Claude task after two minutes is diagnostic only.
Log counts and result presence without stream content. Retire task IDs on terminal progress or
notification. Finish turn requires a visible reply and an exact live workspace, context and turn
match. Use normal completed finalization once, even if stopping produces an exit error or no exit.

## External manual turns

Keep Desktop and CLI launches on `startManualTurn`. The CLI sink lives in main and broadcasts only external turns. Sequence frames per turn and never depend on an open socket or renderer for completion. Check current project ownership before execution and on acknowledgement replay. Keep prompt bodies out of the control ledger.

Use the chat-scoped recorder projection for external history. Apply the shared visible-text filters after joining deltas. The normal Desktop history handler acknowledges notifications. Gap repair uses a separate snapshot that waits for the specified turn's pending finalization and must never move a terminal turn back to streaming.

For a manual tab resume, verify the session ID and provider against the latest visible turn
before preparation and again at launch. Never inherit another tab's session. A provider
change requires a fresh session. Keep one-shot fork claims on their own validation path.

## External session controls

- The supervisor publishes metadata only. Publish terminal status after the recorder
  commits. An empty live registry alone never means that a turn completed.
- Revalidate workspace, context and turn after consent. Stop can arrive before
  handle readiness. Finish requires visible text and explicit child-service consent.
- External task runs claim the approved saved definition atomically. A busy
  workspace must not turn one-time approval into a deferred queued run.

- Question cards and external answers share a durable claim in migration 0029.
  Check the latest completed manual turn and reserve it before starting the
  ordinary follow-up. An ambiguous startup failure keeps the reservation to
  prevent replay. External callers need the exact question ID, separate
  consent and explicit opt-in to inferred prose. Permission requests,
  sign-in prompts and security decisions must never become automation input.
- Batch turns use the main-only batch guard for durable ownership and cancellation checks.
  Keep them on Codex exec with a minimal environment, a probed restricted filesystem profile
  and no MCP tools. Use the explicit batch question format. Never fall back to ordinary user configuration, a
  PTY, a broad read-only sandbox or approval bypass. A manual Finish cannot satisfy a dependency.
- A manual turn in a batch-owned chat requires a separate native handoff
  confirmation for each request, including ordinary messages and inferred or
  nested answers. Keep cancellation the default. Explain project permissions,
  independent limits and how to stop the manual turn. Confirm before manual
  integration preparation and the durable answer claim, then revalidate.

Remote archive must consult hasWorkspacePendingCompletion. Keep the workspace associated with pending turn writes from registry removal through the final status write, including both startup failure paths. Desktop's sibling check decides whether to show working while another turn is recording. The turn making that decision must still block archive until its own write settles.
