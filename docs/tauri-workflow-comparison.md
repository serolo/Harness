# Comparing Harness on Electron and Tauri

Run this on an Apple Silicon Mac from a logged-in desktop session to see what changed in the default Tauri development shell. It builds the local checkout and opens two temporary app windows at a time. Leave them alone while the checks run. No sign-in, external services or accessibility permission are needed. Production Tauri remains **NO-GO**.

## Run a comparison

Use the repository root, installed npm dependencies with Electron native modules rebuilt, Xcode tools, native Node, cached Rust dependencies and the [development shell prerequisites](../spikes/tauri-dev-shell/README.md). Prepare default staging first with `npm run tauri:dev:stage`. The comparison requires the pinned Node 22.12.0 arm64 archive to be cached. Use a checkout without local Vite environment overrides. Keep enough free space for a fresh debug build. Stop other development shell builds, smoke tests and parity jobs that share these outputs.

| Command | When to use it |
| --- | --- |
| `npm run tauri:compare` | Check the current checkout against the [active expectations](../scripts/tauri-workflow/baseline.json). Check the review status below before relying on a new baseline. |
| `npm run tauri:compare -- --with-rust` | Also require the cached Tauri 33 Rust Anything 6.1.0 check before launching either pair. Use this for verification. |
| `npm run tauri:compare -- --candidate` | Collect observations for review. This mode cannot approve or update a baseline. |

Use only the new directory printed for this run under `spikes/tauri-dev-shell/.smoke/workflows/`. Open `report.md` to triage by action and `report.json` for the same data in structured form. Both are local and ignored. If launch or publication fails before a directory is printed, there is no usable new report. Never substitute the most recent older report. Keep raw child output, window contents, user data and local identifiers out of review notes.

## Read the result

- **Exit 0** on a normal or strict run means the measured outcomes agree with the reviewed expectations. Known gaps remain visible. A successful candidate means only that collection completed.
- **Exit 1** means a regression, a possible improvement or a change in the Electron reference needs review. Compare the affected IDs, expectations, route references and source digests. Investigate reference changes first.
- **Exit 2** takes precedence for missing proof, unsafe access, unsupported inputs, invalid baseline, failed strict checks or teardown failure. Stop on unexpected permissions. Check the named stage, desktop session, cached tools, source stability, active jobs and private output ownership before retrying. If ownership is uncertain, retain the affected files for investigation. Never kill by process name, delete an unknown lock or reset a live profile.

The clean pair runs 17 checks. A fresh pair with one tracked edit repeats workspace selection, Files and Changes. Both apps must be ready together. Actions run one app at a time. Each has its own Git data, profile and database. The reference uses the built Electron app with its scripted test provider. The comparison build of the Tauri app uses synthetic default permissions with a debug-only probe. Neither side should need accounts, a host picker or a live checkout.

Leave the Mac unlocked with the windows visible. The Tauri
driver opens and closes the literal README on each workspace. It checks
both empty lists on the clean copy and verifies the two painted sides
of the unstaged diff before and after Refresh on the changed copy. These
checks strengthen the existing rows without adding observations. An
incomplete or hidden view cannot establish an improvement.

