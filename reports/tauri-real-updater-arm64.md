# Packaged Tauri updater rehearsal on arm64

**Passed on 2026-11-26.** The disposable Tauri promotion app installed the signed `0.2.0` bundle
over `0.1.0` through the real updater plugin on native Apple Silicon. The installed executable
matched the expected digest, passed strict bundle signature verification, and launched the
renderer. The runner then restored and booted its retained `0.1.0` bundle.

## Failure and recovery

| Stage | Cases | Observed result |
| --- | --- | --- |
| Update check | Wrong architecture, channel or archive URL, downgrade, Electron metadata, offline | Stopped before downloading the archive |
| Download | Wrong key, wrong signed version, tampered archive, truncated archive, connection dropped during transfer | Rejected the download |
| Installation | Correctly signed file with an invalid archive format | Rejected the installation |

After each failure the runner checked the original executable digest, verified the bundle, booted
the `0.1.0` renderer, and checked that the synthetic profile sentinel was unchanged. Its bytes also
matched after the successful update and after restoration. The plugin scratch directory was empty
at each checkpoint. The runner removed the rehearsal directory on exit. Separately, the retained
Electron package from the controlled benchmark opened a synthetic workspace.

## Reproduce

Run `npm run tauri:promotion:update:smoke` on a native macOS host. The runner builds two ad-hoc
signed bundles, signs the update with a temporary updater key, and uses a loopback feed. Its
packaged-update code runs through a private native entry point, with the existing WebView
capabilities. The test profile and all installation destinations are disposable.

```json
{
  "schemaVersion": 1,
  "status": "passed",
  "architecture": "arm64",
  "realUpdaterInstallProven": true,
  "failedUpdatesRejected": 12,
  "profileUnchanged": true,
  "interruptionObserved": true,
  "updatedVersionRelaunched": true,
  "knownGoodRecovered": true
}
```

## Validation and limits

The final repository gate passed all 2,893 tests across 257 files and built Electron. Rust tests
and Clippy passed. The dependency audit reported advisory findings. The native run left no
rehearsal directory, and the WebView capability set and shared IPC contracts are unchanged.

The interruption was a network disconnect during download. The profile check covered a sentinel
file in the throwaway directory. Application database migration, interruption during the
filesystem swap, native Intel execution, and Developer ID signing and notarization remain
unverified.
