# Integration security notes

- Jira Cloud integration uses the official `acli` executable and its active OAuth
  session. Harness must never read ACLI credential files or persist Jira credentials.
- Every ACLI call uses a fixed argument array with `shell: false`, bounded timeout and
  output. Renderer input may supply only validated keys, active-site browse URLs, and
  bounded action text; it must never supply JQL, an executable, or a workspace write target.
- Jira comments and transitions resolve their issue key from the persisted workspace
  association. A different active ACLI site disables writes until the user switches back.
- Errors, logs, fixtures, and telemetry must not contain site/account identifiers, issue
  content, comment bodies, target status text, or raw CLI output.
- Rich Jira details are ephemeral. Request only the fixed standard-field allowlist plus at most
  40 repository-configured `customfield_N` IDs, normalize ADF and field values before IPC, strip
  emails/account IDs/self/avatar URLs, and never persist descriptions, comments, or custom values.
- Detail reads return at most the latest 50 comments and enforce bounded JSON, ADF depth, node
  count, and text. History, work logs, timeline, Timepiece, and remote media are not authoritative
  Harness capabilities; users open Jira for those surfaces.
- Agent shells inherit ACLI from PATH under the same trust model as `gh`; prompt guidance
  forbids Jira mutations unless the user explicitly requested them, but shell access cannot
  mechanically restrict other ACLI subcommands.
