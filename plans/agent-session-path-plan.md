# macOS agent session PATH

## Execution Strategy

Sequential single-agent work following the root and harness AGENTS.md and process execution rules.

1. Reproduce Finder PATH loss with an isolated login profile, a Claude fixture and a Wizard child. Validate with the focused Claude adapter test before editing production code.
2. Share the workspace login PATH probe for Claude and Codex MCP sessions. Use the same environment for CLI lookup, authentication and launches. Validate with the provider and workspace tests.
3. Document the inheritance boundary and review process execution. Validate with bash ci/harness-gates.sh.
