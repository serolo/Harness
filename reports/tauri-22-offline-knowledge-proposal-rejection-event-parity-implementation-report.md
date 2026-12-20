# Tauri 22 implementation report — Offline Knowledge Proposal Rejection and Event Parity

## Plan

[Offline Knowledge Proposal Rejection and Event Parity](../plans/tauri-22-offline-knowledge-proposal-rejection-event-parity-plan.md) · December 16, 2026

The new arm64 macOS option is `npm run tauri:dev -- --fixture-knowledge-rejection`.
In the seeded workspace open **More → Knowledge → Review**. Reject either sample with
an optional single-line synthetic reason, up to 256 UTF-8 bytes. Review lists only pending
items. The original `--fixture-knowledge` option keeps both previews read-only.

The private runtime profile retains the decisions through reload and one supervised
sidecar restart. Quit to discard both decisions and reasons. A fresh launch starts with
two pending samples. Neither mode can create, approve or apply a proposal.
**Production Tauri remains NO-GO.**

## Orchestration

The lead used parallel subagents. Team creation was unavailable. The implementation
and test authors owned separate files, with the Rust inline tests kept beside their code.
The native commands shared staging and ran in sequence.

| Role | Scope | Outcome |
| --- | --- | --- |
| Coder | Grant, storage, authenticated sidecar, Rust broker, transport and Review | Implemented Tasks 1–4 with per-task validation |
| Test author | Independent TypeScript, renderer and marker tests | Verified initial failures and passing regressions across nine focused files |
| Lead | Packaged driver, launcher integration, direct probes, docs and gates | PASS, including restart and event-only refresh |
| Code reviewer | Grant, private storage, events, UI recovery and proof | PASS, 17 targeted cases and no unresolved findings |
| Verifier | Independent tests, comparison, packaged execution and cleanup | PASS, final source verified separately |

## Tasks completed

1. Added an exclusive launch flag, a second pinned grant and two fixed private files.
   The supervisor rechecks the original runtime and file identities on restart. The
   authenticated bootstrap binds the Node service to those files.
2. Serialized the pending check, bounded write and post-commit notification with project
   Settings. The store syncs the checksummed, padded record before publishing a commit
   byte and syncing again. Restart ignores unpublished payloads, validates committed
   records and never replays a decision.
3. Kept rejection separate from the six read routes. Rust checks the live main feed and
   generation. Both ordered proposals retain their immutable fields. The event carries
   only the seed project ID. The read-only projection still requires the original manifest.
4. Reused Review. The new grant supplies only the rejection callback. The panel discards
   draft text on exit and checks authoritative state after uncertainty. A pending request
   can outlive the panel, so only its project, proposal and observation state survive remount.
5. Added an independent packaged scenario with strict evidence validation. It uses the real
   renderer for the first decision and a broker call for the second while Review is idle.
6. Updated the route matrix, Settings audit, operating instructions and security notes.
   Human review is separate from the automated checks.

## Files changed

Line references use the implementation worktree. The initial inventory included 1,239
tracked and untracked files. Pre-existing migration work was retained.

- Created `src/main/tauri/devShellKnowledgeRejections.ts`, its adjacent `.test.ts`,
  `spikes/tauri-dev-shell/src-tauri/src/knowledge_rejection_smoke.js` and this report.
- Updated `scripts/tauri-dev-shell.mjs` (112–544, 1807–1950, 2099–2213, 2386),
  `scripts/tauri-dev-shell.test.ts` (2–180), `scripts/tauri-dev-shell-knowledge-smoke.mjs`
  (8–91) and its test (37–102).
- Under `src/main/tauri/`, updated `devShellKnowledge.ts` (25–30, 297–401),
  `devShellSidecar.ts` (30–232, 452–515, 807–1012, 1156–1159), and their adjacent tests
  (74–799 and 18–1056 respectively).
