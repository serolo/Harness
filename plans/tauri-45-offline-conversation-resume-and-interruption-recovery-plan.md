# Plan — Tauri 45 — Offline Conversation Resume and Interruption Recovery

## Ticket / Feature

Give the single offline conversation in the original Development workspace an explicit **Resume** action after interruption in unflagged `npm run tauri:dev`. Preserve the interrupted turn, its partial answer and the unsent draft. Only a user action can start a new turn.

**Planning only.** Implementation, independent verification and named human security review are pending. Tauri 41 Browser stays deferred, including Claude in Chrome. Production Tauri remains **NO-GO**. No production root `src-tauri`.

### Scope and decisions

- Reuse the actual Harness renderer, existing **Offline simulated chat** label, launcher-owned disposable Apple silicon checkout, one manual tab, supervised Node process and migrated temporary SQLite database. No new launch mode, shared API, capability, preload, schema, migration or execution backend.
- A committed latest interrupted turn with a nonblank user message can be resumed after a fresh list and history read. Never search backwards for another eligible turn. Keep ordinary `sessionId: null` explicit on the wire. No harness or model overrides, seeded session, fork or workspace fallback. The Tauri 29 saved Delivery session remains exclusive to its fixture. Any request to expand this boundary needs separate review.
- A successful click appends a new synthetic follow-up in that same conversation. Preserve the old row, partial events, title and draft. Only the short `RESUME_PROMPT` appears in the visible follow-up and persisted user event. Reconstruct bounded context exclusively inside Node. A later interruption may qualify only the new latest turn. A completed or failed latest turn removes the offer.
- Startup, history reads, selecting a workspace, Refresh, document replacement, restart and reconciliation must never start, resume, resend or retry. A lost response requires a fresh read and another explicit action. Draft preservation applies to the mounted composer, including changes during Resume. Do not persist drafts to survive document destruction.
- No tab management, forks, clearing, attachments, slash command expansion, tools, real Claude Code or Codex, credentials, network, imported-profile writes or live profiles. Keep all existing fixture flags separate. No chat grant for a registered project, new workspace, replacement checkout or imported profile.
- Keep the approved Tauri 44 baseline byte-identical. Both comparisons must retain 19 matches, the sole known `clean.toolbar` Browser gap and zero regressions. `clean.chat=completed-reloaded` verifies the established Send path. Tauri 45 has a separate required functional proof. No candidate, baseline refresh, catalog changes or comparison credit for Resume.

## Affected Files

Paths below use `N` for `src/main/tauri`, `F` for `src/renderer/features/chat`, `S` for `spikes/tauri-dev-shell`, `R` for `spikes/tauri-dev-shell/src-tauri/src` and `W` for `scripts/tauri-workflow`. Line numbers refer to the planning tree.

### Read before implementing

- `plans/tauri-migration-plan.md:249–262`, `docs/tauri-route-parity.md:3–59,84–134`, `reports/tauri-route-inventory.md:1–13` and `docs/tauri-workflow-comparison.md` define the phase boundary and comparison rules. Read root and nearest AGENTS files, the security, architecture and conventions rules under `.claude/rules` in this checkout and the following completed implementation reports.
- [Tauri 25 implementation report — offline chat history and conversation tabs](../reports/tauri-25-offline-chat-history-and-conversation-tabs-implementation-report.md)
- [Tauri 26 implementation report — offline conversation tab management](../reports/tauri-26-offline-conversation-tab-management-implementation-report.md)
- [Tauri 27 implementation report — offline conversation forking and history clearing](../reports/tauri-27-offline-conversation-forking-and-history-clearing-implementation-report.md)
- [Implementation report — Tauri 28 offline message streaming and cancellation](../reports/tauri-28-offline-message-streaming-and-cancellation-implementation-report.md)
- [Implementation report — Tauri 29 offline conversation Resume and session recovery](../reports/tauri-29-offline-conversation-resume-and-session-recovery-implementation-report.md)
- [Implementation report — Tauri 30 offline forked conversation execution and session isolation](../reports/tauri-30-offline-forked-conversation-execution-and-session-isolation-implementation-report.md)
- [Tauri 34 implementation report](../reports/tauri-34-automated-electron-versus-tauri-workflow-comparison-and-regression-reporting-implementation-report.md)
- [Implementation report — Tauri 38 Offline Chat Composer and Message Streaming Parity](../reports/tauri-38-offline-chat-composer-and-message-streaming-parity-implementation-report.md)
- [Tauri 44 implementation report — Offline Integrations Settings parity](../reports/tauri-44-offline-integrations-settings-parity-implementation-report.md)

