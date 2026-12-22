# Harness Tauri development shell

## Review the initial workspace on Apple silicon

Run `npm run tauri:dev` without flags. Select **Development**, open **Files**
and choose **README.md** in **All files**. The preview displays plain text.
Close it and select **Changes** to see the branch and both Git lists. The
ordinary seed starts clean. Use **Expand changes pane** for a wider view.
The offline comparison also starts a fresh copy with one tracked edit to
exercise the unstaged preview.

Select **Combined** beside **Changes** to compare HEAD with the working tree
as prepared at launch. **No net changes from HEAD** can also mean that a
working-tree edit canceled a staged change. Use **Changes** to inspect the
index separately. Select a file to load its read-only preview, then choose
**Unified** or **Side-by-side**. Expand the pane if the view is too narrow
for two columns. **Refresh** discards the selection.

Use **Refresh** after an interrupted read. Each read checks the original
checkout again. Editing it in Terminal, replacing it or changing its Git
metadata can invalidate review. Quit and relaunch to get a fresh disposable
workspace. Save any work you need elsewhere before quitting. Other workspaces,
imported repositories and additional files are outside this grant. Use the
separate fixtures below to exercise other review and staging scenarios.

For the independent combined review check, stage the sidecar with
`npm run tauri:dev:stage` and run
`node scripts/tauri-dev-shell-combined-diff-smoke.mjs` with the ordinary app
closed. It prepares private checkouts before launch. There is no public
switch for those cases. The standard desktop comparison still checks the
original Changes lists and does not establish combined review behavior.

## Try offline chat in Development

Run `npm run tauri:dev` without flags on Apple silicon. Choose **Development**
and check for **Offline simulated chat**. Enter up to 1,024 UTF-8 bytes of
test text and press **Send**. A fixed local reply arrives in four parts.
The first message names an Untitled conversation. No agent receives it.

Create up to eight conversations. Rename a tab to keep your own title.
Open two ordinary tabs before sending. Send a message in one, then
switch to the other and **Send** or **Resume** while the first reply
streams. Each tab keeps its own draft, progress and interruption.
The workspace stays working until both replies end. A third reply
cannot start. Wait until all replies end to create or rename tabs,
close an inactive tab, clear history or fork.

Closing a tab asks for confirmation. Cancel leaves the reply running.
Confirming a running tab stops only its reply before closing it.
The other reply keeps streaming. The selected tab moves to its right
neighbor when possible, otherwise to its left. Closing the final tab
opens a fresh Untitled conversation. Closed conversations disappear
from view and still count toward the disposable history limits.

Use **Stop** during a reply to keep the saved portion. **Force stop** appears
if Stop is still pending after five seconds. Reloading interrupts all
active replies. After a lost connection use **Refresh** to check what was saved
before sending again. The app never automatically resends a message.

After an interruption, type a draft and click **Resume**. The original
message and partial reply stay visible. A new simulated reply uses the
saved conversation for context and leaves your draft alone. Stop it to
resume the latest interruption again. Once the reply finishes, **Resume**
disappears. Reloading restores committed messages and discards unsent drafts.
Only an explicit click starts recovery. No provider session is opened.

To try forking, leave two tab slots free and wait until chat is idle.
Choose **Add offline fork example**. The app opens a separate simulated
exchange. Choose **Fork** on its reply to open an empty **Forked chat**.
Return to the example and choose **Fork** again for another independent
tab. Normal replies never offer this action.

The example accepts drafts only. In each new child, type a test message
and activate **Send first message**. Pressing Enter in the text area
leaves the draft alone. The button consumes that child's saved branch
point once. Each child starts with an empty transcript and has its own
simulated session. Wait for the first reply to finish. Send a follow-up
in the fork, then switch to an ordinary chat and press **Send** while
the fork is still replying. Try it in reverse order too. Stop one reply,
then **Resume** it while the other continues. Each tab keeps its own
messages and controls.

To try two forks, return to **Offline fork example** and click **Fork**
again. Send the first message in each fork separately and let it finish.
Rename the tabs while idle to tell them apart. Start a follow-up in each
tab before the first reply finishes. Stop one and check that the other
keeps replying. Each tab has its own history and simulated session.

To test a first message alongside an ordinary reply, create a fork
while idle and leave it empty. Start a reply in an ordinary tab.
Switch to the fork and activate **Send first message** while the ordinary
reply is streaming. Try the reverse order with a new fork. You can also
**Resume** an interrupted ordinary conversation during the first reply.

To try a first message alongside an established fork, finish one
reply in a fork. Return to **Offline fork example** and create another
fork. Leave the new tab empty. Start a follow-up in the first fork,
then switch to the new tab and click **Send first message**. Check
that each tab shows its own reply. Try the reverse order with another
new fork. You can also **Resume** an interrupted established fork
while the new one replies.

To try two first messages, fork twice from the same **Offline fork example**
while idle. Type a different draft in each new child. Click **Send first
message** in the first child, then switch to the second and click its
button while the first reply is still streaming. Check that both show
**Stop** and that each contains only its own message. After both finish,
reload and check the two histories. Quit and try the reverse order in a
new Development workspace.

