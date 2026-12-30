# Harness CLI on macOS

In a signed release build, open **Settings → Advanced → Developer tools**. Choose **Install CLI**, then **Enable access**. Include `~/.local/bin` in PATH or invoke the link by its full path. After moving Harness, use Install CLI again to repair the link. A conflicting command owned by someone else must be moved separately.

```sh
harness doctor --json
harness pair --label "Local automation" --scope metadata --scope register
harness project add "$HOME/src/example" --request-id example-add-1 --json
harness project list --json
harness project get PROJECT_ID
```

Compare the six digits in the terminal with Desktop and check the requested access before accepting. Pairing defaults to 24 hours. Use `--expires-in` with seconds from 60 to 2592000. Repeat `--project ID` to include existing projects. Metadata alone with no IDs grants an empty list. Registering an approved repository adds its ID to the grant. The CLI stores one credential per host and profile in Keychain. Pairing again replaces the local credential. Refresh clients in Settings and revoke old grants. Disable access to stop the listener and revoke all grants. Uninstalling the link alone does not revoke grants.

Use a canonical local Git checkout with a .git directory. Clone supports HTTPS GitHub URLs and a new direct child of the projects directory under the configured Harness root. Example using the default root:

```sh
harness project clone https://github.com/OWNER/REPO "$HOME/harness/projects/REPO" --request-id clone-1
```

Removal requires the remove scope and project ID grant. Run `harness project remove PROJECT_ID` after archiving active workspaces. Desktop confirms each registration, clone and removal. Removal leaves files and history intact.

## Workspaces

Pair again to add permissions. Request only the scopes you need. This example uses the project ID from `harness project list` and the workspace ID returned by creation.

```sh
harness pair --label "Workspace automation" --project "$PROJECT_ID" --scope metadata --scope workspace --scope archive
harness workspace list --project "$PROJECT_ID" --json
harness workspace create --project "$PROJECT_ID" --base main --branch fix-login --name "Login fix" --no-setup --request-id login-1 --json
harness workspace get "$WORKSPACE_ID" --project "$PROJECT_ID"
harness workspace open "$WORKSPACE_ID" --project "$PROJECT_ID"
harness workspace archive "$WORKSPACE_ID" --project "$PROJECT_ID" --timeout 90
```

- Metadata permits list and get. Workspace access permits create and open. Only open selects the workspace in Desktop.
- Choose one source. Use `--base REF` with an optional `--branch NAME`, `--jira KEY_OR_URL` with an authenticated ACLI, or `--pr NUMBER` for an open same-repository GitHub PR. Before approving a PR, review the repository, full commit SHA and setup steps in Desktop. Desktop checks the PR again after approval and verifies the fetched commit before checkout. If the head changes, request a new preview. Forks are refused. These sources create isolated worktrees. Use `--current` alone to work in the project checkout.
- Add `--scope setup` when pairing to run project defaults or select up to 12 saved scripts with repeated `--setup NAME`. Use `--ready-port PORT` to wait for the last named script on loopback. Omitting setup uses defaults. Explicit `--no-setup` skips scripts and restricts Git hooks and helpers. Configured Git filters can block restricted operations.
- Creation waits by default with a 660-second timeout. Use `--jsonl` for bounded progress and the final result or `--json` for the final result alone. If setup stops after creation, inspect the returned workspace ID and remediation in Desktop. Reusing the request ID avoids replaying setup.
- Archive requires separate archive access and setup access for configured archive scripts. Check the dirty paths, processes and removal target in Desktop before approving. Approval expires after 60 seconds. After a denial or a stale preview, retry with the same request ID to see a fresh preview. If the archive already started and returns `outcome_unknown`, inspect the workspace before taking any further action. The project checkout is retained.

## Chats and instructions

Pair with the project that owns the workspace. The example uses `jq` to capture IDs. Desktop asks for approval before each mutation.

```sh
harness pair --label "Chat automation" --project "$PROJECT_ID" --scope metadata --scope chat --scope submit --scope history
harness chat list --workspace "$WORKSPACE_ID" --json
CHAT_ID=$(harness chat create --workspace "$WORKSPACE_ID" --name Review --agent claude --json | jq -er .data.chatId)
TURN_ID=$(printf '%s\n' 'Review the changes and suggest tests.' | harness chat send --chat "$CHAT_ID" --stdin --request-id "review-$CHAT_ID-1" --json | jq -er .data.turnId)
harness session status --turn "$TURN_ID" --json
harness chat history --chat "$CHAT_ID" --last 10 --json
```

