# Tauri release-readiness proof

This checklist applies only to the disposable `com.serolo.harness.tauri-promotion-proof` candidate.
The workflow is manual and non-publishing; production identifiers, feeds, updater keys, and release
permissions are excluded.

## Architecture and packaging

- Stage Node 22.12.0 / ABI 127 and exact native modules on a matching host.
- arm64 runs on an arm64 host; x64 runs on a native Intel host. Rosetta and cross-builds stay pending.
- Verify the Rust executable, Node runtime, `better-sqlite3`, and `node-pty` Mach-O architectures.
- Execute packaged synthetic smoke, crash/shutdown cleanup, and process-residue probes.

Tauri 13 prepares a [manual Intel workflow](../.github/workflows/tauri-native-intel-proof.yml)
for the disposable package and loopback updater. It accepts a pinned checkout and records redacted
results in the job summary. Native Intel execution is pending. A controlled physical Intel Mac is
needed for the separate five-sample Electron/Tauri performance pair. See the
[Tauri 13 proof status](../reports/tauri-13-native-intel-macos-promotion-proof.md).

## Exclusive database ownership

Run `npm run tauri:promotion:ownership:smoke` on native macOS to build and run the paired ownership
rehearsal. The runner launches a separate headless Electron proof and the packaged Tauri promotion
app with its bundled Node worker. It creates current-schema test profiles and accepts no external
profile, database, executable, or process identifiers. Each contention case checks denial before
SQLite opens. Crash cases verify the prior generation, wait for any DB-capable worker to exit, and
check committed and uncommitted SQLite changes before writing again.

This exercise covers cooperating processes and a local disposable profile. Installation-wide
profile ownership and recovery from host power loss remain outside its evidence.

## Credential reauthentication

`bash ci/tauri-credential-gates.sh --local` exercises the durable journal, redacted protocol, and
fixture regressions without accessing Keychain. The packaged provider rehearsal requires a
disposable, graphical macOS test login named `harness-credential-proof` with a disposable
owner-only login keychain and no administrator membership. The provisioner authorizes the
login with a root-owned, non-user-writable `/private/var/db/harness-tauri-credential-proof`
file containing `harness-credential-proof-v1:<uid>` followed by a newline. The runner and
packaged app verify the OS identity. A temporary `HOME` alone provides no eligibility.
Before preflight, verify the disposable account owns its canonical, single-link login Keychain
file and set its mode to `0600`. macOS can initially create that file with mode `0644`.

On that isolated login, `npm run tauri:promotion:credential:smoke -- --provider-preflight`
checks the exact-target Keychain provider, and `npm run tauri:promotion:credential:smoke` runs
the crash and rollback matrix. The rehearsal uses random fixture values, a separate Electron
profile, and the same signed Tauri bundle throughout. The evidence is specific to this
disposable file-based provider. The native arm64 preflight, all five crash cases, and Electron
rollback passed on the repaired run and the independent native rerun. Sebastian Romero approved
the disposable-profile security boundary on 2026-11-26. See the
[Tauri 12 evidence](../reports/tauri-12-credential-reauthentication.md).
Production provider selection remains open, and production Tauri remains NO-GO.

## Updater trust and rollback

`npm run tauri:promotion:update:smoke` runs the packaged rehearsal on a matching native macOS host.
It builds two throwaway bundles and signs the update with an ephemeral updater key and signed
version. Only these throwaway build configurations enable HTTP. The native updater is confined to
two fixed `127.0.0.1` routes, rejects redirects and proxies, and installs only into a private bundle
owned by the rehearsal. The runner boots the installed version after each failure and verifies the
synthetic profile bytes. It then installs and boots the signed new version, restores the retained
known-good bundle, and boots it again. The existing `tauri:promotion:smoke` reports the separate
signature and state-model evidence.

The arm64 rehearsal installed and booted the signed new version, rejected 12 failure cases, and
booted the retained Tauri bundle after restoration. A separate smoke booted the retained Electron
bundle with a synthetic workspace. Native Intel execution and interruption during the filesystem
swap remain unverified. See the [arm64 evidence report](../reports/tauri-real-updater-arm64.md).

## Signing and notarization

The manual arm64/x64 jobs require real Developer ID and App Store Connect credentials. Credentials
are materialized only in runner-owned mode-`0600` files/ephemeral keychains and removed under an
`always()` cleanup step. Nested Node/native/helper code is signed inside-out with hardened runtime,
then the app and DMG are signed, submitted, and stapled.

Blocking verification includes `lipo`, `codesign --verify --deep --strict`, Team ID/designated
requirement inspection, `spctl --assess --type execute`, `xcrun stapler validate`, mounted-DMG launch,
and packaged smoke. Ad-hoc signing, missing Apple credentials, unstapled media, or unsigned nested
code remains pending/failed. Artifacts have short retention and are never published.

## Benchmark decision

Electron and the disposable candidate run five samples per workload on identical physical hardware
with equivalent fixtures, optimization, telemetry state, and complete owned process trees. This is
architecture-candidate evidence because full application parity does not yet exist. A workload
mismatch or missed approved ADR budget is a NO-GO; thresholds are not amended here.