The workspace allows eight tabs, including the example, and two active replies. A third
draft stays local until you send it after a slot opens. To try **Resume**
while another first reply continues, finish a reply in a separate fork
before creating the two pending children. Otherwise wait for the other
first reply to finish. Recovering a missing session
still requires an idle workspace. When a session
is missing, the next explicit action can use a bounded excerpt of that
child's visible messages. Reload keeps saved history and drops unsent drafts.

Clearing or closing the example permanently disables first Send for
all its pending children. Children with their own saved messages can
continue independently. Clearing an executed child makes its next
Send an ordinary chat with no prior session. Clearing the workspace
also removes the original branch point. Quit and launch again to add
another example.

If delivery is uncertain, choose **Refresh** and inspect the tab.
A crash can consume the branch point before saving a message. In
that case the empty tab offers ordinary **Send**. Sending starts fresh.
Recovery never submits your draft or retries the fork.

When all replies have stopped, choose **Clear this conversation** to hide
the selected tab's messages, or **Clear workspace history** to include
every tab and closed conversations. You can still clear the workspace
when only closed conversations have messages. Check the scope in the
dialog. Press Escape or choose **Cancel** to leave the history alone.

Clearing keeps your tabs, names, selection and unsent drafts. It removes
Resume for the cleared turns. New replies and Resume use only messages
sent since that tab was cleared. If a reply is running in another tab,
both actions wait for the workspace to become idle. Nothing is queued.
After an uncertain result, choose **Refresh** and check what was saved
before deciding whether to confirm again.

You can send several messages until the disposable history reaches its
turn, event or size limit. Hidden messages still count. Quit to discard
the disposable database and reset the limits.

This requires the original launcher-owned checkout. Changing it can block
further chat. New workspaces and imported profiles cannot send. Use the
standalone fixtures below for preloaded histories or concurrent fork replies.

After `npm run tauri:dev:stage`, run
`node scripts/tauri-dev-shell-ordinary-resume-parity.mjs` for the offline
Rust Anything replay and `node scripts/tauri-dev-shell-ordinary-resume-smoke.mjs`
for the private packaged recovery checks. The ordinary workflow comparison
continues to measure Send and reload separately. Check tabs independently
with `node scripts/tauri-dev-shell-ordinary-tabs-parity.mjs` and
`node scripts/tauri-dev-shell-ordinary-tabs-smoke.mjs`. Check clearing
and retention with `node scripts/tauri-dev-shell-ordinary-clear-parity.mjs`
and `node scripts/tauri-dev-shell-ordinary-clear-smoke.mjs`. Check example
creation and seed isolation with `node scripts/tauri-dev-shell-ordinary-fork-parity.mjs`
and `node scripts/tauri-dev-shell-ordinary-fork-smoke.mjs`. Verify
execution separately with `node scripts/tauri-dev-shell-ordinary-fork-execution-parity.mjs`
and `node scripts/tauri-dev-shell-ordinary-fork-execution-smoke.mjs`.
Check overlapping ordinary and child replies with
`node scripts/tauri-dev-shell-ordinary-mixed-parity.mjs` and
`node scripts/tauri-dev-shell-ordinary-mixed-smoke.mjs`.
Check two established forks with
`node scripts/tauri-dev-shell-ordinary-fork-pair-parity.mjs` and
`node scripts/tauri-dev-shell-ordinary-fork-pair-smoke.mjs`.
Check first Send alongside an ordinary reply with
`node scripts/tauri-dev-shell-ordinary-fork-first-parity.mjs` and
`node scripts/tauri-dev-shell-ordinary-fork-first-smoke.mjs`.
Check first Send alongside an established fork with
`node scripts/tauri-dev-shell-ordinary-fork-first-established-parity.mjs` and
`node scripts/tauri-dev-shell-ordinary-fork-first-established-smoke.mjs`.
Check two independent first Sends with
`node scripts/tauri-dev-shell-ordinary-fork-first-pair-parity.mjs` and
`node scripts/tauri-dev-shell-ordinary-fork-first-pair-smoke.mjs`.
The T49 and T54 private packages withhold the new reciprocal grant
to test their original refusals. The T55 package uses normal issuance.
Restore default staging after private verification.

## Read synthetic Usage and Workspace Metrics

In the same unflagged Apple silicon session, open **Usage** in the sidebar.
The launch month has four turns and 600 measured input tokens across two
synthetic workspaces. Check the previous-period table. Page back one month
to see an empty interval, then forward and close Usage.

Select **Development** and open **Workspace Metrics** in the right pane.
Its rolling 366 days include an older turn and exclude the sibling workspace.
Expect three turns and 150 measured input tokens, with no month controls or
comparison table. Missing measurements reduce coverage. Close and reopen
to capture a new range. Use **Retry** after a failed read.

This overview is read-only and independent of your actual activity. It
disappears on quit. Detailed reports, Coach and clearing are unavailable.
Other workspaces, imported profiles and explicit fixture modes cannot use
these reads. Production Tauri remains **NO-GO**.

## Stage and unstage whole files on Apple silicon

```sh
npm run tauri:dev -- --fixture-git-staging
```