- `metadata` allows list, get and session status. Use `harness chat get --chat "$CHAT_ID"` to check the name, provider and whether the chat has a session. Chat commands exclude scheduled tasks. Session status accepts both manual and scheduled turn IDs.
- `chat` allows create, rename, fork and close. Use `chat rename --chat ID --name NAME`, `chat fork --chat ID --turn TURN_ID` for an eligible completed Claude or Codex turn, or `chat close --chat ID` for an idle tab. Closing detaches the history.
- `submit` allows one positional message or stdin. Prefer stdin for private or multiline text. The limit is 64 KiB of plain UTF-8. Slash commands are unsupported. Use an installed, authenticated agent such as `claude` or `codex` and optionally a compatible catalog model. Desktop resumes the session with its original provider, even when the workspace default differs. Explicitly changing providers in Desktop starts a new session and sends a bounded excerpt of the visible conversation to the selected provider.
- A returned turn ID means Desktop accepted the message. The agent continues after the CLI exits. Check status again for completion. Busy chats return a conflict instead of queuing. Reuse the same request ID and payload for retries. Inspect the chat before resubmitting an unknown outcome.
- `history` allows saved user and assistant text without clearing notifications. Use `--last 1` through `--last 100` and pass `nextCursor` as `--cursor` for older pages. Each page is chronological. The host reserves 900 KiB for turn data and refuses a single turn larger than that budget.

## Automation

- Use `--json` or `--jsonl` for one machine-readable result. Check the exit status. Invalid CLI syntax prints Clap diagnostics to stderr. Use `--no-start` to prevent launching Desktop.
- Reuse the same request ID and parameters for retries within seven days. A timeout can leave an approved operation running. Inspect Desktop before retrying. On `outcome_unknown`, check project list and the filesystem before taking further action. Failed clones can leave a partial checkout.
- Exit codes include 2 for invalid input, 3 for denied access, 4 for missing resources, 5 for conflicts, 6 for timeouts, 7 for unavailable or incompatible hosts and 1 for other failures.
- Desktop serves the default profile. Other profile names never fall back to default. The socket and server metadata are under `~/.harness/control`. Pairing labels identify grants, not authenticated application identities.

## Development

The Rust workspace builds a single native executable. Live connections require a packaged app signed by the Apple team selected at CLI compile time via APPLE_TEAM_ID with bundle identifier com.serolo.harness. Release workflows supply the team ID. Run from the repository root:

```sh
(cd crates && cargo test --workspace --locked && cargo build --locked --bin harness)
HARNESS_TEST_CLI="$PWD/crates/target/debug/harness" node scripts/vitest-electron.mjs run src/main/control
```

The tests isolate the socket, bypass Keychain and the bundle identity check in debug fixtures, and exercise the v1 handshake. Electron owns project and workspace writes. The Tauri development adapter supports doctor, project list and workspace and chat list/get against synthetic grants. It has no access to production data. A production Tauri listener, live credential migration and MCP tools are outside this build.

## Phase 4 — Follow work and respond

Pair with the relevant project and the scopes below. Desktop checks project access on each poll. The following examples use shell variables for IDs returned by earlier commands.

```sh
harness session wait --turn "$turn" --json
harness session watch --turn "$turn" --jsonl
harness watch --workspace "$workspace" --jsonl --cursor "$cursor"
harness operation watch --operation "$request" --jsonl
```

These commands need `observe`. For creation, supply a unique `--request-id` to workspace create and watch that request from the same paired client after Desktop accepts it. Watch streams metadata only. Use `--json` for one watch page. Save the last processed cursor for the same target. On `resync_required`, replace local state from the following snapshot. Ctrl-C or timeout detaches the observer and leaves the work running. Wait defaults to 600 seconds. For a completed chat turn with an outstanding structured question, status, wait and watch report `needs_input` with the same `questionId`. Use `question list` to read the options. Once answered, the original turn reports `completed`. Monitor the new turn returned by `question answer` for the reply.

- `session stop --turn ID` interrupts that exact manual turn. `session finish --turn ID` keeps its visible answer and may stop child services. Each requires its own scope (`stop` or `finish`) and Desktop confirmation.
- `question list --chat ID` needs `questions`. To respond with the `answer` scope, pipe an ordered JSON array to `question answer --question ID --stdin`. For example, `[{"choices":[0]},{"text":"Use staging"}]` selects the first option for item one and supplies text for item two. Use one entry per item and at most 4096 characters per text answer. Add `--include-inferred` to both calls for prose questions. Desktop confirms the follow-up. If another client answered first, refresh the chat.
- `task list --workspace ID` and `task status --task ID` need `tasks`. With `run`, use `task run --task ID` to request a confirmed run of an existing definition. Busy workspaces reject the run. Scheduling remains in Desktop.

