# Tauri 05 Promotion Readiness — Implementation Report

## Summary

Implemented the local, disposable foundations from
`plans/tauri-05-promotion-readiness-plan.md` without creating production `src-tauri/**` or opening a
live Harness profile. The candidate packages and executes successfully on arm64, but the phase is
not promotion-complete: external x64/Apple/controlled-benchmark evidence and a real updater
installation rehearsal remain pending. The production-shell planning decision is **NO-GO**.

## Orchestration

The implementation used the harness skill's parallel-agent fallback because experimental teams were
enabled but the team-creation API was unavailable. Independent owners covered benchmark tooling,
runtime/trust foundations, and tests; integration alone changed package/config/gate/report files.
An independent code review found report assembly, ownership recovery, updater-label, process-residue,
credential-depth, supervision, and untracked-boundary weaknesses. The integration pass corrected the
locally actionable findings and kept unavailable evidence explicitly pending.

## Delivered

- Disposable `spikes/tauri-promotion/**` app with exact closed capabilities and synthetic roots.
- Isolated Node 22.12.0 / ABI 127 runtime with source-built `better-sqlite3` 12.11.1 and `node-pty`
  1.1.0.
- Authenticated bounded file-control protocol, real worktree lifecycle, native PTY, 10 MiB throughput
  barrier, process-group ledger, clean Tauri exit, and bounded TERM/KILL/reap behavior.
- Runtime-neutral benchmark adapters, embedded build provenance, pair identity, five-workload
  equivalence contract, whole-tree measurement, comparison refusal, and safe pending reports.
- Cross-runtime advisory-lock prototype with true OS start identity, PID-reuse handling, explicit
  recovery, no-follow descriptor validation, and durable recovery audit state.
- Persisted synthetic legacy-credential fixture plus cancel, store failure/retry, state restart,
  byte/reference preservation, rollback, and fake-store cleanup model.
- Pinned and registered Tauri updater plugin with no WebView permission, plus a separately labeled
  non-blocking signature/state primitive. Real updater installation is not claimed.
- Manual non-publishing arm64/x64 signing/notarization workflow, local/packaged gate, release,
  ownership, credential, and benchmark documentation.

## Task results

| Task | Status | Result |
| --- | --- | --- |
| 1. Freeze manifests | complete | closed workloads, versions, targets, evidence fields, privacy, and pending rules |
| 2. Disposable candidate | complete locally | arm64 stage/package/execute pass; x64 pending |
| 3. Benchmark adapters/equivalence | complete | pair ID is retained in assembled reports and standalone scripts are now type-checked |
| 4. Controlled benchmark capture | pending external run | no controlled pair exists; all benchmark JSON stays pending |
| 5. Ownership lock | prototype complete | contention, live-owner refusal, stale generation, PID reuse, dead-owner recovery, symlink/hard-link checks, durable marker; production descendant integration pending |
| 6. Credential transition | model complete | persisted legacy source, cancel/failure/retry/state restart/rollback pass; real provider process-crash proof pending |
| 7. Updater | primitive complete; install proof pending | labels/docs no longer claim plugin installation or rollback |
| 8. Native lifecycle | arm64 complete, x64 pending | final arm64 smoke and zero-residue probes pass |
| 9. Signing/notarization | workflow complete, evidence pending | requires Apple credentials and native arm64/x64 jobs |
| 10. Gate/review/decision | local evidence complete | full gates pass; decision recorded as NO-GO |

## Runtime and artifact matrix

| Item | Observed value |
| --- | --- |
| Base HEAD | `948c6c5fc27f748752f3ad50999e9d59537e435a`; dirty migration worktree, deliberately `local-proof` |
| Host | macOS 26.6.2, arm64, Apple M4 Pro |
| Harness / Electron dependency | 0.0.7 / 43.1.0 |
| Node / ABI | 22.12.0 / 127 |
| Native modules | `better-sqlite3` 12.11.1; `node-pty` 1.1.0 |
| Tauri / CLI / updater | 2.12.7 / 2.12.6 / 2.14.1 |
| Rust toolchain | rustc/cargo 1.100.0 |
| arm64 candidate | 162.19 MiB bundler size / 167,868 KiB allocated; local-proof execute PASS |
| candidate executable SHA-256 | `b541040348c7c1315c985f4192e230d456c0b1ff9e9a922fc3640c477ea71628` |
| packaged Node SHA-256 | `53dc65febda99ecaafe692de5ec60efdc2f7bd4fb14d1ba8cd30dc2af103953f` |
| provenance SHA-256 | `220fedb2afc4c0e56bb8142a0ce4fa55f292c72ccd170dca5e681e149446b7cc` |
| x64 candidate | PENDING matching Intel hardware |

## Benchmark evidence