- Under `spikes/tauri-dev-shell/src-tauri/src/`, updated `supervisor.rs` (10–521,
  914–987, 1401–1411, 1582–1882, 2262, 2498–2543, 2951–2989, 3503–3534), `knowledge.rs`
  (12–14, 170–244, 348–406), `broker.rs` (230–284, 1078, 1199–1417) and `lib.rs` (713–728).
- Updated `spikes/tauri-dev-shell/src/transport.ts` (93–514), its test (11–445),
  `src/renderer/ipc/transport.ts` (22), `src/renderer/features/tasks/TasksPanel.tsx`
  (567–864, 1006–1213, 1292–1422) and its test (1401–1978).
- Updated `spikes/tauri-dev-shell/README.md` (230–247, 273–276), its `AGENTS.md`
  (209–226), `src/renderer/app/AGENTS.md` (41–52), `docs/tauri-route-parity.md`
  (269–281), `reports/tauri-settings-parity-audit.md` (27–51) and the phase checklist.

## Validation gate results

The focused commands overlap. Each count is per run.

| Check | Evidence |
| --- | --- |
| Launcher and authenticated sidecar | PASS, 62 tests on the integrated sources |
| Knowledge, rejection store, Settings and sidecar | PASS, 89 tests |
| Transport and launcher | PASS, 138 tests |
| Tasks, Settings and transport | PASS, 249 tests |
| Smoke marker validation | PASS, five tests including cross-mode and extra-field rejection |
| Repository format, lint, typecheck and Tauri typechecks | PASS |
| Rust format, Clippy with warnings denied and Cargo tests | PASS, 61 tests |
| Rust Anything 6.1.0 | PASS, 19 recorded, 100 fresh, 50 perturbed and 32 valid held-out cases. Zero differences or accepted exceptions. The negative control detected 15 differences. |
| Existing packaged Knowledge cases | PASS, eight native searches, one forced restart, read-only controls, mutation denial, rollback and the expected typed failure with the addon omitted |
| Packaged rejection | PASS, two transitions, two change events, four Settings writes with four Settings events, one reload, one forced restart and no replay |
| Settings smoke and behavior | PASS, seven routes, reload, restart, sound preview, retained checkout, restore, registration isolation and interrupted cleanup |
| Default shell smoke | PASS, 22 routes and one restart |
| Full gate | PASS, 3,172 tests in 270 files plus Electron build, dispatch isolation and dependency verification. Ran `VITEST_MAX_WORKERS=2 bash ci/harness-gates.sh` without skipping gates. |
| Protected inputs, whitespace and ordinary restage | PASS, protected inputs and native loader unchanged, no root Tauri directory, no fixture search addon after ordinary staging |

### What the packaged checks demonstrated

The positive case started with two pending entries. The first rejection went through the
renderer and persisted its normalized reason. A second attempt for that proposal conflicted.
Disabling the wiki blocked the remaining rejection and the list read. Restoring access with
search disabled exposed the same one pending proposal. A forced sidecar crash and a fresh
WebView preserved the decision with no extra writes or notifications.

With Review open and idle, the broker rejected the other proposal without a reason.
The driver observed the empty state without clicking, changing tabs, reloading or polling
the API. This checked event delivery separately from local success handling. Direct create
and accept requests failed. After restoring search, the history, page list, all three pages
and results matched their original snapshots. Both native searches succeeded. The comparison
fingerprint and prepared input, recording and lock digests matched Tauri 19.

The launcher checked outbound network denial in each packaged sidecar, stable source profile,
repository and worktree digests, process shutdown and removal of its disposable session.
The driver returned numeric progress only. The evidence contains no rejection reason, raw
message, page content, proposal ID or private path.

### Independent verification

The independent verifier passed 377 tests across nine files, the type checks, formatting,
lint and all 61 Rust tests. All 177 explicitly protected files matched the initial inventory.
The Rust comparison and all three packaged markers matched the final primary runs exactly.

In a separate synthetic probe the verifier flipped each bit of one published 2 KiB record
individually. All 16,384 damaged records failed closed. All 2,115 invalid text probes
were rejected. A 256-byte reason round-tripped, the intact record reopened and a duplicate
was denied.

