# Tauri 07 GitHub Read Parity — Implementation Report

## Summary

Implemented the deterministic and local portions of
`plans/tauri-07-github-read-parity-plan.md`. The disposable Tauri full-renderer development shell
now supports exactly five read-only GitHub routes with a Node-only ephemeral `gh` credential,
validated synthetic fixture authority, bounded authenticated transport, actual network
cancellation, and deterministic shutdown.

The implementation has passed its offline and authenticated native fixture evidence and its named
human review. The cumulative Tauri 01–07 work is anchored at reviewed baseline commit
`1299ef089e953bb4de18852905d3eaf864c1072e`, closing Tauri 07 for Tauri 08 entry without claiming
unavailable retrospective phase-by-phase provenance.

## Orchestration

The harness skill used the parallel-subagent fallback because experimental teams were enabled but
the team-creation API was unavailable. Production ownership was divided between Node GitHub routes
and credential lifecycle, Rust transport/lifecycle, and launcher/staging/smoke/gate tooling. An
independent test author added adversarial cancellation, environment-scrub, offline, and UI
permission coverage. A distinct code-review agent performed the named heightened-scrutiny review.

| Owner | Responsibility | Result |
| --- | --- | --- |
| Node coder | Tauri GitHub adapter, production Octokit factory, credential provider, sidecar lifecycle | complete; 83 focused production/client tests passed |
| Rust coder | exact fixture/route protocol, directional bounds, GitHub deadline, restart/smoke lifecycle | complete; 14 Rust tests passed |
| Tooling coder | launcher, synthetic fixture, environment scrub, stage/bundle audit, smoke, gate, current-state inventory | complete; integrated local gate passed |
| Independent test author | cancellation, shutdown, offline auth avoidance, hostile env scrub, read-only UI | complete; exposed and drove fixes for two defects |
| Security reviewer | secret/process/network/protocol/profile/privacy review | runtime corrections accepted; Sebastian Romero approved the documented boundary on 2026-11-21; historical baseline remains pending |

## Delivered

- Exact renderer, Rust, and Node allowlists for the five GitHub reads, with independent local denial
  of every mutation, account, auth, logout, opener, event, and stream route.
- Tauri-only GitHub session that validates fixed project/workspace identity, synthetic repository
  coordinates, positive expected PR identity, branch, and explicit `number|branch` resolution.
- Production Octokit/GithubClient composition entirely inside Node, backed by a fixed canonical
  `gh auth token --hostname github.com` invocation with no shell, ignored stderr, bounded private
  stdout, a short timeout, and content-free errors.
- Lazy credential acquisition once per sidecar generation, reacquisition after the allowed restart,
  and cancellation/discard on shutdown without persistence or token-derived evidence.
- Per-operation abort propagation into Octokit fetch and retry sleep; Node deadline/session close
  abort active work, and sidecar shutdown waits for underlying commands before `shutdown_ack`.
- Request/response direction split: renderer requests stay at 64 KiB while authenticated Node
  responses are capped at 1 MiB and the receive buffer at 2 MiB.
- Read-only rich-snapshot projection with every mutation/thread/merge-queue authority disabled.
- Explicit offline default plus opt-in authenticated launcher/smoke commands and exhaustive ambient
  GitHub credential/host/API environment scrubbing before Rust starts.
- Path-free cleanup markers, Rust-owned destination removal checks, external PID/PGID probes, and an
  external launcher-control-root residue scan.
- A frozen 264-file current-state inventory for five prior spike roots. It detects future drift but
  is not claimed as retroactive pre-phase provenance.

## Task results

| Task | Status | Result |
| --- | --- | --- |
| 1. Freeze manifest | complete | routes, unsupported surface, credential boundary, resolution modes, limits, privacy, and NO-GO documented |
| 2. GitHub read adapter | complete | five reads, production factory, number/branch resolution, read-only projection, bounded errors |
| 3. Ephemeral credential | complete | Node-only fixed `gh` process, bounded validation, one acquisition per generation, cancellation and restart tests |
| 4. Closed transport | complete | exact three-boundary allowlists, shapes, directional sizes, distinct deadlines, no generic tunnel |
| 5. Synthetic launcher | complete | explicit fixture only, hostile environment scrub, fixed branch authority, no local/live path input |
| 6. Real renderer | complete deterministically | existing hooks/panels consume reads; mutation and browser controls remain denied |
| 7. Mock/native evidence | complete | full mocked matrix and both native smokes pass; authenticated fixture had no next activity cursor, recorded as `fixture-insufficient` |
| 8. Gate/review/verify | partial | local/full gates pass; AI review and independent verification found no runtime defects, native and human evidence are green, and the provenance closure gap remains |