Use this flag alone. Select **Development** and open `partial.txt` in each
list. Stage it to include both edits, then unstage it to see both edits in
the working tree. Check files within one list to move them together. **Stage
all** and **Unstage all** apply to the whole area, including files that are
too large for preview. Moving a rename by name affects only its destination.

This offline session changes a private copy of a synthetic Git index.
After an interruption, use **Refresh** to see which changes took effect
before trying another move. If integrity checks fail, quit and relaunch.
Quitting discards both copies. Every launch starts from the original seed.
Live repositories, commits, discards and network access are unavailable.

With the cached tools and default stage, run `npm run tauri:dev:git-staging:parity`
then `npm run tauri:dev:git-staging:smoke` separately. The latter builds
the macOS arm64 app and exercises ordinary moves, three crash windows and
renderer replacement on each side of publication.
Production Tauri remains **NO-GO**.

## Inspect staged and unstaged changes on Apple silicon

```sh
npm run tauri:dev -- --fixture-git-workbench
```

Use the flag alone and select **Development**. Open the partially staged
file in **Staged** to see the first-line edit that is in the index. Select
the same file in **Unstaged** to see the second-line edit that is still
in the working tree. Switch between **Unified** and **Side-by-side**.
Untracked files have zero list counts even when the preview contains text.
Binary files and file sides larger than 64 KiB cannot be previewed.

**Refresh** reads both lists again and keeps the selected area and file
when available. Use it after a lost session. No controls can change the
index, make a commit or contact a remote. Quit to remove the synthetic
repository and profile. Use the separate diff fixture below for combined
changes or a commit comparison.

Run `npm run tauri:dev:git-workbench:parity` and then
`npm run tauri:dev:git-workbench:smoke` with the default stage and cached
verification tools. Keep staging and native checks sequential.
Production Tauri remains **NO-GO**.

## Review offline Git changes on Apple silicon

```sh
npm run tauri:dev -- --fixture-diff
```

Use the flag alone. Select **Development** and open a file from **Changes**.
Choose **Unified** to switch layouts. Compare against another target, review
an individual commit or choose **Uncommitted changes** for the combined
difference from HEAD. The newest commit deliberately has no changes.
The comparison target lasts only in this window. After an interrupted read,
use **Refresh** to load a fresh menu and select a file again.

The launcher creates and removes a private synthetic checkout and database.
Binary files and sides over 64 KiB have no preview. This view cannot edit,
stage, commit, publish, attach comments or open arbitrary files. Separate
index panes and real repositories are outside this fixture.

Use `npm run tauri:dev:diff:parity` for the offline Rust Anything comparison
and `npm run tauri:dev:diff:smoke` for the packaged WebView proof. Run these
sequentially with other staging and native checks. Quit and omit the flag
to return to normal development. Production Tauri remains **NO-GO**.

## Run a forked conversation on Apple silicon

```sh
npm run tauri:dev -- --fixture-chat-fork-stream
```

Use this flag alone. Open **Development → Delivery** and choose **Fork** on the
last completed reply. **Forked chat** starts empty. Send a short test prompt in
that tab, then send another in Delivery. Switching tabs keeps both replies
running. **Stop** affects only the selected reply. After it stops, type a draft
and click **Resume**. The draft remains available for the next ordinary Send.

This mode allows one child per launch. Fork before advancing Delivery. The
first child request consumes the saved branch point once. A reply can continue
only its own session. If that session is missing, Node uses a bounded excerpt
of that tab’s saved text. After an uncertain result, click **Refresh** and check
the saved messages before sending again. If the branch point was consumed
before the first message was saved, the tab stays empty. A new **Send** starts
fresh there. Quit and relaunch to get a new branch point.

Only synthetic replies run. Research and Empty are read-only here. This mode
has no live profile, provider, credentials, network, tools, attachments, clear
history or tab editing. Quitting discards the temporary data. Omit the flag to
return to the usual shell. Production Tauri remains **NO-GO**.

For verification run `npm run tauri:dev:stage`, then
`npm run tauri:dev:chat:fork-stream:parity` with the local pinned Rust Anything
CLI and `npm run tauri:dev:chat:fork-stream:smoke` for the packaged WebView.
These checks use synthetic data only. Restage the default resources afterward.

## Resume offline conversations on Apple silicon

```sh
npm run tauri:dev -- --fixture-chat-resume
```

Use the flag alone with synthetic test text. Choose **Development → Research**.
Type a draft, then click **Resume**. The draft stays in the composer while a
separate follow-up continues the saved work. Select **Stop** during the reply
and **Resume** again. A completed reply removes the button. **Delivery** starts
with an inert session ID. Research uses only its saved user and assistant text.
In **Empty**, send a short test message and stop it to make Resume available.

Replies are scripted locally. Switching tabs keeps a reply running. Leaving
the workspace or reloading interrupts it. Use **Refresh** after a lost reply
to read committed history. Reloading can discard unsent drafts. No message
is replayed automatically. Quit to discard this profile. Omit the flag to
return to the usual development shell.

This mode admits no providers, tools, attachments, fork seeds or live data.
Run `npm run tauri:dev:stage`, `npm run tauri:dev:chat:resume:parity` and
`npm run tauri:dev:chat:resume:smoke` in sequence. The comparison requires
the local pinned Rust Anything CLI. The packaged proof covers both recovery
paths at four interruption points each. Production Tauri remains **NO-GO**.

