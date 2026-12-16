# Claude Code startup usage and compaction

[Plan](../plans/claude-context-plan.md) · [Review and measurement details](claude-context-review.md)

## Orchestration and tasks completed

Parallel subagents investigated the launch path and meter. A test author reproduced the regressions, two coders handled provider and composer changes, and the lead updated the installer, tested the real CLI against an isolated fixture, integrated the changes and fixed the interrupted display. Independent code review and verification passed.

| Task | Result | Main files |
| --- | --- | --- |
| Verify native loading | Passed with user, project and path-scoped markers | src/main/harness/AGENTS.md and claude-code.test.ts |
| Capture and display first input | Passed, including cache accounting, compaction and interrupted output | src/main/harness/claude-code.ts (336–340, 445–570, 780–838), parser.ts (233–250, 701–756), src/renderer/features/chat/Composer.tsx (224–554, 715), TurnDivider.tsx (34–40) and chat/AGENTS.md |
| Manual Claude compaction preferences | Passed for inherited, 200K, 400K and 1M settings | src/main/settings/schema.ts (179), src/main/harness/turnPreparation.ts (66–74, 99, 220), claude-code.ts (865), src/renderer/features/settings/fields.ts (107) |
| Refresh managed Claude Code | Updated 2.1.220 to 2.1.347 and matched four npm SHA-512 digests | src/main/harness/claudeInstaller.ts (11–42) |

The shared harness and settings contracts only gained fields and a preset list. Adjacent tests cover the changes, including an updated workspace settings fixture. No database migration or IPC channel is required.

## Validation gate results

- `bash ci/harness-gates.sh format lint typecheck` passed.
- `bash ci/harness-gates.sh` exited 0. Formatting, lint, types, 2,249 passing tests with two skipped, production build, dispatch isolation and dependency verification passed. The advisory audit reported 51 existing findings, including 6 critical and 17 high. npm manifests were unchanged.
- Before the fixes, tests reproduced missing input, double pricing when including request-start events, split UTF-8 corruption and an invented zero output. The final focused cases in ChatPanel.test.tsx and the full suite passed. The first full run exposed a test timing issue that was corrected by keeping the simulated stream open for the billing assertions.
- A real Claude Code 2.1.347 process using a loopback fixture emitted a request start with 34 uncached, 567 written and 12,000 cached input tokens before the text response. The parser test separately verifies 12,003 tokens from 3 uncached, 2,000 written and 10,000 cached.
- Playwright verified the pending meter, provider-specific control and persistence after reload in an isolated Electron profile. No production model or live long-context compaction was required.

## Issues and deviations

The runtime uses the native CLI. No separate Agent SDK was added. Partial streaming increases capture size, so the PTY reader now consumes only new bytes in 64 KiB chunks and handles split UTF-8. Older histories containing only aggregate usage lack the first measurement. The CLI owns effective compaction limits.

## Review readiness

Local acceptance criteria passed. Process, settings and installer changes still require human review before merge. No saved Claude configuration, installed CLI or user project settings were modified.
