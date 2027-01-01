# Harness Local 0.3.0 file editing

The macOS development bundle now edits existing UTF-8 files from the selected workspace. Save writes to the shared checkout. Done rereads the preview. Dirty editors prompt on Done, Escape, window close and ⌘Q. Drafts stay in the webview and are lost on forced termination or reload.

## Boundaries and review

The existing typed command begins a session only for the current selection and matching preview. Subsequent saves take the session token and contents. Rust checks file and directory identity, the original bytes and permissions, then exchanges a synced same-directory file with the original. It checks the displaced version before cleanup. No new Tauri permissions, execution paths, Node runtime, database or profile changes were needed.

Independent review passed. Page loading now revokes orphaned sessions. If cleanup fails after a successful exchange, Rust retains the new file identity and reports the location of the previous version. Other processes can still race filesystem operations. If a save reports an unresolved exchange, copy the draft and inspect both named files before proceeding. Filesystems without atomic exchange cannot save.

## Verification

- All 548 daily tests passed with npm run check, including 16 Harness Local tests. The frontend and debug app built successfully.
- All 26 local Rust tests passed. Locked Cargo checks passed for both shells. Local Clippy, formatting, ESLint and git diff checks passed.
- Synthetic SQLite capture and runtime ledger matched the pinned references.
- The installed macOS app saved a temporary file with ⌘S. Cancel kept a later draft after ⌘Q. The close button offered the same prompt. Discard exited. Disk and the reopened preview contained only the saved text. Forgetting the test repository restored the original profile byte for byte.

## Rollback

Quit Harness Local and restore the previous 0.2.0 app bundle. Both versions read the same profile. Rolling back the app leaves saved checkout changes in place.
