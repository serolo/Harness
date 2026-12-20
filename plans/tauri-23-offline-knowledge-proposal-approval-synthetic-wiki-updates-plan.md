# Plan for Tauri 23 — Offline Knowledge Proposal Approval and Synthetic Wiki Updates

## Ticket / Feature

Let a developer approve the predefined queue guide update from **More → Knowledge → Review**
in the disposable arm64 macOS development shell. Prove that Review, Content, History and
Basic search agree after the decision, reload and one supervised sidecar restart. Quit
discards the change. **Production Tauri remains NO-GO.**

### Scope and decisions

| Launch | Authority and observable behavior |
| --- | --- |
| `npm run tauri:dev -- --fixture-knowledge-approval` | New standalone opt-in. Keep the six reads, Project Settings, rejection of either pending sample and the project event. Add only `knowledge:acceptProposal` for the queue update. |
| `npm run tauri:dev -- --fixture-knowledge-rejection` | Preserve Tauri 22. Two rejectable samples, original storage format, no approval, original pages, History and search. |
| `npm run tauri:dev -- --fixture-knowledge` | Preserve Tauri 19–21. Read-only previews, two pending samples, no decisions or Knowledge event subscription. Keep the existing Settings controls. |
| Ordinary shell and every other mode | No approval grant, controls, private approval storage or approval smoke entry point. Reject combined, repeated or inherited opt-ins. |

Use the existing renderer, supervised Node sidecar, Settings queue, Rust broker and Rust
Basic kernel. Keep all writes in the launcher-owned disposable runtime. Never open a live
or imported profile, real wiki, credential store or repository for this workflow. No Git
operations, path-based writes, edits to source fixtures, new database, migration, plugin,
permission, dependency, public IPC change or production root `src-tauri`. Preserve Electron,
its preload and renderer isolation, the existing three native broker commands and CSP.

Defer proposal creation, moves, page creation, arbitrary edits, undo, persistent conflict
resolution, initialization, imports, lint, catalog writes, QMD, agent retrieval, extraction,
external services and cutover. Existing Tauri 22 approval covers disposable rejection only.
Tauri 23 requires its own named human security review before closure.

### One decision determines the entire wiki

- Accept exactly `{ projectId: 'dev-project', proposalId: 'sample-queue' }`. Reject extra
  keys including a reason, path, operation, page body, timestamp, grant or expected head.
  Only the embedded single update to `guides/queue.md` can apply. Validate the original
  page identity and preimage, the exact operation, replacement and base against the seed.
  Treat paths as manifest keys only. The retry move never gets an approval control or a
  working direct route. It stays pending until separately rejected, even after HEAD advances.
- Use the existing decision slot for each proposal. In approval mode a committed queue
  acceptance selects the second of exactly two immutable views. Derive the replacement
  from the existing operation. Persist no page, index, history file or secondary commit
  marker. One publication determines all derived results. A queue rejection leaves the
  original wiki intact. Rejecting the other sample cannot change or revert the wiki.
- Give the synthetic commit a fixed, distinct lowercase 40-hex ID with a unique display
  prefix, a fixed synthetic author and the subject `Clarify cache lifetime`. Pin
  those constants in Node and Rust tests. Use one validated epoch-millisecond review
  time after both seed history entries and at or after proposal creation. Preserve it
  through restart. This identifier represents a fixture revision only.

| Surface | Fresh launch | After queue approval |
| --- | --- | --- |
| Decision and full proposal list | Two ordered pending rows | Return the exact accepted row. Keep both rows in order. Only the queue row gains `status: 'accepted'`, `reviewedAt` and `acceptedCommit`. Preserve all immutable fields and any independent retry rejection. No rejection reason on acceptance. |
| Review | Two pending previews | Only still-pending proposals appear. No stale count or repeat action. |
| Content | Three canonical pages | Same ordered summaries, paths, metadata and untouched guides. Both `body` and `content` on the queue guide equal the embedded replacement. |
| History | Two seed entries, newest first | Exactly one new first entry. Its commit equals `acceptedCommit` and HEAD. Its timestamp equals `reviewedAt`. The old entries remain identical. |
| Enabled Basic search | `local` finds the queue guide, `refresh` finds nothing | `local` finds nothing, `refresh` finds the new text. For `queue cache` the queue score falls from 2 to 1 and the cache guide wins at limit 1. |

