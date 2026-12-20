# Tauri 23 implementation report — Offline Knowledge Proposal Approval and Synthetic Wiki Updates

## Plan

[Phase plan](../plans/tauri-23-offline-knowledge-proposal-approval-synthetic-wiki-updates-plan.md) · December 16, 2026

Use `npm run tauri:dev -- --fixture-knowledge-approval` alone on arm64 macOS. In the
seeded workspace, open **More → Knowledge → Review**. Only the queue update has an
**Approve changes** button. The retry move can only be rejected. The goal is one
consistent synthetic revision in Review, Content, History and Basic search through
reload and sidecar recovery. Quitting discards the runtime copy.

**Tauri 23 is complete for disposable profiles only. Production Tauri remains NO-GO.**

## Orchestration

Parallel subagents were used because team creation was unavailable. The coder owned
admission, persistence, broker validation, transport, UI and inline Rust tests. The
test author owned adjacent TypeScript tests. The lead handled the comparison driver
alongside packaged verification, docs, integration and gates. The comparator moved
to the lead to keep the independent fixture construction separate from runtime projection.

## Tasks completed

1. Added a standalone grant on top of both earlier fixture grants. The supervisor
   validates each launch and restart against the private runtime and slot identities.
2. Reused the two decision slots with approval-specific v2 records. The existing v1
   rejection-only mode keeps its wire and disk format. The Settings queue orders
   authorization, pending and base checks, publication and derived reads. The queue
   slot selects one of two fixed page sets. There is no second wiki or index write.
3. Added explicit native discovery and a checked private revision receipt. Rust
   validates the selected view and retains the observed terminal outcome across
   generations. Public responses use the frozen types. The existing project event
   carries no decision data.
4. Enabled review of the one eligible update. The browser reauthorizes the current
   view and fetches the open page again, even when its path and ID are unchanged.
   An uncertain decision triggers readback. No automatic write retry is issued.
5. Compared both page sets with TypeScript using the unchanged Rust kernel.
6. Added two packaged sessions and exact result schemas. The original read-only,
   missing-addon and rejection-only runs remained separate.
7. Updated the route matrix, Settings audit, local guidance and this evidence record.

## Files changed

Line references refer to the implementation worktree. The initial inventory includes
untracked inputs. The existing Tauri 22 files are counted as modifications.

- Created this report and `spikes/tauri-dev-shell/src-tauri/src/knowledge_approval_smoke.js`.
- Updated `scripts/tauri-dev-shell.mjs` (159–293, 512–554, 1821–1971, 2127–2246),
  `scripts/tauri-dev-shell-knowledge-parity.mjs` (31–37, 114–154, 184–266),
  `scripts/tauri-dev-shell-knowledge-smoke.mjs` (7–44, 101–122) and the adjacent
  launcher and smoke tests.
- In `src/main/tauri/`, updated `devShellSidecar.ts` (31–150, 456–517, 917–919,
  1166), `devShellKnowledgeRejections.ts` (23–44, 107–155, 220–317) and
  `devShellKnowledge.ts` (26–31, 309–536), with each adjacent test.
- In `spikes/tauri-dev-shell/src-tauri/src/`, updated `supervisor.rs`
  (358–527, 935–1011, 1604–1738, 2526–2544, 3008–3058), `knowledge.rs`
  (18–20, 178–184, 261–441, 497–575), `broker.rs` (230–310, 1436–1650)
  and `lib.rs` (713–746).
- Updated `spikes/tauri-dev-shell/src/transport.ts` (101, 249–278, 386–392, 473–491)
  and its test, `src/renderer/ipc/transport.ts` (23), and
  `src/renderer/features/tasks/TasksPanel.tsx` (570–606, 681–900, 1051–1099, 1168–1505)
  and its test (1404–1475, 1744–2060).
- Updated `spikes/tauri-dev-shell/{README,AGENTS}.md`, `src/renderer/app/AGENTS.md`,
  `docs/tauri-route-parity.md`, `reports/tauri-settings-parity-audit.md` and the phase checklist.

## Validation gate results

| Check | Evidence |
| --- | --- |
| Fast gate and development shell typecheck | PASS for format, lint, project references and both Tauri TypeScript configurations |
| Rust | PASS for formatting, Clippy with warnings denied, 63 unit tests and documentation test execution |
| Launcher and marker tests | PASS, 42 tests across two files including cross-mode substitution and exact counters |
| Original packaged modes | PASS for read-only, missing addon and rejection-only. Eight native searches in the read-only run. Rejection produced two decisions and two events with the original page set. |
| Packaged approval | PASS for both fresh launches. Each recorded one decision, one change event and one supervised restart, with no replay. |
| Code and security review | PASS after the delayed event fix and recheck |
| Independent verifier | PASS, 427 tests across nine files, fast gate, both search comparisons, all five packaged Knowledge cases, 182 protected hashes, whitespace and root checks |
| Settings regressions | PASS for the seven-route journey, retention, registration isolation, preview playback and interrupted archive cleanup |
| Ordinary shell and rollback | PASS for 22 routes and one restart. Ordinary arm64 restage completed with Node 22.12.0, ABI 127. The optional search addon was absent. |
| Full gate | PASS, `VITEST_MAX_WORKERS=2 bash ci/harness-gates.sh` exited 0. All 3,222 tests in 270 files passed, followed by Electron build, dispatch isolation and dependency verification. No gates skipped. |
| Final checks | PASS, 43/43 decision storage tests in isolation after the gate, 182/182 protected files unchanged, `git diff --check` clean and root `src-tauri` absent |

