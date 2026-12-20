# Implementation report: Tauri 13 native Intel macOS promotion proof

## Plan

[Tauri 13 native Intel macOS promotion proof](../plans/tauri-13-native-intel-macos-promotion-proof-plan.md)

**Local implementation checks passed. Native Intel acceptance remains pending. Production Tauri
remains NO-GO.**

## Orchestration

The run operator prepared the workflow and pinned its source, then ran the local gates in sequence.
Independent static review checked native-host qualification, ad-hoc signing, output redaction,
temporary state, and process observation. The review found three gaps. The workflow now checks
the actual benchmark fixture prefix, compares the exact PTY payload digest, and observes new
app, Node, and WebKit processes after the updater without signaling them. The reviewer rechecked
the fixes and passed the static review. A separate verifier checked the pinned workflow and
protected paths, ran the native-host denial on arm64, and exercised the evidence validator with
synthetic records. The validator rejected the wrong architecture, throughput digest, updater
count, and extra result fields without writing a summary.

## Task results

| Task | Status | Evidence |
| --- | --- | --- |
| Pin source and qualify a host | Local source pinned, host pending | `27ab2c254a57e34920c602d15a4c5257e4664d44` on local `codex/tauri-13-native-intel-proof`. The original branch and index were preserved. A clean detached checkout verified the source. Apple Silicon was correctly rejected by the Intel guard. |
| Build and run the Intel package | Workflow prepared, native run pending | Manual read-only workflow, no Apple secrets, strict ad-hoc package verification, x86_64 inventory, and the authenticated model, native PTY, and shutdown checks. |
| Rehearse the real Intel updater | Workflow prepared, native run pending | Calls the existing loopback updater and validates the twelve rejection cases, relaunch, rollback, and cleanup. |
| Measure the controlled Intel performance pair | Pending | A controlled physical Intel Mac is unavailable. The two x64 benchmark reports retain their pending status. |
| Verify and record the verdict | Partial | Local regression and static review evidence is recorded. Independent native verification and named human review of the Intel boundary are pending. |

## Files changed

- Added `.github/workflows/tauri-native-intel-proof.yml` and the
  [Tauri 13 evidence report](tauri-13-native-intel-macos-promotion-proof.md).
- Updated the release-readiness checklist and Tauri 05 evidence to point to the Intel gate and
  reflect the completed disposable arm64 Tauri 12 result.

## Validation gate results

| Gate | Local result |
| --- | --- |
| `bash ci/harness-gates.sh` | Passed formatting, lint, typecheck, Vitest, Electron build, dispatch isolation, and dependency verification. Dependency audit findings remained advisory. |
| Promotion local gate | Passed 190 TypeScript tests, frontend build, Rust format and Clippy, and 43 Rust tests. The subprocess fixture entry is ignored by the direct test runner. |
| Ownership local gate | Passed 55 TypeScript tests, Rust checks, and the protected-file comparison. |
| Credential local gate | Passed 52 TypeScript tests, Rust checks, and the protected-file comparison. |
| Focused updater, staging, and package smoke tests | 48 passed. |
| Workflow checks | YAML parsed, both Bash steps passed syntax validation, and the host guard rejected the local Apple Silicon machine. The checked-in workflow blob matches the pinned proof source. |

The clean local checkout reused the installed arm64 dependencies and generated the ignored icon
from the tracked build icon, as planned for clean hosts. These checks provide no native Intel
result. The available GitHub session had read-only access, and the new manual workflow was absent
from the remote default branch. No job was dispatched or artifacts uploaded.

## Acceptance criteria still open

- [ ] Observe the package and all required native modules running on an eligible Intel host.
- [ ] Record the real Intel updater run and cleanup.
- [ ] Collect the controlled x64 pair and evaluate all five ADR budgets.
- [ ] Record independent native verification and named human security review of this phase.

## Heightened-scrutiny paths

The new workflow covers packaging, process execution, temporary filesystem state, and updater
integrity. It uses an ephemeral runner-owned staging area, checkout without persisted credentials,
ad-hoc signing, and an evidence-only job summary. Electron runtime sources, frozen shared contracts,
and the two-command Tauri capability are outside the Tauri 13 diff. Production root `src-tauri`
is absent. Developer ID signing and notarization remain separate.