## Stream offline replies on Apple silicon

```sh
npm run tauri:dev -- --fixture-chat-stream
```

Use this flag alone. Choose **Development → Research** and send a short test
message. Switch to **Delivery** and send another. Return to **Research** and
select **Stop**. Delivery should finish while Research keeps its partial reply.
If a stop stays pending for five seconds, **Force stop** becomes available.

This mode accepts up to 1,024 UTF-8 bytes of test text per message. Replies
are fixed, local simulations. No agent receives your text. Use only synthetic
content. The temporary database retains prompts and committed reply fragments
through a reload or a single sidecar restart. Switching workspaces or reloading
interrupts active replies. Select **Refresh** after a lost connection to inspect
saved history. Nothing is resent. Quit to discard the profile and reset limits.

Tab edits, fork, clear, Resume, provider access and attachments are unavailable.
For verification, run `npm run tauri:dev:stage`, then
`npm run tauri:dev:chat:stream:parity` and `npm run tauri:dev:chat:stream:smoke`
one at a time. The comparison uses local Rust Anything 6.1.0. The packaged
smoke exercises four crash windows and an interactive workflow.
Production Tauri remains **NO-GO**.

## Fork a conversation and clear history on Apple silicon

```sh
npm run tauri:dev -- --fixture-chat-actions
```

Use this flag alone. The launcher creates a fresh disposable profile with two
synthetic workspaces. Choose **Development**, then **Delivery**. Select **Fork**
on the final answer to open an empty **Forked chat** tab. The original messages
stay in Delivery. You can rename or close the new tab. The synthetic session
is inert. No agent starts, and sending and Resume are unavailable.

Return to Delivery and choose **Clear this conversation**. Confirm that
Research still shows its interrupted response. **Clear workspace history**
hides messages across all tabs in Development, including history from closed
tabs. Both actions ask for confirmation and leave the tabs in place.
The database retains turns and events until you quit. You cannot undo a
clear in this launch. Restart with the same flag for fresh sample data.

After an interrupted write, **Retry** reloads the saved tabs and history.
It never repeats the action. The viewer and editor below keep their original
limits. Production Tauri remains **NO-GO**.

For verification, run `npm run tauri:dev:stage`, then
`npm run tauri:dev:chat:actions:parity`, then
`npm run tauri:dev:chat:actions:smoke`. Rust Anything compares deterministic
decisions locally. The packaged WebView test interrupts each operation on
either side of its SQLite commit, using a new profile for each case.

## Manage offline conversation tabs on Apple silicon

```sh
npm run tauri:dev -- --fixture-chat-edit
```

Choose **Development**, use **+** to create a blank tab, then double-click its
name or focus its Rename button. Enter saves and Escape cancels. Names can
repeat and must fit in 256 UTF-8 bytes on one line. Each workspace holds up
to eight tabs.

Closing a tab asks for confirmation. The transcript leaves the tab strip and
its turns and events stay in the temporary database. Closing the final tab
creates one blank replacement. If a save is interrupted, use the refresh
action to see what was committed before making another change.

Edits survive reload and sidecar restart during this launch. Quitting removes
the disposable profile. Use this flag alone. For viewing only, use
`--fixture-chat` below. Neither fixture sends messages or starts an agent.
Production Tauri remains **NO-GO**.

Run `npm run tauri:dev:stage`, `npm run tauri:dev:chat:edit:parity` and
`npm run tauri:dev:chat:edit:smoke` in sequence. The local Rust Anything 6.1.0
check compares selection and label handling with TypeScript. The packaged
WebView test interrupts a rename immediately before and after commit on
separate fresh launches.

## View offline conversations on Apple silicon

```sh
npm run tauri:dev -- --fixture-chat
```

Open **Development**, switch between **Research** and **Delivery**, then open **Empty**.
Research shows an interrupted conversation. Delivery has its own messages. Empty gets a
single blank tab the first time you open it. Switching back remembers the selected tab
while the panel stays mounted. A full reload can select the first tab again.

This mode uses a new synthetic database and two temporary worktrees on every launch.
It reconciles interrupted manual turns at startup, marks a conversation's workspace
viewed when you read its history and creates a default tab for an empty workspace.
Those changes stay in the disposable copy. Close the shell to remove the fixture.
Run `npm run tauri:dev` without the flag to return to the standard shell.

Use the flag alone. Imported data, providers, sending, Resume, tab editing, tasks and
terminals are unavailable in this mode. Electron remains the app for live work.
Production Tauri remains **NO-GO**.

For verification, run `npm run tauri:dev:stage`, then `npm run tauri:dev:chat:parity`
with the pinned local Rust Anything 6.1.0 tool, then `npm run tauri:dev:chat:smoke`.
The first check compares history projection and tab membership against TypeScript.
The second drives two fresh packaged WebViews and tests recovery and cleanup.
The verification crate stays outside the app. The Node sidecar owns the database.

## Imported read-only profile