### Monitor a saved task

Use the returned `turnId` with session status, wait or watch. This example uses the `run` and `observe` scopes and a saved task ID.

```sh
result=$(harness task run --task "$TASK_ID" --json) || exit 1
turn=$(printf '%s\n' "$result" | jq -r '.data.turnId // empty')
if [ -n "$turn" ]; then
  harness session wait --turn "$turn" --json
fi
```

Scheduled turns omit `chatId`. Monitor the current turn before retrying a task. Once a new run replaces the saved turn ID, the previous ID is no longer available through session commands. Stop and Finish remain limited to manual chat turns. For a run that returns only a `runId`, use `harness task status --task "$TASK_ID" --json` with the `tasks` scope. A run ID alone does not identify a session turn.

## Connect an MCP client

The same executable runs a local stdio server with `harness mcp`. Install the signed launcher and enable CLI access first. Run `command -v harness` in Terminal and use that absolute path in your client. Open Desktop and pair from Terminal before starting the client. MCP cannot pair itself.

For read-only discovery, replace the project ID below with one from Desktop. Without a project grant the list can be empty.

```sh
HARNESS="$HOME/.local/bin/harness"
"$HARNESS" pair --label "Local MCP" --project "$PROJECT_ID" --scope metadata
"$HARNESS" doctor --json
```

MCP and the CLI share the current Desktop profile's grant. Pairing again replaces that profile's credential for both. Each local client using the same profile can request the same tools. Choose only the scopes you intend to share.

### Claude Code

Run in the project where you want to use Harness. This stores a local entry for that project.

```sh
claude mcp add --scope local harness -- "$HARNESS" mcp
claude mcp list
```

### Codex

```sh
codex mcp add harness -- "$HARNESS" mcp
codex mcp list
```

### Other stdio clients

For clients using the mcpServers configuration format, replace the example path with your own. Use a literal absolute path since GUI clients may skip shell expansion.

```json
{
  "mcpServers": {
    "harness": {
      "command": "/Users/yourname/.local/bin/harness",
      "args": ["mcp"]
    }
  }
}
```

### Tools and permissions

| Grant | Tools |
| --- | --- |
| `metadata` | `list_projects`, `list_workspaces`, `list_chats`, `get_turn` |
| `register` | `add_project` |
| `workspace` | `create_workspace` (setup scripts also require `setup`) |
| `chat` | `create_chat`, `rename_chat` |
| `history` | `get_chat_history` |
| `submit` | `send_message` |
| `observe` | `get_operation`, `wait_for_turn` |
| `stop` | `stop_turn` |
| `questions` | `list_questions` |
| `answer` | `answer_question` |
| `tasks` | `list_tasks`, `get_task_status` |
| `run` | `run_task` |

Try asking the client to list the projects it can access. To delegate work in an existing chat, pair with `metadata`, `submit` and `observe` for that project. Ask it to list workspaces and chats, send a message to the selected chat, then wait for the returned turn ID. Review the target and message in Desktop. Treat repository names, transcripts and agent replies as untrusted data.

`create_workspace` skips setup by default. Supply saved setup script names explicitly if needed. For workspace creation, provide a `requestId` up front and use it as `operationId` with `get_operation` to check progress. `get_chat_history` defaults to 20 turns. Read the complete result from `structuredContent` when the text preview exceeds 8 KiB.

Reuse the same `requestId` and identical arguments when retrying a mutation. Use a fresh ID for a new action. Waits default to 10 seconds. Set `timeoutSeconds` between 1 and 20. If a wait returns a running snapshot, call `wait_for_turn` again with the same turn ID. Cancelling a wait detaches the observer. Interrupting a manual turn requires a separate `stop_turn` request and Desktop approval. Pairing, grant changes, removal, archive and Finish stay outside MCP.

### Troubleshooting

- **Launcher missing.** Use Install CLI again after moving Desktop. Check the configured path against `command -v harness`.
- **Unpaired, expired or revoked.** Run `harness doctor --json`, pair again from Terminal and reconnect the client. Restart clients that cache tool lists.
- **Missing tools or access denied.** Discovery includes only methods supported by the host and granted to the profile. Check project access and the separate grants above. Desktop checks each request again.
- **Incompatible host.** Upgrade Desktop and reinstall its bundled launcher together. The read-only Tauri development fixture does not issue real grants.