Tauri 25–27 separate viewing, editing and destructive actions. Tauri 28 owns stream ordering and Stop. Tauri 29 covers both recovery paths and Tauri 30 isolates fork sessions. Tauri 34 supplies comparison infrastructure, 38 supplies ordinary chat and 44 supplies the approved measurements. Preserve the denials in each earlier mode.

- `F/ChatPanel.tsx:714–730,1465–1518,2206–2232`, `F/sessionRecovery.ts:1–19`, `src/shared/sessionRecovery.ts:3–191` and `F/sessionRecovery.test.ts` define Electron eligibility, latest-only session choice, visible prompt and transcript construction. `F/fixtureChatResume.ts:5–30` checks the fresh turn and metadata. Keep these helpers unchanged.
- `src/shared/ipc.ts:838–845,1208–1212,1270–1304`, `src/main/ipc/register.ts:1708–1750,2751–2765`, `src/preload/index.ts:1–49` and `src/renderer/ipc/index.ts:104–120` define frozen stream semantics and the error boundary. `src/renderer/ipc/offlineAgents.ts:1–12` shows how to extend the private transport. Tauri 33 pins both common renderer IPC files in `scripts/tauri-dev-shell-git-staging-parity.mjs:116–143`. Leave `src/renderer/ipc/{index,transport}.ts`, Electron and all shared files untouched.
- `src/main/index.ts:402`, `src/main/db/repos/turns.ts:85–111`, `N/devShellOrdinaryChat.ts:48–94`, `N/devShellChatStreamStore.ts:168–214,249–321`, `N/devShellChatForkStore.ts:96` and `N/devShellChatResume.ts:20–65` cover recovery, pinned ownership, unseeded history, capacity and prompt selection. Keep the ordinary constructor and the prohibition on combining ordinary and fixture Resume options.
- `R/chat_resume.rs:15–35,90–128`, `R/chat_stream.rs:121–170,237–333` and `R/ordinary_chat.rs:96–174` show the fixture selector, bounded job and ordinary read ledger. The selector also admits Empty and Delivery. It is insufficient on its own.
- Test patterns in `N/devShellOrdinaryChat.test.ts:18–76`, `N/devShellChatResume.test.ts:47–125`, `F/ChatPanel.fixtureResume.test.tsx:161–190`, `F/ChatPanel.ordinaryChat.test.tsx:77–120` and `S/src/transport.test.ts:457–475,2696–2755`.
- Preserve `scripts/tauri-dev-shell-ordinary-chat-parity.mjs:32–80,315–380` and the Tauri 25–30 replay inputs, including both first-title functions, reducers, ports, recorded adapters and Tauri 29 helpers. Reuse `S/chat-resume-rs/replay.ts`, `S/chat-resume-rs/src/port.rs:204` and the isolated tooling in `scripts/tauri-dev-shell-offline-integrations-parity.mjs:28–140,230–243,350–430`.
- `scripts/tauri-dev-shell-ordinary-chat-smoke.mjs:33–83,158–183,201–292`, `scripts/tauri-dev-shell-ordinary-chat-probe.cjs:13–90`, `scripts/tauri-dev-shell-offline-github-smoke.mjs:206–301` and `W/chat-recovery.{js,rs}` show authenticated private packaging, crash barriers and copied-database checks. Keep previous proofs intact.

### Modify

