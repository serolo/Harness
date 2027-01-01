# Harness for Tauri development

## Harness Local for real repositories

Open **Harness Local.app** from your user Applications folder or run `npm run local` from this checkout to build and open a separate macOS development bundle. The app embeds its interface and uses Rust directly. Node 22 and npm are build tools only for this app.

Use **Open repository** (⌘O) to choose the root of a normal Git checkout. Browse folders, filter the current folder, inspect the branch and preview UTF-8 files up to 1 MiB. Use ⌘R to refresh. The app remembers up to 32 repositories and the last selection in `~/Library/Application Support/com.serolo.harness.local/projects.json`. **Forget** removes a saved entry and leaves the checkout untouched.

### Use Claude Code or Codex

Open a trusted Git checkout, choose **Claude Code** or **Codex** and click **Start** for that CLI. The interactive terminal starts in the repository root. Harness requests manual permissions for Claude Code and workspace-write with on-request approvals for Codex. These flags apply only to this launch. Review the CLI's own sign-in, folder trust and permission prompts. It can run real commands, edit files, access data with your account permissions and send information to the provider. Usage charges may apply. The file explorer's exclusions do not restrict agents.

Switch between **Files**, **Claude Code** and **Codex** without stopping either session. Both agents share the checkout, so avoid overlapping writes. Returning to Files refreshes the listing and preview. Exit in the CLI or use **Stop** before changing repositories, workspaces or settings. Stop and confirmed quit interrupt the CLI's process group. Detached jobs can keep running. Harness keeps terminal state in memory and does not restore sessions after restart. The CLIs manage their own history and credentials.

Finder launches look for the installed CLIs in ~/.local/bin, Homebrew bin directories, the Codex and ChatGPT application bundles, numbered NVM installations and standard system directories. Shell aliases and profile scripts are not loaded.

### Files and workspaces

Each repository starts with a **Main** workspace. Create a named workspace in the sidebar to keep a separate folder and file open for another task. Switching repositories or quitting restores the last active workspace for each repository. All workspaces share the same Git checkout. Removing a workspace discards only its saved location. Forgetting a repository removes its workspaces too.

In **Settings**, choose the system, light or dark theme, set the file preview size from 11 to 22 px and toggle line wrapping. Save settings to apply them across repositories. The app stores preferences and relative file paths locally. It never copies file contents to the project list.

Use **New folder** or **New file** in the current folder. Enter one name and choose **Create**. Harness opens the new folder or starts editing the new empty file. Creation writes to disk immediately. Discarding the first draft leaves the empty file in place. Existing names are never overwritten. Create nested folders one level at a time.

Choose **Edit** in a file preview. **Save** (⌘S) writes to the checkout and keeps the editor open. **Done** or Escape returns to the preview. If you have unsaved changes, Done, window close and ⌘Q offer to save, discard or cancel. Drafts live in memory and can be lost on a crash or forced quit. If the file changed on disk, copy your draft before discarding and reopening it.

Editing supports existing writable UTF-8 text files up to 1 MiB with consistent LF or CRLF endings. Saves preserve the byte order mark and executable mode. Hard links, special permission bits and filesystems without atomic file exchange are unsupported. Linked worktrees and a general-purpose shell tab remain unavailable in Harness Local. Symlinks, most hidden files and common credential filenames are excluded. Ordinary files can still contain sensitive information.

Build with `npm run local:build`. After building the frontend, run `cargo test --locked --manifest-path apps/local/src-tauri/Cargo.toml` for native checks. The local interface tests run in `npm run check`.

## Disposable development preview

This local Mac checkout starts the T59 renderer in Tauri with a supervised Node sidecar. Both development commands open the same app.

```sh
cd ~/Harness-Tauri/Harness
nvm use
npm run dev
```

Use Node 22 with npm, Rust and the Apple command line tools. If Node 22 is already active, skip `nvm use`. The first launch may compile Rust dependencies. Close any other development shell using port 1433 first.

Select **Development** to explore the app. Start with the sidebar, Files → Combined, Settings and chat. Record what you expected, what happened and the shortest steps to reproduce in [GAPS.md](GAPS.md). Save notes outside the disposable project before quitting with ⌘Q.

### What works in the disposable preview

The session uses synthetic project data. Preferences, chat and workspace state are temporary. Chat is simulated. Real Claude and Codex execution, persistent project storage, Browser and Claude in Chrome are unavailable. The terminal runs a real local shell with your account privileges. Do not enter credentials or run untrusted commands. The diagnostic switch and sample creation controls have been removed.

| Command | Purpose |
| --- | --- |
| `npm run dev` or `npm run tauri:dev` | Launch the Tauri development app with no flags |
| `npm run check` | Typecheck both processes, run the focused daily tests and build the renderer |
| `npm run tauri:dev:stage` | Prepare the checksum-verified Node runtime and native dependencies |
| `cargo check --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml` | Check the Rust shell |

This machine has the dependencies and sidecar staged. To restore the frontend dependencies, use `npm ci --ignore-scripts`. The separate stage prepares SQLite and PTY bindings for its pinned runtime. Initial installation and staging may need network access when caches are missing.

## Scope

This independent source snapshot derives from the private T59 successor, based on c120d486. It has no remote. The original migration tree retains the historical proof inputs, comparison tools and approval records. The daily checks cover the launch policy, shared contracts and Tauri transport. They do not satisfy the original release gate. Production Tauri remains NO-GO.
