# Phase 6 live verification · December 30, 2026

**Both remaining findings passed** on macOS with the rebuilt Electron Desktop, Rust debug CLI and MCP server, and Codex 0.180.0-alpha.5.1. This supersedes the two failures in the [earlier live recheck](harness-cli-phase6-live-recheck.md).

## Checkout preflight

Run `9aaedcae-5812-47d3-9dcb-e7de4f574e6d` tested a Harness clone at 0d7add0 with a regular .codex/config.toml and a demo branch with a tracked .codex symlink (Git mode 120000). Planning warned on both. Both items returned codex_project_config with remediation. SQLite had zero workspaces and turns before the positive test. Both repositories retained only their original checkouts. Codex verified both refusals and the absence of workspace IDs via MCP.

## Resumed Codex sessions

Run `a61ce9da-2759-4ec7-9840-6887380349fe` created three worktrees from demo at 84cc68c. SQLite confirmed the three ticket keys.

- W2BT-26921 and W2BT-26918 independently requested input. A denied handoff left zero claims. After approval, the CLI sent a 3,299-byte multilingual answer. Turn `01a2c766-6707-73f9-a89f-0d11d436c9e1` returned the final marker BLUE_END_OK. No retry or launcher patch was required.
- After the answer completed, CLI resume released W2BT-25756. It finished while W2BT-26918 remained open.
- Codex completed nine MCP calls including discovery, answer, wait, resume and status. Turn `01a2c766-df15-7595-8337-d02d6df632be` returned GREEN_END_OK. MCP get_run and CLI status and wait confirmed completion. SQLite recorded five completed Codex turns, two linked answers and no failed turns.

## Scope

The test used disposable clones, live agent sessions and read-only orchestration prompts. Jira metadata was retrieved via Atlassian and supplied to the isolated Desktop copy because acli was unavailable. A temporary local grant and automated dialog responses replaced signed pairing and human clicks. The launcher was byte-identical to the build and checkout logic was unchanged. Signed installation, native Jira access, interactive approvals and Tauri were outside this run. No Jira issues were changed. All three worktrees were clean before shutdown and removal of the temporary instance and data.