Only an authorized pending decision may win. Compare the base to the current synthetic
HEAD inside the serialized operation. On mismatch return a typed conflict without writing
or emitting. Electron persists a `conflicted` row for that case. Record this narrower
fixture behavior explicitly. The single eligible update cannot naturally go stale while
pending, so cover it with an internal unit test seam only. Never accept a caller-supplied
HEAD or add another mutation to manufacture a conflict.

## Affected Files

### Read before implementing

- [Migration roadmap](tauri-migration-plan.md), lines 24–35, 54–65 and 250–257.
  Review [Tauri 19](../reports/tauri-19-offline-knowledge-search-implementation-report.md),
  [Tauri 20](../reports/tauri-20-offline-knowledge-settings-parity-implementation-report.md),
  [Tauri 21](../reports/tauri-21-offline-knowledge-history-proposal-review-parity-implementation-report.md)
  and [Tauri 22](../reports/tauri-22-offline-knowledge-proposal-rejection-event-parity-implementation-report.md)
  for the comparator baseline, Settings policy, immutable inputs, recovery and review scopes.
- Root `AGENTS.md`, `.claude/rules/{security,architecture,conventions}.md`,
  `src/main/knowledge/AGENTS.md`, `src/renderer/app/AGENTS.md:38–57` and
  `spikes/tauri-dev-shell/AGENTS.md:82–104,193–225`. Restrict the new write exception to
  the explicit disposable mode.
- `src/shared/ipc.ts:603–640,1152`, `src/shared/knowledge.ts:61–90`,
  `src/main/ipc/register.ts:4672–4703`, `src/preload/index.ts:75–102` and
  `src/renderer/ipc/index.ts:52–71` define the frozen command, response, event and error path.
  Compare `src/main/knowledge/index.ts:1081–1098,1220–1255,1350–1392` and
  `src/main/knowledge/index.test.ts:167,529`. Keep the real service outside the fixture.
- `src/main/tauri/devShellKnowledgePages.json:1–10` and
  `src/main/tauri/devShellKnowledgeActivity.json:1–50` define all allowed inputs.
  `src/main/tauri/devShellSettings.ts:714–737` serializes access.
  `scripts/tauri-dev-shell-stage.mjs:320–347` already fingerprints both manifests.
- `src/main/knowledge/basicSearch.ts:36–104`, `src/main/knowledge/basicSearchReplay.ts`
  and `spikes/tauri-dev-shell/knowledge-search-rs/{fixtures.mjs,src/port.rs,Cargo.lock}`
  are comparison inputs. Keep them unchanged. Reuse `package.json:58–59` and the test
  selection in `vitest.config.ts:44–52,67,76–87`.

### Modify

- `scripts/tauri-dev-shell.mjs`, `scripts/tauri-dev-shell.test.ts`,
  `scripts/tauri-dev-shell-knowledge-parity.mjs`,
  `scripts/tauri-dev-shell-knowledge-smoke.mjs` and its adjacent `.test.ts`.
- `src/main/tauri/{devShellSidecar,devShellKnowledgeRejections,devShellKnowledge}.ts`
  and their adjacent tests. Keep the existing storage module as the only slot owner.
- Under `spikes/tauri-dev-shell/`, update `src-tauri/src/{supervisor,knowledge,broker,lib}.rs`
  and inline tests, `src/transport.ts` and `src/transport.test.ts`.
- `src/renderer/ipc/transport.ts`, `src/renderer/features/tasks/TasksPanel.tsx` and its
  adjacent test. Run the existing Settings integration tests unchanged.