The exact workload identity binds the five scenarios, release-equivalent build class, telemetry-off
state, git-worktree fixture, root/descendant process semantics, 80×24 PTY, 65,536-byte active barrier,
10,485,760-byte stream, and settle intervals. A committed run requires a bounded pair ID and embedded
artifact provenance. Comparison refuses mismatched source, pair, host, architecture, workload, sample
count, or incomplete reports.

No valid controlled pair has been collected. Therefore there are no medians, rejected/noisy sample
counts, or budget results to report, and the three Tauri promotion benchmark files remain explicitly
pending. The fresh package embeds `buildClass: local-proof` and `baseCommit` (not `sourceCommit`), so
the benchmark parser correctly refuses it. Resume from a clean checkout on one controlled native
host with:

```sh
npm run benchmark:desktop -- --runtime electron --scenario all --samples 5 ...
npm run benchmark:desktop -- --runtime tauri --scenario all --samples 5 ...
npm run benchmark:tauri:compare -- --electron ... --tauri ... --output ...
```

## Trust-boundary evidence

Ownership tests exercise Electron/Tauri contention, clean handoff, abandoned owned markers,
live-owner refusal, verified dead-owner recovery, PID reuse, stale generation, symlink marker,
no-follow/fstat ownership/link checks, mode `0600`, explicit confirmation, and durable recovery state.
The marker contains categories, generation, PID, and OS start identity only. Production still needs
an Electron flock implementation and durable descendant/process-group ledger before DB open.

Credential proof uses only runner-created files and an injected store. It compares legacy bytes and
references internally before/after transition and state restart, exercises cancel and failed-write
retry, commits connected state only after store success, rolls back the replacement, and verifies an
empty store. No credential value or digest appears in evidence. Production-provider and true
process-crash/relaunch proof remain pending.

Updater fixture tests reject malformed version/signature inputs, wrong key/architecture/channel,
downgrade, byte/metadata tamper, and truncation without contacting a production feed. The packaged
smoke now reports `realUpdaterInstallProven: false`; a custom signature primitive is not treated as a
Tauri updater pass. Resume with the manual loopback two-version rehearsal before promotion.

## Validation results

- `bash ci/tauri-promotion-gates.sh --local`: PASS — 188 TypeScript tests, 11 Rust tests, frontend
  build, both TS typecheck projects, Rust fmt/Clippy, and boundary audit.
- Fresh native arm64 stage/build/smoke: PASS. Final output proves authenticated control, real native
  PTY/worktree, exact 10 MiB stream, active barrier, deterministic shutdown, zero recorded process
  groups, and temporary-root removal.
- `bash ci/harness-gates.sh`: PASS — 238 files / 2,563 tests, build, lint, typecheck, formatting,
  dispatch isolation, dependency dry-run, and native rebuild. Audit findings are advisory.
- `git diff --check`: PASS. Production root `src-tauri/**` is absent. The boundary gate now checks
  both tracked diffs and untracked additions in protected paths.
- Final heightened-scrutiny re-review: PASS with no remaining actionable local blocker.
- Independent verification: local arm64 foundation/package PASS; overall plan INCOMPLETE and NO-GO
  because the controlled benchmark, x64, real updater, Apple release, and human gates remain open.
- `actionlint` was unavailable in this environment. Ruby parsed the workflow YAML successfully;
  hosted workflow validation remains pending and is not reported as a pass.

During verification, forced termination exposed macOS saved-state prompting and several runner roots
from failed attempts. The smoke now suppresses restoration, recognizes its private flag regardless of
argument order, exits through Tauri instead of `process::exit`, records process groups, and verifies
root removal. The generated failed-attempt roots were removed; the final run left none.

## Approved deviations and blockers

- Local packaging builds the `.app` only because the Tauri DMG helper can block on interactive
  AppleScript. The manual workflow creates the DMG from the already signed/notarized app, then signs,
  notarizes, staples, mounts, verifies, and smokes it.
- The current updater implementation is intentionally downgraded in claims to a signature primitive;
  it does not satisfy Task 7 or promotion acceptance until the real plugin installs throwaway v2.
- x64, Apple signing/notarization, and controlled benchmarks require external runners/credentials and
  were not fabricated.
- Production ownership descendant proof and production credential provider/crash UX are integration
  blockers, not permissions to weaken the contract.

## Review, weakest evidence, and decision

The first named heightened-scrutiny review correctly returned FAIL and drove the corrections above.
After exact-HEAD provenance enforcement and artifact-evidence correction, the final re-review
returned PASS with no remaining actionable local blocker. Independent verification passed the local
arm64 package and returned INCOMPLETE for the overall plan, matching the recorded NO-GO. Neither
verdict converts the explicit external PENDING gates into PASS. The weakest evidence is the updater:
only the primitive is local, while installation and runnable-known-good recovery are absent.

The binary production-shell planning decision is **NO-GO**. Work may continue only on closing the
listed evidence gaps; production `src-tauri/**`, live migration, stable cutover, and Electron removal
remain unauthorized.