The verifier sampled the source profile, repository and worktrees 102 times in the normal
read-only session, 36 times with the addon omitted and 36 times in rejection mode. Each
session had a single stable digest. Neither read-only session created decision slots.
The rejection session started with zero published decisions and the same pair of files
advanced to one and then two across restart. The verifier observed ten process groups
and found zero residual sessions, processes or group members.

### Focused behavior checks

After the full gate, 13 storage and 12 renderer cases passed again. Examples include
`commits each ID once and recovers both independent rows in original order with no replay`
in `devShellKnowledgeRejections.test.ts` and
`refreshes from a scoped event alone and leaves inactive views alone` in
`TasksPanel.test.tsx`. The independent test author observed failures before grant,
storage, transport and renderer wiring and verified the corresponding fixes.

## Issues and deviations

- A targeted regression test confirmed that flipping the low bit of the original published byte could
  make a rejected proposal appear pending after restart. The published value is now
  `0xff` and pending is `0x00`. A single changed bit in either produces an invalid value.
  Before the fix one of eight published-byte cases failed. All eight passed after the
  change, failing closed without altering the damaged slot. Automated re-review passed.
  One intermediate monitoring script still expected the old byte. The app passed,
  but the observer rejected the new value. That run is excluded. Only checks against the
  new marker format count toward closure.
- An early independent run overlapped the dependency gate's native rebuild, leaving
  SQLite temporarily unavailable to 20 tests. All passed after the rebuild on the same
  source. The final run was sequenced after dependency verification.

- The packaged counter accessor was initially unused and Clippy rejected it. Wiring it to
  the smoke assertions resolved the warning. Formatting, Clippy with warnings denied and
  all Rust tests passed afterward. The existing and new drivers share the restart and
  shutdown helpers. Their result schemas remain separate.
- Fault injection covers an interruption on either side of publication, a failed notification,
  a lost reply, stale reads and a remounted panel. The native crash followed an acknowledged
  decision. This is a sidecar crash test on arm64 macOS. It makes no power-loss guarantee
  and gives no Intel or production release evidence.
- The fixed record format is specific to the two sample proposals. Launcher, Rust and Node
  checks must stay in sync if those fixtures change. The reason is private disposable data,
  stored as plain text in a user-only file until cleanup. Use synthetic text only.
- Existing React test warnings remain. The advisory dependency audit reported 53 findings
  (30 moderate, 16 high, seven critical), matching Tauri 21. No dependencies changed.

## Acceptance criteria

- [x] Only the new opt-in admits the command and event. The original fixture, ordinary
      shell and Settings regressions pass.
- [x] Only authorized pending rows transition. Duplicate, concurrent, invalid, disabled
      and pre-commit failure cases cannot add a second decision or event.
- [x] Review exposes only Reject in the new mode. The scoped event, byte bound, lost
      replies, revocation, stale UI and teardown are tested.
- [x] Reload, restart, fresh launch, invalid file identity, corruption and cleanup are verified.
- [x] Search parity, negative control, immutable inputs, frozen IPC, Electron and native
      permission boundaries are intact.
- [x] Blocking gates, automated review, independent verification and rollback are recorded.
- [x] Named human security review for Tauri 22.

## Heightened-scrutiny paths touched

The review covered the exclusive grant, runtime file identity and publication, the
authenticated Node and Rust command and event boundaries, renderer isolation, revocation,
reason handling and packaged execution. No live profile, production credential, database
schema change, new native permission or production `src-tauri` was introduced.

## Human security review and closure

Sebastian Romero approved the Tauri 22 security boundary on December 16, 2026, for
proposal rejection and change events in disposable profiles only. Live profiles,
proposal approval and applying wiki changes remain outside this scope.
**Tauri 22 is complete.**

For rollback, quit the fixture, run `npm run tauri:dev:stage`, then `npm run tauri:dev`
without a fixture flag. Use `--fixture-knowledge` alone for the original read-only workflow.
No migration or change to an Electron profile is required. **Production Tauri remains NO-GO.**
