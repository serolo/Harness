# Claude Code context and compaction

## Ticket / Feature
Verify native instruction loading, show the first request's real input and expose the native compaction setting. Update the managed CLI.

## Affected Files
### Read before implementing
- src/main/harness/AGENTS.md, src/renderer/features/chat/AGENTS.md and .claude/rules (the .Codex/rules directory is absent).
- src/main/harness/claude-code.ts lines 381–410 and 795–931 launch from the worktree with additive settings. src/main/harness/parser.ts lines 220–346 and 682–715 normalize coordinator usage.
- src/renderer/features/chat/Composer.tsx lines 222–305, 392–506 and 649–665 handle context and live pricing.
- src/main/harness/claudeInstaller.ts lines 11–40 pin native assets. src/main/harness/turnPreparation.ts lines 89–92 and 202–210 snapshot manual options.
### Modify
- The above provider, composer and installer files, shared/harness.ts and shared/settings.ts (append only), main/settings/schema.ts, renderer/features/settings/fields.ts, adjacent tests and subsystem agreements.
### Create
- Implementation and review reports in reports/.

## Ordered Tasks
1. Reproduce the missing startup input and stale compaction cases with tests. Verify native loading with isolated Claude Code 2.1.347 and /context. Keep instruction discovery native. Run node scripts/vitest-electron.mjs run src/main/harness/parser.test.ts src/renderer/features/chat/ChatPanel.test.tsx.
2. Request partial messages. Accept only coordinator message_start input plus both caches as context_usage with Usage.inputOnly set to true. Ignore partial content, preserve completed calls and skip provisional inputs for live pricing. Distinguish pending/estimated usage, retain the first observed Claude request input separately and use boundary postTokens until newer usage. Preserve capacity semantics. Run the tests in step 1 plus src/main/harness/claude-code.test.ts.
3. Mirror the Chrome user setting for manual Claude only. Expose agent.claudeAutoCompactWindow with inherit, 200k, 400k and 1m presets. Map explicit values to numeric autoCompactWindow in the existing temporary settings overlay. Inherit by default. Keep raw opts, saved Claude files and other providers out of it. Run node scripts/vitest-electron.mjs run src/main/settings/index.test.ts src/main/harness/turnPreparation.test.ts src/main/harness/claude-code.test.ts src/renderer/features/settings/SettingsPanel.test.tsx.
4. Pin 2.1.347 and each official npm SHA-512 digest. Keep system-first resolution. Run node scripts/vitest-electron.mjs run src/main/harness/claudeInstaller.test.ts.

## Execution Strategy
- Cross-cutting provider and renderer changes with heightened scrutiny for process settings and installer integrity. Use evaluator-optimizer with parallel subagents.
- Test-author owns tests, coder owns provider, settings and shared types, second coder owns composer. Lead coordinates, verifies CLI and integrates. Code-review and verifier independently assess results.
- The test and UI responsibilities are separate from the provider implementation. No new IPC or migration.

## Execution Bounds
30 minutes or 40 planning calls. Stop planning after ten minutes without evidence or two failures on a required dependency.

## Validation Gate
Run bash ci/harness-gates.sh format lint typecheck and bash ci/harness-gates.sh.

## Acceptance Criteria
- Native worktree rules load according to scope. No duplicated rules or extra request.
- Coordinator context reflects cached input and first measured request without inflating billing. Compaction replaces stale snapshots.
- Claude-only opt-in windows preserve native defaults and model capacity. Four managed downloads verify against the new version.
- All blocking gates pass.