- `N/devShellSidecar.ts:925–958,2407–2450` and `N/devShellChatStream.ts:114–137,263–281,443–578,581–665,711–725` for private envelope admission, committed source checking and synthetic execution.
- `R/broker.rs:115–133,241–257,689,1134–1149`, `R/ordinary_chat.rs:19–67,96–163,203–235`, `R/supervisor.rs:1501–1599,2581–2688` for private read binding, consumption, denial and native unit tests. Preserve fixture discovery and comparison proof projection.
- `S/src/transport.ts:586–634,1070,1535–1551,1619–1627,2077–2157,2267–2276` for private ordinary Resume and feed retirement. `S/src/transport.test.ts:2696–2755` for boundary tests.
- `F/ChatPanel.tsx:583–608,627–649,775–850,1491–1506,2078–2086` and `F/useFixtureChatStream.ts:34–95,148–192,202–255,277–364,370–447` for the gated action, draft safety and confirmation.
- `vitest.config.ts:37–87` for explicit discovery of the two new script suites. `F/AGENTS.md:3–20`, `S/AGENTS.md:27–34`, `S/README.md:19–35,156–176` and `docs/tauri-route-parity.md:86–92` for the revised ordinary restriction, walkthrough and rollback.

### Create

- `src/renderer/ipc/ordinaryChatResume.ts` for the private typed extension and `N/devShellOrdinaryResume.ts` for a small pure narrowing of the Tauri 29 decision used by the real sidecar.
- `N/devShellOrdinaryResume.test.ts`, `N/devShellOrdinaryResumeSqlite.test.ts`, `F/ChatPanel.ordinaryResume.test.tsx` and `src/renderer/ipc/ordinaryChatResume.test.ts` for independent tests.
- `S/ordinary-resume-rs/` for an isolated locked verification crate, adapter, deterministic cases and held-out inputs. `scripts/tauri-dev-shell-ordinary-resume-parity.mjs` and `scripts/tauri-dev-shell-ordinary-resume-parity.test.ts` for Rust Anything.
- `scripts/tauri-dev-shell-ordinary-resume-smoke.mjs`, `scripts/tauri-dev-shell-ordinary-resume-smoke.test.ts`, `scripts/tauri-dev-shell-ordinary-resume-probe.cjs` and `W/ordinary-resume.{js,rs}` for direct packaged proof in a throwaway copy only.
- `reports/tauri-45-offline-conversation-resume-and-interruption-recovery-implementation-report.md` for scoped changes, commands, independent results, walkthrough, cleanup, blockers, rollback and reviewer decision.

## Ordered Tasks

### Task 1 — Record the starting state and write failing tests

- **What to do.** Inventory the dirty worktree and previous evidence without restoring or staging unrelated edits. Record HEAD, measured source, catalog, baseline, route inventory, capability, configuration, host, free space and staged runtime. Compare against the table below. Investigate drift before granting credit. Have independent authors demonstrate the missing ordinary action and denied private request. Retain existing fixture tests.
- **Pattern.** Follow `scripts/tauri-workflow-compare.mjs:193–228` and the Tauri 44 report. Use actual measured files including untracked sources. Planning HEAD is `2c869481c8a94b62d67d76afd0d58deff752a92e`.
- **Gotcha.** Source identity changes with implementation. Recompute on final inputs and bind every final result to those inputs. Keep baseline and catalog immutable. No regenerated reference.
- **Validate.** Run `git status --short`, `node scripts/tauri-route-inventory.mjs --check`, the digest checks below and `node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel.ordinaryResume.test.tsx src/main/tauri/devShellOrdinaryResume.test.ts`. Record the specific failing assertions before enabling access.

| Planning input | SHA-256 |
| --- | --- |
| 1,275 measured Tauri 44 inputs | `360b4517c659f79bdccd2d72d5075b0a2185083967d5240588ce06dbf9b2aace` |
| Serialized catalog | `3fa050ff97b064e776e6c76ca6f4cf96794c560bb8f02b5fd02bdaaf934215c9` |
| `scripts/tauri-workflow/baseline.json` | `d2b1d1c6ebb0ea156448482fc6e9c2a31ac427cef8556cf30e67d3a5bd7af3ff` |
| `reports/tauri-route-inventory.md` | `d5a8c30a648cacb377a8e1f1530f46b2f8ada26af9860c5df05631aa44f9f2a8` |
| `S/src-tauri/capabilities/main.json` | `a05320611f41c446e19c6dc6bceb3702a3e35a3f491bdcd23e60e07351a56ce2` |
| `S/src-tauri/tauri.conf.json` | `e9f5e2ef5c5d5cb5d085fba95e0ea6e4842c8469d4c8dc44420d41ffbd36e27b` |

