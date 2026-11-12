# Plan: Full-parity live session activity map

## Ticket / Feature

Add a workflow-map button beside the existing **New chat** and **Chat history** controls in the
center tab bar. The button opens an accessible popup for the selected chat context and visualizes
how that session is working in real time and after reload.

The experience should reach functional parity with
[`alexeyw/lot-map`](https://github.com/alexeyw/lot-map) as inspected at commit
`ee1ce53` (v0.5.3, 2026-11-12), while being reimplemented with Harness's React, SVG, design tokens,
typed event pipeline, and security model. Do not copy upstream source, SVG paths, or artwork. If an
implementer later chooses to copy any non-trivial upstream material, preserve the MIT license and
add the required attribution/notice before merging.

“Full parity” for Harness means:

- Ten stable stations: **You, Model, Memory, Files, Shell, Network, Browser, Agents, Skills, Hooks**.
- Correlated operation start/end state (`running`, `completed`, `failed`, `blocked`, `cancelled`,
  `waiting`) with origin, parent/child relationship, owning agent, and background-task identity.
- Outbound and return pulses, worn/recent routes, elapsed-time rings, concurrent `×N` counts,
  unresolved fault counts, active subagent indicators, current action, and a folded recent feed.
- Context-pressure ring and thresholds, model-switch pulse, context-compaction indication, and
  answer-ready pulse.
- Correct behavior for concurrent operations, subagents, hooks, skills, denied permissions,
  provider errors, background work that outlives a foreground response, cancellation, and replay.
- Live data and persisted history scoped strictly to the currently selected chat context/session.
- Explicit fidelity metadata: full structured tracing where the provider supports it and an honest
  unavailable/degraded state where it does not. Terminal output must never be scraped to fabricate
  activity.

## Affected Files

### Read before implementing

- `.claude/rules/security.md`, `.claude/rules/architecture.md`, and
  `.claude/rules/conventions.md` — process, IPC, renderer, shared-contract, and test gates.
- `src/main/harness/AGENTS.md`, `src/main/delegation/AGENTS.md`, and
  `src/renderer/features/chat/AGENTS.md` — subsystem invariants for provider processes, private hook
  transports, chat scoping, and test coverage.
- `src/shared/harness.ts:91-172` and `src/shared/harness.ts:224-236` — append-only `AgentEvent` and
  provider capability contracts.
- `src/shared/ipc.ts:930-932` and `src/shared/ipc.ts:1021-1117` — existing main-to-renderer event and
  per-turn stream contracts. Reuse these; do not add a parallel visualization IPC channel.
- `src/main/harness/supervisor.ts:93-131`, `src/main/harness/supervisor.ts:416-535` — live-turn
  ownership, event forwarding/persistence, terminal cleanup, and worker evidence insertion.
- `src/main/harness/turns.ts:121-205`, `src/main/db/repos/events.ts:18-99`, and
  `src/main/db/schema.ts:111-123` — opaque event persistence and stable history ordering.
- `src/main/ipc/register.ts:1300-1571`, `src/main/ipc/register.ts:2310-2322`, and
  `src/main/scheduler/index.ts:263-331` — manual stream, history, and scheduled-turn broadcast paths.
- `src/main/harness/parser.ts:255-407` and `src/main/harness/claude-code.ts:186-300` — Claude stream
  parsing and process consumption. The current parser discards tool-use IDs and reduces parent
  tool information to a boolean; lifecycle correlation must retain safe identifiers.
- `src/main/harness/claude-code.ts:746-795`, `src/main/delegation/broker.ts:230-318`, and
  `src/main/delegation/broker.ts:674-699` — temporary Claude settings and the existing authenticated,
  per-turn local hook/broker pattern. Merge observer hooks with worker-routing hooks rather than
  overwriting either overlay.
- `src/main/harness/codex.ts:588-789` — current `codex exec --json` item/request lifecycle. It
  exposes item IDs but currently discards them after mapping transcript events.
- `src/main/harness/raw-terminal.ts:151-235` and `src/main/harness/cursor.ts:55-89` — unstructured
  Cursor fallback; this path must report trace fidelity as unavailable.
- `electron.vite.config.ts:23-39` — packaged main-process entries for a private Claude hook command.
- `src/renderer/features/chat/useChat.ts:39-72` and `src/renderer/stores/chat.ts:14-95` — history
  reconstruction and rendered-turn storage. History currently drops `TurnEventRecord.ts`, so the
  activity event itself needs its authoritative timestamp.
- `src/renderer/features/chat/ChatPanel.tsx:929-960`,
  `src/renderer/features/chat/ChatPanel.tsx:1086-1225`, and
  `src/renderer/features/chat/ChatPanel.tsx:1360-1379` — selected-context derivation, the toolbar
  shown in the ticket image, and the portal/dialog mount point.
- `src/renderer/components/ui/Dialog.tsx:8-83` and
  `src/renderer/components/ui/Dialog.test.tsx:6-28` — existing popup primitive and portal test.
- `src/renderer/features/chat/Transcript.tsx:417-680` — exhaustive transcript renderer; map-only
  events must be explicitly hidden from transcript content.
- `src/renderer/features/chat/Composer.tsx:217-299` — existing context-usage calculations and
  thresholds to share rather than re-derive inconsistently.
- `src/renderer/features/chat/ChatPanel.test.tsx:68-170`,
  `src/renderer/features/chat/ChatPanel.test.tsx:430-494`, and `e2e/chat.spec.ts:72-150` — IPC fakes,
  toolbar behavior, and persisted-history E2E patterns.

### Modify

- `src/shared/harness.ts`
- `src/main/harness/supervisor.ts`
- `src/main/harness/turns.ts`
- `src/main/harness/parser.ts`
- `src/main/harness/claude-code.ts`
- `src/main/harness/codex.ts`
- `src/main/harness/cursor.ts`
- `src/main/harness/raw-terminal.ts`
- `src/main/delegation/broker.ts`
- `src/main/index.ts`
- `electron.vite.config.ts`
- `src/renderer/features/chat/useChat.ts`
- `src/renderer/features/chat/Transcript.tsx`
- `src/renderer/features/chat/ChatPanel.tsx`
- `src/renderer/features/chat/ChatPanel.test.tsx`
- `src/renderer/features/chat/AGENTS.md`
- `src/main/harness/AGENTS.md`
- `src/main/delegation/AGENTS.md`
- Relevant provider, supervisor, delegation, and dialog test files named by the tasks below.

### Create

- `src/main/harness/sessionActivity.ts`
- `src/main/harness/sessionActivity.test.ts`
- `src/main/harness/claudeActivityObserver.ts`
- `src/main/harness/claudeActivityObserver.test.ts`
- `src/main/harness/claude-activity-hook.ts`
- `src/main/harness/codexActivity.test.ts`
- `src/renderer/features/chat/sessionActivityBoard.ts`
- `src/renderer/features/chat/sessionActivityBoard.test.ts`
- `src/renderer/features/chat/SessionActivityMap.tsx`
- `src/renderer/features/chat/SessionActivityMap.test.tsx`
- `src/renderer/features/chat/SessionActivityDialog.tsx`
- `src/renderer/features/chat/SessionActivityDialog.test.tsx`
- `e2e/session-activity-map.spec.ts`

File names may be adjusted to the nearest existing naming convention during implementation, but
the responsibilities and ownership boundaries below must stay separate.

## Ordered Tasks

### Task 1 — Freeze protocol fixtures and append the provider-neutral activity contract

- **What:** Capture sanitized representative fixtures for the installed/supported Claude and Codex
  protocol versions before changing parsers. Append a `SessionActivityEvent` variant to
  `AgentEvent`, plus optional activity-fidelity metadata to `HarnessCapabilities`. Use one stable
  `operationId`, an optional `parentOperationId`, one of the ten station categories, lifecycle
  status, authoritative `at` time, fixed/bounded label, source, agent identity/type, background
  marker, model/context metadata, and a bounded error class. Add optional marks for model switch,
  context compaction, and answer readiness.
- **Pattern:** Follow the append-only union/interface style at `src/shared/harness.ts:91-172` and
  `src/shared/harness.ts:224-236`. The event must be JSON-serializable and import-safe in main and
  renderer. Define explicit protocol-version/fidelity tests rather than assuming locally observed
  event shapes are permanent.
- **Gotcha:** Do not include prompts, assistant text, raw tool inputs/results, shell commands, file
  paths, URLs/hosts, hook payloads, stderr, permission reasons, or refusal/error messages. Labels
  come from an allowlist/classifier, strip control/bidi characters, and have a hard length cap.
  `at` belongs in the event because `historyToTurns` currently discards the event envelope's `ts`.
- **Validate:** Run
  `node scripts/vitest-electron.mjs run src/main/harness/sessionActivity.test.ts src/main/harness/parser.test.ts src/main/harness/codex.test.ts`.

### Task 2 — Build the fail-open main-process lifecycle normalizer

- **What:** Implement one provider-neutral normalizer/tracker in `sessionActivity.ts`. It should
  classify structured provider and Harness events into the ten stations, sanitize every record,
  correlate start/terminal pairs, retain parent/agent/background ownership, deduplicate repeats,
  tolerate terminal-before-start ordering, and close orphaned operations on interruption, process
  failure, start failure, and normal turn completion. Emit synthetic **You** and answer-ready marks
  at the supervisor boundary so they use the same clock as provider activity.
- **Pattern:** Compose it into `HarnessSupervisor` beside existing event forwarding at
  `src/main/harness/supervisor.ts:416-535`; forward normalized events through the existing sink and
  persist them through `TurnRecorder.record` (`src/main/harness/turns.ts:121-152`). Keep the
  provider adapters responsible only for supplying structured observations.
- **Gotcha:** Observability is fail-open: observer/classifier/persistence errors may suppress a map
  update and log a bounded diagnostic, but must never block, fail, delay, authorize, or change the
  underlying provider/tool/turn. Never synthesize success when a terminal signal is unknown. Give
  background operations an explicit `waiting`/`running` state until their actual notification.
- **Validate:** Unit-test success, error, denial, cancellation, duplicate messages, out-of-order
  messages, nested subagents, concurrent same-station work, background work after answer-ready,
  orphan cleanup, and sanitization with
  `node scripts/vitest-electron.mjs run src/main/harness/sessionActivity.test.ts src/main/harness/supervisor.test.ts src/main/harness/turns.test.ts`.

### Task 3 — Add complete Claude hook and stream observation

- **What:** Add a main-only, per-turn Claude activity observer using the security shape already used
  by the delegation broker: authenticated local endpoint, owner-only temporary material, bounded
  messages, short timeouts, and cleanup on every terminal/start-failure path. Package a minimal hook
  command entry and merge it into the temporary `--settings` overlay. Observe the Claude events
  needed for parity: session/user prompt, pre/post tool (success/failure), permission request/denial,
  subagent start/stop, stop/failure, pre/post compact, pre/post model switch, and session end. Retain
  safe stream IDs (`tool_use.id`, `tool_use_id`, parent IDs) as fallback/correlation evidence.
- **Pattern:** Mirror `src/main/delegation/broker.ts:230-318` and the packaged hook entry pattern at
  `src/main/delegation/broker.ts:674-699`. Extend the runtime settings merge around
  `src/main/harness/claude-code.ts:746-795`; do not mutate user/project/global Claude settings.
  Prefer official Claude lifecycle hooks and structured stream fields over inference.
- **Gotcha:** The observer is passive and cannot approve/deny/modify tool calls. Bind the endpoint
  and secret to one turn, reject replay/oversize/unknown messages, and do not write secret hook
  fields to logs or SQLite. Preserve existing worker `PreToolUse` routing hooks when adding observer
  hooks. Subagent hook messages must carry safe agent ID/type and parent correlation without their
  prompts or output.
- **Validate:** Add fake-hook and fake-provider tests for every lifecycle event, hostile payload,
  auth failure, timeout, cleanup, overlay merging, and packaged entry resolution. Run
  `node scripts/vitest-electron.mjs run src/main/harness/claudeActivityObserver.test.ts src/main/harness/claude-code.test.ts src/main/harness/parser.test.ts`.

### Task 4 — Upgrade Codex observation to the richest supported structured protocol

- **What:** First map current `item.started`/`item.completed`, request, error, model, compaction, and
  agent records while preserving `item.id` correlation in `src/main/harness/codex.ts:588-876`.
  Then prove whether the supported `codex exec --json` version exposes all parity signals. For any
  missing subagent, permission, hook/skill, background, or model-switch lifecycle, move the adapter
  to the official Codex app-server protocol (or add an app-server-backed execution path) instead of
  guessing from text. Preserve the existing `AgentHarness` interface, sandbox policy, resume/fork
  semantics, authentication detection, interruption, and process-tree cleanup.
- **Pattern:** Use contract tests with captured official protocol fixtures and keep protocol
  translation inside the Codex adapter. The supervisor still owns normalization, persistence, and
  terminal cleanup. Report the resulting fidelity through the appended capability field.
- **Gotcha:** This is the main scope/compatibility risk. Do not claim full fidelity until tests show
  the supported Codex version emits each required lifecycle. Never parse assistant/terminal text to
  fill gaps. Preserve argument arrays and `shell: false`; no new renderer or preload authority.
- **Validate:** Add protocol negotiation/version tests, start/end correlation tests, approval
  denial, nested agent, background task, model/compaction, disconnect, malformed message, interrupt,
  and legacy-fallback tests in `codexActivity.test.ts` and existing Codex suites. Run
  `node scripts/vitest-electron.mjs run src/main/harness/codex.test.ts src/main/harness/codexActivity.test.ts src/main/harness/supervisor.test.ts`.

### Task 5 — Instrument Harness-owned workers and declare raw-terminal limits

- **What:** Emit correlated **Agents** lifecycle records from the delegation broker around each
  queued/invoked Gemini/Kimi worker using the existing invocation ID. Map the existing sanitized
  terminal evidence to completed/failed/cancelled status and retain background identity. Add
  explicit `none`/degraded activity fidelity to Cursor/raw-terminal capability reporting.
- **Pattern:** Place the start record near request acceptance/invocation at
  `src/main/delegation/broker.ts:424-558` and the matching terminal record beside evidence emission
  at `src/main/delegation/broker.ts:560-594`. Flow records through the supervisor rather than adding
  a second renderer event path.
- **Gotcha:** Do not add prompt, source, generated code, stderr, private path, or worker output to
  activity events. Cursor's terminal bytes remain transcript/terminal content only; the map should
  show a clear “structured activity unavailable for this provider” state.
- **Validate:** Run
  `node scripts/vitest-electron.mjs run src/main/delegation/broker.test.ts src/main/harness/cursor.test.ts src/main/harness/raw-terminal.test.ts`.

### Task 6 — Persist and replay lifecycle data with no schema or IPC expansion

- **What:** Verify `session_activity` events traverse manual streams, scheduler broadcasts, recorder
  persistence, and `chat:history` without special cases. Preserve each event's own `at` timestamp
  during live updates and history reconstruction. Add backward-compatible tests for histories with
  no activity events, interleaved old/new events, unknown future station/status values, corrupt
  rows, and same-millisecond ordering.
- **Pattern:** Reuse `turn:event`, per-turn stream frames, and the opaque JSON events table. Keep
  `src/shared/ipc.ts` unchanged unless implementation evidence proves the existing contract cannot
  carry the appended `AgentEvent` (it should not require a change).
- **Gotcha:** No database migration is planned: `events.kind` plus `payload_json` already accepts the
  new variant. Rollback/back-compat note: an older build may retain/ignore the opaque rows; removing
  the new writer and UI stops the feature without destructive DB work. A newer build must render old
  sessions as “no recorded activity,” not as an error.
- **Validate:** Run recorder/repository/IPC/scheduler history tests, including reload while an
  operation is running:
  `node scripts/vitest-electron.mjs run src/main/db/repos/events.test.ts src/main/harness/turns.test.ts src/main/ipc/register.test.ts src/main/scheduler/index.test.ts`.

### Task 7 — Implement the deterministic board reducer

- **What:** Create a pure renderer reducer that consumes only the selected context's ordered
  `SessionActivityEvent`s and current time. Derive station counts/status, outbound/return pulses,
  active and worn routes, 60-second and 10-minute clock rings, fault counts until the next user
  message, active subagent dots, context pressure (amber at 70%, red at 90%), model-switch and
  answer-ready pulses, current action, and the newest-first folded feed of the last 16 entries.
  Match lot-map's main-route retention (last seven, held for 40 seconds and faded for 20 seconds),
  concurrency, and background-task semantics.
- **Pattern:** Keep all time/state semantics in `sessionActivityBoard.ts`; the React/SVG component is
  a deterministic projection. Share context calculations/thresholds with the Composer's existing
  logic rather than creating a second definition. Inject `now` for tests and use stable event keys.
- **Gotcha:** Reducer input must be scoped from `contextTurns` at
  `src/renderer/features/chat/ChatPanel.tsx:929-960`, never from the workspace-wide store. Handle
  duplicate/out-of-order records and incomplete histories without negative durations or stuck
  animation. Bound retained data to the latest 80 records plus unresolved operations.
- **Validate:** Table-test every parity behavior with fake time in
  `src/renderer/features/chat/sessionActivityBoard.test.ts`, including tab isolation, reload,
  concurrent same-station operations, nested agents, fault reset, route expiration, and long-lived
  background work.

### Task 8 — Build the full React/SVG map and accessible popup

- **What:** Implement the ten-station radial map with a central Harness/session node, animated
  routes/pulses/rings, station labels/counts/status, subagent dots, context ring, current action,
  fidelity banner, and folded recent feed. Create a responsive dialog that remains usable in the
  current center pane, at narrow sizes, and under reduced-motion/high-contrast preferences.
- **Pattern:** Use Harness design tokens and `lucide-react`; create the diagram in first-party React
  and SVG with CSS animations. Reuse `Dialog.tsx` as the portal/overlay primitive, adding explicit
  title/description linkage, a close button, Escape handling, initial focus, focus return, and focus
  containment where the shared primitive does not already supply them.
- **Gotcha:** Do not install a graph/visualization package and do not copy lot-map SVG paths. Motion
  is supplementary: paused/reduced motion must still expose operation state as text and icons.
  Use `aria-live` only for bounded status summaries so high-frequency events do not spam assistive
  technology. The feed and map must not reveal any content excluded by Task 1.
- **Validate:** Component tests should cover all ten stations, each status, timing classes, fidelity
  states, feed folding, close/Escape/outside behavior, focus trap/return, reduced motion, and
  responsive layout. Run
  `node scripts/vitest-electron.mjs run src/renderer/features/chat/SessionActivityMap.test.tsx src/renderer/features/chat/SessionActivityDialog.test.tsx src/renderer/components/ui/Dialog.test.tsx`.

### Task 9 — Wire the toolbar button to the active chat context

- **What:** Add an icon button at `src/renderer/features/chat/ChatPanel.tsx:1209-1224`, visually at
  the same level as New chat and History in the supplied screenshot. Open the dialog for the active
  chat/task tab, update it live as events arrive, and switch its data immediately when the user
  changes contexts. Disable it or show a purposeful empty state when a file tab is selected. Add an
  explicit `session_activity` null case in `Transcript.tsx` so map-only protocol records never
  render as transcript cards or pollute activity grouping/search/copy behavior.
- **Pattern:** Derive data from `contextTurns`; keep dialog-open state local to `ChatPanel`. Follow
  the existing toolbar button styling and `data-testid` conventions. No new global store is needed
  unless profiling shows a demonstrated problem.
- **Gotcha:** Scheduled `task:` contexts are synthetic and own turns by ID; manual contexts own
  turns by `contextId`. Preserve the distinction at `ChatPanel.tsx:933-958`. Closing/renaming tabs,
  clearing history, new-chat creation, and session recovery must not leak stale map state.
- **Validate:** Extend `ChatPanel.test.tsx` for placement, accessible name, active-tab scoping,
  manual/task/file tabs, live events, replay, new chat, clear/close, dialog focus/close behavior, and
  no transcript card. Run
  `node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel.test.tsx src/renderer/features/chat/SessionActivityDialog.test.tsx`.

### Task 10 — End-to-end proof, documentation, and heightened-scrutiny review

- **What:** Add an E2E fake provider that emits deterministic overlapping model/file/shell/agent/
  hook lifecycle plus model/context/compaction/error signals. Prove live animation state, terminal
  transitions, background work after answer-ready, tab isolation, persistence, app reload, and
  historical reconstruction. Document the lifecycle contract, privacy exclusions, provider
  fidelity matrix, no-schema-migration rollback, and fail-open behavior in the nearest AGENTS files.
- **Pattern:** Extend the existing deterministic mock/Electron pattern in `e2e/chat.spec.ts:72-150`;
  do not make E2E depend on authenticated Claude/Codex installations or wall-clock animation races.
- **Gotcha:** The final review must explicitly name these heightened-scrutiny areas: Claude/Codex
  process execution, private hook transport/temp files, renderer/preload/IPC hardening, persisted
  payload privacy, and shared-contract append-only compliance. Inspect the final bundled app to
  prove the hook entry is included and executable from the packaged path.
- **Validate:** Run the focused E2E, then the complete gate:

  ```sh
  npx playwright test e2e/session-activity-map.spec.ts
  bash ci/harness-gates.sh
  ```

## Execution Strategy

- **Complexity:** High. This is a cross-cutting observability feature spanning provider protocols,
  process/hooks, shared contracts, persistence/replay, and a timing-heavy accessible visualization.
- **Task shape:** Tasks 1-2 are the sequential foundation. After that, Claude (Task 3), Codex
  (Task 4), Harness workers/raw terminal (Task 5), and renderer reducer/components (Tasks 7-8) can
  proceed in parallel against the frozen contract. Tasks 6, 9, and 10 integrate and verify them.
- **Pattern:** Prompt-chaining for contract → observers → reducer → UI, with parallel specialists
  for independent provider/renderer modules, then evaluator-optimizer passes over fidelity,
  privacy, and timing edge cases.
- **Agents:** coder for the foundation and integration; separate coder ownership for Claude,
  Codex, and delegation/provider modules; frontend-designer for renderer production; test-author for
  independent reducer/protocol/E2E coverage; code-review for the named heightened-scrutiny review;
  verifier for acceptance evidence before completion.
- **File ownership:** The foundation owner alone changes `src/shared/harness.ts`,
  `sessionActivity.ts`, `supervisor.ts`, and `turns.ts`. The Claude owner changes parser/Claude/hook
  files and `electron.vite.config.ts`; the Codex owner changes Codex files only; the delegation owner
  changes broker/Cursor/raw-terminal files only; the renderer owner changes board/map/dialog/chat
  production files only; the test author owns new/extended tests and E2E. Integration changes to
  `ChatPanel.tsx`, `main/index.ts`, and AGENTS files happen after parallel work is reconciled.
- **Rationale:** Provider adapters and the UI are independent once the contract is frozen, while
  clear ownership avoids conflicts in an already dirty working tree. Independent test authorship
  and verification reduce the risk of self-confirming protocol and animation assumptions.

## Execution Bounds

- Preserve every pre-existing dirty-tree change. Never revert or rewrite unrelated user work; patch
  around relevant in-progress changes in shared/harness, supervisor, provider, and chat files.
- Do not add provider capabilities by parsing prompts, assistant responses, terminal output, or
  arbitrary tool payloads. If a structured lifecycle is absent, stop that provider task after two
  evidence-backed protocol approaches and report the concrete parity blocker.
- Do not install, authenticate, upgrade, or reconfigure Claude Code/Codex/Cursor globally. Protocol
  validation must use checked-in sanitized fixtures and local fake processes.
- Do not mutate Claude project/global settings. Temporary observer configuration is per turn and is
  removed on success, failure, interruption, crash, and app shutdown.
- Do not add a renderer-callable hook/broker capability, expose Node/Electron globals, weaken
  `sandbox`/`contextIsolation`, or bypass the typed IPC error boundary.
- Do not add a database migration unless implementation evidence invalidates the existing opaque
  event design. Any later schema proposal requires a separate migration and rollback review.
- Performance budgets: normalize in O(1) per event; retain no more than 80 settled activity records
  plus unresolved operations per displayed context; animate with transforms/opacity; pause visual
  animation when the dialog is closed or the app is hidden.

## Validation Gate

Focused validation is listed per task. Before marking implementation complete, run:

```sh
node scripts/vitest-electron.mjs run src/main/harness/sessionActivity.test.ts
node scripts/vitest-electron.mjs run src/main/harness/claudeActivityObserver.test.ts src/main/harness/codexActivity.test.ts
node scripts/vitest-electron.mjs run src/renderer/features/chat/sessionActivityBoard.test.ts src/renderer/features/chat/SessionActivityMap.test.tsx src/renderer/features/chat/SessionActivityDialog.test.tsx
node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel.test.tsx
npx playwright test e2e/session-activity-map.spec.ts
bash ci/harness-gates.sh
```

The verifier must also capture behavior evidence for one full-fidelity Claude session, one
full-fidelity Codex session, one persisted/reloaded session, one concurrent subagent/background
session, and one explicit raw-terminal degraded state. Authenticated-provider evidence may be run
manually in a configured development environment, but deterministic fixture coverage remains
mandatory in CI.

## Acceptance Criteria

- [ ] A workflow-map button appears beside New chat/History at the level shown in the supplied
  screenshot and opens/closes an accessible, responsive popup with correct focus behavior.
- [ ] The popup renders all ten stations and the full parity behavior: start/return pulses, active
  and worn routes, 60-second/10-minute clocks, `×N` concurrency, fault counts, subagent/background
  identity, current action, context ring, model/compaction/answer pulses, and folded 16-entry feed.
- [ ] Every operation has a stable correlated lifecycle and accurate parent/agent/background
  ownership; concurrency, out-of-order messages, denial, error, cancellation, interruption, and
  orphan cleanup cannot leave false running/success states.
- [ ] Claude uses official structured hooks/stream fields for full lifecycle fidelity without
  overwriting delegation hooks or mutating persistent provider settings.
- [ ] Codex uses the richest supported official structured protocol; full fidelity is not claimed
  until protocol fixtures prove all required lifecycle signals. Any genuinely unsupported provider
  state is visible and documented rather than inferred from text.
- [ ] Harness-owned Gemini/Kimi worker calls appear as correlated Agents operations without exposing
  prompts, source, output, paths, or stderr; Cursor/raw-terminal explicitly reports structured
  activity unavailable.
- [ ] The open map always follows the selected manual/task chat context, never includes another
  context's events, handles file tabs deliberately, and resets correctly on close/clear/new chat.
- [ ] Activity streams live and replays after app restart through the existing typed event/history
  paths; old histories without activity remain usable and require no database migration.
- [ ] Map-only events do not render in, group with, search, or copy as transcript content.
- [ ] Activity payloads contain no prompt/response content, raw tool I/O, commands, paths, URLs,
  hook secrets/payloads, stderr, or detailed error/refusal reasons; all labels and IDs are bounded
  and sanitized.
- [ ] Observer failure cannot affect provider execution, permissions, tool behavior, turn outcome,
  or renderer hardening. Private hook transport/temp files are authenticated, owner-only, bounded,
  and cleaned on every path.
- [ ] Reducer/component/protocol/integration/E2E tests exercise the new behavior; complete gate is
  green; shared changes are append-only; named security/process/IPC review and independent verifier
  both pass with recorded evidence.
