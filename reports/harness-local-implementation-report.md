# Harness Local for macOS

The separate development bundle in `apps/local` opens real Git repository roots through the native folder picker. The bundled React interface uses a typed Tauri transport. Rust reads files and stores the selected project and saved root identities in a private JSON file. Forget removes only the registration. The app has no Node runtime, shell commands, remote operations or SQLite migrations. The existing disposable preview remains separate.

The first build supports regular checkout roots, branch display, navigation, filtering and bounded text previews. Linked worktrees, edits, workspace sessions, terminals and agent execution remain open. No production release was made.

## Verification

- All 11 native tests and 536 npm tests passed, including four new renderer tests. Both locked Cargo checks, the daily build, the local app bundle and local Clippy passed.
- Independent review of filesystem access, storage, packaging and transport found a redirected root and missing-folder refresh issue. Both regression tests failed before the fixes and passed afterward. Re-review passed.
- The installed app opened a synthetic Git repository through the macOS picker, displayed its branch and nested file, restored the project after quit and relaunch, and forgot the project without removing its file. The app was left at the empty repository picker.
- The historical gate script is absent. Human security review is pending before release.

## Rollback

Quit Harness Local and remove its app bundle to stop using it. The disposable app has separate storage. The project list remains under the user's Application Support directory in com.serolo.harness.local. No project files require conversion.