Tauri 09 also defines an isolated durable `imported-read-only` profile for the existing renderer.
It supports project/workspace reads only; terminal, lifecycle, GitHub, settings, and credentials are
unavailable. Electron remains authoritative, credentials are not copied, and paths are redacted.

```sh
npm run tauri:profile:migrate -- --dry-run
# After named Tauri 09 security approval only:
npm run tauri:profile:migrate -- --apply
npm run tauri:dev -- --profile imported-read-only
```

See `docs/tauri-profile-migration-rehearsal.md`. No production `src-tauri/**` exists.

This disposable app launches the existing Harness renderer against a private synthetic profile.
Run it from the repository root with:

```sh
npm run tauri:dev
```

The functional surface is intentionally bounded:

- Reads: `app:ping`, `project:list`, `workspace:list`, `workspace:get`.
- Synthetic lifecycle reads: `project:listBranches`, `project:getCurrentBranch`,
  `workspace:suggestNames`, and `workspace:archivePreview`.
- Synthetic lifecycle mutations: `workspace:create`, `workspace:archive`,
  `workspace:archiveStream`, `workspace:restore`, and `workspace:update`.
- Synthetic lifecycle events: `workspace:status`, `workspace:created`, `workspace:updated`, and
  `workspace:archived`.
- In the ordinary Apple silicon shell, Development shows that GitHub is
  disconnected. Open New Workspace and choose Pull Requests or Issues to
  search read-only examples. Search PRs by title, author or exact number.
  Search issues by title or number. Only Branch can create a worktree.
  No account, token, GitHub CLI or internet connection is needed.
- Opt-in authenticated GitHub reads: `github:getWorkspacePr`, `github:getPrWorkspace`,
  `github:getPrActivityPage`, `github:listPrs`, `github:listIssues`, `github:listWorkspacePrs`
  and `github:findOpenPr`. In New Workspace, preview unlinked review requests, look up an
  open PR by number or browse issues. Choose a branch to create a synthetic worktree.
- Terminal: `pty:open`, `pty:write`, `pty:resize`, `pty:close`, `pty:requestClose`.
  Confirm closing a live terminal in the app. Cancel keeps the shell running. A failed
  termination leaves the tab attached so you can retry.
- Settings: the existing User and Projects modal edits allowlisted preferences for the disposable
  session and its seeded project. Theme changes apply in the window, and the Git branch prefix
  changes new branch suggestions. Model choices stay in WebView session storage. Other editable
  preferences are marked when their underlying service is unavailable.
- Unsupported: every other Harness command, stream, event producer, GitHub mutation/connect/logout/
  open-browser route, attachment path, integration, updater, and native-shell feature.

For the full list by mode, see the [development route inventory](../../reports/tauri-route-inventory.md).
Existing imported copies must match the current schema version. The launcher never upgrades them.

The launcher owns a synthetic `dev-project` / `dev-workspace`, immutable `profile-source`, mutable
`runtime-profile`, repository, managed-worktree root, and private lifecycle journal. It checkpoints
and closes the source database before copying it. Paths stored in the copied database are data;
Rust and Node accept only canonical bootstrap-owned roots. The local repository has no usable
remote. Node 22.12.0, `better-sqlite3` 12.11.1, and `node-pty` 1.1.0 are staged per native target
without rebuilding Electron's root native modules.

Changes made in Settings survive a reload and the supported sidecar restart during the same run.
A fresh launch creates a new synthetic profile. Account management, real environment variables, script
execution, real agent and worker setup, and profile relocation remain unavailable in this shell.
The imported profiles never open the Settings service.

`npm run tauri:dev:settings:smoke` drives the real Settings modal and checks the applied theme,
the branch suggestion, a saved project preference, recovery, and disposal. It uses an offline
synthetic profile and returns content-free evidence.

In the disposable shell, **Settings → General** previews the chosen **Work finished sound**
on macOS. Select **None** to stop it. In **Settings → Git**, turn off **Delete worktree on archive**
to keep the synthetic checkout and its local changes. Expand **Archived workspaces** beneath the
seeded project in the sidebar to restore it in place. An archived workspace cannot open a terminal
until it is restored.

On Apple silicon, start with `npm run tauri:dev` to register the additional test project.
Select the launcher-provided fixture in **Add project → Add local repo** and open
**Settings → Projects**. The seeded and registered projects save preferences independently.
Re-registering the fixture starts its project preferences at defaults.

`npm run tauri:dev:settings:behavior:smoke` verifies these workflows in separate disposable debug-bundle
runs. The registration run substitutes the picker response and exercises the real Settings UI.
A final run checks cleanup after interrupting the launcher with a retained workspace still archived.

### Disposable Project Actions

Run `npm run tauri:dev -- --fixture-runs` on macOS. Select a workspace in the seeded test
project and open **Run** in the workspace toolbar. The two built-in actions display their output
and can be stopped. In **Settings → Projects → Actions**, **Single** replaces the current run
and **Concurrent** lets the two actions overlap. The preference lasts for the disposable
session. This mode supports only the built-in actions and cannot be combined with an imported
profile, provider sign-in, GitHub reads, or project registration.

`npm run tauri:dev:fixture-runs:smoke` exercises the packaged renderer and verifies cancellation,
supervised restart, and fixture cleanup.

