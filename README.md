# Harness Local

Harness Local is the standalone macOS Tauri application. Rust serves the bundled React interface directly. The app runs without Node, a sidecar or a development server. Claude Code and Codex are optional external programs and may have their own runtime requirements.

## Build and run

Use macOS, Apple Command Line Tools, stable Rust, Node 22 (see `.nvmrc`) and npm. From the repository root, run the following commands. Skip `nvm use` if you already have the pinned Node version.

```sh
nvm use
npm ci
npm run dev
```

`npm run dev`, `npm run tauri:dev` and `npm run local` build and open the same debug app. Use no flags. The first build compiles the Rust dependencies. Quit the running app before relaunching. Development builds share the Local project list with other builds using the same app identifier.

| Command | Result |
| --- | --- |
| `npm run typecheck` | Check Local and the shared TypeScript contracts |
| `npm test` | Run the Local, launcher and shared tests |
| `npm run local:frontend` | Typecheck and bundle the Local web assets |
| `npm run build` or `npm run local:build` | Build the debug bundle at `apps/local/src-tauri/target/debug/bundle/macos/Harness Local.app` without opening it |
| `npm run check` | Typecheck, run tests and build the app without launching it |

Run the native checks after `npm run check` so the bundled assets and icons are available.

```sh
cargo check --locked --manifest-path apps/local/src-tauri/Cargo.toml
cargo test --locked --manifest-path apps/local/src-tauri/Cargo.toml
```

## Continuous integration

[Harness Local CI](.github/workflows/harness-local.yml) runs the **Harness Local (macOS)** check on pull requests targeting `tauri` and pushes to `tauri`. To reproduce it on macOS, use the Node 22 version in `.nvmrc`, run `npm ci` and `npm run check`, then run both locked Cargo commands above. The debug build generates the assets and icons needed by the native checks. CI stops on failure and never opens or publishes the app.

The [historical preview suite](plans/harness-local-standalone.md) stays at checkpoint `02511fd4cc374679fae05ebb2eaec19ee8b3817d` with its own dependencies.

## Use Harness Local

Use **Open repository** (⌘O) to choose the root of a normal Git checkout. Browse folders, filter the current folder, inspect the branch and preview UTF-8 files up to 1 MiB. Use ⌘R to refresh. The app remembers up to 32 repositories and the last selection in `~/Library/Application Support/com.serolo.harness.local/projects.json`. **Forget** removes a saved entry and leaves the checkout untouched.

### Use Claude Code or Codex

Open a trusted Git checkout, choose **Claude Code** or **Codex** and click **Start** for that CLI. The interactive terminal starts in the selected workspace’s checkout root. Harness requests manual permissions for Claude Code and workspace-write with on-request approvals for Codex. These flags apply only to this launch. Review the CLI's own sign-in, folder trust and permission prompts. It can run real commands, edit files, access data with your account permissions and send information to the provider. Usage charges may apply. The file explorer's exclusions do not restrict agents.

Switch workspaces within the repository while agents run. Select the workspace and agent tab again to see its terminal and status. You can run two sessions total, with one per agent per workspace. Workspaces that share a checkout can edit the same files. Returning to Files refreshes the listing and preview.

**Stop** targets that session's local process group. Confirming quit requests a stop for all sessions. Detached jobs can keep running. Exit or stop active sessions before changing repositories, managing workspaces or changing settings. Terminal state stays in memory and sessions are not restored after restart. The CLIs manage their own history and credentials.

Finder launches look for the installed CLIs in ~/.local/bin, Homebrew bin directories, the Codex and ChatGPT application bundles, numbered NVM installations and standard system directories. Shell aliases and profile scripts are not loaded.

### Files and workspaces

Each repository starts with **Main**. Choose **New workspace** to create an independent Git worktree. Enter a workspace name, an unused branch and an existing local base branch. Harness checks out the committed base in a private folder under the Local profile’s `worktrees` directory. Uncommitted edits stay in the original checkout. Use a trusted, ordinary checkout on the same volume as the Local profile. Avoid concurrent changes to Git metadata or worktree registrations during creation. A branch already selected by another checkout is reserved even before its first commit. Names for Git branches support ASCII letters, digits, dots, underscores, hyphens and slashes. Repositories using custom filters, includes or redirected worktrees may be refused.

Select a worktree by name to browse, edit and start agents in that checkout. Expand its branch to see the path. Creation leaves the current selection unchanged. To save another browsing location in the original checkout, turn off **Independent Git worktree**. Each workspace remembers its folder and file across restarts.

Harness saves the workspace ID and directory identity before Git starts. If creation is interrupted, refresh and inspect the listed path and `git worktree list` before taking further action. If the selected worktree is missing, changed or incomplete, restore it and refresh or select another workspace. Harness never substitutes the original checkout. Harness does not delete worktrees or branches. Forgetting a repository removes its saved entries, so copy any paths you need first. Older versions cannot read a profile containing worktree records. Back up the profile before downgrading and use a separate profile for older builds.

In **Settings**, choose the system, light or dark theme, set the file preview size from 11 to 22 px and toggle line wrapping. Save settings to apply them across repositories. The app stores preferences and relative file paths locally. It never copies file contents to the project list.

Use **New folder** or **New file** in the current folder. Enter one name and choose **Create**. Harness opens the new folder or starts editing the new empty file. Creation writes to disk immediately. Discarding the first draft leaves the empty file in place. Existing names are never overwritten. Create nested folders one level at a time.

Choose **Edit** in a file preview. **Save** (⌘S) writes to the checkout and keeps the editor open. **Done** or Escape returns to the preview. If you have unsaved changes, Done, window close and ⌘Q offer to save, discard or cancel. Drafts live in memory and can be lost on a crash or forced quit. If the file changed on disk, copy your draft before discarding and reopening it.

Editing supports existing writable UTF-8 text files up to 1 MiB with consistent LF or CRLF endings. Saves preserve the byte order mark and executable mode. Hard links, special permission bits and filesystems without atomic file exchange are unsupported. The repository picker accepts main checkouts only. Linked worktrees must be created in Harness Local. Symlinks, most hidden files and common credential filenames are excluded. Ordinary files can still contain sensitive information.

## Development scope

Track current limitations in [GAPS.md](GAPS.md). The synthetic preview, sidecar staging and Rust migration experiments are historical. See the [ownership audit and checkpoint instructions](plans/harness-local-standalone.md) to reproduce their tests in isolation. This workflow creates a local development build only.