### Task 2 — Bind each explicit action to one committed read

- **What to do.** Agree the private envelope before parallel work. After a successful ordered list and validated history, Rust can issue one opaque read token for an eligible ordinary interruption. Bind it to the main document feed, supervisor generation, checkout grant, Development, sole tab, read sequence and latest turn ID. Keep token and source together. Return the binding only in the private ordinary bridge response, stripping it before the frozen history result reaches feature code. Bind the rendered action to that specific read. Never silently substitute a newer token after an await.
- **Pattern.** Extend the existing ready slot in `R/ordinary_chat.rs:130–163`. Use existing randomness, current locks and ticket invalidation. Keep comparison history raw and unchanged. Add one ordinary-only private start precondition alongside `resumeSourceTurnId`, outside `TurnStartArg`. Validate and consume it in Rust. Forward only the validated source to Node. Never persist or log the token.
- **Gotcha.** A stale document may present the same interrupted ID after a fresh read on another generation. Source equality alone cannot authenticate that read. Clear readiness on superseding reads, failure, either start, retirement, generation change and shutdown. Reject old or malformed bindings even when source text matches. Preserve bare Send, the separate Tauri 29 source and Tauri 30 fork envelope. Reject explicit null source, misplaced fields, wrong route, mixed selectors, unknown keys, stale owner, missing grant and all concurrent starts.
- **Validate.** Run `cargo test --locked --offline --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml ordinary_chat`. Exercise retirement during read and dispatch, reordered and failed results, same-source replay after reload, wrong owner, duplicate IDs, racing Send and Resume, invalid session, foreign tab and stale Stop. Repeat with the workflow feature in the gate.

### Task 3 — Revalidate in Node and append one durable follow-up

- **What to do.** Admit the private source only for an active ordinary stream in a synthetic session or the existing explicit fixture. Require the exact Development selector, main owner, current tab, valid fresh stream UUIDv4, source UUIDv7, literal short prompt, explicit null session and empty attachments. Reparse inside the guarded transaction against the pinned database, lease, checkout and committed snapshot. Reuse `prepareFixtureResume` on the exact conversation and require matching latest interrupted ID, nonblank input, default mode, no saved provider metadata, no streaming turn or seed and recovered context. Fail before writing on any mismatch.
- **Pattern.** Use `N/devShellChatStream.ts:485–578,711–725` and `N/devShellChatResume.ts:44–65`. Reserve once before awaits, consume the fresh view, enforce existing capacity, append a fresh ID and next index plus one short user event, preserve the title and transition to working. Acknowledge only after commit. Pass the actual recovered prompt to the existing local reply path. Stream the four exact Development fragments in order, persisting each before emission. Retain the normal empty started-session encoding and default mode.
- **Gotcha.** Never set `options.resume` on ordinary chat. Never infer intent from a manually typed prompt. Store no expanded transcript, credential, draft or session handle. Keep the 1,024-byte input, 32-turn, 128-event, 65,536-byte history, deadline, stream ID and event reservation limits. Do not trim committed history to admit a follow-up.
- **Validate.** Run `node scripts/vitest-electron.mjs run src/main/tauri/devShellOrdinaryResume*.test.ts src/main/tauri/devShellChatResume.test.ts src/main/tauri/devShellOrdinaryChat.test.ts src/main/tauri/devShellSidecar.test.ts`. Use migrated disposable databases, independent expected rows and events, concurrent reservations, forged envelopes, ownership substitution, limits, literal prompt Send, cancelled starts and failed commits. Check one successor at most and no predecessor mutation.

### Task 4 — Wire the existing composer without extending fixture permissions