The advisory dependency audit reported 53 existing findings, matching Tauri 22
(30 moderate, 16 high and seven critical). Existing React test warnings and the
Browserslist data age warning remain. No dependency or lockfile changes were made.

### Behavior demonstrated

The first packaged run exercised Review, denied a malformed request, the move,
creation, disabled wiki, repeat approval and competing rejection. It verified the
new reader text, proposal state, newest History entry, native search order and limit
after approval, reload, wiki revocation and restoration, and a forced restart.
The second launch began with the original guide. A broker-only approval changed
the open reader without any navigation, user action or renderer command from the
driver. The session recovered the same revision after restart. Both runs reported
network denial, unchanged source profile, repository and worktree, process exit
and fixture removal.

The independent test author reproduced failing approval tests before implementation.
In `devShellKnowledgeRejections.test.ts`, **publishes once when the first decision is %s**
tests both winners and a duplicate. In `TasksPanel.test.tsx`, **reconciles a competing
rejection without claiming approval or replaying** checks authoritative readback.
The reviewer found that an event arriving after a failed reply could clear the warning.
The inverse order failed before the fix. The panel now keeps the expected decision
across refreshes until confirmation, replacement, revocation or deliberate exit.
Four added timing cases passed.

### Heightened-scrutiny paths

The independent code reviewer assessed the launcher, private storage publication,
Node and Rust IPC authorization, projection checks, renderer state, receipt stripping,
packaged proof and event recovery. The reviewer rechecked the late-event fix and
reported no unresolved findings. The independent verifier separately confirmed the
final results, including native recovery and cleanup. Neither automated review can
approve the disposable write boundary on a human's behalf.

The implementation reuses the existing typed command, event and broker permissions.
The original preload, Electron implementations, renderer isolation, shared contracts,
database schema, kernel and fixture inputs are unchanged. No migration is needed.
The code duplicates the fixture constants in the two validation layers and the
independent smoke assertions. If a future phase changes the approved sample, keep
the exact preimage, operation and expected revision aligned across those checks.

## Search comparison

Both runs used Rust Anything 6.1.0, Node 22.12.0, ICU 76.1, en-US, seed 19 and the
unchanged TypeScript source fingerprint `dc5befbf54f1f992`. Both generated sets
contained 100 fresh and 50 perturbed inputs. Both valid held-out sets matched exactly.
There were no accepted exceptions or known differences. The intentionally incorrect
scratch build failed each comparison without changing the recording.

| Run | Recorded | Valid held-out | Scratch mismatches |
| --- | --- | --- | --- |
| Tauri 19 baseline | 19/19 | 32/32 | 15 |
| Twelve paired queries | 24/24 | 32/32 | 17 |

The original input and recording hashes matched the [Tauri 19 evidence](tauri-19-offline-knowledge-search-implementation-report.md).
The paired input SHA-256 was `433981af49a10b31e95fbbb81ee59b7f03d7c66e47c3fbba967d312df0e7af24`.
The paired recording SHA-256 was `3816e5aaa3f0770b9e1df9b34c52633239f63190de77b2c9b8b65a9db589b377`.

## Issues and limits

- During an overlapping package build the Rust unit tests passed but rustdoc reported
  inconsistent Objective-C build artifacts. A serialized rerun of formatting, Clippy
  and the complete Cargo suite passed without changing dependencies.

- A stale base produces a typed conflict with no write or event. Electron persists a
  conflicted row. The sole eligible update cannot naturally go stale while pending,
  so the mismatch is injected in a unit test.
- A synthetic revision ID represents a fixed update. No Git commit is created.
  Only the outcome and review time are stored for approval. Rejection reasons remain
  private disposable plaintext. Use synthetic text only.
- Fault injection covers interruption around publication. The packaged proof targets
  a sidecar crash following a successful decision. There is no power-loss guarantee
  or Intel release evidence.
- The starting worktree at `af35da7ce309b90cf3a092aad5413fe372baca92` contained
  pre-existing migration work. The initial inventory covered 1,244 tracked and
  untracked files. The 182-file protected inventory SHA-256 was
  `e359ea0c0d95e782e1771143b5e15873232924bb601866fa0989d77bac037c4d`.

## Rollback

Quit the approval session to discard both decisions. Use `--fixture-knowledge` or
`--fixture-knowledge-rejection` alone to return to an earlier mode. Both were
verified independently with the original content and no approval authority.
For the ordinary app run `npm run tauri:dev:stage` and `npm run tauri:dev`.
The last staging operation restored the ordinary bundle.

## Acceptance criteria and review status

- [x] Only the new explicit disposable launch permits the single predefined approval.
- [x] Authorization, payload validation, duplicate and race protection, base conflicts,
      post-commit delivery, corruption and interrupted publication are covered.
- [x] The UI, History, reader, search and full list agree after reload and restart.
      Fresh launches reset, independently verified with cleanup and rollback.
- [x] Both comparisons, all blocking gates, the technical verification and code review pass.
- [x] Named human security review for Tauri 23.

## Human security review and closure

Sebastian Romero approved the Tauri 23 security boundary on December 16, 2026,
for disposable profiles only. The approval covers the launcher grant, fixed queue
guide update, private decision slots, authenticated decision and event path,
revision checks and packaged development shell. Live profiles, real wiki writes,
page moves and arbitrary edits remain outside this approval.

**Tauri 23 is complete. Production Tauri remains NO-GO.**