### Offline Agents in ordinary development

On Apple silicon, run `npm run tauri:dev` and open **Settings → User → Agents**.
The banner reads **Offline simulation · No real account is connected**. Choose Claude
Code or Codex. Both samples start installed and disconnected.

1. Select **CLI** and start simulated setup. Cancel to leave the sample disconnected,
   or complete setup and use **Refresh** to check the result.
2. Select **API Key** and apply the sample. The **Current** badge shows which method
   is in use. Selecting a card only changes the controls. Remove the sample key to
   return to a retained CLI session. Disconnect that session separately.
3. Try **Missing CLI** or **Simulate error**. These reset only the selected sample.
   Choose **Installed** or **Retry** to recover. A failed status read also offers
   a retry that reloads the last saved state.

Closing Settings or switching providers cancels pending setup. Saved simulations
survive a reload or the supported sidecar restart and disappear on quit. Cursor
keeps its preferences only. No key entry, browser, account, provider execution
or change to simulated chat is involved.

### Offline Environment in ordinary development

On Apple silicon, run `npm run tauri:dev` and open **Settings → User → Environment**.
**Offline configuration simulation** offers only sample choices. Add a variable,
choose its name and value, then save and confirm. Refresh to read the saved
configuration. Use Reveal to inspect one synthetic value. Editing or refreshing
hides it again. For duplicate top-level names, the last value wins.

Add a sample MCP server and select its arguments in order. A repeated variable
name within one server blocks saving until you correct it. You can reuse that
name on another server. Remove rows and save to update one collection. Confirm
Reset to clear both. If a save is interrupted, read the saved state again before
editing. Closing the app discards the entire session.

The samples stay separate from real Settings, Projects, terminals, scripts and
agents. Nothing launches an MCP server or connects to one. Other launch modes
retain their existing restrictions.

### Offline Integrations in ordinary development

Run `npm run tauri:dev` and open **Settings → User → Integrations**. The
**Offline integration simulation** starts signed out. Pick an installed,
missing, unsupported site or failed inspection sample. Refresh checks the
saved sample. Choose the installed sample to recover from a missing installation.

Choose **Simulate Sign in** and then **Finish** or **Cancel**. While connected,
cancel a second sign-in to keep the current session, finish it to renew, or
choose **Simulate Log out**. After an interruption, Retry reads the last
committed state. Switching workspaces keeps this User setting. Quitting discards
it. No account is connected and no Jira CLI or browser runs. GitHub account
management under Git stays unavailable.

### Disposable agent sign-in on macOS

The existing **Settings → Agents** panel can start Claude Code and Codex browser sign-in in the
auth-only development bundle. Start inside the graphical `harness-credential-proof` macOS account
provisioned for Tauri 12. The account needs its root-owned attestation, an unlocked login
Keychain, and an unmanaged test environment for the provider CLIs. From a checkout with the
development dependencies installed under that account, run:

```sh
npm run tauri:dev -- --agent-sign-in
```

An administrator must place the official, single-architecture native `claude` and `codex`
executables at `/opt/harness-tauri-agent-proof/bin/claude` and
`/opt/harness-tauri-agent-proof/bin/codex`. The directories and executables must be root-owned,
with no group or other write access. The app checks for Claude Code 2.1.268 or later and Codex
0.75.0 or later. The executable paths must be regular native files. The app
probes for support and opens the provider's own browser login when you select **Connect**. Sign in
with disposable provider test accounts. **Refresh** checks real CLI status. **Cancel sign-in**
waits for the attempt to settle, and **Disconnect** removes only the disposable connection.

The next run starts disconnected. An interrupted cleanup must be resolved before the launcher
admits a fresh run. This mode reserves the test login for authentication and keeps general
terminals, workspace mutations, and imported profiles outside the session. Production Tauri
remains **NO-GO**.

Authenticated GitHub mode requires an explicit launch.

```sh
npm run tauri:dev -- --github-repo owner/name --github-pr 123
```

The default `--github-resolution number` uses the seeded PR number. The explicit
`--github-resolution branch` mode requires `--github-branch`, resolves that exact branch, and
rejects the result unless its PR number equals the positive expected `--github-pr` identity. The
coordinates and resolution metadata are validated and seeded only into that synthetic fixture; no
local repository or Harness profile path is accepted. Only the Node sidecar invokes the canonical
`gh auth token --hostname github.com`. The process-lifetime credential never crosses into Rust or
the WebView and is never logged, marked, reported, persisted, hashed, or placed in an environment
variable. Rich snapshots are projected read-only before delivery. Requests remain 64 KiB; only
authenticated Node responses have a bounded 1 MiB frame / 2 MiB receive buffer.

`npm run tauri:dev:smoke` waits for the real renderer to list the seeded project and workspace,
selects the exact `dev-workspace` row, and opens the actual terminal tool before backend lifecycle
proofs begin. The fixed smoke-only DOM driver is Rust-owned and exposes no renderer command. Its
marker records explicit `rendererBooted` and `rendererTerminalOpened` booleans; success is not
inferred from backend startup alone.