- **What to do.** Use a private typed extension of the active renderer transport. Validate plain own data fields and snapshot once before the event barrier. Check mode, feed and liveness after waits. Fail closed through the existing typed error path. Require ordinary review, the original Development tab, actual bound transport, validated committed turns, `selectFixtureResume` narrowed to null/default and no active, pending or uncertain job. Keep the existing Resume button outside the form. Leave live hooks and all standalone selectors unchanged.
- **Pattern.** Mirror `F/useFixtureChatStream.ts:148–192,302–363,413–447`. Reserve synchronously. Preserve the draft including edits after clicking, rejection, cancellation and late frames. Confirm with fresh ordered list then history, exact new ID, source as immediate predecessor, unchanged previous events, workspace, tab, short message, null tuple, ordered reply prefix and terminal state. Suppress the offer until authoritative confirmation. Refresh recovers uncertainty by reading only.
- **Gotcha.** Neither unavailable transport nor cancellation can fall back to general Send. Preserve the five-second Force delay and captured original Stop target. Retire jobs and timers on switch or reload. Ignore callbacks from old jobs, feeds and generations. Avoid retaining the prior draft in a new workspace or profile.
- **Validate.** Run `node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel.ordinary*.test.tsx src/renderer/features/chat/ChatPanel.fixtureResume.test.tsx src/renderer/ipc/ordinaryChatResume.test.ts spikes/tauri-dev-shell/src/transport.test.ts`. Drive click and keyboard activation, double click, bad or missing metadata, stale confirmations, completion, repeated interruption, force and Refresh. Verify no unsolicited starts, no draft submission and no other workspace or mode gains Resume.

### Task 5 — Exercise recovery and cancellation at transaction boundaries

- **What to do.** Keep `openOrdinaryChat` generation 1 empty and permit only the existing supervised replacement generation. Validate ownership, reconcile abandoned manual streams exactly once before traffic and set affected workspace status through the existing manager. Verify working → needs_attention after completion or interruption → idle on valid viewed history. No status event before commit, after retirement or for an unrelated workspace. No provider or scheduler during recovery.
- **Pattern.** Mirror `N/devShellOrdinaryChat.ts:48–94` and the `before`, `started`, `delta` and `terminal` barriers in `N/devShellChatStream.ts:581–638`. Test each row below on an independent profile. Arm faults on the actual Resume after the initial interrupted Send. Also crash an ordinary first Send during streaming.
- **Gotcha.** A lost acknowledgement is ambiguous. Verify committed data before and after recovery. Do not fill gaps, replay events, reassign an old Stop or use a previous grant. Later clicks require a new read. A second sidecar loss must respect the existing restart limit.
- **Validate.** Run `node scripts/vitest-electron.mjs run src/main/db/repos/turns.test.ts src/main/tauri/devShellOrdinaryResumeSqlite.test.ts src/main/tauri/devShellChatStream.test.ts`. Repeat the matrix in Task 7.

| Window | Durable result after reconciliation and viewed history | Next action |
| --- | --- | --- |
| Before Resume commit | Original interruption unchanged, zero successor rows | Fresh explicit Resume on original |
| After commit before started frame | One new interrupted row with short user event and no reply | Resume only that successor |
| After first delta commit before delivery | One interrupted successor with exactly the saved prefix | Resume only that successor |
| After successful terminal commit before delivery | One completed successor with all four fragments | Resume absent, normal Send available |
| Graceful Stop, delayed Stop then Force, or reload while streaming | Exactly one terminalized admitted turn with its committed prefix | Offer only if latest is interrupted |
| Lost history, superseded feed or ownership failure | No speculative change, no stale frame accepted | Explicit Refresh under valid ownership or denial |

### Task 6 — Verify the pure decisions with Rust Anything

