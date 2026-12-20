# Tauri 10A verified local repository read evidence

## Decision

Tauri 10A is **closed** as a fixture-verified development-shell phase. Sebastian Romero approved
the Tauri 10A checkout boundary on 2026-11-25. The approval covers one manually requested branch
check for an explicitly selected primary checkout, using a bounded `.git/HEAD` read after active
project authorization and a grant that ends on sidecar exit, main-window closure, or directory
replacement. Ordinary `imported-read-only` offers four database reads. The optional real-checkout
rehearsal is pending separate authorization. Production Tauri remains **NO-GO**.

## Reviewed entry

The baseline is `af35da7ce309b90cf3a092aad5413fe372baca92`. It contains the Tauri 09 migration,
imported renderer follow-up, and the two Tauri 09 reports. Sebastian Romero approved the Tauri 09
boundary on 2026-11-25. The entry review independently passed the UI follow-up and the historical
Tauri 09 gate passed with 199 focused tests, 24 Rust tests, and both native regression smokes.
The new inventory verifies this commit and its report digests, then checks staged, unstaged, and
untracked paths against the phase allowlist.

## What the tests demonstrated

| Check | Result |
| --- | --- |
| Full Harness gate | PASS, 256 test files and 2,887 tests. The npm audit advisory is non-blocking. |
| Node, launcher, renderer, migration, and smoke proof tests | PASS, 216 focused tests |
| Rust fmt, Clippy with warnings denied, and native unit tests | PASS, 33 tests |
| Existing synthetic lifecycle and imported-profile native smokes | PASS |
| Packaged, unsigned macOS arm64 debug fixture | PASS, 4 → 5 → 4 routes across three launches |
| Manual branch check through real renderer | PASS, result differs from copied workspace branch |
| Mismatched project, private route, and unsupported capabilities | PASS, denied |
| Grant revocation after one sidecar restart and no grant after opt-out relaunch | PASS |
| Main window owner cancellation | PASS, drops checkout grant, other owner leaves it intact |
| Synthetic source and copied profile, checkout contents, and file sets | PASS, byte-identical |
| Owned process exit, owner cleanup, and content-free evidence | PASS |
| Frozen contracts, preload, exact three Tauri commands, and absence of root `src-tauri` | PASS |
| Independent technical security review | PASS after staged-delta regression fix |
| Independent implementation verification | PASS for the fixture-backed scope |
| Named human Tauri 10A boundary review | APPROVED by Sebastian Romero on 2026-11-25 |
| Optional real-checkout rehearsal | PENDING separate authorization |

```json
{
  "schemaVersion": 1,
  "status": "passed",
  "plainRouteCount": 4,
  "grantedRouteCount": 5,
  "relaunchRouteCount": 4,
  "projectCount": 2,
  "workspaceCount": 3,
  "restartCount": 1,
  "rendererBranchObserved": true,
  "mismatchedProjectDenied": true,
  "grantRevokedAfterRestart": true,
  "readBoundaryPreserved": true,
  "sourceUnchanged": true,
  "destinationReadOnly": true,
  "repositoryUnchanged": true,
  "pathsRedacted": true,
  "deterministicShutdown": true
}
```

## Coverage and limits

- `ImportedProfile.test.tsx` proves the renderer checks only on click, distinguishes live and
  copied branches, and discards results after selection changes. `devShellSidecar.test.ts` and
  `importedProfileRead.test.ts` prove that only the initial sidecar can answer the private exact
  boolean request, and that unknown, archived, and mismatched projects receive no authority.
- The native tests cover detached and unborn branches, oversized and malformed metadata, linked
  Git directories, symbolic and hard links, special files, and replacement of a pinned directory
  or a `HEAD` file during inspection. The independent review confirmed that a staged change
  remains visible to the inventory gate when the working tree shows the approved bytes.
- The checkout reader starts no Git process, runs no Git config, and uses no application network
  client. The OS resolves the explicitly selected path during descriptor opening. Locality is
  checked on a descriptor before reading branch data. The tests do not measure host I/O during
  mount resolution.
- The smoke gives macOS arm64 evidence for an unsigned debug bundle and validates no release
  thresholds. It uses only launcher-owned repositories and profiles. Electron's live profile,
  real checkouts, and credentials were outside the validation runs.
