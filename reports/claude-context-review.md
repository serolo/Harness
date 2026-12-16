# Claude Code context review

## Verdict

PASS for local review. The automated code reviewer found one low-severity issue. The interrupted-turn regression now passes.

## What loads at startup

Harness resolves the system CLI first, falls back to the verified managed binary, and runs `claude -p` in the workspace worktree. It inherits Claude configuration, adds a temporary settings overlay and supplies its own prompt additions and MCP servers. The application has no direct TypeScript Agent SDK dependency. See [CLI flags](https://code.claude.com/docs/en/cli-reference) and [instruction discovery](https://code.claude.com/docs/en/memory).

A clean configuration with just copies of this repository's CLAUDE.md and three unscoped rules produced these estimates from Claude Code 2.1.347 with `-p /context` on Opus 5.5.

| Item | Estimated tokens |
| --- | ---: |
| CLAUDE.md | 1.2K |
| architecture.md | 620 |
| conventions.md | 486 |
| security.md | 904 |
| All instruction files | 3.2K |
| Total startup context including tools, system prompt and skills | 16.3K |

These are isolated estimates. Personal settings, memory, plugins, additional tools, Harness guidance, the prompt and resumed history can change the first request. In a second fixture, a local mock Messages endpoint saw one marker each for project instructions, a project rule and a user rule. A rule scoped to an untouched path was absent. No request went to a paid model.

## Findings and resolution

| Severity | Location | Finding and resolution |
| --- | --- | --- |
| Medium | main/harness/parser.ts and renderer/features/chat/Composer.tsx | Visible text underestimated startup. The early coordinator snapshot now sums uncached input, cache reads and writes once. Completed usage replaces it. The first measured input stays visible independently. |
| Medium | renderer/features/chat/Composer.tsx | The most recent usage could predate a compaction. A subsequent boundary now supplies the current total until Claude reports another snapshot. |
| Low | renderer/features/chat/TurnDivider.tsx and Composer.tsx | An interruption before output usage appeared as zero output. The divider now shows input alone and the meter marks output as unknown. |

## Compaction and acceptance evidence

- Claude's [model configuration](https://code.claude.com/docs/en/model-config#compaction-near-400k-on-a-1m-model) explains why a native 1M model can compact near 367K. The isolated CLI showed a 400K window with a 33K reserve. Older versions, saved settings, large startup instructions and resumed conversations can differ.
- With a saved 200K per-model preference, the test CLI inherited 200K and accepted a temporary 1M overlay. A 500K environment override prevailed over a 400K overlay. The app leaves the window unset by default. The meter continues to show model capacity.
- The Electron smoke test saved 400K through Settings, confirmed it was absent on the Codex tab and checked the value after reload. A new Claude chat showed pending usage. The ChatPanel tests verify measured input, billing, interruption and compaction.
- Historical turns with only cumulative billing totals have no recoverable first input. No separate model call or estimate of rule text is added.

## Heightened scrutiny

The local code-review and verifier agents checked process execution, PTY capture, user settings and managed downloads. The temporary overlay uses a closed preset map for manual Claude chats only. No shell interpolation, saved Claude configuration changes, new IPC, renderer privileges or schema changes. The installer still verifies SHA-512 before extraction. Digests match npm metadata for all four supported packages. Native installs on all platforms were not exercised. Human review of these paths remains due before merge.