- **What to do.** Build a new deterministic, offline replay in owned scratch using pinned tools and staged Node. Run the actual TypeScript ordinary decision, shared selection and prompt builder, projected saved events, stream decisions and renderer history projection. Compile the actual Rust ordinary eligibility predicate from a uniquely matched and hashed source. Reuse a hash-checked copy of the Tauri 29 UTF-16 replay port under stricter ordinary checks and the prior stream decision port where applicable. Keep the verification-only prompt implementation out of the app. SQLite, reconciliation and execution stay in Node.
- **Pattern.** Follow `scripts/tauri-dev-shell-ordinary-chat-parity.mjs:169–204,315–380`. Compare exact eligibility, source, null selection, recovered flag, prompt, transcript order and interruption results. Cover missing versus explicit null wire session, stale ID, task, seed, mixed contexts, nonlatest interruption, busy, blank text, metadata leakage, terminal races and repeated Resume. Include split text deltas, role coalescing, ignored events, quotes, escaping, astral characters and truncation around the 24,000 UTF-16-unit serialized transcript budget. Check newest request priority, partial tail and marker against the actual helper.
- **Gotcha.** Include independent exact examples and fresh held-out cases with fixed seed 45. Require nonempty complete matches, clean diff and gate. Deliberately break source matching, session exclusion, ordering and budget in private copies. Prove failures, restore and rerun. Fail closed on missing tools, pin drift, skipped cases, leftover scratch or an unrelated gate failure. Never change earlier hashes or weaken strict Git checks.
- **Validate.** Run `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-ordinary-resume-parity.test.ts src/renderer/features/chat/sessionRecovery.test.ts`, `node scripts/tauri-dev-shell-ordinary-resume-parity.mjs` and `npm run tauri:dev:git-staging:parity`. Record tool versions, input digests, counts, mutation failures and clean rerun.

### Task 7 — Prove Resume in a packaged arm64 WebView

- **What to do.** Build the existing disposable debug package on native macOS arm64 with `withPrivateWorkflow` in an isolated copy. Check native executable, Node and module architecture, authenticated launch and offline containment. Drive the actual WebView composer, Stop, Resume, Force, Refresh and document reload. Verify rendered interrupted text, partial reply, draft, ordered second reply, button disappearance and subsequent Send. Exercise interruption → reload → Resume, Resume → Stop → Resume, workspace switch, both kinds of crash in Task 5 and shutdown during Resume. Wait for actual state with bounded deadlines.
- **Pattern.** Use independent UI assertions, a private observer of the exact recovered input at `syntheticReply`, and a separate SQLite oracle. After writer death before replacement and after process exit, inspect only ownership-checked private copies of `app.db` and any WAL. Check original identity and bytes, next indices, null metadata, exact short messages and event prefixes, statuses, no duplicate rows and no cross-context or draft content. Compare expanded context in memory only. Include wrong-visible-text, wrong-source and missing-durable-event negative cases that fail for the expected reasons.
- **Gotcha.** Preserve the unique compiled ordinary constructor and hold-Stop anchors in the Tauri 38 proof. Use private instrumentation only, with single-match guards, bounded acknowledgements and phase-specific fault arming. Never generate workflow receipts from instrumented code. Add no public commands, environment switches or debug escape hatches. Report only sanitized outcomes, counts and digests. Check cleanup on failure, cancellation and normal quit including jobs, subscriptions, processes, SQLite side files, profiles, temporary packages and proof scratch.
- **Validate.** Run `node scripts/vitest-electron.mjs run scripts/tauri-dev-shell-ordinary-resume-smoke.test.ts` and `node scripts/tauri-dev-shell-ordinary-resume-smoke.mjs`. Fail on missing observations, unsupported host, inaccessible desktop, stale results or residue. Record a blocker if native proof cannot run.

### Task 8 — Verify ordinary use and close only after review

- **What to do.** Update the scoped docs and report. Perform the uninstrumented walkthrough below. Run both original comparisons and the complete gate. Preserve each Electron and Tauri row, original order, protected single-use evidence, catalog, configuration and baseline archives. Compare actual values and cleanup as well as summary counts.
- **Pattern.** Follow the Tauri 44 final evidence and independent verification procedure. A separate verifier must reproduce the source identity, functional proof, replay, native results and comparisons from final inputs. Review permissions, ownership, stale requests, crash safety, data boundaries and cleanup independently. Rerun affected checks after any fix.
- **Gotcha.** No inherited approval. Keep technical completion, walkthrough and named human security approval distinct. Record the reviewer, date, reviewed scope, exact final input identity and actual decision. Leave the phase open if any item is missing. No new baseline decision is requested.
- **Validate.** Run the Validation Gate, record `/verify` evidence and check `git diff --check` plus untracked files. A green comparison cannot compensate for a failed Resume check.

