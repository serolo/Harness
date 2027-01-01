# Harness Local 0.2.0

The installed macOS development app now saves up to 32 named browsing workspaces per repository. Each retains its folder and selected text file. The app remembers which workspace was active for each repository and applies theme, preview font size and wrapping across all repositories. Workspaces share a checkout. No checkout writes, new native permissions or Node runtime were added.

## Persistence and rollback

The Rust library reads the original unversioned project list and creates a Main workspace for each saved repository in memory. The first successful change atomically replaces the same private projects.json file with version 2. The file stores preferences, repository registrations and relative locations, never preview contents. Opening the same repository preserves its workspaces. Replacing a checkout at the same path requires explicitly forgetting the former registration. Original identities and read restrictions are checked on access.

The 0.1.0 app cannot read version 2. To roll back, quit Harness Local, preserve the current JSON separately and restore the previous app with its matching unversioned projects.json under ~/Library/Application Support/com.serolo.harness.local/. Reopening the old profile omits changes since the backup. No repository or SQLite conversion is needed.

## Verification

- 18 native tests, nine local renderer and transport tests, and 541 npm tests including the nine local tests passed. Both locked Cargo checks, rustfmt, Clippy, targeted ESLint, Prettier, daily build and local bundle passed. The synthetic SQLite capture matched the original baseline.
- Independent review of storage, transport and repository access caught silent loss of workspaces after a path replacement. The regression test failed before the fix and passed afterward. Re-review passed.
- In the installed app, Main held README.md and Review held src/index.ts. Quit and relaunch restored Review and its preview. Main retained its own file. Light appearance, 16 px text and line wrapping persisted. Restored the prior settings and forgot the test registration. Both fixture files were unchanged.
- This is a local development build. The historical gate script is absent and human security review remains pending before release.
