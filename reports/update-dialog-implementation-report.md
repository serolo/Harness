# Update dialog implementation

Implemented [the dialog plan](../plans/update-dialog-plan.md) sequentially.

- Added a bounded offline release-note parser in `src/main/update/releaseNotes.ts`. Promoted the existing parse5 package to a runtime dependency in the npm manifest and lockfile.
- Appended optional plain text to UpdateStatus in `src/shared/ipc.ts`. Updated the main update service, tests and subsystem instructions to preserve notes through completion.
- Updated UpdateModal, useAppUpdate and renderer tests to show versions, changes, progress, background dismissal and consent to restart.
- Updated the draft creation step in the release workflow to seed editable notes from commit subjects. Review these before publishing. Existing drafts and tags are unchanged.

## Verification

All blocking gates passed using Git 2.50.1. The full suite passed 2,280 tests with 3 skipped. The advisory dependency audit reported 51 findings. All 3 Electron boot tests passed. A local Electron run with simulated updater events verified opening, hiding, reopening from the menu at a later percentage, completion and deferral. The workflow parsed as YAML and the note generation shell step produced both changes for v0.0.10.

## Updater, IPC and release workflow review

The parser retains text only, excludes active content and bounds payload size. The IPC addition is optional and append-only. No renderer privileges, installation permissions, signing credentials or publishing permissions changed. The dialog relies on the updater for progress and uses an indeterminate bar when unavailable. No signed update or live release workflow was run for these changes.

Ready for review.