## Execution Strategy

- **Task shape.** High complexity across renderer, native IPC, synthetic execution, database writes and private packaging. Heightened scrutiny applies.
- **Pattern.** Parallelize independent modules after agreeing the read and start contract. Follow with evaluator-optimizer review and independent verification.
- **Agents and ownership.** Lead owns Task 1 coordination, Vitest discovery, integration, docs, report and serialized gates. One coder owns Node in Task 3, one owns Rust in Task 2, one owns renderer and spike transport in Task 4, and one owns only the new replay files in Task 6. Independent test authors own Node and SQLite suites including Task 5, renderer and transport tests, and the private Task 7 runner and negative controls respectively. Native coder owns inline Rust tests. Independent code-review covers authority and evidence, then a mandatory verifier reruns final checks. A named human makes the security decision.
- **Orchestration.** Use a team if enabled and available at implementation time, otherwise parallel subagents with disjoint files. Agree interfaces first. Run Tasks 2–4 and test preparation together, finish Tasks 5–7 against integrated sources, then Task 8. Serialize staging, scratch builds, desktop runs and comparisons. Only each comparison's intended Electron and Tauri pair overlaps.
- **Rationale.** Independent expectations can detect matching mistakes across layers. Serial native runs protect profile ownership and reproducibility.

## Execution Bounds

- Limit each work pass to 30 minutes or 40 calls, whichever comes first. Checkpoint the last verified result, source identity, remaining checks and exact next command in the report. Schedule long suites in separate passes.
- Stop after 10 minutes without a verified finding or after two failed attempts at the same required dependency. Record the blocker and evidence. No silent skips or indefinite retries.
- Keep unrelated work intact. Shut down only owned processes, remove only positively identified disposable artifacts and restore default staging on every exit.

## Validation Gate

Run from repository root in Bash on final inputs. Capture individual exits and artifacts. Run native phases on an unlocked native Apple silicon desktop. Use only offline synthetic fixtures. Knowledge `--approval` is a test case.

```bash
set -e
export CARGO_NET_OFFLINE=true
manifest=spikes/tauri-dev-shell/src-tauri/Cargo.toml
trap 'npm run tauri:dev:stage' EXIT
bash ci/harness-gates.sh format lint typecheck
npm run tauri:dev:typecheck
node scripts/tauri-route-inventory.mjs --check
node scripts/vitest-electron.mjs run src/main/db/repos/turns.test.ts src/main/tauri/devShellChat*.test.ts src/main/tauri/devShellOrdinary*.test.ts src/main/tauri/devShellSidecar.test.ts src/main/tauri/devShellWorkspaceReview.test.ts
node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel*.test.tsx src/renderer/features/chat/sessionRecovery.test.ts src/renderer/ipc/ordinaryChatResume.test.ts spikes/tauri-dev-shell/src/transport.test.ts
node scripts/vitest-electron.mjs run scripts/tauri-dev-shell.test.ts scripts/tauri-dev-shell-stage.test.ts scripts/tauri-dev-shell-*-parity.test.ts scripts/tauri-dev-shell-*-smoke.test.ts scripts/tauri-route-inventory.test.ts scripts/tauri-workflow-compare.test.ts scripts/tauri-workflow/*.test.ts
cargo fmt --manifest-path "$manifest" --check
cargo test --locked --offline --manifest-path "$manifest"
cargo test --locked --offline --manifest-path "$manifest" --features workflow-comparison
cargo clippy --locked --offline --manifest-path "$manifest" --all-targets --features workflow-comparison -- -D warnings
npm run tauri:dev:stage
node scripts/tauri-dev-shell-ordinary-resume-parity.mjs
for suite in offline-integrations offline-environment offline-agents ordinary-registration project-folder ordinary-chat github-picker analytics
do
  node "scripts/tauri-dev-shell-${suite}-parity.mjs"
done
npm run tauri:dev:knowledge:parity
npm run tauri:dev:knowledge:parity -- --approval
for suite in chat chat:edit chat:actions chat:stream chat:resume chat:fork-stream diff git-workbench git-staging
do
  npm run "tauri:dev:${suite}:parity"
  npm run "tauri:dev:${suite}:smoke"
done
node scripts/tauri-dev-shell-ordinary-resume-smoke.mjs
for suite in offline-integrations offline-environment offline-agents ordinary-registration project-folder ordinary-chat offline-github
do
  node "scripts/tauri-dev-shell-${suite}-smoke.mjs"
done
npm run tauri:dev:smoke
npm run tauri:dev:workspace:smoke
npm run tauri:dev:project:smoke
npm run tauri:dev:settings:smoke
npm run tauri:dev:settings:behavior:smoke
npm run tauri:dev:stage
npm run tauri:compare
npm run tauri:compare -- --with-rust
node scripts/tauri-route-inventory.mjs --check
bash ci/harness-gates.sh
git diff --check
shasum -a 256 scripts/tauri-workflow/baseline*.json reports/tauri-route-inventory.md spikes/tauri-dev-shell/src-tauri/capabilities/main.json spikes/tauri-dev-shell/src-tauri/tauri.conf.json
test ! -e src-tauri
```

