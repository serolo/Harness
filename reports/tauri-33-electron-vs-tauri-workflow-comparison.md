# Electron and Tauri after Tauri 33

Compared on 2026-12-17 on macOS arm64, using the working tree at `23e6831` with the local Tauri changes. **Production Tauri remains NO-GO.**

The first place to improve the default shell is the selected workspace. Its toolbar offers tools that cannot load, and a failed Git query looks like a clean checkout. A developer should be able to tell the difference between an empty result, a feature available in a separate test mode, and a feature that has yet to be implemented.

## What was compared

The current Electron build and Tauri ran concurrently with separate temporary profiles and Git worktrees. Each had a pinned Development workspace, a main branch and a tracked README. Branch names and project labels differed. Electron used the test harness, mock Keychain and a scripted agent. No existing Harness profile was used for the comparison.

The ordinary `npm run tauri:dev` launch ran first. macOS accessibility could not address its unbundled executable, so the direct UI comparison used the unsigned debug app built by the repository's smoke helper with the same default synthetic mode. The standard Tauri smoke passed 25 routes with one restart. The separate Settings smoke passed seven routes and verified theme, branch suggestion, project preference, reload and restart. These counts overlap with the route inventory.

## Paired observations

| Workflow | Electron | Default Tauri |
| --- | --- | --- |
| Select Development | Workspace details, chat tab and enabled composer | Workspace details loaded. New chat left the composer and model selector disabled. |
| Chat | A scripted message completed and named the tab | No usable default chat context. Separate offline modes exercise chat. |
| Files → All files | Listed `README.md` | Showed “Capability unavailable in the Tauri development shell.” |
| Files → Changes | Loaded the clean worktree and showed staging and commit controls | Showed zero changes and empty lists alongside a capability error. The zero count cannot establish a clean worktree. |
| Usage and Workspace Metrics | Both dashboards loaded with the synthetic turn | Both reported that the analytics overview failed to load. |
| New Workspace | Location, creation mode and PR, branch and issue choices | Branch choices only. Selecting main enabled Create in both apps. Both dialogs were cancelled. |
| Add project | Offered local repository and clone actions | Offered both actions. Add local repo returned “invalid development shell request”. No folder was selected or cloned. |
| Settings → Agents | Offered CLI and API key choices under the test harness | Showed preferences and an explicit account setup and execution restriction. Environment and Integrations also described their limits. |
| GitHub | Reported no connected account | Reported GitHub reads unavailable and offered Retry. No authenticated operations tested. |
| Workspace toolbar | Included Browser and Terminal | Browser absent. Terminal opened with an input. No shell commands were entered. |

## What is missing

The [checked inventory](tauri-route-inventory.md) spans all development modes. It lists 61 of 214 commands, 7 of 24 events and 6 of 11 streams with restricted support. That leaves 153 commands, 17 events and 5 streams unavailable. The 74 restricted routes do not coexist in a single launch. These are API counts, not a percentage of product completion.

- **Already demonstrated separately.** Offline chat and streaming, Git review and whole-file staging, Knowledge, test project registration, agent sign-in and run fixtures have separate entry points and safety boundaries. See the [development shell guide](../spikes/tauri-dev-shell/README.md). A successful fixture does not grant access in ordinary development mode.
- **Missing across modes.** Examples include `workspace:listDirectory`, `workspace:readFile`, `project:clone`, `git:commit`, stash and remote operations, review comments, analytics dashboards, browser control, scheduled tasks, and GitHub, Jira and Linear mutations. The [workflow backlog](../docs/tauri-route-parity.md#remaining-development-work) tracks the broader scope.
- **Unverified in this comparison.** Real provider responses, account permissions, external services, integration writes, user repositories, imported profiles, and production packaging. An enabled button alone is insufficient evidence.

## Recommended next test

Start with a single disposable workspace in ordinary development mode. Make Files list and preview a bounded synthetic README, and show an explicit unavailable state when a Git query fails. Compare a clean tree with a changed one so a false zero fails the test. Keep directory traversal, symlink escapes, oversized files and stale selections in the negative cases. Keep private-index writes confined to the approved staging fixture until the combined mode has its own review.

Use the same workflow against isolated Electron and Tauri instances. Capture which controls are enabled, the resulting UI state, event counts, persisted changes after reload and cleanup. Use Rust Anything for deterministic logic that has a Rust implementation, such as file ordering, preview eligibility and Git projections. Compare it with the actual TypeScript reference using recorded and held-out cases. Native UI checks remain necessary for missing routes, disabled controls, WebView behavior and process recovery. The [Tauri 33 proof](tauri-33-offline-git-staging-and-unstaging-implementation-report.md#rust-anything-gate-diagnosis-and-repair) is an example. Rust Anything was not rerun for this UI comparison.

## Cleanup

The first unbundled Tauri launch reported a process-scan error when interrupted. Subsequent native smoke runs passed. The debug app exited normally and its fixture cleanup checks passed. The isolated Electron process remained open after its database closed and was stopped separately. No Tauri session roots remained. The test profiles, scratch checkout and regenerated Cargo target were removed. The original running Harness instance was left open.
