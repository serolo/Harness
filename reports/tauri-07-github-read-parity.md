# Tauri 07 — GitHub Read-Parity Evidence

## Decision

**PHASE CLOSED FOR TAURI 08 ENTRY.** The disposable full-renderer Tauri development
shell now implements the exact five planned GitHub reads through a credential-confined Node
sidecar. Deterministic route, failure, cancellation, privacy, and boundary evidence is green.

The cumulative Tauri 01–07 work is anchored at reviewed baseline commit
`1299ef089e953bb4de18852905d3eaf864c1072e`. This is a trusted forward baseline, not reconstructed
phase-by-phase history. Both native smokes passed on 2026-11-21 with deterministic shutdown and no
observed process or temporary-root residue. Sebastian Romero approved the heightened-scrutiny
boundary on 2026-11-21. Production Tauri remains **NO-GO**.

## Bounded capability

- Added reads: `github:getWorkspacePr`, `github:getPrWorkspace`,
  `github:getPrActivityPage`, `github:listPrs`, and `github:listIssues`.
- Kept unsupported: every GitHub account/connect/status/disconnect/logout route, mutation,
  reviewer search/change, merge/queue action, URL opener, event, and stream.
- Fixture authority: validated github.com `owner/name`, positive expected PR identity, explicit
  `number|branch` resolution, and an optional bounded branch in a launcher-owned synthetic profile.
- Credential authority: only Node invokes the canonical `gh auth token --hostname github.com`;
  Rust, the WebView, environment, markers, reports, logs, and errors never receive the token.
- Renderer authority: request frames remain 64 KiB; only authenticated Node responses receive the
  independent 1 MiB frame and 2 MiB receive-buffer ceilings.
- Write authority: rich snapshots force all mutation capabilities, per-thread reply/resolve flags,
  and merge-queue eligibility to false.

## Evidence matrix

| Evidence | Status | Result |
| --- | --- | --- |
| Exact five-route allowlists and independent denial | PASSED | Renderer, Rust, and Node accept only the planned reads and retain the prior surface |
| Default offline behavior | PASSED | Deterministic tests prove no credential inspection; the native real-renderer smoke passed with 13 routes, one restart, and deterministic shutdown |
| Synthetic fixture and number/branch resolution | PASSED | Exact schema is validated at launcher, Rust, and Node; branch results must match the expected PR identity |
| Credential confinement and hostile environment scrub | PASSED | Fixed no-shell `gh` invocation, bounded private stdout, ignored stderr, lazy one-per-generation acquisition, and sentinel tests |
| Mocked GitHub API matrix | PASSED | Real production factory covers all five reads, number/branch lookup, non-empty pagination, 401/403/404, rate limit, partial GraphQL, timeout, and oversized response |
| Network cancellation and deterministic shutdown | PASSED | Per-operation abort reaches Octokit fetch/retry; session close and sidecar shutdown await active operations before acknowledgement |
| Directional frame and timeout bounds | PASSED | 64 KiB requests, 1 MiB responses, 2 MiB receive buffer, 20-second Node budget, and longer GitHub-specific Rust deadline |
| Read-only renderer projection | PASSED | Capability, thread, merge-queue, and existing UI permission tests remain false/disabled |
| Privacy-safe marker and residue proof | PASSED | Native offline and authenticated runs passed their path-free ledgers and external post-run checks found no listener, sidecar/PTY process, or launcher-owned temporary root |
| Reviewed cumulative baseline | PASSED for forward attribution | Full commit `1299ef089e953bb4de18852905d3eaf864c1072e` contains Tauri 01–07; it does not claim unavailable retrospective phase-by-phase provenance |
| Authenticated native smoke | PASSED | Explicit read-only fixture exercised all five routes and credential reacquisition after one restart; the fixture had no next activity cursor, so native pagination is recorded as `fixture-insufficient` while blocking mocked pagination remains green |
| Named AI security review | PASSED for runtime; overall FAIL | Initial cancellation, branch, privacy, and provenance findings were addressed except the historical proof gap |
| Independent verification | INCOMPLETE with no runtime defects | Earlier verification reproduced focused/full evidence; it must be refreshed for the new native evidence while provenance and human gates remain open |
| Human heightened-scrutiny review | PASSED | Sebastian Romero approved the documented credential, process, network, profile, capability, restart, shutdown, and read-only boundaries on 2026-11-21 |