Compare digests with Task 1 and preflight archives. Both comparisons must exit 0, run offline with verified overlap, retain all 20 ordered outcomes and clean up. Inventory remains 64/214 commands, 7/24 events and 6/11 streams. Check new files and default staging for accidental test hooks, raw content, generated data or added permissions.

**Ordinary walkthrough.** Launch `npm run tauri:dev` without flags on a clean disposable profile. Select Development. Confirm no initial Resume. Send synthetic text, Stop after visible output and inspect the preserved prefix. Reload, verify zero automatic starts and type a distinct draft. Click Resume, stop it, check the draft and both interruptions, then explicitly Resume the latest. Verify one complete reply, draft intact, no Resume and stable title. Send the draft normally and reload. Check actual status, switching away and back, retry after lost connection where observable and no leakage to another workspace. Use the packaged controlled delay to demonstrate Force if ordinary Stop settles immediately. Check registration, project-folder and worktree lifecycle, Files, Changes, Usage, Metrics, GitHub pickers, Settings and terminal. Browser stays unavailable. Quit, verify cleanup, relaunch and confirm no prior history or draft. Record observations separately from packaged evidence. Obtain a human walkthrough for inaccessible steps.

**Rollback.** Stop owned sessions. Revert only Tauri 45 edits and remove only its new implementation and proof files, preserving the report and unrelated changes. Restore default staging. Confirm ordinary Resume denied, Tauri 29 still works, ordinary Send survives reload and both original comparisons reproduce 19 matches and the Browser gap. No database conversion or baseline restoration should be necessary.

## Acceptance Criteria

- [ ] Explicit Resume works only on the latest eligible committed interruption in ordinary Development. There are no automatic starts or retries.
- [ ] Exact source, tab, workspace, checkout, feed, generation and single-use read are enforced. Forged, stale, duplicate and concurrent requests cannot append an extra turn or affect another job.
- [ ] Bounded null-session recovery, preserved original and partial events, draft safety, ordered streaming, cancellation, force, repeated interruption, successful completion and correct statuses pass independent mocks and real disposable SQLite tests.
- [ ] Independent packaged WebView and database evidence covers every crash window, reload, supervised restart, isolation and deterministic cleanup. The ordinary walkthrough is recorded.
- [ ] New Rust Anything replay and negative controls pass. Previous replays, strict Git verification, Electron behavior, standalone modes, comparison protections and native capabilities remain intact.
- [ ] Both unchanged comparisons produce 19 matches, one deferred Browser gap and zero regressions. No baseline, catalog, shared contract, profile access or production changes.
- [ ] All blocking gates and `/verify` pass on reviewed inputs. Independent technical verification and separate named human security approval are recorded before closure. Production Tauri remains **NO-GO**.
