# Implementation Report: Full-parity live session activity map

## Plan

`plans/live-session-activity-map-plan.md`

## Orchestration

**Mechanism:** parallel-subagents (agent-teams flag was enabled, but no `TeamCreate` capability was available)

| Agent / role | Task(s) | Outcome |
|---|---|---|
| coder (foundation) | 1–2 | DONE |
| test-author | Independent foundation coverage | DONE |
| deep-dive | Claude/Codex/delegation protocol audit | DONE |
| coder specialists | 3–5 | DONE; changes integrated and completed in the main session |
| frontend-designer | 7–9 | DONE |
| code-review | Heightened-scrutiny review | PASS after Codex/reducer/E2E corrections |
| verifier | Acceptance evidence | COMPLETE; every acceptance criterion has test/E2E evidence |
| spec-writer | Embedded activity revision criteria | DONE |
| coder | Activity tab, safe action classifications, embedded feed | DONE |
| test-author | Independent revision regressions | DONE; caught unsafe legacy-label projection |
| frontend-designer | Narrow-pane layout and icon review | DONE; stacked panel layout adopted |

## Tasks Completed

| # | Task | Status | Notes |
|---|---|---|---|
| 1 | Append provider-neutral activity contract | DONE | Append-only shared types and fidelity metadata |
| 2 | Main lifecycle normalizer | DONE | Privacy sanitizer, dedupe, correlation, terminal finality, orphan cleanup, synthetic user/answer markers |
| 3 | Claude hook and stream observation | DONE | Authenticated per-turn transport, packaged hook, additive overlay, stream fallback, fail-open cleanup |
| 4 | Codex richest structured protocol | DONE | Production uses official app-server v2 over managed bidirectional PTY; explicit legacy exec-json transport remains degraded |
| 5 | Harness workers/raw terminal | DONE | Stable worker correlation; Cursor/raw-terminal reports unavailable |
| 6 | Persistence and replay | DONE | Existing opaque event rows/IPC reused; authoritative event timestamps preserved; no migration |
| 7 | Deterministic board reducer | DONE | Bounded reducer with route, timing, concurrency, fault, context, pulse, and feed semantics |
| 8 | React/SVG map and accessible popup | DONE | Ten stations, responsive SVG, fidelity banner, reduced-motion and focus behavior |
| 9 | Active-context toolbar wiring | DONE | Manual/task scoping, file-tab behavior, transcript exclusion |
| 10 | E2E, docs, review | DONE | Deterministic live-state/isolation/persistence Electron E2E, docs, security review corrections, and complete gate |
| 11 | Embed Activity in Workspace Tools | DONE | First/default tab, selected-context scoping, terminal remains lazy, old dialog path removed |
| 12 | Add safe action details and icons | DONE | Closed classifications, main-process allowlist, two-line feed rows, distinct station icons, independent status |
| 13 | Fit topology and feed side by side | DONE | Exact 50/50 horizontal distribution, viewport-height containment, topology scaling, feed-only overflow |
| 14 | Add live seconds and sanitized command detail | DONE | Running/waiting rows tick every second; shell rows retain a bounded, redacted command summary through live events and replay |
| 15 | Separate external-agent contexts | DONE | Main/Agent N/Worker N tabs, first-seen stable labels, strict event isolation, accessible keyboard navigation |
| 16 | Refine visual identity, timing, cost, and agent detail | DONE | Theme-aware radial topology with icon stations and luminous state rings; one frozen-duration row per operation; honest turn-level estimates; full hover detail; sanitized provider-role agent names |

## Files Changed

- **Created:** `src/main/harness/sessionActivity.ts`, `src/main/harness/sessionActivity.test.ts`
- **Created:** `src/main/harness/claudeActivityObserver.ts`, `src/main/harness/claudeActivityObserver.test.ts`, `src/main/harness/claude-activity-hook.ts`
- **Created:** `src/main/harness/codexActivity.test.ts`
- **Created:** `src/renderer/features/chat/sessionActivityBoard.ts`, `src/renderer/features/chat/sessionActivityBoard.test.ts`
- **Created:** `src/renderer/features/chat/SessionActivityMap.tsx`, `src/renderer/features/chat/SessionActivityMap.test.tsx`
- **Created:** `e2e/session-activity-map.spec.ts`
- **Modified:** shared harness contract, supervisor/recorder, Claude/Codex/Cursor/mock/E2E adapters, delegation broker/service, chat/task/transcript UI and renderer store, packaging config, tests, and nearest `AGENTS.md` files.

## Validation Gate Results