- `spikes/tauri-dev-shell/{README,AGENTS}.md`, `src/renderer/app/AGENTS.md`,
  `docs/tauri-route-parity.md`, `reports/tauri-settings-parity-audit.md` and this checklist.

### Create

- `spikes/tauri-dev-shell/src-tauri/src/knowledge_approval_smoke.js` for the packaged DOM journeys.
- `reports/tauri-23-offline-knowledge-proposal-approval-synthetic-wiki-updates-implementation-report.md`
  for implementation evidence, limitations, rollback, independent verification and review.

## Ordered Tasks

### Task 1 — Admit the new mode and pin its authority

- Inventory the actual working tree, including untracked Tauri 19–22 inputs. Record the
  starting commit and relevant source hashes. Check the completed evidence and preserve
  unrelated edits. Capture the existing fixture, kernel, frozen contract and native
  capability hashes for a final comparison. Keep sensitive paths out of reports.
- Follow `scripts/tauri-dev-shell.mjs:157–175,287,505–544,1807,1902–1959,2093–2118,2213–2215`.
  Normalize the new flag internally to Knowledge, rejection and explicit approval rights.
  Enforce the same combinations for programmatic launches. Scrub inherited environment
  switches. Reserve smoke selectors for the internal driver. Never derive authority from
  a Settings value, environment variable, file presence or UI hint alone.
- Add a distinct private approval grant beside both existing grants. Preallocate the same
  two exclusive 0600, 2048-byte slots in the stable private runtime profile. Stamp them
  with approval-only v2 headers. Keep rejection-only v1 bytes unchanged. No extra slots,
  writable resource copy or per-generation reset.
- Follow `supervisor.rs:455–521,1582–1589,1711–1714,2500–2544` and
  `devShellSidecar.ts:147–148,208–232,452–478,511–515,875–922`. Validate the full grant
  chain and original root and slot identities across generations. Extend the exact
  authenticated bootstrap. Deny incomplete, false, foreign, mixed or unexpected fields.
  Open only the matching slot format. Preserve the offline sandbox in every generation.
- Test flag isolation, unexpected smoke combinations, inherited switches, marker swaps,
  wrong ownership, version mismatch and restart substitution alongside
  `tauri-dev-shell.test.ts:68–180`, `devShellSidecar.test.ts:285–306,676–753` and
  `supervisor.rs:2951–2989`.

Run immediately from the repository root.

```sh
node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts src/main/tauri/devShellSidecar.test.ts
npm run tauri:dev:typecheck
cargo test --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml supervisor
```

### Task 2 — Publish one durable decision and derive every read from it

- Extend `devShellKnowledgeRejections.ts:10–44,72–150,167–181,193–275` with a strict
  v2 decision union. Retain the normalized Tauri 22 rejection rules. Accept only an
  outcome tag and validated review time for acceptance, only in the queue slot.
  Bind the checksum to the version, project, proposal and padded canonical payload.
  Fail closed on swapped slots, unexpected keys, malformed times, invalid bytes,
  noncanonical encoding or a published acceptance in any other mode or slot.
- Keep descriptor-based no-follow access, directory and file pins, link count, mode,
  size and owner checks. Recheck identities around synchronization. Fully write the
  padded payload and checksum, sync, publish the single commit byte, sync again and
  verify. Pending `0x00` ignores interrupted payload bytes. Published `0xff` requires a
  valid complete record. Any other marker fails closed. Never silently reset corruption.
  Preserve the existing shutdown drain and close all descriptors on every exit path.
- In `devShellKnowledge.ts:25–30,87–175,285–399` narrow both commands independently,
  snapshot validated selectors before waiting, and use one `withKnowledgeSettings`
  call per request. Inside that queue revalidate the active seed, effective enabled wiki,
  both pinned slots, pending status and, for approval, exact operation and current base.
  Keep validation through publication synchronous. A nested Settings invocation deadlocks.
  Two approvals or approval versus rejection must yield one winner and one typed conflict.
  A prior disable or archive denies the write. A later disable hides the committed state.
