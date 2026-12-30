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
- Choose one source. Use `--base REF` with an optional `--branch NAME`, `--jira KEY_OR_URL` with an authenticated ACLI, or `--pr NUMBER` for an open same-repository GitHub PR. Desktop checks the fetched PR head against the approved commit. Forks are refused. These sources create isolated worktrees. Use `--current` alone to work in the project checkout.
- Add `--scope setup` when pairing to run project defaults or select up to 12 saved scripts with repeated `--setup NAME`. Use `--ready-port PORT` to wait for the last named script on loopback. Omitting setup uses defaults. Explicit `--no-setup` skips scripts and restricts Git hooks and helpers. Configured Git filters can block restricted operations.
- Creation waits by default with a 660-second timeout. Use `--jsonl` for bounded progress and the final result or `--json` for the final result alone. If setup stops after creation, inspect the returned workspace ID and remediation in Desktop. Reusing the request ID avoids replaying setup.
- Archive requires separate archive access and setup access for configured archive scripts. Check the dirty paths, processes and removal target in Desktop before approving. Approval expires after 60 seconds. Changes to the preview require a fresh request. The project checkout is retained.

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

The tests isolate the socket, bypass Keychain and the bundle identity check in debug fixtures, and exercise the v1 handshake. Electron owns project and workspace writes. The Tauri development adapter supports doctor, project list and workspace list/get against synthetic grants. It has no access to production data. A production Tauri listener, live credential migration and MCP tools are outside this build.