## Validation

- Focused Tauri 07 gate: PASS — 11 files / 152 tests.
- Main/test/Tauri TypeScript checks and full real-renderer frontend build: PASS.
- Rust format, Clippy with `-D warnings`, and tests: PASS — 14 tests.
- Frozen current-state inventory: PASS — 5 scopes / 264 files.
- Full Harness gate: PASS — 248 files / 2,704 tests plus Electron production build, native
  rebuild, dispatch isolation, and dependency dry-run.
- `git diff --check`: PASS.
- Root production `src-tauri/**`: absent.
- Repository dependency audit: advisory, 42 findings (21 moderate, 16 high, 5 critical).
- Offline native smoke: PASS on 2026-11-21 — 13 routes, one restart, deterministic shutdown, and no
  observed listener/process/temporary-root residue.
- Authenticated native smoke: PASS on 2026-11-21 — all five reads, credential reacquisition after
  one restart, deterministic shutdown, and no observed residue. The selected fixture had no next
  activity cursor, so that native sub-proof is truthfully `fixture-insufficient`; deterministic
  non-empty pagination coverage remains green.
- Independent verification: INCOMPLETE overall, with no new deterministic runtime defect. Its
  earlier run reproduced the focused/full evidence; refresh it for the new native results after the
  baseline gate is addressed.

## Defects found and resolved

Independent tests found that closing the credential provider did not terminate an active `gh`
process and that `GITHUB_GRAPHQL_URL` survived launch-environment scrubbing. Both were fixed and
covered by regression tests.

The first security review then found four issues:

1. `Promise.race` discarded late results without aborting underlying Octokit work.
2. Branch lookup was structurally unreachable beneath a positive-PR-only copied workspace.
3. The smoke PID ledger exposed disposable destination paths.
4. `git diff` could not detect changes in cumulative untracked prior-spike trees.

The runtime fixes added real fetch/retry abort signals, active-operation tracking and awaited
shutdown, explicit `number|branch` resolution with expected-identity verification, and path-free
cleanup evidence plus external residue scanning. The boundary check was replaced with a deterministic
264-file current-state inventory. Re-review confirmed the runtime corrections, then found and drove
one final fix: branch mode now requires an explicitly supplied branch.

## Deviations and pending proof

The plan asks to prove that Tauri 01–06 source and evidence remained unchanged. Retrospective
phase-by-phase attribution is not mechanically recoverable because the earlier migration phases and
their reports were cumulative and untracked before Tauri 07. The current-state manifest prevents
future unnoticed drift, and reviewed commit `1299ef089e953bb4de18852905d3eaf864c1072e` now provides
the trusted forward baseline required by Tauri 08. It does not rewrite the historical limitation.

The required authenticated native smoke now passes with an explicit read-only fixture and isolated
sidecar credential. Native activity pagination remains fixture-dependent and is recorded as
`fixture-insufficient` because the selected PR had no next cursor; this does not replace the green
blocking mocked pagination proof.

Per `.claude/rules/security.md`, the changes touch child-process and credential/network boundaries.
Sebastian Romero approved the documented heightened-scrutiny boundary on 2026-11-21 after the
offline and authenticated native smokes passed. The named AI review remains independently recorded.

## Production boundary and next handoff

Electron remains authoritative and the full Electron gate is green. No frozen shared contract,
preload bridge, production GitHub integration, secret store, schema, release/update path, or root
production `src-tauri/**` was added for Tauri 07. Tauri 05 remains **NO-GO**.

Tauri 07 is closed for Tauri 08 entry. Refresh `/verify` and `/harness-review` against the anchored
baseline as part of the next implementation phase. Do not promote the phase or proceed to
production Tauri from this development-shell evidence.