- In `devShellKnowledge.ts:382–445` build an isolated snapshot from the validated records
  for each authorized data read. Derive the ordered proposal list, History, summaries,
  page, native batch and SHA-256 of the exact ordered page tuples from that snapshot.
  Never mutate imported JSON or return shared mutable references. Preserve config recovery
  and the exact disabled search receipt before batch preparation. Search off, None or an
  unavailable addon must never block review or browsing. Enabled Basic with a missing
  addon still returns its typed failure without a TypeScript fallback.
- Wire `devShellSidecar.ts:807,902–922,1156–1167` through the existing typed boundary.
  After verified publication emit one `knowledge:changed` with exactly
  `{ projectId: 'dev-project' }` on a healthy feed. No event for an invalid request,
  stale base, duplicate, pre-publication failure, read or recovery. A late sync error,
  disconnect or lost reply can leave the outcome uncertain. Reopen and inspect committed
  state without rolling back, reissuing the command or replaying notifications.
- Extend `devShellKnowledgeRejections.test.ts:91–296`, `devShellKnowledge.test.ts:108–222,283–381,599–799`
  and `devShellSidecar.test.ts:856–907,1026–1061`. Inject short writes, interruption before
  and after publication, final sync failure, lost event and reply, bit flips, hard links,
  symlinks and replaced files. Reconstruct the service from the same pins. Assert a
  complete original or accepted view, or explicit failure for corruption. Test stale
  HEAD, modified preimage, duplicate calls, both race orders, rejection of the other
  sample before and after approval, queued reads, Settings changes and archival.

Run immediately.

```sh
node scripts/vitest-electron.mjs run src/main/tauri/devShellKnowledgeRejections.test.ts src/main/tauri/devShellKnowledge.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellSettings.test.ts
npm run tauri:dev:typecheck
```

### Task 3 — Bind broker validation and transport to the committed state

- Extend `knowledge.rs:12–46,116–122,148–243,249–342` and `broker.rs:230–292`.
  Mirror rejection discovery with a private main-window, null-payload approval probe.
  Keep the six read routes separate from both decisions. Validate the exact bounded
  request again in Rust. Deny forged direct calls including the retry move, a valid
  rejection payload sent to approval, and any attempt to select a different project.
- In approval mode only, carry a strict private revision receipt on mutable data
  responses derived from the same committed snapshot as the result. Bind it to the
  authenticated request and generation. Include only the queue outcome and review
  time needed to select the view. Derive the expected commit, History and tuple digest
  independently from the embedded inputs. Validate the command's exact outcome,
  ordered list including all nested immutable fields, selected page, History time,
  digest, result membership and snippets against **one** expected view per response.
  Cross-check status and time wherever they appear. Reject mixed revisions, unexpected
  variants, stale generations and regressions after an observed acceptance. Retain
  the observed decision across restart within the launch. A missed acknowledgement
  must allow a subsequent authorized read to establish acceptance.
- Keep read-only and rejection-only validators strict. A bare choice of either digest
  would permit a stale search result. Preserve the separate disabled response and
  native no-match counters. Strip receipts, hashes, counters and private metadata before
  returning frozen public values. Keep errors bounded and typed.
- Follow `supervisor.rs:914–938,984–987,1778–1779,1860–1882,2262,3503–3534`.
  Require the same live registered main feed and current process before dispatch and
  after the reply for decisions and approval-mode data reads. Never hold the feed lock
  across the sidecar call. Drop stale or foreign events. Preserve project-only delivery
  and clean teardown. Registration loss after dispatch requires reconciliation.
- Add an optional runtime hint beside `src/renderer/ipc/transport.ts:19–23`. In the spike's
  `src/transport.ts:93–102,134–142,244–271,298–302,346–389,432–475,513–514` require positive
  native discovery of all grants and await successful feed registration before forwarding.
  Block private probes through the feature facade. Extend inline Rust cases and
  `src/transport.test.ts:204–379,431–445` for partial grants, spoofed responses, wrong
  commit, stale digest, swapped rows, bad event payloads, feed replacement and disposal.