The normal smoke remains offline. The separate
`npm run tauri:dev:github:smoke -- --repo owner/name --pr 123 [--resolution number|branch]`
command is the opt-in native authenticated proof. Branch resolution also requires `--branch`. It
emits only content-free status/count/boolean/category/timing/digest fields; repository coordinates,
PR numbers, cursors, usernames, URLs, API/DTO content, paths, environment values, and credentials or
credential derivatives are forbidden.

Run the native lifecycle proof with:

```sh
npm run tauri:dev:workspace:smoke
```

It uses the real renderer and proves ordered create/archive progress, the four private workspace
events, dirty-worktree protection, cancellation, rename/restore compensation, one crash/restart on
the same runtime profile, deterministic shutdown, unchanged source fixture, and zero
process/journal/owner/temp/unexpected-worktree residue. It never accepts a path, live profile,
production credential, GitHub mutation, or setup script.

## Use the disposable project folder

In ordinary `npm run tauri:dev` on Apple silicon, open **New Workspace** in
Tauri Development. **Add worktree** remains the default. Choose **Current
workspace** to use the synthetic project folder on its checked-out branch.
Check the branch, enter a unique name and create the workspace. The project
folder can have one active workspace. Switch back to Development for the
terminal, offline chat and review tools.

Archive from the workspace menu. The project folder stays intact regardless
of the Git deletion preference. Restore from **Archived workspaces** after
releasing any conflicting name or active project-folder workspace. A reload
keeps the row for this session. Quitting discards the entire disposable profile.

The checkout must still have a local branch pointing to the original seed
commit. A detached checkout or a branch already attached to another worktree
cannot be used. If files changed after the archive preview, open a fresh preview.
Creating an isolated worktree changes Git metadata and can invalidate the
original Development review and chat access. Quit and relaunch for a clean
fixture. Refresh never grants access to a changed checkout.

## Disposable project registration

In ordinary `npm run tauri:dev` on Apple silicon, open **Add project → Add local repo**.
The macOS sheet starts in the launcher's private folder. Choose **onboarding-repository**.
Cancelling leaves your selection unchanged. The shell can register only this one checkout.
Clone URL explains the offline restriction. URL entry and cloning are unavailable.

**Onboarding Repository** opens with project Settings only. Choose **Development** to
return to your workspace and tools. Choosing the folder again keeps a single entry.
The registration survives a reload and a supported sidecar restart within this session.
Removing it requires confirmation and leaves files and archived history intact. An active
workspace blocks removal. Registering the same checkout after removal starts fresh Settings.
Quitting the shell discards the disposable profile and both repositories.

The separate registration fixture remains available for regression checks.

```sh
npm run tauri:dev -- --project-registration
```

Use **Add project** and **Add local repo** to choose the launcher-created
`onboarding-repository`. The native picker opens in the fixture's parent. Cancellation keeps
the sidebar unchanged. The Tauri removal dialog asks for confirmation before hiding the row and
preserves the fixture repository. The launcher removes the disposable fixture after app shutdown.

`npm run tauri:dev:project:smoke` drives the standalone sidebar with deterministic picker responses.
The mode is offline and accepts only the launcher-owned checkout. Clone, imported profiles,
and GitHub integration are outside this registration mode.

## Imported profile and local branch check

`npm run tauri:dev -- --profile imported-read-only` opens the durable copy of your Electron
profile. The workspace details show the branch saved in that copy. After review of the checkout
boundary, opt in to one local primary checkout for a single development session.

```sh
npm run --silent tauri:dev -- --profile imported-read-only --inspect-repository '/absolute/path/to/checkout'
```

Use the absolute path recorded for the project, with no symlinks. Select one of the project's
workspaces and click **Check local checkout branch**. The result reflects the primary checkout's
current branch or detached HEAD. A linked worktree, mismatched path, or expired grant returns
**Local checkout branch unavailable**. Relaunch to renew checkout access after a sidecar restart.
The `--silent` option suppresses npm's command echo.

`npm run tauri:dev:repository:smoke` builds and runs a packaged debug app three times against a
synthetic profile to check opt-in, restart revocation, and the default read-only launch. The smoke
accepts no user checkout or profile arguments.

Production Tauri remains **NO-GO**. Full backend parity, x64 release evidence, updater recovery,
signing, notarization, and cutover remain pending.

### Offline Knowledge Search on Apple silicon

With the usual dev-shell dependencies installed, fetch the locked Rust dependencies once on
a connected build machine. The addon requires Rust 1.97 or later.

```sh
cargo fetch --locked --manifest-path spikes/tauri-dev-shell/knowledge-search-rs/Cargo.toml
npm run tauri:dev -- --fixture-knowledge
```

Select the seeded workspace and choose **More → Knowledge**. Open the guides folder or search
for `queue cache`. Expect Queue basics, Cache basics and Retry policy in that order. Click a result
to read it. The pages belong to the project and stay available after archiving a workspace.

The browser opens on **Content**. Select **History** to see two sample commits, newest
first. Select **Review** to preview two pending proposals. One updates a guide and the other
renames a guide. Each preview shows the summary and affected paths. You cannot apply or
reject changes here. The samples are fixed and the browser never reads a Git log or opens
the proposed paths. Return to **Content** to browse the original pages.