| Gate | Result |
|---|---|
| format | PASS |
| lint | PASS |
| typecheck | PASS |
| tests | PASS (180 files / 1,866 tests after final timing, pricing, and naming regressions) |
| production build | PASS; `out/main/claude-activity-hook.js` is emitted |
| focused Electron E2E | PASS (`e2e/session-activity-map.spec.ts`) |
| dependency audit | ADVISORY findings from the existing lockfile; no feature dependency was added |

## Acceptance Criteria

- [x] Activity is the first/default Workspace Tools tab; the old toolbar/dialog path is removed and Terminal is not mounted until selected.
- [x] Embedded Activity uses an exact 50/50 horizontal split, scales the topology to available height, and prevents outer-panel scrolling; only an overlong Recent activity feed scrolls internally.
- [x] Recent rows provide privacy-safe action detail, distinct category icons, independently visible status/time, and fixed fallbacks for old or unknown classifications.
- [x] Running and waiting rows update once per second and retain seconds after crossing one minute (for example, `2m 05s`); settled rows remain intentionally coarse.
- [x] Shell activity shows the invoked command as a bounded summary with credentials, authorization headers, tokens, URLs, and paths redacted before persistence or rendering.
- [x] External agent and worker activity appears in Main/Agent N/Worker N tabs with Main as the default, strict child-event isolation, stable first-seen labels, counts, active state, and arrow/Home/End keyboard navigation.
- [x] The topology follows the supplied visual direction with a radial field, icon-based stations, ambient/elapsed rings, faint base spokes, animated active routes, provider/model identity, and context/cost detail in the core; every color uses semantic tokens and adapts to both light and dark themes.
- [x] Recent activity projects one row per correlated operation; live durations update each second and completed/failed/cancelled durations freeze permanently at the terminal timestamp, including after the enclosing turn ends.
- [x] Every recent row shows the owning turn's API price when available and explicitly labels it `Turn est.`; unpriced providers/models say `unpriced` because providers do not expose trustworthy per-tool cost.
- [x] Hovering or focusing a recent row exposes its complete sanitized action, detail, status, frozen/live duration, price state, and agent identifier.
- [x] Agent tabs prefer a bounded sanitized provider role (for example `Code Review` or `Gemini`), then a humanized stable identifier, with numbered fallbacks only for opaque IDs.
- [x] Ten stations, routes/pulses/rings, concurrency, faults, agents, context, current action, and folded feed.
- [x] Stable lifecycle correlation, terminal finality, cancellation/error/denial cleanup, and bounded privacy sanitization.
- [x] Claude structured hooks/stream with authenticated private transport, replay rejection, bounded async drain, packaged-path resolution, and additive delegation-hook merging.
- [x] Codex app-server v2 production execution with official hooks/compaction/model/agent/background signals, bounded write-failure handling, passive request denial, and no ambiguous retry. Skills remain honestly unavailable.
- [x] Harness worker lifecycle and raw-terminal unavailable state.
- [x] Selected-context isolation, task/manual ownership, file-tab behavior, and transcript exclusion.
- [x] Live/reloaded persistence through existing event/history paths with no migration.
- [x] Deterministic unit/component/integration/E2E coverage and green gate.

## Issues / Deviations

- Authenticated real-provider sessions were not run in this environment; deterministic structured fixtures and local transports are covered in CI.
- No database migration is required. Rollback removes the writer/UI; older builds retain or ignore opaque `session_activity` rows without destructive schema work.
- Final review found and corrected Claude tool-result classification drift and station-only feed icons; tool completions now retain their originating safe action and every closed action category has a distinct icon.
- Follow-up review/verifier runs for the final tab-and-command revision reached the agent service usage limit after identifying issues. Those findings were fixed, regression-tested, and then validated directly with the complete repository gate and focused Electron E2E.

## Heightened-scrutiny paths touched

- **Claude/Codex process execution:** discrete argv, `shell: false`, managed process-tree cleanup, app-server write failures contained, requests explicitly denied, and negotiation never retried after an ambiguous turn boundary.
- **Private hook transport/temp files:** per-turn random authentication, owner-only material/socket, bounded messages, replay rejection, short timeout, cleanup, passive/no decision channel.
- **Renderer/preload/IPC hardening:** no preload or IPC expansion; sandbox/context-isolation architecture unchanged.
- **Persisted payload privacy:** fixed labels, bounded identifiers, short sanitized provider roles, coarse error classes, and bounded sanitized shell-command summaries only; no prompt/response, raw tool I/O, unredacted commands, paths, URLs, stderr, secrets, or detailed errors.
- **Shared contract:** append-only additions only.
- **Packaging:** dedicated `claude-activity-hook` entry emitted and resolved beside the main bundle rather than from the chunks directory.

## Ready for Review

Ready for review. The complete gate and expanded Electron E2E pass; the final follow-up findings from
independent review and verification were fixed and covered by regressions before the full gate run.