Run immediately.

```sh
cargo test --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
node scripts/vitest-electron.mjs run spikes/tauri-dev-shell/src/transport.test.ts
npm run tauri:dev:typecheck
```

### Task 4 — Enable Review and refresh the visible view safely

- Reuse `TasksPanel.tsx:567–594,1006–1038,1114–1119,1194–1214,1368–1423`.
  Identify the disposable mode visibly and explain that quit discards changes.
  Offer **Approve changes** only for the eligible pending queue update. Keep Reject
  available for each pending sample. Use explicit fixture state for reason validation,
  warnings and busy handling. Today those depend on the absence of an approval callback.
  Keep the single-line 256 UTF-8 byte limit, omit the draft entirely from approval and
  discard it on exit. Keep previews plain text with no operation body or active links.
  Leave Electron callbacks, navigation and decision behavior unchanged.
- Generalize the existing in-flight guard across both decisions, including remounts.
  Disable competing actions during a submission. On an uncertain result read back the
  authorized **full** list and match the actual status to the intended decision.
  A competing rejection is never approval success. Handle event before reply, reply
  without event, both lost and failed readback. Clear stale state, surface bounded
  uncertainty and allow explicit read retry. No automatic resubmission.
- In `TasksPanel.tsx:664–734,757–865,1184–1267` subscribe before loading. For an
  approval-mode project event or unsettled decision, invalidate the visible view,
  in-flight requests and debounce timers. Reauthorize through config and load the
  active tab only. Preserve tab selection. Refetch the open page by exact manifest
  identity, even if the ID and path match. Rerun a still-valid visible query with
  effective limits. Drop the old body and snippets while loading. Prevent late replies
  from repopulating a hidden, revoked, switched or unmounted view. Retain Settings
  recovery while disabled. No polling, forced navigation or new deep link.
- Extend `TasksPanel.test.tsx:881–941,1290–1401,1699–1981` with independent event-only
  cases for Review, History, the open reader and visible search. Include races, double
  click, loss of owner, failed reads, query debounce, revocation, re-enable, remount,
  draft disposal and both older modes. Retain `SettingsPanel.test.tsx:1040–1173` coverage.

Run immediately.

```sh
node scripts/vitest-electron.mjs run src/renderer/features/tasks/TasksPanel.test.tsx src/renderer/features/settings/SettingsPanel.test.tsx spikes/tauri-dev-shell/src/transport.test.ts
npm run tauri:dev:typecheck
```

### Task 5 — Prove both page sets against TypeScript with Rust Anything

- Extend `scripts/tauri-dev-shell-knowledge-parity.mjs:33–98,104–158,159–258` with an
  exact standalone `--approval` selector. Preserve the no-argument Tauri 19 inputs,
  recording, fingerprint, seed 19 and negative control. Reject unknown or combined flags.
- In a fresh private scratch directory independently construct both full page sets from
  the two immutable manifests under pinned Node 22.12.0. Do not call the runtime
  projection helper to generate expected values. Use the existing TypeScript preparation
  and replay oracle, Rust Anything 6.1.0 bridge, record, audited crate build, diff and gate.
  Compare at least ten paired cases and 32 distinct valid held-out inputs across both
  revisions. Include the table above, unchanged guides, duplicate terms, stop words,
  no match, case folding, ties, explicit and default limits and exact UTF-16 snippets.
- Require exact order, score and snippet units, no dropped cases, exceptions or known
  differences. Deliberately break scoring only in the scratch copy and require failed
  diff with the original recording unchanged. Check source and lock hashes and remove
  scratch on all paths. Retain only versions, locale, hashes and aggregate counts.

Run sequentially on native arm64 macOS with the pinned prerequisites in the spike README.

```sh
npm run tauri:dev:knowledge:parity
npm run tauri:dev:knowledge:parity -- --approval
```

### Task 6 — Verify packaged approval, event delivery and recovery