Keep the browser open and go to **Settings → Projects → Tauri Development → Knowledge**.
The wiki starts on, with search enabled, Basic selected and a limit of 12.

- Set the shared limit to 1. The open search refreshes. Select **Project local** and set
  the limit to 2. The local badge identifies the winning value, even after a shared edit.
- Turn search off or choose **None** to browse without search. History and Review still
  work, including if the search addon is unavailable. Turn the wiki off to hide all three
  views. Turning it back on opens Content and keeps your search choices.
- To undo a change, select the same layer and restore the previous value. Local values
  continue to take precedence. A reload or sidecar restart keeps the edits. Quitting
  discards both layers and the next launch starts fresh.

Run `npm run tauri:dev` without the flag to restage the ordinary shell. It stores the
original shared preferences with no active wiki. No database migration or data rollback
is required.

The opt-in uses a local Basic search over three fixed pages. It cannot access your wiki or run
a provider. Use the flag alone. Default launches skip the addon build. Production Tauri remains
**NO-GO**.

#### Try proposal rejection in a separate disposable session

On arm64 macOS, run `npm run tauri:dev -- --fixture-knowledge-rejection` with no other
flags. Select the seeded workspace, then **More → Knowledge → Review**. Choose either
pending proposal, optionally enter a short synthetic reason and click **Reject**.
Use sample text only. The limit is 256 UTF-8 bytes on one line. The entry disappears
from Review. Reject the other proposal to see the empty state.

The decision and optional reason stay in the private runtime profile through window
reload and sidecar restart. Neither operation changes the pages, History or search.
Disabling the wiki blocks rejection. Turning search off leaves Review usable. If the
app cannot confirm a decision, let Review reload the list before trying again.

Quit to discard the profile. A fresh run starts with both proposals pending.
Use `npm run tauri:dev -- --fixture-knowledge` for read-only previews, or run
`npm run tauri:dev:stage` followed by `npm run tauri:dev` for the ordinary shell.
Both of these modes deny creation and approval. Production Tauri remains **NO-GO**.

#### Approve a sample update

On an Apple silicon Mac, launch a fresh disposable session with this flag alone.

```sh
npm run tauri:dev -- --fixture-knowledge-approval
```

1. Open the seeded workspace and choose **More → Knowledge → Review**. Select
   **Approve changes** on **Clarify cache lifetime**. The retry move stays pending
   and can only be rejected. Rejecting either pending sample still works.
2. Open **Content** and search for `refresh`. Open **Queue basics** to see the
   replacement text. The old term `local` now has no results.
3. Open **History**. The newest entry has the synthetic revision prefix `c23a000`.
   Reloading the window or restarting the sidecar keeps the decision. Quitting
   removes it. The next launch starts with both samples pending.

The wiki must be enabled. Basic search can be off while you review. A stale base
leaves the sample pending and returns a conflict. After a lost response, check Review
before trying again. The fixture never edits a repository or creates a real Git commit.
For rollback, quit and use either earlier flag alone or restage the ordinary shell
as described above. **Production Tauri remains NO-GO.**

#### Reproduce the comparison

Rust Anything is a verification tool only. Download the
[macOS arm64 v6.1.0 release](https://github.com/erkamyaman/rust-anything/releases/tag/v6.1.0)
once. The following commands also prepare the normal launcher's pinned Node archive.

```sh
npm run tauri:dev:stage
cache=spikes/tauri-dev-shell/.cache
archive=rust-anything-v6.1.0-aarch64-apple-darwin
curl -fLsS "https://github.com/erkamyaman/rust-anything/releases/download/v6.1.0/$archive.tar.gz" -o "$cache/$archive.tar.gz"
echo "093a335896b5ac57ab95efaef071bbf74dabd15450748539935ba16d962f037d  $cache/$archive.tar.gz" | shasum -a 256 -c - &&
  tar -xzf "$cache/$archive.tar.gz" -C "$cache" "$archive/rust-anything" &&
  install -m 755 "$cache/$archive/rust-anything" "$cache/rust-anything-6.1.0"
npm run tauri:dev:knowledge:parity
npm run tauri:dev:knowledge:smoke
```

The comparison verifies the CLI digest, runs the TypeScript reference under Node 22.12.0 in
an isolated directory, checks the recorded cases and two held-out sets, and deliberately
breaks scoring in the scratch copy. Only counts, digests, versions and locale leave the run.
The packaged proof uses an offline sidecar. It checks all three views, direct reads,
rejected proposal mutations, a window reload, one forced crash and restoration. A fresh
private copy without the addon checks that the previews work before and after Basic
search reports a failure.

Run `npm run tauri:dev:knowledge:smoke -- --rejection` separately for the rejection
fixture. It checks a UI decision, duplicate and disabled requests, reload, one forced
restart and a broker decision that refreshes the open Review tab through the event feed.
Run `npm run tauri:dev:knowledge:parity -- --approval` for paired Rust Anything
comparisons of the original and updated guides. Run
`npm run tauri:dev:knowledge:smoke -- --approval` for two separate packaged launches.
One approves through Review. The other keeps the reader open and verifies it refreshes
from the project event alone. Run native smoke commands one at a time.