The [Tauri 34 reference](../scripts/tauri-workflow/baseline-tauri-34.json)
uses the earlier catalog. Restore them together for a historical rerun.
The [archived Tauri 35 baseline](../scripts/tauri-workflow/baseline-tauri-35.json) expects eight equivalent results and twelve
known gaps. A regression in any of the four Files or Changes rows must fail
the run. See the [Tauri 35 review](../reports/tauri-35-files-and-git-changes-parity-implementation-report.md#human-security-review-and-baseline-approval)
for the approved scope and verification limits.

Tauri 36 tests two more rows against that reference. For global Usage the
WebView must display the launch month, four turns, 600 input tokens, 75%
coverage and the comparison table. Development must show three turns,
150 input tokens and 67% coverage over 366 days without a comparison.
Both must show synthetic, read-only data and an unavailable measurement.
Each must close before the next observation. A hidden alert, partially
loaded view or wrong scope invalidates success. Use a stable system clock.
The first two minutes of a month are inconclusive because a pair could
have launched in the previous month.

The Electron comparison checks that each overview loads. Its data differs
from the Tauri seed. Use the SQLite tests for identical inputs. Separately
run `node scripts/tauri-dev-shell-analytics-parity.mjs` after ordinary staging
to compare coverage and period arithmetic with the TypeScript repository.
The strict comparison continues to require its original Git proof.

The [approved Tauri 36 baseline](../scripts/tauri-workflow/baseline-tauri-36.json)
expects ten matches and ten known gaps. Both Usage and Workspace Metrics
must load. [Sebastian Romero’s approval](../reports/tauri-36-offline-usage-and-workspace-metrics-parity-implementation-report.md#human-security-review-and-baseline-approval)
covers disposable profiles only. Production Tauri remains **NO-GO**.

### Offline GitHub status and pickers

The [approved Tauri 37 baseline](../scripts/tauri-workflow/baseline-tauri-37.json)
expects thirteen matches and seven known gaps.
[Sebastian Romero’s approval](../reports/tauri-37-offline-github-status-and-pr-issue-picker-parity-implementation-report.md#human-security-review-and-baseline-approval)
covers disposable profiles only. Production Tauri remains **NO-GO**.
The three affected checks are the disconnected Development banner and
the two source choices in New Workspace. Electron checks that each choice
is enabled. The Tauri driver also opens each tab, checks visible sample
rows, exercises search and empty results, and closes the dialog. The
ordinary shell never needs a GitHub account for this workflow.

After ordinary staging, run `node scripts/tauri-dev-shell-github-picker-parity.mjs`
for the projection and filter proof. Run
`node scripts/tauri-dev-shell-offline-github-smoke.mjs` separately for
private fault, cancellation, reload and recovery checks. Only this private
build injects a visible error and interrupts a sidecar. A paired comparison
still requires zero restarts. Keep the authenticated fixture separate.

For rollback restore the Tauri 36 implementation, matching catalog and
archived expectations together. Regenerate the inventory, restage and
verify the original GitHub denial and absent tabs alongside the ten matches.

An alert and zero rows on the changed tree is a failed Git read. The expected successful reference has one unstaged edit. Look at both Changes rows before interpreting any apparent improvement. Browser and Terminal checks cover controls. For actual terminal execution use `npm run tauri:dev:smoke`. Whole-file staging belongs to `npm run tauri:dev:git-staging:smoke`. Run those separately.

The [route inventory](../reports/tauri-route-inventory.md) counts restricted routes across all development modes. It does not measure workflow coverage. Similarly, the optional Rust Anything check compares Git decisions with TypeScript and exercises mutation controls. It cannot verify a WebView, enable a missing feature or change a UI verdict. See the [original paired comparison](../reports/tauri-33-electron-vs-tauri-workflow-comparison.md) for the rationale behind the first expectations.

### Offline simulated chat

The [approved Tauri 38 baseline](../scripts/tauri-workflow/baseline-tauri-38.json)
has SHA-256 `e7ff90636934425cb7149f6865f8d6e6444123da012235c1be958a40f9d32ae1`.
[Sebastian Romero’s approval](../reports/tauri-38-offline-chat-composer-and-message-streaming-parity-implementation-report.md#human-security-and-baseline-approval)
covers this baseline and offline simulated chat in the disposable Development
workspace only. Compared with the [Tauri 37 archive](../scripts/tauri-workflow/baseline-tauri-37.json),
only Tauri’s `clean.chat` changed from `composer-disabled` to `completed-reloaded`.
Normal and strict comparisons confirmed 14 matches, six known gaps and zero
regressions. Production Tauri remains **NO-GO**.

The clean driver uses the ordinary composer to submit one test message,
observes a partial and completed reply, then reloads a second time. The
supervisor checks the actual list and history responses and the stream
counts. Success requires the same saved turn in the replacement document.
The coordinator binds both complete peer results after teardown. It consumes
the authorization once for comparison and once for publication.
A saved JSON row cannot authorize a new result. Keep the Electron scripted
provider separate. Neither peer uses a real agent.

After default staging run `node scripts/tauri-dev-shell-ordinary-chat-parity.mjs`
and `node scripts/tauri-dev-shell-ordinary-chat-smoke.mjs` separately.
Only the latter injects faults into a private package. Paired comparisons
must still run without restarts. To roll back, restore Tauri 37 code, catalog
and archived expectations together, regenerate inventory and restage.

### Offline project-folder lifecycle

The [approved Tauri 39 baseline](../scripts/tauri-workflow/baseline-tauri-39.json)
has SHA-256 `01a9fd6c3c7746d2c93a964087475aa84b87e43d6c92b4c63ab0a8ebdf44cd6e`.
On December 18, 2026, Sebastian Romero [approved the security boundary for
disposable profiles and this exact baseline](../reports/tauri-39-offline-project-folder-workspace-parity-implementation-report.md#human-security-and-baseline-approval).
Only Tauri `clean.location` moved from `worktree-only` to `both`.
Normal and strict runs each returned 15 matches, five known gaps and zero
regressions.

Electron checks both location controls. The Tauri driver switches between
them and leaves the real pickers and chat checks in place. After chat, it
must create a project-folder workspace, verify the same record across reload,
archive and restore it, and return to Development. The coordinator requires
separate proof for each protected outcome after both peers have quit.
A copied result cannot authorize either observation.

Run `node scripts/tauri-dev-shell-project-folder-parity.mjs` and
`node scripts/tauri-dev-shell-project-folder-smoke.mjs` separately after
staging. Keep crash tests outside the paired runs. To roll back, restore
the Tauri 38 code, proof rules, scenario catalog and archived baseline
together, restage and confirm 14 matches and six known gaps.
Production Tauri remains **NO-GO**.

### Offline project registration

Tauri 40 keeps the approved Tauri 39 reference in [the archive](../scripts/tauri-workflow/baseline-tauri-39.json).
The [approved Tauri 40 baseline](../scripts/tauri-workflow/baseline-tauri-40.json) has SHA-256
`45388f43fd26ba3b645511b1e99fe16044932d69fb052375cb8e3c3fcf543c41`.
On December 18, 2026, Sebastian Romero [approved the disposable security boundary
and this exact baseline](../reports/tauri-40-offline-project-registration-parity-implementation-report.md#human-security-and-baseline-approval).
Only Tauri `clean.project` moved from `registration-denied` to `menu-only`.
Normal and strict comparisons each returned 16 matches, four known gaps and zero regressions.

Electron checks both enabled menu entries. Tauri must also navigate to the offline clone
form and back, cancel local selection and complete a disposable registration after chat
and the project-folder lifecycle. The form cannot accept or submit a URL.

Require a fresh list on the new document, cancelled and confirmed removal, re-registration
with a distinct identity and default Settings, final removal and a return to Development.
Check one theme write and four additional membership notifications. On each add, verify
the displayed identity against the broker on that same document. The coordinator checks
the ordered identities against an isolated SQLite snapshot using a single-use digest bound
to this run. It releases the separate project receipt only after cleanup. Never persist
the digest or IDs in reports. A menu match gives no credit for cloning or real project access.

After default staging run `node scripts/tauri-dev-shell-ordinary-registration-parity.mjs`
and `node scripts/tauri-dev-shell-ordinary-registration-smoke.mjs` separately. Paired checks
substitute only the native selection outcome. Exercise the actual AppKit sheet in a packaged
app and an ordinary launch as separate evidence. For rollback restore the Tauri 39 code,
catalog, evidence rules and archived baseline together, restage and reproduce 15 matches
and five gaps in both modes. Production remains **NO-GO**.

## Review a change

1. Pin the checkout and preserve local changes. Update the ordered [catalog](../scripts/tauri-workflow/scenarios.mjs), route checks and evidence schema deliberately. Give each assertion a stable fixture and ID, a scoped success signal, an observable refusal where applicable and an actionable next step. Keep the drivers independent of the baseline.
2. Add independent tests for successful, stale, hidden, missing, unsafe and incorrect results. Prove the failure with the old behavior. Use temporary test copies for injected faults. Keep ordinary builds free of automation code.
3. Collect two fresh candidates on unchanged inputs. Compare source, inventory and catalog digests and the complete ordered observations. Investigate disagreements, unexpected refusals and any loss of a working control. Do not make an error expected just because it repeats.
4. Review each proposed expectation against the actual Electron behavior and the permitted Tauri scope. Record the reason for each change. Edit only the reviewed version, catalog digest and exact expected pairs in the baseline file. Run ordinary and strict comparison again, obtain independent native verification and require separate named human review before closure. No run rewrites its own expectations.

To back out, omit the comparison command and build the normal development shell without the probe feature. Restore default staging after an interrupted build. No database migration or production installation is involved.

### Tauri 42 offline Agents

Only Tauri `clean.agents` changed from Tauri 40, moving from `preferences-only`
to `cli-and-key`. Electron checks two enabled Claude Code method cards. Tauri
also has to exercise the simulated Claude Code and Codex lifecycle. Neither
peer signs in. The separate Tauri 17 macOS sign-in fixture gives no comparison
credit. Browser remains deferred and the other gaps are Environment and Integrations.

On the clean pair verify cancellation, refresh, independent CLI sessions, sample
key precedence, removal and disconnection. Require 20 ordered operations on
the original main document with four committed revisions per provider. Allow
only consecutive identical reads. Seal the trace before later reloads. Require
the launch-bound receipt and independent verification of both final records
before acknowledgement and after shutdown. A single-use grant applies to the
original pair and publication only. A broken control is a regression. Missing
or unsafe evidence blocks credit in every mode.

After default staging run `node scripts/tauri-dev-shell-offline-agents-parity.mjs`
and `node scripts/tauri-dev-shell-offline-agents-smoke.mjs` separately. The first
checks pure decisions with Rust Anything. The second drives a private package,
including crash injection. Neither can publish paired results. The strict comparison
keeps its separate Git proof.

On December 18, 2026, Sebastian Romero [approved the disposable security boundary](../reports/tauri-42-offline-agents-settings-and-connection-method-parity-implementation-report.md#human-security-and-baseline-decisions)
for offline Claude Code and Codex simulation. He also approved the
[Tauri 42 comparison baseline](../scripts/tauri-workflow/baseline-tauri-42.json) with SHA-256
`a718191e4bfd7990d8e45dd18d5c77ef2c21e7c3f0c34e7ef67b9423f8a5da95`.
Normal and strict comparison each recorded 17 matches, three known gaps and zero
regressions. Production Tauri remains **NO-GO**.

### Tauri 43 offline Environment

Electron inspects two enabled Add controls. Tauri must demonstrate cancellation,
both editors, duplicate correction, ordered arguments, masking, saved changes,
refresh and removal in the visible User panel. The native verifier checks the
trace at the invalid draft and again after the sixth commit. The coordinator
checks both private files against independent expected bytes before acknowledging
and after shutdown. Only the original verified pair can spend the Environment
receipt. A copied report, a recovery run or a baseline expectation grants nothing.

After default staging run `node scripts/tauri-dev-shell-offline-environment-parity.mjs`
for pure Rust Anything differential checks and separately run
`node scripts/tauri-dev-shell-offline-environment-smoke.mjs` for private packaged
failure windows. The strict comparison retains its independent Git proof.
No real environment, credential, command or MCP connection is tested.
Browser stays deferred and production Tauri remains **NO-GO**.

The [Tauri 43 implementation report](../reports/tauri-43-offline-environment-and-mcp-settings-parity-implementation-report.md#independent-verification-and-human-decisions)
records two identical candidates and successful normal and strict comparisons.
On December 19, 2026, Sebastian Romero approved the disposable security boundary
for offline Environment and MCP editing. He also approved the
[Tauri 43 comparison baseline](../scripts/tauri-workflow/baseline-tauri-43.json) with SHA-256
`26c8456f81d1862dce9c20c707f4e414bd907eb6068113988e50bc125028af31`.
Only Tauri's Environment observation changed. Both modes recorded 18 matches,
two known gaps (Browser and Integrations) and zero regressions.

### Tauri 44 offline Integrations

For `clean.integrations`, Electron checks that Jira Refresh is enabled.
Tauri must show the simulation warning, refresh the status, handle a missing
installation, cancel an attempt, connect, reopen the panel, cancel a renewal,
renew successfully and log out. GitHub account management lives under Git and
stays unavailable. Neither observation demonstrates access to a real account.

The native comparison checks the prefix after the first cancellation and the
complete sequence on one feed and generation. The final read must show revision
5 signed out. Verify that slot A contains that record and B still holds revision
4 connected, both before acknowledgement and after exit. Unused slots must be
empty. Spend the sixth receipt once with the original paired observations.
A saved report, a private test run and a baseline cannot grant a match.

With default staging, run `node scripts/tauri-dev-shell-offline-integrations-parity.mjs`
for pure decision checks and `node scripts/tauri-dev-shell-offline-integrations-smoke.mjs`
for real WebView interaction and recovery. The strict comparison keeps its Git
check. Browser stays deferred and production Tauri remains **NO-GO**.

The [Tauri 44 verification report](../reports/tauri-44-offline-integrations-settings-parity-implementation-report.md#independent-verification-and-human-decisions)
records two identical candidates and successful normal and strict comparisons,
with 19 matches, the deferred toolbar gap and no regressions. Independent native
verification reproduced the strict result byte for byte.

On December 19, 2026, Sebastian Romero approved the disposable security boundary
for simulated Jira in User Settings. Real account access remains unavailable.

Sebastian Romero also approved the [Tauri 44 comparison baseline](../scripts/tauri-workflow/baseline.json)
on December 19, 2026 with SHA-256
`d2b1d1c6ebb0ea156448482fc6e9c2a31ac427cef8556cf30e67d3a5bd7af3ff`.
Only Tauri's `clean.integrations` observation changed from the Tauri 43 archive.
Browser remains deferred and production Tauri remains **NO-GO**.

## Offline and interruption boundaries

The packaged Tauri app and sidecar run under a macOS network policy. Electron uses its own Chromium renderer sandbox. Before importing the real main entry point, the test bootstrap blocks main-process network calls, blocks external requests in Chromium sessions and restricts tool discovery and child launches. It checks the blocked pricing refresh and fallback. The migration and Git subprocesses have their own macOS policies. Git reads use the actual repository. The test denies the optional post-turn checkpoint write to keep the initial refs intact. This evidence applies to the fixed synthetic actions only. It does not establish general network confinement for arbitrary Electron code or test checkpoint creation.

Only Playwright's two local Electron automation listeners are expected. The launcher checks their binding and closure. Leave debug environment variables unset. Use Ctrl+C to interrupt. Wait for cleanup, then check the exit status. A forced stop, missing receipt or uncertain ownership requires investigation even if an app window disappeared.