- Extend `scripts/tauri-dev-shell-knowledge-smoke.mjs:8–38,77–95` with only the additional
  standalone `--approval` option. Preserve the no-argument read-only and missing-addon
  runs and the separate `--rejection` proof. Match internal modes to exact launch grants
  in `scripts/tauri-dev-shell.mjs:1931–1959,2118,2215,2385–2397`. Run two fresh approval
  sessions in sequence. Each needs exactly one successful approval and one healthy
  project event. Verify the fresh baseline at the start of each.
- Follow `lib.rs:645–681,713–735`, `broker.rs:1199–1247,1299–1420` and
  `knowledge_rejection_smoke.js:1–113`. Use the real packaged app, fixed DOM steps and
  direct calls through the private broker harness. No renderer backdoor, credentials,
  network, general test command or raw WebView output.
- **Session A** verifies the original page, two pending previews, two history entries
  and baseline search. Probe malformed inputs, the move, creation and disabled-wiki
  denial before approval. Re-enable, approve from Review, then check the entire table
  through the UI and exact broker responses. Deny duplicate approval and competing
  rejection. Verify the new page and results after reload, wiki disable and re-enable,
  and a forced sidecar crash. Confirm a new generation, unchanged commit and timestamp,
  working native search, no replay and no extra event.
- **Session B** starts from the untouched seed. Keep the queue reader open and approve
  from the broker only. Observe the changed body in the DOM before any click, query,
  explicit refresh or navigation. An event counter alone cannot prove UI delivery.
  Verify the recovered state through one forced restart and fresh authorized reads.
- Reuse bounded deadlines, process observation barriers, offline probes for both
  generations and shutdown assertions. Require unchanged source hashes and zero
  residual launcher roots, open slots, processes, groups or pending work on success,
  timeout and failed smoke. Keep process-crash evidence separate from power-loss claims.
- Extend `scripts/tauri-dev-shell-knowledge-smoke.test.ts:37–102` with exact per-session
  schemas, counts, booleans, missing fields, extra keys and cross-mode substitution.
  Keep event bodies minimal. Never put reasons, page text, proposal data, queries,
  paths, credentials, wire frames or raw diagnostics in markers, logs or reports.

Run sequentially.

```sh
node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-knowledge-smoke.test.ts scripts/tauri-dev-shell.test.ts
npm run tauri:dev:knowledge:smoke
npm run tauri:dev:knowledge:smoke -- --rejection
npm run tauri:dev:knowledge:smoke -- --approval
```

### Task 7 — Record the boundary, verify rollback and close independently

- Update `spikes/tauri-dev-shell/README.md:190–246,262–278`, its `AGENTS.md:193–233`,
  `src/renderer/app/AGENTS.md:38–57`, `docs/tauri-route-parity.md:255–281` and
  `reports/tauri-settings-parity-audit.md:21–28,51`. Document all three fixture modes,
  the synthetic revision, Settings dependencies, stale-base difference and remaining
  gaps. Keep historical reports intact.
- Record evidence by task, including the starting tree, changed files, versions,
  comparison counts, failures, reruns, separate reviewer and verifier results,
  cleanup and unresolved limitations. Compare final inputs to the captured baseline.
  Record named human approval, date and precise scope only when actually obtained.
- **Rollback** Quit the approval fixture. Demonstrate both earlier modes still launch
  with the original content and no approval authority. Restage the ordinary shell,
  check the addon is absent and verify ordinary behavior without a fixture grant.
  No profile restoration or schema downgrade is needed. Leave ordinary staging clean.
- Run the full Validation Gate below, then `/verify`. Mark only witnessed criteria
  complete. Report missing evidence as pending. Production Tauri remains **NO-GO**.

## Execution Strategy

- **Task shape** High complexity and heightened scrutiny across IPC, private storage,
  native packaging, Settings authorization and event ownership.
