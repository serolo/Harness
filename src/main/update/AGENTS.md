# Application updater invariants

This subsystem is the main-process trust boundary around `electron-updater`.

- `UpdateService` is the single observable state machine. Every transition goes through
  `setStatus`, stores a clone-safe snapshot, and synchronously broadcasts a cloned snapshot.
- The real updater is injected only for a packaged build with valid embedded `app-update.yml`
  metadata for the public `serolo/Harness` GitHub repository. Development, unsigned local, missing,
  or corrupt-metadata builds stay network-free and report `unsupported`.
- Keep updater-owned autoDownload, autoInstallOnAppQuit and allowPrerelease disabled.
  Launch checks offer updates by default. Only explicit opt-in in app-global update-preferences.json
  permits a background download. A skipped version stays suppressed on launch even with opt-in.
  Manual checks can revisit it. Remind Me Later dismisses the offer until a manual check or relaunch.
- `update:getStatus` only hydrates. `update:check` checks metadata and `update:download` accepts
  the current offer. Only `update:install` can restart after download. The renderer supplies
  only a boolean preference, never a version, URL, path, token, channel or install flag.
- Updater errors are logged technically in main and reduced to a concise renderer-safe message.
  Never expose credentials, signed URLs, filesystem paths, raw updater objects, or release secrets.
- Embedded metadata validation and updater import stay behind the injected `loadReleaseUpdater`
  seam. Invalid/missing metadata must return before the importer is called.
- Resolve `electron-updater` through `autoUpdaterFromModule`: packaged Node runtimes expose the
  CommonJS singleton under `default.autoUpdater`, while bundlers may provide a named export. The
  resolved object must satisfy the narrow updater surface or fail closed.
- Download progress accepts only finite numeric percentages and clamps them to `0..100`.
- Production artifacts must be Developer ID signed, hardened-runtime enabled, notarized, and
  fully verified before a GH-token-scoped step uploads them to a human-reviewed GitHub draft. Build
  and verification steps never receive `GH_TOKEN`; release uploads never clobber existing assets.
  Stable releases are forward-only; never replace published tag assets.
- Every production release publishes one coherent updater set: `latest-mac.yml` plus macOS zip
  assets, `latest.yml` plus the signed Windows NSIS installer, and `latest-linux.yml` plus the Linux
  AppImage. Platform builders verify native-module architecture before the publisher can run.
- The GitHub feed can contain HTML. Parse it offline into bounded plain text and
  carry changes only for the matching version through download and completion.
  Review the commit subjects in the draft before publication. The published
  release body supplies the in-app change list.
- Stapling changes the final DMG bytes. Refresh the size and SHA-512
  after stapling and verify them again on the downloaded handoff before creating the draft.
  Keep the ZIP and legacy ZIP fields intact. Only ZIPs need published blockmaps.