## Deterministic validation

- `bash ci/tauri-github-read-gates.sh --local`: PASS.
  - 11 test files / 152 tests.
  - Tauri frontend and sidecar TypeScript checks and real-renderer frontend build.
  - Rust formatting, Clippy with warnings denied, and 14 Rust tests.
  - Exact capability/boundary checks and current 264-file prior-spike inventory.
- `bash ci/harness-gates.sh`: PASS.
  - 248 files / 2,704 tests.
  - Formatting, lint, typecheck, Electron production build, dispatch isolation, dependency dry-run,
    and native rebuild.
  - Dependency audit remains advisory with 42 findings: 21 moderate, 16 high, and 5 critical.
- `git diff --check`: PASS.
- Root production `src-tauri/**`: absent.

## Review corrections

The first named review found that a route timeout discarded a result without aborting Octokit work,
branch fallback was unreachable, cleanup markers included absolute destination paths, and `git diff`
could not verify untracked prior-spike trees. The corrected runtime now aborts real fetch/retry work,
awaits active commands before shutdown acknowledgement, uses explicit bounded branch resolution,
emits a path-free cleanup ledger, and externally scans the launcher-owned control root.

The current-state inventory detects changed, added, deleted, or symlinked files in 264 stable files
across five prior spike roots. It deliberately has no regeneration command. It is not represented as
historical proof: both it and the cumulative migration tree first become visible in this uncommitted
worktree, so phase attribution still needs a trusted commit or human review of the cumulative change.

Independent verification found no additional deterministic runtime defect and returned
**INCOMPLETE** for the overall phase. It confirmed the focused and full gate evidence,
abort/shutdown path, exact resolution modes, mocked API matrix, credential confinement, directional
bounds, path-free markers, exact permissions, and truthful reports. The later native runs closed
the offline and authenticated smoke gaps; verification should be refreshed, while historical
attribution remains blocking.

## Human heightened-scrutiny review

Sebastian Romero reviewed and approved the documented Tauri 07 boundary on 2026-11-21: five
read-only GitHub routes; Node-sidecar-only ephemeral credential access; no credential exposure to
Rust, WebView, environment, logs, markers, or reports; synthetic profile/repository authority;
exactly three custom Tauri permissions; read-only renderer projection; one controlled restart;
deterministic process/PTY cleanup; and continued production **NO-GO**.

## Native evidence

The following commands passed on 2026-11-21 using a clean strict port and explicit isolated
read-only fixture:

```sh
npm run tauri:dev:smoke
npm run tauri:dev:github:smoke -- --repo owner/name --pr 123
```

For the fallback path, also supply an exact branch:

```sh
npm run tauri:dev:github:smoke -- \
  --repo owner/name --pr 123 --resolution branch --branch feature/name
```

The offline result was `status: passed`, `routeCount: 13`, and `restartCount: 1`. The authenticated
result was also `status: passed`, exercised all five reads, and reacquired the credential after the
single restart. Its selected fixture supplied no next activity cursor, so the bounded native
pagination category was `fixture-insufficient`; deterministic non-empty pagination tests remain
green. External post-run probes found no listener, Tauri/Node sidecar process, or launcher-owned
temporary root.

## Promotion boundary

This phase adds no production root `src-tauri/**`, schema migration, live-profile access, production
credential migration, release/update change, Electron removal, or production promotion. Tauri 05's
benchmarks, x64 execution, database ownership, credential transition, updater recovery, signing,
notarization, and human promotion gates remain open. Production Tauri remains **NO-GO**.