- **Pattern** Evaluator-optimizer with independent review and verification votes.
- **Roster and ownership** The lead freezes the decision and receipt contract. One
  `coder` owns Tasks 1–5 implementation files and inline Rust tests. A separate
  `test-author` owns all adjacent TypeScript tests including marker tests, writing
  negative cases first in parallel against the agreed contract. After handoff the lead
  owns Task 6 launcher, Rust smoke integration and DOM driver, Task 7 docs and evidence.
  No simultaneous edits to shared files.
- **Orchestration** Choose team or parallel subagents at implementation time. Serialize
  native staging, parity, smokes and restaging. Run Electron rebuilds and the full
  gate without overlapping test processes. Reuse results only from unchanged source.
- **Independent checks** A `code-review` agent audits admission, snapshots, recovery,
  event races, disclosure and packaging. A separate mandatory `verifier` independently
  runs focused tests, both comparisons, all Knowledge smoke variants and cleanup on
  final source. Resolve findings and repeat affected checks. Obtain a named human
  security review of the new disposable write boundary before closing the phase.
- **Rationale** The queue, event feed and projection checks share one state transition.
  Independent adversarial tests and a real UI observation catch false success even when
  the command returns the expected row.

## Execution Bounds

- Limit each pass to 30 minutes or 40 tool calls, whichever comes first.
- Stop after ten minutes without a verified finding or two failed attempts at the
  same required dependency. Record the blocker, last verified checkpoint and smallest
  continuation. Complete independent checks that remain available.
- Keep unavailable native arm64 macOS proof pending. Never substitute a live profile,
  simulated UI, translated process or cross-build for native evidence.

## Validation Gate

Run focused checks above and the following from the repository root on final source.
Use the pinned offline prerequisites for the two comparison runs. Have the independent
verifier finish native runs before the final ordinary restage.

```sh
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
cargo fmt --check --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
cargo clippy --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml
npm run tauri:dev:knowledge:parity
npm run tauri:dev:knowledge:parity -- --approval
npm run tauri:dev:knowledge:smoke
npm run tauri:dev:knowledge:smoke -- --rejection
npm run tauri:dev:knowledge:smoke -- --approval
npm run tauri:dev:settings:smoke
npm run tauri:dev:settings:behavior:smoke
npm run tauri:dev:smoke
# Finish independent native verification and rollback before leaving ordinary staging.
npm run tauri:dev:stage
test ! -e spikes/tauri-dev-shell/src-tauri/resources/dev-shell/basicsearchreplay_rs.node
bash ci/harness-gates.sh
git diff --check
test ! -e src-tauri
```

## Acceptance Criteria

- [x] Only the standalone approval mode admits the exact synthetic queue approval.
      Earlier fixtures and unrelated modes retain their previous authority and behavior.
- [x] Direct and UI decisions require current admission, active project and enabled wiki.
      Duplicate and conflicting decisions have one winner, one commit and one healthy
      event. Invalid, stale and failed pre-publication requests have none.
- [x] Review, Content, History and Basic search agree with the same committed decision.
      The move stays unapprovable. Its independent rejection cannot alter the page.
- [x] The open reader updates from the event alone. Visible search, History and Review
      refresh correctly. Lost replies, stale reads, revocation and remount never replay a write.
- [x] Reload and one forced restart per session recover a complete state. Corruption
      fails closed. Quit resets everything. Cleanup and ordinary rollback are evidenced.
- [x] Tauri 19 retains 19 recorded, 150 generated and 32 valid held-out matches with
      unchanged input and recording hashes. The paired comparison passes with zero
      differences. Both scratch negative controls detect drift.
- [x] Electron, preload hardening, shared contracts, native capabilities, source
      fixtures and the search kernel are unchanged. No production root or live data access.
- [x] All blocking Validation Gate checks and technical `/verify` checks pass. Packaged native
      proof, independent verification and code review are in the [implementation report](../reports/tauri-23-offline-knowledge-proposal-approval-synthetic-wiki-updates-implementation-report.md).
- [x] Sebastian Romero approved the Tauri 23 security boundary on December 16, 2026,
      for disposable profiles only.

**Tauri 23 is complete. Production Tauri remains NO-GO.**
